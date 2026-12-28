// plugins/survival.js — Survie et bases.
//
// Satiété (0–100) : elle baisse avec le temps, plus vite en marchant ou en nageant, deux fois moins près d'un feu.
// Rassasié (≥ 75) : un demi-cœur rendu toutes les 12 s. Affamé (0) : un demi-cœur perdu toutes les 15 s.
// Nourriture : baies (buissons, X), champignons (grottes, sous-bois), gelée, provisions ; cuisinée au feu de camp :
// brochette, ragoût (rendent aussi de la vie).
// Bases : coffre (garde les objets), lit (dormir : vie pleine et point de retour), feu de camp (cuisine, chaleur).
// Ils se fabriquent à l'atelier puis se posent depuis le Sac (I) ; U près d'une pièce pour s'en servir.
// D'autres plugins ajoutent des rubriques au Sac (service survival.addSection) : accessoires, sorts…

import {
  FOODS, FOOD_IDS, COOKING, HUNGER, PLACEABLES, PLACEABLE_IDS, stepHunger, eat, canCook,
} from '../src/arcana.js';

let S = null;
const NEAR = 2.2;
const FIRE_RADIUS = 3;

function svc(name) { return S.ctx.engine.services.get(name); }
function inv() { return svc('inventory'); }
function banner(text, s = 2.5) { const i = inv(); if (i && i.banner) i.banner(text, s); }
function player() { return S.ctx.engine.findByTag('player'); }
const flat = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);

/** Un panneau modal reste-t-il ouvert ailleurs ? (pour ne relancer le jeu qu'une fois tout fermé) */
function otherModalOpen() {
  const sv = svc('save'), av = svc('avatar'), vi = svc('village');
  return !!((sv && sv.isOpen) || (av && av.open) || (vi && vi.open));
}

/* --------------------------------------------------------------- Pièces de base */
function pieceRec(e) {
  for (const inst of e.runtime.instances) if (inst && inst.type === 'BasePiece' && inst.impl && inst.impl.rec) return inst.impl.rec;
  return null;
}
function nearestPiece(pl) {
  let best = null, bd = NEAR;
  for (const e of S.ctx.engine.findAllByTag('placeable')) {
    const d = flat(e.position, pl.position);
    if (d < bd && Math.abs(e.position[1] - pl.position[1]) < 1.6) { bd = d; best = e; }
  }
  return best;
}
function nearFire(pos) {
  const { engine } = S.ctx;
  for (const tag of ['campfire', 'feu']) for (const e of engine.findAllByTag(tag)) {
    if (e.visible !== false && flat(e.position, pos) < FIRE_RADIUS && Math.abs(e.position[1] - pos[1]) < 2) return e;
  }
  return null;
}

function basePieceNode() {
  return {
    type: 'BasePiece',
    label: 'Pièce de base (coffre, lit, feu)',
    schema: { kind: { type: 'enum', default: 'coffre', options: PLACEABLE_IDS } },
    create(entity, props) {
      const rec = { entity, props, contents: {} };
      return {
        rec,
        onPropsChanged(p) { props = p; rec.props = p; },
        saveState() { return props.kind === 'coffre' ? { contents: { ...rec.contents } } : undefined; },
        loadState(st) {
          rec.contents = {};
          if (st && st.contents) for (const [k, n] of Object.entries(st.contents)) if ((n | 0) > 0) rec.contents[k] = n | 0;
        },
      };
    },
  };
}

