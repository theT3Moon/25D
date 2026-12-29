// Scénario headless : choix de l'avatar, pouvoirs des 8 espèces, conversion douce (refus si blessée), village (tâches,
// production, huttes, fête), besoins et départ, peuples voisins, panneau « Peuple », boutons tactiles, sauvegarde.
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

await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable'); await send('Network.enable'); await send('Network.setCacheDisabled', { cacheDisabled: true });
await send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 1024, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url }); await sleep(3000); await ev(`localStorage.clear()`); await send('Page.reload'); await sleep(7000);
const plugins = await J(`[...m25d.engine.registry.plugins.values()].map(r => r.def.id + (r.errors.length ? '!' + r.errors.join(';') : ''))`);
ok('plugins chargés', ['avatar', 'village'].every((p) => plugins.includes(p)) && !plugins.some((p) => p.includes('!')), plugins.join(','));
await ev(`m25d.engine.registry.setSettings('touch', { mode: 'toujours' })`);
await ev(`(() => { window.__sig = []; for (const s of ['village:converted','village:convert-failed','village:produced','village:hut','village:left','village:feast','village:founded','village:neighbours','avatar:ability']) m25d.engine.signals.on(s, (d) => { window.__sig.push(s); if (s === 'village:produced' && d && d.item) window.__sig.push(s + ':' + d.item); }); return 1; })()`);

// ---------- Choix de l'avatar
await tap('F5'); await sleep(900);
const a0 = await J(`({ open: !document.querySelector('.m25d-avatar').hidden, paused: m25d.engine.paused, cards: document.querySelectorAll('.m25d-avatar [data-id]').length })`);
ok('fenêtre de choix au lancement, jeu en pause, 8 espèces', a0.open && a0.paused && a0.cards === 8, JSON.stringify(a0));
await shot('01-choix-avatar');
await tap('Digit2'); await sleep(500);
const a1 = await J(`(() => { const p = m25d.engine.findByTag('player'); const av = m25d.engine.services.get('avatar'); return { id: av.id, open: av.open, paused: m25d.engine.paused, anim: p.sprite.anim, size: p.sprite.size[0], hearts: m25d.engine.services.get('skills').hearts ? m25d.engine.services.get('skills').hearts() : null }; })()`);
ok('touche 2 : yéti choisi, jeu relancé', a1.id === 'yeti' && !a1.open && !a1.paused && a1.size > 1, JSON.stringify(a1));
await sleep(1800);
const nb = await J(`m25d.engine.services.get('village').peoples().filter(p => p.chief === 'ai').map(p => [p.species, p.villagers, p.village])`);
ok('2 peuples voisins installés, d’autres espèces que le yéti', nb.length === 2 && nb.every(([s, n, v]) => s !== 'yeti' && n === 4 && v), JSON.stringify(nb));
const huts = await ev(`m25d.engine.findAllByTag('hut').length`);
ok('huttes des voisins construites', huts >= 4, `huttes=${huts}`);

// ---------- Pouvoirs des 8 espèces
const abil = await J(`(() => { const av = m25d.engine.services.get('avatar'); const res = {}; for (const id of Object.keys(av.peoples)) { av.choose(id); const before = window.__sig.length; av.useAbility(); res[id] = { cd: +av.cooldown.toFixed(1), sig: window.__sig.length > before, anim: m25d.engine.findByTag('player').sprite.anim }; } av.choose('yeti'); return res; })()`);
ok('pouvoir de chaque espèce lancé (recharge armée)', Object.values(abil).every((r) => r.cd > 0 && r.sig), JSON.stringify(abil));
await sleep(500);

