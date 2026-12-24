// src/peoples.js — Données et règles pures des peuples : espèces jouables, tâches, besoins, conversion.
// Aucune dépendance au moteur : partagé par les plugins avatar et village, et testé en Node.

/**
 * Espèces jouables. anims : cycles du joueur ; villager : cycle d'un habitant de cette espèce ;
 * speed / jump / swim : multiplicateurs ; hearts : cœurs bonus ; immune : causes de dégâts ignorées ;
 * attack : attaque naturelle (G) des non-humains ; ability : pouvoir (H) ; likes : tâche préférée des habitants.
 */
export const PEOPLES = Object.freeze({
  humain: {
    label: 'Humain', people: 'Peuple des Humains', emoji: '🧑', size: 1.1,
    anims: { idle: 'hero_idle', walk: 'hero_walk', jump: 'hero_jump', swim: 'hero_swim', climb: 'hero_climb' },
    villager: 'hero_walk', speed: 1, jump: 1, swim: 1, hearts: 0, immune: [], tools: true,
    attack: null, ability: { id: 'ralliement', label: 'Ralliement', cooldown: 20, text: 'Encourage les habitants proches (+lien).' },
    likes: 'batisseur', blurb: 'Outils, armes et artisanat. Le seul à tenir épée et baguette.',
  },
  yeti: {
    label: 'Yéti', people: 'Peuple des Yétis', emoji: '❄', size: 1.4,
    anims: { idle: 'yeti', walk: 'yeti', jump: 'yeti', swim: 'yeti', climb: 'yeti' },
    villager: 'yeti', speed: 0.9, jump: 1, swim: 0.9, hearts: 1, immune: ['ice'], tools: false,
    attack: { damage: 3, radius: 1.7 }, ability: { id: 'souffle', label: 'Souffle glacé', cooldown: 6, text: 'Gèle et blesse ce qui est devant.' },
    likes: 'bucheron', blurb: 'Insensible au froid, frappe fort. Souffle glacé.',
  },
  palmier: {
    label: 'Homme-palmier', people: 'Peuple des Palmiers', emoji: '🌴', size: 1.3,
    anims: { idle: 'palmier_homme', walk: 'palmier_homme_marche', jump: 'palmier_homme', swim: 'palmier_homme', climb: 'palmier_homme_marche' },
    villager: 'palmier_homme_marche', speed: 1, jump: 1, swim: 1.2, hearts: 0, immune: [], tools: false,
    attack: { damage: 2, radius: 1.6 }, ability: { id: 'noix', label: 'Noix de coco', cooldown: 1.2, text: 'Lance une noix de coco.' },
    likes: 'cueilleur', blurb: 'Lance des noix de coco ; se soigne au soleil sur l’herbe.',
  },
  grenouille: {
    label: 'Grenouille', people: 'Peuple des Grenouilles', emoji: '🐸', size: 1.1,
    anims: { idle: 'crapaud', walk: 'crapaud', jump: 'crapaud', swim: 'crapaud', climb: 'crapaud' },
    villager: 'crapaud', speed: 1.05, jump: 1.6, swim: 1.7, hearts: 0, immune: [], tools: false,
    attack: { damage: 2, radius: 1.6 }, ability: { id: 'langue', label: 'Coup de langue', cooldown: 1.5, text: 'Frappe à 4 m devant.' },
    likes: 'cueilleur', blurb: 'Saute très haut, nage vite. Langue à longue portée.',
  },
  ver: {
    label: 'Ver de sable', people: 'Peuple des Vers', emoji: '🪱', size: 1.2,
    anims: { idle: 'ver_sable', walk: 'ver_sable', jump: 'ver_sable', swim: 'ver_sable', climb: 'ver_sable' },
    villager: 'ver_sable', speed: 1, jump: 0.85, swim: 0.8, hearts: 0, immune: ['sand'], tools: false,
    attack: { damage: 2, radius: 1.6 }, ability: { id: 'terrier', label: 'Terrier', cooldown: 8, text: 'S’enfouit 5 s : intouchable et rapide.' },
    likes: 'mineur', blurb: 'À l’aise dans le sable mouvant. S’enfouit pour esquiver.',
  },
  loup: {
    label: 'Loup', people: 'Peuple des Loups', emoji: '🐺', size: 1.15,
    anims: { idle: 'loup_joueur', walk: 'loup_joueur_marche', jump: 'loup_joueur', swim: 'loup_joueur', climb: 'loup_joueur_marche' },
    villager: 'loup', speed: 1.35, jump: 1.05, swim: 1, hearts: 0, immune: [], tools: false,
    attack: { damage: 2, radius: 1.7 }, ability: { id: 'hurlement', label: 'Hurlement', cooldown: 12, text: 'Fait fuir les créatures, soude la meute.' },
    likes: 'guerrier', blurb: 'Le plus rapide. Son hurlement fait fuir les ennemis.',
  },
  slime: {
    label: 'Slime', people: 'Peuple des Slimes', emoji: '🟢', size: 1,
    anims: { idle: 'slime_bounce', walk: 'slime_bounce', jump: 'slime_bounce', swim: 'slime_bounce', climb: 'slime_bounce' },
    villager: 'slime_bounce', speed: 0.95, jump: 1.3, swim: 1.1, hearts: 0, immune: [], tools: false,
    attack: { damage: 1, radius: 1.5 }, ability: { id: 'rebond', label: 'Rebond écrasant', cooldown: 5, text: 'Bondit et écrase tout autour en retombant.' },
    likes: 'cueilleur', blurb: 'Rebondit haut ; se soigne dans l’eau changée en slime.',
  },
  golem: {
    label: 'Golem', people: 'Peuple des Golems', emoji: '🗿', size: 1.5,
    anims: { idle: 'golem', walk: 'golem', jump: 'golem', swim: 'golem', climb: 'golem' },
    villager: 'golem', speed: 0.8, jump: 0.9, swim: 0.7, hearts: 2, immune: ['lava'], tools: false,
    attack: { damage: 3, radius: 1.8 }, ability: { id: 'seisme', label: 'Séisme', cooldown: 9, text: 'Frappe le sol : dégâts tout autour.' },
    likes: 'mineur', blurb: 'Deux cœurs de plus, insensible à la lave. Frappe le sol.',
  },
});

