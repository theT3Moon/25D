// plugins/coop.js — Jeu à deux à distance, en pair à pair (WebRTC), sans compte ni serveur de jeu.
//
// Connexion : l'hôte crée une invitation (code à copier), l'ami la colle et renvoie un code de réponse.
// Par défaut, aucune adresse ne sort du réseau local : seuls les appareils du même Wi-Fi se trouvent.
// La case « Internet » des réglages ajoute un serveur public STUN (il voit l'adresse internet des deux appareils,
// jamais la partie).
//
// Modèle : l'hôte fait autorité sur le monde. À la connexion, l'ami reçoit la scène de l'hôte (terrain, constructions,
// créations) ; ses propres créatures sont retirées et remplacées par des « marionnettes » qui suivent celles de l'hôte.
// Ses coups sont relayés à l'hôte (portée vérifiée), l'hôte renvoie les dégâts de contact. Chaque joueur garde
// son inventaire ; creuser, construire, cadeaux, émotes et « relever un ami tombé » sont partagés.
// En quittant, l'ami retrouve son propre monde, intact.

import {
  PROTOCOL, EMOTES, CHUNK_BYTES, HIT_REACH, CELL_REACH, DEFAULT_RATES,
  encodeCode, decodeCode, sdpCandidates, deflate, inflate, chunk, Reassembler, RateLimiter, validateMessage, Interp,
} from '../src/netcode.js';

let C = null;
const SCENE_EXT = ['terrain', 'studio', 'creator'];
const flat = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
function svc(name) { return C.ctx.engine.services.get(name); }
function banner(t, s = 3) { const i = svc('inventory'); if (i && i.banner) i.banner(t, s); }
function player() { return C.ctx.engine.findByTag('player'); }
const now = () => performance.now() / 1000;

/* --------------------------------------------------------------- Transport */
function rtcConfig() {
  const s = C.settings;
  const url = String(s.stunUrl || '').trim();
  return { iceServers: s.internet && /^stuns?:[\w.-]+(:\d{1,5})?$/.test(url) ? [{ urls: url }] : [], iceCandidatePoolSize: 0 };
}
/** Attend la fin de la collecte des candidats (sans échange en continu : tout tient dans le code). */
function gathered(pc, ms = 4000) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((res) => {
    const t = setTimeout(done, ms);
    function done() { clearTimeout(t); pc.removeEventListener('icegatheringstatechange', check); res(); }
    function check() { if (pc.iceGatheringState === 'complete') done(); }
    pc.addEventListener('icegatheringstatechange', check);
  });
}

function send(msg) {
  const dc = C.dc;
  if (!dc || dc.readyState !== 'open') return false;
  try { dc.send(JSON.stringify(msg)); return true; } catch { return false; }
}
async function sendBytes(bytes) {
  const dc = C.dc;
  for (const part of chunk(bytes, CHUNK_BYTES)) {
    if (!dc || dc.readyState !== 'open') throw new Error('connexion fermée pendant l’envoi');
    if (dc.bufferedAmount > 1 << 20) await new Promise((r) => { dc.bufferedAmountLowThreshold = 256 << 10; dc.addEventListener('bufferedamountlow', r, { once: true }); });
    dc.send(part);
  }
}

function wire(dc) {
  C.dc = dc;
  dc.binaryType = 'arraybuffer';
  dc.addEventListener('open', onOpen);
  dc.addEventListener('close', () => { if (C && C.role) leave('La connexion avec ton ami est fermée.'); });
  dc.addEventListener('message', (ev) => {
    if (!C) return;
    try {
      if (typeof ev.data === 'string') {
        if (ev.data.length > 256 * 1024) return;
        onMessage(JSON.parse(ev.data));
      } else if (C.role === 'guest' && C.rx.cur) {
        const done = C.rx.push(C.welcome.id, new Uint8Array(ev.data));
        setStatus(`Réception du monde… ${Math.round(C.rx.progress * 100)} %`);
        if (done) adoptScene(done).catch((err) => leave(`Monde reçu illisible : ${err.message}`));
      }
    } catch (err) {
      C.ctx.log(`[coop] message ignoré : ${err.message}`);
    }
  });
}

function newPeer() {
  closePeer();
  const pc = new RTCPeerConnection(rtcConfig());
  C.pc = pc;
  pc.addEventListener('connectionstatechange', () => {
    if (!C || C.pc !== pc) return;
    const st = pc.connectionState;
    if (st === 'failed') leave(C.settings.internet ? 'Connexion impossible (réseau trop fermé).' : 'Connexion impossible : êtes-vous sur le même Wi-Fi ? Sinon, autorise Internet dans les réglages du plugin coop.');
    else if (st === 'disconnected') C.lostAt = now();
    else if (st === 'connected') C.lostAt = 0;
  });
  return pc;
}
function closePeer() {
  if (!C) return;
  try { if (C.dc) C.dc.close(); } catch { /* déjà fermé */ }
  try { if (C.pc) C.pc.close(); } catch { /* déjà fermé */ }
  C.dc = null; C.pc = null;
}

