// src/wilds.js — Données et règles pures du lot 6 : pouvoir de l'éclair, peuple mécha (robots, usine, indépendance).
// Aucun accès au moteur : partagé par les plugins thunder et mechapeople, testé sous Node (tests/unit.mjs).

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* --------------------------------------------------------------- Pouvoir de l'éclair */
/**
 * « Il faut trois flammes pour avoir l'éclair » : les flammes du jeu sont les torches (bois + goutte de lave).
 * Le pouvoir n'est pas consommé : le posséder suffit. Z (ou le bouton ⚡) fait tomber la foudre du ciel sur
 * jusqu'à `targets` créatures proches (le boss d'abord), élément foudre.
 */
export const THUNDER = Object.freeze({ item: 'eclair', damage: 3, range: 10, targets: 3, cooldown: 2.5, height: 14 });

/** Cibles de l'éclair : boss d'abord, puis les plus proches ; candidates : [{ id, pos, boss }]. */
export function thunderTargets(from, candidates, range = THUNDER.range, max = THUNDER.targets) {
  return candidates
    .map((c) => ({ c, d: Math.hypot(c.pos[0] - from[0], c.pos[2] - from[2]) }))
    .filter((x) => x.d <= range)
    .sort((a, b) => (b.c.boss ? 1 : 0) - (a.c.boss ? 1 : 0) || a.d - b.d)
    .slice(0, max)
    .map((x) => x.c);
}

/** Éclair en zigzag déterministe du ciel au sol : points [x, y, z], `segments` segments. */
export function boltPath(top, bottom, seed = 1, segments = 7, spread = 0.7) {
  let s = (seed * 2654435761) >>> 0 || 1;
  const rnd = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) / 4294967296) - 0.5; };
  const pts = [];
  for (let k = 0; k <= segments; k++) {
    const u = k / segments;
    const j = k === 0 || k === segments ? 0 : spread;
    pts.push([top[0] + (bottom[0] - top[0]) * u + rnd() * j, top[1] + (bottom[1] - top[1]) * u, top[2] + (bottom[2] - top[2]) * u + rnd() * j]);
  }
  return pts;
}

/* --------------------------------------------------------------- Recettes du lot 6 */
export const WILD_RECIPES = Object.freeze([
  'Éclair (pouvoir) : torche*3 -> item eclair 1',
]);

/* --------------------------------------------------------------- Peuple mécha */
/**
 * Le joueur construit des robots à l'usine de la région cybernétique. Tant qu'ils dépendent de lui, leur énergie
 * baisse et il les recharge (ferraille). Quand le peuple est prêt (assez de robots et de hangars), il peut le rendre
 * indépendant : les robots se rechargent seuls, construisent eux-mêmes de nouveaux robots et offrent du métal.
 */
export const MECHA_PEOPLE = Object.freeze({
  robotCost: { ferraille: 6 },                 // construire un robot (ferraille de la région cybernétique)
  rechargeCost: { ferraille: 2 },               // recharger tous les robots (avant l'indépendance)
  hangarCost: 6,                                // ferraille du stock pour un hangar (construit par les robots)
  energyMax: 100,
  energyDrain: 100 / 300,                       // par seconde : 5 minutes d'autonomie
  lowEnergy: 25,
  maxRobots: 8,
  independence: { robots: 3, hangars: 2 },
  selfBuildEvery: 120,                          // un robot de plus toutes les 2 min (indépendants, si stock)
  selfBuildCost: 8,                             // ferraille du stock
  giftEvery: 180, giftItem: 'metal', giftQty: 2, giftRange: 12,
  gatherTime: 3, buildTime: 6, usineRadius: 4.5,
});

const enough = (have, cost) => Object.entries(cost).every(([k, n]) => (have[k] || 0) >= n);

/** Peut-on construire un robot ? inv : { item: qté }. */
export function canBuildRobot(inv, robots) {
  if (robots >= MECHA_PEOPLE.maxRobots) return { ok: false, reason: 'full' };
  if (!enough(inv, MECHA_PEOPLE.robotCost)) return { ok: false, reason: 'cost' };
  return { ok: true };
}

/** État d'avancement vers l'indépendance. */
export function independenceStatus(robots, hangars, independent = false) {
  const need = MECHA_PEOPLE.independence;
  return {
    independent,
    robots, hangars,
    needRobots: Math.max(0, need.robots - robots),
    needHangars: Math.max(0, need.hangars - hangars),
    ready: !independent && robots >= need.robots && hangars >= need.hangars,
  };
}

/** Énergie après dt secondes (dépendants : baisse ; indépendants : se rechargent près de l'usine). */
export function stepEnergy(e, dt, independent, nearUsine) {
  if (independent) return clamp(e + (nearUsine ? 20 : 2) * dt, 0, MECHA_PEOPLE.energyMax);
  return clamp(e - MECHA_PEOPLE.energyDrain * dt, 0, MECHA_PEOPLE.energyMax);
}

/**
 * Tâche d'un robot : 'dort' (énergie vide), 'veille' (la nuit, autour de l'usine, yeux allumés), 'batisseur'
 * (un seul à la fois, s'il faut un hangar et que le stock suffit), 'recharge' (indépendant à court d'énergie),
 * sinon 'ramasseur' (ferraille).
 */
export function robotTask({ energy, night, independent, builderTaken, stock, hangars, robots }) {
  if (energy <= 0) return 'dort';
  if (independent && energy < MECHA_PEOPLE.lowEnergy) return 'recharge';
  if (night) return 'veille';
  const wantHangars = Math.max(MECHA_PEOPLE.independence.hangars, Math.ceil(robots / 2));
  if (!builderTaken && hangars < wantHangars && stock >= MECHA_PEOPLE.hangarCost) return 'batisseur';
  return 'ramasseur';
}

/** Emplacement du k-ième hangar autour de l'usine (couronne, 7 m). */
export function hangarSlot(center, k) {
  const a = k * 2.399963 + 0.6;
  const r = 7 + (k >= 6 ? 3 : 0);
  return [center[0] + Math.cos(a) * r, center[1], center[2] + Math.sin(a) * r];
}
