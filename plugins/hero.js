// plugins/hero.js — Équipement du héros, objets visibles en main, bouclier, baguette magique,
// et actions sur le terrain : Creuser, Miner, Construire.
//
// Dépendances (toutes optionnelles, testées à l'usage) : services 'inventory' (narrative),
// 'skills' (rpg : strike, add), 'terrain' (adjustCell, materialAt), 'fx' (world-events).
//
// Équipement : les outils possédés (inventaire) forment la barre d'objets ; un seul est « en main ».
//   épée     → attaque au corps à corps (G), bonus de dégâts (géré par rpg)
//   baguette → G lance un projectile magique (rpg émet rpg:cast, ce plugin crée le projectile)
//   pioche   → permet de creuser la pierre et la neige
//   hache    → bonus de récolte du bois (géré par rpg / Harvestable)
//   bouclier → toujours porté une fois fabriqué : bloque les coups venant de face (rpg:before-damage)
// Touches : 1-5 choisir l'objet (atelier fermé), V creuser, B construire, X miner (si rien d'autre à miner).
// Signaux émis : equipment:changed { equipped, owned }, hero:dig { material, cell }, hero:build { material },
//                hero:block { from }, hero:bolt-hit { entity }.

export const TOOLS = Object.freeze([
  { id: 'epee', label: 'Épée', anim: 'item_epee', cell: 30 },
  { id: 'baguette', label: 'Baguette', anim: 'item_baguette', cell: 34 },
  { id: 'pioche', label: 'Pioche', anim: 'item_pioche', cell: 32 },
  { id: 'hache', label: 'Hache', anim: 'item_hache', cell: 33 },
  { id: 'bouclier', label: 'Bouclier', anim: 'item_bouclier', cell: 31 },
]);
const HELD = TOOLS.filter((t) => t.id !== 'bouclier');
/** Matières qu'on peut creuser sans pioche ; les autres l'exigent. */
const SOFT = new Set(['terre', 'sable']);
/** Ordre de préférence des matériaux pour construire. */
const BUILD_ORDER = ['terre', 'sable', 'pierre', 'neige'];

/** Direction de regard dans le plan XZ : le sprite regarde vers l'axe droit de la caméra (miroir si flipX). */
export function facingXZ(flipX, rightXZ) { return flipX ? [-rightXZ[0], -rightXZ[2]] : [rightXZ[0], rightXZ[2]]; }

/** Le coup vient-il de face ? (cosinus entre regard et direction de l'attaquant > seuil). */
export function isFrontal(face, playerPos, from, threshold = 0.25) {
  const dx = from[0] - playerPos[0], dz = from[2] - playerPos[2];
  const l = Math.hypot(dx, dz);
  if (l < 1e-4) return false;
  return (dx * face[0] + dz * face[1]) / l > threshold;
}

let H = null;

const el = (doc, tag, props = {}, ...kids) => {
  const e = doc.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, String(v));
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) e.append(c);
  return e;
};

const CSS = `
.m25d-hero{position:absolute;inset:0;pointer-events:none;z-index:3;font:11px/1.2 "IBM Plex Mono",ui-monospace,Consolas,monospace;color:#e8e2cc}
.m25d-hero[hidden]{display:none}
.m25d-bar{position:absolute;left:10px;top:46px;display:flex;gap:4px;pointer-events:auto}
.m25d-bar button{position:relative;width:38px;height:38px;padding:2px;background:rgba(10,10,14,.88);border:1px solid #3a3a4a;cursor:pointer;touch-action:manipulation}
.m25d-bar button.sel{border:2px solid #c8a84b;padding:1px}
.m25d-bar button.passive{border-style:dashed;cursor:default}
.m25d-bar canvas{width:100%;height:100%;image-rendering:pixelated;display:block}
.m25d-bar kbd{position:absolute;right:1px;bottom:0;font:9px/1 inherit;color:#c8a84b}
`;

function inv() { return H && H.ctx.engine.services.get('inventory'); }
function banner(t, s = 2) { const i = inv(); if (i && i.banner) i.banner(t, s); }
function player() { return H.ctx.engine.findByTag('player'); }
function face(pl) { return facingXZ(pl.sprite.flipX, H.ctx.camera.rightXZ); }

