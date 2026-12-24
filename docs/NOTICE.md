# Notice du moteur M25D

M25D est un moteur 2.5D en WebGL2 pur : modules ES natifs, zéro dépendance, aucune étape de build, pixel art procédural. Le moteur lui-même reste petit et lisible ; toutes les fonctions de jeu (narration, terrain, nage, RPG, studio…) sont des **plugins** branchés sur un bus de signaux.

Cette notice est aussi lisible dans l’éditeur : onglet **Guide**, section « Notice complète » (avec recherche).

## 1. Installation et lancement

Les modules ES exigent un serveur HTTP (pas de `file://`).

```sh
cd mon-moteur-25d
python3 -m http.server 8080
# puis ouvrir http://localhost:8080/
```

N’importe quel serveur statique convient (`npx serve`, nginx, Caddy…). Navigateur requis : Chrome/Edge 110+, Firefox 115+ ou Safari 16.4+ avec WebGL2.

### Arborescence

| Chemin | Rôle |
|---|---|
| `index.html`, `style.css` | Page, barre d’outils, viewport, panneau d’onglets, journal |
| `src/main.js` | Démarrage : moteur, chargement des plugins, scène de démo, autosave |
| `src/engine.js` | Boucle, entités, entrées, modes Edit/Play, sérialisation, briques noyau |
| `src/renderer.js`, `src/shaders.js` | Rendu WebGL2 instancié, FBO basse résolution, post-FX |
| `src/physics.js` | Corps AABB, pas fixe 1/60, hachage spatial, raycast |
| `src/camera.js` | Caméra 3e personne à crans de 45° |
| `src/sprites.js` | Atlas pixel procéduraux (sprites et tuiles) |
| `src/plugin-system.js` | Bus de signaux, schémas de propriétés, registre, rechargement à chaud |
| `src/editor.js` | Éditeur : onglets, inspecteur, éditeur pixel, API d’extension |
| `src/ai-plugin-builder.js` | Génération de plugins par IA locale (Ollama) |
| `plugins/*.js` | Plugins livrés (voir section 6) |
| `docs/NOTICE.md` | Ce document |

### IA locale (facultatif)

L’onglet Plugins peut générer un plugin à partir d’une description en français, via Ollama :

```sh
ollama pull qwen2.5-coder:3b
OLLAMA_ORIGINS="http://localhost:8080" ollama serve
```

Le code généré passe une analyse statique (pas de réseau, pas de stockage, pas d’`eval`, pas d’import), puis un essai à blanc dans un Worker coupé au bout du délai, avant d’être chargé. En cas d’échec, l’erreur est renvoyée au modèle (3 tentatives).

## 2. Commandes

### Mode Play (jeu)

| Touche | Action |
|---|---|
| ZQSD / WASD / flèches | Se déplacer (relatif à la caméra) |
| Espace | Sauter (maintenir = saut plus haut) ; dans l’eau près de la rive : bondir hors de l’eau |
| E | Parler à un PNJ proche ; sinon faire pivoter la caméra |
| Q / E | Rotation de la caméra par crans de 45° |
| R / F | Inclinaison de la caméra |
| X | Récolter (arbre, rocher, filon), miner une brique volcanique, sinon creuser le terrain |
| C | Ouvrir / fermer l’atelier ; puis 1 à 9 pour fabriquer |
| G | Attaquer avec l’objet en main (épée : dégâts bonus ; baguette : éclair magique) |
| 1 à 5 | Choisir l’objet en main (atelier fermé) ; un clic sur la barre d’objets fait de même |
| V | Creuser la case devant soi (terre, sable à mains nues ; pierre, neige avec une pioche) |
| B | Construire : remonte la case devant soi avec la terre, le sable ou la pierre creusés |
| K | Panneau des compétences |
| F5 | Basculer Play / Edit (Stop restaure la scène d’avant le Play) |

Nager et grimper sont automatiques : tomber dans l’eau fait nager, pousser contre une paroi plus haute qu’une marche fait grimper.

### Écran tactile (tablette, téléphone)

Les commandes tactiles s’affichent automatiquement en Play sur un écran tactile (plugin touch).

