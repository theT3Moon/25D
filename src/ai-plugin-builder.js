// ai-plugin-builder.js — Génération de plugins via Ollama local (qwen2.5-coder:3b).
//
// Pipeline zéro-confiance :
//   prompt → LLM (streaming NDJSON) → extraction du bloc ```js
//          → analyse statique (motifs interdits)
//          → dry-run dans un Web Worker module isolé (contexte simulé, timeout dur → terminate())
//          → chargement Blob URL dans le registre (fautes runtime isolées par NodeInstance)
//   En cas d'échec à n'importe quelle étape, l'erreur est renvoyée au modèle (boucle d'auto-réparation).
//
// Prérequis : `ollama pull qwen2.5-coder:3b` et OLLAMA_ORIGINS autorisant l'origine de la page
// (ex: OLLAMA_ORIGINS="http://localhost:8080" ollama serve).

import { staticAnalyze } from './plugin-system.js';

const SYSTEM_PROMPT = `You write plugins for a tiny WebGL2 2.5D game engine. Reply with ONE JavaScript ES module inside a single \`\`\`js fenced block, nothing else.

HARD RULES
- The only module syntax allowed is \`export default { ... }\`. No import statements: everything comes from \`ctx\`.
- Forbidden: fetch, XMLHttpRequest, WebSocket, eval, Function(), localStorage, document.cookie, while(true), for(;;).
- Plain modern JavaScript (ES2020). No TypeScript. No placeholder comments, the code must be complete.
- Plugin id must start with "ai-" and be kebab-case. Node "type" must be PascalCase and unique.

PLUGIN SHAPE
export default {
  id: 'ai-example', name: 'Readable name', version: '1.0.0',
  nodes: [{
    type: 'ExampleNode',
    label: 'Short label',
    schema: {
      // field types: number | int | bool | string | enum | color | vec3 | anim
      speed: { type: 'number', default: 2, min: 0, max: 20, step: 0.1 },
      mode: { type: 'enum', default: 'a', options: ['a', 'b'] },
    },
    create(entity, props, ctx) {
      // Called when Play starts. Keep state in closure variables.
      return {
        start() {},
        update(dt) {},               // dt in seconds, every frame in Play mode
        onPropsChanged(p) { props = p; },
        destroy() {},
      };
    },
  }],
};

ENTITY (the actor the node is attached to)
- entity.position: Float32Array [x, y, z]; y is up; it is the FEET position. Mutate in place (entity.position[0] = ...).
- entity.sprite: { anim: string, size: [w, h], tint: '#rrggbb', flipX: boolean, time: number }
- entity.body: null, or a physics body { velocity: Float32Array[3], onGround: boolean }. If a body exists, set velocity instead of position.
- entity.id, entity.name, entity.hasTag(tag)
- Sprite animations: hero_idle, hero_walk, hero_jump, elder_idle, slime_bounce, tree, bush, coin_spin

CTX
- ctx.engine.findByTag('player') -> entity or null ; ctx.engine.removeEntity(e) ; ctx.engine.time (seconds since Play)
- ctx.input.isDown(code), ctx.input.wasPressed(code) with KeyboardEvent.code values ('KeyE', 'Space', 'ArrowUp'...)
- ctx.signals.emit(name, payload) ; ctx.on(name, fn) subscribes and is cleaned up automatically
- ctx.math.vec3: create(x,y,z), set, copy, add, sub, scale, length, distance, distanceXZ, normalize, lerp
- ctx.math.clamp(v, lo, hi), ctx.math.lerp(a, b, t), ctx.math.damp(a, b, lambda, dt), ctx.math.TAU
- ctx.camera.forwardXZ, ctx.camera.rightXZ: Float32Array unit vectors on the ground plane
- ctx.physics.raycast(origin, dir, maxDist) -> distance or null ; ctx.physics.groundBelow(x, y, z) -> ground y or null
- ctx.log(...messages)

COMPLETE EXAMPLE
\`\`\`js
export default {
  id: 'ai-follower',
  name: 'Follower',
  version: '1.0.0',
  nodes: [{
    type: 'Follower',
    label: 'Follow the player',
    schema: {
      distance: { type: 'number', default: 1.5, min: 0.5, max: 10, step: 0.1 },
      sharpness: { type: 'number', default: 4, min: 0.5, max: 20, step: 0.5 },
    },
    create(entity, props, ctx) {
      const { vec3, damp } = ctx.math;
      return {
        onPropsChanged(p) { props = p; },
        update(dt) {
          const player = ctx.engine.findByTag('player');
          if (!player) return;
          const d = vec3.distanceXZ(entity.position, player.position);
          if (d <= props.distance) return;
          const k = (d - props.distance) / d;
          const tx = entity.position[0] + (player.position[0] - entity.position[0]) * k;
          const tz = entity.position[2] + (player.position[2] - entity.position[2]) * k;
          entity.sprite.flipX = player.position[0] < entity.position[0];
          entity.position[0] = damp(entity.position[0], tx, props.sharpness, dt);
          entity.position[2] = damp(entity.position[2], tz, props.sharpness, dt);
        },
      };
    },
  }],
};
\`\`\``;

