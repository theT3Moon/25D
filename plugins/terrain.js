// plugins/terrain.js — Terrain du monde ouvert : sculpture façon Populous, biomes, mer, rivières, cascades,
// grottes, sables mouvants, glace, liquides (eau / slime).
//
// Données : couches par cellule de 1 × 1 (voir src/worldgen.js), sauvegardées dans scene.ext.terrain
// (hauteurs brutes en base64, autres couches en RLE). Jusqu'à 256 × 256 cellules.
// Rendu : morceaux de 16 × 16 cellules, chacun une couche de blocs du renderer (createBlockLayer) testée contre le
//   tronc de vision ; seule la couche d'un morceau modifié est reconstruite. Aucune entité par cellule.
// Collisions : fournisseur physique à la demande (physics.addProvider) — colonnes de roche, grottes (deux boîtes),
//   sables mouvants (collision enfoncée), murs invisibles hors carte. Aucune boîte statique stockée.
// Grottes : quand le joueur est sous un plafond, engine.cutaway retire le « toit » autour de lui (rendu et visée caméra).
// Services : 'terrain' (hauteurs, sculpture, génération, biomes) et 'water' (niveau, gel, slime, viscosité).

import {
  H_MIN, H_MAX, WATER_NONE, CHUNK, BIOME, BIOME_NAMES, SURF, SURF_NAMES,
  fbm, enforceSlope, cellHash, emptyLayers, generateWorld, rleEncode, rleDecode, encodeRaw, decodeRaw,
} from '../src/worldgen.js';

export { fbm, enforceSlope, generateWorld, BIOME, SURF };

const BASE_Y = -7;
const MAX_SIZE = 256;
const TILE = {
  GRASS_TOP: 0, GRASS_SIDE: 1, DIRT: 2, STONE: 3, WATER: 8, SAND: 9, SNOW: 11,
  QUICKSAND: 16, ICE: 17, MUD: 18, SLIME: 19, FOREST_GRASS: 20, DRY_GRASS: 21, CAVE_STONE: 22, WATERFALL: 23,
  JUNGLE_GRASS: 24, METAL: 25, METAL_SIDE: 26,
};
const QUICKSAND_SINK = 0.62;   // la collision du sable mouvant est enfoncée d'autant sous la surface visible

/* ======================================================================== */
/* Fonctions pures historiques (tests, compatibilité des scènes v1)          */
/* ======================================================================== */
export function encodeHeights(heights) { return encodeRaw(heights); }
export function decodeHeights(b64, n) {
  const u8 = decodeRaw(b64, n);
  return new Int8Array(u8.buffer, 0, n);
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
      const peak = 17 - Math.hypot(x + 14, z + 14) * 3.2;
      if (peak > v) v = Math.round(peak);
      const inPond = x > 4 && x < 8 && z > -8 && z < -4;
      const inRiver = x > 5 && x < 7 && z <= -8;
      if (inPond || inRiver) v = -3;
      h[j * w + i] = Math.max(H_MIN, Math.min(H_MAX, v));
    }
  }
  return h;
}

/**
 * Apparence d'une colonne : tuiles (dessus, côté, dessous) et matière, d'après la surface imposée,
 * le biome et l'altitude. Pure : exportée pour les tests.
 */
export function surfaceLook(h, biome, surf, seaLevel = -0.25) {
  const top = h * 0.5;
  switch (surf) {
    case SURF.HERBE: return [TILE.GRASS_TOP, TILE.GRASS_SIDE, TILE.DIRT, 'terre'];
    case SURF.SABLE: return [TILE.SAND, TILE.SAND, TILE.SAND, 'sable'];
    case SURF.PIERRE: return [TILE.STONE, TILE.STONE, TILE.STONE, 'pierre'];
    case SURF.NEIGE: return [TILE.SNOW, TILE.STONE, TILE.STONE, 'neige'];
    case SURF.GLACE: return [TILE.ICE, TILE.ICE, TILE.STONE, 'neige'];
    case SURF.SABLE_MOUVANT: return [TILE.QUICKSAND, TILE.SAND, TILE.SAND, 'sable'];
    case SURF.TERRE: return [TILE.DIRT, TILE.DIRT, TILE.DIRT, 'terre'];
    case SURF.BOUE: return [TILE.MUD, TILE.DIRT, TILE.DIRT, 'terre'];
    default: break;
  }
  if (top < seaLevel) return biome === BIOME.MARAIS ? [TILE.MUD, TILE.DIRT, TILE.DIRT, 'terre'] : [TILE.SAND, TILE.SAND, TILE.SAND, 'sable'];
  if (top >= 6) return [TILE.SNOW, TILE.STONE, TILE.STONE, 'neige'];
  if (top >= 3) return [TILE.STONE, TILE.STONE, TILE.STONE, 'pierre'];
  switch (biome) {
    case BIOME.FORET: return [TILE.FOREST_GRASS, TILE.GRASS_SIDE, TILE.DIRT, 'terre'];
    case BIOME.DESERT: case BIOME.PLAGE: return [TILE.SAND, TILE.SAND, TILE.SAND, 'sable'];
    case BIOME.TOUNDRA: return [TILE.SNOW, TILE.DIRT, TILE.STONE, 'neige'];
    case BIOME.MARAIS: return [TILE.MUD, TILE.DIRT, TILE.DIRT, 'terre'];
    case BIOME.SAVANE: return [TILE.DRY_GRASS, TILE.DIRT, TILE.DIRT, 'terre'];
    case BIOME.JUNGLE: return [TILE.JUNGLE_GRASS, TILE.GRASS_SIDE, TILE.DIRT, 'terre'];
    case BIOME.CYBER: return [TILE.METAL, TILE.METAL_SIDE, TILE.STONE, 'pierre'];
    default: return [TILE.GRASS_TOP, TILE.GRASS_SIDE, TILE.DIRT, 'terre'];
  }
}

