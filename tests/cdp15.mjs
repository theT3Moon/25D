// Scénario headless lot 6 : jungle (tigres cachés, branches), pouvoir de l’éclair, Grand Squelette de la nuit,
// armure mécha gagnée (plus de recette), peuple mécha (usine, robots, hangars, indépendance), sauvegarde.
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

Object.assign(VK, { KeyL: 76, KeyV: 86, F5: 116 });
const until = async (expr, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(expr) === true) return true; await sleep(250); } return false; };

await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable'); await send('Network.enable'); await send('Network.setCacheDisabled', { cacheDisabled: true });
Object.assign(VK, { KeyZ: 90 });

await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable'); await send('Network.enable'); await send('Network.setCacheDisabled', { cacheDisabled: true });
await send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 1024, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url }); await sleep(3000); await ev(`localStorage.clear()`); await send('Page.reload'); await sleep(7000);
const plugins = await J(`[...m25d.engine.registry.plugins.values()].map(r => r.def.id + (r.errors.length ? '!' + r.errors.join(';') : ''))`);
ok('plugins jungle, éclair, peuple mécha chargés', ['jungle', 'thunder', 'mechapeople'].every((p) => plugins.includes(p)) && !plugins.some((p) => p.includes('!')), plugins.join(','));
await ev(`m25d.engine.registry.setSettings('touch', { mode: 'toujours' })`);
await ev(`(() => { window.__sig = []; for (const s of ['bestiary:ambush','bestiary:hide','jungle:grab','jungle:swing','jungle:release','thunder:strike','boss:awake','boss:defeated','boss:sleep','mechapeople:robot-built','mechapeople:gathered','mechapeople:hangar','mechapeople:independent']) m25d.engine.signals.on(s, () => window.__sig.push(s)); return 1; })()`);
const sig = () => J(`window.__sig`);
const has = async (s) => (await sig()).includes(s);

// ---------- Monde : jungle, région cybernétique, usine (dès l'éditeur)
const reg = await J(`({ j: ${S('terrain')}.biomeRegion('jungle'), c: ${S('terrain')}.biomeRegion('cybernétique'), u: (() => { const u = ${S('mechapeople')}.usine; return u ? Array.from(u.position) : null; })() })`);
ok('monde : une jungle et une région cybernétique', !!(reg.j && reg.c && reg.j.cells > 300 && reg.c.cells > 200), JSON.stringify(reg));
ok('usine du peuple mécha au cœur de la région cybernétique', !!reg.u && Math.hypot(reg.u[0] - reg.c.x, reg.u[2] - reg.c.z) < 3, JSON.stringify(reg.u));
const recipes = await J(`${S('inventory')} && m25d.engine.registry.plugins.get('narrative') ? m25d.engine.services.get('inventory') && (m25d.engine.registry.plugins.get('narrative').settings.recipes) : ''`);
ok('l’armure mécha n’est plus à l’atelier ; l’éclair y est (3 torches)', !/item mecha/.test(recipes) && /torche\*3 -> item eclair/.test(recipes));

await tap('F5'); await sleep(2500);
const inv = (k, n) => ev(`${S('inventory')}.add('${k}', ${n})`);
const cnt = (k) => ev(`${S('inventory')}.count('${k}')`);
await ev(`${S('daynight')}.setPhase('day', 0.1)`);
const groundAt = (x, z) => ev(`${S('terrain')}.heightAt(${x}, ${z})`);
// Héros en vie et soigné ; créatures ordinaires apaisées (sauf le tigre testé).
const alive = async () => { for (let i = 0; i < 40 && (await ev(`${S('skills')}.dead`)); i++) await sleep(400); await ev(`${S('skills')}.heal(99)`); };
const calm = (except = -1) => ev(`(() => { for (const e of m25d.engine.findAllByTag('enemy')) if (e.id !== ${except} && !e.hasTag('boss')) e.runtime.calmUntil = m25d.engine.time + 900; return 1; })()`);

