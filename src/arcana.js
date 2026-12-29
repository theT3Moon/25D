// src/arcana.js — Données et règles pures du lot 3 : éléments, cristaux, sorts, accessoires, fusion, survie, boss.
// Aucun accès au moteur : tout est testable sous Node (tests/unit.mjs).

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* --------------------------------------------------------------- Éléments et cristaux */
/** Quatre éléments. `strong` : l'élément contre lequel celui-ci fait double dégâts (cycle feu > glace > foudre > terre > feu). */
export const ELEMENTS = Object.freeze({
  feu: { label: 'Feu', icon: '🔥', color: '#ff7a3a', strong: 'glace', immuneCause: 'lava', biomes: ['désert', 'savane', 'montagne'] },
  glace: { label: 'Glace', icon: '❄', color: '#8fe0ff', strong: 'foudre', immuneCause: 'ice', biomes: ['toundra', 'montagne', 'plage'] },
  foudre: { label: 'Foudre', icon: '⚡', color: '#ffe85a', strong: 'terre', immuneCause: null, biomes: ['plaine', 'marais', 'savane'] },
  terre: { label: 'Terre', icon: '⛰', color: '#b88a4a', strong: 'feu', immuneCause: null, biomes: ['forêt', 'plaine', 'marais'] },
});
export const ELEMENT_IDS = Object.freeze(Object.keys(ELEMENTS));
export const crystalItem = (el) => `cristal_${el}`;
/** Élément d'un objet « cristal_<élément> », sinon null. */
export function crystalElement(item) {
  const m = /^cristal_([a-z]+)$/.exec(String(item));
  return m && ELEMENTS[m[1]] ? m[1] : null;
}

/** Multiplicateur de dégâts d'un élément contre une cible (faiblesse ×2, même élément ×0 = immunité). */
export function elementMultiplier(attack, weakness, own) {
  if (!attack) return 1;
  if (own && attack === own) return 0;
  if (weakness && attack === weakness) return 2;
  return 1;
}

/* --------------------------------------------------------------- Sorts */
/**
 * Un sort par élément. On l'apprend en fabriquant sa rune (atelier) ; il coûte du mana (0–10, +1 toutes les 2 s).
 * kind : 'bolt' projectile | 'chain' frappe en chaîne | 'wall' rempart de terre.
 */
export const SPELLS = Object.freeze({
  feu: { id: 'feu', label: 'Boule de feu', rune: 'rune_feu', mana: 3, kind: 'bolt', damage: 3, speed: 11, range: 14, burn: 3, text: 'Projectile brûlant : dégâts pendant 3 s.' },
  glace: { id: 'glace', label: 'Pic de glace', rune: 'rune_glace', mana: 3, kind: 'bolt', damage: 2, speed: 13, range: 14, freeze: 3, text: 'Gèle la cible 3 s.' },
  foudre: { id: 'foudre', label: 'Foudre', rune: 'rune_foudre', mana: 4, kind: 'chain', damage: 2, range: 7, jumps: 3, text: 'Frappe jusqu’à 3 créatures proches.' },
  terre: { id: 'terre', label: 'Rempart', rune: 'rune_terre', mana: 5, kind: 'wall', damage: 1, range: 2.5, duration: 12, text: 'Élève un mur de pierre devant toi (12 s) et repousse.' },
});
export const MANA_MAX = 10;
export const MANA_REGEN = 0.5;            // points par seconde
/** Coût réel d'un sort : −1 par accessoire du même élément porté (minimum 1). */
export function spellCost(spell, sameElementWorn) {
  return Math.max(1, spell.mana - clamp(sameElementWorn | 0, 0, 3));
}
/** Sorts connus d'après l'inventaire (fonction count(item) → nombre). Ordre stable des éléments. */
export function knownSpells(count) {
  return ELEMENT_IDS.filter((e) => count(SPELLS[e].rune) > 0);
}

/* --------------------------------------------------------------- Accessoires */
/** Trois emplacements ; l'effet grandit avec le rang (1 à 3). */
export const ACCESSORY_TYPES = Object.freeze({
  anneau: { label: 'Anneau', icon: '💍', effect: 'dégâts', perTier: 1 },
  amulette: { label: 'Amulette', icon: '📿', effect: 'cœurs', perTier: 1 },
  bottes: { label: 'Bottes', icon: '🥾', effect: 'vitesse', perTier: 0.08 },
});
export const ACCESSORY_IDS = Object.freeze(Object.keys(ACCESSORY_TYPES));
export const MAX_TIER = 3;

/** Identifiant d'objet : « anneau1 », « bottes2_glace ». */
export function accessoryItem(type, tier, element = null) {
  return `${type}${clamp(tier | 0, 1, MAX_TIER)}${element ? `_${element}` : ''}`;
}
/** Lit un identifiant d'accessoire ; null si ce n'en est pas un. */
export function parseAccessory(item) {
  const m = /^(anneau|amulette|bottes)([1-3])(?:_([a-z]+))?$/.exec(String(item));
  if (!m) return null;
  if (m[3] && !ELEMENTS[m[3]]) return null;
  return { type: m[1], tier: Number(m[2]), element: m[3] || null };
}
export function accessoryLabel(item) {
  const a = parseAccessory(item);
  if (!a) return String(item);
  const T = ACCESSORY_TYPES[a.type];
  return `${T.label} ${'★'.repeat(a.tier)}${a.element ? ` de ${ELEMENTS[a.element].label.toLowerCase()}` : ''}`;
}

