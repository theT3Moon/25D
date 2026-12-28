// Scénario headless lot 4 : jeu à deux entre deux navigateurs (ports 9222 = hôte, 9223 = ami).
// Invitation / réponse, monde partagé, marionnettes, coups relayés, dégâts de contact, terrain, cadeau, émote, relever, départ.
// mini-harnais : une session CDP par port
async function session(port, url) {
  const tab = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(tab.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener('open', r));
  let id = 0; const pending = new Map(); const logs = [];
  ws.addEventListener('message', (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === 'Runtime.consoleAPICalled') logs.push(`[${m.params.type}] ` + m.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    if (m.method === 'Runtime.exceptionThrown') logs.push('[EXC] ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text)); });
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) return 'EXC ' + r.result.exceptionDetails.exception?.description; return r.result?.result?.value; };
  await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable'); await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });
  return { send, ev, logs, J: async (e) => { const v = await ev(`JSON.stringify(${e})`); try { return JSON.parse(v); } catch { return v; } }, close: () => ws.close() };
}
const base = process.argv[2] || 'http://127.0.0.1:8765/index.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (label, cond, extra = '') => console.log(`${cond ? 'OK ' : 'ÉCHEC'} ${label} ${extra}`);
const until = async (s, expr, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await s.ev(expr) === true) return true; await sleep(300); } return false; };
const S = (n) => `m25d.engine.services.get('${n}')`;
const A = await session(9222, base + '?avatar=humain');
const B = await session(9223, base + '?avatar=yeti');
await sleep(8000);
for (const s of [A, B]) await s.ev(`localStorage.clear()`);
// Marqueur dans le monde de l'ami : il doit le retrouver en quittant.
await B.ev(`m25d.engine.createEntity({ kind: 'actor', name: 'marqueur-ami', tags: ['marqueur'], position: [0, 0, 0], sprite: { anim: 'coin_spin', size: [1, 1] } }) && 1`);
const marks = await B.ev(`m25d.engine.findAllByTag('marqueur').length`);
for (const s of [A, B]) await s.ev(`m25d.engine.play() || 1`);
await sleep(2500);
ok('les deux jeux tournent', (await A.ev(`m25d.engine.mode`)) === 'play' && (await B.ev(`m25d.engine.mode`)) === 'play');
ok('bouton 👥 visible en jeu', await until(A, `!document.querySelector('.m25d-coopbtn').hidden`, 5000), JSON.stringify(await A.J(`({ h: document.querySelector('.m25d-coopbtn').hidden, k: ${S('kiosk')}.active, m: m25d.engine.mode })`)));

// ---------- Invitation et réponse
await A.ev(`${S('coop')}.invite()`);
const code = await A.ev(`${S('coop')}.code`);
ok('code d’invitation créé', /^M25D[01]-I\./.test(code), `${code.length} caractères`);
await B.ev(`${S('coop')}.join(${JSON.stringify(code)})`);
const answer = await B.ev(`${S('coop')}.code`);
ok('code de réponse créé', /^M25D[01]-R\./.test(answer), `${answer.length} caractères`);
const bad = await A.ev(`${S('coop')}.acceptAnswer(${JSON.stringify(code)}).then(() => 'accepté', (e) => e.message)`);
ok('une invitation collée à la place de la réponse est refusée', /invitation/.test(bad), bad);
await A.ev(`${S('coop')}.acceptAnswer(${JSON.stringify(answer)})`);
ok('connectés', await until(A, `${S('coop')}.role === 'host'`) && await until(B, `${S('coop')}.role === 'guest'`));
ok('l’ami a reçu le monde de l’hôte', await until(B, `${S('coop')}.puppets > 0 && !!m25d.engine.findByTag('remote-player')`, 30000), await B.ev(`${S('coop')}.status`));
ok('l’hôte voit l’ami', await until(A, `!!m25d.engine.findByTag('remote-player')`));
const loc = await B.J(`m25d.engine.entities.filter((e) => e.components.some((c) => c.type === 'Health') && e.runtime.remote === undefined).length`);
ok('chez l’ami : plus de créatures locales (marionnettes seulement)', loc === 0, `locales=${loc}`);
await sleep(1500);
const near = await B.J(`(() => { const p = m25d.engine.findByTag('player').position, g = m25d.engine.findByTag('remote-player').position; return Math.hypot(p[0]-g[0], p[2]-g[2]); })()`);
ok('l’ami apparaît à côté de l’hôte', near < 4, near.toFixed(2));
ok('l’ami garde son avatar (yéti)', await until(B, `${S('avatar')}.id === 'yeti'`, 5000));

