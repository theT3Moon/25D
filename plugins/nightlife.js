// plugins/nightlife.js — La nuit : créatures rigolotes, lumières, torches et lampes, lave et armure en gelée.
//
// - Lumières : torche du héros (allumée toute seule dans le noir s'il en a une), lampes posées, feux de camp,
//   lave, champignons. Elles éclairent la scène (16 au plus) et font fuir les créatures de la nuit.
// - Créatures de la nuit : squelettes farceurs, ombrelets, hiboux-lune. Elles sortent dans l'obscurité, loin des
//   lumières ; une créature qui reste dans la lumière s'enfuit puis disparaît en étincelles. À l'aube, elles rentrent.
// - Lave : des mares de lave dans les déserts, savanes et montagnes. Avec l'armure en gelée de slime (gelee×8),
//   la lave ne brûle plus et V la récolte (goutte de lave → torches et lampes à l'atelier).

import { LIGHTS, lightGain, litBy, NIGHT_SPECIES, pickSpecies, nightCreatureDesc } from '../src/nightfall.js';

let N = null;
const LAVA_TILE = 15;
const LABELS = { os: 'os', poussiere_etoile: 'poussière d’étoile', plume: 'plume de hibou', lave: 'goutte de lave', torche: 'torche', lampe: 'lampe', armure_gelee: 'armure en gelée' };
function svc(n) { return N.ctx.engine.services.get(n); }
function banner(t, s = 3) { const i = svc('inventory'); if (i && i.banner) i.banner(t, s); }
function player() { return N.ctx.engine.findByTag('player'); }
const flat = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
function mulberry(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const darkness = () => { const d = svc('daynight'); return d ? d.darkness : 0; };
const isLava = (e) => e.hasTag('lava') || (e.kind === 'block' && e.tiles && e.tiles[0] === LAVA_TILE);

/* --------------------------------------------------------------- Lumières */
function torchLit() {
  const inv = svc('inventory');
  return N.ctx.engine.mode === 'play' && N.settings.autoTorch && !!inv && inv.count('torche') > 0 && darkness() > 0.25;
}
/** Recalcule les sources (toutes les 0,25 s : les objets bougent peu) ; la torche suit le héros à chaque frame. */
function scanLights() {
  const { engine } = N.ctx;
  const c = engine.camera.pivot;
  const out = [];
  const push = (kind, p, y = 0.8) => out.push({ kind, p: [p[0], p[1] + y, p[2]], radius: LIGHTS[kind].radius });
  for (const e of engine.findAllByTag('lampe')) push('lampe', e.position, 0.9);
  for (const tag of ['campfire']) for (const e of engine.findAllByTag(tag)) push('feu', e.position, 0.5);
  if (N.lavaT <= 0) {
    N.lavaT = 2;
    N.lava = engine.entities.filter((e) => e.kind === 'block' && isLava(e));
  }
  const lava = N.lava.filter((e) => engine.byId.has(e.id) && flat(e.position, c) < 40).sort((a, b) => flat(a.position, c) - flat(b.position, c));
  // Une lumière par mare (les blocs voisins ne s'additionnent pas).
  const kept = [];
  for (const e of lava) { if (kept.length >= 5) break; if (!kept.some((k) => flat(k.position, e.position) < 3.5)) kept.push(e); }
  for (const e of kept) push('lave', e.position, 0.6);
  // Lueurs génériques (tag « glow ») : robots et bornes du peuple mécha ; runtime.glowOff les éteint.
  let glow = 0;
  for (const e of engine.findAllByTag('glow')) {
    if (glow >= 6 || e.runtime.glowOff || e.visible === false || flat(e.position, c) > 30) continue;
    push('robot', e.position, (e.sprite && e.sprite.size ? e.sprite.size[1] : 1) * 0.8); glow++;
  }
  let mush = 0;
  for (const e of engine.findAllByTag('decor')) {
    if (mush >= 4 || e.name !== 'champignon' || e.visible === false || flat(e.position, c) > 25) continue;
    push('champignon', e.position, 0.4); mush++;
  }
  N.static = out;
}
function currentLights() {
  const pl = player();
  const list = N.static.slice();
  const mecha = svc('mecha');
  if (pl && mecha && mecha.active && darkness() > 0.25) {
    // Yeux du mécha : la lumière est posée entre la caméra et le mécha (éclairage de face, sans bande verticale sur le sprite).
    const f = N.ctx.camera.forwardXZ;
    list.push({ kind: 'robot', p: [pl.position[0] - f[0] * 2.2, pl.position[1] + 1.6, pl.position[2] - f[2] * 2.2], radius: LIGHTS.robot.radius, player: true });
  }
  else if (pl && torchLit()) list.push({ kind: 'torche', p: [pl.position[0], pl.position[1] + 1.2, pl.position[2]], radius: LIGHTS.torche.radius, player: true });
  return list;
}
function onLights({ add }) {
  if (!N || !N.settings.lights) return;
  const g = N.ctx.engine.mode === 'play' ? lightGain(darkness()) : 0.35;
  const t = N.ctx.engine.realTime;
  for (const L of N.lights) {
    const def = LIGHTS[L.kind];
    const flick = L.kind === 'champignon' ? 1 : 0.92 + 0.08 * Math.sin(t * 9 + L.p[0] * 3.1 + L.p[2]);
    add(L.p, L.radius * flick, def.color.map((v) => v * g));
  }
}

/* --------------------------------------------------------------- Torche en main */
function paintTorch() {
  const { engine } = N.ctx;
  const pl = player();
  const on = !!pl && torchLit() && !(svc('mecha') && svc('mecha').active);
  if (on && (!N.torch || !engine.byId.has(N.torch.id))) {
    N.torch = engine.createEntity({ kind: 'actor', name: 'torche_main', transient: true, tags: ['held-torch'], position: Array.from(pl.position), sprite: { anim: 'torche', size: [0.7, 0.7], shadow: false } });
    N.torch.attach = { to: pl, offset: [-0.42, 0.35, -0.05] };
  } else if (!on && N.torch) { engine.removeEntity(N.torch); N.torch = null; }
  if (N.torch && pl) { N.torch.position.set(pl.position); N.torch.sprite.flipX = pl.sprite.flipX; }
}

/* --------------------------------------------------------------- Créatures de la nuit */
function nightCount() { return N.ctx.engine.findAllByTag('night').length; }
function trySpawn() {
  const { engine, registry } = N.ctx;
  if (!registry.plugins.has('creator') || !registry.plugins.has('rpg')) return;
  const pl = player();
  if (!pl || nightCount() >= N.settings.maxCreatures) return;
  const ter = svc('terrain'), water = svc('water');
  for (let k = 0; k < 6; k++) {
    const a = N.rng() * Math.PI * 2, r = 14 + N.rng() * 9;
    const x = pl.position[0] + Math.cos(a) * r, z = pl.position[2] + Math.sin(a) * r;
    if (water && water.levelAt && water.levelAt(x, z) !== null) continue;
    let y = ter && ter.exists ? ter.heightAt(x, z, pl.position[1] + 8) : engine.physics.groundBelow(x, pl.position[1] + 8, z, 30);
    if (y === null || y === undefined || Math.abs(y - pl.position[1]) > 8) continue;
    if (litBy([x, y, z], N.lights, 2)) continue;
    const id = pickSpecies(N.rng());
    if (NIGHT_SPECIES[id].flying) y += 1.6;
    const e = engine.createEntity({ ...nightCreatureDesc(id, [x, y + 0.1, z]), transient: true });
    e.runtime.lightT = 0;
    N.ctx.signals.emit('nightlife:spawned', { species: id, entity: e });
    return e;
  }
  return null;
}
function poof(e, reason) {
  const fx = svc('fx');
  if (fx) fx.burst([e.position[0], e.position[1] + 0.5, e.position[2]], { count: 10, tile: 11, tint: '#fff2a0', speed: 2.5, life: 0.7, size: 0.12 });
  N.ctx.signals.emit('nightlife:scared', { entity: e, reason });
  N.ctx.engine.removeEntity(e);
}
function fearOfLight(dt) {
  const { engine } = N.ctx;
  for (const e of engine.findAllByTag('night')) {
    const L = litBy(e.position, N.lights, 0.4);
    if (L) {
      e.runtime.fleeUntil = engine.time + 1.2;
      e.runtime.fleeFrom = [L.p[0], 0, L.p[2]];
      e.runtime.lightT = (e.runtime.lightT || 0) + dt;
      if (e.sprite) e.sprite.tint = '#fff4c0';
      if (e.runtime.lightT > N.settings.lightTolerance) poof(e, 'light');
    } else {
      e.runtime.lightT = Math.max(0, (e.runtime.lightT || 0) - dt * 0.5);
      if (e.sprite && e.sprite.tint !== '#ffffff' && !(e.runtime.frozenUntil > engine.time)) e.sprite.tint = '#ffffff';
    }
  }
}
function sendHome() {
  const list = N.ctx.engine.findAllByTag('night');
  list.forEach((e, k) => setTimeout(() => { if (N && N.ctx.engine.byId.has(e.id)) poof(e, 'dawn'); }, k * 180));
}

/* --------------------------------------------------------------- Lave et armure */
function placeLavaPools() {
  const { engine } = N.ctx;
  for (const e of engine.findAllByTag('lave-pool')) engine.removeEntity(e);
  const ter = svc('terrain');
  if (!ter || !ter.exists || !N.settings.lavaPools) return 0;
  const size = ter.size;
  const rnd = mulberry(size.w * 7919 + size.d * 31 + 5);
  const spawn = engine.spawn;
  let made = 0;
  for (let k = 0; k < 400 && made < N.settings.lavaPools; k++) {
    const a = rnd() * Math.PI * 2, r = 28 + rnd() * 60;
    const x = Math.floor(spawn[0] + Math.cos(a) * r) + 0.5, z = Math.floor(spawn[2] + Math.sin(a) * r) + 0.5;
    const biome = ter.biomeAt(x, z);
    if (!['désert', 'savane', 'montagne'].includes(biome)) continue;
    const water = svc('water');
    if (water && water.levelAt && water.levelAt(x, z) !== null) continue;
    const hs = [];
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) hs.push(ter.heightAt(x + dx, z + dz, 999));
    if (hs.some((h) => h === null || h === undefined) || Math.max(...hs) - Math.min(...hs) > 0.6) continue;    // terrain plat seulement
    const g = Math.min(...hs);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      if ((dx || dz) && Math.abs(dx) + Math.abs(dz) === 2 && rnd() < 0.5) continue;                       // bords arrondis
      engine.createEntity({ kind: 'block', name: 'mare_de_lave', transient: true, tags: ['lava', 'lave-pool'], position: [x + dx, g - 0.1, z + dz], size: [1, 0.3, 1], tiles: [LAVA_TILE, LAVA_TILE, LAVA_TILE], tint: '#ffffff', solid: true });
    }
    made++;
  }
  N.lavaT = 0;
  return made;
}
function nearestLava(pl, reach = 1.8) {
  let best = null, bd = Infinity;
  for (const e of N.lava) {
    if (!N.ctx.engine.byId.has(e.id)) continue;
    const d = flat(e.position, pl.position);
    if (d < reach + (e.size ? e.size[0] / 2 : 0.5) && Math.abs(e.position[1] - pl.position[1]) < 2.4 && d < bd) { bd = d; best = e; }
  }
  return best;
}
function onBeforeDig(ev) {
  const pl = ev.entity || player();
  const now = performance.now() / 1000;              // temps réel : le jeu peut être en pause (Sac ouvert)
  if (!pl) return;
  if (now < N.lavaUntil) { if (nearestLava(pl)) ev.cancel = true; return; }
  if (N.lavaT > 0 && N.lava.length === 0) return;
  const lava = nearestLava(pl);
  if (!lava) return;
  ev.cancel = true;
  if (!N.armor) { banner('🔥 Trop chaud ! Il faut l’armure en gelée de slime (8 gelées à l’atelier).', 3); N.lavaUntil = now + 0.8; return; }
  const inv = svc('inventory');
  if (inv) inv.add('lave', 1);
  N.lavaUntil = now + 0.45;
  const fx = svc('fx');
  if (fx) fx.burst([lava.position[0], lava.position[1] + 0.3, lava.position[2]], { count: 6, tile: LAVA_TILE, speed: 2.5, life: 0.5, size: 0.12 });
  N.ctx.signals.emit('nightlife:lava', { entity: lava });
}
function setArmor(on) {
  const inv = svc('inventory'), pl = player();
  if (on && (!inv || inv.count('armure_gelee') < 1)) return { ok: false, reason: 'Fabrique d’abord l’armure (8 gelées).' };
  N.armor = !!on;
  if (pl) {
    if (on) { N.prevTint = pl.sprite.tint; pl.sprite.tint = '#a8f09a'; }
    else if (pl.sprite.tint === '#a8f09a') pl.sprite.tint = N.prevTint || '#ffffff';
  }
  N.ctx.signals.emit('nightlife:armor', { on: N.armor });
  return { ok: true };
}
function section(doc, refresh, note) {
  const inv = svc('inventory');
  const has = inv && inv.count('armure_gelee') > 0;
  const torches = inv ? inv.count('torche') : 0;
  const wrap = doc.createElement('div');
  wrap.className = 'list';
  const info = doc.createElement('small');
  info.textContent = torches > 0 ? `🔥 ${torches} torche${torches > 1 ? 's' : ''} : elle s’allume toute seule dans le noir.` : 'Pas de torche : bois + goutte de lave à l’atelier.';
  if (has || N.armor) {
    const b = doc.createElement('button');
    b.type = 'button';
    b.textContent = N.armor ? '🟢 Retirer l’armure en gelée' : '🟢 Mettre l’armure en gelée';
    b.setAttribute('aria-label', N.armor ? 'Retirer l’armure en gelée' : 'Mettre l’armure en gelée');
    if (N.armor) b.className = 'on';
    b.addEventListener('click', () => { const r = setArmor(!N.armor); note(r.ok ? (N.armor ? 'Armure en gelée : la lave ne brûle plus, V récolte la lave.' : 'Armure retirée.') : r.reason); refresh(); });
    wrap.append(b);
  }
  wrap.append(info);
  return wrap;
}