/**
 * Corps du Worker de dry-run. Sérialisé via toString() : doit rester autonome (aucune capture).
 */
function workerMain() {
  self.onmessage = async (ev) => {
    const { pluginURL, mathURL, frames } = ev.data;
    const report = { ok: false, id: null, types: [], error: null };
    try {
      const M = await import(mathURL);
      const mod = await import(pluginURL);
      const def = mod.default;
      if (!def || typeof def !== 'object') throw new Error('export default absent ou invalide');
      report.id = def.id;
      const noop = () => {};
      const signals = { on: () => noop, once: () => noop, off: noop, offOwner: noop, emit: noop };
      const input = {
        isDown: () => false, wasPressed: () => false, wasReleased: () => false,
        consume: noop, axis: () => 0, ctrl: false, shift: false,
      };
      let nextId = 100;
      const mkEntity = (name, tags) => ({
        id: nextId++, name, kind: 'actor', tags: new Set(tags), visible: true,
        position: new Float32Array([0, 0, 0]), renderPosition: new Float32Array(3),
        sprite: { anim: 'hero_idle', size: [1, 1], tint: '#ffffff', flipX: false, shadow: true, speed: 1, time: 0 },
        body: { velocity: new Float32Array(3), onGround: true, groundTime: 0, radius: 0.3, height: 0.9 },
        components: [],
        hasTag(t) { return this.tags.has(t); },
      });
      const player = mkEntity('player', ['player']);
      const engine = {
        mode: 'play', time: 0, entities: [player],
        findByTag: (t) => (t === 'player' ? player : null),
        findAllByTag: (t) => (t === 'player' ? [player] : []),
        findByName: () => null,
        removeEntity: noop, notifyChanged: noop, log: noop,
        createEntity: () => mkEntity('spawned', []),
        worldToScreen: () => ({ x: 0, y: 0, visible: false, scale: 1 }),
      };
      const camera = {
        forwardXZ: new Float32Array([0, 0, -1]), rightXZ: new Float32Array([1, 0, 0]),
        position: new Float32Array([0, 6, 10]), right: new Float32Array([1, 0, 0]),
      };
      const physics = { raycast: () => null, groundBelow: () => 0 };
      const baseCtx = {
        engine, signals, input, camera, physics, math: M, renderer: null, registry: null,
        overlay: null, log: noop, settings: {}, on: () => noop,
      };
      const defaultFor = (f) => {
        if (f.default !== undefined) return f.default;
        if (f.type === 'bool') return false;
        if (f.type === 'enum') return f.options[0];
        if (f.type === 'vec3') return [0, 0, 0];
        if (f.type === 'number' || f.type === 'int') return f.min ?? 0;
        return '';
      };
      for (const n of def.nodes || []) {
        report.types.push(n.type);
        const props = {};
        for (const [k, f] of Object.entries(n.schema || {})) props[k] = defaultFor(f);
        const ent = mkEntity('probe', []);
        player.position[0] = 3; player.position[2] = -2;
        const inst = n.create(ent, props, { ...baseCtx, entity: ent }) || {};
        if (inst.start) inst.start();
        for (let i = 0; i < frames; i++) {
          engine.time += 1 / 60;
          player.position[0] = 3 + Math.sin(i * 0.05);
          if (inst.update) inst.update(1 / 60);
        }
        for (const v of ent.position) {
          if (!Number.isFinite(v)) throw new Error(`${n.type}: position non finie (NaN/Infinity) après simulation`);
        }
        if (inst.destroy) inst.destroy();
      }
      report.ok = true;
    } catch (err) {
      report.error = err && err.stack ? String(err.stack).split('\n').slice(0, 3).join(' | ') : String(err);
    }
    self.postMessage(report);
  };
}

