// src/creator.js — Règles pures des créateurs du mode dieu : monstres, PNJ, objets, règles « quand… alors… ».
// Normalisation (tout champ hors limites est ramené dans ses bornes), compilation en descriptions d'entités,
// phrases lisibles des règles. Aucun accès au moteur : testable sous Node.

import { ELEMENTS } from './arcana.js';

const clamp = (v, a, b, d) => { const n = Number(v); return Number.isFinite(n) ? Math.max(a, Math.min(b, n)) : d; };
const str = (v, d, max = 60) => { const s = String(v ?? '').trim().slice(0, max); return s || d; };
const pick = (v, list, d) => (list.includes(v) ? v : d);
const color = (v, d = '#ffffff') => (/^#[0-9a-f]{6}$/i.test(String(v)) ? String(v).toLowerCase() : d);
/** Identifiant stable à partir d'un nom : minuscules, sans accents, tirets. */
export const slug = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'creation';
const itemId = (v) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_|_$/g, '').slice(0, 32);

/* --------------------------------------------------------------- Comportements */
export const MONSTER_BEHAVIOURS = Object.freeze({
  errant: 'Erre autour de chez lui',
  chasseur: 'Poursuit le joueur qui approche',
  peureux: 'S’enfuit quand on approche',
  gardien: 'Garde sa place, attaque de près',
  immobile: 'Ne bouge pas',
});
export const NPC_BEHAVIOURS = Object.freeze({
  immobile: 'Reste à sa place',
  promeneur: 'Se promène tranquillement',
  suiveur: 'Suit le joueur',
});
export const NPC_ROLES = Object.freeze({
  conteur: 'Raconte (dialogue)',
  marchand: 'Échange un objet contre un autre',
  quete: 'Demande des objets, donne une récompense',
});
export const ITEM_KINDS = Object.freeze({
  nourriture: 'Nourriture (se mange)',
  potion: 'Potion (vie, mana)',
  materiau: 'Matériau (pour fabriquer)',
});

/* --------------------------------------------------------------- Monstres */
export function normalizeMonster(d = {}) {
  const name = str(d.name, 'Monstre', 40);
  return {
    id: slug(d.id || name),
    name,
    anim: str(d.anim, 'slime_bounce', 40),
    size: clamp(d.size, 0.4, 4, 1),
    tint: color(d.tint),
    hp: Math.round(clamp(d.hp, 1, 200, 4)),
    damage: Math.round(clamp(d.damage, 0, 10, 1)),
    speed: clamp(d.speed, 0, 8, 2),
    aggro: clamp(d.aggro, 1, 30, 7),
    behaviour: pick(d.behaviour, Object.keys(MONSTER_BEHAVIOURS), 'errant'),
    element: ELEMENTS[d.element] ? d.element : '',
    drop: itemId(d.drop) || 'gelee',
    dropQty: Math.round(clamp(d.dropQty, 0, 20, 1)),
    xp: Math.round(clamp(d.xp, 0, 500, 10)),
    cause: pick(d.cause, ['hit', 'ice', 'lava'], 'hit'),
  };
}
/** Description d'entité (scène) d'un monstre créé, à la position donnée. */
export function compileMonster(def, pos) {
  const m = normalizeMonster(def);
  return {
    kind: 'actor', name: m.name, position: [pos[0], pos[1], pos[2]], tags: ['enemy', 'creation', `cree-${m.id}`],
    sprite: { anim: m.anim, size: [m.size, m.size], tint: m.tint },
    body: { dynamic: true, radius: Math.min(0.9, 0.28 * m.size), height: Math.min(2.4, 0.7 * m.size), gravityScale: 1 },
    components: [
      { type: 'Health', props: { maxHp: m.hp, contactDamage: m.damage, damageCause: m.cause, drop: m.drop, dropQty: m.dropQty, xp: m.xp } },
      { type: 'Brain', props: { behaviour: m.behaviour, speed: m.speed, aggro: m.aggro, element: m.element, creation: m.id, home: [pos[0], pos[1], pos[2]] } },
    ],
  };
}

