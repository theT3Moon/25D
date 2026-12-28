// plugins/village.js — Peuples, conversion, villages.
//
// Le joueur est le chaman de son peuple (l'espèce de son avatar). Il ne contraint pas : il convertit les créatures
// par un rituel (maintenir T, ou le bouton « Convertir », 2,5 s près d'elle). Une créature blessée, ou qu'on vient
// de menacer, refuse ; un peuple heureux attire davantage. Les habitants d'un peuple voisin ne viennent que s'ils
// y sont malheureux.
// Chaque habitant a une tâche (libre, bûcheron, mineur, cueilleur, guerrier, bâtisseur) et trois besoins
// (faim, repos, lien) qui font sa satisfaction : heureux il travaille plus vite, malheureux il ralentit et se plaint,
// en détresse trop longtemps il quitte le peuple. Le village (totem + feu) garde un stock commun ; les bâtisseurs
// élèvent des huttes (2 lits chacune) ; une fête redonne du lien à tous.
// Plusieurs chefs : chaque peuple a un identifiant et un chef ('player', 'ai', plus tard un joueur distant).
// Des peuples voisins gérés par le jeu s'installent autour du joueur.

import {
  PEOPLES, PEOPLE_IDS, TASKS, TASK_IDS, NEEDS, HUT_COST, HUT_BEDS, KIN,
  satisfaction, mood, stepNeeds, conversionChance, villagerName, autoTasks,
} from '../src/peoples.js';

export const PLAYER_PEOPLE = 'joueur';
const RITUAL_TIME = 2.5;
const VILLAGE_RADIUS = 20;
const WORK_TIME = 5;
const BUILD_TIME = 6;

let V = null;

function svc(name) { return V.ctx.engine.services.get(name); }
function banner(text, s = 3) { const inv = svc('inventory'); if (inv && inv.banner) inv.banner(text, s); }
function player() { return V.ctx.engine.findByTag('player'); }
const now = () => V.ctx.engine.time;
const tagOf = (pid) => `people-${pid}`;
const dist2 = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);

/* --------------------------------------------------------------- Peuples */
function emptyStock() { return { bois: 0, pierre: 0, minerai: 0, metal: 0, nourriture: 0 }; }

function people(id, init = {}) {
  let p = V.peoples.get(id);
  if (!p) {
    p = { id, chief: init.chief || (id === PLAYER_PEOPLE ? 'player' : 'ai'), species: init.species || 'humain', stock: emptyStock(), harmony: 60, totem: null, fire: null, villagers: new Set(), feastUntil: 0, aiTimer: 0 };
    V.peoples.set(id, p);
  }
  if (init.species && PEOPLES[init.species]) p.species = init.species;
  return p;
}
const peopleName = (p) => (PEOPLES[p.species] || PEOPLES.humain).people;
function hutsOf(pid) { return V.ctx.engine.findAllByTag('hut').filter((h) => h.hasTag(tagOf(pid))); }
function anchorOf(p) {
  if (p.totem && V.ctx.engine.byId.has(p.totem.id)) return p.totem.position;
  if (p.id === PLAYER_PEOPLE) { const pl = player(); if (pl) return pl.position; }
  return null;
}
function recomputeHarmony(p) {
  let sum = 0, n = 0;
  for (const r of p.villagers) { sum += r.sat; n++; }
  p.harmony = n ? Math.round(sum / n) : 60;
  return p.harmony;
}

/* --------------------------------------------------------------- Déplacement des habitants */
function steer(entity, tx, tz, speed, dt, facesLeft) {
  const b = entity.body;
  if (!b) return 0;
  const p = entity.position;
  let dx = tx - p[0], dz = tz - p[2];
  const d = Math.hypot(dx, dz);
  const water = svc('water');
  if (d < 0.35) { dx = 0; dz = 0; } else { dx /= d; dz /= d; }
  // Pas vers l'eau depuis la terre ferme.
  if ((dx || dz) && water && water.levelAt(p[0], p[2]) === null && water.levelAt(p[0] + dx * 0.6, p[2] + dz * 0.6) !== null) { dx = 0; dz = 0; }
  const k = b.onGround ? 1 : 0.35;
  b.velocity[0] += (dx * speed - b.velocity[0]) * Math.min(1, dt * 10 * k);
  b.velocity[2] += (dz * speed - b.velocity[2]) * Math.min(1, dt * 10 * k);
  if (b.onGround && b.wallBox && (dx || dz) && b.wallBox.max[1] - p[1] < 1.6 && Math.random() < 0.08) b.velocity[1] = 7.5;
  const r = V.ctx.camera.rightXZ;
  const side = b.velocity[0] * r[0] + b.velocity[2] * r[2];
  if (Math.abs(side) > 0.15 && entity.sprite) entity.sprite.flipX = (side < 0) !== !!facesLeft;
  return d;
}

function nearestTagged(tags, from, radius, filter) {
  let best = null, bd = radius;
  for (const t of tags) for (const e of V.ctx.engine.findAllByTag(t)) {
    if (e.visible === false || (filter && !filter(e))) continue;
    const d = dist2(e.position, from);
    if (d < bd) { bd = d; best = e; }
  }
  return best;
}

/* --------------------------------------------------------------- Bulles */
function say(rec, text, seconds = 2.5) {
  rec.bubble = { text, t: seconds };
}
function renderBubbles() {
  if (!V || !V.layer) return;
  const { engine } = V.ctx;
  const shown = [];
  const pl = player();
  for (const p of V.peoples.values()) for (const r of p.villagers) {
    if (!r.bubble || r.bubble.t <= 0) continue;
    if (pl && dist2(pl.position, r.entity.position) > 18) continue;
    const rp = r.entity.renderPosition || r.entity.position;
    const s = engine.worldToScreen([rp[0], rp[1] + (r.entity.sprite ? r.entity.sprite.size[1] : 1) + 0.2, rp[2]]);
    if (!s.visible) continue;
    shown.push([s, r.bubble.text]);
    if (shown.length >= 8) break;
  }
  while (V.layer.children.length < shown.length) { const d = V.doc.createElement('div'); d.className = 'm25d-bubble'; V.layer.append(d); }
  [...V.layer.children].forEach((d, i) => {
    if (i >= shown.length) { d.hidden = true; return; }
    const [s, text] = shown[i];
    d.hidden = false;
    if (d.textContent !== text) d.textContent = text;
    d.style.transform = `translate(${Math.round(s.x)}px, ${Math.round(s.y)}px) translate(-50%, -100%)`;
  });
}