// ---------- Tigres cachés
const tiger = await J(`(() => { const t = m25d.engine.findAllByTag('tigre')[0]; return t ? { id: t.id, p: Array.from(t.position), anim: t.sprite.anim } : null; })()`);
ok('tigre caché dans la jungle (buisson aux yeux)', !!tiger && tiger.anim === 'tigre_cache', JSON.stringify(tiger));
if (tiger) {
  await calm(tiger.id);
  await tp(tiger.p[0] + 3, (await groundAt(tiger.p[0] + 3, tiger.p[2])) + 0.05, tiger.p[2]);
  await ev(`m25d.engine.camera.targetDistance = 12`);
  ok('il bondit quand on passe près', await until(`m25d.engine.byId.get(${tiger.id}).sprite.anim === 'tigre'`, 12000) && await has('bestiary:ambush'));
  await sleep(400); await shot('cdp15-tigre');
  // On s'éloigne : il abandonne la poursuite et retourne se cacher.
  await tp(tiger.p[0] + 60, (await groundAt(tiger.p[0] + 60, tiger.p[2])) ?? 2, tiger.p[2]);
  ok('il abandonne et retourne se cacher', await until(`m25d.engine.byId.get(${tiger.id}).sprite.anim === 'tigre_cache'`, 60000));
}

// ---------- Branches : s'accrocher en sautant, passer à l'arbre suivant, lâcher
const pair = await J(`(() => {
  const ts = m25d.engine.findAllByTag('jungle-tree');
  for (const a of ts) for (const b of ts) { if (a === b) continue; const d = Math.hypot(a.position[0]-b.position[0], a.position[2]-b.position[2]); if (d > 3 && d < 6.5 && Math.abs(a.position[1]-b.position[1]) < 1) return { a: a.id, b: b.id, pa: Array.from(a.position), pb: Array.from(b.position) }; }
  return null; })()`);
ok('deux arbres de jungle voisins', !!pair);
await alive(); await calm();
if (pair) {
  const hp = await J(`${S('jungle')}.hangPoint(m25d.engine.byId.get(${pair.a}), 1)`);
  await tp(hp[0], pair.pa[1] + 0.02, hp[2]); await sleep(300);
  const pre = await J(`({ p: Array.from(m25d.engine.findByTag('player').position), dead: ${S('skills')}.dead, hp: ${JSON.stringify([0])}.length && null })`);
  await tap('Space', 250);
  ok('sauter sous la branche : accroché', await until(`${S('jungle')}.hanging`, 6000), JSON.stringify({ pre, hp, tree: pair.pa, now: await J(`Array.from(m25d.engine.findByTag('player').position)`) }));
  await sleep(300); await shot('cdp15-accroche');
  await ev(`${S('jungle')}.jump([${pair.pb[0] - pair.pa[0]}, ${pair.pb[2] - pair.pa[2]}])`);
  ok('saut de branche en branche vers l’arbre voisin', await until(`${S('jungle')}.hanging && ${S('jungle')}.tree && ${S('jungle')}.tree.id !== ${pair.a}`, 8000) && await has('jungle:swing'));
  await tap('KeyV');
  ok('Creuser : lâcher la branche', await until(`!${S('jungle')}.hanging && !${S('jungle')}.swinging`, 4000) && await has('jungle:release'));
  ok('retombe au sol, contrôle rendu', await until(`m25d.engine.findByTag('player').body.onGround && m25d.engine.findByTag('player').body.gravityScale > 0`, 6000));
}

// ---------- Pouvoir de l'éclair : 3 torches → éclair, Z frappe du ciel
await inv('torche', 3);
const crafted = await ev(`${S('inventory')}.craftItem('eclair')`);
ok('atelier : 3 torches → pouvoir de l’éclair', crafted === true && (await cnt('eclair')) === 1 && (await cnt('torche')) === 0);
ok('bouton tactile ⚡ Éclair visible', await ev(`!document.querySelector('.m25d-touch .a-thunder').hidden`));
const pl0 = await J(`Array.from(m25d.engine.findByTag('player').position)`);
const slimeId = await ev(`${S('world-builder')}.spawn('slime', [${pl0[0] + 3}, ${pl0[1] + 0.5}, ${pl0[2]}]).id`);
await sleep(600);
await tap('KeyZ');
ok('Z : la foudre tombe sur la créature proche', await until(`!m25d.engine.byId.has(${slimeId}) || ${S('skills')}.healthOf(m25d.engine.byId.get(${slimeId})).hp < 2`, 5000) && await has('thunder:strike'));

