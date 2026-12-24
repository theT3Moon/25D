// plugins/dialogue.js — Brique InteractableDialogue (touche E) + bulles rétro pilotées par Signaux.
//
// Séparation stricte logique / présentation :
//   - le node émet : dialogue:hint, dialogue:say, dialogue:skip, dialogue:close (+ player:lock/unlock)
//   - la couche UI (setup) écoute ces signaux et gère le DOM (machine à écrire, positionnement)
// N'importe quel autre plugin peut donc réagir aux dialogues ou fournir sa propre UI.

const CSS = `
.m25d-dlg-layer { position:absolute; inset:0; pointer-events:none; overflow:hidden; font-family:"IBM Plex Mono","Consolas",monospace; }
.m25d-bubble { position:absolute; transform:translate(-50%,-100%); max-width:280px; min-width:120px;
  background:#0a0a0e; color:#e8e2cc; border:2px solid #c8a84b; box-shadow:4px 4px 0 #000;
  padding:6px 9px 8px; font-size:12px; line-height:1.45; image-rendering:pixelated; }
.m25d-bubble::after { content:""; position:absolute; left:50%; bottom:-8px; margin-left:-6px;
  border:6px solid transparent; border-top-color:#c8a84b; border-bottom:0; }
.m25d-bubble .who { display:block; color:#c8a84b; font-size:10px; letter-spacing:.12em; text-transform:uppercase; margin-bottom:2px; }
.m25d-bubble .more { position:absolute; right:6px; bottom:2px; color:#c8a84b; font-size:9px; animation:m25d-blink 0.8s steps(2) infinite; }
.m25d-bubble.hint { padding:2px 6px; min-width:0; font-size:11px; color:#c8a84b; }
@keyframes m25d-blink { 50% { opacity:0; } }
`;

let state = null; // état de la couche UI (une seule instance par chargement de module)

function keyLabel(code) {
  return code.startsWith('Key') ? code.slice(3) : code;
}

