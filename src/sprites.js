// sprites.js — Génération procédurale déterministe des atlas pixel art.
// Le raster est fait dans un PixelBuffer RGBA pur (testable hors DOM), puis copié
// dans un <canvas> 2D qui sert de source à la texture WebGL2 NEAREST.

import { mulberry32 } from './math.js';

export const CELL = 16;

export class PixelBuffer {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.data = new Uint8ClampedArray(width * height * 4);
  }
  inBounds(x, y) { return x >= 0 && y >= 0 && x < this.width && y < this.height; }
  set(x, y, rgb, a = 255) {
    x |= 0; y |= 0;
    if (!this.inBounds(x, y)) return;
    const i = (y * this.width + x) * 4;
    this.data[i] = (rgb >> 16) & 255;
    this.data[i + 1] = (rgb >> 8) & 255;
    this.data[i + 2] = rgb & 255;
    this.data[i + 3] = a;
  }
  setRGBA(x, y, r, g, b, a) {
    if (!this.inBounds(x, y)) return;
    const i = (y * this.width + x) * 4;
    this.data[i] = r; this.data[i + 1] = g; this.data[i + 2] = b; this.data[i + 3] = a;
  }
  get(x, y) {
    if (!this.inBounds(x, y)) return 0;
    const i = (y * this.width + x) * 4;
    return (this.data[i] << 16) | (this.data[i + 1] << 8) | this.data[i + 2];
  }
  alpha(x, y) { return this.inBounds(x, y) ? this.data[(y * this.width + x) * 4 + 3] : 0; }
  clear() { this.data.fill(0); return this; }
  fill(rgb) { return this.rect(0, 0, this.width, this.height, rgb); }
  rect(x, y, w, h, rgb) {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.set(i, j, rgb);
    return this;
  }
  hline(x0, x1, y, rgb) { for (let x = x0; x <= x1; x++) this.set(x, y, rgb); return this; }
  vline(x, y0, y1, rgb) { for (let y = y0; y <= y1; y++) this.set(x, y, rgb); return this; }
  /** Ellipse pleine échantillonnée au centre des pixels. */
  ellipse(cx, cy, rx, ry, rgb) {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const dx = (x + 0.5 - cx) / rx, dy = (y + 0.5 - cy) / ry;
        if (dx * dx + dy * dy <= 1) this.set(x, y, rgb);
      }
    }
    return this;
  }
  /** Contour 4-connexe automatique autour des pixels opaques. */
  outline(rgb) {
    const w = this.width, h = this.height;
    const mask = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) mask[y * w + x] = this.alpha(x, y) > 0 ? 1 : 0;
    const at = (x, y) => (x >= 0 && y >= 0 && x < w && y < h ? mask[y * w + x] : 0);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (mask[y * w + x]) continue;
        if (at(x - 1, y) || at(x + 1, y) || at(x, y - 1) || at(x, y + 1)) this.set(x, y, rgb);
      }
    }
    return this;
  }
  /** Copie brute d'un buffer source à (dx, dy) — le source doit tenir dans la destination. */
  blit(src, dx, dy) {
    for (let y = 0; y < src.height; y++) {
      const so = y * src.width * 4;
      const doff = ((dy + y) * this.width + dx) * 4;
      this.data.set(src.data.subarray(so, so + src.width * 4), doff);
    }
    return this;
  }
  region(x, y, w, h) {
    const out = new Uint8ClampedArray(w * h * 4);
    for (let j = 0; j < h; j++) {
      const s = ((y + j) * this.width + x) * 4;
      out.set(this.data.subarray(s, s + w * 4), j * w * 4);
    }
    return out;
  }
  writeRegion(x, y, w, h, rgba) {
    for (let j = 0; j < h; j++) {
      this.data.set(rgba.subarray(j * w * 4, (j + 1) * w * 4), ((y + j) * this.width + x) * 4);
    }
  }
}

/* ======================================================================== */
/* Personnages et objets (16×16, orientés vers la droite ; flipX côté GPU)   */
/* ======================================================================== */
const OUTLINE = 0x120c18;

function drawHero({ bob = 0, phase = -1, jump = false }) {
  const p = new PixelBuffer(CELL, CELL);
  const SKIN = 0xf2c59c, HAIR = 0x6b3b1f, TUNIC = 0x2f6fb5, TUNIC_D = 0x23508a;
  const BELT = 0x5a3a1a, PANTS = 0x3a3046, BOOT = 0x2a1d14, EYE = 0x14101c, CAPE = 0xb8402f;
  const b = bob;
  // jambes : phase -1 idle, 0..3 cycle de marche
  const legs = jump
    ? [[6, 12, 13], [9, 11, 12]]
    : phase === 0 ? [[5, 12, 14], [10, 12, 14]]
      : phase === 2 ? [[10, 12, 14], [5, 12, 14]]
        : [[6, 12, 14], [9, 12, 14]];
  for (const [x, y0, y1] of legs) {
    p.vline(x, y0, y1, PANTS);
    p.vline(x + 1, y0, y1, PANTS);
    p.set(x, y1 + 1, BOOT); p.set(x + 1, y1 + 1, BOOT);
  }
  p.rect(4, 8 + b, 1, 5, CAPE);                // cape
  p.rect(5, 8 + b, 6, 4, TUNIC);               // torse
  p.vline(5, 8 + b, 11 + b, TUNIC_D);
  p.hline(5, 10, 11 + b, BELT);
  const armY = phase === 0 ? 8 : phase === 2 ? 10 : 9;
  p.vline(11, armY + b, armY + 2 + b, TUNIC);  // bras avant
  p.set(11, armY + 3 + b, SKIN);
  p.rect(5, 3 + b, 6, 5, SKIN);                // tête
  p.rect(5, 2 + b, 6, 2, HAIR);
  p.rect(4, 3 + b, 2, 3, HAIR);
  p.set(10, 3 + b, HAIR);
  p.set(9, 5 + b, EYE);
  p.set(10, 7 + b, 0xd9a07a);                  // menton ombré
  return p.outline(OUTLINE);
}

function drawElder(bob) {
  const p = new PixelBuffer(CELL, CELL);
  const ROBE = 0x6a3f8f, ROBE_D = 0x4b2b66, SKIN = 0xe8b890, BEARD = 0xe9e6dc, HAT = 0x3c2a5c;
  const STAFF = 0x8a5a2b, GEM = 0x55e0e6, EYE = 0x14101c;
  const b = bob;
  p.vline(12, 2, 15, STAFF);
  p.set(12, 1, GEM); p.set(11, 2, GEM); p.set(13, 2, GEM);
  for (let y = 8; y <= 15; y++) {                // robe évasée
    const half = 2 + ((y - 8) >> 1);
    p.hline(8 - half, 7 + half, y + (y < 15 ? b : 0), ROBE);
    p.set(8 - half, y + (y < 15 ? b : 0), ROBE_D);
  }
  p.rect(5, 4 + b, 6, 4, SKIN);
  p.set(9, 5 + b, EYE);
  p.rect(6, 7 + b, 5, 3, BEARD);
  p.set(8, 10 + b, BEARD); p.set(9, 10 + b, BEARD);
  for (let y = 0; y <= 3; y++) p.hline(7 - y, 8 + y, y + b, HAT); // chapeau pointu
  p.hline(3, 12, 4 + b, HAT);
  p.vline(11, 9 + b, 11 + b, SKIN);              // main sur le bâton
  return p.outline(OUTLINE);
}

function drawSlime(squash) {
  const p = new PixelBuffer(CELL, CELL);
  const G = 0x4fbf5a, GD = 0x2f8a3c, GL = 0xb6f5a0, EYE = 0x102010;
  const rx = squash ? 6.8 : 5.6, ry = squash ? 3.2 : 4.4, cy = squash ? 12.8 : 11.6;
  p.ellipse(8, cy, rx, ry, G);
  for (let x = 0; x < CELL; x++) {               // ombre interne sur la rangée basse
    for (let y = CELL - 1; y >= 0; y--) {
      if (p.alpha(x, y)) { p.set(x, y, GD); break; }
    }
  }
  const top = Math.round(cy - ry) + 1;
  p.set(5, top + 1, GL); p.set(6, top, GL); p.set(5, top + 2, GL);
  p.set(6, Math.round(cy), EYE); p.set(10, Math.round(cy), EYE);
  return p.outline(OUTLINE);
}

function drawTree(rng) {
  const p = new PixelBuffer(CELL, CELL);
  const TRUNK = 0x6b4423, TRUNK_D = 0x4a2e17, L1 = 0x2f7a35, L2 = 0x46a046, L3 = 0x7cc865;
  p.rect(7, 10, 3, 6, TRUNK);
  p.vline(7, 10, 15, TRUNK_D);
  p.ellipse(8, 6, 6.6, 5.6, L1);
  for (let y = 0; y < 12; y++) {
    for (let x = 0; x < CELL; x++) {
      if (!p.alpha(x, y) || p.get(x, y) !== L1) continue;
      const lit = (x - 8) * -0.6 + (y - 6) * -0.8; // lumière haut-gauche
      if (lit > 1.5 && rng() < 0.85) p.set(x, y, L2);
      if (lit > 4 && rng() < 0.6) p.set(x, y, L3);
    }
  }
  return p.outline(OUTLINE);
}

function drawBush(rng) {
  const p = new PixelBuffer(CELL, CELL);
  p.ellipse(8, 12, 6, 3.6, 0x2f7a35);
  for (let y = 8; y < 16; y++) {
    for (let x = 0; x < CELL; x++) if (p.alpha(x, y) && y < 12 && rng() < 0.5) p.set(x, y, 0x46a046);
  }
  p.set(5, 10, 0xe04f5f); p.set(10, 11, 0xe04f5f); p.set(8, 9, 0xf2d04e);
  return p.outline(OUTLINE);
}

function drawCoin(rx) {
  const p = new PixelBuffer(CELL, CELL);
  const GOLD = 0xf2c14e, EDGE = 0xb07d1e, SHINE = 0xfff3b0;
  if (rx <= 1) {
    p.rect(7, 4, 2, 8, EDGE);
    p.vline(7, 5, 10, GOLD);
  } else {
    p.ellipse(8, 8, rx, 4.5, EDGE);
    p.ellipse(8, 8, rx - 1, 3.5, GOLD);
    p.set(7, 6, SHINE); p.set(7, 7, SHINE);
  }
  return p.outline(OUTLINE);
}

function drawHeroSwim(stroke) {
  const p = new PixelBuffer(CELL, CELL);
  const SKIN = 0xf2c59c, HAIR = 0x6b3b1f, TUNIC = 0x2f6fb5, EYE = 0x14101c, FOAM = 0xcfe8ff;
  // Seuls tête et épaules émergent ; les bras alternent la brasse.
  p.rect(5, 6, 6, 5, SKIN);
  p.rect(5, 5, 6, 2, HAIR);
  p.rect(4, 6, 2, 3, HAIR);
  p.set(9, 8, EYE);
  p.rect(4, 11, 8, 2, TUNIC);
  if (stroke) { p.rect(12, 9, 2, 2, SKIN); p.rect(2, 12, 2, 1, SKIN); } else { p.rect(12, 12, 2, 1, SKIN); p.rect(2, 9, 2, 2, SKIN); }
  p.outline(OUTLINE);
  for (let x = 1; x < 15; x++) if ((x + (stroke ? 1 : 0)) % 3 !== 0) p.set(x, 13, FOAM);
  return p;
}

