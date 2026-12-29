// plugins/audio.js — Effets sonores et musique.
//
// Tout est synthétisé avec Web Audio (aucun fichier) : bruitages procéduraux branchés sur les signaux du moteur,
// musique chiptune générée par biome (séquenceur à anticipation, changement de thème à la mesure).
// Chaque son, et la musique, peut être remplacé par un fichier importé (onglet « Son ») : stocké dans IndexedDB
// sur l'appareil, rejoué à la place du son intégré.
// iPad / Safari : le son ne démarre qu'après un premier geste (toucher ou touche) ; le plugin le déverrouille seul.
//
// Graphe : sources → bus sfx / bus musique → maître → compresseur → sortie.

/** Sons intégrés : nom → libellé (onglet Son). */
export const SOUNDS = Object.freeze({
  jump: 'Saut', hit: 'Coup porté', hurt: 'Blessure', kill: 'Monstre vaincu', coin: 'Objet ramassé', chop: 'Récolte (coup)',
  harvest: 'Récolte terminée', dig: 'Creuser', build: 'Bâtir', splash: 'Plongeon', boat: 'Monter en bateau', bolt: 'Éclair (baguette)',
  block: 'Parade au bouclier', craft: 'Fabrication', levelup: 'Niveau gagné', heal: 'Soin', slime: 'Eau changée en slime',
  slime_pick: 'Gelée récoltée', sand: 'Sable mouvant', quake: 'Séisme', eruption: 'Éruption', save: 'Partie sauvegardée',
  death_hit: 'Mort (tas d’os)', death_lava: 'Mort (lave)', death_ice: 'Mort (gel)', cave: 'Entrée de grotte',
  meteor_warn: 'Météorite en approche', meteor_fall: 'Chute de météorite', meteor_impact: 'Impact de météorite', roar: 'Rugissement de dinosaure',
  mecha_on: 'Mécha : démarrage', mecha_off: 'Mécha : arrêt', mecha_step: 'Mécha : pas', mecha_punch: 'Mécha : coup de poing', mecha_hit: 'Mécha : choc sur le blindage', mecha_broken: 'Mécha : à plat',
  eat: 'Manger', cook: 'Cuisiner', sleep: 'Dormir', place: 'Poser une pièce', spell_fire: 'Sort de feu', spell_ice: 'Sort de glace', spell_bolt: 'Sort de foudre', spell_earth: 'Sort de terre', fizzle: 'Pas assez de mana', fuse: 'Fusion d’accessoires', boss_wake: 'Réveil d’un gardien', boss_hit: 'Attaque de gardien', boss_win: 'Gardien vaincu', resist: 'Coup sans effet',
  ability: 'Pouvoir d’avatar', freeze_breath: 'Souffle glacé', howl: 'Hurlement', pound: 'Rebond', chant: 'Rituel du chaman', convert: 'Conversion réussie', convert_fail: 'Rituel échoué', feast: 'Fête du village', hut: 'Hutte construite', leave: 'Un habitant s’en va', task: 'Tâche donnée',
  thunder: 'Éclair (tonnerre)', swing: 'Saut de branche', growl: 'Tigre qui bondit', robot_built: 'Robot construit', robot_gather: 'Ferraille rapportée', freedom: 'Peuple mécha indépendant',
});

/** Thèmes musicaux : gamme (demi-tons), tonique MIDI, tempo, timbres, densités. */
export const THEMES = Object.freeze({
  plaine: { bpm: 112, root: 60, scale: [0, 2, 4, 7, 9], lead: 'square', bass: 'triangle', density: 0.6, hat: 0.5, prog: [0, 3, 4, 0] },
  'forêt': { bpm: 96, root: 57, scale: [0, 2, 3, 5, 7, 10], lead: 'triangle', bass: 'triangle', density: 0.5, hat: 0.35, prog: [0, 5, 3, 4] },
  'désert': { bpm: 100, root: 62, scale: [0, 1, 4, 5, 7, 8, 10], lead: 'sawtooth', bass: 'triangle', density: 0.45, hat: 0.6, prog: [0, 1, 0, 5] },
  toundra: { bpm: 76, root: 64, scale: [0, 2, 3, 7, 8], lead: 'sine', bass: 'sine', density: 0.35, hat: 0.15, prog: [0, 4, 2, 3] },
  marais: { bpm: 84, root: 55, scale: [0, 3, 5, 6, 7, 10], lead: 'triangle', bass: 'square', density: 0.4, hat: 0.3, prog: [0, 2, 0, 4] },
  montagne: { bpm: 104, root: 59, scale: [0, 2, 4, 5, 7, 9, 11], lead: 'square', bass: 'triangle', density: 0.55, hat: 0.4, prog: [0, 4, 5, 3] },
  plage: { bpm: 120, root: 65, scale: [0, 2, 4, 7, 9], lead: 'square', bass: 'triangle', density: 0.65, hat: 0.55, prog: [0, 4, 3, 4] },
  savane: { bpm: 108, root: 58, scale: [0, 3, 5, 7, 10], lead: 'triangle', bass: 'square', density: 0.55, hat: 0.65, prog: [0, 2, 3, 0] },
  jungle: { bpm: 116, root: 57, scale: [0, 3, 5, 7, 10], lead: 'triangle', bass: 'square', density: 0.7, hat: 0.7, prog: [0, 3, 5, 3] },
  'cybernétique': { bpm: 124, root: 62, scale: [0, 2, 3, 7, 9], lead: 'square', bass: 'sawtooth', density: 0.6, hat: 0.75, prog: [0, 5, 3, 4] },
  grotte: { bpm: 70, root: 52, scale: [0, 1, 3, 7, 8], lead: 'sine', bass: 'triangle', density: 0.25, hat: 0.1, prog: [0, 1, 0, 4] },
});

const STEPS = 16;               // doubles-croches par mesure
const BARS = 4;
const LOOKAHEAD = 0.15;         // s programmées d'avance
const MAX_VOICES = 28;
const MAX_IMPORT = 8 * 1024 * 1024;
const DB_NAME = 'm25d-audio';
const DB_STORE = 'clips';

let A = null;

/* --------------------------------------------------------------- Utilitaires purs (testés) */
export const midiToHz = (m) => 440 * Math.pow(2, (m - 69) / 12);