| Geste / bouton | Action |
|---|---|
| Pouce sur la moitié gauche de la vue | Manche analogique : il apparaît sous le pouce ; plus on l’éloigne, plus on va vite |
| Glisser un doigt sur la moitié droite | Orbiter la caméra |
| Pincer à deux doigts | Zoom |
| ▲ Saut | Sauter (maintenir = saut plus haut) ; dans l’eau : bondir hors de l’eau |
| … Parler | Parler / faire défiler le dialogue (actif seulement près d’un PNJ) |
| ⛏ Miner | Récolter, miner, creuser (équivalent de X) |
| ⤓ Creuser, ▤ Bâtir | Creuser (V) et construire (B) devant soi |
| ⚔ Attaque / ✦ Magie | Attaquer avec l’objet en main (équivalent de G) ; l’icône suit l’objet équipé |
| Atelier, Compét. | Atelier (C) et compétences (K) ; dans l’atelier, toucher une recette la fabrique |
| ⟲ ⟳ | Rotation de la caméra par crans de 45° |
| ⤢ | Plein cadre : masque le panneau de l’éditeur pendant le jeu |

En Edit, au doigt : toucher = sélectionner (au relâchement), toucher puis glisser une entité déjà sélectionnée = la déplacer, double-toucher = cadrer, deux doigts = orbite + zoom, trois doigts = translation.

### Mode Edit (éditeur)

| Geste | Action |
|---|---|
| Clic gauche | Sélectionner ; glisser pour déplacer (grille 0,5 pour les blocs, 0,25 pour les acteurs ; Alt = libre) |
| Double-clic | Cadrer la sélection |
| Clic droit glissé | Orbiter |
| Clic milieu glissé | Translater (pan) |
| Molette | Zoom |
| Suppr / Retour arrière | Supprimer la sélection |
| Ctrl+D | Dupliquer |
| Ctrl+S | Exporter la scène en JSON |
| Échap | Quitter l’outil actif (pinceau de terrain…) puis désélectionner |
| Ctrl+Z / Ctrl+Y | Annuler / rétablir dans l’onglet Pixel |

## 3. L’interface

La barre du haut contient Play/Stop, le badge de mode, la résolution interne (hauteur en pixels), l’affichage de la grille et des collisions, et les statistiques (fps, appels de dessin, instances). Le journal en bas affiche les messages du moteur et des plugins.

### Onglet Scène

- **Créer** : `+ Bloc`, `+ Acteur`, `+ PNJ`, `+ Pièce` au centre de la caméra.
- **Hiérarchie** : liste des entités (les blocs générés par le terrain et les débris n’y figurent pas). Clic = sélection, double-clic = cadrer.
- **Fichier** : Exporter JSON, Importer JSON, Démo (recharge la scène de démonstration et efface l’autosave).

La scène est sauvegardée automatiquement dans le navigateur 0,8 s après chaque modification en mode Edit.

### Onglet Inspecteur

Sans sélection : réglages d’**Environnement** (soleil, ambiances, brouillard, ombres, paliers de lumière). Avec une sélection : nom, tags, position, puis les sections **Bloc** (taille, tuiles dessus/côté/dessous, teinte, solide), **Sprite** (cycle d’animation, taille, teinte, miroir), **Physique** (corps dynamique, rayon, hauteur) et **Briques** (fonctions attachées : ajouter, réordonner, retirer, régler chaque propriété).

### Onglet Pixel

Éditeur de l’atlas, cellule par cellule (16×16) : crayon, gomme, remplissage, pipette, miroir, palette, annuler/rétablir. Deux atlas : **sprites** (personnages, créatures, objets) et **tuiles** (faces des blocs). Les modifications sont visibles immédiatement et sauvegardées avec la scène par le plugin Studio.

### Onglet Plugins

Liste des plugins chargés et de leurs réglages, activation/désactivation, rechargement à chaud (bouton ou mode « watch » qui détecte les changements de fichier), chargement d’un module par URL ou par code source, et génération par IA locale.

### Onglets ajoutés par les plugins

| Onglet | Plugin | Contenu |
|---|---|---|
| Terrain | terrain | Pinceaux de sculpture, niveau d’eau, générateurs |
| Monde | world-events | Séisme, éruption, réglages |
| Studio | studio | Cycles d’animation, archétypes |
| Guide | guide | Tutoriel interactif et cette notice (sur écran tactile, toucher le titre de la carte déplie l’étape) |

## 4. Tutoriel pas à pas

Le tutoriel interactif (onglet Guide, carte en bas à gauche de la vue) valide chaque étape tout seul. Le même parcours, à la main :

