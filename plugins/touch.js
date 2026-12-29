// plugins/touch.js — Contrôles tactiles (tablettes, téléphones) pour le mode Play.
//
// Principe : aucune logique de jeu ici. Le plugin traduit les doigts en entrées standard du moteur :
//   - manche analogique virtuel  → input.setStick(x, y)   (lu par PlayerController via input.moveIntent)
//   - boutons                    → input.virtualDown/Up(code) (mêmes codes que le clavier : Space, KeyX…)
// Tous les plugins existants (dialogue, rpg, narratif, locomotion) fonctionnent donc au doigt sans modification.
//
// Disposition (paysage comme portrait) :
//   moitié gauche de la vue : zone du manche (il apparaît sous le pouce) ;
//   moitié droite : un doigt qui glisse fait orbiter la caméra (géré par l'éditeur), pincer = zoom ;
//   coin bas-droit : Saut, Action (parler, actif seulement près d'un PNJ), Récolter, Attaque ;
//   rangée au-dessus : Partie (sauvegarde), Atelier, Compétences, rotation caméra ±45°, plein cadre (masque le panneau).
// Le bouton Action n'émet sa touche que si un dialogue est disponible : sinon la même touche (E) ferait pivoter la caméra.

const STICK_RADIUS = 56;   // px CSS : course maximale du pouce
const DEADZONE = 0.14;     // fraction du rayon ignorée (tremblement du pouce)

let T = null;

const el = (doc, tag, props = {}, ...kids) => {
  const e = doc.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, String(v));
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) e.append(c);
  return e;
};