export class AIPluginBuilder {
  /**
   * @param {import('./plugin-system.js').PluginRegistry} registry
   */
  constructor(registry, opts = {}) {
    this.registry = registry;
    this.endpoint = opts.endpoint || 'http://localhost:11434';
    this.model = opts.model || 'qwen2.5-coder:3b';
    this.maxAttempts = opts.maxAttempts ?? 3;
    this.dryRunFrames = opts.dryRunFrames ?? 180;
    this.dryRunTimeoutMs = opts.dryRunTimeoutMs ?? 2500;
    this.requestTimeoutMs = opts.requestTimeoutMs ?? 180000;
    this.mathURL = new URL('./math.js', import.meta.url).href;
    this._busy = false;
  }

  get busy() { return this._busy; }

  async checkHealth() {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 4000);
    try {
      const res = await fetch(`${this.endpoint}/api/tags`, { signal: ctl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const names = (json.models || []).map((m) => m.name);
      const base = this.model.split(':')[0];
      const hasModel = names.some((n) => n === this.model || (n.startsWith(base) && this.model.endsWith(n.split(':')[1] || '')));
      return { ok: true, models: names, hasModel };
    } catch (err) {
      return {
        ok: false, models: [], hasModel: false,
        error: err.name === 'AbortError' ? 'délai dépassé' : `${err.message} (Ollama lancé ? OLLAMA_ORIGINS ?)`,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  /** Extrait le bloc de code le plus long ; tolère un bloc non fermé (réponse tronquée). */
  static extractCode(text) {
    const blocks = [];
    const re = /```(?:javascript|js|mjs)?[ \t]*\r?\n([\s\S]*?)```/gi;
    let m;
    while ((m = re.exec(text)) !== null) blocks.push(m[1]);
    if (blocks.length === 0) {
      const open = /```(?:javascript|js|mjs)?[ \t]*\r?\n([\s\S]*)$/i.exec(text);
      if (open) blocks.push(open[1]);
      else if (/export\s+default/.test(text)) blocks.push(text);
    }
    blocks.sort((a, b) => b.length - a.length);
    return (blocks[0] || '').trim();
  }

  async _chat(messages, { onToken, signal }) {
    const ctl = new AbortController();
    const relay = () => ctl.abort();
    if (signal) signal.addEventListener('abort', relay, { once: true });
    const timer = setTimeout(() => ctl.abort(), this.requestTimeoutMs);
    try {
      const res = await fetch(`${this.endpoint}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: this.model,
          messages,
          stream: true,
          options: { temperature: 0.2, top_p: 0.9, num_ctx: 8192, num_predict: 2048 },
        }),
        signal: ctl.signal,
      });
      if (!res.ok) throw new Error(`Ollama HTTP ${res.status} : ${(await res.text()).slice(0, 200)}`);
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let pending = '';
      let out = '';
      let finished = false;
      while (!finished) {
        const { value, done } = await reader.read();
        if (done) break;
        pending += dec.decode(value, { stream: true });
        let nl;
        while ((nl = pending.indexOf('\n')) >= 0) {
          const line = pending.slice(0, nl).trim();
          pending = pending.slice(nl + 1);
          if (!line) continue;
          const msg = JSON.parse(line);
          if (msg.error) throw new Error(`Ollama : ${msg.error}`);
          const tok = (msg.message && msg.message.content) || '';
          if (tok) { out += tok; if (onToken) onToken(tok); }
          if (msg.done) { finished = true; break; }
        }
      }
      return out;
    } catch (err) {
      if (err.name === 'AbortError') throw new Error(signal && signal.aborted ? 'génération annulée' : 'délai de génération dépassé');
      throw err;
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', relay);
    }
  }