function drawHeroClimb(step) {
  const p = new PixelBuffer(CELL, CELL);
  const HAIR = 0x6b3b1f, TUNIC = 0x2f6fb5, TUNIC_D = 0x23508a, PANTS = 0x3a3046, SKIN = 0xf2c59c, CAPE = 0xb8402f, BOOT = 0x2a1d14;
  // Vue de dos : bras et jambes alternés.
  p.rect(5, 2, 6, 5, HAIR);
  p.rect(5, 7, 6, 5, CAPE);
  p.vline(5, 7, 11, TUNIC_D); p.vline(10, 7, 11, TUNIC);
  const up = step ? 4 : 0;
  p.vline(4, 3 + up, 8, TUNIC); p.set(4, 2 + up, SKIN);
  p.vline(11, 7 - up, 8, TUNIC); p.set(11, 6 - up, SKIN);
  p.vline(6, 12, step ? 15 : 13, PANTS); p.set(6, step ? 15 : 14, BOOT);
  p.vline(9, 12, step ? 13 : 15, PANTS); p.set(9, step ? 14 : 15, BOOT);
  return p.outline(OUTLINE);
}

function drawRock(rng, ore) {
  const p = new PixelBuffer(CELL, CELL);
  p.ellipse(8, 11.5, 6.5, 4.5, 0x6c6e78);
  for (let y = 7; y < 16; y++) for (let x = 0; x < CELL; x++) {
    if (!p.alpha(x, y)) continue;
    if (y < 10 && x < 9 && rng() < 0.7) p.set(x, y, 0x8f919b);
    else if (y > 13 && rng() < 0.6) p.set(x, y, 0x55575f);
  }
  if (ore) [[5, 10], [9, 12], [11, 9], [7, 13]].forEach(([x, y]) => { p.set(x, y, 0x55e0e6); p.set(x + 1, y, 0x2aa7c9); });
  return p.outline(OUTLINE);
}

function drawStump() {
  const p = new PixelBuffer(CELL, CELL);
  p.rect(5, 11, 6, 5, 0x6b4423);
  p.vline(5, 11, 15, 0x4a2e17);
  p.hline(5, 10, 10, 0xc9a26b);
  p.set(7, 10, 0x8a5a2b); p.set(8, 10, 0x8a5a2b);
  return p.outline(OUTLINE);
}

/* ------------------------------------------------------------------------ */
/* Mort, équipement, butin (cellules 28-37) — dessins originaux 16×16        */
/* ------------------------------------------------------------------------ */
/** Tas d'os : crâne posé sur des os croisés ; glint = éclat dans l'orbite (2e image). */
function drawBones(glint) {
  const p = new PixelBuffer(CELL, CELL);
  const BONE = 0xe9e2cc, BONE_D = 0xb7ad92, HOLE = 0x2a2030, RAG = 0x2f6fb5;
  p.rect(3, 13, 3, 2, RAG); p.rect(11, 14, 3, 1, RAG);           // lambeaux de tunique
  for (let k = 0; k < 9; k++) { p.set(3 + k, 14 - Math.floor(k / 3), BONE); p.set(12 - k, 14 - Math.floor(k / 3), BONE_D); }
  p.rect(2, 14, 2, 1, BONE); p.rect(12, 14, 2, 1, BONE);         // épiphyses
  p.ellipse(8, 9, 3.5, 3, BONE);                                  // crâne
  p.rect(6, 11, 5, 2, BONE_D);                                    // mâchoire
  p.set(7, 12, HOLE); p.set(9, 12, HOLE);                         // dents
  p.set(7, 9, HOLE); p.set(10, 9, HOLE); p.set(8, 10, HOLE);      // orbites, nez
  if (glint) p.set(10, 9, 0xff5a4a);
  return p.outline(OUTLINE);
}

/** Épée courte : lame en diagonale, garde dorée, pommeau. */
function drawSword() {
  const p = new PixelBuffer(CELL, CELL);
  const BLADE = 0xdfe8f2, EDGE = 0x8ea0b8, GUARD = 0xd9a93a, GRIP = 0x6b3b1f;
  for (let k = 0; k < 8; k++) { p.set(6 + k, 9 - k, BLADE); p.set(6 + k, 10 - k, EDGE); }
  p.set(14, 1, BLADE);
  for (let k = -2; k <= 2; k++) p.set(5 + k, 10 + k, GUARD);
  p.set(4, 11, GRIP); p.set(3, 12, GRIP); p.set(2, 13, GUARD);
  return p.outline(OUTLINE);
}

/** Petit bouclier : écu bleu, bordure dorée, emblème en losange. */
function drawShield() {
  const p = new PixelBuffer(CELL, CELL);
  const RIM = 0xd9a93a, FACE = 0x2f5fa5, FACE_D = 0x223f73, MARK = 0xe9c46a;
  p.rect(4, 3, 8, 7, RIM);
  for (let y = 10; y < 14; y++) p.hline(4 + (y - 9), 11 - (y - 9), y, RIM);
  p.rect(5, 4, 6, 6, FACE);
  for (let y = 10; y < 13; y++) p.hline(5 + (y - 9), 10 - (y - 9), y, FACE);
  p.vline(5, 4, 9, FACE_D);
  p.set(8, 6, MARK); p.set(7, 7, MARK); p.set(9, 7, MARK); p.set(8, 8, MARK);
  return p.outline(OUTLINE);
}

/** Outil à manche diagonal : tête de pioche (pointes) ou de hache (fer large). */
function drawTool(kind) {
  const p = new PixelBuffer(CELL, CELL);
  const HANDLE = 0x8a5a2b, HANDLE_D = 0x5c3a1a, IRON = 0xa9b3c1, IRON_D = 0x6b7484;
  for (let k = 0; k < 10; k++) { p.set(3 + k, 14 - k, HANDLE); p.set(4 + k, 14 - k, HANDLE_D); }
  if (kind === 'pickaxe') {
    for (let k = 0; k < 5; k++) { p.set(8 + k, 2 + Math.floor(k / 2), IRON); p.set(13 - k, 7 - Math.floor(k / 2) + 2, IRON_D); }
    p.rect(11, 3, 2, 2, IRON);
    p.set(7, 2, IRON_D); p.set(14, 9, IRON_D);
  } else {
    p.rect(10, 2, 4, 5, IRON);
    p.vline(14, 3, 5, IRON_D);
    p.vline(10, 2, 6, IRON_D);
  }
  return p.outline(OUTLINE);
}

/** Baguette magique : bois sombre, cristal violet au bout, étincelle. */
function drawWand() {
  const p = new PixelBuffer(CELL, CELL);
  const WOOD = 0x4a2e17, GEM = 0xa45cf0, GEM_L = 0xe2c2ff, SPARK = 0xfff3b0;
  for (let k = 0; k < 9; k++) p.set(3 + k, 14 - k, WOOD);
  p.rect(11, 3, 3, 3, GEM); p.set(12, 3, GEM_L);
  p.set(14, 1, SPARK); p.set(9, 2, SPARK);
  return p.outline(OUTLINE);
}

/** Cœur ramassable. */
function drawHeart() {
  const p = new PixelBuffer(CELL, CELL);
  const RED = 0xe04f5f, DARK = 0x9b2a3a, SHINE = 0xffb3bb;
  p.ellipse(6, 7, 2.6, 2.6, RED); p.ellipse(10, 7, 2.6, 2.6, RED);
  for (let y = 8; y < 13; y++) p.hline(4 + (y - 8), 12 - (y - 8), y, RED);
  for (let y = 9; y < 13; y++) p.set(12 - (y - 8), y, DARK);
  p.set(5, 6, SHINE);
  return p.outline(OUTLINE);
}

/** Projectile magique : noyau clair, halo violet pulsant. */
function drawBolt(big) {
  const p = new PixelBuffer(CELL, CELL);
  p.ellipse(8, 8, big ? 5 : 4, big ? 5 : 4, 0x6a2fb5);
  p.ellipse(8, 8, big ? 3.5 : 2.5, big ? 3.5 : 2.5, 0xa45cf0);
  p.ellipse(8, 8, 1.5, 1.5, 0xf3e6ff);
  return p;
}

/** Statue de pierre en fusion : silhouette du héros pétrifiée, fissures de lave (pulse = 2e image). */
function drawMoltenStatue(pulse) {
  const p = drawHero({ bob: 0 });
  const STONE = [0x3d3a40, 0x56525a, 0x6e6a72], LAVA = pulse ? 0xffd04a : 0xff7a1f;
  for (let y = 0; y < CELL; y++) for (let x = 0; x < CELL; x++) {
    if (!p.alpha(x, y)) continue;
    const c = p.get(x, y);
    if (c === OUTLINE) continue;
    const lum = ((c >> 16) & 255) * 0.3 + ((c >> 8) & 255) * 0.59 + (c & 255) * 0.11;
    p.set(x, y, STONE[lum > 150 ? 2 : lum > 80 ? 1 : 0]);
  }
  // Fissures : diagonales déterministes à travers torse et tête.
  [[6, 4], [7, 5], [7, 6], [8, 7], [8, 8], [9, 9], [6, 10], [7, 11], [10, 10], [9, 12]].forEach(([x, y]) => { if (p.alpha(x, y)) p.set(x, y, LAVA); });
  for (let x = 3; x < 13; x++) if (!p.alpha(x, 15)) p.set(x, 15, pulse ? 0xff7a1f : 0xb8401a); // flaque refroidie
  return p;
}

/** Héros gelé : teinte glacée, bloc de glace facetté autour, reflets. */
function drawFrozen(shine) {
  const p = new PixelBuffer(CELL, CELL);
  const ICE = 0x9fd8ff, ICE_D = 0x5fa8e0, ICE_L = 0xe8f8ff;
  p.rect(2, 1, 12, 15, ICE_D);
  p.rect(3, 2, 10, 13, ICE);
  const hero = drawHero({ bob: 0 });
  for (let y = 0; y < CELL; y++) for (let x = 0; x < CELL; x++) {
    if (!hero.alpha(x, y) || x < 3 || x > 12 || y < 2 || y > 14) continue;
    const c = hero.get(x, y);
    const r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
    // Mélange 55 % héros / 45 % glace : le personnage reste lisible sous la glace.
    p.setRGBA(x, y, Math.round(r * 0.55 + 0x9f * 0.45), Math.round(g * 0.55 + 0xd8 * 0.45), Math.round(b * 0.55 + 0xff * 0.45), 255);
  }
  p.vline(4, 3, shine ? 8 : 6, ICE_L); p.set(5, 3, ICE_L);
  if (shine) { p.set(11, 12, ICE_L); p.set(10, 13, ICE_L); }
  return p.outline(OUTLINE);
}

/** Catalogue des animations : nom → indices de cellules + cadence. */
/* ======================================================================== */
/* Bestiaire du monde ouvert, flore des biomes, bateau                      */
/* ======================================================================== */
/** Ombre interne : assombrit le pixel opaque le plus bas de chaque colonne. */
function shadeBottom(p, col) {
  for (let x = 0; x < CELL; x++) for (let y = CELL - 1; y >= 0; y--) if (p.alpha(x, y)) { p.set(x, y, col); break; }
  return p;
}

/** Blob aquatique : goutte translucide bleutée (sa mort dans l'eau la change en slime). */
function drawBlob(squash) {
  const p = new PixelBuffer(CELL, CELL);
  const B = 0x58b8e8, BD = 0x2f7fb8, BL = 0xc8f0ff;
  const rx = squash ? 6.4 : 5.2, ry = squash ? 3.4 : 4.8, cy = squash ? 12.6 : 11.2;
  p.ellipse(8, cy, rx, ry, B);
  p.ellipse(8, cy - ry + 1.2, 1.4, 1.6, B); // pointe de goutte
  shadeBottom(p, BD);
  const top = Math.round(cy - ry);
  p.set(6, top + 2, BL); p.set(6, top + 3, BL); p.set(7, top + 1, BL);
  p.set(6, Math.round(cy) + 1, 0x0a1830); p.set(10, Math.round(cy) + 1, 0x0a1830);
  return p.outline(OUTLINE);
}

