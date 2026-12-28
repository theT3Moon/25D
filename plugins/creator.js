// plugins/creator.js — Créateurs du mode dieu : monstres, PNJ, objets et règles « quand… alors… ».
//
// Onglet d'éditeur « Créateur » : chaque création est un formulaire (nom, apparence, statistiques, comportement…)
// enregistré avec la scène (scene.ext.creator) et placé d'un bouton. Les objets créés se fabriquent à l'atelier
// et s'utilisent depuis le Sac ; les règles relient un déclencheur (zone, monstre battu, objet ramassé, PNJ, minuterie)
// à une action (message, objets, apparition, séisme, éruption, météorite, soin, signal).
// En jeu, le bouton ✨ ouvre le mode dieu : faire apparaître, donner, déclencher des événements, invincibilité.

import {
  MONSTER_BEHAVIOURS, NPC_BEHAVIOURS, NPC_ROLES, ITEM_KINDS, TRIGGERS, ACTIONS,
  normalizeMonster, normalizeNpc, normalizeItem, normalizeRule, compileMonster, compileNpc, npcDeal,
  itemRecipeLine, ruleText, emptyProject, normalizeProject, slug,
} from '../src/creator.js';
import { ELEMENTS, elementMultiplier, BOSSES } from '../src/arcana.js';

let C = null;

function svc(name) { return C.ctx.engine.services.get(name); }
function banner(text, s = 3) { const i = svc('inventory'); if (i && i.banner) i.banner(text, s); }
function player() { return C.ctx.engine.findByTag('player'); }
const flat = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
/** Noms comparés sans casse ni accents : « Crapaud Géant » = « crapaud geant ». */
const sameName = (a, b) => slug(String(a || '')) === slug(String(b || ''));
const weakTo = (el) => Object.keys(ELEMENTS).find((k) => ELEMENTS[k].strong === el) || null;

/* --------------------------------------------------------------- Brique Brain (comportement) */
function brainNode() {
  return {
    type: 'Brain',
    label: 'Comportement (créateur)',
    schema: {
      behaviour: { type: 'enum', default: 'errant', options: [...new Set([...Object.keys(MONSTER_BEHAVIOURS), ...Object.keys(NPC_BEHAVIOURS)])] },
      speed: { type: 'number', default: 2, min: 0, max: 8, step: 0.1 },
      aggro: { type: 'number', default: 7, min: 0, max: 30, step: 0.5 },
      element: { type: 'enum', default: '', options: ['', ...Object.keys(ELEMENTS)] },
      creation: { type: 'string', default: '' },
      home: { type: 'vec3', default: [0, 0, 0] },
    },
    create(entity, props, ctx) {
      const st = { wander: null, t: Math.random() * 2, home: null };
      return {
        brain: true,
        get props() { return props; },
        start() { st.home = props.home && (props.home[0] || props.home[2]) ? [...props.home] : Array.from(entity.position); },
        onPropsChanged(p) { props = p; },
        update(dt) { think(entity, props, st, dt, ctx); },
      };
    },
  };
}

function think(e, props, st, dt, ctx) {
  const b = e.body;
  if (!b) return;
  const { engine, camera } = ctx;
  const t = engine.time;
  const pl = engine.findByTag('player');
  const stop = () => { b.velocity[0] *= 0.7; b.velocity[2] *= 0.7; };
  if (e.runtime.frozenUntil > t) { b.velocity[0] = 0; b.velocity[2] = 0; return; }
  const go = (to, speed) => {
    let dx = to[0] - e.position[0], dz = to[2] - e.position[2];
    const d = Math.hypot(dx, dz);
    if (d < 0.4) { stop(); return d; }
    dx /= d; dz /= d;
    const water = engine.services.get('water');
    if (water && water.levelAt(e.position[0], e.position[2]) === null && water.levelAt(e.position[0] + dx * 0.7, e.position[2] + dz * 0.7) !== null) { stop(); return d; }
    b.velocity[0] += (dx * speed - b.velocity[0]) * Math.min(1, dt * 8);
    b.velocity[2] += (dz * speed - b.velocity[2]) * Math.min(1, dt * 8);
    if (b.onGround && b.wallBox && b.wallBox.max[1] - e.position[1] < 1.6) b.velocity[1] = 7;
    const side = dx * camera.rightXZ[0] + dz * camera.rightXZ[2];
    if (e.sprite && Math.abs(side) > 0.2) e.sprite.flipX = side < 0;
    return d;
  };
  const dp = pl ? flat(pl.position, e.position) : Infinity;
  const calm = e.runtime.calmUntil > t;
  // Fuite imposée (hurlement du loup…) : prioritaire.
  if (e.runtime.fleeUntil > t && e.runtime.fleeFrom) {
    const f = e.runtime.fleeFrom;
    go([e.position[0] + (e.position[0] - f[0]) * 3, 0, e.position[2] + (e.position[2] - f[2]) * 3], props.speed * 1.3);
    return;
  }
  const wander = (radius, speed) => {
    if ((st.t -= dt) <= 0 || !st.wander) {
      st.t = 2 + Math.random() * 3;
      const a = Math.random() * Math.PI * 2, r = Math.random() * radius;
      st.wander = Math.random() < 0.35 ? null : [st.home[0] + Math.cos(a) * r, 0, st.home[2] + Math.sin(a) * r];
    }
    if (st.wander) go(st.wander, speed); else stop();
  };
  switch (props.behaviour) {
    case 'immobile': stop(); break;
    case 'chasseur':
      if (!calm && dp < props.aggro) go(pl.position, props.speed);
      else wander(4, props.speed * 0.5);
      break;
    case 'gardien':
      if (!calm && dp < Math.min(props.aggro, 5) && flat(pl.position, st.home) < 8) go(pl.position, props.speed);
      else if (flat(e.position, st.home) > 1) go(st.home, props.speed * 0.6); else stop();
      break;
    case 'peureux':
      if (dp < props.aggro) go([e.position[0] + (e.position[0] - pl.position[0]) * 2, 0, e.position[2] + (e.position[2] - pl.position[2]) * 2], props.speed * 1.2);
      else wander(4, props.speed * 0.5);
      break;
    case 'suiveur':
      if (pl && dp > 2.5) go(pl.position, Math.max(props.speed, dp > 6 ? 5 : 2.5)); else stop();
      break;
    case 'promeneur': wander(5, props.speed * 0.6); break;
    default: wander(5, props.speed * 0.6); break;
  }
}