/** Hôte : crée l'invitation. */
async function invite() {
  if (C.role) return;
  C.phase = 'inviting'; C.code = ''; setStatus('Préparation de l’invitation…');
  const pc = newPeer();
  wire(pc.createDataChannel('m25d', { ordered: true }));
  await pc.setLocalDescription(await pc.createOffer());
  await gathered(pc);
  if (sdpCandidates(pc.localDescription.sdp) === 0) throw new Error('aucune route réseau trouvée sur cet appareil');
  C.pending = 'host';
  C.code = await encodeCode('offer', pc.localDescription.sdp, C.settings.playerName);
  setStatus('Envoie ce code à ton ami, puis colle sa réponse.');
}
/** Hôte : colle la réponse de l'ami. */
async function acceptAnswer(code) {
  if (C.pending !== 'host' || !C.pc) throw new Error('crée d’abord une invitation');
  const r = await decodeCode(code, 'answer');
  await C.pc.setRemoteDescription({ type: 'answer', sdp: r.sdp });
  C.partnerName = r.name;
  C.deadline = now() + 45;
  setStatus(`Connexion avec ${r.name}…`);
}
/** Ami : colle l'invitation, obtient le code de réponse. */
async function join(code) {
  if (C.role) return;
  const r = await decodeCode(code, 'offer');
  C.phase = 'joining'; C.code = '';
  const pc = newPeer();
  pc.addEventListener('datachannel', (ev) => wire(ev.channel));
  await pc.setRemoteDescription({ type: 'offer', sdp: r.sdp });
  await pc.setLocalDescription(await pc.createAnswer());
  await gathered(pc);
  C.pending = 'guest';
  C.partnerName = r.name;
  C.deadline = now() + 90;
  C.code = await encodeCode('answer', pc.localDescription.sdp, C.settings.playerName);
  setStatus(`Renvoie ce code à ${r.name} et attends…`);
}

function onOpen() {
  C.role = C.pending; C.pending = null; C.deadline = 0;
  C.phase = 'connected';
  C.rl = new RateLimiter(DEFAULT_RATES);
  if (C.role === 'guest') {
    send({ t: 'hello', v: PROTOCOL, name: C.settings.playerName, av: (svc('avatar') && svc('avatar').id) || 'humain' });
    setStatus('Connecté ! Réception du monde de ton ami…');
  } else setStatus('Connecté ! Envoi du monde…');
  C.ctx.signals.emit('coop:connected', { role: C.role });
  renderPanel(); paintButton();
}

/* --------------------------------------------------------------- Messages */
function onMessage(raw) {
  const from = C.role === 'host' ? 'guest' : 'host';
  const m = validateMessage(raw, from);
  if (!m || !C.rl.allow(m.t, now())) return;
  switch (m.t) {
    case 'hello':
      if (m.v !== PROTOCOL) { send({ t: 'bye' }); leave('Ton ami a une autre version du jeu.'); return; }
      C.partnerName = m.name;
      shareWorld().catch((err) => leave(`Envoi du monde impossible : ${err.message}`));
      break;
    case 'welcome':
      if (m.v !== PROTOCOL) { leave('Ton ami a une autre version du jeu.'); return; }
      C.welcome = m; C.partnerName = m.name;
      C.rx.begin(m.id, m.total, m.bytes);
      break;
    case 'pose': onPose(m.s); break;
    case 'state': {
      onState(m.e);
      // Même heure chez les deux joueurs (la nuit tombe ensemble).
      const dn = svc('daynight');
      if (C.role === 'guest' && dn && m.clock !== null && Math.abs(dn.time - m.clock) > 3) dn.time = m.clock;
      break;
    }
    case 'kill': onKill(m.id); break;
    case 'hit': onHit(m); break;
    case 'hurt': { const sk = svc('skills'); if (sk && sk.damage) sk.damage(m.amount, m.at, m.cause); break; }
    case 'cell': onCell(m); break;
    case 'gift': {
      const inv = svc('inventory');
      if (!inv) break;
      inv.add(m.item, m.qty);
      banner(`🎁 ${C.partnerName} t’offre ${m.qty} ${inv.labelOf ? inv.labelOf(m.item) : m.item} !`, 3);
      C.ctx.signals.emit('coop:gift', { from: 'partner', item: m.item, qty: m.qty });
      break;
    }
    case 'emote': showEmote(m.e); break;
    case 'rescue': {
      const sk = svc('skills');
      if (sk && sk.rescue && sk.rescue()) { banner(`🤝 ${C.partnerName} t’a relevé !`, 3); C.ctx.signals.emit('coop:rescued', { by: 'partner' }); }
      break;
    }
    case 'bye': leave(`${C.partnerName} a quitté la partie.`); break;
    default: break;
  }
  if (m.t !== 'state' && m.t !== 'pose') renderPanelSoon();
}

/** Hôte : envoie l'état du monde (scène actuelle, sans les éléments éphémères). */
async function shareWorld() {
  const scene = C.ctx.engine.serializeScene();
  scene.ext = Object.fromEntries(Object.entries(scene.ext).filter(([k]) => SCENE_EXT.includes(k)));
  const raw = new TextEncoder().encode(JSON.stringify(scene));
  const z = await deflate(raw);
  const compressed = z !== raw;
  const id = 1 + Math.floor(Math.random() * 1e9);
  const parts = Math.ceil(z.byteLength / CHUNK_BYTES);
  send({ t: 'welcome', v: PROTOCOL, name: C.settings.playerName, id, total: parts, bytes: z.byteLength, z: compressed });
  await sendBytes(z);
  setStatus(`${C.partnerName} vous a rejoint !`);
  banner(`👥 ${C.partnerName} vous a rejoint !`, 3);
}

