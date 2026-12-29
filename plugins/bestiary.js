// plugins/bestiary.js — Bestiaire du monde ouvert et peuplement des biomes.
//
// Brique « Creature » : comportement par espèce (marche, chasse, sauts, vol, nage), sommeil hors de portée du
// joueur (corps physique figé à plus de 48 m : 140 créatures ne coûtent que celles qui sont proches).
// Les PV, les dégâts de contact et le butin restent ceux de la brique Health (plugin rpg).
// Règles du monde :
//   - un blob tué dans l'eau change l'eau alentour en slime (service water.setLiquid) ; le slime se récolte (X) en gelée ;
//   - les cactus piquent ; le yéti frappe par le froid (mort « gelé »).
// Service 'world-builder' : populate(résultat de génération) crée flore et faune ; clear() retire ce qui a été généré.

export const SPECIES = Object.freeze({
  slime: { label: 'Slime', anim: 'slime_bounce', size: 1, move: 'hopper', speed: 2.2, aggro: 5, hp: 2, damage: 1, cause: 'hit', drop: 'gelee', dropQty: 1, xp: 8, home: 6 },
  blob: { label: 'Blob', anim: 'blob', size: 1, move: 'swimmer', speed: 1.6, aggro: 6, hp: 3, damage: 1, cause: 'hit', drop: 'gelee', dropQty: 1, xp: 12, home: 8 },
  scorpion: { label: 'Scorpion', anim: 'scorpion', facesLeft: true, size: 0.95, move: 'walker', speed: 2.6, aggro: 6, hp: 3, damage: 1, cause: 'hit', drop: 'carapace', dropQty: 1, xp: 14, home: 7 },
  loup: { label: 'Loup', anim: 'loup', facesLeft: true, size: 1.15, move: 'walker', speed: 4.2, aggro: 9, hp: 4, damage: 1, cause: 'hit', drop: 'fourrure', dropQty: 1, xp: 20, home: 12 },
  yeti: { label: 'Yéti', anim: 'yeti', size: 1.6, move: 'walker', speed: 2.4, aggro: 8, hp: 8, damage: 2, cause: 'ice', drop: 'fourrure', dropQty: 2, xp: 40, home: 8 },
  crapaud: { label: 'Crapaud géant', anim: 'crapaud', size: 1.1, move: 'hopper', speed: 2.6, aggro: 5, hp: 3, damage: 1, cause: 'hit', drop: 'gelee', dropQty: 2, xp: 12, home: 6, amphibious: true },
  chauve_souris: { label: 'Chauve-souris', anim: 'chauve_souris', size: 0.8, move: 'flyer', speed: 3.4, aggro: 7, hp: 1, damage: 1, cause: 'hit', drop: 'aile', dropQty: 1, xp: 10, home: 5 },
  crabe: { label: 'Crabe', anim: 'crabe', size: 0.9, move: 'walker', speed: 2, aggro: 4, hp: 2, damage: 1, cause: 'hit', drop: 'carapace', dropQty: 1, xp: 8, home: 5, amphibious: true },
  // Tigre de la jungle : caché dans un buisson (ambush), il bondit quand on passe près et poursuit un moment,
  // puis abandonne (chaseTime) et retourne se cacher près de son nid.
  tigre: { label: 'Tigre', anim: 'tigre', hideAnim: 'tigre_cache', size: 1.35, move: 'walker', speed: 4.4, aggro: 6.5, hp: 5, damage: 1, cause: 'hit', drop: 'fourrure', dropQty: 2, xp: 30, home: 7, ambush: true, chaseTime: 9, pounce: 7 },
  golem: { label: 'Golem de pierre', anim: 'golem', size: 1.7, move: 'walker', speed: 1.4, aggro: 6, hp: 12, damage: 2, cause: 'hit', drop: 'minerai', dropQty: 3, xp: 60, home: 6 },
  // Dinosaures : ils sortent des météorites (plugin meteor), pas de la génération du monde.
  raptor: { label: 'Raptor', anim: 'raptor', size: 1.2, move: 'walker', speed: 5, aggro: 12, hp: 4, damage: 1, cause: 'hit', drop: 'os', dropQty: 1, xp: 25, home: 14 },
  triceratops: { label: 'Tricératops', anim: 'triceratops', size: 2, move: 'walker', speed: 3.2, aggro: 7, hp: 12, damage: 2, cause: 'hit', drop: 'corne', dropQty: 1, xp: 60, home: 10, charge: true },
  trex: { label: 'T-rex', anim: 'trex', size: 3, move: 'walker', speed: 3, aggro: 14, hp: 30, damage: 3, cause: 'hit', drop: 'metal', dropQty: 4, xp: 200, home: 16 },
});

