// Scénario headless lot 5 : jour / nuit, bandeau avant la nuit, construction en blocs (clavier et doigt), lumières,
// créatures de la nuit qui fuient la lumière et rentrent à l'aube, torche, lave et armure en gelée, lit, mécha, sauvegarde.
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
await send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 1024, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url }); await sleep(3000); await ev(`localStorage.clear()`); await send('Page.reload'); await sleep(7000);
const plugins = await J(`[...m25d.engine.registry.plugins.values()].map(r => r.def.id + (r.errors.length ? '!' + r.errors.join(';') : ''))`);
ok('plugins jour/nuit, construction, nuit chargés', ['daynight', 'building', 'nightlife'].every((p) => plugins.includes(p)) && !plugins.some((p) => p.includes('!')), plugins.join(','));
await ev(`m25d.engine.registry.setSettings('touch', { mode: 'toujours' })`);
await ev(`(() => { window.__sig = []; for (const s of ['daynight:phase','building:placed','building:removed','nightlife:spawned','nightlife:scared','nightlife:lava','nightlife:armor']) m25d.engine.signals.on(s, (d) => window.__sig.push(s + (d && d.phase ? ':' + d.phase : d && d.reason ? ':' + d.reason : ''))); return 1; })()`);
const sig = () => J(`window.__sig`);
const skyEdit = await J(`Array.from(m25d.engine.env.skyAmbient)`);
await tap('F5'); await sleep(2500);
const calm = () => ev(`(() => { for (const e of m25d.engine.findAllByTag('enemy')) if (!e.hasTag('night')) e.runtime.calmUntil = m25d.engine.time + 900; return 1; })()`);
await calm();
const inv = (k, n) => ev(`${S('inventory')}.add('${k}', ${n})`);
const cnt = (k) => ev(`${S('inventory')}.count('${k}')`);

// ---------- Jour : bandeau avant la nuit
const hud = await ev(`(() => { const h = document.querySelector('.m25d-sky'); return h && !h.hidden ? h.textContent : null; })()`);
ok('bandeau « nuit dans … » en plein jour', /Jour 1 · nuit dans \d+:\d\d/.test(hud || ''), hud);

// ---------- Fabrication : blocs, lampes (bois + lave), torches, armure
await inv('bois', 10); await inv('pierre', 6); await inv('lave', 3); await inv('gelee', 8);
const made = await J(`['bloc_bois', 'bloc_bois', 'brique', 'lampe', 'torche', 'armure_gelee'].map((k) => ${S('inventory')}.craftItem(k))`);
ok('atelier : blocs, briques, lampe et torche (bois + lave), armure en gelée', made.every(Boolean) && (await cnt('bloc_bois')) === 4 && (await cnt('lampe')) === 2 && (await cnt('torche')) === 3 && (await cnt('armure_gelee')) === 1, JSON.stringify(made));
await ev(`${S('inventory')}.add('torche', -3)`);

// ---------- Construction : touche L, puis bouton tactile 🧱, pile, démolir
await tp(-4, 0.2, 8); await sleep(600); await calm();
await ev(`${S('building')}.select('bloc_bois')`);
const b0 = await ev(`m25d.engine.findAllByTag('built').length`);
await tap('KeyL'); await sleep(300);
ok('touche L : un bloc de bois posé devant le héros', (await ev(`m25d.engine.findAllByTag('built').length`)) === b0 + 1 && (await cnt('bloc_bois')) === 3);
const blk = await center(`.m25d-touch [aria-label^="Poser un bloc"]`);
ok('bouton tactile 🧱 visible', !!blk);
await click(blk); await sleep(300);
const stack = await J(`(() => { const l = m25d.engine.findAllByTag('built').map((e) => [e.position[0], +e.position[1].toFixed(2), e.position[2]]); return l; })()`);
ok('au doigt : le deuxième bloc s’empile sur le premier', stack.length === b0 + 2 && stack[stack.length - 1][0] === stack[stack.length - 2][0] && stack[stack.length - 1][1] - stack[stack.length - 2][1] === 1, JSON.stringify(stack.slice(-2)));
const pl1 = await J(`(() => { const p = m25d.engine.findByTag('player'); return [p.position[0], p.position[2]]; })()`);
const solid = await ev(`(() => { const p = m25d.engine.findByTag('player'), f = m25d.engine.findAllByTag('built').at(-1); return m25d.engine.physics.groundBelow(f.position[0], f.position[1] + 3, f.position[2], 10); })()`);
ok('les blocs sont solides', Math.abs(solid - (stack.at(-1)[1] + 0.5)) < 0.05, String(solid));
await ev(`${S('building')}.select('demolir')`);
await tap('KeyL'); await sleep(300);
ok('démolir : le bloc du dessus revient dans le sac', (await ev(`m25d.engine.findAllByTag('built').length`)) === b0 + 1 && (await cnt('bloc_bois')) === 3);
await ev(`${S('building')}.select('bloc_bois')`);

