// plugins/locomotion.js — Nage et escalade, en briques à ajouter APRÈS PlayerController sur le joueur.
//
// Ordre d'exécution dans une frame : PlayerController (intention : vitesse) → Swimmer / Climber
// (corrigent la vitesse et la gravité) → physique à pas fixe. Les deux briques posent
// entity.runtime.animLock pour reprendre la main sur l'animation, et entity.runtime.moveState
// ('swim' | 'climb' | null) pour informer les autres plugins.
// Eau : service 'water' (terrain) ou entités taguées « water ». Compétences : service 'skills' (RPG), optionnel.

function waterLevel(engine, x, z) {
  const svc = engine.services.get('water');
  const lvl = svc ? svc.levelAt(x, z) : null;
  if (lvl !== null && lvl !== undefined) return lvl;
  // Volumes d'eau posés à la main (blocs tagués « water ») : surface = face supérieure.
  for (const e of engine.findAllByTag('water')) {
    if (e.transient || e.kind !== 'block') continue;
    const p = e.position, s = e.size;
    if (Math.abs(x - p[0]) <= s[0] / 2 && Math.abs(z - p[2]) <= s[2] / 2) return p[1] + s[1] / 2;
  }
  return null;
}

function skillLevel(engine, name) {
  const s = engine.services.get('skills');
  return s ? s.level(name) : 0;
}

function xpTicker(signals, skill) {
  let acc = 0;
  return (dt) => {
    acc += dt;
    if (acc >= 1) { acc -= 1; signals.emit('rpg:xp', { skill, amount: 2 }); }
  };
}