function rng32(seed) {
  let s = seed >>> 0 || 0x9e3779b9;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };
}
function hashStr(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

/**
 * Partition d'un thème : 4 mesures × 16 pas. Déterministe (même thème → même musique).
 * Retourne { lead: (midi|null)[], bass: (midi|null)[], hat: number[] (0..1), kick: bool[] }.
 */
export function composeTheme(name, variant = 0) {
  const th = THEMES[name] || THEMES.plaine;
  const rnd = rng32(hashStr(name) ^ (variant * 0x85ebca6b));
  const n = STEPS * BARS;
  const lead = new Array(n).fill(null), bass = new Array(n).fill(null), hat = new Array(n).fill(0), kick = new Array(n).fill(false);
  const sc = th.scale, L = sc.length;
  const deg = (d, oct) => th.root + sc[((d % L) + L) % L] + 12 * (oct + Math.floor(d / L));
  let pos = L; // degré courant de la mélodie (octave 1)
  for (let bar = 0; bar < BARS; bar++) {
    const chord = th.prog[bar % th.prog.length];
    for (let s = 0; s < STEPS; s++) {
      const i = bar * STEPS + s;
      const strong = s % 4 === 0;
      if (rnd() < th.density * (strong ? 1.3 : 0.8)) {
        const r = rnd();
        pos += r < 0.35 ? 1 : r < 0.7 ? -1 : r < 0.85 ? 2 : -2;
        if (strong && rnd() < 0.5) pos = chord + L + (rnd() < 0.5 ? 0 : 2);   // retour vers l'accord sur les temps
        pos = Math.max(L - 2, Math.min(2 * L + 2, pos));
        lead[i] = deg(pos, 0);
      }
      if (s === 0 || s === 8) bass[i] = deg(chord, -1);
      else if ((s === 6 || s === 12) && rnd() < 0.6) bass[i] = deg(chord + 2, -1);
      else if (s === 14 && rnd() < 0.4) bass[i] = deg(chord + 4, -1);
      if (s % 2 === 0 && rnd() < th.hat) hat[i] = s % 4 === 0 ? 0.5 : 1;
      kick[i] = s === 0 || (s === 8 && th.bpm > 90) || (s === 10 && rnd() < 0.25);
    }
  }
  // La dernière note de la boucle retombe sur la tonique : la reprise s'enchaîne sans saut.
  lead[n - 4] = deg(L, 0);
  return { lead, bass, hat, kick };
}

/** Thème à jouer selon l'endroit (grotte prioritaire, sinon biome, sinon plaine). */
export function themeFor(biome, inCave) {
  if (inCave) return 'grotte';
  return biome && THEMES[biome] ? biome : 'plaine';
}

/* --------------------------------------------------------------- Stockage des sons importés (IndexedDB) */
function idbOpen() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB indisponible')); return; }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(DB_STORE)) req.result.createObjectStore(DB_STORE); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB refusé'));
  });
}
function idbTx(mode, fn) {
  return idbOpen().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, mode);
    const store = tx.objectStore(DB_STORE);
    let out;
    Promise.resolve(fn(store)).then((v) => { out = v; });
    tx.oncomplete = () => { db.close(); resolve(out); };
    tx.onerror = tx.onabort = () => { db.close(); reject(tx.error || new Error('transaction annulée')); };
  }));
}
const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
async function idbAll() {
  return idbTx('readonly', async (st) => {
    const keys = await reqP(st.getAllKeys());
    const vals = await reqP(st.getAll());
    return keys.map((k, i) => [k, vals[i]]);
  });
}
const idbPut = (key, val) => idbTx('readwrite', (st) => reqP(st.put(val, key)));
const idbDel = (key) => idbTx('readwrite', (st) => reqP(st.delete(key)));

/* --------------------------------------------------------------- Contexte audio */
function ensureContext() {
  if (A.ac) return A.ac;
  const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!AC) return null;
  const ac = new AC({ latencyHint: 'interactive' });
  const comp = ac.createDynamicsCompressor();
  comp.threshold.value = -14; comp.knee.value = 12; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.18;
  const master = ac.createGain(), sfx = ac.createGain(), music = ac.createGain();
  sfx.connect(master); music.connect(master); master.connect(comp); comp.connect(ac.destination);
  const noise = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
  const d = noise.getChannelData(0);
  let s = 22222;
  for (let i = 0; i < d.length; i++) { s = (s * 1103515245 + 12345) >>> 0; d[i] = (s / 2147483648) - 1; }
  A.ac = ac; A.bus = { master, sfx, music }; A.noise = noise;
  applyVolumes(true);
  decodePending();
  return ac;
}

function unlock() {
  const ac = ensureContext();
  if (!ac) return;
  if (ac.state !== 'running') ac.resume().catch(() => {});
  // Safari (iOS) : jouer un tampon muet dans le geste valide la sortie audio.
  const b = ac.createBuffer(1, 1, ac.sampleRate);
  const src = ac.createBufferSource();
  src.buffer = b; src.connect(ac.destination); src.start(0);
  if (!A.unlocked) {
    A.unlocked = true;
    A.ctx.signals.emit('audio:unlocked', {});
    updateMusic(true);
  }
}

function applyVolumes(instant = false) {
  if (!A.ac) return;
  const st = A.settings, t = A.ac.currentTime;
  const set = (g, v) => { if (instant) g.gain.setValueAtTime(v, t); else g.gain.setTargetAtTime(v, t, 0.05); };
  set(A.bus.master, st.muted ? 0 : st.master);
  set(A.bus.sfx, st.sfx);
  set(A.bus.music, st.music * (A.ctx.engine.paused ? 0.35 : 1));
}

/* --------------------------------------------------------------- Synthèse */
function envGain(t, attack, dur, vol, out) {
  const g = A.ac.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + dur);
  g.connect(out);
  return g;
}
function tone(out, t, { type = 'square', f0, f1 = f0, dur = 0.15, vol = 0.3, attack = 0.004, delay = 0 }) {
  const t0 = t + delay;
  const o = A.ac.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f0, t0);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + attack + dur);
  o.connect(envGain(t0, attack, dur, vol, out));
  o.start(t0);
  o.stop(t0 + attack + dur + 0.03);
  return t0 + attack + dur;
}
function noise(out, t, { dur = 0.2, vol = 0.3, filter = 'bandpass', f0 = 1200, f1 = f0, q = 1, attack = 0.003, delay = 0 }) {
  const t0 = t + delay;
  const src = A.ac.createBufferSource();
  src.buffer = A.noise;
  src.loop = true;
  const f = A.ac.createBiquadFilter();
  f.type = filter; f.Q.value = q;
  f.frequency.setValueAtTime(f0, t0);
  if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + attack + dur);
  src.connect(f).connect(envGain(t0, attack, dur, vol, out));
  src.start(t0, Math.random() * 0.5);
  src.stop(t0 + attack + dur + 0.03);
  return t0 + attack + dur;
}
const arp = (out, t, notes, step, opts) => { let end = t; notes.forEach((m, i) => { end = tone(out, t, { ...opts, f0: midiToHz(m), delay: i * step }); }); return end; };