1. **Sélectionner** : clique le vieil homme. L’Inspecteur montre sa brique `InteractableDialogue` : modifie ses répliques (séparées par `|`).
2. **Sculpter** : onglet Terrain, pinceau ⛰ Montagne, clique au nord de la carte. Puis ≋ Fleuve et peins une tranchée jusqu’à l’étang : elle se remplit d’eau. Échap pour rendre la main.
3. **Studio** : onglet Studio, choisis l’archétype « rocher », bouton « Placer ».
4. **Jouer** : F5. Marche, saute sur les caisses, ramasse les pièces.
5. **Parler** : approche-toi de l’Ancien, E jusqu’à la fin du dialogue. Le volcan se réveille à l’ouest.
6. **Récolter** : face à un arbre, X plusieurs fois → bois. Puis un rocher → pierre, et un filon (rocher veiné) → minerai.
7. **Fabriquer** : C ouvre l’atelier, 1 fabrique une Hache (bois×3 + pierre×1). Avec l’outil adapté, chaque coup compte double et la récolte donne +1 : hache pour le bois, pioche pour la pierre et le minerai. L’épée augmente les dégâts de G.
8. **Nager** : saute dans l’étang. Espace près du bord pour en sortir.
9. **Grimper** : avance contre la falaise ou le mur de lierre.
10. **Séisme** : onglet Monde → « Déclencher (Play) ». Les blocs fragiles tombent en débris.
11. **Volcan** : il crache des briques ; mine-les (X) et construis (C) pour atteindre les hauteurs.

Stop (F5) remet la scène dans son état d’avant le Play. L’XP des compétences, elle, est conservée.

## 5. Concepts

### Entités

Deux genres : **block** (pavé texturé, statique, collision) et **actor** (sprite billboard, corps physique facultatif). Chaque entité a un nom, des tags, une position (les acteurs sont ancrés aux pieds), et une liste de **briques** (composants fournis par les plugins).

### Tags reconnus

| Tag | Effet |
|---|---|
| `player` | Cible de la caméra, des PNJ, des dégâts |
| `npc`, `enemy`, `coin` | Repères pour les plugins et le HUD |
| `water` | Bloc d’eau : on y nage (en plus de l’eau du terrain) |
| `climbable` | Paroi grimpable quand Climber est en mode `onlyTagged` |
| `fragile` | S’effondre lors d’un séisme |
| `crafted` | Bloc fabriqué : peut s’effondrer lors d’un séisme |
| `volcanic` | Brique volcanique : minable (X), peut s’effondrer |
| `terrain`, `debris` | Posés par les plugins (entités transitoires, jamais sauvegardées) |

### Cycles d’animation

Un cycle a un nom (ex. `hero_walk`), une liste de cellules de l’atlas sprites et une vitesse (images/s). Les briques désignent les cycles par leur nom (propriétés de type « anim »). Cycles intégrés :

| Cycle | Cellules |
|---|---|
| `hero_idle`, `hero_walk`, `hero_jump` | 0–1, 2–5, 6 |
| `hero_bones`, `hero_molten`, `hero_frozen` | 28–29, 38–39, 40–41 |
| `item_epee`, `item_bouclier`, `item_pioche`, `item_hache`, `item_baguette` | 30, 31, 32, 33, 34 |
| `heart`, `magic_bolt` | 35, 36–37 |
| `hero_swim`, `hero_climb` | 20–21, 22–23 |
| `elder_idle` | 8–9 |
| `slime_bounce` | 10–11 |
| `coin_spin` | 16–19 |
| `tree`, `bush`, `stump`, `rock`, `ore_rock` | 12, 13, 7, 14, 15 |
| `custom_0` … | 24–27 : cellules libres à dessiner |

### Tuiles

`GRASS_TOP 0`, `GRASS_SIDE 1`, `DIRT 2`, `STONE 3`, `COBBLE 4`, `PLANKS 5`, `BRICK 6`, `CRATE 7`, `WATER 8`, `SAND 9`, `LEAVES 10`, `SNOW 11`, `CUSTOM_1..3 12–14`, `LAVA 15`. Un bloc a trois tuiles : dessus, côté (première rangée de la face), dessous (reste de la face).

## 6. Plugins et briques

Chaque brique se règle dans l’Inspecteur. Les valeurs entre parenthèses sont les valeurs par défaut.