function drawScorpion(step) {
  const p = new PixelBuffer(CELL, CELL);
  const C = 0xc7823a, CD = 0x8a5424, CL = 0xe8b070;
  p.ellipse(7, 12, 3.6, 2.2, C);                       // corps
  p.rect(3, 11, 2, 2, C); p.set(2, 10, C); p.set(1, 10, CD); p.set(2, 12, CD); // pince gauche
  // queue en arc et dard
  [[10, 11], [11, 10], [12, 9], [12, 8], [12, 7], [11, 6], [10, 6]].forEach(([x, y]) => p.set(x, y, C));
  p.set(9, 7, 0xffe07a); p.set(9, 6, CD);
  for (let k = 0; k < 3; k++) { const x = 5 + k * 2; p.set(x + (step ? 1 : 0), 14, CD); p.set(x - (step ? 0 : 1), 14, CD); }
  p.set(5, 11, CL); p.set(6, 11, CL); p.set(4, 12, 0x101010);
  return p.outline(OUTLINE);
}

function drawWolf(step) {
  const p = new PixelBuffer(CELL, CELL);
  const W = 0x7a7f8a, WD = 0x4c505a, WL = 0xb8bcc6;
  p.ellipse(8, 10, 5, 2.6, W);                          // corps
  p.ellipse(3.6, 8.4, 2.4, 2, W);                       // tête
  p.set(2, 6, W); p.set(4, 6, W); p.set(2, 5, WD); p.set(4, 5, WD); // oreilles
  p.set(1, 9, WD); p.set(0, 9, 0x101010);               // museau
  p.set(3, 8, 0xffd24a);                                // œil
  [[12, 8], [13, 7], [14, 7]].forEach(([x, y]) => p.set(x, y, W)); // queue
  const legs = step ? [4, 7, 10, 12] : [5, 6, 11, 11];
  legs.forEach((x, k) => p.vline(x + (k % 2), 12, 14, WD));
  p.hline(5, 11, 8, WL);
  return p.outline(OUTLINE);
}

function drawYeti(step) {
  const p = new PixelBuffer(CELL, CELL);
  const F = 0xeef3f8, FD = 0xb8c6d6, SK = 0x6a7fa0;
  p.ellipse(8, 9, 5, 5.4, F);
  p.ellipse(8, 4.2, 3.2, 2.6, F);
  p.rect(6, 4, 4, 2, SK); p.set(6, 4, 0x101828); p.set(9, 4, 0x101828); // visage
  p.set(7, 6, 0xffffff); p.set(8, 6, 0xffffff);         // crocs
  p.rect(2, 8 + (step ? 1 : 0), 2, 4, F); p.rect(12, 8 + (step ? 0 : 1), 2, 4, F); // bras
  p.rect(5, 13, 2, 3, FD); p.rect(9, 13, 2, 3, FD);
  for (let y = 7; y < 14; y++) for (let x = 4; x < 12; x++) if (p.alpha(x, y) && (x + y) % 5 === 0) p.set(x, y, FD);
  return p.outline(OUTLINE);
}

function drawToad(jump) {
  const p = new PixelBuffer(CELL, CELL);
  const T = 0x6f8a2e, TD = 0x4a5e1e, TL = 0xa8c25a, BELLY = 0xd8d08a;
  const cy = jump ? 9.5 : 11.5;
  p.ellipse(8, cy, 5.4, 3.6, T);
  p.ellipse(8, cy + 1.6, 3.4, 1.6, BELLY);
  p.ellipse(5.2, cy - 3, 1.6, 1.4, T); p.ellipse(10.8, cy - 3, 1.6, 1.4, T);
  p.set(5, Math.round(cy - 3), 0x101010); p.set(11, Math.round(cy - 3), 0x101010);
  p.set(4, Math.round(cy - 4), TL); p.set(10, Math.round(cy - 4), TL);
  [[6, cy - 1], [10, cy], [9, cy - 2]].forEach(([x, y]) => p.set(x, Math.round(y), TD));
  if (jump) { p.vline(3, 12, 15, T); p.vline(12, 12, 15, T); } else { p.hline(2, 4, 14, T); p.hline(11, 13, 14, T); }
  return p.outline(OUTLINE);
}

function drawBat(up) {
  const p = new PixelBuffer(CELL, CELL);
  const B = 0x4a3a5a, BD = 0x2a2036, M = 0x6a5480;
  p.ellipse(8, 8, 2.2, 2.6, B);
  p.set(7, 5, B); p.set(9, 5, B);
  p.set(7, 7, 0xff5a5a); p.set(9, 7, 0xff5a5a);
  const wy = up ? -2 : 1;
  for (let k = 0; k < 6; k++) {
    p.set(6 - k, 8 + Math.round(wy * (k / 5)) - (k % 2), M); p.set(10 + k, 8 + Math.round(wy * (k / 5)) - (k % 2), M);
    p.set(6 - k, 9 + Math.round(wy * (k / 5)), BD); p.set(10 + k, 9 + Math.round(wy * (k / 5)), BD);
  }
  return p.outline(OUTLINE);
}

function drawCrab(step) {
  const p = new PixelBuffer(CELL, CELL);
  const C = 0xe0503a, CD = 0x9a2a1e, CL = 0xff9a7a;
  p.ellipse(8, 11, 4.6, 2.6, C);
  p.ellipse(2.8, 8.4 + (step ? 0 : 1), 1.8, 1.6, C); p.ellipse(13.2, 8.4 + (step ? 1 : 0), 1.8, 1.6, C);
  p.set(3, 7 + (step ? 0 : 1), CD); p.set(13, 7 + (step ? 1 : 0), CD);
  p.vline(6, 7, 8, CD); p.vline(10, 7, 8, CD); p.set(6, 6, 0x101010); p.set(10, 6, 0x101010);
  for (let k = 0; k < 3; k++) { p.set(4 - (step ? k : 0) + k, 13 + (k % 2), CD); p.set(11 + k, 13 + ((k + (step ? 1 : 0)) % 2), CD); }
  p.hline(6, 10, 10, CL);
  return p.outline(OUTLINE);
}

function drawGolem(step) {
  const p = new PixelBuffer(CELL, CELL);
  const S = [0x5c5862, 0x76727c, 0x948f99], MOSS = 0x5a8a3a;
  p.rect(4, 5, 8, 7, S[1]);
  p.rect(5, 2, 6, 4, S[1]);
  p.rect(2, 6 + (step ? 1 : 0), 2, 6, S[0]); p.rect(12, 6 + (step ? 0 : 1), 2, 6, S[0]);
  p.rect(5, 12, 2, 4, S[0]); p.rect(9, 12, 2, 4, S[0]);
  p.hline(5, 10, 2, S[2]); p.hline(4, 11, 5, S[2]);
  p.set(6, 3, 0x7af0ff); p.set(9, 3, 0x7af0ff);        // yeux de cristal
  p.set(6, 8, S[0]); p.set(9, 9, S[0]); p.set(7, 10, S[0]);
  p.set(5, 2, MOSS); p.set(10, 2, MOSS); p.set(4, 5, MOSS);
  return p.outline(OUTLINE);
}

function drawBoat() {
  const p = new PixelBuffer(CELL, CELL);
  const W = 0x8a5a32, WD = 0x5e3a1e, WL = 0xb07a48;
  for (let y = 10; y <= 14; y++) {
    const inset = Math.max(0, y - 11);
    p.hline(1 + inset, 14 - inset, y, y === 10 ? WL : W);
  }
  p.hline(3, 12, 14, WD);
  p.vline(8, 3, 9, WD);                                  // mât
  for (let y = 3; y <= 8; y++) p.hline(9, 9 + Math.min(4, y - 2), y, y % 2 ? 0xf2ead8 : 0xe0d6c0); // voile
  p.set(4, 11, WD); p.set(8, 12, WD); p.set(11, 11, WD);
  return p.outline(OUTLINE);
}

function drawCactus(rng) {
  const p = new PixelBuffer(CELL, CELL);
  const C = 0x4a9a4a, CD = 0x2f6a34, CL = 0x7ac06a;
  p.rect(7, 3, 3, 13, C); p.vline(7, 3, 15, CD);
  p.rect(3, 7, 2, 4, C); p.hline(3, 7, 10, C); p.vline(3, 7, 10, CD);
  p.rect(12, 5, 2, 5, C); p.hline(10, 13, 9, C);
  for (let i = 0; i < 6; i++) p.set(8 + (i % 2), 4 + i * 2, CL);
  if (rng() < 0.6) { p.set(8, 2, 0xf26a9a); p.set(9, 2, 0xffb0d0); }
  return p.outline(OUTLINE);
}

function drawSnowPine() {
  const p = new PixelBuffer(CELL, CELL);
  const G = 0x1f5a3a, GD = 0x153f28, SN = 0xf2f6fa;
  p.rect(7, 13, 2, 3, 0x5a3a22);
  for (let t = 0; t < 3; t++) {
    const y0 = 1 + t * 4, w = 2 + t * 2;
    for (let y = 0; y < 5; y++) p.hline(8 - Math.round(w * (y / 4)) - 1, 8 + Math.round(w * (y / 4)), y0 + y, y < 2 ? SN : (y === 4 ? GD : G));
  }
  return p.outline(OUTLINE);
}

function drawReeds(rng) {
  const p = new PixelBuffer(CELL, CELL);
  for (let k = 0; k < 6; k++) {
    const x = 3 + k * 2 + ((rng() * 2) | 0), h = 6 + ((rng() * 6) | 0);
    p.vline(x, CELL - h, 15, k % 2 ? 0x6a8a3a : 0x86a84a);
    if (k % 2 === 0) { p.set(x, CELL - h - 1, 0x6a4a2a); p.set(x, CELL - h - 2, 0x6a4a2a); }
  }
  return p.outline(OUTLINE);
}

function drawPalm() {
  const p = new PixelBuffer(CELL, CELL);
  const T = 0x9a6a3a, L = 0x3a9a3a, LD = 0x2a6a2a;
  [[8, 15], [8, 14], [8, 13], [9, 12], [9, 11], [9, 10], [9, 9], [10, 8], [10, 7], [10, 6]].forEach(([x, y]) => p.set(x, y, y % 2 ? T : 0x7a5028));
  const fronds = [[-5, 1], [-3, -2], [0, -4], [4, -2], [5, 2]];
  for (const [dx, dy] of fronds) for (let k = 0; k <= 5; k++) p.set(10 + Math.round(dx * k / 5), 5 + Math.round(dy * k / 5 + (k * k) / 12), k > 3 ? LD : L);
  p.set(9, 6, 0x5a3a1a); p.set(11, 6, 0x5a3a1a);
  return p.outline(OUTLINE);
}

function drawGlowShroom(on) {
  const p = new PixelBuffer(CELL, CELL);
  const CAP = on ? 0x6af0d0 : 0x3ac0a8, ST = 0xd8e8e0;
  p.rect(7, 10, 2, 6, ST);
  p.ellipse(8, 9, 4.4, 2.6, CAP);
  p.set(6, 8, 0xe8fff8); p.set(10, 8, 0xe8fff8); p.set(8, 7, 0xe8fff8);
  p.rect(3, 13, 1, 3, ST); p.ellipse(3.5, 12.5, 2, 1.2, CAP);
  return p.outline(OUTLINE);
}

/* ---------------------------------------------------------------- Météorites, dinosaures, mécha (regard à droite) */
function drawMeteor(flick) {
  const p = new PixelBuffer(CELL, CELL);
  const FIRE = [0xffe27a, 0xffa23a, 0xe8502a];
  // traînée de feu vers le haut-gauche (la météorite tombe vers le bas-droite)
  for (let k = 0; k < 7; k++) {
    const x = 2 + k, y = 1 + k, w = 1 + (k > 2 ? 1 : 0);
    for (let j = -w; j <= w; j++) p.set(x + j + (flick ? 1 : 0) * (k % 2), y - j, FIRE[(k + j + (flick ? 1 : 0)) % 3 < 0 ? 0 : (k + j + (flick ? 1 : 0)) % 3]);
  }
  p.ellipse(10.5, 10.5, 4, 3.8, 0x4a3a44);
  p.ellipse(10, 10, 2.8, 2.6, 0x6a5560);
  p.set(9, 9, 0x8a7480); p.set(12, 12, 0x2e2430);
  p.set(11, 8, FIRE[flick ? 0 : 1]); p.set(13, 10, FIRE[1]); p.set(8, 12, FIRE[2]);
  return p.outline(OUTLINE);
}

