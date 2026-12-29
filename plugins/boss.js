// plugins/boss.js — Trois gardiens dans le monde ouvert.
//
// Golem de magma (désert, savane, montagne), Reine des neiges (toundra, montagne), Slime-mère (marais, plaine, forêt).
// Chacun dort dans son antre (cercle au sol) et se réveille quand on s'approche (12 m). Sous 50 % de vie il enrage :
// plus rapide, attaque spéciale plus fréquente. Immunisé contre son élément, double dégâts de l'élément qui le bat.
// Attaques spéciales annoncées au sol (cercle rouge) pour qu'un enfant ait le temps de s'écarter.
// Récompense : 3 cristaux, un accessoire enchanté ★★ et un cœur de plus (jusqu'à 3). Gardé dans la sauvegarde.
// Boss de la nuit (D.night, lot 6) : le Grand Squelette n'a pas d'antre. Il sort de terre près du héros quand la nuit
// tombe (une fois par nuit tant qu'il n'est pas vaincu), le suit partout, et retourne dormir à l'aube. Seule la foudre
// le blesse (D.onlyWeak). Il donne l'armure mécha (D.reward.item).

import { BOSSES, BOSS_IDS, ELEMENTS, bossPhase, specialEvery, elementMultiplier, crystalItem, accessoryLabel } from '../src/arcana.js';

let B = null;
const WAKE = 12;
const ARENA = 10;

function svc(name) { return B.ctx.engine.services.get(name); }
function banner(text, s = 3) { const i = svc('inventory'); if (i && i.banner) i.banner(text, s); }
function player() { return B.ctx.engine.findByTag('player'); }
const flat = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);

/* --------------------------------------------------------------- Brique Boss */
function bossNode() {
  return {
    type: 'Boss',
    label: 'Gardien (boss)',
    schema: {
      boss: { type: 'enum', default: 'golem_magma', options: BOSS_IDS },
      home: { type: 'vec3', default: [0, 0, 0] },
    },
    create(entity, props) {
      const D = () => BOSSES[props.boss];
      const rec = { entity, props, awake: false, special: 4, tele: null, jump: null, hitCd: 0, phase: 1 };
      return {
        rec,
        start() { if (B) B.alive.set(props.boss, rec); if (entity.runtime.bossWake) { rec.awake = true; rec.special = 4; } },
        destroy() { if (B && B.alive.get(props.boss) === rec) B.alive.delete(props.boss); },
        onPropsChanged(p) { props = p; rec.props = p; },
        saveState() { return { awake: rec.awake }; },
        loadState(st) { rec.awake = !!(st && st.awake); },
        update(dt) { if (B) think(rec, D(), dt); },
      };
    },
  };
}

function think(rec, D, dt) {
  const { engine, signals } = B.ctx;
  const e = rec.entity;
  const pl = player();
  if (!pl || !e.body) return;
  const skills = svc('skills');
  const hp = skills && skills.healthOf ? skills.healthOf(e) : null;
  const phase = hp ? bossPhase(hp.hp, hp.max) : 1;
  if (phase !== rec.phase) {
    rec.phase = phase;
    if (phase === 2) { banner(`${D.label} enrage !`, 2.5); signals.emit('boss:phase', { boss: rec.props.boss, phase }); }
  }
  const d = flat(pl.position, e.position);
  if (D.night) { rec.props.home[0] = e.position[0]; rec.props.home[1] = e.position[1]; rec.props.home[2] = e.position[2]; }
  const home = rec.props.home;
  if (!rec.awake) {
    e.body.velocity[0] *= 0.8; e.body.velocity[2] *= 0.8;
    if (d < WAKE && !(skills && skills.dead)) {
      rec.awake = true;
      rec.special = 2.5;
      banner(`${D.label} se réveille ! ${D.text}`, 4);
      signals.emit('boss:awake', { boss: rec.props.boss, entity: e });
    }
    return;
  }
  // Le joueur s'éloigne ou meurt : le gardien rentre dans son antre et se rendort (sa vie ne remonte pas).
  if ((skills && skills.dead) || d > ARENA * 3) {
    const h = flat(e.position, home);
    if (h > 1.5) move(e, home, D.speed, dt);
    else { rec.awake = false; rec.tele = null; signals.emit('boss:sleep', { boss: rec.props.boss }); }
    return;
  }
  if (e.runtime.frozenUntil > engine.time) { e.body.velocity[0] = 0; e.body.velocity[2] = 0; return; }
  // Télégraphe en cours : le gardien se fige puis frappe.
  if (rec.tele) {
    e.body.velocity[0] *= 0.7; e.body.velocity[2] *= 0.7;
    if ((rec.tele.t -= dt) <= 0) { const t = rec.tele; rec.tele = null; resolve(rec, D, t); }
    return;
  }
  if (rec.jump) {
    if (e.body.onGround && rec.jump.air > 0.2) { const j = rec.jump; rec.jump = null; slam(rec, D, j); }
    rec.jump && (rec.jump.air += dt);
    return;
  }
  const speed = D.speed * (phase === 2 ? 1.35 : 1);
  // Ne quitte pas trop son antre : le combat a lieu dans l'arène.
  const target = flat(pl.position, home) < ARENA * 1.8 ? pl.position : home;
  if (d > 1.6) move(e, target, speed, dt); else { e.body.velocity[0] *= 0.6; e.body.velocity[2] *= 0.6; }
  rec.special -= dt;
  if (rec.special <= 0) { rec.special = specialEvery(phase); begin(rec, D, pl, phase); }
}