/** Recettes : (sortie, instant, variation 0..1) → instant de fin. */
const RECIPES = {
  jump: (o, t, v) => tone(o, t, { type: 'square', f0: 280 + v * 40, f1: 620, dur: 0.12, vol: 0.18 }),
  hit: (o, t, v) => { noise(o, t, { dur: 0.08, vol: 0.35, f0: 2400, f1: 700, q: 0.8 }); return tone(o, t, { type: 'square', f0: 220 + v * 60, f1: 90, dur: 0.09, vol: 0.2 }); },
  hurt: (o, t) => { tone(o, t, { type: 'sawtooth', f0: 420, f1: 120, dur: 0.25, vol: 0.25 }); return noise(o, t, { dur: 0.12, vol: 0.2, filter: 'lowpass', f0: 1800, f1: 300 }); },
  kill: (o, t) => { noise(o, t, { dur: 0.25, vol: 0.3, filter: 'lowpass', f0: 3000, f1: 200 }); return arp(o, t + 0.05, [72, 67, 60], 0.06, { type: 'square', dur: 0.07, vol: 0.14 }); },
  coin: (o, t) => arp(o, t, [83, 88], 0.07, { type: 'square', dur: 0.1, vol: 0.16 }),
  chop: (o, t, v) => { noise(o, t, { dur: 0.06, vol: 0.4, f0: 900 + v * 400, q: 3 }); return tone(o, t, { type: 'triangle', f0: 180, f1: 120, dur: 0.06, vol: 0.25 }); },
  harvest: (o, t) => arp(o, t, [67, 71, 74, 79], 0.055, { type: 'triangle', dur: 0.09, vol: 0.2 }),
  dig: (o, t, v) => { noise(o, t, { dur: 0.16, vol: 0.4, filter: 'lowpass', f0: 700 + v * 200, f1: 160, q: 1.4 }); return tone(o, t, { type: 'sine', f0: 110, f1: 55, dur: 0.12, vol: 0.3 }); },
  build: (o, t) => { tone(o, t, { type: 'square', f0: 330, dur: 0.05, vol: 0.14 }); noise(o, t, { dur: 0.05, vol: 0.25, f0: 2000, q: 2 }); return tone(o, t, { type: 'triangle', f0: 160, f1: 140, dur: 0.1, vol: 0.3, delay: 0.04 }); },
  splash: (o, t) => { noise(o, t, { dur: 0.35, vol: 0.45, filter: 'bandpass', f0: 2600, f1: 500, q: 0.7 }); return noise(o, t, { dur: 0.2, vol: 0.2, filter: 'highpass', f0: 3500, delay: 0.05 }); },
  boat: (o, t) => { noise(o, t, { dur: 0.3, vol: 0.25, filter: 'lowpass', f0: 1200, f1: 300 }); return arp(o, t, [60, 64, 67], 0.08, { type: 'triangle', dur: 0.12, vol: 0.16 }); },
  bolt: (o, t) => { noise(o, t, { dur: 0.22, vol: 0.35, filter: 'highpass', f0: 6000, f1: 1500 }); return tone(o, t, { type: 'sawtooth', f0: 1400, f1: 180, dur: 0.22, vol: 0.18 }); },
  block: (o, t) => { tone(o, t, { type: 'square', f0: 1250, f1: 1100, dur: 0.12, vol: 0.12 }); tone(o, t, { type: 'square', f0: 1873, dur: 0.1, vol: 0.06 }); return noise(o, t, { dur: 0.05, vol: 0.3, f0: 4000, q: 4 }); },
  craft: (o, t) => { noise(o, t, { dur: 0.05, vol: 0.25, f0: 1500, q: 3 }); noise(o, t, { dur: 0.05, vol: 0.25, f0: 1500, q: 3, delay: 0.12 }); return arp(o, t + 0.22, [72, 76, 79, 84], 0.05, { type: 'square', dur: 0.08, vol: 0.13 }); },
  levelup: (o, t) => arp(o, t, [60, 64, 67, 72, 76, 79, 84], 0.06, { type: 'square', dur: 0.1, vol: 0.14 }),
  heal: (o, t) => arp(o, t, [76, 79, 83], 0.09, { type: 'sine', dur: 0.18, vol: 0.2 }),
  slime: (o, t) => { for (let i = 0; i < 5; i++) tone(o, t, { type: 'sine', f0: 140 + i * 40, f1: 420 + i * 60, dur: 0.09, vol: 0.18, delay: i * 0.07 }); return noise(o, t, { dur: 0.4, vol: 0.15, filter: 'lowpass', f0: 600, f1: 200 }); },
  slime_pick: (o, t) => { tone(o, t, { type: 'sine', f0: 260, f1: 520, dur: 0.08, vol: 0.2 }); return tone(o, t, { type: 'sine', f0: 390, f1: 780, dur: 0.06, vol: 0.14, delay: 0.07 }); },
  sand: (o, t) => noise(o, t, { dur: 0.5, vol: 0.18, filter: 'lowpass', f0: 500, f1: 150, attack: 0.1 }),
  quake: (o, t) => { tone(o, t, { type: 'sine', f0: 48, f1: 32, dur: 1.6, vol: 0.5, attack: 0.15 }); return noise(o, t, { dur: 1.6, vol: 0.4, filter: 'lowpass', f0: 220, f1: 80, attack: 0.2 }); },
  eruption: (o, t) => { noise(o, t, { dur: 1.2, vol: 0.55, filter: 'lowpass', f0: 1500, f1: 120, attack: 0.02 }); return tone(o, t, { type: 'sawtooth', f0: 70, f1: 35, dur: 1.2, vol: 0.3 }); },
  save: (o, t) => arp(o, t, [72, 79], 0.1, { type: 'triangle', dur: 0.15, vol: 0.16 }),
  death_hit: (o, t) => { noise(o, t, { dur: 0.3, vol: 0.3, f0: 1600, f1: 400, q: 1.5 }); for (let i = 0; i < 4; i++) tone(o, t, { type: 'square', f0: 900 - i * 120, dur: 0.04, vol: 0.12, delay: 0.25 + i * 0.09 }); return arp(o, t + 0.7, [67, 63, 60, 55], 0.16, { type: 'triangle', dur: 0.2, vol: 0.2 }); },
  death_lava: (o, t) => { noise(o, t, { dur: 0.9, vol: 0.45, filter: 'lowpass', f0: 2500, f1: 150 }); tone(o, t, { type: 'sawtooth', f0: 300, f1: 40, dur: 1, vol: 0.25 }); return arp(o, t + 0.9, [62, 58, 55, 50], 0.16, { type: 'triangle', dur: 0.2, vol: 0.2 }); },
  death_ice: (o, t) => { for (let i = 0; i < 6; i++) tone(o, t, { type: 'sine', f0: 2000 + i * 330, dur: 0.12, vol: 0.08, delay: i * 0.05 }); noise(o, t, { dur: 0.25, vol: 0.25, filter: 'highpass', f0: 5000, delay: 0.3 }); return arp(o, t + 0.7, [71, 67, 64, 59], 0.16, { type: 'sine', dur: 0.22, vol: 0.2 }); },
  meteor_warn: (o, t) => { for (let i = 0; i < 3; i++) tone(o, t, { type: 'square', f0: 880, f1: 660, dur: 0.12, vol: 0.12, delay: i * 0.22 }); return t + 0.7; },
  meteor_fall: (o, t) => { noise(o, t, { dur: 1.7, vol: 0.35, filter: 'bandpass', f0: 600, f1: 2400, q: 1.2, attack: 0.3 }); return tone(o, t, { type: 'sawtooth', f0: 900, f1: 160, dur: 1.7, vol: 0.1, attack: 0.2 }); },
  meteor_impact: (o, t) => { noise(o, t, { dur: 1.4, vol: 0.7, filter: 'lowpass', f0: 2600, f1: 90 }); tone(o, t, { type: 'sine', f0: 90, f1: 28, dur: 1.2, vol: 0.6 }); return noise(o, t, { dur: 0.6, vol: 0.3, filter: 'highpass', f0: 3000, delay: 0.05 }); },
  roar: (o, t, v) => { tone(o, t, { type: 'sawtooth', f0: 160 + v * 40, f1: 70, dur: 0.9, vol: 0.28, attack: 0.08 }); tone(o, t, { type: 'square', f0: 240 + v * 50, f1: 110, dur: 0.8, vol: 0.12, attack: 0.1 }); return noise(o, t, { dur: 0.9, vol: 0.25, filter: 'bandpass', f0: 700, f1: 300, q: 2, attack: 0.08 }); },
  mecha_on: (o, t) => { tone(o, t, { type: 'sawtooth', f0: 60, f1: 240, dur: 0.5, vol: 0.2, attack: 0.05 }); return arp(o, t + 0.5, [60, 67, 72], 0.07, { type: 'square', dur: 0.08, vol: 0.12 }); },
  mecha_off: (o, t) => tone(o, t, { type: 'sawtooth', f0: 240, f1: 50, dur: 0.5, vol: 0.18 }),
  mecha_step: (o, t, v) => { tone(o, t, { type: 'sine', f0: 70 + v * 10, f1: 40, dur: 0.14, vol: 0.35 }); return noise(o, t, { dur: 0.06, vol: 0.15, f0: 1800, q: 4 }); },
  mecha_punch: (o, t) => { noise(o, t, { dur: 0.18, vol: 0.5, filter: 'lowpass', f0: 1600, f1: 200 }); return tone(o, t, { type: 'square', f0: 200, f1: 60, dur: 0.16, vol: 0.25 }); },
  mecha_hit: (o, t) => { tone(o, t, { type: 'square', f0: 620, f1: 520, dur: 0.15, vol: 0.12 }); tone(o, t, { type: 'square', f0: 931, dur: 0.12, vol: 0.06 }); return noise(o, t, { dur: 0.08, vol: 0.3, f0: 3000, q: 3 }); },
  eat: (o, t) => { for (let i = 0; i < 3; i++) noise(o, t, { dur: 0.05, vol: 0.2, f0: 1400, q: 2, delay: i * 0.11 }); return t + 0.4; },
  cook: (o, t) => { noise(o, t, { dur: 0.8, vol: 0.18, filter: 'highpass', f0: 3000, attack: 0.1 }); return arp(o, t + 0.5, [72, 79], 0.1, { type: 'triangle', dur: 0.12, vol: 0.12 }); },
  sleep: (o, t) => arp(o, t, [67, 64, 60, 55], 0.25, { type: 'sine', dur: 0.3, vol: 0.12 }),
  place: (o, t) => { noise(o, t, { dur: 0.08, vol: 0.3, f0: 700, q: 2 }); return tone(o, t, { type: 'sine', f0: 180, f1: 90, dur: 0.12, vol: 0.2 }); },
  spell_fire: (o, t) => { noise(o, t, { dur: 0.45, vol: 0.35, filter: 'lowpass', f0: 2500, f1: 400, attack: 0.02 }); return tone(o, t, { type: 'sawtooth', f0: 220, f1: 90, dur: 0.35, vol: 0.12 }); },
  spell_ice: (o, t) => { tone(o, t, { type: 'sine', f0: 1800, f1: 2600, dur: 0.25, vol: 0.1 }); return noise(o, t, { dur: 0.3, vol: 0.2, filter: 'highpass', f0: 4000 }); },
  spell_bolt: (o, t) => { noise(o, t, { dur: 0.25, vol: 0.5, filter: 'highpass', f0: 1500 }); return tone(o, t, { type: 'square', f0: 120, f1: 60, dur: 0.3, vol: 0.18 }); },
  spell_earth: (o, t) => { tone(o, t, { type: 'sine', f0: 90, f1: 40, dur: 0.5, vol: 0.45 }); return noise(o, t, { dur: 0.4, vol: 0.3, filter: 'lowpass', f0: 900, f1: 150 }); },
  fizzle: (o, t) => tone(o, t, { type: 'square', f0: 300, f1: 150, dur: 0.15, vol: 0.08 }),
  fuse: (o, t) => arp(o, t, [72, 76, 79, 84, 88], 0.06, { type: 'triangle', dur: 0.12, vol: 0.14 }),
  boss_wake: (o, t) => { tone(o, t, { type: 'sawtooth', f0: 55, f1: 80, dur: 1.2, vol: 0.3, attack: 0.2 }); return arp(o, t + 0.4, [45, 48, 51], 0.25, { type: 'square', dur: 0.3, vol: 0.12 }); },
  boss_hit: (o, t) => { noise(o, t, { dur: 0.5, vol: 0.5, filter: 'lowpass', f0: 1800, f1: 120 }); return tone(o, t, { type: 'sine', f0: 70, f1: 35, dur: 0.5, vol: 0.4 }); },
  boss_win: (o, t) => arp(o, t, [60, 64, 67, 72, 67, 72, 76, 79, 84], 0.11, { type: 'square', dur: 0.14, vol: 0.12 }),
  resist: (o, t) => tone(o, t, { type: 'square', f0: 900, f1: 880, dur: 0.06, vol: 0.06 }),
  ability: (o, t) => arp(o, t, [72, 76, 79], 0.05, { type: 'triangle', dur: 0.09, vol: 0.14 }),
  freeze_breath: (o, t) => { noise(o, t, { dur: 0.7, vol: 0.3, filter: 'highpass', f0: 2500, f1: 5000, attack: 0.05 }); return tone(o, t, { type: 'sine', f0: 1400, f1: 1900, dur: 0.6, vol: 0.06 }); },
  howl: (o, t) => tone(o, t, { type: 'sawtooth', f0: 330, f1: 560, dur: 0.9, vol: 0.12, attack: 0.15 }),
  pound: (o, t) => { tone(o, t, { type: 'sine', f0: 140, f1: 45, dur: 0.3, vol: 0.45 }); return noise(o, t, { dur: 0.2, vol: 0.3, filter: 'lowpass', f0: 1200, f1: 200 }); },
  chant: (o, t) => { tone(o, t, { type: 'triangle', f0: 220, dur: 0.6, vol: 0.12, attack: 0.1 }); return tone(o, t, { type: 'triangle', f0: 330, dur: 0.6, vol: 0.08, attack: 0.1, delay: 0.3 }); },
  convert: (o, t) => arp(o, t, [60, 64, 67, 72, 76], 0.08, { type: 'triangle', dur: 0.14, vol: 0.16 }),
  convert_fail: (o, t) => arp(o, t, [64, 60], 0.14, { type: 'triangle', dur: 0.16, vol: 0.12 }),
  feast: (o, t) => arp(o, t, [67, 72, 76, 72, 79, 84], 0.1, { type: 'square', dur: 0.1, vol: 0.1 }),
  hut: (o, t) => { for (let i = 0; i < 3; i++) noise(o, t, { dur: 0.06, vol: 0.35, f0: 900, q: 3, delay: i * 0.16 }); return t + 0.6; },
  leave: (o, t) => arp(o, t, [67, 63, 60, 55], 0.16, { type: 'sine', dur: 0.2, vol: 0.12 }),
  task: (o, t) => tone(o, t, { type: 'square', f0: 660, f1: 880, dur: 0.08, vol: 0.08 }),
  mecha_broken: (o, t) => { noise(o, t, { dur: 0.6, vol: 0.4, filter: 'lowpass', f0: 2000, f1: 200 }); return arp(o, t + 0.2, [55, 51, 48, 43], 0.12, { type: 'square', dur: 0.12, vol: 0.13 }); },
  thunder: (o, t) => { noise(o, t, { dur: 0.12, vol: 0.6, filter: 'highpass', f0: 2500, f1: 1200 }); tone(o, t, { type: 'sawtooth', f0: 110, f1: 40, dur: 1.1, vol: 0.25, delay: 0.05 }); return noise(o, t, { dur: 1.3, vol: 0.45, filter: 'lowpass', f0: 900, f1: 60, attack: 0.05, delay: 0.08 }); },
  swing: (o, t) => noise(o, t, { dur: 0.35, vol: 0.22, filter: 'bandpass', f0: 500, f1: 1800, q: 1.4, attack: 0.08 }),
  growl: (o, t) => { tone(o, t, { type: 'sawtooth', f0: 140, f1: 95, dur: 0.5, vol: 0.18, attack: 0.05 }); return noise(o, t, { dur: 0.5, vol: 0.16, filter: 'bandpass', f0: 500, f1: 300, q: 2, attack: 0.05 }); },
  robot_built: (o, t) => { tone(o, t, { type: 'square', f0: 220, f1: 440, dur: 0.2, vol: 0.12 }); return arp(o, t + 0.2, [67, 72, 79], 0.08, { type: 'square', dur: 0.08, vol: 0.12 }); },
  robot_gather: (o, t) => { tone(o, t, { type: 'square', f0: 660, dur: 0.05, vol: 0.08 }); return tone(o, t, { type: 'square', f0: 880, dur: 0.05, vol: 0.08, delay: 0.07 }); },
  freedom: (o, t) => arp(o, t, [60, 64, 67, 72, 67, 72, 76, 79], 0.1, { type: 'square', dur: 0.14, vol: 0.14 }),
  cave: (o, t) => { tone(o, t, { type: 'sine', f0: 196, dur: 0.6, vol: 0.12, attack: 0.08 }); return tone(o, t, { type: 'sine', f0: 293.7, dur: 0.6, vol: 0.08, attack: 0.08, delay: 0.15 }); },
};