/* ======================================================================== */
/* État                                                                     */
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

const has = () => !!(T && T.heights);
function cellOf(x, z) {
  if (!has()) return -1;
  const i = Math.floor(x - T.x0), j = Math.floor(z - T.z0);
  if (i < 0 || j < 0 || i >= T.w || j >= T.d) return -1;
  return j * T.w + i;
}
function cellCenter(i) { return [T.x0 + (i % T.w) + 0.5, T.z0 + Math.floor(i / T.w) + 0.5]; }

/** Sous un plafond de grotte à la hauteur y ? */
function inCave(i, y) {
  if (i < 0 || !T.caveGap[i]) return false;
  return y !== undefined && y !== null && y < (T.caveFloor[i] + T.caveGap[i]) * 0.5 - 0.05;
}

/** Hauteur du sol utile : sommet de la colonne, ou sol de la grotte si y (pieds, caméra) est sous son plafond. */
function heightAt(x, z, y) {
  const i = cellOf(x, z);
  if (i < 0) return null;
  return inCave(i, y) ? T.caveFloor[i] * 0.5 : T.heights[i] * 0.5;
}

/** Niveau d'eau d'une cellule (rivière, mare, mer), ou null. */
function waterLevelOf(i) {
  if (i < 0) return null;
  if (T.water[i] !== WATER_NONE) return T.water[i] * 0.5;
  if (T.heights[i] * 0.5 < T.waterLevel - 0.01 && T.surf[i] !== SURF.GLACE) return T.waterLevel;
  return null;
}

/* ======================================================================== */
/* Morceaux (rendu)                                                          */
/* ======================================================================== */
const STRIDE = 13;

function chunkOfCell(i) {
  const ci = Math.floor((i % T.w) / CHUNK), cj = Math.floor(Math.floor(i / T.w) / CHUNK);
  return cj * T.cw + ci;
}

function markCell(i) {
  T.regionCache = null;
  T.dirty.add(chunkOfCell(i));
  // Une cascade dépend de l'eau des voisins : un bord de morceau touche aussi le morceau d'à côté.
  const x = i % T.w, z = Math.floor(i / T.w);
  if (x % CHUNK === 0 && x > 0) T.dirty.add(chunkOfCell(i - 1));
  if (x % CHUNK === CHUNK - 1 && x < T.w - 1) T.dirty.add(chunkOfCell(i + 1));
  if (z % CHUNK === 0 && z > 0) T.dirty.add(chunkOfCell(i - T.w));
  if (z % CHUNK === CHUNK - 1 && z < T.d - 1) T.dirty.add(chunkOfCell(i + T.w));
}

function markAll() { for (let c = 0; c < T.cw * T.cd; c++) T.dirty.add(c); }

function tintOf(i, base) {
  // Variation ±5 % par cellule (lisibilité de la grille sans quadrillage).
  const k = 0.95 + cellHash(i, 3, 11) * 0.05;
  return [base[0] * k, base[1] * k, base[2] * k];
}

const WHITE = [1, 1, 1];
const SLIME_TINT = [0.85, 1, 0.8];
const WATER_TINT = [0.74, 0.84, 1];
const CAVE_TINT = [0.7, 0.68, 0.76];