function move(e, to, speed, dt) {
  const b = e.body;
  let dx = to[0] - e.position[0], dz = to[2] - e.position[2];
  const l = Math.hypot(dx, dz);
  if (l < 0.01) return;
  dx /= l; dz /= l;
  const water = svc('water');
  if (water && water.levelAt(e.position[0] + dx, e.position[2] + dz) !== null && water.levelAt(e.position[0], e.position[2]) === null) { b.velocity[0] = 0; b.velocity[2] = 0; return; }
  b.velocity[0] += (dx * speed - b.velocity[0]) * Math.min(1, dt * 6);
  b.velocity[2] += (dz * speed - b.velocity[2]) * Math.min(1, dt * 6);
  if (b.onGround && b.wallBox && b.wallBox.max[1] - e.position[1] < 2.2) b.velocity[1] = 8;
  const r = B.ctx.camera.rightXZ;
  if (e.sprite && Math.abs(dx * r[0] + dz * r[2]) > 0.2) e.sprite.flipX = (dx * r[0] + dz * r[2]) < 0;
}

/** Début d'une attaque spéciale : zones annoncées au sol, frappe après un délai. */
function begin(rec, D, pl, phase) {
  const e = rec.entity;
  const { signals } = B.ctx;
  if (D.special === 'rocks') {
    const n = phase === 2 ? 4 : 3;
    const zones = [];
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2, r = k === 0 ? 0 : 1.5 + Math.random() * 2.5;
      zones.push({ x: pl.position[0] + Math.cos(a) * r, z: pl.position[2] + Math.sin(a) * r, y: pl.position[1], r: 1.4 });
    }
    rec.tele = { kind: 'rocks', t: 1.4, zones };
  } else if (D.special === 'breath') {
    const dx = pl.position[0] - e.position[0], dz = pl.position[2] - e.position[2];
    const l = Math.hypot(dx, dz) || 1;
    rec.tele = { kind: 'breath', t: 1.0, dir: [dx / l, dz / l], len: 6, half: 0.6 };
    if (phase === 2) summon(e, 'loup', 2, 4);
  } else if (D.special === 'bones') {
    // Pluie d'os (annoncée au sol) ; enragé, il appelle deux squelettes farceurs.
    const n = phase === 2 ? 4 : 3;
    const zones = [];
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2, r = k === 0 ? 0 : 1.5 + Math.random() * 2.5;
      zones.push({ x: pl.position[0] + Math.cos(a) * r, z: pl.position[2] + Math.sin(a) * r, y: pl.position[1], r: 1.3 });
    }
    rec.tele = { kind: 'bones', t: 1.5, zones };
    if (phase === 2) {
      const nl = svc('nightlife');
      const mine = B.ctx.engine.findAllByTag(`minion-${e.id}`).length;
      if (nl && nl.spawnAt) for (let k = 0; k < Math.min(2, 4 - mine); k++) {
        const a = Math.random() * Math.PI * 2;
        const c = nl.spawnAt('squelette', [e.position[0] + Math.cos(a) * 2.5, e.position[1] + 0.3, e.position[2] + Math.sin(a) * 2.5]);
        if (c) { c.tags.add(`minion-${e.id}`); B.ctx.engine.notifyChanged(c); }
      }
    }
  } else if (D.special === 'split') {
    const dx = pl.position[0] - e.position[0], dz = pl.position[2] - e.position[2];
    rec.tele = { kind: 'leap', t: 0.7, to: [pl.position[0], pl.position[1], pl.position[2]], zones: [{ x: pl.position[0], z: pl.position[2], y: pl.position[1], r: 2.6 }], dir: [dx, dz] };
    if (phase === 2) summon(e, 'slime', 2, 6);
  }
  signals.emit('boss:special', { boss: rec.props.boss, kind: rec.tele && rec.tele.kind });
}