/**
 * Fusion (pure). Deux accessoires de même type et même rang → rang suivant ; l'élément est gardé
 * (deux éléments différents se repoussent). Un accessoire + un cristal → accessoire enchanté de cet élément.
 * Retourne { ok, result, consumed: [a, b], reason }.
 */
export function fuse(a, b) {
  const A = parseAccessory(a), B = parseAccessory(b);
  const ca = crystalElement(a), cb = crystalElement(b);
  if (A && (cb || ca)) return enchant(a, A, cb);
  if (B && ca) return enchant(b, B, ca);
  if (!A || !B) return { ok: false, reason: 'Il faut deux accessoires, ou un accessoire et un cristal.' };
  if (A.type !== B.type) return { ok: false, reason: 'Deux accessoires du même type seulement (deux anneaux, deux bottes…).' };
  if (A.tier !== B.tier) return { ok: false, reason: 'Ils doivent avoir le même rang.' };
  if (A.tier >= MAX_TIER) return { ok: false, reason: 'Rang maximal déjà atteint.' };
  if (A.element && B.element && A.element !== B.element) return { ok: false, reason: 'Deux éléments différents se repoussent.' };
  return { ok: true, result: accessoryItem(A.type, A.tier + 1, A.element || B.element), consumed: [a, b] };
  function enchant(item, P, el) {
    if (!el) return { ok: false, reason: 'Cristal inconnu.' };
    if (P.element) return { ok: false, reason: 'Cet accessoire est déjà enchanté.' };
    return { ok: true, result: accessoryItem(P.type, P.tier, el), consumed: [item, crystalItem(el)] };
  }
}

/**
 * Effets cumulés des accessoires portés (un par emplacement). Pure.
 * → { damage, hearts, speed, immune: [causes], elements: {feu: n…} }
 */
export function accessoryEffects(worn) {
  const out = { damage: 0, hearts: 0, speed: 0, immune: [], elements: {} };
  for (const item of Object.values(worn || {})) {
    const a = parseAccessory(item);
    if (!a) continue;
    if (a.type === 'anneau') out.damage += a.tier;
    if (a.type === 'amulette') out.hearts += a.tier;
    if (a.type === 'bottes') out.speed += ACCESSORY_TYPES.bottes.perTier * a.tier;
    if (a.element) {
      out.elements[a.element] = (out.elements[a.element] || 0) + 1;
      const cause = ELEMENTS[a.element].immuneCause;
      // Résistance de rang 2+ : immunité à la cause de mort de l'élément (lave pour le feu, gel pour la glace).
      if (cause && a.tier >= 2 && !out.immune.includes(cause)) out.immune.push(cause);
    }
  }
  out.hearts = Math.min(4, out.hearts);
  out.speed = Math.round(out.speed * 100) / 100;
  return out;
}

/* --------------------------------------------------------------- Survie */
/** Satiété 0–100. Valeurs nutritives ; `cooked` : se prépare près d'un feu de camp. */
export const FOODS = Object.freeze({
  baies: { label: 'Baies', icon: '🫐', food: 14 },
  champignon: { label: 'Champignon', icon: '🍄', food: 10 },
  gelee: { label: 'Gelée', icon: '🟢', food: 6 },
  nourriture: { label: 'Provisions', icon: '🍖', food: 25 },
  brochette: { label: 'Brochette grillée', icon: '🍢', food: 40, heal: 2 },
  ragout: { label: 'Ragoût', icon: '🍲', food: 70, heal: 4 },
});
export const FOOD_IDS = Object.freeze(Object.keys(FOODS));
/** Recettes de cuisine (feu de camp à moins de 3 m). */
export const COOKING = Object.freeze([
  { id: 'brochette', label: 'Brochette grillée', cost: { baies: 2, champignon: 1 }, result: 'brochette' },
  { id: 'ragout', label: 'Ragoût', cost: { baies: 2, champignon: 2, gelee: 1 }, result: 'ragout' },
]);
export const HUNGER = Object.freeze({ max: 100, perMinute: 2.5, starveEvery: 15, wellFed: 75, regenEvery: 12 });

/** Satiété après dt secondes. activity : 'idle' | 'move' | 'swim' (nager creuse). Pure. */
export function stepHunger(value, dt, activity = 'idle') {
  const k = activity === 'swim' ? 2 : activity === 'move' ? 1.4 : 1;
  return clamp(value - (HUNGER.perMinute * k * dt) / 60, 0, HUNGER.max);
}
export function eat(value, food) {
  const F = FOODS[food];
  return F ? clamp(value + F.food, 0, HUNGER.max) : value;
}
/** Peut-on cuisiner cette recette avec cet inventaire (count(item) → n) ? */
export function canCook(recipe, count) {
  return Object.entries(recipe.cost).every(([k, n]) => count(k) >= n);
}

