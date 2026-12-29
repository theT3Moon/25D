// plugins/narrative.js — Plugin narratif : script d'événements, zones déclencheuses, volcan, craft.
//
// Architecture (tout passe par le bus de signaux, aucun couplage direct entre briques) :
//
//   StoryZone ──story:<x>──▶ StoryScript ──emit──▶ Volcano ──volcano:*──▶ StoryScript ──banner──▶ UI
//                                                     │
//                                                     └─ briques balistiques ─▶ blocs solides (tag volcanic)
//   Service craft (setup) : inventaire ◀ item:collected / minage [X] ; recettes [C] ─▶ blocs posés, craft:<id>
//
// DSL de StoryScript (une règle par ligne, # = commentaire) :
//   <signal> [+<délai>] > <action> <arguments>
//   signal : nom de signal du bus, ou « start » (début du Play)
//   actions : banner <texte> | emit <signal> | give <objet> <quantité> | take <objet> <quantité>
//   suffixe « once » sur le signal : la règle ne se déclenche qu'une fois (ex: « story:volcan once > ... »)

import { RECIPES as ARCANA_RECIPES } from '../src/arcana.js';
import { NIGHT_RECIPES } from '../src/nightfall.js';
import { WILD_RECIPES } from '../src/wilds.js';

const LAVA_TILE = 15; // cellule LAVA de l'atlas de tuiles, repeinte au setup (lave animée en veines) et restaurée au teardown
const TILE_IDS = {
  GRASS_TOP: 0, GRASS_SIDE: 1, DIRT: 2, STONE: 3, COBBLE: 4, PLANKS: 5, BRICK: 6, CRATE: 7,
  WATER: 8, SAND: 9, LEAVES: 10, SNOW: 11, LAVA: LAVA_TILE,
};

const CSS = `
.m25d-nar { position:absolute; inset:0; pointer-events:none; font-family:"IBM Plex Mono","Consolas",monospace; color:#e8e2cc; }
.m25d-banner { position:absolute; top:50px; left:50%; transform:translateX(-50%); max-width:min(620px,90%);
  background:#0a0a0e; border:2px solid #c8a84b; box-shadow:4px 4px 0 #000; padding:7px 14px; font-size:13px; text-align:center; }
.m25d-banner[hidden] { display:none; }
.m25d-inv { position:absolute; right:10px; bottom:10px; background:rgba(10,10,14,.9); border:1px solid #c8a84b;
  padding:4px 9px; font-size:12px; display:flex; flex-wrap:wrap; gap:4px 12px; align-items:center; max-width:min(720px,calc(100% - 20px)); }
.m25d-inv span { white-space:nowrap; }
.m25d-inv b { color:#c8a84b; font-weight:400; }
.m25d-inv .k { color:#8a8678; }
.m25d-craft { position:absolute; right:10px; bottom:42px; width:300px; background:#0a0a0e; border:2px solid #c8a84b;
  box-shadow:4px 4px 0 #000; padding:8px; pointer-events:auto; font-size:12px; }
.m25d-craft[hidden] { display:none; }
.m25d-craft h4 { margin:0 0 6px; font-weight:400; color:#c8a84b; letter-spacing:.15em; font-size:10px; text-transform:uppercase; }
.m25d-craft button { display:grid; grid-template-columns:18px 1fr auto; gap:8px; width:100%; text-align:left; margin:0 0 4px;
  background:#16161e; color:#e8e2cc; border:1px solid #3a3a4a; font:inherit; padding:5px 7px; cursor:pointer; }
.m25d-craft button:hover:not(:disabled) { border-color:#c8a84b; color:#c8a84b; }
.m25d-craft button:disabled { opacity:.45; cursor:default; }
.m25d-craft .cost { color:#8a8678; font-size:11px; }
`;

const RECIPES_DEFAULT = [
  'Hache : bois*3 + pierre*1 -> item hache 1',
  'Pioche : bois*2 + minerai*2 -> item pioche 1',
  'Épée : bois*1 + minerai*3 -> item epee 1',
  'Bouclier : bois*2 + minerai*1 -> item bouclier 1',
  'Baguette : bois*1 + minerai*1 + gelee*2 -> item baguette 1',
  'Bateau : bois*8 + gelee*1 -> item bateau 1',
  ...ARCANA_RECIPES,
  ...NIGHT_RECIPES,
  ...WILD_RECIPES,
  'Plancher : bois*2 -> block PLANKS 1 0.25 1',
  'Marche : brique*2 -> block BRICK 1 0.5 1',
  'Mur : brique*4 -> block BRICK 1 1 1',
  'Passerelle : brique*2 + coin*2 -> block PLANKS 2 0.25 1',
  'Bloc de lave : brique*6 + coin*3 -> block LAVA 1 1 1',
].join('\n');