function resolve(rec, D, t) {
  const e = rec.entity;
  const pl = player();
  const skills = svc('skills'), fx = svc('fx');
  if (!pl || !skills) return;
  if (t.kind === 'rocks') {
    for (const z of t.zones) {
      if (fx) fx.burst([z.x, z.y + 0.3, z.z], { count: 14, tile: 10, tint: '#ff7a3a', speed: 4, life: 0.7, size: 0.16 });
      if (Math.hypot(pl.position[0] - z.x, pl.position[2] - z.z) < z.r) skills.damagePlayer(2, [z.x, z.y, z.z], 'lava');
    }
    B.ctx.signals.emit('boss:impact', { boss: rec.props.boss, kind: 'rocks' });
  } else if (t.kind === 'bones') {
    for (const z of t.zones) {
      if (fx) fx.burst([z.x, z.y + 0.3, z.z], { count: 12, tile: 10, tint: '#f2ead8', speed: 3.5, life: 0.7, size: 0.16 });
      if (Math.hypot(pl.position[0] - z.x, pl.position[2] - z.z) < z.r) skills.damagePlayer(1, [z.x, z.y, z.z], 'hit');
    }
    B.ctx.signals.emit('boss:impact', { boss: rec.props.boss, kind: 'bones' });
  } else if (t.kind === 'breath') {
    const dx = pl.position[0] - e.position[0], dz = pl.position[2] - e.position[2];
    const along = dx * t.dir[0] + dz * t.dir[1];
    const side = Math.abs(dx * -t.dir[1] + dz * t.dir[0]);
    if (fx) for (let k = 1; k <= 5; k++) fx.burst([e.position[0] + t.dir[0] * k * 1.2, e.position[1] + 1, e.position[2] + t.dir[1] * k * 1.2], { count: 4, tile: 10, tint: '#bfe8ff', speed: 1.5, life: 0.6, size: 0.14 });
    if (along > 0 && along < t.len && side < 0.8 + along * t.half * 0.5) skills.damagePlayer(2, e.position, 'ice');
    B.ctx.signals.emit('boss:impact', { boss: rec.props.boss, kind: 'breath' });
  } else if (t.kind === 'leap') {
    const dx = t.to[0] - e.position[0], dz = t.to[2] - e.position[2];
    const T = 0.9;
    e.body.velocity[0] = dx / T; e.body.velocity[2] = dz / T; e.body.velocity[1] = 9;
    rec.jump = { air: 0, zones: t.zones };
  }
}

function slam(rec, D, j) {
  const pl = player(), skills = svc('skills'), fx = svc('fx');
  const e = rec.entity;
  if (fx) fx.burst([e.position[0], e.position[1] + 0.2, e.position[2]], { count: 20, tile: 10, tint: D.tint, speed: 4.5, life: 0.7, size: 0.16 });
  if (pl && skills && flat(pl.position, e.position) < 2.6 && Math.abs(pl.position[1] - e.position[1]) < 1.5) skills.damagePlayer(D.contact, e.position, D.cause);
  B.ctx.signals.emit('boss:impact', { boss: rec.props.boss, kind: 'slam' });
}

function summon(e, species, n, cap) {
  const wb = svc('world-builder');
  if (!wb) return;
  const mine = B.ctx.engine.findAllByTag(`minion-${e.id}`).length;
  for (let k = 0; k < Math.min(n, cap - mine); k++) {
    const a = Math.random() * Math.PI * 2;
    const c = wb.spawn(species, [e.position[0] + Math.cos(a) * 2.5, e.position[1] + 0.5, e.position[2] + Math.sin(a) * 2.5], [`minion-${e.id}`]);
    if (c) c.runtime.hurtAt = B.ctx.engine.time;           // appelés au combat : pas convertibles sur le moment
  }
}

