// src/netcode.js — Logique pure du jeu à deux (sans DOM, sans WebRTC) : codes d'invitation, validation
// zéro-confiance des messages du partenaire, débit limité, découpage des gros envois, interpolation.
//
// Le partenaire n'est jamais cru sur parole : chaque message est revalidé (types, bornes, longueurs),
// et les effets côté hôte (coups, constructions, cadeaux) sont bornés en portée et en fréquence.

export const PROTOCOL = 1;
export const CODE_PREFIX = 'M25D';
export const MAX_SCENE_BYTES = 8 * 1024 * 1024;   // scène décompressée
export const CHUNK_BYTES = 16 * 1024;             // au-dessous des limites SCTP de tous les navigateurs
export const MAX_REMOTE_ENTITIES = 160;
export const EMOTES = Object.freeze({ salut: '👋', coeur: '❤', bravo: '👍', attention: '⚠', aide: '🆘', rire: '😄' });

const finite = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : null);
const int = (v, lo, hi) => { const n = finite(v, lo, hi); return n === null ? null : Math.round(n); };
const text = (v, max, re = null) => {
  if (typeof v !== 'string') return null;
  const s = v.normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '').trim().slice(0, max);
  return re && !re.test(s) ? null : s;
};
const ITEM_RE = /^[a-z0-9_]{1,32}$/;
const ANIM_RE = /^[a-z0-9_]{1,40}$/;
const COLOR_RE = /^#[0-9a-f]{6}$/i;
const COORD = 1e5;

/* --------------------------------------------------------------- Codes d'invitation (SDP compressé) */
const b64url = {
  enc(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },
  dec(str) {
    const s = str.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  },
};
const hasCompression = () => typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';

async function pipe(bytes, stream, limit = Infinity) {
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
  const parts = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > limit) { await reader.cancel(); throw new Error('données trop volumineuses'); }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.byteLength; }
  return out;
}
export const deflate = (bytes) => (hasCompression() ? pipe(bytes, new CompressionStream('deflate-raw')) : Promise.resolve(bytes));
export const inflate = (bytes, limit = MAX_SCENE_BYTES) => (hasCompression() ? pipe(bytes, new DecompressionStream('deflate-raw'), limit) : Promise.resolve(bytes));

/**
 * Code d'invitation / de réponse : « M25D1-I.xxxxx » (I = invitation, R = réponse ; 1 = compressé, 0 = brut).
 * Contenu : { v, kind, sdp, name }. Les sauts de ligne et espaces collés par erreur sont ignorés.
 */
export async function encodeCode(kind, sdp, name) {
  const json = new TextEncoder().encode(JSON.stringify({ v: PROTOCOL, kind, sdp, name: String(name || '').slice(0, 24) }));
  const z = hasCompression();
  const body = z ? await deflate(json) : json;
  return `${CODE_PREFIX}${z ? 1 : 0}-${kind === 'offer' ? 'I' : 'R'}.${b64url.enc(body)}`;
}
export async function decodeCode(code, expectKind) {
  const raw = String(code || '').replace(/\s+/g, '');
  const m = /^M25D([01])-([IR])\.([A-Za-z0-9_-]{16,20000})$/.exec(raw);
  if (!m) throw new Error('code illisible : copie-le en entier');
  const kind = m[2] === 'I' ? 'offer' : 'answer';
  if (expectKind && kind !== expectKind) throw new Error(expectKind === 'offer' ? 'c’est un code de réponse, pas une invitation' : 'c’est une invitation, pas une réponse');
  let bytes = b64url.dec(m[3]);
  if (m[1] === '1') {
    if (!hasCompression()) throw new Error('ce navigateur ne sait pas lire ce code');
    bytes = await inflate(bytes, 64 * 1024);
  }
  const o = JSON.parse(new TextDecoder().decode(bytes));
  if (!o || o.v !== PROTOCOL) throw new Error('versions différentes du jeu : mettez-les à jour toutes les deux');
  if (o.kind !== kind || typeof o.sdp !== 'string' || o.sdp.length > 60000 || !o.sdp.startsWith('v=0')) throw new Error('code abîmé');
  return { kind, sdp: o.sdp, name: text(o.name, 24) || 'Ami' };
}
/** Nombre de candidats réseau d'un SDP (0 = aucune route : les deux appareils ne pourront pas se joindre). */
export const sdpCandidates = (sdp) => (String(sdp).match(/^a=candidate:/gm) || []).length;

