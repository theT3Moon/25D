// plugins/world-events.js — Événements du monde : séisme, éruption, débris ; déclencheurs configurables.
//
// Signaux écoutés (émettables depuis StoryScript, un bouton, un autre plugin) :
//   world:quake    { intensity?: 0..1, duration?: s, center?: [x,y,z], radius?: m, deform?: bool }
//   world:eruption {}                                   → relaie volcano:wake (plugin narratif)
// Signaux émis : world:quake-start, world:quake-end, world:crumble { entity }
// Services : 'fx' (burst de débris), 'world' (quake(), eruption(), état).
// Tags reconnus : « fragile » (s'effondre), « crafted » et « volcanic » (peuvent s'effondrer).

const CRUMBLE_TAGS = ['fragile', 'crafted', 'volcanic'];
let W = null;

const el = (doc, tag, props = {}, ...kids) => {
  const e = doc.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'on') for (const [n, f] of Object.entries(v)) e.addEventListener(n, f);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, String(v));
  }
  for (const c of kids.flat()) if (c) e.append(c);
  return e;
};

function rnd() {
  W.seed ^= W.seed << 13; W.seed ^= W.seed >>> 17; W.seed ^= W.seed << 5;
  return (W.seed >>> 0) / 4294967296;
}

/* --------------------------------------------------------------- Débris */
function burst(pos, { count = 10, tile = 3, tint = '#ffffff', speed = 4, life = 1.4, size = 0.18 } = {}) {
  const { engine } = W.ctx;
  for (let i = 0; i < count && W.particles.length < 240; i++) {
    const a = rnd() * Math.PI * 2;
    const s = speed * (0.4 + rnd() * 0.8);
    const e = engine.createEntity({
      kind: 'block', transient: true, name: 'debris', tags: ['debris'], solid: false,
      position: [pos[0] + (rnd() - 0.5) * 0.4, pos[1] + rnd() * 0.3, pos[2] + (rnd() - 0.5) * 0.4],
      size: [size, size, size], tiles: [tile, tile, tile], tint,
    });
    W.particles.push({ e, v: [Math.cos(a) * s, 3 + rnd() * speed, Math.sin(a) * s], life: life * (0.6 + rnd() * 0.6) });
  }
}

function updateParticles(dt) {
  const { engine, physics } = W.ctx;
  if (!W.particles.length) return;
  for (let i = W.particles.length - 1; i >= 0; i--) {
    const p = W.particles[i];
    const q = p.e.position;
    p.life -= dt;
    p.v[1] += physics.gravity * dt;
    q[0] += p.v[0] * dt; q[1] += p.v[1] * dt; q[2] += p.v[2] * dt;
    const g = physics.groundBelow(q[0], q[1] + 0.3, q[2], 1);
    if (g !== null && q[1] < g + 0.09) { q[1] = g + 0.09; p.v[0] *= 0.6; p.v[2] *= 0.6; p.v[1] = Math.abs(p.v[1]) * 0.25; }
    if (p.life <= 0 || q[1] < physics.killY) { engine.removeEntity(p.e); W.particles.splice(i, 1); }
  }
  engine.blocksDirty = true;
}

/* --------------------------------------------------------------- Séisme */
function quake(opts = {}) {
  const { engine, signals } = W.ctx;
  if (engine.mode !== 'play') { engine.log('séisme ignoré : passez en Play (F5)'); return false; }
  const player = engine.findByTag('player');
  const center = Array.isArray(opts.center) ? opts.center : player ? Array.from(player.position) : Array.from(engine.camera.pivot);
  const q = {
    intensity: Math.max(0.05, Math.min(1, Number(opts.intensity ?? W.defaults.intensity))),
    duration: Math.max(0.5, Math.min(30, Number(opts.duration ?? W.defaults.duration))),
    radius: Math.max(2, Number(opts.radius ?? W.defaults.radius)),
    deform: opts.deform ?? W.defaults.deform,
    center, t: 0, hop: 0, warp: 0,
  };
  W.quakes.push(q);
  signals.emit('world:quake-start', { ...q });
  return true;
}

