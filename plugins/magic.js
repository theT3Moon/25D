// plugins/magic.js — Cristaux de pouvoir, magie élémentaire, accessoires et fusion.
//
// Cristaux : feu, glace, foudre, terre ; minés dans les grottes et, plus rarement, en surface (pioche conseillée).
// Runes (atelier, 2 cristaux + 1 gelée) : chaque rune apprend un sort. Y lance le sort choisi, O passe au suivant.
// Mana : 10 points, +1 toutes les 2 s. Boule de feu (brûle), Pic de glace (gèle), Foudre (chaîne), Rempart (mur de pierre).
// Accessoires (anneau : dégâts, amulette : cœurs, bottes : vitesse), rangs 1 à 3, enchantables par un cristal :
// sort du même élément moins cher (−1 mana) et plus fort (+1), rang 2+ : immunité (feu → lave, glace → gel).
// Fusion (Sac, I) : deux accessoires identiques → rang supérieur ; accessoire + cristal → accessoire enchanté.

import {
  ELEMENTS, ELEMENT_IDS, SPELLS, MANA_MAX, MANA_REGEN, ACCESSORY_TYPES, ACCESSORY_IDS,
  parseAccessory, accessoryLabel, accessoryEffects, fuse, crystalElement, spellCost, knownSpells,
} from '../src/arcana.js';

let M = null;

function svc(name) { return M.ctx.engine.services.get(name); }
function inv() { return svc('inventory'); }
function banner(text, s = 2.5) { const i = inv(); if (i && i.banner) i.banner(text, s); }
function player() { return M.ctx.engine.findByTag('player'); }
const flat = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
const hex = (c) => [parseInt(c.slice(1, 3), 16) / 255, parseInt(c.slice(3, 5), 16) / 255, parseInt(c.slice(5, 7), 16) / 255];

/* --------------------------------------------------------------- Accessoires portés */
function effects() { return accessoryEffects(M.worn); }
function applyEffects() {
  const e = effects();
  const skills = svc('skills'), av = svc('avatar');
  if (skills && skills.setDamageBonus) skills.setDamageBonus(e.damage, 'accessoires');
  if (skills && skills.setBonusHearts) skills.setBonusHearts(e.hearts, 'accessoires');
  if (av && av.setSpeedBonus) av.setSpeedBonus(e.speed, 'accessoires');
  M.effects = e;
  M.ctx.signals.emit('magic:accessories', { worn: { ...M.worn }, effects: e });
}
function equip(item) {
  const a = parseAccessory(item);
  const i = inv();
  if (!a || !i || i.count(item) <= 0) return { ok: false, reason: 'Tu n’as pas cet accessoire.' };
  i.add(item, -1);
  if (M.worn[a.type]) i.add(M.worn[a.type], 1);
  M.worn[a.type] = item;
  applyEffects();
  return { ok: true };
}
function unequip(type) {
  const item = M.worn[type];
  if (!item) return { ok: false, reason: 'Rien à retirer.' };
  const i = inv();
  if (i) i.add(item, 1);
  M.worn[type] = null;
  applyEffects();
  return { ok: true };
}
function doFuse(a, b) {
  const i = inv();
  if (!i) return { ok: false, reason: 'Pas d’inventaire.' };
  const r = fuse(a, b);
  if (!r.ok) return r;
  const need = {};
  for (const k of r.consumed) need[k] = (need[k] || 0) + 1;
  for (const [k, n] of Object.entries(need)) if (i.count(k) < n) return { ok: false, reason: `Il manque : ${accessoryLabel(k)}.` };
  for (const [k, n] of Object.entries(need)) i.add(k, -n);
  i.add(r.result, 1);
  const pl = player(), fx = svc('fx');
  if (pl && fx) fx.burst([pl.position[0], pl.position[1] + 1, pl.position[2]], { count: 18, tile: 10, tint: '#f0d070', speed: 3, life: 0.8, size: 0.12 });
  M.ctx.signals.emit('magic:fused', { a, b, result: r.result });
  return { ok: true, result: r.result };
}