// ---------- Grand Squelette : sort la nuit, seule la foudre le blesse, rentre à l'aube, donne l'armure mécha
ok('pas de mécha au départ', (await cnt('mecha')) === 0);
await ev(`${S('daynight')}.setPhase('night', 0.3)`);
ok('la nuit tombe : le Grand Squelette sort de terre', await until(`m25d.engine.findAllByTag('boss-grand_squelette').length === 1`, 15000) && await has('boss:awake'));
const bossHp = () => ev(`(() => { const b = m25d.engine.findByTag('boss-grand_squelette'); return b ? ${S('skills')}.healthOf(b).hp : -1; })()`);
const hp0 = await bossHp();
await ev(`(() => { const b = m25d.engine.findByTag('boss-grand_squelette'); ${S('skills')}.hitEntity(b, 5, m25d.engine.findByTag('player').position, {}); ${S('skills')}.hitEntity(b, 5, m25d.engine.findByTag('player').position, { element: 'feu' }); return 1; })()`);
ok('épée et feu sans effet', (await bossHp()) === hp0, `${hp0}`);
await ev(`(() => { const b = m25d.engine.findByTag('boss-grand_squelette'), p = m25d.engine.findByTag('player'); p.position.set([b.position[0] + 5, b.position[1] + 0.2, b.position[2]]); p.body.prev.set(p.position); return 1; })()`);
await sleep(300);
for (let i = 0; i < 20 && !(await ev(`${S('thunder')}.cooldown === 0`)); i++) await sleep(300);
const st = await J(`${S('thunder')}.strike()`);
ok('l’éclair le blesse (×2, foudre)', st.ok && (await bossHp()) === hp0 - 6, JSON.stringify({ st, hp: await bossHp() }));
await ev(`m25d.engine.camera.targetDistance = 16`); await sleep(500); await shot('cdp15-grand-squelette');
await ev(`${S('daynight')}.setPhase('dawn', 0.1)`);
ok('à l’aube, il retourne dormir', await until(`m25d.engine.findAllByTag('boss-grand_squelette').length === 0`, 8000));
await ev(`${S('daynight')}.setPhase('night', 0.3)`);
ok('la nuit suivante, il revient', await until(`m25d.engine.findAllByTag('boss-grand_squelette').length === 1`, 15000));
await ev(`(() => { const b = m25d.engine.findByTag('boss-grand_squelette'); ${S('skills')}.hitEntity(b, 99, m25d.engine.findByTag('player').position, { element: 'foudre' }); return 1; })()`);
await alive();
ok('vaincu : armure mécha gagnée', await until(`${S('inventory')}.count('mecha') === 1`, 6000) && (await J(`${S('boss')}.defeated`)).includes('grand_squelette'));
await sleep(500); await alive();
{ const uu = await J(`Array.from(${S('mechapeople')}.usine.position)`); await tp(uu[0] + 4, uu[1] + 0.3, uu[2] + 4); await sleep(600); }
ok('monter dans le mécha (nouveau dessin)', (await ev(`${S('mecha')}.enter()`)) === true && (await ev(`m25d.engine.findByTag('player').sprite.anim`)).startsWith('mecha'));
await ev(`m25d.engine.camera.targetDistance = 8`); await sleep(600); await shot('cdp15-mecha');
await ev(`${S('mecha')}.exit()`);
await ev(`${S('daynight')}.setPhase('dawn', 0.5)`); await sleep(500);
await ev(`${S('daynight')}.setPhase('night', 0.3)`); await sleep(3500);
ok('vaincu : il ne revient plus', (await ev(`m25d.engine.findAllByTag('boss-grand_squelette').length`)) === 0);
await ev(`${S('daynight')}.setPhase('day', 0.1)`);