/* --------------------------------------------------------------- PNJ */
export function normalizeNpc(d = {}) {
  const name = str(d.name, 'Habitant', 40);
  return {
    id: slug(d.id || name),
    name,
    anim: str(d.anim, 'elder_idle', 40),
    size: clamp(d.size, 0.5, 3, 1.2),
    tint: color(d.tint),
    behaviour: pick(d.behaviour, Object.keys(NPC_BEHAVIOURS), 'immobile'),
    role: pick(d.role, Object.keys(NPC_ROLES), 'conteur'),
    lines: str(d.lines, 'Bonjour !', 600),
    want: itemId(d.want) || 'baies',
    wantQty: Math.round(clamp(d.wantQty, 1, 50, 3)),
    give: itemId(d.give) || 'coin',
    giveQty: Math.round(clamp(d.giveQty, 1, 50, 1)),
    thanks: str(d.thanks, 'Merci beaucoup !', 200),
  };
}
export function compileNpc(def, pos) {
  const n = normalizeNpc(def);
  return {
    kind: 'actor', name: n.name, position: [pos[0], pos[1], pos[2]], tags: ['npc', 'creation', `cree-${n.id}`],
    sprite: { anim: n.anim, size: [n.size, n.size], tint: n.tint },
    body: { dynamic: true, radius: 0.3, height: Math.min(1.6, n.size * 0.85), gravityScale: 1 },
    components: [
      { type: 'InteractableDialogue', props: { speaker: n.name, lines: n.lines, radius: 1.8, key: 'KeyE', lockPlayer: true, facePlayer: true, repeatable: true } },
      { type: 'Brain', props: { behaviour: n.behaviour, speed: 1.4, aggro: 0, element: '', creation: n.id, home: [pos[0], pos[1], pos[2]] } },
      { type: 'NpcRole', props: { role: n.role, want: n.want, wantQty: n.wantQty, give: n.give, giveQty: n.giveQty, thanks: n.thanks } },
    ],
  };
}

/**
 * Échange d'un PNJ (pur) : count(item) → nombre. Retourne { ok, take: {item: n}, give: {item: n}, text }.
 * Quête : une seule fois (done). Marchand : à chaque fois.
 */
export function npcDeal(role, count, done = false) {
  if (role.role === 'conteur') return { ok: false, text: null };
  if (role.role === 'quete' && done) return { ok: false, text: role.thanks };
  const have = count(role.want);
  if (have < role.wantQty) return { ok: false, text: `Il me faudrait ${role.wantQty} ${role.want} (tu en as ${have}).` };
  return { ok: true, take: { [role.want]: role.wantQty }, give: { [role.give]: role.giveQty }, text: role.role === 'quete' ? role.thanks : `Marché conclu : ${role.giveQty} ${role.give} pour ${role.wantQty} ${role.want}.` };
}

/* --------------------------------------------------------------- Objets */
export function normalizeItem(d = {}) {
  const name = str(d.name, 'Objet', 40);
  const id = itemId(d.id || name) || 'objet';
  const ing = {};
  for (const [k, n] of Object.entries(d.recipe || {})) { const kk = itemId(k); const nn = Math.round(clamp(n, 0, 50, 0)); if (kk && nn > 0 && kk !== id) ing[kk] = nn; }
  return {
    id, name,
    kind: pick(d.kind, Object.keys(ITEM_KINDS), 'nourriture'),
    food: Math.round(clamp(d.food, 0, 100, 20)),
    heal: Math.round(clamp(d.heal, 0, 20, 0)),
    mana: Math.round(clamp(d.mana, 0, 10, 0)),
    recipe: ing,
    qty: Math.round(clamp(d.qty, 1, 20, 1)),
  };
}
/** Ligne de recette pour l'atelier (format du plugin narrative), ou null sans ingrédients. */
export function itemRecipeLine(def) {
  const it = normalizeItem(def);
  const parts = Object.entries(it.recipe).map(([k, n]) => `${k}*${n}`);
  return parts.length ? `${it.name.replace(/[:>\n]/g, ' ')} : ${parts.join(' + ')} -> item ${it.id} ${it.qty}` : null;
}

/* --------------------------------------------------------------- Règles « quand… alors… » */
export const TRIGGERS = Object.freeze({
  debut: 'au lancement du jeu',
  zone: 'quand le joueur entre dans une zone',
  tuer: 'quand on bat un monstre',
  ramasser: 'quand on a assez d’un objet',
  parler: 'quand on a parlé à un PNJ',
  minuterie: 'toutes les N secondes',
});
export const ACTIONS = Object.freeze({
  banniere: 'afficher un message',
  donner: 'donner des objets',
  apparaitre: 'faire apparaître des monstres',
  seisme: 'déclencher un séisme',
  eruption: 'faire entrer le volcan en éruption',
  meteorite: 'faire tomber une météorite',
  soigner: 'soigner le joueur',
  signal: 'émettre un signal (pour d’autres plugins)',
});

