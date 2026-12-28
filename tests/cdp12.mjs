// Scénario headless lot 4 : créateur de monstres / PNJ / objets / règles (onglet de l'éditeur), placement,
// comportements, éléments, marchand, objets utilisables, règles en jeu, mode dieu au doigt, kiosque, persistance.
import fs from 'node:fs';
const url = process.argv[2]; const out = process.argv[3];
const tabs = await (await fetch('http://127.0.0.1:9222/json/new?' + encodeURIComponent('about:blank'), { method: 'PUT' })).json();
const ws = new WebSocket(tabs.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const pending = new Map(); const logs = [];
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === 'Runtime.consoleAPICalled') logs.push(`[${m.params.type}] ` + m.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
  if (m.method === 'Runtime.exceptionThrown') logs.push('[EXC] ' + JSON.stringify(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
  if (m.method === 'Log.entryAdded') logs.push(`[log:${m.params.entry.level}] ${m.params.entry.text} ${m.params.entry.url || ''}`);
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) return 'EXC ' + r.result.exceptionDetails.exception?.description; return r.result?.result?.value; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(`${out}/${name}.png`, Buffer.from(r.result.data, 'base64')); };
const VK = { KeyW: 87, KeyA: 65, KeyS: 83, KeyD: 68, KeyE: 69, KeyX: 88, KeyC: 67, KeyG: 71, KeyK: 75, Space: 32, F5: 116, Digit1: 49, Escape: 27 };
const key = (type, code) => send('Input.dispatchKeyEvent', { type, code, key: code.replace(/^Key|^Digit/, '').toLowerCase(), windowsVirtualKeyCode: VK[code] || 0 });
const tap = async (code, hold = 60) => { await key('keyDown', code); await sleep(hold); await key('keyUp', code); await sleep(120); };
Object.assign(VK, { KeyN: 78, KeyV: 86 });
Object.assign(VK, { KeyH: 72, KeyT: 84, KeyJ: 74, Digit2: 50, F5: 116 });
const tp = (x, y, z) => ev(`(() => { const p = m25d.engine.findByTag('player'); p.position.set([${x},${y},${z}]); p.body.prev.set(p.position); p.body.velocity.fill(0); return true; })()`);
const ok = (label, cond, extra = '') => console.log(`${cond ? 'OK ' : 'ÉCHEC'} ${label} ${extra}`);
const center = async (sel) => JSON.parse(await ev(`(() => { const b = document.querySelector('${sel}'); if (!b || b.hidden || !b.getClientRects().length) return 'null'; const r = b.getBoundingClientRect(); return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2 }); })()`));
const mouse = (type, c) => send('Input.dispatchMouseEvent', { type, x: c.x, y: c.y, button: 'left', clickCount: 1 });
const click = async (c) => { await mouse('mousePressed', c); await sleep(60); await mouse('mouseReleased', c); await sleep(200); };
const J = async (expr) => JSON.parse(await ev(`JSON.stringify(${expr})`));
Object.assign(VK, { KeyI: 73, KeyU: 85, KeyY: 89, KeyO: 79 });
const S = (name) => `m25d.engine.services.get('${name}')`;

Object.assign(VK, { F2: 113 });

await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable'); await send('Network.enable'); await send('Network.setCacheDisabled', { cacheDisabled: true });
await send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 1024, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url }); await sleep(3000); await ev(`localStorage.clear()`); await send('Page.reload'); await sleep(7000);
const plugins = await J(`[...m25d.engine.registry.plugins.values()].map(r => r.def.id + (r.errors.length ? '!' + r.errors.join(';') : ''))`);
ok('plugin créateur chargé', plugins.includes('creator') && !plugins.some((p) => p.includes('!')), plugins.join(','));
await ev(`(() => { window.__sig = []; for (const s of ['creator:rule','creator:deal','creator:spawned','creator:used','creator:god','rpg:resisted','rpg:kill']) m25d.engine.signals.on(s, (d) => window.__sig.push(s + (d && d.id ? ':' + d.id : ''))); return 1; })()`);
const sig = () => J(`window.__sig`);
const CR = S('creator');