/* ======================================================================== */
/* Parsers (purs, exportés pour les tests)                                  */
/* ======================================================================== */
const slug = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** « Nom : a*2 + b*1 -> block TILE sx sy sz » | « Nom : a*2 -> item nom qté » */
/** Objets retirés de l'atelier. */
export const RETIRED_ITEMS = new Set(['mecha']);

export function parseRecipes(text) {
  const recipes = [];
  const errors = [];
  String(text).split(/\r?\n/).forEach((raw, i) => {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) return;
    const m = /^(.+?)\s*:\s*(.+?)\s*->\s*(block|item)\s+(.+)$/i.exec(line);
    if (!m) { errors.push(`recette ${i + 1} illisible`); return; }
    const cost = {};
    for (const part of m[2].split('+')) {
      const c = /^\s*([\p{L}\w-]+)\s*\*\s*(\d+)\s*$/u.exec(part);
      if (!c) { errors.push(`recette ${i + 1} : ingrédient « ${part.trim()} »`); return; }
      cost[c[1].toLowerCase()] = (cost[c[1].toLowerCase()] || 0) + parseInt(c[2], 10);
    }
    const args = m[4].trim().split(/\s+/);
    let result;
    if (m[3].toLowerCase() === 'block') {
      const tile = TILE_IDS[(args[0] || '').toUpperCase()];
      const size = args.slice(1, 4).map(Number);
      if (tile === undefined || size.length !== 3 || size.some((v) => !(v > 0 && v <= 8))) {
        errors.push(`recette ${i + 1} : bloc invalide`);
        return;
      }
      result = { kind: 'block', tile, size };
    } else {
      const qty = parseInt(args[1] || '1', 10);
      if (!args[0] || !(qty > 0)) { errors.push(`recette ${i + 1} : objet invalide`); return; }
      result = { kind: 'item', item: args[0].toLowerCase(), qty };
      // Objets qui ne se fabriquent plus (recette d'une ancienne sauvegarde ignorée) : l'armure mécha se gagne
      // désormais en battant le Grand Squelette.
      if (RETIRED_ITEMS.has(result.item)) return;
    }
    const name = m[1].trim();
    recipes.push({ id: slug(name) || `r${i}`, name, cost, result });
  });
  return { recipes, errors };
}

/** Règles de StoryScript. */
export function parseStory(text) {
  const rules = [];
  const errors = [];
  String(text).split(/\r?\n/).forEach((raw, i) => {
    const line = raw.replace(/^\s*#.*$/, '').trim();
    if (!line) return;
    const m = /^([\w:*.-]+)(\s+once)?(?:\s*\+\s*(\d+(?:\.\d+)?)s?)?\s*>\s*(banner|emit|give|take)\s*(.*)$/i.exec(line);
    if (!m) { errors.push(`ligne ${i + 1} illisible`); return; }
    rules.push({
      signal: m[1], once: !!m[2], delay: m[3] ? parseFloat(m[3]) : 0,
      action: m[4].toLowerCase(), arg: m[5].trim(), fired: false,
    });
  });
  return { rules, errors };
}

/* ======================================================================== */
/* Tuile de lave procédurale                                                */
/* ======================================================================== */
function lavaTile() {
  const N = 16;
  const d = new Uint8ClampedArray(N * N * 4);
  let s = 0x9e3779b9;
  const rnd = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      // Veines : somme de deux sinus quantifiée → fissures incandescentes sur croûte sombre.
      const v = Math.sin(x * 0.9 + Math.sin(y * 0.7) * 2) + Math.sin(y * 1.1 + x * 0.3);
      const hot = v > 1.1 ? 2 : v > 0.55 ? 1 : 0;
      const pal = [[74, 26, 22], [214, 74, 32], [255, 196, 72]][hot];
      const j = rnd() < 0.15 ? -18 : 0;
      const i = (y * N + x) * 4;
      d[i] = Math.max(0, pal[0] + j); d[i + 1] = Math.max(0, pal[1] + j); d[i + 2] = Math.max(0, pal[2] + j); d[i + 3] = 255;
    }
  }
  return d;
}

/* ======================================================================== */
/* Service : bannière + inventaire + craft + minage                         */
/* ======================================================================== */
let svc = null;