function updateQuakes(dt) {
  const { engine, camera, signals } = W.ctx;
  for (let k = W.quakes.length - 1; k >= 0; k--) {
    const q = W.quakes[k];
    q.t += dt;
    const u = q.t / q.duration;
    // Enveloppe attaque/déclin : montée 15 %, plateau, extinction quadratique.
    const env = u < 0.15 ? u / 0.15 : u > 0.6 ? Math.max(0, 1 - ((u - 0.6) / 0.4) ** 2) : 1;
    const amp = q.intensity * env;
    camera.pivot[0] += (rnd() - 0.5) * amp * 0.5;
    camera.pivot[1] += (rnd() - 0.5) * amp * 0.3;
    camera.pivot[2] += (rnd() - 0.5) * amp * 0.5;

    q.hop += dt;
    if (q.hop > 0.28) {
      q.hop = 0;
      for (const b of W.ctx.physics.bodies) {
        if (!b.dynamic || !b.onGround) continue;
        b.velocity[1] += 2.2 * amp + rnd() * amp;
        b.velocity[0] += (rnd() - 0.5) * 2 * amp;
        b.velocity[2] += (rnd() - 0.5) * 2 * amp;
      }
      // Effondrement probabiliste des blocs fragiles dans le rayon.
      const r2 = q.radius * q.radius;
      for (const tag of CRUMBLE_TAGS) {
        for (const e of engine.findAllByTag(tag)) {
          if (e.kind !== 'block' || e.hasTag('flying')) continue;
          const dx = e.position[0] - q.center[0], dz = e.position[2] - q.center[2];
          if (dx * dx + dz * dz > r2) continue;
          const chance = (tag === 'fragile' ? 0.5 : 0.18) * amp;
          if (rnd() < chance) {
            burst(e.position, { count: 6, tile: e.tiles[1], tint: e.tint, speed: 3 });
            signals.emit('world:crumble', { entity: e });
            engine.removeEntity(e);
          }
        }
      }
    }
    if (q.deform) {
      q.warp += dt;
      const terrain = engine.services.get('terrain');
      if (terrain && terrain.exists && q.warp > 0.5) {
        q.warp = 0;
        const a = rnd() * Math.PI * 2, d = rnd() * q.radius;
        const x = q.center[0] + Math.cos(a) * d, z = q.center[2] + Math.sin(a) * d;
        terrain.perturb(x, z, 1.6, Math.max(1, Math.round(amp * 2)), rnd);
        const h = terrain.heightAt(x, z);
        if (h !== null) burst([x, h + 0.1, z], { count: 5, tile: 2, speed: 2.5 });
      }
    }
    if (q.t >= q.duration) {
      W.quakes.splice(k, 1);
      signals.emit('world:quake-end', { center: q.center });
    }
  }
}

function eruption() {
  W.ctx.signals.emit('volcano:wake', { source: 'world' });
}

/* --------------------------------------------------------------- Onglet « Monde » */
function renderTab(panel) {
  const doc = panel.ownerDocument;
  const num = (label, key, min, max, step) => {
    const inp = el(doc, 'input', { type: 'number', class: 'input', min, max, step });
    inp.value = String(W.defaults[key]);
    inp.addEventListener('change', () => { W.defaults[key] = Number(inp.value); });
    return el(doc, 'div', { class: 'field' }, el(doc, 'label', { class: 'field-label', text: label }), inp);
  };
  const deform = el(doc, 'input', { type: 'checkbox' });
  deform.checked = W.defaults.deform;
  deform.addEventListener('change', () => { W.defaults.deform = deform.checked; });
  panel.append(
    el(doc, 'div', { class: 'section' },
      el(doc, 'h3', { text: 'Séisme' }),
      num('Intensité (0–1)', 'intensity', 0.05, 1, 0.05),
      num('Durée (s)', 'duration', 0.5, 30, 0.5),
      num('Rayon (m)', 'radius', 2, 64, 1),
      el(doc, 'label', { class: 'chk' }, deform, ' Déformer le terrain'),
      el(doc, 'div', { class: 'btn-row' },
        el(doc, 'button', { class: 'btn primary', type: 'button', on: { click: () => quake({}) } }, 'Déclencher (Play)'))),
    el(doc, 'div', { class: 'section' },
      el(doc, 'h3', { text: 'Éruption' }),
      el(doc, 'div', { class: 'btn-row' },
        el(doc, 'button', { class: 'btn', type: 'button', on: { click: eruption } }, 'Réveiller le volcan (Play)'))),
    el(doc, 'div', { class: 'section' },
      el(doc, 'h3', { text: 'Depuis un script' }),
      el(doc, 'p', { class: 'hint', text: 'StoryScript : « story:boss once > emit world:quake ». Brique WorldEvent : déclenchement par signal, minuterie ou zone. Tags « fragile », « crafted », « volcanic » : blocs qui peuvent s’effondrer.' })),
  );
}