/** Ami : adopte le monde de l'hôte (son propre monde est mis de côté et rendu en quittant). */
async function adoptScene(bytes) {
  const json = new TextDecoder().decode(C.welcome.z ? await inflate(bytes) : bytes);
  const scene = JSON.parse(json);
  if (!scene || scene.format !== 'm25d-scene' || !Array.isArray(scene.entities) || scene.entities.length > 30000) throw new Error('format de scène inconnu');
  scene.ext = Object.fromEntries(Object.entries(scene.ext || {}).filter(([k]) => SCENE_EXT.includes(k)));
  const { engine, registry } = C.ctx;
  const av = svc('avatar');
  C.myAvatar = av ? av.id : null;
  C.backup = engine.mode === 'play' && engine._snapshot ? engine._snapshot : engine.serializeScene();
  const met = registry.plugins.get('meteor');
  if (met && C.savedMeteor === undefined) { C.savedMeteor = met.settings.interval; registry.setSettings('meteor', { interval: 0 }); }
  C.adopting = true;
  try {
    if (engine.mode === 'play') engine.stop();
    engine.loadScene(scene);
    engine.play();
  } finally { C.adopting = false; }
  cleanLocalCreatures();
  const sk = svc('skills');
  if (sk && sk.setProxy) sk.setProxy(proxy);
  C.joinedAt = now();
  C.placeNearHost = true;
  setTimeout(() => { if (C && C.role === 'guest' && C.myAvatar && svc('avatar')) svc('avatar').choose(C.myAvatar); }, 150);
  setStatus(`Vous jouez ensemble avec ${C.partnerName} !`);
  banner(`👥 Tu es dans le monde de ${C.partnerName} !`, 3);
  renderPanel();
}

/* --------------------------------------------------------------- Partenaire (fantôme) */
function onPose(s) {
  const P = C.partner;
  P.pose = s; P.seen = now();
  P.interp.push(now(), s.p);
  const { engine } = C.ctx;
  const atlas = engine.sprites;
  const anim = atlas.anims[s.anim] ? s.anim : 'hero_idle';
  if (!P.ghost || !engine.byId.has(P.ghost.id)) {
    P.ghost = engine.createEntity({ kind: 'actor', name: C.partnerName || 'Ami', transient: true, tags: ['remote-player', 'ally'], position: s.p, sprite: { anim, size: [1.2, 1.2], tint: s.tint } });
  }
  P.ghost.sprite.anim = anim;
  P.ghost.sprite.flipX = s.flip;
  P.ghost.sprite.tint = s.tint;
  // L'ami vient d'arriver : on le pose près de l'hôte (son héros venait du point de départ de la scène).
  if (C.role === 'guest' && C.placeNearHost) {
    C.placeNearHost = false;
    const pl = player();
    if (pl) {
      const t = [s.p[0] + 1.4, s.p[1] + 0.4, s.p[2] + 0.6];
      pl.position.set(t);
      if (pl.body) { pl.body.prev.set(t); pl.body.velocity.fill(0); }
      engine.spawn.set(t);
    }
  }
}
function myPose() {
  const pl = player();
  if (!pl) return null;
  const sk = svc('skills'), av = svc('avatar');
  return {
    p: [+pl.position[0].toFixed(2), +pl.position[1].toFixed(2), +pl.position[2].toFixed(2)],
    anim: pl.sprite.anim, flip: !!pl.sprite.flipX, dead: !!(sk && sk.dead), hp: sk ? sk.hp : 0, max: sk ? sk.maxHp : 6,
    av: av ? av.id : 'humain', tint: pl.sprite.tint || '#ffffff',
  };
}