/** Joue un son (importé s'il existe, sinon intégré). Retourne true si un son a été programmé. */
function play(name, { volume = 1, rate = 1 } = {}) {
  if (!A || A.settings.muted || A.settings.sfx <= 0) return false;
  const ac = A.ac;
  if (!ac || ac.state !== 'running') return false;
  const now = ac.currentTime;
  const last = A.last.get(name) || 0;
  if (now - last < 0.045) return false;                       // anti-rafale par son
  A.voices = A.voices.filter((e) => e > now);
  if (A.voices.length >= MAX_VOICES) return false;
  A.last.set(name, now);
  const out = ac.createGain();
  out.gain.value = Math.max(0, Math.min(2, volume));
  out.connect(A.bus.sfx);
  const custom = A.buffers.get(name);
  let end;
  if (custom) {
    const src = ac.createBufferSource();
    src.buffer = custom;
    src.playbackRate.value = rate;
    src.connect(out);
    src.start(now);
    end = now + custom.duration / rate;
  } else {
    const r = RECIPES[name];
    if (!r) { out.disconnect(); return false; }
    end = r(out, now, Math.random());
  }
  A.voices.push(end);
  setTimeout(() => out.disconnect(), Math.max(0, (end - now) * 1000 + 200));
  A.ctx.signals.emit('audio:played', { name, custom: !!custom });
  return true;
}

