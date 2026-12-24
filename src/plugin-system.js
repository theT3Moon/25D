// plugin-system.js — Registre de plugins, briques composables (Nodes), bus de Signaux, hot-reload.
//
// Contrat d'un plugin (module ES, `export default`) :
// {
//   id: 'mon-plugin', name: 'Mon plugin', version: '1.0.0',
//   nodes?: [{ type: 'Patrol', label?, schema: { prop: { type, default, ... } },
//              create(entity, props, ctx) => ({ start?(), update?(dt), onPropsChanged?(props), destroy?(),
//                                                saveState?() → JSON, loadState?(état) [avant start, partie reprise] }) }],
//   settings?: { prop: { type, default, ... } },          // réglages globaux (onglet Plugins)
//   setup?(ctx, settings) => void,                        // plugins éditeur / services
//   onSettingsChange?(settings, ctx) => void,
//   teardown?(ctx) => void,
// }
// Types de schéma : number | int | bool | string | text | enum | color | vec3 | anim

/* ======================================================================== */
/* Bus de signaux                                                           */
/* ======================================================================== */
export class SignalBus {
  constructor() {
    this._map = new Map();      // nom → Set<listener>
    this._depth = 0;
    this.maxDepth = 32;         // garde-fou contre les cascades récursives
    this.onError = (name, err) => console.error(`[signal ${name}]`, err);
  }
  /**
   * Abonnement. `name` peut finir par ':*' (préfixe) ou valoir '*'.
   * @returns {() => void} désabonnement
   */
  on(name, fn, owner = null) {
    let set = this._map.get(name);
    if (!set) { set = new Set(); this._map.set(name, set); }
    const l = { fn, owner, once: false };
    set.add(l);
    return () => set.delete(l);
  }
  once(name, fn, owner = null) {
    const off = this.on(name, (p, n) => { off(); fn(p, n); }, owner);
    return off;
  }
  /** Supprime tous les abonnements d'un propriétaire (plugin déchargé, entité détruite). */
  offOwner(owner) {
    for (const set of this._map.values()) for (const l of set) if (l.owner === owner) set.delete(l);
  }
  emit(name, payload) {
    if (this._depth >= this.maxDepth) {
      this.onError(name, new Error('profondeur de signaux max atteinte (boucle ?)'));
      return;
    }
    this._depth++;
    try {
      this._dispatch(this._map.get(name), name, payload);
      const c = name.indexOf(':');
      if (c > 0) this._dispatch(this._map.get(name.slice(0, c) + ':*'), name, payload);
      this._dispatch(this._map.get('*'), name, payload);
    } finally {
      this._depth--;
    }
  }
  _dispatch(set, name, payload) {
    if (!set || set.size === 0) return;
    for (const l of Array.from(set)) {
      try { l.fn(payload, name); } catch (err) { this.onError(name, err); }
    }
  }
  clear() { this._map.clear(); }
}

/* ======================================================================== */
/* Schémas de propriétés                                                    */
/* ======================================================================== */
const SCHEMA_TYPES = new Set(['number', 'int', 'bool', 'string', 'text', 'enum', 'color', 'vec3', 'anim']);

export function validateSchema(schema, where) {
  if (schema == null) return;
  if (typeof schema !== 'object') throw new TypeError(`${where}: schema doit être un objet`);
  for (const [k, f] of Object.entries(schema)) {
    if (!f || typeof f !== 'object') throw new TypeError(`${where}.${k}: champ invalide`);
    if (!SCHEMA_TYPES.has(f.type)) throw new TypeError(`${where}.${k}: type inconnu « ${f.type} »`);
    if (f.type === 'enum' && (!Array.isArray(f.options) || f.options.length === 0)) {
      throw new TypeError(`${where}.${k}: enum sans options`);
    }
  }
}

function defaultFor(f) {
  if (f.default !== undefined) return f.type === 'vec3' ? Array.from(f.default) : f.default;
  switch (f.type) {
    case 'number': case 'int': return f.min ?? 0;
    case 'bool': return false;
    case 'enum': return f.options[0];
    case 'color': return '#ffffff';
    case 'vec3': return [0, 0, 0];
    default: return '';
  }
}

