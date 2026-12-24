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
await send('Page.navigate', { url }); await sleep(3500);
await ev(`localStorage.clear()`);
await send('Page.reload'); await sleep(4500);
console.log('PLUGINS', await ev(`JSON.stringify([...m25d.engine.registry.plugins.values()].map(r => r.def.id + (r.errors.length ? '!' + r.errors.join(';') : '')))`));
console.log('TABS', await ev(`JSON.stringify([...document.querySelectorAll('[role=tab]')].map(t => t.textContent))`));
console.log('SCENE', await ev(`JSON.stringify({ ents: m25d.engine.entities.length, terrain: m25d.engine.findAllByTag('terrain').length, water: m25d.engine.findAllByTag('water').length, services: [...m25d.engine.services.keys()], stats: document.getElementById('stats')?.textContent })`));
await shot('01-edit');
// Guide
await ev(`m25d.editor.showTab('guide')`); await sleep(800);
console.log('GUIDE', await ev(`JSON.stringify({ steps: document.querySelectorAll('.guide-steps li').length, h: document.querySelectorAll('.guide-doc h2').length, toc: document.querySelectorAll('.guide-toc button').length, card: document.querySelector('.guide-card')?.textContent.slice(0, 80) })`));
await shot('02-guide');
// Sélection (étape 1)
await ev(`m25d.engine.select(m25d.engine.entities.find(e => e.name === 'ancien'))`);
// Terrain : pinceau Montagne + clic dans la vue
await ev(`m25d.editor.showTab('terrain')`); await sleep(300);
await ev(`[...document.querySelectorAll('.btn.tool')].find(b => b.textContent.includes('Montagne')).click()`);
const pt = JSON.parse(await ev(`JSON.stringify(m25d.engine.renderer.cssViewport)`));
const [mx, my] = [pt.x + pt.w * 0.5, pt.y + pt.h * 0.42];
const hsum = `(() => { const t = m25d.engine.services.get('terrain'); let s = 0; for (let x = -15.5; x < 16; x++) for (let z = -15.5; z < 16; z++) s += t.heightAt(x, z); return +s.toFixed(1); })()`;
console.log('BRUSH AT', mx, my, 'Σh avant', await ev(hsum));
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mx, y: my });
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: mx, y: my, button: 'left', clickCount: 1 }); await sleep(120);
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: mx, y: my, button: 'left', clickCount: 1 }); await sleep(300);
console.log('Σh après', await ev(hsum));
await shot('03-mountain');
await tap('Escape');
// Studio
await ev(`m25d.editor.showTab('studio')`); await sleep(300);
console.log('STUDIO', await ev(`JSON.stringify({ prefabs: m25d.engine.services.get('studio').prefabs().map(p => p.id), placed: !!m25d.engine.services.get('studio').place('rocher') })`));
await shot('04-studio');
// Play
await tap('F5'); await sleep(800);
console.log('MODE', await ev(`m25d.engine.mode`), 'BANNER', await ev(`document.querySelector('.m25d-banner')?.textContent`));
// Récolte bois : arbre_1 (-10.5, 0, -2)
await tp(-9.6, 0.05, -2); await sleep(200);
for (let i = 0; i < 3; i++) await tap('KeyX');
console.log('INV bois', await inv());
// pierre : rocher_0 (-3,0,4.5)
await tp(-2.2, 0.05, 4.5); await sleep(200);
for (let i = 0; i < 3; i++) await tap('KeyX');
await tp(-9.6, 0.05, -2); await sleep(200); // second arbre? même arbre épuisé → arbre_6 (-11,0,2.5)
await tp(-10.2, 0.05, 2.5); await sleep(200);
for (let i = 0; i < 3; i++) await tap('KeyX');
console.log('INV pierre+bois', await inv());
await shot('05-harvest');
// Craft hache
await tp(-6, 0.05, 3); await sleep(200);
await tap('KeyC'); await sleep(200); await tap('Digit1'); await sleep(400);
console.log('CRAFT', await inv(), 'BANNER', await ev(`document.querySelector('.m25d-banner')?.textContent`));
await shot('06-craft');
await tap('KeyC');
// Nage
await tp(6, 0.6, -6); await sleep(1500);
console.log('SWIM', await p(), 'water', await ev(`m25d.engine.services.get('water').levelAt(6,-6)`));
await shot('07-swim');
// Escalade : mur_lierre (1, 1.5, -6), face sud z = -5.5 ; joueur à z -5.1 poussant vers -z
await tp(1, 0.05, -5.05); await sleep(300);
// Combinaison de 1 ou 2 touches dont la direction monde est la plus proche de -z.
const combo = JSON.parse(await ev(`(() => { const c = m25d.engine.camera, f = c.forwardXZ, r = c.rightXZ;
  const K = { KeyW: [f[0], f[2]], KeyS: [-f[0], -f[2]], KeyD: [r[0], r[2]], KeyA: [-r[0], -r[2]] };
  let best = null, bs = -9; const ks = Object.keys(K);
  for (let i = 0; i < 4; i++) for (let j = i; j < 4; j++) { const a = K[ks[i]], b = i === j ? [0, 0] : K[ks[j]]; const x = a[0] + b[0], z = a[1] + b[1]; const l = Math.hypot(x, z) || 1; const sc = -z / l; if (sc > bs) { bs = sc; best = i === j ? [ks[i]] : [ks[i], ks[j]]; } }
  return JSON.stringify(best); })()`));