function buildChunk(c) {
  const ci = c % T.cw, cj = Math.floor(c / T.cw);
  const i0 = ci * CHUNK, j0 = cj * CHUNK;
  const i1 = Math.min(T.w, i0 + CHUNK), j1 = Math.min(T.d, j0 + CHUNK);
  const ch = T.chunks[c];
  const cells = (i1 - i0) * (j1 - j0);
  const need = cells * 6 * STRIDE;
  if (!ch.data || ch.data.length < need) ch.data = new Float32Array(need);
  const d = ch.data;
  let n = 0;
  let maxY = BASE_Y + 1;
  const push = (x, y, z, sx, sy, sz, t0, t1, t2, tint, a = 1) => {
    const o = n * STRIDE;
    d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = sx; d[o + 4] = sy; d[o + 5] = sz;
    d[o + 6] = t0; d[o + 7] = t1; d[o + 8] = t2; d[o + 9] = tint[0]; d[o + 10] = tint[1]; d[o + 11] = tint[2]; d[o + 12] = a;
    n++;
    if (y + sy / 2 > maxY) maxY = y + sy / 2;
  };
  for (let j = j0; j < j1; j++) {
    for (let i = i0; i < i1; i++) {
      const k = j * T.w + i;
      const x = T.x0 + i + 0.5, z = T.z0 + j + 0.5;
      const top = T.heights[k] * 0.5;
      const look = surfaceLook(T.heights[k], T.biome[k], T.surf[k], T.waterLevel);
      const tint = tintOf(k, WHITE);
      if (T.caveGap[k] > 0) {
        const floor = T.caveFloor[k] * 0.5, roof = (T.caveFloor[k] + T.caveGap[k]) * 0.5;
        push(x, (BASE_Y + floor) / 2, z, 1, Math.max(0.05, floor - BASE_Y), 1, TILE.CAVE_STONE, TILE.STONE, TILE.STONE, tintOf(k, CAVE_TINT));
        if (top > roof) push(x, (roof + top) / 2, z, 1, top - roof, 1, look[0], look[1], TILE.CAVE_STONE, tint);
      } else {
        push(x, (BASE_Y + top) / 2, z, 1, Math.max(0.05, top - BASE_Y), 1, look[0], look[1], look[2], tint);
      }
      const wl = waterLevelOf(k);
      if (wl !== null && wl > top) {
        const slime = T.liquid[k] === 1;
        const wt = slime ? TILE.SLIME : TILE.WATER;
        push(x, wl - 0.03, z, 1, 0.06, 1, wt, wt, wt, slime ? SLIME_TINT : WATER_TINT, 2);
        // Cascades : rideau d'eau animé là où la surface descend d'au moins une demi-unité vers un voisin.
        for (let q = 0; q < 4; q++) {
          const ni = i + (q === 0 ? -1 : q === 1 ? 1 : 0), nj = j + (q === 2 ? -1 : q === 3 ? 1 : 0);
          if (ni < 0 || nj < 0 || ni >= T.w || nj >= T.d) continue;
          const nk = nj * T.w + ni;
          const nwl = waterLevelOf(nk);
          if (nwl === null || wl - nwl < 0.5) continue;
          const h = wl - nwl;
          const ex = x + (q === 0 ? -0.5 : q === 1 ? 0.5 : 0), ez = z + (q === 2 ? -0.5 : q === 3 ? 0.5 : 0);
          const along = q < 2;
          push(ex + (q === 0 ? -0.04 : q === 1 ? 0.04 : 0), nwl + h / 2, ez + (q === 2 ? -0.04 : q === 3 ? 0.04 : 0),
            along ? 0.08 : 1, h, along ? 1 : 0.08, TILE.WATERFALL, TILE.WATERFALL, TILE.WATERFALL, slime ? SLIME_TINT : WHITE, 2);
        }
      }
    }
  }
  ch.count = n;
  T.ctx.renderer.updateBlockLayer(ch.layer, d, n,
    [T.x0 + i0, BASE_Y, T.z0 + j0], [T.x0 + i1, maxY + 0.2, T.z0 + j1]);
}

function flushChunks() {
  if (!has() || T.dirty.size === 0) return;
  for (const c of T.dirty) if (T.chunks[c]) buildChunk(c);
  T.dirty.clear();
}

function destroyChunks() {
  if (!T) return;
  for (const ch of T.chunks) if (ch && ch.layer) T.ctx.renderer.deleteBlockLayer(ch.layer);
  T.chunks = [];
  T.dirty.clear();
}

function buildTerrain() {
  destroyChunks();
  if (!has()) return;
  T.cw = Math.ceil(T.w / CHUNK);
  T.cd = Math.ceil(T.d / CHUNK);
  T.chunks = [];
  for (let c = 0; c < T.cw * T.cd; c++) T.chunks.push({ layer: T.ctx.renderer.createBlockLayer(), data: null, count: 0 });
  markAll();
  flushChunks();
  T.ctx.signals.emit('terrain:built', { w: T.w, d: T.d });
}

/* ======================================================================== */
/* Collisions à la demande                                                   */
/* ======================================================================== */
const POOL = 16384;
function makePool() {
  const p = new Array(POOL);
  for (let k = 0; k < POOL; k++) p[k] = { id: -1, owner: null, stamp: 0, min: new Float32Array(3), max: new Float32Array(3) };
  return p;
}

function provide(minX, minY, minZ, maxX, maxY, maxZ, out, purpose) {
  if (!has()) return;
  const i0 = Math.floor(minX - T.x0), i1 = Math.floor(maxX - T.x0);
  const j0 = Math.floor(minZ - T.z0), j1 = Math.floor(maxZ - T.z0);
  const cut = purpose === 'ray' ? T.cut : null;
  const emit = (x0, y0, z0, x1, y1, z1, owner) => {
    if (cut && y1 > cut.y && Math.hypot((x0 + x1) / 2 - cut.x, (z0 + z1) / 2 - cut.z) < cut.radius) {
      if (y0 >= cut.y) return;
      y1 = cut.y;                                // la caméra voit à travers le toit découpé
    }
    if (!(x1 > minX && x0 < maxX && y1 > minY && y0 < maxY && z1 > minZ && z0 < maxZ)) return;
    const b = T.pool[T.poolHead];
    T.poolHead = (T.poolHead + 1) % POOL;
    b.min[0] = x0; b.min[1] = y0; b.min[2] = z0; b.max[0] = x1; b.max[1] = y1; b.max[2] = z1;
    b.owner = owner;
    out.push(b);
  };
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const x = T.x0 + i, z = T.z0 + j;
      if (i < 0 || j < 0 || i >= T.w || j >= T.d) {
        if (purpose !== 'ray') emit(x, BASE_Y, z, x + 1, 30, z + 1, T.edgeOwner); // bord du monde
        continue;
      }
      const k = j * T.w + i;
      const top = T.heights[k] * 0.5;
      const sink = T.surf[k] === SURF.SABLE_MOUVANT ? QUICKSAND_SINK : 0;
      if (T.caveGap[k] > 0) {
        const floor = T.caveFloor[k] * 0.5, roof = (T.caveFloor[k] + T.caveGap[k]) * 0.5;
        emit(x, BASE_Y, z, x + 1, floor, z + 1, T.owner);
        if (top > roof) emit(x, roof, z, x + 1, top, z + 1, T.owner);
      } else {
        emit(x, BASE_Y, z, x + 1, top - sink, z + 1, T.owner);
      }
    }
  }
}