/* --------------------------------------------------------------- Équipement */
function owned() {
  const i = inv();
  return i ? TOOLS.filter((t) => i.count(t.id) > 0).map((t) => t.id) : [];
}

function equip(id) {
  const own = owned();
  const next = id && own.includes(id) && HELD.some((t) => t.id === id) ? id : null;
  if (next === H.equipped) return;
  H.equipped = next;
  syncHeld();
  renderBar();
  H.ctx.signals.emit('equipment:changed', { equipped: H.equipped, owned: own });
}

/** Garde l'équipement cohérent avec l'inventaire (objet perdu → déséquipé ; premier outil → équipé). */
function reconcile() {
  const own = owned();
  if (H.equipped && !own.includes(H.equipped)) H.equipped = null;
  if (!H.equipped) {
    const first = HELD.find((t) => own.includes(t.id));
    if (first) H.equipped = first.id;
  }
  syncHeld();
  renderBar();
  H.ctx.signals.emit('equipment:changed', { equipped: H.equipped, owned: own });
}

/* --------------------------------------------------------------- Objets visibles sur le héros */
function ensureProp(key, anim, offset, size) {
  const { engine } = H.ctx;
  const pl = player();
  let e = H.props[key];
  if (!pl || !anim) {
    if (e) { engine.removeEntity(e); H.props[key] = null; }
    return;
  }
  if (!e || !engine.byId.has(e.id)) {
    e = engine.createEntity({ kind: 'actor', transient: true, name: `tenu_${key}`, tags: ['held'], position: Array.from(pl.position), sprite: { anim, size, shadow: false } });
    H.props[key] = e;
  }
  e.sprite.anim = anim;
  e.attach = { to: pl, offset: offset.slice(), mirror: true };
}

function syncHeld() {
  if (!H || H.ctx.engine.mode !== 'play') return;
  const tool = TOOLS.find((t) => t.id === H.equipped);
  ensureProp('main', tool ? tool.anim : null, [0.36, 0.34, 0.04], [0.62, 0.62]);
  const hasShield = owned().includes('bouclier');
  ensureProp('bouclier', hasShield ? 'item_bouclier' : null, SHIELD_SIDE, SHIELD_SIZE);
  if (H.props.bouclier) H.props.bouclier.sprite.size = SHIELD_SIZE.slice();
}

/** Bouclier porté au flanc (côté opposé à l'arme), levé devant le héros le temps d'une parade. */
const SHIELD_SIDE = [-0.24, 0.3, 0.06];
const SHIELD_GUARD = [0.3, 0.33, 0.09];
const SHIELD_SIZE = [0.72, 0.72];
const GUARD_TIME = 0.32;

function updateGuard(dt) {
  const e = H.props.bouclier;
  if (H.guard > 0) H.guard = Math.max(0, H.guard - dt);
  if (!e || !e.attach) return;
  // Montée rapide puis retour : k = sin(π·progression), 1 au milieu de la parade.
  const k = H.guard > 0 ? Math.sin((H.guard / GUARD_TIME) * Math.PI) : 0;
  for (let i = 0; i < 3; i++) e.attach.offset[i] = SHIELD_SIDE[i] + (SHIELD_GUARD[i] - SHIELD_SIDE[i]) * k;
}

function clearProps() {
  const { engine } = H.ctx;
  for (const k of Object.keys(H.props)) { if (H.props[k]) engine.removeEntity(H.props[k]); H.props[k] = null; }
}

/** Petit coup d'estoc visuel : l'objet avance puis revient. */
function jab() {
  const e = H.props.main;
  if (!e || !e.attach) return;
  H.jab = 0.14;
}

/* --------------------------------------------------------------- Barre d'objets */
function iconCanvas(cell) {
  const atlas = H.ctx.engine.sprites;
  const c = H.doc.createElement('canvas');
  c.width = atlas.cell; c.height = atlas.cell;
  const g = c.getContext('2d');
  if (g) g.putImageData(new ImageData(new Uint8ClampedArray(atlas.readCell(cell)), atlas.cell, atlas.cell), 0, 0);
  return c;
}

