// plugins/mechapeople.js — Le peuple mécha de la région cybernétique.
//
// La génération du monde pose un plateau de métal (biome « cybernétique ») loin du départ ; ce plugin y installe
// l'usine du peuple mécha. Le joueur y construit des robots (Sac → Peuple mécha, près de l'usine : ferraille ×6).
// Les robots ont la même silhouette que le mécha (couleurs à eux) et travaillent seuls :
//   - ramasseur : va chercher la ferraille du plateau et la rapporte au stock de l'usine ;
//   - bâtisseur : un à la fois, construit un hangar quand le stock suffit ;
//   - veilleur : la nuit, patrouille autour de l'usine, yeux allumés (la lumière fait fuir les créatures de la nuit) ;
//   - endormi : énergie à zéro.
// Tant qu'ils dépendent du joueur, leur énergie baisse (5 min) et il les recharge à l'usine (ferraille ×2).
// Indépendance : avec 3 robots et 2 hangars, le joueur peut rendre le peuple indépendant. Les robots se rechargent
// alors seuls, construisent eux-mêmes un robot de plus toutes les 2 minutes (si le stock suffit, 8 au plus) et
// offrent du métal au joueur quand il passe à l'usine. Règles pures : src/wilds.js.

import { MECHA_PEOPLE as MP, canBuildRobot, independenceStatus, stepEnergy, robotTask, hangarSlot } from '../src/wilds.js';

const GEN = 'genere';
const REGION = 'cybernétique';
let P = null;

function svc(name) { return P.ctx.engine.services.get(name); }
function inv() { return svc('inventory'); }
function banner(text, s = 3) { const i = inv(); if (i && i.banner) i.banner(text, s); }
function player() { return P.ctx.engine.findByTag('player'); }
const flat = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
const usine = () => P.ctx.engine.findByTag('usine');
const robots = () => P.ctx.engine.findAllByTag('robot');
const hangars = () => P.ctx.engine.findAllByTag('hangar');
const isNight = () => { const d = svc('daynight'); return !!(d && (d.phase === 'night' || d.phase === 'dusk')); };

/* --------------------------------------------------------------- Usine */
function groundY(x, z, fallback) {
  const ter = svc('terrain');
  if (!ter || !ter.exists) return fallback;
  const h = ter.heightAt(x, z);
  return h === null ? fallback : h;
}

/** Pose l'usine au centre de la région cybernétique (si elle existe et qu'il n'y a pas déjà d'usine). */
function ensureUsine(region = null) {
  if (usine()) return usine();
  const ter = svc('terrain');
  const r = region || (ter && ter.biomeRegion ? ter.biomeRegion(REGION) : null);
  if (!r) return null;
  const y = groundY(r.x, r.z, r.y ?? 0);
  const e = P.ctx.engine.createEntity({
    kind: 'actor', name: 'usine', position: [r.x, y, r.z], tags: ['usine', 'mecha-people', GEN],
    sprite: { anim: 'usine', size: [3.2, 3.2] },
  });
  P.ctx.signals.emit('mechapeople:usine', { entity: e });
  return e;
}

/* --------------------------------------------------------------- Robots */
function robotDesc(pos, energy = MP.energyMax) {
  return {
    kind: 'actor', name: 'robot', position: pos, tags: ['robot', 'mecha-people', 'glow', 'friend', GEN],
    sprite: { anim: 'robot', size: [1.5, 1.5] },
    body: { dynamic: true, radius: 0.3, height: 0.95, gravityScale: 1 },
    components: [{ type: 'Robot', props: { energy } }],
  };
}

function spawnRobot(by = 'player') {
  const u = usine();
  if (!u) return null;
  const k = robots().length;
  const a = k * 2.1 + 0.3;
  const x = u.position[0] + Math.cos(a) * 2.4, z = u.position[2] + Math.sin(a) * 2.4;
  const e = P.ctx.engine.createEntity(robotDesc([x, groundY(x, z, u.position[1]) + 0.05, z]));
  const fx = svc('fx');
  if (fx) fx.burst([x, e.position[1] + 0.8, z], { count: 14, tile: 3, tint: '#5af0ff', speed: 3, life: 0.6, size: 0.14 });
  P.ctx.signals.emit('mechapeople:robot-built', { entity: e, by, robots: robots().length });
  return e;
}