/* ======================================================================== */
/* Données                                                                  */
/* ======================================================================== */
function allocLayers(w, d) {
  T.w = w; T.d = d;
  Object.assign(T, emptyLayers(w, d));
}

function setData(data) {
  const w = Math.max(4, Math.min(MAX_SIZE, data.w | 0 || 32));
  const d = Math.max(4, Math.min(MAX_SIZE, data.d | 0 || 32));
  allocLayers(w, d);
  T.x0 = Number.isFinite(data.x0) ? data.x0 : -w / 2;
  T.z0 = Number.isFinite(data.z0) ? data.z0 : -d / 2;
  T.waterLevel = Number.isFinite(data.waterLevel) ? data.waterLevel : -0.25;
  const n = w * d;
  if (data.heights) T.heights = decodeHeights(data.heights, n);
  else if (data.preset === 'demo') T.heights = demoHeights(w, d, T.x0, T.z0);
  const rd = (key, Ctor) => {
    if (typeof data[key] !== 'string') return null;
    const u8 = rleDecode(data[key], n);
    return Ctor === Int8Array ? new Int8Array(u8.buffer, 0, n) : u8;
  };
  T.biome = rd('biome', Uint8Array) || T.biome;
  T.regionCache = null;
  T.surf = rd('surf', Uint8Array) || T.surf;
  T.water = rd('water', Int8Array) || T.water;
  T.liquid = rd('liquid', Uint8Array) || T.liquid;
  T.caveFloor = rd('caveFloor', Int8Array) || T.caveFloor;
  T.caveGap = rd('caveGap', Uint8Array) || T.caveGap;
  T.genSeed = data.seed ?? null;
}

function serializeData() {
  const u8 = (a) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  return {
    v: 2, w: T.w, d: T.d, x0: T.x0, z0: T.z0, waterLevel: T.waterLevel, seed: T.genSeed,
    heights: encodeHeights(T.heights),
    biome: rleEncode(T.biome), surf: rleEncode(T.surf), water: rleEncode(u8(T.water)),
    liquid: rleEncode(T.liquid), caveFloor: rleEncode(u8(T.caveFloor)), caveGap: rleEncode(T.caveGap),
  };
}

function snapshot() {
  return {
    heights: T.heights.slice(), surf: T.surf.slice(), water: T.water.slice(), liquid: T.liquid.slice(),
    caveFloor: T.caveFloor.slice(), caveGap: T.caveGap.slice(), biome: T.biome.slice(),
  };
}
function pushHistory() {
  T.undo.push(snapshot());
  if (T.undo.length > 20) T.undo.shift();
}

/** Cohérence après une modification de hauteur : une grotte dont le toit est percé s'ouvre, l'eau couverte disparaît. */
function normalizeCell(i) {
  if (T.caveGap[i] > 0 && T.heights[i] <= T.caveFloor[i] + T.caveGap[i]) {
    T.heights[i] = Math.min(T.heights[i], T.caveFloor[i]);
    T.caveGap[i] = 0;
  }
  if (T.water[i] !== WATER_NONE && T.heights[i] >= T.water[i]) T.water[i] = WATER_NONE;
}

/** Applique une fonction aux hauteurs d'un disque ; retourne les indices touchés. */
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
      const next = Math.max(H_MIN, Math.min(H_MAX, Math.round(fn(before, dist / r, x, z, idx))));
      if (next !== before) { T.heights[idx] = next; touched.push(idx); }
    }
  }
  return touched;
}

/** Parcourt un disque sans toucher aux hauteurs (peinture de couches) ; fn renvoie false si rien n'a changé. */
function forDisc(cx, cz, radius, fn) {
  const touched = [];
  const r = Math.max(0.5, radius);
  for (let j = Math.floor(cz - T.z0 - r); j <= Math.ceil(cz - T.z0 + r); j++) {
    for (let i = Math.floor(cx - T.x0 - r); i <= Math.ceil(cx - T.x0 + r); i++) {
      if (i < 0 || j < 0 || i >= T.w || j >= T.d) continue;
      if (Math.hypot(T.x0 + i + 0.5 - cx, T.z0 + j + 0.5 - cz) > r) continue;
      const k = j * T.w + i;
      if (fn(k) !== false) touched.push(k);
    }
  }
  return touched;
}

function commit(touched, { slope = true } = {}) {
  if (!touched.length) return;
  const set = new Set(touched);
  if (slope && T.populous) {
    const before = T.heights.slice();
    enforceSlope(T.heights, T.w, T.d, touched, T.maxStep, set);
    for (let i = 0; i < T.heights.length; i++) if (T.heights[i] !== before[i]) set.add(i);
  }
  for (const i of set) { normalizeCell(i); markCell(i); }
  T.ctx.signals.emit('terrain:edited', { cells: set.size });
}