function drawMeteorChunk() {
  const p = new PixelBuffer(CELL, CELL);
  const R = [0x2e2733, 0x463c4e, 0x5e536a], M = [0x7ad8ff, 0xc8f4ff];
  p.ellipse(8, 11, 6, 4.4, R[1]);
  p.ellipse(7, 10, 4, 3, R[2]);
  p.ellipse(10.5, 12.5, 3, 2, R[0]);
  [[5, 10], [6, 9], [9, 11], [10, 10], [11, 12], [7, 13]].forEach(([x, y], k) => p.set(x, y, M[k % 2])); // veines de métal
  p.set(4, 12, 0xff8a3a); p.set(12, 9, 0xff8a3a);       // braises
  return p.outline(OUTLINE);
}

function drawMetal() {
  const p = new PixelBuffer(CELL, CELL);
  const M = [0x4a8aa8, 0x7ad0f0, 0xd0f6ff];
  for (let y = 0; y < 4; y++) p.hline(3 + y, 12 - y, 11 - y, M[1]);
  p.hline(3, 12, 11, M[0]); p.hline(6, 9, 8, M[2]); p.set(5, 10, M[2]);
  p.set(4, 5, M[2]); p.set(12, 4, M[1]); p.set(11, 6, M[2]);   // éclats
  return p.outline(OUTLINE);
}

function drawRaptor(step) {
  const p = new PixelBuffer(CELL, CELL);
  const G = 0x4f9a4a, GD = 0x2f6a30, GL = 0x9ad070, ST = 0x2a4a22;
  p.ellipse(7, 8.5, 3.6, 2.2, G);                       // corps
  [[3, 8], [2, 7], [1, 6], [0, 6]].forEach(([x, y]) => p.set(x, y, G)); // queue
  p.rect(9, 4, 2, 4, G);                                // cou
  p.rect(10, 3, 4, 2, G); p.set(14, 4, G); p.set(13, 5, 0xffffff); // tête, dent
  p.set(11, 3, 0xffd24a); p.set(11, 2, GD);             // œil
  p.set(10, 7, GD); p.set(11, 7, GD);                   // bras griffus
  [[6, 7], [8, 9], [5, 9]].forEach(([x, y]) => p.set(x, y, ST)); // rayures
  p.hline(5, 9, 10, GL);
  const legs = step ? [[5, 11, 13], [8, 11, 14]] : [[6, 11, 14], [8, 11, 13]];
  for (const [x, y0, y1] of legs) { p.vline(x, y0, y1, GD); p.set(x + 1, y1 + 1, GD); }
  return p.outline(OUTLINE);
}

function drawTriceratops(step) {
  const p = new PixelBuffer(CELL, CELL);
  const B = 0x8a6a9a, BD = 0x5e4470, BL = 0xb894c8, HORN = 0xf0e8d0;
  p.ellipse(7, 10, 5.6, 3.4, B);                        // corps
  [[1, 10], [0, 11]].forEach(([x, y]) => p.set(x, y, B)); // queue
  p.ellipse(12.2, 7.6, 2.4, 3.4, BL);                   // collerette
  p.ellipse(13, 10, 2.4, 1.8, B);                       // tête
  p.hline(14, 15, 8, HORN); p.set(15, 7, HORN);         // cornes
  p.hline(14, 15, 10, HORN);
  p.set(13, 9, 0x101010);
  p.hline(4, 9, 8, BL);
  const legs = step ? [3, 6, 9, 11] : [4, 5, 10, 10];
  legs.forEach((x, k) => p.rect(x, 12 + (k % 2 && step ? 0 : 0), 2, 3, BD));
  return p.outline(OUTLINE);
}

function drawTRex(step) {
  const p = new PixelBuffer(CELL, CELL);
  const R = 0xa84a32, RD = 0x6e2a1e, RL = 0xe08a60;
  p.ellipse(6.5, 8.5, 4, 3, R);                         // corps
  [[2, 9], [1, 10], [0, 11]].forEach(([x, y]) => { p.set(x, y, R); p.set(x + 1, y, R); }); // queue
  p.rect(8, 3, 3, 4, R);                                // cou
  p.rect(9, 1, 6, 4, R);                                // tête
  p.hline(10, 15, 5, RD); p.hline(10, 14, 4, 0xffffff); // mâchoire, dents
  p.set(11, 2, 0xffd24a); p.set(10, 1, RD);             // œil, arcade
  p.set(11, 8, R); p.set(12, 9, RD);                    // petit bras
  p.hline(4, 9, 10, RL);
  const legs = step ? [[4, 11, 14], [8, 11, 13]] : [[5, 11, 13], [7, 11, 14]];
  for (const [x, y0, y1] of legs) { p.rect(x, y0, 2, y1 - y0 + 1, RD); p.hline(x, x + 2, y1 + 1, RD); }
  return p.outline(OUTLINE);
}

/**
 * Mécha dessiné d'après le dessin du fils de David : tête ronde et claire avec deux grands yeux ronds (sourcils en V
 * séparés, l'esprit de la première demande), corne-antenne dressée, pointes aux épaules, torse large et noir, longs
 * bras noirs qui descendent bas et finissent en grandes griffes claires, jambes courtes et grands pieds clairs.
 * pose : 0 repos, 1 respiration, 2/3 marche, 4 coup de griffe. pal : couleurs (le peuple mécha a les siennes).
 */
export const MECHA_PALETTE = Object.freeze({ head: 0xe9edf2, headShade: 0xb6bec9, body: 0x1d2028, bodyHi: 0x343a48, claw: 0xe9edf2, eye: 0x101420, pupil: 0x5af0ff, brow: 0x101420, core: 0x5af0ff, spike: 0xc8ced8 });
export const ROBOT_PALETTE = Object.freeze({ head: 0xdfe8e4, headShade: 0xa8bab4, body: 0x24585a, bodyHi: 0x3a7c7a, claw: 0xf0c060, eye: 0x101420, pupil: 0x9af07a, brow: 0x101420, core: 0xf0c060, spike: 0xf0c060 });
function drawMecha(pose, pal = MECHA_PALETTE) {
  const p = new PixelBuffer(CELL, CELL);
  const bob = pose === 1 ? 1 : 0;
  // jambes courtes, grands pieds clairs
  const lift = pose === 2 ? [1, 0] : pose === 3 ? [0, 1] : [0, 0];
  p.rect(5, 12 - lift[0], 2, 2, pal.body); p.rect(9, 12 - lift[1], 2, 2, pal.body);
  p.rect(3, 14 - lift[0], 4, 2, pal.head); p.hline(3, 6, 15 - lift[0], pal.headShade);
  p.rect(9, 14 - lift[1], 4, 2, pal.head); p.hline(9, 12, 15 - lift[1], pal.headShade);
  // torse large et noir
  p.ellipse(8, 9 + bob, 5.2, 3.8, pal.body);
  p.hline(5, 10, 7 + bob, pal.bodyHi); p.hline(4, 6, 8 + bob, pal.bodyHi);
  p.set(8, 9 + bob, pal.core); p.set(7, 9 + bob, pal.bodyHi);                                   // cœur lumineux
  // pointes aux épaules
  p.set(3, 5 + bob, pal.spike); p.set(2, 4 + bob, pal.spike); p.set(13, 5 + bob, pal.spike); p.set(14, 4 + bob, pal.spike);
  // longs bras noirs et grandes griffes claires ; le bras droit frappe en pose 4
  const swing = pose === 2 ? 1 : pose === 3 ? -1 : 0;
  p.rect(1, 6 + bob, 2, 7 + swing, pal.body); p.vline(1, 6 + bob, 9 + bob, pal.bodyHi);
  const ly = 13 + bob + swing;
  p.set(0, ly, pal.claw); p.set(1, ly + 1, pal.claw); p.set(2, ly, pal.claw); p.set(3, ly + 1, pal.claw);
  if (pose === 4) {
    p.rect(13, 6, 3, 2, pal.body); p.set(15, 5, pal.claw); p.set(15, 8, pal.claw); p.set(14, 4, pal.claw); p.set(14, 9, pal.claw);
  } else {
    p.rect(13, 6 + bob, 2, 7 - swing, pal.body); p.vline(14, 6 + bob, 9 + bob, pal.bodyHi);
    const ry = 13 + bob - swing;
    p.set(12, ry + 1, pal.claw); p.set(13, ry, pal.claw); p.set(14, ry + 1, pal.claw); p.set(15, ry, pal.claw);
  }
  // tête ronde et claire, deux grands yeux ronds, sourcils en V qui ne se touchent pas
  p.ellipse(8, 4 + bob, 3.6, 3, pal.head);
  p.hline(5, 11, 6 + bob, pal.headShade);
  p.rect(5, 3 + bob, 2, 2, pal.eye); p.rect(9, 3 + bob, 2, 2, pal.eye);
  p.set(5, 3 + bob, pal.pupil); p.set(10, 3 + bob, pal.pupil);
  p.set(5, 2 + bob, pal.brow); p.set(6, 2 + bob, pal.head);                                      // sourcil gauche (\)
  p.set(4, 1 + bob, pal.brow);
  p.set(10, 2 + bob, pal.brow); p.set(11, 1 + bob, pal.brow);                                    // sourcil droit (/)
  // corne-antenne dressée au sommet
  p.vline(8, 0, 1 + bob, pal.spike);
  return p.outline(OUTLINE);
}

function drawMechaIcon() {
  const p = drawMecha(0);
  return p;
}

