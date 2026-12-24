// Scénario headless requête 3 : terrain, studio, guide, récolte, craft, nage, escalade, séisme, Stop.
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
const tp = (x, y, z) => ev(`(() => { const p = m25d.engine.findByTag('player'); p.position.set([${x},${y},${z}]); p.body.prev.set(p.position); p.body.velocity.fill(0); return true; })()`);
const inv = () => ev(`JSON.stringify(m25d.engine.services.get('inventory')?.all())`);
const p = () => ev(`(() => { const p = m25d.engine.findByTag('player'); return JSON.stringify({ pos: Array.from(p.position, v => +v.toFixed(2)), state: p.runtime.moveState, anim: p.sprite.anim }); })()`);
// Touche qui pousse le joueur vers la direction monde (dx, dz) selon la caméra.
const dirKey = (dx, dz) => ev(`(() => { const c = m25d.engine.camera; const f = c.forwardXZ, r = c.rightXZ; const s = [['KeyW', f[0]*${dx}+f[2]*${dz}], ['KeyS', -(f[0]*${dx}+f[2]*${dz})], ['KeyD', r[0]*${dx}+r[2]*${dz}], ['KeyA', -(r[0]*${dx}+r[2]*${dz})]]; s.sort((a,b)=>b[1]-a[1]); return s[0][0]; })()`);