/** Coerce une valeur selon son champ de schéma (bornes, types). Ne lève jamais. */
export function coerce(f, v) {
  switch (f.type) {
    case 'number': {
      let n = Number(v);
      if (!Number.isFinite(n)) n = defaultFor(f);
      if (f.min !== undefined) n = Math.max(f.min, n);
      if (f.max !== undefined) n = Math.min(f.max, n);
      return n;
    }
    case 'int': {
      let n = Math.round(Number(v));
      if (!Number.isFinite(n)) n = defaultFor(f);
      if (f.min !== undefined) n = Math.max(f.min, n);
      if (f.max !== undefined) n = Math.min(f.max, n);
      return n;
    }
    case 'bool': return v === true || v === 'true' || v === 1;
    case 'enum': return f.options.includes(v) ? v : defaultFor(f);
    case 'color': return /^#[0-9a-f]{6}$/i.test(String(v)) ? String(v).toLowerCase() : defaultFor(f);
    case 'vec3': {
      const a = Array.isArray(v) || ArrayBuffer.isView(v) ? v : defaultFor(f);
      return [0, 1, 2].map((i) => (Number.isFinite(Number(a[i])) ? Number(a[i]) : 0));
    }
    default: return v == null ? defaultFor(f) : String(v);
  }
}

export function normalizeProps(schema, props = {}) {
  const out = {};
  if (!schema) return out;
  for (const [k, f] of Object.entries(schema)) out[k] = coerce(f, props[k] === undefined ? defaultFor(f) : props[k]);
  return out;
}