/* ---------------------------------------------------------------- Lot 6 : jungle, tigres, grand squelette, peuple mécha */
/** Arbre de la jungle : tronc haut, deux longues branches horizontales où l'on s'accroche, lianes, canopée. */
function drawJungleTree(rng) {
  const p = new PixelBuffer(CELL, CELL);
  const TR = 0x6a4426, TRD = 0x4a2c16, L1 = 0x1f6a32, L2 = 0x2f8a40, L3 = 0x5cc060, LI = 0x3aa048;
  p.rect(7, 5, 2, 11, TR); p.vline(7, 5, 15, TRD);
  p.hline(1, 14, 6, TR); p.hline(2, 13, 7, TRD);                       // branches
  p.ellipse(1.5, 5.5, 1.6, 1.2, L2); p.ellipse(14.5, 5.5, 1.6, 1.2, L2); // touffes au bout
  p.vline(3, 8, 11, LI); p.vline(12, 8, 12, LI); p.vline(10, 8, 10, LI); // lianes
  p.ellipse(8, 2.6, 6.4, 2.8, L1);
  for (let y = 0; y < 6; y++) for (let x = 0; x < CELL; x++) {
    if (p.get(x, y) !== L1) continue;
    if (rng() < 0.45) p.set(x, y, L2);
    if (y < 2 && rng() < 0.4) p.set(x, y, L3);
  }
  return p.outline(OUTLINE);
}
/** Tigre (face à droite) : pelage orange à rayures, ventre et museau clairs, queue relevée. step : pattes. */
function drawTiger(step) {
  const p = new PixelBuffer(CELL, CELL);
  const O = 0xf08a28, OD = 0xc86a18, S = 0x1a1418, W = 0xfff0dc, E = 0x8af07a, N = 0x2a1a1a;
  p.ellipse(7, 9, 5.4, 2.8, O);                                       // corps
  for (let y = 9; y < 12; y++) for (let x = 3; x < 12; x++) if (p.alpha(x, y) && y >= 11) p.set(x, y, W);
  const legs = step ? [[3, 11], [5, 12], [9, 11], [11, 12]] : [[3, 12], [5, 11], [9, 12], [11, 11]];
  for (const [x, y] of legs) { p.vline(x, y, 14, O); p.set(x, 15, W); }
  p.ellipse(12.4, 6.6, 2.8, 2.5, O);                                  // tête
  p.set(11, 4, O); p.set(14, 4, O); p.set(11, 3, S); p.set(14, 3, S);   // oreilles
  p.rect(13, 7, 3, 2, W); p.set(15, 7, N);                            // museau et truffe
  p.set(12, 6, E); p.set(14, 6, E);                                   // yeux verts
  for (const x of [4, 7, 10]) { p.vline(x, 7, 9, S); }                // rayures
  p.set(5, 7, S); p.set(8, 7, S); p.set(12, 5, S); p.set(13, 4, S);
  p.vline(1, 5, 8, O); p.set(1, 4, S); p.set(2, 8, O);                // queue relevée
  return p.outline(OUTLINE);
}
/** Tigre caché : un buisson épais d'où dépassent deux yeux et des oreilles rayées. */
function drawTigerHidden(rng) {
  const p = new PixelBuffer(CELL, CELL);
  p.ellipse(8, 11, 7, 4.6, 0x1f6a32);
  for (let y = 6; y < 16; y++) for (let x = 0; x < CELL; x++) if (p.alpha(x, y) && rng() < 0.45) p.set(x, y, 0x2f8a40);
  p.set(6, 7, 0xf08a28); p.set(10, 7, 0xf08a28); p.set(6, 6, 0x1a1418); p.set(10, 6, 0x1a1418);
  p.rect(6, 9, 1, 1, 0x8af07a); p.rect(9, 9, 1, 1, 0x8af07a);
  return p.outline(OUTLINE);
}
/** Grand Squelette (boss) : énorme crâne rond à couronne, yeux jaunes, grand sourire, bras osseux. Pas effrayant. */
function drawBigSkeleton(step) {
  const p = new PixelBuffer(CELL, CELL);
  const B = 0xf2ead8, BS = 0xc8bea8, E = 0x2a2030, Y = 0xffe060, G = 0xf0c040, R = 0x9a5ae0;
  const lift = step ? 1 : 0;
  p.vline(6, 12, 15, B); p.vline(10, 12, 15, B); p.hline(4, 6, 15, B); p.hline(10, 12, 15, B);
  p.rect(6, 9, 5, 3, BS); p.hline(5, 11, 9, B); p.hline(5, 11, 11, B); p.vline(8, 9, 12, B);
  p.hline(5, 11, 8, R); p.set(12, 9, R); p.set(12, 10, R);                          // cape violette
  p.vline(3, 8 - lift, 12 - lift, B); p.set(2, 13 - lift, B); p.set(4, 13 - lift, B);
  p.vline(13, 7 + lift, 11 + lift, B); p.set(12, 12 + lift, B); p.set(14, 12 + lift, B);
  p.ellipse(8, 4.4, 5, 3.6, B);
  p.rect(5, 3, 2, 2, E); p.rect(9, 3, 2, 2, E); p.set(6, 3, Y); p.set(10, 3, Y);
  p.set(8, 5, BS);
  p.hline(5, 11, 7, E); p.set(4, 6, E); p.set(12, 6, E); p.set(6, 7, B); p.set(8, 7, B); p.set(10, 7, B);
  p.hline(5, 11, 1, G); p.set(5, 0, G); p.set(8, 0, G); p.set(11, 0, G);             // couronne
  return p.outline(OUTLINE);
}
/** Robot du peuple mécha (même silhouette que le mécha, couleurs à lui). Endormi : yeux fermés, sans cœur lumineux. */
function drawRobotFolk(pose, asleep = false) {
  const pal = asleep ? { ...ROBOT_PALETTE, pupil: ROBOT_PALETTE.eye, core: ROBOT_PALETTE.bodyHi } : ROBOT_PALETTE;
  return drawMecha(pose, pal);
}
/** Usine du peuple mécha : bâtiment de métal, cheminée, roue dentée, porte et lumières. */
function drawFactory() {
  const p = new PixelBuffer(CELL, CELL);
  const M = 0x8a94a4, MD = 0x5a6474, MK = 0x343a48, C = 0x5af0ff, Y = 0xf0c060;
  p.rect(1, 6, 14, 10, M); p.hline(1, 14, 6, 0xb6bec9); p.rect(1, 14, 14, 2, MD);
  p.rect(11, 1, 3, 5, MD); p.hline(11, 13, 1, MK);                       // cheminée
  p.rect(6, 10, 4, 6, MK); p.vline(8, 10, 15, MD);                       // porte
  p.ellipse(4.5, 9.5, 1.8, 1.8, Y); p.set(4, 9, MK); p.set(5, 10, MK);     // roue dentée
  p.set(11, 9, C); p.set(13, 9, C); p.set(12, 11, C);                     // voyants
  return p.outline(OUTLINE);
}
/** Hangar : abri arrondi en tôle. */
function drawHangar() {
  const p = new PixelBuffer(CELL, CELL);
  p.ellipse(8, 12, 7, 6, 0x9aa4b4);
  p.rect(0, 12, 16, 4, 0x9aa4b4);
  for (let x = 2; x < 15; x += 3) p.vline(x, 7, 15, 0x6a7484);
  p.rect(6, 11, 4, 5, 0x2a303c); p.set(8, 9, 0x5af0ff);
  return p.outline(OUTLINE);
}
/** Tas de ferraille : plaques, engrenage, boulons. */
function drawScrap() {
  const p = new PixelBuffer(CELL, CELL);
  p.ellipse(8, 13, 6, 2.6, 0x6a7484);
  p.rect(3, 10, 5, 3, 0x9aa4b4); p.rect(8, 9, 4, 4, 0x8a6a4a);
  p.ellipse(10, 9, 2, 2, 0xc8ced8); p.set(10, 9, 0x343a48);
  p.set(5, 11, 0xf0c060); p.set(12, 12, 0xf0c060);
  return p.outline(OUTLINE);
}
/** Borne lumineuse de la région cybernétique. */
function drawBeacon(on) {
  const p = new PixelBuffer(CELL, CELL);
  p.rect(7, 5, 2, 10, 0x5a6474); p.hline(5, 10, 15, 0x343a48);
  p.ellipse(8, 3.5, 2.4, 2.4, on ? 0x5af0ff : 0x3aa0b0); p.set(7, 2, 0xe0ffff);
  return p.outline(OUTLINE);
}
/** Icône du pouvoir de l'éclair. */
function drawThunder() {
  const p = new PixelBuffer(CELL, CELL);
  p.ellipse(8, 4, 6, 3, 0x8a94b4); p.ellipse(6, 3, 3, 2, 0xb6bed8);
  const Y = 0xffe85a;
  p.vline(9, 6, 8, Y); p.vline(8, 8, 10, Y); p.hline(7, 10, 10, Y); p.vline(10, 10, 12, Y); p.vline(9, 12, 15, Y); p.set(8, 9, 0xfff8c0);
  return p.outline(OUTLINE);
}

/* ---------------------------------------------------------------- La nuit (créatures rigolotes, lumières) */
/** Squelette farceur : grosse tête ronde, grands yeux brillants, sourire, écharpe rouge. Pas effrayant. */
function drawSkeleton(step) {
  const p = new PixelBuffer(CELL, CELL);
  const B = 0xf2ead8, BS = 0xc8bea8, E = 0x2a2030, R = 0xe05a6a;
  const lift = step ? 1 : 0;
  p.vline(6, 12, 14, B); p.vline(10, 12, 14, B); p.set(5, 15, B); p.set(6, 15, B); p.set(10, 15, B); p.set(11, 15, B);
  p.rect(7, 9, 3, 3, BS); p.hline(6, 10, 9, B); p.hline(6, 10, 11, B); p.vline(8, 9, 12, B);    // côtes
  p.vline(4, 8 - lift, 11 - lift, B); p.vline(12, 8 + lift - 1, 11 + lift - 1, B);              // bras qui se balancent
  p.hline(6, 10, 8, R); p.set(11, 9, R);                                                          // écharpe
  p.ellipse(8, 4.6, 4.4, 3.8, B);
  p.rect(5, 3, 2, 2, E); p.rect(9, 3, 2, 2, E); p.set(5, 3, 0xffffff); p.set(9, 3, 0xffffff);    // grands yeux
  p.set(8, 5, BS);
  p.hline(6, 10, 7, E); p.set(5, 6, E); p.set(11, 6, E); p.set(7, 7, B); p.set(9, 7, B);          // sourire
  return p.outline(OUTLINE);
}
/** Ombrelet : petite boule d'ombre duveteuse, grands yeux dorés, petits pieds. */
function drawShadeling(squash) {
  const p = new PixelBuffer(CELL, CELL);
  const C0 = 0x4a3a7a, C1 = 0x6a5aa0, C2 = 0x8a7ac0, Y = 0xffe060;
  const ry = squash ? 3.8 : 4.6;
  p.ellipse(8, 15 - ry, 5.2, ry, C0);
  for (let x = 4; x <= 12; x += 2) p.set(x, Math.round(15 - ry * 2), C1);                       // touffes
  p.ellipse(8, 14 - ry * 1.3, 3.5, 1.4, C1);
  const ey = Math.round(15 - ry);
  p.ellipse(6, ey, 1.6, 1.6, 0xffffff); p.ellipse(10.5, ey, 1.6, 1.6, 0xffffff);
  p.set(6, ey, Y); p.set(11, ey, Y); p.set(6, ey + 1, 0x2a2030); p.set(11, ey + 1, 0x2a2030);
  p.set(8, ey + 2, C2);
  p.hline(5, 6, 15, C1); p.hline(10, 11, 15, C1);
  return p.outline(OUTLINE);
}
/** Hibou-lune : chouette ronde bleutée, face claire, grands yeux, ailes qui battent. */
function drawMoonOwl(up) {
  const p = new PixelBuffer(CELL, CELL);
  const BD = 0x6a6aa8, BL = 0x9a9ad8, F = 0xe0e0f4, Y = 0xffd84a;
  p.ellipse(8, 9, 4.2, 4.8, BD);
  p.ellipse(8, 7.5, 3.4, 2.8, F);
  p.ellipse(6.3, 7.4, 1.3, 1.3, Y); p.ellipse(9.8, 7.4, 1.3, 1.3, Y);
  p.set(6, 7, 0x1a1428); p.set(10, 7, 0x1a1428);
  p.set(8, 9, 0xf09030); p.set(8, 10, 0xd07020);
  p.set(5, 4, BD); p.set(11, 4, BD);                                                              // aigrettes
  if (up) { p.rect(1, 4, 3, 3, BL); p.rect(12, 4, 3, 3, BL); }
  else { p.rect(2, 9, 2, 4, BL); p.rect(12, 9, 2, 4, BL); }
  p.hline(6, 7, 14, 0xf09030); p.hline(9, 10, 14, 0xf09030);
  return p.outline(OUTLINE);
}
function drawTorch(flick) {
  const p = new PixelBuffer(CELL, CELL);
  p.vline(8, 7, 15, 0x7a4a24); p.vline(7, 8, 15, 0x5a3418); p.rect(6, 7, 4, 2, 0x4a4a52);
  p.ellipse(8, flick ? 4 : 4.5, 2.2, flick ? 3 : 2.6, 0xff7a20);
  p.ellipse(8, flick ? 4.5 : 5, 1.2, 1.6, 0xffe070);
  p.set(flick ? 9 : 7, 1, 0xffb040);
  return p.outline(OUTLINE);
}
function drawLamp(flick) {
  const p = new PixelBuffer(CELL, CELL);
  p.rect(5, 14, 6, 2, 0x6a6a74); p.rect(7, 7, 2, 7, 0x5a3418);
  p.rect(5, 2, 6, 5, 0x2a2a32); p.rect(6, 3, 4, 3, flick ? 0xffe070 : 0xffd040); p.set(7, 4, 0xfff6c8);
  if (flick) p.set(8, 3, 0xfff6c8);
  p.hline(4, 11, 1, 0x3a3a44); p.hline(6, 9, 0, 0x3a3a44);
  return p.outline(OUTLINE);
}
function drawJellyArmor() {
  const p = new PixelBuffer(CELL, CELL);
  p.ellipse(8, 8, 5, 5.5, 0x6ed85a); p.ellipse(8, 6, 3, 2, 0x9ef08a);
  p.rect(5, 12, 2, 3, 0x5ec84a); p.rect(9, 12, 2, 3, 0x5ec84a);
  p.set(6, 5, 0xe0ffd0); p.set(7, 4, 0xe0ffd0);
  return p.outline(OUTLINE);
}
function drawLavaDrop() {
  const p = new PixelBuffer(CELL, CELL);
  p.ellipse(8, 10, 4, 4, 0xff5a1a); p.ellipse(8, 6, 2, 3, 0xff8a2a); p.set(8, 2, 0xff8a2a);
  p.ellipse(7, 9, 1.4, 1.4, 0xffd060);
  return p.outline(OUTLINE);
}

