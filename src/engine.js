// engine.js — Micro-noyau : boucle rAF (dt clampé), entités, input, modes Play/Edit (F5).
//
// Ordre d'une frame (déterministe) :
//   1. composants (play)          → intentions (vitesses, signaux)
//   2. physique à pas fixe (play) → positions ; alpha d'interpolation
//   3. positions de rendu         → lerp(prev, pos, alpha)
//   4. caméra                     → suit la position de rendu
//   5. listes d'instances + rendu → 1 draw call par famille
//   6. signaux post-rendu (UI)    → bulles, inspecteur
//   7. input.endFrame()           → purge des fronts montants/descendants

import * as M from './math.js';
import { Renderer, InstanceBuffer, STRIDE } from './renderer.js';
import { ThirdPersonCamera } from './camera.js';
import { Physics, Body } from './physics.js';
import { SignalBus, PluginRegistry, normalizeProps } from './plugin-system.js';
import { generateSpriteAtlas, generateTileAtlas, animFrame, TILES } from './sprites.js';

const { vec3, clamp } = M;

/* ======================================================================== */
/* Input                                                                    */
/* ======================================================================== */
const GAME_KEYS = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'F5', 'Tab']);

function isTypingTarget(t) {
  if (!t || !t.tagName) return false;
  const tag = t.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable) return true;
  if (tag === 'INPUT') {
    const type = (t.type || '').toLowerCase();
    return !['checkbox', 'radio', 'button', 'range', 'color'].includes(type);
  }
  return false;
}

export class Input {
  constructor(target = globalThis) {
    this.down = new Set();
    this.pressed = new Set();
    this.released = new Set();
    this.consumed = new Set();
    this.ctrl = false;
    this.shift = false;
    this.alt = false;
    this.enabled = true;
    /** Manche analogique virtuel (tactile, manette) : x = droite, y = avant, norme ≤ 1. */
    this.stick = { x: 0, y: 0 };
    this._onKeyDown = (e) => {
      this.ctrl = e.ctrlKey || e.metaKey; this.shift = e.shiftKey; this.alt = e.altKey;
      if (isTypingTarget(e.target)) return;
      if (GAME_KEYS.has(e.code)) e.preventDefault();
      if (!e.repeat) this.pressed.add(e.code);
      this.down.add(e.code);
    };
    this._onKeyUp = (e) => {
      this.ctrl = e.ctrlKey || e.metaKey; this.shift = e.shiftKey; this.alt = e.altKey;
      this.down.delete(e.code);
      this.consumed.delete(e.code);
      this.released.add(e.code);
    };
    this._onBlur = () => {
      this.down.clear(); this.pressed.clear(); this.consumed.clear();
      this.ctrl = this.shift = this.alt = false;
      this.stick.x = this.stick.y = 0;
    };
    target.addEventListener('keydown', this._onKeyDown);
    target.addEventListener('keyup', this._onKeyUp);
    target.addEventListener('blur', this._onBlur);
  }
  isDown(code) { return this.enabled && this.down.has(code) && !this.consumed.has(code); }
  wasPressed(code) { return this.enabled && this.pressed.has(code) && !this.consumed.has(code); }
  wasReleased(code) { return this.enabled && this.released.has(code); }
  /** Marque la touche comme utilisée jusqu'à son relâchement (priorité d'interaction). */
  consume(code) { this.consumed.add(code); this.pressed.delete(code); }
  axis(neg, pos) { return (this.isDown(pos) ? 1 : 0) - (this.isDown(neg) ? 1 : 0); }
  /**
   * Touche virtuelle (bouton tactile) : même sémantique qu'un keydown / keyup physique,
   * donc tous les plugins qui lisent isDown / wasPressed / wasReleased fonctionnent sans changement.
   */
  virtualDown(code) {
    if (!this.down.has(code)) this.pressed.add(code);
    this.down.add(code);
  }
  virtualUp(code) {
    if (!this.down.has(code)) return;
    this.down.delete(code);
    this.consumed.delete(code);
    this.released.add(code);
  }
  /** Fixe le manche analogique ; la norme est bornée à 1. */
  setStick(x, y) {
    const l = Math.hypot(x, y);
    const k = l > 1 ? 1 / l : 1;
    this.stick.x = x * k; this.stick.y = y * k;
  }
  /** Intention de déplacement [droite, avant] : clavier + manche, norme ≤ 1 (analogique conservé). */
  moveIntent(out = [0, 0]) {
    if (!this.enabled) { out[0] = out[1] = 0; return out; }
    let x = this.axis('KeyA', 'KeyD') + this.axis('ArrowLeft', 'ArrowRight') + this.stick.x;
    let y = this.axis('KeyS', 'KeyW') + this.axis('ArrowDown', 'ArrowUp') + this.stick.y;
    const l = Math.hypot(x, y);
    if (l > 1) { x /= l; y /= l; }
    out[0] = x; out[1] = y;
    return out;
  }
  endFrame() { this.pressed.clear(); this.released.clear(); }
}

/* ======================================================================== */
/* Entités                                                                  */
/* ======================================================================== */
let NEXT_ID = 1;

const hexToRgb = (hex) => M.hexToRgb01(hex);