function place(kind) {
  const { engine, camera, signals } = S.ctx;
  const P = PLACEABLES[kind];
  const pl = player();
  const i = inv();
  if (!P || !pl || !i) return { ok: false, reason: 'Impossible ici.' };
  if (i.count(kind) <= 0) return { ok: false, reason: `Il te faut un ${P.label.toLowerCase()} (atelier).` };
  const r = camera.rightXZ;
  const dir = pl.sprite && pl.sprite.flipX ? -1 : 1;
  const x = pl.position[0] + r[0] * dir * 1.4, z = pl.position[2] + r[2] * dir * 1.4;
  const water = svc('water'), ter = svc('terrain');
  if (water && water.levelAt(x, z) !== null) return { ok: false, reason: 'Pas dans l’eau !' };
  for (const e of engine.findAllByTag('placeable')) if (flat(e.position, [x, 0, z]) < 1) return { ok: false, reason: 'Il y a déjà quelque chose ici.' };
  const y = ter && ter.exists ? (ter.heightAt(x, z, pl.position[1] + 0.5) ?? pl.position[1]) : pl.position[1];
  i.add(kind, -1);
  const tags = ['placeable', `base-${kind}`];
  if (kind === 'feu') tags.push('campfire');
  const e = engine.createEntity({
    kind: 'actor', name: kind, position: [x, y, z], tags,
    sprite: { anim: P.anim, size: [P.size, P.size], shadow: kind !== 'feu' },
    components: [{ type: 'BasePiece', props: { kind } }],
  });
  const fx = svc('fx');
  if (fx) fx.burst([x, y + 0.4, z], { count: 8, tile: 5, speed: 2.5, life: 0.5, size: 0.12 });
  signals.emit('survival:placed', { kind, entity: e });
  return { ok: true, entity: e };
}

function pickUp(e) {
  const rec = pieceRec(e);
  if (!rec) return { ok: false, reason: 'Rien à ramasser.' };
  if (rec.props.kind === 'coffre' && Object.values(rec.contents).some((n) => n > 0)) return { ok: false, reason: 'Vide d’abord le coffre.' };
  const i = inv();
  if (i) i.add(rec.props.kind, 1);
  S.ctx.engine.removeEntity(e);
  S.ctx.signals.emit('survival:picked', { kind: rec.props.kind });
  return { ok: true };
}

function sleep(e) {
  const { engine, signals } = S.ctx;
  const skills = svc('skills');
  if (skills && skills.dead) return { ok: false, reason: 'Pas maintenant.' };
  for (const c of engine.findAllByTag('enemy')) {
    if (c.hasTag('villager') || c.runtime.calmUntil > engine.time) continue;
    if (flat(c.position, e.position) < 8) return { ok: false, reason: 'Impossible de dormir : une créature rôde tout près.' };
  }
  engine.spawn.set([e.position[0], e.position[1] + 0.1, e.position[2]]);
  if (skills) skills.heal(99);
  S.food = Math.max(0, S.food - 10);
  S.fade = 1.2;
  signals.emit('survival:slept', { entity: e });
  return { ok: true };
}

/* --------------------------------------------------------------- Manger, cuisiner */
function eatFood(food) {
  const i = inv();
  const F = FOODS[food];
  if (!F || !i || i.count(food) <= 0) return { ok: false, reason: 'Tu n’en as pas.' };
  if (S.food >= HUNGER.max - 2 && !F.heal) return { ok: false, reason: 'Tu n’as plus faim.' };
  i.add(food, -1);
  S.food = eat(S.food, food);
  if (F.heal) { const sk = svc('skills'); if (sk) sk.heal(F.heal); }
  S.ctx.signals.emit('survival:ate', { food, value: S.food });
  return { ok: true };
}

function cook(id) {
  const pl = player();
  const recipe = COOKING.find((c) => c.id === id);
  const i = inv();
  if (!recipe || !pl || !i) return { ok: false, reason: 'Recette inconnue.' };
  if (!nearFire(pl.position)) return { ok: false, reason: 'Il faut un feu de camp tout près.' };
  if (!canCook(recipe, (k) => i.count(k))) return { ok: false, reason: 'Ingrédients insuffisants.' };
  for (const [k, n] of Object.entries(recipe.cost)) i.add(k, -n);
  i.add(recipe.result, 1);
  S.ctx.signals.emit('survival:cooked', { recipe: id });
  return { ok: true };
}

