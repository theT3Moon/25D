// plugins/terrain.js — Terrain sculptable façon Populous : carte de hauteurs en colonnes de blocs.
//
// Modèle :
//   - grille W×D de cellules de 1 unité ; hauteur entière en demi-unités (Int8, -12..40) ; sommet y = h × 0,5
//   - chaque cellule = 1 bloc « transient » (non sérialisé) de y = base jusqu'au sommet, + 1 nappe d'eau si sommet < niveau d'eau
//   - les données vivent dans scene.ext.terrain (base64) : sauvegarde, export JSON et Play/Stop les restaurent
//   - contrainte Populous optionnelle : pente maximale entre voisins, propagée par relaxation (BFS)
// Services exposés : 'terrain' (hauteurs, sculpture) et 'water' (niveau d'eau en un point).

const H_MIN = -12;
const H_MAX = 40;
const BASE_Y = -3;
const TILE = { GRASS_TOP: 0, GRASS_SIDE: 1, DIRT: 2, STONE: 3, WATER: 8, SAND: 9, SNOW: 11 };

/* ======================================================================== */
/* Fonctions pures (exportées pour les tests)                               */
/* ======================================================================== */
export function encodeHeights(heights) {
  let bin = '';
  const u8 = new Uint8Array(heights.buffer, heights.byteOffset, heights.byteLength);
  for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
  return btoa(bin);
}

export function decodeHeights(b64, n) {
  const bin = atob(b64);
  const out = new Int8Array(n);
  for (let i = 0; i < Math.min(n, bin.length); i++) out[i] = (bin.charCodeAt(i) << 24) >> 24;
  return out;
}