export class Entity {
  constructor(desc = {}) {
    let id = Number.isInteger(desc.id) && desc.id > 0 ? desc.id : NEXT_ID;
    NEXT_ID = Math.max(NEXT_ID, id + 1);
    this.id = id;
    this.kind = desc.kind === 'block' ? 'block' : 'actor';
    this.name = String(desc.name || `${this.kind}_${id}`);
    this.tags = new Set(Array.isArray(desc.tags) ? desc.tags.map(String) : []);
    this.position = vec3.fromArray(desc.position || [0, 0, 0]);
    this.renderPosition = vec3.copy(vec3.create(), this.position);
    this.visible = desc.visible !== false;
    /** Attache de rendu facultative ({ to, offset, mirror, visible }) : voir Engine._resolveAttachments. */
    this.attach = null;
    /** Entité générée par un service (terrain, effets) : jamais sérialisée, absente de la hiérarchie. */
    this.transient = !!desc.transient;
    if (this.kind === 'block') {
      this.size = vec3.fromArray(desc.size || [1, 1, 1]);
      const t = desc.tiles || [TILES.STONE, TILES.STONE, TILES.STONE];
      this.tiles = [t[0] | 0, t[1] | 0, t[2] | 0];
      this.tint = desc.tint || '#ffffff';
      this.solid = desc.solid !== false;
    } else {
      const s = desc.sprite || {};
      this.sprite = {
        anim: s.anim || 'hero_idle',
        size: [s.size?.[0] ?? 1, s.size?.[1] ?? 1],
        tint: s.tint || '#ffffff',
        flipX: !!s.flipX,
        shadow: s.shadow !== false,
        speed: s.speed ?? 1,
        time: 0,
      };
      this.bodyDesc = desc.body ? {
        dynamic: desc.body.dynamic !== false,
        radius: desc.body.radius ?? 0.3,
        height: desc.body.height ?? 0.9,
        gravityScale: desc.body.gravityScale ?? 1,
      } : null;
      this.body = null;
    }
    this.components = (desc.components || []).map((c) => ({
      type: String(c.type), props: { ...(c.props || {}) }, enabled: c.enabled !== false,
    }));
    // État d'exécution non sérialisé, partagé entre briques (ex: animLock, moveState).
    this.runtime = { instances: [], animLock: null, moveState: null };
  }

  hasTag(t) { return this.tags.has(t); }

  /** AABB monde (pour picking / gizmos). */
  getBounds(min, max) {
    const p = this.position;
    if (this.kind === 'block') {
      const s = this.size;
      vec3.set(min, p[0] - s[0] / 2, p[1] - s[1] / 2, p[2] - s[2] / 2);
      vec3.set(max, p[0] + s[0] / 2, p[1] + s[1] / 2, p[2] + s[2] / 2);
    } else {
      const hw = this.sprite.size[0] * 0.35;
      vec3.set(min, p[0] - hw, p[1], p[2] - hw);
      vec3.set(max, p[0] + hw, p[1] + this.sprite.size[1], p[2] + hw);
    }
  }

  serialize() {
    const base = {
      id: this.id, kind: this.kind, name: this.name, tags: Array.from(this.tags),
      position: Array.from(this.position, (v) => +v.toFixed(4)), visible: this.visible,
      components: this.components.map((c) => ({ type: c.type, props: structuredClone(c.props), enabled: c.enabled })),
    };
    if (this.kind === 'block') {
      return { ...base, size: Array.from(this.size, (v) => +v.toFixed(4)), tiles: [...this.tiles], tint: this.tint, solid: this.solid };
    }
    const { anim, size, tint, flipX, shadow, speed } = this.sprite;
    return {
      ...base,
      sprite: { anim, size: [...size], tint, flipX, shadow, speed },
      body: this.bodyDesc ? { ...this.bodyDesc } : null,
    };
  }
}

/* ======================================================================== */
/* Environnement (lumière, brouillard) — schéma réutilisé par l'inspecteur  */
/* ======================================================================== */
export const ENV_SCHEMA = Object.freeze({
  sunAzimuth: { type: 'number', default: 215, min: 0, max: 360, step: 1, label: 'Soleil azimut (°)' },
  sunElevation: { type: 'number', default: 52, min: 5, max: 90, step: 1, label: 'Soleil élévation (°)' },
  sunColor: { type: 'color', default: '#ffe2b0', label: 'Couleur soleil' },
  skyAmbient: { type: 'color', default: '#5a6a8c', label: 'Ambiant ciel' },
  groundAmbient: { type: 'color', default: '#3a2f2a', label: 'Ambiant sol' },
  fogColor: { type: 'color', default: '#1b1e2b', label: 'Brouillard' },
  fogDensity: { type: 'number', default: 0.032, min: 0, max: 0.2, step: 0.002, label: 'Densité brouillard' },
  spriteLight: { type: 'number', default: 1.0, min: 0.2, max: 2, step: 0.05, label: 'Lumière sprites' },
  shadowStrength: { type: 'number', default: 0.42, min: 0, max: 1, step: 0.02, label: 'Ombres' },
  lightBands: { type: 'int', default: 4, min: 0, max: 8, label: 'Paliers de lumière (0 = lisse)' },
});

/* ======================================================================== */
/* Plugin noyau : contrôleur joueur + collectible                           */
/* ======================================================================== */
const approach = (v, target, maxDelta) => (v < target ? Math.min(v + maxDelta, target) : Math.max(v - maxDelta, target));

