// worldgen.js — Génération procédurale du monde ouvert (pure, déterministe, testable hors navigateur).
//
// Modèle de données (une valeur par cellule de 1 × 1, index i = j·w + i) :
//   heights  Int8   hauteur du sol en demi-unités (sommet y = h × 0,5)
//   biome    Uint8  BIOME.*
//   surf     Uint8  matière de surface imposée (SURF.*, 0 = déduite du biome et de l'altitude)
//   water    Int8   surface d'un cours d'eau en demi-unités (WATER_NONE = aucun ; la mer est implicite sous seaLevel)
//   liquid   Uint8  0 = eau, 1 = slime
//   caveFloor Int8  sol d'une grotte en demi-unités (valide si caveGap > 0)
//   caveGap  Uint8  hauteur libre de la grotte en demi-unités (0 = roche pleine)
//
// Étapes : continent (fBm + chute vers les bords) → crêtes de montagne → pente bornée (Populous) → climat
// (température, humidité) → biomes → rivières (descente de plus forte pente, surface monotone, cascades) →
// marais → banquise → grottes (vers creusant les montagnes) → sables mouvants → région cybernétique → zone préservée
// → flore, faune. La jungle naît du climat (chaud et humide) ; la région cybernétique est un plateau métallique unique,
// posé loin du départ (peuple mécha, plugin mechapeople).

export const H_MIN = -12;
export const H_MAX = 40;
export const WATER_NONE = -128;
export const CHUNK = 16;

export const BIOME = Object.freeze({ PLAINE: 0, FORET: 1, DESERT: 2, TOUNDRA: 3, MARAIS: 4, MONTAGNE: 5, PLAGE: 6, SAVANE: 7, JUNGLE: 8, CYBER: 9 });
export const BIOME_NAMES = ['plaine', 'forêt', 'désert', 'toundra', 'marais', 'montagne', 'plage', 'savane', 'jungle', 'cybernétique'];
/** Élément des cristaux de pouvoir selon le biome (feu au chaud, glace au froid, foudre en terrain ouvert, terre en forêt). */
export const CRYSTAL_OF_BIOME = Object.freeze(['foudre', 'terre', 'feu', 'glace', 'foudre', 'glace', 'terre', 'feu', 'terre', 'foudre']);
/** Région cybernétique : rayon (cellules) selon la taille du monde, distance au départ en fraction du petit côté. */
export const CYBER_REGION = Object.freeze({ minRadius: 9, radiusFrac: 0.07, minDist: 0.22, maxDist: 0.42 });
export const SURF = Object.freeze({ AUTO: 0, HERBE: 1, SABLE: 2, PIERRE: 3, NEIGE: 4, GLACE: 5, SABLE_MOUVANT: 6, TERRE: 7, BOUE: 8 });
export const SURF_NAMES = ['auto', 'herbe', 'sable', 'pierre', 'neige', 'glace', 'sable mouvant', 'terre', 'boue'];

