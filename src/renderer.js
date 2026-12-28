// renderer.js — Backend WebGL2 pur.
// Pipeline : [FBO basse résolution : blocs → ombres → sprites → lignes] → blit/post-FX → écran.
// Toutes les primitives sont instanciées : 1 draw call par famille, quelle que soit la scène.
// Couches de blocs (createBlockLayer) : tampons statiques par morceau (terrain du monde ouvert), testés contre
// le tronc de vision avant chaque draw — seule la couche modifiée est re-téléversée.

import {
  WORLD_VS, WORLD_FS, SPRITE_VS, SPRITE_FS, SHADOW_VS, SHADOW_FS,
  LINE_VS, LINE_FS, BLIT_VS, BLIT_FS,
} from './shaders.js';

export const STRIDE = Object.freeze({ block: 13, sprite: 14, shadow: 4, line: 7 });

/** Tampon Float32 extensible (doublement géométrique, aucune réallocation en régime stable). */
export class InstanceBuffer {
  constructor(stride, initialCapacity = 64) {
    this.stride = stride;
    this.capacity = initialCapacity;
    this.data = new Float32Array(stride * initialCapacity);
    this.count = 0;
  }
  reset() { this.count = 0; }
  /** Réserve une instance et retourne l'offset (en floats) où écrire. */
  alloc() {
    if (this.count >= this.capacity) {
      this.capacity *= 2;
      const next = new Float32Array(this.stride * this.capacity);
      next.set(this.data);
      this.data = next;
    }
    return this.count++ * this.stride;
  }
  push(...values) {
    const o = this.alloc();
    for (let i = 0; i < values.length; i++) this.data[o + i] = values[i];
    return o;
  }
}

export class ShaderError extends Error {
  constructor(label, log, source) {
    const lines = source.split('\n');
    const annotated = log.replace(/ERROR:\s*\d+:(\d+):/g, (m, ln) => {
      const n = parseInt(ln, 10);
      return `${m} « ${(lines[n - 1] ?? '').trim()} »`;
    });
    super(`[${label}] ${annotated}`);
    this.name = 'ShaderError';
    this.label = label;
  }
}

function compileShader(gl, type, source, label) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, source);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS) && !gl.isContextLost()) {
    const log = gl.getShaderInfoLog(sh) || 'erreur inconnue';
    gl.deleteShader(sh);
    throw new ShaderError(`${label}:${type === gl.VERTEX_SHADER ? 'vs' : 'fs'}`, log, source);
  }
  return sh;
}

/** Compile et linke un programme ; retourne { program, u } où u[nom] = location. */
export function createProgram(gl, vsSrc, fsSrc, label) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc, label);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc, label);
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    const log = gl.getProgramInfoLog(program) || 'link échoué';
    gl.deleteProgram(program);
    throw new ShaderError(`${label}:link`, log, '');
  }
  const u = Object.create(null);
  const n = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) || 0;
  for (let i = 0; i < n; i++) {
    const info = gl.getActiveUniform(program, i);
    const name = info.name.replace(/\[0\]$/, '');
    u[name] = gl.getUniformLocation(program, info.name);
  }
  return { program, u, label };
}

/** Cube unité : 24 sommets (normales franches par face), 36 indices. Faces CCW vues de l'extérieur. */
function buildCube() {
  // [normale, tangente u, tangente v, faceId] avec u × v = n
  const faces = [
    [[0, 1, 0], [0, 0, 1], [1, 0, 0], 0],
    [[0, -1, 0], [1, 0, 0], [0, 0, 1], 2],
    [[1, 0, 0], [0, 1, 0], [0, 0, 1], 1],
    [[-1, 0, 0], [0, 0, 1], [0, 1, 0], 1],
    [[0, 0, 1], [1, 0, 0], [0, 1, 0], 1],
    [[0, 0, -1], [0, 1, 0], [1, 0, 0], 1],
  ];
  const verts = [];
  const idx = [];
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  faces.forEach(([n, u, v, face], fi) => {
    for (const [cu, cv] of corners) {
      const p = [0, 1, 2].map((k) => n[k] * 0.5 + u[k] * 0.5 * cu + v[k] * 0.5 * cv);
      let uv;
      if (face !== 1) uv = [p[0] + 0.5, p[2] + 0.5];
      else if (Math.abs(n[0]) > 0.5) uv = [n[0] > 0 ? 0.5 - p[2] : p[2] + 0.5, 0.5 - p[1]];
      else uv = [n[2] > 0 ? p[0] + 0.5 : 0.5 - p[0], 0.5 - p[1]];
      verts.push(p[0], p[1], p[2], n[0], n[1], n[2], uv[0], uv[1], face);
    }
    const b = fi * 4;
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  });
  return { verts: new Float32Array(verts), idx: new Uint16Array(idx) };
}