export const CORE_PLUGIN = {
  id: 'core',
  name: 'Noyau',
  version: '1.0.0',
  nodes: [
    {
      type: 'PlayerController',
      label: 'Contrôleur joueur',
      schema: {
        speed: { type: 'number', default: 5.2, min: 0, max: 30, step: 0.1 },
        acceleration: { type: 'number', default: 45, min: 1, max: 300, step: 1 },
        airControl: { type: 'number', default: 0.45, min: 0, max: 1, step: 0.05 },
        jumpVelocity: { type: 'number', default: 10.5, min: 0, max: 40, step: 0.1 },
        jumpCut: { type: 'number', default: 0.45, min: 0.05, max: 1, step: 0.05 },
        coyoteTime: { type: 'number', default: 0.1, min: 0, max: 0.5, step: 0.01 },
        jumpBuffer: { type: 'number', default: 0.12, min: 0, max: 0.5, step: 0.01 },
        animIdle: { type: 'anim', default: 'hero_idle' },
        animWalk: { type: 'anim', default: 'hero_walk' },
        animJump: { type: 'anim', default: 'hero_jump' },
      },
      create(entity, props, ctx) {
        const { input, camera, signals } = ctx;
        let locks = 0;
        let buffer = 0;
        const intent = [0, 0];
        ctx.on('player:lock', () => { locks++; });
        ctx.on('player:unlock', () => { locks = Math.max(0, locks - 1); });
        ctx.on('engine:mode', () => { locks = 0; });
        return {
          onPropsChanged(p) { props = p; },
          update(dt) {
            const body = entity.body;
            if (!body) return;
            let ix = 0, iz = 0;
            if (locks === 0) {
              input.moveIntent(intent);
              ix = intent[0];
              iz = intent[1];
            }
            const f = camera.forwardXZ, r = camera.rightXZ;
            let wx = r[0] * ix + f[0] * iz, wz = r[2] * ix + f[2] * iz;
            const len = Math.hypot(wx, wz);
            if (len > 1) { wx /= len; wz /= len; }
            const accel = props.acceleration * (body.onGround ? 1 : props.airControl) * dt;
            body.velocity[0] = approach(body.velocity[0], wx * props.speed, accel);
            body.velocity[2] = approach(body.velocity[2], wz * props.speed, accel);

            if (locks === 0 && input.wasPressed('Space')) buffer = props.jumpBuffer;
            else buffer = Math.max(0, buffer - dt);
            if (buffer > 0 && body.groundTime <= props.coyoteTime) {
              body.velocity[1] = props.jumpVelocity;
              body.groundTime = props.coyoteTime + 1;
              body.onGround = false;
              buffer = 0;
              signals.emit('player:jump', { entity });
            }
            if (input.wasReleased('Space') && body.velocity[1] > 0) body.velocity[1] *= props.jumpCut;

            const sx = body.velocity[0] * r[0] + body.velocity[2] * r[2];
            if (Math.abs(sx) > 0.3) entity.sprite.flipX = sx < 0;
            if (entity.runtime.animLock) return; // nage / escalade / attaque pilotent l'animation
            const moving = Math.hypot(body.velocity[0], body.velocity[2]) > 0.4;
            const next = !body.onGround && body.groundTime > 0.08 ? props.animJump : moving ? props.animWalk : props.animIdle;
            if (entity.sprite.anim !== next) { entity.sprite.anim = next; entity.sprite.time = 0; }
          },
        };
      },
    },
    {
      type: 'Collectible',
      label: 'Collectible',
      schema: {
        kind: { type: 'string', default: 'coin' },
        value: { type: 'int', default: 1, min: 0, max: 9999 },
        radius: { type: 'number', default: 0.8, min: 0.1, max: 5, step: 0.05 },
        bobAmplitude: { type: 'number', default: 0.12, min: 0, max: 2, step: 0.01 },
        bobSpeed: { type: 'number', default: 3, min: 0, max: 20, step: 0.1 },
      },
      create(entity, props, ctx) {
        const baseY = entity.position[1];
        let t = entity.id * 0.731;
        let taken = false;
        return {
          onPropsChanged(p) { props = p; },
          update(dt) {
            if (taken) return;
            t += dt;
            entity.position[1] = baseY + props.bobAmplitude * (1 + Math.sin(t * props.bobSpeed));
            const player = ctx.engine.findByTag('player');
            if (!player) return;
            const p = player.position, q = entity.position;
            const dx = p[0] - q[0], dz = p[2] - q[2], dy = p[1] - q[1];
            if (dx * dx + dz * dz <= props.radius * props.radius && Math.abs(dy) < 1.4) {
              taken = true;
              ctx.signals.emit('item:collected', { entity, kind: props.kind, value: props.value });
              ctx.engine.removeEntity(entity);
            }
          },
        };
      },
    },
  ],
};