// ---------- Peuple mécha
const u = await J(`Array.from(${S('mechapeople')}.usine.position)`);
const far = await J(`${S('mechapeople')}.buildRobot()`);
ok('loin de l’usine : construction refusée', !far.ok);
await tp(u[0] + 2.5, u[1] + 0.3, u[2] + 1); await sleep(500);
await inv('ferraille', 30);
const built = [];
for (let k = 0; k < 3; k++) built.push((await J(`${S('mechapeople')}.buildRobot()`)).ok);
ok('à l’usine : 3 robots construits (ferraille ×6 chacun)', built.every(Boolean) && (await ev(`${S('mechapeople')}.robots().length`)) === 3 && (await cnt('ferraille')) === 12);
ok('pas encore prêt pour l’indépendance', !(await J(`${S('mechapeople')}.makeIndependent()`)).ok);
ok('les robots rapportent la ferraille au stock', await until(`${S('mechapeople')}.stock > 0`, 60000), `stock ${await ev(`${S('mechapeople')}.stock`)}`);
await J(`${S('mechapeople')}.giveScrap(12)`);
await ev(`m25d.engine.camera.targetDistance = 18`);
ok('ils bâtissent deux hangars', await until(`${S('mechapeople')}.hangars().length >= 2`, 90000), `hangars ${await ev(`${S('mechapeople')}.hangars().length`)} stock ${await ev(`${S('mechapeople')}.stock`)}`);
await shot('cdp15-peuple-mecha');
const r0 = await ev(`${S('mechapeople')}.robots()[0].id`);
await ev(`${S('mechapeople')}.setEnergy(m25d.engine.byId.get(${r0}), 0)`);
ok('énergie vide : le robot s’endort', await until(`${S('mechapeople')}.taskOf(m25d.engine.byId.get(${r0})) === 'dort' && m25d.engine.byId.get(${r0}).sprite.anim === 'robot_dort'`, 6000));
await inv('ferraille', 2);
const rc = await J(`${S('mechapeople')}.recharge()`);
ok('recharger à l’usine (ferraille ×2)', rc.ok && (await ev(`${S('mechapeople')}.energyOf(m25d.engine.byId.get(${r0}))`)) > 99, JSON.stringify({ rc, p: await J(`Array.from(m25d.engine.findByTag('player').position)`), u, f: await cnt('ferraille') }));
ok('Sac : rubrique Peuple mécha avec ses boutons', await (async () => { await ev(`${S('survival')}.openPanel()`); await sleep(400); const r = await ev(`!!document.querySelector('[aria-label="Construire un robot"]') && !!document.querySelector('[aria-label="Rendre le peuple mécha indépendant"]')`); await ev(`${S('survival')}.closePanel()`); return r; })());
const ind = await J(`${S('mechapeople')}.makeIndependent()`);
ok('3 robots + 2 hangars : peuple indépendant', ind.ok && (await ev(`${S('mechapeople')}.independent`)) && await has('mechapeople:independent'));
await ev(`${S('daynight')}.setPhase('night', 0.4)`);
ok('la nuit, les robots veillent, yeux allumés', await until(`${S('mechapeople')}.robots().every((r) => ${S('mechapeople')}.taskOf(r) === 'veille') && ${S('nightlife')}.lights.some((l) => l.kind === 'robot')`, 8000));
await sleep(800); await shot('cdp15-robots-nuit');
ok('cadeau des robots indépendants (métal)', await until(`${S('inventory')}.count('metal') >= 2`, 60000), JSON.stringify({ p: await J(`Array.from(m25d.engine.findByTag('player').position)`), u }));
await ev(`${S('daynight')}.setPhase('day', 0.2)`);

// ---------- Sauvegarde
const robotsBefore = await ev(`${S('mechapeople')}.robots().length`);
const stockBefore = await ev(`${S('mechapeople')}.stock`);
await ev(`String(${S('save')}.save('3'))`); await sleep(300);
await ev(`${S('mechapeople')}.stock = 0`);
await ev(`${S('save')}.load('3')`); await sleep(2500);
const after = await J(`({ ind: ${S('mechapeople')}.independent, robots: ${S('mechapeople')}.robots().length, hangars: ${S('mechapeople')}.hangars().length, stock: ${S('mechapeople')}.stock, def: ${S('boss')}.defeated, mecha: ${S('inventory')}.count('mecha'), eclair: ${S('inventory')}.count('eclair') })`);
ok('chargement : peuple indépendant, robots, hangars, stock, boss vaincu, mécha et éclair', after.ind && after.robots === robotsBefore && after.hangars >= 2 && Math.abs(after.stock - stockBefore) <= 2 && after.def.includes('grand_squelette') && after.mecha === 1 && after.eclair === 1, JSON.stringify({ robotsBefore, stockBefore, after }));
await tap('F5'); await sleep(1200);
const exc = logs.filter((l) => l.includes('[EXC]') || l.includes('[error]') || l.includes('log:error'));
ok('aucune erreur console', exc.length === 0, exc.slice(0, 5).join(' | '));
ws.close(); process.exit(0);