/* --------------------------------------------------------------- Brique NpcRole (marchand, quête) */
function npcRoleNode() {
  return {
    type: 'NpcRole',
    label: 'Rôle de PNJ (marchand, quête)',
    schema: {
      role: { type: 'enum', default: 'conteur', options: Object.keys(NPC_ROLES) },
      want: { type: 'string', default: 'baies' },
      wantQty: { type: 'int', default: 3, min: 1, max: 50 },
      give: { type: 'string', default: 'coin' },
      giveQty: { type: 'int', default: 1, min: 1, max: 50 },
      thanks: { type: 'string', default: 'Merci beaucoup !' },
    },
    create(entity, props, ctx) {
      let done = false;
      const onClose = ({ entity: who }) => {
        if (who !== entity) return;
        C.ctx.signals.emit('creator:talked', { entity, name: entity.name });
        if (props.role === 'conteur') return;
        const inv = svc('inventory');
        if (!inv) return;
        const r = npcDeal(props, (k) => inv.count(k), done);
        if (r.text) banner(`${entity.name} : ${r.text}`, 3.5);
        if (!r.ok) return;
        for (const [k, n] of Object.entries(r.take)) inv.add(k, -n);
        for (const [k, n] of Object.entries(r.give)) inv.add(k, n);
        if (props.role === 'quete') done = true;
        ctx.signals.emit('creator:deal', { entity, role: props.role, take: r.take, give: r.give });
      };
      let off = null;
      return {
        start() { off = ctx.signals.on('dialogue:close', onClose); },
        destroy() { if (off) off(); },
        onPropsChanged(p) { props = p; },
        saveState() { return { done }; },
        loadState(s) { done = !!(s && s.done); },
      };
    },
  };
}