/* ======================================================================== */
/* Moteur                                                                   */
/* ======================================================================== */
export class Engine {
  /**
   * @param {{canvas: HTMLCanvasElement, overlay: HTMLElement}} opts
   */
  constructor({ canvas, overlay }) {
    this.canvas = canvas;
    this.overlay = overlay;
    this.math = M;
    this.signals = new SignalBus();
    this.renderer = new Renderer(canvas, { pixelHeight: 270 });
    this.camera = new ThirdPersonCamera();
    this.physics = new Physics();
    this.input = new Input(globalThis);
    this.registry = new PluginRegistry(this);
    /** Services partagés entre plugins (inventaire, terrain, eau, compétences…) : nom → API. */
    this.services = new Map();

    this.entities = [];
    this.byId = new Map();
    this.tagIndex = new Map();
    this.mode = 'edit';
    this.paused = false;
    /** Mode verrouillé : toggleMode() (F5, bouton Play) ne fait rien. Posé par le mode jeu. */
    this.modeLocked = false;
    /** Découpe de toit { x, y, z, radius } posée par un plugin (grottes, intérieurs) ; null = aucune. */
    this.cutaway = null;
    this.time = 0;
    this.realTime = 0;
    this.selection = null;
    this.showGrid = true;
    this.showColliders = false;
    this.blocksDirty = true;
    this.spawn = vec3.create();
    this.envSettings = normalizeProps(ENV_SCHEMA, {});
    this.env = {
      sunDir: new Float32Array(3), sunColor: new Float32Array(3), skyAmbient: new Float32Array(3),
      groundAmbient: new Float32Array(3), fogColor: new Float32Array(3),
      fogDensity: 0, spriteLight: 1, shadowStrength: 0.4, lightBands: 0,
      // Lumières ponctuelles du frame (remplies par les plugins via addLight, vidées à chaque frame).
      lights: new Float32Array(16 * 4), lightColors: new Float32Array(16 * 3), lightCount: 0,
    };
    this.applyEnv(this.envSettings);

    this.buffers = {
      blocks: new InstanceBuffer(STRIDE.block, 256),
      sprites: new InstanceBuffer(STRIDE.sprite, 256),
      shadows: new InstanceBuffer(STRIDE.shadow, 128),
      lines: new InstanceBuffer(STRIDE.line, 1024),
      overlay: new InstanceBuffer(STRIDE.line, 128),
    };
    this.stats = { fps: 0, frameMs: 0, drawCalls: 0, instances: 0, entities: 0 };
    this.logs = [];
    this._pendingRemove = new Set();
    this._updating = false;
    this._snapshot = null;
    this._pendingRuntime = null;
    this._last = 0;
    this._running = false;
    this._errors = 0;
    this._uv = new Float32Array(4);
    this._bmin = vec3.create();
    this._bmax = vec3.create();
    this._ro = vec3.create();
    this._rd = vec3.create();
    this._ndc = vec3.create();

    this.camera.occluder = (o, d, max) => this.physics.raycast(o, d, max);
    this.physics.onFall = (body) => this._handleFall(body);
    this.signals.onError = (name, err) => this.log(`⚠ signal ${name} : ${err.message}`);
    this.signals.on('registry:changed', (e) => this._onRegistryChanged(e));
    this.renderer.onContextRestored(() => { this.blocksDirty = true; this.log('contexte WebGL restauré'); });

    globalThis.addEventListener('keydown', (e) => {
      if (e.code === 'F5') { e.preventDefault(); this.toggleMode(); }
    });
  }

  /** Génère les atlas, crée les textures et enregistre le plugin noyau. */
  init() {
    this.sprites = generateSpriteAtlas();
    this.tiles = generateTileAtlas();
    this.sprites.toCanvas();
    this.tiles.toCanvas();
    this.sprites.texture = this.renderer.createTexture(this.sprites.canvas, 'sprites');
    this.tiles.texture = this.renderer.createTexture(this.tiles.canvas, 'tiles');
    this.registry.register(CORE_PLUGIN, { origin: 'core' });
    return this;
  }

  log(msg) {
    const entry = { t: new Date(), msg: String(msg) };
    this.logs.push(entry);
    if (this.logs.length > 300) this.logs.shift();
    this.signals.emit('log', entry);
  }

  // -------------------------------------------------------------- Environnement
  /**
   * Lumière ponctuelle pour ce frame seulement (à redemander à chaque frame, typiquement dans engine:update
   * ou engine:prerender). color : [r, g, b] linéaire (0–2). Les 16 plus proches de la caméra sont rendues.
   */
  addLight(pos, radius, color) {
    if (!this._lightReq) this._lightReq = [];
    if (this._lightReq.length < 256) this._lightReq.push([pos[0], pos[1], pos[2], radius, color[0], color[1], color[2]]);
  }

  _packLights() {
    const e = this.env, req = this._lightReq || [];
    this.signals.emit('engine:lights', { add: (p, r, c) => this.addLight(p, r, c) });
    const c = this.camera.pivot || this.camera.position;
    if (req.length > 16) req.sort((a, b) => Math.hypot(a[0] - c[0], a[2] - c[2]) - Math.hypot(b[0] - c[0], b[2] - c[2]));
    const n = Math.min(16, req.length);
    for (let i = 0; i < n; i++) {
      const r = req[i];
      e.lights.set([r[0], r[1], r[2], r[3]], i * 4);
      e.lightColors.set([r[4], r[5], r[6]], i * 3);
    }
    e.lightCount = n;
    req.length = 0;
  }