export const PEOPLE_IDS = Object.freeze(Object.keys(PEOPLES));

/** Espèce sauvage (bestiaire) → espèce de peuple la plus proche (affinité de conversion). */
export const KIN = Object.freeze({
  yeti: 'yeti', crapaud: 'grenouille', loup: 'loup', slime: 'slime', golem: 'golem', blob: 'slime',
  scorpion: 'ver', crabe: 'grenouille', chauve_souris: 'loup', raptor: 'loup', triceratops: 'golem', trex: null,
});

/** Tâches d'habitant. */
export const TASKS = Object.freeze({
  libre: { label: 'Libre', icon: '🧍', work: 0 },
  bucheron: { label: 'Bûcheron', icon: '🪓', work: 1, item: 'bois', tags: ['tree'] },
  mineur: { label: 'Mineur', icon: '⛏', work: 1, item: 'pierre', tags: ['rock', 'ore', 'meteorite'] },
  cueilleur: { label: 'Cueilleur', icon: '🫐', work: 0.8, item: 'nourriture', tags: ['decor', 'cactus'] },
  guerrier: { label: 'Guerrier', icon: '🛡', work: 0.8 },
  batisseur: { label: 'Bâtisseur', icon: '🔨', work: 1.2 },
});
export const TASK_IDS = Object.freeze(Object.keys(TASKS));

/** Coût d'une hutte (stock du village). */
export const HUT_COST = Object.freeze({ bois: 6, pierre: 3 });
/** Une hutte loge deux habitants. */
export const HUT_BEDS = 2;

/** Besoins : 0 (manque total) à 100 (comblé). Pertes par minute selon l'activité. */
export const NEEDS = Object.freeze({
  faim: { label: 'Faim', icon: '🍖', idle: 4, work: 8 },
  repos: { label: 'Repos', icon: '💤', idle: 2, work: 6 },
  lien: { label: 'Lien', icon: '💛', idle: 3, work: 3 },
});

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** Satisfaction (0–100) : moyenne pondérée des besoins, + logement, + tâche préférée. Pure. */
export function satisfaction(needs, { housed = false, liked = false } = {}) {
  const base = needs.faim * 0.4 + needs.repos * 0.3 + needs.lien * 0.3;
  return clamp(Math.round(base + (housed ? 8 : 0) + (liked ? 6 : 0)), 0, 100);
}