/* --------------------------------------------------------------- Hôte : créatures et dégâts */
const healthOf = (e) => e.components.find((c) => c.type === 'Health');
function hostState() {
  const { engine } = C.ctx;
  const g = C.partner.ghost;
  const center = g ? g.position : (player() || {}).position;
  if (!center) return;
  const list = [];
  const sent = new Set();
  for (const e of engine.entities) {
    if (list.length >= 150) break;
    if (!e.sprite || e.visible === false || !healthOf(e)) continue;
    if (flat(e.position, center) > 40) continue;
    const sk = svc('skills');
    const h = sk && sk.healthOf ? sk.healthOf(e) : null;
    list.push([e.id, +e.position[0].toFixed(2), +e.position[1].toFixed(2), +e.position[2].toFixed(2), e.sprite.anim, !!e.sprite.flipX,
      +e.sprite.size[0].toFixed(2), +e.sprite.size[1].toFixed(2), /^#[0-9a-f]{6}$/i.test(e.sprite.tint || '') ? e.sprite.tint : '#ffffff', h ? +(h.hp / h.max).toFixed(2) : 1]);
    sent.add(e.id);
  }
  for (const id of C.lastSent) if (!engine.byId.has(id)) send({ t: 'kill', id });
  C.lastSent = sent;
  const dn = svc('daynight');
  send({ t: 'state', e: list, seq: ++C.seq, clock: dn ? +dn.time.toFixed(2) : undefined });
}
function hostContacts(dt) {
  const g = C.partner.ghost, P = C.partner;
  C.hurtCd = Math.max(0, C.hurtCd - dt);
  if (!g || !P.pose || P.pose.dead || C.hurtCd > 0) return;
  const { engine } = C.ctx;
  for (const e of engine.findAllByTag('enemy')) {
    const h = healthOf(e);
    if (!h || !(h.props.contactDamage > 0) || e.runtime.calmUntil > engine.time || e.runtime.frozenUntil > engine.time) continue;
    const r = 0.45 + (e.body ? e.body.radius : 0.3);
    if (flat(e.position, g.position) <= r && Math.abs(e.position[1] - g.position[1]) < 1.5) {
      send({ t: 'hurt', amount: h.props.contactDamage, cause: h.props.damageCause, at: Array.from(e.position, (v) => +v.toFixed(2)) });
      C.hurtCd = 1.0;
      return;
    }
  }
}
function onHit(m) {
  const { engine } = C.ctx;
  const e = engine.byId.get(m.id), g = C.partner.ghost;
  if (!e || !g || !healthOf(e) || flat(e.position, g.position) > HIT_REACH) return;
  const sk = svc('skills');
  if (sk) sk.hitEntity(e, m.dmg, g.position, { element: m.element || undefined, source: 'ami' });
}

/* --------------------------------------------------------------- Ami : marionnettes des créatures de l'hôte */
function cleanLocalCreatures() {
  const { engine } = C.ctx;
  for (const e of engine.entities.slice()) {
    if (e.runtime.remote !== undefined) continue;
    if (e.hasTag('enemy') || e.hasTag('boss') || healthOf(e)) engine.removeEntity(e);
  }
}
function onState(list) {
  if (C.role !== 'guest' || !C.joinedAt) return;
  const { engine } = C.ctx;
  const t = now();
  for (const r of list) {
    let pu = C.puppets.get(r.id);
    const anim = engine.sprites.anims[r.anim] ? r.anim : 'slime_bounce';
    if (!pu || !engine.byId.has(pu.e.id)) {
      const e = engine.createEntity({ kind: 'actor', name: 'créature', transient: true, tags: ['enemy', 'remote-puppet'], position: r.p, sprite: { anim, size: r.size, tint: r.tint } });
      e.runtime.remote = r.id;
      pu = { e, interp: new Interp(0.12), seen: t, hp: r.hp };
      C.puppets.set(r.id, pu);
    }
    pu.interp.push(t, r.p);
    pu.seen = t;
    if (r.hp < pu.hp) C.ctx.signals.emit('coop:hit', { entity: pu.e });
    pu.hp = r.hp;
    pu.e.sprite.anim = anim; pu.e.sprite.flipX = r.flip; pu.e.sprite.tint = r.tint;
    pu.e.sprite.size[0] = r.size[0]; pu.e.sprite.size[1] = r.size[1];
  }
}
function onKill(id) {
  const pu = C.puppets.get(id);
  if (!pu) return;
  const fx = svc('fx');
  if (fx) fx.burst([pu.e.position[0], pu.e.position[1] + 0.4, pu.e.position[2]], { count: 10, tile: 4, speed: 3, life: 0.6, size: 0.14 });
  // Un coup récent de l'ami : un peu d'expérience de combat pour lui aussi.
  if (C.myHits.has(id) && now() - C.myHits.get(id) < 4) C.ctx.signals.emit('rpg:xp', { skill: 'combat', amount: 6 });
  C.myHits.delete(id);
  C.ctx.engine.removeEntity(pu.e);
  C.puppets.delete(id);
}
function sendHit(pu, dmg, opts) {
  C.myHits.set(pu.e.runtime.remote, now());
  send({ t: 'hit', id: pu.e.runtime.remote, dmg: Math.max(1, Math.min(12, Math.round(dmg))), el: opts && opts.element ? opts.element : undefined });
  const fx = svc('fx');
  if (fx) fx.burst([pu.e.position[0], pu.e.position[1] + 0.5, pu.e.position[2]], { count: 4, tile: 4, speed: 2, life: 0.3, size: 0.1 });
}
function puppetsNear(pos, radius) {
  const out = [];
  for (const pu of C.puppets.values()) {
    const s = pu.e.sprite.size;
    const d = flat(pu.e.position, pos) - Math.max(0, s[0] * 0.28 - 0.3);
    const dy = pos[1] - pu.e.position[1];
    if (d <= radius && dy > -1.2 && dy < Math.max(1.6, s[1] * 0.6 + 0.4)) out.push([d, pu]);
  }
  return out.sort((a, b) => a[0] - b[0]).map((x) => x[1]);
}
/** Relais branché sur rpg (skills.setProxy) : les coups de l'ami visent les marionnettes et partent chez l'hôte. */
const proxy = {
  strike(pos, radius, dmg, opts) { const pu = puppetsNear(pos, radius)[0]; if (!pu) return false; sendHit(pu, dmg, opts); return true; },
  strikeAll(pos, radius, dmg, opts) { const l = puppetsNear(pos, radius); for (const pu of l) sendHit(pu, dmg, opts); return l.length; },
  hit(entity, dmg, opts) { const pu = entity && entity.runtime.remote !== undefined ? C.puppets.get(entity.runtime.remote) : null; if (!pu) return false; sendHit(pu, dmg, opts); return true; },
};

/* --------------------------------------------------------------- Terrain partagé */
function onCell(m) {
  const P = C.partner;
  if (!P.pose || Math.hypot(P.pose.p[0] - m.x, P.pose.p[2] - m.z) > CELL_REACH + 1.5) return;
  const ter = svc('terrain');
  if (ter && ter.exists && ter.adjustCell) ter.adjustCell(m.x, m.z, m.d, m.y);
}
function onLocalCell({ cell, delta, y }) {
  if (!C.role || !cell || !Number.isFinite(delta)) return;
  send({ t: 'cell', x: cell[0], z: cell[1], d: delta, y });
}

/* --------------------------------------------------------------- Actions de l'interface */
function giveItem(item) {
  const inv = svc('inventory');
  if (!C.role || !inv || inv.count(item) < 1) return 'Tu n’en as pas.';
  if (!C.rl.allow('gift', now())) return 'Doucement : un cadeau à la fois.';
  inv.add(item, -1);
  send({ t: 'gift', item, qty: 1 });
  C.ctx.signals.emit('coop:gift', { from: 'me', item, qty: 1 });
  return `Tu offres ${inv.labelOf ? inv.labelOf(item) : item} à ${C.partnerName}.`;
}
function emote(e) {
  if (!C.role || !EMOTES[e]) return;
  send({ t: 'emote', e });
  C.myEmote = { e, until: now() + 3 };
  C.ctx.signals.emit('coop:emote', { from: 'me', e });
}
function showEmote(e) {
  C.partner.emote = { e, until: now() + 3 };
  C.ctx.signals.emit('coop:emote', { from: 'partner', e });
}
function canRescue() {
  const P = C.partner, pl = player();
  return !!(C.role && P.pose && P.pose.dead && P.ghost && pl && flat(pl.position, P.ghost.position) < 2.6);
}
function rescue() {
  if (!canRescue()) return 'Approche-toi de ton ami tombé.';
  send({ t: 'rescue' });
  C.ctx.signals.emit('coop:rescued', { by: 'me' });
  return `Tu relèves ${C.partnerName} !`;
}

/** Fin de la partie à deux (volontaire ou non). L'ami retrouve son monde. */
function leave(reason) {
  if (!C) return;
  const wasGuest = C.role === 'guest' && C.joinedAt;
  if (C.dc && C.dc.readyState === 'open') send({ t: 'bye' });
  closePeer();
  const { engine, registry } = C.ctx;
  const sk = svc('skills');
  if (sk && sk.setProxy) sk.setProxy(null);
  for (const pu of C.puppets.values()) engine.removeEntity(pu.e);
  C.puppets.clear();
  if (C.partner.ghost) engine.removeEntity(C.partner.ghost);
  C.partner = freshPartner();
  if (C.savedMeteor !== undefined) { registry.setSettings('meteor', { interval: C.savedMeteor }); C.savedMeteor = undefined; }
  const had = C.role || C.pending;
  C.role = null; C.pending = null; C.phase = 'idle'; C.code = ''; C.joinedAt = 0; C.deadline = 0; C.lastSent = new Set(); C.myHits.clear();
  C.rx = new Reassembler();
  if (wasGuest && C.backup) {
    C.adopting = true;
    try { if (engine.mode === 'play') engine.stop(); engine.loadScene(C.backup); } finally { C.adopting = false; }
    C.backup = null;
  }
  if (had) {
    setStatus(reason || 'Partie à deux terminée.');
    if (reason) banner(reason, 4);
    C.ctx.signals.emit('coop:closed', { reason: reason || null });
  }
  renderPanel(); paintButton();
}

/* --------------------------------------------------------------- Interface */
const CSS = `
.m25d-coopbtn{position:absolute;right:calc(4px + env(safe-area-inset-right,0px));top:calc(50% - 124px);width:44px;height:44px;border-radius:50%;
  background:rgba(10,10,14,.9);border:1px solid #c8a84b;color:#f0d070;font:20px/1 system-ui,sans-serif;pointer-events:auto;cursor:pointer;touch-action:manipulation;z-index:4}
.m25d-coopbtn[hidden]{display:none}
.m25d-coopbtn.on{background:#3a8a4a;border-color:#8fe08f;color:#fff}
.m25d-coop{position:absolute;inset:0;display:grid;place-items:center;background:rgba(6,6,10,.55);pointer-events:auto;z-index:8;
  font:12px/1.4 "IBM Plex Mono",ui-monospace,Consolas,monospace;color:#e8e2cc;touch-action:manipulation}
.m25d-coop[hidden]{display:none}
.m25d-coop .card{background:#0e0e14;border:1px solid #f0d070;padding:12px;width:min(560px,calc(100% - 20px));max-height:calc(100% - 20px);overflow:auto;-webkit-overflow-scrolling:touch;display:flex;flex-direction:column;gap:8px}
.m25d-coop header{display:flex;justify-content:space-between;align-items:center}
.m25d-coop h2{margin:0;font-size:15px;color:#f0d070}
.m25d-coop h3{margin:4px 0 0;font-size:11px;font-weight:400;color:#c8a84b;letter-spacing:.14em;text-transform:uppercase}
.m25d-coop p{margin:0}
.m25d-coop .dim{color:#a8a292}
.m25d-coop .row{display:flex;flex-wrap:wrap;gap:6px}
.m25d-coop button{font:inherit;color:#e8e2cc;background:#1a1a24;border:1px solid #3a3a4a;min-height:44px;min-width:44px;padding:2px 12px;cursor:pointer;touch-action:manipulation}
.m25d-coop button:hover{border-color:#f0d070}
.m25d-coop button.primary{background:#f0d070;color:#0a0a0e;border-color:#f0d070}
.m25d-coop button.emo{font-size:20px}
.m25d-coop textarea{font:11px/1.3 ui-monospace,Consolas,monospace;background:#0a0a0e;color:#e8e2cc;border:1px solid #3a3a4a;width:100%;min-height:72px;resize:vertical;box-sizing:border-box;word-break:break-all}
.m25d-coop .status{color:#f0d070}
.m25d-coop-tag{position:absolute;transform:translate(-50%,-100%);pointer-events:none;font:11px/1.2 "IBM Plex Mono",ui-monospace,monospace;color:#fff;
  background:rgba(10,10,14,.8);border:1px solid #8fe08f;padding:1px 6px;white-space:nowrap;z-index:3}
.m25d-coop-tag[hidden]{display:none}
.m25d-coop-tag b{font-size:18px;display:block;text-align:center}
.m25d-coop-help{position:absolute;left:50%;bottom:calc(90px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);pointer-events:auto;z-index:4;
  font:14px/1 "IBM Plex Mono",ui-monospace,monospace;background:#3a8a4a;color:#fff;border:1px solid #8fe08f;min-height:48px;padding:0 16px;cursor:pointer;touch-action:manipulation}
.m25d-coop-help[hidden]{display:none}
`;
const el = (doc, tag, props = {}, ...kids) => {
  const e = doc.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'on') for (const [ev, fn] of Object.entries(v)) e.addEventListener(ev, fn);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) e.append(c);
  return e;
};
function setStatus(t) { C.status = t; renderPanelSoon(); }
let raf = 0;
function renderPanelSoon() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (C) renderPanel(); }); }

