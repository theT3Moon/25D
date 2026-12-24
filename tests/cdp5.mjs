// Scénario tactile (tablette émulée) : manche, boutons, dialogue, pincement, orbite, plein cadre, gestes en Edit.
import fs from 'node:fs';
const url = process.argv[2]; const out = process.argv[3];
const tabs = await (await fetch('http://127.0.0.1:9222/json/new?' + encodeURIComponent('about:blank'), { method: 'PUT' })).json();
const ws = new WebSocket(tabs.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const pending = new Map(); const logs = [];
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type !== 'log') logs.push(`[${m.params.type}] ` + m.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
  if (m.method === 'Runtime.exceptionThrown') logs.push('[EXC] ' + JSON.stringify(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
  if (m.method === 'Log.entryAdded') logs.push(`[log:${m.params.entry.level}] ${m.params.entry.text}`);
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) return 'EXC ' + r.result.exceptionDetails.exception?.description; return r.result?.result?.value; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(`${out}/${name}.png`, Buffer.from(r.result.data, 'base64')); };
const touch = (type, pts) => send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p, i) => ({ x: p[0], y: p[1], id: p[2] ?? i, radiusX: 4, radiusY: 4, force: 1 })) });
const center = async (sel) => JSON.parse(await ev(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]); })()`));
const tapAt = async ([x, y]) => { await touch('touchStart', [[x, y]]); await sleep(60); await touch('touchEnd', []); await sleep(150); };
const player = () => ev(`(() => { const p = m25d.engine.findByTag('player'); return JSON.stringify({ pos: Array.from(p.position, v => +v.toFixed(2)), v: Array.from(p.body.velocity, v => +v.toFixed(2)), anim: p.sprite.anim }); })()`);

await send('Network.enable'); await send('Network.setCacheDisabled', { cacheDisabled: true }); await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1180, height: 820, deviceScaleFactor: 2, mobile: true });
await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await send('Page.navigate', { url }); await sleep(3500);
await ev(`localStorage.clear()`); await send('Page.reload'); await sleep(4500);
console.log('COARSE', await ev(`matchMedia('(any-pointer: coarse)').matches`), 'PLUGIN', await ev(`!!m25d.engine.registry.plugins.get('touch')`));
await tapAt(await center('#btn-play')); await sleep(500);
console.log('MODE', await ev(`m25d.engine.mode`), 'UI', await ev(`JSON.stringify({ visible: m25d.engine.services.get('touch').visible, body: document.body.classList.contains('touch-ui') })`));
await shot('01-play-touch');
// Manche : pouce posé dans la zone gauche puis poussé vers le haut (= avant caméra)
const p0 = JSON.parse(await player());
await touch('touchStart', [[180, 620, 1]]); await sleep(50);
for (let k = 1; k <= 6; k++) { await touch('touchMove', [[180, 620 - k * 10, 1]]); await sleep(16); }
await sleep(250);
console.log('STICK', await ev(`JSON.stringify(m25d.engine.input.stick)`), await player());
await shot('02-stick');
await sleep(600);
await touch('touchEnd', []); await sleep(300);
const p1 = JSON.parse(await player());
console.log('MOVED', Math.hypot(p1.pos[0] - p0.pos[0], p1.pos[2] - p0.pos[2]).toFixed(2), 'stick après', await ev(`JSON.stringify(m25d.engine.input.stick)`));
// Saut
const jump = await center('.m25d-touch button.big');
await touch('touchStart', [[jump[0], jump[1], 2]]); await sleep(120);
console.log('JUMP', await player());
await touch('touchEnd', []); await sleep(600);
// Action : désactivé loin du PNJ, actif près
console.log('ACT loin disabled', await ev(`document.querySelector('.m25d-touch .a-act').disabled`));
const yaw0 = +(await ev(`m25d.engine.camera.targetYaw`));
await ev(`(() => { const p = m25d.engine.findByTag('player'); p.position.set([-3, 0.05, 0]); p.body.prev.set(p.position); p.body.velocity.fill(0); })()`); await sleep(500);
console.log('ACT près disabled', await ev(`document.querySelector('.m25d-touch .a-act').disabled`));
await tapAt(await center('.m25d-touch .a-act')); await sleep(400);
console.log('DIALOGUE', await ev(`(document.querySelector('.m25d-bubble, [class*=bubble]')?.textContent || '').slice(0, 60)`), 'yaw inchangé', +(await ev(`m25d.engine.camera.targetYaw`)) === yaw0);
await shot('03-dialogue');
for (let i = 0; i < 9; i++) { await tapAt(await center('.m25d-touch .a-act')); await sleep(250); }
// Récolte arbre_1
await ev(`(() => { const p = m25d.engine.findByTag('player'); p.position.set([-9.6, 0.05, -2]); p.body.prev.set(p.position); p.body.velocity.fill(0); })()`); await sleep(300);
for (let i = 0; i < 3; i++) await tapAt(await center('.m25d-touch .a-harv'));
console.log('INV', await ev(`JSON.stringify(m25d.engine.services.get('inventory').all())`));
// Creuser / Bâtir au doigt
const hcell = `(() => { const e = m25d.engine, p = e.findByTag('player'), t = e.services.get('terrain'); const r = e.camera.rightXZ; const f = p.sprite.flipX ? [-r[0], -r[2]] : [r[0], r[2]]; return t.heightAt(p.position[0] + f[0] * 0.95, p.position[2] + f[1] * 0.95); })()`;
await ev(`(() => { const p = m25d.engine.findByTag('player'); p.position.set([-6, 0.05, 2]); p.body.prev.set(p.position); p.body.velocity.fill(0); })()`); await sleep(300);
const hb = await ev(hcell);
await tapAt(await center('.m25d-touch .a-dig')); await sleep(300);
const hd = await ev(hcell);
await tapAt(await center('.m25d-touch .a-build')); await sleep(300);
console.log('TOUCH DIG/BUILD', hb, '→', hd, '→', await ev(hcell));
// Partie : le bouton ouvre le menu de sauvegarde (pause), un second appui le ferme
await tapAt(await center('.m25d-touch .row button[aria-label^="Sauvegarder"]')); await sleep(300);
const sv1 = await ev(`JSON.stringify({ open: !document.querySelector('.m25d-save').hidden, paused: m25d.engine.paused })`);
const sb = await center('.m25d-save .slot:nth-child(3) button'); await tapAt(sb); await sleep(300);
const svMsg = await ev(`document.querySelector('.m25d-save .msg').textContent`);
await tapAt(await center('.m25d-save .foot button:last-child')); await sleep(300);
console.log('TOUCH PARTIE', sv1, svMsg, 'fermé', await ev(`document.querySelector('.m25d-save').hidden && !m25d.engine.paused`));
// Atelier
await tapAt(await center('.m25d-touch .row button[aria-label^="Ouvrir l’atelier"]')); await sleep(300);
console.log('CRAFT panel', await ev(`!document.querySelector('.m25d-craft').hidden`), 'pos', await ev(`JSON.stringify(document.querySelector('.m25d-craft').getBoundingClientRect())`));
await shot('04-craft');
await tapAt(await center('.m25d-touch .row button[aria-label^="Ouvrir l’atelier"]'));
// Rotation caméra bouton
await tapAt(await center('.m25d-touch .row button[aria-label^="Pivoter la caméra à gauche"]'));
console.log('ROT', (+(await ev(`m25d.engine.camera.targetYaw`)) - yaw0).toFixed(3));
// Orbite 1 doigt côté droit du canvas + pincement 2 doigts
const vp = JSON.parse(await ev(`JSON.stringify(m25d.engine.renderer.cssViewport)`));
const cx = vp.x + vp.w * 0.7, cy = vp.y + vp.h * 0.35;
const y1 = +(await ev(`m25d.engine.camera.targetYaw`));
await touch('touchStart', [[cx, cy, 5]]); for (let k = 1; k <= 5; k++) { await touch('touchMove', [[cx + k * 20, cy, 5]]); await sleep(16); } await touch('touchEnd', []);
console.log('ORBIT 1 doigt', (+(await ev(`m25d.engine.camera.targetYaw`)) - y1).toFixed(3));
const d0 = +(await ev(`m25d.engine.camera.targetDistance`));
console.log('PINCH targets', await ev(`JSON.stringify([document.elementFromPoint(${cx - 40}, ${cy})?.className, document.elementFromPoint(${cx + 40}, ${cy})?.className, document.querySelector('.m25d-craft').hidden])`), cx, cy);
await touch('touchStart', [[cx - 40, cy, 6], [cx + 40, cy, 7]]); await sleep(30);
for (let k = 1; k <= 5; k++) { await touch('touchMove', [[cx - 40 - k * 15, cy, 6], [cx + 40 + k * 15, cy, 7]]); await sleep(16); }
await touch('touchEnd', []); await sleep(100);
console.log('PINCH distance', d0.toFixed(2), '→', (+(await ev(`m25d.engine.camera.targetDistance`))).toFixed(2));
// Plein cadre
const w0 = vp.w;
await tapAt(await center('.m25d-touch .row button[aria-label^="Plein cadre"]')); await sleep(400);
console.log('FOCUS', w0, '→', await ev(`m25d.engine.renderer.cssViewport.w`), 'panel', await ev(`getComputedStyle(document.querySelector('.panel')).display`));
await shot('05-focus');
// Retour Edit (bouton Play/Stop non visible en plein cadre ? la barre d'outils reste)
await tapAt(await center('#btn-play')); await sleep(500);
console.log('EDIT', await ev(`m25d.engine.mode`), 'touch UI', await ev(`m25d.engine.services.get('touch').visible`), 'focus retiré', await ev(`!document.querySelector('.app').classList.contains('game-focus')`));
// Edit : tap = sélection, 2 doigts = orbite + zoom sans sélectionner
const vp2 = JSON.parse(await ev(`JSON.stringify(m25d.engine.renderer.cssViewport)`));
const tgt = JSON.parse(await ev(`(() => { const e = m25d.engine; for (const a of e.entities) { if (a.kind !== 'actor' || a.transient) continue; const s = e.worldToScreen([a.position[0], a.position[1] + 0.4, a.position[2]]); if (s.visible && e.pick(s.x, s.y) === a) return JSON.stringify({ name: a.name, x: s.x, y: s.y }); } return 'null'; })()`));
await tapAt([tgt.x, tgt.y]);
console.log('SELECT tap', tgt.name, '→', await ev(`m25d.engine.selection?.name`));
await sleep(400);
const y2 = +(await ev(`m25d.engine.camera.targetYaw`)); const sel0 = await ev(`m25d.engine.selection?.name`);
const ex = vp2.x + vp2.w * 0.5, ey = vp2.y + vp2.h * 0.5;
await touch('touchStart', [[ex - 50, ey, 8]]); await sleep(20); await touch('touchStart', [[ex - 50, ey, 8], [ex + 50, ey, 9]]);
for (let k = 1; k <= 5; k++) { await touch('touchMove', [[ex - 50 + k * 12, ey, 8], [ex + 50 + k * 12, ey, 9]]); await sleep(16); }
await touch('touchEnd', []); await sleep(100);
console.log('EDIT 2 doigts yaw', (+(await ev(`m25d.engine.camera.targetYaw`)) - y2).toFixed(3), 'sélection conservée', sel0 === await ev(`m25d.engine.selection?.name`), 'pos ancien', await ev(`JSON.stringify(Array.from(m25d.engine.findByTag('npc').position))`));
await shot('06-edit');
console.log('--- console ---\n' + logs.join('\n'));
ws.close();