/* --------------------------------------------------------------- Projet (créations) */
function save(project) {
  C.project = normalizeProject(project);
  syncItems();
  C.ctx.signals.emit('scene:changed', { creator: true });
  C.ctx.signals.emit('creator:changed', { counts: counts() });
  if (C.panel && !C.editing) renderTab(C.panel);
}
/** Texte court d'un bouton : coupé au mot, avec « … ». */
function short(text, n = 46) {
  if (text.length <= n) return text;
  const cut = text.slice(0, n);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), n - 12)).replace(/[ ,.(«]+$/, '')}…`;
}
const counts = () => ({ monsters: C.project.monsters.length, npcs: C.project.npcs.length, items: C.project.items.length, rules: C.project.rules.length });

function syncItems() {
  const nar = svc('inventory');
  const lines = C.project.items.map(itemRecipeLine).filter(Boolean).join('\n');
  if (nar && nar.setExtraRecipes) {
    const errs = nar.setExtraRecipes('creator', lines);
    for (const e of errs) C.ctx.log(`[créateur] ${e}`);
  }
}

function groundAt(x, z, y0) {
  const ter = svc('terrain');
  const h = ter && ter.exists ? ter.heightAt(x, z, y0 + 0.5) : null;
  if (h !== null && h !== undefined) return h;
  const g = C.ctx.engine.physics.groundBelow(x, y0 + 40, z, 160);
  return g ?? y0;
}
/** Point libre près d'un centre (joueur en jeu, centre de la caméra en édition). */
function spot(center, k = 0, dist = 2.5) {
  const a = (k * 2.399963) + Math.random() * 0.4, r = dist + (k % 3) * 0.8;
  const x = center[0] + Math.cos(a) * r, z = center[2] + Math.sin(a) * r;
  return [x, groundAt(x, z, center[1]) + 0.1, z];
}
function centerPoint() {
  const pl = player();
  if (C.ctx.engine.mode === 'play' && pl) return Array.from(pl.position);
  const c = C.ctx.engine.camera.pivot;
  return [c[0], groundAt(c[0], c[2], c[1] || 0), c[2]];
}

function placeMonster(id, at, k = 0) {
  const def = C.project.monsters.find((m) => m.id === id);
  if (!def) return null;
  const pos = at || spot(centerPoint(), k, C.ctx.engine.mode === 'play' ? 3 : 0);
  const e = C.ctx.engine.createEntity(compileMonster(def, pos));
  C.ctx.signals.emit('creator:spawned', { kind: 'monster', id, entity: e });
  return e;
}
function placeNpc(id, at) {
  const def = C.project.npcs.find((m) => m.id === id);
  if (!def) return null;
  const pos = at || spot(centerPoint(), 0, C.ctx.engine.mode === 'play' ? 2 : 0);
  const e = C.ctx.engine.createEntity(compileNpc(def, pos));
  C.ctx.signals.emit('creator:spawned', { kind: 'npc', id, entity: e });
  return e;
}
/** Fait apparaître une créature par identifiant : création, espèce du bestiaire ou gardien. */
function spawnAny(id, at, k = 0) {
  if (C.project.monsters.some((m) => m.id === id)) return placeMonster(id, at, k);
  const pos = at || spot(centerPoint(), k, 3);
  const wb = svc('world-builder');
  if (wb && wb.species && wb.species[id]) return wb.spawn(id, pos);
  const bs = svc('boss');
  if (bs && BOSSES[id]) return bs.spawn(id, pos);
  return null;
}

/* --------------------------------------------------------------- Objets créés : utilisation */
function useItem(id) {
  const it = C.project.items.find((x) => x.id === id);
  const inv = svc('inventory');
  if (!it || !inv || inv.count(id) <= 0) return { ok: false, reason: 'Tu n’en as pas.' };
  if (it.kind === 'materiau') return { ok: false, reason: 'Ce matériau sert à fabriquer.' };
  inv.add(id, -1);
  const sv = svc('survival'), sk = svc('skills'), mg = svc('magic');
  if (it.food && sv) sv.food = sv.food + it.food;
  if (it.heal && sk) sk.heal(it.heal);
  if (it.mana && mg) mg.mana = mg.mana + it.mana;
  C.ctx.signals.emit('creator:used', { item: id });
  return { ok: true };
}

/* --------------------------------------------------------------- Règles (en jeu) */
function armRules() {
  disarmRules();
  const { signals } = C.ctx;
  const R = C.rt = { fired: new Set(), kills: new Map(), timers: new Map(), offs: [], zoneIn: new Set(), reached: new Set() };
  const active = C.project.rules.filter((r) => r.enabled);
  const fire = (r) => {
    if (r.once && R.fired.has(r.id)) return;
    R.fired.add(r.id);
    runAction(r);
    signals.emit('creator:rule', { id: r.id, text: ruleText(r) });
  };
  R.fire = fire;
  R.active = active;
  for (const r of active) if (r.trigger.kind === 'minuterie') R.timers.set(r.id, r.trigger.every);
  R.offs.push(signals.on('rpg:kill', ({ entity }) => {
    if (!entity) return;
    for (const r of active) if (r.trigger.kind === 'tuer' && sameName(entity.name, r.trigger.name)) {
      const n = (R.kills.get(r.id) || 0) + 1;
      R.kills.set(r.id, n);
      if (n >= r.trigger.count) { fire(r); if (!r.once) R.kills.set(r.id, 0); }
    }
  }));
  R.offs.push(signals.on('inventory:changed', ({ item, qty }) => {
    for (const r of active) {
      if (r.trigger.kind !== 'ramasser' || item !== r.trigger.item) continue;
      // Front montant : la règle part quand on franchit le seuil, pas à chaque objet ramassé au-delà.
      if (qty >= r.trigger.qty) { if (!R.reached.has(r.id)) { R.reached.add(r.id); fire(r); } } else R.reached.delete(r.id);
    }
  }));
  R.offs.push(signals.on('creator:talked', ({ name }) => { for (const r of active) if (r.trigger.kind === 'parler' && sameName(name, r.trigger.name)) fire(r); }));
  R.offs.push(signals.on('dialogue:close', ({ entity }) => {
    if (!entity || entity.components.some((c) => c.type === 'NpcRole')) return;   // déjà signalé par NpcRole
    for (const r of active) if (r.trigger.kind === 'parler' && sameName(entity.name, r.trigger.name)) fire(r);
  }));
  R.startIn = 0.8;
}
function disarmRules() { if (C.rt) for (const off of C.rt.offs) off(); C.rt = null; }

function updateRules(dt) {
  const R = C.rt;
  if (!R) return;
  if (R.startIn > 0 && (R.startIn -= dt) <= 0) for (const r of R.active) if (r.trigger.kind === 'debut') R.fire(r);
  const pl = player();
  for (const r of R.active) {
    if (r.trigger.kind === 'minuterie') {
      const left = R.timers.get(r.id) - dt;
      if (left <= 0) { R.timers.set(r.id, r.trigger.every); R.fired.delete(r.id); R.fire(r); } else R.timers.set(r.id, left);
    } else if (r.trigger.kind === 'zone' && pl) {
      const inside = Math.hypot(pl.position[0] - r.trigger.x, pl.position[2] - r.trigger.z) <= r.trigger.radius;
      if (inside && !R.zoneIn.has(r.id)) { R.zoneIn.add(r.id); R.fire(r); }
      else if (!inside) R.zoneIn.delete(r.id);
    }
  }
}

function runAction(r) {
  const a = r.action;
  const pl = player();
  const inv = svc('inventory');
  switch (a.kind) {
    case 'banniere': banner(a.text, 4); break;
    case 'donner': if (inv) { inv.add(a.item, a.qty); banner(`+${a.qty} ${inv.labelOf ? inv.labelOf(a.item) : a.item}`, 2); } break;
    case 'apparaitre': {
      const c = a.where === 'zone' && r.trigger.kind === 'zone' ? [r.trigger.x, pl ? pl.position[1] : 0, r.trigger.z] : (pl ? Array.from(pl.position) : centerPoint());
      for (let k = 0; k < a.count; k++) spawnAny(a.monster, spot(c, k, 3.5), k);
      break;
    }
    case 'seisme': { const w = svc('world'); if (w) w.quake({}); break; }
    case 'eruption': { const w = svc('world'); if (w) w.eruption(); break; }
    case 'meteorite': { const m = svc('meteor'); if (m) m.call({}); break; }
    case 'soigner': { const s = svc('skills'); if (s) s.heal(a.amount); break; }
    case 'signal': C.ctx.signals.emit(a.name, { rule: r.id }); break;
    default: break;
  }
}

/* --------------------------------------------------------------- Mode dieu (en jeu) */
const CSS = `
.m25d-godbtn{position:absolute;right:calc(4px + env(safe-area-inset-right,0px));top:calc(50% - 72px);width:44px;height:44px;border-radius:50%;background:rgba(10,10,14,.9);border:1px solid #c8a84b;color:#f0d070;
  font:20px/1 system-ui,sans-serif;pointer-events:auto;cursor:pointer;touch-action:manipulation;z-index:4}
