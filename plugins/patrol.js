// plugins/patrol.js — Brique Patrol : oscillation sinusoïdale configurable.
// Trajectoire analytique p(t) = origine + A·f(ωt + φ) : aucune dérive numérique, quel que soit dt.
// Si l'entité porte un corps dynamique, la trajectoire est suivie en vitesse (collisions conservées).

const DEG = Math.PI / 180;

export default {
  id: 'patrol',
  name: 'Patrol',
  version: '1.1.0',
  nodes: [
    {
      type: 'Patrol',
      label: 'Patrouille sinusoïdale',
      schema: {
        axis: { type: 'enum', default: 'x', options: ['x', 'z', 'circle', 'figure8'] },
        amplitude: { type: 'number', default: 2, min: 0, max: 50, step: 0.1 },
        frequency: { type: 'number', default: 0.25, min: 0, max: 5, step: 0.01 },
        phase: { type: 'number', default: 0, min: 0, max: 360, step: 1 },
        hop: { type: 'number', default: 0, min: 0, max: 3, step: 0.05 },
        hopRate: { type: 'number', default: 2, min: 0.1, max: 12, step: 0.1 },
        faceMovement: { type: 'bool', default: true },
      },
      create(entity, props, ctx) {
        const origin = Float32Array.from(entity.position);
        const TAU = ctx.math.TAU;
        let t = 0;

        const offset = (time, out) => {
          const a = TAU * props.frequency * time + props.phase * DEG;
          const A = props.amplitude;
          switch (props.axis) {
            case 'z': out[0] = 0; out[1] = A * Math.sin(a); break;
            case 'circle': out[0] = A * Math.cos(a); out[1] = A * Math.sin(a); break;
            case 'figure8': out[0] = A * Math.sin(a); out[1] = A * 0.5 * Math.sin(2 * a); break;
            default: out[0] = A * Math.sin(a); out[1] = 0; break;
          }
          return out;
        };
        const cur = new Float32Array(2);
        const nxt = new Float32Array(2);

        return {
          onPropsChanged(p) { props = p; },
          update(dt) {
            if (dt <= 0) return;
            t += dt;
            offset(t, cur);
            const tx = origin[0] + cur[0];
            const tz = origin[2] + cur[1];
            const hopY = props.hop > 0 ? Math.abs(Math.sin(TAU * props.hopRate * t * 0.5)) * props.hop : 0;

            if (entity.body && entity.body.dynamic) {
              // Suivi en vitesse : v = (cible - position) / dt, borné pour rester stable.
              const maxV = 30;
              entity.body.velocity[0] = Math.max(-maxV, Math.min(maxV, (tx - entity.position[0]) / dt));
              entity.body.velocity[2] = Math.max(-maxV, Math.min(maxV, (tz - entity.position[2]) / dt));
              if (props.hop > 0 && entity.body.onGround) entity.body.velocity[1] = Math.sqrt(2 * 30 * props.hop);
            } else {
              entity.position[0] = tx;
              entity.position[1] = origin[1] + hopY;
              entity.position[2] = tz;
            }

            if (props.faceMovement && entity.sprite) {
              // Direction écran = dérivée de la trajectoire projetée sur l'axe droit de la caméra.
              offset(t + 1 / 60, nxt);
              const dx = nxt[0] - cur[0], dz = nxt[1] - cur[1];
              const r = ctx.camera.rightXZ;
              const screenDx = dx * r[0] + dz * r[2];
              if (Math.abs(screenDx) > 1e-4) entity.sprite.flipX = screenDx < 0;
            }
          },
          destroy() {
            entity.position.set(origin);
          },
        };
      },
    },
  ],
};
