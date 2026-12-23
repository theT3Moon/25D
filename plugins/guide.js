// plugins/guide.js — Tutoriel interactif piloté par signaux + lecteur de la notice (docs/NOTICE.md).
//
// Onglet « Guide » :
//   · Tutoriel : étapes validées automatiquement par les signaux du moteur (aucun polling).
//     Progression persistée (localStorage « m25d.guide.v1 »), carte d'aide dans le viewport.
//   · Notice : docs/NOTICE.md récupéré relativement à ce module, rendu par un mini-Markdown sûr
//     (construction DOM + textContent uniquement : aucun innerHTML, aucune URL javascript:).
// Signaux émis : guide:step { id, index }, guide:done {}.
// Service : 'guide' { steps, progress(), reset(), complete(id) }.

const STORE_KEY = 'm25d.guide.v1';
const NOTICE_URL = new URL('../docs/NOTICE.md', import.meta.url).href;

/** Étapes : signal déclencheur + prédicat sur la charge utile. Ordre = ordre pédagogique. */
export const STEPS = [
  { id: 'select', title: 'Sélectionner', signal: 'editor:select', test: (p) => !!(p && p.entity),
    text: 'En mode Edit, clique une entité dans la vue ou dans la hiérarchie (onglet Scène). L’Inspecteur affiche ses propriétés.' },
  { id: 'terrain', title: 'Sculpter le terrain', signal: 'terrain:edited', test: () => true,
    text: 'Onglet Terrain → choisis un pinceau (⛰ Montagne, ≋ Fleuve, ▲ Élever…) puis peins dans la vue. Échap rend la main à la sélection.' },
  { id: 'studio', title: 'Ouvrir le Studio', signal: 'editor:tab', test: (p) => p && p.tab === 'studio',
    text: 'Onglet Studio : cycles d’animation pixel art et archétypes (personnages, créatures, décors, briques).' },
  { id: 'place', title: 'Placer un archétype', signal: 'studio:placed', test: () => true,
    text: 'Dans le Studio, choisis un archétype (ex. « rocher ») puis « Placer » : il apparaît au centre de la caméra.' },
  { id: 'play', title: 'Lancer le jeu', signal: 'engine:mode', test: (p) => p && p.mode === 'play',
    text: 'F5 ou ▶ Play. ZQSD/WASD ou flèches pour marcher, Espace pour sauter. Stop restaure la scène.' },
  { id: 'talk', title: 'Parler à l’Ancien', signal: 'dialogue:close', test: () => true,
    text: 'Approche-toi du vieil homme et appuie sur E ; E fait défiler les répliques jusqu’à la fin.' },
  { id: 'wood', title: 'Récolter du bois', signal: 'rpg:harvest', test: (p) => p && p.item === 'bois',
    text: 'Face à un arbre, appuie plusieurs fois sur X. Chaque récolte donne de l’XP de bûcheronnage.' },
  { id: 'stone', title: 'Récolter de la pierre', signal: 'rpg:harvest', test: (p) => p && (p.item === 'pierre' || p.item === 'minerai'),
    text: 'Frappe un rocher (pierre) ou un filon (minerai) avec X.' },
  { id: 'axe', title: 'Fabriquer une hache', signal: 'craft:done', test: (p) => p && p.recipe && p.recipe.result && p.recipe.result.item === 'hache',
    text: 'C ouvre l’atelier ; la touche 1 fabrique « Hache » (bois×3 + pierre×1). Avec la hache, les arbres tombent deux fois plus vite et donnent +1 bois.' },
  { id: 'swim', title: 'Nager', signal: 'player:swim-start', test: () => true,
    text: 'Saute dans l’étang ou un fleuve. Espace près de la rive pour bondir hors de l’eau.' },
  { id: 'climb', title: 'Grimper', signal: 'player:climb-start', test: () => true,
    text: 'Pousse contre une paroi plus haute qu’une marche (falaise, lierre, mur) : tu grimpes automatiquement.' },
  { id: 'quake', title: 'Déclencher un séisme', signal: 'world:quake-start', test: () => true,
    text: 'En Play, onglet Monde → « Déclencher (Play) ». Les blocs fragiles, fabriqués ou volcaniques peuvent s’effondrer.' },
  { id: 'erupt', title: 'Réveiller le volcan', signal: 'volcano:erupt', test: () => true,
    text: 'Fin du dialogue de l’Ancien, zone à l’ouest ou onglet Monde → « Réveiller le volcan » : le volcan crache des briques minables (X).' },
];