/* ======================================================================== */
/* Analyse statique (défense en profondeur pour le code non fiable)         */
/* ======================================================================== */
const FORBIDDEN = [
  [/\bimport\s*\(/, 'import() dynamique interdit'],
  [/^\s*import\s[\s\S]*?from\s/m, 'import statique interdit (le plugin reçoit tout via ctx)'],
  [/\bfetch\s*\(/, 'fetch() interdit'],
  [/XMLHttpRequest|WebSocket|EventSource|RTCPeerConnection/, 'accès réseau interdit'],
  [/\beval\s*\(/, 'eval() interdit'],
  [/\bnew\s+Function\b|\bFunction\s*\(/, 'Function() interdit'],
  [/localStorage|sessionStorage|indexedDB|document\.cookie/, 'stockage navigateur interdit'],
  [/navigator\.sendBeacon|window\.open|\blocation\s*=[^=]|\blocation\.(href|assign|replace)\b/, 'navigation / exfiltration interdite'],
  [/\bwhile\s*\(\s*(true|1)\s*\)|\bfor\s*\(\s*;\s*;\s*\)/, 'boucle infinie explicite'],
  [/\bimportScripts\b|\bWorker\s*\(/, 'workers interdits'],
];

export function staticAnalyze(code) {
  const errors = [];
  if (typeof code !== 'string' || code.length === 0) errors.push('source vide');
  else {
    if (code.length > 64 * 1024) errors.push('source > 64 Kio');
    if (!/export\s+default\b/.test(code)) errors.push('« export default { ... } » manquant');
    for (const [re, msg] of FORBIDDEN) if (re.test(code)) errors.push(msg);
  }
  return { ok: errors.length === 0, errors };
}

export function validateDefinition(def) {
  if (!def || typeof def !== 'object') throw new TypeError('export default doit être un objet plugin');
  if (typeof def.id !== 'string' || !/^[a-z0-9][a-z0-9._-]{1,63}$/i.test(def.id)) {
    throw new TypeError(`id invalide « ${def.id} » (alphanumérique, . _ -)`);
  }
  if (def.nodes !== undefined) {
    if (!Array.isArray(def.nodes)) throw new TypeError('nodes doit être un tableau');
    for (const n of def.nodes) {
      if (!n || typeof n.type !== 'string' || !/^[A-Za-z][A-Za-z0-9_]{0,47}$/.test(n.type)) {
        throw new TypeError(`node.type invalide « ${n && n.type} »`);
      }
      if (typeof n.create !== 'function') throw new TypeError(`${n.type}.create doit être une fonction`);
      validateSchema(n.schema, `${n.type}.schema`);
    }
  }
  validateSchema(def.settings, `${def.id}.settings`);
  for (const k of ['setup', 'teardown', 'onSettingsChange']) {
    if (def[k] !== undefined && typeof def[k] !== 'function') throw new TypeError(`${k} doit être une fonction`);
  }
  if (!def.nodes && !def.setup) throw new TypeError('un plugin doit déclarer des nodes et/ou setup()');
}

/* ======================================================================== */
/* Instance de node (isolation des fautes)                                  */
/* ======================================================================== */
export class NodeInstance {
  constructor(registry, type, pluginId, entity, props, impl) {
    this.registry = registry;
    this.type = type;
    this.pluginId = pluginId;
    this.entity = entity;
    this.props = props;
    this.impl = impl || {};
    this.faulted = false;
    this.started = false;
  }
  _guard(phase, fn) {
    if (this.faulted) return;
    try { fn(); } catch (err) {
      this.faulted = true;
      this.registry.reportError(this.pluginId, `${this.type}.${phase} (${this.entity.name})`, err);
    }
  }
  start() {
    if (this.started) return;
    this.started = true;
    if (this.impl.start) this._guard('start', () => this.impl.start());
  }
  update(dt) { if (this.impl.update) this._guard('update', () => this.impl.update(dt)); }
  /** État d'exécution à sauvegarder avec la partie (JSON pur) ; undefined si le composant n'en expose pas. */
  saveState() {
    if (this.faulted || !this.impl.saveState) return undefined;
    try {
      const st = this.impl.saveState();
      return st === undefined ? undefined : JSON.parse(JSON.stringify(st));
    } catch (err) {
      this.registry.reportError(this.pluginId, `${this.type}.saveState (${this.entity.name})`, err);
      return undefined;
    }
  }
  /** Restaure l'état sauvegardé ; appelé par le moteur avant start(). */
  loadState(state) { if (this.impl.loadState) this._guard('loadState', () => this.impl.loadState(state)); }
  propsChanged(props) {
    this.props = props;
    if (this.impl.onPropsChanged) this._guard('onPropsChanged', () => this.impl.onPropsChanged(props));
  }
  destroy() {
    if (this.impl.destroy) {
      try { this.impl.destroy(); } catch (err) { this.registry.reportError(this.pluginId, `${this.type}.destroy`, err); }
    }
    this.registry.engine.signals.offOwner(this);
    this.impl = {};
  }
}

/* ======================================================================== */
/* Registre                                                                 */
/* ======================================================================== */
const PERSIST_KEY = 'm25d.plugins.generated.v1';

export class PluginRegistry {
  /** @param {import('./engine.js').Engine} engine */
  constructor(engine) {
    this.engine = engine;
    this.plugins = new Map();   // id → record
    this.nodes = new Map();     // type → { def, pluginId }
    this._gen = 0;
    this._watchers = new Map();
  }

  get signals() { return this.engine.signals; }

  /** Contexte injecté dans setup() et dans create() des nodes. */
  makeContext(record, entity = null) {
    const e = this.engine;
    return {
      engine: e, renderer: e.renderer, signals: e.signals, input: e.input, camera: e.camera,
      physics: e.physics, math: e.math, registry: this, overlay: e.overlay, entity,
      settings: record ? record.settings : {},
      log: (...a) => e.log(`[${record ? record.def.id : 'core'}] ${a.join(' ')}`),
      owner: record,
      /** Abonnement nettoyé automatiquement au teardown / reload du plugin. */
      on: (name, fn) => e.signals.on(name, fn, record),
    };
  }

  reportError(pluginId, where, err) {
    const msg = `${where}: ${err && err.message ? err.message : err}`;
    console.error(`[plugin ${pluginId}]`, err);
    const rec = this.plugins.get(pluginId);
    if (rec) rec.errors.push(msg);
    this.signals.emit('plugin:error', { pluginId, where, message: msg });
  }

  /**
   * Enregistre (ou remplace à chaud) une définition.
   * @param {object} def
   * @param {{origin?:'core'|'file'|'generated', url?:string, source?:string}} meta
   */
  register(def, meta = {}) {
    validateDefinition(def);
    const prev = this.plugins.get(def.id);
    if (prev && prev.origin === 'core' && meta.origin !== 'core') {
      throw new Error(`« ${def.id} » est un plugin noyau : remplacement refusé`);
    }
    // Conflits de types de node avec un AUTRE plugin
    for (const n of def.nodes || []) {
      const owner = this.nodes.get(n.type);
      if (owner && owner.pluginId !== def.id) {
        throw new Error(`type de node « ${n.type} » déjà fourni par « ${owner.pluginId} »`);
      }
    }
    const settings = normalizeProps(def.settings, prev ? prev.settings : {});
    if (prev) this._teardown(prev);

    const record = {
      def, settings, enabled: true, origin: meta.origin || 'file', url: meta.url || null,
      source: meta.source || null, generation: ++this._gen, errors: [], ctx: null,
    };
    record.ctx = this.makeContext(record);
    this.plugins.set(def.id, record);
    for (const n of def.nodes || []) this.nodes.set(n.type, { def: n, pluginId: def.id });

    if (def.setup) {
      try { def.setup(record.ctx, record.settings); } catch (err) {
        this.reportError(def.id, 'setup', err);
        record.enabled = false;
      }
    }
    const types = (def.nodes || []).map((n) => n.type);
    const removed = prev ? (prev.def.nodes || []).map((n) => n.type).filter((t) => !types.includes(t)) : [];
    this.signals.emit('registry:changed', { pluginId: def.id, types, removed, reloaded: !!prev });
    this.engine.log(`${prev ? '♻ rechargé' : '+ chargé'} : ${def.id}${def.version ? ' v' + def.version : ''}`);
    return record;
  }

  _teardown(record) {
    if (record.def.teardown && record.enabled) {
      try { record.def.teardown(record.ctx); } catch (err) { this.reportError(record.def.id, 'teardown', err); }
    }
    this.signals.offOwner(record);
    for (const n of record.def.nodes || []) {
      const cur = this.nodes.get(n.type);
      if (cur && cur.pluginId === record.def.id) this.nodes.delete(n.type);
    }
  }

  unregister(id) {
    const rec = this.plugins.get(id);
    if (!rec) return;
    if (rec.origin === 'core') throw new Error('plugin noyau non déchargeable');
    this.unwatch(id);
    this._teardown(rec);
    this.plugins.delete(id);
    if (rec.origin === 'generated') this._persistRemove(id);
    this.signals.emit('registry:changed', {
      pluginId: id, types: [], removed: (rec.def.nodes || []).map((n) => n.type), reloaded: false,
    });
    this.engine.log(`− déchargé : ${id}`);
  }

  setEnabled(id, enabled) {
    const rec = this.plugins.get(id);
    if (!rec || rec.enabled === enabled || !rec.def.setup) return;
    if (enabled) {
      try { rec.def.setup(rec.ctx, rec.settings); rec.enabled = true; } catch (err) { this.reportError(id, 'setup', err); }
    } else {
      if (rec.def.teardown) {
        try { rec.def.teardown(rec.ctx); } catch (err) { this.reportError(id, 'teardown', err); }
      }
      this.signals.offOwner(rec);
      rec.enabled = false;
    }
    this.signals.emit('registry:changed', { pluginId: id, types: [], removed: [], reloaded: false });
  }

  setSettings(id, patch) {
    const rec = this.plugins.get(id);
    if (!rec || !rec.def.settings) return;
    rec.settings = normalizeProps(rec.def.settings, { ...rec.settings, ...patch });
    rec.ctx.settings = rec.settings;
    if (rec.def.onSettingsChange && rec.enabled) {
      try { rec.def.onSettingsChange(rec.settings, rec.ctx); } catch (err) { this.reportError(id, 'onSettingsChange', err); }
    }
  }

  // -------------------------------------------------------------- Chargement
  async loadFromURL(url) {
    const bust = `${url}${url.includes('?') ? '&' : '?'}hot=${Date.now()}-${++this._gen}`;
    const mod = await import(bust);
    const def = mod.default;
    return this.register(def, { origin: 'file', url });
  }

  /**
   * Charge un module depuis une chaîne source via Blob URL (plugins générés).
   * L'URL est révoquée dès l'évaluation terminée.
   */
  async loadFromSource(code, { persist = true, origin = 'generated' } = {}) {
    const report = staticAnalyze(code);
    if (!report.ok) throw new Error(`analyse statique : ${report.errors.join(' ; ')}`);
    const def = await this.evaluateSource(code);
    const rec = this.register(def, { origin, source: code });
    if (persist && origin === 'generated') this._persistSave(def.id, code);
    return rec;
  }

  async evaluateSource(code) {
    const blob = new Blob([code], { type: 'text/javascript' });
    const url = URL.createObjectURL(blob);
    try {
      const mod = await import(url);
      return mod.default;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async reload(id) {
    const rec = this.plugins.get(id);
    if (!rec) throw new Error(`plugin inconnu : ${id}`);
    if (rec.url) return this.loadFromURL(rec.url);
    if (rec.source) return this.loadFromSource(rec.source, { persist: false, origin: rec.origin });
    throw new Error(`« ${id} » n'a pas de source rechargeable`);
  }

  /** Hot-reload par surveillance : re-fetch périodique + hash FNV-1a du texte. */
  watch(id, intervalMs = 1000) {
    const rec = this.plugins.get(id);
    if (!rec || !rec.url || this._watchers.has(id)) return false;
    const hashOf = this.engine.math.fnv1a;
    let last = null;
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        const res = await fetch(rec.url, { cache: 'no-store' });
        const text = await res.text();
        const h = hashOf(text);
        if (last !== null && h !== last) await this.loadFromURL(rec.url);
        last = h;
      } catch (err) {
        this.reportError(id, 'watch', err);
        this.unwatch(id);
      } finally {
        busy = false;
      }
    };
    tick();
    this._watchers.set(id, setInterval(tick, intervalMs));
    return true;
  }
  unwatch(id) {
    const h = this._watchers.get(id);
    if (h) { clearInterval(h); this._watchers.delete(id); }
  }
  isWatched(id) { return this._watchers.has(id); }

  // -------------------------------------------------------------- Nodes
  getNodeTypes() {
    return Array.from(this.nodes.entries()).map(([type, { def, pluginId }]) => ({
      type, pluginId, label: def.label || type, schema: def.schema || {},
    })).sort((a, b) => a.type.localeCompare(b.type));
  }
  getNode(type) { return this.nodes.get(type) || null; }
  normalizeNodeProps(type, props) {
    const n = this.nodes.get(type);
    return n ? normalizeProps(n.def.schema, props) : { ...props };
  }

  /** Instancie la brique `type` pour une entité ; retourne null si le type est indisponible. */
  instantiate(type, entity, props) {
    const n = this.nodes.get(type);
    if (!n) return null;
    const rec = this.plugins.get(n.pluginId);
    const normalized = normalizeProps(n.def.schema, props);
    const inst = new NodeInstance(this, type, n.pluginId, entity, normalized, null);
    const ctx = this.makeContext(rec, entity);
    ctx.owner = inst;                       // les abonnements faits via ctx.on sont nettoyés au destroy
    ctx.on = (name, fn) => this.signals.on(name, fn, inst);
    try {
      inst.impl = n.def.create(entity, normalized, ctx) || {};
    } catch (err) {
      inst.faulted = true;
      this.reportError(n.pluginId, `${type}.create (${entity.name})`, err);
    }
    return inst;
  }

  // -------------------------------------------------------------- Persistance des plugins générés
  _persistRead() {
    try { return JSON.parse(globalThis.localStorage?.getItem(PERSIST_KEY) || '{}'); } catch { return {}; }
  }
  _persistSave(id, code) {
    try {
      const all = this._persistRead();
      all[id] = { code, savedAt: Date.now() };
      globalThis.localStorage?.setItem(PERSIST_KEY, JSON.stringify(all));
    } catch (err) { this.engine.log(`persistance impossible : ${err.message}`); }
  }
  _persistRemove(id) {
    try {
      const all = this._persistRead();
      delete all[id];
      globalThis.localStorage?.setItem(PERSIST_KEY, JSON.stringify(all));
    } catch { /* stockage indisponible : rien à nettoyer */ }
  }
  async restorePersisted() {
    const all = this._persistRead();
    for (const [id, { code }] of Object.entries(all)) {
      try { await this.loadFromSource(code, { persist: false }); } catch (err) {
        this.engine.log(`plugin généré « ${id} » ignoré : ${err.message}`);
      }
    }
  }
}