### Noyau (toujours présent)

**PlayerController** — contrôle du joueur.
`speed` (5,2), `acceleration` (45), `airControl` (0,45), `jumpVelocity` (10,5), `jumpCut` (0,45 : coupe du saut au relâchement), `coyoteTime` (0,1 s), `jumpBuffer` (0,12 s), `animIdle`, `animWalk`, `animJump`.

**Collectible** — objet ramassable au contact. `kind` (coin), `value` (1), `radius` (0,8), `bobAmplitude`, `bobSpeed`. Émet `item:collected`.

### patrol

**Patrol** — mouvement périodique. `axis` (x, z, circle, figure8), `amplitude` (2), `frequency` (0,25 Hz), `phase` (°), `hop` (hauteur de rebond), `hopRate`, `faceMovement`.

### dialogue

**InteractableDialogue** — bulle de dialogue avec effet machine à écrire. `speaker`, `lines` (répliques séparées par `|`), `radius` (1,8), `key` (KeyE), `lockPlayer`, `facePlayer`, `repeatable`. Réglages du plugin : vitesse de frappe, décalage vertical de la bulle.

### narrative

**StoryScript** — scénario déclaratif (voir section 8).

**StoryZone** — zone circulaire autour de l’entité. `signal` (story:zone) émis à l’entrée du joueur, `radius` (3), `once`, `exitSignal` (émis à la sortie si renseigné).

**Volcano** — volcan enfoui qui surgit puis projette des briques. `wakeSignal` (volcano:wake), `autoStart`, `rumbleTime`, `riseTime`, `bricks` (26), `rate` (briques/s), `minSpeed`, `maxSpeed`, `upSpeed`, `eruptions` (2), `pause` (entre deux éruptions), `shake`, `knockback`. Les briques retombent alignées sur une grille de 0,5 et deviennent des blocs solides tagués `volcanic`.

**Atelier (service)** — inventaire et recettes. Réglages : `recipes` (voir section 9), `craftKey` (KeyC), `mineKey` (KeyX).

### terrain

Terrain sculptable façon Populous, sans brique : il vit dans la scène (`ext.terrain`).

- Grille de cellules de 1×1, hauteur par demi-unités (−6 à +20 en y). Chaque cellule est une colonne de blocs ; la tuile dépend de l’altitude (sable, herbe, pierre, neige).
- **Pinceaux** : ▲ Élever, ▼ Abaisser, ▬ Aplanir (à la hauteur du premier clic), ≈ Lisser, ⛰ Montagne (pic bruité), ≋ Fleuve (creuse sous le niveau d’eau : l’eau apparaît). Réglages Rayon et Force. Maintenir le clic répète l’effet.
- **Contrainte Populous** : la pente entre deux cellules voisines est limitée à 1 unité, le relief voisin suit le pinceau.
- **Annuler** : 30 niveaux.
- **Eau** : toute cellule sous le niveau d’eau reçoit une nappe où l’on nage.
- **Générer** : Plat, Îles (bruit fractal, graine), Démo ; tailles 24 à 64.
- Les séismes déforment le terrain (service `terrain.perturb`).

### locomotion

À placer **après** PlayerController sur le joueur.

**Swimmer** — nage. `maxSpeed` (2,8), `floatDepth` (0,35 : profondeur des pieds sous la surface), `buoyancy` (12), `drag` (3,5), `leap` (8 : impulsion pour sortir), `animSwim` (hero_swim). La compétence Natation accélère la nage.

**Climber** — escalade des parois plus hautes qu’une marche, tant que le joueur pousse vers elles. `speed` (2,4), `onlyTagged` (faux : toute paroi ; vrai : seulement le tag choisi), `tag` (climbable), `topHop` (4 : petit saut au sommet), `animClimb` (hero_climb). La compétence Escalade accélère la montée.

### world-events

**WorldEvent** — déclencheur d’événement. `event` (quake, eruption), `trigger` (signal, interval, zone), `signal` (story:event), `interval` (30 s), `radius` (4, pour la zone), `once`, `intensity` (0,6), `duration` (4 s), `deformTerrain`.

Onglet **Monde** : intensité, durée, rayon, déformation, boutons « Déclencher (Play) » et « Réveiller le volcan (Play) ». Les événements n’ont lieu qu’en Play.