const CSS = `
.m25d-touch{position:absolute;inset:0;pointer-events:none;z-index:2;font:12px/1.2 "IBM Plex Mono",ui-monospace,Consolas,monospace;color:#e8e2cc;
  -webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
.m25d-touch[hidden]{display:none}
.m25d-touch .zone{position:absolute;left:0;bottom:0;width:44%;height:72%;pointer-events:auto;touch-action:none}
.m25d-touch .base{position:absolute;width:${STICK_RADIUS * 2}px;height:${STICK_RADIUS * 2}px;margin:-${STICK_RADIUS}px 0 0 -${STICK_RADIUS}px;
  border:2px solid rgba(200,168,75,.55);border-radius:50%;background:rgba(10,10,14,.35);pointer-events:none}
.m25d-touch .base[hidden]{display:none}
.m25d-touch .knob{position:absolute;left:50%;top:50%;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;
  background:rgba(200,168,75,.85);box-shadow:0 0 0 2px #0a0a0e}
.m25d-touch .ghost{position:absolute;left:calc(22% - ${STICK_RADIUS}px);bottom:calc(18% + env(safe-area-inset-bottom,0px));width:${STICK_RADIUS * 2}px;
  height:${STICK_RADIUS * 2}px;border:2px dashed rgba(200,168,75,.3);border-radius:50%;pointer-events:none}
.m25d-touch .pad{position:absolute;right:calc(12px + env(safe-area-inset-right,0px));bottom:calc(12px + env(safe-area-inset-bottom,0px));
  display:grid;grid-template-columns:repeat(3,58px);grid-template-rows:auto 58px 58px 58px;gap:8px;pointer-events:none;justify-items:center;align-items:center}
.m25d-touch .row{grid-column:1/-1;justify-self:end;display:flex;gap:6px;width:max-content}
.m25d-touch button{pointer-events:auto;touch-action:none;font:inherit;color:#e8e2cc;background:rgba(10,10,14,.78);border:2px solid #c8a84b;
  border-radius:50%;width:54px;height:54px;padding:0;display:grid;place-items:center;text-align:center;-webkit-tap-highlight-color:transparent}
.m25d-touch button small{display:block;font-size:9px;color:#b8b2a2;letter-spacing:.04em}
.m25d-touch button b{display:block;font-size:17px;font-weight:400;line-height:1}
.m25d-touch button.big{width:70px;height:70px;background:rgba(200,168,75,.9);color:#0a0a0e;grid-column:3;grid-row:4}
.m25d-touch button.big small{color:#0a0a0e}
.m25d-touch button.sm{width:auto;min-width:44px;height:36px;border-radius:0;border-width:1px;padding:0 8px;font-size:11px}
.m25d-touch button.on{background:#c8a84b;color:#0a0a0e}
.m25d-touch button.on small{color:#0a0a0e}
.m25d-touch button:disabled{opacity:.3}
.m25d-touch button[hidden]{display:none}
.m25d-touch .a-act{grid-column:2;grid-row:4}.m25d-touch .a-harv{grid-column:3;grid-row:3}.m25d-touch .a-atk{grid-column:2;grid-row:3}
.m25d-touch .a-dig{grid-column:1;grid-row:3}.m25d-touch .a-build{grid-column:1;grid-row:4}
.m25d-touch .a-pow{grid-column:3;grid-row:2}.m25d-touch .a-conv{grid-column:2;grid-row:2}
.m25d-touch .a-conv{border-color:#f0b030}
.m25d-touch .a-spell{grid-column:1;grid-row:2;border-color:#7ad0f0}
.m25d-touch .a-thunder{position:absolute;right:calc(100% + 8px);bottom:140px;border-color:#ffe85a;color:#ffe85a}
body.touch-ui .help{display:none}
body.touch-ui .m25d-nar,body.touch-ui .m25d-rpg{z-index:3}
body.touch-ui .m25d-inv{right:auto;left:50%;transform:translateX(-50%);bottom:calc(10px + env(safe-area-inset-bottom,0px))}
body.touch-ui .m25d-inv .k{display:none}
body.touch-ui .m25d-craft{right:auto;left:calc(10px + env(safe-area-inset-left,0px));top:92px;bottom:auto;max-width:min(300px,calc(100% - 230px));max-height:calc(100% - 150px);overflow:auto;-webkit-overflow-scrolling:touch;touch-action:pan-y}
body.touch-ui .m25d-craft button{min-height:40px}
body.touch-ui .m25d-banner{top:calc(52px + env(safe-area-inset-top,0px));font-size:12px}
body.touch-ui .guide-card{max-width:min(300px,46%)}
body.touch-ui .guide-card:not(.open)>div:not(.bar){display:none}
body.touch-ui .guide-card:not(.open) header{margin-bottom:0}
body.touch-ui .m25d-bubble.hint{font-size:0}
body.touch-ui .m25d-bubble.hint::before{content:"Parler";font-size:11px}
body.touch-ui .m25d-bubble .more{font-size:0}
body.touch-ui .m25d-bubble .more::before{content:"▼";font-size:9px}
`;

/* --------------------------------------------------------------- Lecture des réglages des autres plugins */
function keyOf(pluginId, setting, fallback) {
  const rec = T.ctx.registry.plugins.get(pluginId);
  const v = rec && rec.enabled !== false && rec.settings ? rec.settings[setting] : null;
  return typeof v === 'string' && v ? v : fallback;
}

/* --------------------------------------------------------------- Visibilité */
function wanted() {
  const mode = T.settings.mode;
  if (mode === 'jamais') return false;
  if (mode === 'toujours') return true;
  return T.coarse || T.touchSeen;
}

function refresh() {
  if (!T) return;
  const show = T.ctx.engine.mode === 'play' && wanted();
  if (T.root.hidden !== !show) {
    T.root.hidden = !show;
    if (!show) releaseAll();
  }
  T.doc.body.classList.toggle('touch-ui', show);
  T.ghost.hidden = !T.settings.showGhost || T.stick.id !== null;
  paintAction();
}

/* --------------------------------------------------------------- Manche analogique */
function stickStart(ev) {
  if (T.stick.id !== null) return;
  ev.preventDefault();
  T.touchSeen = true;
  const r = T.zone.getBoundingClientRect();
  T.stick.id = ev.pointerId;
  T.stick.ox = ev.clientX;
  T.stick.oy = ev.clientY;
  T.zone.setPointerCapture(ev.pointerId);
  T.base.style.left = `${ev.clientX - r.left}px`;
  T.base.style.top = `${ev.clientY - r.top}px`;
  T.base.hidden = false;
  T.ghost.hidden = true;
  stickMove(ev);
}