// ---------- Conversion
const P0 = await J(`Array.from(m25d.engine.findByTag('player').position)`);
await ev(`(() => { const s = m25d.engine.services; s.get('skills').heal && s.get('skills').heal(99); const c = s.get('world-builder').spawn('yeti', [${P0[0] + 1.3}, ${P0[1] + 0.3}, ${P0[2]}]); window.__wild = c.id; c.runtime.calmUntil = m25d.engine.time + 30; return c.id; })()`);
await sleep(700);
const cbtn = await center('.m25d-touch .a-conv');
ok('bouton tactile « Convertir » visible près d’une créature', !!cbtn && (await ev(`m25d.engine.services.get('village').canConvert`)));
await ev(`(() => { window.__rnd = Math.random; Math.random = () => 0.01; return 1; })()`);
await key('keyDown', 'KeyT'); await sleep(1200); await shot('02-rituel'); for (let i = 0; i < 40 && (await ev(`m25d.engine.byId.has(window.__wild)`)); i++) await sleep(200); await key('keyUp', 'KeyT'); await sleep(300);
const c1 = await J(`({ v: m25d.engine.services.get('village').villagers().map(v => v.species), wild: m25d.engine.byId.has(window.__wild) })`);
ok('rituel 2,5 s : le yéti sauvage rejoint le peuple', c1.v.length === 1 && c1.v[0] === 'yeti' && !c1.wild, JSON.stringify(c1));
// Refus si blessée
await ev(`(() => { const c = m25d.engine.services.get('world-builder').spawn('loup', [${P0[0] - 1.3}, ${P0[1] + 0.3}, ${P0[2]}]); c.runtime.hurtAt = m25d.engine.time; c.runtime.calmUntil = m25d.engine.time + 30; window.__hurt = c.id; return 1; })()`);
await sleep(400);
const nf = await ev(`window.__sig.filter(s => s === 'village:convert-failed').length`);
await ev(`(() => { const p = m25d.engine.findByTag('player'); const c = m25d.engine.byId.get(window.__hurt); p.position[0] = c.position[0] - 0.8; p.position[1] = c.position[1]; p.position[2] = c.position[2]; p.body.prev.set(p.position); return 1; })()`);
await key('keyDown', 'KeyT'); for (let i = 0; i < 40 && !(await ev(`m25d.engine.byId.get(window.__hurt)?.runtime.ritualCd > 0`)); i++) await sleep(200); await key('keyUp', 'KeyT'); await sleep(300);
const c2 = await J(`({ near: m25d.engine.findAllByTag('enemy').filter(e => { const p = m25d.engine.findByTag('player').position; return Math.hypot(p[0]-e.position[0], p[2]-e.position[2]) < 3; }).map(e => e.name + (e.runtime.ritualCd ? '*' : '')), banner: document.querySelector('.m25d-banner')?.textContent, cd: m25d.engine.byId.get(window.__hurt)?.runtime.ritualCd, t: m25d.engine.time, d: (() => { const p = m25d.engine.findByTag('player').position, c = m25d.engine.byId.get(window.__hurt); return c ? Math.hypot(p[0]-c.position[0], p[2]-c.position[2]).toFixed(2) + ' dy ' + (p[1]-c.position[1]).toFixed(2) : 'x'; })(), n: m25d.engine.services.get('village').villagers().length, failed: window.__sig.filter(s => s === 'village:convert-failed').length, alive: m25d.engine.byId.has(window.__hurt) })`);
ok('créature blessée : le rituel échoue, jamais de force', c2.n === 1 && c2.failed === nf + 1 && c2.alive, JSON.stringify(c2));
await ev(`(() => { Math.random = window.__rnd; return 1; })()`);
// Deux autres habitants (API) pour le village
await ev(`(() => { const s = m25d.engine.services; const p = m25d.engine.findByTag('player').position; for (const [sp, dx] of [['slime', 2], ['loup', -2]]) { const c = s.get('world-builder').spawn(sp, [p[0] + dx, p[1] + 0.3, p[2] + 1]); const r = Math.random; Math.random = () => 0; s.get('village').convert(c); Math.random = r; } return s.get('village').villagers().length; })()`);