.m25d-godbtn[hidden]{display:none}
.m25d-godbtn.on{background:#c8a84b;color:#0a0a0e}
.m25d-god{position:absolute;inset:0;display:grid;place-items:center;background:rgba(6,6,10,.55);pointer-events:auto;z-index:8;
  font:12px/1.35 "IBM Plex Mono",ui-monospace,Consolas,monospace;color:#e8e2cc;touch-action:manipulation}
.m25d-god[hidden]{display:none}
.m25d-god .card{background:#0e0e14;border:1px solid #f0d070;padding:12px;width:min(720px,calc(100% - 20px));max-height:calc(100% - 20px);overflow:auto;-webkit-overflow-scrolling:touch}
.m25d-god header{display:flex;justify-content:space-between;align-items:center;gap:8px}
.m25d-god h2{margin:0;font-size:15px;color:#f0d070}
.m25d-god h3{margin:10px 0 4px;font-size:11px;font-weight:400;color:#c8a84b;letter-spacing:.14em;text-transform:uppercase}
.m25d-god .list{display:flex;flex-wrap:wrap;gap:6px}
.m25d-god button{font:inherit;color:#e8e2cc;background:#1a1a24;border:1px solid #3a3a4a;min-height:40px;min-width:40px;padding:2px 10px;cursor:pointer;touch-action:manipulation}
.m25d-god button:hover{border-color:#f0d070}
.m25d-god button.on{background:#f0d070;color:#0a0a0e;border-color:#f0d070}
.m25d-god .note{color:#b8b2a2;margin:6px 0}
.cr-list{display:flex;flex-direction:column;gap:4px}
.cr-row{display:grid;grid-template-columns:1fr auto;gap:6px;align-items:center;border:1px solid var(--line-2,#2a2a34);padding:4px 6px}
.cr-row small{display:block;color:var(--fg-dim,#8a8678)}
.cr-sub{display:flex;flex-wrap:wrap;gap:4px}
.cr-preview{width:48px;height:48px;image-rendering:pixelated;background:#1a1a24;position:static}
.cr-form{display:flex;flex-direction:column;gap:6px;border:1px dashed var(--line-2,#3a3a4a);padding:8px}
`;

const el = (doc, tag, props = {}, ...kids) => {
  const e = doc.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'on') for (const [ev, fn] of Object.entries(v)) e.addEventListener(ev, fn);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) e.append(c);
  return e;
};

function godAllowed() {
  const { engine } = C.ctx;
  const k = svc('kiosk');
  return engine.mode === 'play' && C.settings.godButton && !(k && k.active && !C.settings.godInKiosk);
}
function paintGodButton() { C.godBtn.hidden = !godAllowed(); C.godBtn.classList.toggle('on', C.invincible); }

function openGod() {
  if (!godAllowed()) return;
  const sv = svc('save'), av = svc('avatar'), vi = svc('village'), su = svc('survival');
  if ((sv && sv.isOpen) || (av && av.open) || (vi && vi.open) || (su && su.open)) return;
  C.godOpen = true; C.god.hidden = false; C.ctx.engine.paused = true; C.note = '';
  renderGod();
  C.ctx.signals.emit('creator:god', { open: true });
}
function closeGod() {
  if (!C.godOpen) return;
  C.godOpen = false; C.god.hidden = true; C.ctx.engine.paused = false;
  C.ctx.signals.emit('creator:god', { open: false });
}

function renderGod() {
  if (!C.godOpen) return;
  const doc = C.doc;
  const b = (label, fn, opts = {}) => el(doc, 'button', { type: 'button', class: opts.on ? 'on' : '', 'aria-label': opts.aria || null, on: { click: () => { const msg = fn(); if (typeof msg === 'string') C.note = msg; renderGod(); } } }, label);
  const wb = svc('world-builder');
  const species = wb && wb.species ? Object.keys(wb.species) : [];
  const inv = svc('inventory');
  const lbl = (k) => (inv && inv.labelOf ? inv.labelOf(k) : k);
  const giveList = [...C.project.items.map((i) => i.id), 'bois', 'pierre', 'minerai', 'metal', 'gelee', 'baies', 'cristal_feu', 'cristal_glace', 'cristal_foudre', 'cristal_terre'];
  const spawnN = (id, n = 1) => { let ok = 0; for (let k = 0; k < n; k++) ok += spawnAny(id, null, k) ? 1 : 0; return ok ? `${ok} × ${id} apparu${ok > 1 ? 's' : ''} près de toi.` : 'Impossible ici.'; };
  C.god.replaceChildren(el(doc, 'div', { class: 'card', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Mode dieu' },
    el(doc, 'header', {}, el(doc, 'h2', { text: '✨ Mode dieu' }), b('✕', () => { closeGod(); }, { aria: 'Fermer' })),
    C.note ? el(doc, 'p', { class: 'note', text: C.note }) : null,
    el(doc, 'h3', { text: 'Mes créations' }),
    el(doc, 'div', { class: 'list' },
      C.project.monsters.length || C.project.npcs.length ? [
        ...C.project.monsters.map((m) => b(`👾 ${m.name}`, () => spawnN(m.id), { aria: `Faire apparaître ${m.name}` })),
        ...C.project.npcs.map((n) => b(`🧑 ${n.name}`, () => (placeNpc(n.id) ? `${n.name} arrive.` : 'Impossible ici.'), { aria: `Faire venir ${n.name}` })),
      ] : el(doc, 'span', { class: 'note', text: 'Crée des monstres et des PNJ dans l’onglet Créateur de l’éditeur.' })),
    el(doc, 'h3', { text: 'Bestiaire' }),
    el(doc, 'div', { class: 'list' }, species.map((s) => b(s, () => spawnN(s), { aria: `Faire apparaître ${s}` }))),
    el(doc, 'h3', { text: 'Gardiens' }),
    el(doc, 'div', { class: 'list' }, Object.keys(BOSSES).map((id) => b(BOSSES[id].label, () => spawnN(id), { aria: `Faire apparaître ${BOSSES[id].label}` }))),
    el(doc, 'h3', { text: 'Donner (×5)' }),
    el(doc, 'div', { class: 'list' }, [...new Set(giveList)].map((k) => b(lbl(k), () => { if (inv) inv.add(k, 5); return `+5 ${lbl(k)}`; }, { aria: `Donner ${k}` }))),
    el(doc, 'h3', { text: 'Événements' }),
    el(doc, 'div', { class: 'list' },
      b('🌋 Éruption', () => { const w = svc('world'); if (w) w.eruption(); closeGod(); }),
      b('〰 Séisme', () => { const w = svc('world'); if (w) w.quake({}); closeGod(); }),
      b('☄ Météorite', () => { const m = svc('meteor'); if (m) m.call({}); closeGod(); }),
      b('☄☄☄ Pluie', () => { const m = svc('meteor'); if (m) m.shower(3); closeGod(); }),
      ...C.project.rules.map((r) => b(`▶ ${r.label || short(ruleText(r))}`, () => { runAction(r); closeGod(); }, { aria: `Déclencher la règle ${r.id}` }))),
    el(doc, 'h3', { text: 'Pouvoirs' }),
    el(doc, 'div', { class: 'list' },
      b(`🛡 Invincible : ${C.invincible ? 'oui' : 'non'}`, () => { C.invincible = !C.invincible; paintGodButton(); return C.invincible ? 'Rien ne peut te blesser.' : 'Tu redeviens mortel.'; }, { on: C.invincible }),
      b('❤ Vie pleine', () => { const s = svc('skills'); if (s) s.heal(99); return 'Vie pleine.'; }),
      b('✦ Mana plein', () => { const m = svc('magic'); if (m) m.mana = 99; return 'Mana plein.'; }),
      b('🍖 Rassasié', () => { const s = svc('survival'); if (s) s.food = 100; return 'Plus faim.'; }),
      b('😴 Créatures calmes', () => { for (const e of C.ctx.engine.findAllByTag('enemy')) e.runtime.calmUntil = C.ctx.engine.time + 60; return 'Toutes les créatures sont calmes une minute.'; }))));
}

/* --------------------------------------------------------------- Onglet « Créateur » (éditeur) */
function preview(doc, anim) {
  const c = el(doc, 'canvas', { class: 'cr-preview', width: 16, height: 16 });
  const atlas = C.ctx.engine.sprites;
  const a = atlas && atlas.anims && atlas.anims[anim];
  if (a && a.frames.length) c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(atlas.readCell(a.frames[0])), 16, 16), 0, 0);
  return c;
}

/** Formulaire générique : champs { key, label, type: text|textarea|number|select|color|anim, options, min, max, step, show(d) }. */
function form(doc, fields, draft, onChange) {
  const rows = [];
  for (const f of fields) {
    if (f.show && !f.show(draft)) continue;
    let input;
    const v = draft[f.key];
    if (f.type === 'select' || f.type === 'anim') {
      const opts = f.type === 'anim' ? Object.keys(C.ctx.engine.sprites.anims).sort().map((k) => [k, k]) : Object.entries(f.options);
      input = el(doc, 'select', { class: 'input', 'aria-label': f.label }, opts.map(([k, l]) => el(doc, 'option', { value: k, text: l })));
      input.value = v ?? '';
    } else if (f.type === 'textarea') {
      input = el(doc, 'textarea', { class: 'input', rows: 3, 'aria-label': f.label });
      input.value = v ?? '';
    } else {
      input = el(doc, 'input', { class: 'input', type: f.type === 'number' ? 'number' : f.type === 'color' ? 'color' : 'text', min: f.min, max: f.max, step: f.step, 'aria-label': f.label });
      input.value = v ?? '';
    }
    input.addEventListener('change', () => {
      draft[f.key] = f.type === 'number' ? Number(input.value) : input.value;
      onChange(f.key);
    });
    const row = el(doc, 'div', { class: 'field' }, el(doc, 'label', { class: 'field-label', text: f.label }), input);
    if (f.type === 'anim') row.append(preview(doc, draft[f.key]));
    rows.push(row);
  }
  return rows;
}

const MONSTER_FIELDS = () => [
  { key: 'name', label: 'Nom', type: 'text' },
  { key: 'anim', label: 'Apparence', type: 'anim' },
  { key: 'size', label: 'Taille', type: 'number', min: 0.4, max: 4, step: 0.1 },
  { key: 'tint', label: 'Couleur', type: 'color' },
  { key: 'hp', label: 'Vie (demi-cœurs)', type: 'number', min: 1, max: 200, step: 1 },
  { key: 'damage', label: 'Dégâts au contact', type: 'number', min: 0, max: 10, step: 1 },
  { key: 'speed', label: 'Vitesse', type: 'number', min: 0, max: 8, step: 0.1 },
  { key: 'behaviour', label: 'Comportement', type: 'select', options: MONSTER_BEHAVIOURS },
  { key: 'aggro', label: 'Distance de repérage', type: 'number', min: 1, max: 30, step: 0.5, show: (d) => ['chasseur', 'gardien', 'peureux'].includes(d.behaviour) },
  { key: 'element', label: 'Élément', type: 'select', options: { '': 'aucun', ...Object.fromEntries(Object.entries(ELEMENTS).map(([k, e]) => [k, `${e.icon} ${e.label}`])) } },
  { key: 'cause', label: 'Sa morsure', type: 'select', options: { hit: 'coup', ice: 'gèle', lava: 'brûle (lave)' } },
  { key: 'drop', label: 'Butin (objet)', type: 'text' },
  { key: 'dropQty', label: 'Quantité', type: 'number', min: 0, max: 20, step: 1 },
  { key: 'xp', label: 'Expérience', type: 'number', min: 0, max: 500, step: 5 },
];
const NPC_FIELDS = () => [
  { key: 'name', label: 'Nom', type: 'text' },
  { key: 'anim', label: 'Apparence', type: 'anim' },
  { key: 'size', label: 'Taille', type: 'number', min: 0.5, max: 3, step: 0.1 },
  { key: 'tint', label: 'Couleur', type: 'color' },
  { key: 'behaviour', label: 'Comportement', type: 'select', options: NPC_BEHAVIOURS },
  { key: 'lines', label: 'Répliques (séparées par |)', type: 'textarea' },
  { key: 'role', label: 'Rôle', type: 'select', options: NPC_ROLES },
  { key: 'want', label: 'Il demande', type: 'text', show: (d) => d.role !== 'conteur' },
  { key: 'wantQty', label: 'Combien', type: 'number', min: 1, max: 50, step: 1, show: (d) => d.role !== 'conteur' },
  { key: 'give', label: 'Il donne', type: 'text', show: (d) => d.role !== 'conteur' },
  { key: 'giveQty', label: 'Combien', type: 'number', min: 1, max: 50, step: 1, show: (d) => d.role !== 'conteur' },
  { key: 'thanks', label: 'Remerciement', type: 'text', show: (d) => d.role === 'quete' },
];
const ITEM_FIELDS = () => [
  { key: 'name', label: 'Nom', type: 'text' },
  { key: 'kind', label: 'Sorte', type: 'select', options: ITEM_KINDS },
  { key: 'food', label: 'Nourrit (+satiété)', type: 'number', min: 0, max: 100, step: 5, show: (d) => d.kind !== 'materiau' },
  { key: 'heal', label: 'Soigne (demi-cœurs)', type: 'number', min: 0, max: 20, step: 1, show: (d) => d.kind !== 'materiau' },
  { key: 'mana', label: 'Rend du mana', type: 'number', min: 0, max: 10, step: 1, show: (d) => d.kind === 'potion' },
  { key: 'recipeText', label: 'Recette (ex. baies*2 + gelee*1)', type: 'text' },
  { key: 'qty', label: 'Quantité fabriquée', type: 'number', min: 1, max: 20, step: 1 },
];
const RULE_FIELDS = () => [
  { key: 'label', label: 'Nom (facultatif)', type: 'text' },
  { key: 'tkind', label: 'Quand', type: 'select', options: TRIGGERS },
  { key: 'tx', label: 'Zone : x', type: 'number', step: 0.5, show: (d) => d.tkind === 'zone' },
  { key: 'tz', label: 'Zone : z', type: 'number', step: 0.5, show: (d) => d.tkind === 'zone' },
  { key: 'tradius', label: 'Zone : rayon', type: 'number', min: 1, max: 50, step: 0.5, show: (d) => d.tkind === 'zone' },
  { key: 'tname', label: 'Nom du monstre / PNJ', type: 'text', show: (d) => d.tkind === 'tuer' || d.tkind === 'parler' },
  { key: 'tcount', label: 'Combien de fois', type: 'number', min: 1, max: 99, step: 1, show: (d) => d.tkind === 'tuer' },
  { key: 'titem', label: 'Objet', type: 'text', show: (d) => d.tkind === 'ramasser' },
  { key: 'tqty', label: 'Quantité', type: 'number', min: 1, max: 999, step: 1, show: (d) => d.tkind === 'ramasser' },
  { key: 'tevery', label: 'Toutes les (s)', type: 'number', min: 5, max: 3600, step: 5, show: (d) => d.tkind === 'minuterie' },
  { key: 'akind', label: 'Alors', type: 'select', options: ACTIONS },
  { key: 'atext', label: 'Message', type: 'text', show: (d) => d.akind === 'banniere' },
  { key: 'aitem', label: 'Objet', type: 'text', show: (d) => d.akind === 'donner' },
  { key: 'aqty', label: 'Quantité', type: 'number', min: 1, max: 99, step: 1, show: (d) => d.akind === 'donner' },
  { key: 'amonster', label: 'Monstre (id ou espèce)', type: 'text', show: (d) => d.akind === 'apparaitre' },
  { key: 'acount', label: 'Combien', type: 'number', min: 1, max: 8, step: 1, show: (d) => d.akind === 'apparaitre' },
  { key: 'awhere', label: 'Où', type: 'select', options: { joueur: 'près du joueur', zone: 'dans la zone' }, show: (d) => d.akind === 'apparaitre' },
  { key: 'aamount', label: 'Soin (demi-cœurs)', type: 'number', min: 1, max: 20, step: 1, show: (d) => d.akind === 'soigner' },
  { key: 'aname', label: 'Nom du signal', type: 'text', show: (d) => d.akind === 'signal' },
  { key: 'once', label: 'Une seule fois', type: 'select', options: { oui: 'oui', non: 'non (à chaque fois)' }, show: (d) => d.tkind !== 'minuterie' },
];
const parseRecipeText = (t) => {
  const out = {};
  for (const part of String(t || '').split('+')) { const m = /^\s*([\p{L}\w-]+)\s*\*\s*(\d+)\s*$/u.exec(part); if (m) out[m[1].toLowerCase()] = Number(m[2]); }
  return out;
};
const ruleToDraft = (r) => ({
  id: r.id, label: r.label, tkind: r.trigger.kind, tx: r.trigger.x, tz: r.trigger.z, tradius: r.trigger.radius, tname: r.trigger.name, tcount: r.trigger.count,
  titem: r.trigger.item, tqty: r.trigger.qty, tevery: r.trigger.every, akind: r.action.kind, atext: r.action.text, aitem: r.action.item, aqty: r.action.qty,
  amonster: r.action.monster, acount: r.action.count, awhere: r.action.where, aamount: r.action.amount, aname: r.action.name, once: r.once ? 'oui' : 'non',
});
const draftToRule = (d) => normalizeRule({
  id: d.id, label: d.label, once: d.once !== 'non',
  trigger: { kind: d.tkind, x: d.tx, z: d.tz, radius: d.tradius, name: d.tname, count: d.tcount, item: d.titem, qty: d.tqty, every: d.tevery },
  action: { kind: d.akind, text: d.atext, item: d.aitem, qty: d.aqty, monster: d.amonster, count: d.acount, where: d.awhere, amount: d.aamount, name: d.aname },
});

/** Identifiant libre dans une liste (suffixe -2, -3…). Les objets gardent un identifiant compatible inventaire. */
function uniqueId(list, base, item = false) {
  const b = item ? base.replace(/-/g, '_') : base;
  let id = b, k = 2;
  while (list.some((x) => x.id === id)) id = `${b}${item ? '_' : '-'}${k++}`;
  return id;
}

function renderTab(panel) {
  C.panel = panel;
  const doc = panel.ownerDocument;
  const sec = (title, ...kids) => el(doc, 'div', { class: 'section' }, el(doc, 'h3', { text: title }), ...kids);
  const btn = (label, fn, cls = 'btn small') => el(doc, 'button', { type: 'button', class: cls, on: { click: fn } }, label);
  const rerender = () => renderTab(panel);
  const P = C.project;
  const edit = C.editing;

  const list = (kind, items, line, place) => el(doc, 'div', { class: 'cr-list' }, items.length ? items.map((d) => el(doc, 'div', { class: 'cr-row' },
    el(doc, 'div', {}, el(doc, 'b', { text: d.name || d.label || ruleText(d) }), el(doc, 'small', { text: line(d) })),
    el(doc, 'div', { class: 'cr-sub' },
      place ? btn('Placer', () => { const e = place(d.id); if (e) C.ctx.engine.select(e); }) : null,
      btn('Modifier', () => { C.editing = { kind, draft: kind === 'rules' ? ruleToDraft(d) : kind === 'items' ? { ...d, recipeText: Object.entries(d.recipe).map(([k, n]) => `${k}*${n}`).join(' + ') } : { ...d } }; rerender(); }),
      btn('✕', () => { save({ ...P, [kind]: P[kind].filter((x) => x.id !== d.id) }); if (C.editing && C.editing.draft.id === d.id) C.editing = null; rerender(); }, 'btn small danger')))) : el(doc, 'p', { class: 'hint', text: 'Aucune création.' }));

  const editorFor = (kind, fields, title) => {
    if (!edit || edit.kind !== kind) return btn(`+ ${title}`, () => { C.editing = { kind, isNew: true, draft: kind === 'rules' ? ruleToDraft(normalizeRule({})) : kind === 'monsters' ? { ...normalizeMonster({ name: 'Nouveau monstre' }) } : kind === 'npcs' ? { ...normalizeNpc({ name: 'Nouveau PNJ' }) } : { ...normalizeItem({ name: 'Nouvel objet' }), recipeText: '' } }; rerender(); }, 'btn');
    const d = edit.draft;
    const commit = () => {
      let n;
      if (kind === 'monsters') n = normalizeMonster(d);
      else if (kind === 'npcs') n = normalizeNpc(d);
      else if (kind === 'items') n = normalizeItem({ ...d, recipe: parseRecipeText(d.recipeText) });
      else n = draftToRule(edit.isNew ? { ...d, id: `r-${Date.now().toString(36)}` } : d);
      if (edit.isNew && kind !== 'rules') n.id = uniqueId(P[kind], slug(n.name), kind === 'items');
      else if (!edit.isNew) n.id = d.id;                 // une création modifiée garde son identifiant (placements, règles, inventaire)
      const others = P[kind].filter((x) => x.id !== n.id);
      save({ ...P, [kind]: [...others, n] });
      C.editing = null;
      rerender();
    };
    const preview2 = kind === 'rules' ? el(doc, 'p', { class: 'hint', text: ruleText(draftToRule(d)) }) : null;
    return el(doc, 'div', { class: 'cr-form' }, ...form(doc, fields, d, () => rerender()), preview2,
      el(doc, 'div', { class: 'btn-row' }, btn('Enregistrer', commit, 'btn primary'), btn('Annuler', () => { C.editing = null; rerender(); }, 'btn')));
  };

  panel.replaceChildren(
    sec('Créateur — mode dieu',
      el(doc, 'p', { class: 'hint', text: 'Tes créations sont enregistrées avec la scène. « Placer » les pose au centre de la vue ; en jeu, le bouton ✨ les fait apparaître près du héros.' })),
    sec(`Monstres (${P.monsters.length})`,
      list('monsters', P.monsters, (m) => `${MONSTER_BEHAVIOURS[m.behaviour]} · vie ${m.hp} · dégâts ${m.damage}${m.element ? ` · ${ELEMENTS[m.element].icon} (faible : ${ELEMENTS[weakTo(m.element)].icon})` : ''} · butin ${m.dropQty} ${m.drop}`, (id) => placeMonster(id)),
      editorFor('monsters', MONSTER_FIELDS(), 'Nouveau monstre')),
    sec(`PNJ (${P.npcs.length})`,
      list('npcs', P.npcs, (n) => `${NPC_ROLES[n.role]} · ${NPC_BEHAVIOURS[n.behaviour]}${n.role !== 'conteur' ? ` · ${n.wantQty} ${n.want} → ${n.giveQty} ${n.give}` : ''}`, (id) => placeNpc(id)),
      editorFor('npcs', NPC_FIELDS(), 'Nouveau PNJ')),
    sec(`Objets (${P.items.length})`,
      list('items', P.items, (i) => `${ITEM_KINDS[i.kind]}${i.food ? ` · +${i.food} satiété` : ''}${i.heal ? ` · +${i.heal / 2} ♥` : ''}${i.mana ? ` · +${i.mana} mana` : ''}${itemRecipeLine(i) ? ` · atelier : ${Object.entries(i.recipe).map(([k, n]) => `${k}×${n}`).join(' + ')}` : ' · sans recette'}`, null),
      editorFor('items', ITEM_FIELDS(), 'Nouvel objet')),
    sec(`Règles « quand… alors… » (${P.rules.length})`,
      list('rules', P.rules, (r) => ruleText(r), null),
      editorFor('rules', RULE_FIELDS(), 'Nouvelle règle'),
      el(doc, 'p', { class: 'hint', text: 'Astuce zone : place la caméra sur l’endroit voulu puis « Zone ici » remplit x et z.' }),
      edit && edit.kind === 'rules' ? btn('Zone ici', () => { const c = C.ctx.engine.camera.pivot; edit.draft.tx = Math.round(c[0] * 2) / 2; edit.draft.tz = Math.round(c[2] * 2) / 2; edit.draft.tkind = 'zone'; rerender(); }, 'btn') : null),
    sec('Partager',
      el(doc, 'div', { class: 'btn-row' },
        btn('Exporter mes créations', () => {
          const blob = new Blob([JSON.stringify({ format: 'm25d-creations', version: 1, ...C.project }, null, 2)], { type: 'application/json' });
          const a = el(doc, 'a', { href: URL.createObjectURL(blob), download: 'mes-creations.json' });
          doc.body.append(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        }, 'btn'),
        (() => {
          const inp = el(doc, 'input', { type: 'file', accept: '.json,application/json', hidden: true });
          inp.addEventListener('change', async () => {
            const f = inp.files && inp.files[0];
            if (!f) return;
            try {
              const data = JSON.parse(await f.text());
              if (data.format !== 'm25d-creations') throw new Error('ce fichier n’est pas un export de créations');
              const inc = normalizeProject(data);
              const merge = (k) => [...P[k].filter((x) => !inc[k].some((y) => y.id === x.id)), ...inc[k]];
              save({ monsters: merge('monsters'), npcs: merge('npcs'), items: merge('items'), rules: merge('rules') });
              C.ctx.log(`[créateur] importé : ${inc.monsters.length} monstres, ${inc.npcs.length} PNJ, ${inc.items.length} objets, ${inc.rules.length} règles`);
              rerender();
            } catch (err) { C.ctx.log(`⚠ import : ${err.message}`); }
          });
          return el(doc, 'span', {}, inp, btn('Importer…', () => inp.click(), 'btn'));
        })())),
  );
}

/* --------------------------------------------------------------- Plugin */
export default {
  id: 'creator',
  name: 'Créateur (mode dieu)',
  version: '1.0.0',
  settings: {
    godButton: { type: 'bool', default: true, label: 'Bouton ✨ mode dieu en jeu' },
    godInKiosk: { type: 'bool', default: false, label: 'Mode dieu aussi en mode jeu verrouillé' },
    godKey: { type: 'string', default: 'F2', label: 'Touche mode dieu' },
  },

  setup(ctx, settings) {
    const doc = ctx.overlay.ownerDocument;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
    const godBtn = el(doc, 'button', { type: 'button', class: 'm25d-godbtn', hidden: true, 'aria-label': 'Mode dieu' }, '✨');
    const god = el(doc, 'div', { class: 'm25d-god', hidden: true });
    ctx.overlay.append(godBtn, god);
    C = { ctx, settings, doc, sheet, godBtn, god, project: emptyProject(), editing: null, godOpen: false, invincible: false, note: '', rt: null, panel: null };
    godBtn.addEventListener('click', () => (C.godOpen ? closeGod() : openGod()));

    ctx.engine.services.set('creator', {
      get project() { return structuredClone(C.project); },
      setProject: (p) => { save(p); if (C.panel) renderTab(C.panel); return counts(); },
      addMonster: (d) => { const n = normalizeMonster(d); save({ ...C.project, monsters: [...C.project.monsters.filter((x) => x.id !== n.id), n] }); return n.id; },
      addNpc: (d) => { const n = normalizeNpc(d); save({ ...C.project, npcs: [...C.project.npcs.filter((x) => x.id !== n.id), n] }); return n.id; },
      addItem: (d) => { const n = normalizeItem(d); save({ ...C.project, items: [...C.project.items.filter((x) => x.id !== n.id), n] }); return n.id; },
      addRule: (d) => { const n = normalizeRule(d); save({ ...C.project, rules: [...C.project.rules.filter((x) => x.id !== n.id), n] }); if (ctx.engine.mode === 'play') armRules(); return n.id; },
      placeMonster: (id, at) => placeMonster(id, at), placeNpc: (id, at) => placeNpc(id, at), spawn: (id, at) => spawnAny(id, at),
      useItem: (id) => useItem(id),
      get invincible() { return !!(C && C.invincible); },
      set invincible(v) { if (C) { C.invincible = !!v; paintGodButton(); } },
      openGod: () => openGod(), closeGod: () => closeGod(),
      get godOpen() { return !!(C && C.godOpen); },
      ruleText: (r) => ruleText(r),
      slug,
    });

    // Libellés et utilisation des objets créés (rubrique du Sac).
    const inv = svc('inventory');
    if (inv && inv.addLabeler) C.offLabel = inv.addLabeler((k) => { const it = C && C.project.items.find((x) => x.id === k); return it ? it.name.toLowerCase() : null; });
    const mountSection = () => {
      const sv = svc('survival');
      if (!sv || C.offSection) return;
      C.offSection = sv.addSection({
        id: 'creator-items', label: 'Mes objets',
        render: (d, refresh, note) => {
          const i = svc('inventory');
          const own = C.project.items.filter((it) => it.kind !== 'materiau' && i && i.count(it.id) > 0);
          if (!own.length) return null;
          return el(d, 'div', { class: 'list' }, own.map((it) => el(d, 'button', { type: 'button', 'aria-label': `Utiliser ${it.name}`, on: { click: () => { const r = useItem(it.id); note(r.ok ? `${it.name} : utilisé !` : r.reason); } } },
            `${it.name} ×${i.count(it.id)}`, el(d, 'small', { text: [it.food ? `+${it.food} satiété` : '', it.heal ? `+${it.heal / 2} ♥` : '', it.mana ? `+${it.mana} mana` : ''].filter(Boolean).join(' · ') }))));
        },
      });
    };
    mountSection();

    // Éléments des monstres créés : immunité, faiblesse.
    ctx.on('rpg:before-hit', (ev) => {
      if (!ev.element || !ev.entity.hasTag('creation')) return;
      const brain = ev.entity.components.find((c) => c.type === 'Brain');
      const el2 = brain && brain.props.element;
      if (!el2) return;
      ev.damage *= elementMultiplier(ev.element, weakTo(el2), el2);
    });
    ctx.on('rpg:before-damage', (ev) => { if (C && C.invincible) ev.cancel = true; });
    ctx.on('engine:update', ({ dt, mode }) => {
      if (mode !== 'play') return;
      const k = C.settings.godKey;
      if (ctx.input.wasPressed(k)) { ctx.input.consume(k); C.godOpen ? closeGod() : openGod(); }
      updateRules(dt);
    });
    ctx.on('engine:mode', ({ mode }) => {
      mountSection();
      if (C.godOpen) { C.godOpen = false; god.hidden = true; }
      C.invincible = false;
      if (mode === 'play') armRules(); else disarmRules();
      paintGodButton();
    });
    ctx.on('kiosk:enter', paintGodButton);
    ctx.on('kiosk:exit', paintGodButton);
    ctx.on('scene:serialize', ({ ext }) => { ext.creator = structuredClone(C.project); });
    ctx.on('scene:deserialize', ({ ext }) => {
      C.project = ext && ext.creator ? normalizeProject(ext.creator) : emptyProject();
      syncItems();
      if (C.panel) renderTab(C.panel);
      if (ctx.engine.mode === 'play') armRules();
    });
    ctx.on('game:save', ({ state }) => { if (C.rt) state.creator = { fired: [...C.rt.fired], kills: Object.fromEntries(C.rt.kills) }; });
    ctx.on('game:load', ({ state }) => {
      armRules();
      const s = state && state.creator;
      if (s && C.rt) {
        for (const id of s.fired || []) C.rt.fired.add(String(id));
        for (const [k, n] of Object.entries(s.kills || {})) C.rt.kills.set(k, n | 0);
        C.rt.startIn = 0;                              // une partie reprise ne rejoue pas les règles de lancement
      }
    });
    const mount = () => ctx.engine.ui && ctx.engine.ui.addTab({ id: 'creator', label: 'Créateur', render: renderTab });
    if (ctx.engine.ui) mount(); else ctx.on('editor:ready', mount);
    syncItems();
  },

  onSettingsChange(settings) { if (C) { C.settings = settings; paintGodButton(); } },

  teardown(ctx) {
    if (!C) return;
    disarmRules();
    if (C.offLabel) C.offLabel();
    if (C.offSection) C.offSection();
    const nar = svc('inventory');
    if (nar && nar.setExtraRecipes) nar.setExtraRecipes('creator', '');
    if (ctx.engine.ui) ctx.engine.ui.removeTab('creator');
    C.godBtn.remove(); C.god.remove();
    C.doc.adoptedStyleSheets = C.doc.adoptedStyleSheets.filter((s) => s !== C.sheet);
    ctx.engine.services.delete('creator');
    C = null;
  },

  nodes: [brainNode(), npcRoleNode()],
};