/* --------------------------------------------------------------- Découpage des gros envois */
export function chunk(bytes, size = CHUNK_BYTES) {
  const out = [];
  for (let i = 0; i < bytes.length; i += size) out.push(bytes.subarray(i, i + size));
  return out;
}
/** Réassemble un envoi annoncé ({ id, total, bytes }) ; refuse ce qui dépasse l'annonce. */
export class Reassembler {
  constructor(maxBytes = MAX_SCENE_BYTES) { this.max = maxBytes; this.cur = null; }
  begin(id, total, bytes) {
    if (!Number.isInteger(total) || total < 1 || total > 4096 || !Number.isInteger(bytes) || bytes < 1 || bytes > this.max) throw new Error('envoi annoncé invalide');
    this.cur = { id, total, bytes, parts: [], got: 0 };
  }
  push(id, part) {
    const c = this.cur;
    if (!c || c.id !== id) throw new Error('morceau inattendu');
    if (!(part instanceof Uint8Array) || c.got + part.byteLength > c.bytes) throw new Error('envoi plus gros qu’annoncé');
    c.parts.push(part); c.got += part.byteLength;
    if (c.parts.length > c.total) throw new Error('trop de morceaux');
    if (c.got < c.bytes) return null;
    const out = new Uint8Array(c.bytes);
    let o = 0;
    for (const p of c.parts) { out.set(p, o); o += p.byteLength; }
    this.cur = null;
    return out;
  }
  get progress() { return this.cur ? this.cur.got / this.cur.bytes : 0; }
}

/* --------------------------------------------------------------- Débit limité (seau à jetons) */
export class RateLimiter {
  /** rates : { type: [jetons par seconde, réserve] } */
  constructor(rates) { this.rates = rates; this.b = new Map(); }
  allow(type, now) {
    const r = this.rates[type];
    if (!r) return true;
    let s = this.b.get(type);
    if (!s) { s = { tokens: r[1], t: now }; this.b.set(type, s); }
    s.tokens = Math.min(r[1], s.tokens + (now - s.t) * r[0]);
    s.t = now;
    if (s.tokens < 1) return false;
    s.tokens -= 1;
    return true;
  }
}
export const DEFAULT_RATES = Object.freeze({ pose: [40, 40], state: [40, 40], hit: [20, 20], cell: [12, 12], gift: [1, 3], emote: [2, 4], hurt: [6, 6], rescue: [0.5, 1], kill: [60, 60] });

/* --------------------------------------------------------------- Validation des messages */
const vec = (a) => (Array.isArray(a) && a.length === 3 ? a.map((v) => finite(v, -COORD, COORD)) : null);
const okVec = (v) => v && v.every((x) => x !== null);

function pose(p) {
  if (!p || typeof p !== 'object') return null;
  const pos = vec(p.p);
  if (!okVec(pos)) return null;
  return {
    p: pos,
    anim: text(p.anim, 40, ANIM_RE) || 'hero_idle',
    flip: !!p.flip,
    dead: !!p.dead,
    hp: int(p.hp, 0, 99) ?? 0,
    max: int(p.max, 1, 99) ?? 6,
    av: text(p.av, 20, /^[a-z]{1,20}$/) || 'humain',
    tint: text(p.tint, 7, COLOR_RE) || '#ffffff',
  };
}

/** Entrée de créature distante : [id, x, y, z, anim, flip, w, h, tint, hpFrac]. */
function remoteEntity(a) {
  if (!Array.isArray(a) || a.length !== 10) return null;
  const id = int(a[0], 0, 2 ** 31);
  const x = finite(a[1], -COORD, COORD), y = finite(a[2], -COORD, COORD), z = finite(a[3], -COORD, COORD);
  const anim = text(a[4], 40, ANIM_RE);
  const w = finite(a[6], 0.1, 12), h = finite(a[7], 0.1, 12);
  if (id === null || x === null || y === null || z === null || !anim || w === null || h === null) return null;
  return { id, p: [x, y, z], anim, flip: !!a[5], size: [w, h], tint: text(a[8], 7, COLOR_RE) || '#ffffff', hp: finite(a[9], 0, 1) ?? 1 };
}

/**
 * Valide un message reçu. from : 'host' | 'guest' (rôle de l'expéditeur). Retourne le message nettoyé ou null.
 * Les types qu'un rôle n'a pas le droit d'envoyer sont refusés (un invité ne dicte pas le monde).
 */
