// plugins/save.js — Sauvegarde de partie : emplacements, sauvegarde automatique, export / import de fichier.
//
// Une partie sauvegardée est autonome : elle contient la scène telle qu'elle est en jeu (terrain creusé, briques posées,
// créatures restantes, position du héros…), l'état d'exécution des composants (scripts déjà déclenchés, volcan,
// ressources épuisées, PV des créatures) et l'état des plugins (inventaire, cœurs, objet en main…).
//
// Protocole entre plugins :
//   game:save  { state }  → chaque plugin écrit state[sonId] (JSON pur) ; appelé de façon synchrone avant l'écriture.
//   game:load  { state }  → chaque plugin relit state[sonId] ; émis après le rechargement de la scène (en Play).
//   game:saved { slot, record } / game:loaded { slot, record } → notifications.
// Composants : un composant peut exposer saveState() / loadState(état) ; loadState est appelé avant start().
//
// Le chargement se fait toujours en Play : depuis l'éditeur, il lance Play d'abord ; Stop rend la scène éditée intacte.

export const SAVE_FORMAT = 'm25d-save';
export const SAVE_VERSION = 1;
export const SLOTS = ['auto', '1', '2', '3'];
export const AUTO_SLOT = 'auto';
export const slotKey = (slot) => `m25d.save.v${SAVE_VERSION}.${slot}`;

/** Vérifie la forme d'une sauvegarde (fichier importé, stockage corrompu). Renvoie un message d'erreur ou null. */
export function validateSave(rec) {
  if (!rec || typeof rec !== 'object') return 'fichier vide ou illisible';
  if (rec.format !== SAVE_FORMAT) return `format inattendu (attendu : ${SAVE_FORMAT})`;
  if (!(rec.version >= 1 && rec.version <= SAVE_VERSION)) return `version ${rec.version} non prise en charge`;
  const sc = rec.scene;
  if (!sc || sc.format !== 'm25d-scene' || !Array.isArray(sc.entities)) return 'scène absente ou invalide';
  if (rec.runtime !== undefined && (typeof rec.runtime !== 'object' || rec.runtime === null)) return 'état des composants invalide';
  if (rec.state !== undefined && (typeof rec.state !== 'object' || rec.state === null)) return 'état des plugins invalide';
  return null;
}

/** « 1 h 05 », « 12 min », « 40 s ». */
export function formatPlayTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}

/** Résumé lisible d'un emplacement : cœurs, objets, temps de jeu. */
export function summarize(rec) {
  if (!rec) return 'vide';
  const st = rec.state || {};
  const parts = [];
  const rpg = st.rpg;
  if (rpg && Number.isFinite(rpg.hp)) parts.push(`♥ ${(rpg.hp / 2).toLocaleString('fr-FR')}`);
  const inv = st.narrative && st.narrative.inventory;
  if (inv && typeof inv === 'object') {
    const n = Object.values(inv).reduce((a, b) => a + (Number(b) || 0), 0);
    parts.push(`${n} objet${n > 1 ? 's' : ''}`);
  }
  parts.push(formatPlayTime(rec.playTime));
  return parts.join(' · ');
}

