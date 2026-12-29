// Scénario headless : mode jeu verrouillé (sortie par appui long), garde-fous anti-zoom, météorite (cratère, métal,
// dinosaures), mécha (fabrication, blindage, coup de zone, eau), bouton tactile Mécha.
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
const tp = (x, y, z) => ev(`(() => { const p = m25d.engine.findByTag('player'); p.position.set([${x},${y},${z}]); p.body.prev.set(p.position); p.body.velocity.fill(0); return true; })()`);
const ok = (label, cond, extra = '') => console.log(`${cond ? 'OK ' : 'ÉCHEC'} ${label} ${extra}`);
const center = async (sel) => JSON.parse(await ev(`(() => { const b = document.querySelector('${sel}'); if (!b) return 'null'; const r = b.getBoundingClientRect(); return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width }); })()`));
const mouse = (type, c) => send('Input.dispatchMouseEvent', { type, x: c.x, y: c.y, button: 'left', clickCount: 1 });

await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable'); await send('Network.enable'); await send('Network.setCacheDisabled', { cacheDisabled: true });
await send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 1024, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url }); await sleep(3000); await ev(`localStorage.clear()`); await send('Page.reload'); await sleep(7000);
const plugins = JSON.parse(await ev(`JSON.stringify([...m25d.engine.registry.plugins.values()].map(r => r.def.id + (r.errors.length ? '!' + r.errors.join(';') : '')))`));
ok('plugins chargés', ['meteor', 'mecha', 'kiosk'].every((p) => plugins.includes(p)) && !plugins.some((p) => p.includes('!')), plugins.join(','));

// ---------- Mode jeu
const kb = await center('#btn-kiosk');
ok('bouton « Mode jeu » dans la barre', !!kb);
await mouse('mousePressed', kb); await mouse('mouseReleased', kb); await sleep(800);
const k1 = JSON.parse(await ev(`JSON.stringify({ mode: m25d.engine.mode, kiosk: document.body.classList.contains('kiosk'), toolbar: getComputedStyle(document.querySelector('.toolbar')).display, panel: getComputedStyle(document.querySelector('.panel')).display, vpw: document.getElementById('viewport').getBoundingClientRect().width, exit: !document.querySelector('.m25d-kiosk-exit').hidden, cam: [m25d.engine.camera.minDistance, m25d.engine.camera.maxDistance] })`));
ok('mode jeu : Play, éditeur masqué, plein cadre', k1.mode === 'play' && k1.kiosk && k1.toolbar === 'none' && k1.panel === 'none' && k1.vpw > 1300 && k1.exit, JSON.stringify(k1));
await tap('F5'); await sleep(400);
ok('F5 verrouillé en mode jeu', (await ev(`m25d.engine.mode`)) === 'play');
await shot('01-mode-jeu');
const xb = await center('.m25d-kiosk-exit');
await mouse('mousePressed', xb); await sleep(700); await mouse('mouseReleased', xb); await sleep(300);
ok('appui bref sur ⚙ : on reste en mode jeu', await ev(`document.body.classList.contains('kiosk')`));
await mouse('mousePressed', xb); await sleep(1500);
const p = +(await ev(`getComputedStyle(document.querySelector('.m25d-kiosk-exit')).getPropertyValue('--p')`));
await shot('02-sortie-en-cours'); await sleep(2000); await mouse('mouseReleased', xb); await sleep(300);
const k2 = JSON.parse(await ev(`JSON.stringify({ kiosk: document.body.classList.contains('kiosk'), locked: m25d.engine.modeLocked, mode: m25d.engine.mode, stored: localStorage.getItem('m25d.kiosk') })`));
ok('appui long 3 s : retour au mode développeur', !k2.kiosk && !k2.locked && k2.stored === null && p > 0.3, `progression=${p} ${JSON.stringify(k2)}`);
await tap('F5'); await sleep(300);
ok('F5 de nouveau actif', (await ev(`m25d.engine.mode`)) === 'edit');
// Mode jeu mémorisé au rechargement
await ev(`localStorage.setItem('m25d.kiosk', '1')`); await send('Page.reload'); await sleep(7500);
ok('mode jeu rétabli au rechargement', (await ev(`document.body.classList.contains('kiosk') && m25d.engine.mode === 'play'`)) === true);
// Échap maintenu (repeat clavier)
await key('keyDown', 'Escape'); for (let i = 0; i < 16; i++) { await sleep(220); await send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'Escape', key: 'Escape', windowsVirtualKeyCode: 27, autoRepeat: true }); } await key('keyUp', 'Escape'); await sleep(300);
ok('Échap maintenu : sortie du mode jeu', (await ev(`document.body.classList.contains('kiosk')`)) === false);
// Garde-fous anti-zoom
const g = await ev(`(() => { const e = new Event('gesturestart', { cancelable: true, bubbles: true }); document.querySelector('.toolbar').dispatchEvent(e); return e.defaultPrevented; })()`);
ok('pincement de page bloqué (gesturestart hors de la vue)', g === true);
ok('double-tap : touch-action manipulation', (await ev(`getComputedStyle(document.body).touchAction`)) === 'manipulation');