function nearUsine(pos, extra = 0) { const u = usine(); return !!u && flat(u.position, pos) <= MP.usineRadius + extra; }

function steer(e, tx, tz, speed, dt) {
  const b = e.body;
  if (!b) return Infinity;
  const p = e.position;
  let dx = tx - p[0], dz = tz - p[2];
  const d = Math.hypot(dx, dz);
  if (d < 0.35) { dx = 0; dz = 0; } else { dx /= d; dz /= d; }
  const water = svc('water');
  if ((dx || dz) && water && water.levelAt(p[0], p[2]) === null && water.levelAt(p[0] + dx * 0.6, p[2] + dz * 0.6) !== null) { dx = 0; dz = 0; }
  const k = b.onGround ? 1 : 0.35;
  b.velocity[0] += (dx * speed - b.velocity[0]) * Math.min(1, dt * 10 * k);
  b.velocity[2] += (dz * speed - b.velocity[2]) * Math.min(1, dt * 10 * k);
  if (b.onGround && b.wallBox && (dx || dz) && b.wallBox.max[1] - p[1] < 1.6 && Math.random() < 0.08) b.velocity[1] = 7.5;
  const r = P.ctx.camera.rightXZ;
  const side = b.velocity[0] * r[0] + b.velocity[2] * r[2];
  if (Math.abs(side) > 0.15) e.sprite.flipX = side < 0;
  return d;
}

/** Ferraille libre la plus proche de l'usine (pas encore prise par un robot, pas épuisée). */
function freeScrap(from) {
  const u = usine();
  if (!u) return null;
  const now = P.ctx.engine.time;
  let best = null, bd = Infinity;
  for (const s of P.ctx.engine.findAllByTag('scrap')) {
    if (s.visible === false || s.runtime.robotTakenUntil > now || s.runtime.robotClaim) continue;
    if (flat(s.position, u.position) > 26) continue;
    const d = flat(s.position, from);
    if (d < bd) { bd = d; best = s; }
  }
  return best;
}

function robotNode() {
  return {
    type: 'Robot',
    label: 'Robot (peuple mécha)',
    schema: { energy: { type: 'number', default: MP.energyMax, min: 0, max: MP.energyMax, step: 1 } },
    create(entity, props) {
      const rec = { entity, energy: props.energy, task: 'ramasseur', work: 0, target: null, carrying: false, patrol: entity.id * 1.7, wander: 0 };
      return {
        rec,
        start() { if (P) P.recs.set(entity.id, rec); },
        destroy() {
          if (P) P.recs.delete(entity.id);
          if (rec.target && rec.target.runtime) rec.target.runtime.robotClaim = false;
          if (P && P.builderId === entity.id) P.builderId = null;
        },
        onPropsChanged(p) { props = p; },
        saveState() { return { energy: rec.energy }; },
        loadState(st) { if (st && Number.isFinite(st.energy)) rec.energy = st.energy; },
        update(dt) { if (P) think(rec, dt); },
      };
    },
  };
}

function setRobotAnim(e, a) { if (e.sprite.anim !== a) { e.sprite.anim = a; e.sprite.time = 0; } }

