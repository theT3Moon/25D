// plugins/mecha.js — Armure mécha.
//
// Gagnée en battant le Grand Squelette, boss de la nuit (plus de recette depuis le lot 6), elle se monte et se quitte avec N
// (bouton « Mécha » en tactile). Dans le mécha : le héros, deux fois plus grand, est vu dans le cockpit ;
// son blindage encaisse tous les coups à la place des cœurs ; G donne un coup de poing de zone qui touche
// toutes les créatures proches (dinosaures compris). Blindage à zéro : on est éjecté, il se recharge hors du mécha.
// Le mécha ne nage pas : entrer dans l'eau profonde fait descendre le pilote.

const SIZE = 2;
let K = null;

function svc(name) { return K.ctx.engine.services.get(name); }
function banner(text, s = 2.5) { const inv = svc('inventory'); if (inv && inv.banner) inv.banner(text, s); }
function player() { return K.ctx.engine.findByTag('player'); }
const owned = () => { const inv = svc('inventory'); return !!(inv && inv.count('mecha') > 0); };

/* --------------------------------------------------------------- HUD (blindage) */
const CSS = `
.m25d-mecha{position:absolute;left:10px;top:132px;background:rgba(10,10,14,.9);border:1px solid #7ad0f0;padding:3px 8px;
  font:12px/1.2 "IBM Plex Mono",ui-monospace,Consolas,monospace;color:#cfeaf6;pointer-events:none;display:flex;gap:6px;align-items:center}
.m25d-mecha[hidden]{display:none}
.m25d-mecha .bar{display:inline-flex;gap:2px}
.m25d-mecha .bar i{display:inline-block;width:7px;height:10px;background:#7ad0f0}
.m25d-mecha .bar i.off{background:#2a3440}
.m25d-mecha.hit{border-color:#e04f5f}
.m25d-mecha.down{border-color:#5a5a6a;color:#8a8a9a}
`;

function renderHud() {
  if (!K) return;
  const doc = K.hud.ownerDocument;
  const show = K.ctx.engine.mode === 'play' && (K.active || owned());
  K.hud.hidden = !show;
  if (!show) return;
  const max = K.settings.armor;
  const bar = doc.createElement('span');
  bar.className = 'bar';
  for (let k = 0; k < max; k++) { const i = doc.createElement('i'); if (k >= Math.ceil(K.armor)) i.className = 'off'; bar.append(i); }
  const label = doc.createElement('span');
  label.textContent = K.active ? '⚙ Mécha' : K.cooldown > 0 ? `⚙ recharge ${Math.ceil(K.cooldown)} s` : `⚙ Mécha (${K.ctx.engine.services.get('touch')?.visible ? 'bouton Mécha' : 'N'})`;
  K.hud.classList.toggle('down', !K.active);
  K.hud.replaceChildren(label, bar);
}

/* --------------------------------------------------------------- Entrer / sortir */
function canEnter(pl) {
  if (!owned()) { banner('Il te faut l’armure mécha : bats le Grand Squelette la nuit, avec la foudre ⚡.', 3.5); return false; }
  const skills = svc('skills');
  if (skills && skills.dead) return false;
  if (K.cooldown > 0) { banner(`Le mécha se recharge encore ${Math.ceil(K.cooldown)} s.`); return false; }
  if (K.armor < 1) { banner('Blindage vide : attends qu’il se recharge.'); return false; }
  const st = pl.runtime.moveState;
  if (st === 'swim' || st === 'boat' || st === 'climb') { banner('Impossible de monter dans le mécha ici.'); return false; }
  return true;
}

function enter() {
  const pl = player();
  if (!pl || K.active || !canEnter(pl)) return false;
  K.active = true;
  K.saved = { size: pl.sprite.size.slice(), anim: pl.sprite.anim, radius: pl.body ? pl.body.radius : null };
  pl.sprite.size = [K.saved.size[0] * SIZE, K.saved.size[1] * SIZE];
  pl.sprite.anim = 'mecha_idle';
  pl.runtime.animLock = 'mecha';
  pl.runtime.moveState = 'mecha';
  if (pl.body) pl.body.radius = Math.max(pl.body.radius, 0.42);
  const fx = svc('fx');
  if (fx) fx.burst([pl.position[0], pl.position[1] + 0.8, pl.position[2]], { count: 10, tile: 3, tint: '#7ad0f0', speed: 3, life: 0.6, size: 0.14 });
  K.ctx.signals.emit('mecha:enter', { entity: pl, armor: K.armor });
  banner('Mécha activé ! G : coup de poing de zone · N : descendre.');
  renderHud();
  return true;
}

