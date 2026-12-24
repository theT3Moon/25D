// Scénario headless : bouclier au flanc + parade, sauvegarde / chargement de partie, pause, onglet Partie, Stop.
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
const VK2 = { KeyP: 80, KeyV: 86 }; Object.assign(VK, VK2);
const tp = (x, y, z) => ev(`(() => { const p = m25d.engine.findByTag('player'); p.position.set([${x},${y},${z}]); p.body.prev.set(p.position); p.body.velocity.fill(0); return true; })()`);
const state = () => ev(`(() => { const e = m25d.engine, p = e.findByTag('player'), t = e.services.get('terrain'); return JSON.stringify({ pos: Array.from(p.position, v => +v.toFixed(1)), hp: e.services.get('skills').hp, inv: e.services.get('inventory').all(), eq: e.services.get('equipment').equipped, h: window.__dig ? t.heightAt(window.__dig.cell[0], window.__dig.cell[1]) : null, volc: e.entities.filter(x => x.name.startsWith('volcan_')).length, bricks: e.entities.filter(x => x.name === 'brique_volcanique').length, ents: e.entities.length }); })()`);

await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable'); await send('Network.enable'); await send('Network.setCacheDisabled', { cacheDisabled: true });
await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 860, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url }); await sleep(3000); await ev(`localStorage.clear()`); await send('Page.reload'); await sleep(4500);
console.log('PLUGINS', await ev(`JSON.stringify([...m25d.engine.registry.plugins.values()].map(r => r.def.id + (r.errors.length ? '!' + r.errors.join(';') : '')))`));
const editHsum = await ev(`(() => { const t = m25d.engine.serializeScene().ext.terrain; return JSON.stringify(t).length; })()`);
await tap('F5'); await sleep(600);
await ev(`(() => { const i = m25d.engine.services.get('inventory'); i.add('bouclier', 1); i.add('pioche', 1); i.add('epee', 1); i.add('bois', 7); })()`);
await sleep(200);
// Bouclier au flanc puis levé
await tp(2, 0.05, 8); await ev(`m25d.engine.findByTag('player').sprite.flipX = false`); await tap('Digit1'); await sleep(300);
const shieldOff = () => ev(`(() => { const e = m25d.engine, s = e.findAllByTag('held').find(x => x.name === 'tenu_bouclier'); return JSON.stringify({ off: s.attach.offset.map(v => +v.toFixed(2)), size: Array.from(s.sprite.size) }); })()`);
console.log('SHIELD side', await shieldOff());
await ev(`m25d.engine.camera.targetDistance = 5`); await sleep(500); await shot('01-shield-side');
await ev(`(() => { const e = m25d.engine, s = e.services.get('skills'), p = e.findByTag('player'); const r = e.camera.rightXZ; s.damagePlayer(1, [p.position[0] + r[0], p.position[1], p.position[2] + r[2]]); })()`);
await sleep(150); console.log('SHIELD guard', await shieldOff()); await shot('02-shield-guard');
await sleep(400); console.log('SHIELD back', await shieldOff());
await ev(`m25d.engine.camera.targetDistance = 13`);
// État à sauvegarder : creuser, se blesser, réveiller le volcan
await tap('Digit3'); await sleep(100);
await tp(-4, 0.05, -1.5); await ev(`(() => { const e = m25d.engine, p = e.findByTag('player'); const r = e.camera.rightXZ; p.position.set([-4 - r[0] * 0.95, 0.05, -0.5 - r[2] * 0.95]); p.body.prev.set(p.position); p.sprite.flipX = false; })()`);
await ev(`m25d.engine.signals.on('hero:dig', (d) => { window.__dig = d; })`); await sleep(200); await tap('KeyV'); await sleep(300);
console.log('DIG', await ev(`JSON.stringify(window.__dig)`));
await ev(`(() => { const e = m25d.engine, s = e.services.get('skills'), p = e.findByTag('player'); s.damagePlayer(2, [p.position[0] - 1, 0, p.position[2]]); })()`);
await ev(`m25d.engine.signals.emit('volcano:wake', {})`); await sleep(9000);
const before = await state(); console.log('AVANT', before);
// Menu : P met en pause
await tap('KeyP'); await sleep(300);
const t0 = +(await ev(`m25d.engine.time`)); await sleep(600); const t1 = +(await ev(`m25d.engine.time`));
console.log('MENU open', await ev(`!document.querySelector('.m25d-save').hidden`), 'paused', await ev(`m25d.engine.paused`), 'temps figé', t0 === t1);
await shot('03-menu');
// Clic « Sauver » de l'emplacement 1
const c = JSON.parse(await ev(`(() => { const b = [...document.querySelectorAll('.m25d-save .slot')][1].querySelector('button'); const r = b.getBoundingClientRect(); return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2, t: b.textContent }); })()`));
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: c.x, y: c.y, button: 'left', clickCount: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: c.x, y: c.y, button: 'left', clickCount: 1 });
await sleep(300);
console.log('SAVE click', c.t, await ev(`document.querySelector('.m25d-save .msg').textContent`), '| slot1', await ev(`document.querySelectorAll('.m25d-save .slot')[1].querySelector('.meta').textContent`));
await shot('04-saved');
await tap('Escape'); await sleep(200);
console.log('MENU closed', await ev(`document.querySelector('.m25d-save').hidden`), 'paused', await ev(`m25d.engine.paused`));
const savedPos = JSON.parse(before).pos;
// Tout changer puis recharger
await ev(`(() => { const i = m25d.engine.services.get('inventory'); i.add('bois', 30); i.add('pioche', -1); })()`);
await tp(6, 0.05, 6); await sleep(1500);
await ev(`m25d.engine.services.get('save').load('1')`); await sleep(500);
const after = await state(); console.log('APRÈS', after);
const A = JSON.parse(after), B = JSON.parse(before);
console.log('CHECK inv', JSON.stringify(A.inv) === JSON.stringify(B.inv), 'hp', A.hp === B.hp, 'eq', A.eq === B.eq, 'terrain', A.h === B.h, 'volcan parts', A.volc, 'bricks', A.bricks, '/', B.bricks, 'pos', Math.hypot(A.pos[0] - savedPos[0], A.pos[2] - savedPos[2]) < 0.6);
console.log('VOLCAN state', await ev(`(() => { const v = m25d.engine.entities.find(e => e.components.some(c => c.type === 'Volcano')); const i = v.components.findIndex(c => c.type === 'Volcano'); return JSON.stringify(v.runtime.instances[i].saveState()); })()`));
await sleep(1500); await shot('05-loaded');
// Sauvegarde auto au masquage de la page
await ev(`(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); delete document.visibilityState; })()`);
console.log('AUTO', await ev(`!!m25d.engine.services.get('save').read('auto')`));
// Stop : scène éditée intacte
await tap('F5'); await sleep(600);
console.log('STOP mode', await ev(`m25d.engine.mode`), 'terrain identique', (await ev(`JSON.stringify(m25d.engine.serializeScene().ext.terrain).length`)) === editHsum, 'volcan_ en édition', await ev(`m25d.engine.entities.filter(x => x.name.startsWith('volcan_')).length`));
// Onglet Partie en mode Edit → Charger l'emplacement 1 lance Play
await ev(`m25d.engine.ui.showTab('partie')`); await sleep(200); await shot('06-tab');
await ev(`[...document.querySelectorAll('.m25d-save-tab .slot')][1].querySelectorAll('button')[1].click()`); await sleep(700);
const tabLoad = JSON.parse(await state());
console.log('TAB load mode', await ev(`m25d.engine.mode`), 'inv ok', JSON.stringify(tabLoad.inv) === JSON.stringify(B.inv), 'hp', tabLoad.hp);
await tap('F5'); await sleep(400);
// Import d'un fichier invalide → message d'erreur
console.log('--- console ---'); for (const l of logs) if (!/GPU stall|swiftshader/i.test(l)) console.log(l);
ws.close(); process.exit(0);
