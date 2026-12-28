// Scénario headless lot 3 : faim et nourriture, feu de camp et cuisine, coffre, lit, cristaux, sorts élémentaires,
// accessoires et fusion (au doigt), gardiens (faiblesses, immunité, récompense), sauvegarde.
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

await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable'); await send('Network.enable'); await send('Network.setCacheDisabled', { cacheDisabled: true });
await send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 1024, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url }); await sleep(3000); await ev(`localStorage.clear()`); await send('Page.reload'); await sleep(7000);
const plugins = await J(`[...m25d.engine.registry.plugins.values()].map(r => r.def.id + (r.errors.length ? '!' + r.errors.join(';') : ''))`);
ok('plugins chargés', ['survival', 'magic', 'boss'].every((p) => plugins.includes(p)) && !plugins.some((p) => p.includes('!')), plugins.join(','));
const nCr = await J(`m25d.engine.findAllByTag('crystal').length`);
ok('cristaux de pouvoir dans le monde', nCr >= 8, `n=${nCr}`);
await ev(`m25d.engine.registry.setSettings('touch', { mode: 'toujours' })`);
await ev(`(() => { window.__sig = []; for (const s of ['survival:ate','survival:cooked','survival:placed','survival:slept','magic:cast','magic:fused','boss:awake','boss:special','boss:defeated','rpg:resisted']) m25d.engine.signals.on(s, (d) => window.__sig.push(s)); return 1; })()`);
await tap('F5'); await sleep(1500);
const calm = () => ev(`(() => { for (const e of m25d.engine.findAllByTag('enemy')) if (!e.hasTag('boss')) e.runtime.calmUntil = m25d.engine.time + 900; return 1; })()`);
await calm();
const inv = (k, n) => ev(`${S('inventory')}.add('${k}', ${n})`);
const cnt = (k) => ev(`${S('inventory')}.count('${k}')`);

// ---------- Faim
ok('jauge de satiété affichée', await ev(`!document.querySelector('.m25d-surv').hidden`));
await ev(`${S('survival')}.food = 50`); await inv('baies', 3);
const ate = await J(`${S('survival')}.eat('baies')`);
ok('manger des baies : satiété +14', ate.ok && Math.round(await ev(`${S('survival')}.food`)) === 64, JSON.stringify(ate));
// Récolte d'un buisson (X)
const bush = await J(`(() => { const p = m25d.engine.findByTag('player').position; let b = null, d = 1e9; for (const e of m25d.engine.findAllByTag('bush')) { if (e.visible === false) continue; const dd = Math.hypot(e.position[0]-p[0], e.position[2]-p[2]); if (dd < d) { d = dd; b = e; } } return b ? Array.from(b.position) : null; })()`);
if (bush) await tp(bush[0] - 0.8, bush[1] + 0.2, bush[2]);
await sleep(500); await calm();
const b0 = await cnt('baies');
await tap('KeyX'); await sleep(400);
ok('buisson (X) : des baies', bush && (await cnt('baies')) >= b0 + 2, `${b0} → ${await cnt('baies')}`);
// Affamé : la vie baisse
await ev(`${S('skills')}.heal(99)`);
const hp0 = await ev(`${S('skills')}.hp`);
await ev(`${S('survival')}.food = 0`);
for (let i = 0; i < 50 && (await ev(`${S('skills')}.hp`)) >= hp0; i++) { await ev(`${S('survival')}.food = 0`); await sleep(1000); }
ok('affamé : un demi-cœur perdu', (await ev(`${S('skills')}.hp`)) < hp0);
await ev(`${S('survival')}.food = 80`); await ev(`${S('skills')}.heal(99)`);

// ---------- Feu de camp, cuisine
await tp(-4, 0.2, 8); await sleep(600); await calm();
await inv('feu', 1); await inv('champignon', 3); await inv('baies', 4);
const pf = await J(`${S('survival')}.place('feu')`);
await sleep(300);
const near = await J(`({ fire: ${S('survival')}.nearFire(), n: m25d.engine.findAllByTag('campfire').length })`);
ok('feu de camp posé devant soi', pf.ok && near.fire && near.n >= 1, JSON.stringify([pf, near]));
const ck = await J(`${S('survival')}.cook('brochette')`);
ok('cuisine au feu : brochette', ck.ok && (await cnt('brochette')) === 1, JSON.stringify(ck));
// Panneau du feu (U) et bouton tactile Utiliser
await sleep(400);
const actLbl = await ev(`document.querySelector('.m25d-touch .a-act small').textContent + '|' + document.querySelector('.m25d-touch .a-act').disabled`);
ok('bouton tactile d’action devient « Utiliser »', actLbl === 'Utiliser|false', actLbl);
await tap('KeyU'); await sleep(400);
const fp = await J(`({ open: ${S('survival')}.open, txt: document.querySelector('.m25d-bag h2').textContent, cook: document.querySelectorAll('.m25d-bag button[aria-label^="Cuisiner"]').length })`);
ok('U près du feu : panneau cuisine', fp.open && fp.txt.includes('Feu') && fp.cook === 2, JSON.stringify(fp));
await shot('01-feu');
await click(await center('.m25d-bag button[aria-label="Fermer"]'));