function think(rec, dt) {
  const e = rec.entity, b = e.body;
  const u = usine();
  if (!b) return;
  if (!u) { b.velocity[0] *= 0.8; b.velocity[2] *= 0.8; return; }
  const near = nearUsine(e.position, 1);
  const before = rec.energy;
  rec.energy = stepEnergy(rec.energy, dt, P.independent, near);
  if (before > 0 && rec.energy <= 0) P.ctx.signals.emit('mechapeople:asleep', { entity: e });
  const task = robotTask({
    energy: rec.energy, night: isNight(), independent: P.independent,
    builderTaken: P.builderId !== null && P.builderId !== e.id, stock: P.stock, hangars: hangars().length, robots: P.recs.size,
  });
  if (task !== rec.task) {
    if (rec.task === 'batisseur' && P.builderId === e.id) P.builderId = null;
    if (rec.target && rec.target.runtime && !rec.carrying) rec.target.runtime.robotClaim = false;
    if (!rec.carrying) rec.target = null;
    rec.work = 0;
    rec.task = task;
  }
  e.runtime.glowOff = task === 'dort';
  if (task === 'dort') {
    b.velocity[0] *= 0.6; b.velocity[2] *= 0.6;
    setRobotAnim(e, 'robot_dort');
    return;
  }
  setRobotAnim(e, 'robot');
  const speed = 2.3;
  switch (task) {
    case 'veille': {
      rec.patrol += dt * 0.35;
      steer(e, u.position[0] + Math.cos(rec.patrol) * 5.5, u.position[2] + Math.sin(rec.patrol) * 5.5, speed * 0.8, dt);
      break;
    }
    case 'recharge': {
      if (flat(e.position, u.position) > 2.2) steer(e, u.position[0], u.position[2], speed, dt);
      else { b.velocity[0] *= 0.6; b.velocity[2] *= 0.6; }
      break;
    }
    case 'batisseur': {
      P.builderId = e.id;
      const slot = hangarSlot(u.position, hangars().length);
      if (steer(e, slot[0], slot[2], speed, dt) < 0.9) {
        b.velocity[0] *= 0.5; b.velocity[2] *= 0.5;
        rec.work += dt;
        if (rec.work >= MP.buildTime && P.stock >= MP.hangarCost) {
          rec.work = 0;
          P.stock -= MP.hangarCost;
          const h = P.ctx.engine.createEntity({
            kind: 'actor', name: 'hangar', position: [slot[0], groundY(slot[0], slot[2], u.position[1]), slot[2]], tags: ['hangar', 'mecha-people', GEN],
            sprite: { anim: 'hangar', size: [2.6, 2.6] },
          });
          P.builderId = null;
          P.ctx.signals.emit('mechapeople:hangar', { entity: h, hangars: hangars().length });
          refreshSac();
        }
      }
      break;
    }
    default: {   // ramasseur
      if (rec.carrying) {
        if (flat(e.position, u.position) > 2.4) steer(e, u.position[0], u.position[2], speed, dt);
        else {
          rec.carrying = false;
          P.stock += 1;
          P.ctx.signals.emit('mechapeople:gathered', { entity: e, stock: P.stock });
          refreshSac();
        }
        break;
      }
      if (!rec.target || !P.ctx.engine.byId.has(rec.target.id) || rec.target.visible === false) {
        if (rec.target && rec.target.runtime) rec.target.runtime.robotClaim = false;
        rec.target = freeScrap(e.position);
        if (rec.target) rec.target.runtime.robotClaim = true;
        rec.work = 0;
      }
      if (!rec.target) {
        // Rien à ramasser : petite ronde tranquille près de l'usine.
        if ((rec.wander -= dt) <= 0) { rec.wander = 3 + Math.random() * 3; rec.wx = u.position[0] + (Math.random() - 0.5) * 8; rec.wz = u.position[2] + (Math.random() - 0.5) * 8; }
        steer(e, rec.wx ?? u.position[0], rec.wz ?? u.position[2], speed * 0.5, dt);
        break;
      }
      if (steer(e, rec.target.position[0], rec.target.position[2], speed, dt) < 1) {
        b.velocity[0] *= 0.5; b.velocity[2] *= 0.5;
        rec.work += dt;
        if (rec.work >= MP.gatherTime) {
          const s = rec.target;
          s.runtime.robotClaim = false;
          s.runtime.robotTakenUntil = P.ctx.engine.time + 45;
          rec.target = null;
          rec.work = 0;
          rec.carrying = true;
        }
      }
    }
  }
}