/* --------------------------------------------------------------- Dessin : antres, télégraphes */
function circle(overlay, x, y, z, r, col, a = 0.9, N = 28) {
  for (let k = 0; k < N; k++) {
    const a0 = (k / N) * Math.PI * 2, a1 = ((k + 1) / N) * Math.PI * 2;
    overlay.push(x + Math.cos(a0) * r, y, z + Math.sin(a0) * r, col[0], col[1], col[2], a, x + Math.cos(a1) * r, y, z + Math.sin(a1) * r, col[0], col[1], col[2], a);
  }
}
function draw({ overlay }) {
  if (!B || B.ctx.engine.mode !== 'play') return;
  const pl = player();
  if (!pl) return;
  for (const rec of B.alive.values()) {
    const e = rec.entity;
    const h = rec.props.home;
    if (flat(pl.position, h) < 40) circle(overlay, h[0], h[1] + 0.06, h[2], ARENA, rec.awake ? [0.88, 0.31, 0.37] : [0.78, 0.66, 0.29], 0.55, 48);
    const t = rec.tele;
    if (!t) continue;
    const pulse = 0.5 + 0.5 * Math.sin(B.ctx.engine.time * 20);
    if (t.zones) for (const z of t.zones) circle(overlay, z.x, z.y + 0.08, z.z, z.r, [1, 0.25, 0.2], 0.6 + pulse * 0.4);
    if (t.kind === 'breath') {
      const y = e.position[1] + 0.08;
      const L = t.len;
      const nx = -t.dir[1], nz = t.dir[0];
      const w0 = 0.8, w1 = 0.8 + L * t.half * 0.5;
      const P = (u, w) => [e.position[0] + t.dir[0] * u + nx * w, y, e.position[2] + t.dir[1] * u + nz * w];
      const col = [0.6, 0.85, 1];
      for (const [p, q] of [[P(0, w0), P(L, w1)], [P(0, -w0), P(L, -w1)], [P(L, w1), P(L, -w1)]]) overlay.push(...p, ...col, 0.6 + pulse * 0.4, ...q, ...col, 0.6 + pulse * 0.4);
    }
  }
}

/* --------------------------------------------------------------- Barre de vie */
const CSS = `
.m25d-boss{position:absolute;left:50%;top:150px;transform:translateX(-50%);width:min(420px,70%);background:rgba(10,10,14,.92);border:1px solid #e04f5f;
  padding:4px 8px;font:12px/1.3 "IBM Plex Mono",ui-monospace,monospace;color:#f0e8d0;pointer-events:none;z-index:3}
.m25d-boss[hidden]{display:none}
.m25d-boss .row{display:flex;justify-content:space-between;gap:8px}
.m25d-boss i{display:block;height:9px;background:#2a2a34;margin-top:3px;position:relative}
.m25d-boss i>u{position:absolute;left:0;top:0;bottom:0;background:#e04f5f;text-decoration:none;transition:width .15s}
.m25d-boss.p2 i>u{background:#ff8a3a}
`;
function renderBar() {
  const pl = player();
  let show = null;
  if (pl && B.ctx.engine.mode === 'play') {
    for (const rec of B.alive.values()) if (rec.awake && flat(rec.entity.position, pl.position) < ARENA * 2.5) { show = rec; break; }
  }
  B.bar.hidden = !show;
  if (!show) return;
  const D = BOSSES[show.props.boss];
  const skills = svc('skills');
  const hp = skills && skills.healthOf ? skills.healthOf(show.entity) : null;
  const ratio = hp ? Math.max(0, hp.hp) / hp.max : 1;
  B.name.textContent = `${D.label}${show.phase === 2 ? ' — enragé' : ''}`;
  B.weak.textContent = `faible : ${ELEMENTS[D.weak].icon} ${ELEMENTS[D.weak].label.toLowerCase()}`;
  B.fill.style.width = `${Math.round(ratio * 100)}%`;
  B.bar.classList.toggle('p2', show.phase === 2);
}