/** Ray-march sur la carte de hauteurs puis dichotomie (précision ~1 cm). */
function raycast(o, d, maxDist = 220) {
  if (!has()) return null;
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
/* Génération du monde ouvert                                                */
/* ======================================================================== */
/** Génère et installe un monde ; la flore et la faune sont créées par le service 'world-builder' s'il existe. */
function generate({ size = 192, seed = 7, preserveScene = true, populate = true, history = true } = {}) {
  const w = Math.max(32, Math.min(MAX_SIZE, size | 0)), d = w;
  const x0 = -w / 2, z0 = -d / 2;
  let preserve = null;
  if (preserveScene && has()) {
    // Conserve la carte actuelle (ou sa partie centrale) au milieu du nouveau monde.
    const pw = Math.min(T.w, w - 16), pd = Math.min(T.d, d - 16);
    const ox = Math.floor((T.w - pw) / 2), oz = Math.floor((T.d - pd) / 2);
    const heights = new Int8Array(pw * pd);
    for (let j = 0; j < pd; j++) for (let i = 0; i < pw; i++) heights[j * pw + i] = T.heights[(j + oz) * T.w + (i + ox)];
    preserve = { x0: T.x0 + ox, z0: T.z0 + oz, w: pw, d: pd, heights };
  }
  const res = generateWorld({ w, d, x0, z0, seed, seaLevel: T.waterLevel, preserve });
  if (has() && history) pushHistory();
  allocLayers(w, d);
  T.x0 = x0; T.z0 = z0;
  Object.assign(T, res.layers);
  T.regionCache = null;
  T.genSeed = seed;
  buildTerrain();
  const builder = T.ctx.engine.services.get('world-builder');
  if (populate && builder) builder.populate(res, { replace: true });
  T.ctx.signals.emit('terrain:generated', { seed, size: w, stats: res.stats, spawn: res.spawn, regions: res.regions });
  T.ctx.signals.emit('terrain:edited', { cells: w * d });
  T.ctx.signals.emit('scene:changed', { terrain: true });
  return res;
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
  cave: {
    label: '◠ Grotte', repeat: true, layer: true,
    apply: (p, s) => {
      const floor = Math.round(T.caveLevel * 2);
      return forDisc(p[0], p[2], Math.max(0.8, s.radius * 0.6), (k) => {
        if (T.heights[k] < floor + 6 || (T.caveGap[k] && T.caveFloor[k] === floor)) return false; // ≥ 3 unités de roche
        T.caveFloor[k] = floor; T.caveGap[k] = 4;
        return true;
      });
    },
  },
  quicksand: {
    label: '◌ Sable mouvant', repeat: true, layer: true,
    apply: (p, s) => forDisc(p[0], p[2], s.radius, (k) => { if (T.surf[k] === SURF.SABLE_MOUVANT) return false; T.surf[k] = SURF.SABLE_MOUVANT; return true; }),
  },
  paint: {
    label: '🖌 Matière', repeat: true, layer: true,
    apply: (p, s) => forDisc(p[0], p[2], s.radius, (k) => { if (T.surf[k] === T.paintSurf) return false; T.surf[k] = T.paintSurf; return true; }),
  },
  biome: {
    label: '◍ Biome', repeat: true, layer: true,
    apply: (p, s) => forDisc(p[0], p[2], s.radius, (k) => { if (T.biome[k] === T.paintBiome && T.surf[k] === SURF.AUTO) return false; T.biome[k] = T.paintBiome; T.surf[k] = SURF.AUTO; return true; }),
  },
};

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
    commit(brush.apply(p, T.brush, st), { slope: !brush.layer });
  };
  return {
    cursor: 'crosshair',
    down(ev) {
      if (!has()) return;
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
  const select = (names, value, onChange) => {
    const s = el(doc, 'select', { class: 'input' }, ...names.map((n, k) => el(doc, 'option', { value: k, text: n })));
    s.value = String(value);
    s.addEventListener('change', () => onChange(Number(s.value)));
    return s;
  };
  const field = (label, input) => el(doc, 'div', { class: 'field' }, el(doc, 'label', { class: 'field-label', text: label }), input);
  const water = el(doc, 'input', { type: 'number', step: '0.25', class: 'input' });
  water.value = String(T.waterLevel);
  water.addEventListener('change', () => {
    if (!has()) return;
    T.waterLevel = Number(water.value) || 0;
    markAll();
    T.ctx.signals.emit('scene:changed', { terrain: true });
  });
  const caveLevel = el(doc, 'input', { type: 'number', step: '0.5', class: 'input' });
  caveLevel.value = String(T.caveLevel);
  caveLevel.addEventListener('change', () => { T.caveLevel = Number(caveLevel.value) || 0; });
  const populous = el(doc, 'input', { type: 'checkbox' });
  populous.checked = T.populous;
  populous.addEventListener('change', () => { T.populous = populous.checked; });
  const seed = el(doc, 'input', { type: 'number', class: 'input', value: String(T.genSeed ?? 7) });
  const SIZES = [32, 64, 96, 128, 192, 256];
  const size = el(doc, 'select', { class: 'input' }, ...SIZES.map((n) => el(doc, 'option', { value: n, text: `${n}×${n}` })));
  size.value = String(SIZES.includes(T.w) ? T.w : 192);
  const keep = el(doc, 'input', { type: 'checkbox' });
  keep.checked = true;
  const populate = el(doc, 'input', { type: 'checkbox' });
  populate.checked = true;
  const stats = el(doc, 'p', { class: 'hint', 'aria-live': 'polite' });
  const action = (label, fn, cls = 'btn') => el(doc, 'button', { class: cls, type: 'button', on: { click: fn } }, label);
  const regenerate = (gen) => {
    const n = Number(size.value);
    if (has()) pushHistory();
    allocLayers(n, n);
    T.x0 = -n / 2; T.z0 = -n / 2;
    gen();
    buildTerrain();
    T.ctx.signals.emit('scene:changed', { terrain: true });
    T.ctx.signals.emit('terrain:edited', { cells: n * n });
  };

  panel.append(
    el(doc, 'div', { class: 'section' },
      el(doc, 'h3', { text: 'Monde ouvert (génération à la Populous)' }),
      field('Taille', size),
      field('Graine', seed),
      el(doc, 'label', { class: 'chk' }, keep, ' Garder la carte actuelle au centre'),
      el(doc, 'label', { class: 'chk' }, populate, ' Peupler (arbres, rochers, créatures)'),
      el(doc, 'div', { class: 'btn-row' },
        action('✦ Générer le monde', () => {
          const r = generate({ size: Number(size.value), seed: Number(seed.value) | 0, preserveScene: keep.checked, populate: populate.checked });
          stats.textContent = `${r.stats.rivers} rivières, ${r.stats.falls} cascades, ${r.stats.caves} grottes, ${r.stats.flora} plantes et rochers, ${r.stats.fauna} créatures.`;
        }, 'btn primary'),
        action('🎲 Graine', () => { seed.value = String((Math.random() * 99999) | 0); })),
      stats,
      el(doc, 'p', { class: 'hint', text: 'Biomes : plaine, forêt, désert (sables mouvants), toundra (eau glacée, banquise), marais, montagne (grottes), plage, savane. Les rivières descendent des montagnes vers la mer en cascades.' })),
    el(doc, 'div', { class: 'section' },
      el(doc, 'h3', { text: 'Pinceaux (clic gauche ou doigt dans la vue)' }),
      el(doc, 'div', { class: 'btn-row tools' }, toolBtn(null, '⬚ Sélection'), ...Object.entries(BRUSHES).map(([id, b]) => toolBtn(id, b.label))),
      range('Rayon', 'radius', 0.5, 8, 0.5),
      range('Force', 'strength', 1, 6, 1),
      field('Matière (pinceau Matière)', select(SURF_NAMES, T.paintSurf, (v) => { T.paintSurf = v; })),
      field('Biome (pinceau Biome)', select(BIOME_NAMES, T.paintBiome, (v) => { T.paintBiome = v; })),
      field('Sol des grottes (y)', caveLevel),
      el(doc, 'label', { class: 'chk' }, populous, ' Contrainte Populous (pente max 1 unité)'),
      el(doc, 'div', { class: 'btn-row' },
        action('↶ Annuler', () => {
          const prev = T.undo.pop();
          if (!prev || !has() || prev.heights.length !== T.heights.length) return;
          Object.assign(T, prev);
          markAll();
          T.ctx.signals.emit('scene:changed', { terrain: true });
        }))),
    el(doc, 'div', { class: 'section' },
      el(doc, 'h3', { text: 'Eau' }),
      field('Niveau de la mer (y)', water),
      el(doc, 'p', { class: 'hint', text: 'Toute cellule sous ce niveau est sous la mer : on peut y nager, ou y naviguer en bateau.' })),
    el(doc, 'div', { class: 'section' },
      el(doc, 'h3', { text: 'Cartes simples' }),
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
          destroyChunks();
          T.heights = null;
          T.ctx.signals.emit('scene:changed', { terrain: true });
        })),
      el(doc, 'p', { class: 'hint', text: 'Le terrain est sauvegardé dans la scène (export JSON, autosave, parties). Il n’apparaît pas dans la hiérarchie.' })),
  );
}

