// plugins/meteor.js — Météorites et dinosaures.
//
// Une météorite tombe près du joueur (avertissement, cercle d'impact au sol, traînée de feu), creuse un cratère,
// fait trembler le sol, et laisse des morceaux à miner (X) qui donnent du métal — la matière du mécha.
// Souvent, des dinosaures en sortent : raptors en meute, tricératops qui charge, et parfois un T-rex.
// Chutes naturelles en Play à intervalle réglable ; déclenchement à la demande (onglet Météores, service, signal).

export const DINO_GROUPS = Object.freeze([
  { weight: 55, species: 'raptor', min: 2, max: 3 },
  { weight: 30, species: 'triceratops', min: 1, max: 1 },
  { weight: 15, species: 'trex', min: 1, max: 1, big: true },
]);

const FALL_TIME = 1.8;          // s entre l'apparition et l'impact
const WARN_TIME = 2.2;          // s d'avertissement avant l'apparition
const CRATER_RADIUS = 2.6;
const BLAST_RADIUS = 3.2;

let M = null;

/** Tire un groupe de dinosaures (rnd ∈ [0,1)) ; trex=false l'exclut. Pure : testée. */
export function pickDinoGroup(rnd, allowTrex = true) {
  const groups = DINO_GROUPS.filter((g) => allowTrex || !g.big);
  const total = groups.reduce((a, g) => a + g.weight, 0);
  let r = rnd() * total;
  for (const g of groups) { if ((r -= g.weight) < 0) return { species: g.species, count: g.min + Math.floor(rnd() * (g.max - g.min + 1)) }; }
  const g = groups[groups.length - 1];
  return { species: g.species, count: g.min };
}

function rng() {
  M.seed = (Math.imul(M.seed ^ (M.seed >>> 15), 2246822519) + 0x9e3779b9) >>> 0;
  return M.seed / 4294967296;
}

function svc(name) { return M.ctx.engine.services.get(name); }
function banner(text, s = 3) { const inv = svc('inventory'); if (inv && inv.banner) inv.banner(text, s); }

/* --------------------------------------------------------------- Cible */
function findTarget(near, explicit) {
  const ter = svc('terrain'), water = svc('water');
  if (explicit && ter && ter.heightAt(explicit[0], explicit[2]) !== null) return [explicit[0], ter.heightAt(explicit[0], explicit[2]), explicit[2]];
  const c = near || [0, 0, 0];
  for (let k = 0; k < 16; k++) {
    const a = rng() * Math.PI * 2, r = M.settings.minDistance + rng() * (M.settings.maxDistance - M.settings.minDistance);
    const x = Math.floor(c[0] + Math.cos(a) * r) + 0.5, z = Math.floor(c[2] + Math.sin(a) * r) + 0.5;
    if (ter) {
      const h = ter.heightAt(x, z);
      if (h === null) continue;
      if (water && water.levelAt(x, z) !== null) continue;      // pas dans l'eau
      if (ter.inCave && ter.inCave(x, z, h - 0.5)) continue;
      return [x, h, z];
    }
    const g = M.ctx.physics.groundBelow(x, c[1] + 20, z, 60);
    if (g !== null) return [x, g, z];
  }
  return null;
}

/* --------------------------------------------------------------- Chute */
function call({ target, dinos = true, delay = 0 } = {}) {
  const { engine, signals } = M.ctx;
  if (engine.mode !== 'play') { engine.log('météorite ignorée : passez en Play (F5)'); return false; }
  const pl = engine.findByTag('player');
  const t = findTarget(pl ? pl.position : engine.camera.pivot, target);
  if (!t) return false;
  const yaw = rng() * Math.PI * 2;
  const from = [t[0] - Math.cos(yaw) * 16, t[1] + 34, t[2] - Math.sin(yaw) * 16];
  M.falling.push({ e: null, from, to: t, t: -(WARN_TIME + delay), dinos, trail: 0, warned: false });
  return true;
}