/** Humeur lisible et rendement de travail selon la satisfaction. */
export function mood(sat) {
  if (sat >= 70) return { id: 'joyeux', face: '😊', label: 'heureux', rate: 1.25 };
  if (sat >= 40) return { id: 'calme', face: '🙂', label: 'content', rate: 1 };
  if (sat >= 15) return { id: 'triste', face: '😟', label: 'malheureux', rate: 0.6 };
  return { id: 'detresse', face: '😢', label: 'en détresse', rate: 0.3 };
}

/**
 * Fait évoluer les besoins sur dt secondes. activity : 'work' | 'idle' | 'rest' | 'restHut'.
 * nearShaman : le chaman est proche (le lien se renforce). Retourne un nouvel objet. Pure.
 */
export function stepNeeds(needs, dt, { activity = 'idle', nearShaman = false, feast = false } = {}) {
  const m = dt / 60;
  const work = activity === 'work';
  const out = { ...needs };
  out.faim = clamp(out.faim - (work ? NEEDS.faim.work : NEEDS.faim.idle) * m, 0, 100);
  if (activity === 'restHut') out.repos = clamp(out.repos + 45 * m, 0, 100);
  else if (activity === 'rest') out.repos = clamp(out.repos + 28 * m, 0, 100);
  else out.repos = clamp(out.repos - (work ? NEEDS.repos.work : NEEDS.repos.idle) * m, 0, 100);
  out.lien = clamp(out.lien - NEEDS.lien.idle * m + (nearShaman ? 12 * m : 0) + (feast ? 60 * m : 0), 0, 100);
  return out;
}

/**
 * Probabilité qu'un rituel de conversion réussisse. Le chaman convainc, il ne contraint pas :
 * une créature blessée ou récemment attaquée refuse ; un habitant d'un autre peuple ne vient que s'il y est malheureux.
 */
export function conversionChance({ wildSpecies, people, harmony = 60, hurt = false, rivalSatisfaction = null }) {
  if (hurt) return 0;
  if (wildSpecies === 'trex') return 0;
  if (rivalSatisfaction !== null) return rivalSatisfaction < 40 ? clamp(0.35 + (40 - rivalSatisfaction) / 60, 0, 0.95) : 0;
  const kin = KIN[wildSpecies] ?? null;
  let p = kin === people ? 0.8 : 0.45;
  if (wildSpecies === 'raptor' || wildSpecies === 'triceratops') p *= 0.6;
  p *= 0.6 + 0.8 * clamp(harmony, 0, 100) / 100;          // un peuple heureux attire
  return clamp(p, 0.05, 0.95);
}

const SYLL = {
  humain: ['an', 'el', 'ma', 'ri', 'to', 'li', 'sa', 'no'],
  yeti: ['brr', 'ou', 'grou', 'ka', 'neg', 'hi'],
  palmier: ['ko', 'ko', 'pa', 'lu', 'nu', 'ti', 'ma'],
  grenouille: ['kro', 'ak', 'bu', 'lip', 'ra', 'oua'],
  ver: ['ss', 'zur', 'ka', 'ash', 'mi', 'ra'],
  loup: ['ra', 'ou', 'ka', 'vel', 'ska', 'gar'],
  slime: ['blo', 'pi', 'glu', 'po', 'ub', 'li'],
  golem: ['gor', 'ma', 'tok', 'ron', 'bar', 'du'],
};
/** Prénom d'habitant déterministe (graine entière). */
export function villagerName(people, seed) {
  const sy = SYLL[people] || SYLL.humain;
  let s = (seed * 2654435761) >>> 0 || 1;
  const r = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };
  const n = 2 + (r() < 0.4 ? 1 : 0);
  let name = '';
  for (let k = 0; k < n; k++) name += sy[Math.floor(r() * sy.length)];
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** Répartition automatique des tâches d'un peuple géré par le jeu (n habitants, besoins du village). Pure. */
export function autoTasks(n, stock, huts) {
  const tasks = [];
  const needFood = (stock.nourriture || 0) < n * 2;
  const needHut = huts * HUT_BEDS < n;
  const order = [
    needFood ? 'cueilleur' : 'bucheron',
    needHut ? 'batisseur' : 'guerrier',
    'bucheron', 'cueilleur', 'mineur', 'guerrier', needFood ? 'cueilleur' : 'libre', 'mineur',
  ];
  for (let i = 0; i < n; i++) tasks.push(order[i % order.length]);
  return tasks;
}
