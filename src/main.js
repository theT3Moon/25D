// main.js — Bootstrap : moteur, plugins (fichiers + générés persistés), scène de démo, éditeur, IA.

import { Engine } from './engine.js';
import { Editor } from './editor.js';
import { AIPluginBuilder } from './ai-plugin-builder.js';
import { TILES } from './sprites.js';

/** Monde ouvert de la démo (onglet Terrain → Monde ouvert pour en générer un autre). */
const DEMO_WORLD = Object.freeze({ size: 192, seed: 7 });
const AUTOSAVE_KEY = 'm25d.scene.autosave.v6'; // v6 : jungle et région cybernétique (monde régénéré) — les sauvegardes antérieures sont ignorées
// Ordre = ordre d'exécution de setup() : terrain avant locomotion (service 'water'), rpg avant studio (briques Harvestable/Health).
const FILE_PLUGINS = [
  '../plugins/patrol.js', '../plugins/dialogue.js', '../plugins/narrative.js', '../plugins/terrain.js',
  '../plugins/locomotion.js', '../plugins/world-events.js', '../plugins/rpg.js', '../plugins/hero.js', '../plugins/bestiary.js', '../plugins/meteor.js', '../plugins/mecha.js', '../plugins/avatar.js', '../plugins/village.js', '../plugins/survival.js', '../plugins/magic.js', '../plugins/boss.js', '../plugins/creator.js', '../plugins/coop.js', '../plugins/daynight.js', '../plugins/building.js', '../plugins/nightlife.js', '../plugins/jungle.js', '../plugins/thunder.js', '../plugins/mechapeople.js', '../plugins/save.js', '../plugins/audio.js', '../plugins/studio.js',
  '../plugins/guide.js', '../plugins/touch.js', '../plugins/kiosk.js', '../plugins/postfx-crt.js',
];

const T = TILES;
const stone = [T.STONE, T.STONE, T.STONE];

/**
 * Scène de démonstration. Le sol est un terrain sculptable (plugin terrain, preset « demo ») :
 * plaine 24×24, remparts escaladables, pic enneigé au nord-ouest, étang (x 4..8, z -8..-4) et fleuve vers le nord.
 */