/* --------------------------------------------------------------- Panneau Sac / pièce */
const CSS = `
.m25d-bag{position:absolute;inset:0;display:grid;place-items:center;background:rgba(6,6,10,.6);pointer-events:auto;z-index:8;
  font:12px/1.35 "IBM Plex Mono",ui-monospace,Consolas,monospace;color:#e8e2cc;touch-action:manipulation}
.m25d-bag[hidden]{display:none}
.m25d-bag .card{background:#0e0e14;border:1px solid #c8a84b;padding:12px;width:min(680px,calc(100% - 20px));max-height:calc(100% - 20px);overflow:auto;-webkit-overflow-scrolling:touch}
.m25d-bag header{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px}
.m25d-bag h2{margin:0;font-size:15px;color:#c8a84b}
.m25d-bag h3{margin:10px 0 4px;font-size:11px;font-weight:400;color:#c8a84b;letter-spacing:.14em;text-transform:uppercase}
.m25d-bag .list{display:flex;flex-wrap:wrap;gap:6px}
.m25d-bag button{font:inherit;color:#e8e2cc;background:#1a1a24;border:1px solid #3a3a4a;min-height:40px;min-width:40px;padding:2px 10px;cursor:pointer;touch-action:manipulation;text-align:left}
.m25d-bag button:hover:not(:disabled){border-color:#c8a84b}
.m25d-bag button:disabled{opacity:.38;cursor:default}
.m25d-bag button.on{background:#c8a84b;color:#0a0a0e;border-color:#c8a84b}
.m25d-bag button small{display:block;color:#b8b2a2;font-size:10.5px}
.m25d-bag button.on small{color:#2a2410}
.m25d-bag .note{color:#b8b2a2;margin:6px 0}
.m25d-bag .cols{display:grid;grid-template-columns:1fr 1fr;gap:10px}
@media (max-width:560px){.m25d-bag .cols{grid-template-columns:1fr}}
.m25d-surv{position:absolute;left:10px;top:96px;display:flex;align-items:center;gap:6px;background:rgba(10,10,14,.9);border:1px solid #c8a84b;
  padding:2px 6px;font:11px/1.2 "IBM Plex Mono",ui-monospace,monospace;color:#e8e2cc;pointer-events:auto;cursor:pointer;touch-action:manipulation}
.m25d-surv[hidden]{display:none}
.m25d-surv i{display:block;width:70px;height:7px;background:#2a2a34;position:relative}
.m25d-surv i>u{position:absolute;left:0;top:0;bottom:0;background:#e0a03a;text-decoration:none}
.m25d-surv i>u.low{background:#e04f5f}
.m25d-surv.starving{border-color:#e04f5f}
.m25d-surv .warm{color:#ffb050}
.m25d-fade{position:absolute;inset:0;background:#000;pointer-events:none;opacity:0;z-index:7}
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
  el(doc, 'button', { type: 'button', disabled: !!opts.disabled, class: opts.on ? 'on' : '', 'aria-label': opts.aria || null, on: { click: onClick } },
    label, sub ? el(doc, 'small', {}, sub) : null);

function renderPanel() {
  if (!S || !S.open) return;
  const doc = S.doc;
  const i = inv();
  const count = (k) => (i ? i.count(k) : 0);
  const pl = player();
  const flash = (r, ok) => { S.note = r && r.reason ? r.reason : ok; renderPanel(); };
  const kids = [];
  let title = '🎒 Sac';
  if (S.mode === 'piece' && S.piece && S.ctx.engine.byId.has(S.piece.id)) {
    const rec = pieceRec(S.piece);
    const kind = rec ? rec.props.kind : 'coffre';
    const P = PLACEABLES[kind];
    title = `${P.icon} ${P.label}`;
    kids.push(el(doc, 'p', { class: 'note' }, P.text));
    if (kind === 'coffre' && rec) {
      const mine = i ? Object.entries(i.all()).filter(([k, n]) => n > 0 && !PLACEABLES[k]) : [];
      const stored = Object.entries(rec.contents).filter(([, n]) => n > 0);
      kids.push(el(doc, 'div', { class: 'cols' },
        el(doc, 'div', {}, el(doc, 'h3', {}, 'Sur toi (toucher : ranger)'),
          el(doc, 'div', { class: 'list' }, mine.length ? mine.map(([k, n]) => btn(doc, `${n} ${i.labelOf ? i.labelOf(k) : k}`, null, () => { i.add(k, -n); rec.contents[k] = (rec.contents[k] || 0) + n; S.ctx.signals.emit('survival:stored', { item: k, qty: n }); renderPanel(); }, { aria: `Ranger ${k}` })) : el(doc, 'span', { class: 'note' }, 'rien'))),
        el(doc, 'div', {}, el(doc, 'h3', {}, 'Dans le coffre (toucher : prendre)'),
          el(doc, 'div', { class: 'list' }, stored.length ? stored.map(([k, n]) => btn(doc, `${n} ${i && i.labelOf ? i.labelOf(k) : k}`, null, () => { if (i) i.add(k, n); delete rec.contents[k]; S.ctx.signals.emit('survival:taken', { item: k, qty: n }); renderPanel(); }, { aria: `Prendre ${k}` })) : el(doc, 'span', { class: 'note' }, 'vide')))));
      kids.push(el(doc, 'div', { class: 'list' },
        btn(doc, '⬇ Tout ranger', null, () => { for (const [k, n] of mine) { i.add(k, -n); rec.contents[k] = (rec.contents[k] || 0) + n; } S.ctx.signals.emit('survival:stored', { item: '*', qty: mine.length }); renderPanel(); }, { disabled: !mine.length }),
        btn(doc, '⬆ Tout prendre', null, () => { for (const [k, n] of stored) i.add(k, n); rec.contents = {}; renderPanel(); }, { disabled: !stored.length })));
    }
    if (kind === 'lit') kids.push(el(doc, 'div', { class: 'list' }, btn(doc, '💤 Dormir', 'vie pleine, point de retour ici', () => { const r = sleep(S.piece); if (r.ok) closePanel(); else flash(r); })));
    if (kind === 'feu') kids.push(...cookingSection(doc, count, flash));
    kids.push(el(doc, 'div', { class: 'list' }, btn(doc, '✋ Ramasser', 'le remettre dans le sac', () => { const r = pickUp(S.piece); if (r.ok) closePanel(); else flash(r); })));
  } else {
    S.mode = 'sac';
    const foods = FOOD_IDS.filter((f) => count(f) > 0);
    kids.push(el(doc, 'h3', {}, `Manger — satiété ${Math.round(S.food)} / 100`));
    kids.push(el(doc, 'div', { class: 'list' }, foods.length
      ? foods.map((f) => btn(doc, `${FOODS[f].icon} ${FOODS[f].label} ×${count(f)}`, `+${FOODS[f].food}${FOODS[f].heal ? ` · +${FOODS[f].heal / 2} ♥` : ''}`, () => flash(eatFood(f), `Miam ! Satiété ${Math.round(S.food)}.`), { aria: `Manger ${FOODS[f].label}` }))
      : el(doc, 'span', { class: 'note' }, 'Rien à manger : cueille des baies sur les buissons (X), cherche des champignons.')));
    if (pl && nearFire(pl.position)) kids.push(...cookingSection(doc, count, flash));
    const pieces = PLACEABLE_IDS.filter((k) => count(k) > 0);
    kids.push(el(doc, 'h3', {}, 'Poser (devant toi)'));
    kids.push(el(doc, 'div', { class: 'list' }, pieces.length
      ? pieces.map((k) => btn(doc, `${PLACEABLES[k].icon} ${PLACEABLES[k].label} ×${count(k)}`, PLACEABLES[k].text, () => { const r = place(k); if (r.ok) closePanel(); else flash(r); }, { aria: `Poser ${PLACEABLES[k].label}` }))
      : el(doc, 'span', { class: 'note' }, 'Fabrique à l’atelier (C) un coffre, un lit ou un feu de camp.')));
    for (const sec of S.sections) {
      try {
        const body = sec.render(doc, () => renderPanel(), (text) => { S.note = text; renderPanel(); });
        if (body) kids.push(el(doc, 'h3', {}, sec.label), body);
      } catch (err) { S.ctx.log(`[survival] rubrique ${sec.id} : ${err.message}`); }
    }
  }
  S.root.replaceChildren(el(doc, 'div', { class: 'card', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    el(doc, 'header', {}, el(doc, 'h2', {}, title), btn(doc, '✕', null, () => closePanel(), { aria: 'Fermer' })),
    S.note ? el(doc, 'div', { class: 'note' }, S.note) : null,
    ...kids));
}

function cookingSection(doc, count, flash) {
  return [el(doc, 'h3', {}, 'Cuisiner au feu'), el(doc, 'div', { class: 'list' }, COOKING.map((c) => btn(doc,
    `${FOODS[c.result].icon} ${c.label}`, Object.entries(c.cost).map(([k, n]) => `${FOODS[k] ? FOODS[k].label.toLowerCase() : k} ×${n}`).join(' + '),
    () => flash(cook(c.id), `${c.label} prêt${c.id === 'ragout' ? '' : 'e'} !`), { disabled: !canCook(c, count), aria: `Cuisiner ${c.label}` })))];
}

function openPanel(mode = 'sac', piece = null) {
  const { engine, signals } = S.ctx;
  if (engine.mode !== 'play' || otherModalOpen()) return;
  S.open = true; S.mode = mode; S.piece = piece; S.note = '';
  S.root.hidden = false;
  engine.paused = true;
  renderPanel();
  signals.emit('survival:panel', { open: true, mode });
}
function closePanel() {
  if (!S.open) return;
  S.open = false;
  S.root.hidden = true;
  if (!otherModalOpen()) S.ctx.engine.paused = false;
  S.ctx.signals.emit('survival:panel', { open: false });
}

function renderHud() {
  const show = S.ctx.engine.mode === 'play' && S.settings.enabled;
  S.hud.hidden = !show;
  if (!show) return;
  const v = Math.round(S.food);
  S.bar.style.width = `${v}%`;
  S.bar.className = v < 20 ? 'low' : '';
  S.hud.classList.toggle('starving', v <= 0);
  S.warm.textContent = S.warmNow ? '🔥' : '';
  S.hud.title = `Satiété ${v} / 100`;
}

/* --------------------------------------------------------------- Boucle */
function update(dt) {
  const { engine, input, signals } = S.ctx;
  const pl = player();
  if (!pl) return;
  if (input.wasPressed(S.settings.bagKey)) { input.consume(S.settings.bagKey); openPanel('sac'); return; }
  const piece = nearestPiece(pl);
  if (!!piece !== S.canUse) { S.canUse = !!piece; signals.emit('survival:use-target', { available: S.canUse, kind: piece ? pieceRec(piece)?.props.kind : null }); }
  if (piece && input.wasPressed(S.settings.useKey)) { input.consume(S.settings.useKey); openPanel('piece', piece); return; }
  if (S.fade > 0) { S.fade = Math.max(0, S.fade - dt); S.fadeEl.style.opacity = String(Math.min(1, S.fade) * 0.85); }
  if (!S.settings.enabled) return;
  const skills = svc('skills');
  if (skills && skills.dead) { S.starveT = 0; return; }
  const b = pl.body;
  const moving = b && Math.hypot(b.velocity[0], b.velocity[2]) > 0.6;
  const activity = pl.runtime.moveState === 'swim' ? 'swim' : moving ? 'move' : 'idle';
  const fire = nearFire(pl.position);
  S.warmNow = !!fire;
  S.food = stepHunger(S.food, dt * S.settings.rate * (fire ? 0.5 : 1), activity);
  if (S.food <= 0) {
    if ((S.starveT += dt) >= HUNGER.starveEvery) {
      S.starveT = 0;
      banner('Tu as faim ! Mange quelque chose (Sac : I).', 2.5);
      if (skills) skills.damagePlayer(1, null, 'hit');
      signals.emit('survival:starving', {});
    }
  } else S.starveT = 0;
  const regenEvery = fire ? HUNGER.regenEvery * 0.6 : HUNGER.regenEvery;
  if (S.food >= HUNGER.wellFed && skills && skills.hp < skills.maxHp) {
    if ((S.regenT += dt) >= regenEvery) { S.regenT = 0; skills.heal(1); }
  } else S.regenT = 0;
  if (S.food < 25 && !S.warned) { S.warned = true; banner('Ton ventre gargouille… pense à manger.', 2.5); }
  if (S.food > 40) S.warned = false;
  if ((S.hudT -= dt) <= 0) { S.hudT = 0.25; renderHud(); }
}

/* --------------------------------------------------------------- Plugin */
export default {
  id: 'survival',
  name: 'Survie et bases',
  version: '1.0.0',
  settings: {
    enabled: { type: 'bool', default: true, label: 'Faim activée' },
    rate: { type: 'number', default: 1, min: 0, max: 4, step: 0.1, label: 'Vitesse de la faim (×)' },
    bagKey: { type: 'string', default: 'KeyI', label: 'Touche Sac' },
    useKey: { type: 'string', default: 'KeyU', label: 'Touche Utiliser (coffre, lit, feu)' },
  },

  setup(ctx, settings) {
    const doc = ctx.overlay.ownerDocument;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
    const root = el(doc, 'div', { class: 'm25d-bag', hidden: true });
    const bar = el(doc, 'u');
    const warm = el(doc, 'span', { class: 'warm' });
    const hud = el(doc, 'div', { class: 'm25d-surv', hidden: true, role: 'button', 'aria-label': 'Ouvrir le sac' }, '🍖', el(doc, 'i', {}, bar), warm);
    const fadeEl = el(doc, 'div', { class: 'm25d-fade' });
    ctx.overlay.append(fadeEl, hud, root);
    S = { ctx, settings, doc, sheet, root, hud, bar, warm, fadeEl, food: HUNGER.max, starveT: 0, regenT: 0, hudT: 0, fade: 0, open: false, mode: 'sac', piece: null, note: '', sections: [], canUse: false, warmNow: false, warned: false };
    hud.addEventListener('click', () => openPanel('sac'));

    ctx.engine.services.set('survival', {
      get food() { return S ? S.food : 0; },
      set food(v) { if (S) { S.food = Math.max(0, Math.min(HUNGER.max, Number(v) || 0)); renderHud(); } },
      get open() { return !!(S && S.open); },
      get canUse() { return !!(S && S.canUse); },
      eat: (food) => eatFood(food),
      cook: (id) => cook(id),
      place: (kind) => { const r = place(kind); return { ok: r.ok, reason: r.reason || null, id: r.entity ? r.entity.id : null }; },
      pickUp: (entity) => pickUp(entity),
      sleep: (entity) => sleep(entity),
      use: () => { const pl = player(); const p = pl && nearestPiece(pl); if (p) openPanel('piece', p); return !!p; },
      chest: (entity) => { const r = pieceRec(entity); return r ? { ...r.contents } : null; },
      nearFire: () => { const pl = player(); return !!(pl && nearFire(pl.position)); },
      openPanel: () => openPanel('sac'), closePanel: () => closePanel(),
      toggle: () => (S.open ? closePanel() : openPanel('sac')),
      refresh: () => renderPanel(),
      /** Ajoute une rubrique au Sac : { id, label, render(doc, refresh, note) → Element|null }. Retourne une fonction de retrait. */
      addSection: (sec) => {
        if (!sec || typeof sec.render !== 'function') return () => {};
        S.sections = S.sections.filter((s) => s.id !== sec.id).concat([sec]);
        return () => { if (S) S.sections = S.sections.filter((s) => s !== sec); };
      },
    });

    // Libellés lisibles dans l'inventaire.
    const i = inv();
    if (i && i.addLabeler) S.offLabel = i.addLabeler((k) => (FOODS[k] ? FOODS[k].label.toLowerCase() : PLACEABLES[k] ? PLACEABLES[k].label.toLowerCase() : null));

    ctx.on('engine:update', ({ dt, mode }) => { if (mode === 'play') update(dt); });
    ctx.on('engine:mode', ({ mode }) => {
      if (S.open) { S.open = false; root.hidden = true; }
      S.food = HUNGER.max; S.starveT = 0; S.regenT = 0; S.fade = 0; S.fadeEl.style.opacity = '0'; S.canUse = false;
      if (mode === 'play') ctx.signals.emit('survival:use-target', { available: false, kind: null });
      renderHud();
    });
    ctx.on('rpg:revive', () => { S.food = Math.max(S.food, 60); });
    ctx.on('game:save', ({ state }) => { state.survival = { food: Math.round(S.food * 10) / 10 }; });
    ctx.on('game:load', ({ state }) => {
      const f = state && state.survival && Number(state.survival.food);
      S.food = Number.isFinite(f) ? Math.max(0, Math.min(HUNGER.max, f)) : HUNGER.max;
      renderHud();
    });
  },

  onSettingsChange(settings) { if (S) { S.settings = settings; renderHud(); } },

  teardown(ctx) {
    if (!S) return;
    if (S.offLabel) S.offLabel();
    S.root.remove(); S.hud.remove(); S.fadeEl.remove();
    S.doc.adoptedStyleSheets = S.doc.adoptedStyleSheets.filter((s) => s !== S.sheet);
    ctx.engine.services.delete('survival');
    S = null;
  },

  nodes: [basePieceNode()],
};
