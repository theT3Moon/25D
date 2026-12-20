// camera.js — Caméra 3e personne orbitale / follow.
// État : pivot lissé + coordonnées sphériques (yaw, pitch, distance) amorties exponentiellement
// (indépendant du framerate). Anti-occlusion : raycast pivot→caméra contre la géométrie statique.

import { vec3, mat4, clamp, damp, dampAngle, DEG2RAD } from './math.js';

const UP = vec3.create(0, 1, 0);

export class ThirdPersonCamera {
  constructor(opts = {}) {
    this.fov = (opts.fov ?? 50) * DEG2RAD;
    this.near = opts.near ?? 0.1;
    this.far = opts.far ?? 160;

    this.pivot = vec3.create(0, 1, 0);
    this.goal = vec3.create(0, 1, 0);
    this.yaw = this.targetYaw = opts.yaw ?? Math.PI / 4;
    this.pitch = this.targetPitch = (opts.pitch ?? 35) * DEG2RAD;
    this.distance = this.targetDistance = opts.distance ?? 11;
    this.minPitch = 10 * DEG2RAD;
    this.maxPitch = 82 * DEG2RAD;
    this.minDistance = 2.5;
    this.maxDistance = 45;
    this.stepYaw = Math.PI / 4;
    this.stepPitch = 10 * DEG2RAD;
    this.followOffsetY = 1.0;
    this.pivotLambda = 9;
    this.angleLambda = 12;

    /** @type {{renderPosition: Float32Array}|null} */
    this.follow = null;
    /** @type {((o:Float32Array,d:Float32Array,max:number)=>number|null)|null} */
    this.occluder = null;
    this._effDistance = this.distance;

    this.position = vec3.create();
    this.right = vec3.create(1, 0, 0);
    this.forwardXZ = vec3.create(0, 0, -1);
    this.rightXZ = vec3.create(1, 0, 0);
    this.view = mat4.create();
    this.proj = mat4.create();
    this.viewProj = mat4.create();
    this.invViewProj = mat4.create();
    this._dir = vec3.create();
    this._tmp = vec3.create();
  }

  rotateStep(dir) { this.targetYaw += dir * this.stepYaw; }
  tiltStep(dir) {
    this.targetPitch = clamp(this.targetPitch + dir * this.stepPitch, this.minPitch, this.maxPitch);
  }
  /** Orbite libre à la souris (pixels écran). */
  orbit(dx, dy) {
    this.targetYaw -= dx * 0.008;
    this.targetPitch = clamp(this.targetPitch + dy * 0.006, this.minPitch, this.maxPitch);
  }
  zoom(wheelDelta) {
    this.targetDistance = clamp(this.targetDistance * Math.exp(wheelDelta * 0.0012), this.minDistance, this.maxDistance);
  }
  /** Déplacement du pivot dans le repère horizontal de la caméra (mode édition). */
  pan(dRight, dForward) {
    vec3.scaleAndAdd(this.goal, this.goal, this.rightXZ, dRight);
    vec3.scaleAndAdd(this.goal, this.goal, this.forwardXZ, dForward);
  }
  focus(p, snapNow = false) {
    vec3.set(this.goal, p[0], p[1] + this.followOffsetY, p[2]);
    if (snapNow) vec3.copy(this.pivot, this.goal);
  }

  /**
   * @param {number} dt
   * @param {number} aspect
   * @param {import('./engine.js').Input|null} input
   */
  update(dt, aspect, input) {
    if (input) {
      if (input.wasPressed('KeyQ')) this.rotateStep(-1);
      if (input.wasPressed('KeyE')) this.rotateStep(1);
      if (input.wasPressed('KeyR')) this.tiltStep(1);
      if (input.wasPressed('KeyF') && !input.ctrl) this.tiltStep(-1);
    }
    if (this.follow) {
      const p = this.follow.renderPosition;
      vec3.set(this.goal, p[0], p[1] + this.followOffsetY, p[2]);
    }
    this.pivot[0] = damp(this.pivot[0], this.goal[0], this.pivotLambda, dt);
    this.pivot[1] = damp(this.pivot[1], this.goal[1], this.pivotLambda, dt);
    this.pivot[2] = damp(this.pivot[2], this.goal[2], this.pivotLambda, dt);
    this.yaw = dampAngle(this.yaw, this.targetYaw, this.angleLambda, dt);
    this.pitch = damp(this.pitch, this.targetPitch, this.angleLambda, dt);
    this.distance = damp(this.distance, this.targetDistance, this.angleLambda, dt);

    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    vec3.set(this._dir, sy * cp, sp, cy * cp);

    // Anti-occlusion : contraction immédiate, relâchement amorti.
    let wanted = this.distance;
    if (this.occluder) {
      const hit = this.occluder(this.pivot, this._dir, this.distance);
      if (hit !== null && hit !== undefined) wanted = Math.max(0.6, hit - 0.35);
    }
    this._effDistance = wanted < this._effDistance ? wanted : damp(this._effDistance, wanted, 4, dt);

    vec3.scaleAndAdd(this.position, this.pivot, this._dir, this._effDistance);
    mat4.lookAt(this.view, this.position, this.pivot, UP);
    mat4.perspective(this.proj, this.fov, aspect, this.near, this.far);
    mat4.multiply(this.viewProj, this.proj, this.view);
    mat4.invert(this.invViewProj, this.viewProj);

    vec3.set(this.right, this.view[0], this.view[4], this.view[8]);
    vec3.set(this.forwardXZ, -sy, 0, -cy);
    vec3.set(this.rightXZ, cy, 0, -sy);
  }

  /** Projette un point monde → NDC (x, y ∈ [-1,1]) ; z > 1 ou w < 0 = hors champ. */
  project(out, p) {
    const m = this.viewProj;
    const x = p[0], y = p[1], z = p[2];
    const w = m[3] * x + m[7] * y + m[11] * z + m[15];
    out[0] = (m[0] * x + m[4] * y + m[8] * z + m[12]) / w;
    out[1] = (m[1] * x + m[5] * y + m[9] * z + m[13]) / w;
    out[2] = w;
    return out;
  }

  serialize() {
    return {
      yaw: this.targetYaw, pitch: this.targetPitch, distance: this.targetDistance,
      pivot: Array.from(this.goal),
    };
  }
  restore(s) {
    if (!s) return;
    this.yaw = this.targetYaw = s.yaw ?? this.targetYaw;
    this.pitch = this.targetPitch = s.pitch ?? this.targetPitch;
    this.distance = this.targetDistance = s.distance ?? this.targetDistance;
    if (s.pivot) { vec3.set(this.goal, s.pivot[0], s.pivot[1], s.pivot[2]); vec3.copy(this.pivot, this.goal); }
  }
}
