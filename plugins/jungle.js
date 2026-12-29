// plugins/jungle.js — Se balancer de branche en branche dans la jungle.
//
// Les arbres de la jungle (tag « jungle-tree ») portent deux longues branches horizontales (sprite face caméra) :
//   - sauter sous une branche suffit pour s'y accrocher (aucun bouton de plus, pensé pour un enfant) ;
//   - accroché, Saut lance le héros vers la branche de l'arbre suivant, dans la direction du joystick (sinon droit
//     devant) ; sans arbre à portée, Saut fait lâcher avec un bond ;
//   - Creuser (V, bouton Creuser) lâche sur place.
// Le héros est piloté de façon cinématique pendant l'accroche et le vol (gravité coupée, position imposée après le pas
// physique) : la trajectoire ne dépend pas du nombre d'images par seconde. Pas d'accroche en mécha, à la nage, en
// bateau ni pendant la mort.
//
// Géométrie (pure, exportée pour les tests) : la branche est à BRANCH_HEIGHT × taille du sprite au-dessus du pied de
// l'arbre et s'étend de BRANCH_MIN à BRANCH_MAX × taille de part et d'autre du tronc, le long de la droite caméra.

export const BRANCH_HEIGHT = 0.6;      // 2,0 m pour un arbre de 3,4 m (rangées 6–7 du sprite de 16 px)
export const BRANCH_MIN = 0.12;
export const BRANCH_MAX = 0.4;
export const HANG_DROP = 1.05;         // des mains (sur la branche) aux pieds
export const REACH = { min: 2, max: 8.5, dy: 2.5 };

/** Point d'accroche sur la branche d'un arbre, du côté `side` (±1), au plus près de `near` (x, z). */
export function hangPoint(tree, size, right, side, near = null) {
  const h = tree[1] + size * BRANCH_HEIGHT;
  let along = size * (BRANCH_MIN + BRANCH_MAX) * 0.5;
  if (near) {
    const d = (near[0] - tree[0]) * right[0] + (near[2] - tree[2]) * right[2];
    along = Math.min(size * BRANCH_MAX, Math.max(size * BRANCH_MIN, Math.abs(d)));
  }
  return [tree[0] + right[0] * along * side, h, tree[2] + right[2] * along * side];
}

/**
 * Arbre suivant pour un saut de branche : à portée (REACH), dans un cône autour de `dir` (cos > minCos),
 * le plus proche en tenant compte de l'écart d'angle. trees : [{ id, pos, size }]. Retourne l'arbre ou null.
 */
export function pickNextTree(from, fromId, trees, dir, minCos = 0.25) {
  const dl = Math.hypot(dir[0], dir[1]);
  if (dl < 1e-6) return null;
  const ux = dir[0] / dl, uz = dir[1] / dl;
  let best = null, bs = Infinity;
  for (const t of trees) {
    if (t.id === fromId) continue;
    const dx = t.pos[0] - from[0], dz = t.pos[2] - from[2];
    const d = Math.hypot(dx, dz);
    if (d < REACH.min || d > REACH.max) continue;
    const by = t.pos[1] + t.size * BRANCH_HEIGHT;
    if (Math.abs(by - from[1]) > REACH.dy) continue;
    const c = (dx * ux + dz * uz) / d;
    if (c < minCos) continue;
    const score = d * (1 + 2 * (1 - c));
    if (score < bs) { bs = score; best = t; }
  }
  return best;
}

/** Position le long d'un vol de branche en branche (u ∈ [0, 1]) : creux de liane au milieu. */
export function swingAt(a, b, u) {
  const d = Math.hypot(b[0] - a[0], b[2] - a[2]);
  const dip = 0.5 + 0.08 * d;
  const s = u * u * (3 - 2 * u);
  return [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s - Math.sin(Math.PI * u) * dip, a[2] + (b[2] - a[2]) * s];
}
export const swingDuration = (d) => 0.45 + 0.05 * d;

let J = null;