/* --------------------------------------------------------------- Brique Villager */
function villagerNode() {
  return {
    type: 'Villager',
    label: 'Habitant (village)',
    schema: {
      people: { type: 'string', default: PLAYER_PEOPLE },
      species: { type: 'string', default: 'slime' },
      name: { type: 'string', default: '' },
      task: { type: 'enum', default: 'libre', options: TASK_IDS },
      speed: { type: 'number', default: 2.6, min: 0.5, max: 10, step: 0.1 },
    },
    create(entity, props, ctx) {
      const rec = {
        entity, props, needs: { faim: 80, repos: 80, lien: 70 }, task: props.task, sat: 70, mood: mood(70),
        home: null, state: 'idle', target: null, work: 0, unhappy: 0, bubble: null, think: Math.random() * 0.5,
        wander: null, hitCd: 0, site: null, facesLeft: false,
        bestD: Infinity, stuck: 0, blocked: new Map(),       // cibles inaccessibles (id → fin de l'exclusion)
      };
      return {
        start() {
          if (!V) return;
          const p = people(props.people);
          rec.facesLeft = !!(svc('world-builder')?.species?.[props.species]?.facesLeft);
          p.villagers.add(rec);
          if (!props.name) props.name = villagerName(p.species, entity.id);
        },
        onPropsChanged(np) { props = np; rec.props = np; rec.task = np.task; },
        saveState() { return { needs: rec.needs, task: rec.task, home: rec.home, unhappy: rec.unhappy, name: props.name }; },
        loadState(st) {
          if (st.needs) rec.needs = { faim: +st.needs.faim || 0, repos: +st.needs.repos || 0, lien: +st.needs.lien || 0 };
          if (TASKS[st.task]) rec.task = st.task;
          rec.home = Number.isFinite(st.home) ? st.home : null;
          rec.unhappy = +st.unhappy || 0;
          if (st.name) props.name = st.name;
        },
        update(dt) { if (V) updateVillager(rec, dt); },
        destroy() { if (V) { const p = V.peoples.get(props.people); if (p) p.villagers.delete(rec); } },
        rec,
      };
    },
  };
}

function updateVillager(r, dt) {
  const { engine, signals } = V.ctx;
  const e = r.entity;
  const p = people(r.props.people);
  const pl = player();
  if (r.bubble) r.bubble.t -= dt;
  const anchor = anchorOf(p) || e.position;
  const isPlayers = p.id === PLAYER_PEOPLE;
  const nearShaman = !!(isPlayers && pl && dist2(pl.position, e.position) < 6);
  // Endormi au loin (hors de vue du joueur) : besoins à pas lents, pas de déplacement.
  const far = pl && dist2(pl.position, e.position) > 60;
  if (e.body) e.body.dynamic = !far;

  // Décisions toutes les 0,5 s ; mouvement à chaque frame.
  r.think -= dt;
  if (r.think <= 0) {
    r.think = 0.5;
    decide(r, p, anchor);
  }
  let activity = 'idle';
  const speed = r.props.speed * (r.mood.rate >= 1 ? 1 : 0.8);
  if (!far) {
    switch (r.state) {
      case 'eat': {
        const d = steer(e, anchor[0], anchor[2], speed, dt, r.facesLeft);
        if (d < 2.2 || !p.totem) {
          if (p.stock.nourriture > 0) { p.stock.nourriture -= 1; r.needs.faim = Math.min(100, r.needs.faim + 45); say(r, 'Miam !', 1.5); signals.emit('village:ate', { people: p.id }); }
          r.state = 'idle';
        }
        break;
      }
      case 'rest': {
        const hut = r.home !== null ? engine.byId.get(r.home) : null;
        const spot = hut ? hut.position : anchor;
        const d = steer(e, spot[0] + 1.4, spot[2] + 0.6, speed * 0.8, dt, r.facesLeft);
        if (d < 1.6) { activity = hut ? 'restHut' : 'rest'; if (e.body) { e.body.velocity[0] *= 0.5; e.body.velocity[2] *= 0.5; } }
        break;
      }
      case 'follow': {
        if (pl && dist2(pl.position, e.position) > 2.6) steer(e, pl.position[0], pl.position[2], speed * 1.4, dt, r.facesLeft);
        else steer(e, e.position[0], e.position[2], 0, dt, r.facesLeft);
        break;
      }
      case 'wander': {
        if (!r.wander || Math.random() < dt * 0.25) {
          const a = Math.random() * Math.PI * 2, rr = 1.5 + Math.random() * 5;
          r.wander = [anchor[0] + Math.cos(a) * rr, anchor[2] + Math.sin(a) * rr];
        }
        steer(e, r.wander[0], r.wander[1], speed * 0.5, dt, r.facesLeft);
        break;
      }
      case 'work': {
        const t = r.target;
        if (!t || !engine.byId.has(t.id)) { r.state = 'idle'; break; }
        const d = steer(e, t.position[0], t.position[2], speed, dt, r.facesLeft);
        activity = 'work';
        if (d >= 1.5 && approach(r, d, dt, t.id)) break;
        if (d < 1.5) {
          steer(e, e.position[0], e.position[2], 0, dt, r.facesLeft);
          r.work += dt * r.mood.rate;
          if (r.work >= WORK_TIME) {
            r.work = 0;
            const crystal = t.hasTag('crystal') ? t.name : null;     // cristal_<élément> (nom de la flore)
            const item = r.task === 'mineur' ? (crystal || (t.hasTag('meteorite') ? 'metal' : t.hasTag('ore') ? 'minerai' : 'pierre')) : TASKS[r.task].item;
            p.stock[item] = (p.stock[item] || 0) + 1;
            const fx = svc('fx');
            if (fx) fx.burst([t.position[0], t.position[1] + 0.5, t.position[2]], { count: 3, tile: item === 'bois' ? 5 : item === 'nourriture' ? 10 : 3, speed: 2, life: 0.5, size: 0.1 });
            signals.emit('village:produced', { people: p.id, item, villager: e });
          }
        }
        break;
      }
      case 'forage': {
        activity = 'work';
        steer(e, r.wander ? r.wander[0] : anchor[0], r.wander ? r.wander[1] : anchor[2], speed * 0.5, dt, r.facesLeft);
        r.work += dt * r.mood.rate * 0.5;
        if (r.work >= WORK_TIME) { r.work = 0; p.stock.nourriture += 1; signals.emit('village:produced', { people: p.id, item: 'nourriture', villager: e }); }
        break;
      }
      case 'fight': {
        const t = r.target;
        if (!t || !engine.byId.has(t.id)) { r.state = 'idle'; break; }
        activity = 'work';
        const d = steer(e, t.position[0], t.position[2], speed * 1.3, dt, r.facesLeft);
        if (d >= 1.4 && approach(r, d, dt, t.id)) break;
        r.hitCd -= dt;
        if (d < 1.4 && r.hitCd <= 0) {
          r.hitCd = 0.9 / r.mood.rate;
          const skills = svc('skills');
          if (skills) skills.strike([t.position[0], t.position[1] + 0.4, t.position[2]], 0.9, 1 + (r.props.species === 'golem' || r.props.species === 'yeti' ? 1 : 0), e.position);
          signals.emit('village:fight', { people: p.id, villager: e });
        }
        break;
      }
      case 'build': {
        const s = r.site;
        if (!s) { r.state = 'idle'; break; }
        activity = 'work';
        const d = steer(e, s[0] + 1.6, s[2], speed, dt, r.facesLeft);
        if (d >= 1.8 && approach(r, d, dt, null)) break;
        if (d < 1.8) {
          r.work += dt * r.mood.rate;
          if (r.work >= BUILD_TIME) { r.work = 0; r.site = null; r.state = 'idle'; buildHut(p, s); }
        }
        break;
      }
      default:
        steer(e, e.position[0], e.position[2], 0, dt, r.facesLeft);
        break;
    }
  }
  // Besoins et satisfaction
  const liked = r.task === (PEOPLES[KIN[r.props.species] || r.props.species] || PEOPLES[p.species]).likes;
  r.needs = stepNeeds(r.needs, far ? dt * 0.5 : dt, { activity, nearShaman, feast: p.feastUntil > now() });
  r.sat = satisfaction(r.needs, { housed: r.home !== null && engine.byId.has(r.home), liked });
  r.mood = mood(r.sat);
  if (r.sat < 15) {
    r.unhappy += dt;
    if (r.unhappy > V.settings.leaveAfter) leave(r, p);
  } else r.unhappy = Math.max(0, r.unhappy - dt * 2);
}