/* --------------------------------------------------------------- Antres */
function lairFor(id, taken) {
  const D = BOSSES[id];
  const pl = player();
  const ter = svc('terrain'), water = svc('water');
  if (!pl || !ter || !ter.exists || !ter.biomeAt) return null;
  let best = null;
  for (let k = 0; k < 400 && !best; k++) {
    const a = ((k * 2.399963) % (Math.PI * 2)), rr = 45 + (k % 9) * 6;
    const x = Math.floor(pl.position[0] + Math.cos(a) * rr) + 0.5, z = Math.floor(pl.position[2] + Math.sin(a) * rr) + 0.5;
    const biome = ter.biomeAt(x, z);
    if (!biome || !D.biomes.includes(biome)) continue;
    const h = ter.heightAt(x, z);
    if (h === null || (water && water.levelAt(x, z) !== null)) continue;
    let ok = true;
    for (let dz = -4; dz <= 4 && ok; dz += 4) for (let dx = -4; dx <= 4; dx += 4) {
      const hh = ter.heightAt(x + dx, z + dz);
      if (hh === null || Math.abs(hh - h) > 1.5 || (water && water.levelAt(x + dx, z + dz) !== null)) { ok = false; break; }
    }
    if (!ok || taken.some((t) => Math.hypot(t[0] - x, t[2] - z) < 30)) continue;
    for (const t of B.ctx.engine.findAllByTag('totem')) if (Math.hypot(t.position[0] - x, t.position[2] - z) < 25) ok = false;
    if (ok) best = [x, h, z];
  }
  return best;
}

function spawnBoss(id, at) {
  const D = BOSSES[id];
  const s = D.size;
  return B.ctx.engine.createEntity({
    kind: 'actor', name: id, position: [at[0], at[1] + 0.2, at[2]], tags: ['enemy', 'boss', `boss-${id}`],
    sprite: { anim: D.anim, size: [s, s], tint: D.tint },
    body: { dynamic: true, radius: Math.min(1.1, 0.3 * s), height: Math.min(2.6, 0.75 * s), gravityScale: 1 },
    components: [
      { type: 'Health', props: { maxHp: D.hp, contactDamage: D.contact, damageCause: D.cause, drop: '', dropQty: 0, xp: 150 } },
      { type: 'Boss', props: { boss: id, home: [at[0], at[1], at[2]] } },
    ],
  });
}

function settle() {
  const { engine, signals } = B.ctx;
  if (!B.settings.enabled || engine.mode !== 'play') return 0;
  const taken = [];
  let made = 0;
  for (const id of BOSS_IDS) {
    if (B.defeated.has(id) || BOSSES[id].night) continue;
    const existing = engine.findAllByTag(`boss-${id}`);
    if (existing.length) { taken.push(existing[0].position); continue; }
    const at = lairFor(id, taken);
    if (!at) continue;
    taken.push(at);
    spawnBoss(id, at);
    made++;
  }
  if (made) signals.emit('boss:lairs', { count: made });
  return made;
}

function reward(id, entity) {
  const D = BOSSES[id];
  const i = svc('inventory'), skills = svc('skills');
  B.defeated.add(id);
  if (i) { i.add(crystalItem(D.reward.crystal), 3); i.add(D.reward.accessory, 1); if (D.reward.item) i.add(D.reward.item, 1); }
  if (skills && skills.setBonusHearts) skills.setBonusHearts(Math.min(3, B.defeated.size), 'gardiens');
  if (skills && skills.heal) skills.heal(99);
  const fx = svc('fx');
  if (fx) fx.burst([entity.position[0], entity.position[1] + 1, entity.position[2]], { count: 40, tile: 10, tint: '#f0d070', speed: 5, life: 1.2, size: 0.18 });
  for (const m of B.ctx.engine.findAllByTag(`minion-${entity.id}`)) m.runtime.calmUntil = B.ctx.engine.time + 60;
  if (D.reward.item === 'mecha') {
    const touch = svc('touch') && svc('touch').visible;
    banner(`${D.label} est vaincu ! Tu gagnes l’armure mécha (${touch ? 'bouton Mécha' : 'N'} pour monter dedans), +1 cœur et 3 cristaux de foudre.`, 6);
  } else banner(`${D.label} est vaincu ! +1 cœur, 3 cristaux de ${ELEMENTS[D.reward.crystal].label.toLowerCase()}, ${accessoryLabel(D.reward.accessory)}.`, 5);
  B.ctx.signals.emit('boss:defeated', { boss: id, defeated: [...B.defeated] });
}