export function buildDemoScene() {
  const ents = [];
  let id = 1;
  const block = (name, position, size, tiles, extra = {}) => ents.push({ id: id++, kind: 'block', name, position, size, tiles, ...extra });
  const actor = (name, position, sprite, extra = {}) => ents.push({ id: id++, kind: 'actor', name, position, sprite, ...extra });

  block('chemin', [-1.5, -0.49, 1.5], [1.5, 1, 7], [T.COBBLE, T.COBBLE, T.COBBLE]);

  // Escalier de pierre (marches de 0,5 → franchies par le step-up) et plateforme haute.
  block('marche_1', [-6, 0.25, -4], [2, 0.5, 2], stone);
  block('marche_2', [-6, 0.5, -6], [2, 1, 2], stone);
  block('marche_3', [-6, 0.75, -8], [2, 1.5, 2], stone);
  block('plateforme', [-2.5, 0.75, -9], [5, 1.5, 2], [T.PLANKS, T.STONE, T.STONE]);
  block('muret', [0, 1, -11.5], [6, 2, 1], [T.BRICK, T.BRICK, T.BRICK]);
  // Paroi de lierre (escalade) et mur fragile (s'effondre aux séismes, déclenché par la faille voisine).
  block('mur_lierre', [1, 1.5, -6], [2, 3, 1], [T.LEAVES, T.LEAVES, T.DIRT], { tags: ['climbable'] });
  block('mur_fragile', [9, 0.5, 4.5], [3, 1, 1], [T.BRICK, T.BRICK, T.BRICK], { tags: ['fragile'], tint: '#c9a58a' });

  // Cabane.
  block('cabane', [-9, 1, 6], [3, 2, 3], [T.PLANKS, T.PLANKS, T.PLANKS]);
  block('toit', [-9, 2.25, 6], [3.5, 0.5, 3.5], [T.BRICK, T.BRICK, T.BRICK], { tint: '#d08a6a' });

  // Caisses (saut requis pour la seconde).
  block('caisse_1', [2.5, 0.5, 3.5], [1, 1, 1], [T.CRATE, T.CRATE, T.CRATE]);
  block('caisse_2', [3.5, 0.5, 3.5], [1, 1, 1], [T.CRATE, T.CRATE, T.CRATE]);
  block('caisse_3', [3, 1.5, 3.5], [1, 1, 1], [T.CRATE, T.CRATE, T.CRATE]);
  block('haie', [9, 0.5, 8], [3, 1, 1], [T.LEAVES, T.LEAVES, T.LEAVES]);

  // Joueur.
  actor('joueur', [0, 0, 6], { anim: 'hero_idle', size: [1.1, 1.1] }, {
    tags: ['player'],
    body: { dynamic: true, radius: 0.28, height: 0.9 },
    components: [
      { type: 'PlayerController', props: {} },
      { type: 'Swimmer', props: {} },
      { type: 'Climber', props: {} },
    ],
  });

  // PNJ.
  actor('ancien', [-3, 0, -1], { anim: 'elder_idle', size: [1.25, 1.25] }, {
    tags: ['npc'],
    components: [{
      type: 'InteractableDialogue',
      props: {
        speaker: 'L’Ancien',
        lines: [
          'Bienvenue, voyageur.',
          'Q et E font pivoter le monde. R et F changent l’inclinaison.',
          'Les arbres donnent du bois, les rochers de la pierre, les filons du minerai : approche-toi et frappe avec X.',
          'C ouvre l’atelier. Une hache, une pioche, une épée… tout se fabrique avec du bois et des minéraux.',
          'Les slimes mordent : G pour te défendre, K pour voir tes compétences. Tu n’as que trois cœurs !',
          'Avec un bouclier, les coups venus de face rebondissent. Avec une baguette, G lance un éclair magique.',
          'V creuse la terre devant toi, B construit avec ce que tu as creusé. La pierre demande une pioche.',
          'Gare à la lave : elle te changerait en statue de pierre…',
          'L’étang se traverse à la nage, et les parois se grimpent. Va voir le pic enneigé au nord-ouest.',
          'Mais… tu sens ce grondement ? Ça vient de l’ouest.',
        ].join('|'),
        radius: 1.9,
      },
    }],
  });

  // Slimes en patrouille.
  actor('slime_prairie', [3, 0, 0], { anim: 'slime_bounce', size: [1, 1] }, {
    tags: ['enemy'],
    components: [{ type: 'Patrol', props: { axis: 'x', amplitude: 2, frequency: 0.22, hop: 0.25, hopRate: 2.4 } }, { type: 'Health', props: { maxHp: 2, contactDamage: 1, drop: 'gelee', dropQty: 1, xp: 8 } }],
  });
  actor('slime_etang', [9.5, 0, -6], { anim: 'slime_bounce', size: [1, 1], tint: '#9fd4ff' }, {
    tags: ['enemy'],
    components: [{ type: 'Patrol', props: { axis: 'z', amplitude: 3, frequency: 0.15, phase: 90 } }, { type: 'Health', props: { maxHp: 2, contactDamage: 1, drop: 'gelee', dropQty: 1, xp: 8 } }],
  });
  actor('slime_plateforme', [-2.5, 1.5, -9], { anim: 'slime_bounce', size: [0.9, 0.9], tint: '#ffb0a0' }, {
    tags: ['enemy'],
    components: [{ type: 'Patrol', props: { axis: 'x', amplitude: 1.8, frequency: 0.3, hop: 0.15 } }, { type: 'Health', props: { maxHp: 3, contactDamage: 1, drop: 'gelee', dropQty: 1, xp: 12 } }],
  });

  // Narration : volcan enfoui à l'ouest, réveillé par la zone ou par la fin du dialogue de l'Ancien.
  actor('volcan', [-8.5, 0, 0.5], { anim: 'custom_0', size: [1.5, 1.5], shadow: false }, {
    tags: ['volcano-site'],
    components: [
      { type: 'Volcano', props: { bricks: 26, eruptions: 2 } },
      { type: 'StoryZone', props: { signal: 'story:volcan', radius: 4.5 } },
    ],
  });
  actor('narrateur', [0, 0, 9], { anim: 'custom_0', size: [1, 1], shadow: false }, {
    tags: ['story'],
    components: [{
      type: 'StoryScript',
      props: {
        script: [
          'start > banner Le sol gronde à l’ouest… Va parler à l’Ancien.',
          'dialogue:close once +1 > emit volcano:wake',
          'story:volcan once > emit volcano:wake',
          'volcano:rumble once > banner Le sol se fend !',
          'volcano:erupt once +1.5 > banner Briques volcaniques ! [X] pour les miner, [C] pour fabriquer.',
          'rpg:harvest once > banner Récolte ! [C] ouvre l’atelier : une hache coûte bois×3 + pierre×1.',
          'craft:hache once > banner Hache en main : les arbres tombent deux fois plus vite.',
          'craft:done once +4 > banner Empile tes créations pour atteindre les hauteurs.',
          'player:swim-start once > banner Tu nages ! [Espace] près du bord pour sortir.',
          'player:climb-start once > banner Escalade : continue de pousser vers la paroi.',
          'world:quake-start once > banner Séisme ! Les murs fragiles s’effondrent.',
          'rpg:levelup > banner Niveau supérieur ! [K] pour voir tes compétences.',
          'volcano:dormant +2 > banner Le volcan s’apaise… pour l’instant.',
        ].join('\n'),
      },
    }],
  });

  // Végétation.
  const trees = [[-10, 0, -10], [-10.5, 0, -2], [10.5, 0, 10.5], [-7, 0, 10.5], [10.5, 0, -10.5], [1, 0, 10.8], [-11, 0, 2.5]];
  trees.forEach((p, i) => actor(`arbre_${i}`, p, { anim: 'tree', size: [2.6, 2.6], flipX: i % 2 === 1 }, {
    tags: ['tree'],
    components: [{ type: 'Harvestable', props: { item: 'bois', qty: 2, hits: 3, skill: 'bucheronnage', tool: 'hache', depletedAnim: 'stump', respawn: 40 } }],
  }));

  // Minéraux : rochers (pierre) et filons (minerai).
  [[-3, 0, 4.5], [7.5, 0, 9.5], [-10, 0, -6]].forEach((p, i) => actor(`rocher_${i}`, p, { anim: 'rock', size: [1.2, 1.2] }, {
    tags: ['rock'],
    components: [{ type: 'Harvestable', props: { item: 'pierre', qty: 2, hits: 3, skill: 'minage', tool: 'pioche', depletedAnim: '', respawn: 60 } }],
  }));
  [[10.5, 0, -2], [-5, 0, 9.5]].forEach((p, i) => actor(`filon_${i}`, p, { anim: 'ore_rock', size: [1.2, 1.2] }, {
    tags: ['ore'],
    components: [{ type: 'Harvestable', props: { item: 'minerai', qty: 1, hits: 4, skill: 'minage', tool: 'pioche', depletedAnim: 'rock', respawn: 90 } }],
  }));

  // Faille : marcher dessus déclenche un séisme (une fois par partie).
  actor('faille', [9, 0, 6.5], { anim: 'custom_0', size: [1, 1], shadow: false }, {
    tags: ['event'],
    components: [{ type: 'WorldEvent', props: { event: 'quake', trigger: 'zone', radius: 1.6, once: true, intensity: 0.7, duration: 3.5, deformTerrain: true } }],
  });
  [[-4.5, 0, 3], [8.5, 0, 2], [-8, 0, -6.5], [5, 0, 9]].forEach((p, i) => actor(`buisson_${i}`, p, { anim: 'bush', size: [1.1, 1.1] }));

  // Pièces.
  const coins = [
    [0, 0.2, 2], [-6, 0.7, -4], [-6, 1.2, -6], [-4, 1.7, -9], [-1, 1.7, -9],
    [3, 2.2, 3.5], [1, 3.2, -6], [6, -0.4, -6], [-9, 2.7, 6], [4, 0.2, 8],
  ];
  coins.forEach((p, i) => actor(`piece_${i}`, p, { anim: 'coin_spin', size: [0.7, 0.7] }, {
    tags: ['coin'],
    components: [{ type: 'Collectible', props: { kind: 'coin', value: 1 } }],
  }));

  return {
    format: 'm25d-scene',
    version: 1,
    env: {},
    ext: { terrain: { preset: 'demo', w: 32, d: 32, x0: -16, z0: -16, waterLevel: -0.25 } },
    camera: { yaw: Math.PI / 4, pitch: 0.62, distance: 13, pivot: [0, 1, 3] },
    entities: ents,
  };
}