// ---------- Coffre
await tp(-4, 0.2, 4); await sleep(500); await calm();
await inv('coffre', 1); await inv('pierre', 5);
await J(`${S('survival')}.place('coffre')`); await sleep(300);
const used = await ev(`${S('survival')}.use()`); await sleep(300);
const before = await J(`${S('inventory')}.all()`);
await click(await center('.m25d-bag .list button:not([aria-label])'));
const chest = await J(`(() => { const e = m25d.engine.findAllByTag('base-coffre')[0]; return { c: ${S('survival')}.chest(e), inv: ${S('inventory')}.all() }; })()`);
ok('coffre : « Tout ranger »', used && chest.c.pierre === 5 && !chest.inv.pierre, JSON.stringify(chest).slice(0, 200));
await shot('02-coffre');
await click(await center('.m25d-bag button[aria-label="Fermer"]'));
await ev(`(() => { const e = m25d.engine.findAllByTag('base-coffre')[0]; ${S('survival')}.use(); return 1; })()`); await sleep(200);
const take = [...(await J(`[...document.querySelectorAll('.m25d-bag .list button')].map(b => b.textContent)`))];
await click(await center('.m25d-bag .list button:nth-of-type(2):not([aria-label])'));
ok('coffre : « Tout prendre »', (await cnt('pierre')) === 5, take.join('|').slice(0, 160));
await ev(`${S('survival')}.closePanel()`);

// ---------- Lit
await tp(-6, 0.2, 2); await sleep(400); await calm();
await inv('lit', 1);
await J(`${S('survival')}.place('lit')`); await sleep(300);
const bed = await J(`(() => { const e = m25d.engine.findAllByTag('base-lit')[0]; const r = ${S('survival')}.sleep(e); return { r, sp: Array.from(m25d.engine.spawn).map(v => +v.toFixed(1)), bed: Array.from(e.position).map(v => +v.toFixed(1)) }; })()`);
ok('lit : dormir fixe le point de retour', bed.r.ok && bed.sp[0] === bed.bed[0] && bed.sp[2] === bed.bed[2], JSON.stringify(bed));

// ---------- Sorts
for (const r of ['rune_feu', 'rune_glace', 'rune_foudre', 'rune_terre']) await inv(r, 1);
await sleep(600);
const mk = await J(`({ known: ${S('magic')}.known, hud: !document.querySelector('.m25d-mana').hidden, btn: !document.querySelector('.m25d-touch .a-spell').hidden })`);
ok('4 runes : 4 sorts, jauge de mana, bouton tactile Sort', mk.known.length === 4 && mk.hud && mk.btn, JSON.stringify(mk));
const spawnFoe = (dx, sp = 'slime') => ev(`(() => { const p = m25d.engine.findByTag('player'); const r = m25d.engine.camera.rightXZ; const s = p.sprite.flipX ? -1 : 1; const c = ${S('world-builder')}.spawn('${sp}', [p.position[0] + r[0]*s*${dx}, p.position[1] + 0.2, p.position[2] + r[2]*s*${dx}]); c.runtime.calmUntil = m25d.engine.time + 900; return c.id; })()`);
const hpOf = (id) => J(`(() => { const e = m25d.engine.byId.get(${id}); if (!e) return 'mort'; const h = ${S('skills')}.healthOf(e); return h ? h.hp : null; })()`);
// Glace : gèle
await ev(`${S('magic')}.select('glace'); ${S('magic')}.mana = 10`);
let f1 = await spawnFoe(4, 'golem');
await sleep(300);
await tap('KeyY'); await sleep(1500);
const ice = await J(`(() => { const e = m25d.engine.byId.get(${f1}); return e ? { frozen: e.runtime.frozenUntil > m25d.engine.time, hp: ${S('skills')}.healthOf(e).hp } : 'mort'; })()`);
ok('Y : pic de glace, la cible est gelée', ice === 'mort' || ice.frozen, JSON.stringify(ice));
await shot('03-glace');
// Feu : brûle (dégâts dans la durée)
await ev(`${S('magic')}.select('feu'); ${S('magic')}.mana = 10`);
const hpf0 = await hpOf(f1);
await J(`${S('magic')}.cast()`); await sleep(4500);
const hpf1 = await hpOf(f1);
ok('boule de feu : dégâts + brûlure', hpf1 === 'mort' || (typeof hpf0 === 'number' && hpf0 - hpf1 >= 4), `${hpf0} → ${hpf1}`);
// Foudre : chaîne sur plusieurs créatures
await ev(`${S('magic')}.select('foudre'); ${S('magic')}.mana = 10`);
const a = await spawnFoe(2.5, 'golem'), b = await spawnFoe(4.5, 'golem');
await sleep(300);
const ha = [await hpOf(a), await hpOf(b)];
await J(`${S('magic')}.cast()`); await sleep(400);
const hb = [await hpOf(a), await hpOf(b)];
ok('foudre : deux créatures touchées', hb.every((h, k) => h === 'mort' || h < ha[k]), `${ha} → ${hb}`);
// Terre : rempart temporaire
await ev(`${S('magic')}.select('terre'); ${S('magic')}.mana = 10`);
await J(`${S('magic')}.cast()`); await sleep(300);
ok('rempart : 3 blocs de pierre', (await ev(`m25d.engine.findAllByTag('spell-wall').length`)) === 3);
await shot('04-rempart');
// Mana insuffisant
await ev(`${S('magic')}.mana = 0`);
const fz = await J(`${S('magic')}.cast()`);
ok('sans mana : le sort échoue', !fz.ok && fz.reason === 'mana', JSON.stringify(fz));

