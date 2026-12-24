// plugins/kiosk.js — Mode jeu verrouillé (pour jouer sur tablette, et pour les enfants) + garde-fous anti-zoom.
//
// Mode jeu : l'éditeur, la barre d'outils et le journal disparaissent, le jeu occupe tout l'écran, F5 et le bouton
// Play ne font plus rien (engine.modeLocked), le zoom de la caméra est borné. Pour revenir à l'éditeur : maintenir
// appuyé 3 secondes le petit bouton ⚙ sur le bord droit (ou maintenir Échap) — un appui bref ne fait rien.
// Le mode jeu survit au rechargement de la page (stockage local) ; ?jeu=1 dans l'adresse l'active aussi.
//
// Garde-fous anti-zoom (toujours actifs) : Safari iOS ignore « user-scalable=no » ; on bloque donc le pincement
// (gesturestart/gesturechange), le double-tap (touch-action: manipulation) et le zoom automatique sur les champs
// de saisie (police ≥ 16 px sur écran tactile).

const STORE_KEY = 'm25d.kiosk';
export const HOLD_TIME = 3;          // s d'appui pour quitter
export const CAMERA_RANGE = Object.freeze({ min: 5, max: 24 });

let Q = null;

const CSS = `
html,body{touch-action:manipulation;overscroll-behavior:none}
@media (pointer:coarse){input,select,textarea,.input{font-size:16px}}
body.kiosk .app{grid-template-rows:1fr}
body.kiosk .toolbar,body.kiosk .panel,body.kiosk .statusbar,body.kiosk .help,body.kiosk .guide-card{display:none!important}
body.kiosk .workspace{grid-template-columns:1fr}
body.kiosk .m25d-touch button[aria-label="Plein cadre"]{display:none}
body.kiosk{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
.m25d-kiosk-exit{position:absolute;right:calc(4px + env(safe-area-inset-right,0px));top:50%;transform:translateY(-50%);z-index:6;
  width:40px;height:40px;border-radius:50%;border:1px solid rgba(200,168,75,.45);background:rgba(10,10,14,.55);color:rgba(232,226,204,.7);
  font:16px/1 "IBM Plex Mono",ui-monospace,monospace;display:grid;place-items:center;padding:0;pointer-events:auto;touch-action:none;
  -webkit-tap-highlight-color:transparent;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;
  --p:0;background-image:conic-gradient(rgba(200,168,75,.9) calc(var(--p)*1turn),transparent 0)}
.m25d-kiosk-exit[hidden]{display:none}
.m25d-kiosk-exit span{display:grid;place-items:center;width:32px;height:32px;border-radius:50%;background:rgba(10,10,14,.92)}
.m25d-kiosk-tip{position:absolute;right:52px;top:50%;transform:translateY(-50%);z-index:6;background:rgba(10,10,14,.92);border:1px solid #c8a84b;
  color:#e8e2cc;padding:6px 10px;font:12px/1.3 "IBM Plex Mono",ui-monospace,monospace;pointer-events:none;max-width:220px}
.m25d-kiosk-tip[hidden]{display:none}
#btn-kiosk{white-space:nowrap}
`;

function store(on) {
  try { if (on) globalThis.localStorage?.setItem(STORE_KEY, '1'); else globalThis.localStorage?.removeItem(STORE_KEY); } catch { /* stockage indisponible */ }
}
function stored() {
  try { return globalThis.localStorage?.getItem(STORE_KEY) === '1'; } catch { return false; }
}