/* ---------------------------------------------------------------- Peuples jouables et villages (regard à droite) */
/** Copie retournée horizontalement (créatures dessinées tête à gauche, rendues jouables tête à droite). */
function mirrorX(src) {
  const p = new PixelBuffer(src.width, src.height);
  for (let y = 0; y < src.height; y++) for (let x = 0; x < src.width; x++) {
    const i = (y * src.width + x) * 4, j = (y * src.width + (src.width - 1 - x)) * 4;
    for (let k = 0; k < 4; k++) p.data[j + k] = src.data[i + k];
  }
  return p;
}

/** Homme-palmier : tronc annelé, couronne de palmes, noix de coco en guise de tête. */
function drawPalmFolk(step) {
  const p = new PixelBuffer(CELL, CELL);
  const TR = [0x8a5a2e, 0xb07a44], LEAF = [0x2f8a3a, 0x5cc25a], NUT = 0x6a4022, NUTL = 0x946238;
  for (let y = 7; y <= 12; y++) p.hline(6, 9, y, TR[y % 2]);                 // tronc
  const legs = step ? [[5, 13, 14], [9, 13, 15]] : [[6, 13, 15], [9, 13, 15]];
  for (const [x, y0, y1] of legs) p.vline(x, y0, y1, TR[0]);
  p.set(5, 9 + (step ? 0 : 1), TR[1]); p.set(4, 10 + (step ? 0 : 1), TR[1]);  // bras
  p.set(10, 9 + (step ? 1 : 0), TR[1]); p.set(11, 10 + (step ? 1 : 0), TR[1]);
  p.ellipse(8, 5, 2.6, 2.4, NUT); p.set(7, 4, NUTL); p.set(8, 4, NUTL);      // noix de coco
  p.set(7, 5, 0x101010); p.set(9, 5, 0x101010); p.set(8, 6, 0xf0e0c0);       // visage
  [[2, 2], [3, 1], [4, 1], [5, 2], [11, 2], [12, 1], [13, 1], [14, 2], [6, 1], [7, 0], [9, 0], [10, 1]].forEach(([x, y], k) => p.set(x, y + (step && k % 3 === 0 ? 1 : 0), LEAF[k % 2]));
  [[1, 3], [15, 3], [3, 3], [13, 3]].forEach(([x, y]) => p.set(x, y, LEAF[0]));
  return p.outline(OUTLINE);
}

/** Ver de sable : anneaux, gueule ronde. burrow = tête seule sortant d'un monticule. */
function drawSandworm(step, burrow = false) {
  const p = new PixelBuffer(CELL, CELL);
  const W = [0xc89a5a, 0xa8783e], S = [0xe0c890, 0xc8a868], MOUTH = 0x5a1e1e;
  if (burrow) {
    p.ellipse(8, 13.5, 6, 2.4, S[0]); p.hline(3, 13, 14, S[1]);
    p.ellipse(9, 10.5, 2.4, 2.2, W[0]); p.set(10, 10, MOUTH); p.set(11, 10, MOUTH); p.set(9, 9, 0x101010);
    return p.outline(OUTLINE);
  }
  const off = step ? 1 : 0;
  const seg = [[3, 12 - off], [5, 11 + off], [7, 10 - off], [9, 9 + off], [11, 7]];
  seg.forEach(([x, y], k) => p.ellipse(x, y, 1.9, 1.9, W[k % 2]));
  p.ellipse(12.5, 6, 2.4, 2.2, W[0]);                                       // tête
  p.ellipse(14, 6, 1.1, 1.2, MOUTH); p.set(15, 5, 0xf0e0c0); p.set(15, 7, 0xf0e0c0); // gueule, crocs
  p.set(12, 4, 0x101010);
  p.hline(1, 14, 14, S[1]);
  return p.outline(OUTLINE);
}

/** Totem de village : poteau sculpté, masque, plumes. */
function drawTotem() {
  const p = new PixelBuffer(CELL, CELL);
  const WD = [0x7a4a24, 0x9a6232], PAINT = [0xc8402f, 0x2f6fb5, 0xf0b030];
  p.rect(6, 3, 4, 13, WD[0]); p.vline(7, 3, 15, WD[1]);
  p.rect(5, 4, 6, 3, PAINT[0]); p.set(6, 5, 0xffffff); p.set(9, 5, 0xffffff); p.set(7, 6, 0x101010); p.set(8, 6, 0x101010);
  p.rect(5, 8, 6, 2, PAINT[1]); p.hline(6, 9, 11, PAINT[2]);
  p.hline(3, 12, 8, WD[1]); p.set(2, 7, PAINT[2]); p.set(13, 7, PAINT[2]);   // ailes
  [[6, 1], [7, 0], [8, 0], [9, 1]].forEach(([x, y], k) => p.set(x, y, PAINT[k % 3])); // plumes
  p.vline(6, 1, 2, PAINT[2]); p.vline(9, 1, 2, PAINT[0]);
  return p.outline(OUTLINE);
}

function drawCampfire(flick) {
  const p = new PixelBuffer(CELL, CELL);
  const LOG = [0x6a4022, 0x8a5a2e], F = [0xffe27a, 0xffa23a, 0xe8502a];
  p.hline(3, 12, 14, LOG[0]); p.hline(4, 11, 13, LOG[1]);
  p.ellipse(8, 10 - (flick ? 1 : 0), 3, 3.4, F[2]);
  p.ellipse(8, 10.5 - (flick ? 1 : 0), 2, 2.4, F[1]);
  p.ellipse(8 + (flick ? 1 : 0), 11, 1, 1.4, F[0]);
  p.set(flick ? 6 : 10, flick ? 4 : 5, F[1]); p.set(flick ? 10 : 7, 3, F[0]);
  return p.outline(OUTLINE);
}

// Cristal de pouvoir (blanc-gris : teinté par élément au rendu).
function drawCrystal() {
  const p = new PixelBuffer(CELL, CELL);
  const C = [0x8a8aa0, 0xc8c8dc, 0xffffff], ROCK = [0x4a4652, 0x5e5a66];
  p.ellipse(8, 14, 6, 2, ROCK[0]); p.hline(4, 11, 13, ROCK[1]);
  const shard = (x, top, w, h) => { for (let y = 0; y < h; y++) { const hw = Math.max(0, Math.round(w * Math.min(1, (y + 1) / 3))); p.hline(x - hw, x + hw, top + y, C[1]); p.set(x - hw, top + y, C[0]); } p.vline(x, top + 1, top + h - 2, C[2]); };
  shard(8, 2, 2, 11); shard(5, 6, 1, 7); shard(11, 5, 1, 8);
  return p.outline(OUTLINE);
}
// Orbe de sort (blanc : teinté par élément).
function drawOrb(phase) {
  const p = new PixelBuffer(CELL, CELL);
  p.ellipse(8, 8, 5 - phase, 5 - phase, 0xb8b8c8); p.ellipse(8, 8, 3.4 - phase * 0.5, 3.4 - phase * 0.5, 0xe8e8f0); p.ellipse(7, 7, 1.4, 1.4, 0xffffff);
  if (phase) { p.set(2, 8, 0xe8e8f0); p.set(14, 8, 0xe8e8f0); p.set(8, 2, 0xe8e8f0); p.set(8, 14, 0xe8e8f0); }
  return p.outline(OUTLINE);
}
function drawChest() {
  const p = new PixelBuffer(CELL, CELL);
  const W = [0x6a4022, 0x8a5a2e, 0xa8743c], M = [0xc8a84b, 0xf0d070];
  p.rect(2, 6, 12, 9, W[1]); p.rect(2, 4, 12, 3, W[2]); p.hline(2, 13, 7, W[0]); p.hline(2, 13, 14, W[0]);
  p.vline(2, 4, 14, W[0]); p.vline(13, 4, 14, W[0]); p.rect(7, 6, 2, 3, M[0]); p.set(7, 7, M[1]);
  p.vline(5, 4, 14, M[0]); p.vline(10, 4, 14, M[0]);
  return p.outline(OUTLINE);
}
function drawBed() {
  const p = new PixelBuffer(CELL, CELL);
  const W = [0x6a4022, 0x8a5a2e], R = [0xb03a3a, 0xd05a4a], S = [0xe8e2cc, 0xffffff];
  p.rect(1, 8, 14, 4, R[0]); p.hline(1, 14, 8, R[1]); p.rect(1, 6, 4, 3, S[0]); p.hline(1, 4, 6, S[1]);
  p.vline(1, 4, 14, W[0]); p.vline(14, 7, 14, W[0]); p.hline(1, 14, 12, W[1]); p.vline(2, 12, 14, W[0]); p.vline(13, 12, 14, W[0]);
  return p.outline(OUTLINE);
}
// Gemme d'accessoire (blanche : teintée par élément / rang).
function drawGem() {
  const p = new PixelBuffer(CELL, CELL);
  const G = [0x9a9ab0, 0xd0d0e0, 0xffffff], B = [0xc8a84b, 0xf0d070];
  p.ellipse(8, 9, 5, 5, B[0]); p.ellipse(8, 9, 4, 4, B[1]); p.ellipse(8, 9, 3, 3, G[0]); p.ellipse(8, 8.5, 2, 2, G[1]); p.set(7, 7, G[2]);
  p.vline(8, 1, 4, B[0]); p.set(7, 1, B[0]); p.set(9, 1, B[0]);
  return p.outline(OUTLINE);
}

