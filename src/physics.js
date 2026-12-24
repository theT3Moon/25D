// physics.js — Gravité + collisions AABB déterministes.
// - Pas fixe (1/60 s) avec accumulateur : résultat identique quel que soit le framerate.
// - Résolution axe par axe (X, puis Z, puis Y) : pas d'ambiguïté de normale aux coins.
// - Broadphase : hachage spatial uniforme des AABB statiques (clé entière 30 bits).
// - Step-up : franchissement automatique des marches ≤ stepHeight.

import { clamp } from './math.js';

const SKIN = 1e-4;
const CELL = 2;
const BIAS = 512;

const cellKey = (x, y, z) => ((x + BIAS) * 1024 + (y + BIAS)) * 1024 + (z + BIAS);

/** Corps dynamique ancré aux pieds : AABB = [x±r, y..y+h, z±r]. */
export class Body {
  constructor(position, { radius = 0.3, height = 0.9, dynamic = true, gravityScale = 1 } = {}) {
    this.position = position;              // référence partagée avec l'entité
    this.prev = new Float32Array(position);
    this.velocity = new Float32Array(3);
    this.radius = radius;
    this.height = height;
    this.dynamic = dynamic;
    this.gravityScale = gravityScale;
    this.onGround = false;
    this.groundTime = 0;                   // temps depuis le dernier contact sol (coyote time)
    this.stepHeight = 0.55;
    this.owner = null;
    // Dernier contact latéral du pas courant (lu par l'escalade) : axe 0|2, sens ±1, boîte touchée.
    this.wallAxis = -1;
    this.wallDir = 0;
    this.wallBox = null;
  }
}

export class Physics {
  constructor() {
    this.gravity = -30;
    this.fixedDt = 1 / 60;
    this.maxSubSteps = 6;
    this.terminalVelocity = 28;
    this.killY = -25;
    this.accumulator = 0;
    this.statics = new Map();   // id → box
    this.grid = new Map();      // cellKey → box[]
    this.gridDirty = true;
    this.bodies = [];
    this._stamp = 0;
    this._candidates = [];
    /** Fournisseurs de statiques à la demande (terrain par cellules) : (minX..maxZ, out, purpose) → pousse des boîtes. */
    this.providers = new Set();
    this.onFall = null;         // (body) => void
    this.stepCount = 0;
  }

  // -------------------------------------------------------------- Statiques
  setStatic(id, min, max, owner = null) {
    this.statics.set(id, {
      id, owner, stamp: 0,
      min: Float32Array.from(min), max: Float32Array.from(max),
    });
    this.gridDirty = true;
  }
  removeStatic(id) { if (this.statics.delete(id)) this.gridDirty = true; }
  clearStatics() { this.statics.clear(); this.gridDirty = true; }

  /**
   * Ajoute un fournisseur de collisions générées à la demande (pas de boîte stockée : coût proportionnel à la zone).
   * fn(minX, minY, minZ, maxX, maxY, maxZ, out, purpose) pousse des objets { min, max, owner } dans out.
   * purpose = 'collide' (corps, requêtes) ou 'ray' (raycast caméra / visée).
   */
  addProvider(fn) { this.providers.add(fn); return () => this.providers.delete(fn); }

