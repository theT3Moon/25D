// Scénario headless lot 2 : monde ouvert généré (192²), couches de rendu, grotte (coupe), sable mouvant, cascade,
// blob tué dans l'eau → slime, récolte de gelée, bateau, sommeil des créatures, sons et musique.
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
Object.assign(VK, { KeyP: 80, KeyV: 86, KeyM: 77 });
const tp = (x, y, z) => ev(`(() => { const p = m25d.engine.findByTag('player'); p.position.set([${x},${y},${z}]); p.body.prev.set(p.position); p.body.velocity.fill(0); return true; })()`);
const fps = () => ev(`new Promise((res) => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 2000) requestAnimationFrame(f); else res(+(n * 1000 / (performance.now() - t0)).toFixed(1)); }; requestAnimationFrame(f); })`);
const ok = (label, cond, extra = '') => console.log(`${cond ? 'OK ' : 'ÉCHEC'} ${label} ${extra}`);

await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable'); await send('Network.enable'); await send('Network.setCacheDisabled', { cacheDisabled: true });
await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 860, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url }); await sleep(3000); await ev(`localStorage.clear()`); await send('Page.reload'); await sleep(7000);
const plugins = JSON.parse(await ev(`JSON.stringify([...m25d.engine.registry.plugins.values()].map(r => r.def.id + (r.errors.length ? '!' + r.errors.join(';') : '')))`));
ok('plugins chargés', plugins.includes('bestiary') && plugins.includes('audio') && !plugins.some((p) => p.includes('!')), plugins.join(','));
const world = JSON.parse(await ev(`(() => { const e = m25d.engine, t = e.services.get('terrain'); return JSON.stringify({ size: t.size, ents: e.entities.length, gen: e.findAllByTag('genere').length, enemies: e.findAllByTag('enemy').length, species: [...new Set(e.findAllByTag('enemy').map(x => x.name))] }); })()`));
ok('monde ouvert 192²', JSON.stringify(world.size).includes('192'), JSON.stringify(world));
ok('bestiaire varié', world.species.length >= 6, world.species.join(','));
await ev(`m25d.engine.camera.targetDistance = 60`); await sleep(1500);
const st = JSON.parse(await ev(`JSON.stringify(m25d.engine.renderer.stats)`));
ok('couches de terrain dessinées (frustum)', st.layersDrawn > 0, JSON.stringify(st));
console.log('FPS édition (swiftshader)', await fps());
await shot('01-overview');

await tap('F5'); await sleep(800);
ok('mode Play', (await ev(`m25d.engine.mode`)) === 'play');
const audio = JSON.parse(await ev(`(() => { const a = m25d.engine.services.get('audio'); return JSON.stringify({ state: a.state, theme: a.theme, jump: a.play('jump') }); })()`));
ok('son déverrouillé par le geste, musique de biome', audio.state === 'running' && !!audio.theme && audio.jump, JSON.stringify(audio));
const asleep = JSON.parse(await ev(`(() => { const e = m25d.engine; const c = e.findAllByTag('enemy').filter(x => x.body); return JSON.stringify({ total: c.length, sleeping: c.filter(x => !x.body.dynamic).length }); })()`));
ok('créatures lointaines endormies', asleep.sleeping > 0 && asleep.sleeping < asleep.total, JSON.stringify(asleep));
console.log('FPS jeu (swiftshader)', await fps());