await ev(`(() => { const e = m25d.engine, p = e.findByTag('player'); window.__log = []; const f = () => { const b = p.body; window.__log.push([+p.position[1].toFixed(2), +b.velocity[1].toFixed(2), +b.velocity[0].toFixed(2), +b.velocity[2].toFixed(2), b.wallBox ? (b.wallBox.owner && b.wallBox.owner.name) : '-', b.wallAxis, p.runtime.moveState || '', p.runtime.animLock || '', b.onGround ? 'G' : '', b.gravityScale]); if (window.__log.length < 150) requestAnimationFrame(f); }; requestAnimationFrame(f); })()`);
for (const c of combo) await key('keyDown', c);
let climbSeen = null;
for (let t = 0; t < 12; t++) { await sleep(100); const s = JSON.parse(await p()); if (s.state === 'climb' && !climbSeen) { climbSeen = s; await shot('08-climb'); } }
console.log('CLIMB', combo, JSON.stringify(climbSeen));
await sleep(800); for (const c of combo) await key('keyUp', c); await sleep(300);
console.log('CLIMB fin', await p()); console.log((await ev(`JSON.stringify(window.__log)`)).replace(/\],\[/g, ']\n['));
// Séisme via la faille (zone)
console.log('fragile avant', await ev(`m25d.engine.findAllByTag('fragile').length`));
await tp(9, 0.05, 6.5); await sleep(1200);
await shot('09-quake');
await sleep(3000);
console.log('fragile après', await ev(`m25d.engine.findAllByTag('fragile').length`), 'debris', await ev(`m25d.engine.findAllByTag('debris').length`));
// Compétences
await tap('KeyK'); await sleep(200);
console.log('SKILLS', await ev(`JSON.stringify(Object.keys(m25d.engine.services.get('skills').list()).map(k => k + ':' + m25d.engine.services.get('skills').level(k) + '/' + m25d.engine.services.get('skills').xp(k)))`));
await shot('10-skills');
console.log('GUIDE PROGRESS', await ev(`JSON.stringify(m25d.engine.services.get('guide').progress())`));
console.log('FPS', await ev(`document.getElementById('stats')?.textContent`));
await tap('F5'); await sleep(500);
console.log('STOP', await ev(`JSON.stringify({ mode: m25d.engine.mode, ents: m25d.engine.entities.length, fragile: m25d.engine.findAllByTag('fragile').length, terrain: m25d.engine.findAllByTag('terrain').length, hsum: ${hsum} })`));
// Sérialisation : ext présent
console.log('EXT', await ev(`JSON.stringify(Object.keys(m25d.engine.serializeScene().ext || {}))`));
await shot('11-stop');
console.log('--- console ---\n' + logs.filter((l) => !l.includes('GPU stall')).join('\n'));
ws.close();