let G = null;

const el = (doc, tag, props = {}, ...kids) => {
  const e = doc.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'style') e.style.cssText = v; // CSSOM : autorisé par la CSP (style-src 'self'), contrairement à l'attribut
    else if (k === 'on') for (const [n, f] of Object.entries(v)) e.addEventListener(n, f);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, String(v));
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) e.append(c);
  return e;
};

/* ======================================================================== */
/* Mini-Markdown sûr (pur, exporté pour les tests)                           */
/* ======================================================================== */

/** Identifiant d'ancre stable : minuscules, sans diacritiques, tirets. */
export function anchorId(text) {
  return 'n-' + String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 64);
}

/** Inline → liste de jetons { t:'text'|'code'|'b'|'i'|'a', v, href? }. Pas d'imbrication (suffisant pour la notice). */
export function parseInline(src) {
  const out = [];
  const re = /`([^`]+)`|\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  let m;
  while ((m = re.exec(src))) {
    if (m.index > last) out.push({ t: 'text', v: src.slice(last, m.index) });
    if (m[1] !== undefined) out.push({ t: 'code', v: m[1] });
    else if (m[2] !== undefined) out.push({ t: 'b', v: m[2] });
    else if (m[3] !== undefined) out.push({ t: 'i', v: m[3] });
    else out.push({ t: 'a', v: m[4], href: m[5] });
    last = re.lastIndex;
  }
  if (last < src.length) out.push({ t: 'text', v: src.slice(last) });
  return out;
}

/**
 * Bloc → AST : h{level,text}, p{text}, ul/ol{items}, code{lang,text}, quote{text}, table{head,rows}, hr.
 * @param {string} md
 */
export function parseMarkdown(md) {
  const lines = String(md).replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let i = 0;
  const isBlank = (s) => /^\s*$/.test(s);
  const isSpecial = (s) => /^(#{1,4}\s|```|>\s?|\s*[-*]\s+|\s*\d+[.)]\s+|\|.*\||-{3,}\s*$)/.test(s);
  while (i < lines.length) {
    const line = lines[i];
    if (isBlank(line)) { i++; continue; }
    let m;
    if ((m = /^```\s*([\w-]*)\s*$/.exec(line))) {
      const buf = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) buf.push(lines[i++]);
      i++; // clôture (ou fin de fichier)
      blocks.push({ type: 'code', lang: m[1], text: buf.join('\n') });
    } else if ((m = /^(#{1,4})\s+(.+?)\s*#*\s*$/.exec(line))) {
      blocks.push({ type: 'h', level: m[1].length, text: m[2] });
      i++;
    } else if (/^-{3,}\s*$/.test(line)) {
      blocks.push({ type: 'hr' });
      i++;
    } else if (/^>\s?/.test(line)) {
      const buf = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, ''));
      blocks.push({ type: 'quote', text: buf.join(' ') });
    } else if (/^\|.*\|\s*$/.test(line)) {
      const rows = [];
      while (i < lines.length && /^\|.*\|\s*$/.test(lines[i])) {
        const cells = lines[i].trim().slice(1, -1).split('|').map((c) => c.trim());
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells);
        i++;
      }
      blocks.push({ type: 'table', head: rows[0] || [], rows: rows.slice(1) });
    } else if (/^\s*[-*]\s+/.test(line) || /^\s*\d+[.)]\s+/.test(line)) {
      const ordered = /^\s*\d+[.)]\s+/.test(line);
      const itemRe = ordered ? /^\s*\d+[.)]\s+/ : /^\s*[-*]\s+/;
      const items = [];
      while (i < lines.length && itemRe.test(lines[i])) {
        let text = lines[i++].replace(itemRe, '');
        // continuation indentée
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !itemRe.test(lines[i])) text += ' ' + lines[i++].trim();
        items.push(text);
      }
      blocks.push({ type: ordered ? 'ol' : 'ul', items });
    } else {
      const buf = [line.trim()];
      i++;
      while (i < lines.length && !isBlank(lines[i]) && !isSpecial(lines[i])) buf.push(lines[i++].trim());
      blocks.push({ type: 'p', text: buf.join(' ') });
    }
  }
  return blocks;
}

function safeHref(href) {
  if (/^#[\w-]+$/.test(href)) return href;
  if (/^https?:\/\/[^\s"'<>]+$/i.test(href)) return href;
  return null;
}

function renderInline(doc, text) {
  const frag = doc.createDocumentFragment();
  for (const tok of parseInline(text)) {
    if (tok.t === 'text') frag.append(doc.createTextNode(tok.v));
    else if (tok.t === 'code') frag.append(el(doc, 'code', { text: tok.v }));
    else if (tok.t === 'b') frag.append(el(doc, 'strong', { text: tok.v }));
    else if (tok.t === 'i') frag.append(el(doc, 'em', { text: tok.v }));
    else {
      const href = safeHref(tok.href);
      if (!href) { frag.append(doc.createTextNode(tok.v)); continue; }
      const a = el(doc, 'a', { href, text: tok.v });
      if (href[0] === '#') {
        a.addEventListener('click', (ev) => {
          ev.preventDefault();
          const target = doc.getElementById('n-' + href.slice(1)) || doc.getElementById(href.slice(1));
          if (target) target.scrollIntoView({ block: 'start' });
        });
      } else {
        a.setAttribute('target', '_blank');
        a.setAttribute('rel', 'noopener noreferrer');
      }
      frag.append(a);
    }
  }
  return frag;
}

function renderMarkdown(doc, blocks) {
  const root = el(doc, 'article', { class: 'guide-doc' });
  for (const b of blocks) {
    switch (b.type) {
      case 'h': {
        const h = el(doc, `h${Math.min(6, b.level + 1)}`, { id: anchorId(b.text) });
        h.append(renderInline(doc, b.text));
        root.append(h);
        break;
      }
      case 'p': { const p = el(doc, 'p'); p.append(renderInline(doc, b.text)); root.append(p); break; }
      case 'quote': { const q = el(doc, 'blockquote'); q.append(renderInline(doc, b.text)); root.append(q); break; }
      case 'hr': root.append(el(doc, 'hr')); break;
      case 'code': root.append(el(doc, 'pre', {}, el(doc, 'code', { text: b.text, 'data-lang': b.lang || null }))); break;
      case 'ul': case 'ol': {
        const list = el(doc, b.type);
        for (const it of b.items) { const li = el(doc, 'li'); li.append(renderInline(doc, it)); list.append(li); }
        root.append(list);
        break;
      }
      case 'table': {
        const table = el(doc, 'table');
        const thead = el(doc, 'thead');
        const trh = el(doc, 'tr');
        for (const c of b.head) { const th = el(doc, 'th', { scope: 'col' }); th.append(renderInline(doc, c)); trh.append(th); }
        thead.append(trh);
        const tbody = el(doc, 'tbody');
        for (const r of b.rows) {
          const tr = el(doc, 'tr');
          for (const c of r) { const td = el(doc, 'td'); td.append(renderInline(doc, c)); tr.append(td); }
          tbody.append(tr);
        }
        table.append(thead, tbody);
        root.append(el(doc, 'div', { class: 'guide-table' }, table));
        break;
      }
      default: break;
    }
  }
  return root;
}

/* ======================================================================== */
/* Progression                                                               */
/* ======================================================================== */
function loadProgress() {
  try {
    const raw = globalThis.localStorage?.getItem(STORE_KEY);
    const data = raw ? JSON.parse(raw) : null;
    if (data && Array.isArray(data.done)) return { done: new Set(data.done.filter((id) => STEPS.some((s) => s.id === id))), hidden: !!data.hidden };
  } catch { /* stockage indisponible ou corrompu */ }
  return { done: new Set(), hidden: false };
}

function saveProgress() {
  try {
    globalThis.localStorage?.setItem(STORE_KEY, JSON.stringify({ done: [...G.progress.done], hidden: G.progress.hidden }));
  } catch { /* quota / mode privé */ }
}

const currentStep = () => STEPS.find((s) => !G.progress.done.has(s.id)) || null;

function complete(id) {
  const idx = STEPS.findIndex((s) => s.id === id);
  if (idx < 0 || G.progress.done.has(id)) return false;
  G.progress.done.add(id);
  saveProgress();
  G.ctx.signals.emit('guide:step', { id, index: idx });
  G.ctx.log(`tutoriel ✓ ${STEPS[idx].title} (${G.progress.done.size}/${STEPS.length})`);
  if (G.progress.done.size === STEPS.length) G.ctx.signals.emit('guide:done', {});
  paint();
  return true;
}

function reset() {
  G.progress.done.clear();
  G.progress.hidden = false;
  saveProgress();
  paint();
}

/* ======================================================================== */
/* UI : carte viewport + onglet                                              */
/* ======================================================================== */
const CSS = `
.guide-card{position:absolute;right:10px;top:10px;max-width:min(340px,70%);background:rgba(10,10,14,.92);border:1px solid #c8a84b;
  color:#e6e1d3;font:12px/1.45 ui-monospace,Menlo,Consolas,monospace;padding:8px 10px;pointer-events:auto;z-index:6}
.guide-card header{display:flex;justify-content:space-between;gap:8px;color:#c8a84b;font-weight:700;margin-bottom:4px}
.guide-card button{background:none;border:1px solid #3a3a44;color:#e6e1d3;font:inherit;cursor:pointer;padding:0 6px}
.guide-card button:hover{border-color:#c8a84b;color:#c8a84b}
.guide-card .bar{height:3px;background:#24242c;margin-top:6px}.guide-card .bar>i{display:block;height:100%;background:#c8a84b}
.guide-steps{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px}
.guide-steps li{display:grid;grid-template-columns:18px 1fr;gap:6px;padding:4px 6px;border:1px solid transparent}
.guide-steps li.cur{border-color:#c8a84b}.guide-steps li.ok{opacity:.55}
.guide-steps li b{display:block}.guide-steps li small{color:#9a958a}
.guide-toc{display:flex;flex-wrap:wrap;gap:4px}
.guide-doc{font-size:12px;line-height:1.55;padding:0 2px 24px}
.guide-doc h2,.guide-doc h3,.guide-doc h4,.guide-doc h5{color:#c8a84b;margin:16px 0 6px;font-size:13px;scroll-margin-top:6px}
.guide-doc h2{font-size:15px;border-bottom:1px solid #2a2a32;padding-bottom:3px}
.guide-doc p,.guide-doc ul,.guide-doc ol,.guide-doc blockquote{margin:6px 0}
.guide-doc ul,.guide-doc ol{padding-left:18px}
.guide-doc code{background:#16161c;border:1px solid #24242c;padding:0 3px}
.guide-doc pre{background:#0d0d12;border:1px solid #24242c;padding:8px;overflow:auto}
.guide-doc pre code{border:0;padding:0;background:none}
.guide-doc blockquote{border-left:2px solid #c8a84b;padding-left:8px;color:#b8b2a2}
.guide-doc a{color:#c8a84b}
.guide-table{overflow:auto}.guide-doc table{border-collapse:collapse;width:100%;font-size:11px}
.guide-doc th,.guide-doc td{border:1px solid #2a2a32;padding:3px 5px;text-align:left;vertical-align:top}
.guide-doc th{color:#c8a84b}
.guide-doc .hl{background:#c8a84b;color:#0a0a0e}
`;

function paint() {
  if (!G) return;
  const cur = currentStep();
  const n = G.progress.done.size;
  // Carte viewport
  const card = G.card;
  card.hidden = !G.settings.showCard || G.progress.hidden || !cur;
  card.classList.toggle('open', !!G.open);
  if (!card.hidden) {
    card.replaceChildren(
      el(G.doc, 'header', {},
        el(G.doc, 'span', {
          text: `Tutoriel ${n + 1}/${STEPS.length} · ${cur.title}`, role: 'button', tabindex: 0,
          title: 'Afficher / replier le détail (écrans tactiles)',
          on: { click: () => { G.open = !G.open; card.classList.toggle('open', G.open); } },
        }),
        el(G.doc, 'button', { type: 'button', title: 'Masquer (réouvrir depuis l’onglet Guide)', 'aria-label': 'Masquer le tutoriel', text: '×',
          on: { click: () => { G.progress.hidden = true; saveProgress(); paint(); } } })),
      el(G.doc, 'div', { text: cur.text }),
      el(G.doc, 'div', { class: 'bar' }, el(G.doc, 'i', { style: `width:${(100 * n / STEPS.length).toFixed(1)}%` })),
    );
  }
  // Liste de l'onglet
  if (G.stepsEl) {
    G.stepsEl.replaceChildren(...STEPS.map((s, i) => {
      const ok = G.progress.done.has(s.id);
      return el(G.doc, 'li', { class: ok ? 'ok' : s === cur ? 'cur' : '', 'aria-current': s === cur ? 'step' : null },
        el(G.doc, 'span', { 'aria-hidden': 'true', text: ok ? '✓' : s === cur ? '▸' : '○' }),
        el(G.doc, 'div', {}, el(G.doc, 'b', { text: `${i + 1}. ${s.title}` }), el(G.doc, 'small', { text: s.text })));
    }));
    G.statusEl.textContent = cur ? `${n}/${STEPS.length} étapes validées` : `Tutoriel terminé (${STEPS.length}/${STEPS.length}) ★`;
  }
}

async function loadNotice() {
  if (G.notice.state === 'loading' || G.notice.state === 'ok') return;
  G.notice.state = 'loading';
  G.docEl.replaceChildren(el(G.doc, 'p', { class: 'hint', text: 'Chargement de la notice…' }));
  try {
    const res = await fetch(NOTICE_URL, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const md = await res.text();
    if (!G) return; // plugin déchargé pendant le chargement
    G.notice.blocks = parseMarkdown(md);
    G.notice.state = 'ok';
    renderNotice('');
  } catch (err) {
    if (!G) return;
    G.notice.state = 'error';
    G.docEl.replaceChildren(el(G.doc, 'p', { class: 'hint', text: `Notice indisponible (${err.message}). Ouvrez docs/NOTICE.md directement.` }));
  }
}

/** Rend la notice ; filtre éventuel : ne garde que les sections (h2/h3) dont le contenu contient la requête. */
function renderNotice(query) {
  const q = query.trim().toLowerCase();
  let blocks = G.notice.blocks;
  if (q) {
    const sections = [];
    let curSec = null;
    for (const b of blocks) {
      if (b.type === 'h' && b.level <= 3) { curSec = { blocks: [b], text: '' }; sections.push(curSec); }
      if (!curSec) { curSec = { blocks: [], text: '' }; sections.push(curSec); }
      if (curSec.blocks[0] !== b) curSec.blocks.push(b);
      curSec.text += ' ' + JSON.stringify(b).toLowerCase();
    }
    blocks = sections.filter((s) => s.text.includes(q)).flatMap((s) => s.blocks);
  }
  const art = renderMarkdown(G.doc, blocks);
  if (q && !blocks.length) art.append(el(G.doc, 'p', { class: 'hint', text: `Aucune section ne contient « ${query} ».` }));
  G.docEl.replaceChildren(art);
  // Sommaire (h1/h2 de la notice complète)
  const heads = G.notice.blocks.filter((b) => b.type === 'h' && b.level === 2);
  G.tocEl.replaceChildren(...heads.map((h) => el(G.doc, 'button', {
    type: 'button', class: 'btn small', text: h.text.replace(/^\d+\.\s*/, ''),
    on: { click: () => { if (G.searchEl.value) { G.searchEl.value = ''; renderNotice(''); } G.doc.getElementById(anchorId(h.text))?.scrollIntoView({ block: 'start' }); } },
  })));
}

function renderTab(panel) {
  const doc = G.doc;
  G.stepsEl = el(doc, 'ol', { class: 'guide-steps' });
  G.statusEl = el(doc, 'span', { class: 'hint' });
  G.tocEl = el(doc, 'nav', { class: 'guide-toc', 'aria-label': 'Sommaire de la notice' });
  G.docEl = el(doc, 'div');
  let debounce = 0;
  G.searchEl = el(doc, 'input', {
    class: 'input', type: 'search', placeholder: 'Rechercher dans la notice…', 'aria-label': 'Rechercher dans la notice',
    on: { input: () => { clearTimeout(debounce); debounce = setTimeout(() => G && G.notice.state === 'ok' && renderNotice(G.searchEl.value), 150); } },
  });
  panel.append(
    el(doc, 'section', { class: 'section', 'aria-labelledby': 'guide-h-tuto' },
      el(doc, 'h3', { id: 'guide-h-tuto', text: 'Tutoriel interactif' }),
      el(doc, 'p', { class: 'hint', text: 'Chaque étape se valide toute seule quand le moteur émet le signal correspondant.' }),
      G.stepsEl,
      el(doc, 'div', { class: 'btn-row' }, G.statusEl),
      el(doc, 'div', { class: 'btn-row' },
        el(doc, 'button', { type: 'button', class: 'btn', text: 'Afficher la carte',
          on: { click: () => { G.progress.hidden = false; saveProgress(); paint(); } } }),
        el(doc, 'button', { type: 'button', class: 'btn danger', text: 'Recommencer',
          on: { click: reset } }))),
    el(doc, 'section', { class: 'section grow', 'aria-labelledby': 'guide-h-notice' },
      el(doc, 'h3', { id: 'guide-h-notice', text: 'Notice complète' }),
      G.searchEl, G.tocEl, G.docEl),
  );
  paint();
}

/* ======================================================================== */
/* Plugin                                                                    */
/* ======================================================================== */
export default {
  id: 'guide',
  settings: {
    showCard: { type: 'bool', default: true, label: 'Carte du tutoriel dans la vue' },
  },
  setup(ctx, settings) {
    const doc = ctx.overlay.ownerDocument;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
    const card = el(doc, 'aside', { class: 'guide-card', 'aria-live': 'polite', 'aria-label': 'Tutoriel' });
    ctx.overlay.append(card);
    G = { ctx, doc, sheet, card, settings, progress: loadProgress(), notice: { state: 'idle', blocks: [] },
      stepsEl: null, statusEl: null, tocEl: null, docEl: null, searchEl: null };

    // Un abonnement par signal distinct ; chaque étape non validée est testée.
    for (const signal of new Set(STEPS.map((s) => s.signal))) {
      ctx.on(signal, (payload) => {
        for (const s of STEPS) {
          if (s.signal !== signal || G.progress.done.has(s.id)) continue;
          let ok = false;
          try { ok = !!s.test(payload); } catch { ok = false; }
          if (ok) complete(s.id);
        }
      });
    }

    const mount = () => ctx.engine.ui && ctx.engine.ui.addTab({ id: 'guide', label: 'Guide', render: renderTab, onShow: loadNotice });
    if (ctx.engine.ui) mount(); else ctx.on('editor:ready', mount);

    ctx.engine.services.set('guide', { steps: STEPS, progress: () => [...G.progress.done], reset, complete });
    paint();
  },
  onSettingsChange(settings) { if (G) { G.settings = settings; paint(); } },
  teardown(ctx) {
    if (!G) return;
    G.card.remove();
    G.doc.adoptedStyleSheets = G.doc.adoptedStyleSheets.filter((s) => s !== G.sheet);
    if (ctx.engine.ui) ctx.engine.ui.removeTab('guide');
    ctx.engine.services.delete('guide');
    G = null;
  },
};