/* --------------------------------------------------------------- Sorts */
function known() { const i = inv(); return i ? knownSpells((k) => i.count(k)) : []; }
function current() {
  const k = known();
  if (!k.length) return null;
  if (!k.includes(M.sel)) M.sel = k[0];
  return SPELLS[M.sel];
}
function nextSpell() {
  const k = known();
  if (!k.length) { banner('Aucun sort : fabrique une rune à l’atelier (2 cristaux + 1 gelée).'); return null; }
  M.sel = k[(k.indexOf(M.sel) + 1) % k.length];
  banner(`Sort : ${SPELLS[M.sel].label} (${ELEMENTS[M.sel].icon})`, 1.5);
  M.ctx.signals.emit('magic:selected', { spell: M.sel });
  renderHud();
  return M.sel;
}
function facing(pl) {
  const r = M.ctx.camera.rightXZ;
  const s = pl.sprite && pl.sprite.flipX ? -1 : 1;
  return [r[0] * s, r[2] * s];
}
function power(el) {
  const skills = svc('skills');
  return (skills ? skills.damageBonus || 0 : 0) + ((M.effects.elements || {})[el] || 0);
}

function cast() {
  const { engine, signals } = M.ctx;
  const pl = player();
  const sp = current();
  if (!pl) return { ok: false, reason: 'Pas de joueur.' };
  if (!sp) { banner('Aucun sort : fabrique une rune à l’atelier (2 cristaux + 1 gelée).'); return { ok: false, reason: 'aucun sort' }; }
  const skills = svc('skills');
  if (skills && skills.dead) return { ok: false, reason: 'mort' };
  if (M.cd > 0) return { ok: false, reason: 'recharge' };
  const cost = spellCost(sp, (M.effects.elements || {})[sp.id] || 0);
  if (M.mana < cost) { banner(`Pas assez de mana (${Math.floor(M.mana)} / ${cost}).`, 1.5); signals.emit('magic:fizzle', { spell: sp.id }); return { ok: false, reason: 'mana' }; }
  M.mana -= cost;
  M.cd = 0.45;
  const dmg = sp.damage + power(sp.id);
  const [fx, fz] = facing(pl);
  const origin = [pl.position[0], pl.position[1] + 0.7, pl.position[2]];
  if (sp.kind === 'bolt') {
    const e = engine.createEntity({
      kind: 'actor', name: `sort_${sp.id}`, transient: true, tags: ['spell'],
      position: [origin[0] + fx * 0.6, origin[1] - 0.3, origin[2] + fz * 0.6],
      sprite: { anim: 'orbe', size: [0.7, 0.7], tint: ELEMENTS[sp.id].color, shadow: false },
    });
    M.bolts.push({ e, dir: [fx, fz], speed: sp.speed, left: sp.range, dmg, el: sp.id, from: origin });
  } else if (sp.kind === 'chain') chain(origin, dmg, sp);
  else if (sp.kind === 'wall') wall(pl, [fx, fz], dmg, sp);
  signals.emit('magic:cast', { spell: sp.id, element: sp.id, cost, mana: M.mana });
  renderHud();
  return { ok: true, spell: sp.id };
}

function foes(from, radius, exclude) {
  const out = [];
  for (const e of M.ctx.engine.findAllByTag('enemy')) {
    if (e.hasTag('villager') || exclude.has(e.id) || e.visible === false) continue;
    const d = flat(e.position, from);
    if (d <= radius && Math.abs(e.position[1] - from[1]) < 3) out.push([d, e]);
  }
  return out.sort((a, b) => a[0] - b[0]).map((x) => x[1]);
}

function chain(origin, dmg, sp) {
  const skills = svc('skills');
  const hit = new Set();
  let from = origin;
  const segs = [];
  for (let k = 0; k < sp.jumps; k++) {
    const t = foes(from, k === 0 ? sp.range : 4.5, hit)[0];
    if (!t) break;
    hit.add(t.id);
    const to = [t.position[0], t.position[1] + 0.6, t.position[2]];
    segs.push([from, to]);
    if (skills) skills.hitEntity(t, dmg, origin, { element: 'foudre', source: 'sort' });
    from = to;
  }
  if (!segs.length) segs.push([origin, [origin[0] + (Math.random() - 0.5) * 2, origin[1] + 3, origin[2] + (Math.random() - 0.5) * 2]]);
  M.arcs.push({ segs, t: 0.3 });
}