function svc(name) { return J.ctx.engine.services.get(name); }
function banner(text, s = 2.5) { const i = svc('inventory'); if (i && i.banner) i.banner(text, s); }
function player() { return J.ctx.engine.findByTag('player'); }
const sizeOf = (e) => (e.sprite && e.sprite.size ? e.sprite.size[1] : 3.4);

function trees(near, radius = REACH.max + 2) {
  const out = [];
  for (const e of J.ctx.engine.findAllByTag('jungle-tree')) {
    if (e.visible === false || e.sprite.anim !== 'arbre_jungle') continue;   // arbre abattu (souche) : plus de branche
    if (Math.hypot(e.position[0] - near[0], e.position[2] - near[2]) > radius) continue;
    out.push({ id: e.id, pos: e.position, size: sizeOf(e), entity: e });
  }
  return out;
}

function canSwing(pl) {
  if (!pl || !pl.body) return false;
  const st = pl.runtime.moveState;
  if (pl.runtime.animLock === 'death' || st === 'swim' || st === 'boat' || st === 'mecha' || st === 'climb') return false;
  const m = svc('mecha');
  if (m && m.active) return false;
  const sk = svc('skills');
  return !(sk && sk.dead);
}

function climbAnim(pl) {
  const c = pl.components && pl.components.find((k) => k.type === 'Climber');
  return (c && c.props && c.props.animClimb) || 'hero_climb';
}
function jumpAnim(pl) {
  const c = pl.components && pl.components.find((k) => k.type === 'PlayerController');
  return (c && c.props && c.props.animJump) || 'hero_jump';
}
function setAnim(pl, a) { if (pl.sprite.anim !== a) { pl.sprite.anim = a; pl.sprite.time = 0; } }

function takeControl(pl) {
  if (J.controlled) return;
  J.controlled = true;
  J.savedGravity = pl.body.gravityScale;
  pl.body.gravityScale = 0;
  pl.runtime.moveState = 'swing';
  pl.runtime.animLock = 'swing';
  J.ctx.signals.emit('player:lock', { reason: 'swing' });
}
function giveBack(pl) {
  if (!J.controlled) return;
  J.controlled = false;
  if (pl && pl.body) pl.body.gravityScale = J.savedGravity ?? 1;
  if (pl && pl.runtime.moveState === 'swing') pl.runtime.moveState = null;
  if (pl && pl.runtime.animLock === 'swing') pl.runtime.animLock = null;
  J.ctx.signals.emit('player:unlock', { reason: 'swing' });
}

function grab(pl, tree, side) {
  takeControl(pl);
  J.hang = { tree, side };
  J.swing = null;
  pl.body.velocity.fill(0);
  setAnim(pl, climbAnim(pl));
  if (!J.hinted) {
    J.hinted = true;
    const touch = svc('touch') && svc('touch').visible;
    banner(touch ? 'Accroché ! Saut : branche suivante · Creuser : lâcher.' : 'Accroché ! Espace : branche suivante · V : lâcher.', 3.5);
  }
  J.ctx.signals.emit('jungle:grab', { tree: tree.entity, entity: pl });
}

function release(pl, leap = null, reason = 'drop') {
  if (!J.controlled) return false;
  const from = J.hang ? J.hang.tree.id : J.swing ? J.swing.to.id : null;
  J.hang = null; J.swing = null;
  giveBack(pl);
  if (pl && pl.body) {
    pl.body.velocity.fill(0);
    if (leap) { pl.body.velocity[0] = leap[0]; pl.body.velocity[1] = leap[1]; pl.body.velocity[2] = leap[2]; }
    setAnim(pl, jumpAnim(pl));
  }
  if (from !== null) J.noGrab.set(from, J.ctx.engine.time + 0.6);
  J.ctx.signals.emit('jungle:release', { entity: pl, reason });
  return true;
}