/* --------------------------------------------------------------- Boss de la nuit */
const NIGHT_IDS = BOSS_IDS.filter((id) => BOSSES[id].night);

/** Un endroit sec et plat à 14–20 m du héros. */
function nightSpot(pl) {
  const ter = svc('terrain'), water = svc('water');
  for (let k = 0; k < 48; k++) {
    const a = k * 2.399963, r = 14 + (k % 4) * 2;
    const x = pl.position[0] + Math.cos(a) * r, z = pl.position[2] + Math.sin(a) * r;
    if (water && water.levelAt(x, z) !== null) continue;
    let y = pl.position[1];
    if (ter && ter.exists) { const h = ter.heightAt(x, z); if (h === null || Math.abs(h - pl.position[1]) > 2.5) continue; y = h; }
    return [x, y, z];
  }
  return null;
}

function summonNight(force = false) {
  const { engine, signals } = B.ctx;
  const pl = player();
  if (!pl || engine.mode !== 'play' || !B.settings.enabled) return null;
  for (const id of NIGHT_IDS) {
    if (B.defeated.has(id)) continue;
    const existing = engine.findAllByTag(`boss-${id}`);
    if (existing.length) return force ? existing[0] : null;
    const at = nightSpot(pl);
    if (!at) return null;
    const e = spawnBoss(id, at);
    const rec = B.alive.get(id);
    if (rec) { rec.awake = true; rec.special = 4; }
    else e.runtime.bossWake = true;
    const fx = svc('fx');
    if (fx) fx.burst([at[0], at[1] + 0.4, at[2]], { count: 30, tile: 2, tint: '#8a6a4a', speed: 4, life: 0.9, size: 0.2 });
    banner(`${BOSSES[id].label} sort de terre ! ${BOSSES[id].text}`, 5);
    signals.emit('boss:awake', { boss: id, entity: e, night: true });
    return e;
  }
  return null;
}

/** Toutes les secondes : la nuit noire fait sortir le boss de la nuit (une fois par nuit). */
function nightWatch() {
  const dn = svc('daynight');
  if (!dn) return;
  // Partie chargée en plein jour avec le boss de la nuit dans la scène : il retourne dormir.
  if (dn.phase === 'day' && NIGHT_IDS.some((id) => B.ctx.engine.findAllByTag(`boss-${id}`).length)) { dismissNight(); return; }
  if (B.nightSpawned) return;
  if (dn.phase === 'night' && dn.darkness > 0.6) { B.nightSpawned = true; summonNight(false); }
}

/** À l'aube, le boss de la nuit retourne dormir sous terre (il reviendra la nuit suivante). */
function dismissNight() {
  const { engine, signals } = B.ctx;
  for (const id of NIGHT_IDS) for (const e of engine.findAllByTag(`boss-${id}`)) {
    const fx = svc('fx');
    if (fx) fx.burst([e.position[0], e.position[1] + 1, e.position[2]], { count: 24, tile: 2, tint: '#8a6a4a', speed: 3, life: 0.8, size: 0.18 });
    for (const m of engine.findAllByTag(`minion-${e.id}`)) engine.removeEntity(m);
    engine.removeEntity(e);
    if (engine.mode === 'play') banner(`Le jour se lève : ${BOSSES[id].label} retourne dormir. Il reviendra la nuit prochaine.`, 4);
    signals.emit('boss:sleep', { boss: id, dawn: true });
  }
}