/** Flore générée : sprite, taille, récolte éventuelle. */
export const FLORA_KINDS = Object.freeze({
  arbre: { anim: 'tree', size: 2.6, tags: ['tree'], harvest: { item: 'bois', qty: 2, hits: 3, skill: 'bucheronnage', tool: 'hache', depletedAnim: 'stump', respawn: 60 } },
  sapin: { anim: 'sapin_neige', size: 2.4, tags: ['tree'], harvest: { item: 'bois', qty: 2, hits: 3, skill: 'bucheronnage', tool: 'hache', depletedAnim: 'stump', respawn: 60 } },
  palmier: { anim: 'palmier', size: 2.4, tags: ['tree'], harvest: { item: 'bois', qty: 1, hits: 2, skill: 'bucheronnage', tool: 'hache', depletedAnim: 'stump', respawn: 60 } },
  buisson: { anim: 'bush', size: 1.1, tags: ['decor', 'bush'], harvest: { item: 'baies', qty: 2, hits: 1, skill: 'artisanat', tool: '', depletedAnim: 'bush', respawn: 45 } },
  roseaux: { anim: 'roseaux', size: 1.1, tags: ['decor'] },
  cactus: { anim: 'cactus', size: 1.5, tags: ['cactus'] },
  champignon: { anim: 'champignon', size: 0.9, tags: ['decor'], harvest: { item: 'champignon', qty: 1, hits: 1, skill: 'artisanat', tool: '', depletedAnim: '', respawn: 60 } },
  // Cristaux de pouvoir (sprite blanc teinté par élément) : à miner, pioche conseillée.
  cristal_feu: { anim: 'cristal', size: 1.1, tint: '#ff8a4a', tags: ['crystal', 'rock'], harvest: { item: 'cristal_feu', qty: 1, hits: 5, skill: 'minage', tool: 'pioche', depletedAnim: '', respawn: 240 } },
  cristal_glace: { anim: 'cristal', size: 1.1, tint: '#9fe8ff', tags: ['crystal', 'rock'], harvest: { item: 'cristal_glace', qty: 1, hits: 5, skill: 'minage', tool: 'pioche', depletedAnim: '', respawn: 240 } },
  cristal_foudre: { anim: 'cristal', size: 1.1, tint: '#fff070', tags: ['crystal', 'rock'], harvest: { item: 'cristal_foudre', qty: 1, hits: 5, skill: 'minage', tool: 'pioche', depletedAnim: '', respawn: 240 } },
  cristal_terre: { anim: 'cristal', size: 1.1, tint: '#c89a5a', tags: ['crystal', 'rock'], harvest: { item: 'cristal_terre', qty: 1, hits: 5, skill: 'minage', tool: 'pioche', depletedAnim: '', respawn: 240 } },
  // Jungle : branches où l'on s'accroche (plugin jungle) ; bois à la hache comme les autres arbres.
  arbre_jungle: { anim: 'arbre_jungle', size: 3.4, tags: ['tree', 'jungle-tree'], harvest: { item: 'bois', qty: 3, hits: 4, skill: 'bucheronnage', tool: 'hache', depletedAnim: 'stump', respawn: 90 } },
  // Région cybernétique : ferraille (robots du peuple mécha), bornes lumineuses.
  ferraille: { anim: 'ferraille', size: 0.95, tags: ['scrap'], harvest: { item: 'ferraille', qty: 2, hits: 2, skill: 'minage', tool: '', depletedAnim: '', respawn: 75 } },
  borne: { anim: 'borne', size: 1.6, tags: ['decor', 'beacon', 'glow'] },
  rocher: { anim: 'rock', size: 1.2, tags: ['rock'], harvest: { item: 'pierre', qty: 2, hits: 3, skill: 'minage', tool: 'pioche', depletedAnim: '', respawn: 90 } },
  filon: { anim: 'ore_rock', size: 1.2, tags: ['ore'], harvest: { item: 'minerai', qty: 1, hits: 4, skill: 'minage', tool: 'pioche', depletedAnim: 'rock', respawn: 120 } },
});