/** Suit l'approche d'une cible : sans progrès pendant 4 s, la cible est écartée 60 s (rivière, falaise…). */
function approach(r, d, dt, targetId) {
  if (d < r.bestD - 0.1) { r.bestD = d; r.stuck = 0; return false; }
  r.stuck += dt;
  if (r.stuck < 4) return false;
  if (targetId !== null) r.blocked.set(targetId, now() + 60);
  r.stuck = 0; r.bestD = Infinity; r.target = null; r.site = null; r.state = 'idle'; r.think = 0;
  return true;
}
function resetApproach(r) { r.bestD = Infinity; r.stuck = 0; }

function decide(r, p, anchor) {
  const { engine } = V.ctx;
  const n = r.needs;
  if (n.faim < 30) {
    if (p.stock.nourriture > 0) { r.state = 'eat'; return; }
    if (Math.random() < 0.15) say(r, 'J’ai faim…');
  }
  if (n.repos < 20 || (r.state === 'rest' && n.repos < 85)) {
    if (r.state !== 'rest') assignHome(r, p);
    r.state = 'rest';
    return;
  }
  if (r.sat < 40 && Math.random() < 0.06) say(r, n.faim < 40 ? 'J’ai faim…' : n.repos < 40 ? 'Je suis épuisé…' : 'On m’oublie…');
  const task = r.task;
  if (task === 'libre') { r.state = p.id === PLAYER_PEOPLE && !p.totem ? 'follow' : 'wander'; return; }
  if (task === 'guerrier') {
    const foe = nearestTagged(['enemy'], anchor, 10, (x) => !x.hasTag('villager') && !(x.runtime.calmUntil > now()) && !r.blocked.has(x.id));
    if (foe) { if (r.target !== foe) resetApproach(r); r.state = 'fight'; r.target = foe; return; }
    r.state = p.id === PLAYER_PEOPLE && !p.totem ? 'follow' : 'wander';
    return;
  }
  if (task === 'batisseur') {
    if (r.state === 'build' && r.site) return;
    const huts = hutsOf(p.id).length;
    if (p.totem && huts * HUT_BEDS < p.villagers.size && p.stock.bois >= HUT_COST.bois && p.stock.pierre >= HUT_COST.pierre) {
      const site = hutSite(p, huts);
      if (site) { r.site = site; r.state = 'build'; r.work = 0; resetApproach(r); return; }
    }
    if (Math.random() < 0.03) say(r, p.totem ? 'Il faut du bois et de la pierre.' : 'Fondons un village !');
    r.state = 'wander';
    return;
  }
  const T = TASKS[task];
  if (r.state === 'work' && r.target && engine.byId.has(r.target.id)) return;
  const t0 = now();
  for (const [id, until] of r.blocked) if (until < t0) r.blocked.delete(id);
  const target = nearestTagged(T.tags, anchor, VILLAGE_RADIUS, (x) => !r.blocked.has(x.id));
  if (target) { r.state = 'work'; r.target = target; r.work = 0; resetApproach(r); return; }
  if (task === 'cueilleur') { r.state = 'forage'; return; }
  r.state = 'wander';
  if (Math.random() < 0.05) say(r, 'Rien à récolter ici.');
}

function assignHome(r, p) {
  const { engine } = V.ctx;
  if (r.home !== null && engine.byId.has(r.home)) return;
  r.home = null;
  const count = new Map();
  for (const o of p.villagers) if (o.home !== null) count.set(o.home, (count.get(o.home) || 0) + 1);
  for (const h of hutsOf(p.id)) if ((count.get(h.id) || 0) < HUT_BEDS) { r.home = h.id; return; }
}

function hutSite(p, k) {
  const ter = svc('terrain'), water = svc('water');
  const c = p.totem.position;
  for (let j = 0; j < 12; j++) {
    const a = (k * 2.4 + j * 0.9), rr = 6 + (j % 3) * 1.5;
    const x = Math.floor(c[0] + Math.cos(a) * rr) + 0.5, z = Math.floor(c[2] + Math.sin(a) * rr) + 0.5;
    if (water && water.levelAt(x, z) !== null) continue;
    if (hutsOf(p.id).some((h) => Math.hypot(h.position[0] - x, h.position[2] - z) < 3.2)) continue;
    const y = ter && ter.exists ? ter.heightAt(x, z) : c[1];
    if (y === null || Math.abs(y - c[1]) > 2) continue;
    return [x, y, z];
  }
  return null;
}