function renderBar() {
  if (!H) return;
  const own = owned();
  const doc = H.doc;
  const slots = TOOLS.filter((t) => own.includes(t.id)).map((t) => {
    const passive = t.id === 'bouclier';
    const idx = HELD.findIndex((h) => h.id === t.id);
    const b = el(doc, 'button', {
      type: 'button', class: `${t.id === H.equipped ? 'sel' : ''}${passive ? ' passive' : ''}`,
      title: passive ? `${t.label} (toujours porté : bloque les coups de face)` : `${t.label} — touche ${idx + 1}`,
      'aria-label': t.label, 'aria-pressed': passive ? null : String(t.id === H.equipped),
    }, iconCanvas(t.cell), passive ? null : el(doc, 'kbd', { text: String(idx + 1) }));
    if (!passive) b.addEventListener('pointerdown', (ev) => { ev.preventDefault(); equip(t.id); });
    return b;
  });
  H.bar.replaceChildren(...slots);
  H.bar.hidden = slots.length === 0;
}

/* --------------------------------------------------------------- Bouclier */
function onBeforeDamage(ev) {
  if (!H || ev.cancel || ev.cause !== 'hit' || !ev.from) return;
  const pl = player();
  if (!pl || !owned().includes('bouclier') || H.ctx.engine.mode !== 'play') return;
  if (H.jab > 0) return; // pendant une attaque, la garde est ouverte
  if (!isFrontal(face(pl), pl.position, ev.from)) return;
  ev.cancel = true;
  const fx = H.ctx.engine.services.get('fx');
  if (fx) fx.burst([pl.position[0], pl.position[1] + 0.5, pl.position[2]], { count: 5, tile: 4, tint: '#ffe9a8', speed: 3, life: 0.35, size: 0.08 });
  // Recul de l'assaillant et du héros (le choc est encaissé).
  if (pl.body) {
    const dx = pl.position[0] - ev.from[0], dz = pl.position[2] - ev.from[2];
    const l = Math.hypot(dx, dz) || 1;
    pl.body.velocity[0] = (dx / l) * 3; pl.body.velocity[2] = (dz / l) * 3;
  }
  H.guard = GUARD_TIME;
  H.ctx.signals.emit('hero:block', { from: ev.from });
}

/* --------------------------------------------------------------- Baguette */
function cast({ entity, damage }) {
  if (!H || !entity) return;
  const f = face(entity);
  const p = entity.position;
  const e = H.ctx.engine.createEntity({
    kind: 'actor', transient: true, name: 'eclair', tags: ['projectile'],
    position: [p[0] + f[0] * 0.5, p[1] + 0.5, p[2] + f[1] * 0.5], sprite: { anim: 'magic_bolt', size: [0.55, 0.55], shadow: false },
  });
  H.bolts.push({ e, v: [f[0] * 9, f[1] * 9], life: 1.1, damage: Math.max(1, damage | 0) });
  jab();
}

function updateBolts(dt) {
  const { engine, physics } = H.ctx;
  const skills = engine.services.get('skills');
  const fx = engine.services.get('fx');
  for (let i = H.bolts.length - 1; i >= 0; i--) {
    const b = H.bolts[i];
    const q = b.e.position;
    q[0] += b.v[0] * dt; q[2] += b.v[1] * dt;
    b.life -= dt;
    let done = b.life <= 0;
    if (!done && skills && skills.strike(q, 0.65, b.damage, q)) {
      done = true;
      H.ctx.signals.emit('hero:bolt-hit', { entity: b.e });
    }
    if (!done && physics.query(q[0] - 0.12, q[1] - 0.12, q[2] - 0.12, q[0] + 0.12, q[1] + 0.12, q[2] + 0.12).length) done = true;
    if (done) {
      if (fx) fx.burst([q[0], q[1], q[2]], { count: 6, tile: 10, tint: '#c99bff', speed: 2.5, life: 0.4, size: 0.1 });
      engine.removeEntity(b.e);
      H.bolts.splice(i, 1);
    }
  }
}

/* --------------------------------------------------------------- Terrain : creuser, construire */
function frontCell(pl) {
  const f = face(pl);
  return [pl.position[0] + f[0] * 0.95, pl.position[2] + f[1] * 0.95];
}