function startFall(f) {
  const { engine, signals } = M.ctx;
  f.e = engine.createEntity({
    kind: 'actor', transient: true, name: 'meteore', tags: ['meteor'], position: f.from.slice(),
    sprite: { anim: 'meteore', size: [2.6, 2.6], shadow: false },
  });
  // Le sprite tombe vers le bas-droite : on le retourne si la chute va vers la gauche de l'écran.
  const r = M.ctx.camera.rightXZ;
  f.e.sprite.flipX = (f.to[0] - f.from[0]) * r[0] + (f.to[2] - f.from[2]) * r[2] < 0;
  signals.emit('meteor:fall', { target: f.to });
}

function updateFalling(dt) {
  const { engine, signals } = M.ctx;
  for (let i = M.falling.length - 1; i >= 0; i--) {
    const f = M.falling[i];
    f.t += dt;
    if (!f.warned && f.t > -WARN_TIME) {
      f.warned = true;
      banner('☄ Une météorite arrive ! Écarte-toi du cercle rouge.', 2.5);
      signals.emit('meteor:incoming', { target: f.to });
    }
    if (f.t < 0) continue;
    if (!f.e) startFall(f);
    const u = Math.min(1, f.t / FALL_TIME), k = u * u;          // accélère
    const p = f.e.position;
    for (let a = 0; a < 3; a++) p[a] = f.from[a] + (f.to[a] - f.from[a]) * k;
    engine.notifyChanged(f.e);
    if ((f.trail -= dt) <= 0) {
      f.trail = 0.05;
      const fx = svc('fx');
      if (fx) fx.burst([p[0], p[1] + 0.6, p[2]], { count: 3, tile: 15, speed: 1.2, life: 0.6, size: 0.22 });
    }
    if (u >= 1) {
      engine.removeEntity(f.e);
      M.falling.splice(i, 1);
      impact(f.to, f.dinos);
    }
  }
}

/* --------------------------------------------------------------- Impact */
function impact(at, withDinos) {
  const { engine, signals } = M.ctx;
  const ter = svc('terrain'), fx = svc('fx'), world = svc('world'), skills = svc('skills');
  const [x, , z] = at;
  if (ter && ter.crater) ter.crater(x, z, CRATER_RADIUS, 1.5);
  const ground = (px, pz) => (ter ? ter.heightAt(px, pz) ?? at[1] : at[1]);
  // Sol le plus haut sous l'emprise d'un corps : on n'apparaît jamais à cheval sur la paroi du cratère.
  const clearY = (px, pz, r) => {
    let y = -Infinity;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) y = Math.max(y, ground(px + i * r, pz + j * r));
    return y;
  };
  const y = ground(x, z);
  if (fx) {
    fx.burst([x, y + 0.4, z], { count: 34, tile: 15, speed: 7, life: 1.1, size: 0.24 });
    fx.burst([x, y + 0.3, z], { count: 22, tile: 3, speed: 5, life: 1.3, size: 0.2 });
  }
  if (world && world.quake) world.quake({ center: [x, y, z], intensity: 0.4, duration: 1.3, radius: 16, deform: false });
  const pl = engine.findByTag('player');
  if (pl && skills) {
    const d = Math.hypot(pl.position[0] - x, pl.position[2] - z);
    if (d < BLAST_RADIUS && Math.abs(pl.position[1] - y) < 3) skills.damagePlayer(2, [x, y, z], 'lava');
  }
  // Morceaux de météorite à miner
  const n = M.settings.chunks + Math.floor(rng() * 3);
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2 + rng() * 0.6, r = 0.6 + rng() * 1.6;
    const cx = x + Math.cos(a) * r, cz = z + Math.sin(a) * r;
    engine.createEntity({
      kind: 'actor', name: 'morceau_meteorite', tags: ['meteorite'], position: [cx, ground(cx, cz), cz],
      sprite: { anim: 'morceau_meteorite', size: [1.1, 1.1], flipX: rng() < 0.5 },
      components: [{ type: 'Harvestable', props: { item: 'metal', qty: 1, hits: 3, skill: 'minage', tool: 'pioche', radius: 1.6, depletedAnim: '', respawn: 0 } }],
    });
  }
  // Dinosaures
  const born = [];
  const wb = svc('world-builder');
  const alive = engine.findAllByTag('dino').length;
  if (withDinos && wb && wb.spawn && alive < M.settings.maxDinos && rng() < M.settings.dinoChance) {
    const g = pickDinoGroup(rng, M.settings.trex);
    const count = Math.min(g.count, M.settings.maxDinos - alive);
    for (let k = 0; k < count; k++) {
      const a = rng() * Math.PI * 2;
      const px = x + Math.cos(a) * 0.8, pz = z + Math.sin(a) * 0.8;
      const sp = wb.species && wb.species[g.species];
      const e = wb.spawn(g.species, [px, clearY(px, pz, 0.3 * (sp ? sp.size : 1) + 0.1) + 0.1, pz], ['dino']);
      if (e && e.body) { e.body.velocity[0] = Math.cos(a) * 3; e.body.velocity[2] = Math.sin(a) * 3; e.body.velocity[1] = 6; }
      born.push(g.species);
      signals.emit('meteor:dino', { entity: e, species: g.species });
    }
    if (born.length) {
      const name = { raptor: 'Des raptors', triceratops: 'Un tricératops', trex: 'UN T-REX' }[g.species] || 'Des dinosaures';
      banner(`${name} sort${born.length > 1 ? 'ent' : ''} de la météorite ! ${M.hinted ? '' : 'Un mécha t’aiderait…'}`, 3.5);
    }
  }
  if (!born.length && !M.hinted) banner('Mine les morceaux de météorite (X) : ils donnent du métal pour fabriquer un mécha.', 4);
  M.hinted = true;
  signals.emit('meteor:impact', { position: [x, y, z], dinos: born, chunks: n });
}