// ---------- Village
await tp(-6, 2, 4); await sleep(600);
const f = await J(`m25d.engine.services.get('village').found()`);
const tot = await J(`m25d.engine.findAllByTag('people-joueur').map(e => e.name)`);
ok('village fondé : totem et feu', f.ok && tot.some((n) => n.startsWith('totem_')) && tot.some((n) => n.startsWith('feu_')), JSON.stringify(tot));
await ev(`(() => { const v = m25d.engine.services.get('village'); const vs = v.villagers(); v.setTask(vs[0].entity, 'bucheron'); v.setTask(vs[1].entity, 'batisseur'); v.setTask(vs[2].entity, 'cueilleur'); return 1; })()`);
// Les habitants affamés mangent la nourriture dès qu'elle arrive : on vérifie la production (signaux), pas le stock instantané.
for (let i = 0; i < 60; i++) { if (await ev(`window.__sig.includes('village:produced:bois') && window.__sig.includes('village:produced:nourriture')`)) break; await sleep(1000); }
const prod = await J(`({ bois: window.__sig.filter(s => s === 'village:produced:bois').length, food: window.__sig.filter(s => s === 'village:produced:nourriture').length, p: window.__sig.filter(s => s === 'village:produced').length, stock: m25d.engine.services.get('village').peoples().find(p => p.id === 'joueur').stock, states: m25d.engine.services.get('village').villagers().map(v => v.task + ':' + v.state) })`);
ok('tâches : bûcheron et cueilleur remplissent le stock', prod.bois >= 1 && prod.food >= 1, JSON.stringify(prod));
await shot('03-village');
// Hutte : stock suffisant → le bâtisseur construit
const hut0 = await ev(`m25d.engine.findAllByTag('hut').filter(h => h.hasTag('people-joueur')).length`);
await ev(`(() => { const s = m25d.engine.services.get('village'); return 1; })()`);
await ev(`(() => { const inv = m25d.engine.services.get('inventory'); inv.add('bois', 12); inv.add('pierre', 6); inv.add('gelee', 8); return m25d.engine.services.get('village').give(); })()`);
for (let i = 0; i < 40 && (await ev(`m25d.engine.findAllByTag('hut').filter(h => h.hasTag('people-joueur')).length`)) <= hut0; i++) await sleep(1000);
const hut1 = await ev(`m25d.engine.findAllByTag('hut').filter(h => h.hasTag('people-joueur')).length`);
ok('« Donner mes ressources » puis le bâtisseur élève une hutte', hut1 > hut0, `${hut0} → ${hut1}`);
// Fête
const fe = await J(`m25d.engine.services.get('village').feast()`);
const lien = await J(`m25d.engine.services.get('village').villagers().map(v => Math.round(v.needs.lien))`);
await sleep(2500);
const lien2 = await J(`m25d.engine.services.get('village').villagers().map(v => Math.round(v.needs.lien))`);
ok('fête : le lien de chacun remonte', fe.ok && lien2.every((l, i) => l >= lien[i]) && lien2.some((l, i) => l > lien[i]), `${JSON.stringify(fe)} ${lien} → ${lien2}`);

// ---------- Panneau Peuple (touche J et bouton tactile)
await tap('KeyJ'); await sleep(400);
const pn = await J(`({ open: !document.querySelector('.m25d-people').hidden, paused: m25d.engine.paused, rows: document.querySelectorAll('.m25d-people .row').length, bars: document.querySelectorAll('.m25d-people .bar').length })`);
ok('panneau du peuple : habitants, besoins, jeu en pause', pn.open && pn.paused && pn.rows === 3 && pn.bars === 9, JSON.stringify(pn));
await shot('04-panneau');
const tb = await center('.m25d-people .row .tasks button[aria-label^="Guerrier"]');
await click(tb);
const t1 = await J(`m25d.engine.services.get('village').villagers()[0].task`);
ok('bouton de tâche au doigt', t1 === 'guerrier', t1);
await click(await center('.m25d-people header button'));
ok('fermeture : le jeu reprend', (await J(`({ o: !document.querySelector('.m25d-people').hidden, p: m25d.engine.paused })`)).o === false && !(await ev(`m25d.engine.paused`)));
const pb = await center('.m25d-touch button[aria-label^="Ton peuple"]');
if (pb) { await click(pb); }
ok('bouton tactile « Peuple » ouvre le panneau', !!pb && (await ev(`!document.querySelector('.m25d-people').hidden`)));
await ev(`m25d.engine.services.get('village').closePanel()`);