/** Direction voulue (monde, XZ) : joystick / flèches, sinon dernier élan, sinon regard. */
function wantedDir(pl) {
  const { input, camera } = J.ctx;
  const it = input.moveIntent ? input.moveIntent([0, 0]) : [0, 0];
  const f = camera.forwardXZ, r = camera.rightXZ;
  const wx = r[0] * it[0] + f[0] * it[1], wz = r[2] * it[0] + f[2] * it[1];
  if (Math.hypot(wx, wz) > 0.3) return { dir: [wx, wz], steered: true };
  if (J.lastDir && Math.hypot(J.lastDir[0], J.lastDir[1]) > 0.1) return { dir: J.lastDir, steered: false };
  const s = pl.sprite.flipX ? -1 : 1;
  return { dir: [r[0] * s, r[2] * s], steered: false };
}

function jumpFromBranch(pl, forced = null) {
  const cur = J.hang.tree;
  const here = Array.from(pl.position);
  const { dir, steered } = forced ? { dir: forced, steered: true } : wantedDir(pl);
  const list = trees(cur.pos, REACH.max + 1);
  const next = pickNextTree([cur.pos[0], cur.pos[1] + cur.size * BRANCH_HEIGHT, cur.pos[2]], cur.id, list, dir, steered ? 0.25 : -0.2);
  if (!next) {
    const l = Math.hypot(dir[0], dir[1]) || 1;
    release(pl, [dir[0] / l * 4.5, 7.5, dir[1] / l * 4.5], 'leap');
    J.ctx.signals.emit('player:jump', { entity: pl });
    return;
  }
  const r = J.ctx.camera.rightXZ;
  const side = Math.sign((cur.pos[0] - next.pos[0]) * r[0] + (cur.pos[2] - next.pos[2]) * r[2]) || 1;
  const hp = hangPoint(next.pos, next.size, r, side);
  const to = [hp[0], hp[1] - HANG_DROP, hp[2]];
  const d = Math.hypot(to[0] - here[0], to[2] - here[2]);
  J.swing = { from: here, to, target: next, side, t: 0, T: swingDuration(d) };
  J.hang = null;
  J.lastDir = [next.pos[0] - cur.pos[0], next.pos[2] - cur.pos[2]];
  setAnim(pl, jumpAnim(pl));
  J.ctx.signals.emit('jungle:swing', { from: cur.entity, to: next.entity, entity: pl });
  J.ctx.signals.emit('rpg:xp', { skill: 'escalade', amount: 2 });
}

function tryGrab(pl) {
  const b = pl.body;
  if (b.onGround || b.groundTime < 0.08) return;
  const p = pl.position;
  const r = J.ctx.camera.rightXZ;
  const now = J.ctx.engine.time;
  const head = p[1] + HANG_DROP;
  for (const t of trees(p, 3)) {
    if ((J.noGrab.get(t.id) || 0) > now) continue;
    const by = t.pos[1] + t.size * BRANCH_HEIGHT;
    if (head < by - 0.7 || head > by + 0.6) continue;
    const along = (p[0] - t.pos[0]) * r[0] + (p[2] - t.pos[2]) * r[2];
    const side = Math.sign(along) || 1;
    const hp = hangPoint(t.pos, t.size, r, side, p);
    // Distance au segment de branche (± profondeur : la branche est un trait face caméra).
    if (Math.hypot(hp[0] - p[0], hp[2] - p[2]) > 0.95) continue;
    if (Math.abs(along) > t.size * BRANCH_MAX + 0.5) continue;
    J.lastDir = [b.velocity[0], b.velocity[2]];
    grab(pl, t, side);
    return;
  }
}