/* --------------------------------------------------------------- Plugin */
export default {
  id: 'world-events',
  name: 'Événements du monde',
  version: '1.0.0',

  setup(ctx) {
    W = {
      ctx, quakes: [], particles: [], seed: 0x1234567,
      defaults: { intensity: 0.6, duration: 4, radius: 12, deform: true },
    };
    ctx.engine.services.set('fx', { burst: (pos, o) => burst(pos, o) });
    ctx.engine.services.set('world', {
      quake: (o) => quake(o || {}), eruption,
      get quaking() { return !!(W && W.quakes.length); },
    });
    ctx.on('world:quake', (p) => quake(p || {}));
    ctx.on('world:eruption', eruption);
    ctx.on('engine:update', ({ dt, mode }) => {
      if (mode !== 'play') return;
      updateQuakes(dt);
      updateParticles(dt);
    });
    ctx.on('engine:mode', () => { W.quakes = []; W.particles = []; });
    const mount = () => ctx.engine.ui && ctx.engine.ui.addTab({ id: 'world', label: 'Monde', render: renderTab });
    if (ctx.engine.ui) mount(); else ctx.on('editor:ready', mount);
  },

  teardown(ctx) {
    if (!W) return;
    for (const p of W.particles) ctx.engine.removeEntity(p.e);
    if (ctx.engine.ui) ctx.engine.ui.removeTab('world');
    ctx.engine.services.delete('fx');
    ctx.engine.services.delete('world');
    W = null;
  },

  nodes: [
    {
      type: 'WorldEvent',
      label: 'Déclencheur d’événement',
      schema: {
        event: { type: 'enum', default: 'quake', options: ['quake', 'eruption'] },
        trigger: { type: 'enum', default: 'signal', options: ['signal', 'interval', 'zone'] },
        signal: { type: 'string', default: 'story:event' },
        interval: { type: 'number', default: 30, min: 1, max: 3600, step: 1 },
        radius: { type: 'number', default: 4, min: 0.5, max: 64, step: 0.5 },
        once: { type: 'bool', default: true },
        intensity: { type: 'number', default: 0.6, min: 0.05, max: 1, step: 0.05 },
        duration: { type: 'number', default: 4, min: 0.5, max: 30, step: 0.5 },
        deformTerrain: { type: 'bool', default: true },
      },
      create(entity, props, ctx) {
        let fired = false;
        let timer = 0;
        let inside = false;
        const fire = () => {
          if (props.once && fired) return;
          fired = true;
          if (props.event === 'eruption') ctx.signals.emit('world:eruption', { source: entity });
          else {
            ctx.signals.emit('world:quake', {
              intensity: props.intensity, duration: props.duration, center: Array.from(entity.position),
              radius: Math.max(props.radius * 3, 8), deform: props.deformTerrain,
            });
          }
        };
        return {
          start() { if (props.trigger === 'signal') ctx.on(props.signal, fire); },
          saveState() { return { fired, timer, inside }; },
          loadState(st) { fired = !!st.fired; timer = Number(st.timer) || 0; inside = !!st.inside; },
          onPropsChanged(p) { props = p; },
          update(dt) {
            if (props.trigger === 'interval') {
              timer += dt;
              if (timer >= props.interval) { timer = 0; fire(); }
            } else if (props.trigger === 'zone') {
              const pl = ctx.engine.findByTag('player');
              if (!pl) return;
              const now = Math.hypot(pl.position[0] - entity.position[0], pl.position[2] - entity.position[2]) <= props.radius;
              if (now && !inside) fire();
              inside = now;
            }
          },
        };
      },
    },
  ],
};