/* --------------------------------------------------------------- Bases */
/** Pièces de base posées devant soi (fabriquées à l'atelier). */
export const PLACEABLES = Object.freeze({
  coffre: { label: 'Coffre', icon: '🧰', anim: 'coffre', size: 1.1, solid: true, text: 'Range tes objets : ils y restent, même après une mort.' },
  lit: { label: 'Lit', icon: '🛏', anim: 'lit', size: 1.4, solid: false, text: 'Dormir : vie pleine et point de retour après une mort.' },
  feu: { label: 'Feu de camp', icon: '🔥', anim: 'feu_camp', size: 1, solid: false, text: 'Cuisine, et réchauffe : un peu de vie rendue tout près.' },
});
export const PLACEABLE_IDS = Object.freeze(Object.keys(PLACEABLES));

/* --------------------------------------------------------------- Boss */
/**
 * Trois gardiens. `base` : espèce dont le sprite est agrandi et teinté ; `element` : immunité ; `weak` : double dégâts.
 * Phases : sous 50 % de vie, le gardien enrage (plus rapide, attaque spéciale plus souvent).
 */
export const BOSSES = Object.freeze({
  golem_magma: {
    label: 'Golem de magma', anim: 'golem', tint: '#ff8a4a', size: 3.2, hp: 40, speed: 1.6, contact: 2, cause: 'lava',
    element: 'feu', weak: 'glace', biomes: ['désert', 'savane', 'montagne'], special: 'rocks',
    reward: { crystal: 'feu', accessory: 'anneau2_feu' }, text: 'Il lance des rochers de lave. Faible contre la glace.',
  },
  reine_neiges: {
    label: 'Reine des neiges', anim: 'yeti', tint: '#bfe8ff', size: 3, hp: 34, speed: 2, contact: 2, cause: 'ice',
    element: 'glace', weak: 'feu', biomes: ['toundra', 'montagne'], special: 'breath',
    reward: { crystal: 'glace', accessory: 'bottes2_glace' }, text: 'Souffle glacé et loups appelés à l’aide. Faible contre le feu.',
  },
  slime_mere: {
    label: 'Slime-mère', anim: 'slime_bounce', tint: '#7ae0a0', size: 3.4, hp: 30, speed: 2.2, contact: 1, cause: 'hit',
    element: 'terre', weak: 'foudre', biomes: ['marais', 'plaine', 'forêt'], special: 'split',
    reward: { crystal: 'foudre', accessory: 'amulette2_terre' }, text: 'Bondit et se divise. Faible contre la foudre.',
  },
  // Boss de la nuit (lot 6) : sort de terre quand la nuit tombe, retourne dormir à l'aube. Seule la foudre le blesse
  // (onlyWeak) : le pouvoir de l'éclair (3 torches) ou le sort Foudre. Le vaincre donne l'armure mécha.
  grand_squelette: {
    label: 'Grand Squelette', anim: 'grand_squelette', tint: '#ffffff', size: 3.6, hp: 24, speed: 1.9, contact: 1, cause: 'hit',
    element: null, weak: 'foudre', onlyWeak: true, night: true, biomes: [], special: 'bones',
    reward: { crystal: 'foudre', accessory: 'anneau2_foudre', item: 'mecha' }, text: 'Seule la foudre ⚡ peut le battre (pouvoir de l’éclair : 3 torches à l’atelier).',
  },
});
export const BOSS_IDS = Object.freeze(Object.keys(BOSSES));
/** Phase d'un boss selon sa vie restante (1 calme, 2 enragé). */
export const bossPhase = (hp, max) => (hp > max * 0.5 ? 1 : 2);
/** Délai entre deux attaques spéciales (s). */
export const specialEvery = (phase) => (phase === 1 ? 6 : 3.5);

/* --------------------------------------------------------------- Recettes de l'atelier (lot 3) */
export const RECIPES = Object.freeze([
  'Rune de feu : cristal_feu*2 + gelee*1 -> item rune_feu 1',
  'Rune de glace : cristal_glace*2 + gelee*1 -> item rune_glace 1',
  'Rune de foudre : cristal_foudre*2 + gelee*1 -> item rune_foudre 1',
  'Rune de terre : cristal_terre*2 + gelee*1 -> item rune_terre 1',
  'Anneau : minerai*2 + metal*1 -> item anneau1 1',
  'Amulette : minerai*1 + gelee*2 + metal*1 -> item amulette1 1',
  'Bottes : bois*2 + gelee*2 + minerai*1 -> item bottes1 1',
  'Coffre : bois*6 -> item coffre 1',
  'Lit : bois*4 + gelee*2 -> item lit 1',
  'Feu de camp : bois*3 + pierre*2 -> item feu 1',
  'Mur de bois : bois*3 -> block PLANKS 1 2 1',
]);