function buttonAllowed() {
  const { engine } = C.ctx;
  const k = svc('kiosk');
  if (engine.mode !== 'play') return false;
  return !(k && k.active) || !!C.role;          // en mode verrouillé : seulement une fois connecté (émotes, cadeaux)
}
function paintButton() {
  if (!C) return;
  C.btn.hidden = !buttonAllowed();
  C.btn.classList.toggle('on', !!C.role);
  C.btn.setAttribute('aria-label', C.role ? `Jeu à deux avec ${C.partnerName}` : 'Jouer à deux');
}
function openPanel() {
  const sv = svc('save'), cr = svc('creator');
  if ((sv && sv.isOpen) || (cr && cr.godOpen)) return;
  C.open = true; C.root.hidden = false;
  if (!C.role) C.ctx.engine.paused = true;      // connecté, le monde continue (l'ami joue)
  renderPanel();
}
function closePanel() {
  if (!C.open) return;
  C.open = false; C.root.hidden = true;
  if (!C.role) C.ctx.engine.paused = false;
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); return 'Code copié.'; } catch { return 'Copie refusée : sélectionne le code et copie-le à la main.'; }
}
async function share(text) {
  if (navigator.share) { try { await navigator.share({ title: 'M25D — jouer à deux', text }); return 'Code partagé.'; } catch { return ''; } }
  return copy(text);
}