export default {
  id: 'locomotion',
  name: 'Nage & escalade',
  version: '1.0.0',
  nodes: [
    {
      type: 'Swimmer',
      label: 'Nage',
      schema: {
        maxSpeed: { type: 'number', default: 2.8, min: 0.5, max: 15, step: 0.1 },
        floatDepth: { type: 'number', default: 0.35, min: 0, max: 2, step: 0.05 },
        buoyancy: { type: 'number', default: 12, min: 1, max: 60, step: 0.5 },
        drag: { type: 'number', default: 3.5, min: 0, max: 20, step: 0.1 },
        leap: { type: 'number', default: 8, min: 0, max: 20, step: 0.1 },
        boatSpeed: { type: 'number', default: 6.5, min: 1, max: 20, step: 0.1 },
        animSwim: { type: 'anim', default: 'hero_swim' },
      },
      create(entity, props, ctx) {
        const { engine, input, signals } = ctx;
        let swimming = false;
        let boating = false;
        let savedGravity = 1;
        let boat = null;            // entité transitoire du bateau, attachée sous le joueur
        const xp = xpTicker(signals, 'natation');
        const hasBoat = () => { const inv = engine.services.get('inventory'); return !!(inv && inv.count('bateau') > 0); };
        const exit = () => {
          if (!swimming && !boating) return;
          const wasBoat = boating;
          swimming = false;
          boating = false;
          if (entity.body) entity.body.gravityScale = savedGravity;
          if (entity.runtime.animLock === 'swim' || entity.runtime.animLock === 'boat') entity.runtime.animLock = null;
          if (entity.runtime.moveState === 'swim' || entity.runtime.moveState === 'boat') entity.runtime.moveState = null;
          if (boat) boat.attach.visible = false;
          signals.emit(wasBoat ? 'player:boat-end' : 'player:swim-end', { entity });
        };
        const showBoat = () => {
          if (!boat || !engine.byId.has(boat.id)) {
            boat = engine.createEntity({ kind: 'actor', transient: true, name: 'bateau_joueur', tags: ['boat'], position: Array.from(entity.position), sprite: { anim: 'bateau', size: [1.6, 1.6], shadow: false } });
            boat.attach = { to: entity, offset: [0, -0.38, -0.03], mirror: true, visible: true };
          }
          boat.attach.visible = true;
        };
        return {
          onPropsChanged(p) { props = p; },
          update(dt) {
            const b = entity.body;
            if (!b || entity.runtime.animLock === 'death') return; // mort en cours : animation figée
            const p = entity.position;
            const level = waterLevel(engine, p[0], p[2]);
            const wsvc = engine.services.get('water');
            const visc = wsvc && wsvc.viscosity ? wsvc.viscosity(p[0], p[2]) : 1;

            // Bateau : posséder un bateau et toucher l'eau = naviguer à la surface (ni nage, ni froid).
            if (level !== null && hasBoat() && p[1] < level + 0.25 && !boating) {
              if (swimming) { swimming = false; signals.emit('player:swim-end', { entity }); } else savedGravity = b.gravityScale;
              boating = true;
              b.gravityScale = 0;
              entity.runtime.moveState = 'boat';
              showBoat();
              signals.emit('player:boat-start', { entity, level });
            }
            if (boating) {
              if (level === null || !hasBoat()) { exit(); return; }
              b.velocity[1] = (level + 0.02 - p[1]) * 8;
              if (input.wasPressed('Space')) { b.velocity[1] = props.leap; exit(); signals.emit('player:swim-leap', { entity }); return; }
              const max = props.boatSpeed / visc;
              const h = Math.hypot(b.velocity[0], b.velocity[2]);
              const intent = input.moveIntent ? input.moveIntent() : null;
              if (intent && h < max && (intent[0] || intent[1])) { b.velocity[0] *= 1.06; b.velocity[2] *= 1.06; }
              const h2 = Math.hypot(b.velocity[0], b.velocity[2]);
              if (h2 > max) { b.velocity[0] *= max / h2; b.velocity[2] *= max / h2; }
              entity.runtime.animLock = 'boat';
              const idle = entity.runtime.idleAnim || 'hero_idle';
              if (entity.sprite.anim !== idle) { entity.sprite.anim = idle; entity.sprite.time = 0; }
              xp(dt * 0.5);
              return;
            }

            const submerged = level !== null && p[1] < level - 0.3;
            if (submerged && !swimming) {
              swimming = true;
              savedGravity = b.gravityScale;
              b.gravityScale = 0.1;
              entity.runtime.moveState = 'swim';
              signals.emit('player:swim-start', { entity, level });
            } else if (!submerged && swimming && (level === null || p[1] > level - 0.15)) {
              exit();
            }
            if (!swimming) return;

            // Flottaison amortie vers (surface − floatDepth) : ressort critique discret.
            const target = level - props.floatDepth;
            b.velocity[1] += (target - p[1]) * props.buoyancy * dt;
            b.velocity[1] *= Math.exp(-props.drag * visc * dt);
            if (input.wasPressed('Space') && p[1] > level - props.floatDepth - 0.25) {
              b.velocity[1] = props.leap; // bond hors de l'eau vers la berge
              signals.emit('player:swim-leap', { entity });
            }
            const max = props.maxSpeed * (1 + 0.08 * skillLevel(engine, 'natation')) / visc; // le slime freine
            const h = Math.hypot(b.velocity[0], b.velocity[2]);
            if (h > max) { b.velocity[0] *= max / h; b.velocity[2] *= max / h; }

            if (entity.runtime.animLock !== 'climb') {
              entity.runtime.animLock = 'swim';
              if (entity.sprite.anim !== props.animSwim) { entity.sprite.anim = props.animSwim; entity.sprite.time = 0; }
            }
            xp(dt);
          },
          destroy() { exit(); if (boat) { engine.removeEntity(boat); boat = null; } },
        };
      },
    },
    {
      type: 'Climber',
      label: 'Escalade',
      schema: {
        speed: { type: 'number', default: 2.4, min: 0.2, max: 12, step: 0.1 },
        onlyTagged: { type: 'bool', default: false },
        tag: { type: 'string', default: 'climbable' },
        topHop: { type: 'number', default: 4, min: 0, max: 15, step: 0.1 },
        animClimb: { type: 'anim', default: 'hero_climb' },
      },
      create(entity, props, ctx) {
        const { engine, signals, physics } = ctx;
        let climbing = false;
        let lastTop = 0; // sommet du dernier mur agrippé (pour calibrer le saut final)
        const xp = xpTicker(signals, 'escalade');
        // Vitesse verticale minimale pour franchir le rebord : v = √(2·|g|·Δh), Δh = hauteur restante + marge.
        const hopToTop = (b) => {
          const g = Math.abs(physics.gravity * (b.gravityScale ?? 1));
          const dh = Math.max(0, lastTop - entity.position[1]) + 0.2;
          return Math.max(props.topHop, Math.sqrt(2 * g * dh));
        };
        const stop = (hop) => {
          if (!climbing) return;
          climbing = false;
          if (entity.runtime.animLock === 'climb') entity.runtime.animLock = null;
          if (entity.runtime.moveState === 'climb') entity.runtime.moveState = null;
          if (hop && entity.body) entity.body.velocity[1] = Math.max(entity.body.velocity[1], hopToTop(entity.body));
          signals.emit('player:climb-end', { entity, top: hop });
        };
        return {
          onPropsChanged(p) { props = p; },
          update(dt) {
            const b = entity.body;
            if (!b || entity.runtime.animLock === 'death') return; // mort en cours : animation figée
            const wall = b.wallBox;
            const owner = wall ? wall.owner : null;
            const allowed = !props.onlyTagged || (owner && owner.hasTag && owner.hasTag(props.tag));
            // Intention : le contrôleur pousse encore vers le mur sur l'axe du contact.
            const pushing = !!wall && b.velocity[b.wallAxis] * b.wallDir > 0.2;
            const remaining = wall ? wall.max[1] - entity.position[1] : 0;
            if (wall && allowed && pushing && remaining > b.stepHeight) {
              if (!climbing) { climbing = true; signals.emit('player:climb-start', { entity, wall: owner }); }
              lastTop = wall.max[1];
              b.velocity[1] = props.speed * (1 + 0.08 * skillLevel(engine, 'escalade'));
              entity.runtime.moveState = 'climb';
              entity.runtime.animLock = 'climb';
              if (entity.sprite.anim !== props.animClimb) { entity.sprite.anim = props.animClimb; entity.sprite.time = 0; }
              xp(dt);
            } else if (climbing) {
              // Rebord à portée de marche (le step-up exige d'être au sol) ou mur disparu en poussant : saut final.
              const atLedge = wall && pushing && remaining <= b.stepHeight;
              stop(atLedge || (!wall && Math.hypot(b.velocity[0], b.velocity[2]) > 0.2));
            }
          },
          destroy() { stop(false); },
        };
      },
    },
  ],
};