function buildHut(p, s) {
  const { engine, signals } = V.ctx;
  if (p.stock.bois < HUT_COST.bois || p.stock.pierre < HUT_COST.pierre) return null;
  p.stock.bois -= HUT_COST.bois; p.stock.pierre -= HUT_COST.pierre;
  const hut = engine.createEntity({
    kind: 'block', name: `hutte_${p.id}`, tags: ['hut', tagOf(p.id)], position: [s[0], s[1] + 0.75, s[2]],          // position = centre du bloc
    size: [2, 1.5, 2], tiles: [6, 5, 5],
  });
  const roof = engine.createEntity({
    kind: 'block', name: `toit_${p.id}`, tags: ['hut-roof', tagOf(p.id)], position: [s[0], s[1] + 1.75, s[2]],
    size: [2.4, 0.5, 2.4], tiles: [10, 10, 5],
  });
  const fx = svc('fx');
  if (fx) fx.burst([s[0], s[1] + 1, s[2]], { count: 12, tile: 5, speed: 3, life: 0.7, size: 0.14 });
  signals.emit('village:hut', { people: p.id, entity: hut, roof });
  if (p.id === PLAYER_PEOPLE) banner('Une hutte est construite ! (2 lits)', 2.5);
  return hut;
}

/* --------------------------------------------------------------- Départ d'un habitant malheureux */
function leave(r, p) {
  const { engine, signals } = V.ctx;
  const e = r.entity;
  const wb = svc('world-builder');
  const pos = Array.from(e.position);
  const name = r.props.name;
  const reason = r.needs.faim < 20 ? 'il avait trop faim' : r.needs.repos < 20 ? 'il était épuisé' : 'il se sentait oublié';
  engine.removeEntity(e);
  if (wb && wb.species && wb.species[r.props.species]) {
    const c = wb.spawn(r.props.species, pos);
    if (c) c.runtime.calmUntil = now() + 30;            // il s'en va, il n'attaque pas
  }
  if (p.id === PLAYER_PEOPLE) banner(`${name} a quitté ton peuple : ${reason}. Prends soin des autres.`, 4);
  signals.emit('village:left', { people: p.id, name, reason, species: r.props.species });
}

/* --------------------------------------------------------------- Conversion (rituel) */
function speciesOf(e) {
  const c = e.components.find((x) => x.type === 'Creature' || x.type === 'Villager');
  return c ? c.props.species : e.name;
}
function convertTarget(pl) {
  let best = null, bd = 2.8;                      // portée généreuse : au doigt, on ne se colle pas à la créature
  for (const e of V.ctx.engine.findAllByTag('enemy')) {
    if (e.hasTag('villager') || !e.components.some((c) => c.type === 'Creature')) continue;
    const d = dist2(e.position, pl.position);
    if (d < bd && Math.abs(e.position[1] - pl.position[1]) < 2) { bd = d; best = e; }
  }
  for (const e of V.ctx.engine.findAllByTag('villager')) {
    if (e.hasTag(tagOf(PLAYER_PEOPLE))) continue;
    const d = dist2(e.position, pl.position);
    if (d < bd) { bd = d; best = e; }
  }
  return best;
}

function villagerRecOf(e) {
  for (const inst of e.runtime.instances) if (inst && inst.type === 'Villager' && inst.impl && inst.impl.rec) return inst.impl.rec;
  return null;
}

function finishRitual(target) {
  const { signals } = V.ctx;
  const me = people(PLAYER_PEOPLE);
  const species = speciesOf(target);
  const rivalRec = target.hasTag('villager') ? villagerRecOf(target) : null;
  const t = now();
  const hurt = !rivalRec && ((target.runtime.hurtAt !== undefined && t - target.runtime.hurtAt < 20) || (target.runtime.hpRatio !== undefined && target.runtime.hpRatio < 1));
  const threatened = t - V.lastSwing < 4;
  const chance = threatened ? 0 : conversionChance({ wildSpecies: species, people: me.species, harmony: recomputeHarmony(me), hurt, rivalSatisfaction: rivalRec ? rivalRec.sat : null });
  target.runtime.ritualCd = t + 6;
  if (Math.random() >= chance) {
    target.runtime.calmUntil = t + 8;
    const why = threatened ? 'ton geste brusque l’a effrayée' : hurt ? 'elle est blessée et a peur de toi' : rivalRec ? 'il est heureux dans son peuple' : species === 'trex' ? 'le T-rex est bien trop sauvage' : 'elle n’est pas encore prête';
    banner(`Le rituel échoue : ${why}. Elle s’apaise un moment.`, 3);
    signals.emit('village:convert-failed', { target, reason: why, chance });
    return false;
  }
  convert(target, species, rivalRec);
  return true;
}

function convert(target, species, rivalRec) {
  const { engine, signals } = V.ctx;
  const me = people(PLAYER_PEOPLE);
  const pos = Array.from(target.position);
  const sprite = target.sprite ? { anim: target.sprite.anim, size: target.sprite.size.slice(), flipX: target.sprite.flipX } : { anim: 'slime_bounce', size: [1, 1] };
  const size = sprite.size[0];
  const name = rivalRec ? rivalRec.props.name : villagerName(me.species, (target.id * 7919) ^ (Date.now() & 0xffff));
  engine.removeEntity(target);
  const e = engine.createEntity({
    kind: 'actor', name, position: pos, tags: ['villager', tagOf(PLAYER_PEOPLE)],
    sprite: { ...sprite, tint: '#ffffff' },
    body: { dynamic: true, radius: Math.min(0.5, 0.28 * size), height: Math.min(1.4, 0.6 * size), gravityScale: 1 },
    components: [{ type: 'Villager', props: { people: PLAYER_PEOPLE, species, name, task: 'libre', speed: species === 'golem' ? 1.8 : 2.6 } }],
  });
  const fx = svc('fx');
  if (fx) fx.burst([pos[0], pos[1] + 0.6, pos[2]], { count: 16, tile: 10, tint: '#f0b030', speed: 3, life: 0.9, size: 0.12 });
  banner(`${name} rejoint le ${peopleName(me).toLowerCase()} ! Donne-lui une tâche (J).`, 3.5);
  signals.emit('village:converted', { entity: e, people: PLAYER_PEOPLE, species, from: rivalRec ? rivalRec.props.people : 'sauvage' });
  return e;
}

function updateRitual(dt) {
  const { input, signals } = V.ctx;
  const pl = player();
  if (!pl) return;
  const key = V.settings.convertKey;
  // La cible d'un rituel en cours reste la même tant qu'elle est à portée (pas de bascule entre deux créatures).
  const cur = V.ritual && V.ctx.engine.byId.has(V.ritual.target.id) && dist2(V.ritual.target.position, pl.position) < 3.4 ? V.ritual.target : null;
  const target = cur || convertTarget(pl);
  const avail = !!target && !(target.runtime.ritualCd > now());
  if (avail !== V.canConvert) { V.canConvert = avail; signals.emit('village:convert-target', { available: avail }); }
  const held = input.isDown(key);
  if (!held || !target) {
    if (V.ritual) { V.ritual = null; if (!held) signals.emit('village:ritual', { state: 'cancel' }); }
    return;
  }
  if (target.runtime.ritualCd > now()) return;
  if (!V.ritual || V.ritual.target !== target) {
    V.ritual = { target, t: 0 };
    signals.emit('village:ritual', { state: 'start', target });
  }
  V.ritual.t += dt;
  target.runtime.calmUntil = now() + 1.5;            // la créature s'apaise pendant le rituel
  if (target.body) { target.body.velocity[0] *= 0.8; target.body.velocity[2] *= 0.8; }
  if (V.ritual.t >= RITUAL_TIME) { V.ritual = null; finishRitual(target); }
}