// ---------- Sauvegarde
// Le héros peut être mort (créatures du monde) : apaiser les créatures, attendre qu'il soit revenu, puis sauvegarder.
await ev(`(() => { for (const e of m25d.engine.findAllByTag('enemy')) e.runtime.calmUntil = m25d.engine.time + 600; return 1; })()`);
for (let i = 0; i < 40 && (await ev(`m25d.engine.services.get('skills').dead`)); i++) await sleep(500);
const saveRes = await ev(`String(m25d.engine.services.get('save').save('2'))`); await sleep(300);
ok('sauvegarde acceptée (héros vivant)', !/impossible/.test(saveRes), saveRes);
const before = await J(`({ n: m25d.engine.services.get('village').villagers().length, stock: m25d.engine.services.get('village').peoples().find(p => p.id === 'joueur').stock, av: m25d.engine.services.get('avatar').id, tasks: m25d.engine.services.get('village').villagers().map(v => v.task).sort() })`);
await tap('F5'); await sleep(500); await tap('F5'); await sleep(400); await tap('Escape'); await sleep(300);
await ev(`m25d.engine.services.get('save').load('2')`); await sleep(2500);
const after = await J(`({ ents: m25d.engine.findAllByTag('people-joueur').map(e => e.name + ':' + e.components.map(c => c.type) + ':' + e.runtime.instances.map(i => i && i.type)).slice(0, 6), n: m25d.engine.services.get('village').villagers().length, stock: m25d.engine.services.get('village').peoples().find(p => p.id === 'joueur').stock, av: m25d.engine.services.get('avatar').id, tasks: m25d.engine.services.get('village').villagers().map(v => v.task).sort(), open: m25d.engine.services.get('avatar').open, ai: m25d.engine.services.get('village').peoples().filter(p => p.chief === 'ai').length })`);
ok('sauvegarde : avatar, habitants, tâches, stock, voisins', after.av === before.av && after.n === before.n && JSON.stringify(after.tasks) === JSON.stringify(before.tasks) && after.stock.bois === before.stock.bois && !after.open && after.ai === 2, `${JSON.stringify(before)} → ${JSON.stringify(after)}`);

// ---------- Besoins négligés → départ
await ev(`(() => { m25d.engine.registry.setSettings('village', { leaveAfter: 5 }); const vs = m25d.engine.services.get('village').villagers(); const e = vs[0].entity; for (const i of e.runtime.instances) if (i.type === 'Villager') { const r = i.impl.rec; r.needs = { faim: 0, repos: 0, lien: 0 }; r.unhappy = 6; } return 1; })()`);
// Temps moteur lent sous swiftshader : on attend l'état, pas un délai fixe.
// Les besoins sont maintenus à zéro (sinon il mange la nourriture du stock et se repose dans une hutte).
for (let i = 0; i < 40 && !(await ev(`window.__sig.includes('village:left')`)); i++) {
  await ev(`(() => { const vs = m25d.engine.services.get('village').villagers(); const e = vs[0] && vs[0].entity; if (!e) return 0; for (const i of e.runtime.instances) if (i && i.type === 'Villager') { i.impl.rec.needs = { faim: 0, repos: 0, lien: 0 }; } return 1; })()`);
  await sleep(500);
}
const lv = await J(`({ paused: m25d.engine.paused, set: m25d.engine.registry.plugins.get('village').settings?.leaveAfter, recs: m25d.engine.services.get('village').villagers().map(v => v.satisfaction + '/' + v.state), n: m25d.engine.services.get('village').villagers().length, left: window.__sig.filter(s => s === 'village:left').length })`);
ok('habitant négligé : il quitte le peuple', lv.n === before.n - 1 && lv.left >= 1, JSON.stringify(lv));

// ---------- Mode jeu + lien direct ?avatar=
await send('Page.navigate', { url: url + (url.includes('?') ? '&' : '?') + 'jeu=1&avatar=golem' }); await sleep(8000);
const kk = await J(`({ kiosk: document.body.classList.contains('kiosk'), mode: m25d.engine.mode, av: m25d.engine.services.get('avatar').id, open: m25d.engine.services.get('avatar').open, pow: !!document.querySelector('.m25d-touch .a-pow') && !document.querySelector('.m25d-touch .a-pow').hidden })`);
ok('mode jeu + ?avatar=golem : pas de fenêtre, golem direct', kk.kiosk && kk.mode === 'play' && kk.av === 'golem' && !kk.open, JSON.stringify(kk));
await shot('05-mode-jeu-golem');
const exc = logs.filter((l) => l.includes('[EXC]') || l.includes('[error]') || l.includes('log:error'));
ok('aucune erreur console', exc.length === 0, exc.slice(0, 5).join(' | '));
ws.close(); process.exit(0);