// ---------- Météorite
if ((await ev(`m25d.engine.mode`)) !== 'play') { await tap('F5'); await sleep(600); }
await ev(`(() => { const i = m25d.engine.services.get('inventory'); i.add('pioche', 1); })()`);
const pp = JSON.parse(await ev(`JSON.stringify(Array.from(m25d.engine.findByTag('player').position))`));
const T = [Math.floor(pp[0]) + 6.5, 0, Math.floor(pp[2]) + 0.5];
const h0 = +(await ev(`m25d.engine.services.get('terrain').heightAt(${T[0]}, ${T[2]})`));
await ev(`window.__imp = null; m25d.engine.signals.on('meteor:impact', (d) => { window.__imp = d; })`);
await ev(`(() => { const p = m25d.engine.registry.plugins.get('meteor'); m25d.engine.registry.setSettings('meteor', { dinoChance: 1, trex: false }); return m25d.engine.services.get('meteor').call({ target: [${T[0]}, 0, ${T[2]}] }); })()`);
await ev(`m25d.engine.camera.targetDistance = 18`);
await sleep(3000); await shot('03-meteorite-chute');
// Temps moteur lent sous swiftshader : on attend l'impact (et la sortie des dinosaures), pas un délai fixe.
for (let i = 0; i < 60 && (await ev(`!window.__imp`)); i++) await sleep(400);
for (let i = 0; i < 20 && (await ev(`m25d.engine.findAllByTag('dino').length`)) === 0; i++) await sleep(400);
const imp = JSON.parse(await ev(`JSON.stringify(window.__imp)`));
const h1 = +(await ev(`m25d.engine.services.get('terrain').heightAt(${T[0]}, ${T[2]})`));
const chunks = +(await ev(`m25d.engine.findAllByTag('meteorite').length`));
const dinos = JSON.parse(await ev(`JSON.stringify(m25d.engine.findAllByTag('dino').map(e => e.name))`));
ok('impact : cratère creusé', imp && h1 < h0, `${h0} → ${h1}`);
ok('morceaux de météorite posés', chunks >= 3, String(chunks));
ok('dinosaures sortis de la météorite', dinos.length >= 1, dinos.join(','));
await shot('04-cratere-dinos');
// Miner un morceau → métal
const c0 = JSON.parse(await ev(`JSON.stringify(Array.from(m25d.engine.findAllByTag('meteorite')[0].position))`));
await ev(`m25d.engine.findAllByTag('dino').forEach(d => m25d.engine.removeEntity(d))`);
const metal0 = +(await ev(`m25d.engine.services.get('inventory').count('metal')`));
await tp(c0[0] + 0.6, c0[1] + 0.2, c0[2]); await sleep(300);
for (let i = 0; i < 4; i++) { await tap('KeyX'); await sleep(150); }
await sleep(300);
const metal1 = +(await ev(`m25d.engine.services.get('inventory').count('metal')`));
ok('miner la météorite donne du métal (X)', metal1 > metal0, `${metal0} → ${metal1}, morceaux restants ${await ev(`m25d.engine.findAllByTag('meteorite').length`)}`);