function renderPanel() {
  if (!C || !C.open) return;
  const doc = C.doc;
  const act = (label, fn, cls = '', aria = null) => el(doc, 'button', { type: 'button', class: cls, 'aria-label': aria, on: { click: async () => { try { const r = await fn(); if (typeof r === 'string' && r) setStatus(r); } catch (err) { setStatus(`⚠ ${err.message}`); } renderPanel(); } } }, label);
  const net = C.settings.internet ? 'Internet autorisé (serveur public de mise en relation).' : 'Même Wi-Fi seulement : rien ne sort de la maison.';
  const body = [];
  if (C.role) {
    const P = C.partner;
    const hearts = P.pose ? '♥'.repeat(Math.ceil(P.pose.hp / 2)) + '♡'.repeat(Math.max(0, Math.ceil(P.pose.max / 2) - Math.ceil(P.pose.hp / 2))) : '…';
    body.push(el(doc, 'p', { text: `${C.role === 'host' ? 'Tu accueilles' : 'Tu es chez'} ${C.partnerName}  ${hearts}${P.pose && P.pose.dead ? ' (tombé !)' : ''}` }));
    if (canRescue()) body.push(el(doc, 'div', { class: 'row' }, act(`🤝 Relever ${C.partnerName}`, rescue, 'primary')));
    body.push(el(doc, 'h3', { text: 'Dire' }), el(doc, 'div', { class: 'row' }, Object.entries(EMOTES).map(([k, v]) => act(v, () => { emote(k); return ''; }, 'emo', `Émote ${k}`))));
    const inv = svc('inventory');
    const items = inv ? Object.entries(inv.all()).filter(([, n]) => n > 0).slice(0, 16) : [];
    body.push(el(doc, 'h3', { text: 'Offrir (1)' }), items.length ? el(doc, 'div', { class: 'row' }, items.map(([k, n]) => act(`${inv.labelOf ? inv.labelOf(k) : k} ×${n}`, () => giveItem(k), '', `Offrir ${k}`))) : el(doc, 'p', { class: 'dim', text: 'Ton sac est vide.' }));
    body.push(el(doc, 'div', { class: 'row' }, act('Quitter la partie à deux', () => { leave('Partie à deux terminée.'); return ''; }, '', 'Quitter la partie à deux')));
  } else if (C.phase === 'inviting' || C.pending === 'host') {
    const ans = el(doc, 'textarea', { 'aria-label': 'Réponse de ton ami', placeholder: 'Colle ici le code de réponse de ton ami' });
    body.push(el(doc, 'p', { text: '1. Envoie ce code d’invitation à ton ami (message, mail…).' }));
    if (C.code) {
      const ta = el(doc, 'textarea', { readonly: true, 'aria-label': 'Code d’invitation' }); ta.value = C.code;
      body.push(ta, el(doc, 'div', { class: 'row' }, act('📋 Copier', () => copy(C.code)), act('📤 Partager', () => share(C.code))));
      body.push(el(doc, 'p', { text: '2. Colle sa réponse :' }), ans, el(doc, 'div', { class: 'row' }, act('Valider la réponse', () => acceptAnswer(ans.value), 'primary')));
    }
    body.push(el(doc, 'div', { class: 'row' }, act('Annuler', () => { leave(''); return 'Invitation annulée.'; })));
  } else if (C.phase === 'joining' || C.pending === 'guest') {
    if (C.code) {
      const ta = el(doc, 'textarea', { readonly: true, 'aria-label': 'Code de réponse' }); ta.value = C.code;
      body.push(el(doc, 'p', { text: `Renvoie ce code de réponse à ${C.partnerName} :` }), ta,
        el(doc, 'div', { class: 'row' }, act('📋 Copier', () => copy(C.code)), act('📤 Partager', () => share(C.code))));
    } else {
      const inv = el(doc, 'textarea', { 'aria-label': 'Invitation reçue', placeholder: 'Colle ici l’invitation de ton ami' });
      body.push(el(doc, 'p', { text: 'Colle l’invitation reçue :' }), inv, el(doc, 'div', { class: 'row' }, act('Valider l’invitation', () => join(inv.value), 'primary')));
    }
    body.push(el(doc, 'div', { class: 'row' }, act('Annuler', () => { leave(''); return 'Annulé.'; })));
  } else {
    body.push(
      el(doc, 'p', { text: 'Joue avec un ami dans le même monde : chacun son sac, mais les monstres, le terrain et les constructions sont partagés.' }),
      el(doc, 'p', { class: 'dim', text: net }),
      el(doc, 'div', { class: 'row' },
        act('📨 Inviter un ami', async () => { await invite(); return ''; }, 'primary', 'Inviter un ami'),
        act('🔑 Rejoindre un ami', () => { C.phase = 'joining'; return ''; }, '', 'Rejoindre un ami')));
  }
  C.root.replaceChildren(el(doc, 'div', { class: 'card', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Jouer à deux' },
    el(doc, 'header', {}, el(doc, 'h2', { text: '👥 Jouer à deux' }), act('✕', () => { closePanel(); return ''; }, '', 'Fermer')),
    C.status ? el(doc, 'p', { class: 'status', role: 'status', text: C.status }) : null,
    ...body));
}

function freshPartner() { return { pose: null, seen: 0, interp: new Interp(0.12), ghost: null, emote: null }; }

/* --------------------------------------------------------------- Boucle */
function update(dt) {
  const t = now();
  if (C.deadline && t > C.deadline && !C.role) { leave(C.settings.internet ? 'Pas de réponse : la connexion n’a pas pu s’établir.' : 'Pas de réponse : êtes-vous sur le même Wi-Fi ?'); return; }
  if (C.lostAt && t - C.lostAt > 8) { leave('Connexion perdue.'); return; }
  if (!C.role) return;
  const P = C.partner, { engine } = C.ctx;
  // Fantôme du partenaire, interpolé.
  if (P.ghost && engine.byId.has(P.ghost.id)) {
    const q = P.interp.sample(t);
    if (q) P.ghost.position.set(q);
  }
  // Marionnettes (ami).
  if (C.role === 'guest') {
    for (const [id, pu] of C.puppets) {
      if (t - pu.seen > 1.6) { engine.removeEntity(pu.e); C.puppets.delete(id); continue; }
      const q = pu.interp.sample(t);
      if (q) pu.e.position.set(q);
    }
    if ((C.cleanT -= dt) <= 0) { C.cleanT = 0.5; if (C.joinedAt) cleanLocalCreatures(); }
  } else hostContacts(dt);
  // Envois réguliers.
  C.sendT -= dt;
  if (C.sendT <= 0) {
    C.sendT = 1 / Math.max(5, Math.min(30, C.settings.sendRate));
    const me = myPose();
    if (me) send({ t: 'pose', s: me });
    if (C.role === 'host') hostState();
  }
  drawTags(t);
  const help = canRescue();
  C.help.hidden = !help;
  if (help) C.help.textContent = `🤝 Relever ${C.partnerName}`;
  if ((C.panelT -= dt) <= 0) { C.panelT = 1; if (C.open) renderPanel(); }
}
function drawTags(t) {
  const { engine } = C.ctx;
  const P = C.partner;
  const place = (tag, e, lines, h) => {
    if (!e || !engine.byId.has(e.id)) { tag.hidden = true; return; }
    const s = engine.worldToScreen([e.position[0], e.position[1] + h, e.position[2]]);
    if (!s.visible) { tag.hidden = true; return; }
    tag.hidden = false;
    tag.style.left = `${s.x}px`; tag.style.top = `${s.y}px`;
    tag.replaceChildren(...lines);
  };
  const emo = P.emote && P.emote.until > t ? el(C.doc, 'b', { text: EMOTES[P.emote.e] }) : null;
  const dead = P.pose && P.pose.dead ? ' 💀' : '';
  place(C.tag, P.ghost, [emo, `${C.partnerName}${dead}`].filter(Boolean), 1.5);
  const mine = C.myEmote && C.myEmote.until > t;
  place(C.myTag, mine ? player() : null, mine ? [el(C.doc, 'b', { text: EMOTES[C.myEmote.e] })] : [], 1.5);
}

/* --------------------------------------------------------------- Plugin */
export default {
  id: 'coop',
  name: 'Jeu à deux (pair à pair)',
  version: '1.0.0',
  settings: {
    playerName: { type: 'string', default: 'Joueur', label: 'Mon nom (vu par l’ami)' },
    internet: { type: 'bool', default: false, label: 'Autoriser le jeu par Internet (serveur public STUN : il voit l’adresse internet des deux appareils)' },
    stunUrl: { type: 'string', default: 'stun:stun.l.google.com:19302', label: 'Serveur STUN (si Internet autorisé)' },
    sendRate: { type: 'int', default: 12, min: 5, max: 30, label: 'Envois par seconde' },
  },

  setup(ctx, settings) {
    const doc = ctx.overlay.ownerDocument;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
    const btn = el(doc, 'button', { type: 'button', class: 'm25d-coopbtn', hidden: true, 'aria-label': 'Jouer à deux' }, '👥');
    const root = el(doc, 'div', { class: 'm25d-coop', hidden: true });
    const tag = el(doc, 'div', { class: 'm25d-coop-tag', hidden: true });
    const myTag = el(doc, 'div', { class: 'm25d-coop-tag', hidden: true });
    const help = el(doc, 'button', { type: 'button', class: 'm25d-coop-help', hidden: true });
    ctx.overlay.append(btn, root, tag, myTag, help);
    C = {
      ctx, settings, doc, sheet, btn, root, tag, myTag, help, open: false, status: '', phase: 'idle', code: '',
      role: null, pending: null, pc: null, dc: null, partnerName: 'Ami', partner: freshPartner(), puppets: new Map(),
      rx: new Reassembler(), rl: new RateLimiter(DEFAULT_RATES), sendT: 0, seq: 0, lastSent: new Set(), hurtCd: 0, myHits: new Map(),
      cleanT: 0, panelT: 0, deadline: 0, lostAt: 0, joinedAt: 0, backup: null, adopting: false, savedMeteor: undefined, welcome: null,
    };
    btn.addEventListener('click', () => (C.open ? closePanel() : openPanel()));
    help.addEventListener('click', () => { const r = rescue(); if (r) banner(r, 2); });

    ctx.engine.services.set('coop', {
      get role() { return C ? C.role : null; },
      get connected() { return !!(C && C.role); },
      get partner() { return C && C.role ? { name: C.partnerName, pose: C.partner.pose ? { ...C.partner.pose } : null } : null; },
      get code() { return C ? C.code : ''; },
      get status() { return C ? C.status : ''; },
      get open() { return !!(C && C.open); },
      get puppets() { return C ? C.puppets.size : 0; },
      invite: () => invite(), acceptAnswer: (c) => acceptAnswer(c), join: (c) => join(c),
      leave: () => leave('Partie à deux terminée.'),
      emote: (e) => emote(e), give: (item) => giveItem(item), rescue: () => rescue(),
      openPanel: () => openPanel(), closePanel: () => closePanel(),
    });

    ctx.on('engine:update', ({ dt, mode }) => { if (mode === 'play' && C) update(dt); });
    ctx.on('engine:mode', ({ mode }) => {
      if (!C || C.adopting) return;
      if (mode !== 'play' && (C.role || C.pending)) leave('Partie à deux terminée (retour à l’éditeur).');
      if (C.open) closePanel();
      paintButton();
    });
    ctx.on('hero:dig', onLocalCell);
    ctx.on('hero:build', onLocalCell);
    ctx.on('kiosk:enter', paintButton);
    ctx.on('kiosk:exit', paintButton);
    ctx.on('game:load', () => { if (C && C.role === 'guest') cleanLocalCreatures(); });
    paintButton();
  },

  onSettingsChange(settings) { if (C) { C.settings = settings; renderPanel(); } },

  teardown(ctx) {
    if (!C) return;
    leave('');
    cancelAnimationFrame(raf); raf = 0;
    for (const n of [C.btn, C.root, C.tag, C.myTag, C.help]) n.remove();
    C.doc.adoptedStyleSheets = C.doc.adoptedStyleSheets.filter((s) => s !== C.sheet);
    ctx.engine.services.delete('coop');
    C = null;
  },
};
