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
});

/* ======================================================================== */
/* Tuiles de blocs                                                         */
/* ======================================================================== */
export const TILES = Object.freeze({
  GRASS_TOP: 0, GRASS_SIDE: 1, DIRT: 2, STONE: 3, COBBLE: 4, PLANKS: 5,
  BRICK: 6, CRATE: 7, WATER: 8, SAND: 9, LEAVES: 10, SNOW: 11,
  CUSTOM_1: 12, CUSTOM_2: 13, CUSTOM_3: 14, LAVA: 15,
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
  const buf = new PixelBuffer(CELL * 8, CELL * 8);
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
  const atlas = new Atlas(buf, CELL);
  // Copie mutable : le Studio ajoute / renomme des cycles à l'exécution.
  atlas.anims = Object.fromEntries(Object.entries(SPRITE_ANIMS).map(([k, a]) => [k, { frames: [...a.frames], fps: a.fps }]));
  return atlas;
}

export function generateTileAtlas(seed = 4242) {
  const buf = new PixelBuffer(CELL * 4, CELL * 4);
  for (let i = 0; i < 16; i++) {
    const rng = mulberry32(seed + i * 7919);
    const p = i < TILE_PAINTERS.length ? TILE_PAINTERS[i](rng) : customTile(rng, i);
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