export const SPRITE_ANIMS = Object.freeze({
  hero_idle: { frames: [0, 1], fps: 2 },
  hero_walk: { frames: [2, 3, 4, 5], fps: 9 },
  hero_jump: { frames: [6], fps: 1 },
  hero_swim: { frames: [20, 21], fps: 3 },
  hero_climb: { frames: [22, 23], fps: 6 },
  elder_idle: { frames: [8, 9], fps: 2 },
  slime_bounce: { frames: [10, 11], fps: 4 },
  tree: { frames: [12], fps: 1 },
  bush: { frames: [13], fps: 1 },
  rock: { frames: [14], fps: 1 },
  ore_rock: { frames: [15], fps: 1 },
  stump: { frames: [7], fps: 1 },
  coin_spin: { frames: [16, 17, 18, 19], fps: 8 },
  custom_0: { frames: [24], fps: 1 },
  custom_1: { frames: [25], fps: 1 },
  custom_2: { frames: [26, 27], fps: 4 },
  hero_bones: { frames: [28, 29], fps: 2 },
  item_epee: { frames: [30], fps: 1 },
  item_bouclier: { frames: [31], fps: 1 },
  item_pioche: { frames: [32], fps: 1 },
  item_hache: { frames: [33], fps: 1 },
  item_baguette: { frames: [34], fps: 1 },
  heart: { frames: [35], fps: 1 },
  magic_bolt: { frames: [36, 37], fps: 12 },
  hero_molten: { frames: [38, 39], fps: 3 },
  hero_frozen: { frames: [40, 41], fps: 1.5 },
  blob: { frames: [42, 43], fps: 3 },
  scorpion: { frames: [44, 45], fps: 6 },
  loup: { frames: [46, 47], fps: 7 },
  yeti: { frames: [48, 49], fps: 3 },
  crapaud: { frames: [50, 51], fps: 3 },
  chauve_souris: { frames: [52, 53], fps: 9 },
  crabe: { frames: [54, 55], fps: 5 },
  golem: { frames: [56, 57], fps: 2 },
  bateau: { frames: [58], fps: 1 },
  item_bateau: { frames: [58], fps: 1 },
  cactus: { frames: [59], fps: 1 },
  sapin_neige: { frames: [60], fps: 1 },
  roseaux: { frames: [61], fps: 1 },
  palmier: { frames: [62], fps: 1 },
  champignon: { frames: [63, 64], fps: 1.2 },
  meteore: { frames: [65, 66], fps: 12 },
  morceau_meteorite: { frames: [67], fps: 1 },
  item_metal: { frames: [68], fps: 1 },
  raptor: { frames: [69, 70], fps: 9 },
  triceratops: { frames: [71, 72], fps: 4 },
  trex: { frames: [73, 74], fps: 4 },
  mecha_idle: { frames: [75, 76], fps: 2 },
  mecha_walk: { frames: [77, 78], fps: 6 },
  mecha_punch: { frames: [79], fps: 1 },
  item_mecha: { frames: [80], fps: 1 },
  palmier_homme: { frames: [81], fps: 1 },
  palmier_homme_marche: { frames: [81, 82], fps: 6 },
  ver_sable: { frames: [83, 84], fps: 5 },
  ver_terre: { frames: [85], fps: 1 },
  loup_joueur: { frames: [86], fps: 1 },
  loup_joueur_marche: { frames: [86, 87], fps: 8 },
  totem: { frames: [88], fps: 1 },
  feu_camp: { frames: [89, 90], fps: 6 },
  cristal: { frames: [91], fps: 1 },
  orbe: { frames: [92, 92], fps: 8 },
  coffre: { frames: [93], fps: 1 },
  lit: { frames: [94], fps: 1 },
  gemme: { frames: [95], fps: 1 },
  squelette: { frames: [96, 97], fps: 5 },
  ombrelet: { frames: [98, 99], fps: 4 },
  hibou_lune: { frames: [100, 101], fps: 6 },
  torche: { frames: [102, 103], fps: 7 },
  lampe: { frames: [104, 105], fps: 3 },
  armure_gelee: { frames: [106], fps: 1 },
  goutte_lave: { frames: [107], fps: 1 },
  arbre_jungle: { frames: [108], fps: 1 },
  tigre: { frames: [109, 110], fps: 7 },
  tigre_cache: { frames: [111], fps: 1 },
  grand_squelette: { frames: [112, 113], fps: 4 },
  robot: { frames: [114, 115], fps: 6 },
  robot_dort: { frames: [116], fps: 1 },
  usine: { frames: [117], fps: 1 },
  hangar: { frames: [118], fps: 1 },
  ferraille: { frames: [119], fps: 1 },
  borne: { frames: [120, 121], fps: 2 },
  eclair: { frames: [122], fps: 1 },
});

/* ======================================================================== */
/* Tuiles de blocs                                                         */
/* ======================================================================== */
export const TILES = Object.freeze({
  GRASS_TOP: 0, GRASS_SIDE: 1, DIRT: 2, STONE: 3, COBBLE: 4, PLANKS: 5,
  BRICK: 6, CRATE: 7, WATER: 8, SAND: 9, LEAVES: 10, SNOW: 11,
  CUSTOM_1: 12, CUSTOM_2: 13, CUSTOM_3: 14, LAVA: 15,
  // Monde ouvert (biomes, liquides, grottes)
  QUICKSAND: 16, ICE: 17, MUD: 18, SLIME: 19, FOREST_GRASS: 20, DRY_GRASS: 21, CAVE_STONE: 22, WATERFALL: 23,
  // Lot 6 : jungle, région cybernétique
  JUNGLE_GRASS: 24, METAL: 25, METAL_SIDE: 26,
});

function noiseTile(rng, base, variants) {
  const p = new PixelBuffer(CELL, CELL).fill(base);
  for (let y = 0; y < CELL; y++) {
    for (let x = 0; x < CELL; x++) {
      const r = rng();
      let acc = 0;
      for (const [prob, col] of variants) {
        acc += prob;
        if (r < acc) { p.set(x, y, col); break; }
      }
    }
  }
  return p;
}

const TILE_PAINTERS = [
  /* GRASS_TOP */ (rng) => {
    const p = noiseTile(rng, 0x4c9a3b, [[0.16, 0x3d7f30], [0.1, 0x62b04a]]);
    for (let i = 0; i < 5; i++) {
      const x = (rng() * CELL) | 0, y = (rng() * CELL) | 0;
      p.set(x, y, 0x86c95e); p.set(x, y + 1, 0x62b04a);
    }
    return p;
  },
  /* GRASS_SIDE */ (rng) => {
    const p = noiseTile(rng, 0x7a5232, [[0.15, 0x684426], [0.1, 0x8d6340]]);
    for (let x = 0; x < CELL; x++) {
      const h = 3 + (rng() < 0.5 ? 1 : 0) + (rng() < 0.2 ? 1 : 0);
      for (let y = 0; y < h; y++) p.set(x, y, rng() < 0.2 ? 0x3d7f30 : 0x4c9a3b);
      p.set(x, h, 0x3d7f30);
    }
    return p;
  },
  /* DIRT */ (rng) => {
    const p = noiseTile(rng, 0x7a5232, [[0.15, 0x684426], [0.1, 0x8d6340]]);
    for (let i = 0; i < 4; i++) p.set((rng() * CELL) | 0, (rng() * CELL) | 0, 0x9a9a9a);
    return p;
  },
  /* STONE */ (rng) => {
    const p = noiseTile(rng, 0x7d7f89, [[0.12, 0x6c6e78], [0.1, 0x8f919b]]);
    for (let c = 0; c < 3; c++) {
      let x = (rng() * CELL) | 0, y = (rng() * CELL) | 0;
      for (let s = 0; s < 6; s++) {
        p.set(x, y, 0x55575f);
        x += rng() < 0.5 ? 1 : 0;
        y += rng() < 0.6 ? 1 : -1;
      }
    }
    return p;
  },
  /* COBBLE */ (rng) => {
    const p = new PixelBuffer(CELL, CELL).fill(0x45464d);
    for (let row = 0; row < 4; row++) {
      const off = row % 2 ? 2 : 0;
      for (let col = -1; col < 3; col++) {
        const x0 = col * 6 + off, y0 = row * 4;
        const tone = [0x82848e, 0x767882, 0x8e909a][(rng() * 3) | 0];
        p.rect(x0 + 1, y0 + 1, 4, 2, tone);
        p.set(x0 + 1, y0 + 1, 0xa5a7b0);
      }
    }
    return p;
  },
  /* PLANKS */ (rng) => {
    const p = noiseTile(rng, 0xa0703f, [[0.12, 0x91633a], [0.06, 0xb07c48]]);
    for (let y = 3; y < CELL; y += 4) p.hline(0, CELL - 1, y, 0x6b4625);
    for (let r = 0; r < 4; r++) {
      const sx = (r * 5 + 3) % CELL;
      p.vline(sx, r * 4, r * 4 + 2, 0x6b4625);
      p.set((sx + 2) % CELL, r * 4 + 1, 0x4a2e17);
    }
    return p;
  },
  /* BRICK */ (rng) => {
    const p = new PixelBuffer(CELL, CELL).fill(0x6e5a4a);
    for (let row = 0; row < 4; row++) {
      const off = row % 2 ? 4 : 0;
      for (let col = -1; col < 2; col++) {
        const x0 = col * 8 + off, y0 = row * 4;
        const tone = rng() < 0.3 ? 0x8f3d31 : 0xa4483a;
        p.rect(x0, y0, 7, 3, tone);
        p.hline(x0, x0 + 6, y0, 0xbd5a48);
      }
    }
    return p;
  },
  /* CRATE */ (rng) => {
    const p = noiseTile(rng, 0xb07c48, [[0.1, 0xa0703f]]);
    const D = 0x5e3d20;
    p.rect(0, 0, CELL, 2, D); p.rect(0, CELL - 2, CELL, 2, D);
    p.rect(0, 0, 2, CELL, D); p.rect(CELL - 2, 0, 2, CELL, D);
    for (let i = 2; i < CELL - 2; i++) { p.set(i, i, D); p.set(i + 1, i, D); }
    p.set(1, 1, 0xc9c9c9); p.set(14, 1, 0xc9c9c9); p.set(1, 14, 0xc9c9c9); p.set(14, 14, 0xc9c9c9);
    return p;
  },
  /* WATER */ (rng) => {
    const p = noiseTile(rng, 0x2f6fb0, [[0.1, 0x2a64a0]]);
    for (let i = 0; i < 5; i++) {
      const x = (rng() * 12) | 0, y = (rng() * CELL) | 0;
      p.hline(x, x + 3, y, 0x5a9ad8);
      p.set(x + 1, y, 0x9cc8f0);
    }
    return p;
  },
  /* SAND */ (rng) => noiseTile(rng, 0xd9c38a, [[0.15, 0xc8b077], [0.08, 0xe8d6a2]]),
  /* LEAVES */ (rng) => {
    const p = noiseTile(rng, 0x3f8a35, [[0.2, 0x2f7a35], [0.15, 0x5aa84a]]);
    for (let i = 0; i < 14; i++) p.setRGBA((rng() * CELL) | 0, (rng() * CELL) | 0, 0, 0, 0, 0);
    return p;
  },
  /* SNOW */ (rng) => {
    const p = noiseTile(rng, 0xe8eef5, [[0.12, 0xd2dbe6], [0.06, 0xffffff]]);
    for (let i = 0; i < 4; i++) p.set((rng() * CELL) | 0, (rng() * CELL) | 0, 0xb9c6d6);
    return p;
  },
];

