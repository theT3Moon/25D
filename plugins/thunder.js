// plugins/thunder.js — Pouvoir de l'éclair : le tonnerre tombe du ciel.
//
// Se fabrique à l'atelier avec trois flammes, c'est-à-dire trois torches (recette « Éclair (pouvoir) » : torche ×3).
// Le pouvoir reste acquis (il n'est pas consommé). Z, ou le bouton tactile ⚡ Éclair, fait tomber la foudre sur
// jusqu'à trois créatures à moins de 10 m — le boss d'abord —, avec l'élément foudre : c'est ce qui blesse le
// Grand Squelette. Sans cible, la foudre tombe devant le héros. Recharge : 2,5 s.
// Rendu : éclairs en zigzag (lignes d'overlay) du ciel à la cible, flash de lumière ponctuelle, gerbe d'étincelles.

import { THUNDER, thunderTargets, boltPath } from '../src/wilds.js';

let K = null;

function svc(name) { return K.ctx.engine.services.get(name); }
function banner(text, s = 2.5) { const i = svc('inventory'); if (i && i.banner) i.banner(text, s); }
function player() { return K.ctx.engine.findByTag('player'); }
const owned = () => { const i = svc('inventory'); return !!(i && i.count(THUNDER.item) > 0); };

function candidates(pl) {
  const out = [];
  for (const e of K.ctx.engine.findAllByTag('enemy')) {
    if (e === pl || e.visible === false || !e.body) continue;
    if (Math.abs(e.position[1] - pl.position[1]) > 6) continue;
    out.push({ id: e.id, pos: e.position, boss: e.hasTag('boss'), entity: e });
  }
  return out;
}

function strike() {
  const pl = player();
  if (!pl || K.ctx.engine.mode !== 'play') return { ok: false, reason: 'play' };
  if (!owned()) { banner('Il te faut le pouvoir de l’éclair : 3 torches à l’atelier (C).', 3); return { ok: false, reason: 'owned' }; }
  const sk = svc('skills');
  if (sk && sk.dead) return { ok: false, reason: 'dead' };
  if (K.cd > 0) return { ok: false, reason: 'cooldown' };
  K.cd = THUNDER.cooldown;
  const targets = thunderTargets(pl.position, candidates(pl));
  const hits = [];
  const seed = (K.ctx.engine.time * 1000) | 0;
  if (targets.length === 0) {
    const r = K.ctx.camera.rightXZ, s = pl.sprite.flipX ? -1 : 1;
    const at = [pl.position[0] + r[0] * s * 3, pl.position[1], pl.position[2] + r[2] * s * 3];
    const ter = svc('terrain');
    if (ter && ter.exists) { const h = ter.heightAt(at[0], at[2], at[1] + 2); if (h !== null) at[1] = h; }
    hits.push({ at, entity: null });
  } else for (const t of targets) hits.push({ at: [t.pos[0], t.pos[1], t.pos[2]], entity: t.entity });
  const fx = svc('fx');
  for (let k = 0; k < hits.length; k++) {
    const h = hits[k];
    K.bolts.push({ pts: boltPath([h.at[0], h.at[1] + THUNDER.height, h.at[2]], [h.at[0], h.at[1] + 0.2, h.at[2]], seed + k * 97), t: 0.32, at: h.at });
    if (fx) fx.burst([h.at[0], h.at[1] + 0.4, h.at[2]], { count: 16, tile: 10, tint: '#ffe85a', speed: 5, life: 0.5, size: 0.14 });
    if (h.entity && sk && sk.hitEntity) sk.hitEntity(h.entity, THUNDER.damage, [h.at[0], h.at[1] + THUNDER.height, h.at[2]], { element: 'foudre', source: 'eclair' });
  }
  K.ctx.signals.emit('rpg:cast', { spell: 'eclair', element: 'foudre' });
  K.ctx.signals.emit('thunder:strike', { count: targets.length, targets: targets.map((t) => t.entity) });
  K.ctx.signals.emit('rpg:xp', { skill: 'magie', amount: 2 });
  return { ok: true, targets: targets.length };
}

/* --------------------------------------------------------------- Rendu */
function drawBolts({ overlay }) {
  if (!K || !K.bolts.length) return;
  for (const b of K.bolts) {
    const a = Math.min(1, b.t / 0.2);
    for (let k = 0; k + 1 < b.pts.length; k++) {
      const p = b.pts[k], q = b.pts[k + 1];
      overlay.push(p[0], p[1], p[2], 1, 0.97, 0.6, a, q[0], q[1], q[2], 1, 0.97, 0.6, a);
      overlay.push(p[0] + 0.06, p[1], p[2], 1, 1, 1, a * 0.8, q[0] + 0.06, q[1], q[2], 1, 1, 1, a * 0.8);
    }
  }
}
function onLights({ add }) {
  if (!K) return;
  for (const b of K.bolts) add([b.at[0], b.at[1] + 1.5, b.at[2]], 10, [1.6 * b.t / 0.32, 1.6 * b.t / 0.32, 1.9 * b.t / 0.32]);
}

/* --------------------------------------------------------------- Plugin */
export default {
  id: 'thunder',
  name: 'Pouvoir de l’éclair',
  version: '1.0.0',
  settings: {
    key: { type: 'string', default: 'KeyZ', label: 'Touche éclair' },
  },

  setup(ctx, settings) {
    K = { ctx, settings, cd: 0, bolts: [] };
    ctx.engine.services.set('thunder', {
      get owned() { return !!K && owned(); },
      get cooldown() { return K ? Math.max(0, K.cd) : 0; },
      strike: () => strike(),
      item: THUNDER.item,
      key: () => K.settings.key,
    });
    const mount = () => {
      const inv = svc('inventory');
      if (inv && inv.addLabeler && !K.offLabel) K.offLabel = inv.addLabeler((k) => (k === THUNDER.item ? 'pouvoir de l’éclair ⚡' : null));
    };
    mount();
    ctx.on('engine:update', ({ dt, mode }) => {
      if (K.bolts.length) { for (const b of K.bolts) b.t -= dt; K.bolts = K.bolts.filter((b) => b.t > 0); }
      if (mode !== 'play') return;
      K.cd = Math.max(0, K.cd - dt);
      if (ctx.input.wasPressed(K.settings.key)) { ctx.input.consume(K.settings.key); strike(); }
    });
    ctx.on('render:lines', drawBolts);
    ctx.on('engine:lights', onLights);
    ctx.on('engine:mode', () => { mount(); K.cd = 0; K.bolts = []; });
    ctx.on('inventory:changed', ({ item, qty } = {}) => {
      if (item === THUNDER.item && qty > 0 && !K.announced) {
        K.announced = true;
        const touch = svc('touch') && svc('touch').visible;
        banner(`Pouvoir de l’éclair ! ${touch ? 'Bouton ⚡ Éclair' : 'Z'} : la foudre tombe sur les créatures proches.`, 4);
      }
    });
  },

  onSettingsChange(settings) { if (K) K.settings = settings; },

  teardown(ctx) {
    if (!K) return;
    if (K.offLabel) K.offLabel();
    ctx.engine.services.delete('thunder');
    K = null;
  },
};
