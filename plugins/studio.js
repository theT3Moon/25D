// plugins/studio.js — Studio de contenu : cycles d'animation nommés, archétypes (personnages, créatures,
// décors, briques) avec leurs fonctions (briques de plugins), tags et apparence ; placement dans la scène.
//
// Persistance (scene.ext.studio) : cycles d'animation, archétypes, atlas pixel (sprites + tuiles, RGBA base64).
// Les retouches de l'onglet Pixel sont donc sauvegardées avec la scène (autosave, export JSON).
// Un archétype est un « gabarit d'entité » : Placer crée une entité indépendante (modifiable ensuite).

const CATEGORIES = { personnage: 'Personnage', creature: 'Créature', decor: 'Décor', brique: 'Brique' };
const TILE_NAMES = ['GRASS_TOP', 'GRASS_SIDE', 'DIRT', 'STONE', 'COBBLE', 'PLANKS', 'BRICK', 'CRATE', 'WATER', 'SAND', 'LEAVES', 'SNOW', 'CUSTOM_1', 'CUSTOM_2', 'CUSTOM_3', 'LAVA'];

export const DEFAULT_PREFABS = [
  {
    id: 'villageois', name: 'Villageois', category: 'personnage', tags: ['npc'],
    sprite: { anim: 'elder_idle', size: [1.2, 1.2], tint: '#ffffff' }, body: false,
    components: [{ type: 'InteractableDialogue', props: { speaker: 'Villageois', lines: 'Belle journée !|As-tu vu le volcan ?' } }],
  },
  {
    id: 'slime-geant', name: 'Slime géant', category: 'creature', tags: ['enemy'],
    sprite: { anim: 'slime_bounce', size: [1.7, 1.7], tint: '#c0ff9a' }, body: false,
    components: [
      { type: 'Patrol', props: { axis: 'circle', amplitude: 2, frequency: 0.12, hop: 0.3 } },
      { type: 'Health', props: { maxHp: 6, contactDamage: 1, drop: 'gelee', dropQty: 3, xp: 30 } },
    ],
  },
  {
    id: 'slime', name: 'Slime', category: 'creature', tags: ['enemy'],
    sprite: { anim: 'slime_bounce', size: [1, 1], tint: '#ffffff' }, body: false,
    components: [
      { type: 'Patrol', props: { axis: 'x', amplitude: 1.5, frequency: 0.25, hop: 0.2 } },
      { type: 'Health', props: { maxHp: 2, contactDamage: 1, drop: 'gelee', dropQty: 1, xp: 8 } },
    ],
  },
  {
    id: 'arbre', name: 'Arbre', category: 'decor', tags: ['tree'],
    sprite: { anim: 'tree', size: [2.6, 2.6], tint: '#ffffff' }, body: false,
    components: [{ type: 'Harvestable', props: { item: 'bois', qty: 2, hits: 3, skill: 'bucheronnage', tool: 'hache', depletedAnim: 'stump', respawn: 40 } }],
  },
  {
    id: 'rocher', name: 'Rocher', category: 'decor', tags: ['rock'],
    sprite: { anim: 'rock', size: [1.2, 1.2], tint: '#ffffff' }, body: false,
    components: [{ type: 'Harvestable', props: { item: 'pierre', qty: 2, hits: 3, skill: 'minage', tool: 'pioche', depletedAnim: '', respawn: 60 } }],
  },
  {
    id: 'filon', name: 'Filon de minerai', category: 'decor', tags: ['ore'],
    sprite: { anim: 'ore_rock', size: [1.2, 1.2], tint: '#ffffff' }, body: false,
    components: [{ type: 'Harvestable', props: { item: 'minerai', qty: 1, hits: 4, skill: 'minage', tool: 'pioche', depletedAnim: 'rock', respawn: 90 } }],
  },
  {
    id: 'mur-fragile', name: 'Mur fragile', category: 'brique', tags: ['fragile'],
    block: { size: [1, 1, 1], tiles: [4, 4, 4], tint: '#d8c8b8', solid: true }, components: [],
  },
  {
    id: 'lierre', name: 'Paroi de lierre', category: 'brique', tags: ['climbable'],
    block: { size: [1, 3, 1], tiles: [10, 10, 10], tint: '#ffffff', solid: true }, components: [],
  },
];

let S = null;

const el = (doc, tag, props = {}, ...kids) => {
  const e = doc.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'style') e.style.cssText = v; // CSSOM : autorisé par la CSP, contrairement à l'attribut style
    else if (k === 'on') for (const [n, f] of Object.entries(v)) e.addEventListener(n, f);
    else if (k === 'value') e.value = v;
    else if (k === 'checked') e.checked = !!v;
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) e.append(c);
  return e;
};