export function validateMessage(m, from) {
  if (!m || typeof m !== 'object' || typeof m.t !== 'string') return null;
  const host = from === 'host', guest = from === 'guest';
  switch (m.t) {
    case 'hello': {
      if (!guest) return null;
      return { t: 'hello', v: int(m.v, 0, 99), name: text(m.name, 24) || 'Ami', av: text(m.av, 20, /^[a-z]{1,20}$/) || 'humain' };
    }
    case 'welcome': {
      if (!host) return null;
      const id = int(m.id, 1, 2 ** 31), total = int(m.total, 1, 4096), bytes = int(m.bytes, 1, MAX_SCENE_BYTES);
      if (id === null || total === null || bytes === null) return null;
      return { t: 'welcome', v: int(m.v, 0, 99), name: text(m.name, 24) || 'Ami', id, total, bytes, z: !!m.z };
    }
    case 'pose': { const p = pose(m.s); return p ? { t: 'pose', s: p } : null; }
    case 'state': {
      if (!host) return null;
      const list = Array.isArray(m.e) ? m.e.slice(0, MAX_REMOTE_ENTITIES).map(remoteEntity).filter(Boolean) : [];
      return { t: 'state', e: list, seq: int(m.seq, 0, 2 ** 31) ?? 0, clock: finite(m.clock, 0, 1e9) };
    }
    case 'kill': { if (!host) return null; const id = int(m.id, 0, 2 ** 31); return id === null ? null : { t: 'kill', id }; }
    case 'hit': {
      if (!guest) return null;
      const id = int(m.id, 0, 2 ** 31), dmg = int(m.dmg, 1, 12);
      if (id === null || dmg === null) return null;
      const element = text(m.el, 10, /^(feu|glace|foudre|terre)$/) || null;
      return { t: 'hit', id, dmg, element };
    }
    case 'hurt': {
      if (!host) return null;
      const amount = int(m.amount, 1, 10);
      const at = vec(m.at);
      if (amount === null) return null;
      return { t: 'hurt', amount, cause: text(m.cause, 8, /^(hit|ice|lava)$/) || 'hit', at: okVec(at) ? at : null };
    }
    case 'cell': {
      const x = finite(m.x, -COORD, COORD), z = finite(m.z, -COORD, COORD), y = finite(m.y, -COORD, COORD), d = int(m.d, -2, 1);
      if (x === null || z === null || y === null || d === null || d === 0) return null;
      return { t: 'cell', x, z, y, d };
    }
    case 'gift': {
      const item = text(m.item, 32, ITEM_RE), qty = int(m.qty, 1, 10);
      return item && qty ? { t: 'gift', item, qty } : null;
    }
    case 'emote': { const e = text(m.e, 12, /^[a-z]{1,12}$/); return e && EMOTES[e] ? { t: 'emote', e } : null; }
    case 'rescue': return { t: 'rescue' };
    case 'bye': return { t: 'bye' };
    default: return null;
  }
}

/* --------------------------------------------------------------- Interpolation (≈ 100 ms de retard) */
export class Interp {
  constructor(delay = 0.1) { this.delay = delay; this.buf = []; }
  push(t, p) {
    this.buf.push({ t, p: [p[0], p[1], p[2]] });
    if (this.buf.length > 20) this.buf.shift();
  }
  /** Position à l'instant t (avec retard) ; extrapolation coupée au-delà de 250 ms. */
  sample(t, out = [0, 0, 0]) {
    const b = this.buf;
    if (!b.length) return null;
    const rt = t - this.delay;
    if (rt <= b[0].t) { out[0] = b[0].p[0]; out[1] = b[0].p[1]; out[2] = b[0].p[2]; return out; }
    for (let i = b.length - 1; i > 0; i--) {
      const a = b[i - 1], c = b[i];
      if (rt >= a.t && rt <= c.t) {
        const f = c.t > a.t ? (rt - a.t) / (c.t - a.t) : 1;
        for (let k = 0; k < 3; k++) out[k] = a.p[k] + (c.p[k] - a.p[k]) * f;
        return out;
      }
    }
    const last = b[b.length - 1];
    out[0] = last.p[0]; out[1] = last.p[1]; out[2] = last.p[2];
    return out;
  }
}

/** Portée maximale d'un coup relayé (mètres, du personnage distant à sa cible : sorts compris). */
export const HIT_REACH = 14;
/** Distance maximale entre un joueur et la case qu'il creuse ou construit. */
export const CELL_REACH = 3.5;
