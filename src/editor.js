// editor.js — Interface éditeur : hiérarchie, inspecteur auto-généré (schémas), éditeur pixel 16×16,
// gestion des plugins + AIPluginBuilder, interactions viewport (sélection, déplacement, orbite).
// Aucune dépendance : DOM natif, liaisons getter/setter synchronisées sans détruire le focus.

import { ENV_SCHEMA } from './engine.js';
import { TILES, CELL } from './sprites.js';
import { coerce } from './plugin-system.js';

const TILE_NAMES = Object.keys(TILES);
const PALETTE = [
  '#0a0a0e', '#1c1c26', '#3a3a4a', '#6b6b80', '#a8a8b8', '#e8e2cc', '#c8a84b', '#8a5a2b',
  '#b8402f', '#e04f5f', '#f2c14e', '#4fbf5a', '#2f7a35', '#2f6fb5', '#55e0e6', '#6a3f8f',
];

/* ======================================================================== */
/* Utilitaires DOM                                                          */
/* ======================================================================== */
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  let deferredValue;
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'on') for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
    else if (k === 'style') Object.assign(el.style, v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'value') deferredValue = v;
    else if (k === 'checked' || k === 'disabled' || k === 'selected') el[k] = !!v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : String(c));
  }
  if (deferredValue !== undefined) el.value = deferredValue;
  return el;
}

const fmt = (v) => (Number.isFinite(v) ? String(+(+v).toFixed(3)) : '0');

