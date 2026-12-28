// plugins/avatar.js — Choix de l'avatar : on joue un humain, un yéti, un homme-palmier, une grenouille,
// un ver de sable, un loup, un slime ou un golem, chacun avec ses habiletés.
//
// Au lancement d'une partie (Play), un écran « Choisis ton peuple » propose les huit espèces (toucher une carte,
// ou 1 à 8 au clavier). L'espèce choisie règle : sprites du joueur (marche, saut, nage, escalade), vitesse, saut,
// nage, cœurs bonus, immunités, attaque naturelle (G) et pouvoir (H, bouton tactile « Pouvoir »).
// Seul l'humain tient les objets (épée, baguette, outils) ; tout le monde peut fabriquer, creuser et bâtir.
// Le choix voyage avec la partie sauvegardée ; c'est aussi le peuple dont le joueur est le chaman (plugin village).

import { PEOPLES, PEOPLE_IDS } from '../src/peoples.js';

let A = null;
const STORE_KEY = 'm25d.avatar';

function svc(name) { return A.ctx.engine.services.get(name); }
function player() { return A.ctx.engine.findByTag('player'); }
function banner(text, s = 2.5) { const inv = svc('inventory'); if (inv && inv.banner) inv.banner(text, s); }
const def = () => PEOPLES[A.id] || PEOPLES.humain;
const now = () => A.ctx.engine.time;

/* --------------------------------------------------------------- Application au joueur */
function instancesOf(pl) {
  const out = {};
  for (const inst of pl.runtime.instances) if (inst && !out[inst.type]) out[inst.type] = inst;
  return out;
}

/** Applique l'espèce au joueur (props des briques de déplacement, sprite, cœurs). speedMul : bonus temporaire. */
function apply(speedMul = A.burrow > 0 ? 1.4 : 1) {
  const pl = player();
  if (!pl) return;
  const P = def();
  // Bonus de vitesse d'autres plugins (bottes…) : additionnés, appliqués en plus de l'espèce.
  let extra = 1;
  for (const v of A.speedBonus.values()) extra += v;
  speedMul *= extra;
  const inst = instancesOf(pl);
  const base = (i) => {
    if (!i) return null;
    if (!A.base.has(i)) A.base.set(i, { ...i.props });
    return A.base.get(i);
  };
  const pc = inst.PlayerController, sw = inst.Swimmer, cl = inst.Climber;
  const bpc = base(pc), bsw = base(sw), bcl = base(cl);
  if (pc) pc.propsChanged({ ...bpc, speed: bpc.speed * P.speed * speedMul, jumpVelocity: bpc.jumpVelocity * P.jump, animIdle: P.anims.idle, animWalk: P.anims.walk, animJump: P.anims.jump });
  if (sw) sw.propsChanged({ ...bsw, maxSpeed: bsw.maxSpeed * P.swim, animSwim: P.anims.swim });
  if (cl) cl.propsChanged({ ...bcl, animClimb: P.anims.climb });
  const mecha = svc('mecha');
  if (!(mecha && mecha.active)) {
    pl.sprite.size = [P.size, P.size];
    if (!pl.runtime.animLock) { pl.sprite.anim = P.anims.idle; pl.sprite.time = 0; }
  }
  pl.runtime.idleAnim = P.anims.idle;
  pl.runtime.people = A.id;
  const skills = svc('skills');
  if (skills && skills.setBonusHearts) skills.setBonusHearts(P.hearts);
  if (P.tools) for (const h of A.ctx.engine.findAllByTag('held')) if (h.attach) h.attach.visible = true;
}

function choose(id, { silent = false } = {}) {
  if (!PEOPLES[id]) return false;
  const changed = A.id !== id;
  A.id = id;
  A.chosen = true;
  A.cd = 0; A.burrow = 0; A.pound = false;
  try { globalThis.localStorage?.setItem(STORE_KEY, id); } catch { /* stockage indisponible */ }
  apply();
  closePicker();
  if (!silent) banner(`Tu es ${def().label === 'Humain' ? 'un humain' : def().label.toLowerCase()} : chaman du ${def().people.replace('Peuple des ', 'peuple des ').toLowerCase()}. ${def().ability.label} : H.`, 4);
  A.ctx.signals.emit('avatar:chosen', { id, changed, people: def().people });
  return true;
}