function stickMove(ev) {
  if (ev.pointerId !== T.stick.id) return;
  ev.preventDefault();
  let dx = ev.clientX - T.stick.ox;
  let dy = ev.clientY - T.stick.oy;
  const l = Math.hypot(dx, dy);
  if (l > STICK_RADIUS) { dx *= STICK_RADIUS / l; dy *= STICK_RADIUS / l; }
  T.knob.style.transform = `translate(${dx.toFixed(1)}px,${dy.toFixed(1)}px)`;
  // Zone morte puis remise à l'échelle : la vitesse part de 0 au bord de la zone morte (pas de saut d'allure).
  const n = Math.min(1, l / STICK_RADIUS);
  const m = n <= DEADZONE ? 0 : (n - DEADZONE) / (1 - DEADZONE);
  const k = l > 0 ? m / Math.min(l, STICK_RADIUS) : 0;
  T.ctx.input.setStick(dx * k, -dy * k);
}

function stickEnd(ev) {
  if (ev.pointerId !== T.stick.id) return;
  T.stick.id = null;
  if (T.zone.hasPointerCapture(ev.pointerId)) T.zone.releasePointerCapture(ev.pointerId);
  T.knob.style.transform = '';
  T.base.hidden = true;
  T.ghost.hidden = !T.settings.showGhost;
  T.ctx.input.setStick(0, 0);
}

/* --------------------------------------------------------------- Boutons */
/**
 * Bouton maintenu : la touche reste enfoncée tant que le doigt est posé (saut variable, etc.).
 * @param {() => string|null} code touche à émettre, résolue à l'appui (réglages modifiables à chaud)
 */
function holdButton(btn, code) {
  let active = null;
  let pointer = null;
  const up = (ev) => {
    if (ev.pointerId !== pointer) return;
    if (btn.hasPointerCapture(ev.pointerId)) btn.releasePointerCapture(ev.pointerId);
    pointer = null;
    btn.classList.remove('on');
    if (active) { T.ctx.input.virtualUp(active); T.held.delete(active); active = null; }
  };
  btn.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    if (pointer !== null || btn.disabled) return;
    T.touchSeen = true;
    const c = code();
    if (!c) return;
    pointer = ev.pointerId;
    btn.setPointerCapture(ev.pointerId);
    btn.classList.add('on');
    active = c;
    T.held.add(c);
    T.ctx.input.virtualDown(c);
  });
  btn.addEventListener('pointerup', up);
  btn.addEventListener('pointercancel', up);
  btn.addEventListener('contextmenu', (ev) => ev.preventDefault());
}

/** Bouton instantané : action exécutée à l'appui (pas de touche émise). */
function tapButton(btn, fn) {
  btn.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    if (btn.disabled) return;
    T.touchSeen = true;
    fn();
  });
  btn.addEventListener('contextmenu', (ev) => ev.preventDefault());
}

function releaseAll() {
  for (const c of T.held) T.ctx.input.virtualUp(c);
  T.held.clear();
  T.stick.id = null;
  T.ctx.input.setStick(0, 0);
  T.base.hidden = true;
  T.knob.style.transform = '';
  for (const b of T.root.querySelectorAll('button.on')) b.classList.remove('on');
}

function paintAction() {
  // Le même bouton sert à parler (PNJ proche) ou à utiliser une pièce de base (coffre, lit, feu).
  const talk = T.hints.size > 0 || T.talking;
  const available = talk || T.canUse;
  T.btnAct.disabled = !available;
  T.btnAct.setAttribute('aria-disabled', String(!available));
  const label = talk || !T.canUse ? 'Parler' : 'Utiliser';
  const glyph = talk || !T.canUse ? '…' : '✋';
  if (T.btnAct.querySelector('small').textContent !== label) {
    T.btnAct.querySelector('small').textContent = label;
    T.btnAct.querySelector('b').textContent = glyph;
    T.btnAct.setAttribute('aria-label', label);
  }
}