function download(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function hexToRGBA(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 255];
}
function rgbaToHex(r, g, b) {
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/* ======================================================================== */
/* Éditeur                                                                  */
/* ======================================================================== */
export class Editor {
  /**
   * @param {import('./engine.js').Engine} engine
   * @param {import('./ai-plugin-builder.js').AIPluginBuilder} ai
   * @param {{resetDemo: () => void}} hooks
   */
  constructor(engine, ai, hooks = {}) {
    this.engine = engine;
    this.ai = ai;
    this.hooks = hooks;
    this.$ = (id) => document.getElementById(id);
    this.panels = {
      scene: this.$('tab-scene'), inspector: this.$('tab-inspector'),
      pixel: this.$('tab-pixel'), plugins: this.$('tab-plugins'),
    };
    this.activeTab = 'scene';
    this._bindings = [];
    this._dirty = { hierarchy: true, inspector: true, plugins: true };
    this._syncTimer = 0;
    this._statsTimer = 0;
    this._drag = null;
    this._aiAbort = null;
    /** Outil viewport actif fourni par un plugin ({ down, move, up, cursor? }) : remplace sélection/déplacement. */
    this.viewportTool = null;
    this._toolPointer = false;
    this._extTabs = new Map();

    this.px = {
      atlasKey: 'sprites', cell: 0, tool: 'pencil', color: '#c8a84b', mirror: false,
      data: null, undo: [], redo: [], last: null, painting: false,
    };

    this._buildToolbar();
    this._buildTabs();
    this._buildScenePanel();
    this._buildPixelPanel();
    this._buildPluginsPanel();
    this._bindViewport();
    this._bindKeyboard();
    this._bindSignals();
    this._refreshAll();
  }

  /* ---------------------------------------------------------------- Toolbar */
  _buildToolbar() {
    const e = this.engine;
    this.btnPlay = this.$('btn-play');
    this.badge = this.$('mode-badge');
    this.btnPlay.addEventListener('click', () => e.toggleMode());
    const res = this.$('sel-res');
    res.value = String(e.renderer.pixelHeight);
    res.addEventListener('change', () => e.renderer.setPixelHeight(parseInt(res.value, 10)));
    const grid = this.$('chk-grid');
    grid.checked = e.showGrid;
    grid.addEventListener('change', () => { e.showGrid = grid.checked; });
    const col = this.$('chk-colliders');
    col.checked = e.showColliders;
    col.addEventListener('change', () => { e.showColliders = col.checked; });
    this.statsEl = this.$('stats');
    this.logEl = this.$('log');
  }

  _buildTabs() {
    const tabs = document.querySelectorAll('[role="tab"]');
    tabs.forEach((t) => t.addEventListener('click', () => this.showTab(t.dataset.tab)));
  }

  /* ---------------------------------------------------------------- API d'extension (plugins) */
  /**
   * Ajoute un onglet au panneau. render(panel) est appelé une fois ; onShow() à chaque affichage.
   * @param {{id:string, label:string, render:(panel:HTMLElement)=>void, onShow?:()=>void}} def
   */
  addTab(def) {
    this.removeTab(def.id);
    const nav = document.querySelector('.tabs');
    const btn = h('button', {
      type: 'button', role: 'tab', 'aria-selected': 'false', 'aria-controls': `tab-${def.id}`,
      dataset: { tab: def.id }, tabindex: -1,
    }, def.label);
    btn.addEventListener('click', () => this.showTab(def.id));
    const panel = h('section', { id: `tab-${def.id}`, role: 'tabpanel', 'aria-label': def.label, hidden: true });
    nav.append(btn);
    document.querySelector('.tab-panels').append(panel);
    this.panels[def.id] = panel;
    this._extTabs.set(def.id, { def, btn, panel });
    try { def.render(panel); } catch (err) { this.engine.log(`⚠ onglet ${def.id} : ${err.message}`); }
    return panel;
  }

  removeTab(id) {
    const t = this._extTabs.get(id);
    if (!t) return;
    t.btn.remove();
    t.panel.remove();
    delete this.panels[id];
    this._extTabs.delete(id);
    if (this.activeTab === id) this.showTab('scene');
  }

  /** Ouvre l'éditeur pixel sur une cellule ('sprites' | 'tiles'). */
  openPixelCell(atlasKey, cell) {
    this.px.atlasKey = atlasKey === 'tiles' ? 'tiles' : 'sprites';
    const atlas = this._pxAtlas();
    this.px.cell = Math.max(0, Math.min(atlas.cellCount - 1, cell | 0));
    const sel = this.panels.pixel.querySelector('select');
    if (sel) sel.value = this.px.atlasKey;
    this._pxLoad();
    this.showTab('pixel');
  }

  /** Cellule active de l'éditeur pixel. */
  get pixelCell() { return { atlasKey: this.px.atlasKey, cell: this.px.cell }; }

  /** Active un outil viewport (null = sélection standard). */
  setViewportTool(tool) {
    if (this.viewportTool && this.viewportTool !== tool && this.viewportTool.deactivate) this.viewportTool.deactivate();
    this.viewportTool = tool || null;
    this.engine.canvas.style.cursor = tool ? (tool.cursor || 'crosshair') : '';
    this.engine.signals.emit('editor:tool', { tool: this.viewportTool });
  }

  showTab(name) {
    if (!this.panels[name]) name = 'scene';
    this.activeTab = name;
    document.querySelectorAll('[role="tab"]').forEach((t) => {
      const on = t.dataset.tab === name;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
    });
    for (const [k, p] of Object.entries(this.panels)) p.hidden = k !== name;
    if (name === 'pixel') this._pxRedrawAll();
    if (name === 'inspector' && this._dirty.inspector) this._renderInspector();
    if (name === 'plugins' && this._dirty.plugins) this._renderPlugins();
    const ext = this._extTabs.get(name);
    if (ext && ext.def.onShow) {
      try { ext.def.onShow(); } catch (err) { this.engine.log(`⚠ onglet ${name} : ${err.message}`); }
    }
    this.engine.signals.emit('editor:tab', { tab: name });
  }

  /* ---------------------------------------------------------------- Signaux */
  _bindSignals() {
    const s = this.engine.signals;
    s.on('engine:mode', ({ mode }) => {
      const play = mode === 'play';
      this.btnPlay.textContent = play ? '■ Stop' : '▶ Play';
      this.btnPlay.classList.toggle('active', play);
      this.badge.textContent = play ? 'PLAY' : 'EDIT';
      this.badge.title = play ? 'Les modifications faites en Play sont annulées au Stop' : '';
      document.body.classList.toggle('is-playing', play);
      this._dirty.inspector = true;
      this._dirty.hierarchy = true;
    });
    s.on('editor:select', () => { this._dirty.inspector = true; this._dirty.hierarchy = true; });
    s.on('scene:changed', () => { this._dirty.hierarchy = true; this._dirty.inspector = true; });
    s.on('entity:changed', ({ structural }) => { if (structural) this._dirty.inspector = true; this._dirty.hierarchy = true; });
    s.on('registry:changed', () => { this._dirty.plugins = true; this._dirty.inspector = true; });
    s.on('plugin:error', ({ message }) => { this._dirty.plugins = true; this._log(`⚠ ${message}`, true); });
    for (const { msg } of this.engine.logs) this._log(msg, msg.startsWith('⚠')); // historique du boot
    s.on('log', ({ msg }) => this._log(msg, msg.startsWith('⚠')));
    s.on('engine:postrender', ({ dt }) => this._tick(dt));
  }

  _tick(dt) {
    if (this._dirty.hierarchy) this._renderHierarchy();
    if (this._dirty.inspector && this.activeTab === 'inspector') this._renderInspector();
    if (this._dirty.plugins && this.activeTab === 'plugins') this._renderPlugins();
    this._syncTimer += dt;
    if (this._syncTimer > 0.12) {
      this._syncTimer = 0;
      this._syncBindings();
    }
    this._statsTimer += dt;
    if (this._statsTimer > 0.25) {
      this._statsTimer = 0;
      const st = this.engine.stats, r = this.engine.renderer.internal;
      this.statsEl.textContent =
        `${st.fps.toFixed(0)} fps · ${st.frameMs.toFixed(2)} ms · ${st.drawCalls} dc · ${st.instances} inst · ${st.entities} ent · ${r.w}×${r.h}@${r.scale}x`;
    }
  }

  _log(msg, isError = false) {
    const line = h('div', { class: isError ? 'log-line err' : 'log-line' },
      h('time', { text: new Date().toLocaleTimeString() }), ' ', msg);
    this.logEl.append(line);
    while (this.logEl.childElementCount > 80) this.logEl.firstElementChild.remove();
    this.logEl.scrollTop = this.logEl.scrollHeight;
  }

  _refreshAll() {
    this._renderHierarchy();
    this._renderInspector();
    this._renderPlugins();
    this.showTab(this.activeTab);
  }

  /* ================================================================ SCÈNE */
  _buildScenePanel() {
    const p = this.panels.scene;
    const add = (label, fn, title) => h('button', { class: 'btn', title, on: { click: fn } }, label);
    this.filterInput = h('input', {
      type: 'search', class: 'input', placeholder: 'Filtrer (nom, tag)…',
      on: { input: () => { this._dirty.hierarchy = true; } },
    });
    this.hierarchyEl = h('ul', { class: 'hierarchy', role: 'listbox', 'aria-label': 'Entités' });
    this.fileInput = h('input', {
      type: 'file', accept: '.json,application/json', hidden: true,
      on: { change: () => this._importScene() },
    });
    p.append(
      h('div', { class: 'section' },
        h('h3', { text: 'Créer' }),
        h('div', { class: 'btn-row' },
          add('+ Bloc', () => this._addPreset('block'), 'Bloc solide 1×1×1'),
          add('+ Acteur', () => this._addPreset('actor'), 'Sprite billboard'),
          add('+ PNJ', () => this._addPreset('npc'), 'Acteur avec InteractableDialogue'),
          add('+ Pièce', () => this._addPreset('coin'), 'Collectible'),
        ),
        h('div', { class: 'btn-row' },
          add('Dupliquer', () => this._duplicateSelection(), 'Ctrl+D'),
          add('Supprimer', () => this._deleteSelection(), 'Suppr'),
          add('Cadrer', () => this._focusSelection(), 'Double-clic dans la vue'),
        ),
      ),
      h('div', { class: 'section grow' },
        h('h3', { text: 'Hiérarchie' }),
        this.filterInput,
        this.hierarchyEl,
      ),
      h('div', { class: 'section' },
        h('h3', { text: 'Fichier' }),
        h('div', { class: 'btn-row' },
          add('Exporter JSON', () => this._exportScene(), 'Ctrl+S'),
          add('Importer JSON', () => this.fileInput.click()),
          add('Démo', () => { if (this.hooks.resetDemo) this.hooks.resetDemo(); }, 'Recharger la scène de démonstration'),
        ),
        this.fileInput,
      ),
    );
  }

  _renderHierarchy() {
    this._dirty.hierarchy = false;
    const e = this.engine;
    const q = this.filterInput.value.trim().toLowerCase();
    const frag = document.createDocumentFragment();
    for (const ent of e.entities) {
      if (ent.transient) continue;
      const tags = Array.from(ent.tags).join(' ');
      if (q && !ent.name.toLowerCase().includes(q) && !tags.toLowerCase().includes(q)) continue;
      const li = h('li', {
        role: 'option', class: ent === e.selection ? 'selected' : '',
        'aria-selected': ent === e.selection ? 'true' : 'false',
        dataset: { id: String(ent.id) },
      },
      h('span', { class: `glyph ${ent.kind}`, text: ent.kind === 'block' ? '■' : '◆' }),
      h('span', { class: 'name', text: ent.name }),
      ent.components.length ? h('span', { class: 'comp', text: `${ent.components.length}⚙` }) : null,
      tags ? h('span', { class: 'tags', text: tags }) : null);
      frag.append(li);
    }
    this.hierarchyEl.replaceChildren(frag);
    if (!this._hierarchyBound) {
      this._hierarchyBound = true;
      this.hierarchyEl.addEventListener('click', (ev) => {
        const li = ev.target.closest('li');
        if (!li) return;
        this.engine.select(this.engine.byId.get(parseInt(li.dataset.id, 10)) || null);
      });
      this.hierarchyEl.addEventListener('dblclick', (ev) => {
        const li = ev.target.closest('li');
        if (!li) return;
        this.engine.select(this.engine.byId.get(parseInt(li.dataset.id, 10)) || null);
        this._focusSelection();
        this.showTab('inspector');
      });
    }
  }

  _spawnPoint() {
    const c = this.engine.camera.pivot;
    const x = Math.round(c[0] * 2) / 2, z = Math.round(c[2] * 2) / 2;
    const g = this.engine.physics.groundBelow(x, 60, z, 120);
    return [x, g ?? 0, z];
  }

  _addPreset(kind) {
    const [x, y, z] = this._spawnPoint();
    let desc;
    switch (kind) {
      case 'block':
        desc = { kind: 'block', name: 'bloc', position: [x, y + 0.5, z], size: [1, 1, 1], tiles: [TILES.COBBLE, TILES.COBBLE, TILES.COBBLE] };
        break;
      case 'npc':
        desc = {
          kind: 'actor', name: 'pnj', tags: ['npc'], position: [x, y, z],
          sprite: { anim: 'elder_idle', size: [1.25, 1.25] },
          components: [{ type: 'InteractableDialogue', props: { speaker: 'Inconnu', lines: 'Salut.|Je suis nouveau ici.' } }],
        };
        break;
      case 'coin':
        desc = {
          kind: 'actor', name: 'piece', tags: ['coin'], position: [x, y + 0.2, z],
          sprite: { anim: 'coin_spin', size: [0.7, 0.7] },
          components: [{ type: 'Collectible', props: { value: 1 } }],
        };
        break;
      default:
        desc = { kind: 'actor', name: 'acteur', position: [x, y, z], sprite: { anim: 'slime_bounce', size: [1, 1] } };
    }
    const ent = this.engine.createEntity(desc);
    this.engine.select(ent);
  }

  _duplicateSelection() {
    const s = this.engine.selection;
    if (s) this.engine.select(this.engine.duplicate(s));
  }
  _deleteSelection() {
    const s = this.engine.selection;
    if (s) this.engine.removeEntity(s);
  }
  _focusSelection() {
    const s = this.engine.selection;
    if (!s) return;
    const p = s.kind === 'block' ? [s.position[0], s.position[1] + s.size[1] / 2, s.position[2]] : s.position;
    this.engine.camera.focus(p);
  }

  _exportScene() {
    const json = JSON.stringify(this.engine.mode === 'play' && this.engine._snapshot ? this.engine._snapshot : this.engine.serializeScene(), null, 2);
    download(`scene-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`, new Blob([json], { type: 'application/json' }));
    this.engine.log('scène exportée');
  }

  async _importScene() {
    const file = this.fileInput.files && this.fileInput.files[0];
    this.fileInput.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (this.engine.mode === 'play') this.engine.stop();
      this.engine.loadScene(data);
      this.engine.log(`scène importée : ${file.name} (${data.entities.length} entités)`);
    } catch (err) {
      this.engine.log(`⚠ import : ${err.message}`);
    }
  }

  /* ================================================================ INSPECTEUR */
  _field(label, f, get, set) {
    const row = h('div', { class: 'field' });
    const id = `f${Math.random().toString(36).slice(2, 9)}`;
    const lab = h('label', { class: 'field-label', for: id, text: f.label || label });
    const commit = (v) => set(coerce(f, v));
    let control, sync;
    switch (f.type) {
      case 'number':
      case 'int': {
        const inp = h('input', {
          id, type: 'number', class: 'input', step: f.step ?? (f.type === 'int' ? 1 : 0.1),
          min: f.min, max: f.max,
        });
        inp.addEventListener('input', () => {
          if (inp.value !== '' && Number.isFinite(Number(inp.value))) commit(Number(inp.value));
        });
        inp.addEventListener('change', () => { inp.value = fmt(get()); });
        sync = () => { inp.value = fmt(get()); };
        control = inp;
        break;
      }
      case 'bool': {
        const inp = h('input', { id, type: 'checkbox' });
        inp.addEventListener('change', () => commit(inp.checked));
        sync = () => { inp.checked = !!get(); };
        control = inp;
        break;
      }
      case 'text': {
        const inp = h('textarea', { id, class: 'input', rows: 3 });
        inp.addEventListener('change', () => commit(inp.value));
        sync = () => { inp.value = String(get() ?? ''); };
        control = inp;
        break;
      }
      case 'enum':
      case 'anim': {
        const opts = f.type === 'anim' ? Object.keys(this.engine.sprites.anims) : f.options;
        const sel = h('select', { id, class: 'input' }, opts.map((o) => h('option', { value: o, text: o })));
        sel.addEventListener('change', () => commit(sel.value));
        sync = () => { sel.value = String(get()); };
        control = sel;
        break;
      }
      case 'color': {
        const inp = h('input', { id, type: 'color', class: 'color' });
        inp.addEventListener('input', () => commit(inp.value));
        sync = () => { inp.value = String(get()); };
        control = inp;
        break;
      }
      case 'vec3': {
        const inputs = [0, 1, 2].map((i) => {
          const inp = h('input', { type: 'number', class: 'input', step: f.step ?? 0.1, 'aria-label': `${label} ${'xyz'[i]}` });
          inp.addEventListener('input', () => {
            if (inp.value === '' || !Number.isFinite(Number(inp.value))) return;
            const a = Array.from(get());
            a[i] = Number(inp.value);
            commit(a);
          });
          return inp;
        });
        inputs[0].id = id;
        sync = () => { const a = get(); inputs.forEach((inp, i) => { inp.value = fmt(a[i]); }); };
        control = h('div', { class: 'vec3' }, inputs);
        break;
      }
      default: {
        const inp = h('input', { id, type: 'text', class: 'input' });
        inp.addEventListener('change', () => commit(inp.value));
        sync = () => { inp.value = String(get() ?? ''); };
        control = inp;
      }
    }
    row.append(lab, control);
    this._bindings.push({ el: control, sync });
    sync();
    return row;
  }

  _syncBindings() {
    const active = document.activeElement;
    for (const b of this._bindings) {
      if (active && b.el.contains(active)) continue;
      try { b.sync(); } catch { /* binding orphelin (entité supprimée) : ignoré jusqu'au prochain rendu */ }
    }
  }

  _renderInspector() {
    this._dirty.inspector = false;
    this._bindings = [];
    const p = this.panels.inspector;
    const e = this.engine;
    const ent = e.selection && e.byId.has(e.selection.id) ? e.selection : null;
    const frag = document.createDocumentFragment();

    if (!ent) {
      const sec = h('div', { class: 'section' }, h('h3', { text: 'Environnement' }));
      for (const [k, f] of Object.entries(ENV_SCHEMA)) {
        sec.append(this._field(k, f, () => e.envSettings[k], (v) => e.applyEnv({ [k]: v })));
      }
      frag.append(sec, h('p', { class: 'hint', text: 'Sélectionnez une entité (clic dans la vue ou la hiérarchie) pour l’éditer.' }));
      p.replaceChildren(frag);
      return;
    }

    const changed = (structural = false) => e.notifyChanged(ent, { structural });
    const ident = h('div', { class: 'section' }, h('h3', {}, `${ent.kind === 'block' ? '■ Bloc' : '◆ Acteur'} #${ent.id}`));
    ident.append(
      this._field('Nom', { type: 'string' }, () => ent.name, (v) => { ent.name = v || ent.name; changed(); }),
      this._field('Tags', { type: 'string' }, () => Array.from(ent.tags).join(', '), (v) => {
        ent.tags = new Set(v.split(',').map((s) => s.trim()).filter(Boolean));
        changed();
      }),
      this._field('Visible', { type: 'bool' }, () => ent.visible, (v) => { ent.visible = v; if (ent.kind === 'block') e.blocksDirty = true; changed(); }),
      this._field('Position', { type: 'vec3', step: 0.25 }, () => ent.position, (v) => {
        ent.position.set(v);
        if (ent.body) { ent.body.prev.set(v); ent.body.velocity.fill(0); }
        changed();
      }),
    );
    frag.append(ident);

    if (ent.kind === 'block') {
      const sec = h('div', { class: 'section' }, h('h3', { text: 'Bloc' }));
      sec.append(this._field('Taille', { type: 'vec3', step: 0.25 }, () => ent.size, (v) => {
        ent.size.set(v.map((x) => Math.max(0.05, x)));
        changed();
      }));
      ['Tuile dessus', 'Tuile côté', 'Tuile dessous'].forEach((label, i) => {
        sec.append(this._field(label, { type: 'enum', options: TILE_NAMES }, () => TILE_NAMES[ent.tiles[i]] ?? TILE_NAMES[0], (v) => {
          ent.tiles[i] = TILES[v];
          changed();
        }));
      });
      sec.append(
        this._field('Teinte', { type: 'color' }, () => ent.tint, (v) => { ent.tint = v; changed(); }),
        this._field('Solide', { type: 'bool' }, () => ent.solid, (v) => { ent.solid = v; changed(); }),
      );
      frag.append(sec);
    } else {
      const s = ent.sprite;
      const sec = h('div', { class: 'section' }, h('h3', { text: 'Sprite' }));
      sec.append(
        this._field('Animation', { type: 'anim' }, () => s.anim, (v) => { s.anim = v; s.time = 0; changed(); }),
        this._field('Largeur', { type: 'number', min: 0.05, max: 20, step: 0.05 }, () => s.size[0], (v) => { s.size[0] = v; changed(); }),
        this._field('Hauteur', { type: 'number', min: 0.05, max: 20, step: 0.05 }, () => s.size[1], (v) => { s.size[1] = v; changed(); }),
        this._field('Teinte', { type: 'color' }, () => s.tint, (v) => { s.tint = v; changed(); }),
        this._field('Miroir X', { type: 'bool' }, () => s.flipX, (v) => { s.flipX = v; changed(); }),
        this._field('Ombre', { type: 'bool' }, () => s.shadow, (v) => { s.shadow = v; changed(); }),
        this._field('Vitesse anim', { type: 'number', min: 0, max: 8, step: 0.05 }, () => s.speed, (v) => { s.speed = v; changed(); }),
      );
      frag.append(sec);

      const phys = h('div', { class: 'section' }, h('h3', { text: 'Physique' }));
      phys.append(this._field('Corps', { type: 'bool' }, () => !!ent.bodyDesc, (v) => {
        ent.bodyDesc = v ? { dynamic: true, radius: 0.3, height: Math.min(0.95, s.size[1] * 0.85), gravityScale: 1 } : null;
        changed(true);
      }));
      if (ent.bodyDesc) {
        const b = ent.bodyDesc;
        phys.append(
          this._field('Dynamique', { type: 'bool' }, () => b.dynamic, (v) => { b.dynamic = v; changed(); }),
          this._field('Rayon', { type: 'number', min: 0.05, max: 5, step: 0.05 }, () => b.radius, (v) => { b.radius = v; changed(); }),
          this._field('Hauteur', { type: 'number', min: 0.1, max: 10, step: 0.05 }, () => b.height, (v) => { b.height = v; changed(); }),
          this._field('Gravité ×', { type: 'number', min: -4, max: 4, step: 0.1 }, () => b.gravityScale, (v) => { b.gravityScale = v; changed(); }),
        );
      }
      frag.append(phys);
    }

    // Composants (briques de plugins)
    const comps = h('div', { class: 'section' }, h('h3', { text: 'Briques' }));
    ent.components.forEach((c, idx) => {
      const node = e.registry.getNode(c.type);
      const box = h('fieldset', { class: `component${node ? '' : ' missing'}` });
      const head = h('legend', { class: 'component-head' },
        h('span', { text: c.type }),
        h('span', { class: 'origin', text: node ? node.pluginId : 'plugin absent' }));
      const tools = h('div', { class: 'btn-row tight' },
        h('label', { class: 'chk' },
          h('input', { type: 'checkbox', checked: c.enabled, on: { change: (ev) => { c.enabled = ev.target.checked; changed(true); } } }),
          ' actif'),
        h('button', { class: 'btn small', title: 'Monter', disabled: idx === 0, on: { click: () => { ent.components.splice(idx - 1, 0, ent.components.splice(idx, 1)[0]); changed(true); } } }, '↑'),
        h('button', { class: 'btn small danger', title: 'Retirer', on: { click: () => { ent.components.splice(idx, 1); changed(true); } } }, '✕'));
      box.append(head, tools);
      if (node) {
        for (const [k, f] of Object.entries(node.def.schema || {})) {
          box.append(this._field(k, f, () => c.props[k], (v) => { c.props[k] = v; changed(); }));
        }
      } else {
        box.append(h('p', { class: 'hint', text: 'Type introuvable : propriétés conservées telles quelles.' }));
      }
      comps.append(box);
    });
    const types = e.registry.getNodeTypes();
    const sel = h('select', { class: 'input' }, types.map((t) => h('option', { value: t.type, text: `${t.type} (${t.pluginId})` })));
    comps.append(h('div', { class: 'btn-row' }, sel, h('button', {
      class: 'btn', on: {
        click: () => {
          if (!sel.value) return;
          ent.components.push({ type: sel.value, props: e.registry.normalizeNodeProps(sel.value, {}), enabled: true });
          changed(true);
        },
      },
    }, '+ Ajouter')));
    frag.append(comps);
    p.replaceChildren(frag);
  }

  /* ================================================================ PIXEL */
  _buildPixelPanel() {
    const p = this.panels.pixel;
    const S = this.px;
    this.pxCanvas = h('canvas', { class: 'px-canvas', width: 320, height: 320, 'aria-label': 'Cellule 16×16' });
    this.pxAtlasCanvas = h('canvas', { class: 'px-atlas', width: 256, height: 256, 'aria-label': 'Atlas' });
    this.pxInfo = h('span', { class: 'px-info' });
    this.pxColor = h('input', { type: 'color', value: S.color, class: 'color', on: { input: (ev) => { S.color = ev.target.value; this._pxSwatches(); } } });
    this.pxSwatchesEl = h('div', { class: 'swatches' });
    const toolBtn = (tool, label, title) => h('button', {
      class: 'btn tool', dataset: { tool }, title, on: { click: () => { S.tool = tool; this._pxTools(); } },
    }, label);
    this.pxToolRow = h('div', { class: 'btn-row tools' },
      toolBtn('pencil', '✎ Crayon', 'Crayon'),
      toolBtn('eraser', '⌫ Gomme', 'Transparence'),
      toolBtn('fill', '▧ Remplir', 'Remplissage 4-connexe'),
      toolBtn('picker', '◎ Pipette', 'Prélever une couleur'));
    const mirror = h('label', { class: 'chk' },
      h('input', { type: 'checkbox', on: { change: (ev) => { S.mirror = ev.target.checked; } } }), ' Miroir X');
    const atlasSel = h('select', {
      class: 'input', on: {
        change: (ev) => { S.atlasKey = ev.target.value; S.cell = 0; S.undo = []; S.redo = []; this._pxLoad(); },
      },
    }, h('option', { value: 'sprites', text: 'Sprites (8×8 cellules)' }), h('option', { value: 'tiles', text: 'Tuiles de blocs (4×4)' }));

    p.append(
      h('div', { class: 'section' },
        h('h3', { text: 'Atlas' }),
        atlasSel,
        this.pxAtlasCanvas,
        this.pxInfo),
      h('div', { class: 'section' },
        h('h3', { text: 'Cellule' }),
        this.pxCanvas,
        this.pxToolRow,
        h('div', { class: 'btn-row' }, this.pxColor, mirror),
        this.pxSwatchesEl,
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn', title: 'Ctrl+Z', on: { click: () => this._pxUndo() } }, '↶ Annuler'),
          h('button', { class: 'btn', title: 'Ctrl+Y', on: { click: () => this._pxRedo() } }, '↷ Rétablir'),
          h('button', { class: 'btn', on: { click: () => this._pxClear() } }, 'Vider'),
          h('button', { class: 'btn', on: { click: () => this._pxExport() } }, 'PNG')),
      ),
    );

    this.pxAtlasCanvas.addEventListener('pointerdown', (ev) => {
      const atlas = this._pxAtlas();
      const r = this.pxAtlasCanvas.getBoundingClientRect();
      const cx = Math.floor(((ev.clientX - r.left) / r.width) * atlas.cols);
      const cy = Math.floor(((ev.clientY - r.top) / r.height) * atlas.rows);
      S.cell = Math.max(0, Math.min(atlas.cellCount - 1, cy * atlas.cols + cx));
      this._pxLoad();
    });

    const toPixel = (ev) => {
      const r = this.pxCanvas.getBoundingClientRect();
      return [Math.floor(((ev.clientX - r.left) / r.width) * CELL), Math.floor(((ev.clientY - r.top) / r.height) * CELL)];
    };
    this.pxCanvas.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      this.pxCanvas.setPointerCapture(ev.pointerId);
      const [x, y] = toPixel(ev);
      if (S.tool === 'picker') { this._pxPick(x, y); return; }
      this._pxPushUndo();
      S.painting = true;
      S.last = [x, y];
      this._pxApply(x, y, ev.button === 2);
      this._pxCommit();
    });
    this.pxCanvas.addEventListener('pointermove', (ev) => {
      if (!S.painting || S.tool === 'fill') return;
      const [x, y] = toPixel(ev);
      const [lx, ly] = S.last;
      if (x === lx && y === ly) return;
      // Bresenham entre deux échantillons : trait continu même en mouvement rapide.
      let x0 = lx, y0 = ly;
      const dx = Math.abs(x - x0), dy = -Math.abs(y - y0);
      const sx = x0 < x ? 1 : -1, sy = y0 < y ? 1 : -1;
      let err = dx + dy;
      for (let guard = 0; guard < 64; guard++) {
        this._pxApply(x0, y0, (ev.buttons & 2) !== 0);
        if (x0 === x && y0 === y) break;
        const e2 = 2 * err;
        if (e2 >= dy) { err += dy; x0 += sx; }
        if (e2 <= dx) { err += dx; y0 += sy; }
      }
      S.last = [x, y];
      this._pxCommit();
    });
    const end = () => { S.painting = false; S.last = null; };
    this.pxCanvas.addEventListener('pointerup', end);
    this.pxCanvas.addEventListener('pointercancel', end);
    this.pxCanvas.addEventListener('contextmenu', (ev) => ev.preventDefault());

    this._pxTools();
    this._pxSwatches();
    this._pxLoad();
  }

  _pxAtlas() { return this.px.atlasKey === 'tiles' ? this.engine.tiles : this.engine.sprites; }

  _pxLoad() {
    const S = this.px;
    S.data = this._pxAtlas().readCell(S.cell);
    const anims = Object.entries(this.engine.sprites.anims).filter(([, a]) => a.frames.includes(S.cell)).map(([n]) => n);
    const tileName = TILE_NAMES[S.cell];
    this.pxInfo.textContent = S.atlasKey === 'tiles'
      ? `cellule ${S.cell} · ${tileName ?? '—'}`
      : `cellule ${S.cell}${anims.length ? ' · ' + anims.join(', ') : ' · libre'}`;
    this._pxRedrawAll();
  }

  _pxTools() {
    this.pxToolRow.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === this.px.tool));
  }

  _pxSwatches() {
    const S = this.px;
    this.pxSwatchesEl.replaceChildren(...PALETTE.map((c) => h('button', {
      class: `swatch${c === S.color ? ' active' : ''}`, title: c, style: { background: c },
      on: { click: () => { S.color = c; this.pxColor.value = c; if (S.tool === 'eraser' || S.tool === 'picker') S.tool = 'pencil'; this._pxTools(); this._pxSwatches(); } },
    })));
  }

  _pxApply(x, y, erase) {
    const S = this.px;
    if (x < 0 || y < 0 || x >= CELL || y >= CELL) return;
    if (S.tool === 'fill') { this._pxFill(x, y, erase ? [0, 0, 0, 0] : hexToRGBA(S.color)); return; }
    const rgba = S.tool === 'eraser' || erase ? [0, 0, 0, 0] : hexToRGBA(S.color);
    const put = (px) => { S.data.set(rgba, (y * CELL + px) * 4); };
    put(x);
    if (S.mirror) put(CELL - 1 - x);
  }

  _pxFill(x, y, rgba) {
    const d = this.px.data;
    const i0 = (y * CELL + x) * 4;
    const target = [d[i0], d[i0 + 1], d[i0 + 2], d[i0 + 3]];
    if (target.every((v, i) => v === rgba[i])) return;
    const same = (i) => d[i] === target[0] && d[i + 1] === target[1] && d[i + 2] === target[2] && d[i + 3] === target[3];
    const stack = [[x, y]];
    while (stack.length) {
      const [cx, cy] = stack.pop();
      if (cx < 0 || cy < 0 || cx >= CELL || cy >= CELL) continue;
      const i = (cy * CELL + cx) * 4;
      if (!same(i)) continue;
      d.set(rgba, i);
      stack.push([cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]);
    }
  }

  _pxPick(x, y) {
    const S = this.px;
    const i = (y * CELL + x) * 4;
    if (S.data[i + 3] === 0) return;
    S.color = rgbaToHex(S.data[i], S.data[i + 1], S.data[i + 2]);
    this.pxColor.value = S.color;
    S.tool = 'pencil';
    this._pxTools();
    this._pxSwatches();
  }

  _pxPushUndo() {
    const S = this.px;
    S.undo.push({ atlasKey: S.atlasKey, cell: S.cell, data: S.data.slice() });
    if (S.undo.length > 64) S.undo.shift();
    S.redo.length = 0;
  }
  _pxRestore(from, to) {
    const S = this.px;
    const snap = from.pop();
    if (!snap) return;
    S.atlasKey = snap.atlasKey;
    S.cell = snap.cell;
    const atlas = this._pxAtlas();
    to.push({ atlasKey: snap.atlasKey, cell: snap.cell, data: atlas.readCell(snap.cell) });
    S.data = snap.data;
    this._pxCommit();
    this._pxLoad();
  }
  _pxUndo() { this._pxRestore(this.px.undo, this.px.redo); }
  _pxRedo() { this._pxRestore(this.px.redo, this.px.undo); }
  _pxClear() { this._pxPushUndo(); this.px.data.fill(0); this._pxCommit(); }

  /** Écrit la cellule dans l'atlas (buffer + canvas + texSubImage2D) et redessine. */
  _pxCommit() {
    this._pxAtlas().writeCell(this.px.cell, this.px.data, this.engine.renderer);
    this._pxRedrawAll();
  }

  _pxRedrawAll() {
    if (!this.px.data) return;
    // Cellule agrandie avec damier de transparence et grille.
    const c = this.pxCanvas.getContext('2d');
    const z = this.pxCanvas.width / CELL;
    const d = this.px.data;
    for (let y = 0; y < CELL; y++) {
      for (let x = 0; x < CELL; x++) {
        const i = (y * CELL + x) * 4;
        if (d[i + 3] === 0) c.fillStyle = (x + y) % 2 ? '#15151c' : '#1d1d27';
        else c.fillStyle = `rgb(${d[i]},${d[i + 1]},${d[i + 2]})`;
        c.fillRect(x * z, y * z, z, z);
      }
    }
    c.strokeStyle = 'rgba(200,168,75,0.18)';
    c.lineWidth = 1;
    c.beginPath();
    for (let i = 1; i < CELL; i++) {
      c.moveTo(i * z + 0.5, 0); c.lineTo(i * z + 0.5, CELL * z);
      c.moveTo(0, i * z + 0.5); c.lineTo(CELL * z, i * z + 0.5);
    }
    c.stroke();
    if (this.px.mirror) {
      c.strokeStyle = 'rgba(200,168,75,0.6)';
      c.beginPath(); c.moveTo(CELL * z / 2 + 0.5, 0); c.lineTo(CELL * z / 2 + 0.5, CELL * z); c.stroke();
    }

    // Atlas complet avec cellule courante.
    const atlas = this._pxAtlas();
    const a = this.pxAtlasCanvas.getContext('2d');
    a.imageSmoothingEnabled = false;
    a.fillStyle = '#111117';
    a.fillRect(0, 0, 256, 256);
    a.drawImage(atlas.canvas, 0, 0, 256, 256);
    const cw = 256 / atlas.cols, ch = 256 / atlas.rows;
    a.strokeStyle = 'rgba(200,168,75,0.15)';
    a.beginPath();
    for (let i = 1; i < atlas.cols; i++) { a.moveTo(i * cw + 0.5, 0); a.lineTo(i * cw + 0.5, 256); }
    for (let i = 1; i < atlas.rows; i++) { a.moveTo(0, i * ch + 0.5); a.lineTo(256, i * ch + 0.5); }
    a.stroke();
    const [cx, cy] = [this.px.cell % atlas.cols, Math.floor(this.px.cell / atlas.cols)];
    a.strokeStyle = '#c8a84b';
    a.lineWidth = 2;
    a.strokeRect(cx * cw + 1, cy * ch + 1, cw - 2, ch - 2);
    a.lineWidth = 1;
  }

  _pxExport() {
    const atlas = this._pxAtlas();
    atlas.canvas.toBlob((blob) => { if (blob) download(`atlas-${this.px.atlasKey}.png`, blob); }, 'image/png');
  }

  /* ================================================================ PLUGINS */
  _buildPluginsPanel() {
    const p = this.panels.plugins;
    this.pluginListEl = h('div', { class: 'plugin-list' });
    const urlInput = h('input', { class: 'input', type: 'text', placeholder: './plugins/mon-plugin.js' });
    const loadUrl = async () => {
      const raw = urlInput.value.trim();
      if (!raw) return;
      try {
        const url = new URL(raw, document.baseURI).href;
        await this.engine.registry.loadFromURL(url);
      } catch (err) { this.engine.log(`⚠ chargement : ${err.message}`); }
    };

    const ai = this.ai;
    const endpoint = h('input', { class: 'input', type: 'text', value: ai.endpoint, on: { change: (ev) => { ai.endpoint = ev.target.value.replace(/\/+$/, ''); } } });
    const model = h('input', { class: 'input', type: 'text', value: ai.model, on: { change: (ev) => { ai.model = ev.target.value.trim(); } } });
    this.aiPrompt = h('textarea', {
      class: 'input', rows: 4,
      placeholder: 'Ex : une brique "Hopper" qui fait sauter l’entité toutes les N secondes et émet le signal "hopper:land" à l’atterrissage.',
    });
    this.aiStatus = h('div', { class: 'ai-status', text: 'prêt' });
    this.aiOut = h('pre', { class: 'ai-out' });
    this.aiGo = h('button', { class: 'btn primary', on: { click: () => this._aiGenerate() } }, 'Générer');
    this.aiStop = h('button', { class: 'btn', disabled: true, on: { click: () => { if (this._aiAbort) this._aiAbort.abort(); } } }, 'Annuler');
    const health = h('button', {
      class: 'btn', on: {
        click: async () => {
          this.aiStatus.textContent = 'test de connexion…';
          const r = await ai.checkHealth();
          this.aiStatus.textContent = r.ok
            ? `Ollama OK · ${r.models.length} modèle(s) · ${r.hasModel ? `« ${ai.model} » présent` : `« ${ai.model} » absent : ollama pull ${ai.model}`}`
            : `✗ ${r.error}`;
        },
      },
    }, 'Tester');

    p.append(
      h('div', { class: 'section' }, h('h3', { text: 'Plugins chargés' }), this.pluginListEl),
      h('div', { class: 'section' },
        h('h3', { text: 'Charger un module' }),
        h('div', { class: 'btn-row' }, urlInput, h('button', { class: 'btn', on: { click: loadUrl } }, 'Charger'))),
      h('div', { class: 'section' },
        h('h3', { text: 'AIPluginBuilder · Ollama local' }),
        h('div', { class: 'field' }, h('label', { class: 'field-label', text: 'Endpoint' }), endpoint),
        h('div', { class: 'field' }, h('label', { class: 'field-label', text: 'Modèle' }), model),
        this.aiPrompt,
        h('div', { class: 'btn-row' }, this.aiGo, this.aiStop, health),
        this.aiStatus,
        this.aiOut,
        h('p', { class: 'hint', text: 'Pipeline : analyse statique → dry-run isolé en Worker (timeout dur) → chargement Blob URL. Le code généré est persisté localement et rechargé au démarrage.' })),
    );
  }

  async _aiGenerate() {
    if (this.ai.busy) return;
    const prompt = this.aiPrompt.value;
    this._aiAbort = new AbortController();
    this.aiGo.disabled = true;
    this.aiStop.disabled = false;
    this.aiOut.textContent = '';
    let pendingText = '';
    let scheduled = false;
    const flush = () => { scheduled = false; this.aiOut.textContent += pendingText; pendingText = ''; this.aiOut.scrollTop = this.aiOut.scrollHeight; };
    try {
      const { record, attempts } = await this.ai.generate(prompt, {
        signal: this._aiAbort.signal,
        onStatus: (s) => {
          this.aiStatus.textContent = s;
          if (s.startsWith('tentative') && s.includes('génération')) { pendingText += `\n——— ${s}\n`; }
        },
        onToken: (t) => {
          pendingText += t;
          if (!scheduled) { scheduled = true; requestAnimationFrame(flush); }
        },
      });
      this.engine.log(`IA : « ${record.def.id} » prêt (${attempts} tentative(s)) — types : ${(record.def.nodes || []).map((n) => n.type).join(', ')}`);
    } catch (err) {
      this.aiStatus.textContent = `✗ ${err.message}`;
      this.engine.log(`⚠ IA : ${err.message}`);
    } finally {
      if (pendingText) flush();
      this.aiGo.disabled = false;
      this.aiStop.disabled = true;
      this._aiAbort = null;
    }
  }

  _renderPlugins() {
    this._dirty.plugins = false;
    const reg = this.engine.registry;
    const frag = document.createDocumentFragment();
    for (const [id, rec] of reg.plugins) {
      const def = rec.def;
      const act = async (fn) => { try { await fn(); } catch (err) { this.engine.log(`⚠ ${id} : ${err.message}`); } this._dirty.plugins = true; };
      const card = h('details', { class: `plugin-card origin-${rec.origin}${rec.enabled ? '' : ' disabled'}`, open: rec.origin !== 'core' });
      card.append(h('summary', {},
        h('span', { class: 'pname', text: def.name || id }),
        h('span', { class: 'pid', text: `${id}${def.version ? ' v' + def.version : ''}` }),
        h('span', { class: 'badge small', text: rec.origin })));
      const types = (def.nodes || []).map((n) => n.type);
      if (types.length) card.append(h('div', { class: 'ptypes' }, types.map((t) => h('code', { text: t }))));
      const row = h('div', { class: 'btn-row tight' });
      if (rec.url || rec.source) row.append(h('button', { class: 'btn small', on: { click: () => act(() => reg.reload(id)) } }, '♻ Recharger'));
      if (rec.url) {
        const watching = reg.isWatched(id);
        row.append(h('button', {
          class: `btn small${watching ? ' active' : ''}`, title: 'Re-fetch 1 s + hash FNV-1a → rechargement automatique',
          on: { click: () => act(() => (watching ? reg.unwatch(id) : reg.watch(id))) },
        }, watching ? '◉ Surveillé' : '○ Surveiller'));
      }
      if (def.setup && rec.origin !== 'core') {
        row.append(h('button', { class: 'btn small', on: { click: () => act(() => reg.setEnabled(id, !rec.enabled)) } }, rec.enabled ? 'Désactiver' : 'Activer'));
      }
      if (rec.origin === 'generated' && rec.source) {
        row.append(h('button', {
          class: 'btn small', on: { click: () => download(`${id}.js`, new Blob([rec.source], { type: 'text/javascript' })) },
        }, '⇩ Source'));
      }
      if (rec.origin !== 'core') {
        row.append(h('button', { class: 'btn small danger', on: { click: () => act(() => reg.unregister(id)) } }, 'Décharger'));
      }
      if (row.childElementCount) card.append(row);
      if (def.settings) {
        const box = h('div', { class: 'psettings' });
        for (const [k, f] of Object.entries(def.settings)) {
          box.append(this._field(k, f, () => (reg.plugins.get(id) || rec).settings[k], (v) => reg.setSettings(id, { [k]: v })));
        }
        card.append(box);
      }
      if (rec.errors.length) {
        card.append(h('ul', { class: 'perrors' }, rec.errors.slice(-3).map((m) => h('li', { text: m }))));
      }
      frag.append(card);
    }
    this.pluginListEl.replaceChildren(frag);
  }

  /* ================================================================ VIEWPORT */
  _bindViewport() {
    const e = this.engine;
    const canvas = e.canvas;
    const DRAG_THRESHOLD = 4;
    let orbit = null;
    let pan = null;
    let press = null;
    // Tactile : 1 doigt = sélection / déplacement (Edit) ou orbite (Play) ; 2 doigts = orbite + pincement (zoom) ;
    // 3 doigts = translation. Un geste multi-doigts verrouille l'interaction jusqu'au relâchement de tous les doigts.
    const touches = new Map();
    let gesture = null;
    let lastTap = null;
    const touchFrame = () => {
      let cx = 0, cy = 0;
      for (const t of touches.values()) { cx += t.x; cy += t.y; }
      cx /= touches.size; cy /= touches.size;
      let d = 0;
      for (const t of touches.values()) d += Math.hypot(t.x - cx, t.y - cy);
      return { cx, cy, d: d / touches.size, n: touches.size };
    };

    canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());
    canvas.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      e.camera.zoom(ev.deltaY * (ev.deltaMode === 1 ? 16 : 1));
    }, { passive: false });

    canvas.addEventListener('pointerdown', (ev) => {
      canvas.focus({ preventScroll: true });
      canvas.setPointerCapture(ev.pointerId);
      if (ev.pointerType === 'touch') {
        touches.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
        if (touches.size >= 2) {
          endInteraction(ev, false); // annule la sélection / le glisser du premier doigt
          gesture = touchFrame();
          return;
        }
        if (gesture) return;
        if (e.mode !== 'edit') { orbit = { x: ev.clientX, y: ev.clientY }; return; }
        // Double-tap = cadrer (équivalent du double-clic, non émis de façon fiable par iOS).
        const now = performance.now();
        if (lastTap && now - lastTap.t < 320 && Math.hypot(ev.clientX - lastTap.x, ev.clientY - lastTap.y) < 24) {
          lastTap = null;
          const hit = e.pick(ev.clientX, ev.clientY);
          if (hit) { e.select(hit); this._focusSelection(); }
          return;
        }
        lastTap = { t: now, x: ev.clientX, y: ev.clientY };
      }
      if (ev.button === 2) { orbit = { x: ev.clientX, y: ev.clientY }; return; }
      if (ev.button === 1) { ev.preventDefault(); pan = { x: ev.clientX, y: ev.clientY }; return; }
      if (ev.button !== 0 || e.mode !== 'edit') return;
      if (this.viewportTool) {
        this._toolPointer = true;
        try { this.viewportTool.down(ev); } catch (err) { e.log(`⚠ outil : ${err.message}`); }
        return;
      }
      const hit = e.pick(ev.clientX, ev.clientY);
      press = { x: ev.clientX, y: ev.clientY, hit, wasSelected: hit && hit === e.selection, touch: ev.pointerType === 'touch' };
      // Tactile : sélection au relâchement (un 2e doigt peut encore transformer l'appui en geste de caméra).
      if (!press.wasSelected && !press.touch) e.select(hit);
    });

    canvas.addEventListener('pointermove', (ev) => {
      if (ev.pointerType === 'touch' && touches.has(ev.pointerId)) {
        const t = touches.get(ev.pointerId);
        t.x = ev.clientX; t.y = ev.clientY;
        if (gesture && touches.size >= 2) {
          const g = touchFrame();
          const dx = g.cx - gesture.cx, dy = g.cy - gesture.cy;
          if (g.n === gesture.n) {
            if (g.n === 2) {
              e.camera.orbit(dx, dy);
              if (gesture.d > 4 && g.d > 4) e.camera.zoom(Math.log(gesture.d / g.d) / 0.0012);
            } else {
              const k = e.camera.distance * 0.0025;
              e.camera.pan(-dx * k, dy * k);
            }
          }
          gesture = g;
          return;
        }
        if (gesture) return;
      }
      if (orbit) {
        e.camera.orbit(ev.clientX - orbit.x, ev.clientY - orbit.y);
        orbit.x = ev.clientX; orbit.y = ev.clientY;
        return;
      }
      if (pan) {
        const k = e.camera.distance * 0.0025;
        e.camera.pan(-(ev.clientX - pan.x) * k, (ev.clientY - pan.y) * k);
        pan.x = ev.clientX; pan.y = ev.clientY;
        return;
      }
      if (this._toolPointer && this.viewportTool) {
        try { this.viewportTool.move(ev); } catch (err) { e.log(`⚠ outil : ${err.message}`); }
        return;
      }
      if (this.viewportTool && this.viewportTool.hover && e.mode === 'edit') this.viewportTool.hover(ev);
      if (press && press.wasSelected && !this._drag) {
        if (Math.hypot(ev.clientX - press.x, ev.clientY - press.y) >= DRAG_THRESHOLD) this._beginDrag(press);
      }
      if (this._drag) this._updateDrag(ev);
    });

    // Termine l'interaction mono-pointeur en cours (outil, glisser, orbite, pan). Appelée aussi quand un 2e doigt arrive.
    const endInteraction = (ev, releaseCapture) => {
      if (releaseCapture && canvas.hasPointerCapture(ev.pointerId)) canvas.releasePointerCapture(ev.pointerId);
      if (this._toolPointer) {
        this._toolPointer = false;
        if (this.viewportTool && this.viewportTool.up) {
          try { this.viewportTool.up(ev); } catch (err) { e.log(`⚠ outil : ${err.message}`); }
        }
      }
      if (this._drag) {
        const ent = this._drag.entity;
        this._drag = null;
        e.notifyChanged(ent);
      }
      orbit = null; pan = null; press = null;
    };
    const release = (ev) => {
      if (ev.pointerType === 'touch') {
        touches.delete(ev.pointerId);
        if (!gesture && ev.type === 'pointerup' && press && press.touch && !press.wasSelected && !this._drag
          && Math.hypot(ev.clientX - press.x, ev.clientY - press.y) < DRAG_THRESHOLD * 3) e.select(press.hit);
        if (gesture) {
          if (canvas.hasPointerCapture(ev.pointerId)) canvas.releasePointerCapture(ev.pointerId);
          if (touches.size >= 2) gesture = touchFrame();
          else if (touches.size === 0) gesture = null;
          return; // 1 doigt restant après un geste : ignoré jusqu'au relâchement complet
        }
      }
      endInteraction(ev, true);
    };
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', release);

    canvas.addEventListener('dblclick', (ev) => {
      if (e.mode !== 'edit') return;
      const hit = e.pick(ev.clientX, ev.clientY);
      if (hit) { e.select(hit); this._focusSelection(); }
    });
  }

  /** Glisser-déposer sur le plan horizontal passant par la base de l'entité. */
  _beginDrag(press) {
    const e = this.engine;
    const ent = press.hit;
    const planeY = ent.kind === 'block' ? ent.position[1] - ent.size[1] / 2 : ent.position[1];
    if (!e.screenRay(press.x, press.y)) return;
    const t = e.math.ray.intersectPlaneY(e._ro, e._rd, planeY);
    if (t < 0) return;
    const hx = e._ro[0] + e._rd[0] * t, hz = e._ro[2] + e._rd[2] * t;
    this._drag = { entity: ent, planeY, dx: ent.position[0] - hx, dz: ent.position[2] - hz };
  }

  _updateDrag(ev) {
    const e = this.engine;
    const d = this._drag;
    if (!e.screenRay(ev.clientX, ev.clientY)) return;
    const t = e.math.ray.intersectPlaneY(e._ro, e._rd, d.planeY);
    if (t < 0) return;
    const ent = d.entity;
    const step = ev.altKey ? 0 : ent.kind === 'block' ? 0.5 : 0.25;
    let x = e._ro[0] + e._rd[0] * t + d.dx;
    let z = e._ro[2] + e._rd[2] * t + d.dz;
    if (step > 0) {
      // Blocs : on aligne les bords (pas le centre) sur la grille.
      const ox = ent.kind === 'block' ? (ent.size[0] / 2) % step : 0;
      const oz = ent.kind === 'block' ? (ent.size[2] / 2) % step : 0;
      x = e.math.snap(x - ox, step) + ox;
      z = e.math.snap(z - oz, step) + oz;
    }
    ent.position[0] = x;
    ent.position[2] = z;
    if (ent.body) ent.body.prev.set(ent.position);
    if (ent.kind === 'block') { e.blocksDirty = true; e.notifyChanged(ent); }
  }

  /* ================================================================ CLAVIER */
  _bindKeyboard() {
    window.addEventListener('keydown', (ev) => {
      const t = ev.target;
      const typing = t && (t.tagName === 'INPUT' && !['checkbox', 'range', 'color', 'button'].includes(t.type) || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
      if (typing) return;
      const ctrl = ev.ctrlKey || ev.metaKey;
      if (ctrl && ev.code === 'KeyS') { ev.preventDefault(); this._exportScene(); return; }
      if (this.activeTab === 'pixel' && ctrl && ev.code === 'KeyZ') { ev.preventDefault(); this._pxUndo(); return; }
      if (this.activeTab === 'pixel' && ctrl && ev.code === 'KeyY') { ev.preventDefault(); this._pxRedo(); return; }
      if (this.engine.mode !== 'edit') return;
      if (ev.code === 'Delete' || ev.code === 'Backspace') { ev.preventDefault(); this._deleteSelection(); }
      else if (ctrl && ev.code === 'KeyD') { ev.preventDefault(); this._duplicateSelection(); }
      else if (ev.code === 'Escape') { if (this.viewportTool) this.setViewportTool(null); else this.engine.select(null); }
    });
  }
}