/* ======================================================================== */
/* Jeu : grottes (découpe du toit), sables mouvants                          */
/* ======================================================================== */
function updatePlay(dt) {
  const { engine } = T.ctx;
  const pl = engine.findByTag('player');
  if (!pl || !has()) { engine.cutaway = null; T.cut = null; return; }
  const p = pl.position;
  const i = cellOf(p[0], p[2]);
  // Grotte : le toit se retire en douceur autour du joueur (rayon 0 → 7) et revient à la sortie.
  const under = inCave(i, p[1] + 0.2);
  if (under) T.cutY = (T.caveFloor[i] + T.caveGap[i]) * 0.5 - 0.02;
  T.cutR += ((under ? 7 : 0) - T.cutR) * Math.min(1, dt * 6);
  if (T.cutR > 0.15) {
    T.cut = { x: p[0], y: T.cutY, z: p[2], radius: T.cutR };
    engine.cutaway = T.cut;
  } else { T.cut = null; engine.cutaway = null; }
  if (under !== T.wasUnder) { T.wasUnder = under; T.ctx.signals.emit(under ? 'terrain:cave-enter' : 'terrain:cave-exit', { entity: pl }); }

  // Sable mouvant : enfoncé, lent, saut affaibli ; rester trop longtemps blesse.
  const b = pl.body;
  const qs = i >= 0 && T.surf[i] === SURF.SABLE_MOUVANT && !under && b && p[1] < T.heights[i] * 0.5 - 0.1;
  if (qs) {
    b.velocity[0] *= Math.exp(-dt * 9);
    b.velocity[2] *= Math.exp(-dt * 9);
    if (b.velocity[1] > 6.5) b.velocity[1] = 6.5;
    T.sandTime += dt;
    if (!T.inSand) {
      T.inSand = true;
      T.ctx.signals.emit('terrain:quicksand', { entity: pl });
      const inv = engine.services.get('inventory');
      if (inv) inv.banner('Sable mouvant ! Saute pour t’en sortir.', 3);
    }
    if (T.sandTime > 3.5) {
      T.sandTime = 0;
      const sk = engine.services.get('skills');
      if (sk) sk.damagePlayer(1, null, 'sand');
    }
  } else { T.inSand = false; T.sandTime = 0; }
}