/* --------------------------------------------------------------- Écran de choix */
const CSS = `
.m25d-avatar{position:absolute;inset:0;display:grid;place-items:center;background:rgba(6,6,10,.72);pointer-events:auto;z-index:9;
  font:12px/1.35 "IBM Plex Mono",ui-monospace,Consolas,monospace;color:#e8e2cc;touch-action:manipulation}
.m25d-avatar[hidden]{display:none}
.m25d-avatar .card{background:#0e0e14;border:1px solid #c8a84b;padding:14px;max-width:min(840px,calc(100% - 24px));max-height:calc(100% - 24px);overflow:auto;-webkit-overflow-scrolling:touch}
.m25d-avatar h2{margin:0 0 4px;font-size:16px;color:#c8a84b;letter-spacing:.06em}
.m25d-avatar p.sub{margin:0 0 10px;color:#b8b2a2}
.m25d-avatar .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(185px,1fr));gap:8px}
.m25d-avatar button.pick{display:grid;grid-template-columns:44px 1fr;gap:8px;align-items:start;text-align:left;background:#15151d;border:1px solid #3a3a4a;
  color:inherit;font:inherit;padding:8px;cursor:pointer;min-height:76px;touch-action:manipulation}
.m25d-avatar button.pick:hover,.m25d-avatar button.pick:focus-visible{border-color:#c8a84b;outline:none}
.m25d-avatar button.pick.last{border-color:#7ad0f0}
/* .viewport canvas (plein cadre, absolu) ne doit pas s'appliquer aux aperçus. */
.m25d-avatar canvas{position:static;inset:auto;display:block;width:44px;height:44px;image-rendering:pixelated;background:#24242e}
.m25d-avatar b{display:block;color:#f0e8d0}
.m25d-avatar small{display:block;color:#b8b2a2;font-size:10.5px}
.m25d-avatar small.pow{color:#7ad0f0}
`;

const el = (doc, tag, props = {}, ...kids) => {
  const e = doc.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === 'class') e.className = v;
    else if (k === 'on') for (const [ev, fn] of Object.entries(v)) e.addEventListener(ev, fn);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) e.append(c);
  return e;
};

function preview(doc, anim) {
  const c = doc.createElement('canvas');
  c.width = 16; c.height = 16;
  const atlas = A.ctx.engine.sprites;
  const a = atlas && atlas.anims && atlas.anims[anim];
  if (a && a.frames.length) {
    const px = atlas.readCell(a.frames[0]);
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px), 16, 16), 0, 0);
  }
  return c;
}