  /** Dry-run isolé : Worker module + timeout dur (protège contre boucles infinies). */
  async dryRun(code) {
    const pluginURL = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    const workerURL = URL.createObjectURL(new Blob([`(${workerMain.toString()})();`], { type: 'text/javascript' }));
    let worker = null;
    try {
      worker = new Worker(workerURL, { type: 'module' });
      return await new Promise((resolve) => {
        const timer = setTimeout(() => {
          resolve({ ok: false, error: `dry-run > ${this.dryRunTimeoutMs} ms (boucle infinie ou calcul trop lourd)` });
        }, this.dryRunTimeoutMs);
        worker.onmessage = (e) => { clearTimeout(timer); resolve(e.data); };
        worker.onerror = (e) => {
          clearTimeout(timer);
          e.preventDefault();
          resolve({ ok: false, error: `erreur de chargement : ${e.message || 'syntaxe invalide'}` });
        };
        worker.postMessage({ pluginURL, mathURL: this.mathURL, frames: this.dryRunFrames });
      });
    } finally {
      if (worker) worker.terminate();
      URL.revokeObjectURL(pluginURL);
      URL.revokeObjectURL(workerURL);
    }
  }

  /** Vérifications de compatibilité avec le registre courant. */
  _registryConflicts(report) {
    const errors = [];
    if (typeof report.id !== 'string' || !report.id.startsWith('ai-')) errors.push(`id « ${report.id} » doit commencer par "ai-"`);
    const existing = this.registry.plugins.get(report.id);
    if (existing && existing.origin !== 'generated') errors.push(`id « ${report.id} » déjà utilisé par un plugin non généré`);
    for (const t of report.types || []) {
      const owner = this.registry.getNode(t);
      if (owner && owner.pluginId !== report.id) errors.push(`type « ${t} » déjà fourni par « ${owner.pluginId} »`);
    }
    if ((report.types || []).length === 0) errors.push('aucun node déclaré');
    return errors;
  }

  /**
   * @param {string} request description en langage naturel
   * @param {{onToken?:(t:string)=>void, onStatus?:(s:string)=>void, signal?:AbortSignal}} hooks
   * @returns {Promise<{record:object, code:string, attempts:number}>}
   */
  async generate(request, hooks = {}) {
    if (this._busy) throw new Error('une génération est déjà en cours');
    if (!request || !request.trim()) throw new Error('description vide');
    this._busy = true;
    const status = hooks.onStatus || (() => {});
    try {
      const existing = this.registry.getNodeTypes().map((n) => n.type).join(', ');
      const messages = [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: `Existing node types (do not reuse these names): ${existing}.\n\nCreate this plugin:\n${request.trim()}` },
      ];
      let lastErrors = [];
      for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
        status(`tentative ${attempt}/${this.maxAttempts} : génération…`);
        const text = await this._chat(messages, hooks);
        const code = AIPluginBuilder.extractCode(text);
        let errors = [];
        if (!code) errors.push('aucun bloc ```js trouvé dans la réponse');
        else {
          const sa = staticAnalyze(code);
          errors = sa.errors;
        }
        if (errors.length === 0) {
          status(`tentative ${attempt} : dry-run isolé (Worker)…`);
          const report = await this.dryRun(code);
          if (!report.ok) errors.push(`dry-run : ${report.error}`);
          else errors = this._registryConflicts(report);
        }
        if (errors.length === 0) {
          try {
            status(`tentative ${attempt} : chargement…`);
            const record = await this.registry.loadFromSource(code, { persist: true, origin: 'generated' });
            status(`✓ plugin « ${record.def.id} » chargé (${attempt} tentative${attempt > 1 ? 's' : ''})`);
            return { record, code, attempts: attempt };
          } catch (err) {
            errors.push(`chargement : ${err.message}`);
          }
        }
        lastErrors = errors;
        status(`✗ tentative ${attempt} : ${errors.join(' ; ')}`);
        messages.push(
          { role: 'assistant', content: text },
          {
            role: 'user',
            content: `The module failed validation:\n- ${errors.join('\n- ')}\nFix every problem and return the COMPLETE corrected module in one \`\`\`js block.`,
          },
        );
      }
      throw new Error(`échec après ${this.maxAttempts} tentatives : ${lastErrors.join(' ; ')}`);
    } finally {
      this._busy = false;
    }
  }
}