/* --------------------------------------------------------------- Plugin */
export default {
  id: 'boss',
  name: 'Gardiens (boss)',
  version: '1.0.0',
  settings: {
    enabled: { type: 'bool', default: true, label: 'Gardiens dans le monde' },
  },

  setup(ctx, settings) {
    const doc = ctx.overlay.ownerDocument;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
    const name = doc.createElement('b');
    const weak = doc.createElement('small');
    const row = doc.createElement('div'); row.className = 'row'; row.append(name, weak);
    const track = doc.createElement('i'); const fill = doc.createElement('u'); track.append(fill);
    const bar = doc.createElement('div'); bar.className = 'm25d-boss'; bar.hidden = true; bar.setAttribute('role', 'status');
    bar.append(row, track);
    ctx.overlay.append(bar);
    B = { ctx, settings, doc, sheet, bar, name, weak, fill, alive: new Map(), defeated: new Set(), settleT: 0, barT: 0, nightT: 1, nightSpawned: false, hintUntil: 0 };

    ctx.engine.services.set('boss', {
      get defeated() { return B ? [...B.defeated] : []; },
      alive: () => (B ? [...B.alive.entries()].map(([id, r]) => ({ id, entity: r.entity, awake: r.awake, phase: r.phase, home: [...r.props.home] })) : []),
      settle: () => settle(),
      spawn: (id, at) => (BOSSES[id] ? spawnBoss(id, at) : null),
      /** Fait sortir de terre le boss de la nuit près du héros (ignore l'heure) ; retourne l'entité ou null. */
      summonNight: () => summonNight(true),
      list: BOSSES,
    });

    // Faiblesses et immunités élémentaires ; pas de recul pour un gardien.
    ctx.on('rpg:before-hit', (ev) => {
      if (!ev.entity.hasTag('boss')) return;
      const rec = [...B.alive.values()].find((r) => r.entity === ev.entity);
      if (!rec) return;
      const D = BOSSES[rec.props.boss];
      const m = D.onlyWeak ? (ev.element === D.weak ? 2 : 0) : elementMultiplier(ev.element, D.weak, D.element);
      ev.knockback = false;
      if (m === 0) {
        ev.damage = 0;
        const now = ctx.engine.time;
        if (!(B.hintUntil > now)) {
          B.hintUntil = now + 2;
          banner(D.onlyWeak ? `Rien ne blesse le ${D.label}… sauf la foudre ${ELEMENTS[D.weak].icon} ! (pouvoir de l’éclair : 3 torches à l’atelier)` : `${D.label} est insensible à cet élément (${ELEMENTS[D.element].icon}).`, 2.5);
        }
        return;
      }
      ev.damage *= m;
      if (!rec.awake) { rec.awake = true; rec.special = 2; ctx.signals.emit('boss:awake', { boss: rec.props.boss, entity: rec.entity }); }
    });
    ctx.on('rpg:kill', ({ entity }) => {
      if (!entity || !entity.hasTag('boss')) return;
      const id = BOSS_IDS.find((k) => entity.hasTag(`boss-${k}`));
      if (id) reward(id, entity);
    });
    ctx.on('render:lines', draw);
    ctx.on('daynight:phase', ({ phase }) => { if (phase === 'night') B.nightSpawned = false; if (phase === 'dawn' || phase === 'day') dismissNight(); });
    ctx.on('engine:update', ({ dt, mode }) => {
      if (mode !== 'play') return;
      if (B.settleT > 0 && (B.settleT -= dt) <= 0) settle();
      if ((B.barT -= dt) <= 0) { B.barT = 0.1; renderBar(); }
      if ((B.nightT -= dt) <= 0) { B.nightT = 1; nightWatch(); }
    });
    ctx.on('engine:mode', ({ mode }) => {
      B.defeated.clear();
      const skills = svc('skills');
      if (skills && skills.setBonusHearts) skills.setBonusHearts(0, 'gardiens');
      B.settleT = mode === 'play' ? 2 : 0;
      B.nightSpawned = false;
      B.bar.hidden = true;
    });
    ctx.on('game:save', ({ state }) => { state.boss = { defeated: [...B.defeated] }; });
    ctx.on('game:load', ({ state }) => {
      B.defeated = new Set(((state && state.boss && state.boss.defeated) || []).filter((id) => BOSSES[id]));
      const skills = svc('skills');
      if (skills && skills.setBonusHearts) skills.setBonusHearts(Math.min(3, B.defeated.size), 'gardiens');
      // Un gardien vaincu présent dans la scène chargée (sauvegarde ancienne) est retiré.
      for (const id of B.defeated) for (const e of ctx.engine.findAllByTag(`boss-${id}`)) ctx.engine.removeEntity(e);
      B.settleT = 2;
    });
  },

  onSettingsChange(settings) { if (B) B.settings = settings; },

  teardown(ctx) {
    if (!B) return;
    B.bar.remove();
    B.doc.adoptedStyleSheets = B.doc.adoptedStyleSheets.filter((s) => s !== B.sheet);
    ctx.engine.services.delete('boss');
    B = null;
  },

  nodes: [bossNode()],
};