function exit(reason = '') {
  if (!K.active) return false;
  const pl = player();
  K.active = false;
  if (pl) {
    if (K.saved) {
      pl.sprite.size = K.saved.size;
      if (pl.body && K.saved.radius !== null) pl.body.radius = K.saved.radius;
    }
    if (pl.runtime.animLock === 'mecha') pl.runtime.animLock = null;
    if (pl.runtime.moveState === 'mecha') pl.runtime.moveState = null;
    pl.sprite.anim = 'hero_idle';
    for (const h of K.ctx.engine.findAllByTag('held')) if (h.attach) h.attach.visible = true;
  }
  K.saved = null;
  if (reason) banner(reason, 3);
  K.ctx.signals.emit('mecha:exit', { entity: pl, armor: K.armor });
  renderHud();
  return true;
}

function toggle() { return K.active ? exit() : enter(); }

/* --------------------------------------------------------------- Combat */
function onBeforeDamage(ev) {
  if (!K || !K.active || ev.cancel || ev.amount <= 0) return;
  K.armor = Math.max(0, K.armor - ev.amount);
  ev.cancel = true;                                   // les cœurs sont épargnés
  K.hit = 0.25;
  K.hud.classList.add('hit');
  K.ctx.signals.emit('mecha:damage', { amount: ev.amount, armor: K.armor, cause: ev.cause });
  if (K.armor <= 0) {
    K.cooldown = K.settings.rechargeDelay;
    exit('Ton mécha est à plat ! Il se recharge, tiens bon.');
    K.ctx.signals.emit('mecha:broken', {});
  }
  renderHud();
}

function onBeforeAttack(ev) {
  if (!K || !K.active) return;
  ev.cancel = true;
  if (K.punchCd > 0) return;
  K.punchCd = K.settings.punchCooldown;
  K.punch = 0.22;
  const pl = ev.entity;
  const r = K.ctx.camera.rightXZ;
  const face = pl.sprite.flipX ? -1 : 1;
  const c = [pl.position[0] + r[0] * face * 0.9, pl.position[1] + 0.5, pl.position[2] + r[2] * face * 0.9];
  const skills = svc('skills');
  const n = skills && skills.strikeAll ? skills.strikeAll(c, K.settings.punchRadius, K.settings.punchDamage, pl.position) : 0;
  const fx = svc('fx');
  if (fx) fx.burst(c, { count: 8, tile: 3, speed: 4, life: 0.4, size: 0.16 });
  if (skills) skills.add('combat', n > 0 ? 2 : 0);
  K.ctx.signals.emit('mecha:punch', { hits: n, position: c });
}

/* --------------------------------------------------------------- Boucle */
function update(dt) {
  const { engine, input, signals } = K.ctx;
  K.punchCd = Math.max(0, K.punchCd - dt);
  if (K.cooldown > 0) { K.cooldown = Math.max(0, K.cooldown - dt); if (K.cooldown === 0) renderHud(); }
  if (K.hit > 0 && (K.hit -= dt) <= 0) K.hud.classList.remove('hit');
  const pl = player();
  if (!pl) return;
  if (input.wasPressed(K.settings.key)) { input.consume(K.settings.key); toggle(); }
  if (!K.active) {
    // Recharge du blindage hors du mécha.
    if (K.armor < K.settings.armor && K.cooldown === 0) {
      K.regen += dt;
      if (K.regen >= K.settings.regenTime) { K.regen = 0; K.armor = Math.min(K.settings.armor, K.armor + 1); renderHud(); }
    }
    if ((K.hudTick -= dt) <= 0) { K.hudTick = 1; renderHud(); }
    return;
  }
  const skills = svc('skills');
  if (skills && skills.dead) { exit(); return; }
  // Le mécha ne nage pas.
  const w = svc('water');
  const lvl = w ? w.levelAt(pl.position[0], pl.position[2]) : null;
  if (lvl !== null && pl.position[1] < lvl - 0.9) { exit('Le mécha ne nage pas : le pilote saute dehors !'); return; }
  if (!owned()) { exit(); return; }
  // Objets tenus cachés (le héros est dans le cockpit).
  for (const h of engine.findAllByTag('held')) if (h.attach) h.attach.visible = false;
  const b = pl.body;
  const moving = b && Math.hypot(b.velocity[0], b.velocity[2]) > 0.4;
  let anim = moving ? 'mecha_walk' : 'mecha_idle';
  if (K.punch > 0) { K.punch -= dt; anim = 'mecha_punch'; }
  pl.runtime.animLock = 'mecha';
  if (pl.sprite.anim !== anim) { pl.sprite.anim = anim; pl.sprite.time = 0; }
  // Pas lourds : signal à chaque pas (son).
  if (moving && b.onGround) {
    K.step += dt;
    if (K.step > 0.42) { K.step = 0; signals.emit('mecha:step', {}); }
  }
}