function dig(byMineKey) {
  const { engine, signals } = H.ctx;
  const pl = player();
  // Un autre plugin peut prendre la main (récolter la lave avec l'armure en gelée…).
  const pre = { cancel: false, byMineKey: !!byMineKey, entity: pl };
  signals.emit('hero:before-dig', pre);
  if (pre.cancel) return true;
  const ter = engine.services.get('terrain');
  if (!pl || !ter || !ter.exists) { if (!byMineKey) banner('Rien à creuser ici.'); return false; }
  const [x, z] = frontCell(pl);
  const mat = ter.materialAt(x, z, pl.position[1] + 0.3);
  if (!mat) return false;
  const pick = owned().includes('pioche');
  if (!SOFT.has(mat) && !pick) { banner(`Il faut une pioche pour la ${mat}.`); return false; }
  // La pioche en main creuse deux fois plus profond.
  const depth = pick && H.equipped === 'pioche' ? -2 : -1;
  const r = ter.adjustCell(x, z, depth, pl.position[1] + 0.3);
  if (!r) { banner('Impossible de creuser plus profond.'); return false; }
  const i = inv();
  if (i) i.add(r.material, 1);
  const skills = engine.services.get('skills');
  if (skills) skills.add('minage', SOFT.has(r.material) ? 1 : 2);
  const fx = engine.services.get('fx');
  if (fx) fx.burst([x, r.after + 0.2, z], { count: 5, tile: r.material === 'sable' ? 9 : r.material === 'terre' ? 2 : 3, speed: 2.5, life: 0.5, size: 0.12 });
  if (H.equipped === 'pioche') jab();
  signals.emit('hero:dig', { material: r.material, cell: [x, z], depth: r.after, delta: depth, y: pl.position[1] + 0.3 });
  return true;
}

function build() {
  const { engine, signals } = H.ctx;
  const pl = player();
  const ter = engine.services.get('terrain');
  const i = inv();
  if (!pl || !ter || !ter.exists || !i) { banner('Construire demande un terrain.'); return false; }
  const mat = BUILD_ORDER.find((m) => i.count(m) > 0);
  if (!mat) { banner('Il te faut de la terre, du sable ou de la pierre : creuse d’abord (V).'); return false; }
  const [x, z] = frontCell(pl);
  const own = ter.cellOf(pl.position[0], pl.position[2]);
  const target = ter.cellOf(x, z);
  if (target < 0) return false;
  if (target === own) { banner('Recule un peu pour construire devant toi.'); return false; }
  // Ne jamais murer le joueur : la colonne cible ne doit pas chevaucher son volume s'il est plus bas que le nouveau sommet.
  const top = ter.heightAt(x, z, pl.position[1] + 0.3) + 0.5;
  const b = pl.body;
  const cx = Math.floor(x), cz = Math.floor(z);
  const overlaps = b && pl.position[0] + b.radius > cx && pl.position[0] - b.radius < cx + 1
    && pl.position[2] + b.radius > cz && pl.position[2] - b.radius < cz + 1;
  if (overlaps && top > pl.position[1]) { banner('Trop près pour construire.'); return false; }
  const r = ter.adjustCell(x, z, 1, pl.position[1] + 0.3);
  if (!r) { banner('Hauteur maximale atteinte.'); return false; }
  i.add(mat, -1);
  const skills = engine.services.get('skills');
  if (skills) skills.add('artisanat', 1);
  signals.emit('hero:build', { material: mat, cell: [x, z], height: r.after, delta: 1, y: pl.position[1] + 0.3 });
  return true;
}