/** Tuiles du monde ouvert (indices 16+). */
const EXTRA_TILE_PAINTERS = [
  /* QUICKSAND */ (rng) => {
    const p = noiseTile(rng, 0xc9a866, [[0.16, 0xb08e52], [0.08, 0xdcc084]]);
    for (let r = 2; r < 8; r += 2.5) for (let a = 0; a < 24; a++) {
      const t = (a / 24) * Math.PI * 2;
      p.set(8 + Math.cos(t) * r, 8 + Math.sin(t) * r * 0.8, 0x9a7a44);
    }
    return p;
  },
  /* ICE */ (rng) => {
    const p = noiseTile(rng, 0xbfe3f7, [[0.1, 0xa8d4ee], [0.05, 0xe8f7ff]]);
    for (let i = 0; i < 3; i++) { const x = (rng() * 10) | 0, y = (rng() * 12) | 0; for (let k = 0; k < 5; k++) p.set(x + k, y + k, 0xf4fbff); }
    p.hline(0, 3, 13, 0x8cc0e0); p.hline(9, 14, 4, 0x8cc0e0);
    return p;
  },
  /* MUD */ (rng) => {
    const p = noiseTile(rng, 0x5a4a2e, [[0.18, 0x4a3c24], [0.1, 0x6e5c3a]]);
    for (let i = 0; i < 4; i++) p.ellipse(rng() * 14 + 1, rng() * 14 + 1, 1.4, 0.9, 0x3e5a2a);
    return p;
  },
  /* SLIME */ (rng) => {
    const p = noiseTile(rng, 0x5ec84a, [[0.14, 0x4aa83a], [0.08, 0x8ae86a]]);
    for (let i = 0; i < 6; i++) { const x = (rng() * 14) | 0, y = (rng() * 14) | 0; p.set(x, y, 0xd8ffc0); p.set(x + 1, y, 0xb0f090); }
    return p;
  },
  /* FOREST_GRASS */ (rng) => {
    const p = noiseTile(rng, 0x2f7030, [[0.18, 0x245a26], [0.1, 0x3e8a3a]]);
    for (let i = 0; i < 4; i++) p.set((rng() * CELL) | 0, (rng() * CELL) | 0, 0x6a4a2a);
    return p;
  },
  /* DRY_GRASS */ (rng) => {
    const p = noiseTile(rng, 0xa8a050, [[0.16, 0x8e8a40], [0.1, 0xc2b868]]);
    for (let i = 0; i < 6; i++) { const x = (rng() * CELL) | 0, y = (rng() * 14) | 0; p.set(x, y, 0xd8cc80); p.set(x, y + 1, 0x8e8a40); }
    return p;
  },
  /* CAVE_STONE */ (rng) => {
    const p = noiseTile(rng, 0x3a3640, [[0.18, 0x2c2832], [0.08, 0x4a4652]]);
    for (let i = 0; i < 3; i++) p.set((rng() * CELL) | 0, (rng() * CELL) | 0, 0x7af0d8);
    return p;
  },
  /* WATERFALL */ (rng) => {
    const p = new PixelBuffer(CELL, CELL).fill(0x3a82c8);
    for (let x = 0; x < CELL; x++) {
      const o = (rng() * CELL) | 0, len = 3 + ((rng() * 6) | 0);
      for (let k = 0; k < len; k++) p.set(x, (o + k) % CELL, x % 3 ? 0x6aaee8 : 0xc8e8ff);
    }
    return p;
  },
  /* JUNGLE_GRASS */ (rng) => {
    const p = noiseTile(rng, 0x1f6a2e, [[0.2, 0x175a24], [0.12, 0x2f8a3a]]);
    for (let i = 0; i < 4; i++) { const x = (rng() * 14) | 0, y = (rng() * 14) | 0; p.set(x, y, 0x5cc060); p.set(x + 1, y + 1, 0x2f8a3a); }
    return p;
  },
  /* METAL */ (rng) => {
    const p = noiseTile(rng, 0x8a94a4, [[0.08, 0x7a8494], [0.05, 0x9aa4b4]]);
    p.hline(0, CELL - 1, 0, 0x5a6474); p.vline(0, 0, CELL - 1, 0x5a6474);
    for (const [x, y] of [[2, 2], [13, 2], [2, 13], [13, 13]]) p.set(x, y, 0xc8ced8);
    const y = 4 + ((rng() * 8) | 0);
    p.hline(3, 12, y, 0x3aa0b0); p.vline(12, y, 12, 0x3aa0b0); p.set(12, 12, 0x5af0ff);   // circuit
    return p;
  },
  /* METAL_SIDE */ (rng) => {
    const p = noiseTile(rng, 0x5a6474, [[0.08, 0x4a5464], [0.05, 0x6a7484]]);
    p.hline(0, CELL - 1, 0, 0x8a94a4); p.hline(0, CELL - 1, 8, 0x4a5464);
    p.set(3, 4, 0xc8ced8); p.set(12, 4, 0xc8ced8); p.set(3, 12, 0xc8ced8); p.set(12, 12, 0xc8ced8);
    return p;
  },
];

function customTile(rng, i) {
  const p = new PixelBuffer(CELL, CELL).fill(0x2a2a33);
  for (let y = 0; y < CELL; y++) for (let x = 0; x < CELL; x++) if (((x >> 2) + (y >> 2) + i) % 2) p.set(x, y, 0x3a3a46);
  p.hline(0, CELL - 1, 0, 0xc8a84b); p.vline(0, 0, CELL - 1, 0xc8a84b);
  return p;
}

/* ======================================================================== */
/* Atlas                                                                    */
/* ======================================================================== */
export class Atlas {
  /**
   * @param {PixelBuffer} buffer
   * @param {number} cell taille d'une cellule en pixels
   */
  constructor(buffer, cell) {
    this.buffer = buffer;
    this.cell = cell;
    this.cols = buffer.width / cell;
    this.rows = buffer.height / cell;
    this.canvas = null;
    this.ctx2d = null;
    this.texture = null;
  }
  get cellCount() { return this.cols * this.rows; }
  cellXY(index) { return [(index % this.cols) * this.cell, Math.floor(index / this.cols) * this.cell]; }
  /** UV [u0, v0, u1, v1] d'une cellule ; v0 = haut (texture non retournée). */
  frameUV(index, out = new Float32Array(4)) {
    const [x, y] = this.cellXY(index);
    const W = this.buffer.width, H = this.buffer.height, e = 0.01;
    out[0] = (x + e) / W; out[1] = (y + e) / H;
    out[2] = (x + this.cell - e) / W; out[3] = (y + this.cell - e) / H;
    return out;
  }
  /** Crée le canvas 2D miroir (source de la texture WebGL). */
  toCanvas(doc = globalThis.document) {
    const c = doc.createElement('canvas');
    c.width = this.buffer.width;
    c.height = this.buffer.height;
    this.canvas = c;
    this.ctx2d = c.getContext('2d', { willReadFrequently: true });
    this.syncCanvas(0, 0, c.width, c.height);
    return c;
  }
  syncCanvas(x, y, w, h) {
    if (!this.ctx2d) return;
    const img = new ImageData(this.buffer.region(x, y, w, h), w, h);
    this.ctx2d.putImageData(img, x, y);
  }
  readCell(index) {
    const [x, y] = this.cellXY(index);
    return this.buffer.region(x, y, this.cell, this.cell);
  }
  /** Écrit une cellule dans le buffer, le canvas et la texture GPU (texSubImage2D). */
  writeCell(index, rgba, renderer) {
    const [x, y] = this.cellXY(index);
    this.buffer.writeRegion(x, y, this.cell, this.cell, rgba);
    this.syncCanvas(x, y, this.cell, this.cell);
    if (renderer && this.texture) renderer.updateTextureRegion(this.texture, x, y, this.cell, this.cell, rgba);
  }
}

export function generateSpriteAtlas(seed = 1337) {
  const rng = mulberry32(seed);
  const buf = new PixelBuffer(CELL * 8, CELL * 16); // 128 cellules : 0–63 historiques, 64+ extensions (108–127 libres)
  const put = (i, p) => buf.blit(p, (i % 8) * CELL, Math.floor(i / 8) * CELL);
  put(0, drawHero({ bob: 0 }));
  put(1, drawHero({ bob: 1 }));
  for (let ph = 0; ph < 4; ph++) put(2 + ph, drawHero({ bob: ph % 2, phase: ph }));
  put(6, drawHero({ bob: 0, jump: true }));
  put(8, drawElder(0));
  put(9, drawElder(1));
  put(10, drawSlime(false));
  put(11, drawSlime(true));
  put(12, drawTree(rng));
  put(13, drawBush(rng));
  [4.5, 3, 1, 3].forEach((rx, k) => put(16 + k, drawCoin(rx)));
  put(7, drawStump());
  put(14, drawRock(rng, false));
  put(15, drawRock(rng, true));
  put(20, drawHeroSwim(false));
  put(21, drawHeroSwim(true));
  put(22, drawHeroClimb(false));
  put(23, drawHeroClimb(true));
  put(28, drawBones(false));
  put(29, drawBones(true));
  put(30, drawSword());
  put(31, drawShield());
  put(32, drawTool('pickaxe'));
  put(33, drawTool('axe'));
  put(34, drawWand());
  put(35, drawHeart());
  put(36, drawBolt(false));
  put(37, drawBolt(true));
  put(38, drawMoltenStatue(false));
  put(39, drawMoltenStatue(true));
  put(40, drawFrozen(false));
  put(41, drawFrozen(true));
  put(42, drawBlob(false)); put(43, drawBlob(true));
  put(44, drawScorpion(false)); put(45, drawScorpion(true));
  put(46, drawWolf(false)); put(47, drawWolf(true));
  put(48, drawYeti(false)); put(49, drawYeti(true));
  put(50, drawToad(false)); put(51, drawToad(true));
  put(52, drawBat(false)); put(53, drawBat(true));
  put(54, drawCrab(false)); put(55, drawCrab(true));
  put(56, drawGolem(false)); put(57, drawGolem(true));
  put(58, drawBoat());
  put(59, drawCactus(rng));
  put(60, drawSnowPine());
  put(61, drawReeds(rng));
  put(62, drawPalm());
  put(63, drawGlowShroom(false)); put(64, drawGlowShroom(true));
  put(65, drawMeteor(false)); put(66, drawMeteor(true));
  put(67, drawMeteorChunk());
  put(68, drawMetal());
  put(69, drawRaptor(false)); put(70, drawRaptor(true));
  put(71, drawTriceratops(false)); put(72, drawTriceratops(true));
  put(73, drawTRex(false)); put(74, drawTRex(true));
  for (let k = 0; k < 5; k++) put(75 + k, drawMecha(k));
  put(80, drawMechaIcon());
  put(81, drawPalmFolk(false)); put(82, drawPalmFolk(true));
  put(83, drawSandworm(false)); put(84, drawSandworm(true)); put(85, drawSandworm(false, true));
  put(86, mirrorX(drawWolf(false))); put(87, mirrorX(drawWolf(true)));
  put(88, drawTotem());
  put(89, drawCampfire(false)); put(90, drawCampfire(true));
  put(91, drawCrystal()); put(92, drawOrb(0)); put(93, drawChest()); put(94, drawBed()); put(95, drawGem());
  put(96, drawSkeleton(false)); put(97, drawSkeleton(true));
  put(98, drawShadeling(false)); put(99, drawShadeling(true));
  put(100, drawMoonOwl(false)); put(101, drawMoonOwl(true));
  put(102, drawTorch(false)); put(103, drawTorch(true));
  put(104, drawLamp(false)); put(105, drawLamp(true));
  put(106, drawJellyArmor()); put(107, drawLavaDrop());
  put(108, drawJungleTree(mulberry32(seed + 108)));
  put(109, drawTiger(false)); put(110, drawTiger(true)); put(111, drawTigerHidden(mulberry32(seed + 111)));
  put(112, drawBigSkeleton(false)); put(113, drawBigSkeleton(true));
  put(114, drawRobotFolk(2)); put(115, drawRobotFolk(3)); put(116, drawRobotFolk(0, true));
  put(117, drawFactory()); put(118, drawHangar()); put(119, drawScrap());
  put(120, drawBeacon(true)); put(121, drawBeacon(false)); put(122, drawThunder());
  const atlas = new Atlas(buf, CELL);
  // Copie mutable : le Studio ajoute / renomme des cycles à l'exécution.
  atlas.anims = Object.fromEntries(Object.entries(SPRITE_ANIMS).map(([k, a]) => [k, { frames: [...a.frames], fps: a.fps }]));
  return atlas;
}

export function generateTileAtlas(seed = 4242) {
  const buf = new PixelBuffer(CELL * 4, CELL * 8); // 32 tuiles : 0–15 historiques, 16+ monde ouvert
  for (let i = 0; i < 32; i++) {
    const rng = mulberry32(seed + i * 7919);
    const extra = EXTRA_TILE_PAINTERS[i - 16];
    const p = i < TILE_PAINTERS.length ? TILE_PAINTERS[i](rng) : extra ? extra(rng) : customTile(rng, i);
    buf.blit(p, (i % 4) * CELL, Math.floor(i / 4) * CELL);
  }
  return new Atlas(buf, CELL);
}

/** Échantillonne l'animation : retourne l'indice de cellule pour un temps t. */
export function animFrame(anims, name, t) {
  const a = anims[name];
  if (!a) return 0;
  const n = a.frames.length;
  return a.frames[n === 1 ? 0 : Math.floor(t * a.fps) % n];
}