Séisme : tremblement de caméra avec enveloppe, petits sauts des corps, effondrement en débris des blocs `fragile`, `crafted`, `volcanic` dans le rayon, déformation du terrain.

### rpg

**Harvestable** — ressource récoltable avec X. `item` (bois), `qty` (2), `hits` (3 coups), `skill` (bucheronnage, minage…), `tool` (hache : avec cet outil en inventaire, chaque coup compte double et la récolte donne +1), `requireTool` (refuse sans l’outil), `radius` (1,5), `depletedAnim` (stump : apparence une fois épuisée ; vide = disparaît), `respawn` (30 s ; 0 = jamais).

**Health** — points de vie d’une créature. `maxHp` (3), `contactDamage` (1 cœur au contact du joueur), `drop` (gelee), `dropQty`, `xp` (combat).

**Vie** : 3 cœurs au départ (+1 tous les 4 niveaux de Combat, 10 au maximum), comptés en demi-cœurs : un slime retire un demi-cœur, la lave un cœur entier. Brève invulnérabilité après un coup. Les créatures vaincues laissent parfois un cœur à ramasser (+1 cœur).

**Mort** : à 0 cœur, le héros se fige 2,8 s selon la cause, puis réapparaît au départ, vie pleine :

| Cause | Ce qu’on voit |
|---|---|
| Coups, chutes | Un tas d’os |
| Lave (tuile LAVA ou tag `lava`) | Une statue de pierre parcourue de lave |
| Froid (tag `freezing`, eau glacée d’un biome) | Le héros pris dans un bloc de glace |

Signaux : `rpg:before-damage` { amount, from, cause, cancel } (modifiable par un bouclier, une armure…), `rpg:damage`, `rpg:blocked`, `player:died` { cause }, `rpg:revive`, `rpg:heal`. Réglages : touches X/G/K, dégâts des briques volcaniques.

**Compétences** : Bûcheronnage, Minage, Artisanat, Natation, Escalade, Combat. Niveau L atteint quand l’XP dépasse 25·Σ k^1,4 pour k = 1..L. Effets : +1 coup effectif tous les 3 niveaux (récolte), +1 dégât tous les 2 niveaux (combat), +8 % de vitesse par niveau (nage, escalade), 25 % de chance d’objet bonus dès Artisanat 4. L’XP est conservée dans le navigateur.

### hero

Équipement et actions du héros.

- **Barre d’objets** (sous les cœurs) : tous les outils possédés, l’objet en main encadré. Touches 1 à 5 ou toucher l’icône.
- **Objet visible en main** : l’épée, la baguette, la pioche ou la hache est dessinée dans la main du héros et suit ses mouvements ; un coup d’estoc l’avance brièvement. Le bouclier est porté en permanence dès qu’il est fabriqué.
- **Bouclier** : bloque entièrement les coups venus de face (pas pendant une attaque).
- **Baguette** : G lance un éclair magique (portée ~10 m) qui frappe la première créature touchée.
- **Creuser (V)** : abaisse d’un demi-bloc la case devant soi et rapporte la matière (terre, sable, pierre, neige). Pierre et neige exigent une pioche ; pioche en main = deux fois plus profond.
- **Construire (B)** : remonte d’un demi-bloc la case devant soi en dépensant terre, sable, pierre ou neige (dans cet ordre).
- **Miner (X)** : si aucune ressource ni brique volcanique n’est à portée, X creuse aussi.

Réglages : `digKey` (KeyV), `buildKey` (KeyB), `mineKey` (KeyX). Service `equipment` : `equipped`, `owned()`, `equip(id)`, `dig()`, `build()`. Signaux : `equipment:changed`, `hero:dig`, `hero:build`, `hero:block`, `hero:bolt-hit`.

Moteur : `entity.attach = { to, offset: [x, y, z], mirror }` attache une entité à une autre au rendu (objet tenu, chapeau, effet).

### studio

Onglet **Studio** :

- **Cycles d’animation** : créer, renommer (les entités et archétypes qui l’utilisent suivent), choisir les cellules (`24, 25-27`), la vitesse, ajouter une cellule libre, « ✎ Dessiner » ouvre la cellule dans l’onglet Pixel. Aperçu animé. Un cycle utilisé ne peut pas être supprimé.
- **Archétypes** : gabarits d’entités en quatre catégories (Personnage, Créature, Décor, Brique). Nom, tags, apparence (tuiles, taille et solidité pour une brique ; cycle, taille, teinte et corps pour un acteur) et **fonctions** (cases à cocher : toutes les briques disponibles). Boutons : Nouveau, Depuis la sélection, Placer, Supprimer.
- Archétypes fournis : villageois, slime géant, slime, arbre (bois), rocher (pierre), filon (minerai), mur fragile, lierre (grimpable).