/* --------------------------------------------------------------- Plugin */
export default {
  id: 'mecha',
  name: 'Armure mécha',
  version: '1.0.0',
  settings: {
    key: { type: 'string', default: 'KeyN', label: 'Touche monter / descendre' },
    armor: { type: 'int', default: 12, min: 1, max: 60, label: 'Blindage (demi-cœurs encaissés)' },
    punchDamage: { type: 'int', default: 5, min: 1, max: 50, label: 'Dégâts du coup de poing' },
    punchRadius: { type: 'number', default: 2.2, min: 0.5, max: 6, step: 0.1, label: 'Rayon du coup de poing' },
    punchCooldown: { type: 'number', default: 0.45, min: 0.1, max: 3, step: 0.05, label: 'Délai entre deux coups (s)' },
    regenTime: { type: 'number', default: 4, min: 0.5, max: 60, step: 0.5, label: 'Recharge : 1 point toutes les (s)' },
    rechargeDelay: { type: 'number', default: 15, min: 0, max: 300, step: 1, label: 'Attente après destruction (s)' },
  },

  setup(ctx, settings) {
    const doc = ctx.overlay.ownerDocument;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
    const hud = doc.createElement('div');
    hud.className = 'm25d-mecha';
    hud.hidden = true;
    hud.setAttribute('aria-label', 'Blindage du mécha');
    ctx.overlay.append(hud);
    K = { ctx, settings, sheet, doc, hud, active: false, armor: settings.armor, cooldown: 0, regen: 0, punchCd: 0, punch: 0, hit: 0, step: 0, hudTick: 0, saved: null };

    ctx.engine.services.set('mecha', {
      get active() { return !!(K && K.active); },
      get armor() { return K ? K.armor : 0; },
      get owned() { return !!K && owned(); },
      enter: () => enter(), exit: () => exit(), toggle: () => toggle(),
    });
    ctx.on('rpg:before-damage', onBeforeDamage);
    ctx.on('rpg:before-attack', onBeforeAttack);
    ctx.on('engine:update', ({ dt, mode }) => { if (mode === 'play') update(dt); });
    ctx.on('engine:mode', ({ mode }) => {
      if (mode !== 'play') { K.active = false; K.saved = null; }
      K.armor = K.settings.armor; K.cooldown = 0;
      renderHud();
    });
    ctx.on('inventory:changed', () => renderHud());
    ctx.on('craft:done', ({ recipe }) => {
      if (recipe && recipe.result && recipe.result.item === 'mecha') banner('Mécha fabriqué ! Appuie sur N (ou le bouton Mécha) pour monter dedans.', 4);
    });
    ctx.on('player:died', () => exit());
    ctx.on('game:save', ({ state }) => { state.mecha = { active: K.active, armor: K.armor, cooldown: K.cooldown }; });
    ctx.on('game:load', ({ state }) => {
      const s = state && state.mecha;
      if (K.active) exit();
      if (s) {
        K.armor = Math.max(0, Math.min(K.settings.armor, Number(s.armor) || 0));
        K.cooldown = Math.max(0, Number(s.cooldown) || 0);
        if (s.active) enter();
      }
      renderHud();
    });
  },

  onSettingsChange(settings) { if (K) { K.settings = settings; K.armor = Math.min(K.armor, settings.armor); renderHud(); } },

  teardown(ctx) {
    if (!K) return;
    exit();
    K.hud.remove();
    K.doc.adoptedStyleSheets = K.doc.adoptedStyleSheets.filter((s) => s !== K.sheet);
    ctx.engine.services.delete('mecha');
    K = null;
  },
};