function drawRitual({ overlay }) {
  if (!V || !V.ritual) return;
  const e = V.ritual.target;
  const u = Math.min(1, V.ritual.t / RITUAL_TIME);
  const N = 32, R = 1.1, y = e.position[1] + 0.08;
  const m = Math.max(1, Math.round(N * u));
  for (let k = 0; k < m; k++) {
    const a0 = (k / N) * Math.PI * 2 - Math.PI / 2, a1 = ((k + 1) / N) * Math.PI * 2 - Math.PI / 2;
    overlay.push(e.position[0] + Math.cos(a0) * R, y, e.position[2] + Math.sin(a0) * R, 0.94, 0.69, 0.19, 0.95);
    overlay.push(e.position[0] + Math.cos(a1) * R, y, e.position[2] + Math.sin(a1) * R, 0.94, 0.69, 0.19, 0.95);
  }
}

/* --------------------------------------------------------------- Village : fondation, fête */
function found(pid = PLAYER_PEOPLE, at = null) {
  const { engine, signals } = V.ctx;
  const p = people(pid);
  if (p.totem && engine.byId.has(p.totem.id)) return { ok: false, reason: 'Ton peuple a déjà un village.' };
  const pl = player();
  const pos = at || (pl ? Array.from(pl.position) : null);
  if (!pos) return { ok: false, reason: 'Pas de position.' };
  const water = svc('water');
  if (water && water.levelAt(pos[0], pos[2]) !== null) return { ok: false, reason: 'Pas dans l’eau !' };
  for (const t of engine.findAllByTag('totem')) if (dist2(t.position, pos) < 16) return { ok: false, reason: 'Trop près d’un autre village.' };
  const ter = svc('terrain');
  const gy = (x, z) => (ter && ter.exists ? ter.heightAt(x, z, pos[1] + 0.5) ?? pos[1] : pos[1]);
  const tx = pos[0] + 1.5, tz = pos[2];
  const totem = engine.createEntity({
    kind: 'actor', name: `totem_${pid}`, tags: ['totem', tagOf(pid)], position: [tx, gy(tx, tz), tz],
    sprite: { anim: 'totem', size: [1.8, 1.8] },
    components: [{ type: 'Totem', props: { people: pid, chief: p.chief, species: p.species } }],
  });
  const fz = tz + 2;
  engine.createEntity({
    kind: 'actor', name: `feu_${pid}`, tags: ['feu', tagOf(pid)], position: [tx, gy(tx, fz), fz],
    sprite: { anim: 'feu_camp', size: [1, 1], shadow: false },
  });
  signals.emit('village:founded', { people: pid, entity: totem });
  return { ok: true, entity: totem };
}

function feast(pid = PLAYER_PEOPLE) {
  const p = people(pid);
  const cost = Math.max(3, p.villagers.size);
  if (!p.villagers.size) return { ok: false, reason: 'Personne à inviter.' };
  if (p.stock.nourriture < cost) return { ok: false, reason: `Il faut ${cost} nourriture.` };
  p.stock.nourriture -= cost;
  p.feastUntil = now() + 20;
  for (const r of p.villagers) { r.needs.faim = Math.min(100, r.needs.faim + 30); say(r, 'Fête !', 3); }
  V.ctx.signals.emit('village:feast', { people: pid, cost });
  return { ok: true };
}

function setTask(rec, task) {
  if (!TASKS[task]) return false;
  if (rec.needs.repos < 20 && task !== 'libre') { say(rec, 'Trop fatigué… laisse-moi souffler.'); return false; }
  rec.task = task;
  rec.state = 'idle';
  rec.target = null;
  rec.site = null;
  rec.think = 0;
  say(rec, `${TASKS[task].icon} D’accord !`, 1.5);
  V.ctx.signals.emit('village:task', { people: rec.props.people, villager: rec.entity, task });
  return true;
}

/* --------------------------------------------------------------- Brique Totem (cœur d'un village) */
function totemNode() {
  return {
    type: 'Totem',
    label: 'Totem de village',
    schema: {
      people: { type: 'string', default: PLAYER_PEOPLE },
      chief: { type: 'enum', default: 'player', options: ['player', 'ai', 'remote'] },
      species: { type: 'enum', default: 'humain', options: PEOPLE_IDS },
    },
    create(entity, props) {
      let pending = null;
      return {
        start() {
          if (!V) return;
          const p = people(props.people, { chief: props.chief, species: props.species });
          p.chief = props.chief;
          p.totem = entity;
          if (pending) { Object.assign(p.stock, pending.stock); p.harmony = pending.harmony ?? p.harmony; pending = null; }
        },
        saveState() {
          const p = V && V.peoples.get(props.people);
          return p ? { stock: { ...p.stock }, harmony: p.harmony, species: p.species } : undefined;
        },
        loadState(st) { pending = { stock: { ...emptyStock(), ...(st.stock || {}) }, harmony: st.harmony }; },
        update(dt) {
          if (!V) return;
          const p = V.peoples.get(props.people);
          if (!p) return;
          if ((p.aiTimer -= dt) <= 0) {
            p.aiTimer = 4;
            recomputeHarmony(p);
            if (p.chief === 'ai') aiChief(p);
          }
        },
        destroy() { if (V) { const p = V.peoples.get(props.people); if (p && p.totem === entity) p.totem = null; } },
      };
    },
  };
}

/** Chef géré par le jeu : répartit les tâches selon les besoins du village, organise une fête si le moral baisse. */
function aiChief(p) {
  const recs = [...p.villagers];
  const tasks = autoTasks(recs.length, p.stock, hutsOf(p.id).length);
  recs.forEach((r, i) => { if (r.task !== tasks[i] && r.needs.repos >= 20) { r.task = tasks[i]; r.state = 'idle'; r.target = null; } });
  if (p.harmony < 45 && p.stock.nourriture >= Math.max(3, recs.length) && p.feastUntil < now()) feast(p.id);
}

/* --------------------------------------------------------------- Peuples voisins */
const WILD_OF = { yeti: 'yeti', loup: 'loup', golem: 'golem', slime: 'slime', grenouille: 'crapaud' };