export const GENERATED_TAG = 'genere';
const SLEEP_DIST = 48;

/** Description d'entité (scène) pour une créature de l'espèce donnée. */
export function creatureDesc(species, pos, extra = {}) {
  const sp = SPECIES[species] || SPECIES.slime;
  const flying = sp.move === 'flyer' || sp.move === 'swimmer';
  return {
    kind: 'actor', name: species, position: pos, tags: ['enemy', species, ...(extra.tags || [])],
    sprite: { anim: sp.anim, size: [sp.size, sp.size] },
    body: { dynamic: true, radius: 0.28 * sp.size, height: 0.6 * sp.size, gravityScale: flying ? 0 : 1 },
    components: [
      { type: 'Creature', props: { species, homeRadius: sp.home } },
      { type: 'Health', props: { maxHp: sp.hp, contactDamage: sp.damage, damageCause: sp.cause, drop: sp.drop, dropQty: sp.dropQty, xp: sp.xp } },
    ],
  };
}

/** Description d'entité pour un élément de flore. */
export function floraDesc(kind, pos, flip = false) {
  const f = FLORA_KINDS[kind];
  if (!f) return null;
  return {
    kind: 'actor', name: kind, position: pos, tags: [...f.tags, GENERATED_TAG],
    sprite: { anim: f.anim, size: [f.size, f.size], flipX: flip, ...(f.tint ? { tint: f.tint } : {}) },
    components: f.harvest ? [{ type: 'Harvestable', props: { ...f.harvest } }] : [],
  };
}

let B = null;

function rngFor(id) {
  let s = (id * 2654435761) >>> 0 || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };
}

/* --------------------------------------------------------------- Règles du monde */
function onKill({ entity }) {
  if (!B || !entity || !entity.hasTag('blob')) return;
  const w = B.ctx.engine.services.get('water');
  const p = entity.position;
  if (!w || !w.setLiquid || w.liquidAt(p[0], p[2]) !== 'eau') return;
  const n = w.setLiquid(p[0], p[2], 2.6, 'slime');
  if (n > 0) {
    const fx = B.ctx.engine.services.get('fx');
    if (fx) fx.burst([p[0], p[1] + 0.3, p[2]], { count: 14, tile: 10, tint: '#8ae86a', speed: 3.5, life: 0.8, size: 0.14 });
    banner('L’eau se change en slime ! Approche-toi et récolte la gelée (X).');
    B.ctx.signals.emit('bestiary:slime-water', { x: p[0], z: p[2], cells: n });
  }
}

function banner(text) {
  const inv = B.ctx.engine.services.get('inventory');
  if (inv && inv.banner) inv.banner(text, 3);
}