function el(doc, tag, cls, text) {
  const e = doc.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function showBanner(text, seconds = 4.5) {
  if (!svc) return;
  svc.banner.full = text;
  svc.banner.shown = 0;
  svc.banner.acc = 0;
  svc.banner.ttl = seconds + text.length / 45;
  svc.banner.el.textContent = '';
  svc.banner.el.hidden = false;
}

function addItem(item, qty) {
  if (!svc || !item || !Number.isFinite(qty)) return;
  const next = Math.max(0, (svc.inventory.get(item) || 0) + qty);
  if (next === 0) svc.inventory.delete(item); else svc.inventory.set(item, next);
  svc.ctx.signals.emit('inventory:changed', { item, qty: next, inventory: Object.fromEntries(svc.inventory) });
  renderInventory();
}

/** Recettes = réglages + recettes ajoutées par d'autres plugins (créateur d'objets…), sans doublon d'identifiant. */
function mergeRecipes() {
  const seen = new Set(svc.base.map((r) => r.id));
  const out = [...svc.base];
  for (const list of svc.extra.values()) for (const r of list) if (!seen.has(r.id)) { seen.add(r.id); out.push(r); }
  svc.recipes = out;
}

function canCraft(r) {
  return Object.entries(r.cost).every(([k, n]) => (svc.inventory.get(k) || 0) >= n);
}

function renderInventory() {
  if (!svc) return;
  const doc = svc.doc;
  const items = Array.from(svc.inventory.entries());
  const parts = items.length ? items.map(([k, n]) => {
    const s = el(doc, 'span');
    s.append(el(doc, 'b', null, String(n)), ` ${itemLabel(k)}`);
    return s;
  }) : [el(doc, 'span', 'k', 'inventaire vide')];
  svc.inv.replaceChildren(...parts, el(doc, 'span', 'k', `[${keyLabel(svc.settings.mineKey)}] miner · [${keyLabel(svc.settings.craftKey)}] fabriquer`));
  if (!svc.craft.hidden) renderCraft();
}

/** Nom affiché d'un objet : libellé déclaré par un plugin (inventory.label), sinon son identifiant. */
function itemLabel(k) { const f = svc && svc.labels; if (!f) return k; for (const fn of f) { const t = fn(k); if (t) return t; } return k; }

function keyLabel(code) { return code.replace(/^Key|^Digit/, ''); }

function renderCraft() {
  const doc = svc.doc;
  const list = svc.recipes.map((r, i) => {
    const b = el(doc, 'button');
    b.type = 'button';
    b.disabled = !canCraft(r);
    b.append(
      el(doc, 'span', 'k', String(i + 1)),
      el(doc, 'span', null, r.name),
      el(doc, 'span', 'cost', Object.entries(r.cost).map(([k, n]) => `${n} ${k}`).join(' + ')),
    );
    b.addEventListener('click', () => craft(r));
    return b;
  });
  svc.craft.replaceChildren(el(doc, 'h4', null, 'Fabrication'), ...list);
}

/** Direction de regard du joueur dans le plan XZ (sprite orienté selon l'axe droit de la caméra). */
function facing(player, camera) {
  const r = camera.rightXZ;
  const s = player.sprite && player.sprite.flipX ? -1 : 1;
  const v = player.body ? player.body.velocity : null;
  if (v && Math.hypot(v[0], v[2]) > 0.5) {
    const l = Math.hypot(v[0], v[2]);
    return [v[0] / l, v[2] / l];
  }
  return [r[0] * s, r[2] * s];
}

function craft(r) {
  if (!svc || !canCraft(r)) return false;
  const { engine, camera, physics } = svc.ctx;
  const player = engine.findByTag('player');
  if (r.result.kind === 'block') {
    if (!player) return false;
    const [fx, fz] = facing(player, camera);
    const [sx, sy, sz] = r.result.size;
    // Distance en norme infinie : le bloc (AABB) doit dégager le corps même en diagonale, marge d'arrondi de grille incluse.
    const rad0 = player.body ? player.body.radius : 0.3;
    const reach = (rad0 + Math.max(sx, sz) / 2 + 0.3) / Math.max(Math.abs(fx), Math.abs(fz), 1e-3);
    const snap = (v, half) => Math.round((v - half) * 2) / 2 + half; // bords alignés sur la grille de 0,5
    const x = snap(player.position[0] + fx * reach, (sx / 2) % 0.5);
    const z = snap(player.position[2] + fz * reach, (sz / 2) % 0.5);
    const g = physics.groundBelow(x, player.position[1] + 1.5, z, 30);
    const y = (g ?? 0) + sy / 2;
    // Refus si le bloc recouvrirait le joueur (évite de l'emmurer).
    const p = player.position, rad = player.body ? player.body.radius : 0.3, hh = player.body ? player.body.height : 0.9;
    const overlap = Math.abs(p[0] - x) < sx / 2 + rad && Math.abs(p[2] - z) < sz / 2 + rad && p[1] < y + sy / 2 && p[1] + hh > y - sy / 2;
    if (overlap) { showBanner('Pas assez de place devant toi.', 2); return false; }
    engine.createEntity({
      kind: 'block', name: `${r.id}_fabrique`, tags: ['crafted'], position: [x, y, z], size: [sx, sy, sz],
      tiles: [r.result.tile, r.result.tile, r.result.tile],
    });
  }
  for (const [k, n] of Object.entries(r.cost)) addItem(k, -n);
  if (r.result.kind === 'item') addItem(r.result.item, r.result.qty);
  svc.ctx.signals.emit(`craft:${r.id}`, { recipe: r });
  svc.ctx.signals.emit('craft:done', { recipe: r });
  return true;
}

function mine() {
  const { engine } = svc.ctx;
  const player = engine.findByTag('player');
  if (!player) return false;
  let best = null, bestD = 1.7 * 1.7;
  for (const b of engine.findAllByTag('volcanic')) {
    if (b.hasTag('flying')) continue;
    const dx = b.position[0] - player.position[0], dz = b.position[2] - player.position[2];
    const dy = b.position[1] - (player.position[1] + 0.4);
    const d = dx * dx + dz * dz + dy * dy * 0.5;
    if (d < bestD) { bestD = d; best = b; }
  }
  if (!best) return false;
  engine.removeEntity(best);
  addItem('brique', 1);
  svc.ctx.signals.emit('volcano:mined', { entity: best });
  return true;
}

/* ======================================================================== */
/* Définition du plugin                                                     */
/* ======================================================================== */
export default {
  id: 'narrative',
  name: 'Narratif · craft · volcan',
  version: '1.0.0',
  settings: {
    recipes: { type: 'text', default: RECIPES_DEFAULT, label: 'Recettes' },
    craftKey: { type: 'string', default: 'KeyC', label: 'Touche fabrication' },
    mineKey: { type: 'string', default: 'KeyX', label: 'Touche minage' },
  },

  setup(ctx, settings) {
    const doc = ctx.overlay.ownerDocument;
    const root = el(doc, 'div', 'm25d-nar');
    const banner = el(doc, 'div', 'm25d-banner');
    banner.hidden = true;
    const inv = el(doc, 'div', 'm25d-inv');
    const craftPanel = el(doc, 'div', 'm25d-craft');
    craftPanel.hidden = true;
    root.append(banner, inv, craftPanel);
    root.hidden = true;
    ctx.overlay.appendChild(root);
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];

    const tiles = ctx.engine.tiles;
    const savedTile = tiles.readCell(LAVA_TILE);
    tiles.writeCell(LAVA_TILE, lavaTile(), ctx.renderer);

    const parsed = parseRecipes(settings.recipes);
    parsed.errors.forEach((e) => ctx.log(e));
    svc = {
      ctx, doc, root, sheet, settings, savedTile, inv, craft: craftPanel, recipes: parsed.recipes, base: parsed.recipes, extra: new Map(),
      inventory: new Map(), labels: [], banner: { el: banner, full: '', shown: 0, acc: 0, ttl: 0 },
    };

    // Service partagé : les autres plugins (RPG, guide) lisent et modifient l'inventaire par cette API.
    ctx.engine.services.set('inventory', {
      count: (item) => (svc ? svc.inventory.get(String(item).toLowerCase()) || 0 : 0),
      add: (item, qty) => addItem(String(item).toLowerCase(), Number(qty)),
      all: () => (svc ? Object.fromEntries(svc.inventory) : {}),
      banner: (text, seconds) => showBanner(String(text), seconds),
      /** Déclare un nommeur d'objets : fn(id) → libellé ou null (accessoires, cristaux…). */
      addLabeler: (fn) => { if (typeof fn === 'function') { svc.labels.push(fn); renderInventory(); } return () => { if (svc) svc.labels = svc.labels.filter((f) => f !== fn); }; },
      labelOf: (item) => itemLabel(String(item)),
      /** Recettes supplémentaires d'une source (remplace les précédentes de cette source). Retourne les erreurs. */
      setExtraRecipes: (source, text) => {
        if (!svc) return [];
        const parsed = parseRecipes(String(text || ''));
        if (parsed.recipes.length) svc.extra.set(String(source), parsed.recipes); else svc.extra.delete(String(source));
        mergeRecipes();
        renderInventory();
        return parsed.errors;
      },
      recipes: () => (svc ? svc.recipes.map((r) => ({ id: r.id, name: r.name, cost: { ...r.cost }, result: { ...r.result } })) : []),
      /** Fabrique la première recette qui donne cet objet (mêmes règles que l'atelier). Retourne true si c'est fait. */
      craftItem: (item) => { if (!svc) return false; const r = svc.recipes.find((x) => x.result.item === String(item)); return r ? !!craft(r) : false; },
      /** Panneau d'atelier ouvert : les chiffres 1-9 servent alors aux recettes. */
      get craftOpen() { return !!(svc && !svc.craft.hidden); },
    });
    ctx.on('narrative:banner', ({ text, seconds }) => showBanner(String(text), seconds));
    ctx.on('inventory:give', ({ item, qty }) => addItem(String(item).toLowerCase(), Number(qty)));
    ctx.on('item:collected', ({ kind, value }) => addItem(String(kind || 'objet').toLowerCase(), Number(value) || 1));
    // Partie sauvegardée : l'inventaire voyage avec elle.
    ctx.on('game:save', ({ state }) => { state.narrative = { inventory: Object.fromEntries(svc.inventory) }; });
    ctx.on('game:load', ({ state }) => {
      svc.inventory.clear();
      const inv = state.narrative && state.narrative.inventory;
      if (inv && typeof inv === 'object') {
        for (const [k, n] of Object.entries(inv)) { const q = Math.floor(Number(n)); if (q > 0) svc.inventory.set(String(k).toLowerCase(), q); }
      }
      svc.craft.hidden = true;
      svc.banner.el.hidden = true;
      renderInventory();
      ctx.signals.emit('inventory:changed', { item: null, qty: 0, inventory: Object.fromEntries(svc.inventory) });
    });
    ctx.on('engine:mode', ({ mode }) => {
      svc.inventory.clear();
      svc.banner.el.hidden = true;
      svc.craft.hidden = true;
      root.hidden = mode !== 'play';
      renderInventory();
    });
    ctx.on('engine:update', ({ dt, mode }) => {
      if (mode !== 'play') return;
      const input = ctx.input;
      if (input.wasPressed(svc.settings.mineKey) && mine()) input.consume(svc.settings.mineKey); // laisse la touche aux autres plugins si rien à miner
      if (input.wasPressed(svc.settings.craftKey)) {
        svc.craft.hidden = !svc.craft.hidden;
        if (!svc.craft.hidden) renderCraft();
      }
      if (!svc.craft.hidden) {
        for (let i = 0; i < Math.min(9, svc.recipes.length); i++) {
          if (input.wasPressed(`Digit${i + 1}`)) craft(svc.recipes[i]);
        }
      }
      const b = svc.banner;
      if (!b.el.hidden) {
        if (b.shown < b.full.length) {
          b.acc += dt * 50;
          const n = Math.min(b.full.length, Math.floor(b.acc));
          if (n !== b.shown) { b.shown = n; b.el.textContent = b.full.slice(0, n); }
        } else if ((b.ttl -= dt) <= 0) {
          b.el.hidden = true;
        }
      }
    });
    renderInventory();
  },

  onSettingsChange(settings, ctx) {
    if (!svc) return;
    svc.settings = settings;
    const parsed = parseRecipes(settings.recipes);
    parsed.errors.forEach((e) => ctx.log(e));
    svc.base = parsed.recipes;
    mergeRecipes();
    renderInventory();
  },

  teardown(ctx) {
    if (!svc) return;
    ctx.engine.services.delete('inventory');
    svc.ctx.engine.tiles.writeCell(LAVA_TILE, svc.savedTile, ctx.renderer);
    svc.root.remove();
    svc.doc.adoptedStyleSheets = svc.doc.adoptedStyleSheets.filter((s) => s !== svc.sheet);
    svc = null;
  },

  nodes: [
    /* -------------------------------------------------------------- StoryScript */
    {
      type: 'StoryScript',
      label: 'Script narratif',
      schema: {
        script: {
          type: 'text',
          default: 'start > banner Il était une fois…\nstory:exemple once > emit volcano:wake',
        },
      },
      create(entity, props, ctx) {
        let rules = [];
        let timers = [];
        let offs = [];
        const run = (r, payload) => {
          switch (r.action) {
            case 'banner': ctx.signals.emit('narrative:banner', { text: r.arg, source: entity }); break;
            case 'emit': if (r.arg) ctx.signals.emit(r.arg.split(/\s+/)[0], { source: entity, trigger: payload }); break;
            case 'give':
            case 'take': {
              const [item, q] = r.arg.split(/\s+/);
              const qty = (parseInt(q || '1', 10) || 1) * (r.action === 'take' ? -1 : 1);
              ctx.signals.emit('inventory:give', { item, qty });
              break;
            }
            default: break;
          }
        };
        const fire = (r, payload) => {
          if (r.once && r.fired) return;
          r.fired = true;
          if (r.delay > 0) timers.push({ t: r.delay, r, payload });
          else run(r, payload);
        };
        const bind = () => {
          offs.forEach((off) => off());
          offs = [];
          timers = [];
          const parsed = parseStory(props.script);
          parsed.errors.forEach((e) => ctx.log(`${entity.name} : ${e}`));
          rules = parsed.rules;
          const bySignal = new Map();
          for (const r of rules) {
            if (r.signal === 'start') continue;
            if (!bySignal.has(r.signal)) bySignal.set(r.signal, []);
            bySignal.get(r.signal).push(r);
          }
          for (const [sig, list] of bySignal) offs.push(ctx.on(sig, (p) => list.forEach((r) => fire(r, p))));
        };
        bind();
        let resumed = false;
        return {
          // Partie reprise : les règles « start » ne rejouent pas, les « once » déjà déclenchées restent consommées.
          start() { if (!resumed) rules.filter((r) => r.signal === 'start').forEach((r) => fire(r, null)); },
          saveState() {
            return {
              fired: rules.flatMap((r, i) => (r.fired ? [i] : [])),
              timers: timers.map((tm) => ({ i: rules.indexOf(tm.r), t: tm.t })).filter((tm) => tm.i >= 0),
            };
          },
          loadState(st) {
            resumed = true;
            for (const i of st.fired || []) if (rules[i]) rules[i].fired = true;
            timers = (st.timers || []).filter((tm) => rules[tm.i]).map((tm) => ({ t: Number(tm.t) || 0, r: rules[tm.i], payload: null }));
          },
          onPropsChanged(p) { props = p; bind(); },
          update(dt) {
            if (timers.length === 0) return;
            const due = [];
            timers = timers.filter((tm) => ((tm.t -= dt) > 0 ? true : (due.push(tm), false)));
            due.forEach((tm) => run(tm.r, tm.payload));
          },
          destroy() { offs.forEach((off) => off()); },
        };
      },
    },

    /* -------------------------------------------------------------- StoryZone */
    {
      type: 'StoryZone',
      label: 'Zone déclencheuse',
      schema: {
        signal: { type: 'string', default: 'story:zone' },
        radius: { type: 'number', default: 3, min: 0.2, max: 50, step: 0.1 },
        once: { type: 'bool', default: true },
        exitSignal: { type: 'string', default: '' },
      },
      create(entity, props, ctx) {
        let inside = false;
        let done = false;
        return {
          saveState() { return { inside, done }; },
          loadState(st) { inside = !!st.inside; done = !!st.done; },
          onPropsChanged(p) { props = p; },
          update() {
            if (done) return;
            const player = ctx.engine.findByTag('player');
            if (!player) return;
            const dx = player.position[0] - entity.position[0];
            const dz = player.position[2] - entity.position[2];
            const now = dx * dx + dz * dz <= props.radius * props.radius;
            if (now && !inside) {
              ctx.signals.emit(props.signal, { zone: entity, player });
              if (props.once) done = true;
            } else if (!now && inside && props.exitSignal) {
              ctx.signals.emit(props.exitSignal, { zone: entity, player });
            }
            inside = now;
          },
        };
      },
    },

    /* -------------------------------------------------------------- Volcano */
    {
      type: 'Volcano',
      label: 'Volcan',
      schema: {
        wakeSignal: { type: 'string', default: 'volcano:wake' },
        autoStart: { type: 'bool', default: false },
        rumbleTime: { type: 'number', default: 1.5, min: 0, max: 10, step: 0.1 },
        riseTime: { type: 'number', default: 3, min: 0.2, max: 20, step: 0.1 },
        bricks: { type: 'int', default: 26, min: 0, max: 300 },
        rate: { type: 'number', default: 5, min: 0.5, max: 60, step: 0.5 },
        minSpeed: { type: 'number', default: 2.5, min: 0, max: 30, step: 0.1 },
        maxSpeed: { type: 'number', default: 6.5, min: 0, max: 30, step: 0.1 },
        upSpeed: { type: 'number', default: 11, min: 1, max: 40, step: 0.5 },
        eruptions: { type: 'int', default: 2, min: 1, max: 20 },
        pause: { type: 'number', default: 5, min: 0, max: 60, step: 0.5 },
        shake: { type: 'number', default: 0.12, min: 0, max: 1, step: 0.01 },
        knockback: { type: 'number', default: 7, min: 0, max: 30, step: 0.5 },
      },
      create(entity, props, ctx) {
        const { engine, physics, camera, signals } = ctx;
        const anchor = Float32Array.from(entity.position);
        // Cône en 3 étages (taille, centre final relatif à l'ancre).
        const LAYERS = [
          { size: [4, 1.4, 4], y: 0.7, tiles: [TILE_IDS.STONE, TILE_IDS.STONE, TILE_IDS.STONE], tint: '#6e5c56' },
          { size: [2.6, 1.0, 2.6], y: 1.9, tiles: [TILE_IDS.STONE, TILE_IDS.STONE, TILE_IDS.STONE], tint: '#5c4a46' },
          { size: [1.6, 0.5, 1.6], y: 2.65, tiles: [LAVA_TILE, TILE_IDS.STONE, TILE_IDS.STONE], tint: '#ffffff' },
        ];
        const TOP = 2.9;
        const parts = [];
        const flying = [];
        let state = 'dormant'; // dormant → rumble → rise → erupt ↔ pause → spent
        let t = 0;
        let spawned = 0;
        let spawnAcc = 0;
        let eruption = 0;
        let seed = (entity.id * 2654435761) >>> 0;
        const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
        const bmin = new Float32Array(3), bmax = new Float32Array(3);

        const placeParts = (k) => { // k ∈ [0,1] : 0 = enfoui, 1 = sorti
          const off = (1 - k) * (TOP + 0.2);
          parts.forEach((e, i) => {
            const L = LAYERS[i];
            e.position[0] = anchor[0]; e.position[1] = anchor[1] + L.y - off; e.position[2] = anchor[2];
            e.getBounds(bmin, bmax);
            physics.setStatic(e.id, bmin, bmax, e);
          });
          engine.blocksDirty = true;
        };

        const wake = () => {
          if (state !== 'dormant') return;
          state = props.rumbleTime > 0 ? 'rumble' : 'rise';
          t = 0;
          parts.forEach((e) => { e.visible = true; });
          engine.blocksDirty = true;
          signals.emit('volcano:rumble', { volcano: entity });
        };

        const spawnBrick = () => {
          const a = rnd() * Math.PI * 2;
          const sp = props.minSpeed + rnd() * Math.max(0, props.maxSpeed - props.minSpeed);
          const e = engine.createEntity({
            kind: 'block', name: 'brique_volcanique', tags: ['volcanic', 'flying'], transient: true, // sauvegardée seulement une fois posée
            position: [anchor[0] + Math.cos(a) * 0.3, anchor[1] + TOP + 0.35, anchor[2] + Math.sin(a) * 0.3],
            size: [0.5, 0.5, 0.5], tiles: [TILE_IDS.BRICK, TILE_IDS.BRICK, TILE_IDS.BRICK], tint: '#ffb27a', solid: false,
          });
          flying.push({ e, v: [Math.cos(a) * sp, props.upSpeed * (0.8 + rnd() * 0.4), Math.sin(a) * sp], hitPlayer: false });
        };

        const land = (f) => {
          const e = f.e;
          const p = e.position;
          // Alignement sur la grille de 0,5 : les briques s'empilent proprement.
          p[0] = Math.floor(p[0] * 2) / 2 + 0.25;
          p[2] = Math.floor(p[2] * 2) / 2 + 0.25;
          const g = physics.groundBelow(p[0], p[1] + 0.6, p[2], 40, 0.2);
          if (g === null) { engine.removeEntity(e); return; }
          p[1] = g + 0.25;
          const player = engine.findByTag('player');
          if (player) {
            const q = player.position;
            const r = player.body ? player.body.radius : 0.3, h = player.body ? player.body.height : 0.9;
            if (Math.abs(q[0] - p[0]) < 0.25 + r && Math.abs(q[2] - p[2]) < 0.25 + r && q[1] < p[1] + 0.25 && q[1] + h > p[1] - 0.25) {
              // Atterrit sur le joueur : attrapée au vol plutôt que de l'emmurer.
              engine.removeEntity(e);
              signals.emit('inventory:give', { item: 'brique', qty: 1 });
              return;
            }
          }
          e.tags.delete('flying');
          e.transient = false;
          e.tint = '#c9704f';
          e.solid = true;
          engine.notifyChanged(e);
          signals.emit('volcano:brick-landed', { entity: e });
        };

        const updateFlying = (dt) => {
          const gravity = physics.gravity;
          const player = engine.findByTag('player');
          for (let i = flying.length - 1; i >= 0; i--) {
            const f = flying[i];
            const p = f.e.position;
            if (!engine.byId.has(f.e.id)) { flying.splice(i, 1); continue; }
            f.v[1] += gravity * dt;
            // Sous-pas : déplacement ≤ 0,2 par sous-pas → pas de tunnel à travers un bloc de 0,25.
            const dist = Math.hypot(f.v[0], f.v[1], f.v[2]) * dt;
            const n = Math.max(1, Math.ceil(dist / 0.2));
            let landed = false;
            for (let k = 0; k < n && !landed; k++) {
              p[0] += f.v[0] * dt / n; p[1] += f.v[1] * dt / n; p[2] += f.v[2] * dt / n;
              if (f.v[1] < 0) {
                const hits = physics.query(p[0] - 0.24, p[1] - 0.25, p[2] - 0.24, p[0] + 0.24, p[1] + 0.25, p[2] + 0.24);
                if (hits.length > 0) landed = true;
              }
            }
            if (player && !f.hitPlayer && player.body) {
              const q = player.position;
              const dx = q[0] - p[0], dz = q[2] - p[2], dy = q[1] + 0.45 - p[1];
              if (dx * dx + dz * dz + dy * dy < 0.5) {
                f.hitPlayer = true;
                const l = Math.hypot(dx, dz) || 1;
                player.body.velocity[0] += (dx / l) * props.knockback;
                player.body.velocity[2] += (dz / l) * props.knockback;
                player.body.velocity[1] = Math.max(player.body.velocity[1], props.knockback * 0.6);
                signals.emit('volcano:hit', { player, brick: f.e });
              }
            }
            if (landed) { flying.splice(i, 1); land(f); } else if (p[1] < physics.killY) { flying.splice(i, 1); engine.removeEntity(f.e); }
          }
          if (flying.length) engine.blocksDirty = true;
        };

        const shakeCamera = (amp) => {
          if (amp <= 0) return;
          camera.pivot[0] += (rnd() - 0.5) * amp;
          camera.pivot[1] += (rnd() - 0.5) * amp * 0.6;
          camera.pivot[2] += (rnd() - 0.5) * amp;
        };

        return {
          start() {
            entity.visible = false; // l'ancre n'est qu'un repère d'édition
            LAYERS.forEach((L, i) => {
              parts.push(engine.createEntity({
                kind: 'block', name: `volcan_${i}`, tags: ['volcano'], visible: false, transient: true, // reconstruit à chaque lancement
                position: [anchor[0], anchor[1] + L.y - TOP - 0.2, anchor[2]], size: L.size, tiles: L.tiles, tint: L.tint,
              }));
            });
            ctx.on(props.wakeSignal, wake);
            if (state === 'dormant') {
              placeParts(0);
              if (props.autoStart) wake();
            } else {
              // Reprise d'une partie : le cône est déjà (partiellement) sorti.
              parts.forEach((e) => { e.visible = true; });
              const k = state === 'rumble' ? 0 : state === 'rise' ? Math.min(1, t / props.riseTime) : 1;
              placeParts(state === 'rise' ? 1 - (1 - k) * (1 - k) * (1 - k) : k);
            }
          },
          saveState() { return { state, t, eruption, spawned, spawnAcc, seed }; },
          loadState(st) {
            if (['dormant', 'rumble', 'rise', 'erupt', 'pause', 'spent'].includes(st.state)) state = st.state;
            t = Number(st.t) || 0;
            eruption = st.eruption | 0;
            spawned = st.spawned | 0;
            spawnAcc = Number(st.spawnAcc) || 0;
            if (Number.isFinite(st.seed)) seed = st.seed >>> 0;
          },
          onPropsChanged(p) { props = p; },
          update(dt) {
            t += dt;
            switch (state) {
              case 'rumble':
                shakeCamera(props.shake * 0.6);
                if (t >= props.rumbleTime) { state = 'rise'; t = 0; }
                break;
              case 'rise': {
                const k = Math.min(1, t / props.riseTime);
                placeParts(1 - (1 - k) * (1 - k) * (1 - k)); // ease-out cubique
                shakeCamera(props.shake);
                if (k >= 1) {
                  parts.forEach((e) => engine.notifyChanged(e));
                  state = 'erupt'; t = 0; spawned = 0; spawnAcc = 0; eruption = 1;
                  signals.emit('volcano:erupt', { volcano: entity, eruption });
                }
                break;
              }
              case 'erupt':
                shakeCamera(props.shake * 0.5);
                spawnAcc += dt * props.rate;
                while (spawnAcc >= 1 && spawned < props.bricks) { spawnAcc -= 1; spawned++; spawnBrick(); }
                if (spawned >= props.bricks) {
                  if (eruption < props.eruptions) { state = 'pause'; t = 0; } else { state = 'spent'; signals.emit('volcano:dormant', { volcano: entity }); }
                }
                break;
              case 'pause':
                if (t >= props.pause) {
                  state = 'erupt'; t = 0; spawned = 0; spawnAcc = 0; eruption++;
                  signals.emit('volcano:erupt', { volcano: entity, eruption });
                }
                break;
              default: break;
            }
            updateFlying(dt);
          },
          destroy() {
            entity.visible = true;
            entity.position.set(anchor);
          },
        };
      },
    },
  ],
};