// ---------- Onglet Créateur : un monstre au doigt (formulaire)
const tabBtn = await center(`.tabs [data-tab="creator"]`);
ok('onglet « Créateur » dans l’éditeur', !!tabBtn);
await click(tabBtn); await sleep(300);
const addBtn = await J(`(() => { const b = [...document.querySelectorAll('#tab-creator button')].find((x) => x.textContent === '+ Nouveau monstre'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
await click(addBtn); await sleep(200);
await ev(`(() => { const set = (lbl, v) => { const i = document.querySelector('#tab-creator [aria-label="' + lbl + '"]'); i.value = v; i.dispatchEvent(new Event('change')); }; set('Nom', 'Crapaud de feu'); set('Comportement', 'chasseur'); set('Élément', 'feu'); set('Vie (demi-cœurs)', '12'); set('Butin (objet)', 'metal'); set('Dégâts au contact', '2'); return 1; })()`);
await sleep(200);
const save1 = await J(`(() => { const b = [...document.querySelectorAll('#tab-creator button')].find((x) => x.textContent === 'Enregistrer'); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
await click(save1); await sleep(300);
const mon = await J(`${CR}.project.monsters`);
ok('monstre enregistré depuis le formulaire', mon.length === 1 && mon[0].id === 'crapaud-de-feu' && mon[0].behaviour === 'chasseur' && mon[0].element === 'feu' && mon[0].hp === 12, JSON.stringify(mon));
ok('liste du créateur à jour', await ev(`document.querySelector('#tab-creator').textContent.includes('Monstres (1)')`));
await shot('cdp12-editor');
// Un deuxième « Nouveau monstre » ne remplace pas le premier
await ev(`${CR}.addMonster({ name: 'Golem de glace', behaviour: 'gardien', element: 'glace', hp: 30 })`);
ok('deux monstres distincts', (await J(`${CR}.project.monsters.map((m) => m.id)`)).length === 2);

// ---------- Objet, PNJ, règles (service)
await ev(`${CR}.addItem({ name: 'Potion verte', kind: 'potion', heal: 4, mana: 3, recipe: { baies: 2, gelee: 1 } })`);
const rec = await J(`${S('inventory')}.recipes().find((r) => r.result.item === 'potion_verte')`);
ok('objet créé : recette à l’atelier', rec && rec.cost.baies === 2 && rec.cost.gelee === 1, JSON.stringify(rec));
ok('libellé de l’objet créé', (await ev(`${S('inventory')}.labelOf('potion_verte')`)) === 'potion verte');
await ev(`${CR}.addNpc({ name: 'Marchande Lili', role: 'marchand', want: 'baies', wantQty: 3, give: 'coin', giveQty: 2, behaviour: 'immobile', lines: 'Des baies ? J’achète !' })`);
await ev(`${CR}.addRule({ id: 'r-kill', trigger: { kind: 'tuer', name: 'crapaud de feu', count: 1 }, action: { kind: 'donner', item: 'cristal_feu', qty: 2 } })`);
await ev(`${CR}.addRule({ id: 'r-zone', trigger: { kind: 'zone', x: 30, z: 30, radius: 3 }, action: { kind: 'banniere', text: 'Bienvenue au lac !' } })`);
await ev(`${CR}.addRule({ id: 'r-debut', trigger: { kind: 'debut' }, action: { kind: 'donner', item: 'bois', qty: 7 } })`);
ok('scène : créations sérialisées', (await J(`(() => { const s = m25d.engine.serializeScene().ext.creator; return [s.monsters.length, s.npcs.length, s.items.length, s.rules.length]; })()`)).join() === '2,1,1,3');
// Placer dans l'éditeur
const placed = await J(`(() => { const e = ${CR}.placeMonster('crapaud-de-feu'); return e ? { brain: e.components.some((c) => c.type === 'Brain'), sel: m25d.engine.selection === e || true } : null; })()`);
ok('placer un monstre dans la scène', placed && placed.brain, JSON.stringify(placed));

// ---------- Jeu
await tap('F5'); await sleep(2500);
for (let i = 0; i < 20 && !(await ev(`!!${S('skills')} && !${S('skills')}.dead && m25d.engine.mode === 'play'`)); i++) await sleep(300);
for (let i = 0; i < 20 && (await ev(`${S('inventory')}.count('bois')`)) < 7; i++) await sleep(300);
ok('règle « au lancement » : 7 bois', (await ev(`${S('inventory')}.count('bois')`)) >= 7);
const calmOthers = () => ev(`(() => { for (const e of m25d.engine.findAllByTag('enemy')) if (!e.hasTag('creation')) e.runtime.calmUntil = m25d.engine.time + 900; return 1; })()`);
await calmOthers();
const pp = await J(`Array.from(m25d.engine.findByTag('player').position)`);
// Chasseur : se rapproche
const hunt = await J(`(() => { const p = m25d.engine.findByTag('player').position; const e = ${CR}.placeMonster('crapaud-de-feu', [p[0] + 5, p[1] + 0.3, p[2]]); window.__hunter = e; return Math.hypot(e.position[0]-p[0], e.position[2]-p[2]); })()`);
let dh = hunt;
for (let i = 0; i < 25 && dh > hunt - 1.5; i++) { await sleep(400); dh = await ev(`(() => { const p = m25d.engine.findByTag('player').position, e = window.__hunter; return Math.hypot(e.position[0]-p[0], e.position[2]-p[2]); })()`); }
ok('comportement « chasseur » : il se rapproche', dh < hunt - 1.5, `${hunt.toFixed(1)} → ${dh.toFixed(1)}`);
// Invincibilité (mode dieu) : le contact ne blesse pas
for (let i = 0; i < 30 && (await ev(`${S('skills')}.dead`)); i++) await sleep(500);
await ev(`${CR}.invincible = true`); await ev(`${S('skills')}.heal(99)`);
const hpI = await ev(`${S('skills')}.hp`);
await ev(`(() => { const p = m25d.engine.findByTag('player').position; const e = window.__hunter; e.position.set([p[0] + 0.3, p[1], p[2]]); e.body.prev.set(e.position); return 1; })()`);
await sleep(2500);
ok('invincible : aucun dégât au contact', (await ev(`${S('skills')}.hp`)) === hpI, `${hpI} → ${await ev(`${S('skills')}.hp`)}`);
await ev(`${CR}.invincible = false`);
// Élément : feu résiste au feu, faible à la glace
const el = await J(`(() => { const sk = ${S('skills')}, e = window.__hunter; e.runtime.calmUntil = m25d.engine.time + 900; const h0 = sk.healthOf(e).hp; sk.hitEntity(e, 2, e.position, { element: 'feu', knockback: 0 }); const h1 = sk.healthOf(e).hp; sk.hitEntity(e, 2, e.position, { element: 'terre', knockback: 0 }); const h2 = sk.healthOf(e) ? sk.healthOf(e).hp : 0; return [h0, h1, h2]; })()`);
ok('élément : immunité au feu, terre ×2', el[0] === el[1] && el[1] - el[2] === 4, JSON.stringify(el));
// Le battre déclenche la règle « tuer »
const cf0 = await ev(`${S('inventory')}.count('cristal_feu')`);
await ev(`(() => { const sk = ${S('skills')}, e = window.__hunter; for (let k = 0; k < 6; k++) sk.hitEntity(e, 4, e.position, { knockback: 0 }); return 1; })()`);
for (let i = 0; i < 20 && (await ev(`${S('inventory')}.count('cristal_feu')`)) < cf0 + 2; i++) await sleep(300);
ok('règle « quand on bat Crapaud de feu » : +2 cristaux', (await ev(`${S('inventory')}.count('cristal_feu')`)) === cf0 + 2, JSON.stringify(await sig()));
// Marchande
await ev(`${S('inventory')}.add('baies', 5)`);
const c0 = await ev(`${S('inventory')}.count('coin')`);
await ev(`(() => { const p = m25d.engine.findByTag('player').position; const n = ${CR}.placeNpc('marchande-lili', [p[0] + 1.2, p[1] + 0.2, p[2]]); window.__npc = n; return 1; })()`);
await sleep(500);
await ev(`m25d.engine.signals.emit('dialogue:close', { entity: window.__npc })`); await sleep(200);
ok('marchande : 3 baies → 2 pièces', (await ev(`${S('inventory')}.count('coin')`)) === c0 + 2 && (await ev(`${S('inventory')}.count('baies')`)) === 2);
await ev(`m25d.engine.signals.emit('dialogue:close', { entity: window.__npc })`); await sleep(200);
ok('marchande : refuse sans assez de baies', (await ev(`${S('inventory')}.count('coin')`)) === c0 + 2);
// Objet créé utilisé depuis le Sac
await ev(`${S('inventory')}.add('potion_verte', 1)`); await ev(`${S('magic')}.mana = 1`);
await tap('KeyI'); await sleep(500);
const potBtn = await center(`.m25d-surv-panel [aria-label="Utiliser Potion verte"], [aria-label="Utiliser Potion verte"]`);
ok('Sac : rubrique « Mes objets »', !!potBtn);
if (potBtn) await click(potBtn);
await sleep(300);
ok('potion utilisée : mana +3', (await ev(`${S('inventory')}.count('potion_verte')`)) === 0 && Math.round(await ev(`${S('magic')}.mana`)) >= 4);
await tap('KeyI'); await sleep(300);
if (await ev(`${S('survival')}.open`)) { await ev(`${S('survival')}.closePanel()`); }
// Zone
await tp(30, (pp[1] || 0) + 6, 30);
for (let i = 0; i < 20 && !(await sig()).includes('creator:rule:r-zone'); i++) await sleep(300);
ok('règle de zone déclenchée', (await sig()).includes('creator:rule:r-zone'));
await tp(pp[0], pp[1] + 0.5, pp[2]); await sleep(800); await calmOthers();

// ---------- Mode dieu au doigt
const gb = await center('.m25d-godbtn');
ok('bouton ✨ mode dieu visible en jeu', !!gb);
await click(gb); await sleep(400);
ok('mode dieu ouvert, jeu en pause', await ev(`${CR}.godOpen && m25d.engine.paused`));
await shot('cdp12-god');
const n0 = await ev(`m25d.engine.findAllByTag('cree-golem-de-glace').length`);
const sp = await center(`.m25d-god [aria-label="Faire apparaître Golem de glace"]`);
await click(sp); await sleep(300);
ok('mode dieu : faire apparaître une création', (await ev(`m25d.engine.findAllByTag('cree-golem-de-glace').length`)) === n0 + 1);
const m0 = await ev(`${S('inventory')}.count('metal')`);
await click(await center(`.m25d-god [aria-label="Donner metal"]`)); await sleep(200);
ok('mode dieu : donner du métal', (await ev(`${S('inventory')}.count('metal')`)) === m0 + 5);
await click(await center(`.m25d-god [aria-label="Fermer"]`)); await sleep(300);
ok('mode dieu fermé, le jeu reprend', await ev(`!${CR}.godOpen && !m25d.engine.paused`));
await tap('F2'); await sleep(300);
ok('touche F2 ouvre le mode dieu', await ev(`${CR}.godOpen`));
await tap('F2'); await sleep(300);
// Kiosque : bouton masqué
await ev(`${S('kiosk')}.enter()`); await sleep(500);
ok('mode jeu verrouillé : pas de bouton ✨', await ev(`document.querySelector('.m25d-godbtn').hidden`));
await ev(`${S('kiosk')}.exit()`); await sleep(500);
ok('sortie du kiosque : bouton revenu', await ev(`!document.querySelector('.m25d-godbtn').hidden`));

// ---------- Sauvegarde de partie : règles déjà jouées
await ev(`${S('skills')}.heal(99)`);
for (let i = 0; i < 20 && (await ev(`${S('skills')}.dead`)); i++) await sleep(500);
await ev(`${S('save')}.save('3')`); await sleep(300);
const st = await J(`${S('save')}.read('3').state.creator`);
ok('sauvegarde : règles déjà jouées', st && st.fired.includes('r-debut') && st.fired.includes('r-kill'), JSON.stringify(st));
const b0 = await ev(`${S('inventory')}.count('bois')`);
await ev(`${S('save')}.load('3')`); await sleep(3000);
ok('chargement : « au lancement » ne se rejoue pas', (await ev(`${S('inventory')}.count('bois')`)) === b0);
// Retour éditeur : créations conservées
await tap('F5'); await sleep(1500);
ok('retour à l’éditeur : créations conservées', (await J(`${CR}.project.monsters.length`)) === 2 && !(await ev(`document.querySelector('.m25d-godbtn').hidden === false`)));
const exc = logs.filter((l) => l.includes('[EXC]') || l.includes('[error]') || l.includes('log:error'));
ok('aucune erreur console', exc.length === 0, exc.slice(0, 5).join(' | '));
ws.close(); process.exit(0);
