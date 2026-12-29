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
  assert.deepEqual(ST.parseFrames('3-1, x, 120, 5'), [1, 2, 3, 5]);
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
{
  const SV = await import(root + '/plugins/save.js');
  PS.validateDefinition(SV.default);
  const scene = { format: 'm25d-scene', version: 1, entities: [], ext: {} };
  const rec = { format: SV.SAVE_FORMAT, version: SV.SAVE_VERSION, savedAt: 0, playTime: 3725, scene, runtime: {}, state: { rpg: { hp: 5 }, narrative: { inventory: { bois: 3, pierre: 2 } } } };
  assert.equal(SV.validateSave(rec), null);
  assert.ok(SV.validateSave({ ...rec, format: 'x' }));
  assert.ok(SV.validateSave({ ...rec, version: 99 }));
  assert.ok(SV.validateSave({ ...rec, scene: { format: 'm25d-scene' } }));
  assert.ok(SV.validateSave({ ...rec, runtime: null }));
  assert.ok(SV.validateSave(null));
  assert.equal(SV.formatPlayTime(40), '40 s'); assert.equal(SV.formatPlayTime(720), '12 min'); assert.equal(SV.formatPlayTime(3725), '1 h 02');
  assert.equal(SV.summarize(rec), '♥ 2,5 · 5 objets · 1 h 02');
  assert.equal(SV.summarize(null), 'vide');
  assert.notEqual(SV.slotKey('auto'), SV.slotKey('1'));
  console.log('✓ sauvegarde : format, validation, résumé d’emplacement');
}
{
  const WG = await import(root + '/src/worldgen.js');
  const o = { w: 96, d: 96, x0: -48, z0: -48, seed: 11, seaLevel: -0.25 };
  const a = WG.generateWorld(o), b = WG.generateWorld(o);
  assert.deepEqual(Array.from(a.layers.heights), Array.from(b.layers.heights), 'génération déterministe');
  assert.deepEqual(a.fauna, b.fauna);
  const c = WG.generateWorld({ ...o, seed: 12 });
  assert.notDeepEqual(Array.from(a.layers.heights), Array.from(c.layers.heights), 'graine différente → monde différent');
  for (const k of ['biome', 'surf', 'liquid', 'caveGap']) {
    const u8 = a.layers[k];
    assert.deepEqual(Array.from(WG.rleDecode(WG.rleEncode(u8), u8.length)), Array.from(u8), `RLE ${k}`);
  }
  const hs = a.layers.heights;
  for (let z = 0; z < o.d; z++) for (let x = 1; x < o.w; x++) {
    const i = z * o.w + x;
    assert.ok(hs[i] >= WG.H_MIN && hs[i] <= WG.H_MAX, 'hauteur bornée');
  }
  const big = WG.generateWorld({ w: 192, d: 192, x0: -96, z0: -96, seed: 7, seaLevel: -0.25 });
  assert.ok(big.stats.rivers > 0 && big.stats.caves > 0 && big.flora.length > 100 && big.fauna.length > 20, JSON.stringify(big.stats));
  const biomes = new Set(big.layers.biome);
  assert.ok(biomes.size >= 5, `biomes variés (${biomes.size})`);
  const BE = await import(root + '/plugins/bestiary.js');
  PS.validateDefinition(BE.default);
  const SP3 = await import(root + '/src/sprites.js');
  const at = SP3.generateSpriteAtlas();
  for (const sp of new Set(big.fauna.map((f) => f.species))) {
    assert.ok(BE.SPECIES[sp], `espèce ${sp} décrite`);
    assert.ok(at.anims[BE.SPECIES[sp].anim], `anim ${BE.SPECIES[sp].anim}`);
    const d = BE.creatureDesc(sp, [0, 0, 0]);
    assert.equal(d.components[0].type, 'Creature'); assert.equal(d.components[1].props.maxHp, BE.SPECIES[sp].hp);
  }
  for (const f of new Set(big.flora.map((f) => f.kind))) {
    assert.ok(BE.FLORA_KINDS[f], `flore ${f} décrite`);
    assert.ok(at.anims[BE.FLORA_KINDS[f].anim], `anim flore ${f}`);
    assert.ok(BE.floraDesc(f, [0, 0, 0]).tags.includes(BE.GENERATED_TAG));
  }
  assert.ok(at.anims.bateau, 'sprite du bateau');
  console.log(`✓ monde ouvert : génération déterministe, RLE, ${biomes.size} biomes, ${big.stats.rivers} rivières, ${big.stats.caves} grottes ; bestiaire complet`);
}
{
  const AU = await import(root + '/plugins/audio.js');
  PS.validateDefinition(AU.default);
  assert.ok(Math.abs(AU.midiToHz(69) - 440) < 1e-9 && Math.abs(AU.midiToHz(81) - 880) < 1e-9);
  for (const th of Object.keys(AU.THEMES)) {
    const s1 = AU.composeTheme(th), s2 = AU.composeTheme(th);
    assert.deepEqual(s1, s2, `partition ${th} déterministe`);
    assert.equal(s1.lead.length, 64);
    assert.ok(s1.lead.filter((n) => n !== null).length >= 8, `mélodie ${th}`);
    assert.ok(s1.bass.filter((n) => n !== null).length >= 8, `basse ${th}`);
    for (const n of [...s1.lead, ...s1.bass]) if (n !== null) assert.ok(n >= 24 && n <= 108, `note ${n} audible`);
  }
  assert.notDeepEqual(AU.composeTheme('plaine', 0), AU.composeTheme('plaine', 1));
  assert.equal(AU.themeFor('désert', false), 'désert'); assert.equal(AU.themeFor('désert', true), 'grotte'); assert.equal(AU.themeFor(null, false), 'plaine');
  const TE = await import(root + '/plugins/terrain.js');
  for (const b of ['plaine', 'forêt', 'désert', 'toundra', 'marais', 'montagne', 'plage', 'savane']) assert.ok(AU.THEMES[b], `thème ${b}`);
  const SPT = await import(root + '/src/sprites.js');
  assert.equal(TE.surfaceLook(2, TE.BIOME.DESERT, TE.SURF.SABLE_MOUVANT)[0], SPT.TILES.QUICKSAND);
  assert.equal(TE.surfaceLook(2, TE.BIOME.PLAINE, TE.SURF.GLACE)[3], 'neige');
  assert.equal(TE.surfaceLook(-4, TE.BIOME.MARAIS, TE.SURF.AUTO)[0], SPT.TILES.MUD);
  assert.equal(TE.surfaceLook(14, TE.BIOME.MONTAGNE, TE.SURF.AUTO)[0], SPT.TILES.SNOW);
  console.log('✓ sons : partitions par biome déterministes, notes audibles, thème grotte ; apparence des surfaces');
}
{
  const ME = await import(root + '/plugins/meteor.js');
  const MC = await import(root + '/plugins/mecha.js');
  const KI = await import(root + '/plugins/kiosk.js');
  const BE2 = await import(root + '/plugins/bestiary.js');
  for (const d of [ME.default, MC.default, KI.default]) PS.validateDefinition(d);
  let s = 1; const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const seen = {};
  for (let k = 0; k < 2000; k++) { const g = ME.pickDinoGroup(rnd, true); seen[g.species] = (seen[g.species] || 0) + 1; assert.ok(g.count >= 1 && g.count <= 3); assert.ok(BE2.SPECIES[g.species], g.species); }
  assert.ok(seen.raptor > seen.triceratops && seen.triceratops > seen.trex && seen.trex > 150, JSON.stringify(seen));
  for (let k = 0; k < 300; k++) assert.notEqual(ME.pickDinoGroup(rnd, false).species, 'trex');
  const SP4 = await import(root + '/src/sprites.js');
  const at4 = SP4.generateSpriteAtlas();
  for (const k of ['meteore', 'morceau_meteorite', 'item_metal', 'raptor', 'triceratops', 'trex', 'mecha_idle', 'mecha_walk', 'mecha_punch', 'item_mecha']) assert.ok(at4.anims[k], k);
  const NA = await import(root + '/plugins/narrative.js');
  const rec = NA.parseRecipes ? NA.parseRecipes(NA.default.settings.recipes.default) : null;
  // Lot 6 : l'armure mécha ne se fabrique plus (elle se gagne contre le Grand Squelette) ; une vieille recette est ignorée.
  assert.ok(!rec.recipes.some((r) => r.result.item === 'mecha') && rec.errors.length === 0);
  assert.equal(NA.parseRecipes('Mécha : metal*8 -> item mecha 1').recipes.length, 0);
  assert.ok(rec.recipes.some((r) => r.result.item === 'eclair' && r.cost.torche === 3));
  assert.ok(KI.HOLD_TIME >= 2, 'sortie du mode jeu : appui long');
  console.log(`✓ météorites (raptors ${seen.raptor}, tricératops ${seen.triceratops}, T-rex ${seen.trex} / 2000), mécha, mode jeu`);
}
{
  const PE = await import(root + '/src/peoples.js');
  const AV = await import(root + '/plugins/avatar.js');
  const VI = await import(root + '/plugins/village.js');
  for (const d of [AV.default, VI.default]) PS.validateDefinition(d);
  const SP5 = await import(root + '/src/sprites.js');
  const at5 = SP5.generateSpriteAtlas();
  assert.equal(PE.PEOPLE_IDS.length, 8);
  for (const id of PE.PEOPLE_IDS) {
    const P = PE.PEOPLES[id];
    for (const k of ['idle', 'walk', 'jump', 'swim', 'climb']) assert.ok(at5.anims[P.anims[k]], `${id}.${k} → ${P.anims[k]}`);
    assert.ok(at5.anims[P.villager], `${id} habitant`);
    assert.ok(PE.TASKS[P.likes], `${id} aime ${P.likes}`);
    assert.ok(P.ability.cooldown > 0 && P.ability.label);
  }
  for (const k of ['palmier_homme', 'ver_sable', 'ver_terre', 'loup_joueur', 'totem', 'feu_camp']) assert.ok(at5.anims[k], k);
  // Satisfaction : bornes, logement et tâche aimée comptent.
  assert.equal(PE.satisfaction({ faim: 100, repos: 100, lien: 100 }, { housed: true, liked: true }), 100);
  assert.equal(PE.satisfaction({ faim: 0, repos: 0, lien: 0 }), 0);
  const base = PE.satisfaction({ faim: 50, repos: 50, lien: 50 });
  assert.equal(base, 50);
  assert.equal(PE.satisfaction({ faim: 50, repos: 50, lien: 50 }, { housed: true }), 58);
  assert.equal(PE.mood(80).rate > PE.mood(50).rate && PE.mood(50).rate > PE.mood(20).rate && PE.mood(20).rate > PE.mood(5).rate, true);
  // Besoins : le travail fatigue plus, la hutte repose mieux, la fête et le chaman renforcent le lien.
  const n0 = { faim: 80, repos: 80, lien: 50 };
  const w = PE.stepNeeds(n0, 60, { activity: 'work' }), i = PE.stepNeeds(n0, 60, { activity: 'idle' });
  assert.ok(w.faim < i.faim && w.repos < i.repos);
  assert.ok(PE.stepNeeds(n0, 20, { activity: 'restHut' }).repos > PE.stepNeeds(n0, 20, { activity: 'rest' }).repos);
  assert.ok(PE.stepNeeds(n0, 60, { nearShaman: true }).lien > i.lien && PE.stepNeeds(n0, 60, { feast: true }).lien > 99);
  assert.deepEqual(n0, { faim: 80, repos: 80, lien: 50 }, 'stepNeeds pur');
  const z = PE.stepNeeds({ faim: 1, repos: 1, lien: 1 }, 6000, { activity: 'work' });
  assert.ok(z.faim === 0 && z.repos === 0 && z.lien === 0);
  // Conversion : jamais par la force.
  assert.equal(PE.conversionChance({ wildSpecies: 'yeti', people: 'yeti', hurt: true }), 0);
  assert.equal(PE.conversionChance({ wildSpecies: 'trex', people: 'loup', harmony: 100 }), 0);
  assert.ok(PE.conversionChance({ wildSpecies: 'yeti', people: 'yeti' }) > PE.conversionChance({ wildSpecies: 'yeti', people: 'slime' }));
  assert.ok(PE.conversionChance({ wildSpecies: 'slime', people: 'slime', harmony: 90 }) > PE.conversionChance({ wildSpecies: 'slime', people: 'slime', harmony: 20 }));
  assert.equal(PE.conversionChance({ wildSpecies: 'loup', people: 'humain', rivalSatisfaction: 70 }), 0, 'un habitant heureux reste chez lui');
  assert.ok(PE.conversionChance({ wildSpecies: 'loup', people: 'humain', rivalSatisfaction: 10 }) > 0.5);
  for (const sp of Object.keys(PE.KIN)) for (const id of PE.PEOPLE_IDS) for (const h of [0, 50, 100]) {
    const c = PE.conversionChance({ wildSpecies: sp, people: id, harmony: h });
    assert.ok(c >= 0 && c <= 0.95, `${sp}/${id}/${h}`);
  }
  // Noms déterministes ; répartition automatique.
  assert.equal(PE.villagerName('yeti', 42), PE.villagerName('yeti', 42));
  assert.ok(/^[A-Z]/.test(PE.villagerName('slime', 7)));
  const tk = PE.autoTasks(6, { nourriture: 0 }, 0);
  assert.equal(tk.length, 6); assert.ok(tk.includes('cueilleur') && tk.includes('batisseur'));
  for (const t of tk) assert.ok(PE.TASKS[t]);
  assert.ok(!PE.autoTasks(2, { nourriture: 50 }, 5).includes('batisseur'));
  assert.equal(VI.PLAYER_PEOPLE, 'joueur');
  console.log('✓ peuples : 8 avatars complets, satisfaction, besoins, conversion douce, tâches automatiques');
}
{
  const AR = await import(root + '/src/arcana.js');
  for (const f of ['survival', 'magic', 'boss']) PS.validateDefinition((await import(root + `/plugins/${f}.js`)).default);
  // Éléments : cycle de faiblesses complet, immunité à son propre élément.
  for (const e of AR.ELEMENT_IDS) assert.ok(AR.ELEMENTS[AR.ELEMENTS[e].strong], e);
  assert.equal(AR.elementMultiplier('glace', 'glace', 'feu'), 2);
  assert.equal(AR.elementMultiplier('feu', 'glace', 'feu'), 0);
  assert.equal(AR.elementMultiplier(null, 'glace', 'feu'), 1);
  assert.equal(AR.crystalElement('cristal_foudre'), 'foudre'); assert.equal(AR.crystalElement('cristal_x'), null);
  // Accessoires : identifiants, fusion.
  assert.equal(AR.accessoryItem('anneau', 2, 'feu'), 'anneau2_feu');
  assert.deepEqual(AR.parseAccessory('bottes3_glace'), { type: 'bottes', tier: 3, element: 'glace' });
  assert.equal(AR.parseAccessory('bottes4'), null); assert.equal(AR.parseAccessory('anneau1_eau'), null);
  assert.equal(AR.fuse('anneau1', 'anneau1').result, 'anneau2');
  assert.equal(AR.fuse('anneau1_feu', 'anneau1').result, 'anneau2_feu');
  assert.ok(!AR.fuse('anneau1_feu', 'anneau1_glace').ok);
  assert.ok(!AR.fuse('anneau1', 'bottes1').ok && !AR.fuse('anneau1', 'anneau2').ok && !AR.fuse('anneau3', 'anneau3').ok);
  assert.deepEqual(AR.fuse('amulette2', 'cristal_terre'), { ok: true, result: 'amulette2_terre', consumed: ['amulette2', 'cristal_terre'] });
  assert.equal(AR.fuse('cristal_feu', 'bottes1').result, 'bottes1_feu');
  assert.ok(!AR.fuse('bottes1_feu', 'cristal_glace').ok);
  const fx = AR.accessoryEffects({ anneau: 'anneau3_feu', amulette: 'amulette2', bottes: 'bottes2_glace' });
  assert.deepEqual([fx.damage, fx.hearts, fx.speed, fx.immune.sort().join(',')], [3, 2, 0.16, 'ice,lava']);
  assert.equal(AR.accessoryEffects({ anneau: 'anneau1_feu' }).immune.length, 0, 'immunité dès le rang 2');
  // Sorts
  assert.equal(AR.spellCost(AR.SPELLS.feu, 0), 3); assert.equal(AR.spellCost(AR.SPELLS.feu, 5), 1);
  assert.deepEqual(AR.knownSpells((k) => (k === 'rune_glace' || k === 'rune_terre' ? 1 : 0)), ['glace', 'terre']);
  // Survie
  assert.ok(AR.stepHunger(50, 60, 'swim') < AR.stepHunger(50, 60, 'move') && AR.stepHunger(50, 60, 'move') < AR.stepHunger(50, 60, 'idle'));
  assert.equal(AR.stepHunger(1, 9999), 0); assert.equal(AR.eat(90, 'ragout'), 100); assert.equal(AR.eat(10, 'baies'), 24);
  assert.ok(AR.canCook(AR.COOKING[0], (k) => ({ baies: 2, champignon: 1 })[k] || 0) && !AR.canCook(AR.COOKING[1], () => 1));
  // Boss
  for (const id of AR.BOSS_IDS) { const b = AR.BOSSES[id]; assert.ok(AR.ELEMENTS[b.weak] && (b.onlyWeak ? b.element === null : AR.ELEMENTS[b.element]) && b.weak !== b.element && AR.parseAccessory(b.reward.accessory), id); }
  assert.equal(AR.bossPhase(30, 40), 1); assert.equal(AR.bossPhase(20, 40), 2); assert.ok(AR.specialEvery(2) < AR.specialEvery(1));
  // Recettes de l'atelier, sprites, cristaux du monde
  const NA2 = await import(root + '/plugins/narrative.js');
  const rc = NA2.parseRecipes(NA2.default.settings.recipes.default);
  assert.equal(rc.errors.length, 0);
  for (const it of ['rune_feu', 'anneau1', 'amulette1', 'bottes1', 'coffre', 'lit', 'feu']) assert.ok(rc.recipes.some((r) => r.result.item === it), it);
  const SP6 = await import(root + '/src/sprites.js');
  const at6 = SP6.generateSpriteAtlas();
  for (const k of ['cristal', 'orbe', 'coffre', 'lit', 'gemme']) assert.ok(at6.anims[k], k);
  for (const id of AR.BOSS_IDS) assert.ok(at6.anims[AR.BOSSES[id].anim], id);
  const BE3 = await import(root + '/plugins/bestiary.js');
  for (const e of AR.ELEMENT_IDS) assert.ok(BE3.FLORA_KINDS[`cristal_${e}`], e);
  const WG = await import(root + '/src/worldgen.js');
  const w = WG.generateWorld ? WG.generateWorld({ w: 96, d: 96, seed: 7 }) : null;
  if (w) { const cr = w.flora.filter((f) => f.kind.startsWith('cristal_')); assert.ok(cr.length >= 4, `cristaux : ${cr.length}`); assert.ok(cr.every((f) => BE3.FLORA_KINDS[f.kind])); }
  console.log(`✓ lot 3 : éléments, fusion, effets d’accessoires, sorts, faim, boss, recettes${w ? `, ${w.flora.filter((f) => f.kind.startsWith('cristal_')).length} cristaux dans un monde 96²` : ''}`);
}

