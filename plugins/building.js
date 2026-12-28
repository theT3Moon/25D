// plugins/building.js — Construire avec des blocs : maisons, murs, bases.
//
// Blocs de bois, briques, pierre taillée, sable (fabriqués à l'atelier) et lampes se posent case par case devant
// le héros, empilés jusqu'à 8 de haut. On choisit le matériau dans le Sac (rubrique « Construire »), puis L (ou le
// bouton tactile 🧱) pose ; le mode « Démolir » reprend le bloc du dessus et le rend au sac.
// Les blocs posés font partie de la scène : ils sont gardés par la sauvegarde de partie.

import { BLOCKS, snapCell, stackSlot, overlapsBody } from '../src/nightfall.js';
import { facingXZ } from './hero.js';

let B = null;
const PLACEABLE = [...Object.keys(BLOCKS), 'lampe'];
function svc(n) { return B.ctx.engine.services.get(n); }
function banner(t, s = 2.5) { const i = svc('inventory'); if (i && i.banner) i.banner(t, s); }
function player() { return B.ctx.engine.findByTag('player'); }
const builtAt = (cx, cz) => B.ctx.engine.findAllByTag('built').filter((e) => Math.abs(e.position[0] - cx) < 0.05 && Math.abs(e.position[2] - cz) < 0.05);
const topOf = (e) => (e.kind === 'block' ? e.position[1] + e.size[1] / 2 : e.position[1] + 1);

/** Case devant le héros : la première qui ne touche pas son corps (sinon on ne pourrait jamais poser au pied d'un mur). */
function frontCell(pl) {
  const f = facingXZ(pl.sprite.flipX, B.ctx.camera.rightXZ);
  const r = pl.body ? pl.body.radius : 0.3;
  for (const d of [0.9, 1.3, 1.7]) {
    const c = snapCell(pl.position[0] + f[0] * d, pl.position[2] + f[1] * d);
    const clear = Math.abs(pl.position[0] - c[0]) >= 0.5 + r - 0.02 || Math.abs(pl.position[2] - c[1]) >= 0.5 + r - 0.02;
    if (clear) return c;
  }
  return snapCell(pl.position[0] + f[0] * 1.7, pl.position[2] + f[1] * 1.7);
}
function groundAt(cx, cz, y0) {
  const ter = svc('terrain');
  if (ter && ter.exists) { const h = ter.heightAt(cx, cz, y0 + 0.6); if (h !== null && h !== undefined) return h; }
  const g = B.ctx.engine.physics.groundBelow(cx, y0 + 0.6, cz, 12);
  return g ?? y0;
}

/** Pose l'élément choisi devant le héros. Retourne { ok, reason, entity }. */
function place(kind = B.sel) {
  const { engine } = B.ctx;
  const pl = player(), inv = svc('inventory');
  if (engine.mode !== 'play' || !pl || !inv) return { ok: false, reason: 'Construire se fait en jeu.' };
  if (kind === 'demolir') return demolish();
  if (!PLACEABLE.includes(kind)) return { ok: false, reason: 'Choisis un bloc dans le Sac (Construire).' };
  if (inv.count(kind) < 1) return { ok: false, reason: `Plus de ${label(kind)} : fabrique-en à l’atelier (C).` };
  const [cx, cz] = frontCell(pl);
  const ground = groundAt(cx, cz, pl.position[1]);
  const here = builtAt(cx, cz);
  if (here.some((e) => e.hasTag('lampe'))) return { ok: false, reason: 'Une lampe occupe déjà cette case.' };
  const slot = stackSlot(ground, here.filter((e) => e.kind === 'block').map(topOf));
  if (!slot) return { ok: false, reason: 'Le mur est déjà assez haut.' };
  if (slot.y - 0.5 > pl.position[1] + 3.2) return { ok: false, reason: 'Trop haut pour l’atteindre.' };
  const b = pl.body;
  if (kind !== 'lampe' && b && overlapsBody(cx, slot.y, cz, pl.position, b.radius, b.height)) return { ok: false, reason: 'Recule un peu pour poser le bloc.' };
  let e;
  if (kind === 'lampe') {
    e = engine.createEntity({ kind: 'actor', name: 'lampe', tags: ['built', 'lampe', 'light'], position: [cx, slot.y - 0.5, cz], sprite: { anim: 'lampe', size: [1, 1] } });
  } else {
    const def = BLOCKS[kind];
    e = engine.createEntity({ kind: 'block', name: kind, tags: ['built', `bloc-${kind}`], position: [cx, slot.y, cz], size: [1, 1, 1], tiles: [...def.tiles], tint: '#ffffff', solid: true });
  }
  inv.add(kind, -1);
  const fx = svc('fx');
  if (fx) fx.burst([cx, slot.y, cz], { count: 5, tile: kind === 'brique' ? 6 : kind === 'pierre_taillee' ? 4 : 5, speed: 2, life: 0.35, size: 0.1 });
  B.ctx.signals.emit('building:placed', { kind, entity: e, cell: [cx, cz], level: slot.level });
  return { ok: true, entity: e };
}