// ---------- Accessoires et fusion
await inv('anneau1', 2); await inv('cristal_feu', 1); await inv('amulette1', 1); await inv('bottes1', 2);
const f2 = await J(`${S('magic')}.fuse('anneau1', 'anneau1')`);
const f3 = await J(`${S('magic')}.fuse('anneau2', 'cristal_feu')`);
ok('fusion : anneau ★★ puis anneau de feu', f2.result === 'anneau2' && f3.result === 'anneau2_feu' && (await cnt('anneau2_feu')) === 1, JSON.stringify([f2, f3]));
const max0 = await ev(`${S('skills')}.maxHp`);
const spd0 = await ev(`(() => { for (const i of m25d.engine.findByTag('player').runtime.instances) if (i.type === 'PlayerController') return i.props.speed; })()`);
await J(`${S('magic')}.equip('anneau2_feu')`); await J(`${S('magic')}.equip('amulette1')`);
// Fusion au doigt dans le Sac : deux bottes ★
await tap('KeyI'); await sleep(400);
const pick = await center('.m25d-bag button[aria-label="Choisir bottes1 pour la fusion"]');
await click(pick); await click(await center('.m25d-bag button[aria-label="Choisir bottes1 pour la fusion"]'));
const fb = await center('.m25d-bag button:not([disabled])[aria-pressed]'), fuseBtn = JSON.parse(await ev(`(() => { const b = [...document.querySelectorAll('.m25d-bag button')].find(x => x.textContent.startsWith('✨')); if (!b || b.disabled) return 'null'; const r = b.getBoundingClientRect(); return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2 }); })()`));
await shot('05-sac-fusion');
if (fuseBtn) await click(fuseBtn);
ok('fusion au doigt dans le Sac : bottes ★★', (await cnt('bottes2')) === 1, String(!!fuseBtn));
await click(await center('.m25d-bag button[aria-label="Porter Bottes ★★"]'));
await ev(`${S('survival')}.closePanel()`);
const eff = await J(`({ dmg: ${S('skills')}.damageBonus, max: ${S('skills')}.maxHp, spd: (() => { for (const i of m25d.engine.findByTag('player').runtime.instances) if (i.type === 'PlayerController') return i.props.speed; })(), worn: ${S('magic')}.worn })`);
ok('accessoires portés : +2 dégâts, +1 cœur, +16 % vitesse', eff.dmg === 2 && eff.max === max0 + 2 && Math.abs(eff.spd / spd0 - 1.16) < 0.01, JSON.stringify({ ...eff, max0, spd0 }));
const hpl = await ev(`${S('skills')}.hp`);
await ev(`${S('skills')}.damagePlayer(2, null, 'lava')`); await sleep(200);
ok('anneau de feu ★★ : insensible à la lave', (await ev(`${S('skills')}.hp`)) === hpl);

