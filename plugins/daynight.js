// plugins/daynight.js — Cycle jour / nuit.
//
// En Play, le temps avance : jour → crépuscule → nuit → aube. L'éclairage de la scène (réglages d'environnement)
// sert de « plein jour » et glisse vers une palette de nuit bleutée ; les lumières ponctuelles (torches, lampes,
// feux, lave) prennent alors le relais. Un bandeau en haut indique le temps restant avant la nuit pour construire
// un abri. Dormir dans un lit la nuit fait passer directement à l'aube. L'éditeur garde toujours le plein jour.

import { cycleAt, cycleLength, phaseStart, blendEnv, clock } from '../src/nightfall.js';

let D = null;
const PHASE_TEXT = { day: '☀', dusk: '🌇', night: '🌙', dawn: '🌅' };

const hex = (h) => { const n = parseInt(String(h).slice(1), 16) || 0; return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
function cfg() {
  const s = D.settings;
  return { day: s.dayLength, dusk: s.duskLength, night: s.nightLength, dawn: s.dawnLength };
}
function svc(n) { return D.ctx.engine.services.get(n); }
function banner(t, s = 3) { const i = svc('inventory'); if (i && i.banner) i.banner(t, s); }

/** Éclairage de base = réglages d'environnement de la scène (mis en cache tant qu'ils ne changent pas). */
function baseEnv() {
  const s = D.ctx.engine.envSettings;
  if (D.baseFor !== s) {
    D.baseFor = s;
    D.base = {
      sunColor: hex(s.sunColor), skyAmbient: hex(s.skyAmbient), groundAmbient: hex(s.groundAmbient), fogColor: hex(s.fogColor),
      spriteLight: s.spriteLight, sunElevation: s.sunElevation, sunAzimuth: s.sunAzimuth,
    };
  }
  return D.base;
}

function applyLighting(state) {
  const e = D.ctx.engine.env;
  const b = baseEnv();
  const m = blendEnv(b, state);
  e.sunColor.set(m.sunColor); e.skyAmbient.set(m.skyAmbient); e.groundAmbient.set(m.groundAmbient); e.fogColor.set(m.fogColor);
  e.spriteLight = m.spriteLight;
  const az = (b.sunAzimuth + state.darkness * 140) * Math.PI / 180, el = m.sunElevation * Math.PI / 180;   // la lune se lève de l'autre côté
  e.sunDir[0] = Math.cos(el) * Math.sin(az); e.sunDir[1] = Math.sin(el); e.sunDir[2] = Math.cos(el) * Math.cos(az);
}

function renderHud(state) {
  if (!D.settings.enabled) { D.hud.hidden = true; return; }
  D.hud.hidden = false;
  const txt = state.phase === 'day' || state.phase === 'dusk'
    ? `${PHASE_TEXT[state.phase]} Jour ${state.day} · nuit dans ${clock(state.untilNight)}`
    : `${PHASE_TEXT[state.phase]} Nuit ${state.day} · jour dans ${clock(state.untilDay)}`;
  if (txt !== D.hudText) { D.hudText = txt; D.hudLabel.textContent = txt; }
  const L = cycleLength(cfg());
  const r = ((D.t % L) + L) % L;
  D.hudBar.style.width = `${Math.round((r / L) * 100)}%`;
  D.hud.classList.toggle('night', state.darkness > 0.5);
  D.hud.classList.toggle('warn', state.phase === 'dusk' || (state.phase === 'day' && state.untilNight < 30));
}

function step(dt) {
  if (!D.settings.enabled) return;
  D.t += dt * D.settings.speed;
  const st = cycleAt(D.t, cfg());
  if (st.phase !== D.phase) {
    const prev = D.phase;
    D.phase = st.phase;
    if (prev !== null) {
      if (st.phase === 'dusk') banner('🌇 Le soleil se couche : abrite-toi ou allume des lampes !', 4);
      else if (st.phase === 'night') banner('🌙 C’est la nuit : les squelettes farceurs sortent. La lumière les fait fuir.', 4);
      else if (st.phase === 'dawn') banner('🌅 Le jour se lève !', 3);
      else if (st.phase === 'day') banner(`☀ Jour ${st.day}`, 2);
    }
    D.ctx.signals.emit('daynight:phase', { phase: st.phase, day: st.day, previous: prev });
  }
  D.state = st;
  applyLighting(st);
  renderHud(st);
}

function setPhase(phase, f = 0) {
  const c = cfg(), L = cycleLength(c);
  const day = Math.floor(D.t / L);
  const len = { day: c.day, dusk: c.dusk, night: c.night, dawn: c.dawn }[phase] ?? 0;
  let t = day * L + phaseStart(phase, c) + len * Math.max(0, Math.min(0.999, f));
  if (t < D.t && (phase === 'day' || phase === 'dawn')) t += L;          // « jusqu'au matin » : toujours vers l'avant
  D.t = t;
  step(0);
}

function restoreEditLighting() { D.ctx.engine.applyEnv(D.ctx.engine.envSettings); D.hud.hidden = true; }

const CSS = `
.m25d-sky{position:absolute;left:50%;top:10px;transform:translateX(-50%);min-width:220px;background:rgba(10,10,14,.85);border:1px solid #c8a84b;
  padding:3px 10px 5px;font:12px/1.3 "IBM Plex Mono",ui-monospace,Consolas,monospace;color:#f0e6c8;pointer-events:none;text-align:center;z-index:3}
.m25d-sky[hidden]{display:none}
.m25d-sky .bar{height:3px;background:#2a2a34;margin-top:3px;position:relative;overflow:hidden}
.m25d-sky .bar i{position:absolute;left:0;top:0;bottom:0;background:linear-gradient(90deg,#f0d070,#f08a30 70%,#5a6aa8 78%,#5a6aa8 96%,#f0b070)}
.m25d-sky.night{border-color:#6a7ac8;color:#c8d0ff}
.m25d-sky.warn{border-color:#f08a30;color:#ffd0a0}
`;

export default {
  id: 'daynight',
  name: 'Jour et nuit',
  version: '1.0.0',
  settings: {
    enabled: { type: 'bool', default: true, label: 'Cycle jour / nuit en Play' },
    dayLength: { type: 'number', default: 300, min: 20, max: 3600, step: 10, label: 'Durée du jour (s)' },
    duskLength: { type: 'number', default: 25, min: 5, max: 300, step: 5, label: 'Crépuscule (s)' },
    nightLength: { type: 'number', default: 150, min: 20, max: 3600, step: 10, label: 'Durée de la nuit (s)' },
    dawnLength: { type: 'number', default: 20, min: 5, max: 300, step: 5, label: 'Aube (s)' },
    startPhase: { type: 'enum', default: 'day', options: ['day', 'dusk', 'night', 'dawn'], label: 'Moment au lancement' },
    speed: { type: 'number', default: 1, min: 0, max: 20, step: 0.5, label: 'Vitesse du temps (0 = figé)' },
  },

  setup(ctx, settings) {
    const doc = ctx.overlay.ownerDocument;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
    const hud = doc.createElement('div');
    hud.className = 'm25d-sky'; hud.hidden = true; hud.setAttribute('role', 'status');
    const hudLabel = doc.createElement('span');
    const bar = doc.createElement('div'); bar.className = 'bar';
    const hudBar = doc.createElement('i'); bar.append(hudBar);
    hud.append(hudLabel, bar);
    ctx.overlay.append(hud);
    D = { ctx, settings, doc, sheet, hud, hudLabel, hudBar, hudText: '', t: 0, phase: null, state: null, base: null, baseFor: null };

    ctx.engine.services.set('daynight', {
      get time() { return D ? D.t : 0; },
      set time(v) { if (D) { D.t = Math.max(0, Number(v) || 0); step(0); } },
      get phase() { return D && D.state ? D.state.phase : 'day'; },
      get darkness() { return D && D.state && D.ctx.engine.mode === 'play' && D.settings.enabled ? D.state.darkness : 0; },
      get isNight() { return !!(D && D.state && D.state.darkness > 0.5 && D.ctx.engine.mode === 'play'); },
      get state() { return D && D.state ? { ...D.state } : null; },
      setPhase: (phase, f) => setPhase(phase, f),
      skipToMorning: () => setPhase('dawn'),
    });

    ctx.on('engine:update', ({ dt, mode }) => { if (mode === 'play') step(dt); });
    ctx.on('engine:mode', ({ mode }) => {
      if (mode === 'play') { D.phase = null; D.t = 0; setPhase(D.settings.startPhase); }
      else { D.state = null; restoreEditLighting(); }
    });
    ctx.on('survival:slept', () => {
      if (!D.state || (D.state.phase !== 'night' && D.state.phase !== 'dusk')) return;
      setPhase('dawn');
      banner('😴 Bonne nuit… Le jour se lève !', 3);
    });
    ctx.on('game:save', ({ state }) => { state.daynight = { t: D.t }; });
    ctx.on('game:load', ({ state }) => {
      const s = state && state.daynight;
      if (s && Number.isFinite(s.t)) { D.t = Math.max(0, s.t); D.phase = null; step(0); }
    });
  },

  onSettingsChange(settings) {
    if (!D) return;
    D.settings = settings;
    if (D.ctx.engine.mode === 'play') { if (settings.enabled) step(0); else { D.state = null; restoreEditLighting(); } }
  },

  teardown(ctx) {
    if (!D) return;
    restoreEditLighting();
    D.hud.remove();
    D.doc.adoptedStyleSheets = D.doc.adoptedStyleSheets.filter((s) => s !== D.sheet);
    ctx.engine.services.delete('daynight');
    D = null;
  },
};
