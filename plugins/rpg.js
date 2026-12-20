// plugins/rpg.js — Système RPG : points de vie, combat, récolte (bois, pierre, minerai), outils, compétences.
//
// Données :
//   - compétences : XP cumulée par compétence, persistée dans le profil local (survit au Play/Stop)
//   - niveau(xp) : plus grand L tel que 25·Σ_{k=1..L} k^1.4 ≤ xp  (progression super-linéaire)
//   - inventaire : service 'inventory' du plugin narratif (bois, pierre, minerai, hache, pioche, epee…)
// Effets des compétences :
//   bûcheronnage / minage : +1 coup effectif tous les 3 niveaux    combat : +1 dégât tous les 2 niveaux
//   natation / escalade   : +8 % de vitesse par niveau (lu par le plugin locomotion)
//   artisanat             : dès le niveau 4, 25 % de chance d'un objet fabriqué en bonus
// Touches (modifiables dans les réglages du plugin) : X récolter, G attaquer, K compétences.

const PROFILE_KEY = 'm25d.rpg.profile.v1';
export const SKILLS = Object.freeze({
  bucheronnage: 'Bûcheronnage', minage: 'Minage', artisanat: 'Artisanat',
  natation: 'Natation', escalade: 'Escalade', combat: 'Combat',
});

/** XP cumulée nécessaire pour atteindre le niveau L. */
export function xpForLevel(L) {
  let sum = 0;
  for (let k = 1; k <= L; k++) sum += Math.floor(25 * k ** 1.4);
  return sum;
}
export function levelFromXp(xp) {
  let L = 0;
  while (L < 99 && xp >= xpForLevel(L + 1)) L++;
  return L;
}

const CSS = `
.m25d-rpg { position:absolute; inset:0; pointer-events:none; font-family:"IBM Plex Mono","Consolas",monospace; color:#e8e2cc; }
.m25d-rpg[hidden] { display:none; }
.m25d-hp { position:absolute; left:10px; top:10px; background:rgba(10,10,14,.9); border:1px solid #c8a84b; padding:3px 8px; font-size:14px; letter-spacing:2px; }
.m25d-hp .full { color:#e04f5f; } .m25d-hp .empty { color:#3a3a4a; } .m25d-hp small { color:#c8a84b; letter-spacing:0; font-size:11px; margin-left:6px; }
.m25d-hp.hurt { border-color:#e04f5f; }
.m25d-skills { position:absolute; left:10px; top:44px; width:250px; background:#0a0a0e; border:2px solid #c8a84b; box-shadow:4px 4px 0 #000; padding:8px; font-size:11.5px; pointer-events:auto; }
.m25d-skills[hidden] { display:none; }
.m25d-skills h4 { margin:0 0 6px; font-weight:400; color:#c8a84b; letter-spacing:.15em; font-size:10px; text-transform:uppercase; }
.m25d-skill { display:grid; grid-template-columns:1fr auto; gap:2px 8px; margin-bottom:5px; }
.m25d-skill .bar { grid-column:1/-1; height:4px; background:#1e1e28; }
.m25d-skill .bar i { display:block; height:100%; background:#c8a84b; }
.m25d-skills button { margin-top:4px; background:#16161e; color:#8a8678; border:1px solid #3a3a4a; font:inherit; font-size:10.5px; padding:2px 6px; cursor:pointer; }
`;

let R = null;

const el = (doc, tag, cls, text) => {
  const e = doc.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

function inv() { return R && R.ctx.engine.services.get('inventory'); }
function banner(text, s = 2.5) { const i = inv(); if (i && i.banner) i.banner(text, s); }

/* --------------------------------------------------------------- Profil & compétences */
function loadProfile() {
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(PROFILE_KEY) || '{}');
    const xp = {};
    for (const k of Object.keys(SKILLS)) xp[k] = Math.max(0, Number(raw.xp?.[k]) || 0);
    return { xp };
  } catch { return { xp: Object.fromEntries(Object.keys(SKILLS).map((k) => [k, 0])) }; }
}
function saveProfile() {
  try { globalThis.localStorage?.setItem(PROFILE_KEY, JSON.stringify({ xp: R.profile.xp })); } catch { /* stockage indisponible */ }
}
function level(skill) { return R ? levelFromXp(R.profile.xp[skill] || 0) : 0; }
function addXp(skill, amount) {
  if (!R || !(skill in SKILLS) || !(amount > 0)) return;
  const before = level(skill);
  R.profile.xp[skill] += amount;
  const after = level(skill);
  R.dirtyProfile = true;
  if (after > before) {
    banner(`${SKILLS[skill]} : niveau ${after} !`, 3);
    R.ctx.signals.emit('rpg:levelup', { skill, level: after });
  }
  renderSkills();
}