/* --------------------------------------------------------------- Musique */
function musicWanted() {
  const { engine } = A.ctx;
  return A.settings.musicOn && !A.settings.muted && A.settings.music > 0 && engine.mode === 'play' && A.unlocked && !document.hidden;
}

function currentTheme() {
  const { engine } = A.ctx;
  const pl = engine.findByTag('player');
  const ter = engine.services.get('terrain');
  if (!pl || !ter || !ter.biomeAt) return 'plaine';
  const p = pl.position;
  return themeFor(ter.biomeAt(p[0], p[2]), ter.inCave ? ter.inCave(p[0], p[2], p[1] + 0.3) : false);
}

function startMusic() {
  const M = A.musicState;
  if (M.running) return;
  const ac = ensureContext();
  if (!ac) return;
  M.running = true;
  M.theme = currentTheme();
  M.pending = null;
  M.score = composeTheme(M.theme, M.variant);
  M.step = 0;
  M.next = ac.currentTime + 0.08;
  const custom = A.buffers.get('music');
  if (custom) {
    const src = ac.createBufferSource();
    src.buffer = custom; src.loop = true; src.connect(A.bus.music); src.start(M.next);
    M.loop = src;
  } else {
    M.timer = setInterval(tickMusic, 30);
    tickMusic();
  }
  A.ctx.signals.emit('audio:music', { theme: custom ? 'importée' : M.theme });
}