/* --------------------------------------------------------------- Rendu de l'avertissement */
function drawWarnings({ overlay }) {
  if (!M || M.ctx.engine.mode !== 'play') return;
  const N = 28;
  for (const f of M.falling) {
    const [x, y, z] = f.to;
    // Le cercle rétrécit et rougit à l'approche de l'impact.
    const u = Math.max(0, Math.min(1, (f.t + WARN_TIME) / (WARN_TIME + FALL_TIME)));
    const r = BLAST_RADIUS * (1.4 - 0.6 * u);
    const pulse = 0.55 + 0.45 * Math.abs(Math.sin(f.t * (6 + u * 10)));
    for (let k = 0; k < N; k++) {
      const a0 = (k / N) * Math.PI * 2, a1 = ((k + 1) / N) * Math.PI * 2;
      overlay.push(x + Math.cos(a0) * r, y + 0.08, z + Math.sin(a0) * r, 1, 0.25 + 0.3 * (1 - u), 0.15, pulse);
      overlay.push(x + Math.cos(a1) * r, y + 0.08, z + Math.sin(a1) * r, 1, 0.25 + 0.3 * (1 - u), 0.15, pulse);
    }
  }
}

function clearFalling() {
  for (const f of M.falling) if (f.e) M.ctx.engine.removeEntity(f.e);
  M.falling.length = 0;
}

/* --------------------------------------------------------------- Onglet */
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

function renderTab(panel) {
  const doc = panel.ownerDocument;
  const st = M.settings;
  const shower = (n) => { for (let k = 0; k < n; k++) call({ delay: k * 1.4 }); };
  panel.replaceChildren(el(doc, 'div', { class: 'section' },
    el(doc, 'h3', {}, 'Météorites et dinosaures'),
    el(doc, 'p', { class: 'hint' }, `En Play, une météorite tombe près du héros ${st.interval > 0 ? `toutes les ${st.interval} s environ` : 'seulement à la demande'}. Ses morceaux donnent du métal (X, pioche conseillée). Des dinosaures en sortent ${Math.round(st.dinoChance * 100)} % du temps${st.trex ? ', parfois un T-rex' : ''}.`),
    el(doc, 'div', { class: 'btn-row' },
      el(doc, 'button', { class: 'btn primary', type: 'button', on: { click: () => call({}) } }, '☄ Météorite (Play)'),
      el(doc, 'button', { class: 'btn', type: 'button', on: { click: () => shower(3) } }, '☄☄☄ Pluie'),
      el(doc, 'button', { class: 'btn', type: 'button', on: { click: () => call({ dinos: false }) } }, 'Sans dinosaure')),
    el(doc, 'p', { class: 'hint' }, 'Réglages (fréquence, dinosaures, T-rex) : onglet Plugins → meteor. Signal à émettre depuis un scénario : meteor:call.')));
}