Tout est sauvegardé dans la scène (`ext.studio`), y compris les pixels retouchés.

### guide

Onglet **Guide** : tutoriel interactif (progression conservée, bouton « Recommencer ») et cette notice avec sommaire et recherche. Réglage : afficher ou non la carte du tutoriel dans la vue.

### touch

Commandes tactiles du mode Play (voir section 2). Réglages : `mode` (auto = affichées sur écran tactile, toujours, jamais), `showGhost` (repère du manche au repos). Le plugin ne contient aucune logique de jeu : il appelle `input.setStick(x, y)` et `input.virtualDown/virtualUp(code)` avec les mêmes codes que le clavier, donc tous les plugins fonctionnent au doigt sans modification. Un plugin qui veut lire le déplacement doit utiliser `input.moveIntent()` (clavier + manche) plutôt que les touches seules.

### postfx-crt

Post-traitement écran cathodique : `scanlines`, `mask` (grille RVB), `vignette`, `curvature`, `chroma` (aberration), `noise`, `flicker`. Désactiver le plugin rend l’image nette.

## 7. Signaux

Tout passe par le bus : un plugin émet, d’autres écoutent. Jokers : `volcano:*`, `*`.

| Signal | Charge utile | Émetteur |
|---|---|---|
| `engine:mode` | `{ mode: 'edit'\|'play' }` | moteur |
| `engine:update` / `engine:postrender` | `{ dt, mode }` | moteur, chaque frame |
| `scene:changed`, `scene:loaded` | — | moteur, plugins |
| `scene:serialize` / `scene:deserialize` | `{ ext }` | moteur (données de plugins) |
| `entity:changed` | `{ entity }` | moteur |
| `editor:ready`, `editor:select`, `editor:tab`, `editor:tool` | `{ editor }`, `{ entity }`, `{ tab }`, `{ tool }` | éditeur |
| `render:lines` | `{ lines, overlay, pushBox }` à remplir | moteur (gizmos) |
| `player:jump`, `player:respawn`, `player:died` | — | joueur, rpg |
| `player:lock` / `player:unlock` | — | dialogue |
| `player:swim-start` / `-end` / `-leap` | `{ entity }` | locomotion |
| `player:climb-start` / `-end` | `{ entity }` | locomotion |
| `item:collected` | `{ kind, value, entity }` | Collectible |
| `dialogue:say` / `hint` / `skip` / `close` | `{ entity, … }` | dialogue |
| `narrative:banner` | `{ text }` | StoryScript (bandeau) |
| `inventory:give`, `inventory:changed` | `{ item, qty }` | atelier |
| `craft:done`, `craft:<id>` | `{ recipe }` | atelier |
| `volcano:wake` | — | à émettre pour réveiller |
| `volcano:rumble` / `erupt` / `dormant` / `hit` / `brick-landed` / `mined` | `{ … }` | Volcano |
| `world:quake` | `{ intensity, duration, center, radius, deform }` | à émettre |
| `world:eruption` | — | à émettre |
| `world:quake-start` / `-end`, `world:crumble` | `{ … }` | world-events |
| `terrain:built`, `terrain:edited` | `{ cells }` | terrain |
| `rpg:harvest`, `rpg:harvest-hit` | `{ entity, item, qty }` | rpg |
| `rpg:xp`, `rpg:levelup` | `{ skill, amount \| level }` | rpg |
| `rpg:swing`, `rpg:hit`, `rpg:kill`, `rpg:damage` | `{ … }` | rpg |
| `studio:changed`, `studio:placed` | `{ prefab, entity }` | studio |
| `guide:step`, `guide:done` | `{ id, index }` | guide |

## 8. StoryScript : écrire un scénario

Une règle par ligne, `#` pour commenter :

```text
<signal> [once] [+<délai>s] > <action> <arguments>
```

