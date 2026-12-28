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
.m25d-hp .full { color:#e04f5f; } .m25d-hp .empty { color:#3a3a4a; }
.m25d-hp .half { background:linear-gradient(90deg,#e04f5f 50%,#3a3a4a 50%); -webkit-background-clip:text; background-clip:text; color:transparent; } .m25d-hp small { color:#c8a84b; letter-spacing:0; font-size:11px; margin-left:6px; }
.m25d-hp.hurt { border-color:#e04f5f; }
.m25d-skills { position:absolute; left:10px; top:92px; width:250px; background:#0a0a0e; border:2px solid #c8a84b; box-shadow:4px 4px 0 #000; padding:8px; font-size:11.5px; pointer-events:auto; }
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
// La vie se compte en demi-cœurs : 3 cœurs = 6 points ; +1 cœur tous les 4 niveaux de combat (max 10 cœurs).
export const BASE_HEARTS = 3;
export function heartsFor(combatLevel) { return Math.min(10, BASE_HEARTS + Math.floor(combatLevel / 4)); }
// Cœurs en plus accordés par un autre plugin (avatar : golem robuste, etc.), plafond 12.
function bonusHearts() { let n = 0; if (R) for (const v of R.bonusHearts.values()) n += v; return Math.min(6, n); }
function hearts() { return Math.min(14, heartsFor(level('combat')) + bonusHearts()); }
function damageBonus() { let n = 0; if (R) for (const v of R.damageBonus.values()) n += v; return n; }
function maxHp() { return hearts() * 2; }
/** Découpe une vie en demi-cœurs en états d'icônes : 'full' | 'half' | 'empty'. */
export function heartStates(hp, heartCount) {
  const out = [];
  for (let i = 0; i < heartCount; i++) out.push(hp >= 2 * (i + 1) ? 'full' : hp === 2 * i + 1 ? 'half' : 'empty');
  return out;
}
/** Animation de mort selon la cause : os (coups, chute), statue en fusion (lave), bloc de glace (froid). */
export const DEATH_ANIMS = Object.freeze({ hit: 'hero_bones', lava: 'hero_molten', ice: 'hero_frozen' });
const DEATH_TEXT = {
  hit: 'Il ne reste qu’un tas d’os…',
  lava: 'Pétrifié dans la lave en fusion…',
  ice: 'Pris dans la glace…',
};
const DEATH_TIME = 2.8;

function renderHp() {
  if (!R) return;
  const doc = R.doc;
  const parts = [];
  for (const st of heartStates(R.hp, hearts())) parts.push(el(doc, 'span', st, '♥'));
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

/**
 * Inflige des dégâts (en demi-cœurs). cause : 'hit' | 'lava' | 'ice' — détermine l'animation de mort.
 * Avant application, 'rpg:before-damage' { amount, from, cause, cancel } est émis : un autre plugin
 * (bouclier, armure, pouvoir) peut réduire amount ou annuler (cancel = true).
 */
function damagePlayer(amount, from, cause = 'hit') {
  const { engine, signals } = R.ctx;
  if (R.iframes > 0 || R.dead || engine.mode !== 'play') return;
  const player = engine.findByTag('player');
  if (!player) return;
  const ev = { amount: Math.max(0, Number(amount) || 0), from, cause, cancel: false, entity: player };
  signals.emit('rpg:before-damage', ev);
  if (ev.cancel || ev.amount <= 0) {
    R.iframes = 0.35;
    signals.emit('rpg:blocked', { from, cause });
    return;
  }
  R.hp = Math.max(0, R.hp - Math.round(ev.amount));
  R.iframes = 1.0;
  if (from && player.body) {
    const dx = player.position[0] - from[0], dz = player.position[2] - from[2];
    const l = Math.hypot(dx, dz) || 1;
    player.body.velocity[0] = (dx / l) * 6;
    player.body.velocity[2] = (dz / l) * 6;
    player.body.velocity[1] = 5;
  }
  signals.emit('rpg:damage', { amount: ev.amount, hp: R.hp, cause });
  if (R.hp === 0) die(player, cause in DEATH_ANIMS ? cause : 'hit');
  renderHp();
}

/** Séquence de mort : le héros se fige (os, statue, glace) puis réapparaît au départ, vie pleine. */
function die(player, cause) {
  const { signals } = R.ctx;
  R.dead = { t: DEATH_TIME, cause };
  R.iframes = 0;
  player.visible = true;
  if (player.body) { player.body.velocity[0] = 0; player.body.velocity[2] = 0; if (player.body.velocity[1] > 0) player.body.velocity[1] = 0; }
  player.runtime.animLock = 'death';
  player.sprite.anim = DEATH_ANIMS[cause];
  player.sprite.time = 0;
  signals.emit('player:lock', { reason: 'death' });
  banner(DEATH_TEXT[cause], DEATH_TIME);
  signals.emit('player:died', { entity: player, cause });
}

/** Fin de la mort : retour au point de départ, ou sur place si un ami nous relève (rescued, la moitié de la vie). */
function revive(rescued = false) {
  const { engine, signals } = R.ctx;
  const player = engine.findByTag('player');
  R.dead = null;
  R.hp = rescued ? Math.max(2, Math.ceil(maxHp() / 2)) : maxHp();
  R.iframes = 1.2;
  if (player) {
    if (!rescued) player.position.set(engine.spawn);
    if (player.body) { player.body.prev.set(player.position); player.body.velocity.fill(0); }
    if (player.runtime.animLock === 'death') player.runtime.animLock = null;
    player.sprite.anim = 'hero_idle';
  }
  signals.emit('player:unlock', { reason: 'death' });
  signals.emit('rpg:revive', { entity: player, rescued });
  renderHp();
}

/** Contact avec la lave (tuile LAVA ou tag « lava ») ou le froid (tag « freezing ») : dégâts d'environnement. */
const LAVA_TILE = 15;
function hazards(player) {
  const b = player.body;
  if (!b || R.iframes > 0 || R.dead) return;
  const p = player.position, r = b.radius + 0.06;
  const boxes = R.ctx.physics.query(p[0] - r, p[1] - 0.08, p[2] - r, p[0] + r, p[1] + b.height, p[2] + r);
  for (const box of boxes) {
    const o = box.owner;
    if (!o) continue;
    if ((o.tiles && o.tiles[0] === LAVA_TILE) || (o.hasTag && o.hasTag('lava'))) { damagePlayer(2, null, 'lava'); return; }
    if (o.hasTag && o.hasTag('freezing')) { damagePlayer(1, null, 'ice'); return; }
  }
  // Eau glacée : nappe marquée par un plugin de biome (service water, champ frozen).
  const w = R.ctx.engine.services.get('water');
  if (w && w.isFreezing && player.runtime.moveState === 'swim' && w.isFreezing(p[0], p[2])) damagePlayer(1, null, 'ice');
}

/* --------------------------------------------------------------- Cœurs à ramasser */
function dropHeart(pos) {
  const e = R.ctx.engine.createEntity({
    kind: 'actor', transient: true, name: 'coeur', tags: ['heart-pickup'],
    position: [pos[0], pos[1] + 0.1, pos[2]], sprite: { anim: 'heart', size: [0.55, 0.55] },
  });
  R.pickups.push({ e, life: 12, base: pos[1] + 0.1 });
}

function updatePickups(dt, player) {
  const { engine } = R.ctx;
  for (let i = R.pickups.length - 1; i >= 0; i--) {
    const k = R.pickups[i];
    k.life -= dt;
    k.e.position[1] = k.base + Math.abs(Math.sin(k.life * 4)) * 0.12;
    k.e.visible = k.life > 3 || Math.floor(k.life * 8) % 2 === 0;
    const near = player && Math.hypot(player.position[0] - k.e.position[0], player.position[2] - k.e.position[2]) < 0.7
      && Math.abs(player.position[1] - k.base) < 1.2 && !R.dead;
    if (near) {
      R.hp = Math.min(maxHp(), R.hp + 2);
      R.ctx.signals.emit('rpg:heal', { amount: 2, hp: R.hp });
      renderHp();
    }
    if (near || k.life <= 0) { engine.removeEntity(k.e); R.pickups.splice(i, 1); }
  }
}

/** Frappe toutes les créatures dans un rayon (coup de zone : mécha, explosion). Retourne le nombre touché. */
/** opts : { element, source } transmis à la cible (faiblesses, immunités des boss). */
function strikeAll(pos, radius, dmg, from, opts) {
  if (!R) return 0;
  const { engine } = R.ctx;
  const hit = [];
  for (const c of R.creatures) {
    if (!engine.byId.has(c.entity.id)) continue;
    const p = c.entity.position;
    const reach = radius + (c.entity.body ? c.entity.body.radius : 0.3);
    if (Math.hypot(p[0] - pos[0], p[2] - pos[2]) <= reach && Math.abs(p[1] + 0.4 - pos[1]) < 1.6 + (c.entity.body ? c.entity.body.height * 0.5 : 0)) hit.push(c);
  }
  for (const c of hit) c.hit(dmg, from || pos, opts);   // hors boucle : hit() peut retirer la créature
  // Créatures distantes (jeu à deux : le monde de l'hôte) : le relais décide et transmet.
  const far = R.proxy ? R.proxy.strikeAll(pos, radius, dmg, opts) | 0 : 0;
  return hit.length + far;
}

/** Frappe la créature la plus proche d'un point (projectiles, sorts, pièges). Retourne true si touchée. */
function strike(pos, radius, dmg, from, opts) {
  if (!R) return false;
  const { engine } = R.ctx;
  let best = null, bd = Infinity;
  for (const c of R.creatures) {
    if (!engine.byId.has(c.entity.id)) continue;
    const b = c.entity.body;
    // Portée et hauteur tiennent compte de la taille du corps (un boss se touche partout).
    const d = Math.hypot(c.entity.position[0] - pos[0], c.entity.position[2] - pos[2]) - (b ? Math.max(0, b.radius - 0.3) : 0);
    const dy = pos[1] - c.entity.position[1];
    if (d <= radius && d < bd && dy > -1.2 && dy < Math.max(1.6, b ? b.height + 0.4 : 1.6)) { bd = d; best = c; }
  }
  if (best) best.hit(dmg, from || pos, opts);
  else if (R.proxy) return !!R.proxy.strike(pos, radius, dmg, opts);
  return !!best;
}

/* --------------------------------------------------------------- Combat */
function attack() {
  const { engine, signals, camera } = R.ctx;
  const player = engine.findByTag('player');
  if (!player || R.cooldown > 0) return;
  // Un autre plugin (mécha, pouvoir) peut prendre l'attaque à son compte : { entity, cancel }.
  const pre = { entity: player, cancel: false };
  signals.emit('rpg:before-attack', pre);
  if (pre.cancel) return;
  R.cooldown = 0.35;
  const eq = engine.services.get('equipment');
  if (eq && eq.equipped === 'baguette') {
    R.cooldown = 0.5;
    signals.emit('rpg:cast', { entity: player, damage: 2 + Math.floor(level('combat') / 3) + damageBonus() });
    return;
  }
  const i = inv();
  const sword = i && i.count('epee') > 0;
  const dmg = 1 + (sword ? 2 : 0) + Math.floor(level('combat') / 2) + damageBonus();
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
      hp: 6, bonusHearts: new Map(), damageBonus: new Map(), iframes: 0, cooldown: 0, creatures: new Set(), saveTimer: 0, seed: 0x5eed, dead: null, pickups: [],
    };
    R.hp = maxHp();

    ctx.engine.services.set('skills', {
      level, xp: (k) => (R ? R.profile.xp[k] || 0 : 0), add: addXp, list: () => ({ ...SKILLS }),
      damagePlayer: (n, from, cause) => damagePlayer(n, from, cause),
      strike,
      strikeAll,
      /** Frappe une entité précise (brûlure, sort ciblé). Retourne true si elle a des points de vie. */
      hitEntity: (entity, dmg, from, opts) => {
        if (!R || !entity) return false;
        for (const c of R.creatures) if (c.entity === entity) { c.hit(dmg, from || entity.position, opts); return true; }
        return R.proxy ? !!R.proxy.hit(entity, dmg, opts) : false;
      },
      /** Dégâts au joueur venus d'ailleurs (jeu à deux : créature de l'hôte). Passe par rpg:before-damage (bouclier, immunités). */
      damage: (amount, from, cause = 'hit') => { if (R) damagePlayer(Math.max(0, Math.min(20, Number(amount) || 0)), from || null, ['hit', 'ice', 'lava'].includes(cause) ? cause : 'hit'); },
      /** Un ami relève le héros tombé : il se relève sur place avec la moitié de sa vie. */
      rescue: () => { if (R && R.dead) { revive(true); return true; } return false; },
      /**
       * Relais pour des créatures qui ne vivent pas ici (jeu à deux) :
       * { strike(pos, r, dmg, opts) → bool, strikeAll(pos, r, dmg, opts) → n, hit(entity, dmg, opts) → bool } ou null.
       */
      setProxy: (p) => { if (R) R.proxy = p || null; },
      /** Points de vie d'une créature : { hp, max } ou null. */
      healthOf: (entity) => { if (!R) return null; for (const c of R.creatures) if (c.entity === entity) return { hp: c.hp, max: c.maxHp }; return null; },
      heal: (n) => { if (R && !R.dead) { R.hp = Math.min(maxHp(), R.hp + Math.max(0, n | 0)); renderHp(); } },
      get hp() { return R ? R.hp : 0; },
      get maxHp() { return R ? maxHp() : 0; },
      get dead() { return !!(R && R.dead); },
      /** Dégâts en plus par source (accessoires…) pour les attaques au corps à corps et les sorts. */
      setDamageBonus: (n, source = 'default') => { if (R) R.damageBonus.set(String(source), Math.max(0, Math.min(10, n | 0))); },
      get damageBonus() { return damageBonus(); },
      /**
       * Cœurs bonus par source (avatar, accessoires, boss…) : 0–4 chacune, 6 au total.
       * La vie actuelle suit à la hausse (+2 par cœur) et reste bornée à la baisse.
       */
      setBonusHearts: (n, source = 'avatar') => {
        if (!R) return;
        const before = maxHp();
        R.bonusHearts.set(String(source), Math.max(0, Math.min(4, n | 0)));
        const after = maxHp();
        R.hp = Math.max(1, Math.min(after, R.hp + Math.max(0, after - before)));
        renderHp();
      },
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
    ctx.on('game:save', ({ state }) => { state.rpg = { hp: R.hp }; });
    ctx.on('game:load', ({ state }) => {
      // Les entités de la scène précédente (cœurs à ramasser) ont disparu avec le rechargement.
      R.pickups.length = 0;
      R.dead = null;
      R.iframes = 1; // court répit à la reprise
      const hp = state.rpg && Number(state.rpg.hp);
      R.hp = Number.isFinite(hp) && hp > 0 ? Math.min(maxHp(), Math.round(hp)) : maxHp();
      skillsEl.hidden = true;
      renderHp();
    });
    ctx.on('engine:mode', ({ mode }) => {
      root.hidden = mode !== 'play';
      R.hp = maxHp();
      R.iframes = 0;
      R.dead = null;
      for (const k of R.pickups) ctx.engine.removeEntity(k.e);
      R.pickups.length = 0;
      skillsEl.hidden = true;
      renderHp();
    });
    ctx.on('engine:update', ({ dt, mode }) => {
      if (mode !== 'play') return;
      const input = ctx.input;
      R.cooldown = Math.max(0, R.cooldown - dt);
      const player = ctx.engine.findByTag('player');
      if (R.dead) {
        if ((R.dead.t -= dt) <= 0) revive();
        return; // aucune action pendant la mort
      }
      if (player) hazards(player);
      updatePickups(dt, player);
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
    for (const k of R.pickups) ctx.engine.removeEntity(k.e);
    if (R.dead) revive();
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
        let originalAnim = entity.sprite ? entity.sprite.anim : null;
        let originalTint = entity.sprite ? entity.sprite.tint : null;
        return {
          onPropsChanged(p) { props = p; },
          saveState() { return { dealt, depleted, timer, anim: originalAnim, tint: originalTint }; },
          loadState(st) {
            dealt = st.dealt | 0;
            depleted = !!st.depleted;
            timer = Number(st.timer) || 0;
            // L'entité sauvegardée peut porter l'aspect « épuisé » : on retrouve l'aspect d'origine.
            if (typeof st.anim === 'string') originalAnim = st.anim;
            if (typeof st.tint === 'string') originalTint = st.tint;
            if (entity.sprite) {
              entity.sprite.tint = originalTint;
              entity.sprite.anim = depleted && props.depletedAnim ? props.depletedAnim : originalAnim;
            }
            entity.visible = !depleted || !!props.depletedAnim;
          },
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
        damageCause: { type: 'enum', default: 'hit', options: ['hit', 'ice', 'lava'] },
        drop: { type: 'string', default: 'gelee' },
        dropQty: { type: 'int', default: 1, min: 0, max: 99 },
        xp: { type: 'int', default: 10, min: 0, max: 1000 },
      },
      create(entity, props, ctx) {
        const { engine, signals } = ctx;
        let hp = props.maxHp;
        let flash = 0;
        let tint = entity.sprite ? entity.sprite.tint : '#ffffff';
        const self = {
          entity,
          get hp() { return hp; },
          get maxHp() { return props.maxHp; },
          hit(dmg, from, opts = {}) {
            // Faiblesses / résistances (boss, accessoires) : un plugin ajuste ev.damage ou ev.knockback.
            const ev = { entity, damage: Math.max(0, Number(dmg) || 0), element: (opts && opts.element) || null, source: (opts && opts.source) || null, knockback: true };
            signals.emit('rpg:before-hit', ev);
            if (!(ev.damage > 0)) { signals.emit('rpg:resisted', { entity, element: ev.element }); return; }
            dmg = ev.damage;
            hp -= dmg;
            // Mémoire de la blessure : un chaman ne convertit pas une créature qu'on vient de frapper.
            entity.runtime.hurtAt = engine.time;
            entity.runtime.hpRatio = Math.max(0, hp) / props.maxHp;
            flash = 0.15;
            if (entity.sprite) entity.sprite.tint = '#ff6b5a';
            const dx = entity.position[0] - from[0], dz = entity.position[2] - from[2];
            const l = Math.hypot(dx, dz) || 1;
            if (entity.body && ev.knockback) { entity.body.velocity[0] = (dx / l) * 5; entity.body.velocity[2] = (dz / l) * 5; entity.body.velocity[1] = 4; }
            const fx = engine.services.get('fx');
            if (fx) fx.burst([entity.position[0], entity.position[1] + 0.4, entity.position[2]], { count: 4, tile: 10, tint: '#9fe08f', speed: 2.5, life: 0.5, size: 0.12 });
            signals.emit('rpg:hit', { entity, damage: dmg, hp, element: ev.element });
            if (hp <= 0) {
              const i = inv();
              if (i && props.drop && props.dropQty > 0) i.add(props.drop, props.dropQty);
              addXp('combat', props.xp);
              // 35 % de chance de laisser un cœur (générateur déterministe partagé).
              R.seed = (Math.imul(R.seed, 1103515245) + 12345) >>> 0;
              if ((R.seed >>> 8) % 100 < 35) dropHeart(entity.position);
              signals.emit('rpg:kill', { entity, element: ev.element });
              engine.removeEntity(entity);
            }
          },
        };
        return {
          start() { if (R) R.creatures.add(self); },
          saveState() { return { hp, tint }; },
          loadState(st) {
            hp = Math.max(1, Math.min(props.maxHp, st.hp | 0 || props.maxHp));
            entity.runtime.hpRatio = hp / props.maxHp;
            if (typeof st.tint === 'string') { tint = st.tint; if (entity.sprite) entity.sprite.tint = tint; }
          },
          onPropsChanged(p) { props = p; },
          update(dt) {
            if (flash > 0 && (flash -= dt) <= 0 && entity.sprite) entity.sprite.tint = tint;
            if (!R || props.contactDamage <= 0) return;
            // Apaisée (rituel du chaman) ou gelée : elle ne mord pas.
            if (entity.runtime.calmUntil > engine.time || entity.runtime.frozenUntil > engine.time) return;
            const pl = engine.findByTag('player');
            if (!pl) return;
            const dx = pl.position[0] - entity.position[0], dz = pl.position[2] - entity.position[2];
            // Portée de contact proportionnelle à la taille du corps (un T-rex mord de plus loin qu'un slime).
            const reach = 0.45 + (entity.body ? entity.body.radius : 0.3);
            const tall = Math.max(0.9, entity.body ? entity.body.height * 0.8 : 0.9);
            if (dx * dx + dz * dz < reach * reach && pl.position[1] - entity.position[1] < tall && entity.position[1] - pl.position[1] < 0.9) {
              damagePlayer(props.contactDamage, entity.position, props.damageCause || 'hit');
            }
          },
          destroy() { if (R) R.creatures.delete(self); },
        };
      },
    },
  ],
};