function settleNeighbours() {
  const { engine } = V.ctx;
  if (!V.settings.neighbours || engine.mode !== 'play') return 0;
  if (engine.findAllByTag('totem').some((t) => !t.hasTag(tagOf(PLAYER_PEOPLE)))) return 0;
  const pl = player();
  const ter = svc('terrain'), water = svc('water');
  if (!pl || !ter || !ter.exists) return 0;
  const mine = svc('avatar')?.id || 'humain';
  const pool = PEOPLE_IDS.filter((id) => id !== 'humain' && id !== mine);
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  let made = 0;
  const sites = [];
  for (const species of pool.slice(0, V.settings.neighbours)) {
    let site = null;
    for (let k = 0; k < 40 && !site; k++) {
      const a = Math.random() * Math.PI * 2, rr = 24 + Math.random() * 18;
      const x = Math.floor(pl.position[0] + Math.cos(a) * rr) + 0.5, z = Math.floor(pl.position[2] + Math.sin(a) * rr) + 0.5;
      const h = ter.heightAt(x, z);
      if (h === null || (water && water.levelAt(x, z) !== null)) continue;
      let flat = true;
      for (let dz = -3; dz <= 3 && flat; dz += 3) for (let dx = -3; dx <= 3; dx += 3) {
        const hh = ter.heightAt(x + dx, z + dz);
        if (hh === null || Math.abs(hh - h) > 1 || (water && water.levelAt(x + dx, z + dz) !== null)) { flat = false; break; }
      }
      if (!flat || sites.some((s) => Math.hypot(s[0] - x, s[2] - z) < 20)) continue;
      site = [x, h, z];
    }
    if (!site) continue;
    sites.push(site);
    const pid = `pnj-${species}`;
    const p = people(pid, { chief: 'ai', species });
    // Stock de départ : de quoi élever deux huttes, puis un peu de réserve.
    p.stock = { ...emptyStock(), bois: 2 * HUT_COST.bois + 4, pierre: 2 * HUT_COST.pierre + 2, nourriture: 14 };
    const r = found(pid, site);
    if (!r.ok) continue;
    const P = PEOPLES[species];
    const wild = WILD_OF[species];
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2, x = site[0] + Math.cos(a) * 3, z = site[2] + Math.sin(a) * 3;
      const size = P.size;
      const name = villagerName(species, (k + 1) * 104729 + made * 31);
      engine.createEntity({
        kind: 'actor', name, position: [x, (ter.heightAt(x, z) ?? site[1]) + 0.1, z], tags: ['villager', tagOf(pid)],
        sprite: { anim: P.villager, size: [size, size] },
        body: { dynamic: true, radius: Math.min(0.5, 0.28 * size), height: Math.min(1.4, 0.6 * size), gravityScale: 1 },
        components: [{ type: 'Villager', props: { people: pid, species: wild || species, name, task: 'libre', speed: species === 'golem' ? 1.8 : 2.6 } }],
      });
    }
    buildHut(p, hutSite(p, 0) || [site[0] + 5, site[1], site[2]]);
    buildHut(p, hutSite(p, 1) || [site[0] - 5, site[1], site[2]]);
    made++;
  }
  if (made) V.ctx.signals.emit('village:neighbours', { count: made });
  return made;
}

/* --------------------------------------------------------------- Panneau « Peuple » */
const CSS = `
.m25d-people{position:absolute;inset:0;display:grid;place-items:center;background:rgba(6,6,10,.6);pointer-events:auto;z-index:8;
  font:12px/1.35 "IBM Plex Mono",ui-monospace,Consolas,monospace;color:#e8e2cc;touch-action:manipulation}
.m25d-people[hidden]{display:none}
.m25d-people .card{background:#0e0e14;border:1px solid #c8a84b;padding:12px;width:min(720px,calc(100% - 20px));max-height:calc(100% - 20px);overflow:auto;-webkit-overflow-scrolling:touch}
.m25d-people header{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px}
.m25d-people h2{margin:0;font-size:15px;color:#c8a84b}
.m25d-people button{font:inherit;color:#e8e2cc;background:#1a1a24;border:1px solid #3a3a4a;min-height:36px;min-width:36px;padding:0 10px;cursor:pointer;touch-action:manipulation}
.m25d-people button:hover{border-color:#c8a84b}
.m25d-people button.on{background:#c8a84b;color:#0a0a0e;border-color:#c8a84b}
.m25d-people button:disabled{opacity:.35}
.m25d-people .stock,.m25d-people .acts{display:flex;flex-wrap:wrap;gap:6px 12px;margin:6px 0}
.m25d-people .acts{gap:6px}
.m25d-people .row{display:grid;grid-template-columns:minmax(120px,1.2fr) minmax(120px,1fr) auto;gap:8px;align-items:center;border-top:1px solid #24242e;padding:6px 0}
.m25d-people .who b{display:block;color:#f0e8d0}
.m25d-people .who small{color:#b8b2a2}
.m25d-people .bars{display:grid;gap:2px}
.m25d-people .bar{display:grid;grid-template-columns:18px 1fr;align-items:center;gap:4px}
.m25d-people .bar i{display:block;height:7px;background:#2a2a34;position:relative}
.m25d-people .bar i>u{position:absolute;left:0;top:0;bottom:0;background:#7ac25a;text-decoration:none}
.m25d-people .bar i>u.low{background:#e0a03a}.m25d-people .bar i>u.crit{background:#e04f5f}
.m25d-people .tasks{display:flex;flex-wrap:wrap;gap:3px;justify-content:flex-end}
.m25d-people .tasks button{min-width:36px;padding:0 4px;font-size:15px}
.m25d-people .note{color:#b8b2a2;margin:6px 0}
.m25d-people .others{border-top:1px solid #3a3a4a;margin-top:8px;padding-top:6px;color:#b8b2a2}
.m25d-vhud{position:absolute;left:10px;top:170px;background:rgba(10,10,14,.9);border:1px solid #c8a84b;padding:3px 8px;pointer-events:auto;cursor:pointer;
  font:12px/1.3 "IBM Plex Mono",ui-monospace,Consolas,monospace;color:#e8e2cc;touch-action:manipulation}
.m25d-vhud[hidden]{display:none}
.m25d-bubbles{position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:2}
.m25d-bubble{position:absolute;left:0;top:0;background:#f0e8d0;color:#14101c;border:1px solid #14101c;padding:2px 6px;font:11px/1.2 "IBM Plex Mono",ui-monospace,monospace;white-space:nowrap}
.m25d-bubble[hidden]{display:none}
`;

const el = (doc, tag, props = {}, ...kids) => {
  const e = doc.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === 'class') e.className = v;
    else if (k === 'on') for (const [ev, fn] of Object.entries(v)) e.addEventListener(ev, fn);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) e.append(c);
  return e;
};