// ---------- Coup relayé : l'ami frappe une marionnette, l'hôte perd des PV sur la vraie créature
const ids = await B.J(`m25d.engine.findAllByTag('remote-puppet').map((e) => e.runtime.remote)`);
// Une créature solide (au moins 6 PV) pour enchaîner les vérifications sans la tuer.
const target = await A.J(`(() => { const sk = ${S('skills')}; for (const id of ${JSON.stringify(ids)}) { const e = m25d.engine.byId.get(id); const h = e && sk.healthOf(e); if (h && h.max >= 6 && !e.hasTag('boss')) return { id }; } return null; })()`);
await A.ev(`(() => { const e = m25d.engine.byId.get(${target.id}); e.runtime.calmUntil = m25d.engine.time + 900; return 1; })()`);
const hp0 = await A.J(`${S('skills')}.healthOf(m25d.engine.byId.get(${target.id}))`);
// La créature visée est amenée près de l'ami (côté hôte) pour respecter la portée vérifiée.
await A.ev(`(() => { const e = m25d.engine.byId.get(${target.id}), g = m25d.engine.findByTag('remote-player').position; e.position.set([g[0] + 1, g[1] + 0.3, g[2]]); if (e.body) { e.body.prev.set(e.position); e.body.velocity.fill(0); } return 1; })()`);
await sleep(800);
await B.ev(`(() => { const e = m25d.engine.findAllByTag('remote-puppet').find((x) => x.runtime.remote === ${target.id}); return ${S('skills')}.hitEntity(e, 1, e.position, {}); })()`);
ok('coup de l’ami appliqué chez l’hôte', await until(A, `(${S('skills')}.healthOf(m25d.engine.byId.get(${target.id})) || { hp: 0 }).hp < ${hp0.hp}`, 6000), JSON.stringify(hp0));
// Hors de portée : refusé
await A.ev(`(() => { const e = m25d.engine.byId.get(${target.id}), g = m25d.engine.findByTag('remote-player').position; e.position.set([g[0] + 30, g[1] + 0.3, g[2]]); if (e.body) { e.body.prev.set(e.position); e.body.velocity.fill(0); } return 1; })()`);
await sleep(800);
const hp1 = await A.J(`${S('skills')}.healthOf(m25d.engine.byId.get(${target.id}))`);
await B.ev(`(() => { const e = m25d.engine.findAllByTag('remote-puppet').find((x) => x.runtime.remote === ${target.id}); return e ? ${S('skills')}.hitEntity(e, 1, e.position, {}) : 'absent'; })()`);
await sleep(1200);
const hp2 = await A.J(`${S('skills')}.healthOf(m25d.engine.byId.get(${target.id}))`);
ok('coup hors de portée refusé par l’hôte', hp1 && hp2 && hp2.hp === hp1.hp, JSON.stringify([hp1, hp2]));

// ---------- Dégâts de contact : une créature de l'hôte touche l'ami
await B.ev(`${S('skills')}.heal(99)`);
const bh0 = await B.ev(`${S('skills')}.hp`);
await A.ev(`(() => { const e = m25d.engine.byId.get(${target.id}); e.runtime.calmUntil = 0; window.__pin = setInterval(() => { const g = m25d.engine.findByTag('remote-player'); if (g && m25d.engine.byId.has(e.id)) { e.position.set([g.position[0] + 0.2, g.position[1], g.position[2]]); if (e.body) { e.body.prev.set(e.position); e.body.velocity.fill(0); } } }, 50); return 1; })()`);
ok('l’ami prend des dégâts au contact', await until(B, `${S('skills')}.hp < ${bh0}`, 10000));
await A.ev(`clearInterval(window.__pin); m25d.engine.byId.get(${target.id}).runtime.calmUntil = m25d.engine.time + 900; 1`);

// ---------- Terrain partagé
const cell = await B.J(`(() => { const p = m25d.engine.findByTag('player').position; return [Math.floor(p[0]) + 2.5, Math.floor(p[2]) + 0.5, p[1] + 0.3]; })()`);
const hA0 = await A.ev(`${S('terrain')}.heightAt(${cell[0]}, ${cell[1]}, 999)`);
await B.ev(`(() => { const t = ${S('terrain')}; t.adjustCell(${cell[0]}, ${cell[1]}, 1, ${cell[2]}); m25d.engine.signals.emit('hero:build', { material: 'terre', cell: [${cell[0]}, ${cell[1]}], delta: 1, y: ${cell[2]} }); return 1; })()`);
ok('construction de l’ami visible chez l’hôte', await until(A, `${S('terrain')}.heightAt(${cell[0]}, ${cell[1]}, 999) > ${hA0}`, 5000));