function stopMusic() {
  const M = A.musicState;
  if (!M.running) return;
  M.running = false;
  if (M.timer) { clearInterval(M.timer); M.timer = null; }
  if (M.loop) { try { M.loop.stop(); } catch { /* déjà arrêtée */ } M.loop.disconnect(); M.loop = null; }
}

function noteVoice(t, midi, dur, type, vol) {
  const o = A.ac.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(midiToHz(midi), t);
  const g = A.ac.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
  g.gain.setTargetAtTime(vol * 0.55, t + 0.02, 0.05);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(A.bus.music);
  o.start(t); o.stop(t + dur + 0.02);
}

function tickMusic() {
  const M = A.musicState;
  if (!M.running || !A.ac) return;
  const ac = A.ac;
  // Le monde a dérivé : on rattrape sans rejouer un paquet de notes en retard.
  if (M.next < ac.currentTime - 0.25) M.next = ac.currentTime + 0.05;
  while (M.next < ac.currentTime + LOOKAHEAD) {
    const th = THEMES[M.theme];
    const sd = 60 / th.bpm / 4;
    const n = STEPS * BARS;
    const i = M.step % n;
    if (i % STEPS === 0 && M.pending && M.pending !== M.theme) {   // changement de thème à la mesure
      M.theme = M.pending; M.pending = null;
      M.score = composeTheme(M.theme, M.variant);
      A.ctx.signals.emit('audio:music', { theme: M.theme });
      continue;
    }
    if (i === 0 && M.step > 0 && M.step % (n * 2) === 0) { M.variant = (M.variant + 1) % 3; M.score = composeTheme(M.theme, M.variant); }
    const S = M.score, t = M.next;
    if (S.lead[i] !== null) noteVoice(t, S.lead[i], sd * (S.lead[(i + 1) % n] === null ? 1.8 : 0.95), th.lead, th.lead === 'sine' ? 0.12 : 0.07);
    if (S.bass[i] !== null) noteVoice(t, S.bass[i], sd * 3.5, th.bass, th.bass === 'square' ? 0.06 : 0.14);
    if (S.hat[i] > 0) noise(A.bus.music, t, { dur: 0.03, vol: 0.05 * S.hat[i], filter: 'highpass', f0: 7000, attack: 0.001 });
    if (S.kick[i]) tone(A.bus.music, t, { type: 'sine', f0: 140, f1: 45, dur: 0.12, vol: 0.22, attack: 0.002 });
    M.next += sd;
    M.step++;
  }
}

function updateMusic(force = false) {
  if (!A) return;
  const want = musicWanted();
  const M = A.musicState;
  if (want && !M.running) startMusic();
  else if (!want && M.running) stopMusic();
  else if (want && force && M.running) { stopMusic(); startMusic(); }
  if (M.running && !M.loop) {
    const th = currentTheme();
    if (th !== M.theme) M.pending = th;
  }
}

/* --------------------------------------------------------------- Sons importés */
async function decodeClip(key, rec) {
  if (!A.ac) { A.pending.set(key, rec); return; }
  try {
    const buf = await A.ac.decodeAudioData(rec.data.slice(0));
    A.buffers.set(key, buf);
    A.meta.set(key, { name: rec.name, duration: buf.duration });
  } catch (err) {
    A.meta.set(key, { name: rec.name, error: 'format non lu par ce navigateur' });
    A.ctx.engine.log?.(`audio : « ${rec.name} » illisible (${err && err.message ? err.message : err})`);
  }
  renderTab();
  if (key === 'music') updateMusic(true);
}
function decodePending() { for (const [k, rec] of A.pending) decodeClip(k, rec); A.pending.clear(); }

async function loadStored() {
  try {
    for (const [key, rec] of await idbAll()) {
      if (!rec || !(rec.data instanceof ArrayBuffer)) continue;
      A.meta.set(key, { name: rec.name });
      decodeClip(key, rec);
    }
    A.storage = true;
  } catch {
    A.storage = false;      // navigation privée, etc. : les imports restent pour la session
  }
  renderTab();
}

async function importFile(key, file) {
  if (!file) return;
  if (file.size > MAX_IMPORT) { A.note = `« ${file.name} » dépasse 8 Mo.`; renderTab(); return; }
  const data = await file.arrayBuffer();
  const rec = { name: file.name, type: file.type, data };
  if (A.storage) { try { await idbPut(key, rec); } catch { A.note = 'Stockage refusé : le son ne restera que pour cette session.'; } }
  ensureContext();
  await decodeClip(key, rec);
  A.ctx.signals.emit('audio:imported', { key, name: file.name });
}