await send('Network.enable'); await send('Network.setCacheDisabled', { cacheDisabled: true }); await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 860, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url }); await sleep(3000); await ev(`localStorage.clear()`); await send('Page.reload'); await sleep(4500);
console.log('PLUGINS', await ev(`JSON.stringify([...m25d.engine.registry.plugins.values()].map(r => r.def.id + (r.errors.length ? '!' + r.errors.join(';') : '')))`));
await tap('F5'); await sleep(600);
const hp = () => ev(`(() => { const s = m25d.engine.services.get('skills'); return JSON.stringify({ hp: s.hp, max: s.maxHp, dead: s.dead, hearts: document.querySelector('.m25d-hp').textContent.slice(0, 12) }); })()`);
console.log('HP', await hp());
// Outils : donner les ingrédients et fabriquer via l'atelier (touches)
await ev(`(() => { const i = m25d.engine.services.get('inventory'); i.add('bois', 10); i.add('minerai', 10); i.add('pierre', 3); i.add('gelee', 4); })()`);
await tp(2, 0.05, 8); await sleep(200);
await tap('KeyC'); await sleep(150);
for (const d of ['Digit3', 'Digit4', 'Digit2', 'Digit5']) { await tap(d); await sleep(150); } // épée, bouclier, pioche, baguette
await tap('KeyC'); await sleep(200);
console.log('EQUIP', await ev(`JSON.stringify({ eq: m25d.engine.services.get('equipment').equipped, owned: m25d.engine.services.get('equipment').owned(), bar: document.querySelectorAll('.m25d-bar button').length, held: m25d.engine.findAllByTag('held').map(e => e.sprite.anim) })`));
await tap('Digit1'); await sleep(200);
const heldPos = await ev(`(() => { const p = m25d.engine.findByTag('player'), h = m25d.engine.findAllByTag('held').find(e => e.name === 'tenu_main'); return JSON.stringify({ eq: m25d.engine.services.get('equipment').equipped, anim: h.sprite.anim, d: +Math.hypot(h.renderPosition[0] - p.renderPosition[0], h.renderPosition[2] - p.renderPosition[2]).toFixed(2), dy: +(h.renderPosition[1] - p.renderPosition[1]).toFixed(2) }); })()`);
console.log('HELD', heldPos);
await shot('01-equip');
// Baguette : viser un slime
await tap('Digit2'); await sleep(150);
const slime = JSON.parse(await ev(`JSON.stringify(Array.from(m25d.engine.findAllByTag('enemy')[0].position))`));
await ev(`(() => { const e = m25d.engine, p = e.findByTag('player'); const s = e.findAllByTag('enemy')[0]; const r = e.camera.rightXZ; p.position.set([s.position[0] - r[0] * 3, 0.05, s.position[2] - r[2] * 3]); p.body.prev.set(p.position); p.body.velocity.fill(0); p.sprite.flipX = false; })()`);
await sleep(150);
const enemies0 = +(await ev(`m25d.engine.findAllByTag('enemy').length`));
for (let k = 0; k < 4; k++) { await ev(`(() => { const e = m25d.engine, p = e.findByTag('player'); const s = e.findAllByTag('enemy')[0]; if (!s) return; const r = e.camera.rightXZ; p.position.set([s.position[0] - r[0] * 2.5, 0.05, s.position[2] - r[2] * 2.5]); p.body.prev.set(p.position); p.body.velocity.fill(0); p.sprite.flipX = false; })()`); await tap('KeyG'); await sleep(250); if (k === 0) await shot('02-bolt'); await sleep(350); }
console.log('WAND kills', enemies0 - +(await ev(`m25d.engine.findAllByTag('enemy').length`)), 'pickups', await ev(`m25d.engine.findAllByTag('heart-pickup').length`));
// Bouclier : coup de face bloqué, de dos encaissé
const blk = await ev(`(() => { const e = m25d.engine, s = e.services.get('skills'), p = e.findByTag('player'); const r = e.camera.rightXZ; p.sprite.flipX = false; const h0 = s.hp; s.damagePlayer(1, [p.position[0] + r[0], p.position[1], p.position[2] + r[2]]); const h1 = s.hp; return JSON.stringify({ h0, front: h1 }); })()`);
await sleep(500);
const blk2 = await ev(`(() => { const e = m25d.engine, s = e.services.get('skills'), p = e.findByTag('player'); const r = e.camera.rightXZ; p.sprite.flipX = false; s.damagePlayer(1, [p.position[0] - r[0], p.position[1], p.position[2] - r[2]]); return s.hp; })()`);
console.log('SHIELD', blk, 'dos →', blk2);
// Creuser / construire
await tp(-4, 0.05, -1.5); await sleep(300);
const cellInfo = `(() => { const e = m25d.engine, p = e.findByTag('player'), t = e.services.get('terrain'); const r = e.camera.rightXZ; const f = p.sprite.flipX ? [-r[0], -r[2]] : [r[0], r[2]]; const x = p.position[0] + f[0] * 0.95, z = p.position[2] + f[1] * 0.95; return JSON.stringify({ h: t.heightAt(x, z), inv: e.services.get('inventory').all().terre || 0 }); })()`;
console.log('DIG avant', await ev(cellInfo));
await tap('KeyV'); await sleep(300); await tap('KeyV'); await sleep(300);
console.log('DIG après', await ev(cellInfo));
await shot('03-dig');
await tap('KeyB'); await sleep(300);
console.log('BUILD après', await ev(cellInfo));
// Mort par la lave : bloc de lave sous le joueur
await ev(`(() => { const e = m25d.engine; e.createEntity({ kind: 'block', name: 'lave_test', position: [4, 0.25, 7], size: [2, 0.5, 2], tiles: [15, 15, 15] }); })()`);
await tp(4, 0.6, 7); await sleep(4200);
console.log('LAVA', await hp(), await ev(`m25d.engine.findByTag('player').sprite.anim`));
await shot('04-molten');
await sleep(3000);
console.log('REVIVE', await hp(), await ev(`m25d.engine.findByTag('player').sprite.anim`), await ev(`JSON.stringify(Array.from(m25d.engine.findByTag('player').position, v => +v.toFixed(1)))`));
// Mort par le froid puis par les coups (os)
await ev(`(() => { const e = m25d.engine; e.createEntity({ kind: 'block', name: 'glace_test', position: [-4, 0.25, 7], size: [2, 0.5, 2], tiles: [11, 11, 11], tags: ['freezing'], tint: '#bfe8ff' }); })()`);
await tp(-4, 0.6, 7); await sleep(6800);
console.log('ICE', await ev(`m25d.engine.findByTag('player').sprite.anim`));
await shot('05-frozen');
await sleep(3000);
await tp(0, 0.05, 4); await sleep(1300);
await ev(`(() => { const s = m25d.engine.services.get('skills'), p = m25d.engine.findByTag('player'); for (let k = 0; k < 6; k++) { s.damagePlayer(1, null); } })()`);
await sleep(100);
for (let k = 0; k < 6; k++) { await ev(`m25d.engine.services.get('skills').damagePlayer(1, null)`); await sleep(1100); }
console.log('BONES', await hp(), await ev(`m25d.engine.findByTag('player').sprite.anim`));
await shot('06-bones');
await sleep(3000);
await tap('F5'); await sleep(400);
console.log('STOP', await ev(`JSON.stringify({ mode: m25d.engine.mode, held: m25d.engine.findAllByTag('held').length, proj: m25d.engine.findAllByTag('projectile').length })`));
console.log('--- console ---\n' + logs.filter((l) => !l.includes('GPU stall')).join('\n'));
ws.close();