// ---------- Cadeau, émote
await B.ev(`${S('inventory')}.add('metal', 2)`);
const am0 = await A.ev(`${S('inventory')}.count('metal')`);
const gm = await B.ev(`${S('coop')}.give('metal')`);
ok('cadeau reçu par l’hôte', await until(A, `${S('inventory')}.count('metal') === ${am0 + 1}`, 5000) && (await B.ev(`${S('inventory')}.count('metal')`)) === 1, gm);
await A.ev(`${S('coop')}.emote('coeur')`);
ok('émote affichée au-dessus de l’hôte chez l’ami', await until(B, `[...document.querySelectorAll('.m25d-coop-tag')].some((t) => !t.hidden && t.textContent.includes('❤'))`, 5000));

// ---------- Relever un ami tombé
await B.ev(`${S('skills')}.damage(99, null, 'hit')`);
ok('l’ami tombe', await until(B, `${S('skills')}.dead`, 3000));
await until(A, `${S('coop')}.partner && ${S('coop')}.partner.pose && ${S('coop')}.partner.pose.dead`, 5000);
await A.ev(`(() => { const g = m25d.engine.findByTag('remote-player').position, p = m25d.engine.findByTag('player'); p.position.set([g[0] + 1, g[1] + 0.3, g[2]]); p.body.prev.set(p.position); p.body.velocity.fill(0); return 1; })()`);
ok('bouton « Relever » proposé à l’hôte', await until(A, `!document.querySelector('.m25d-coop-help').hidden`, 5000));
const hb = await A.J(`(() => { const r = document.querySelector('.m25d-coop-help').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
await A.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: hb.x, y: hb.y, button: 'left', clickCount: 1 }); await sleep(60);
await A.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: hb.x, y: hb.y, button: 'left', clickCount: 1 });
ok('l’ami est relevé sur place', await until(B, `!${S('skills')}.dead`, 4000));

// ---------- Même heure chez les deux
await A.ev(`m25d.engine.services.get('daynight').setPhase('night', 0.3)`);
ok('la nuit tombe aussi chez l’ami', await until(B, `m25d.engine.services.get('daynight').phase === 'night'`, 6000));
await A.ev(`m25d.engine.services.get('daynight').setPhase('day', 0.1)`);
// ---------- Panneau au doigt
await B.ev(`${S('coop')}.openPanel()`); await sleep(400);
await B.send('Page.captureScreenshot', { format: 'png' }).then((r) => import('node:fs').then((fs) => fs.writeFileSync('/tmp/shots/cdp13-panel.png', Buffer.from(r.result.data, 'base64'))));
ok('panneau connecté : émotes et cadeaux', await B.ev(`!!document.querySelector('.m25d-coop [aria-label="Émote salut"]') && !!document.querySelector('.m25d-coop [aria-label="Quitter la partie à deux"]')`));
ok('connecté : le jeu ne se met pas en pause', await B.ev(`!m25d.engine.paused`));
await B.ev(`${S('coop')}.closePanel()`);

// ---------- Départ : l'ami retrouve son monde
await B.ev(`${S('coop')}.leave()`);
ok('l’hôte apprend le départ', await until(A, `${S('coop')}.role === null && !m25d.engine.findByTag('remote-player')`, 6000));
ok('l’ami retrouve son propre monde', await until(B, `m25d.engine.mode === 'edit' && m25d.engine.findAllByTag('marqueur').length === ${marks}`, 6000), JSON.stringify(await B.J(`({ m: m25d.engine.mode, n: m25d.engine.findAllByTag('marqueur').length, names: m25d.engine.entities.slice(0, 3).map((e) => e.name), r: ${S('coop')}.role, st: ${S('coop')}.status })`)));
ok('l’hôte joue toujours', (await A.ev(`m25d.engine.mode`)) === 'play');
for (const [n, s] of [['hôte', A], ['ami', B]]) {
  const exc = s.logs.filter((l) => l.includes('[EXC]') || l.startsWith('[error]'));
  ok(`aucune erreur console (${n})`, exc.length === 0, exc.slice(0, 4).join(' | '));
}
A.close(); B.close(); process.exit(0);