// ---------- Gardiens
for (let i = 0; i < 20 && !(await ev(`${S('boss')}.alive().length`)); i++) await sleep(500);
const al = await J(`${S('boss')}.alive().map(b => [b.id, b.home.map(Math.round)])`);
ok('gardiens installés dans leurs antres', al.length >= 2, JSON.stringify(al));
let g = al.find(([id]) => id === 'golem_magma') || al[0];
const gid = g[0];
await ev(`(() => { const b = ${S('boss')}.alive().find(x => x.id === '${gid}'); const p = m25d.engine.findByTag('player'); p.position.set([b.home[0] + 7, b.home[1] + 0.5, b.home[2]]); p.body.prev.set(p.position); p.body.velocity.fill(0); return 1; })()`);
for (let i = 0; i < 20 && !(await ev(`window.__sig.includes('boss:awake')`)); i++) await sleep(300);
await sleep(600);
const bar = await J(`({ shown: !document.querySelector('.m25d-boss').hidden, name: document.querySelector('.m25d-boss b').textContent })`);
ok('approche : le gardien se réveille, barre de vie', bar.shown, JSON.stringify(bar));
await shot('06-gardien');
for (let i = 0; i < 40 && !(await ev(`window.__sig.includes('boss:special')`)); i++) await sleep(300);
ok('attaque spéciale annoncée', await ev(`window.__sig.includes('boss:special')`));
const D = await J(`${S('boss')}.list['${gid}']`);
const hit = await J(`(() => { const b = ${S('boss')}.alive().find(x => x.id === '${gid}').entity; const sk = ${S('skills')}; const h0 = sk.healthOf(b).hp; sk.hitEntity(b, 3, b.position, { element: '${D.element}' }); const h1 = sk.healthOf(b).hp; sk.hitEntity(b, 3, b.position, { element: '${D.weak}' }); const h2 = sk.healthOf(b).hp; return [h0, h1, h2]; })()`);
ok('immunisé contre son élément, double dégâts de sa faiblesse', hit[0] === hit[1] && hit[1] - hit[2] === 6, JSON.stringify(hit));
const hearts0 = await ev(`${S('skills')}.maxHp`);
await ev(`(() => { const b = ${S('boss')}.alive().find(x => x.id === '${gid}').entity; ${S('skills')}.hitEntity(b, 200, b.position, { element: '${D.weak}' }); return 1; })()`); await sleep(500);
const win = await J(`({ def: ${S('boss')}.defeated, acc: ${S('inventory')}.count('${D.reward.accessory}'), cr: ${S('inventory')}.count('cristal_${D.reward.crystal}'), max: ${S('skills')}.maxHp })`);
ok('gardien vaincu : récompenses et +1 cœur', win.def.includes(gid) && win.acc >= 1 && win.cr >= 3 && win.max === hearts0 + 2, JSON.stringify({ ...win, hearts0 }));

// ---------- Sauvegarde
await calm(); await ev(`${S('skills')}.heal(99)`);
for (let i = 0; i < 20 && (await ev(`${S('skills')}.dead`)); i++) await sleep(500);
await ev(`${S('survival')}.food = 42`);
const sv = await ev(`String(${S('save')}.save('3'))`); await sleep(300);
const rec = await J(`(() => { const r = ${S('save')}.read('3'); return { s: r.state.survival, m: r.state.magic, b: r.state.boss }; })()`);
ok('sauvegarde : satiété, accessoires, gardiens vaincus', rec.s.food === 42 && rec.m.worn.anneau === 'anneau2_feu' && rec.b.defeated.includes(gid), JSON.stringify(rec) + ' ' + sv);
await tap('F5'); await sleep(500); await tap('F5'); await sleep(2600);
await ev(`${S('save')}.load('3')`); await sleep(3000);
const after = await J(`({ food: Math.round(${S('survival')}.food), worn: ${S('magic')}.worn, def: ${S('boss')}.defeated, again: m25d.engine.findAllByTag('boss-${gid}').length, chest: (() => { const e = m25d.engine.findAllByTag('base-coffre')[0]; return e ? 1 : 0; })(), dmg: ${S('skills')}.damageBonus })`);
ok('chargement : tout revient, le gardien vaincu ne réapparaît pas', after.food >= 40 && after.worn.anneau === 'anneau2_feu' && after.def.includes(gid) && after.again === 0 && after.chest === 1 && after.dmg === 2, JSON.stringify(after));
const exc = logs.filter((l) => l.includes('[EXC]') || l.includes('[error]') || l.includes('log:error'));
ok('aucune erreur console', exc.length === 0, exc.slice(0, 5).join(' | '));
ws.close(); process.exit(0);