const button = (doc, cls, glyph, label) => el(doc, 'button', { type: 'button', class: cls, 'aria-label': label }, el(doc, 'b', { text: glyph }), el(doc, 'small', { text: label }));
const small = (doc, text, label) => el(doc, 'button', { type: 'button', class: 'sm', 'aria-label': label, text });

/* --------------------------------------------------------------- Plugin */
export default {
  id: 'touch',
  settings: {
    mode: { type: 'enum', default: 'auto', options: ['auto', 'toujours', 'jamais'], label: 'Affichage (auto = écran tactile)' },
    showGhost: { type: 'bool', default: true, label: 'Repère du manche au repos' },
  },
  setup(ctx, settings) {
    const doc = ctx.overlay.ownerDocument;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];

    const knob = el(doc, 'div', { class: 'knob' });
    const base = el(doc, 'div', { class: 'base', hidden: true }, knob);
    const zone = el(doc, 'div', { class: 'zone', 'aria-label': 'Zone du manche de déplacement' }, base);
    const ghost = el(doc, 'div', { class: 'ghost', 'aria-hidden': 'true' });

    const btnJump = button(doc, 'big', '▲', 'Saut');
    const btnAct = button(doc, 'a-act', '…', 'Parler');
    const btnHarv = button(doc, 'a-harv', '⛏', 'Miner');
    const btnAtk = button(doc, 'a-atk', '⚔', 'Attaque');
    const btnDig = button(doc, 'a-dig', '⤓', 'Creuser');
    const btnBuild = button(doc, 'a-build', '▤', 'Bâtir');
    const btnCraft = small(doc, 'Atelier', 'Ouvrir l’atelier');
    const btnSkills = small(doc, 'Compét.', 'Compétences');
    const btnRotL = small(doc, '⟲', 'Pivoter la caméra à gauche');
    const btnRotR = small(doc, '⟳', 'Pivoter la caméra à droite');
    const btnFocus = small(doc, '⤢', 'Plein cadre');
    const btnSave = small(doc, 'Partie', 'Sauvegarder ou charger la partie');
    const btnMecha = small(doc, 'Mécha', 'Monter dans le mécha ou en descendre');
    const btnPeople = small(doc, 'Peuple', 'Ton peuple : tâches, besoins, village');
    const btnPow = button(doc, 'a-pow', '✺', 'Pouvoir');
    const btnConv = button(doc, 'a-conv', '☯', 'Convertir');
    const btnSpell = button(doc, 'a-spell', '✦', 'Sort');
    const btnBag = small(doc, 'Sac', 'Sac : manger, poser, accessoires, sorts');
    const btnNext = small(doc, 'Sort ⇄', 'Sort suivant');
    const btnBlock = small(doc, '🧱 Bloc', 'Poser un bloc (ou démolir, selon le choix du Sac)');
    const btnThunder = button(doc, 'a-thunder', '⚡', 'Éclair');
    const pad = el(doc, 'div', { class: 'pad' },
      el(doc, 'div', { class: 'row' }, btnSave, btnBag, btnPeople, btnMecha, btnCraft, btnSkills, btnNext, btnBlock, btnRotL, btnRotR, btnFocus),
      btnSpell, btnThunder, btnConv, btnPow, btnDig, btnAtk, btnHarv, btnBuild, btnAct, btnJump);
    const root = el(doc, 'div', { class: 'm25d-touch', hidden: true, role: 'group', 'aria-label': 'Commandes tactiles' }, ghost, zone, pad);
    ctx.overlay.append(root);

    const mq = globalThis.matchMedia ? globalThis.matchMedia('(any-pointer: coarse)') : null;
    T = {
      ctx, doc, sheet, settings, root, zone, base, knob, ghost, btnAct,
      stick: { id: null, ox: 0, oy: 0 }, held: new Set(), hints: new Set(), talking: false, dialogueKey: 'KeyE',
      coarse: !!(mq && mq.matches), touchSeen: false, listeners: [],
    };
    const listen = (target, type, fn, opts) => { target.addEventListener(type, fn, opts); T.listeners.push([target, type, fn, opts]); };

    // Manche
    zone.addEventListener('pointerdown', stickStart);
    zone.addEventListener('pointermove', stickMove);
    zone.addEventListener('pointerup', stickEnd);
    zone.addEventListener('pointercancel', stickEnd);

    // Boutons → touches standard (résolues à l'appui : les réglages des plugins restent la source de vérité)
    holdButton(btnJump, () => 'Space');
    holdButton(btnAct, () => (T.hints.size > 0 || T.talking ? T.dialogueKey : T.canUse ? keyOf('survival', 'useKey', 'KeyU') : null));
    holdButton(btnHarv, () => (ctx.registry.plugins.has('rpg') ? keyOf('rpg', 'harvestKey', 'KeyX') : keyOf('narrative', 'mineKey', 'KeyX')));
    holdButton(btnAtk, () => keyOf('rpg', 'attackKey', 'KeyG'));
    holdButton(btnDig, () => keyOf('hero', 'digKey', 'KeyV'));
    holdButton(btnBuild, () => keyOf('hero', 'buildKey', 'KeyB'));
    // Le bouton d'attaque reflète l'objet en main (épée, baguette…).
    const atkGlyph = btnAtk.querySelector('b'), atkLabel = btnAtk.querySelector('small');
    ctx.on('equipment:changed', ({ equipped }) => {
      const magic = equipped === 'baguette';
      atkGlyph.textContent = magic ? '✦' : '⚔';
      atkLabel.textContent = magic ? 'Magie' : 'Attaque';
      btnAtk.setAttribute('aria-label', atkLabel.textContent);
    });
    holdButton(btnCraft, () => keyOf('narrative', 'craftKey', 'KeyC'));
    holdButton(btnBlock, () => keyOf('building', 'placeKey', 'KeyL'));
    // Éclair : visible dès qu'on possède le pouvoir (3 torches à l'atelier).
    holdButton(btnThunder, () => keyOf('thunder', 'key', 'KeyZ'));
    const paintThunder = () => { const t = ctx.engine.services.get('thunder'); btnThunder.hidden = !(t && t.owned); };
    paintThunder();
    ctx.on('inventory:changed', paintThunder);
    ctx.on('engine:mode', paintThunder);
    btnBlock.hidden = !ctx.registry.plugins.has('building');
    holdButton(btnSkills, () => keyOf('rpg', 'skillsKey', 'KeyK'));
    tapButton(btnSave, () => { const sv = ctx.engine.services.get('save'); if (sv) sv.toggle(); });
    btnSave.hidden = !ctx.registry.plugins.has('save');
    // Mécha : bouton visible dès qu'on en possède un ; allumé quand on est dedans.
    holdButton(btnMecha, () => keyOf('mecha', 'key', 'KeyN'));
    const paintMecha = () => {
      const m = ctx.engine.services.get('mecha');
      btnMecha.hidden = !(m && (m.owned || m.active));
      btnMecha.classList.toggle('on', !!(m && m.active));
    };
    paintMecha();
    ctx.on('inventory:changed', paintMecha);
    ctx.on('mecha:enter', paintMecha);
    ctx.on('mecha:exit', paintMecha);
    ctx.on('engine:mode', paintMecha);
    // Peuples : pouvoir de l'avatar (maintenu → touche), rituel de conversion (maintenu, visible près d'une créature), panneau.
    holdButton(btnPow, () => keyOf('avatar', 'abilityKey', 'KeyH'));
    holdButton(btnConv, () => keyOf('village', 'convertKey', 'KeyT'));
    tapButton(btnPeople, () => { const v = ctx.engine.services.get('village'); if (v) v.toggle(); });
    const paintPeople = () => {
      const av = ctx.engine.services.get('avatar'), v = ctx.engine.services.get('village');
      btnPow.hidden = !av;
      btnPeople.hidden = !v;
      btnConv.hidden = !(v && v.canConvert) && !T.convHeld;
      if (av && av.def) { btnPow.querySelector('small').textContent = av.def.ability.label.split(' ')[0]; }
    };
    ctx.on('village:convert-target', paintPeople);
    ctx.on('village:ritual', ({ state }) => { T.convHeld = state === 'start'; paintPeople(); });
    ctx.on('avatar:chosen', paintPeople);
    ctx.on('engine:mode', paintPeople);
    paintPeople();
    // Survie, magie : Sac, Utiliser (bouton d'action), Sort et Sort suivant (visibles dès qu'un sort est connu).
    holdButton(btnSpell, () => keyOf('magic', 'castKey', 'KeyY'));
    holdButton(btnNext, () => keyOf('magic', 'nextKey', 'KeyO'));
    tapButton(btnBag, () => { const sv = ctx.engine.services.get('survival'); if (sv) sv.toggle(); });
    const paintMagic = (n) => {
      const mg = ctx.engine.services.get('magic');
      const count = Number.isFinite(n) ? n : (mg ? mg.known.length : 0);
      btnSpell.hidden = !count; btnNext.hidden = count < 2;
      btnBag.hidden = !ctx.engine.services.get('survival');
    };
    ctx.on('magic:spells', ({ count }) => paintMagic(count));
    ctx.on('engine:mode', () => { T.canUse = false; paintAction(); paintMagic(0); });
    ctx.on('survival:use-target', ({ available }) => { T.canUse = !!available; paintAction(); });
    paintMagic(0);
    tapButton(btnRotL, () => ctx.camera.rotateStep(-1));
    tapButton(btnRotR, () => ctx.camera.rotateStep(1));
    tapButton(btnFocus, () => {
      const app = doc.querySelector('.app');
      if (!app) return;
      app.classList.toggle('game-focus');
      btnFocus.classList.toggle('on', app.classList.contains('game-focus'));
    });

    // Dialogue disponible ? (le bouton Action n'émet sa touche que dans ce cas)
    ctx.on('dialogue:hint', ({ entity, show, key }) => {
      if (!entity) return;
      if (show) { T.hints.add(entity.id); if (key) T.dialogueKey = key; } else T.hints.delete(entity.id);
      paintAction();
    });
    ctx.on('dialogue:say', ({ key }) => { T.talking = true; if (key) T.dialogueKey = key; paintAction(); });
    ctx.on('dialogue:close', () => { T.talking = false; paintAction(); });
    ctx.on('engine:mode', ({ mode }) => {
      T.hints.clear();
      T.talking = false;
      if (mode !== 'play') {
        const app = doc.querySelector('.app');
        if (app) app.classList.remove('game-focus');
        btnFocus.classList.remove('on');
      }
      refresh();
    });

    // Détection : premier contact tactile n'importe où (iPad annonce parfois un pointeur fin avec clavier).
    listen(doc, 'pointerdown', (ev) => { if (ev.pointerType === 'touch' && !T.touchSeen) { T.touchSeen = true; refresh(); } }, { capture: true, passive: true });
    if (mq) listen(mq, 'change', () => { T.coarse = mq.matches; refresh(); });
    // Safari iOS : empêche le zoom de page par pincement sur la vue (le pincement zoome la caméra).
    const vp = ctx.overlay.parentElement;
    if (vp) {
      listen(vp, 'gesturestart', (ev) => ev.preventDefault(), { passive: false });
      listen(vp, 'gesturechange', (ev) => ev.preventDefault(), { passive: false });
    }
    listen(globalThis, 'blur', () => releaseAll());

    ctx.engine.services.set('touch', {
      get visible() { return !!T && !T.root.hidden; },
      refresh,
    });
    refresh();
  },
  onSettingsChange(settings) { if (T) { T.settings = settings; refresh(); } },
  teardown(ctx) {
    if (!T) return;
    releaseAll();
    for (const [target, type, fn, opts] of T.listeners) target.removeEventListener(type, fn, opts);
    T.root.remove();
    T.doc.body.classList.remove('touch-ui');
    const app = T.doc.querySelector('.app');
    if (app) app.classList.remove('game-focus');
    T.doc.adoptedStyleSheets = T.doc.adoptedStyleSheets.filter((s) => s !== T.sheet);
    ctx.engine.services.delete('touch');
    T = null;
  },
};