/* --------------------------------------------------------------- Vie du joueur */
function maxHp() { return 5 + Math.floor(level('combat') / 3); }

function renderHp() {
  if (!R) return;
  const doc = R.doc;
  const parts = [];
  for (let i = 0; i < maxHp(); i++) parts.push(el(doc, 'span', i < R.hp ? 'full' : 'empty', '♥'));
  const total = Object.keys(SKILLS).reduce((s, k) => s + level(k), 0);
  parts.push(el(doc, 'small', null, `niv. ${total} · [${R.settings.skillsKey.replace(/^Key/, '')}] compétences`));
  R.hpEl.replaceChildren(...parts);
  R.hpEl.classList.toggle('hurt', R.iframes > 0);
}

function renderSkills() {
  if (!R || R.skillsEl.hidden) { if (R) renderHp(); return; }
  const doc = R.doc;
  const rows = Object.entries(SKILLS).map(([k, label]) => {
    const xp = R.profile.xp[k] || 0;
    const L = levelFromXp(xp);
    const a = xpForLevel(L), b = xpForLevel(L + 1);
    const row = el(doc, 'div', 'm25d-skill');
    const bar = el(doc, 'div', 'bar');
    const fill = el(doc, 'i');
    fill.style.width = `${Math.round(((xp - a) / Math.max(1, b - a)) * 100)}%`;
    bar.append(fill);
    row.append(el(doc, 'span', null, label), el(doc, 'span', null, `niv. ${L} · ${Math.floor(xp)}/${b}`), bar);
    return row;
  });
  const reset = el(doc, 'button', null, 'Réinitialiser le profil');
  reset.type = 'button';
  reset.addEventListener('click', () => {
    for (const k of Object.keys(SKILLS)) R.profile.xp[k] = 0;
    saveProfile();
    renderSkills();
  });
  R.skillsEl.replaceChildren(el(doc, 'h4', null, 'Compétences'), ...rows, reset);
  renderHp();
}

function damagePlayer(amount, from) {
  const { engine, signals } = R.ctx;
  if (R.iframes > 0 || engine.mode !== 'play') return;
  const player = engine.findByTag('player');
  if (!player) return;
  R.hp = Math.max(0, R.hp - amount);
  R.iframes = 1.0;
  if (from && player.body) {
    const dx = player.position[0] - from[0], dz = player.position[2] - from[2];
    const l = Math.hypot(dx, dz) || 1;
    player.body.velocity[0] = (dx / l) * 6;
    player.body.velocity[2] = (dz / l) * 6;
    player.body.velocity[1] = 5;
  }
  signals.emit('rpg:damage', { amount, hp: R.hp });
  if (R.hp === 0) {
    player.position.set(engine.spawn);
    if (player.body) { player.body.prev.set(engine.spawn); player.body.velocity.fill(0); }
    R.hp = maxHp();
    banner('Tu t’es évanoui… et tu te réveilles au point de départ.', 3);
    signals.emit('player:died', { entity: player });
  }
  renderHp();
}

/* --------------------------------------------------------------- Combat */
function attack() {
  const { engine, signals, camera } = R.ctx;
  const player = engine.findByTag('player');
  if (!player || R.cooldown > 0) return;
  R.cooldown = 0.35;
  const i = inv();
  const sword = i && i.count('epee') > 0;
  const dmg = 1 + (sword ? 2 : 0) + Math.floor(level('combat') / 2);
  const r = camera.rightXZ;
  const face = player.sprite.flipX ? [-r[0], -r[2]] : [r[0], r[2]];
  let best = null, bestScore = Infinity;
  for (const c of R.creatures) {
    if (!engine.byId.has(c.entity.id)) continue;
    const dx = c.entity.position[0] - player.position[0], dz = c.entity.position[2] - player.position[2];
    const d = Math.hypot(dx, dz);
    if (d > 1.6 || Math.abs(c.entity.position[1] - player.position[1]) > 1.2) continue;
    const front = d > 0.01 ? (dx * face[0] + dz * face[1]) / d : 1;
    const score = d - front * 0.6;
    if (score < bestScore) { bestScore = score; best = c; }
  }
  signals.emit('rpg:swing', { damage: dmg, sword });
  if (best) best.hit(dmg, player.position);
}

