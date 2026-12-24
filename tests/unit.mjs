import assert from 'node:assert/strict';
const root = process.argv[2];
const M = await import(root + '/src/math.js');
const { Physics, Body } = await import(root + '/src/physics.js');
const PS = await import(root + '/src/plugin-system.js');
const SP = await import(root + '/src/sprites.js');
const { AIPluginBuilder } = await import(root + '/src/ai-plugin-builder.js');
const { vec3, mat4 } = M;
const near = (a, b, e = 1e-4) => Math.abs(a - b) < e;
let n = 0; const ok = (name) => { n++; console.log('✓', name); };

// fromTRS == T*Ry*Rx*Rz*S
{
  const rx = 0.3, ry = -1.1, rz = 0.7;
  const Rx = mat4.create(); Rx[5] = Math.cos(rx); Rx[6] = Math.sin(rx); Rx[9] = -Math.sin(rx); Rx[10] = Math.cos(rx);
  const Ry = mat4.create(); Ry[0] = Math.cos(ry); Ry[2] = -Math.sin(ry); Ry[8] = Math.sin(ry); Ry[10] = Math.cos(ry);
  const Rz = mat4.create(); Rz[0] = Math.cos(rz); Rz[1] = Math.sin(rz); Rz[4] = -Math.sin(rz); Rz[5] = Math.cos(rz);
  const S = mat4.create(); S[0] = 2; S[5] = 3; S[10] = 0.5;
  const T = mat4.create(); T[12] = 1; T[13] = 2; T[14] = 3;
  const ref = mat4.create();
  mat4.multiply(ref, T, Ry); mat4.multiply(ref, ref, Rx); mat4.multiply(ref, ref, Rz); mat4.multiply(ref, ref, S);
  const got = mat4.fromTRS(mat4.create(), [1, 2, 3], [rx, ry, rz], [2, 3, 0.5]);
  for (let i = 0; i < 16; i++) assert.ok(near(ref[i], got[i]), `TRS[${i}] ${ref[i]} vs ${got[i]}`);
  const inv = mat4.invert(mat4.create(), got); const id = mat4.multiply(mat4.create(), got, inv);
  for (let i = 0; i < 16; i++) assert.ok(near(id[i], i % 5 === 0 ? 1 : 0));
  ok('mat4 fromTRS / invert');
}
// view-proj: point at center projects to NDC 0,0 ; ray from ndc hits it
{
  const v = mat4.lookAt(mat4.create(), [5, 5, 5], [0, 0, 0], [0, 1, 0]);
  const p = mat4.perspective(mat4.create(), 1, 16 / 9, 0.1, 100);
  const vp = mat4.multiply(mat4.create(), p, v);
  const o = vec3.transformMat4(vec3.create(), [0, 0, 0], vp);
  assert.ok(near(o[0], 0) && near(o[1], 0));
  const inv = mat4.invert(mat4.create(), vp);
  const ro = vec3.create(), rd = vec3.create();
  M.ray.fromNDC(ro, rd, 0, 0, inv);
  const t = M.ray.intersectAABB(ro, rd, [-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]);
  assert.ok(t > 0 && near(t, Math.sqrt(75) - 0.1 - Math.sqrt(3) * 0.5 * 0 , 2));
  ok('projection / picking ray');
}
// physics
function world() {
  const ph = new Physics();
  ph.setStatic(1, [-10, -1, -10], [10, 0, 10]);
  ph.setStatic(2, [2, 0, -1], [3, 0.5, 1]);      // marche 0.5
  ph.setStatic(3, [-4, 0, -5], [-3, 3, 5]);      // mur
  return ph;
}
{
  const ph = world();
  const pos = vec3.create(0, 3, 0); const b = ph.addBody(new Body(pos));
  for (let i = 0; i < 120; i++) ph.step(1 / 60);
  assert.ok(b.onGround && near(pos[1], 0, 1e-3), 'au sol ' + pos[1]);
  let guard = 0; while (pos[0] < 2.6 && guard++ < 200) { b.velocity[0] = 4; ph.step(1 / 60); }
  assert.ok(pos[1] > 0.49 && pos[0] >= 2.6, 'step-up ' + pos[0] + ',' + pos[1]);
  ok('gravité + sol + step-up');
  const p2 = vec3.create(0, 0.01, 0); const b2 = ph.addBody(new Body(p2));
  for (let i = 0; i < 120; i++) { b2.velocity[0] = -6; ph.step(1 / 60); }
  assert.ok(near(p2[0], -3 + 0.3, 1e-2), 'mur ' + p2[0]);
  ok('collision mur');
}
{ // determinism under different frame partitions
  const run = (dts) => { const ph = world(); const pos = vec3.create(0, 4, 0); const b = ph.addBody(new Body(pos)); b.velocity[0] = 3; b.velocity[2] = 1; for (const dt of dts) ph.step(dt); return Array.from(pos); };
  const a = run(Array(240).fill(1 / 60));
  const dts = []; let acc = 0; const rng = M.mulberry32(7); while (acc < 4 - 1e-9) { const d = Math.min(1 / 60 * (0.3 + rng() * 2), 4 - acc); dts.push(d); acc += d; }
  const b = run(dts);
  for (let i = 0; i < 3; i++) assert.ok(near(a[i], b[i], 0.06), `det ${a} vs ${b}`);
  ok('déterminisme pas fixe');
}
{ const ph = world(); assert.equal(ph.groundBelow(2.5, 5, 0), 0.5); assert.ok(near(ph.raycast([0, 1, 0], [-1, 0, 0], 10), 3)); ok('groundBelow / raycast'); }
// signals
{
  const s = new PS.SignalBus(); const got = [];
  const owner = {};
  s.on('a:b', (p) => got.push('exact' + p)); s.on('a:*', (p, n) => got.push('wild' + n), owner); s.on('*', () => got.push('all'));
  s.emit('a:b', 1); s.offOwner(owner); s.emit('a:b', 2);
  assert.deepEqual(got, ['exact1', 'wilda:b', 'all', 'exact2', 'all']);
  s.on('loop', () => s.emit('loop')); let errs = 0; s.onError = () => errs++; s.emit('loop'); assert.equal(errs, 1);
  ok('SignalBus (wildcard, owner, anti-récursion)');
}
{
  const sch = { a: { type: 'number', default: 2, min: 0, max: 5 }, b: { type: 'enum', options: ['x', 'y'] }, c: { type: 'vec3' }, d: { type: 'color', default: '#ABCDEF' } };
  assert.deepEqual(PS.normalizeProps(sch, { a: 99, b: 'z', c: [1, 'q', 3] }), { a: 5, b: 'x', c: [1, 0, 3], d: '#abcdef' });
  assert.equal(PS.staticAnalyze('export default {}; fetch("x")').ok, false);
  assert.equal(PS.staticAnalyze('const allocation = 3; export default { id:"ai-x" }').ok, true);
  assert.equal(PS.staticAnalyze('import x from "y"; export default {}').ok, false);
  ok('schémas / analyse statique');
}
{
  const log = [];
  const engine = { signals: new PS.SignalBus(), log: (m) => log.push(m), math: M };
  const reg = new PS.PluginRegistry(engine);
  let ticks = 0;
  const def = { id: 'demo', nodes: [{ type: 'Tick', schema: { k: { type: 'int', default: 3 } }, create: (e, p) => ({ update() { ticks += p.k; } }) }] };
  reg.register(def);
  const inst = reg.instantiate('Tick', { name: 'e' }, {}); inst.update(0.1); assert.equal(ticks, 3);
  const bad = reg.instantiate('Tick', { name: 'e' }, {}); bad.impl = { update() { throw new Error('boom'); } }; bad.update(0); bad.update(0);
  assert.ok(bad.faulted);
  assert.throws(() => reg.register({ id: 'other', nodes: [{ type: 'Tick', create() {} }] }), /déjà fourni/);
  reg.register({ ...def, version: '2' }); assert.ok(log.some((m) => m.includes('rechargé')));
  reg.unregister('demo'); assert.equal(reg.getNode('Tick'), null);
  ok('PluginRegistry (isolation fautes, conflits, reload)');
}
{
  const a = SP.generateSpriteAtlas(); const t = SP.generateTileAtlas();
  const opaque = (buf) => { let c = 0; for (let i = 3; i < buf.length; i += 4) if (buf[i]) c++; return c; };
  for (const i of [0, 1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 16, 17, 18, 19]) assert.ok(opaque(a.readCell(i)) > 10, 'cell ' + i);
  for (let i = 0; i < 16; i++) assert.ok(opaque(t.readCell(i)) > 100, 'tile ' + i);
  const a2 = SP.generateSpriteAtlas(); assert.deepEqual(a.buffer.data, a2.buffer.data);
  assert.equal(SP.animFrame(a.anims, 'hero_walk', 0.25), 4);
  ok('atlas procéduraux (déterministes, non vides)');
}
{
  assert.equal(AIPluginBuilder.extractCode('blah\n```js\nexport default {a:1}\n```\nmore'), 'export default {a:1}');
  assert.equal(AIPluginBuilder.extractCode('```javascript\nexport default {b:2}'), 'export default {b:2}');
  ok('extraction de code LLM');
}
// plugins files validate
for (const f of ['patrol', 'dialogue', 'postfx-crt']) { const m = await import(root + '/plugins/' + f + '.js'); PS.validateDefinition(m.default); }
ok('plugins fichiers valides');
console.log(`${n} tests OK`);
{
  const N = await import(root + '/plugins/narrative.js');
  const r = N.parseRecipes('Marche : brique*2 -> block BRICK 1 0.5 1\nPasserelle : brique*2 + coin*2 -> block PLANKS 2 0.25 1\nX : y*1 -> item z 2\nbad line\nQ : a*1 -> block NOPE 1 1 1');
  assert.equal(r.recipes.length, 3); assert.equal(r.errors.length, 2);
  assert.deepEqual(r.recipes[1].cost, { brique: 2, coin: 2 }); assert.equal(r.recipes[0].id, 'marche');
  const st = N.parseStory('start > banner Salut\nvolcano:erupt once +1.5 > emit a:b\n# c\nnope');
  assert.equal(st.rules.length, 2); assert.equal(st.rules[1].delay, 1.5); assert.ok(st.rules[1].once); assert.equal(st.errors.length, 1);
  PS.validateDefinition(N.default);
  console.log('✓ narratif : recettes / DSL / définition');
}
{
  const TR = await import(root + '/plugins/terrain.js');
  const h = new Int8Array([-12, 0, 5, 40, -1, 127 - 87]);
  assert.deepEqual(Array.from(TR.decodeHeights(TR.encodeHeights(h), h.length)), Array.from(h));
  const w = 9, d = 9, g = new Int8Array(w * d); g[40] = 20;
  TR.enforceSlope(g, w, d, [40], 2);
  for (let z = 0; z < d; z++) for (let x = 0; x < w; x++) {
    const i = z * w + x;
    if (x < w - 1) assert.ok(Math.abs(g[i] - g[i + 1]) <= 2, 'pente x');
    if (z < d - 1) assert.ok(Math.abs(g[i] - g[i + w]) <= 2, 'pente z');
  }
  assert.equal(g[40], 20);
  const dh = TR.demoHeights(32, 32, -16, -16);
  const at = (x, z) => dh[(z + 16) * 32 + (x + 16)];
  assert.equal(at(0, 0), 0); assert.equal(at(6, -6), -3); assert.equal(at(6, -14), -3); assert.ok(at(-15, -15) >= 12);
  for (let i = 0; i < 50; i++) { const v = TR.fbm(i * 0.37, i * 0.11, 3); assert.ok(v >= 0 && v <= 1); }
  PS.validateDefinition(TR.default);
  console.log('✓ terrain : encodage, contrainte de pente, carte démo, fBm');
}
{
  const RP = await import(root + '/plugins/rpg.js');
  assert.equal(RP.levelFromXp(0), 0); assert.equal(RP.xpForLevel(1), 25);
  for (let L = 1; L < 30; L++) {
    assert.equal(RP.levelFromXp(RP.xpForLevel(L)), L); assert.equal(RP.levelFromXp(RP.xpForLevel(L) - 1), L - 1);
    assert.ok(RP.xpForLevel(L + 1) - RP.xpForLevel(L) > RP.xpForLevel(L) - RP.xpForLevel(L - 1));
  }
  PS.validateDefinition(RP.default);
  console.log('✓ rpg : courbe d’XP super-linéaire, définition');
}
{
  const ST = await import(root + '/plugins/studio.js');
  assert.deepEqual(ST.parseFrames('24, 25-27'), [24, 25, 26, 27]);
  assert.deepEqual(ST.parseFrames('3-1, x, 70, 5'), [1, 2, 3, 5]);
  assert.deepEqual(ST.parseFrames(''), []);
  assert.ok(ST.DEFAULT_PREFABS.length >= 8 && new Set(ST.DEFAULT_PREFABS.map((p) => p.id)).size === ST.DEFAULT_PREFABS.length);
  PS.validateDefinition(ST.default);
  console.log('✓ studio : parseFrames, archétypes par défaut, définition');
}
{
  const GD = await import(root + '/plugins/guide.js');
  const md = '# Titre\n\nUn **gras** et `code` et [lien](#ancre) [x](javascript:alert(1)).\n\n- a\n- b\n  suite\n\n1. un\n2. deux\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n```sh\nls\n```\n\n> cite\n\n---\n';
  const b = GD.parseMarkdown(md);
  assert.deepEqual(b.map((x) => x.type), ['h', 'p', 'ul', 'ol', 'table', 'code', 'quote', 'hr']);
  assert.deepEqual(b[2].items, ['a', 'b suite']); assert.deepEqual(b[4].head, ['A', 'B']); assert.deepEqual(b[4].rows, [['1', '2']]);
  const inl = GD.parseInline(b[1].text);
  assert.deepEqual(inl.filter((t) => t.t !== 'text').map((t) => t.t), ['b', 'code', 'a', 'a']);
  assert.equal(GD.anchorId('6. Plugins et briques'), 'n-6-plugins-et-briques');
  assert.equal(new Set(GD.STEPS.map((s) => s.id)).size, GD.STEPS.length);
  const fs = await import('node:fs');
  const notice = GD.parseMarkdown(fs.readFileSync(root + '/docs/NOTICE.md', 'utf8'));
  assert.ok(notice.filter((x) => x.type === 'h' && x.level === 2).length >= 12);
  PS.validateDefinition(GD.default);
  for (const f of ['locomotion', 'world-events']) { const m = await import(root + '/plugins/' + f + '.js'); PS.validateDefinition(m.default); }
  console.log('✓ guide : mini-Markdown, notice complète parsée ; locomotion, world-events valides');
}
{
  const TC = await import(root + '/plugins/touch.js');
  PS.validateDefinition(TC.default);
  const { Input } = await import(root + '/src/engine.js');
  const tgt = new EventTarget(); const inp = new Input(tgt);
  inp.virtualDown('Space'); assert.ok(inp.wasPressed('Space') && inp.isDown('Space'));
  inp.endFrame(); inp.virtualDown('Space'); assert.ok(!inp.wasPressed('Space'), 'pas de ré-appui si déjà enfoncée');
  inp.virtualUp('Space'); assert.ok(inp.wasReleased('Space') && !inp.isDown('Space'));
  inp.setStick(3, 4); assert.ok(Math.abs(Math.hypot(inp.stick.x, inp.stick.y) - 1) < 1e-9);
  inp.setStick(0.3, 0.4); const m = inp.moveIntent(); assert.ok(Math.abs(m[0] - 0.3) < 1e-9 && Math.abs(m[1] - 0.4) < 1e-9, 'analogique conservé');
  tgt.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyD', repeat: false }));
  const m2 = inp.moveIntent(); assert.ok(Math.hypot(m2[0], m2[1]) <= 1 + 1e-9, 'norme bornée');
  console.log('✓ tactile : touches virtuelles, manche analogique, intention de déplacement');
}
{
  const RP = await import(root + '/plugins/rpg.js');
  assert.equal(RP.heartsFor(0), 3); assert.equal(RP.heartsFor(8), 5); assert.equal(RP.heartsFor(99), 10);
  assert.deepEqual(RP.heartStates(6, 3), ['full', 'full', 'full']);
  assert.deepEqual(RP.heartStates(3, 3), ['full', 'half', 'empty']);
  assert.deepEqual(RP.heartStates(0, 3), ['empty', 'empty', 'empty']);
  assert.deepEqual(Object.keys(RP.DEATH_ANIMS).sort(), ['hit', 'ice', 'lava']);
  const HE = await import(root + '/plugins/hero.js');
  PS.validateDefinition(HE.default);
  assert.deepEqual(HE.facingXZ(false, [1, 0, 0]), [1, 0]); assert.deepEqual(HE.facingXZ(true, [1, 0, 0]), [-1, -0]);
  assert.ok(HE.isFrontal([1, 0], [0, 0, 0], [2, 0, 0.3])); assert.ok(!HE.isFrontal([1, 0], [0, 0, 0], [-2, 0, 0]));
  const SP2 = await import(root + '/src/sprites.js');
  const atlas = SP2.generateSpriteAtlas();
  for (const k of ['hero_bones', 'hero_molten', 'hero_frozen', 'magic_bolt', 'heart', ...HE.TOOLS.map((t) => t.anim)]) {
    assert.ok(atlas.anims[k], k);
    for (const f of atlas.anims[k].frames) { const c = atlas.readCell(f); let n = 0; for (let i = 3; i < c.length; i += 4) if (c[i]) n++; assert.ok(n > 30, `${k} cellule ${f} vide`); }
  }
  console.log('✓ héros : cœurs, morts, équipement, sprites d’objets');
}