function fatal(message) {
  const vp = document.getElementById('viewport');
  const box = document.createElement('div');
  box.className = 'fatal';
  box.setAttribute('role', 'alert');
  box.textContent = message;
  vp.appendChild(box);
}

async function boot() {
  const canvas = document.getElementById('gl');
  const overlay = document.getElementById('overlay');
  let engine;
  try {
    engine = new Engine({ canvas, overlay }).init();
  } catch (err) {
    console.error(err);
    fatal(`Initialisation impossible : ${err.message}`);
    return;
  }

  for (const rel of FILE_PLUGINS) {
    try {
      await engine.registry.loadFromURL(new URL(rel, import.meta.url).href);
    } catch (err) {
      engine.log(`⚠ plugin ${rel} : ${err.message}`);
    }
  }
  await engine.registry.restorePersisted();

  let restored = false;
  try {
    const saved = globalThis.localStorage?.getItem(AUTOSAVE_KEY);
    if (saved) {
      engine.loadScene(JSON.parse(saved));
      restored = true;
      engine.log('scène restaurée depuis l’autosave (bouton « Démo » pour réinitialiser)');
    }
  } catch (err) {
    engine.log(`autosave ignorée : ${err.message}`);
  }
  /** Démo : la carte 32×32 sculptée à la main devient le centre d'un monde ouvert généré autour (biomes, faune, flore). */
  const loadDemo = () => {
    engine.loadScene(buildDemoScene());
    const ter = engine.services.get('terrain');
    if (!ter || !ter.generate) return;
    const res = ter.generate({ size: DEMO_WORLD.size, seed: DEMO_WORLD.seed, preserveScene: true, populate: true, history: false });
    engine.log(`monde ouvert ${DEMO_WORLD.size}×${DEMO_WORLD.size} (graine ${DEMO_WORLD.seed}) : ${res.stats.rivers} rivières, ${res.stats.falls} cascades, ${res.stats.caves} grottes, ${res.fauna.length} créatures`);
  };
  if (!restored) loadDemo();

  const ai = new AIPluginBuilder(engine.registry);
  const editor = new Editor(engine, ai, {
    resetDemo() {
      if (engine.mode === 'play') engine.stop();
      loadDemo();
      try { globalThis.localStorage?.removeItem(AUTOSAVE_KEY); } catch { /* stockage indisponible */ }
      engine.log('scène de démonstration rechargée');
    },
  });

  engine.ui = editor; // point d'extension UI pour les plugins (onglets, outils viewport)
  engine.signals.emit('editor:ready', { editor });

  // HUD : compteur de pièces alimenté par le bus de signaux.
  const hud = document.getElementById('hud-coins');
  let score = 0;
  const total = () => engine.findAllByTag('coin').length;
  let goal = 0;
  const paint = () => { hud.textContent = `◆ ${score}/${goal}`; };
  engine.signals.on('engine:mode', ({ mode }) => {
    score = 0;
    goal = total();
    paint();
    hud.hidden = mode !== 'play';
  });
  engine.signals.on('item:collected', ({ value }) => {
    score += value;
    paint();
    if (score >= goal && goal > 0) engine.log('★ toutes les pièces sont ramassées !');
  });
  engine.signals.on('player:respawn', () => engine.log('chute : réapparition au point de départ'));
  hud.hidden = true;

  // Autosave (mode Edit uniquement, anti-rebond 800 ms).
  let timer = 0;
  const schedule = () => {
    if (engine.mode !== 'edit') return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (engine.mode !== 'edit') return;
      try { globalThis.localStorage?.setItem(AUTOSAVE_KEY, JSON.stringify(engine.serializeScene())); } catch { /* quota / mode privé */ }
    }, 800);
  };
  engine.signals.on('scene:changed', schedule);
  engine.signals.on('entity:changed', schedule);

  engine.start();
  engine.log('moteur prêt — F5 : Play/Edit · Q/E : rotation · R/F : inclinaison · molette : zoom · onglet Guide : tutoriel et notice');
  globalThis.m25d = { engine, editor, ai, buildDemoScene };
}

boot();