/* --------------------------------------------------------------- Entrée / sortie */
function enter({ fullscreen = true } = {}) {
  const { engine, camera, signals } = Q.ctx;
  if (Q.on) return true;
  if (engine.mode !== 'play') engine.play();
  if (engine.mode !== 'play') return false;
  Q.on = true;
  engine.modeLocked = true;
  Q.doc.body.classList.add('kiosk');
  Q.btn.hidden = false;
  Q.saved = { min: camera.minDistance, max: camera.maxDistance };
  camera.minDistance = Math.max(camera.minDistance, CAMERA_RANGE.min);
  camera.maxDistance = Math.min(camera.maxDistance, CAMERA_RANGE.max);
  camera.targetDistance = Math.min(camera.maxDistance, Math.max(camera.minDistance, camera.targetDistance));
  store(true);
  // Plein écran si le navigateur le permet (iPad : selon la version ; dans une page intégrée : selon la page hôte).
  if (fullscreen && Q.settings.fullscreen) {
    const root = Q.doc.documentElement;
    const req = root.requestFullscreen || root.webkitRequestFullscreen;
    if (req && !Q.doc.fullscreenElement && !Q.doc.webkitFullscreenElement) {
      try { const r = req.call(root, { navigationUI: 'hide' }); if (r && r.catch) r.catch(() => {}); } catch { /* refusé */ }
    }
  }
  Q.ctx.engine.renderer?.resize?.();
  signals.emit('kiosk:enter', {});
  return true;
}

function exit() {
  const { engine, camera, signals } = Q.ctx;
  if (!Q.on) return false;
  Q.on = false;
  engine.modeLocked = false;
  Q.doc.body.classList.remove('kiosk');
  Q.btn.hidden = true;
  cancelHold();
  if (Q.saved) { camera.minDistance = Q.saved.min; camera.maxDistance = Q.saved.max; Q.saved = null; }
  store(false);
  const exitFs = Q.doc.exitFullscreen || Q.doc.webkitExitFullscreen;
  if (exitFs && (Q.doc.fullscreenElement || Q.doc.webkitFullscreenElement)) { try { const r = exitFs.call(Q.doc); if (r && r.catch) r.catch(() => {}); } catch { /* déjà sorti */ } }
  engine.log('mode jeu quitté — Stop (F5) pour revenir à l’édition');
  signals.emit('kiosk:exit', {});
  return true;
}

/* --------------------------------------------------------------- Appui long (sortie anti-accident) */
function startHold(source) {
  if (!Q.on || Q.hold) return;
  Q.hold = { t: 0, source };
  Q.tip.hidden = false;
  Q.tip.textContent = source === 'key' ? 'Maintiens Échap pour revenir au mode développeur…' : 'Maintiens appuyé pour revenir au mode développeur…';
}
function cancelHold() {
  Q.hold = null;
  Q.btn.style.setProperty('--p', '0');
  Q.tip.hidden = true;
}
function tickHold(dt) {
  if (!Q.hold) return;
  Q.hold.t += dt;
  const p = Math.min(1, Q.hold.t / HOLD_TIME);
  Q.btn.style.setProperty('--p', p.toFixed(3));
  if (p >= 1) exit();
}