// ---------------------------------------------------------------- Lot 4 : créateur (monstres, PNJ, objets, règles)
{
  const CR = await import(root + '/src/creator.js');
  const m = CR.normalizeMonster({ name: 'Crapaud Géant', hp: 9999, speed: -3, behaviour: 'inconnu', element: 'feu', tint: 'pas une couleur' });
  assert.equal(m.id, 'crapaud-geant');
  assert.ok(m.hp <= 200 && m.speed >= 0 && m.behaviour in CR.MONSTER_BEHAVIOURS && /^#[0-9a-f]{6}$/i.test(m.tint));
  const d = CR.compileMonster(m, [1, 2, 3]);
  assert.ok(d.tags.includes('enemy') && d.tags.includes('creation') && d.tags.includes('cree-crapaud-geant'));
  assert.deepEqual(d.components.map((c) => c.type), ['Health', 'Brain']);
  assert.equal(d.components[1].props.element, 'feu');
  const n = CR.normalizeNpc({ name: 'Marchande', role: 'marchand', want: 'Baies', wantQty: 3, give: 'coin', giveQty: 2 });
  assert.equal(n.want, 'baies');
  const nd = CR.compileNpc(n, [0, 0, 0]);
  assert.deepEqual(nd.components.map((c) => c.type), ['InteractableDialogue', 'Brain', 'NpcRole']);
  assert.equal(CR.npcDeal(n, () => 1).ok, false);
  const deal = CR.npcDeal(n, () => 5);
  assert.deepEqual([deal.ok, deal.take.baies, deal.give.coin], [true, 3, 2]);
  const q = CR.normalizeNpc({ name: 'Sage', role: 'quete', want: 'bois', wantQty: 2, give: 'metal', thanks: 'Bravo' });
  assert.equal(CR.npcDeal(q, () => 9, true).ok, false, 'quête déjà faite');
  assert.equal(CR.npcDeal(q, () => 9, true).text, 'Bravo');
  const it = CR.normalizeItem({ name: 'Potion Verte', kind: 'potion', heal: 4, mana: 3, recipe: { baies: 2, 'Gelée': 1, potion_verte: 1 } });
  assert.equal(it.id, 'potion_verte');
  assert.deepEqual(it.recipe, { baies: 2, gelee: 1 }, 'pas d’auto-ingrédient');
  const line = CR.itemRecipeLine(it);
  const NA4 = await import(root + '/plugins/narrative.js');
  const pr = NA4.parseRecipes(line);
  assert.equal(pr.errors.length, 0, pr.errors.join(';'));
  assert.deepEqual([pr.recipes[0].result.item, pr.recipes[0].cost.baies], ['potion_verte', 2]);
  assert.equal(CR.itemRecipeLine({ name: 'Rien' }), null);
  const r = CR.normalizeRule({ trigger: { kind: 'zone', x: 3, z: -4, radius: 999 }, action: { kind: 'apparaitre', monster: 'Crapaud Géant', count: 50 } });
  assert.deepEqual([r.trigger.radius, r.action.count, r.action.monster, r.once], [50, 8, 'crapaud-geant', true]);
  assert.match(CR.ruleText(r), /^Quand le joueur entre dans la zone \(3, -4\)/);
  assert.match(CR.ruleText({ trigger: { kind: 'minuterie', every: 30 }, action: { kind: 'meteorite' } }), /^Toutes les 30 s, faire tomber une météorite\.$/);
  const s = CR.normalizeRule({ action: { kind: 'signal', name: 'mon<script>:evt' } });
  assert.equal(s.action.name, 'monscript:evt');
  const p = CR.normalizeProject({ monsters: [{ name: 'A' }, { name: 'a' }, { name: 'B' }], npcs: 'x', items: [{ name: 'Pain' }], rules: [{}, null] });
  assert.deepEqual([p.monsters.length, p.npcs.length, p.items.length], [2, 0, 1]);
  assert.ok(p.rules.length >= 1);
  console.log('✓ lot 4 : créateur — monstres, PNJ (marchand/quête), objets et recettes, règles « quand… alors… », projet');
}

// ---------------------------------------------------------------- Lot 4 : jeu à deux (netcode pur, zéro confiance)
{
  const NC = await import(root + '/src/netcode.js');
  const sdp = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\na=candidate:1 1 udp 2122260223 abc.local 5000 typ host\r\n';
  const code = await NC.encodeCode('offer', sdp, 'Léo');
  assert.match(code, /^M25D[01]-I\./);
  const back = await NC.decodeCode(code.slice(0, 20) + '\n ' + code.slice(20), 'offer');
  assert.deepEqual([back.sdp, back.name], [sdp, 'Léo'], 'espaces et retours à la ligne ignorés');
  await assert.rejects(NC.decodeCode(code, 'answer'), /invitation/);
  await assert.rejects(NC.decodeCode('bonjour', 'offer'), /illisible/);
  assert.equal(NC.sdpCandidates(sdp), 1);
  // Rôles : un invité ne dicte pas le monde, un hôte n'envoie pas de coups.
  assert.equal(NC.validateMessage({ t: 'state', e: [] }, 'guest'), null);
  assert.equal(NC.validateMessage({ t: 'hit', id: 1, dmg: 2 }, 'host'), null);
  assert.equal(NC.validateMessage({ t: 'kill', id: 3 }, 'guest'), null);
  assert.deepEqual(NC.validateMessage({ t: 'hit', id: 7, dmg: 999, el: 'poison' }, 'guest'), { t: 'hit', id: 7, dmg: 12, element: null });
  assert.equal(NC.validateMessage({ t: 'gift', item: '../x', qty: 1 }, 'guest'), null);
  assert.equal(NC.validateMessage({ t: 'gift', item: 'bois', qty: 5000 }, 'host').qty, 10);
  assert.equal(NC.validateMessage({ t: 'cell', x: 1, z: 1, y: 0, d: 0 }, 'guest'), null, 'case sans effet refusée');
  assert.equal(NC.validateMessage({ t: 'cell', x: 1, z: 1, y: 0, d: -9 }, 'guest').d, -2);
  assert.equal(NC.validateMessage({ t: 'pose', s: { p: [NaN, 0, 0] } }, 'host'), null);
  const ps = NC.validateMessage({ t: 'pose', s: { p: [1, 2, 3], anim: '<img>', hp: 4, max: 6, tint: 'red' } }, 'guest');
  assert.deepEqual([ps.s.anim, ps.s.tint], ['hero_idle', '#ffffff']);
  const st = NC.validateMessage({ t: 'state', e: [[5, 1, 2, 3, 'slime_bounce', 0, 1, 1, '#ff0000', 0.5], ['x'], [6, 1, 2, 3, 'a b', 0, 1, 1, '#fff', 1]] }, 'host');
  assert.equal(st.e.length, 1);
  assert.equal(NC.validateMessage({ t: 'emote', e: 'insulte' }, 'guest'), null);
  assert.equal(NC.validateMessage({ t: 'hello', name: 'A\u202eB', av: 'yeti' }, 'guest').name, 'AB', 'caractères de contrôle retirés');
  // Débit, réassemblage, interpolation
  const rl = new NC.RateLimiter({ gift: [1, 2] });
  assert.deepEqual([rl.allow('gift', 0), rl.allow('gift', 0), rl.allow('gift', 0), rl.allow('gift', 1.01)], [true, true, false, true]);
  const data = new Uint8Array(40000).map((_, i) => i % 251);
  const rx = new NC.Reassembler();
  const parts = NC.chunk(data);
  rx.begin(9, parts.length, data.length);
  let out = null;
  for (const p of parts) out = rx.push(9, p);
  assert.deepEqual(out, data);
  rx.begin(10, 1, 4);
  assert.throws(() => rx.push(10, new Uint8Array(8)), /plus gros/);
  assert.throws(() => rx.begin(11, 1, NC.MAX_SCENE_BYTES + 1), /invalide/);
  const z = await NC.deflate(new TextEncoder().encode('x'.repeat(5000)));
  assert.ok(z.byteLength < 200);
  await assert.rejects(NC.inflate(z, 1000), /volumineuses/, 'bombe de décompression bornée');
  const it = new NC.Interp(0.1);
  it.push(0, [0, 0, 0]); it.push(1, [10, 0, 0]);
  assert.ok(Math.abs(it.sample(0.6)[0] - 5) < 1e-9);
  console.log('✓ lot 4 : jeu à deux — codes d’invitation, validation par rôle, bornes, débit, réassemblage, anti-bombe, interpolation');
}

// ---------------------------------------------------------------- Lot 5 : jour / nuit, lumières, nuit, construction
{
  const NF = await import(root + '/src/nightfall.js');
  const cfg = { day: 100, dusk: 10, night: 50, dawn: 10 };
  assert.equal(NF.cycleLength(cfg), 170);
  assert.deepEqual([NF.cycleAt(0, cfg).phase, NF.cycleAt(105, cfg).phase, NF.cycleAt(130, cfg).phase, NF.cycleAt(165, cfg).phase, NF.cycleAt(175, cfg).phase], ['day', 'dusk', 'night', 'dawn', 'day']);
  assert.equal(NF.cycleAt(40, cfg).untilNight, 70);
  assert.equal(NF.cycleAt(175, cfg).day, 2);
  assert.equal(NF.cycleAt(130, cfg).darkness, 1);
  assert.ok(NF.cycleAt(105, cfg).darkness > 0 && NF.cycleAt(105, cfg).darkness < 1);
  assert.equal(NF.phaseStart('night', cfg), 110);
  assert.equal(NF.clock(125.2), '2:06');
  const base = { sunColor: [1, 0.9, 0.7], skyAmbient: [0.35, 0.4, 0.55], groundAmbient: [0.2, 0.18, 0.16], fogColor: [0.1, 0.12, 0.17], spriteLight: 1, sunElevation: 52 };
  const dayEnv = NF.blendEnv(base, { phase: 'day', darkness: 0 });
  const nightEnv = NF.blendEnv(base, { phase: 'night', darkness: 1 });
  assert.deepEqual(dayEnv.sunColor, base.sunColor);
  assert.deepEqual(nightEnv.skyAmbient, NF.NIGHT_PALETTE.skyAmbient);
  assert.ok(nightEnv.spriteLight < dayEnv.spriteLight);
  const lights = [{ p: [0, 1, 0], radius: 5 }, { p: [10, 1, 0], radius: 8 }];
  assert.equal(NF.litBy([3, 0, 0], lights), lights[0]);
  assert.equal(NF.litBy([0, 0, 4.5], lights), null, 'bord de la lumière : pas encore éclairé');
  assert.ok(NF.lightGain(1) > NF.lightGain(0) && NF.lightGain(0) > 0);
  const seen = new Set(); for (let i = 0; i < 100; i++) seen.add(NF.pickSpecies(i / 100));
  assert.deepEqual([...seen].sort(), [...NF.NIGHT_IDS].sort());
  for (const id of NF.NIGHT_IDS) {
    const d = NF.nightCreatureDesc(id, [1, 2, 3]);
    assert.ok(d.tags.includes('night') && d.tags.includes('enemy'));
    assert.deepEqual(d.components.map((c) => c.type), ['Health', 'Brain']);
  }
  assert.equal(NF.NIGHT_SPECIES.hibou_lune.damage, 0, 'le hibou ne fait pas mal');
  assert.deepEqual(NF.stackSlot(2, []), { y: 2.5, level: 0 });
  assert.deepEqual(NF.stackSlot(2, [3, 4]), { y: 4.5, level: 2 });
  assert.equal(NF.stackSlot(0, [8]), null);
  assert.ok(NF.overlapsBody(0.5, 0.5, 0.5, [0.9, 0, 0.5], 0.3, 1.2));
  assert.ok(!NF.overlapsBody(0.5, 0.5, 0.5, [1.9, 0, 0.5], 0.3, 1.2));
  assert.deepEqual(NF.snapCell(-0.2, 3.7), [-0.5, 3.5]);
  const NA5 = await import(root + '/plugins/narrative.js');
  const rc5 = NA5.parseRecipes(NA5.default.settings.recipes.default);
  assert.equal(rc5.errors.length, 0, rc5.errors.join(';'));
  for (const it of ['bloc_bois', 'brique', 'torche', 'lampe', 'armure_gelee']) assert.ok(rc5.recipes.some((r) => r.result.item === it), it);
  assert.ok(rc5.recipes.find((r) => r.result.item === 'lampe').cost.lave >= 1, 'lampe = bois + lave');
  const SP7 = await import(root + '/src/sprites.js');
  const at7 = SP7.generateSpriteAtlas();
  assert.equal(at7.cellCount, 128);
  for (const k of ['squelette', 'ombrelet', 'hibou_lune', 'torche', 'lampe', 'armure_gelee', 'mecha_idle', 'mecha_walk']) assert.ok(at7.anims[k] && at7.anims[k].frames.every((f) => at7.readCell(f).some((v, i) => i % 4 === 3 && v)), k);
  // Mécha (lot 6, d'après le dessin) : deux grands yeux ronds séparés à pupille cyan, sourcils en V qui ne se touchent pas.
  const m = at7.readCell(75), px = (x, y) => { const i = (y * 16 + x) * 4; return (m[i] << 16) | (m[i + 1] << 8) | m[i + 2]; };
  const P6 = SP7.MECHA_PALETTE;
  assert.ok(px(5, 3) === P6.pupil && px(10, 3) === P6.pupil && px(6, 4) === P6.eye && px(9, 4) === P6.eye);
  assert.ok(px(7, 3) !== P6.eye && px(8, 3) !== P6.eye && px(7, 3) !== P6.pupil, 'yeux séparés');
  assert.ok(px(5, 2) === P6.brow && px(10, 2) === P6.brow && px(7, 2) !== P6.brow && px(8, 2) !== P6.brow, 'sourcils en V séparés');
  console.log('✓ lot 5 : cycle jour / nuit, éclairage, lumières, créatures de la nuit, piles de blocs, recettes, sprites (mécha aux yeux en V)');
}

// ---------------------------------------------------------------- Lot 6 : jungle, tigres, éclair, Grand Squelette, peuple mécha
{
  const WG = await import(root + '/src/worldgen.js');
  const WI = await import(root + '/src/wilds.js');
  const JU = await import(root + '/plugins/jungle.js');
  const TH = await import(root + '/plugins/thunder.js');
  const MPP = await import(root + '/plugins/mechapeople.js');
  const BE6 = await import(root + '/plugins/bestiary.js');
  const TE6 = await import(root + '/plugins/terrain.js');
  const AR6 = await import(root + '/src/arcana.js');
  const SP6 = await import(root + '/src/sprites.js');
  for (const d of [JU.default, TH.default, MPP.default]) PS.validateDefinition(d);
  // Monde : jungle et région cybernétique dans chaque monde testé ; faune et flore cohérentes.
  for (const seed of [7, 1, 11, 42]) {
    const r = WG.generateWorld({ w: 192, d: 192, x0: -96, z0: -96, seed, maxFlora: 2400, maxFauna: 220 });
    assert.ok(r.stats.jungle >= 192 * 192 * 0.02, `jungle ${seed}`);
    assert.ok(r.regions.cyber && r.regions.cyber.radius >= 9, `cyber ${seed}`);
    const c = r.regions.cyber, L = r.layers;
    const ci = Math.floor(c.x + 96), cj = Math.floor(c.z + 96);
    assert.equal(L.biome[cj * 192 + ci], WG.BIOME.CYBER);
    let cells = 0, wet = 0;
    for (let i = 0; i < L.biome.length; i++) if (L.biome[i] === WG.BIOME.CYBER) { cells++; if (L.water[i] !== WG.WATER_NONE || L.caveGap[i]) wet++; }
    assert.ok(cells > 200 && wet === 0, `plateau sec ${seed}`);
    assert.ok(Math.hypot(c.x - r.spawn[0], c.z - r.spawn[1]) > 15, 'loin du départ');
    assert.ok(!r.flora.some((f) => Math.hypot(f.x - c.x, f.z - c.z) < 4.5), 'cœur de la région libre (usine)');
    assert.ok(r.flora.some((f) => f.kind === 'ferraille') && r.flora.some((f) => f.kind === 'arbre_jungle'));
    for (const f of r.flora) assert.ok(BE6.FLORA_KINDS[f.kind], f.kind);
    for (const a of r.fauna) assert.ok(BE6.SPECIES[a.species], a.species);
  }
  assert.equal(WG.BIOME_NAMES.length, WG.CRYSTAL_OF_BIOME.length);
  assert.equal(TE6.surfaceLook(2, WG.BIOME.JUNGLE, 0)[0], SP6.TILES.JUNGLE_GRASS);
  assert.equal(TE6.surfaceLook(2, WG.BIOME.CYBER, 0)[0], SP6.TILES.METAL);
  // Tigres : embuscade, poursuite bornée.
  const TG = BE6.SPECIES.tigre;
  assert.ok(TG.ambush && TG.hideAnim && TG.chaseTime > 0 && TG.damage === 1 && TG.anim === 'tigre');
  // Branches : point d'accroche, arbre suivant dans la direction voulue, vol continu.
  const R = [1, 0, 0];
  const hp = JU.hangPoint([0, 1, 0], 3.4, R, 1);
  assert.ok(Math.abs(hp[1] - (1 + 3.4 * JU.BRANCH_HEIGHT)) < 1e-9 && hp[0] > 0 && hp[2] === 0);
  assert.ok(JU.hangPoint([0, 1, 0], 3.4, R, -1)[0] < 0);
  const near = JU.hangPoint([0, 0, 0], 3.4, R, 1, [10, 0, 0]);
  assert.ok(Math.abs(near[0] - 3.4 * JU.BRANCH_MAX) < 1e-9, 'bornée au bout de la branche');
  const T6 = [{ id: 1, pos: [0, 0, 0], size: 3.4 }, { id: 2, pos: [5, 0, 0], size: 3.4 }, { id: 3, pos: [-4, 0, 0], size: 3.4 }, { id: 4, pos: [0, 0, 20], size: 3.4 }, { id: 5, pos: [0, 6, 4], size: 3.4 }];
  const from = [0, 3.4 * JU.BRANCH_HEIGHT, 0];
  assert.equal(JU.pickNextTree(from, 1, T6, [1, 0]).id, 2);
  assert.equal(JU.pickNextTree(from, 1, T6, [-1, 0]).id, 3);
  assert.equal(JU.pickNextTree(from, 1, T6, [0, 1]), null, 'trop loin, trop haut');
  const a6 = [0, 1, 0], b6 = [6, 1.5, 0];
  assert.deepEqual(JU.swingAt(a6, b6, 0), a6);
  assert.ok(JU.swingAt(a6, b6, 1).every((v, i) => Math.abs(v - b6[i]) < 1e-9));
  assert.ok(JU.swingAt(a6, b6, 0.5)[1] < 1, 'creux de liane');
  assert.ok(JU.swingDuration(8) > JU.swingDuration(2));
  // Éclair : le boss d'abord, portée, nombre ; zigzag du ciel au sol.
  const cands = [{ id: 1, pos: [2, 0, 0] }, { id: 2, pos: [9, 0, 0], boss: true }, { id: 3, pos: [3, 0, 0] }, { id: 4, pos: [4, 0, 0] }, { id: 5, pos: [30, 0, 0], boss: true }];
  assert.deepEqual(WI.thunderTargets([0, 0, 0], cands).map((c) => c.id), [2, 1, 3]);
  const bolt = WI.boltPath([0, 14, 0], [0, 0, 0], 5);
  assert.deepEqual(bolt[0], [0, 14, 0]); assert.deepEqual(bolt[bolt.length - 1], [0, 0, 0]);
  assert.ok(WI.WILD_RECIPES[0].includes('torche*3') && WI.THUNDER.item === 'eclair');
  // Grand Squelette : seule la foudre, boss de la nuit, donne l'armure mécha.
  const GS = AR6.BOSSES.grand_squelette;
  assert.ok(GS.night && GS.onlyWeak && GS.weak === 'foudre' && GS.reward.item === 'mecha' && GS.element === null);
  // Peuple mécha : coûts, énergie, tâches, indépendance.
  const MP6 = WI.MECHA_PEOPLE;
  assert.ok(WI.canBuildRobot({ ferraille: 6 }, 0).ok && !WI.canBuildRobot({ ferraille: 5 }, 0).ok && WI.canBuildRobot({ ferraille: 99 }, MP6.maxRobots).reason === 'full');
  assert.equal(WI.stepEnergy(100, 300, false, true), 0, '5 min d’autonomie');
  assert.ok(WI.stepEnergy(10, 1, true, true) > 10, 'indépendants : recharge à l’usine');
  const base = { energy: 50, night: false, independent: false, builderTaken: false, stock: 0, hangars: 0, robots: 3 };
  assert.equal(WI.robotTask({ ...base, energy: 0 }), 'dort');
  assert.equal(WI.robotTask({ ...base, night: true }), 'veille');
  assert.equal(WI.robotTask({ ...base, stock: MP6.hangarCost }), 'batisseur');
  assert.equal(WI.robotTask({ ...base, stock: MP6.hangarCost, builderTaken: true }), 'ramasseur');
  assert.equal(WI.robotTask({ ...base, independent: true, energy: 10 }), 'recharge');
  assert.ok(!WI.independenceStatus(2, 2).ready && WI.independenceStatus(3, 2).ready && !WI.independenceStatus(3, 2, true).ready);
  const s0 = WI.hangarSlot([0, 0, 0], 0), s1 = WI.hangarSlot([0, 0, 0], 1);
  assert.ok(Math.hypot(s0[0] - s1[0], s0[2] - s1[2]) > 3, 'hangars espacés');
  // Sprites du lot 6 non vides.
  const at8 = SP6.generateSpriteAtlas();
  for (const k of ['arbre_jungle', 'tigre', 'tigre_cache', 'grand_squelette', 'robot', 'robot_dort', 'usine', 'hangar', 'ferraille', 'borne', 'eclair']) assert.ok(at8.anims[k] && at8.anims[k].frames.every((f) => f >= 108 && f < 128 && at8.readCell(f).some((v, i) => i % 4 === 3 && v)), k);
  console.log('✓ lot 6 : jungle et région cybernétique, tigres, branches, éclair, Grand Squelette, peuple mécha');
}