/* --------------------------------------------------------------- Boucle */
function update(dt) {
  N.lavaT -= dt;
  if ((N.scanT -= dt) <= 0) { N.scanT = 0.25; scanLights(); }
  N.lights = currentLights();
  paintTorch();
  if (N.armor) { const pl = player(); if (pl && pl.sprite.tint !== '#a8f09a' && !(pl.runtime.animLock === 'death')) pl.sprite.tint = '#a8f09a'; }
  if (!N.settings.creatures) return;
  if ((N.fearT -= dt) <= 0) { fearOfLight(0.2); N.fearT = 0.2; }
  if (darkness() > 0.6 && (N.spawnT -= dt) <= 0) { N.spawnT = N.settings.spawnEvery; trySpawn(); }
}

export default {
  id: 'nightlife',
  name: 'La nuit : créatures, lumières, lave',
  version: '1.0.0',
  settings: {
    creatures: { type: 'bool', default: true, label: 'Créatures de la nuit' },
    maxCreatures: { type: 'int', default: 6, min: 0, max: 30, label: 'Créatures de la nuit au maximum' },
    spawnEvery: { type: 'number', default: 4, min: 0.5, max: 60, step: 0.5, label: 'Apparition toutes les (s)' },
    lightTolerance: { type: 'number', default: 2.5, min: 0.2, max: 20, step: 0.1, label: 'Temps dans la lumière avant de disparaître (s)' },
    lights: { type: 'bool', default: true, label: 'Lumières (torches, lampes, feux, lave)' },
    autoTorch: { type: 'bool', default: true, label: 'Torche allumée toute seule dans le noir' },
    lavaPools: { type: 'int', default: 4, min: 0, max: 12, label: 'Mares de lave dans le monde' },
  },

  setup(ctx, settings) {
    N = {
      ctx, settings, lights: [], static: [], lava: [], lavaT: 0, lavaUntil: 0, scanT: 0, fearT: 0, spawnT: 3, armor: false, prevTint: null,
      torch: null, rng: mulberry(Date.now() & 0xffffffff), offSection: null, offLabel: null,
    };
    ctx.engine.services.set('nightlife', {
      get lights() { return N ? N.lights.map((l) => ({ kind: l.kind, p: [...l.p], radius: l.radius })) : []; },
      get armor() { return !!(N && N.armor); },
      setArmor: (on) => setArmor(on),
      get torchLit() { return !!(N && torchLit()); },
      spawn: () => trySpawn(),
      spawnAt: (id, pos) => (NIGHT_SPECIES[id] ? ctx.engine.createEntity({ ...nightCreatureDesc(id, pos), transient: true }) : null),
      sendHome: () => sendHome(),
      placeLavaPools: () => placeLavaPools(),
      get creatures() { return N ? nightCount() : 0; },
    });
    const mount = () => {
      const sv = svc('survival');
      if (sv && !N.offSection) N.offSection = sv.addSection({ id: 'nightlife', label: 'Nuit', render: section });
      const inv = svc('inventory');
      if (inv && inv.addLabeler && !N.offLabel) N.offLabel = inv.addLabeler((k) => LABELS[k] || null);
    };
    mount();
    ctx.on('engine:lights', onLights);
    ctx.on('engine:update', ({ dt, mode }) => {
      if (mode === 'play') update(dt);
      else if ((N.scanT -= dt) <= 0) { N.scanT = 0.5; N.lavaT = 0; scanLights(); N.lights = N.static; }
    });
    ctx.on('engine:mode', ({ mode }) => {
      mount();
      N.armor = false; N.torch = null; N.spawnT = 3; N.lavaT = 0;
      if (mode === 'play') placeLavaPools();
    });
    ctx.on('daynight:phase', ({ phase }) => { if (phase === 'dawn' || phase === 'day') sendHome(); });
    ctx.on('hero:before-dig', onBeforeDig);
    ctx.on('rpg:before-damage', (ev) => { if (N && N.armor && ev.cause === 'lava') ev.cancel = true; });
    ctx.on('game:save', ({ state }) => { state.nightlife = { armor: N.armor }; });
    ctx.on('game:load', ({ state }) => {
      const s = state && state.nightlife;
      N.armor = false;
      placeLavaPools();
      if (s && s.armor) setTimeout(() => { if (N) setArmor(true); }, 50);
    });
  },

  onSettingsChange(settings) { if (N) N.settings = settings; },

  teardown(ctx) {
    if (!N) return;
    if (N.offSection) N.offSection();
    if (N.offLabel) N.offLabel();
    if (N.torch) ctx.engine.removeEntity(N.torch);
    for (const e of ctx.engine.findAllByTag('lave-pool')) ctx.engine.removeEntity(e);
    ctx.engine.services.delete('nightlife');
    N = null;
  },
};