export default {
  id: 'dialogue',
  name: 'Dialogues rétro',
  version: '1.2.0',
  settings: {
    typeSpeed: { type: 'number', default: 42, min: 5, max: 400, step: 1, label: 'Caractères / s' },
    offsetY: { type: 'number', default: 0.25, min: 0, max: 3, step: 0.05, label: 'Décalage vertical (monde)' },
  },

  setup(ctx, settings) {
    const doc = ctx.overlay.ownerDocument;
    const layer = doc.createElement('div');
    layer.className = 'm25d-dlg-layer';
    ctx.overlay.appendChild(layer);
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
    state = { layer, sheet, doc, settings, bubbles: new Map(), anchor: new Float32Array(3) };

    const ensure = (entity, kind) => {
      let b = state.bubbles.get(entity.id);
      if (b && b.kind !== kind) { b.el.remove(); state.bubbles.delete(entity.id); b = null; }
      if (!b) {
        const el = doc.createElement('div');
        el.className = `m25d-bubble${kind === 'hint' ? ' hint' : ''}`;
        layer.appendChild(el);
        b = { el, kind, entity, full: '', shown: 0, acc: 0, whoEl: null, textEl: null, moreEl: null };
        if (kind === 'say') {
          b.whoEl = doc.createElement('span'); b.whoEl.className = 'who';
          b.textEl = doc.createElement('span');
          b.moreEl = doc.createElement('span'); b.moreEl.className = 'more';
          el.append(b.whoEl, b.textEl, b.moreEl);
        }
        state.bubbles.set(entity.id, b);
      }
      return b;
    };
    const drop = (entity) => {
      const b = state.bubbles.get(entity.id);
      if (b) { b.el.remove(); state.bubbles.delete(entity.id); }
    };

    ctx.on('dialogue:hint', ({ entity, show, key }) => {
      const cur = state.bubbles.get(entity.id);
      if (!show) { if (cur && cur.kind === 'hint') drop(entity); return; }
      if (cur && cur.kind === 'say') return;
      const b = ensure(entity, 'hint');
      b.el.textContent = `[${keyLabel(key)}] Parler`;
    });
    ctx.on('dialogue:say', ({ entity, speaker, text, index, total, key }) => {
      const b = ensure(entity, 'say');
      b.full = text;
      b.shown = 0;
      b.acc = 0;
      b.whoEl.textContent = speaker;
      b.textEl.textContent = '';
      b.moreEl.textContent = index < total - 1 ? `▼ ${keyLabel(key)}` : `■ ${keyLabel(key)}`;
      b.moreEl.style.visibility = 'hidden';
    });
    ctx.on('dialogue:skip', (payload) => {
      const b = state.bubbles.get(payload.entity.id);
      if (b && b.kind === 'say' && b.shown < b.full.length) {
        b.shown = b.full.length;
        b.textEl.textContent = b.full;
        b.moreEl.style.visibility = 'visible';
        payload.handled = true; // émission synchrone : le node lit ce drapeau
      }
    });
    ctx.on('dialogue:close', ({ entity }) => drop(entity));
    ctx.on('engine:mode', () => {
      for (const b of state.bubbles.values()) b.el.remove();
      state.bubbles.clear();
    });
    ctx.on('scene:changed', ({ removed }) => { if (removed) drop(removed); });
    ctx.on('engine:postrender', ({ dt }) => {
      const engine = ctx.engine;
      for (const b of state.bubbles.values()) {
        const e = b.entity;
        if (b.kind === 'say' && b.shown < b.full.length) {
          b.acc += dt * state.settings.typeSpeed;
          const n = Math.min(b.full.length, Math.floor(b.acc));
          if (n !== b.shown) { b.shown = n; b.textEl.textContent = b.full.slice(0, n); }
          if (b.shown >= b.full.length) b.moreEl.style.visibility = 'visible';
        }
        const p = e.renderPosition;
        const h = e.sprite ? e.sprite.size[1] : 1;
        state.anchor[0] = p[0]; state.anchor[1] = p[1] + h + state.settings.offsetY; state.anchor[2] = p[2];
        const s = engine.worldToScreen(state.anchor);
        b.el.style.display = s.visible ? '' : 'none';
        b.el.style.left = `${Math.round(s.x)}px`;
        b.el.style.top = `${Math.round(s.y)}px`;
      }
    });
  },

  onSettingsChange(settings) {
    if (state) state.settings = settings;
  },

  teardown() {
    if (!state) return;
    for (const b of state.bubbles.values()) b.el.remove();
    state.layer.remove();
    state.doc.adoptedStyleSheets = state.doc.adoptedStyleSheets.filter((s) => s !== state.sheet);
    state = null;
  },

  nodes: [
    {
      type: 'InteractableDialogue',
      label: 'Dialogue interactif',
      schema: {
        speaker: { type: 'string', default: 'PNJ' },
        lines: { type: 'text', default: 'Bonjour !|Belle journée, non ?' },
        radius: { type: 'number', default: 1.8, min: 0.3, max: 10, step: 0.1 },
        key: { type: 'string', default: 'KeyE' },
        lockPlayer: { type: 'bool', default: true },
        facePlayer: { type: 'bool', default: true },
        repeatable: { type: 'bool', default: true },
      },
      create(entity, props, ctx) {
        const { signals, input, engine } = ctx;
        let lines = [];
        const parse = () => {
          lines = String(props.lines).split('|').map((s) => s.trim()).filter(Boolean);
        };
        parse();
        let inRange = false;
        let open = false;
        let index = -1;
        let finished = false;

        const hint = (show) => signals.emit('dialogue:hint', { entity, show, key: props.key });
        const say = () => signals.emit('dialogue:say', {
          entity, speaker: props.speaker, text: lines[index], index, total: lines.length, key: props.key,
        });
        const close = (showHint) => {
          if (!open) return;
          open = false;
          index = -1;
          finished = true;
          signals.emit('dialogue:close', { entity });
          if (props.lockPlayer) signals.emit('player:unlock', { source: entity });
          if (showHint && inRange && props.repeatable) hint(true);
        };
        const advance = () => {
          if (lines.length === 0) return;
          if (!open) {
            if (finished && !props.repeatable) return;
            open = true;
            index = 0;
            hint(false);
            if (props.lockPlayer) signals.emit('player:lock', { source: entity });
            say();
            return;
          }
          const skip = { entity, handled: false };
          signals.emit('dialogue:skip', skip);
          if (skip.handled) return;
          index++;
          if (index >= lines.length) close(true);
          else say();
        };

        return {
          // Seul « dialogue terminé » compte pour une partie reprise (un PNJ non répétable reste muet).
          saveState() { return { finished }; },
          loadState(st) { finished = !!st.finished; },
          onPropsChanged(p) { props = p; parse(); },
          update() {
            const player = engine.findByTag('player');
            if (!player) return;
            const dx = player.position[0] - entity.position[0];
            const dz = player.position[2] - entity.position[2];
            const dy = player.position[1] - entity.position[1];
            const near = dx * dx + dz * dz <= props.radius * props.radius && Math.abs(dy) < 1.5;
            if (near !== inRange) {
              inRange = near;
              if (!open && (props.repeatable || !finished)) hint(near);
              if (!near) close(false);
            }
            if (near && input.wasPressed(props.key)) {
              input.consume(props.key); // priorité sur la rotation caméra (E)
              advance();
            }
            if (open && props.facePlayer && entity.sprite) {
              const r = ctx.camera.rightXZ;
              entity.sprite.flipX = dx * r[0] + dz * r[2] < 0;
            }
          },
          destroy() {
            if (open) close(false);
            if (inRange) hint(false);
          },
        };
      },
    },
  ],
};