async function resetClip(key) {
  A.buffers.delete(key); A.meta.delete(key); A.pending.delete(key);
  if (A.storage) { try { await idbDel(key); } catch { /* rien à effacer */ } }
  renderTab();
  if (key === 'music') updateMusic(true);
}

/* --------------------------------------------------------------- Onglet « Son » */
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
.m25d-audio{display:grid;gap:8px;font:12px/1.35 "IBM Plex Mono",ui-monospace,Consolas,monospace}
.m25d-audio .row{display:grid;grid-template-columns:1fr auto auto auto;gap:4px;align-items:center}
.m25d-audio .row .lbl{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.m25d-audio .row .lbl small{opacity:.65;display:block}
.m25d-audio .vol{display:grid;grid-template-columns:7em 1fr 3em;gap:6px;align-items:center}
.m25d-audio button{min-height:30px;min-width:30px}
.m25d-audio .note{opacity:.75}
.m25d-audio h4{margin:6px 0 0}
`;

function renderTab() {
  if (!A || !A.tab) return;
  const doc = A.tab.ownerDocument;
  const st = A.settings;
  const setS = (patch) => A.ctx.registry.setSettings('audio', patch);
  const slider = (label, key) => {
    const out = el(doc, 'span', {}, `${Math.round(st[key] * 100)}%`);
    const inp = el(doc, 'input', { type: 'range', min: 0, max: 1, step: 0.05, value: st[key], 'aria-label': label,
      on: { input: (e) => { out.textContent = `${Math.round(e.target.value * 100)}%`; setS({ [key]: Number(e.target.value) }); } } });
    return el(doc, 'label', { class: 'vol' }, label, inp, out);
  };
  const row = (key, label) => {
    const m = A.meta.get(key);
    const file = el(doc, 'input', { type: 'file', accept: 'audio/*,.mp3,.ogg,.wav,.m4a', hidden: true,
      on: { change: (e) => { importFile(key, e.target.files[0]); e.target.value = ''; } } });
    const sub = m ? (m.error ? `⚠ ${m.name} : ${m.error}` : `importé : ${m.name}`) : 'intégré';
    return el(doc, 'div', { class: 'row' },
      el(doc, 'span', { class: 'lbl', title: label }, label, el(doc, 'small', {}, sub)),
      el(doc, 'button', { type: 'button', title: 'Écouter', 'aria-label': `Écouter ${label}`,
        on: { click: () => { unlock(); if (key === 'music') updateMusic(true); else play(key); } } }, '▶'),
      el(doc, 'button', { type: 'button', title: 'Importer un fichier son', 'aria-label': `Importer ${label}`, on: { click: () => file.click() } }, '⤓'),
      el(doc, 'button', { type: 'button', title: 'Revenir au son intégré', 'aria-label': `Réinitialiser ${label}`, disabled: !m, on: { click: () => resetClip(key) } }, '↺'),
      file);
  };
  const state = !A.ac ? 'en attente du premier geste (toucher, clic ou touche)' : A.ac.state === 'running' ? 'actif' : A.ac.state;
  A.tab.replaceChildren(
    el(doc, 'div', { class: 'note' }, `Son : ${state}. Musique : ${A.musicState.running ? (A.musicState.loop ? 'importée' : `thème ${A.musicState.theme}`) : 'à l’arrêt (joue en mode Play)'}.`),
    el(doc, 'label', {}, el(doc, 'input', { type: 'checkbox', checked: st.muted, on: { change: (e) => setS({ muted: e.target.checked }) } }), ' Couper tout le son (touche M)'),
    el(doc, 'label', {}, el(doc, 'input', { type: 'checkbox', checked: st.musicOn, on: { change: (e) => setS({ musicOn: e.target.checked }) } }), ' Musique par biome'),
    slider('Général', 'master'), slider('Effets', 'sfx'), slider('Musique', 'music'),
    A.note ? el(doc, 'div', { class: 'note' }, A.note) : null,
    !A.storage ? el(doc, 'div', { class: 'note' }, 'Stockage local indisponible : les sons importés ne resteront que pour cette session.') : null,
    el(doc, 'h4', {}, 'Musique'),
    row('music', 'Musique (remplace les thèmes, en boucle)'),
    el(doc, 'h4', {}, 'Effets'),
    ...Object.entries(SOUNDS).map(([k, label]) => row(k, label)),
  );
}

/* --------------------------------------------------------------- Branchement sur les signaux */
const SIGNAL_MAP = [
  ['player:jump', 'jump'], ['rpg:hit', 'hit'], ['rpg:damage', 'hurt'], ['rpg:kill', 'kill'], ['item:collected', 'coin'],
  ['rpg:harvest-hit', 'chop'], ['rpg:harvest', 'harvest'], ['hero:dig', 'dig'], ['hero:build', 'build'], ['terrain:built', 'build'],
  ['player:swim-start', 'splash'], ['player:boat-start', 'boat'], ['rpg:cast', 'bolt'], ['hero:block', 'block'], ['rpg:blocked', 'block'],
  ['craft:done', 'craft'], ['rpg:levelup', 'levelup'], ['rpg:heal', 'heal'], ['bestiary:slime-water', 'slime'],
  ['bestiary:slime-harvest', 'slime_pick'], ['terrain:quicksand', 'sand'], ['world:quake-start', 'quake'], ['world:eruption', 'eruption'],
  ['volcano:erupt', 'eruption'], ['game:saved', 'save'], ['terrain:cave-enter', 'cave'],
  ['meteor:incoming', 'meteor_warn'], ['meteor:fall', 'meteor_fall'], ['meteor:impact', 'meteor_impact'], ['meteor:dino', 'roar'],
  ['mecha:enter', 'mecha_on'], ['mecha:exit', 'mecha_off'], ['mecha:step', 'mecha_step'], ['mecha:punch', 'mecha_punch'],
  ['mecha:damage', 'mecha_hit'], ['mecha:broken', 'mecha_broken'],
  ['avatar:ability', 'ability'], ['avatar:howl', 'howl'], ['avatar:pound', 'pound'],
  ['village:converted', 'convert'], ['village:convert-failed', 'convert_fail'], ['village:feast', 'feast'], ['village:hut', 'hut'],
  ['village:left', 'leave'], ['village:task', 'task'],
  ['survival:ate', 'eat'], ['survival:cooked', 'cook'], ['survival:slept', 'sleep'], ['survival:placed', 'place'],
  ['magic:fizzle', 'fizzle'], ['magic:fused', 'fuse'], ['boss:awake', 'boss_wake'], ['boss:impact', 'boss_hit'],
  ['boss:defeated', 'boss_win'], ['rpg:resisted', 'resist'],
  ['coop:connected', 'fuse'], ['coop:emote', 'coin'], ['coop:gift', 'craft'], ['coop:rescued', 'heal'], ['coop:hit', 'hit'],
  ['creator:rule', 'coin'], ['creator:deal', 'craft'],
  ['thunder:strike', 'thunder'], ['jungle:swing', 'swing'], ['jungle:grab', 'chop'], ['bestiary:ambush', 'growl'],
  ['mechapeople:robot-built', 'robot_built'], ['mechapeople:gathered', 'robot_gather'], ['mechapeople:hangar', 'hut'], ['mechapeople:independent', 'freedom'], ['mechapeople:gift', 'coin'],
  ['building:placed', 'place'], ['building:removed', 'dig'], ['nightlife:scared', 'fizzle'], ['nightlife:lava', 'cook'], ['nightlife:armor', 'slime'],
];

export default {
  id: 'audio',
  name: 'Sons et musique',
  version: '1.0.0',
  settings: {
    master: { type: 'number', default: 0.8, min: 0, max: 1, step: 0.05, label: 'Volume général' },
    sfx: { type: 'number', default: 0.9, min: 0, max: 1, step: 0.05, label: 'Volume des effets' },
    music: { type: 'number', default: 0.45, min: 0, max: 1, step: 0.05, label: 'Volume de la musique' },
    musicOn: { type: 'bool', default: true, label: 'Musique par biome' },
    muted: { type: 'bool', default: false, label: 'Son coupé' },
    muteKey: { type: 'string', default: 'KeyM', label: 'Touche couper le son' },
  },

  setup(ctx, settings) {
    const doc = ctx.overlay.ownerDocument;
    A = {
      ctx, settings, ac: null, bus: null, noise: null, unlocked: false, storage: false, note: '',
      buffers: new Map(), meta: new Map(), pending: new Map(), last: new Map(), voices: [], tab: null,
      musicState: { running: false, theme: 'plaine', pending: null, score: null, step: 0, next: 0, timer: null, loop: null, variant: 0 },
      doc, listeners: [],
    };
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
    A.sheet = sheet;

    const listen = (target, ev, fn, opts) => { target.addEventListener(ev, fn, opts); A.listeners.push([target, ev, fn, opts]); };
    // Seuls les gestes qui « activent » la page autorisent le son : clic souris, fin de toucher, touche clavier.
    // (Un pointerdown tactile n'en est pas un : créer le contexte à ce moment le laisserait suspendu.)
    const gesture = (e) => { if (e.type === 'pointerdown' && e.pointerType !== 'mouse') return; if (!A.unlocked || !A.ac || A.ac.state !== 'running') unlock(); };
    for (const ev of ['pointerdown', 'pointerup', 'touchend', 'keydown']) listen(doc, ev, gesture, { capture: true, passive: true });
    listen(doc, 'keydown', (e) => {
      if (e.code !== A.settings.muteKey || e.repeat) return;
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      ctx.registry.setSettings('audio', { muted: !A.settings.muted });
      ctx.engine.services.get('inventory')?.banner(A.settings.muted ? 'Son coupé (M)' : 'Son rétabli (M)', 1.5);
    });
    listen(doc, 'visibilitychange', () => {
      if (!A.ac) return;
      if (doc.hidden) { stopMusic(); A.ac.suspend().catch(() => {}); } else if (A.unlocked) { A.ac.resume().then(() => updateMusic()).catch(() => {}); }
    });

    for (const [sig, name] of SIGNAL_MAP) ctx.on(sig, () => play(name));
    ctx.on('village:ritual', ({ state }) => { if (state === 'start') play('chant'); });
    ctx.on('avatar:ability', ({ id }) => { if (id === 'souffle') play('freeze_breath'); });
    ctx.on('magic:cast', ({ spell }) => play({ feu: 'spell_fire', glace: 'spell_ice', foudre: 'spell_bolt', terre: 'spell_earth' }[spell] || 'ability'));
    ctx.on('player:died', ({ cause }) => play(cause === 'lava' ? 'death_lava' : cause === 'ice' ? 'death_ice' : 'death_hit'));
    ctx.on('hero:bolt-hit', () => play('hit', { volume: 0.7 }));
    ctx.on('engine:mode', () => updateMusic());
    ctx.on('game:menu', () => applyVolumes());
    let acc = 0;
    ctx.on('engine:update', ({ dt }) => { acc += dt; if (acc > 0.5) { acc = 0; updateMusic(); applyVolumes(); } });

    ctx.engine.services.set('audio', {
      play: (name, opts) => play(name, opts),
      unlock: () => unlock(),
      sounds: SOUNDS,
      themes: Object.keys(THEMES),
      get state() { return A.ac ? A.ac.state : 'locked'; },
      get theme() { return A.musicState.running ? (A.musicState.loop ? 'importée' : A.musicState.theme) : null; },
      import: (key, file) => importFile(key, file),
      reset: (key) => resetClip(key),
      hasCustom: (key) => A.buffers.has(key),
    });

    const mount = () => {
      if (!ctx.engine.ui || !ctx.engine.ui.addTab) return;
      ctx.engine.ui.addTab({
        id: 'son', label: 'Son',
        render: (panel) => { A.tab = el(doc, 'div', { class: 'm25d-audio' }); panel.append(A.tab); renderTab(); },
      });
    };
    if (ctx.engine.ui) mount(); else ctx.on('editor:ready', mount);
    loadStored();
  },

  onSettingsChange(settings) {
    if (!A) return;
    A.settings = settings;
    applyVolumes();
    updateMusic();
    renderTab();
  },

  teardown(ctx) {
    if (!A) return;
    stopMusic();
    for (const [t, ev, fn, opts] of A.listeners) t.removeEventListener(ev, fn, opts);
    A.doc.adoptedStyleSheets = A.doc.adoptedStyleSheets.filter((x) => x !== A.sheet);
    if (A.ac) A.ac.close().catch(() => {});
    ctx.engine.services.delete('audio');
    if (ctx.engine.ui && ctx.engine.ui.removeTab) ctx.engine.ui.removeTab('son');
    A = null;
  },
};