/** Reprend le bloc (ou la lampe) du dessus devant le héros. */
function demolish() {
  const pl = player(), inv = svc('inventory');
  if (!pl || !inv) return { ok: false, reason: 'Rien à démolir.' };
  const [cx, cz] = frontCell(pl);
  const here = builtAt(cx, cz).sort((a, b) => topOf(b) - topOf(a));
  const e = here[0];
  if (!e) return { ok: false, reason: 'Aucun bloc posé devant toi.' };
  const kind = e.hasTag('lampe') ? 'lampe' : [...e.tags].find((t) => t.startsWith('bloc-'))?.slice(5);
  B.ctx.engine.removeEntity(e);
  if (kind) inv.add(kind, 1);
  B.ctx.signals.emit('building:removed', { kind, cell: [cx, cz] });
  return { ok: true };
}

function label(k) { return k === 'lampe' ? 'lampe' : BLOCKS[k] ? BLOCKS[k].label.toLowerCase() : k; }

/** Rubrique du Sac : choisir le matériau (ou démolir). */
function section(doc, refresh, note) {
  const inv = svc('inventory');
  const wrap = doc.createElement('div');
  wrap.className = 'list';
  const add = (id, text, aria) => {
    const b = doc.createElement('button');
    b.type = 'button'; b.textContent = text; b.setAttribute('aria-label', aria);
    if (B.sel === id) b.className = 'on';
    b.addEventListener('click', () => { B.sel = id; B.ctx.signals.emit('building:selected', { kind: id }); note(id === 'demolir' ? 'Mode démolir : L ou 🧱 reprend le bloc devant toi.' : `${label(id)} : L ou 🧱 pour poser.`); refresh(); });
    wrap.append(b);
  };
  for (const k of PLACEABLE) add(k, `${label(k)} ×${inv ? inv.count(k) : 0}`, `Construire avec ${label(k)}`);
  add('demolir', '🔨 Démolir', 'Démolir');
  return wrap;
}

export default {
  id: 'building',
  name: 'Construction en blocs',
  version: '1.0.0',
  settings: {
    placeKey: { type: 'string', default: 'KeyL', label: 'Touche poser / démolir' },
  },

  setup(ctx, settings) {
    B = { ctx, settings, sel: 'bloc_bois', offSection: null, offLabel: null };
    ctx.engine.services.set('building', {
      get selected() { return B ? B.sel : null; },
      select: (k) => { if (B && (PLACEABLE.includes(k) || k === 'demolir')) { B.sel = k; return true; } return false; },
      place: (k) => place(k), demolish: () => demolish(),
      placeables: PLACEABLE,
      get key() { return B ? B.settings.placeKey : 'KeyL'; },
    });
    const mount = () => {
      const sv = svc('survival');
      if (sv && !B.offSection) B.offSection = sv.addSection({ id: 'building', label: 'Construire', render: section });
      const inv = svc('inventory');
      if (inv && inv.addLabeler && !B.offLabel) B.offLabel = inv.addLabeler((k) => (BLOCKS[k] ? BLOCKS[k].label.toLowerCase() : null));
    };
    mount();
    ctx.on('engine:mode', mount);
    ctx.on('engine:update', ({ mode }) => {
      if (mode !== 'play') return;
      const k = B.settings.placeKey;
      if (!ctx.input.wasPressed(k)) return;
      ctx.input.consume(k);
      const sv = svc('survival');
      if (sv && sv.open) return;
      const r = place();
      if (!r.ok && r.reason) banner(r.reason);
    });
  },

  onSettingsChange(settings) { if (B) B.settings = settings; },

  teardown(ctx) {
    if (!B) return;
    if (B.offSection) B.offSection();
    if (B.offLabel) B.offLabel();
    ctx.engine.services.delete('building');
    B = null;
  },
};