// ---------- Sac : rubriques Construire et Nuit
await tap('KeyI'); await sleep(500);
ok('Sac : rubrique « Construire »', !!(await center(`[aria-label="Construire avec brique"]`)));
const armBtn = await center(`[aria-label="Mettre l’armure en gelée"]`);
ok('Sac : bouton « Mettre l’armure en gelée »', !!armBtn);
await shot('cdp14-sac');
await tap('KeyI'); await sleep(300);
if (await ev(`${S('survival')}.open`)) await ev(`${S('survival')}.closePanel()`);

// ---------- Nuit
await ev(`${S('daynight')}.setPhase('dusk', 0.1)`);
ok('crépuscule : bandeau d’alerte', await until(`document.querySelector('.m25d-sky').classList.contains('warn')`, 4000));
await ev(`${S('daynight')}.setPhase('night', 0.05)`);
await sleep(400);
const skyNight = await J(`Array.from(m25d.engine.env.skyAmbient)`);
ok('la nuit tombe : éclairage assombri', skyNight[2] < skyEdit[2] * 0.6, JSON.stringify([skyEdit, skyNight]));
ok('signal daynight:phase night', (await sig()).includes('daynight:phase:night'));
// Créatures : apparition loin des lumières
await ev(`m25d.engine.registry.setSettings('nightlife', { spawnEvery: 0.5, maxCreatures: 4 })`);
ok('des créatures de la nuit apparaissent dans l’obscurité', await until(`m25d.engine.findAllByTag('night').length >= 2`, 20000), String(await ev(`m25d.engine.findAllByTag('night').length`)));
const far = await J(`(() => { const p = m25d.engine.findByTag('player').position; return m25d.engine.findAllByTag('night').map((e) => Math.hypot(e.position[0]-p[0], e.position[2]-p[2])); })()`);
ok('elles apparaissent à distance du héros', far.every((d) => d > 8), JSON.stringify(far.map((d) => d.toFixed(1))));
await ev(`m25d.engine.registry.setSettings('nightlife', { maxCreatures: 0 })`);
// Lampe posée : une créature près d'elle fuit puis disparaît
await ev(`${S('building')}.select('lampe')`);
await tap('KeyL'); await sleep(300);
const lamp = await J(`(() => { const l = m25d.engine.findAllByTag('lampe').at(-1); return l ? Array.from(l.position) : null; })()`);
ok('lampe posée', !!lamp);
ok('la lampe éclaire (lumière ponctuelle rendue)', await until(`m25d.engine.env.lightCount >= 1 && ${S('nightlife')}.lights.some((l) => l.kind === 'lampe')`, 3000));
const sk = await J(`(() => { const e = ${S('nightlife')}.spawnAt('squelette', [${lamp[0]} + 2, ${lamp[1]} + 0.3, ${lamp[2]} + 1.5]); return e ? e.id : null; })()`);
const d0 = 2.5;
ok('squelette près de la lampe : il s’enfuit hors de la lumière (ou disparaît en étincelles)', await until(`(() => { const e = m25d.engine.byId.get(${sk}); return !e || (e.runtime.fleeUntil > 0 && Math.hypot(e.position[0] - ${lamp[0]}, e.position[2] - ${lamp[2]}) > ${d0} + 1.5); })()`, 12000));
// Coincé dans la lumière (entouré de lampes) : il disparaît en étincelles.
const sk2 = await J(`(() => { const e = ${S('nightlife')}.spawnAt('squelette', [${lamp[0]} + 0.8, ${lamp[1]} + 0.3, ${lamp[2]}]); e.runtime.frozenUntil = m25d.engine.time + 999; return e.id; })()`);
ok('coincé dans la lumière : il disparaît en étincelles', await until(`!m25d.engine.byId.has(${sk2})`, 15000) && (await sig()).includes('nightlife:scared:light'));
// Torche : allumée toute seule dans le noir
await inv('torche', 1);
ok('torche allumée toute seule la nuit', await until(`${S('nightlife')}.torchLit && m25d.engine.findAllByTag('held-torch').length === 1`, 3000));
const pp = await J(`Array.from(m25d.engine.findByTag('player').position)`);
const ob = await J(`(() => { const e = ${S('nightlife')}.spawnAt('ombrelet', [${pp[0]} + 2.5, ${pp[1]} + 0.3, ${pp[2]}]); return e.id; })()`);
await sleep(600);
ok('la torche fait fuir un ombrelet', await ev(`(() => { const e = m25d.engine.byId.get(${ob}); return !e || e.runtime.fleeUntil > m25d.engine.time; })()`));
await shot('cdp14-nuit');
await ev(`${S('inventory')}.add('torche', -1)`);
// Lit : dormir la nuit fait passer à l'aube
await ev(`m25d.engine.signals.emit('survival:slept', { entity: null })`); await sleep(300);
ok('dormir la nuit : le jour se lève', ['dawn', 'day'].includes(await ev(`${S('daynight')}.phase`)));
ok('à l’aube, les créatures rentrent', await until(`m25d.engine.findAllByTag('night').length === 0`, 6000));