/* ------------------------------------------------------------------ Bruit */
function hash2(x, z, seed) {
  let h = (Math.imul(x, 374761393) + Math.imul(z, 668265263) + Math.imul(seed, 2246822519)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
export const cellHash = hash2;

/** Bruit de valeur 2D lissé, fBm à n octaves, ∈ [0,1]. */
export function fbm(x, z, seed, octaves = 4) {
  let amp = 0.5, freq = 1, sum = 0, norm = 0;
  for (let o = 0; o < octaves; o++) {
    const xf = x * freq, zf = z * freq;
    const xi = Math.floor(xf), zi = Math.floor(zf);
    const tx = xf - xi, tz = zf - zi;
    const sx = tx * tx * (3 - 2 * tx), sz = tz * tz * (3 - 2 * tz);
    const a = hash2(xi, zi, seed + o), b = hash2(xi + 1, zi, seed + o);
    const c = hash2(xi, zi + 1, seed + o), d = hash2(xi + 1, zi + 1, seed + o);
    const top = a + (b - a) * sx, bot = c + (d - c) * sx;
    sum += amp * (top + (bot - top) * sz);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

/** Générateur pseudo-aléatoire 32 bits (mulberry32). */
export function rng32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const clampH = (v) => Math.max(H_MIN, Math.min(H_MAX, Math.round(v)));

/** Relaxation de pente : aucun voisin 4-connexe ne diffère de plus de maxStep (file de propagation). */
export function enforceSlope(heights, w, d, seeds, maxStep, pinned = null) {
  const queue = Array.from(seeds);
  let head = 0;
  let guard = w * d * 16;
  while (head < queue.length && guard-- > 0) {
    const i = queue[head++];
    const x = i % w, z = (i / w) | 0;
    const hi = heights[i];
    const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, z > 0 ? i - w : -1, z < d - 1 ? i + w : -1];
    for (const j of nb) {
      if (j < 0 || (pinned && pinned.has(j))) continue;
      const hj = heights[j];
      if (hj > hi + maxStep) { heights[j] = hi + maxStep; queue.push(j); } else if (hj < hi - maxStep) { heights[j] = hi - maxStep; queue.push(j); }
    }
    if (head > 65536) { queue.splice(0, head); head = 0; }
  }
}

/* ------------------------------------------------------------------ Encodage compact (sauvegardes) */
function u8ToB64(u8) {
  let bin = '';
  for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(bin);
}
function b64ToU8(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** RLE octet : paires (répétitions 1..255, valeur). Les couches de terrain (biomes, grottes) se compressent ~20:1. */
export function rleEncode(u8) {
  const out = [];
  let i = 0;
  while (i < u8.length) {
    const v = u8[i];
    let n = 1;
    while (n < 255 && i + n < u8.length && u8[i + n] === v) n++;
    out.push(n, v);
    i += n;
  }
  return u8ToB64(Uint8Array.from(out));
}

export function rleDecode(b64, n) {
  const src = b64ToU8(b64);
  const out = new Uint8Array(n);
  let o = 0;
  for (let k = 0; k + 1 < src.length && o < n; k += 2) {
    const len = Math.min(src[k], n - o);
    out.fill(src[k + 1], o, o + len);
    o += len;
  }
  return out;
}

export const encodeRaw = (typed) => u8ToB64(new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength));
export function decodeRaw(b64, n) {
  const u8 = b64ToU8(b64);
  const out = new Uint8Array(n);
  out.set(u8.subarray(0, n));
  return out;
}

/** Couches vides d'une carte w×d. */
export function emptyLayers(w, d) {
  const n = w * d;
  const water = new Int8Array(n);
  water.fill(WATER_NONE);
  return {
    heights: new Int8Array(n), biome: new Uint8Array(n), surf: new Uint8Array(n), water,
    liquid: new Uint8Array(n), caveFloor: new Int8Array(n), caveGap: new Uint8Array(n),
  };
}

/* ------------------------------------------------------------------ Génération */
const FLORA = {
  [BIOME.PLAINE]: [['arbre', 0.010], ['buisson', 0.010], ['rocher', 0.004]],
  [BIOME.FORET]: [['arbre', 0.075], ['buisson', 0.012], ['champignon', 0.004]],
  [BIOME.DESERT]: [['cactus', 0.012], ['rocher', 0.004]],
  [BIOME.TOUNDRA]: [['sapin', 0.030], ['rocher', 0.004]],
  [BIOME.MARAIS]: [['roseaux', 0.050], ['arbre', 0.010]],
  [BIOME.MONTAGNE]: [['rocher', 0.016], ['filon', 0.008]],
  [BIOME.PLAGE]: [['palmier', 0.012]],
  [BIOME.SAVANE]: [['arbre', 0.006], ['buisson', 0.006]],
  // Jungle : arbres serrés (3 à 6 m) pour passer de branche en branche, buissons et champignons au sol.
  [BIOME.JUNGLE]: [['arbre_jungle', 0.085], ['buisson', 0.02], ['champignon', 0.006]],
  [BIOME.CYBER]: [['ferraille', 0.05], ['borne', 0.01]],
};

/** Faune par biome : espèce, densité par cellule. La grotte et l'eau ont leurs propres habitants. */
export const FAUNA = {
  [BIOME.PLAINE]: [['slime', 0.0016]],
  [BIOME.FORET]: [['loup', 0.0016], ['slime', 0.0008]],
  [BIOME.DESERT]: [['scorpion', 0.0020]],
  [BIOME.TOUNDRA]: [['yeti', 0.0012]],
  [BIOME.MARAIS]: [['crapaud', 0.0030]],
  [BIOME.MONTAGNE]: [['golem', 0.0008]],
  [BIOME.PLAGE]: [['crabe', 0.0040]],
  [BIOME.SAVANE]: [['scorpion', 0.0006], ['loup', 0.0006]],
  [BIOME.JUNGLE]: [['tigre', 0.0022]],
  [BIOME.CYBER]: [],
};

/**
 * Génère un monde complet.
 * @param {object} o
 * @param {number} o.w, o.d      dimensions (cellules)
 * @param {number} o.x0, o.z0    coin monde de la cellule (0, 0)
 * @param {number} o.seed
 * @param {number} [o.seaLevel=-0.25]  surface de la mer (y)
 * @param {{x0:number,z0:number,w:number,d:number,heights:Int8Array}} [o.preserve]  zone conservée telle quelle (scène existante)
 * @param {number} [o.maxFlora=1000], [o.maxFauna=140]
 * @returns {{ layers, spawn:[number,number], flora:{kind,x,z,y}[], fauna:{species,x,z,y}[], stats }}
 */
export function generateWorld(o) {
  const w = o.w | 0, d = o.d | 0, n = w * d;
  const seed = (o.seed | 0) || 1;
  const sea = Number.isFinite(o.seaLevel) ? o.seaLevel : -0.25;
  const seaH = Math.floor(sea * 2);                    // plus haute demi-unité immergée
  const L = emptyLayers(w, d);
  const { heights: H, biome: B, surf: S, water: W, caveFloor: CF, caveGap: CG } = L;
  const rnd = rng32(seed * 2654435761);
  const cx = o.x0 + w / 2, cz = o.z0 + d / 2;
  const wx = (i) => o.x0 + (i % w) + 0.5, wz = (i) => o.z0 + Math.floor(i / w) + 0.5;

  // Zone préservée (+ anneau de raccord de 6 cellules).
  const P = o.preserve || null;
  const RING = 6;
  const preserved = new Uint8Array(n);   // 2 = intérieur, 1 = anneau
  const presH = new Float32Array(n);
  if (P) {
    for (let i = 0; i < n; i++) {
      const x = wx(i), z = wz(i);
      const pi = Math.floor(x - P.x0), pj = Math.floor(z - P.z0);
      const inside = pi >= 0 && pj >= 0 && pi < P.w && pj < P.d;
      if (inside) { preserved[i] = 2; presH[i] = P.heights[pj * P.w + pi]; continue; }
      const dx = Math.max(P.x0 - x, 0, x - (P.x0 + P.w)), dz = Math.max(P.z0 - z, 0, z - (P.z0 + P.d));
      if (Math.max(dx, dz) <= RING) preserved[i] = 1;
    }
  }

  // 1. Continent et montagnes.
  const scale = 1 / Math.max(40, Math.min(w, d) * 0.32);
  for (let i = 0; i < n; i++) {
    const x = wx(i), z = wz(i);
    const nx = (x - cx) / (w / 2), nz = (z - cz) / (d / 2);
    const edge = Math.max(Math.abs(nx), Math.abs(nz)) * 0.55 + Math.hypot(nx, nz) * 0.45;
    let e = fbm(x * scale, z * scale, seed, 5);
    e -= Math.pow(Math.max(0, edge - 0.55), 1.6) * 1.9;              // mer sur le pourtour
    let units = (e - 0.37) * 13;                                        // plaines ≈ 0..2, fonds marins négatifs
    if (units > 0) units = Math.min(units, 2.4) * 0.75 + Math.max(0, units - 2.4) * 0.3; // plaines plus plates
    const ridge = smooth(0.6, 0.76, (fbm(x * scale * 0.7 + 91, z * scale * 0.7 - 37, seed + 7, 3) - 0.5) * 1.8 + 0.5);
    if (ridge > 0 && units > 0.4) {
      const r = 1 - Math.abs(fbm(x * scale * 2.6, z * scale * 2.6, seed + 13, 4) * 2 - 1); // crêtes
      units += ridge * (3 + r * r * 14);
    }
    H[i] = clampH(units * 2);
  }

  // Raccord à la zone préservée : plateau au niveau du bord, puis la zone elle-même.
  if (P) {
    let rim = 0, cnt = 0;
    for (let i = 0; i < n; i++) if (preserved[i] === 2) {
      const pi = Math.floor(wx(i) - P.x0), pj = Math.floor(wz(i) - P.z0);
      if (pi === 0 || pj === 0 || pi === P.w - 1 || pj === P.d - 1) { rim += presH[i]; cnt++; }
    }
    rim = cnt ? Math.max(0, rim / cnt) : 0;
    for (let i = 0; i < n; i++) {
      if (preserved[i] === 2) H[i] = presH[i];
      else if (preserved[i] === 1) {
        const x = wx(i), z = wz(i);
        const dist = Math.max(Math.max(P.x0 - x, 0, x - (P.x0 + P.w)), Math.max(P.z0 - z, 0, z - (P.z0 + P.d)));
        const k = smooth(0, RING, dist);
        H[i] = clampH(rim * (1 - k) + Math.max(H[i], 0) * k);
      }
    }
  }

  // 2. Pente bornée (2 unités) hors zone préservée : relief praticable à l'escalade.
  const pinned = new Set();
  for (let i = 0; i < n; i++) if (preserved[i] === 2) pinned.add(i);
  const all = [];
  for (let i = 0; i < n; i++) all.push(i);
  enforceSlope(H, w, d, all, 4, pinned);

  // 3. Climat et biomes.
  const temp = new Float32Array(n), moist = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = wx(i), z = wz(i);
    // Bruits recentrés et étirés (un fBm de valeur reste proche de 0,5) : toutes les classes de climat existent.
    temp[i] = (fbm(x / 80 + 300, z / 80, seed + 101, 3) - 0.5) * 2.6 + 0.5 - Math.max(0, H[i] * 0.5) * 0.02 + (z - cz) / d * 0.2;
    moist[i] = (fbm(x / 60 - 200, z / 60 + 50, seed + 202, 3) - 0.5) * 2.6 + 0.5;
  }
  for (let i = 0; i < n; i++) {
    const top = H[i] * 0.5, t = temp[i], m = moist[i];
    let b;
    if (preserved[i]) b = BIOME.PLAINE;
    else if (top >= 3) b = BIOME.MONTAGNE;
    else if (t < 0.3) b = BIOME.TOUNDRA;
    else if (top < sea + 0.75) b = BIOME.PLAGE;                     // rivage et fonds marins (sable)
    else if (t > 0.6 && m < 0.46) b = BIOME.DESERT;
    else if (t > 0.56 && m > 0.56 && top < 2.6) b = BIOME.JUNGLE;   // chaud et humide
    else if (m > 0.6 && top < 1.6) b = BIOME.MARAIS;
    else if (m > 0.5) b = BIOME.FORET;
    else if (t > 0.56) b = BIOME.SAVANE;
    else b = BIOME.PLAINE;
    B[i] = b;
  }
  // Climat trop sec ou trop froid pour une jungle : les 3 % de terres basses les plus chaudes et humides en deviennent une.
  {
    let jungle = 0;
    const score = [];
    for (let i = 0; i < n; i++) {
      if (B[i] === BIOME.JUNGLE) jungle++;
      else if ((B[i] === BIOME.FORET || B[i] === BIOME.SAVANE || B[i] === BIOME.PLAINE || B[i] === BIOME.MARAIS) && !preserved[i] && H[i] * 0.5 < 2.6) score.push(temp[i] + moist[i]);
    }
    if (jungle < n * 0.02 && score.length > 100) {
      score.sort((a, b) => b - a);
      const cut = score[Math.floor(n * 0.03)] ?? score[score.length - 1];
      for (let i = 0; i < n; i++) {
        if ((B[i] === BIOME.FORET || B[i] === BIOME.SAVANE || B[i] === BIOME.PLAINE || B[i] === BIOME.MARAIS) && !preserved[i] && H[i] * 0.5 < 2.6 && temp[i] + moist[i] >= cut) B[i] = BIOME.JUNGLE;
      }
    }
  }

  const idx = (i, j) => (i < 0 || j < 0 || i >= w || j >= d ? -1 : j * w + i);
  const neighbours = (k) => { const i = k % w, j = (k / w) | 0; return [idx(i - 1, j), idx(i + 1, j), idx(i, j - 1), idx(i, j + 1)]; };

  // 4. Rivières : sources en montagne, descente de plus forte pente avec creusement des cuvettes.
  const sources = [];
  for (let i = 0; i < n; i++) if (!preserved[i] && H[i] >= 5 && H[i] <= 24 && rnd() < 0.02) sources.push(i);
  const riverCount = Math.max(2, Math.round(n / 2600));
  sources.sort(() => rnd() - 0.5);
  let rivers = 0, falls = 0;
  for (const src of sources) {
    if (rivers >= riverCount) break;
    const path = [src];
    const seen = new Set(path);
    let cur = src;
    let reached = false;
    for (let step = 0; step < w + d; step++) {
      let best = -1, bh = Infinity;
      for (const j of neighbours(cur)) {
        if (j < 0 || seen.has(j) || preserved[j] === 2) continue;
        const hj = H[j] + hash2(j, step, seed) * 0.6;          // départage aléatoire des égalités
        if (hj < bh) { bh = hj; best = j; }
      }
      if (best < 0) break;
      if (H[best] > H[cur]) H[best] = H[cur];                   // perce la cuvette
      path.push(best);
      seen.add(best);
      cur = best;
      if (H[cur] <= seaH || W[cur] !== WATER_NONE) { reached = true; break; }
    }
    if (!reached || path.length < 12) continue;
    rivers++;
    // Surface monotone : l'eau ne remonte jamais ; lit à 1 unité sous la surface.
    let surf = H[path[0]] - 1;
    for (let k = 0; k < path.length; k++) {
      const c = path[k];
      if (H[c] <= seaH) break;
      surf = Math.min(surf, H[c] - 1);
      const prev = k > 0 ? W[path[k - 1]] : surf;
      if (k > 0 && prev - surf >= 2) falls++;
      W[c] = Math.max(seaH + 1, surf);
      H[c] = Math.min(H[c], W[c] - 2);
      CF[c] = 0; CG[c] = 0;
      // Élargissement en aval.
      if (k > path.length * 0.45) {
        const side = neighbours(c)[(k >> 3) % 4];
        if (side >= 0 && !preserved[side] && W[side] === WATER_NONE && H[side] > seaH && H[side] <= W[c] + 2) {
          W[side] = W[c];
          H[side] = Math.min(H[side], W[c] - 2);
        }
      }
    }
  }

  // 5. Mares du marais (eau peu profonde).
  for (let i = 0; i < n; i++) {
    if (B[i] !== BIOME.MARAIS || preserved[i] || W[i] !== WATER_NONE) continue;
    if (fbm(wx(i) / 6, wz(i) / 6, seed + 303, 2) > 0.58) { W[i] = H[i]; H[i] = H[i] - 1; S[i] = SURF.BOUE; }
  }

  // 6. Banquise : fonds peu profonds de la toundra gelés en surface (praticables).
  for (let i = 0; i < n; i++) {
    if (preserved[i] || temp[i] >= 0.3) continue;
    if (H[i] <= seaH && H[i] >= seaH - 3) { H[i] = seaH + 1; S[i] = SURF.GLACE; B[i] = BIOME.TOUNDRA; }
  }

  // 7. Grottes : un « ver » part du pied d'une montagne et creuse vers l'intérieur à hauteur constante.
  const GAP = 4;           // 2 unités de vide
  const ROOF = 2;          // au moins 1 unité de roche au-dessus
  const caveCells = [];
  const entrances = [];
  for (let i = 0; i < n; i++) {
    if (preserved[i] || B[i] !== BIOME.MONTAGNE) continue;
    for (const j of neighbours(i)) {
      if (j >= 0 && B[j] !== BIOME.MONTAGNE && !preserved[j] && W[j] === WATER_NONE && H[j] > seaH + 1 && H[i] - H[j] >= 2) {
        entrances.push([i, j]);
        break;
      }
    }
  }
  entrances.sort(() => rnd() - 0.5);
  const caveCount = Math.max(1, Math.round(n / 5000));
  let caves = 0;
  for (const [start, outside] of entrances) {
    if (caves >= caveCount) break;
    const floor = H[outside];
    let i = start % w, j = (start / w) | 0;
    let dir = Math.atan2(j - Math.floor(outside / w), i - (outside % w));
    const len = 18 + Math.floor(rnd() * 26);
    const dug = [];
    for (let s = 0; s < len; s++) {
      const k = idx(i, j);
      if (k < 0 || preserved[k] || W[k] !== WATER_NONE) break;
      if (H[k] < floor + GAP + ROOF) { if (s > 3) break; else { H[k] = floor; dug.push(k); } } // seuil d'entrée ouvert (tranchée)
      else { CF[k] = floor; CG[k] = GAP; dug.push(k); }
      dir += (rnd() - 0.5) * 0.9;
      const ni = i + Math.round(Math.cos(dir)), nj = j + Math.round(Math.sin(dir));
      if (ni === i && nj === j) { i += Math.sign(Math.cos(dir)) || 1; } else { i = ni; j = nj; }
    }
    if (dug.length < 8) {
      for (const k of dug) { CG[k] = 0; CF[k] = 0; }
      continue;
    }
    // Salle finale (rayon 2) là où la roche le permet.
    const last = dug[dug.length - 1];
    const li = last % w, lj = (last / w) | 0;
    for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
      const k = idx(li + di, lj + dj);
      if (k >= 0 && di * di + dj * dj <= 5 && !preserved[k] && W[k] === WATER_NONE && H[k] >= floor + GAP + ROOF) { CF[k] = floor; CG[k] = GAP + 1; dug.push(k); }
    }
    for (const k of dug) if (CG[k] > 0) caveCells.push(k);
    caves++;
  }

  // 8. Sables mouvants : plaques du désert.
  for (let i = 0; i < n; i++) {
    if (B[i] !== BIOME.DESERT || preserved[i] || W[i] !== WATER_NONE) continue;
    if (fbm(wx(i) / 9 + 17, wz(i) / 9, seed + 404, 2) > 0.64) S[i] = SURF.SABLE_MOUVANT;
  }

  // 8 bis. Pas de jungle minuscule : une poche de moins de 30 cellules redevient forêt (on ne s'y balance pas).
  {
    const seen = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      if (seen[i] || B[i] !== BIOME.JUNGLE) continue;
      const comp = [i]; seen[i] = 1;
      for (let h = 0; h < comp.length; h++) for (const j of neighbours(comp[h])) if (j >= 0 && !seen[j] && B[j] === BIOME.JUNGLE) { seen[j] = 1; comp.push(j); }
      if (comp.length < 30) for (const k of comp) B[k] = BIOME.FORET;
    }
  }

  // 9. Point de départ : centre de la zone préservée, sinon plaine sèche la plus proche du centre.
  let spawn = [cx, cz];
  if (P) spawn = [P.x0 + P.w / 2, P.z0 + P.d / 2 + 6];
  else {
    let best = Infinity;
    for (let i = 0; i < n; i++) {
      if (H[i] <= seaH + 1 || W[i] !== WATER_NONE || B[i] === BIOME.MONTAGNE || S[i] === SURF.SABLE_MOUVANT) continue;
      const dd = Math.hypot(wx(i) - cx, wz(i) - cz);
      if (dd < best) { best = dd; spawn = [wx(i), wz(i)]; }
    }
  }

  // 9 bis. Région cybernétique : plateau sec et plat, sans rivière ni grotte, loin du départ (une seule par monde).
  // Essais de plus en plus tolérants (rayon, distance, part de terre) pour qu'elle existe dans presque tous les mondes.
  const regions = {};
  {
    const side = Math.min(w, d);
    const R0 = Math.max(CYBER_REGION.minRadius, Math.round(side * CYBER_REGION.radiusFrac));
    const tries = [
      { R: R0, minD: CYBER_REGION.minDist, maxD: CYBER_REGION.maxDist, land: 0.85, sample: 0.08 },
      { R: R0, minD: 0.12, maxD: 0.5, land: 0.75, sample: 0.2 },
      { R: CYBER_REGION.minRadius, minD: 0.1, maxD: 0.6, land: 0.6, sample: 0.5 },
    ];
    for (const tr of tries) {
      if (regions.cyber) break;
      const R = tr.R;
      const cands = [];
      for (let i = 0; i < n; i++) {
        const x = wx(i), z = wz(i);
        const dd = Math.hypot(x - spawn[0], z - spawn[1]);
        if (dd < side * tr.minD || dd > side * tr.maxD) continue;
        const ci = i % w, cj = (i / w) | 0;
        if (ci < R + 3 || cj < R + 3 || ci >= w - R - 3 || cj >= d - R - 3) continue;
        if (preserved[i] || B[i] === BIOME.MONTAGNE || W[i] !== WATER_NONE || H[i] <= seaH + 1 || H[i] > 6) continue;
        if (hash2(i, 515, seed) > tr.sample) continue;              // échantillon (coût borné)
        cands.push(i);
      }
      cands.sort((a, b) => hash2(a, 516, seed) - hash2(b, 516, seed));
      for (const c of cands) {
        const ci = c % w, cj = (c / w) | 0;
        let ok = true, land = 0, sum = 0;
        for (let dj = -R - 2; dj <= R + 2 && ok; dj++) for (let di = -R - 2; di <= R + 2; di++) {
          if (di * di + dj * dj > (R + 2) * (R + 2)) continue;
          const k = idx(ci + di, cj + dj);
          if (k < 0 || preserved[k] || W[k] !== WATER_NONE || S[k] === SURF.SABLE_MOUVANT) { ok = false; break; }
          if (H[k] > seaH + 1) { land++; sum += H[k]; }
        }
        if (!ok || land < Math.PI * (R + 2) * (R + 2) * tr.land) continue;
        const base = Math.max(seaH + 2, Math.min(6, Math.round(sum / land)));
        const pinnedCyber = new Set();
        for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) {
          if (di * di + dj * dj > R * R) continue;
          const k = idx(ci + di, cj + dj);
          H[k] = base; B[k] = BIOME.CYBER; S[k] = SURF.AUTO; CG[k] = 0; CF[k] = 0;
          pinnedCyber.add(k);
        }
        enforceSlope(H, w, d, [...pinnedCyber], 4, pinnedCyber);
        regions.cyber = { x: wx(c), z: wz(c), y: base * 0.5, radius: R };
        break;
      }
    }
  }

  // 10. Flore et faune.
  const flora = [], fauna = [];
  const maxFlora = o.maxFlora ?? 1000, maxFauna = o.maxFauna ?? 140;
  const nearSpawn = (x, z) => Math.hypot(x - spawn[0], z - spawn[1]) < 5;
  // Cœur de la région cybernétique laissé libre (usine du peuple mécha).
  const nearCyberCore = (x, z) => !!regions.cyber && Math.hypot(x - regions.cyber.x, z - regions.cyber.z) < 4.5;
  const dry = (i) => W[i] === WATER_NONE && H[i] > seaH && S[i] !== SURF.SABLE_MOUVANT && S[i] !== SURF.GLACE;
  for (let i = 0; i < n && flora.length < maxFlora; i++) {
    if (preserved[i] || !dry(i) || CG[i] > 0) continue;
    const x = wx(i), z = wz(i);
    if (nearSpawn(x, z) || nearCyberCore(x, z)) continue;
    const table = FLORA[B[i]];
    let r = hash2(i, 77, seed);
    // Rares cristaux de pouvoir en surface (le gros des cristaux est dans les grottes).
    if (hash2(i, 313, seed) < 0.0016) { flora.push({ kind: `cristal_${CRYSTAL_OF_BIOME[B[i]]}`, x, z, y: H[i] * 0.5 }); continue; }
    for (const [kind, p] of table) { if (r < p) { flora.push({ kind, x: x + (hash2(i, 5, seed) - 0.5) * 0.5, z: z + (hash2(i, 6, seed) - 0.5) * 0.5, y: H[i] * 0.5 }); break; } r -= p; }
  }
  for (const k of caveCells) {
    if (flora.length >= maxFlora) break;
    const r = hash2(k, 91, seed);
    if (r < 0.12) flora.push({ kind: 'champignon', x: wx(k), z: wz(k), y: CF[k] * 0.5 });
    else if (r < 0.2) flora.push({ kind: 'filon', x: wx(k), z: wz(k), y: CF[k] * 0.5 });
    else if (r < 0.27) flora.push({ kind: `cristal_${CRYSTAL_OF_BIOME[B[k]]}`, x: wx(k), z: wz(k), y: CF[k] * 0.5 });
  }
  for (let i = 0; i < n && fauna.length < maxFauna; i++) {
    if (preserved[i]) continue;
    const x = wx(i), z = wz(i);
    if (nearSpawn(x, z) || Math.hypot(x - spawn[0], z - spawn[1]) < 10) continue;
    const r = hash2(i, 131, seed);
    if (CG[i] > 0) { if (r < 0.03) fauna.push({ species: 'chauve_souris', x, z, y: CF[i] * 0.5 + 0.6 }); continue; }
    const wl = W[i] !== WATER_NONE ? W[i] : (H[i] <= seaH ? seaH + 1 : null);
    if (wl !== null) {
      if (H[i] >= seaH - 6 && r < (W[i] !== WATER_NONE ? 0.012 : 0.0035)) fauna.push({ species: 'blob', x, z, y: wl * 0.5 - 0.2 });
      continue;
    }
    if (!dry(i)) continue;
    let rr = r;
    for (const [species, p] of FAUNA[B[i]]) { if (rr < p) { fauna.push({ species, x, z, y: H[i] * 0.5 }); break; } rr -= p; }
  }

  let jungle = 0;
  for (let i = 0; i < n; i++) if (B[i] === BIOME.JUNGLE) jungle++;
  return { layers: L, spawn, flora, fauna, regions, stats: { rivers, falls, caves, jungle, cyber: regions.cyber ? 1 : 0, flora: flora.length, fauna: fauna.length } };
}