/* --------------------------------------------------------------- Plugin */
export default {
  id: 'kiosk',
  name: 'Mode jeu verrouillé',
  version: '1.0.0',
  settings: {
    fullscreen: { type: 'bool', default: true, label: 'Demander le plein écran en mode jeu' },
    guards: { type: 'bool', default: true, label: 'Bloquer le zoom de la page (pincement, double-tap)' },
  },

  setup(ctx, settings) {
    const doc = ctx.overlay.ownerDocument;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];

    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'm25d-kiosk-exit';
    btn.hidden = true;
    btn.setAttribute('aria-label', 'Revenir au mode développeur (maintenir appuyé 3 secondes)');
    const glyph = doc.createElement('span');
    glyph.textContent = '⚙';
    btn.append(glyph);
    const tip = doc.createElement('div');
    tip.className = 'm25d-kiosk-tip';
    tip.hidden = true;
    const vp = ctx.overlay.parentElement || ctx.overlay;
    vp.append(btn, tip);

    Q = { ctx, settings, doc, sheet, btn, tip, on: false, hold: null, saved: null, listeners: [], toolbarBtn: null };
    const listen = (t, ev, fn, opts) => { t.addEventListener(ev, fn, opts); Q.listeners.push([t, ev, fn, opts]); };

    // Appui long sur le bouton ⚙
    listen(btn, 'pointerdown', (e) => { e.preventDefault(); btn.setPointerCapture?.(e.pointerId); startHold('pointer'); });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) listen(btn, ev, () => { if (Q.hold && Q.hold.source === 'pointer') cancelHold(); });
    listen(btn, 'contextmenu', (e) => e.preventDefault());
    // Échap maintenu (clavier)
    listen(doc, 'keydown', (e) => { if (e.code === 'Escape' && Q.on && !Q.hold) startHold('key'); }, true);
    listen(doc, 'keyup', (e) => { if (e.code === 'Escape' && Q.hold && Q.hold.source === 'key') cancelHold(); }, true);
    listen(globalThis, 'blur', () => { if (Q.hold) cancelHold(); });

    // Garde-fous anti-zoom de la page (toujours actifs, même hors mode jeu).
    const noGesture = (e) => { if (Q.settings.guards) e.preventDefault(); };
    for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) listen(doc, ev, noGesture, { passive: false });
    // Pincement à deux doigts hors de la vue (barre d'outils, panneaux) : le navigateur zoomerait la page.
    listen(doc, 'touchmove', (e) => {
      if (!Q.settings.guards || e.touches.length < 2) return;
      if (!vp.contains(e.target)) e.preventDefault();
    }, { passive: false });
    // En mode jeu : pas de menu contextuel (appui long), pas de sélection de texte.
    listen(doc, 'contextmenu', (e) => { if (Q.on) e.preventDefault(); });

    ctx.on('engine:update', ({ dt }) => tickHold(dt));
    // La boucle peut être en pause (menu Partie) : l'appui long doit tout de même avancer.
    let last = 0;
    const raf = (t) => {
      if (!Q) return;
      if (Q.hold && ctx.engine.paused) { const dt = last ? Math.min(0.1, (t - last) / 1000) : 0; tickHold(dt); }
      last = t;
      Q.raf = globalThis.requestAnimationFrame(raf);
    };
    Q.raf = globalThis.requestAnimationFrame?.(raf);
    ctx.on('engine:mode', ({ mode }) => { if (mode !== 'play' && Q.on) exit(); });

    ctx.engine.services.set('kiosk', {
      get active() { return !!(Q && Q.on); },
      enter: (o) => enter(o), exit: () => exit(),
      holdTime: HOLD_TIME,
    });

    const mount = () => {
      const bar = doc.querySelector('.toolbar');
      const badge = doc.getElementById('mode-badge');
      if (bar && !doc.getElementById('btn-kiosk')) {
        const b = doc.createElement('button');
        b.type = 'button'; b.id = 'btn-kiosk'; b.className = 'btn';
        b.title = 'Mode jeu : plein cadre, sans éditeur (sortie : maintenir ⚙ à droite 3 s, ou Échap)';
        b.textContent = '🎮 Mode jeu';
        b.addEventListener('click', () => enter());
        if (badge && badge.nextSibling) bar.insertBefore(b, badge.nextSibling); else bar.append(b);
        Q.toolbarBtn = b;
      }
      const url = new URL(globalThis.location?.href || 'http://x/');
      const ask = url.searchParams.get('jeu');
      if (ask === '1' || (ask !== '0' && stored())) setTimeout(() => { if (Q && !Q.on) enter({ fullscreen: false }); }, 0);
    };
    if (ctx.engine.ui) mount(); else ctx.on('editor:ready', mount);
  },

  onSettingsChange(settings) { if (Q) Q.settings = settings; },

  teardown(ctx) {
    if (!Q) return;
    if (Q.on) { Q.on = false; ctx.engine.modeLocked = false; Q.doc.body.classList.remove('kiosk'); if (Q.saved) { ctx.camera.minDistance = Q.saved.min; ctx.camera.maxDistance = Q.saved.max; } }
    if (Q.raf) globalThis.cancelAnimationFrame(Q.raf);
    for (const [t, ev, fn, opts] of Q.listeners) t.removeEventListener(ev, fn, opts);
    Q.btn.remove(); Q.tip.remove();
    if (Q.toolbarBtn) Q.toolbarBtn.remove();
    Q.doc.adoptedStyleSheets = Q.doc.adoptedStyleSheets.filter((s) => s !== Q.sheet);
    ctx.engine.services.delete('kiosk');
    Q = null;
  },
};