// ---------- Mécha
await ev(`(() => { const i = m25d.engine.services.get('inventory'); i.add('metal', 8); i.add('minerai', 4); i.add('bois', 4); })()`);
const craftOk = await ev(`(() => { const n = m25d.engine.registry.plugins.get('narrative'); return String(n.settings.recipes).includes('item mecha'); })()`);
ok('lot 6 : le mécha ne se fabrique plus (gagné contre le Grand Squelette)', !craftOk);
await ev(`m25d.engine.services.get('inventory').add('mecha', 1)`); await sleep(200);
const touchBtn = await ev(`(() => { const b = document.querySelector('.m25d-touch button[aria-label^="Monter dans le mécha"]'); return b ? !b.hidden : 'absent'; })()`);
ok('bouton tactile « Mécha » visible quand on en a un', touchBtn === true, String(touchBtn));
await tp(pp[0], pp[1] + 0.3, pp[2]); await sleep(400);
await tap('KeyN'); await sleep(500);
const m1 = JSON.parse(await ev(`(() => { const p = m25d.engine.findByTag('player'), m = m25d.engine.services.get('mecha'); return JSON.stringify({ active: m.active, armor: m.armor, anim: p.sprite.anim, size: p.sprite.size, hud: !document.querySelector('.m25d-mecha').hidden }); })()`));
ok('monter dans le mécha (N)', m1.active && m1.size[0] >= 2 && m1.anim.startsWith('mecha') && m1.hud, JSON.stringify(m1));
const hp0 = +(await ev(`m25d.engine.services.get('skills').hp`));
await ev(`(() => { const e = m25d.engine, p = e.findByTag('player'); e.services.get('skills').damagePlayer(3, [p.position[0] + 1, p.position[1], p.position[2]]); })()`); await sleep(200);
const m2 = JSON.parse(await ev(`JSON.stringify({ hp: m25d.engine.services.get('skills').hp, armor: m25d.engine.services.get('mecha').armor })`));
ok('le blindage encaisse, les cœurs restent', m2.hp === hp0 && m2.armor === m1.armor - 3, `${hp0} → ${JSON.stringify(m2)}`);
await key('keyDown', 'KeyD'); await sleep(500); await key('keyUp', 'KeyD');
await ev(`m25d.engine.camera.targetDistance = 9`); await sleep(700); await shot('05-mecha');
// Coup de poing de zone : deux raptors
await ev(`(() => { const e = m25d.engine, p = e.findByTag('player'), r = e.camera.rightXZ, f = p.sprite.flipX ? -1 : 1; const wb = e.services.get('world-builder'); window.__r = [0, 1].map(k => wb.spawn('raptor', [p.position[0] + r[0] * f * (1.2 + k * 0.6), p.position[1] + 0.2, p.position[2] + r[2] * f * (1.2 + k * 0.6) + k * 0.4], ['dino'])); })()`);
await sleep(150);
for (let i = 0; i < 2; i++) { await tap('KeyG'); await sleep(550); }
const alive = await ev(`window.__r.filter(e => m25d.engine.byId.has(e.id)).length`);
ok('coup de poing de zone : deux raptors vaincus', alive === 0, `restants ${alive}`);
await shot('06-coup-mecha');
// Le mécha ne nage pas
const lake = JSON.parse(await ev(`(() => { const w = m25d.engine.services.get('water'), t = m25d.engine.services.get('terrain'); for (let z = -90; z < 90; z++) for (let x = -90; x < 90; x++) { const l = w.levelAt(x + .5, z + .5); if (l !== null && l - t.heightAt(x + .5, z + .5) > 1.5) return JSON.stringify([x + .5, l, z + .5]); } return 'null'; })()`));
if (lake) {
  await tp(lake[0], lake[1] - 1.2, lake[2]); await sleep(500);
  ok('eau profonde : le pilote est éjecté', (await ev(`m25d.engine.services.get('mecha').active`)) === false);
} else ok('lac trouvé', false);
// Blindage à zéro : éjection
await tp(pp[0], pp[1] + 0.3, pp[2]); await sleep(500);
await ev(`m25d.engine.services.get('mecha').enter()`); await sleep(100);
const armorNow = +(await ev(`m25d.engine.services.get('mecha').armor`));
// Les coups sont espacés en temps de jeu (invulnérabilité de 1 s) : on frappe jusqu'à l'éjection.
for (let i = 0; i < Math.ceil(armorNow / 3) * 6 + 6 && (await ev(`m25d.engine.services.get('mecha').active`)); i++) { await ev(`(() => { const e = m25d.engine, p = e.findByTag('player'); e.services.get('skills').damagePlayer(3, [p.position[0] + 1, p.position[1], p.position[2]]); })()`); await sleep(420); }
ok('blindage à zéro : éjection et recharge', (await ev(`!m25d.engine.services.get('mecha').active && m25d.engine.services.get('mecha').armor === 0`)) === true);
// Sauvegarde / reprise en mécha
await ev(`m25d.engine.services.get('save').save('3')`);
const rec = JSON.parse(await ev(`localStorage.getItem('m25d.save.v1.3')`));
ok('état du mécha et des météorites dans la sauvegarde', !!(rec.state.mecha && rec.state.meteor), JSON.stringify({ mecha: rec.state.mecha, meteor: rec.state.meteor }));
await tap('F5'); await sleep(600);
ok('Stop : retour à l’édition', (await ev(`m25d.engine.mode`)) === 'edit' && (await ev(`m25d.engine.findByTag('player').sprite.size[0]`)) < 2);
const errs = logs.filter((l) => /\[EXC\]|\[error\]|\[log:error\]/.test(l));
ok('aucune erreur console', errs.length === 0, errs.slice(0, 6).join('\n'));
ws.close(); process.exit(0);