function hash2(x, z, seed) {
  let h = (Math.imul(x, 374761393) + Math.imul(z, 668265263) + Math.imul(seed, 2246822519)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Bruit de valeur 2D lissé (interpolation smoothstep) + fBm 4 octaves, ∈ [0,1]. */
export function fbm(x, z, seed) {
  let amp = 0.5, freq = 1, sum = 0, norm = 0;
  for (let o = 0; o < 4; o++) {
    const xf = x * freq, zf = z * freq;
    const xi = Math.floor(xf), zi = Math.floor(zf);
    const tx = xf - xi, tz = zf - zi;
    const sx = tx * tx * (3 - 2 * tx), sz = tz * tz * (3 - 2 * tz);
    const a = hash2(xi, zi, seed + o), b = hash2(xi + 1, zi, seed + o);
    const c = hash2(xi, zi + 1, seed + o), d = hash2(xi + 1, zi + 1, seed + o);
    sum += amp * ((a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sz);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

/** Relaxation de pente : aucun voisin 4-connexe ne diffère de plus de maxStep (propagation depuis les cellules modifiées). */
export function enforceSlope(heights, w, d, seeds, maxStep, pinned = null) {
  const queue = Array.from(seeds);
  let guard = w * d * 8;
  while (queue.length && guard-- > 0) {
    const i = queue.shift();
    const x = i % w, z = (i / w) | 0;
    const hi = heights[i];
    const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, z > 0 ? i - w : -1, z < d - 1 ? i + w : -1];
    for (const j of nb) {
      if (j < 0 || (pinned && pinned.has(j))) continue;
      const hj = heights[j];
      if (hj > hi + maxStep) { heights[j] = hi + maxStep; queue.push(j); } else if (hj < hi - maxStep) { heights[j] = hi - maxStep; queue.push(j); }
    }
  }
}

/** Hauteurs de la scène de démo : plaine centrale, étang, rivière en gorge vers le nord, cordillère enneigée. */
export function demoHeights(w, d, x0, z0, seed = 7) {
  const h = new Int8Array(w * d);
  for (let j = 0; j < d; j++) {
    for (let i = 0; i < w; i++) {
      const x = x0 + i + 0.5, z = z0 + j + 0.5;
      let v = 0;
      const m = Math.max(Math.abs(x), Math.abs(z)) - 12;
      if (m > 0) v = Math.round(m * 2.4 + fbm(x * 0.35, z * 0.35, seed) * 4);
      const peak = 17 - Math.hypot(x + 14, z + 14) * 3.2;            // pic enneigé nord-ouest
      if (peak > v) v = Math.round(peak);
      const inPond = x > 4 && x < 8 && z > -8 && z < -4;
      const inRiver = x > 5 && x < 7 && z <= -8;
      if (inPond || inRiver) v = -3;
      h[j * w + i] = Math.max(H_MIN, Math.min(H_MAX, v));
    }
  }
  return h;
}

/* ======================================================================== */
/* État du service                                                          */
/* ======================================================================== */
let T = null;

const el = (doc, tag, props = {}, ...kids) => {
  const e = doc.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'on') for (const [n, f] of Object.entries(v)) e.addEventListener(n, f);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) e.append(c);
  return e;
};

function tilesFor(h) {
  const top = h * 0.5;
  if (top < 0) return [TILE.SAND, TILE.SAND, TILE.SAND];
  if (top >= 6) return [TILE.SNOW, TILE.STONE, TILE.STONE];
  if (top >= 3) return [TILE.STONE, TILE.STONE, TILE.STONE];
  return [TILE.GRASS_TOP, TILE.GRASS_SIDE, TILE.DIRT];
}

/** Matière associée à une hauteur (mêmes seuils que tilesFor). */
function materialOf(h) {
  const top = h * 0.5;
  if (top < 0) return 'sable';
  if (top >= 6) return 'neige';
  if (top >= 3) return 'pierre';
  return 'terre';
}

function cellCenter(i) {
  return [T.x0 + (i % T.w) + 0.5, T.z0 + Math.floor(i / T.w) + 0.5];
}

function cellOf(x, z) {
  if (!T) return -1;
  const i = Math.floor(x - T.x0), j = Math.floor(z - T.z0);
  if (i < 0 || j < 0 || i >= T.w || j >= T.d) return -1;
  return j * T.w + i;
}

function heightAt(x, z) {
  const i = cellOf(x, z);
  return i < 0 ? null : T.heights[i] * 0.5;
}

/** Met à jour le bloc d'une cellule (et sa nappe d'eau) sans passer par notifyChanged : coût O(1). */
function syncCell(i) {
  const { engine, physics } = T.ctx;
  const col = T.cols[i];
  const top = T.heights[i] * 0.5;
  const bottom = BASE_Y;
  const hgt = Math.max(0.1, top - bottom);
  const [cx, cz] = cellCenter(i);
  col.position[0] = cx; col.position[1] = top - hgt / 2; col.position[2] = cz;
  col.size[0] = 1; col.size[1] = hgt; col.size[2] = 1;
  const t = tilesFor(T.heights[i]);
  col.tiles[0] = t[0]; col.tiles[1] = t[1]; col.tiles[2] = t[2];
  col.getBounds(T.bmin, T.bmax);
  physics.setStatic(col.id, T.bmin, T.bmax, col);

  const wet = top < T.waterLevel - 0.01;
  let water = T.waters.get(i);
  if (wet && !water) {
    water = engine.createEntity({
      kind: 'block', transient: true, name: `eau_${i}`, tags: ['water'], solid: false,
      position: [cx, T.waterLevel - 0.03, cz], size: [1, 0.06, 1], tiles: [TILE.WATER, TILE.WATER, TILE.WATER], tint: '#bcd6ff',
    });
    T.waters.set(i, water);
  } else if (!wet && water) {
    engine.removeEntity(water);
    T.waters.delete(i);
  } else if (water) {
    water.position[1] = T.waterLevel - 0.03;
  }
  engine.blocksDirty = true;
}

function destroyTerrain() {
  if (!T) return;
  const { engine } = T.ctx;
  for (const c of T.cols) if (c) engine.removeEntity(c);
  for (const w of T.waters.values()) engine.removeEntity(w);
  T.cols = [];
  T.waters.clear();
}

function buildTerrain() {
  if (!T || !T.heights) return;
  destroyTerrain();
  const { engine } = T.ctx;
  T.cols = new Array(T.w * T.d);
  for (let i = 0; i < T.cols.length; i++) {
    T.cols[i] = engine.createEntity({
      kind: 'block', transient: true, name: `terrain_${i}`, tags: ['terrain', 'climbable'],
      position: [0, 0, 0], size: [1, 1, 1], tiles: [0, 1, 2],
    });
  }
  for (let i = 0; i < T.cols.length; i++) syncCell(i);
  T.ctx.signals.emit('terrain:built', { w: T.w, d: T.d });
}

function setData(data) {
  T.w = Math.max(4, Math.min(96, data.w | 0 || 32));
  T.d = Math.max(4, Math.min(96, data.d | 0 || 32));
  T.x0 = Number.isFinite(data.x0) ? data.x0 : -T.w / 2;
  T.z0 = Number.isFinite(data.z0) ? data.z0 : -T.d / 2;
  T.waterLevel = Number.isFinite(data.waterLevel) ? data.waterLevel : -0.25;
  const n = T.w * T.d;
  if (data.heights) T.heights = decodeHeights(data.heights, n);
  else if (data.preset === 'demo') T.heights = demoHeights(T.w, T.d, T.x0, T.z0);
  else T.heights = new Int8Array(n);
}

function serializeData() {
  return { w: T.w, d: T.d, x0: T.x0, z0: T.z0, waterLevel: T.waterLevel, heights: encodeHeights(T.heights) };
}

/** Applique une fonction de modification aux cellules d'un disque ; retourne les indices touchés. */
function applyDisc(cx, cz, radius, fn) {
  const touched = [];
  const r = Math.max(0.5, radius);
  for (let j = Math.floor(cz - T.z0 - r); j <= Math.ceil(cz - T.z0 + r); j++) {
    for (let i = Math.floor(cx - T.x0 - r); i <= Math.ceil(cx - T.x0 + r); i++) {
      if (i < 0 || j < 0 || i >= T.w || j >= T.d) continue;
      const x = T.x0 + i + 0.5, z = T.z0 + j + 0.5;
      const dist = Math.hypot(x - cx, z - cz);
      if (dist > r) continue;
      const idx = j * T.w + i;
      const before = T.heights[idx];
      const next = Math.max(H_MIN, Math.min(H_MAX, Math.round(fn(before, dist / r, x, z))));
      if (next !== before) { T.heights[idx] = next; touched.push(idx); }
    }
  }
  return touched;
}

function commit(touched) {
  if (!touched.length) return;
  const set = new Set(touched);
  if (T.populous) {
    const before = T.heights.slice();
    enforceSlope(T.heights, T.w, T.d, touched, T.maxStep, set);
    for (let i = 0; i < T.heights.length; i++) if (T.heights[i] !== before[i]) set.add(i);
  }
  for (const i of set) syncCell(i);
  T.ctx.signals.emit('terrain:edited', { cells: set.size });
}

/** Ray-march sur la carte de hauteurs puis dichotomie (précision ~1 cm). */
function raycast(o, d, maxDist = 160) {
  if (!T || !T.heights) return null;
  const below = (t) => {
    const x = o[0] + d[0] * t, z = o[2] + d[2] * t;
    const h = heightAt(x, z);
    return h !== null && o[1] + d[1] * t <= h;
  };
  let prev = 0;
  for (let t = 0.25; t <= maxDist; t += 0.25) {
    if (below(t)) {
      let a = prev, b = t;
      for (let k = 0; k < 12; k++) { const m = (a + b) / 2; if (below(m)) b = m; else a = m; }
      return [o[0] + d[0] * b, o[1] + d[1] * b, o[2] + d[2] * b];
    }
    prev = t;
  }
  return null;
}

/* ======================================================================== */
/* Pinceaux                                                                 */
/* ======================================================================== */
const BRUSHES = {
  raise: { label: '▲ Élever', repeat: true, apply: (p, s) => applyDisc(p[0], p[2], s.radius, (h, f) => h + Math.max(1, Math.round(s.strength * (1 - f * f)))) },
  lower: { label: '▼ Abaisser', repeat: true, apply: (p, s) => applyDisc(p[0], p[2], s.radius, (h, f) => h - Math.max(1, Math.round(s.strength * (1 - f * f)))) },
  flatten: { label: '▬ Aplanir', repeat: true, apply: (p, s, st) => applyDisc(p[0], p[2], s.radius, () => st.target) },
  smooth: {
    label: '≈ Lisser', repeat: true,
    apply: (p, s) => {
      const src = T.heights.slice();
      return applyDisc(p[0], p[2], s.radius, (h, f, x, z) => {
        let sum = 0, n = 0;
        for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
          const j = cellOf(x + dx, z + dz);
          if (j >= 0) { sum += src[j]; n++; }
        }
        return h + (sum / n - h) * 0.6;
      });
    },
  },
  mountain: {
    label: '⛰ Montagne', repeat: false,
    apply: (p, s) => {
      const peak = Math.round(heightAt(p[0], p[2]) * 2 + s.strength * 5);
      return applyDisc(p[0], p[2], s.radius * 1.6, (h, f, x, z) => Math.max(h, peak - f * (peak - h) - (fbm(x * 0.5, z * 0.5, 11) - 0.5) * 3));
    },
  },
  river: {
    label: '≋ Fleuve', repeat: true,
    apply: (p, s) => {
      const bed = Math.min(Math.floor(T.waterLevel * 2) - 2, Math.round(heightAt(p[0], p[2]) * 2) - 2);
      return applyDisc(p[0], p[2], Math.max(0.8, s.radius * 0.6), (h) => Math.min(h, bed));
    },
  },
};

function pushHistory() {
  T.undo.push(T.heights.slice());
  if (T.undo.length > 30) T.undo.shift();
}

function makeTool(brushId) {
  const brush = BRUSHES[brushId];
  const st = { active: false, last: 0, target: 0, lastPos: null };
  const hitFrom = (ev) => {
    const e = T.ctx.engine;
    if (!e.screenRay(ev.clientX, ev.clientY)) return null;
    return raycast(e._ro, e._rd);
  };
  const stroke = (p) => {
    if (!p) return;
    T.hover = p;
    commit(brush.apply(p, T.brush, st));
  };
  return {
    cursor: 'crosshair',
    down(ev) {
      if (!T.heights) return;
      const p = hitFrom(ev);
      if (!p) return;
      pushHistory();
      st.active = true;
      st.target = Math.round(p[1] * 2);
      st.last = performance.now();
      st.lastPos = p;
      stroke(p);
    },
    move(ev) {
      const p = hitFrom(ev);
      T.hover = p;
      if (!st.active || !p) return;
      const now = performance.now();
      const moved = st.lastPos && Math.hypot(p[0] - st.lastPos[0], p[2] - st.lastPos[2]) >= 0.6;
      if ((brush.repeat && now - st.last > 90) || (brushId === 'river' && moved)) {
        st.last = now;
        st.lastPos = p;
        stroke(p);
      }
    },
    up() { st.active = false; T.ctx.signals.emit('scene:changed', { terrain: true }); },
    hover(ev) { T.hover = hitFrom(ev); },
    deactivate() { T.hover = null; },
  };
}

/* ======================================================================== */
/* UI (onglet « Terrain »)                                                   */
/* ======================================================================== */
function renderTab(panel) {
  const doc = panel.ownerDocument;
  const editor = T.ctx.engine.ui;
  const buttons = [];
  const selectTool = (id) => {
    T.activeBrush = id;
    editor.setViewportTool(id ? makeTool(id) : null);
    buttons.forEach((b) => b.classList.toggle('active', b.dataset.brush === (id || '')));
  };
  const toolBtn = (id, label) => {
    const b = el(doc, 'button', { class: 'btn tool', type: 'button', on: { click: () => selectTool(id) } }, label);
    b.dataset.brush = id || '';
    buttons.push(b);
    return b;
  };
  const range = (label, key, min, max, step) => {
    const out = el(doc, 'output', { text: String(T.brush[key]) });
    const inp = el(doc, 'input', { type: 'range', min, max, step, class: 'input' });
    inp.value = String(T.brush[key]);
    inp.addEventListener('input', () => { T.brush[key] = Number(inp.value); out.textContent = inp.value; });
    return el(doc, 'div', { class: 'field' }, el(doc, 'label', { class: 'field-label', text: label }), el(doc, 'div', { class: 'btn-row' }, inp, out));
  };
  const water = el(doc, 'input', { type: 'number', step: '0.25', class: 'input' });
  water.value = String(T.waterLevel);
  water.addEventListener('change', () => {
    if (!T.heights) return;
    T.waterLevel = Number(water.value) || 0;
    for (let i = 0; i < T.heights.length; i++) syncCell(i);
    T.ctx.signals.emit('scene:changed', { terrain: true });
  });
  const populous = el(doc, 'input', { type: 'checkbox' });
  populous.checked = T.populous;
  populous.addEventListener('change', () => { T.populous = populous.checked; });
  const seed = el(doc, 'input', { type: 'number', class: 'input', value: '7' });
  const size = el(doc, 'select', { class: 'input' }, ...[24, 32, 48, 64].map((n) => el(doc, 'option', { value: n, text: `${n}×${n}` })));
  size.value = String(T.w || 32);
  const action = (label, fn) => el(doc, 'button', { class: 'btn', type: 'button', on: { click: fn } }, label);
  const regenerate = (gen) => {
    const n = Number(size.value);
    if (T.heights) pushHistory();
    setData({ w: n, d: n, x0: -n / 2, z0: -n / 2, waterLevel: T.waterLevel });
    gen();
    buildTerrain();
    T.ctx.signals.emit('scene:changed', { terrain: true });
    T.ctx.signals.emit('terrain:edited', { cells: n * n });
  };

  panel.append(
    el(doc, 'div', { class: 'section' },
      el(doc, 'h3', { text: 'Pinceaux (clic gauche dans la vue)' }),
      el(doc, 'div', { class: 'btn-row tools' }, toolBtn(null, '⬚ Sélection'), ...Object.entries(BRUSHES).map(([id, b]) => toolBtn(id, b.label))),
      range('Rayon', 'radius', 0.5, 8, 0.5),
      range('Force', 'strength', 1, 6, 1),
      el(doc, 'label', { class: 'chk' }, populous, ' Contrainte Populous (pente max 1 unité)'),
      el(doc, 'div', { class: 'btn-row' },
        action('↶ Annuler', () => {
          const prev = T.undo.pop();
          if (!prev || !T.heights || prev.length !== T.heights.length) return;
          T.heights.set(prev);
          for (let i = 0; i < T.heights.length; i++) syncCell(i);
          T.ctx.signals.emit('scene:changed', { terrain: true });
        }))),
    el(doc, 'div', { class: 'section' },
      el(doc, 'h3', { text: 'Eau' }),
      el(doc, 'div', { class: 'field' }, el(doc, 'label', { class: 'field-label', text: 'Niveau (y)' }), water),
      el(doc, 'p', { class: 'hint', text: 'Toute cellule sous ce niveau reçoit une nappe d’eau : on peut y tomber et nager.' })),
    el(doc, 'div', { class: 'section' },
      el(doc, 'h3', { text: 'Générer' }),
      el(doc, 'div', { class: 'field' }, el(doc, 'label', { class: 'field-label', text: 'Taille' }), size),
      el(doc, 'div', { class: 'field' }, el(doc, 'label', { class: 'field-label', text: 'Graine' }), seed),
      el(doc, 'div', { class: 'btn-row' },
        action('Plat', () => regenerate(() => {})),
        action('Îles', () => regenerate(() => {
          const s = Number(seed.value) | 0;
          for (let i = 0; i < T.heights.length; i++) {
            const [x, z] = cellCenter(i);
            const fall = Math.hypot(x, z) / (T.w * 0.5);
            T.heights[i] = Math.max(H_MIN, Math.min(H_MAX, Math.round((fbm(x * 0.08, z * 0.08, s) - 0.42 - fall * 0.45) * 26)));
          }
        })),
        action('Démo', () => regenerate(() => { T.heights = demoHeights(T.w, T.d, T.x0, T.z0); })),
        action('Supprimer', () => {
          destroyTerrain();
          T.heights = null;
          T.ctx.signals.emit('scene:changed', { terrain: true });
        })),
      el(doc, 'p', { class: 'hint', text: 'Le terrain est sauvegardé dans la scène (export JSON, autosave). Ses blocs n’apparaissent pas dans la hiérarchie.' })),
  );
}

/* ======================================================================== */
/* Plugin                                                                   */
/* ======================================================================== */
export default {
  id: 'terrain',
  name: 'Terrain sculptable',
  version: '1.0.0',

  setup(ctx) {
    T = {
      ctx, heights: null, w: 32, d: 32, x0: -16, z0: -16, waterLevel: -0.25, cols: [], waters: new Map(),
      undo: [], hover: null, activeBrush: null, populous: true, maxStep: 2,
      brush: { radius: 2, strength: 1 }, bmin: new Float32Array(3), bmax: new Float32Array(3), pending: null,
    };
    ctx.engine.services.set('terrain', {
      heightAt, cellOf, raycast,
      get exists() { return !!(T && T.heights); },
      /** Déforme aléatoirement un disque (séismes). */
      perturb(x, z, radius, amount, rnd = Math.random) {
        if (!T || !T.heights) return 0;
        const touched = applyDisc(x, z, radius, (h) => h + Math.round((rnd() - 0.5) * 2 * amount));
        commit(touched);
        return touched.length;
      },
      /** Matière de surface d'une cellule : 'sable' | 'terre' | 'pierre' | 'neige' (null hors carte). */
      materialAt(x, z) {
        const i = cellOf(x, z);
        return i < 0 ? null : materialOf(T.heights[i]);
      },
      /**
       * Creuse (delta < 0) ou remblaie (delta > 0) une seule cellule, en demi-unités, sans contrainte de pente
       * (un trou reste un trou). Retourne { before, after, material } — material = matière retirée ou recouverte —
       * ou null si hors carte / borne atteinte.
       */
      adjustCell(x, z, delta) {
        if (!T || !T.heights) return null;
        const i = cellOf(x, z);
        if (i < 0) return null;
        const before = T.heights[i];
        const after = Math.max(H_MIN, Math.min(H_MAX, before + Math.round(delta)));
        if (after === before) return null;
        const material = materialOf(delta < 0 ? before : after);
        T.heights[i] = after;
        syncCell(i);
        T.ctx.signals.emit('terrain:edited', { cells: 1, dig: delta < 0, build: delta > 0 });
        return { before: before * 0.5, after: after * 0.5, material };
      },
    });
    ctx.engine.services.set('water', {
      levelAt(x, z) {
        if (!T || !T.heights) return null;
        const i = cellOf(x, z);
        if (i < 0) return null;
        return T.heights[i] * 0.5 < T.waterLevel - 0.01 ? T.waterLevel : null;
      },
    });
    ctx.on('scene:serialize', ({ ext }) => { if (T.heights) ext.terrain = serializeData(); });
    ctx.on('scene:deserialize', ({ ext }) => { T.pending = ext.terrain || null; });
    ctx.on('scene:loaded', () => {
      T.cols = [];
      T.waters.clear();
      if (T.pending) { setData(T.pending); buildTerrain(); } else T.heights = null;
      T.pending = null;
    });
    ctx.on('render:lines', ({ overlay }) => {
      if (!T.hover || !T.activeBrush || ctx.engine.mode !== 'edit') return;
      const [x, y, z] = T.hover;
      const r = T.brush.radius * (T.activeBrush === 'mountain' ? 1.6 : 1);
      const N = 32;
      for (let k = 0; k < N; k++) {
        const a0 = (k / N) * Math.PI * 2, a1 = ((k + 1) / N) * Math.PI * 2;
        overlay.push(x + Math.cos(a0) * r, y + 0.05, z + Math.sin(a0) * r, 0.78, 0.66, 0.29, 0.9);
        overlay.push(x + Math.cos(a1) * r, y + 0.05, z + Math.sin(a1) * r, 0.78, 0.66, 0.29, 0.9);
      }
    });
    const mount = () => ctx.engine.ui && ctx.engine.ui.addTab({ id: 'terrain', label: 'Terrain', render: renderTab });
    if (ctx.engine.ui) mount(); else ctx.on('editor:ready', mount);
  },

  teardown(ctx) {
    if (!T) return;
    if (ctx.engine.ui) { ctx.engine.ui.removeTab('terrain'); ctx.engine.ui.setViewportTool(null); }
    destroyTerrain();
    ctx.engine.services.delete('terrain');
    ctx.engine.services.delete('water');
    T = null;
  },
};