  _rebuildGrid() {
    this.grid.clear();
    for (const box of this.statics.values()) {
      const x0 = Math.floor(box.min[0] / CELL), x1 = Math.floor(box.max[0] / CELL);
      const y0 = Math.floor(box.min[1] / CELL), y1 = Math.floor(box.max[1] / CELL);
      const z0 = Math.floor(box.min[2] / CELL), z1 = Math.floor(box.max[2] / CELL);
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
        const k = cellKey(x, y, z);
        let list = this.grid.get(k);
        if (!list) { list = []; this.grid.set(k, list); }
        list.push(box);
      }
    }
    this.gridDirty = false;
  }

  /** Remplit et retourne this._candidates avec les boîtes statiques touchant la région (dédoublonnées). */
  query(minX, minY, minZ, maxX, maxY, maxZ, purpose = 'collide') {
    if (this.gridDirty) this._rebuildGrid();
    const out = this._candidates;
    out.length = 0;
    const stamp = ++this._stamp;
    const x0 = Math.floor(minX / CELL), x1 = Math.floor(maxX / CELL);
    const y0 = Math.floor(minY / CELL), y1 = Math.floor(maxY / CELL);
    const z0 = Math.floor(minZ / CELL), z1 = Math.floor(maxZ / CELL);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
      const list = this.grid.get(cellKey(x, y, z));
      if (!list) continue;
      for (let i = 0; i < list.length; i++) {
        const b = list[i];
        if (b.stamp === stamp) continue;
        b.stamp = stamp;
        if (b.max[0] > minX && b.min[0] < maxX && b.max[1] > minY && b.min[1] < maxY && b.max[2] > minZ && b.min[2] < maxZ) {
          out.push(b);
        }
      }
    }
    for (const fn of this.providers) fn(minX, minY, minZ, maxX, maxY, maxZ, out, purpose);
    return out;
  }

  /**
   * Raycast contre les statiques (slab test sur la broadphase du segment).
   * @returns {number|null} distance du premier impact
   */
  raycast(o, d, maxDist) {
    const ex = o[0] + d[0] * maxDist, ey = o[1] + d[1] * maxDist, ez = o[2] + d[2] * maxDist;
    const boxes = this.query(
      Math.min(o[0], ex), Math.min(o[1], ey), Math.min(o[2], ez),
      Math.max(o[0], ex), Math.max(o[1], ey), Math.max(o[2], ez), 'ray',
    );
    let best = null;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      let tmin = 0, tmax = maxDist, ok = true;
      for (let a = 0; a < 3 && ok; a++) {
        if (Math.abs(d[a]) < 1e-8) {
          if (o[a] < b.min[a] || o[a] > b.max[a]) ok = false;
        } else {
          const inv = 1 / d[a];
          let t1 = (b.min[a] - o[a]) * inv, t2 = (b.max[a] - o[a]) * inv;
          if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
          if (t1 > tmin) tmin = t1;
          if (t2 < tmax) tmax = t2;
          if (tmin > tmax) ok = false;
        }
      }
      if (ok && (best === null || tmin < best)) best = tmin;
    }
    return best;
  }

  /** Hauteur du premier sol sous (x, y, z) dans la limite maxDrop ; null sinon. */
  groundBelow(x, y, z, maxDrop = 20, r = 0.05) {
    const boxes = this.query(x - r, y - maxDrop, z - r, x + r, y + 0.01, z + r);
    let best = null;
    for (let i = 0; i < boxes.length; i++) {
      const top = boxes[i].max[1];
      if (top <= y + 0.01 && (best === null || top > best)) best = top;
    }
    return best;
  }

  // -------------------------------------------------------------- Corps
  addBody(body) { if (!this.bodies.includes(body)) this.bodies.push(body); return body; }
  removeBody(body) {
    const i = this.bodies.indexOf(body);
    if (i >= 0) this.bodies.splice(i, 1);
  }
  clearBodies() { this.bodies.length = 0; }

  /** Avance la simulation ; retourne alpha ∈ [0,1] pour l'interpolation de rendu. */
  step(dt) {
    this.accumulator += dt;
    let n = 0;
    // Contact mural agrégé sur tous les sous-pas de la frame : après un premier sous-pas bloqué
    // (vitesse annulée), les suivants ne re-détectent pas le mur — on ne l'efface donc qu'une fois par frame.
    if (this.accumulator >= this.fixedDt) for (let i = 0; i < this.bodies.length; i++) this.bodies[i].wallBox = null;
    while (this.accumulator >= this.fixedDt && n < this.maxSubSteps) {
      this._tick(this.fixedDt);
      this.accumulator -= this.fixedDt;
      n++;
    }
    if (n === this.maxSubSteps) this.accumulator = 0; // spirale de la mort évitée
    return clamp(this.accumulator / this.fixedDt, 0, 1);
  }

  /** Recale prev = position (téléportation, mode édition). */
  syncPrev() { for (const b of this.bodies) b.prev.set(b.position); }

  _tick(h) {
    this.stepCount++;
    for (let i = 0; i < this.bodies.length; i++) {
      const b = this.bodies[i];
      b.prev.set(b.position);
      if (!b.dynamic) continue;
      const v = b.velocity;
      v[1] = Math.max(v[1] + this.gravity * b.gravityScale * h, -this.terminalVelocity);
      const wasGrounded = b.onGround;
      b.onGround = false;
      this._moveHorizontal(b, 0, v[0] * h, wasGrounded);
      this._moveHorizontal(b, 2, v[2] * h, wasGrounded);
      this._moveVertical(b, v[1] * h);
      b.groundTime = b.onGround ? 0 : b.groundTime + h;
      if (b.position[1] < this.killY && this.onFall) this.onFall(b);
    }
  }

  _overlaps(b) {
    const p = b.position, r = b.radius;
    return this.query(p[0] - r, p[1], p[2] - r, p[0] + r, p[1] + b.height, p[2] + r);
  }

  _moveHorizontal(b, axis, delta, grounded) {
    if (delta === 0) return;
    const p = b.position;
    const before = p[axis];
    p[axis] += delta;
    let hits = this._overlaps(b);
    if (hits.length === 0) return;

    // Tentative de step-up : on soulève, on vérifie que l'espace est libre, puis on redescend au contact.
    if (grounded && b.stepHeight > 0) {
      const y0 = p[1];
      let maxTop = -Infinity;
      for (let i = 0; i < hits.length; i++) maxTop = Math.max(maxTop, hits[i].max[1]);
      const rise = maxTop - y0;
      if (rise > 0 && rise <= b.stepHeight) {
        p[1] = maxTop + SKIN;
        if (this._overlaps(b).length === 0) {
          b.onGround = true;
          return;
        }
        p[1] = y0;
        hits = this._overlaps(b);
      }
    }

    let tallest = hits[0];
    for (let i = 1; i < hits.length; i++) if (hits[i].max[1] > tallest.max[1]) tallest = hits[i];
    b.wallAxis = axis;
    b.wallDir = delta > 0 ? 1 : -1;
    b.wallBox = tallest;
    for (let i = 0; i < hits.length; i++) {
      const box = hits[i];
      if (delta > 0) p[axis] = Math.min(p[axis], box.min[axis] - b.radius - SKIN);
      else p[axis] = Math.max(p[axis], box.max[axis] + b.radius + SKIN);
    }
    // Garde-fou : ne jamais reculer au-delà de la position d'origine (pénétrations initiales).
    if ((delta > 0 && p[axis] < before) || (delta < 0 && p[axis] > before)) p[axis] = before;
    b.velocity[axis] = 0;
  }

  _moveVertical(b, delta) {
    if (delta === 0) return;
    const p = b.position;
    p[1] += delta;
    const hits = this._overlaps(b);
    if (hits.length === 0) return;
    if (delta < 0) {
      let top = -Infinity;
      for (let i = 0; i < hits.length; i++) top = Math.max(top, hits[i].max[1]);
      p[1] = top + SKIN;
      b.onGround = true;
    } else {
      let bottom = Infinity;
      for (let i = 0; i < hits.length; i++) bottom = Math.min(bottom, hits[i].min[1]);
      p[1] = bottom - b.height - SKIN;
    }
    b.velocity[1] = 0;
  }
}