function openPicker() {
  const doc = A.doc;
  const last = (() => { try { return globalThis.localStorage?.getItem(STORE_KEY); } catch { return null; } })();
  const cards = PEOPLE_IDS.map((id, k) => {
    const P = PEOPLES[id];
    return el(doc, 'button', { type: 'button', class: `pick${id === (A.chosen ? A.id : last) ? ' last' : ''}`, 'data-id': id, 'aria-label': `${P.label} : ${P.blurb}`, on: { click: () => choose(id) } },
      preview(doc, P.anims.walk),
      el(doc, 'span', {}, el(doc, 'b', {}, `${k + 1}. ${P.label}`), el(doc, 'small', {}, P.blurb), el(doc, 'small', { class: 'pow' }, `Pouvoir : ${P.ability.label}`)));
  });
  A.root.replaceChildren(el(doc, 'div', { class: 'card', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Choisis ton peuple' },
    el(doc, 'h2', {}, 'Choisis ton peuple'),
    el(doc, 'p', { class: 'sub' }, 'Tu en deviens le chaman : convertis les créatures en douceur (T) et fais grandir ton village (J).'),
    el(doc, 'div', { class: 'grid' }, cards)));
  A.root.hidden = false;
  A.ctx.engine.paused = true;
  A.open = true;
  const first = A.root.querySelector('button.pick.last') || A.root.querySelector('button.pick');
  if (first) first.focus({ preventScroll: true });
}

function closePicker() {
  if (!A.open) return;
  A.open = false;
  A.root.hidden = true;
  const save = svc('save');
  if (!(save && save.isOpen) && !A.ctx.engine.services.get('village')?.open) A.ctx.engine.paused = false;
}

/* --------------------------------------------------------------- Pouvoirs */
function facing(pl) {
  const r = A.ctx.camera.rightXZ;
  const f = pl.sprite.flipX ? -1 : 1;
  return [r[0] * f, r[2] * f];
}
function front(pl, d) { const f = facing(pl); return [pl.position[0] + f[0] * d, pl.position[1] + 0.5, pl.position[2] + f[1] * d]; }
function creaturesNear(pos, radius) {
  return A.ctx.engine.findAllByTag('enemy').filter((e) => Math.hypot(e.position[0] - pos[0], e.position[2] - pos[2]) <= radius && Math.abs(e.position[1] - pos[1]) < 3);
}

function useAbility() {
  const pl = player();
  if (!pl || A.cd > 0) return;
  const skills = svc('skills'), fx = svc('fx');
  if (skills && skills.dead) return;
  const P = def();
  const { signals } = A.ctx;
  A.cd = P.ability.cooldown;
  switch (P.ability.id) {
    case 'ralliement':
      signals.emit('avatar:rally', { position: Array.from(pl.position), radius: 9 });
      if (fx) fx.burst([pl.position[0], pl.position[1] + 1, pl.position[2]], { count: 12, tile: 10, tint: '#f0b030', speed: 3, life: 0.8, size: 0.12 });
      banner('Ralliement : ton peuple reprend courage.', 2);
      break;
    case 'souffle': {
      const c = front(pl, 1.6);
      if (skills) skills.strikeAll(c, 1.8, 2, pl.position);
      for (const e of creaturesNear(c, 2.2)) { e.runtime.frozenUntil = now() + 2.5; }
      if (fx) fx.burst(c, { count: 18, tile: 11, tint: '#cfefff', speed: 3.5, life: 0.7, size: 0.16 });
      break;
    }
    case 'noix': {
      const f = facing(pl);
      const e = A.ctx.engine.createEntity({ kind: 'actor', transient: true, name: 'noix_de_coco', tags: ['projectile'],
        position: [pl.position[0] + f[0] * 0.4, pl.position[1] + 0.9, pl.position[2] + f[1] * 0.4],
        sprite: { anim: 'rock', size: [0.45, 0.45], tint: '#8a5a2e', shadow: false } });
      A.shots.push({ e, v: [f[0] * 11, 3.5, f[1] * 11], life: 1.6 });
      break;
    }
    case 'langue': {
      const c = front(pl, 2.6);
      if (skills) skills.strike(c, 1.9, 2, pl.position);
      if (fx) for (let k = 1; k <= 4; k++) { const p = front(pl, k * 0.65); fx.burst(p, { count: 1, tile: 6, tint: '#e86a8a', speed: 0.2, life: 0.25, size: 0.12 }); }
      break;
    }
    case 'terrier':
      A.burrow = 5;
      apply(1.4);
      if (fx) fx.burst([pl.position[0], pl.position[1] + 0.2, pl.position[2]], { count: 12, tile: 9, speed: 3, life: 0.6, size: 0.14 });
      break;
    case 'hurlement': {
      for (const e of creaturesNear(pl.position, 10)) { e.runtime.fleeUntil = now() + 4; e.runtime.fleeFrom = [pl.position[0], pl.position[2]]; }
      signals.emit('avatar:howl', { position: Array.from(pl.position), radius: 10 });
      break;
    }
    case 'rebond':
      if (pl.body) { pl.body.velocity[1] = 14; pl.body.onGround = false; A.pound = true; A.air = 0; }
      break;
    case 'seisme': {
      if (skills) skills.strikeAll([pl.position[0], pl.position[1] + 0.4, pl.position[2]], 3, 3, pl.position);
      const w = svc('world');
      if (w && w.quake) w.quake({ center: Array.from(pl.position), intensity: 0.25, duration: 0.8, radius: 10, deform: false });
      if (fx) fx.burst([pl.position[0], pl.position[1] + 0.1, pl.position[2]], { count: 24, tile: 3, speed: 5, life: 0.7, size: 0.18 });
      break;
    }
    default: break;
  }
  signals.emit('avatar:ability', { id: P.ability.id, people: A.id });
}

function updateShots(dt) {
  const skills = svc('skills'), ter = svc('terrain');
  for (let i = A.shots.length - 1; i >= 0; i--) {
    const s = A.shots[i];
    s.life -= dt;
    s.v[1] -= 18 * dt;
    const p = s.e.position;
    p[0] += s.v[0] * dt; p[1] += s.v[1] * dt; p[2] += s.v[2] * dt;
    A.ctx.engine.notifyChanged(s.e);
    const ground = ter && ter.exists ? ter.heightAt(p[0], p[2], p[1]) : null;
    const hit = skills && skills.strike([p[0], p[1], p[2]], 0.8, 2, p);
    if (hit || s.life <= 0 || (ground !== null && p[1] <= ground)) {
      const fx = svc('fx');
      if (fx) fx.burst([p[0], p[1], p[2]], { count: 6, tile: 5, tint: '#8a5a2e', speed: 2, life: 0.4, size: 0.1 });
      A.ctx.engine.removeEntity(s.e);
      A.shots.splice(i, 1);
    }
  }
}

/* --------------------------------------------------------------- Boucle */
function update(dt) {
  const { input } = A.ctx;
  const pl = player();
  if (!pl || A.open) return;
  const P = def();
  A.cd = Math.max(0, A.cd - dt);
  if (input.wasPressed(A.settings.abilityKey)) { input.consume(A.settings.abilityKey); useAbility(); }
  updateShots(dt);
  // Les non-humains ne tiennent pas d'objets.
  if (!P.tools) for (const h of A.ctx.engine.findAllByTag('held')) if (h.attach) h.attach.visible = false;
  // Terrier : sprite enfoui, puis sortie.
  if (A.burrow > 0) {
    A.burrow -= dt;
    pl.runtime.animLock = 'burrow';
    if (pl.sprite.anim !== 'ver_terre') { pl.sprite.anim = 'ver_terre'; pl.sprite.time = 0; }
    if (A.burrow <= 0) { A.burrow = 0; if (pl.runtime.animLock === 'burrow') pl.runtime.animLock = null; apply(); }
  }
  // Rebond écrasant : à l'atterrissage, onde de choc.
  if (A.pound && pl.body) {
    A.air += dt;
    if (A.air > 0.2 && pl.body.onGround) {
      A.pound = false;
      const skills = svc('skills'), fx = svc('fx');
      if (skills) skills.strikeAll([pl.position[0], pl.position[1] + 0.4, pl.position[2]], 2.4, 2, pl.position);
      if (fx) fx.burst([pl.position[0], pl.position[1] + 0.1, pl.position[2]], { count: 16, tile: 10, tint: '#8ae86a', speed: 4, life: 0.5, size: 0.16 });
      A.ctx.signals.emit('avatar:pound', {});
    }
  }
  // Soins passifs : l'homme-palmier au soleil sur la terre, le slime dans le slime.
  A.regen += dt;
  const skills = svc('skills');
  if (skills && !skills.dead) {
    const p = pl.position;
    if (A.id === 'palmier' && A.regen > 15) {
      A.regen = 0;
      const ter = svc('terrain');
      if (ter && ter.materialAt && ter.materialAt(p[0], p[2], p[1] + 0.3) === 'terre' && !(ter.inCave && ter.inCave(p[0], p[2], p[1] + 0.3))) skills.heal(1);
    } else if (A.id === 'slime' && A.regen > 3) {
      A.regen = 0;
      const w = svc('water');
      if (w && w.liquidAt && w.liquidAt(p[0], p[2]) === 'slime') skills.heal(1);
    } else if (A.regen > 20) A.regen = 0;
  }
}

function onBeforeDamage(ev) {
  if (!A || ev.cancel) return;
  if (A.burrow > 0 || def().immune.includes(ev.cause)) ev.cancel = true;
}

function onBeforeAttack(ev) {
  if (!A || ev.cancel) return;
  const P = def();
  if (P.tools || !P.attack) return;
  ev.cancel = true;
  if (A.burrow > 0 || A.atkCd > now()) return;
  A.atkCd = now() + 0.45;
  const pl = ev.entity;
  const skills = svc('skills');
  const lvl = skills ? skills.level('combat') : 0;
  const dmg = P.attack.damage + Math.floor(lvl / 2);
  const c = front(pl, 0.9);
  if (skills) skills.strike(c, P.attack.radius, dmg, pl.position);
  A.ctx.signals.emit('rpg:swing', { damage: dmg, sword: false, people: A.id });
}

/* --------------------------------------------------------------- Plugin */
export default {
  id: 'avatar',
  name: 'Avatar et espèces jouables',
  version: '1.0.0',
  settings: {
    askAtStart: { type: 'bool', default: true, label: 'Proposer le choix du peuple au lancement' },
    defaultPeople: { type: 'enum', default: 'humain', options: PEOPLE_IDS, label: 'Peuple par défaut (sans choix)' },
    abilityKey: { type: 'string', default: 'KeyH', label: 'Touche pouvoir' },
  },

  setup(ctx, settings) {
    const doc = ctx.overlay.ownerDocument;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
    const root = doc.createElement('div');
    root.className = 'm25d-avatar';
    root.hidden = true;
    ctx.overlay.append(root);
    A = { ctx, settings, doc, sheet, root, id: settings.defaultPeople, chosen: false, open: false, base: new WeakMap(), cd: 0, atkCd: 0, burrow: 0, pound: false, air: 0, regen: 0, shots: [], ask: 0, listeners: [], speedBonus: new Map() };
    // Lien direct vers un peuple (ex. index.html?jeu=1&avatar=yeti) : pas de fenêtre de choix au lancement.
    try { const q = new URLSearchParams(globalThis.location ? globalThis.location.search : '').get('avatar'); if (q && PEOPLES[q]) A.urlPick = q; } catch { /* pas d'URL */ }
    const listen = (t, ev, fn, o) => { t.addEventListener(ev, fn, o); A.listeners.push([t, ev, fn, o]); };
    listen(doc, 'keydown', (e) => {
      if (!A.open) return;
      const n = /^Digit([1-8])$/.exec(e.code);
      // stopPropagation : la touche ne doit pas aussi atteindre le jeu (barre d'objets, menu).
      if (n) { e.preventDefault(); e.stopPropagation(); choose(PEOPLE_IDS[Number(n[1]) - 1]); }
      else if (e.code === 'Escape' || e.code === 'Enter') {
        e.preventDefault(); e.stopPropagation();
        const f = doc.activeElement && doc.activeElement.dataset ? doc.activeElement.dataset.id : null;
        choose(e.code === 'Enter' && f ? f : (A.chosen ? A.id : A.settings.defaultPeople));
      }
    }, true);

    ctx.engine.services.set('avatar', {
      get id() { return A ? A.id : null; },
      get def() { return A ? def() : null; },
      get open() { return !!(A && A.open); },
      get cooldown() { return A ? A.cd : 0; },
      choose: (id) => choose(id),
      openPicker: () => openPicker(),
      useAbility: () => useAbility(),
      /** Bonus de vitesse additif par source (0,08 = +8 %). Réappliqué aussitôt au joueur. */
      setSpeedBonus: (v, source = 'default') => { A.speedBonus.set(String(source), Math.max(0, Math.min(1, Number(v) || 0))); if (A.ctx.engine.mode === 'play') apply(); },
      peoples: PEOPLES,
    });
    ctx.on('rpg:before-damage', onBeforeDamage);
    ctx.on('rpg:before-attack', onBeforeAttack);
    ctx.on('engine:update', ({ dt, mode }) => { if (mode === 'play') update(dt); });
    ctx.on('engine:mode', ({ mode }) => {
      clearTimeout(A.ask);
      for (const s of A.shots) ctx.engine.removeEntity(s.e);
      A.shots.length = 0; A.burrow = 0; A.pound = false; A.cd = 0;
      A.base = new WeakMap();
      if (mode !== 'play') { A.chosen = false; A.id = A.settings.defaultPeople; if (A.open) { A.open = false; root.hidden = true; } return; }
      // Choix proposé juste après le lancement (annulé si une partie sauvegardée est en cours de chargement).
      A.ask = setTimeout(() => {
        if (!A || ctx.engine.mode !== 'play') return;
        if (A.urlPick && !A.chosen) choose(A.urlPick, { silent: true });
        else if (A.settings.askAtStart && !A.chosen) openPicker(); else apply();
      }, 60);
    });
    ctx.on('mecha:exit', () => apply());
    ctx.on('game:save', ({ state }) => { state.avatar = { id: A.id, chosen: A.chosen }; });
    ctx.on('game:load', ({ state }) => {
      clearTimeout(A.ask);
      A.base = new WeakMap();
      const s = state && state.avatar;
      if (s && PEOPLES[s.id]) choose(s.id, { silent: true });
      else if (A.urlPick) choose(A.urlPick, { silent: true });
      else if (A.settings.askAtStart) A.ask = setTimeout(() => { if (A && !A.chosen && ctx.engine.mode === 'play') openPicker(); }, 60);
    });
  },

  onSettingsChange(settings) { if (A) A.settings = settings; },

  teardown(ctx) {
    if (!A) return;
    clearTimeout(A.ask);
    for (const [t, ev, fn, o] of A.listeners) t.removeEventListener(ev, fn, o);
    for (const s of A.shots) ctx.engine.removeEntity(s.e);
    A.root.remove();
    A.doc.adoptedStyleSheets = A.doc.adoptedStyleSheets.filter((x) => x !== A.sheet);
    ctx.engine.services.delete('avatar');
    A = null;
  },
};