function needBar(doc, key, v) {
  const u = el(doc, 'u', { class: v < 20 ? 'crit' : v < 45 ? 'low' : '' });
  u.style.width = `${Math.round(v)}%`;
  return el(doc, 'span', { class: 'bar', title: `${NEEDS[key].label} ${Math.round(v)}` }, NEEDS[key].icon, el(doc, 'i', {}, u));
}

function renderPanel() {
  if (!V || !V.open) return;
  const doc = V.doc;
  const me = people(PLAYER_PEOPLE);
  const harmony = recomputeHarmony(me);
  const m = mood(harmony);
  const flash = (text) => { V.note = text; renderPanel(); };
  const hasVillage = !!(me.totem && V.ctx.engine.byId.has(me.totem.id));
  const rows = [...me.villagers].map((r) => {
    const mo = r.mood;
    const state = { eat: 'mange', rest: 'se repose', follow: 'te suit', wander: 'flâne', work: 'travaille', forage: 'cueille', fight: 'se bat', build: 'construit', idle: 'attend' }[r.state] || r.state;
    return el(doc, 'div', { class: 'row' },
      el(doc, 'div', { class: 'who' }, el(doc, 'b', {}, `${mo.face} ${r.props.name}`), el(doc, 'small', {}, `${r.props.species} · ${mo.label} (${r.sat}) · ${state}${r.unhappy > 10 ? ' · veut partir !' : ''}`)),
      el(doc, 'div', { class: 'bars' }, ...Object.keys(NEEDS).map((k) => needBar(doc, k, r.needs[k]))),
      el(doc, 'div', { class: 'tasks', role: 'group', 'aria-label': `Tâche de ${r.props.name}` },
        ...TASK_IDS.map((t) => el(doc, 'button', { type: 'button', class: r.task === t ? 'on' : '', title: TASKS[t].label, 'aria-label': `${TASKS[t].label} pour ${r.props.name}`, 'aria-pressed': r.task === t ? 'true' : 'false',
          on: { click: () => { setTask(r, t); renderPanel(); } } }, TASKS[t].icon))));
  });
  const others = [...V.peoples.values()].filter((p) => p.id !== PLAYER_PEOPLE && p.villagers.size);
  const S = me.stock;
  V.root.replaceChildren(el(doc, 'div', { class: 'card', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Ton peuple' },
    el(doc, 'header', {},
      el(doc, 'h2', {}, `${(PEOPLES[me.species] || PEOPLES.humain).emoji} ${peopleName(me)} — ${me.villagers.size} habitant${me.villagers.size > 1 ? 's' : ''}`),
      el(doc, 'button', { type: 'button', 'aria-label': 'Fermer', on: { click: () => closePanel() } }, '✕')),
    el(doc, 'div', { class: 'stock' },
      el(doc, 'span', {}, `Harmonie ${m.face} ${harmony}`),
      el(doc, 'span', {}, `🪵 ${S.bois}`), el(doc, 'span', {}, `🪨 ${S.pierre}`), el(doc, 'span', {}, `⛏ ${S.minerai}`), el(doc, 'span', {}, `⚙ ${S.metal}`), el(doc, 'span', {}, `🍖 ${S.nourriture}`),
      el(doc, 'span', {}, `🛖 ${hutsOf(PLAYER_PEOPLE).length} hutte(s)`)),
    el(doc, 'div', { class: 'acts' },
      hasVillage ? null : el(doc, 'button', { type: 'button', on: { click: () => { const r = found(); flash(r.ok ? 'Village fondé : totem et feu posés à côté de toi.' : r.reason); } } }, '🗿 Fonder le village ici'),
      el(doc, 'button', { type: 'button', disabled: !me.villagers.size, on: { click: () => { const r = feast(); flash(r.ok ? 'La fête commence ! Le lien de chacun remonte.' : r.reason); } } }, `🎉 Fête (${Math.max(3, me.villagers.size)} 🍖)`),
      el(doc, 'button', { type: 'button', on: { click: () => { const r = give(); flash(r); } } }, '🎁 Échanger avec le peuple'),
      el(doc, 'button', { type: 'button', on: { click: () => { closePanel(); svc('avatar')?.openPicker(); } } }, '🔄 Changer d’avatar')),
    V.note ? el(doc, 'div', { class: 'note' }, V.note) : null,
    rows.length ? rows : el(doc, 'p', { class: 'note' }, 'Personne encore. Approche-toi d’une créature calme et maintiens T (ou le bouton « Convertir ») : un chaman convainc, il ne force jamais. Une créature blessée refuse.'),
    el(doc, 'p', { class: 'note' }, 'Besoins : 🍖 nourriture du stock (cueilleurs, fête) · 💤 repos (huttes : bâtisseur, 6 bois + 3 pierre) · 💛 lien (ta présence, le Ralliement, les fêtes). Un habitant en détresse trop longtemps s’en va.'),
    others.length ? el(doc, 'div', { class: 'others' }, 'Voisins : ', others.map((p) => `${peopleName(p)} (${p.villagers.size}, harmonie ${recomputeHarmony(p)})`).join(' · ')) : null));
}

/** Verse l'inventaire du chaman (bois, pierre, minerai, métal, gelée → nourriture) dans le stock du peuple. */
function give() {
  const inv = svc('inventory');
  if (!inv) return 'Pas d’inventaire.';
  const me = people(PLAYER_PEOPLE);
  const moved = [];
  for (const [item, to] of [['bois', 'bois'], ['pierre', 'pierre'], ['minerai', 'minerai'], ['metal', 'metal'], ['gelee', 'nourriture']]) {
    const n = inv.count(item);
    if (n > 0) { inv.add(item, -n); me.stock[to] += n; moved.push(`${n} ${item}`); }
  }
  // Les cristaux de pouvoir minés par le peuple reviennent au chaman (lui seul en fait des runes).
  const taken = [];
  for (const k of Object.keys(me.stock)) if (k.startsWith('cristal_') && me.stock[k] > 0) { inv.add(k, me.stock[k]); taken.push(`${me.stock[k]} ${k.replace('cristal_', 'cristal de ')}`); me.stock[k] = 0; }
  const parts = [];
  if (moved.length) parts.push(`Donné au peuple : ${moved.join(', ')}.`);
  if (taken.length) parts.push(`Le peuple te remet : ${taken.join(', ')}.`);
  return parts.length ? parts.join(' ') : 'Rien à donner (bois, pierre, minerai, métal ou gelée).';
}

function openPanel() {
  if (V.ctx.engine.mode !== 'play') return;
  V.open = true;
  V.note = '';
  V.root.hidden = false;
  V.ctx.engine.paused = true;
  renderPanel();
  V.ctx.signals.emit('village:panel', { open: true });
}
function closePanel() {
  if (!V.open) return;
  V.open = false;
  V.root.hidden = true;
  const save = svc('save');
  if (!(save && save.isOpen) && !svc('avatar')?.open) V.ctx.engine.paused = false;
  V.ctx.signals.emit('village:panel', { open: false });
}

function renderHud() {
  if (!V) return;
  const me = V.peoples.get(PLAYER_PEOPLE);
  const show = V.ctx.engine.mode === 'play' && me && (me.villagers.size > 0 || me.totem);
  V.hud.hidden = !show;
  if (!show) return;
  const h = recomputeHarmony(me);
  const text = `☯ ${me.villagers.size} ${mood(h).face} ${h} · 🪵${me.stock.bois} 🪨${me.stock.pierre} 🍖${me.stock.nourriture}`;
  if (V.hud.textContent !== text) V.hud.textContent = text;
}

/* --------------------------------------------------------------- Plugin */
export default {
  id: 'village',
  name: 'Peuples et villages',
  version: '1.0.0',
  settings: {
    convertKey: { type: 'string', default: 'KeyT', label: 'Touche rituel de conversion (maintenir)' },
    panelKey: { type: 'string', default: 'KeyJ', label: 'Touche panneau du peuple' },
    neighbours: { type: 'int', default: 2, min: 0, max: 5, label: 'Peuples voisins gérés par le jeu' },
    leaveAfter: { type: 'number', default: 45, min: 5, max: 600, step: 5, label: 'Détresse avant départ (s)' },
  },

  setup(ctx, settings) {
    const doc = ctx.overlay.ownerDocument;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
    const root = el(doc, 'div', { class: 'm25d-people', hidden: true });
    const hud = el(doc, 'div', { class: 'm25d-vhud', hidden: true, role: 'button', 'aria-label': 'Ouvrir le panneau du peuple' });
    const layer = el(doc, 'div', { class: 'm25d-bubbles' });
    ctx.overlay.append(layer, hud, root);
    V = { ctx, settings, doc, sheet, root, hud, layer, peoples: new Map(), open: false, note: '', ritual: null, canConvert: false, lastSwing: -99, settle: 0, hudT: 0 };
    people(PLAYER_PEOPLE, { chief: 'player' });
    hud.addEventListener('click', () => openPanel());

    ctx.engine.services.set('village', {
      get open() { return !!(V && V.open); },
      get canConvert() { return !!(V && V.canConvert); },
      peoples: () => [...V.peoples.values()].map((p) => ({ id: p.id, chief: p.chief, species: p.species, name: peopleName(p), villagers: p.villagers.size, harmony: recomputeHarmony(p), stock: { ...p.stock }, village: !!p.totem })),
      villagers: (pid = PLAYER_PEOPLE) => [...(V.peoples.get(pid)?.villagers || [])].map((r) => ({ entity: r.entity, name: r.props.name, species: r.props.species, task: r.task, needs: { ...r.needs }, satisfaction: r.sat, state: r.state })),
      setTask: (entity, task) => { for (const p of V.peoples.values()) for (const r of p.villagers) if (r.entity === entity) return setTask(r, task); return false; },
      found: (at) => { const r = found(PLAYER_PEOPLE, at); return { ok: r.ok, reason: r.reason || null, id: r.entity ? r.entity.id : null }; },
      feast: () => feast(PLAYER_PEOPLE),
      give: () => give(),
      convert: (target) => (target ? finishRitual(target) : false),
      settleNeighbours: () => settleNeighbours(),
      openPanel: () => openPanel(), closePanel: () => closePanel(),
      toggle: () => (V.open ? closePanel() : openPanel()),
    });

    ctx.on('engine:update', ({ dt, mode }) => {
      if (mode !== 'play') return;
      const { input } = ctx;
      if (input.wasPressed(V.settings.panelKey)) { input.consume(V.settings.panelKey); V.open ? closePanel() : openPanel(); }
      updateRitual(dt);
      if (V.settle > 0 && (V.settle -= dt) <= 0) settleNeighbours();
      if ((V.hudT -= dt) <= 0) { V.hudT = 0.5; renderHud(); }
    });
    ctx.on('engine:postrender', () => renderBubbles());
    ctx.on('render:lines', drawRitual);
    ctx.on('rpg:swing', () => { V.lastSwing = ctx.engine.time; });
    ctx.on('rpg:cast', () => { V.lastSwing = ctx.engine.time; });
    ctx.on('avatar:chosen', ({ id }) => { people(PLAYER_PEOPLE).species = id; renderHud(); });
    const boost = ({ position, radius }) => {
      const me = V.peoples.get(PLAYER_PEOPLE);
      if (!me) return;
      for (const r of me.villagers) if (dist2(r.entity.position, position) <= radius) { r.needs.lien = Math.min(100, r.needs.lien + 20); say(r, '💛', 1.5); }
    };
    ctx.on('avatar:rally', boost);
    ctx.on('avatar:howl', boost);
    ctx.on('engine:mode', ({ mode }) => {
      if (V.open) { V.open = false; root.hidden = true; }
      V.ritual = null;
      // Le registre des peuples se reconstruit à partir des entités (totems, habitants) à chaque lancement.
      for (const p of V.peoples.values()) { p.villagers.clear(); p.totem = null; }
      V.peoples.clear();
      people(PLAYER_PEOPLE, { chief: 'player', species: svc('avatar')?.id || 'humain' });
      V.settle = mode === 'play' ? 1.5 : 0;
      renderHud();
    });
    ctx.on('avatar:chosen', () => { if (ctx.engine.mode === 'play' && V.settle <= 0) V.settle = 0.5; });
    ctx.on('game:save', ({ state }) => {
      const me = V.peoples.get(PLAYER_PEOPLE);
      state.village = { stock: me ? { ...me.stock } : emptyStock(), species: me ? me.species : 'humain' };
    });
    ctx.on('game:load', ({ state }) => {
      const s = state && state.village;
      const me = people(PLAYER_PEOPLE);
      // Sans totem, le stock du peuple n'est porté que par l'état de partie ; avec totem, la brique Totem le restaure aussi.
      if (s && s.stock && !(me.totem && me.totem.id)) me.stock = { ...emptyStock(), ...s.stock };
      if (s && PEOPLES[s.species]) me.species = s.species;
      V.settle = 1.5;
    });
  },

  onSettingsChange(settings) { if (V) V.settings = settings; },

  teardown(ctx) {
    if (!V) return;
    V.root.remove(); V.hud.remove(); V.layer.remove();
    V.doc.adoptedStyleSheets = V.doc.adoptedStyleSheets.filter((s) => s !== V.sheet);
    ctx.engine.services.delete('village');
    V = null;
  },

  nodes: [villagerNode(), totemNode()],
};