function wall(pl, dir, dmg, sp) {
  const { engine } = M.ctx;
  const ter = svc('terrain');
  const cx = pl.position[0] + dir[0] * sp.range, cz = pl.position[2] + dir[1] * sp.range;
  const px = -dir[1], pz = dir[0];                            // perpendiculaire au regard
  const blocks = [];
  for (let k = -1; k <= 1; k++) {
    const x = cx + px * k, z = cz + pz * k;
    const y = ter && ter.exists ? (ter.heightAt(x, z, pl.position[1] + 0.5) ?? pl.position[1]) : pl.position[1];
    blocks.push(engine.createEntity({
      kind: 'block', name: 'rempart', transient: true, tags: ['spell-wall'], position: [x, y + 0.75, z],
      size: [1, 1.5, 1], tiles: [3, 3, 3], tint: '#c8a070',
    }));
  }
  const skills = svc('skills');
  if (skills) skills.strikeAll([cx, pl.position[1] + 0.4, cz], 1.8, dmg, pl.position, { element: 'terre', source: 'sort' });
  const fx = svc('fx');
  if (fx) fx.burst([cx, pl.position[1] + 0.6, cz], { count: 14, tile: 3, speed: 3, life: 0.7, size: 0.14 });
  M.walls.push({ blocks, t: sp.duration });
}

function updateBolts(dt) {
  const { engine } = M.ctx;
  const ter = svc('terrain'), skills = svc('skills');
  for (let k = M.bolts.length - 1; k >= 0; k--) {
    const b = M.bolts[k];
    if (!engine.byId.has(b.e.id)) { M.bolts.splice(k, 1); continue; }
    const step = b.speed * dt;
    const p = b.e.position;
    p[0] += b.dir[0] * step; p[2] += b.dir[1] * step;
    b.left -= step;
    const ground = ter && ter.exists ? ter.heightAt(p[0], p[2], p[1] + 0.5) : null;
    const blocked = ground !== null && ground > p[1] + 0.25;
    const hit = !blocked && skills && skills.strike([p[0], p[1] + 0.3, p[2]], 0.75, b.dmg, b.from, { element: b.el, source: 'sort' });
    if (hit || blocked || b.left <= 0) {
      const fx = svc('fx');
      if (fx) fx.burst([p[0], p[1] + 0.3, p[2]], { count: 10, tile: 10, tint: ELEMENTS[b.el].color, speed: 2.5, life: 0.5, size: 0.12 });
      engine.removeEntity(b.e);
      M.bolts.splice(k, 1);
    }
  }
}

/** Effets élémentaires sur toute créature touchée avec un élément (sorts, accessoires, boss…). */
function onHit({ entity, element }) {
  if (!M || !element || !entity) return;
  const t = M.ctx.engine.time;
  if (element === 'glace' && !entity.hasTag('boss')) {
    entity.runtime.frozenUntil = t + SPELLS.glace.freeze;
    if (entity.sprite) entity.sprite.tint = '#9fe8ff';
  }
  if (element === 'feu') {
    const cur = M.burning.find((b) => b.e === entity);
    if (cur) cur.until = t + SPELLS.feu.burn; else M.burning.push({ e: entity, until: t + SPELLS.feu.burn, tick: 1 });
  }
}
function updateBurning(dt) {
  const { engine } = M.ctx;
  const skills = svc('skills'), fx = svc('fx');
  const t = engine.time;
  for (let k = M.burning.length - 1; k >= 0; k--) {
    const b = M.burning[k];
    if (!engine.byId.has(b.e.id) || t > b.until) { M.burning.splice(k, 1); continue; }
    if (fx && Math.random() < dt * 8) fx.burst([b.e.position[0], b.e.position[1] + 0.5, b.e.position[2]], { count: 1, tile: 10, tint: '#ff8a3a', speed: 1.2, life: 0.4, size: 0.1 });
    if ((b.tick -= dt) <= 0) {
      b.tick = 1;
      // Brûlure sans élément : pas de nouvelle brûlure en chaîne, pas de recul.
      if (skills) skills.hitEntity(b.e, 1, b.e.position, { source: 'brulure' });
    }
  }
}

function drawArcs({ overlay }) {
  if (!M) return;
  for (const a of M.arcs) {
    const [r, g, b] = hex(ELEMENTS.foudre.color);
    for (const [p, q] of a.segs) {
      let prev = p;
      for (let s = 1; s <= 5; s++) {
        const u = s / 5;
        const j = s === 5 ? 0 : 0.35;
        const pt = [p[0] + (q[0] - p[0]) * u + (Math.random() - 0.5) * j, p[1] + (q[1] - p[1]) * u + (Math.random() - 0.5) * j, p[2] + (q[2] - p[2]) * u + (Math.random() - 0.5) * j];
        overlay.push(prev[0], prev[1], prev[2], r, g, b, 1, pt[0], pt[1], pt[2], r, g, b, 1);
        prev = pt;
      }
    }
  }
}