function harvestSlime(player) {
  const w = B.ctx.engine.services.get('water');
  if (!w || !w.liquidAt) return false;
  const p = player.position;
  let best = null, bd = Infinity;
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    const x = Math.floor(p[0]) + dx + 0.5, z = Math.floor(p[2]) + dz + 0.5;
    if (w.liquidAt(x, z) !== 'slime') continue;
    const d = Math.hypot(x - p[0], z - p[2]);
    if (d < bd) { bd = d; best = [x, z]; }
  }
  if (!best || bd > 1.6) return false;
  w.setLiquid(best[0], best[1], 0.5, 'eau');
  const inv = B.ctx.engine.services.get('inventory');
  if (inv) inv.add('gelee', 1);
  B.ctx.signals.emit('rpg:xp', { skill: 'natation', amount: 1 });
  B.ctx.signals.emit('bestiary:slime-harvest', { x: best[0], z: best[1] });
  return true;
}

function cactusContact(player) {
  const skills = B.ctx.engine.services.get('skills');
  if (!skills) return;
  const p = player.position;
  for (const c of B.ctx.engine.findAllByTag('cactus')) {
    const dx = c.position[0] - p[0], dz = c.position[2] - p[2];
    if (dx * dx + dz * dz < 0.3 && Math.abs(c.position[1] - p[1]) < 1.2) { skills.damagePlayer(1, c.position, 'hit'); return; }
  }
}

/* --------------------------------------------------------------- Peuplement */
function clearGenerated() {
  const { engine } = B.ctx;
  const list = engine.entities.filter((e) => e.hasTag(GENERATED_TAG));
  for (const e of list) engine.removeEntity(e);
  return list.length;
}

function populate(res, { replace = true, movePlayer = false } = {}) {
  const { engine } = B.ctx;
  if (replace) clearGenerated();
  let flora = 0, fauna = 0;
  for (const f of res.flora || []) {
    const desc = floraDesc(f.kind, [f.x, f.y, f.z], ((f.x * 7 + f.z * 13) | 0) % 2 === 0);
    if (desc) { engine.createEntity(desc); flora++; }
  }
  for (const a of res.fauna || []) {
    if (!SPECIES[a.species]) continue;
    engine.createEntity(creatureDesc(a.species, [a.x, a.y + 0.02, a.z], { tags: [GENERATED_TAG] }));
    fauna++;
  }
  if (movePlayer && res.spawn) {
    const pl = engine.findByTag('player');
    const ter = engine.services.get('terrain');
    if (pl && ter) {
      const y = (ter.heightAt(res.spawn[0], res.spawn[1]) ?? 0) + 0.05;
      pl.position.set([res.spawn[0], y, res.spawn[1]]);
      engine.notifyChanged(pl);
    }
  }
  B.ctx.signals.emit('bestiary:populated', { flora, fauna });
  return { flora, fauna };
}