const pad2 = (n) => String(n).padStart(2, '0');
function formatDate(ms) {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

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

const CSS = `
.m25d-save{position:absolute;inset:0;display:grid;place-items:center;background:rgba(6,6,10,.55);pointer-events:auto;z-index:8;
  font:12px/1.35 "IBM Plex Mono",ui-monospace,Consolas,monospace;color:#e8e2cc}
.m25d-save[hidden]{display:none}
.m25d-save .card{width:min(440px,calc(100% - 24px));max-height:calc(100% - 24px);overflow:auto;background:#0a0a0e;border:2px solid #c8a84b;
  box-shadow:4px 4px 0 #000;padding:10px 12px;-webkit-overflow-scrolling:touch}
.m25d-save h4,.m25d-save-tab h4{margin:0 0 8px;font-weight:400;color:#c8a84b;letter-spacing:.15em;font-size:10px;text-transform:uppercase;display:flex;justify-content:space-between}
.m25d-save .slot,.m25d-save-tab .slot{display:grid;grid-template-columns:1fr auto;gap:4px 8px;align-items:center;padding:7px 8px;margin:0 0 6px;
  background:#16161e;border:1px solid #3a3a4a}
.m25d-save .slot.last,.m25d-save-tab .slot.last{border-color:#c8a84b}
.m25d-save .name,.m25d-save-tab .name{color:#c8a84b}
.m25d-save .meta,.m25d-save-tab .meta{grid-column:1;color:#8a8678;font-size:11px}
.m25d-save .acts,.m25d-save-tab .acts{grid-column:2;grid-row:1/3;display:flex;gap:4px}
.m25d-save button,.m25d-save-tab button{background:#16161e;color:#e8e2cc;border:1px solid #3a3a4a;font:inherit;padding:5px 9px;cursor:pointer;min-height:30px}
.m25d-save button:hover:not(:disabled),.m25d-save-tab button:hover:not(:disabled){border-color:#c8a84b;color:#c8a84b}
.m25d-save button:disabled,.m25d-save-tab button:disabled{opacity:.4;cursor:default}
.m25d-save button.primary,.m25d-save-tab button.primary{background:#c8a84b;color:#0a0a0e;border-color:#c8a84b}
.m25d-save .foot,.m25d-save-tab .foot{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;align-items:center}
.m25d-save .foot .grow,.m25d-save-tab .foot .grow{flex:1}
.m25d-save .msg,.m25d-save-tab .msg{color:#8a8678;font-size:11px;margin-top:6px;min-height:14px}
.m25d-save .msg.err,.m25d-save-tab .msg.err{color:#ff7a6a}
.m25d-save-tab{padding:10px;font:12px/1.35 "IBM Plex Mono",ui-monospace,Consolas,monospace;color:#e8e2cc}
.m25d-save-tab p{color:#8a8678;margin:0 0 8px}
body.touch-ui .m25d-save button,body.touch-ui .m25d-save-tab button{min-height:40px;padding:6px 12px}
@media (any-pointer:coarse){.m25d-save button,.m25d-save-tab button{min-height:40px}}
`;

let S = null;

/* --------------------------------------------------------------- Stockage */
function storage() {
  try { return globalThis.localStorage || null; } catch { return null; }
}

function readSlot(slot) {
  const ls = storage();
  if (!ls) return null;
  try {
    const raw = ls.getItem(slotKey(slot));
    if (!raw) return null;
    const rec = JSON.parse(raw);
    return validateSave(rec) ? null : rec;
  } catch { return null; }
}

function writeSlot(slot, rec) {
  const ls = storage();
  if (!ls) throw new Error('stockage du navigateur indisponible (navigation privée ?)');
  try { ls.setItem(slotKey(slot), JSON.stringify(rec)); } catch (err) {
    throw new Error(err && err.name === 'QuotaExceededError' ? 'stockage plein : efface un emplacement ou exporte la partie' : `écriture impossible (${err.message})`);
  }
}

function lastSlot() {
  let best = null, t = -1;
  for (const s of SLOTS) {
    const r = readSlot(s);
    if (r && r.savedAt > t) { t = r.savedAt; best = s; }
  }
  return best;
}

/* --------------------------------------------------------------- Capture / restauration */
function canSave() {
  const { engine } = S.ctx;
  if (engine.mode !== 'play') return 'lance la partie (Play) pour sauvegarder';
  const skills = engine.services.get('skills');
  if (skills && skills.dead) return 'impossible de sauvegarder pendant une mort';
  if (!engine.findByTag('player')) return 'aucun héros (tag player) dans la scène';
  return null;
}

function capture() {
  const { engine, signals } = S.ctx;
  const state = {};
  signals.emit('game:save', { state });
  return {
    format: SAVE_FORMAT,
    version: SAVE_VERSION,
    savedAt: Date.now(),
    playTime: S.playTime,
    spawn: Array.from(engine.spawn),
    scene: engine.serializeScene(),
    runtime: engine.captureRuntime(),
    state: JSON.parse(JSON.stringify(state)), // garantit du JSON pur (pas de Map, pas de référence vivante)
  };
}

function save(slot) {
  const why = canSave();
  if (why) throw new Error(why);
  const rec = capture();
  writeSlot(slot, rec);
  S.ctx.signals.emit('game:saved', { slot, record: rec });
  return rec;
}

function restore(rec, slot) {
  const err = validateSave(rec);
  if (err) throw new Error(err);
  const { engine, signals, camera } = S.ctx;
  if (engine.mode !== 'play') engine.play(); // l'instantané d'édition reste celui de la scène éditée
  setOpen(false);
  engine.loadScene(rec.scene, { keepCamera: true, runtime: rec.runtime || {} });
  if (Array.isArray(rec.spawn) && rec.spawn.length === 3 && rec.spawn.every(Number.isFinite)) engine.spawn.set(rec.spawn);
  const player = engine.findByTag('player');
  if (player) {
    if (player.body) { player.body.prev.set(player.position); player.body.velocity.fill(0); }
    camera.follow = player;
    camera.focus(player.position, false);
  }
  engine.physics.syncPrev();
  S.playTime = Number(rec.playTime) || 0;
  S.autoAcc = 0;
  signals.emit('game:load', { state: rec.state || {} });
  signals.emit('game:loaded', { slot, record: rec });
}

/* --------------------------------------------------------------- Interface */
function message(text, isErr = false) {
  for (const m of S.msgEls) { m.textContent = text; m.classList.toggle('err', isErr); }
}

function slotLabel(slot) { return slot === AUTO_SLOT ? 'Automatique' : `Emplacement ${slot}`; }

function slotRow(slot, last, { allowSave }) {
  const { doc } = S;
  const rec = readSlot(slot);
  const meta = rec ? `${formatDate(rec.savedAt)} · ${summarize(rec)}` : 'vide';
  const acts = el(doc, 'div', { class: 'acts' });
  if (slot !== AUTO_SLOT) {
    acts.append(el(doc, 'button', {
      type: 'button', disabled: !allowSave, 'aria-label': `Sauvegarder dans ${slotLabel(slot)}`,
      on: { click: () => act(() => { save(slot); message(`Partie sauvegardée (${slotLabel(slot).toLowerCase()}).`); }) },
    }, 'Sauver'));
  }
  acts.append(el(doc, 'button', {
    type: 'button', class: rec ? 'primary' : '', disabled: !rec, 'aria-label': `Charger ${slotLabel(slot)}`,
    on: { click: () => act(() => { restore(readSlot(slot), slot); banner('Partie chargée.'); }) },
  }, 'Charger'));
  acts.append(el(doc, 'button', {
    type: 'button', disabled: !rec, title: 'Effacer', 'aria-label': `Effacer ${slotLabel(slot)}`,
    on: { click: (ev) => {
      const b = ev.currentTarget;
      // Effacement en deux temps (pas de confirm() bloquant, compatible tactile).
      if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Sûr ?'; setTimeout(() => { if (b.isConnected) { b.dataset.armed = ''; b.textContent = '✕'; } }, 2500); return; }
      act(() => { storage()?.removeItem(slotKey(slot)); message(`${slotLabel(slot)} effacé.`); });
    } },
  }, '✕'));
  return el(doc, 'div', { class: `slot${slot === last ? ' last' : ''}` },
    el(doc, 'span', { class: 'name' }, slotLabel(slot)),
    el(doc, 'span', { class: 'meta' }, meta),
    acts);
}

function footer() {
  const { doc } = S;
  const allowSave = !canSave();
  return el(doc, 'div', { class: 'foot' },
    el(doc, 'button', { type: 'button', disabled: !allowSave, on: { click: () => act(exportFile) } }, 'Exporter'),
    el(doc, 'button', { type: 'button', on: { click: () => S.file.click() } }, 'Importer'),
    el(doc, 'span', { class: 'grow' }));
}

function renderList(container, withClose) {
  const { doc } = S;
  const why = canSave();
  const last = lastSlot();
  const msg = el(doc, 'div', { class: 'msg', role: 'status' }, why && S.ctx.engine.mode === 'play' ? why : '');
  const head = el(doc, 'h4', null, el(doc, 'span', null, 'Partie'),
    withClose ? el(doc, 'span', null, `[${keyName(S.settings.key)}] / Échap pour fermer`) : null);
  const foot = footer();
  if (withClose) foot.append(el(doc, 'button', { type: 'button', on: { click: () => setOpen(false) } }, 'Reprendre'));
  container.replaceChildren(head,
    ...(withClose ? [] : [el(doc, 'p', null, 'Charger une partie lance Play ; Stop revient à la scène éditée, intacte.')]),
    ...SLOTS.map((s) => slotRow(s, last, { allowSave: !why })), foot, msg);
  S.msgEls = S.msgEls.filter((m) => m.isConnected).concat(msg);
}

function render() {
  if (S.open) renderList(S.card, true);
  if (S.tab) renderList(S.tab, false);
}

function act(fn) {
  try { fn(); } catch (err) { message(err.message, true); return; }
  const keep = S.msgEls.map((m) => [m.textContent, m.classList.contains('err')]).find(([t]) => t);
  render();
  if (keep) message(keep[0], keep[1]);
}

function banner(text) {
  const inv = S.ctx.engine.services.get('inventory');
  if (inv && inv.banner) inv.banner(text, 2.5);
  else S.ctx.log(text);
}

function keyName(code) { return String(code).replace(/^Key/, '').replace(/^Digit/, ''); }

function setOpen(open) {
  if (!S) return;
  const { engine } = S.ctx;
  open = !!open && engine.mode === 'play';
  if (open === S.open) return;
  S.open = open;
  S.root.hidden = !open;
  engine.paused = open;
  if (open) { render(); const b = S.card.querySelector('button.primary, button:not(:disabled)'); if (b) b.focus({ preventScroll: true }); }
  S.ctx.signals.emit('game:menu', { open });
}

function exportFile() {
  const why = canSave();
  if (why) throw new Error(why);
  const rec = capture();
  // Copie dans l'emplacement automatique si le stockage le permet ; le fichier reste la sauvegarde de référence.
  try { writeSlot(AUTO_SLOT, rec); } catch { /* stockage indisponible : l'export suffit */ }
  const blob = new Blob([JSON.stringify(rec)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const d = new Date(rec.savedAt);
  const a = el(S.doc, 'a', { href: url, download: `partie-m25d-${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}.json` });
  S.doc.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  message('Fichier de partie exporté.');
}

async function importFile(file) {
  if (!file) return;
  try {
    if (file.size > 20 * 1024 * 1024) throw new Error('fichier trop gros (20 Mo au plus)');
    const rec = JSON.parse(await file.text());
    const err = validateSave(rec);
    if (err) throw new Error(err);
    restore(rec, 'fichier');
    banner('Partie importée.');
  } catch (err) {
    message(`Import impossible : ${err.message}`, true);
  }
}

/* --------------------------------------------------------------- Plugin */
export default {
  id: 'save',
  name: 'Sauvegarde de partie',
  version: '1.0.0',
  settings: {
    key: { type: 'string', default: 'KeyP', label: 'Touche du menu Partie' },
    autosave: { type: 'number', default: 60, min: 0, max: 3600, step: 5, label: 'Sauvegarde auto (s, 0 = jamais)' },
  },

  setup(ctx, settings) {
    const doc = ctx.overlay.ownerDocument;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
    const card = el(doc, 'div', { class: 'card', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Partie' });
    const root = el(doc, 'div', { class: 'm25d-save', hidden: true }, card);
    const file = el(doc, 'input', { type: 'file', accept: 'application/json,.json', hidden: true });
    root.addEventListener('pointerdown', (ev) => { if (ev.target === root) setOpen(false); });
    file.addEventListener('change', () => { const f = file.files && file.files[0]; file.value = ''; importFile(f); });
    ctx.overlay.append(root);
    doc.body.append(file);
    S = { ctx, doc, sheet, settings, root, card, file, open: false, tab: null, msgEls: [], playTime: 0, autoAcc: 0, listeners: [] };

    ctx.engine.services.set('save', {
      slots: SLOTS,
      save: (slot = '1') => save(String(slot)),
      load: (slot) => { const r = readSlot(String(slot)); if (!r) throw new Error('emplacement vide'); restore(r, String(slot)); },
      read: (slot) => readSlot(String(slot)),
      remove: (slot) => storage()?.removeItem(slotKey(String(slot))),
      capture: () => capture(),
      restore: (rec) => restore(rec, 'api'),
      open: () => setOpen(true),
      close: () => setOpen(false),
      toggle: () => setOpen(!S.open),
      get isOpen() { return !!(S && S.open); },
      get playTime() { return S ? S.playTime : 0; },
    });

    // Clavier : écouteur DOM (le monde est en pause quand le menu est ouvert, engine:update n'est alors plus émis).
    const onKey = (ev) => {
      if (!S || ev.repeat) return;
      const t = ev.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (ev.code === S.settings.key && ctx.engine.mode === 'play') { ev.preventDefault(); setOpen(!S.open); }
      else if (ev.code === 'Escape' && S.open) { ev.preventDefault(); ev.stopPropagation(); setOpen(false); }
    };
    // iPad : passer à une autre app doit sauvegarder (visibilitychange / pagehide arrivent avant la suspension).
    const onVis = () => { if (doc.visibilityState === 'hidden' && S && !canSave()) { try { save(AUTO_SLOT); } catch { /* idem */ } } };
    const win = doc.defaultView;
    const listen = (target, type, fn, opts) => { target.addEventListener(type, fn, opts); S.listeners.push([target, type, fn, opts]); };
    listen(win, 'keydown', onKey, true);
    listen(doc, 'visibilitychange', onVis);
    listen(win, 'pagehide', onVis);

    ctx.on('engine:mode', () => {
      setOpen(false);
      S.playTime = 0;
      S.autoAcc = 0;
      if (S.tab) render();
    });
    ctx.on('engine:update', ({ dt, mode }) => {
      if (mode !== 'play') return;
      S.playTime += dt;
      const every = Number(S.settings.autosave) || 0;
      if (every <= 0) return;
      S.autoAcc += dt;
      if (S.autoAcc >= every && !canSave()) {
        S.autoAcc = 0;
        try { save(AUTO_SLOT); } catch (err) { ctx.log(`sauvegarde auto : ${err.message}`); }
      }
    });
    ctx.on('game:saved', () => { if (S.tab) render(); });

    // Onglet de l'éditeur : charger une partie depuis le mode Edit (souris comme tactile).
    const mount = () => {
      if (!ctx.engine.ui) return;
      ctx.engine.ui.addTab({
        id: 'partie', label: 'Partie',
        render: (panel) => { S.tab = el(doc, 'div', { class: 'm25d-save-tab' }); panel.append(S.tab); render(); },
      });
    };
    if (ctx.engine.ui) mount(); else ctx.on('editor:ready', mount);
  },

  onSettingsChange(settings) { if (S) S.settings = settings; },

  teardown(ctx) {
    if (!S) return;
    setOpen(false);
    ctx.engine.paused = false;
    for (const [t, type, fn, opts] of S.listeners) t.removeEventListener(type, fn, opts);
    if (ctx.engine.ui) ctx.engine.ui.removeTab('partie');
    S.root.remove();
    S.file.remove();
    S.doc.adoptedStyleSheets = S.doc.adoptedStyleSheets.filter((x) => x !== S.sheet);
    ctx.engine.services.delete('save');
    S = null;
  },
};