function update(dt) {
  const pl = player();
  if (!pl) return;
  if (J.controlled && !canSwing(pl)) { release(pl, null, 'interrupted'); return; }
  if (!J.controlled) { if (canSwing(pl)) tryGrab(pl); return; }
  const { input } = J.ctx;
  const ter = svc('terrain');
  if (J.swing) {
    const s = J.swing;
    s.t += dt;
    const u = Math.min(1, s.t / s.T);
    const q = swingAt(s.from, s.to, u);
    const g = ter && ter.exists ? ter.heightAt(q[0], q[2], q[1] + 1) : null;
    if (g !== null && q[1] < g + 0.1) q[1] = g + 0.1;
    pl.position[0] = q[0]; pl.position[1] = q[1]; pl.position[2] = q[2];
    pl.body.velocity.fill(0);
    const r = J.ctx.camera.rightXZ, sd = (s.to[0] - s.from[0]) * r[0] + (s.to[2] - s.from[2]) * r[2];
    if (Math.abs(sd) > 0.2) pl.sprite.flipX = sd < 0;
    if (u >= 1) {
      const tree = s.target;
      if (!J.ctx.engine.byId.has(tree.id)) { release(pl, null, 'lost'); return; }
      grab(pl, tree, s.side);
    }
    return;
  }
  const h = J.hang;
  if (!h || !J.ctx.engine.byId.has(h.tree.id) || h.tree.entity.sprite.anim !== 'arbre_jungle') { release(pl, null, 'lost'); return; }
  const hp = hangPoint(h.tree.pos, h.tree.size, J.ctx.camera.rightXZ, h.side);
  const sway = Math.sin(J.ctx.engine.time * 2.2) * 0.05;
  pl.position[0] = hp[0]; pl.position[1] = hp[1] - HANG_DROP + sway; pl.position[2] = hp[2];
  pl.body.velocity.fill(0);
  setAnim(pl, climbAnim(pl));
  if (input.wasPressed('Space')) { input.consume('Space'); jumpFromBranch(pl); }
}

/* --------------------------------------------------------------- Plugin */
export default {
  id: 'jungle',
  name: 'Jungle : de branche en branche',
  version: '1.0.0',
  settings: {
    enabled: { type: 'bool', default: true, label: 'S’accrocher aux branches de la jungle' },
  },

  setup(ctx, settings) {
    J = { ctx, settings, controlled: false, hang: null, swing: null, noGrab: new Map(), lastDir: null, hinted: false, savedGravity: 1 };
    ctx.engine.services.set('jungle', {
      get hanging() { return !!(J && J.hang); },
      get swinging() { return !!(J && J.swing); },
      /** Arbre auquel le héros est accroché (ou vers lequel il vole). */
      get tree() { return J ? (J.hang ? J.hang.tree.entity : J.swing ? J.swing.target.entity : null) : null; },
      /** Saut de branche (comme la touche Saut) ; dir facultative [x, z] monde. */
      jump(dir = null) {
        const pl = player();
        if (!J || !J.hang || !pl) return false;
        jumpFromBranch(pl, dir && Math.hypot(dir[0], dir[1]) > 1e-6 ? dir : null);
        return true;
      },
      release: () => release(player(), null, 'drop'),
      /** Accroche directe à un arbre (outils, tests). */
      grab(tree) {
        const pl = player();
        if (!J || !pl || !tree || !tree.hasTag('jungle-tree') || !canSwing(pl)) return false;
        grab(pl, { id: tree.id, pos: tree.position, size: sizeOf(tree), entity: tree }, 1);
        return true;
      },
      hangPoint: (tree, side = 1) => hangPoint(tree.position, sizeOf(tree), ctx.camera.rightXZ, side),
    });
    // Creuser (V / bouton Creuser) accroché : lâcher au lieu de creuser.
    ctx.on('hero:before-dig', (ev) => { if (J.controlled && !ev.cancel) { ev.cancel = true; release(player(), null, 'drop'); } });
    ctx.on('engine:update', ({ dt, mode }) => { if (mode === 'play' && J.settings.enabled) update(dt); else if (J.controlled) release(player(), null, 'disabled'); });
    ctx.on('engine:mode', () => { if (J.controlled) release(player(), null, 'mode'); J.noGrab.clear(); J.lastDir = null; });
  },

  onSettingsChange(settings) { if (J) J.settings = settings; },

  teardown(ctx) {
    if (!J) return;
    if (J.controlled) release(player(), null, 'teardown');
    ctx.engine.services.delete('jungle');
    J = null;
  },
};