// ---------- Lave et armure en gelée
const pool = await J(`(() => { const l = m25d.engine.findAllByTag('lave-pool'); return l.length ? Array.from(l[Math.floor(l.length / 2)].position) : null; })()`);
ok('mares de lave dans le monde', !!pool);
await ev(`${S('nightlife')}.setArmor(false)`); await ev(`${S('skills')}.heal(99)`);
await tp(pool[0] + 2.2, pool[1] + 1.5, pool[2]); await sleep(800); await calm();
const l0 = await cnt('lave');
await tap('KeyV'); await sleep(300);
ok('sans armure : impossible de récolter la lave', (await cnt('lave')) === l0);
await tap('KeyI'); await sleep(400);
const ab = await center(`[aria-label="Mettre l’armure en gelée"]`);
await click(ab); await sleep(300);
await tap('KeyI'); await sleep(300);
if (await ev(`${S('survival')}.open`)) await ev(`${S('survival')}.closePanel()`);
ok('armure en gelée portée (au doigt)', await ev(`${S('nightlife')}.armor`));
await tap('KeyV'); await sleep(400);
ok('avec l’armure : V récolte une goutte de lave', (await cnt('lave')) === l0 + 1);
await ev(`${S('skills')}.heal(99)`);
const hpA = await ev(`${S('skills')}.hp`);
await tp(pool[0], pool[1] + 0.6, pool[2]); await sleep(2500);
ok('avec l’armure : marcher dans la lave ne brûle pas', (await ev(`${S('skills')}.hp`)) === hpA && !(await ev(`${S('skills')}.dead`)));
await ev(`${S('nightlife')}.setArmor(false)`);
ok('sans armure : la lave brûle', await until(`${S('skills')}.hp < ${hpA} || ${S('skills')}.dead`, 4000));
for (let i = 0; i < 30 && (await ev(`${S('skills')}.dead`)); i++) await sleep(500);
await tp(-4, 0.5, 8); await sleep(600); await calm(); await ev(`${S('skills')}.heal(99)`);

// ---------- Mécha redessiné
await inv('mecha', 1);
await ev(`${S('mecha')}.enter()`); await sleep(500);
const mech = await J(`(() => { const p = m25d.engine.findByTag('player'); return { anim: p.sprite.anim, size: p.sprite.size }; })()`);
ok('mécha : nouveau robot', /^mecha_/.test(mech.anim), JSON.stringify(mech));
await ev(`${S('mecha')}.exit()`); await sleep(300);

// ---------- Sauvegarde
await ev(`${S('daynight')}.setPhase('day', 0.5)`);
const tSaved = Math.round(await ev(`${S('daynight')}.time`));
for (let i = 0; i < 20 && (await ev(`${S('skills')}.dead`)); i++) await sleep(500);
const sv = await ev(`String(${S('save')}.save('3'))`); await sleep(300);
await ev(`${S('daynight')}.setPhase('night', 0.5)`);
const builtBefore = await ev(`m25d.engine.findAllByTag('built').length`);
await ev(`${S('save')}.load('3')`); await sleep(2500);
const after = await J(`({ t: Math.round(${S('daynight')}.time), ph: ${S('daynight')}.phase, built: m25d.engine.findAllByTag('built').length, pools: m25d.engine.findAllByTag('lave-pool').length })`);
ok('chargement : heure du jour, constructions et mares de lave reviennent', Math.abs(after.t - tSaved) <= 3 && after.ph === 'day' && after.built === builtBefore && after.pools > 0, JSON.stringify({ tSaved, builtBefore, after, sv: sv.slice(0, 40) }));
// Retour à l'éditeur : plein jour
await tap('F5'); await sleep(1200);
const skyBack = await J(`Array.from(m25d.engine.env.skyAmbient)`);
ok('retour à l’éditeur : éclairage d’origine, plus de bandeau', JSON.stringify(skyBack) === JSON.stringify(skyEdit) && await ev(`document.querySelector('.m25d-sky').hidden`));
const exc = logs.filter((l) => l.includes('[EXC]') || l.includes('[error]') || l.includes('log:error'));
ok('aucune erreur console', exc.length === 0, exc.slice(0, 5).join(' | '));
ws.close(); process.exit(0);