export function normalizeRule(d = {}) {
  d = d || {};
  const t = d.trigger || {}, a = d.action || {};
  const trigger = { kind: pick(t.kind, Object.keys(TRIGGERS), 'debut') };
  if (trigger.kind === 'zone') Object.assign(trigger, { x: clamp(t.x, -1e4, 1e4, 0), z: clamp(t.z, -1e4, 1e4, 0), radius: clamp(t.radius, 1, 50, 4) });
  if (trigger.kind === 'tuer') Object.assign(trigger, { name: str(t.name, 'Monstre', 40), count: Math.round(clamp(t.count, 1, 99, 1)) });
  if (trigger.kind === 'ramasser') Object.assign(trigger, { item: itemId(t.item) || 'bois', qty: Math.round(clamp(t.qty, 1, 999, 5)) });
  if (trigger.kind === 'parler') Object.assign(trigger, { name: str(t.name, 'Habitant', 40) });
  if (trigger.kind === 'minuterie') Object.assign(trigger, { every: clamp(t.every, 5, 3600, 60) });
  const action = { kind: pick(a.kind, Object.keys(ACTIONS), 'banniere') };
  if (action.kind === 'banniere') action.text = str(a.text, 'Il se passe quelque chose…', 200);
  if (action.kind === 'donner') Object.assign(action, { item: itemId(a.item) || 'coin', qty: Math.round(clamp(a.qty, 1, 99, 1)) });
  if (action.kind === 'apparaitre') Object.assign(action, { monster: slug(a.monster || 'slime'), count: Math.round(clamp(a.count, 1, 8, 1)), where: pick(a.where, ['joueur', 'zone'], 'joueur') });
  if (action.kind === 'soigner') action.amount = Math.round(clamp(a.amount, 1, 20, 6));
  if (action.kind === 'signal') action.name = String(a.name || 'regle:declenchee').replace(/[^\w:.-]/g, '').slice(0, 60) || 'regle:declenchee';
  const label = str(d.label, '', 60);
  return { id: str(d.id, `r-${Math.abs(hashString(JSON.stringify([trigger, action]))).toString(36)}`, 40), label, once: d.once !== false, enabled: d.enabled !== false, trigger, action };
}

function hashString(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h | 0; }

/** Phrase française lisible d'une règle (affichée dans l'éditeur). */
export function ruleText(rule) {
  const r = normalizeRule(rule);
  const t = r.trigger, a = r.action;
  const when = {
    debut: 'Au lancement du jeu',
    zone: `Quand le joueur entre dans la zone (${Math.round(t.x)}, ${Math.round(t.z)}) de ${t.radius} m`,
    tuer: `Quand on a battu ${t.count} « ${t.name} »`,
    ramasser: `Quand on a ${t.qty} ${t.item}`,
    parler: `Quand on a parlé à « ${t.name} »`,
    minuterie: `Toutes les ${t.every} s`,
  }[t.kind];
  const then = {
    banniere: `afficher « ${a.text} »`,
    donner: `donner ${a.qty} ${a.item}`,
    apparaitre: `faire apparaître ${a.count} « ${a.monster} » ${a.where === 'zone' ? 'dans la zone' : 'près du joueur'}`,
    seisme: 'déclencher un séisme',
    eruption: 'réveiller le volcan',
    meteorite: 'faire tomber une météorite',
    soigner: `soigner de ${a.amount / 2} cœur${a.amount > 2 ? 's' : ''}`,
    signal: `émettre « ${a.name} »`,
  }[a.kind];
  return `${when}, ${then}${r.once && t.kind !== 'minuterie' ? ' (une fois)' : ''}.`;
}

/** Valeurs par défaut d'un projet de création vide (scene.ext.creator). */
export function emptyProject() { return { monsters: [], npcs: [], items: [], rules: [] }; }
/** Nettoie un projet chargé (fichier, sauvegarde) : tout est renormalisé, doublons d'identifiants retirés. */
export function normalizeProject(p = {}) {
  const uniq = (list, norm) => {
    const seen = new Set(), out = [];
    for (const d of Array.isArray(list) ? list.slice(0, 200) : []) { if (!d || typeof d !== 'object') continue; const n = norm(d); if (!seen.has(n.id)) { seen.add(n.id); out.push(n); } }
    return out;
  };
  return { monsters: uniq(p.monsters, normalizeMonster), npcs: uniq(p.npcs, normalizeNpc), items: uniq(p.items, normalizeItem), rules: uniq(p.rules, normalizeRule) };
}