  applyEnv(settings) {
    this.envSettings = normalizeProps(ENV_SCHEMA, { ...this.envSettings, ...settings });
    const s = this.envSettings, e = this.env;
    const az = s.sunAzimuth * M.DEG2RAD, el = s.sunElevation * M.DEG2RAD;
    vec3.set(e.sunDir, Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
    e.sunColor.set(hexToRgb(s.sunColor));
    e.skyAmbient.set(hexToRgb(s.skyAmbient));
    e.groundAmbient.set(hexToRgb(s.groundAmbient));
    e.fogColor.set(hexToRgb(s.fogColor));
    e.fogDensity = s.fogDensity;
    e.spriteLight = s.spriteLight;
    e.shadowStrength = s.shadowStrength;
    e.lightBands = s.lightBands;
  }

  // -------------------------------------------------------------- Entités
  createEntity(desc) { return this.addEntity(new Entity(desc)); }

  addEntity(e) {
    if (this.byId.has(e.id)) throw new Error(`id d'entité dupliqué : ${e.id}`);
    this.entities.push(e);
    this.byId.set(e.id, e);
    this._indexTags(e);
    this._syncPhysics(e);
    if (e.kind === 'block') this.blocksDirty = true;
    for (const c of e.components) c.props = this.registry.normalizeNodeProps(c.type, c.props);
    if (this.mode === 'play') this._instantiate(e);
    this.signals.emit('scene:changed', { added: e });
    return e;
  }

  removeEntity(e) {
    if (!e || !this.byId.has(e.id)) return;
    if (this._updating) { this._pendingRemove.add(e); return; }
    this._destroyInstances(e);
    this._unindexTags(e);
    if (e.kind === 'block') { this.physics.removeStatic(e.id); this.blocksDirty = true; }
    if (e.body) { this.physics.removeBody(e.body); e.body = null; }
    this.entities.splice(this.entities.indexOf(e), 1);
    this.byId.delete(e.id);
    if (this.selection === e) this.select(null);
    this.signals.emit('scene:changed', { removed: e });
  }

  duplicate(e) {
    const d = e.serialize();
    delete d.id;
    d.name = `${e.name}_copie`;
    d.position[0] += e.kind === 'block' ? e.size[0] : 1;
    return this.createEntity(d);
  }

  /** À appeler après toute modification externe (inspecteur, plugin) d'une entité. */
  notifyChanged(e, { structural = false } = {}) {
    if (!this.byId.has(e.id)) return;
    this._unindexTags(e);
    this._indexTags(e);
    this._syncPhysics(e);
    if (e.kind === 'block') this.blocksDirty = true;
    if (structural && this.mode === 'play') {
      this._destroyInstances(e);
      this._instantiate(e);
    } else if (this.mode === 'play') {
      e.components.forEach((c, i) => {
        c.props = this.registry.normalizeNodeProps(c.type, c.props);
        const inst = e.runtime.instances[i];
        if (inst) inst.propsChanged(c.props);
      });
    }
    this.signals.emit('entity:changed', { entity: e, structural });
  }

  _indexTags(e) {
    for (const t of e.tags) {
      let set = this.tagIndex.get(t);
      if (!set) { set = new Set(); this.tagIndex.set(t, set); }
      set.add(e);
    }
  }
  _unindexTags(e) { for (const set of this.tagIndex.values()) set.delete(e); }

  findByTag(tag) {
    const set = this.tagIndex.get(tag);
    if (!set) return null;
    for (const e of set) return e;
    return null;
  }
  findAllByTag(tag) { return Array.from(this.tagIndex.get(tag) || []); }
  findByName(name) { return this.entities.find((e) => e.name === name) || null; }

  _syncPhysics(e) {
    if (e.kind === 'block') {
      if (e.solid) {
        e.getBounds(this._bmin, this._bmax);
        this.physics.setStatic(e.id, this._bmin, this._bmax, e);
      } else this.physics.removeStatic(e.id);
      return;
    }
    if (e.bodyDesc && !e.body) {
      e.body = new Body(e.position, e.bodyDesc);
      e.body.owner = e;
      this.physics.addBody(e.body);
    } else if (!e.bodyDesc && e.body) {
      this.physics.removeBody(e.body);
      e.body = null;
    }
    if (e.body) {
      e.body.dynamic = e.bodyDesc.dynamic;
      e.body.radius = e.bodyDesc.radius;
      e.body.height = e.bodyDesc.height;
      e.body.gravityScale = e.bodyDesc.gravityScale;
      if (this.mode === 'edit') { e.body.prev.set(e.position); e.body.velocity.fill(0); }
    }
  }

  select(e) {
    this.selection = e || null;
    this.signals.emit('editor:select', { entity: this.selection });
  }

  // -------------------------------------------------------------- Composants
  _instantiate(e) {
    e.runtime.instances = e.components.map((c) => (c.enabled ? this.registry.instantiate(c.type, e, c.props) : null));
    // État d'exécution restauré (partie sauvegardée) : appliqué avant start() pour que l'instance reprenne là où elle en était.
    const saved = this._pendingRuntime ? this._pendingRuntime[e.id] : null;
    if (saved) {
      e.runtime.instances.forEach((inst, i) => {
        if (!inst || typeof inst.loadState !== 'function' || saved[i] === undefined) return;
        try { inst.loadState(saved[i]); } catch (err) { this.log(`${e.name} : état non restauré (${err.message})`); }
      });
    }
    for (const inst of e.runtime.instances) if (inst) inst.start();
  }

  /**
   * Capture l'état d'exécution des composants qui l'exposent (saveState) : { [idEntité]: { [indexComposant]: état } }.
   * Seules les entités sérialisées sont concernées ; l'état doit être du JSON pur.
   */
  captureRuntime() {
    const out = {};
    for (const e of this.entities) {
      if (e.transient) continue;
      e.runtime.instances.forEach((inst, i) => {
        if (!inst || typeof inst.saveState !== 'function') return;
        const st = inst.saveState();
        if (st === undefined) return;
        (out[e.id] || (out[e.id] = {}))[i] = st;
      });
    }
    return out;
  }
  _destroyInstances(e) {
    for (const inst of e.runtime.instances) if (inst) inst.destroy();
    e.runtime.instances = [];
  }

  _onRegistryChanged({ types, removed }) {
    const affected = new Set([...types, ...removed]);
    if (affected.size === 0) return;
    for (const e of this.entities) {
      const hit = e.components.some((c) => affected.has(c.type));
      if (!hit) continue;
      for (const c of e.components) c.props = this.registry.normalizeNodeProps(c.type, c.props);
      if (this.mode === 'play') {
        // Hot-reload : on ne recrée que les instances des types concernés, l'état des autres est préservé.
        e.components.forEach((c, i) => {
          if (!affected.has(c.type)) return;
          const old = e.runtime.instances[i];
          if (old) old.destroy();
          const inst = c.enabled ? this.registry.instantiate(c.type, e, c.props) : null;
          e.runtime.instances[i] = inst;
          if (inst) inst.start();
        });
      }
    }
    this.signals.emit('scene:changed', { reloaded: Array.from(affected) });
  }

  // -------------------------------------------------------------- Modes
  play() {
    if (this.mode === 'play') return;
    this._snapshot = this.serializeScene();
    this.mode = 'play';
    this.paused = false;
    this.time = 0;
    this.physics.accumulator = 0;
    this.physics.syncPrev();
    const player = this.findByTag('player');
    if (player) {
      vec3.copy(this.spawn, player.position);
      this.camera.follow = player;
      this.camera.focus(player.position, false);
    }
    this.signals.emit('engine:mode', { mode: 'play' });
    for (const e of this.entities.slice()) this._instantiate(e);
    this.log('▶ Play');
  }

  stop() {
    if (this.mode !== 'play') return;
    for (const e of this.entities) this._destroyInstances(e);
    this.mode = 'edit';
    this.paused = false;
    this.cutaway = null;
    this.camera.follow = null;
    const selId = this.selection ? this.selection.id : null;
    const cam = this.camera.serialize();
    this.loadScene(this._snapshot, { keepCamera: true });
    this.camera.restore({ ...cam, pivot: Array.from(this.camera.goal) });
    this.select(selId !== null ? this.byId.get(selId) || null : null);
    this._snapshot = null;
    this.signals.emit('engine:mode', { mode: 'edit' });
    this.log('■ Edit (scène restaurée)');
  }

  /** Bascule Play / Edit (F5, bouton Play). Sans effet quand le mode est verrouillé (mode jeu, plugin kiosk). */
  toggleMode() { if (this.modeLocked) return; if (this.mode === 'play') this.stop(); else this.play(); }

  _handleFall(body) {
    const e = body.owner;
    if (!e) return;
    if (e.hasTag('player')) {
      e.position.set(this.spawn);
      body.prev.set(this.spawn);
      body.velocity.fill(0);
      this.signals.emit('player:respawn', { entity: e });
    } else {
      this.removeEntity(e);
    }
  }

  // -------------------------------------------------------------- Sérialisation
  serializeScene() {
    // Les plugins ajoutent leurs données (terrain, studio…) dans ext[idPlugin] par mutation synchrone.
    const ext = {};
    this.signals.emit('scene:serialize', { ext });
    return {
      format: 'm25d-scene',
      version: 1,
      env: { ...this.envSettings },
      camera: this.camera.serialize(),
      entities: this.entities.filter((e) => !e.transient).map((e) => e.serialize()),
      ext,
    };
  }

  loadScene(data, { keepCamera = false, runtime = null } = {}) {
    if (!data || data.format !== 'm25d-scene' || !Array.isArray(data.entities)) {
      throw new Error('format de scène invalide (attendu : m25d-scene)');
    }
    const wasPlaying = this.mode === 'play';
    if (wasPlaying) for (const e of this.entities) this._destroyInstances(e);
    this.entities.length = 0;
    this.byId.clear();
    this.tagIndex.clear();
    this.physics.clearStatics();
    this.physics.clearBodies();
    this.selection = null;
    this.applyEnv(data.env || {});
    this.signals.emit('scene:deserialize', { ext: data.ext || {} });
    const errors = [];
    for (const desc of data.entities) {
      try {
        const e = new Entity(desc);
        this.entities.push(e);
        this.byId.set(e.id, e);
        this._indexTags(e);
        this._syncPhysics(e);
        for (const c of e.components) c.props = this.registry.normalizeNodeProps(c.type, c.props);
      } catch (err) { errors.push(err.message); }
    }
    if (!keepCamera && data.camera) this.camera.restore(data.camera);
    this.blocksDirty = true;
    if (wasPlaying) {
      this._pendingRuntime = runtime;
      try { for (const e of this.entities) this._instantiate(e); } finally { this._pendingRuntime = null; }
    }
    if (errors.length) this.log(`scène chargée avec ${errors.length} erreur(s) : ${errors[0]}`);
    this.signals.emit('scene:loaded', { ext: data.ext || {} });
    this.signals.emit('scene:changed', { loaded: true });
    this.signals.emit('editor:select', { entity: null });
  }

  // -------------------------------------------------------------- Picking / projection
  /** Rayon monde depuis des coordonnées client (px CSS). Retourne false hors viewport. */
  screenRay(clientX, clientY, origin = this._ro, dir = this._rd) {
    const rect = this.canvas.getBoundingClientRect();
    const v = this.renderer.cssViewport;
    const x = clientX - rect.left - v.x, y = clientY - rect.top - v.y;
    if (x < 0 || y < 0 || x > v.w || y > v.h) return false;
    M.ray.fromNDC(origin, dir, (x / v.w) * 2 - 1, 1 - (y / v.h) * 2, this.camera.invViewProj);
    return true;
  }

  pick(clientX, clientY, filter = null) {
    if (!this.screenRay(clientX, clientY)) return null;
    let best = null, bestT = Infinity;
    for (const e of this.entities) {
      if (!e.visible || e.transient || (filter && !filter(e))) continue;
      e.getBounds(this._bmin, this._bmax);
      const t = M.ray.intersectAABB(this._ro, this._rd, this._bmin, this._bmax);
      // Les acteurs sont prioritaires à distance égale (posés sur les blocs).
      const tt = e.kind === 'actor' ? t - 0.05 : t;
      if (t >= 0 && tt < bestT) { bestT = tt; best = e; }
    }
    return best;
  }

  /** Projection monde → px CSS relatifs au conteneur du canvas. */
  /**
   * Entités attachées (objet tenu en main, chapeau, effet) : entity.attach = { to, offset:[x, y, z], mirror }.
   * x suit l'axe droit de la caméra (inversé si le porteur est retourné et mirror ≠ false), y monte,
   * z rapproche de la caméra (évite le conflit de profondeur avec le sprite porteur).
   * Résolu après l'interpolation : l'objet suit la position *rendue* du porteur, sans saccade.
   */
  _resolveAttachments() {
    const r = this.camera.rightXZ, f = this.camera.forwardXZ;
    for (const e of this.entities) {
      const a = e.attach;
      if (!a) continue;
      const host = a.to;
      if (!host || !this.byId.has(host.id)) { e.attach = null; continue; }
      const o = a.offset || [0, 0, 0];
      const flip = a.mirror !== false && host.sprite && host.sprite.flipX ? -1 : 1;
      const hp = host.renderPosition;
      e.renderPosition[0] = hp[0] + r[0] * o[0] * flip - f[0] * o[2];
      e.renderPosition[1] = hp[1] + o[1];
      e.renderPosition[2] = hp[2] + r[2] * o[0] * flip - f[2] * o[2];
      vec3.copy(e.position, e.renderPosition);
      if (e.sprite && a.mirror !== false && host.sprite) e.sprite.flipX = host.sprite.flipX;
      e.visible = host.visible !== false && a.visible !== false;
    }
  }

  worldToScreen(p) {
    const ndc = this.camera.project(this._ndc, p);
    const v = this.renderer.cssViewport;
    return {
      x: v.x + (ndc[0] * 0.5 + 0.5) * v.w,
      y: v.y + (1 - (ndc[1] * 0.5 + 0.5)) * v.h,
      visible: ndc[2] > 0 && Math.abs(ndc[0]) <= 1.1 && Math.abs(ndc[1]) <= 1.1,
      scale: v.h / this.renderer.internal.h,
    };
  }

  // -------------------------------------------------------------- Boucle
  start() {
    if (this._running) return;
    this._running = true;
    this._last = performance.now();
    const loop = (now) => {
      if (!this._running) return;
      requestAnimationFrame(loop);
      try {
        this.frame(now);
        this._errors = 0;
      } catch (err) {
        this._errors++;
        if (this._errors <= 3) { console.error(err); this.log(`⚠ frame : ${err.message}`); }
        if (this._errors === 120 && this.mode === 'play') { this.log('trop d\'erreurs : retour en mode Edit'); this.stop(); }
      } finally {
        this.input.endFrame();
      }
    };
    requestAnimationFrame(loop);
  }
  stopLoop() { this._running = false; }

  frame(now) {
    const t0 = performance.now();
    const raw = (now - this._last) / 1000;
    this._last = now;
    const dt = clamp(Number.isFinite(raw) ? raw : 0, 0, 0.1);
    this.realTime += dt;
    if (dt > 0) this.stats.fps = this.stats.fps * 0.92 + (1 / Math.max(dt, 1e-3)) * 0.08;

    let alpha = 1;
    if (this.mode === 'play' && !this.paused) {
      this.time += dt;
      this._updating = true;
      try {
        const list = this.entities;
        for (let i = 0; i < list.length; i++) {
          const inst = list[i].runtime.instances;
          for (let k = 0; k < inst.length; k++) if (inst[k]) inst[k].update(dt);
        }
      } finally {
        this._updating = false;
      }
      if (this._pendingRemove.size) {
        for (const e of this._pendingRemove) this.removeEntity(e);
        this._pendingRemove.clear();
      }
      alpha = this.physics.step(dt);
    } else if (this.mode === 'play') {
      // Pause (menu de partie…) : le monde est figé, la caméra de jeu ne bouge pas, les plugins ne reçoivent pas engine:update.
      this.physics.syncPrev();
    } else {
      this._editCamera(dt);
      this.physics.syncPrev();
    }
    if (!(this.mode === 'play' && this.paused)) this.signals.emit('engine:update', { dt, mode: this.mode });

    let attached = 0;
    for (const e of this.entities) {
      if (e.body) vec3.lerp(e.renderPosition, e.body.prev, e.position, alpha);
      else vec3.copy(e.renderPosition, e.position);
      if (e.sprite) e.sprite.time += dt * e.sprite.speed;
      if (e.attach) attached++;
    }
    if (attached) this._resolveAttachments();

    this.camera.update(dt, this.renderer.aspect, this.input);
    this._buildFrame();
    this._packLights();
    this.renderer.render({
      viewProj: this.camera.viewProj, camPos: this.camera.position, camRight: this.camera.right,
      env: this.env,
      tileAtlas: { texture: this.tiles.texture, cols: this.tiles.cols, rows: this.tiles.rows, tilePx: this.tiles.cell },
      spriteTexture: this.sprites.texture,
      sprites: this.buffers.sprites, shadows: this.buffers.shadows,
      lines: this.buffers.lines, overlayLines: this.buffers.overlay,
      time: this.realTime, cut: this.cutaway,
    });
    this.signals.emit('engine:postrender', { dt });

    const st = this.stats;
    st.drawCalls = this.renderer.stats.drawCalls;
    st.instances = this.renderer.stats.instances;
    st.entities = this.entities.length;
    st.frameMs = st.frameMs * 0.9 + (performance.now() - t0) * 0.1;
  }

  _editCamera(dt) {
    const i = this.input;
    if (i.ctrl) return;
    const ix = i.axis('KeyA', 'KeyD'), iz = i.axis('KeyS', 'KeyW');
    if (ix || iz) {
      const speed = this.camera.distance * (i.shift ? 2.2 : 0.9) * dt;
      this.camera.pan(ix * speed, iz * speed);
    }
  }

  _buildFrame() {
    const B = this.buffers;
    if (this.blocksDirty) {
      B.blocks.reset();
      for (const e of this.entities) {
        if (e.kind !== 'block' || !e.visible) continue;
        const o = B.blocks.alloc(), d = B.blocks.data;
        const c = hexToRgb(e.tint);
        d[o] = e.position[0]; d[o + 1] = e.position[1]; d[o + 2] = e.position[2];
        d[o + 3] = e.size[0]; d[o + 4] = e.size[1]; d[o + 5] = e.size[2];
        d[o + 6] = e.tiles[0]; d[o + 7] = e.tiles[1]; d[o + 8] = e.tiles[2];
        d[o + 9] = c[0]; d[o + 10] = c[1]; d[o + 11] = c[2]; d[o + 12] = 1;
      }
      this.renderer.setBlocks(B.blocks);
      this.blocksDirty = false;
    }

    B.sprites.reset();
    B.shadows.reset();
    const editing = this.mode === 'edit';
    const pulse = 0.5 + 0.5 * Math.sin(this.realTime * 7);
    for (const e of this.entities) {
      if (e.kind !== 'actor' || !e.visible) continue;
      const s = e.sprite, p = e.renderPosition;
      const frame = animFrame(this.sprites.anims, s.anim, s.time);
      const uv = this.sprites.frameUV(frame, this._uv);
      const c = hexToRgb(s.tint);
      const o = B.sprites.alloc(), d = B.sprites.data;
      d[o] = p[0]; d[o + 1] = p[1]; d[o + 2] = p[2];
      d[o + 3] = s.size[0]; d[o + 4] = s.size[1];
      d[o + 5] = uv[0]; d[o + 6] = uv[1]; d[o + 7] = uv[2]; d[o + 8] = uv[3];
      d[o + 9] = c[0]; d[o + 10] = c[1]; d[o + 11] = c[2];
      d[o + 12] = 1 + (editing && this.selection === e ? 0.35 * pulse : 0);
      d[o + 13] = s.flipX ? 1 : 0;
      if (s.shadow) {
        const g = this.physics.groundBelow(p[0], p[1] + 0.05, p[2], 12);
        if (g !== null) {
          const h = p[1] - g;
          const r = s.size[0] * 0.34 * clamp(1 - h * 0.12, 0.35, 1);
          B.shadows.push(p[0], g + 0.002, p[2], r);
        }
      }
    }

    B.lines.reset();
    B.overlay.reset();
    if (editing && this.showGrid) this._pushGrid(B.lines);
    if (this.showColliders) {
      for (const b of this.physics.statics.values()) this._pushBox(B.lines, b.min, b.max, 0.3, 0.9, 1, 0.35);
      for (const b of this.physics.bodies) {
        const p = b.owner ? b.owner.renderPosition : b.position;
        vec3.set(this._bmin, p[0] - b.radius, p[1], p[2] - b.radius);
        vec3.set(this._bmax, p[0] + b.radius, p[1] + b.height, p[2] + b.radius);
        this._pushBox(B.lines, this._bmin, this._bmax, 1, 0.35, 0.3, 0.8);
      }
    }
    // Les plugins dessinent leurs gizmos (pinceau terrain, zones…) : lines = testées en profondeur, overlay = toujours visibles.
    this.signals.emit('render:lines', { lines: B.lines, overlay: B.overlay, pushBox: (buf, mn, mx, r, g, b, a) => this._pushBox(buf, mn, mx, r, g, b, a) });
    if (editing && this.selection && this.byId.has(this.selection.id)) {
      this.selection.getBounds(this._bmin, this._bmax);
      this._pushBox(B.overlay, this._bmin, this._bmax, 0.784, 0.659, 0.294, 0.95);
    }
  }

  _pushGrid(buf) {
    const cx = Math.round(this.camera.pivot[0]), cz = Math.round(this.camera.pivot[2]);
    const R = 16, y = 0.012;
    for (let i = -R; i <= R; i++) {
      const major = (cx + i) % 4 === 0;
      const a = major ? 0.22 : 0.08;
      buf.push(cx + i, y, cz - R, 0.78, 0.66, 0.29, a);
      buf.push(cx + i, y, cz + R, 0.78, 0.66, 0.29, a);
      const majorZ = (cz + i) % 4 === 0;
      const b = majorZ ? 0.22 : 0.08;
      buf.push(cx - R, y, cz + i, 0.78, 0.66, 0.29, b);
      buf.push(cx + R, y, cz + i, 0.78, 0.66, 0.29, b);
    }
    buf.push(cx - R, y, 0, 0.9, 0.25, 0.2, 0.6); buf.push(cx + R, y, 0, 0.9, 0.25, 0.2, 0.6);
    buf.push(0, y, cz - R, 0.25, 0.45, 0.95, 0.6); buf.push(0, y, cz + R, 0.25, 0.45, 0.95, 0.6);
  }

  _pushBox(buf, mn, mx, r, g, b, a) {
    const X = [mn[0], mx[0]], Y = [mn[1], mx[1]], Z = [mn[2], mx[2]];
    const edge = (x0, y0, z0, x1, y1, z1) => { buf.push(x0, y0, z0, r, g, b, a); buf.push(x1, y1, z1, r, g, b, a); };
    for (const y of Y) {
      edge(X[0], y, Z[0], X[1], y, Z[0]); edge(X[1], y, Z[0], X[1], y, Z[1]);
      edge(X[1], y, Z[1], X[0], y, Z[1]); edge(X[0], y, Z[1], X[0], y, Z[0]);
    }
    for (const x of X) for (const z of Z) edge(x, Y[0], z, x, Y[1], z);
  }
}