export class Renderer {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{pixelHeight?: number}} [opts] pixelHeight = hauteur interne cible (0 = natif)
   */
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.pixelHeight = opts.pixelHeight ?? 270;
    this.textures = new Set();
    this.postDef = null;
    this.post = null;
    this.lost = false;
    this.stats = { drawCalls: 0, instances: 0 };
    this.internal = { w: 1, h: 1, scale: 1 };
    this.viewport = { x: 0, y: 0, w: 1, h: 1 };
    this.cssViewport = { x: 0, y: 0, w: 1, h: 1 };
    this._blockSource = null;
    this._blockCount = 0;
    this._onRestore = [];
    this.layers = new Set();
    this._planes = new Float32Array(24);

    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.lost = true;
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this._initGL();
      for (const t of this.textures) this._uploadTexture(t);
      if (this.postDef) {
        try { this.setPostProcess(this.postDef); } catch { this.setPostProcess(null); }
      }
      if (this._blockSource) this.setBlocks(this._blockSource);
      for (const L of this.layers) { this._allocLayer(L); if (L.data) this._uploadLayer(L); }
      this.lost = false;
      for (const fn of this._onRestore) fn();
    });
    this._initGL();
  }

  onContextRestored(fn) { this._onRestore.push(fn); }

  _initGL() {
    const gl = this.canvas.getContext('webgl2', {
      antialias: false, alpha: false, depth: false, stencil: false,
      premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('WebGL2 indisponible sur ce navigateur / GPU.');
    this.gl = gl;
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

    this.progWorld = createProgram(gl, WORLD_VS, WORLD_FS, 'world');
    this.progSprite = createProgram(gl, SPRITE_VS, SPRITE_FS, 'sprite');
    this.progShadow = createProgram(gl, SHADOW_VS, SHADOW_FS, 'shadow');
    this.progLine = createProgram(gl, LINE_VS, LINE_FS, 'line');
    this.progBlit = createProgram(gl, BLIT_VS, BLIT_FS, 'blit');

    // --- Blocs ---
    const cube = buildCube();
    this.vaoBlock = gl.createVertexArray();
    gl.bindVertexArray(this.vaoBlock);
    const cubeVBO = gl.createBuffer();
    this.cubeVBO = cubeVBO;
    gl.bindBuffer(gl.ARRAY_BUFFER, cubeVBO);
    gl.bufferData(gl.ARRAY_BUFFER, cube.verts, gl.STATIC_DRAW);
    const cs = 9 * 4;
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, cs, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, cs, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, cs, 24);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 1, gl.FLOAT, false, cs, 32);
    const cubeIBO = gl.createBuffer();
    this.cubeIBO = cubeIBO;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, cubeIBO);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, cube.idx, gl.STATIC_DRAW);
    this.blockVBO = this._instanceVBO([[4, 3], [5, 3], [6, 3], [7, 4]], STRIDE.block);
    gl.bindVertexArray(null);
    this.blockCap = 0;

    // --- Quad billboard ---
    const quadIdx = new Uint16Array([0, 1, 2, 0, 2, 3]);
    this.vaoSprite = gl.createVertexArray();
    gl.bindVertexArray(this.vaoSprite);
    const spriteQuad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, spriteQuad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, 0, 0.5, 0, 0.5, 1, -0.5, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    const quadIBO = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, quadIBO);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, quadIdx, gl.STATIC_DRAW);
    this.spriteVBO = this._instanceVBO([[1, 3], [2, 2], [3, 4], [4, 4], [5, 1]], STRIDE.sprite);
    gl.bindVertexArray(null);
    this.spriteCap = 0;

    // --- Ombres (quad horizontal) ---
    this.vaoShadow = gl.createVertexArray();
    gl.bindVertexArray(this.vaoShadow);
    const shadowQuad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, shadowQuad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, -1, 1, 1, 1, 1, -1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    const shadowIBO = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, shadowIBO);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, quadIdx, gl.STATIC_DRAW);
    this.shadowVBO = this._instanceVBO([[1, 4]], STRIDE.shadow);
    gl.bindVertexArray(null);
    this.shadowCap = 0;

    // --- Lignes ---
    this.vaoLine = gl.createVertexArray();
    gl.bindVertexArray(this.vaoLine);
    this.lineVBO = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineVBO);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);
    gl.bindVertexArray(null);
    this.lineCap = 0;

    this.vaoEmpty = gl.createVertexArray();
    this.fbo = null;
    this.fboW = 0;
    this.fboH = 0;
    this.blockCap = 0;
  }

  /** Crée un VBO d'instances et déclare ses attributs (divisor = 1) sur le VAO courant. */
  _instanceVBO(layout, stride) {
    const gl = this.gl;
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    let off = 0;
    for (const [loc, size] of layout) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride * 4, off * 4);
      gl.vertexAttribDivisor(loc, 1);
      off += size;
    }
    return vbo;
  }

  /** Upload avec orphaning quand la capacité est dépassée ; bufferSubData sinon. */
  _upload(vbo, capKey, buf) {
    const gl = this.gl;
    const floats = buf.count * buf.stride;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    if (floats > this[capKey]) {
      let cap = Math.max(256, this[capKey]);
      while (cap < floats) cap *= 2;
      gl.bufferData(gl.ARRAY_BUFFER, cap * 4, gl.DYNAMIC_DRAW);
      this[capKey] = cap;
    }
    if (floats > 0) gl.bufferSubData(gl.ARRAY_BUFFER, 0, buf.data, 0, floats);
  }

  // ------------------------------------------------------------------ Textures
  /**
   * @param {HTMLCanvasElement|ImageData|{width:number,height:number,data:Uint8ClampedArray}} source
   */
  createTexture(source, label = 'tex') {
    const handle = { tex: null, width: source.width, height: source.height, source, label };
    this._uploadTexture(handle);
    this.textures.add(handle);
    return handle;
  }

  _uploadTexture(h) {
    const gl = this.gl;
    h.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, h.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const s = h.source;
    if (typeof HTMLCanvasElement !== 'undefined' && s instanceof HTMLCanvasElement) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, s);
    } else {
      const bytes = new Uint8Array(s.data.buffer, s.data.byteOffset, s.data.byteLength);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, s.width, s.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    }
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  /** Mise à jour partielle (éditeur pixel) : texSubImage2D sur une région. */
  updateTextureRegion(handle, x, y, w, h, rgba) {
    const gl = this.gl;
    const bytes = new Uint8Array(rgba.buffer, rgba.byteOffset, w * h * 4);
    gl.bindTexture(gl.TEXTURE_2D, handle.tex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  // ------------------------------------------------------------------ Résolution / FBO
  setPixelHeight(h) { this.pixelHeight = Math.max(0, h | 0); }

  _layout() {
    const c = this.canvas;
    const dpr = Math.min(globalThis.devicePixelRatio || 1, 3);
    const cw = Math.max(1, Math.round(c.clientWidth * dpr));
    const ch = Math.max(1, Math.round(c.clientHeight * dpr));
    if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
    let scale = 1, iw = cw, ih = ch;
    if (this.pixelHeight > 0) {
      scale = Math.max(1, Math.round(ch / this.pixelHeight));
      iw = Math.max(1, Math.floor(cw / scale));
      ih = Math.max(1, Math.floor(ch / scale));
    }
    const vw = iw * scale, vh = ih * scale;
    const vx = (cw - vw) >> 1, vy = (ch - vh) >> 1;
    this.internal.w = iw; this.internal.h = ih; this.internal.scale = scale;
    this.viewport.x = vx; this.viewport.y = vy; this.viewport.w = vw; this.viewport.h = vh;
    this.cssViewport.x = vx / dpr;
    this.cssViewport.y = (ch - vy - vh) / dpr;
    this.cssViewport.w = vw / dpr;
    this.cssViewport.h = vh / dpr;
    this._ensureFBO(iw, ih);
  }

  _ensureFBO(w, h) {
    if (this.fbo && this.fboW === w && this.fboH === h) return;
    const gl = this.gl;
    if (this.fbo) {
      gl.deleteFramebuffer(this.fbo);
      gl.deleteTexture(this.fboColor);
      gl.deleteRenderbuffer(this.fboDepth);
    }
    this.fboColor = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.fboColor);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.fboDepth = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.fboDepth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
    this.fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.fboColor, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.fboDepth);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    if (status !== gl.FRAMEBUFFER_COMPLETE && !gl.isContextLost()) {
      throw new Error(`FBO incomplet (0x${status.toString(16)})`);
    }
    this.fboW = w;
    this.fboH = h;
  }

  get aspect() { return this.internal.w / this.internal.h; }

  // ------------------------------------------------------------------ Post-traitement
  /**
   * @param {{fragment:string, label?:string, uniforms?:(gl:WebGL2RenderingContext,u:object,info:object)=>void}|null} def
   */
  setPostProcess(def) {
    const gl = this.gl;
    if (!def) {
      if (this.post) gl.deleteProgram(this.post.program);
      this.post = null;
      this.postDef = null;
      return;
    }
    const prog = createProgram(gl, BLIT_VS, def.fragment, def.label || 'postfx'); // lève ShaderError
    if (this.post) gl.deleteProgram(this.post.program);
    this.post = { ...prog, uniforms: def.uniforms || null };
    this.postDef = def;
  }

  // ------------------------------------------------------------------ Blocs statiques
  /** Upload des instances de blocs (appelé seulement quand la scène statique change). */
  // ------------------------------------------------------------------ Couches de blocs
  /** VAO propre à la couche : géométrie du cube partagée, VBO d'instances dédié. */
  _allocLayer(L) {
    const gl = this.gl;
    L.vao = gl.createVertexArray();
    gl.bindVertexArray(L.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cubeVBO);
    const cs = 9 * 4;
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, cs, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, cs, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, cs, 24);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 1, gl.FLOAT, false, cs, 32);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.cubeIBO);
    L.vbo = this._instanceVBO([[4, 3], [5, 3], [6, 3], [7, 4]], STRIDE.block);
    gl.bindVertexArray(null);
    L.cap = 0;
  }

  _uploadLayer(L) {
    const gl = this.gl;
    const floats = L.count * STRIDE.block;
    gl.bindBuffer(gl.ARRAY_BUFFER, L.vbo);
    if (floats > L.cap) {
      L.cap = Math.max(floats, Math.ceil(L.cap * 1.5));
      gl.bufferData(gl.ARRAY_BUFFER, L.cap * 4, gl.DYNAMIC_DRAW);
    }
    if (floats > 0) gl.bufferSubData(gl.ARRAY_BUFFER, 0, L.data, 0, floats);
  }

  /** Crée une couche de blocs persistante (ex. un morceau de terrain). */
  createBlockLayer() {
    const L = { vao: null, vbo: null, cap: 0, count: 0, data: null, min: new Float32Array(3), max: new Float32Array(3), visible: true };
    this._allocLayer(L);
    this.layers.add(L);
    return L;
  }

  /**
   * Remplace le contenu d'une couche : data = Float32Array (13 floats par bloc, même format que setBlocks),
   * count = nombre de blocs, min / max = boîte englobante monde (tronc de vision).
   */
  updateBlockLayer(L, data, count, min, max) {
    L.data = data;
    L.count = count;
    L.min.set(min);
    L.max.set(max);
    if (!this.lost) this._uploadLayer(L);
  }

  deleteBlockLayer(L) {
    if (!this.layers.delete(L)) return;
    const gl = this.gl;
    if (!this.lost) { gl.deleteBuffer(L.vbo); gl.deleteVertexArray(L.vao); }
    L.data = null;
  }

  /** Plans du tronc de vision (Gribb-Hartmann) extraits de viewProj (colonne majeure). */
  _extractPlanes(m) {
    const P = this._planes;
    const row = (i) => [m[i], m[4 + i], m[8 + i], m[12 + i]];
    const r0 = row(0), r1 = row(1), r2 = row(2), r3 = row(3);
    const sets = [
      [r3[0] + r0[0], r3[1] + r0[1], r3[2] + r0[2], r3[3] + r0[3]], [r3[0] - r0[0], r3[1] - r0[1], r3[2] - r0[2], r3[3] - r0[3]],
      [r3[0] + r1[0], r3[1] + r1[1], r3[2] + r1[2], r3[3] + r1[3]], [r3[0] - r1[0], r3[1] - r1[1], r3[2] - r1[2], r3[3] - r1[3]],
      [r3[0] + r2[0], r3[1] + r2[1], r3[2] + r2[2], r3[3] + r2[3]], [r3[0] - r2[0], r3[1] - r2[1], r3[2] - r2[2], r3[3] - r2[3]],
    ];
    sets.forEach((p, k) => P.set(p, k * 4));
    return P;
  }

  /** Test AABB / tronc par le sommet positif : faux = entièrement hors champ. */
  _boxVisible(P, min, max) {
    for (let k = 0; k < 24; k += 4) {
      const x = P[k] >= 0 ? max[0] : min[0], y = P[k + 1] >= 0 ? max[1] : min[1], z = P[k + 2] >= 0 ? max[2] : min[2];
      if (P[k] * x + P[k + 1] * y + P[k + 2] * z + P[k + 3] < 0) return false;
    }
    return true;
  }

  setBlocks(buf) {
    this._blockSource = buf;
    this._blockCount = buf.count;
    this._upload(this.blockVBO, 'blockCap', buf);
  }

  // ------------------------------------------------------------------ Frame
  /**
   * @param {object} f
   * @param {Float32Array} f.viewProj
   * @param {Float32Array} f.camPos
   * @param {Float32Array} f.camRight
   * @param {object} f.env
   * @param {{texture:object, cols:number, rows:number, tilePx:number}} f.tileAtlas
   * @param {object} f.spriteTexture
   * @param {InstanceBuffer} f.sprites
   * @param {InstanceBuffer} f.shadows
   * @param {InstanceBuffer} f.lines
   * @param {InstanceBuffer} f.overlayLines
   * @param {number} f.time
   */
  /** Lumières ponctuelles (tableaux uniformes) pour un programme qui les déclare. */
  _lights(p, env) {
    if (!p.u.uLightCount) return;
    const n = env.lightCount | 0;
    this.gl.uniform1i(p.u.uLightCount, n);
    if (n > 0) {
      this.gl.uniform4fv(p.u.uLights, env.lights);
      this.gl.uniform3fv(p.u.uLightCol, env.lightColors);
    }
  }

  render(f) {
    if (this.lost) return;
    const gl = this.gl;
    this._layout();
    const st = this.stats;
    st.drawCalls = 0;
    st.instances = 0;
    const env = f.env;

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, this.internal.w, this.internal.h);
    gl.clearColor(env.fogColor[0], env.fogColor[1], env.fogColor[2], 1);
    gl.clearDepth(1);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.BLEND);

    // 1. Blocs (entités) puis couches (terrain par morceaux)
    if (this._blockCount > 0 || this.layers.size > 0) {
      const p = this.progWorld;
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);
      gl.useProgram(p.program);
      gl.uniformMatrix4fv(p.u.uViewProj, false, f.viewProj);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, f.tileAtlas.texture.tex);
      gl.uniform1i(p.u.uAtlas, 0);
      gl.uniform2f(p.u.uAtlasGrid, f.tileAtlas.cols, f.tileAtlas.rows);
      gl.uniform1f(p.u.uTilePx, f.tileAtlas.tilePx);
      gl.uniform3fv(p.u.uSunDir, env.sunDir);
      gl.uniform3fv(p.u.uSunColor, env.sunColor);
      gl.uniform3fv(p.u.uSkyAmbient, env.skyAmbient);
      gl.uniform3fv(p.u.uGroundAmbient, env.groundAmbient);
      gl.uniform3fv(p.u.uFogColor, env.fogColor);
      gl.uniform1f(p.u.uFogDensity, env.fogDensity);
      gl.uniform3fv(p.u.uCamPos, f.camPos);
      gl.uniform1f(p.u.uLightBands, env.lightBands);
      this._lights(p, env);
      const cut = f.cut;
      gl.uniform4f(p.u.uCut, cut ? cut.x : 0, cut ? cut.z : 0, 0, cut ? cut.radius : 0);
      gl.uniform1f(p.u.uCutY, cut ? cut.y : 0);
      gl.uniform1f(p.u.uTime, f.time);
      if (this._blockCount > 0) {
        gl.bindVertexArray(this.vaoBlock);
        gl.drawElementsInstanced(gl.TRIANGLES, 36, gl.UNSIGNED_SHORT, 0, this._blockCount);
        st.drawCalls++;
        st.instances += this._blockCount;
      }
      if (this.layers.size > 0) {
        const P = this._extractPlanes(f.viewProj);
        st.layersDrawn = 0;
        for (const L of this.layers) {
          if (!L.visible || L.count === 0 || !this._boxVisible(P, L.min, L.max)) continue;
          gl.bindVertexArray(L.vao);
          gl.drawElementsInstanced(gl.TRIANGLES, 36, gl.UNSIGNED_SHORT, 0, L.count);
          st.drawCalls++;
          st.instances += L.count;
          st.layersDrawn++;
        }
      }
      gl.disable(gl.CULL_FACE);
    }

    // 2. Ombres blob (blend, pas d'écriture profondeur, offset anti z-fighting)
    if (f.shadows.count > 0) {
      const p = this.progShadow;
      this._upload(this.shadowVBO, 'shadowCap', f.shadows);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(-2, -2);
      gl.useProgram(p.program);
      gl.uniformMatrix4fv(p.u.uViewProj, false, f.viewProj);
      gl.uniform1f(p.u.uStrength, env.shadowStrength);
      gl.bindVertexArray(this.vaoShadow);
      gl.drawElementsInstanced(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0, f.shadows.count);
      gl.disable(gl.POLYGON_OFFSET_FILL);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      st.drawCalls++;
      st.instances += f.shadows.count;
    }

    // 3. Sprites (alpha test → ordre indifférent)
    if (f.sprites.count > 0) {
      const p = this.progSprite;
      this._upload(this.spriteVBO, 'spriteCap', f.sprites);
      gl.useProgram(p.program);
      gl.uniformMatrix4fv(p.u.uViewProj, false, f.viewProj);
      gl.uniform3fv(p.u.uCamRight, f.camRight);
      gl.uniform3fv(p.u.uCamPos, f.camPos);
      gl.uniform3fv(p.u.uFogColor, env.fogColor);
      gl.uniform1f(p.u.uFogDensity, env.fogDensity);
      gl.uniform1f(p.u.uSpriteLight, env.spriteLight);
      this._lights(p, env);
      const cutS = f.cut;
      gl.uniform4f(p.u.uCut, cutS ? cutS.x : 0, cutS ? cutS.z : 0, 0, cutS ? cutS.radius : 0);
      gl.uniform1f(p.u.uCutY, cutS ? cutS.y : 0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, f.spriteTexture.tex);
      gl.uniform1i(p.u.uAtlas, 0);
      gl.bindVertexArray(this.vaoSprite);
      gl.drawElementsInstanced(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0, f.sprites.count);
      st.drawCalls++;
      st.instances += f.sprites.count;
    }

    // 4. Lignes (profondeur testée), puis lignes overlay (toujours visibles)
    this._drawLines(f.lines, f.viewProj, true);
    this._drawLines(f.overlayLines, f.viewProj, false);
    gl.bindVertexArray(null);

    // 5. Blit vers l'écran (upscale entier NEAREST) + post-FX optionnel
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.DEPTH_TEST);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.viewport(this.viewport.x, this.viewport.y, this.viewport.w, this.viewport.h);
    const prog = this.post || this.progBlit;
    gl.useProgram(prog.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.fboColor);
    gl.uniform1i(prog.u.uScene, 0);
    if (prog.u.uResolution) gl.uniform2f(prog.u.uResolution, this.internal.w, this.internal.h);
    if (prog.u.uOutput) gl.uniform2f(prog.u.uOutput, this.viewport.w, this.viewport.h);
    if (prog.u.uTime) gl.uniform1f(prog.u.uTime, f.time);
    if (this.post && this.post.uniforms) {
      try {
        this.post.uniforms(gl, prog.u, { time: f.time, internal: this.internal, viewport: this.viewport });
      } catch (err) {
        console.error('[postfx] uniforms():', err);
        this.setPostProcess(null);
      }
    }
    gl.bindVertexArray(this.vaoEmpty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    st.drawCalls++;
  }

  _drawLines(buf, viewProj, depth) {
    if (!buf || buf.count === 0) return;
    const gl = this.gl;
    this._upload(this.lineVBO, 'lineCap', buf);
    if (depth) gl.enable(gl.DEPTH_TEST); else gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.useProgram(this.progLine.program);
    gl.uniformMatrix4fv(this.progLine.u.uViewProj, false, viewProj);
    gl.bindVertexArray(this.vaoLine);
    gl.drawArrays(gl.LINES, 0, buf.count);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    this.stats.drawCalls++;
  }
}