/* --------------------------------------------------------------- Plugin */
export default {
  id: 'bestiary',
  name: 'Bestiaire et peuplement',
  version: '1.0.0',
  settings: {
    sleepDistance: { type: 'number', default: SLEEP_DIST, min: 16, max: 200, step: 1, label: 'Distance de sommeil des créatures (m)' },
  },

  setup(ctx, settings) {
    B = { ctx, settings };
    ctx.engine.services.set('world-builder', {
      populate: (res, opts) => populate(res, opts),
      clear: () => clearGenerated(),
      /** Récolte la case de slime la plus proche du joueur (≤ 1,6 m) : gelée +1, la case redevient de l'eau. */
      harvestSlime: (pl) => !!pl && harvestSlime(pl),
      species: SPECIES,
      flora: FLORA_KINDS,
      /** Crée une créature (outil de l'éditeur, événements) ; retourne l'entité. */
      spawn: (species, pos, tags = []) => ctx.engine.createEntity(creatureDesc(species, pos, { tags })),
    });
    ctx.on('rpg:kill', onKill);
    ctx.on('engine:update', ({ mode }) => {
      if (mode !== 'play') return;
      const pl = ctx.engine.findByTag('player');
      if (!pl) return;
      cactusContact(pl);
      const rpg = ctx.registry.plugins.get('rpg');
      const key = rpg && rpg.settings ? rpg.settings.harvestKey : 'KeyX';
      if (ctx.input.wasPressed(key) && harvestSlime(pl)) ctx.input.consume(key);
    });
  },

  onSettingsChange(settings) { if (B) B.settings = settings; },

  teardown(ctx) {
    ctx.engine.services.delete('world-builder');
    B = null;
  },

  nodes: [
    {
      type: 'Creature',
      label: 'Créature (comportement)',
      schema: {
        species: { type: 'enum', default: 'slime', options: Object.keys(SPECIES) },
        homeRadius: { type: 'number', default: 6, min: 0, max: 60, step: 0.5 },
        aggro: { type: 'number', default: -1, min: -1, max: 40, step: 0.5 },
        speed: { type: 'number', default: 0, min: 0, max: 20, step: 0.1 },
      },
      create(entity, props, ctx) {
        const { engine } = ctx;
        let sp = SPECIES[props.species] || SPECIES.slime;
        const home = Float32Array.from(entity.position);
        const rnd = rngFor(entity.id);
        const target = new Float32Array(2);
        let hasTarget = false;
        let timer = rnd() * 2;
        let hop = rnd();
        let t = rnd() * 10;
        let asleep = false;
        // Embuscade : caché tant que le joueur n'approche pas ; chasse bornée dans le temps.
        let hidden = !!sp.ambush;
        let chase = 0;
        let rest = 0;
        const water = () => engine.services.get('water');
        const wetAt = (x, z) => { const w = water(); return w ? w.levelAt(x, z) : null; };
        const aggro = () => (props.aggro >= 0 ? props.aggro : sp.aggro);
        const speed = () => (props.speed > 0 ? props.speed : sp.speed);

        const pickWander = () => {
          hasTarget = false;
          if (rnd() < 0.25) return;                         // pause
          for (let k = 0; k < 6; k++) {
            const a = rnd() * Math.PI * 2, r = rnd() * props.homeRadius;
            const x = home[0] + Math.cos(a) * r, z = home[2] + Math.sin(a) * r;
            const wet = wetAt(x, z) !== null;
            if (sp.move === 'swimmer' ? wet : (sp.amphibious || !wet)) { target[0] = x; target[1] = z; hasTarget = true; return; }
          }
        };

        return {
          start() {
            entity.sprite.anim = hidden && sp.hideAnim ? sp.hideAnim : sp.anim;
            if (entity.body) entity.body.gravityScale = sp.move === 'flyer' || sp.move === 'swimmer' ? 0 : 1;
          },
          onPropsChanged(p) { props = p; sp = SPECIES[props.species] || SPECIES.slime; hidden = !!sp.ambush; entity.sprite.anim = hidden && sp.hideAnim ? sp.hideAnim : sp.anim; },
          saveState() { return { home: Array.from(home) }; },
          loadState(st) { if (Array.isArray(st.home) && st.home.length === 3) home.set(st.home); },
          update(dt) {
            const b = entity.body;
            if (!b) return;
            t += dt;
            const pl = engine.findByTag('player');
            const p = entity.position;
            const sleepD = B ? B.settings.sleepDistance : SLEEP_DIST;
            const dist = pl ? Math.hypot(pl.position[0] - p[0], pl.position[2] - p[2]) : Infinity;
            if (dist > sleepD) {
              if (!asleep) { asleep = true; b.dynamic = false; b.velocity.fill(0); }
              return;
            }
            if (asleep) { asleep = false; b.dynamic = true; }
            // Filet de sécurité : une créature passée sous le sol (poussée dans une paroi) remonte à la surface.
            const ter = engine.services.get('terrain');
            if (ter && ter.exists) {
              const g = ter.heightAt(p[0], p[2], p[1] + 0.5);
              if (g !== null && p[1] < g - 1.2 && !(sp.move === 'swimmer' && wetAt(p[0], p[2]) !== null)) {
                p[1] = g + 0.05; b.prev.set(p); b.velocity.fill(0);
              }
            }

            // États posés par d'autres plugins : gelé (souffle du yéti), en fuite (hurlement), apaisé (rituel du chaman).
            const rt = entity.runtime, tnow = engine.time;
            if (rt.frozenUntil > tnow) {
              b.velocity[0] = 0; b.velocity[2] = 0;
              if (entity.sprite) entity.sprite.tint = '#bfe8ff';
              return;
            }
            if (rt.frozenUntil && entity.sprite && entity.sprite.tint === '#bfe8ff') { entity.sprite.tint = '#ffffff'; rt.frozenUntil = 0; }
            if (rt.fleeUntil > tnow && rt.fleeFrom) {
              let fx = p[0] - rt.fleeFrom[0], fz = p[2] - rt.fleeFrom[1];
              const fl = Math.hypot(fx, fz) || 1; fx /= fl; fz /= fl;
              const fv = speed() * 1.3;
              b.velocity[0] += (fx * fv - b.velocity[0]) * Math.min(1, dt * 8);
              b.velocity[2] += (fz * fv - b.velocity[2]) * Math.min(1, dt * 8);
              if (sp.move === 'flyer') b.velocity[1] = 1;
              const rr = ctx.camera.rightXZ, sd = b.velocity[0] * rr[0] + b.velocity[2] * rr[2];
              if (Math.abs(sd) > 0.15) entity.sprite.flipX = (sd < 0) !== !!sp.facesLeft;
              return;
            }
            const calm = rt.calmUntil > tnow;
            // Cible : le joueur s'il est à portée (et accessible pour cette espèce), sinon une errance autour du nid.
            const skills = engine.services.get('skills');
            const playerOk = pl && !(skills && skills.dead) && Math.abs(pl.position[1] - p[1]) < 3;
            const playerWet = pl ? wetAt(pl.position[0], pl.position[2]) !== null : false;
            const selfWet = wetAt(p[0], p[2]) !== null;
            const reach = sp.move === 'swimmer' ? playerWet : (sp.amphibious || !playerWet || selfWet);
            let hunting = !calm && playerOk && reach && dist < aggro();
            if (sp.ambush) {
              rest = Math.max(0, rest - dt);
              if (hidden) {
                b.velocity[0] *= 0.5; b.velocity[2] *= 0.5;
                const poked = rt.hurtAt > tnow - 0.5;                       // frappé dans sa cachette : il sort
                if (!(hunting || (poked && playerOk)) || (rest > 0 && !poked)) return;   // tapi dans le buisson
                hidden = false; chase = sp.chaseTime || 8;
                entity.sprite.anim = sp.anim; entity.sprite.time = 0;
                // Bond hors du buisson vers le joueur.
                const jx = pl.position[0] - p[0], jz = pl.position[2] - p[2], jl = Math.hypot(jx, jz) || 1;
                b.velocity[0] = (jx / jl) * (sp.pounce || 6); b.velocity[2] = (jz / jl) * (sp.pounce || 6); b.velocity[1] = 6;
                ctx.signals.emit('bestiary:ambush', { entity, species: props.species });
              } else {
                // La poursuite s'use (et s'arrête net si on s'éloigne beaucoup) : il rentre se cacher.
                chase -= dt;
                hunting = chase > 0 && !calm && playerOk && reach && dist < aggro() * 2.2;
                if (!hunting) {
                  const hx = home[0] - p[0], hz = home[2] - p[2];
                  if (Math.hypot(hx, hz) < 1) {
                    hidden = true; rest = 4; chase = 0;
                    entity.sprite.anim = sp.hideAnim || sp.anim; entity.sprite.time = 0;
                    b.velocity[0] = 0; b.velocity[2] = 0;
                    ctx.signals.emit('bestiary:hide', { entity, species: props.species });
                    return;
                  }
                  target[0] = home[0]; target[1] = home[2]; hasTarget = true; timer = 1;
                }
              }
            }
            if (hunting) { target[0] = pl.position[0]; target[1] = pl.position[2]; hasTarget = true; timer = 1; }
            else if ((timer -= dt) <= 0) { timer = 2 + rnd() * 3; pickWander(); }

            let dx = 0, dz = 0;
            if (hasTarget) {
              dx = target[0] - p[0]; dz = target[1] - p[2];
              const l = Math.hypot(dx, dz);
              if (l < (hunting ? 0.35 : 0.4)) { dx = 0; dz = 0; if (!hunting) hasTarget = false; } else { dx /= l; dz /= l; }
            }
            let v = speed() * (hunting ? 1.25 : 0.55);
            // Charge (tricératops) : à mi-portée, il fonce deux fois plus vite.
            if (sp.charge && hunting && dist < aggro() * 0.7 && dist > 1.2) v *= 2;
            // Les marcheurs évitent l'eau (sauf amphibies) : on refuse le pas qui y mène.
            // Déjà dans l'eau (cratère inondé, chute) : on le laisse en sortir.
            if ((sp.move === 'walker' || sp.move === 'hopper') && !sp.amphibious && (dx || dz) && wetAt(p[0], p[2]) === null && wetAt(p[0] + dx * 0.6, p[2] + dz * 0.6) !== null) {
              dx = 0; dz = 0; hasTarget = false; timer = 0.3;
            }

            switch (sp.move) {
              case 'walker': {
                const k = b.onGround ? 1 : 0.35;
                b.velocity[0] += (dx * v - b.velocity[0]) * Math.min(1, dt * 10 * k);
                b.velocity[2] += (dz * v - b.velocity[2]) * Math.min(1, dt * 10 * k);
                // Bloqué par une marche trop haute : petit saut (les chasseurs insistent).
                if (b.onGround && b.wallBox && (dx || dz) && b.wallBox.max[1] - p[1] < 1.6 && rnd() < (hunting ? 0.12 : 0.04)) b.velocity[1] = 7.5;
                break;
              }
              case 'hopper': {
                if (b.onGround) {
                  b.velocity[0] *= Math.exp(-dt * 14); b.velocity[2] *= Math.exp(-dt * 14);
                  if ((hop -= dt) <= 0 && (dx || dz)) { b.velocity[1] = 5.5; b.velocity[0] = dx * v * 1.7; b.velocity[2] = dz * v * 1.7; hop = 0.7 + rnd() * 0.8; }
                }
                break;
              }
              case 'flyer': {
                const g = engine.physics.groundBelow(p[0], p[1] + 0.2, p[2], 30);
                const want = (g ?? p[1]) + 1.3 + Math.sin(t * 3) * 0.3;
                b.velocity[1] = (want - p[1]) * 3;
                b.velocity[0] = dx * v + Math.cos(t * 2.3) * 0.6;
                b.velocity[2] = dz * v + Math.sin(t * 1.9) * 0.6;
                break;
              }
              case 'swimmer': {
                const wl = wetAt(p[0], p[2]);
                if (wl === null) { b.gravityScale = 1; break; }   // échoué : retombe
                b.gravityScale = 0;
                b.velocity[1] = (wl - 0.25 + Math.sin(t * 2) * 0.06 - p[1]) * 4;
                const nx = p[0] + dx * 0.6, nz = p[2] + dz * 0.6;
                const ok = wetAt(nx, nz) !== null;
                b.velocity[0] = ok ? dx * v : 0;
                b.velocity[2] = ok ? dz * v : 0;
                break;
              }
              default: break;
            }
            // Regard : les sprites regardent à droite ; on retourne selon la vitesse projetée sur la droite caméra.
            const r = ctx.camera.rightXZ;
            const side = b.velocity[0] * r[0] + b.velocity[2] * r[2];
            if (Math.abs(side) > 0.15) entity.sprite.flipX = (side < 0) !== !!sp.facesLeft;
          },
          destroy() { if (entity.body) { entity.body.dynamic = true; } },
        };
      },
    },
  ],
};
