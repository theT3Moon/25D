// src/nightfall.js — Règles pures du lot 5 (sans DOM ni moteur) : cycle jour / nuit et mélange de l'éclairage,
// créatures de la nuit (gentilles, chassées par la lumière), sources de lumière, blocs de construction, recettes.

/* --------------------------------------------------------------- Cycle jour / nuit */
/**
 * Un cycle = jour → crépuscule → nuit → aube. Durées en secondes de jeu.
 * Le temps t est le nombre de secondes depuis le début du cycle (modulo la durée totale).
 */
export function cycleLength(cfg) { return cfg.day + cfg.dusk + cfg.night + cfg.dawn; }

/** État à l'instant t : { phase, f (0–1 dans la phase), darkness (0 jour – 1 nuit), untilNight, untilDay, day (n° du jour) }. */
export function cycleAt(t, cfg) {
  const L = cycleLength(cfg);
  const day = Math.floor(t / L) + 1;
  let r = ((t % L) + L) % L;
  const smooth = (x) => x * x * (3 - 2 * x);
  if (r < cfg.day) return { phase: 'day', f: r / cfg.day, darkness: 0, untilNight: cfg.day - r + cfg.dusk, untilDay: 0, day };
  r -= cfg.day;
  if (r < cfg.dusk) return { phase: 'dusk', f: r / cfg.dusk, darkness: smooth(r / cfg.dusk), untilNight: cfg.dusk - r, untilDay: 0, day };
  r -= cfg.dusk;
  if (r < cfg.night) return { phase: 'night', f: r / cfg.night, darkness: 1, untilNight: 0, untilDay: cfg.night - r + cfg.dawn, day };
  r -= cfg.night;
  return { phase: 'dawn', f: r / cfg.dawn, darkness: 1 - smooth(r / cfg.dawn), untilNight: 0, untilDay: cfg.dawn - r, day };
}
/** Début (en s dans le cycle) d'une phase : sert à « dormir jusqu'au matin » ou à régler l'heure. */
export function phaseStart(phase, cfg) {
  return { day: 0, dusk: cfg.day, night: cfg.day + cfg.dusk, dawn: cfg.day + cfg.dusk + cfg.night }[phase] ?? 0;
}
/** « 2:05 » */
export const clock = (s) => { const n = Math.max(0, Math.ceil(s)); return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`; };

export const NIGHT_PALETTE = Object.freeze({
  sunColor: [0.30, 0.36, 0.60], skyAmbient: [0.10, 0.12, 0.24], groundAmbient: [0.05, 0.045, 0.08],
  fogColor: [0.025, 0.03, 0.07], spriteLight: 0.42, sunElevation: 28,
});
const DUSK_TINT = [1.0, 0.62, 0.42];

const lerp = (a, b, t) => a + (b - a) * t;
/**
 * Éclairage à appliquer (tableaux RGB 0–1) à partir de l'éclairage de base de la scène.
 * phase dusk/dawn : teinte orangée au milieu de la transition.
 */
export function blendEnv(base, state) {
  const k = Math.max(0, Math.min(1, state.darkness));
  const warm = state.phase === 'dusk' || state.phase === 'dawn' ? Math.sin(Math.PI * Math.min(1, k * 1.4)) * 0.7 : 0;
  const mix3 = (a, b) => [0, 1, 2].map((i) => lerp(a[i] * lerp(1, DUSK_TINT[i], warm), b[i], k));
  return {
    sunColor: mix3(base.sunColor, NIGHT_PALETTE.sunColor),
    skyAmbient: mix3(base.skyAmbient, NIGHT_PALETTE.skyAmbient),
    groundAmbient: mix3(base.groundAmbient, NIGHT_PALETTE.groundAmbient),
    fogColor: mix3(base.fogColor, NIGHT_PALETTE.fogColor),
    spriteLight: lerp(base.spriteLight, NIGHT_PALETTE.spriteLight, k),
    sunElevation: lerp(base.sunElevation, NIGHT_PALETTE.sunElevation, k),
  };
}

/* --------------------------------------------------------------- Lumières */
/** Sources de lumière : rayon (m) et couleur linéaire. */
export const LIGHTS = Object.freeze({
  robot: { radius: 5, color: [0.45, 0.95, 1.25] },     // yeux et bornes du peuple mécha, mécha piloté
  torche: { radius: 6, color: [1.25, 0.72, 0.30] },
  lampe: { radius: 8, color: [1.3, 1.0, 0.55] },
  feu: { radius: 7, color: [1.3, 0.62, 0.22] },
  lave: { radius: 5, color: [1.2, 0.38, 0.10] },
  champignon: { radius: 3, color: [0.3, 0.9, 0.8] },
});
/** Intensité selon l'obscurité : discrète le jour, pleine la nuit. */
export const lightGain = (darkness) => 0.18 + 0.82 * Math.max(0, Math.min(1, darkness));
/** Le point est-il éclairé ? lights : [{ p: [x, y, z], radius }]. Retourne la lumière la plus proche (ou null). */
export function litBy(pos, lights, margin = 0) {
  let best = null, bd = Infinity;
  for (const L of lights) {
    const d = Math.hypot(pos[0] - L.p[0], pos[2] - L.p[2]);
    if (d <= L.radius * 0.8 + margin && d < bd) { bd = d; best = L; }
  }
  return best;
}

/* --------------------------------------------------------------- Créatures de la nuit (gentilles) */
export const NIGHT_SPECIES = Object.freeze({
  squelette: {
    label: 'Squelette farceur', anim: 'squelette', size: 1.1, hp: 4, damage: 1, speed: 2.2, aggro: 9, behaviour: 'chasseur',
    drop: 'os', dropQty: 1, xp: 12, weight: 5, flying: false,
  },
  ombrelet: {
    label: 'Ombrelet', anim: 'ombrelet', size: 0.8, hp: 2, damage: 1, speed: 2.8, aggro: 7, behaviour: 'chasseur',
    drop: 'poussiere_etoile', dropQty: 1, xp: 8, weight: 4, flying: false,
  },
  hibou_lune: {
    label: 'Hibou-lune', anim: 'hibou_lune', size: 0.9, hp: 2, damage: 0, speed: 1.6, aggro: 0, behaviour: 'errant',
    drop: 'plume', dropQty: 1, xp: 4, weight: 2, flying: true,
  },
});
export const NIGHT_IDS = Object.keys(NIGHT_SPECIES);
/** Tirage pondéré déterministe (r ∈ [0, 1)). */
export function pickSpecies(r) {
  const total = NIGHT_IDS.reduce((n, k) => n + NIGHT_SPECIES[k].weight, 0);
  let x = r * total;
  for (const k of NIGHT_IDS) { x -= NIGHT_SPECIES[k].weight; if (x < 0) return k; }
  return NIGHT_IDS[NIGHT_IDS.length - 1];
}
/** Description d'entité d'une créature de la nuit (brique Health + Brain du créateur). */
export function nightCreatureDesc(id, pos) {
  const s = NIGHT_SPECIES[id];
  return {
    kind: 'actor', name: s.label, position: [pos[0], pos[1], pos[2]], tags: ['enemy', 'night', `night-${id}`],
    sprite: { anim: s.anim, size: [s.size, s.size] },
    body: { dynamic: true, radius: 0.28 * s.size, height: 0.75 * s.size, gravityScale: s.flying ? 0 : 1 },
    components: [
      { type: 'Health', props: { maxHp: s.hp, contactDamage: s.damage, damageCause: 'hit', drop: s.drop, dropQty: s.dropQty, xp: s.xp } },
      { type: 'Brain', props: { behaviour: s.behaviour, speed: s.speed, aggro: s.aggro, element: '', creation: '', home: [pos[0], pos[1], pos[2]] } },
    ],
  };
}

/* --------------------------------------------------------------- Construction */
/** Blocs posables (tuiles : dessus, côté, dessous ; indices de l'atlas de tuiles). */
export const BLOCKS = Object.freeze({
  bloc_bois: { label: 'Bloc de bois', tiles: [5, 5, 5] },
  brique: { label: 'Brique', tiles: [6, 6, 6] },
  pierre_taillee: { label: 'Pierre taillée', tiles: [4, 4, 4] },
  bloc_sable: { label: 'Bloc de sable', tiles: [9, 9, 9] },
});
export const MAX_STACK = 8;
/** Case de grille (centre) d'une position monde. */
export const snapCell = (x, z) => [Math.floor(x) + 0.5, Math.floor(z) + 0.5];
/**
 * Où poser un bloc dans la colonne (cx, cz) : base au sol, ou sur le plus haut bloc déjà posé.
 * tops : hauteurs de dessus des blocs de la colonne. Retourne { y (centre), level } ou null si la pile est pleine.
 */
export function stackSlot(ground, tops) {
  const top = tops.length ? Math.max(ground, ...tops) : ground;
  const level = Math.round(top - ground);
  if (level >= MAX_STACK) return null;
  return { y: top + 0.5, level };
}
/** Un bloc posé en (cx, y, cz) chevaucherait-il le corps du joueur ? */
export function overlapsBody(cx, y, cz, pos, radius, height) {
  return pos[0] + radius > cx - 0.5 && pos[0] - radius < cx + 0.5 && pos[2] + radius > cz - 0.5 && pos[2] - radius < cz + 0.5
    && pos[1] + height > y - 0.5 && pos[1] < y + 0.5;
}

/* --------------------------------------------------------------- Recettes (format du plugin narrative) */
export const NIGHT_RECIPES = [
  'Blocs de bois : bois*1 -> item bloc_bois 2',
  'Briques : pierre*2 -> item brique 4',
  'Pierre taillée : pierre*1 -> item pierre_taillee 1',
  'Blocs de sable : sable*2 -> item bloc_sable 2',
  'Torches : bois*1 + lave*1 -> item torche 3',
  'Lampes : bois*2 + lave*1 -> item lampe 2',
  'Armure en gelée : gelee*8 -> item armure_gelee 1',
];