/* --------------------------------------------------------------- Actions du joueur */
function count(item) { const i = inv(); return i ? i.count(item) : 0; }
function pay(cost) { const i = inv(); for (const [k, n] of Object.entries(cost)) i.add(k, -n); }
function have() { const o = {}; for (const k of ['ferraille', 'metal']) o[k] = count(k); return o; }
const costText = (cost) => Object.entries(cost).map(([k, n]) => `${k} ×${n}`).join(', ');

function buildRobot() {
  const pl = player();
  if (!usine()) return { ok: false, reason: 'Pas d’usine : le peuple mécha vit dans la région cybernétique d’un monde ouvert.' };
  if (!pl || !nearUsine(pl.position, 2)) return { ok: false, reason: 'Va à l’usine du peuple mécha pour construire un robot.' };
  const c = canBuildRobot(have(), robots().length);
  if (!c.ok) return { ok: false, reason: c.reason === 'full' ? `Le peuple a déjà ${MP.maxRobots} robots.` : `Il faut ${costText(MP.robotCost)} (ramasse la ferraille avec X).` };
  pay(MP.robotCost);
  const e = spawnRobot('player');
  banner(`Un nouveau robot ! (${robots().length} au total)`, 2.5);
  return { ok: true, entity: e };
}

function recharge() {
  const pl = player();
  if (P.independent) return { ok: false, reason: 'Le peuple est indépendant : ses robots se rechargent tout seuls.' };
  if (!pl || !nearUsine(pl.position, 2)) return { ok: false, reason: 'Va à l’usine pour recharger les robots.' };
  if (!robots().length) return { ok: false, reason: 'Aucun robot à recharger.' };
  const missing = Object.entries(MP.rechargeCost).some(([k, n]) => count(k) < n);
  if (missing) return { ok: false, reason: `Il faut ${costText(MP.rechargeCost)}.` };
  pay(MP.rechargeCost);
  for (const r of P.recs.values()) r.energy = MP.energyMax;
  P.ctx.signals.emit('mechapeople:recharged', { robots: P.recs.size });
  return { ok: true };
}

function giveScrap(n = 4) {
  const pl = player();
  if (!pl || !nearUsine(pl.position, 2)) return { ok: false, reason: 'Va à l’usine pour donner de la ferraille.' };
  const k = Math.min(n, count('ferraille'));
  if (k <= 0) return { ok: false, reason: 'Pas de ferraille dans le sac.' };
  inv().add('ferraille', -k);
  P.stock += k;
  P.ctx.signals.emit('mechapeople:gathered', { entity: null, stock: P.stock, given: k });
  return { ok: true, given: k };
}

function status() { return independenceStatus(robots().length, hangars().length, P.independent); }

function makeIndependent() {
  const st = status();
  if (st.independent) return { ok: false, reason: 'Le peuple mécha est déjà indépendant.' };
  if (!st.ready) return { ok: false, reason: `Encore ${st.needRobots} robot(s) et ${st.needHangars} hangar(s) avant l’indépendance.` };
  P.independent = true;
  P.selfBuildT = MP.selfBuildEvery;
  P.giftT = 8;                                       // premier cadeau peu après : la récompense se voit
  for (const r of P.recs.values()) r.energy = Math.max(r.energy, MP.energyMax * 0.6);
  const fx = svc('fx'), u = usine();
  if (fx && u) fx.burst([u.position[0], u.position[1] + 2, u.position[2]], { count: 40, tile: 10, tint: '#5af0ff', speed: 5, life: 1.2, size: 0.18 });
  banner('Le peuple mécha est libre ! Il construira ses propres robots et t’offrira du métal quand tu passes à l’usine.', 5);
  P.ctx.signals.emit('mechapeople:independent', { robots: robots().length });
  return { ok: true };
}