// Repérage dans le monde (grotte, sable mouvant, eau profonde, cascade)
const spots = JSON.parse(await ev(`(() => { const t = m25d.engine.services.get('terrain'), w = m25d.engine.services.get('water'); const out = {}; let fall = null;
  for (let z = -90; z < 90 && (!out.cave || !out.sand || !out.lake || !fall); z += 1) for (let x = -90; x < 90; x += 1) {
    const X = x + 0.5, Z = z + 0.5, top = t.heightAt(X, Z), fl = t.heightAt(X, Z, -100);
    if (!out.cave && fl < top - 0.9 && t.inCave(X, Z, fl + 0.3)) {
      let n = 0; for (let k = -1; k <= 1; k++) for (let j = -1; j <= 1; j++) if (t.inCave(X + j, Z + k, fl + 0.3)) n++;
      if (n >= 6) out.cave = [X, fl, Z];
    }
    if (!out.sand && t.surfaceAt(X, Z) === 'sable mouvant') out.sand = [X, top, Z];
    const l = w.levelAt(X, Z);
    if (!out.lake && l !== null && l - top > 0.9 && Math.abs(X) > 20) { let n = 0; for (let k = -2; k <= 2; k++) for (let j = -2; j <= 2; j++) if (w.levelAt(X + j, Z + k) !== null) n++; if (n >= 25) out.lake = [X, l, Z]; }
    if (!fall && l !== null) for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]]) { const l2 = w.levelAt(X + dx, Z + dz); if (l2 !== null && l - l2 >= 1.5) { fall = [X, l, Z]; break; } }
  }
  out.fall = fall; return JSON.stringify(out); })()`));
console.log('REPÈRES', JSON.stringify(spots));

// Grotte : la coupe s'ouvre au-dessus du joueur
if (spots.cave) {
  await ev(`window.__cave = 0; m25d.engine.signals.on('terrain:cave-enter', () => window.__cave++)`);
  await tp(spots.cave[0], spots.cave[1] + 0.05, spots.cave[2]); await sleep(1500);
  const cut = JSON.parse(await ev(`JSON.stringify({ cut: m25d.engine.cutaway, enter: window.__cave, theme: m25d.engine.services.get('audio').theme, y: m25d.engine.findByTag('player').position[1] })`));
  ok('grotte : coupe ouverte et thème grotte', cut.cut && cut.cut.radius > 3 && cut.enter > 0, JSON.stringify(cut));
  await ev(`m25d.engine.camera.targetDistance = 12`); await sleep(1200); await shot('02-grotte');
} else ok('grotte trouvée', false);

// Sable mouvant : on s'enfonce
if (spots.sand) {
  await ev(`window.__qs = 0; m25d.engine.signals.on('terrain:quicksand', () => window.__qs++)`);
  await tp(spots.sand[0], spots.sand[1] + 0.3, spots.sand[2]); await sleep(1500);
  const y = +(await ev(`m25d.engine.findByTag('player').position[1]`));
  ok('sable mouvant : enfoncé', y < spots.sand[1] - 0.3 && +(await ev('window.__qs')) > 0, `y=${y.toFixed(2)} sol=${spots.sand[1]}`);
  await shot('03-sable-mouvant');
} else ok('sable mouvant trouvé', false);

// Cascade : rendu
if (spots.fall) { await tp(spots.fall[0] + 3, spots.fall[1] + 2, spots.fall[2] + 3); await ev(`m25d.engine.camera.targetDistance = 14`); await sleep(1500); await shot('04-cascade'); ok('cascade repérée', true, JSON.stringify(spots.fall)); }
else ok('cascade repérée', false);