/* --------------------------------------------------------------- Plugin */
export default {
  id: 'rpg',
  name: 'RPG : vie, combat, récolte, compétences',
  version: '1.0.0',
  settings: {
    harvestKey: { type: 'string', default: 'KeyX', label: 'Touche récolte' },
    attackKey: { type: 'string', default: 'KeyG', label: 'Touche attaque' },
    skillsKey: { type: 'string', default: 'KeyK', label: 'Touche compétences' },
    volcanoDamage: { type: 'int', default: 1, min: 0, max: 10, label: 'Dégâts des briques volcaniques' },
  },

  setup(ctx, settings) {
    const doc = ctx.overlay.ownerDocument;
    const root = el(doc, 'div', 'm25d-rpg');
    root.hidden = true;
    const hpEl = el(doc, 'div', 'm25d-hp');
    const skillsEl = el(doc, 'div', 'm25d-skills');
    skillsEl.hidden = true;
    root.append(hpEl, skillsEl);
    ctx.overlay.appendChild(root);
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
    R = {
      ctx, doc, root, sheet, hpEl, skillsEl, settings, profile: loadProfile(), dirtyProfile: false,
      hp: 5, iframes: 0, cooldown: 0, creatures: new Set(), saveTimer: 0, seed: 0x5eed,
    };
    R.hp = maxHp();

    ctx.engine.services.set('skills', {
      level, xp: (k) => (R ? R.profile.xp[k] || 0 : 0), add: addXp, list: () => ({ ...SKILLS }),
      damagePlayer: (n, from) => damagePlayer(n, from),
      get hp() { return R ? R.hp : 0; },
    });

    ctx.on('rpg:xp', ({ skill, amount }) => addXp(skill, Number(amount)));
    ctx.on('craft:done', ({ recipe }) => {
      addXp('artisanat', 5);
      if (recipe.result.kind === 'item' && level('artisanat') >= 4) {
        R.seed = (Math.imul(R.seed, 1103515245) + 12345) >>> 0;
        if ((R.seed >>> 8) % 4 === 0) { const i = inv(); if (i) { i.add(recipe.result.item, 1); banner('Artisanat : un objet en bonus !'); } }
      }
    });
    ctx.on('volcano:mined', () => addXp('minage', 2));
    ctx.on('volcano:hit', ({ brick }) => damagePlayer(R.settings.volcanoDamage, brick ? brick.position : null));
    ctx.on('engine:mode', ({ mode }) => {
      root.hidden = mode !== 'play';
      R.hp = maxHp();
      R.iframes = 0;
      skillsEl.hidden = true;
      renderHp();
    });
    ctx.on('engine:update', ({ dt, mode }) => {
      if (mode !== 'play') return;
      const input = ctx.input;
      R.cooldown = Math.max(0, R.cooldown - dt);
      if (R.iframes > 0) {
        R.iframes = Math.max(0, R.iframes - dt);
        const pl = ctx.engine.findByTag('player');
        if (pl) pl.visible = R.iframes === 0 || Math.floor(R.iframes * 12) % 2 === 0;
        if (R.iframes === 0) renderHp();
      }
      if (input.wasPressed(R.settings.attackKey)) attack();
      if (input.wasPressed(R.settings.skillsKey)) { skillsEl.hidden = !skillsEl.hidden; renderSkills(); }
      R.saveTimer += dt;
      if (R.dirtyProfile && R.saveTimer > 2) { R.saveTimer = 0; R.dirtyProfile = false; saveProfile(); }
    });
    renderHp();
  },

  onSettingsChange(settings) { if (R) { R.settings = settings; renderHp(); } },

  teardown(ctx) {
    if (!R) return;
    saveProfile();
    ctx.engine.services.delete('skills');
    R.root.remove();
    R.doc.adoptedStyleSheets = R.doc.adoptedStyleSheets.filter((s) => s !== R.sheet);
    R = null;
  },

  nodes: [
    /* -------------------------------------------------------------- Harvestable */
    {
      type: 'Harvestable',
      label: 'Ressource récoltable',
      schema: {
        item: { type: 'string', default: 'bois' },
        qty: { type: 'int', default: 2, min: 1, max: 99 },
        hits: { type: 'int', default: 3, min: 1, max: 50 },
        skill: { type: 'enum', default: 'bucheronnage', options: Object.keys(SKILLS) },
        tool: { type: 'string', default: 'hache' },
        requireTool: { type: 'bool', default: false },
        radius: { type: 'number', default: 1.5, min: 0.3, max: 6, step: 0.1 },
        depletedAnim: { type: 'anim', default: 'stump' },
        respawn: { type: 'number', default: 30, min: 0, max: 3600, step: 1 },
      },
      create(entity, props, ctx) {
        const { engine, input, signals } = ctx;
        let dealt = 0;
        let depleted = false;
        let timer = 0;
        let flash = 0;
        const originalAnim = entity.sprite ? entity.sprite.anim : null;
        const originalTint = entity.sprite ? entity.sprite.tint : null;
        return {
          onPropsChanged(p) { props = p; },
          update(dt) {
            if (flash > 0 && entity.sprite) {
              flash -= dt;
              if (flash <= 0) entity.sprite.tint = originalTint;
            }
            if (depleted) {
              if (props.respawn > 0 && (timer -= dt) <= 0) {
                depleted = false;
                dealt = 0;
                if (entity.sprite) entity.sprite.anim = originalAnim;
                entity.visible = true;
              }
              return;
            }
            if (!R) return;
            const key = R.settings.harvestKey;
            const player = engine.findByTag('player');
            if (!player || !input.wasPressed(key)) return;
            const dx = player.position[0] - entity.position[0], dz = player.position[2] - entity.position[2];
            if (dx * dx + dz * dz > props.radius * props.radius) return;
            input.consume(key); // priorité sur le minage volcanique (même touche)
            const i = inv();
            const hasTool = !!(props.tool && i && i.count(props.tool) > 0);
            if (props.requireTool && !hasTool) { banner(`Il te faut : ${props.tool}.`); return; }
            dealt += 1 + (hasTool ? 1 : 0) + Math.floor(level(props.skill) / 3);
            if (entity.sprite) { entity.sprite.tint = '#ffd0a0'; flash = 0.12; }
            const fx = engine.services.get('fx');
            if (fx) fx.burst([entity.position[0], entity.position[1] + 0.5, entity.position[2]], { count: 3, tile: props.item === 'bois' ? 5 : 3, speed: 2, life: 0.6, size: 0.12 });
            signals.emit('rpg:harvest-hit', { entity, dealt, needed: props.hits });
            if (dealt < props.hits) return;
            const qty = props.qty + (hasTool ? 1 : 0);
            if (i) i.add(props.item, qty);
            addXp(props.skill, 3 + props.hits);
            signals.emit('rpg:harvest', { entity, item: props.item, qty });
            depleted = true;
            timer = props.respawn;
            if (props.depletedAnim && entity.sprite) entity.sprite.anim = props.depletedAnim;
            else entity.visible = false;
          },
          destroy() {
            if (entity.sprite) { entity.sprite.anim = originalAnim; entity.sprite.tint = originalTint; }
            entity.visible = true;
          },
        };
      },
    },

    /* -------------------------------------------------------------- Health (créatures) */
    {
      type: 'Health',
      label: 'Points de vie (créature)',
      schema: {
        maxHp: { type: 'int', default: 3, min: 1, max: 999 },
        contactDamage: { type: 'int', default: 1, min: 0, max: 20 },
        drop: { type: 'string', default: 'gelee' },
        dropQty: { type: 'int', default: 1, min: 0, max: 99 },
        xp: { type: 'int', default: 10, min: 0, max: 1000 },
      },
      create(entity, props, ctx) {
        const { engine, signals } = ctx;
        let hp = props.maxHp;
        let flash = 0;
        const tint = entity.sprite ? entity.sprite.tint : '#ffffff';
        const self = {
          entity,
          hit(dmg, from) {
            hp -= dmg;
            flash = 0.15;
            if (entity.sprite) entity.sprite.tint = '#ff6b5a';
            const dx = entity.position[0] - from[0], dz = entity.position[2] - from[2];
            const l = Math.hypot(dx, dz) || 1;
            if (entity.body) { entity.body.velocity[0] = (dx / l) * 5; entity.body.velocity[2] = (dz / l) * 5; entity.body.velocity[1] = 4; }
            const fx = engine.services.get('fx');
            if (fx) fx.burst([entity.position[0], entity.position[1] + 0.4, entity.position[2]], { count: 4, tile: 10, tint: '#9fe08f', speed: 2.5, life: 0.5, size: 0.12 });
            signals.emit('rpg:hit', { entity, damage: dmg, hp });
            if (hp <= 0) {
              const i = inv();
              if (i && props.drop && props.dropQty > 0) i.add(props.drop, props.dropQty);
              addXp('combat', props.xp);
              signals.emit('rpg:kill', { entity });
              engine.removeEntity(entity);
            }
          },
        };
        return {
          start() { if (R) R.creatures.add(self); },
          onPropsChanged(p) { props = p; },
          update(dt) {
            if (flash > 0 && (flash -= dt) <= 0 && entity.sprite) entity.sprite.tint = tint;
            if (!R || props.contactDamage <= 0) return;
            const pl = engine.findByTag('player');
            if (!pl) return;
            const dx = pl.position[0] - entity.position[0], dz = pl.position[2] - entity.position[2];
            if (dx * dx + dz * dz < 0.55 && Math.abs(pl.position[1] - entity.position[1]) < 0.9) {
              damagePlayer(props.contactDamage, entity.position);
            }
          },
          destroy() { if (R) R.creatures.delete(self); },
        };
      },
    },
  ],
};