/* --------------------------------------------------------------- Encodage atlas */
function toB64(u8) {
  let bin = '';
  for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(bin);
}
function fromB64(b64, len, rowBytes) {
  const bin = atob(b64);
  // Un atlas sauvegardé avant un agrandissement (mêmes colonnes, moins de rangées) recouvre seulement le haut.
  if (bin.length > len || bin.length % rowBytes !== 0) return null;
  const out = new Uint8ClampedArray(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function restoreAtlas(atlas, b64) {
  const buf = atlas.buffer;
  const data = fromB64(b64, buf.data.length, buf.width * 4);
  if (!data) return false;
  buf.data.set(data);
  atlas.syncCanvas(0, 0, buf.width, buf.height);
  S.ctx.renderer.updateTextureRegion(atlas.texture, 0, 0, buf.width, buf.height, buf.data);
  return true;
}

/** Parse « 24, 25-27 » → [24, 25, 26, 27] borné à l'atlas. */
export function parseFrames(text, max = 95) {
  const out = [];
  for (const part of String(text).split(',')) {
    const m = /^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(part);
    if (!m) continue;
    const a = +m[1], b = m[2] !== undefined ? +m[2] : a;
    for (let i = Math.min(a, b); i <= Math.max(a, b) && out.length < 64; i++) if (i <= max) out.push(i);
  }
  return out;
}

/* --------------------------------------------------------------- Opérations */
function anims() { return S.ctx.engine.sprites.anims; }

function renameAnim(from, to) {
  const A = anims();
  if (!A[from] || !to || A[to] || !/^[a-z0-9_]+$/i.test(to)) return false;
  A[to] = A[from];
  delete A[from];
  for (const e of S.ctx.engine.entities) if (e.sprite && e.sprite.anim === from) e.sprite.anim = to;
  for (const p of S.prefabs) if (p.sprite && p.sprite.anim === from) p.sprite.anim = to;
  return true;
}

function placePrefab(pf) {
  const { engine } = S.ctx;
  const c = engine.camera.pivot;
  const x = Math.round(c[0] * 2) / 2, z = Math.round(c[2] * 2) / 2;
  const g = engine.physics.groundBelow(x, 80, z, 160) ?? 0;
  const desc = {
    name: pf.name.toLowerCase().replace(/\s+/g, '_'), tags: [...pf.tags],
    components: pf.components.map((k) => ({ type: k.type, props: structuredClone(k.props || {}) })),
  };
  if (pf.category === 'brique') {
    Object.assign(desc, { kind: 'block', position: [x, g + pf.block.size[1] / 2, z], size: [...pf.block.size], tiles: [...pf.block.tiles], tint: pf.block.tint, solid: pf.block.solid });
  } else {
    Object.assign(desc, {
      kind: 'actor', position: [x, g, z], sprite: { ...pf.sprite, size: [...pf.sprite.size] },
      body: pf.body ? { dynamic: true, radius: 0.3, height: Math.min(1.6, pf.sprite.size[1] * 0.85) } : null,
    });
  }
  const ent = engine.createEntity(desc);
  engine.select(ent);
  S.ctx.signals.emit('studio:placed', { prefab: pf.id, entity: ent });
  return ent;
}

function prefabFromEntity(e) {
  const base = {
    id: `pf-${Date.now().toString(36)}`, name: `${e.name} (modèle)`, tags: Array.from(e.tags),
    components: e.components.map((c) => ({ type: c.type, props: structuredClone(c.props) })),
  };
  if (e.kind === 'block') return { ...base, category: 'brique', block: { size: Array.from(e.size), tiles: [...e.tiles], tint: e.tint, solid: e.solid } };
  return {
    ...base, category: e.components.some((c) => c.type === 'Health') ? 'creature' : 'personnage',
    sprite: { anim: e.sprite.anim, size: [...e.sprite.size], tint: e.sprite.tint }, body: !!e.bodyDesc,
  };
}

/* --------------------------------------------------------------- UI */
function field(doc, label, control) {
  return el(doc, 'div', { class: 'field' }, el(doc, 'label', { class: 'field-label', text: label }), control);
}
function input(doc, value, onChange, type = 'text', extra = {}) {
  const i = el(doc, 'input', { class: type === 'color' ? 'color' : 'input', type, ...extra });
  i.value = String(value);
  i.addEventListener('change', () => onChange(type === 'number' ? Number(i.value) : i.value));
  return i;
}
function select(doc, options, value, onChange) {
  const s = el(doc, 'select', { class: 'input' }, options.map(([v, t]) => el(doc, 'option', { value: v, text: t })));
  s.value = String(value);
  s.addEventListener('change', () => onChange(s.value));
  return s;
}

function render() {
  if (!S || !S.panel) return;
  const doc = S.panel.ownerDocument;
  const A = anims();
  const names = Object.keys(A);
  if (!A[S.anim]) S.anim = names[0];
  const a = A[S.anim];

  // ---- Cycles d'animation
  const preview = el(doc, 'canvas', { width: 64, height: 64, class: 'px-atlas', style: 'max-width:96px' });
  S.previewCanvas = preview;
  const animSec = el(doc, 'div', { class: 'section' },
    el(doc, 'h3', { text: 'Cycles d’animation' }),
    field(doc, 'Cycle', select(doc, names.map((n) => [n, n]), S.anim, (v) => { S.anim = v; render(); })),
    el(doc, 'div', { class: 'btn-row' }, preview, el(doc, 'span', { class: 'hint', text: 'Aperçu en boucle. Les cellules sont celles de l’atlas Sprites (0–95).' })),
    field(doc, 'Nom', input(doc, S.anim, (v) => { if (renameAnim(S.anim, v.trim())) { S.anim = v.trim(); changed(); } else render(); })),
    field(doc, 'Cellules', input(doc, a.frames.join(', '), (v) => { const f = parseFrames(v); if (f.length) { a.frames = f; changed(); } else render(); })),
    field(doc, 'Images / s', input(doc, a.fps, (v) => { a.fps = Math.max(0.5, Math.min(60, v || 1)); changed(); }, 'number', { min: 0.5, max: 60, step: 0.5 })),
    el(doc, 'div', { class: 'btn-row' },
      el(doc, 'button', {
        class: 'btn', type: 'button', on: {
          click: () => {
            let i = 1;
            while (A[`cycle_${i}`]) i++;
            A[`cycle_${i}`] = { frames: [24], fps: 6 };
            S.anim = `cycle_${i}`;
            changed();
          },
        },
      }, '+ Nouveau'),
      el(doc, 'button', {
        class: 'btn', type: 'button', title: 'Ajoute la cellule sélectionnée dans l’onglet Pixel',
        on: { click: () => { const pc = S.ctx.engine.ui.pixelCell; if (pc.atlasKey === 'sprites') { a.frames.push(pc.cell); changed(); } } },
      }, '+ Cellule Pixel'),
      el(doc, 'button', { class: 'btn', type: 'button', on: { click: () => S.ctx.engine.ui.openPixelCell('sprites', a.frames[0]) } }, '✎ Dessiner'),
      el(doc, 'button', {
        class: 'btn danger', type: 'button', on: {
          click: () => {
            const used = S.ctx.engine.entities.some((e) => e.sprite && e.sprite.anim === S.anim);
            if (used || names.length <= 1) { S.ctx.log(`cycle « ${S.anim} » utilisé : suppression refusée`); return; }
            delete A[S.anim];
            S.anim = Object.keys(A)[0];
            changed();
          },
        },
      }, 'Supprimer')),
  );

  // ---- Archétypes
  const list = S.prefabs.filter((p) => S.category === 'tous' || p.category === S.category);
  if (!S.prefabs.find((p) => p.id === S.prefab)) S.prefab = list[0] ? list[0].id : null;
  const pf = S.prefabs.find((p) => p.id === S.prefab) || null;
  const catSel = select(doc, [['tous', 'Toutes catégories'], ...Object.entries(CATEGORIES)], S.category, (v) => { S.category = v; render(); });
  const listEl = el(doc, 'ul', { class: 'hierarchy', style: 'max-height:180px' }, list.map((p) => el(doc, 'li', {
    class: p.id === S.prefab ? 'selected' : '', on: { click: () => { S.prefab = p.id; render(); } },
  }, el(doc, 'span', { class: 'glyph actor', text: p.category === 'brique' ? '■' : '◆' }), el(doc, 'span', { class: 'name', text: p.name }), el(doc, 'span', { class: 'tags', text: CATEGORIES[p.category] }))));
  const pfSec = el(doc, 'div', { class: 'section' },
    el(doc, 'h3', { text: 'Archétypes : personnages, créatures, décors, briques' }),
    catSel, listEl,
    el(doc, 'div', { class: 'btn-row' },
      el(doc, 'button', {
        class: 'btn', type: 'button', on: {
          click: () => {
            const cat = S.category === 'tous' ? 'creature' : S.category;
            const p = cat === 'brique'
              ? { id: `pf-${Date.now().toString(36)}`, name: 'Nouvelle brique', category: cat, tags: [], components: [], block: { size: [1, 1, 1], tiles: [6, 6, 6], tint: '#ffffff', solid: true } }
              : { id: `pf-${Date.now().toString(36)}`, name: `Nouveau ${CATEGORIES[cat].toLowerCase()}`, category: cat, tags: [], components: [], sprite: { anim: 'slime_bounce', size: [1, 1], tint: '#ffffff' }, body: false };
            S.prefabs.push(p);
            S.prefab = p.id;
            changed();
          },
        },
      }, '+ Nouveau'),
      el(doc, 'button', {
        class: 'btn', type: 'button', on: {
          click: () => {
            const sel = S.ctx.engine.selection;
            if (!sel) { S.ctx.log('sélectionnez d’abord une entité'); return; }
            const p = prefabFromEntity(sel);
            S.prefabs.push(p);
            S.prefab = p.id;
            S.category = 'tous';
            changed();
          },
        },
      }, 'Depuis la sélection'),
      pf ? el(doc, 'button', { class: 'btn primary', type: 'button', on: { click: () => placePrefab(pf) } }, 'Placer') : null,
      pf ? el(doc, 'button', { class: 'btn danger', type: 'button', on: { click: () => { S.prefabs = S.prefabs.filter((p) => p !== pf); changed(); } } }, 'Supprimer') : null),
  );

  if (pf) {
    const set = (fn) => (v) => { fn(v); changed(); };
    pfSec.append(
      field(doc, 'Nom', input(doc, pf.name, set((v) => { pf.name = v || pf.name; }))),
      field(doc, 'Catégorie', select(doc, Object.entries(CATEGORIES), pf.category, set((v) => {
        if ((v === 'brique') !== (pf.category === 'brique')) {
          if (v === 'brique') { pf.block = { size: [1, 1, 1], tiles: [6, 6, 6], tint: '#ffffff', solid: true }; delete pf.sprite; }
          else { pf.sprite = { anim: 'slime_bounce', size: [1, 1], tint: '#ffffff' }; pf.body = false; delete pf.block; }
        }
        pf.category = v;
      }))),
      field(doc, 'Tags', input(doc, pf.tags.join(', '), set((v) => { pf.tags = v.split(',').map((t) => t.trim()).filter(Boolean); }))),
    );
    if (pf.category === 'brique') {
      const b = pf.block;
      ['Dessus', 'Côtés', 'Dessous'].forEach((lab, i) => pfSec.append(field(doc, `Tuile ${lab.toLowerCase()}`, select(doc, TILE_NAMES.map((n, k) => [k, n]), b.tiles[i], set((v) => { b.tiles[i] = Number(v); })))));
      pfSec.append(
        field(doc, 'Taille x y z', input(doc, b.size.join(' '), set((v) => {
          const s = v.split(/[\s,]+/).map(Number).filter((n) => n > 0);
          if (s.length === 3) b.size = s.map((n) => Math.min(32, n));
        }))),
        field(doc, 'Teinte', input(doc, b.tint, set((v) => { b.tint = v; }), 'color')),
        field(doc, 'Solide', input(doc, '', () => {}, 'checkbox', { checked: b.solid })),
        el(doc, 'p', { class: 'hint', text: 'Tags utiles : fragile (s’effondre aux séismes), climbable (escalade ciblée), water (bloc non solide = eau).' }),
      );
      const solid = pfSec.querySelectorAll('input[type=checkbox]');
      solid[solid.length - 1].addEventListener('change', (ev) => { b.solid = ev.target.checked; changed(); });
    } else {
      const sp = pf.sprite;
      pfSec.append(
        field(doc, 'Cycle', select(doc, names.map((n) => [n, n]), sp.anim, set((v) => { sp.anim = v; }))),
        field(doc, 'Taille l h', input(doc, sp.size.join(' '), set((v) => {
          const s = v.split(/[\s,]+/).map(Number).filter((n) => n > 0);
          if (s.length === 2) sp.size = s.map((n) => Math.min(16, n));
        }))),
        field(doc, 'Teinte', input(doc, sp.tint, set((v) => { sp.tint = v; }), 'color')),
      );
      const body = el(doc, 'input', { type: 'checkbox', checked: pf.body });
      body.addEventListener('change', () => { pf.body = body.checked; changed(); });
      pfSec.append(field(doc, 'Corps physique', body));
    }
    // Fonctions = briques de plugins attachées (avec leurs valeurs par défaut).
    const types = S.ctx.engine.registry.getNodeTypes();
    const fnBox = el(doc, 'div', { class: 'ptypes' });
    for (const t of types) {
      const has = pf.components.some((c) => c.type === t.type);
      const cb = el(doc, 'input', { type: 'checkbox', checked: has });
      cb.addEventListener('change', () => {
        if (cb.checked) pf.components.push({ type: t.type, props: S.ctx.engine.registry.normalizeNodeProps(t.type, {}) });
        else pf.components = pf.components.filter((c) => c.type !== t.type);
        changed();
      });
      fnBox.append(el(doc, 'label', { class: 'chk' }, cb, ` ${t.type}`));
    }
    pfSec.append(el(doc, 'h3', { text: 'Fonctions (briques)' }), fnBox,
      el(doc, 'p', { class: 'hint', text: 'Les réglages fins de chaque fonction se font dans l’Inspecteur après « Placer », puis « Depuis la sélection » pour mettre à jour le modèle.' }));
  }

  S.panel.replaceChildren(animSec, pfSec);
}

function changed() {
  S.ctx.signals.emit('studio:changed', {});
  S.ctx.signals.emit('scene:changed', { studio: true });
  render();
}

function drawPreview(dt) {
  if (!S || !S.previewCanvas || !S.previewCanvas.isConnected) return;
  const a = anims()[S.anim];
  if (!a) return;
  S.previewTime += dt;
  const atlas = S.ctx.engine.sprites;
  const frame = a.frames[a.frames.length === 1 ? 0 : Math.floor(S.previewTime * a.fps) % a.frames.length];
  const [x, y] = atlas.cellXY(frame);
  const c = S.previewCanvas.getContext('2d');
  c.imageSmoothingEnabled = false;
  c.fillStyle = '#111117';
  c.fillRect(0, 0, 64, 64);
  c.drawImage(atlas.canvas, x, y, atlas.cell, atlas.cell, 0, 0, 64, 64);
}

/* --------------------------------------------------------------- Plugin */
export default {
  id: 'studio',
  name: 'Studio de contenu',
  version: '1.0.0',

  setup(ctx) {
    S = {
      ctx, panel: null, anim: 'hero_walk', category: 'tous', prefab: null,
      prefabs: structuredClone(DEFAULT_PREFABS), previewCanvas: null, previewTime: 0,
    };
    ctx.engine.services.set('studio', {
      prefabs: () => S.prefabs.map((p) => ({ id: p.id, name: p.name, category: p.category })),
      place: (id) => { const pf = S.prefabs.find((p) => p.id === id); return pf ? placePrefab(pf) : null; },
    });
    ctx.on('scene:serialize', ({ ext }) => {
      ext.studio = {
        anims: structuredClone(anims()),
        prefabs: structuredClone(S.prefabs),
        atlas: { sprites: toB64(ctx.engine.sprites.buffer.data), tiles: toB64(ctx.engine.tiles.buffer.data) },
      };
    });
    ctx.on('scene:deserialize', ({ ext }) => {
      const st = ext.studio;
      if (!st) return;
      if (st.anims && typeof st.anims === 'object') {
        const A = anims();
        for (const k of Object.keys(A)) delete A[k];
        for (const [k, v] of Object.entries(st.anims)) {
          if (v && Array.isArray(v.frames) && v.frames.length) A[k] = { frames: v.frames.map((n) => n | 0), fps: Number(v.fps) || 1 };
        }
      }
      if (Array.isArray(st.prefabs)) S.prefabs = structuredClone(st.prefabs);
      if (st.atlas) {
        if (st.atlas.sprites) restoreAtlas(ctx.engine.sprites, st.atlas.sprites);
        if (st.atlas.tiles) restoreAtlas(ctx.engine.tiles, st.atlas.tiles);
      }
      if (S.panel) render();
    });
    ctx.on('engine:postrender', ({ dt }) => drawPreview(dt));
    ctx.on('registry:changed', () => { if (S.panel && S.ctx.engine.ui.activeTab === 'studio') render(); });
    const mount = () => ctx.engine.ui && ctx.engine.ui.addTab({
      id: 'studio', label: 'Studio', render: (panel) => { S.panel = panel; render(); }, onShow: render,
    });
    if (ctx.engine.ui) mount(); else ctx.on('editor:ready', mount);
  },

  teardown(ctx) {
    if (!S) return;
    if (ctx.engine.ui) ctx.engine.ui.removeTab('studio');
    ctx.engine.services.delete('studio');
    S = null;
  },
};