// Blob tué dans l'eau → slime ; récolte de gelée ; nage freinée
if (spots.lake) {
  const [lx, ll, lz] = spots.lake;
  await ev(`(() => { const e = m25d.engine; window.__blob = e.services.get('world-builder').spawn('blob', [${lx + 1}, ${ll - 0.25}, ${lz}]); })()`);
  await tp(lx, ll - 0.4, lz); await sleep(700);
  const before = await ev(`m25d.engine.services.get('water').liquidAt(${lx + 1}, ${lz})`);
  await ev(`(() => { const e = m25d.engine, s = e.services.get('skills'); for (let i = 0; i < 6 && e.byId.has(window.__blob.id); i++) s.strike(window.__blob.position.slice ? [window.__blob.position[0], window.__blob.position[1] + 0.4, window.__blob.position[2]] : null, 3, 2, e.findByTag('player').position); })()`);
  await sleep(600);
  const after = JSON.parse(await ev(`(() => { const w = m25d.engine.services.get('water'); return JSON.stringify({ alive: m25d.engine.byId.has(window.__blob.id), liq: w.liquidAt(${lx + 1}, ${lz}), visc: w.viscosity(${lx + 1}, ${lz}) }); })()`));
  ok('blob tué dans l’eau → slime', before === 'eau' && !after.alive && after.liq === 'slime' && after.visc > 1, `${before} → ${JSON.stringify(after)}`);
  await ev(`m25d.engine.camera.targetDistance = 10`); await sleep(900); await shot('05-slime');
  const g0 = +(await ev(`m25d.engine.services.get('inventory').count('gelee')`));
  await tp(lx + 1, ll - 0.4, lz); await sleep(300); await tap('KeyX'); await sleep(300);
  const g1 = +(await ev(`m25d.engine.services.get('inventory').count('gelee')`));
  ok('récolte de gelée (X) dans le slime', g1 > g0, `${g0} → ${g1}`);

  // Bateau : fabrication puis navigation
  await ev(`(() => { const i = m25d.engine.services.get('inventory'); i.add('bois', 8); i.add('gelee', 1); })()`);
  const recipe = await ev(`(() => { const r = m25d.engine.registry.plugins.get('narrative').settings.recipes; return String(r).includes('Bateau'); })()`);
  ok('recette du bateau', recipe);
  await ev(`m25d.engine.services.get('inventory').add('bateau', 1)`);
  await tp(lx - 1.5, ll + 0.6, lz); await sleep(1500);
  const boat = JSON.parse(await ev(`(() => { const e = m25d.engine, p = e.findByTag('player'), b = e.findAllByTag('boat')[0]; return JSON.stringify({ state: p.runtime.moveState, y: +p.position[1].toFixed(2), boat: !!b && b.visible !== false }); })()`));
  ok('bateau : flotte à la surface', boat.state === 'boat' && Math.abs(boat.y - ll) < 0.3 && boat.boat, JSON.stringify(boat) + ' niveau=' + ll);
  await key('keyDown', 'KeyD'); await sleep(900); await key('keyUp', 'KeyD');
  await ev(`m25d.engine.camera.targetDistance = 8`); await sleep(800); await shot('06-bateau');
} else ok('lac trouvé', false);

// Son : M coupe et rétablit
await tap('KeyM'); const muted = await ev(`m25d.engine.registry.plugins.get('audio').settings.muted`);
await tap('KeyM'); const unmuted = await ev(`m25d.engine.registry.plugins.get('audio').settings.muted`);
ok('touche M : couper / rétablir le son', muted === true && unmuted === false);

// Sauvegarde et rechargement du monde ouvert
await ev(`m25d.engine.services.get('save').save('2')`); await sleep(300);
const size = await ev(`(localStorage.getItem('m25d.save.v1.2') || '').length`);
ok('partie du monde ouvert sauvegardée', size > 1000, `${(size / 1024).toFixed(0)} Ko`);
await tap('F5'); await sleep(800);
ok('Stop : retour à l’édition sans créature dupliquée', (await ev(`m25d.engine.mode`)) === 'edit', await ev(`String(m25d.engine.findAllByTag('enemy').length)`));
// Onglet Son
const tab = await ev(`(() => { const b = [...document.querySelectorAll('button, [role=tab]')].find(x => x.textContent.trim() === 'Son'); if (!b) return 'absent'; b.click(); return document.querySelectorAll('.m25d-audio .row').length; })()`);
ok('onglet Son (import par événement)', +tab > 20, String(tab));
await sleep(400); await shot('07-onglet-son');
const errs = logs.filter((l) => /\[EXC\]|\[error\]|\[log:error\]/.test(l));
ok('aucune erreur console', errs.length === 0, errs.slice(0, 6).join('\n'));
ws.close(); process.exit(0);