/* --------------------------------------------------------------- Plugin */
export default {
  id: 'meteor',
  name: 'Météorites et dinosaures',
  version: '1.0.0',
  settings: {
    interval: { type: 'number', default: 150, min: 0, max: 3600, step: 5, label: 'Intervalle des chutes naturelles (s, 0 = jamais)' },
    firstDelay: { type: 'number', default: 60, min: 5, max: 3600, step: 5, label: 'Première chute après (s de jeu)' },
    minDistance: { type: 'number', default: 9, min: 3, max: 60, step: 1, label: 'Distance minimale au héros' },
    maxDistance: { type: 'number', default: 22, min: 4, max: 90, step: 1, label: 'Distance maximale au héros' },
    chunks: { type: 'int', default: 3, min: 1, max: 12, label: 'Morceaux de métal (minimum)' },
    dinoChance: { type: 'number', default: 0.75, min: 0, max: 1, step: 0.05, label: 'Probabilité de dinosaures' },
    trex: { type: 'bool', default: true, label: 'T-rex possible' },
    maxDinos: { type: 'int', default: 10, min: 0, max: 60, label: 'Dinosaures vivants au maximum' },
  },

  setup(ctx, settings) {
    M = { ctx, settings, falling: [], spent: [], timer: settings.firstDelay, seed: (Date.now() ^ 0x5bd1e995) >>> 0, hinted: false };
    ctx.engine.services.set('meteor', {
      call: (opts) => call(opts || {}),
      shower: (n = 3) => { let ok = 0; for (let k = 0; k < n; k++) ok += call({ delay: k * 1.4 }) ? 1 : 0; return ok; },
      get falling() { return M ? M.falling.length : 0; },
      groups: DINO_GROUPS,
    });
    ctx.on('meteor:call', (opts) => call(opts || {}));
    ctx.on('engine:update', ({ dt, mode }) => {
      if (mode !== 'play') return;
      // Retrait différé : la récolte a lieu pendant la mise à jour de l'entité elle-même.
      while (M.spent.length) { const e = M.spent.pop(); if (ctx.engine.byId.has(e.id)) ctx.engine.removeEntity(e); }
      updateFalling(dt);
      if (M.settings.interval > 0 && (M.timer -= dt) <= 0) {
        M.timer = M.settings.interval * (0.7 + rng() * 0.6);
        call({});
      }
    });
    ctx.on('engine:mode', ({ mode }) => { clearFalling(); if (mode === 'play') M.timer = M.settings.firstDelay; });
    ctx.on('render:lines', drawWarnings);
    // Un morceau miné jusqu'au bout disparaît (au lieu de rester épuisé, invisible).
    ctx.on('rpg:harvest', ({ entity }) => { if (entity && entity.hasTag('meteorite')) M.spent.push(entity); });
    ctx.on('game:save', ({ state }) => { state.meteor = { timer: M.timer, hinted: M.hinted }; });
    ctx.on('game:load', ({ state }) => {
      clearFalling();
      const s = state && state.meteor;
      if (s && Number.isFinite(s.timer)) M.timer = s.timer;
      if (s) M.hinted = !!s.hinted;
    });
    const mount = () => ctx.engine.ui && ctx.engine.ui.addTab({ id: 'meteores', label: 'Météores', render: (panel) => renderTab(panel) });
    if (ctx.engine.ui) mount(); else ctx.on('editor:ready', mount);
  },

  onSettingsChange(settings) { if (M) M.settings = settings; },

  teardown(ctx) {
    if (!M) return;
    clearFalling();
    ctx.engine.services.delete('meteor');
    if (ctx.engine.ui) ctx.engine.ui.removeTab('meteores');
    M = null;
  },
};