/* ======================================================================== */
/* Plugin                                                                   */
/* ======================================================================== */
export default {
  id: 'terrain',
  name: 'Terrain du monde ouvert',
  version: '2.0.0',

  setup(ctx) {
    T = {
      ctx, heights: null, w: 32, d: 32, x0: -16, z0: -16, waterLevel: -0.25, chunks: [], cw: 0, cd: 0, dirty: new Set(),
      undo: [], hover: null, activeBrush: null, populous: true, maxStep: 2, genSeed: null,
      brush: { radius: 2, strength: 1 }, paintSurf: SURF.SABLE_MOUVANT, paintBiome: BIOME.FORET, caveLevel: 0,
      pending: null, pool: makePool(), poolHead: 0, cut: null, cutR: 0, cutY: 0, wasUnder: false, inSand: false, sandTime: 0,
      owner: { name: 'terrain', kind: 'block', tags: new Set(['terrain', 'climbable']), tiles: [TILE.STONE, TILE.STONE, TILE.STONE], hasTag(t) { return this.tags.has(t); } },
      edgeOwner: { name: 'bord du monde', kind: 'block', tags: new Set(['world-edge']), tiles: [0, 0, 0], hasTag(t) { return this.tags.has(t); } },
    };
    T.offProvider = ctx.physics.addProvider(provide);

    ctx.engine.services.set('terrain', {
      heightAt, cellOf, raycast,
      get exists() { return has(); },
      get size() { return has() ? { w: T.w, d: T.d, x0: T.x0, z0: T.z0 } : null; },
      /** Déforme aléatoirement un disque (séismes). */
      perturb(x, z, radius, amount, rnd = Math.random) {
        if (!has()) return 0;
        const touched = applyDisc(x, z, radius, (h) => h + Math.round((rnd() - 0.5) * 2 * amount));
        commit(touched);
        return touched.length;
      },
      /** Cratère d'impact : creuse un disque (profondeur en unités au centre, profil en cuvette) ; retourne les cellules touchées. */
      crater(x, z, radius, depth) {
        if (!has()) return 0;
        const d2 = Math.max(1, Math.round(depth * 2));
        const touched = applyDisc(x, z, radius, (h, f) => h - Math.max(f < 0.75 ? 1 : 0, Math.round(d2 * (1 - f * f))));
        commit(touched);
        return touched.length;
      },
      /** Matière de surface : 'sable' | 'terre' | 'pierre' | 'neige' (null hors carte). y : sol de grotte si sous un plafond. */
      materialAt(x, z, y) {
        const i = cellOf(x, z);
        if (i < 0) return null;
        if (inCave(i, y)) return 'pierre';
        return surfaceLook(T.heights[i], T.biome[i], T.surf[i], T.waterLevel)[3];
      },
      biomeAt(x, z) { const i = cellOf(x, z); return i < 0 ? null : BIOME_NAMES[T.biome[i]]; },
      /**
       * Région d'un biome : centre de la plus grande tache de cellules de ce biome, rayon équivalent, hauteur du sol
       * au centre ; null s'il n'existe pas. Relu des couches (scènes chargées, pinceau Biome compris), mis en cache
       * jusqu'à la prochaine modification du terrain.
       */
      biomeRegion(name) {
        const b = BIOME_NAMES.indexOf(name);
        if (!has() || b < 0) return null;
        T.regionCache = T.regionCache || new Map();
        if (T.regionCache.has(name)) return T.regionCache.get(name);
        const n = T.w * T.d, seen = new Uint8Array(n);
        let best = null;
        for (let i = 0; i < n; i++) {
          if (seen[i] || T.biome[i] !== b) continue;
          const comp = [i]; seen[i] = 1;
          for (let h = 0; h < comp.length; h++) {
            const k = comp[h], ci = k % T.w, cj = (k / T.w) | 0;
            for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
              const ni = ci + di, nj = cj + dj;
              if (ni < 0 || nj < 0 || ni >= T.w || nj >= T.d) continue;
              const q = nj * T.w + ni;
              if (!seen[q] && T.biome[q] === b) { seen[q] = 1; comp.push(q); }
            }
          }
          if (!best || comp.length > best.length) best = comp;
        }
        let res = null;
        if (best) {
          let sx = 0, sz = 0;
          for (const k of best) { const c = cellCenter(k); sx += c[0]; sz += c[1]; }
          const x = sx / best.length, z = sz / best.length;
          // Centre ramené sur une cellule du biome (une tache en croissant a son barycentre dehors).
          let bk = best[0], bd = Infinity;
          for (const k of best) { const c = cellCenter(k); const dd = (c[0] - x) ** 2 + (c[1] - z) ** 2; if (dd < bd) { bd = dd; bk = k; } }
          const c = cellCenter(bk);
          res = { x: c[0], z: c[1], y: T.heights[bk] * 0.5, radius: Math.sqrt(best.length / Math.PI), cells: best.length };
        }
        T.regionCache.set(name, res);
        return res;
      },
      surfaceAt(x, z) { const i = cellOf(x, z); return i < 0 ? null : SURF_NAMES[T.surf[i]]; },
      inCave(x, z, y) { return inCave(cellOf(x, z), y); },
      /**
       * Creuse (delta < 0) ou remblaie (delta > 0) une seule cellule, en demi-unités, sans contrainte de pente.
       * Sous un plafond de grotte (y), agit sur le sol de la grotte. Retourne { before, after, material } ou null.
       */
      adjustCell(x, z, delta, y) {
        if (!has()) return null;
        const i = cellOf(x, z);
        if (i < 0) return null;
        const dz = Math.round(delta);
        if (inCave(i, y)) {
          const before = T.caveFloor[i];
          const roof = before + T.caveGap[i];
          const after = Math.max(H_MIN, Math.min(roof - 2, before + dz));     // garder 1 unité de passage
          if (after === before) return null;
          T.caveFloor[i] = after;
          T.caveGap[i] = roof - after;
          markCell(i);
          T.ctx.signals.emit('terrain:edited', { cells: 1, dig: dz < 0, build: dz > 0 });
          return { before: before * 0.5, after: after * 0.5, material: 'pierre' };
        }
        const before = T.heights[i];
        const after = Math.max(H_MIN, Math.min(H_MAX, before + dz));
        if (after === before) return null;
        const material = surfaceLook(dz < 0 ? before : after, T.biome[i], T.surf[i], T.waterLevel)[3];
        T.heights[i] = after;
        if (dz < 0 && T.surf[i] === SURF.SABLE_MOUVANT) T.surf[i] = SURF.SABLE;  // creuser assèche le sable mouvant
        normalizeCell(i);
        markCell(i);
        T.ctx.signals.emit('terrain:edited', { cells: 1, dig: dz < 0, build: dz > 0 });
        return { before: before * 0.5, after: after * 0.5, material };
      },
      /** Génère un monde ouvert ({ size, seed, preserveScene, populate }) ; retourne { spawn, flora, fauna, stats }. */
      generate: (opts) => generate(opts),
      biomes: BIOME_NAMES,
    });
    ctx.engine.services.set('water', {
      levelAt(x, z) { return has() ? waterLevelOf(cellOf(x, z)) : null; },
      /** Eau glacée : toundra (y nager fait geler). */
      isFreezing(x, z) {
        const i = cellOf(x, z);
        return i >= 0 && waterLevelOf(i) !== null && T.liquid[i] === 0 && T.biome[i] === BIOME.TOUNDRA;
      },
      liquidAt(x, z) { const i = cellOf(x, z); return i < 0 || waterLevelOf(i) === null ? null : (T.liquid[i] === 1 ? 'slime' : 'eau'); },
      /** Freinage dans le liquide : 1 dans l'eau, davantage dans le slime. */
      viscosity(x, z) { const i = cellOf(x, z); return i >= 0 && T.liquid[i] === 1 ? 2.6 : 1; },
      /** Change le liquide d'un disque de cellules en 'eau' ou 'slime' ; retourne le nombre de cellules changées. */
      setLiquid(x, z, radius, kind) {
        if (!has()) return 0;
        const v = kind === 'slime' ? 1 : 0;
        const touched = forDisc(x, z, radius, (k) => { if (waterLevelOf(k) === null || T.liquid[k] === v) return false; T.liquid[k] = v; return true; });
        for (const k of touched) markCell(k);
        if (touched.length) T.ctx.signals.emit('water:liquid-changed', { x, z, kind, cells: touched.length });
        return touched.length;
      },
    });
    ctx.on('scene:serialize', ({ ext }) => { if (has()) ext.terrain = serializeData(); });
    ctx.on('scene:deserialize', ({ ext }) => { T.pending = ext.terrain || null; });
    ctx.on('scene:loaded', () => {
      if (T.pending) { setData(T.pending); buildTerrain(); } else { destroyChunks(); T.heights = null; }
      T.pending = null;
    });
    ctx.on('engine:update', ({ dt, mode }) => {
      flushChunks();
      if (mode === 'play') updatePlay(dt);
    });
    ctx.on('engine:mode', () => {
      T.cut = null; T.cutR = 0; T.wasUnder = false; T.inSand = false; T.sandTime = 0;
      ctx.engine.cutaway = null;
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
    destroyChunks();
    T.offProvider();
    ctx.engine.cutaway = null;
    ctx.engine.services.delete('terrain');
    ctx.engine.services.delete('water');
    T = null;
  },
};