/* --------------------------------------------------------------- Plugin */
export default {
  id: 'hero',
  name: 'Héros : équipement, magie, creuser / construire',
  version: '1.0.0',
  settings: {
    digKey: { type: 'string', default: 'KeyV', label: 'Touche creuser' },
    buildKey: { type: 'string', default: 'KeyB', label: 'Touche construire' },
    mineKey: { type: 'string', default: 'KeyX', label: 'Touche miner (terrain, si rien d’autre)' },
  },
  setup(ctx, settings) {
    const doc = ctx.overlay.ownerDocument;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
    const bar = el(doc, 'div', { class: 'm25d-bar', role: 'toolbar', 'aria-label': 'Objets' });
    const root = el(doc, 'div', { class: 'm25d-hero', hidden: true }, bar);
    ctx.overlay.append(root);
    H = { ctx, doc, sheet, root, bar, settings, equipped: null, props: { main: null, bouclier: null }, bolts: [], jab: 0, guard: 0, cooldown: 0 };

    ctx.engine.services.set('equipment', {
      get equipped() { return H ? H.equipped : null; },
      owned: () => (H ? owned() : []),
      equip: (id) => { if (H) equip(id); },
      tools: TOOLS,
      dig: () => (H ? dig(false) : false),
      build: () => (H ? build() : false),
    });

    ctx.on('inventory:changed', ({ item }) => { if (TOOLS.some((t) => t.id === item)) reconcile(); });
    ctx.on('craft:done', ({ recipe }) => {
      const t = recipe && recipe.result && HELD.find((h) => h.id === recipe.result.item);
      if (t) equip(t.id); // un outil fraîchement fabriqué passe en main
    });
    ctx.on('rpg:before-damage', onBeforeDamage);
    ctx.on('rpg:cast', cast);
    ctx.on('rpg:swing', () => jab());
    ctx.on('player:died', () => { for (const e of Object.values(H.props)) if (e && e.attach) e.attach.visible = false; });
    ctx.on('rpg:revive', () => { for (const e of Object.values(H.props)) if (e && e.attach) e.attach.visible = true; });
    ctx.on('game:save', ({ state }) => { state.hero = { equipped: H.equipped }; });
    ctx.on('game:load', ({ state }) => {
      // Les objets tenus et projectiles appartenaient à la scène remplacée : on repart de zéro.
      clearProps();
      H.bolts.length = 0;
      H.jab = 0; H.guard = 0;
      const want = state.hero && typeof state.hero.equipped === 'string' ? state.hero.equipped : null;
      H.equipped = want && owned().includes(want) ? want : null;
      reconcile();
    });
    ctx.on('engine:mode', ({ mode }) => {
      root.hidden = mode !== 'play';
      clearProps();
      for (const b of H.bolts) ctx.engine.removeEntity(b.e);
      H.bolts.length = 0;
      H.equipped = null;
      if (mode === 'play') reconcile(); else renderBar();
    });
    ctx.on('engine:update', ({ dt, mode }) => {
      if (mode !== 'play') return;
      const input = ctx.input;
      const skills = ctx.engine.services.get('skills');
      const dead = !!(skills && skills.dead);
      H.cooldown = Math.max(0, H.cooldown - dt);
      if (H.jab > 0) {
        H.jab = Math.max(0, H.jab - dt);
        const e = H.props.main;
        if (e && e.attach) e.attach.offset[0] = 0.36 + (H.jab > 0 ? 0.22 * Math.sin((H.jab / 0.14) * Math.PI) : 0);
      }
      updateBolts(dt);
      updateGuard(dt);
      if (dead) return;
      const i = inv();
      if (!(i && i.craftOpen)) {
        for (let k = 0; k < HELD.length; k++) if (input.wasPressed(`Digit${k + 1}`)) equip(HELD[k].id);
      }
      if (H.cooldown > 0) return;
      if (input.wasPressed(H.settings.digKey)) { input.consume(H.settings.digKey); dig(false); H.cooldown = 0.22; }
      else if (input.wasPressed(H.settings.buildKey)) { input.consume(H.settings.buildKey); build(); H.cooldown = 0.22; }
      else if (input.wasPressed(H.settings.mineKey)) {
        // Le slime à portée se récolte avant de miner le sol (bestiaire).
        const wb = H.ctx.engine.services.get('world-builder');
        if ((wb && wb.harvestSlime && wb.harvestSlime(player())) || dig(true)) { input.consume(H.settings.mineKey); H.cooldown = 0.22; }
      }
    });
    renderBar();
  },
  onSettingsChange(settings) { if (H) H.settings = settings; },
  teardown(ctx) {
    if (!H) return;
    clearProps();
    for (const b of H.bolts) ctx.engine.removeEntity(b.e);
    H.root.remove();
    H.doc.adoptedStyleSheets = H.doc.adoptedStyleSheets.filter((s) => s !== H.sheet);
    ctx.engine.services.delete('equipment');
    H = null;
  },
};