- `signal` : n’importe quel signal du bus, ou `start` (début du Play).
- `once` : la règle ne se déclenche qu’une fois par partie.
- `+2` : délai en secondes avant l’action.
- Actions : `banner <texte>` (bandeau à l’écran), `emit <signal>`, `give <objet> <quantité>`, `take <objet> <quantité>`.

Exemple complet :

```text
start > banner Trouve l’Ancien.
dialogue:close once +1 > emit volcano:wake
story:grotte once > emit world:quake
world:quake-end once > banner La grotte s’est effondrée !
craft:hache once > banner Une hache ! Les arbres n’ont qu’à bien se tenir.
rpg:levelup > banner Niveau supérieur !
story:tresor once > give minerai 5
```

Pour qu’une zone émette `story:grotte`, ajoute une brique StoryZone avec `signal = story:grotte`.

## 9. Recettes de fabrication

Une recette par ligne, dans les réglages du plugin narrative :

```text
<Nom> : <objet>*<n> + <objet>*<n> -> item <objet> <quantité>
<Nom> : <objet>*<n> -> block <TUILE> <largeur> <hauteur> <profondeur>
```

Recettes par défaut :

```text
Hache : bois*3 + pierre*1 -> item hache 1
Pioche : bois*2 + minerai*2 -> item pioche 1
Épée : bois*1 + minerai*3 -> item epee 1
Bouclier : bois*2 + minerai*1 -> item bouclier 1
Baguette : bois*1 + minerai*1 + gelee*2 -> item baguette 1
Plancher : bois*2 -> block PLANKS 1 0.25 1
Marche : brique*2 -> block BRICK 1 0.5 1
Mur : brique*4 -> block BRICK 1 1 1
Passerelle : brique*2 + coin*2 -> block PLANKS 2 0.25 1
Bloc de lave : brique*6 + coin*3 -> block LAVA 1 1 1
```

Objets connus : `bois`, `pierre`, `minerai`, `terre`, `sable`, `neige`, `brique` (volcanique), `coin` (pièces), `gelee` (slimes), `hache`, `pioche`, `epee`, `bouclier`, `baguette`. Seules les 9 premières recettes ont un raccourci clavier ; toutes sont cliquables. Tout nouveau nom d’objet est accepté. Un bloc fabriqué est posé devant le joueur, aligné sur une grille de 0,5, et tagué `crafted`. Le signal `craft:<id>` utilise le nom en minuscules sans accents (`craft:hache`, `craft:bloc-de-lave`).

## 10. Services entre plugins

Un service est un objet partagé : `ctx.engine.services.get('nom')`. Il peut être absent si le plugin n’est pas chargé : toujours tester.

| Service | API principale |
|---|---|
| `inventory` | `count(item)`, `add(item, qty)`, `all()`, `banner(texte)` |
| `terrain` | `heightAt(x, z)`, `cellOf(x, z)`, `raycast(ro, rd)`, `exists` (booléen), `perturb(x, z, rayon, amplitude)` |
| `water` | `levelAt(x, z)` → hauteur d’eau ou `null` |
| `skills` | `level(id)`, `xp(id)`, `add(id, xp)`, `list()`, `damagePlayer(n, depuis, cause)`, `strike(pos, rayon, dégâts)`, `heal(n)`, `hp`, `maxHp` (demi-cœurs), `dead` |
| `equipment` | `equipped`, `owned()`, `equip(id)`, `dig()`, `build()` |
| `terrain` (suite) | `materialAt(x, z)`, `adjustCell(x, z, delta)` |
| `fx` | `burst(position, { count, tile, tint, speed, life, size })` |
| `world` | `quake(options)`, `eruption()`, `quaking` (booléen) |
| `studio` | `prefabs()` (liste id/nom/catégorie), `place(id)` (au centre de la caméra) |
| `guide` | `steps`, `progress()`, `reset()`, `complete(id)` |
| `touch` | `visible` (commandes affichées), `refresh()` |

## 11. Écrire un plugin

Un plugin est un module ES dont l’export par défaut décrit des briques et/ou une initialisation :