/** Vie du peuple indépendant : nouveaux robots, cadeaux. */
function updatePeople(dt) {
  if (!P.independent) return;
  const u = usine();
  if (!u) return;
  if ((P.selfBuildT -= dt) <= 0) {
    P.selfBuildT = MP.selfBuildEvery;
    if (P.stock >= MP.selfBuildCost && robots().length < MP.maxRobots) { P.stock -= MP.selfBuildCost; spawnRobot('people'); }
  }
  P.giftT -= dt;
  const pl = player();
  if (pl && P.giftT <= 0 && flat(pl.position, u.position) < MP.giftRange) {
    P.giftT = MP.giftEvery;
    const i = inv();
    if (i) i.add(MP.giftItem, MP.giftQty);
    banner(`Les robots t’offrent ${MP.giftQty} métal. Merci, ami !`, 3);
    P.ctx.signals.emit('mechapeople:gift', { item: MP.giftItem, qty: MP.giftQty });
  }
}

/* --------------------------------------------------------------- Sac : rubrique Peuple mécha */
const DIRS = ['à l’est', 'au sud-est', 'au sud', 'au sud-ouest', 'à l’ouest', 'au nord-ouest', 'au nord', 'au nord-est'];
function direction(from, to) {
  const a = Math.atan2(to[2] - from[2], to[0] - from[0]);
  return DIRS[((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8];
}

function section(doc, refresh, note) {
  const wrap = doc.createElement('div');
  wrap.className = 'list';
  const u = usine();
  const pl = player();
  const info = doc.createElement('small');
  if (!u) {
    info.textContent = 'Le peuple mécha vit dans la région cybernétique (un plateau de métal) d’un monde ouvert : onglet Terrain → Générer.';
    wrap.append(info);
    return wrap;
  }
  const st = status();
  const energy = P.recs.size ? Math.round([...P.recs.values()].reduce((s, r) => s + r.energy, 0) / P.recs.size) : 0;
  const where = pl && !nearUsine(pl.position, 2) ? `Usine à ${Math.round(flat(pl.position, u.position))} m ${direction(pl.position, u.position)}. ` : 'Tu es à l’usine. ';
  info.textContent = `${where}${st.robots} robot${st.robots > 1 ? 's' : ''} · ${st.hangars} hangar${st.hangars > 1 ? 's' : ''} · stock ${P.stock} ferraille`
    + (st.robots ? ` · énergie ${energy} %` : '') + (P.independent ? ' · peuple indépendant 🗽' : '');
  const btn = (label, aria, fn, disabled = false) => {
    const b = doc.createElement('button');
    b.type = 'button'; b.textContent = label; b.setAttribute('aria-label', aria); b.disabled = disabled;
    b.addEventListener('click', () => { const r = fn(); note(r.ok ? '' : r.reason); refresh(); });
    return b;
  };
  const near = !!pl && nearUsine(pl.position, 2);
  wrap.append(btn(`🤖 Construire un robot (${costText(MP.robotCost)})`, 'Construire un robot', () => {
    const r = buildRobot();
    if (r.ok) note('Robot construit : il va ramasser la ferraille tout seul.');
    return r;
  }, !near));
  if (!P.independent) wrap.append(btn(`🔋 Recharger les robots (${costText(MP.rechargeCost)})`, 'Recharger les robots', recharge, !near || !st.robots));
  wrap.append(btn('🔩 Donner 4 ferrailles au stock', 'Donner de la ferraille', () => giveScrap(4), !near));
  if (!P.independent) {
    const ib = btn('🗽 Rendre le peuple indépendant', 'Rendre le peuple mécha indépendant', makeIndependent, !st.ready);
    wrap.append(ib);
    const need = doc.createElement('small');
    need.textContent = st.ready ? 'Le peuple est prêt à vivre seul !' : `Indépendance : encore ${st.needRobots} robot(s) et ${st.needHangars} hangar(s) (les robots bâtissent les hangars avec ${MP.hangarCost} ferrailles du stock).`;
    wrap.append(need);
  }
  wrap.prepend(info);
  return wrap;
}
function refreshSac() { const sv = svc('survival'); if (sv && sv.open && sv.refresh) sv.refresh(); }

/* --------------------------------------------------------------- Plugin */
export default {
  id: 'mechapeople',
  name: 'Peuple mécha',
  version: '1.0.0',
  settings: {
    enabled: { type: 'bool', default: true, label: 'Peuple mécha dans la région cybernétique' },
  },

  setup(ctx, settings) {
    P = { ctx, settings, recs: new Map(), builderId: null, stock: 0, independent: false, selfBuildT: MP.selfBuildEvery, giftT: 20, labelOff: null, sectionOff: null };
    ctx.engine.services.set('mechapeople', {
      get usine() { return P ? usine() : null; },
      robots: () => (P ? robots() : []),
      hangars: () => (P ? hangars() : []),
      get stock() { return P ? P.stock : 0; },
      set stock(v) { if (P) P.stock = Math.max(0, Math.floor(Number(v) || 0)); },
      get independent() { return !!(P && P.independent); },
      status: () => status(),
      energyOf: (e) => { const r = P && e ? P.recs.get(e.id) : null; return r ? r.energy : null; },
      taskOf: (e) => { const r = P && e ? P.recs.get(e.id) : null; return r ? r.task : null; },
      setEnergy: (e, v) => { const r = P && e ? P.recs.get(e.id) : null; if (r) r.energy = Math.max(0, Math.min(MP.energyMax, v)); },
      /** Construit un robot à l'usine : { ok, reason?, id? } (le joueur doit être à l'usine et payer). */
      buildRobot: () => { const r = buildRobot(); return { ok: r.ok, reason: r.reason, id: r.entity ? r.entity.id : undefined }; },
      recharge: () => recharge(),
      giveScrap: (n) => giveScrap(n),
      makeIndependent: () => makeIndependent(),
      ensureUsine: () => ensureUsine(),
      rules: MP,
    });
    const mount = () => {
      const sv = svc('survival');
      if (sv && !P.sectionOff) P.sectionOff = sv.addSection({ id: 'mechapeople', label: 'Peuple mécha', render: section });
      const i = inv();
      if (i && i.addLabeler && !P.labelOff) P.labelOff = i.addLabeler((k) => (k === 'ferraille' ? 'ferraille' : k === 'mecha' ? 'armure mécha' : null));
    };
    mount();
    ctx.on('terrain:generated', ({ regions } = {}) => {
      if (!P.settings.enabled) return;
      P.stock = 0; P.independent = false; P.builderId = null;
      ensureUsine(regions && regions.cyber ? regions.cyber : null);
    });
    ctx.on('engine:update', ({ dt, mode }) => { if (mode === 'play') updatePeople(dt); });
    ctx.on('engine:mode', ({ mode }) => {
      mount();
      if (mode === 'play' && P.settings.enabled) ensureUsine();
      if (mode !== 'play') { P.builderId = null; P.stock = 0; P.independent = false; }
    });
    ctx.on('game:save', ({ state }) => { state.mechapeople = { stock: P.stock, independent: P.independent, selfBuildT: P.selfBuildT, giftT: P.giftT }; });
    ctx.on('game:load', ({ state }) => {
      const s = (state && state.mechapeople) || {};
      P.stock = Math.max(0, Math.floor(Number(s.stock) || 0));
      P.independent = !!s.independent;
      P.selfBuildT = Number.isFinite(s.selfBuildT) ? s.selfBuildT : MP.selfBuildEvery;
      P.giftT = Number.isFinite(s.giftT) ? s.giftT : 20;
      P.builderId = null;
    });
  },

  onSettingsChange(settings) { if (P) P.settings = settings; },

  teardown(ctx) {
    if (!P) return;
    if (P.sectionOff) P.sectionOff();
    if (P.labelOff) P.labelOff();
    ctx.engine.services.delete('mechapeople');
    P = null;
  },

  nodes: [robotNode()],
};