/* --------------------------------------------------------------- Interface */
const CSS = `
.m25d-mana{position:absolute;left:150px;top:96px;display:flex;align-items:center;gap:6px;background:rgba(10,10,14,.9);border:1px solid #7ad0f0;
  padding:2px 6px;font:11px/1.2 "IBM Plex Mono",ui-monospace,monospace;color:#e8e2cc;pointer-events:auto;cursor:pointer;touch-action:manipulation}
.m25d-mana[hidden]{display:none}
.m25d-mana i{display:block;width:60px;height:7px;background:#2a2a34;position:relative}
.m25d-mana i>u{position:absolute;left:0;top:0;bottom:0;background:#7ad0f0;text-decoration:none}
.m25d-bag .slots{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
.m25d-bag .slots button{min-height:52px}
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
const btn = (doc, label, sub, onClick, opts = {}) =>
  el(doc, 'button', { type: 'button', disabled: !!opts.disabled, class: opts.on ? 'on' : '', 'aria-label': opts.aria || null, 'aria-pressed': opts.on === undefined ? null : String(!!opts.on), on: { click: onClick } },
    label, sub ? el(doc, 'small', {}, sub) : null);

function renderHud() {
  if (!M) return;
  const show = M.ctx.engine.mode === 'play' && known().length > 0;
  M.hud.hidden = !show;
  if (!show) return;
  M.bar.style.width = `${Math.round((M.mana / MANA_MAX) * 100)}%`;
  const sp = current();
  const text = sp ? `${ELEMENTS[sp.id].icon} ${sp.label}` : '';
  if (M.label.textContent !== text) M.label.textContent = text;
  M.hud.title = `Mana ${Math.floor(M.mana)} / ${MANA_MAX}`;
}

function accessorySection(doc, refresh, note) {
  const i = inv();
  if (!i) return null;
  const all = i.all();
  const owned = Object.keys(all).filter((k) => parseAccessory(k) && all[k] > 0);
  const crystals = Object.keys(all).filter((k) => crystalElement(k) && all[k] > 0);
  const e = effects();
  const slots = el(doc, 'div', { class: 'slots' }, ACCESSORY_IDS.map((t) => {
    const w = M.worn[t];
    return btn(doc, `${ACCESSORY_TYPES[t].icon} ${w ? accessoryLabel(w) : ACCESSORY_TYPES[t].label + ' : vide'}`, w ? 'toucher : retirer' : ACCESSORY_TYPES[t].effect,
      () => { if (w) { unequip(t); refresh(); } }, { disabled: !w, aria: w ? `Retirer ${accessoryLabel(w)}` : null });
  }));
  const sel = M.fuseSel;
  const pick = (k) => {
    const idx = sel.indexOf(k);
    if (idx >= 0) sel.splice(idx, 1);
    else { if (sel.length >= 2) sel.shift(); sel.push(k); }
    refresh();
  };
  const sameTwice = (k) => sel.filter((x) => x === k).length;
  const list = el(doc, 'div', { class: 'list' }, owned.length ? owned.map((k) => btn(doc, `${ACCESSORY_TYPES[parseAccessory(k).type].icon} ${accessoryLabel(k)} ×${all[k]}`, 'porter',
    () => { const r = equip(k); if (!r.ok) note(r.reason); else refresh(); }, { aria: `Porter ${accessoryLabel(k)}` })) : el(doc, 'span', { class: 'note' }, 'Aucun accessoire : anneau, amulette et bottes se fabriquent à l’atelier.'));
  // Fusion : choisir deux éléments (le même accessoire deux fois s'il y en a au moins deux).
  const candidates = [...owned, ...crystals];
  const fuseList = el(doc, 'div', { class: 'list' }, candidates.map((k) => {
    const n = sameTwice(k);
    const max = Math.min(2, all[k] || 0);
    return btn(doc, `${crystalElement(k) ? ELEMENTS[crystalElement(k)].icon : ACCESSORY_TYPES[parseAccessory(k).type].icon} ${accessoryLabel(k).replace(/^cristal_/, 'cristal de ')}${n ? ` ✓${n > 1 ? '×2' : ''}` : ''}`, null,
      () => { if (n && n < max) { sel.push(k); if (sel.length > 2) sel.shift(); refresh(); } else pick(k); }, { on: n > 0, aria: `Choisir ${k} pour la fusion` });
  }));
  const preview = sel.length === 2 ? fuse(sel[0], sel[1]) : null;
  const fuseBtn = btn(doc, '✨ Fusionner', preview ? (preview.ok ? `→ ${accessoryLabel(preview.result)}` : preview.reason) : 'choisis deux objets ci-dessus',
    () => { const r = doFuse(sel[0], sel[1]); M.fuseSel = []; note(r.ok ? `Fusion réussie : ${accessoryLabel(r.result)} !` : r.reason); }, { disabled: !(preview && preview.ok) });
  const fx = [];
  if (e.damage) fx.push(`+${e.damage} dégât${e.damage > 1 ? 's' : ''}`);
  if (e.hearts) fx.push(`+${e.hearts} cœur${e.hearts > 1 ? 's' : ''}`);
  if (e.speed) fx.push(`+${Math.round(e.speed * 100)} % vitesse`);
  for (const c of e.immune) fx.push(c === 'lava' ? 'insensible à la lave' : 'insensible au gel');
  return el(doc, 'div', {}, slots,
    el(doc, 'p', { class: 'note' }, fx.length ? `Effets : ${fx.join(' · ')}` : 'Aucun effet pour l’instant.'),
    list,
    el(doc, 'h3', {}, 'Fusion'),
    el(doc, 'p', { class: 'note' }, 'Deux accessoires identiques → rang supérieur (★★★ au plus). Un accessoire + un cristal → accessoire enchanté : sort de cet élément moins cher et plus fort ; dès ★★, insensible à la lave (feu) ou au gel (glace).'),
    fuseList, el(doc, 'div', { class: 'list' }, fuseBtn));
}

function spellSection(doc, refresh) {
  const k = known();
  const e = effects();
  if (!k.length) return el(doc, 'p', { class: 'note' }, 'Aucun sort. Mine des cristaux de pouvoir (grottes surtout), puis fabrique une rune à l’atelier : 2 cristaux + 1 gelée.');
  return el(doc, 'div', { class: 'list' }, k.map((id) => {
    const sp = SPELLS[id];
    return btn(doc, `${ELEMENTS[id].icon} ${sp.label}`, `${spellCost(sp, (e.elements || {})[id] || 0)} mana · ${sp.text}`,
      () => { M.sel = id; renderHud(); refresh(); }, { on: M.sel === id || (!k.includes(M.sel) && id === k[0]), aria: `Choisir ${sp.label}` });
  }));
}

/* --------------------------------------------------------------- Plugin */
export default {
  id: 'magic',
  name: 'Magie élémentaire, cristaux et accessoires',
  version: '1.0.0',
  settings: {
    castKey: { type: 'string', default: 'KeyY', label: 'Touche lancer un sort' },
    nextKey: { type: 'string', default: 'KeyO', label: 'Touche sort suivant' },
  },

  setup(ctx, settings) {
    const doc = ctx.overlay.ownerDocument;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
    const bar = el(doc, 'u');
    const label = el(doc, 'span');
    const hud = el(doc, 'div', { class: 'm25d-mana', hidden: true, role: 'button', 'aria-label': 'Sort suivant' }, '✦', el(doc, 'i', {}, bar), label);
    ctx.overlay.append(hud);
    M = {
      ctx, settings, doc, sheet, hud, bar, label, mana: MANA_MAX, cd: 0, sel: 'feu',
      worn: { anneau: null, amulette: null, bottes: null }, effects: accessoryEffects({}), fuseSel: [],
      bolts: [], arcs: [], walls: [], burning: [], hudT: 0, known: 0,
    };
    hud.addEventListener('click', () => nextSpell());

    ctx.engine.services.set('magic', {
      get mana() { return M ? M.mana : 0; },
      set mana(v) { if (M) M.mana = Math.max(0, Math.min(MANA_MAX, Number(v) || 0)); },
      get spell() { const s = M && current(); return s ? s.id : null; },
      get known() { return M ? known() : []; },
      get worn() { return M ? { ...M.worn } : {}; },
      get effects() { return M ? { ...M.effects } : null; },
      cast: () => cast(), next: () => nextSpell(),
      select: (id) => { if (SPELLS[id]) { M.sel = id; renderHud(); } },
      equip: (item) => equip(item), unequip: (type) => unequip(type),
      fuse: (a, b) => doFuse(a, b),
    });

    const i = inv();
    if (i && i.addLabeler) M.offLabel = i.addLabeler((k) => {
      const el2 = crystalElement(k);
      if (el2) return `cristal de ${ELEMENTS[el2].label.toLowerCase()}`;
      if (parseAccessory(k)) return accessoryLabel(k).toLowerCase();
      for (const e of ELEMENT_IDS) if (SPELLS[e].rune === k) return `rune ${ELEMENTS[e].icon}`;
      return null;
    });
    const mountSections = () => {
      const sv = svc('survival');
      if (!sv || M.offSections) return;
      const a = sv.addSection({ id: 'magic-spells', label: 'Sorts', render: (d, refresh) => spellSection(d, refresh) });
      const b = sv.addSection({ id: 'magic-accessories', label: 'Accessoires', render: (d, refresh, note) => accessorySection(d, refresh, note) });
      M.offSections = () => { a(); b(); };
    };
    mountSections();
    ctx.on('editor:ready', mountSections);
    ctx.on('engine:mode', mountSections);

    ctx.on('engine:update', ({ dt, mode }) => {
      if (mode !== 'play') return;
      const { input } = ctx;
      M.cd = Math.max(0, M.cd - dt);
      M.mana = Math.min(MANA_MAX, M.mana + MANA_REGEN * dt);
      if (input.wasPressed(M.settings.castKey)) { input.consume(M.settings.castKey); cast(); }
      if (input.wasPressed(M.settings.nextKey)) { input.consume(M.settings.nextKey); nextSpell(); }
      updateBolts(dt);
      updateBurning(dt);
      for (let k = M.arcs.length - 1; k >= 0; k--) if ((M.arcs[k].t -= dt) <= 0) M.arcs.splice(k, 1);
      for (let k = M.walls.length - 1; k >= 0; k--) {
        const w = M.walls[k];
        if ((w.t -= dt) <= 0) { for (const b of w.blocks) ctx.engine.removeEntity(b); M.walls.splice(k, 1); }
      }
      if ((M.hudT -= dt) <= 0) {
        M.hudT = 0.25;
        const n = known().length;
        if (n !== M.known) { M.known = n; ctx.signals.emit('magic:spells', { count: n }); }
        renderHud();
      }
    });
    ctx.on('rpg:hit', onHit);
    ctx.on('render:lines', drawArcs);
    // Accessoires enchantés de rang 2+ : immunité à la lave (feu) ou au gel (glace).
    ctx.on('rpg:before-damage', (ev) => { if (M && M.effects.immune.includes(ev.cause)) ev.cancel = true; });
    ctx.on('engine:mode', ({ mode }) => {
      for (const b of M.bolts) ctx.engine.removeEntity(b.e);
      for (const w of M.walls) for (const b of w.blocks) ctx.engine.removeEntity(b);
      M.bolts.length = 0; M.walls.length = 0; M.arcs.length = 0; M.burning.length = 0; M.fuseSel = [];
      M.mana = MANA_MAX; M.cd = 0; M.known = -1;
      M.worn = { anneau: null, amulette: null, bottes: null };
      if (mode === 'play') applyEffects(); else M.effects = accessoryEffects({});
      renderHud();
    });
    ctx.on('game:save', ({ state }) => { state.magic = { worn: { ...M.worn }, mana: Math.round(M.mana * 10) / 10, sel: M.sel }; });
    ctx.on('game:load', ({ state }) => {
      const s = state && state.magic;
      M.worn = { anneau: null, amulette: null, bottes: null };
      if (s && s.worn) for (const t of ACCESSORY_IDS) { const a = parseAccessory(s.worn[t]); if (a && a.type === t) M.worn[t] = s.worn[t]; }
      M.mana = s && Number.isFinite(+s.mana) ? Math.max(0, Math.min(MANA_MAX, +s.mana)) : MANA_MAX;
      if (s && SPELLS[s.sel]) M.sel = s.sel;
      applyEffects();
      renderHud();
    });
  },

  onSettingsChange(settings) { if (M) M.settings = settings; },

  teardown(ctx) {
    if (!M) return;
    if (M.offLabel) M.offLabel();
    if (M.offSections) M.offSections();
    for (const b of M.bolts) ctx.engine.removeEntity(b.e);
    for (const w of M.walls) for (const b of w.blocks) ctx.engine.removeEntity(b);
    M.hud.remove();
    M.doc.adoptedStyleSheets = M.doc.adoptedStyleSheets.filter((s) => s !== M.sheet);
    ctx.engine.services.delete('magic');
    M = null;
  },
};