```js
export default {
  id: 'mon-plugin',
  settings: {
    force: { type: 'number', default: 2, min: 0, max: 10, step: 0.1, label: 'Force' },
  },
  setup(ctx, settings) {
    ctx.on('world:quake-start', () => ctx.log('ça tremble !'));
  },
  teardown(ctx) {},
  nodes: [{
    type: 'Clignote',
    schema: {
      periode: { type: 'number', default: 1, min: 0.1, max: 10, step: 0.1 },
      couleur: { type: 'color', default: '#ff4040' },
    },
    create(entity, props, ctx) {
      let t = 0;
      return {
        update(dt) {
          t += dt;
          entity.sprite.tint = (t % props.periode) < props.periode / 2 ? props.couleur : '#ffffff';
        },
        destroy() { entity.sprite.tint = '#ffffff'; },
      };
    },
  }],
};
```

- **Types de propriétés** : `number`, `int`, `bool`, `string`, `text`, `enum` (avec `options`), `color`, `vec3`, `anim` (nom de cycle). L’Inspecteur génère les champs, les valeurs sont validées et bornées.
- **Instance de brique** : `start()` au lancement du Play, `update(dt)` à chaque frame en Play, `onPropsChanged(props)` quand l’Inspecteur change une valeur, `destroy()` au retrait. Une erreur dans une brique la désactive sans arrêter le moteur.
- **ctx** : `engine`, `renderer`, `signals`, `input`, `camera`, `physics`, `math`, `registry`, `overlay` (calque HTML du viewport), `settings`, `log(...)`, `on(signal, fn)` (désabonnement automatique au déchargement).
- **Extensions de l’éditeur** : `ctx.engine.ui.addTab({ id, label, render(panel), onShow })`, `removeTab(id)`, `setViewportTool({ down, move, up, hover, deactivate, cursor })`, `openPixelCell(atlas, cellule)`.
- **Données de scène** : écoute `scene:serialize` (écrire dans `ext.<id>`) et `scene:deserialize` (relire). Les entités `transient: true` ne sont jamais sauvegardées.
- **Gizmos** : écoute `render:lines` et ajoute des segments.
- **Animation** : `entity.runtime.animLock = 'cycle'` reprend la main sur l’animation du joueur ; `entity.runtime.moveState` indique l’état (`swim`, `climb`).
- **Chargement** : ajoute le chemin dans `FILE_PLUGINS` de `src/main.js`, ou charge-le depuis l’onglet Plugins (URL ou code source). Le mode « watch » recharge à chaud dès que le fichier change.
- **Plugins générés par IA** : pas d’`import`, pas de `fetch`, pas de stockage navigateur ; tout passe par `ctx`.

## 12. Architecture

### Boucle d’une frame

1. Entrées clavier/souris.
2. En Play : `update(dt)` de chaque brique, dans l’ordre des entités puis des briques.
3. Physique à pas fixe 1/60 s (accumulateur), résolution AABB axe par axe, marches jusqu’à 0,55.
4. Positions de rendu interpolées entre les deux derniers pas.
5. Caméra (lissage, occlusion par raycast).
6. Rendu : blocs, ombres, sprites, lignes — un appel de dessin instancié par famille — dans un FBO basse résolution, agrandi en pixels entiers, puis post-FX éventuel.
7. `engine:postrender`, fin de frame des entrées.

### Rendu

Résolution interne choisie dans la barre (270 par défaut), largeur déduite du ratio de la fenêtre. Textures filtrées au plus proche. Éclairage hémisphérique + soleil, paliers de lumière, occlusion de contact, brouillard exponentiel. Sprites en billboards cylindriques avec test alpha binaire (pas de tri). Perte du contexte WebGL gérée.

### Modes Edit / Play

Play prend un instantané de la scène, Stop le restaure. Les plugins remettent leurs données à jour via `scene:deserialize` et `scene:loaded`.

## 13. Dépannage

| Symptôme | Cause et remède |
|---|---|
| Page blanche, erreur de module | Ouverte en `file://` : lancer un serveur HTTP |
| « WebGL2 indisponible » | Activer l’accélération matérielle du navigateur |
| La scène d’avant revient | Autosave : bouton Démo de l’onglet Scène pour repartir de zéro |
| Rien ne se passe au séisme | Les événements n’ont lieu qu’en Play (F5) |
| Impossible de fabriquer | Ingrédients insuffisants ou pas de place devant le joueur |
| Pas de commandes tactiles | Plugin touch : réglage `mode` sur « toujours » ; elles n’apparaissent qu’en Play |
| L’IA ne répond pas | Ollama lancé ? `OLLAMA_ORIGINS` contient l’adresse de la page ? |
| Plugin en erreur | Message dans le journal et l’onglet Plugins ; corriger puis Recharger |
