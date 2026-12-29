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
| `src/worldgen.js`, `src/arcana.js`, `src/peoples.js`, `src/creator.js`, `src/netcode.js`, `src/nightfall.js`, `src/wilds.js` | Règles pures testées sous Node : monde, magie et boss, peuples, créateur, réseau, nuit, jungle / éclair / peuple mécha |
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
| X | Récolter (arbre, rocher, filon), recueillir la gelée d’une eau changée en slime, miner une brique volcanique, sinon creuser le terrain |
| C | Ouvrir / fermer l’atelier ; puis 1 à 9 pour fabriquer |
| G | Attaquer avec l’objet en main (épée : dégâts bonus ; baguette : éclair magique) |
| 1 à 5 | Choisir l’objet en main (atelier fermé) ; un clic sur la barre d’objets fait de même |
| V | Creuser la case devant soi (terre, sable à mains nues ; pierre, neige avec une pioche) |
| P | Menu **Partie** : sauvegarder, charger, exporter ; le jeu est en pause tant qu’il est ouvert (Échap ou P pour reprendre) |
| B | Construire : remonte la case devant soi avec la terre, le sable ou la pierre creusés |
| K | Panneau des compétences |
| M | Couper / rétablir le son |
| N | Monter dans le mécha / en descendre |
| H | Pouvoir de ton espèce (souffle glacé, noix de coco, coup de langue, terrier, hurlement, rebond, séisme, ralliement) |
| T maintenu | Rituel de conversion près d’une créature (2,5 s) |
| J | Panneau de ton peuple : habitants, besoins, tâches, village |
| I | Sac : manger, cuisiner (près d’un feu), poser coffre / lit / feu, sorts, accessoires et fusion |
| U | Utiliser la pièce de base proche : coffre, lit, feu de camp |
| Y | Lancer le sort choisi |
| O | Sort suivant |
| L | Poser un bloc (ou démolir, selon le choix du Sac) |
| Z | Pouvoir de l’éclair (touche W sur un clavier AZERTY) |
| Espace (accroché) | Branche suivante dans la jungle ; V : lâcher |
| F2 | Mode dieu (palette ✨ : faire apparaître, donner, déclencher) |
| Échap maintenu 3 s | Quitter le mode jeu (retour au mode développeur) |
| F5 | Basculer Play / Edit (Stop restaure la scène d’avant le Play) |

Nager et grimper sont automatiques : tomber dans l’eau fait nager, pousser contre une paroi plus haute qu’une marche fait grimper. Avec un **bateau** dans l’inventaire, toucher l’eau fait naviguer : on glisse à la surface, plus vite, sans prendre froid dans l’eau glacée ; Espace saute hors du bateau.

Le son démarre au premier geste (toucher, clic ou touche) : c’est une règle des navigateurs, en particulier sur iPad.

### Mode jeu (tablette, enfants)

Le bouton **🎮 Mode jeu** de la barre d’outils lance la partie en plein cadre : l’éditeur, la barre, le journal et le tutoriel disparaissent, F5 et le bouton Play ne font plus rien, et le zoom de la caméra reste dans des limites raisonnables. Le mode jeu reste actif si la page est rechargée (ou ajouter `?jeu=1` à l’adresse).

Pour revenir au mode développeur : **maintenir appuyé 3 secondes** le petit bouton ⚙ au milieu du bord droit (un anneau doré se remplit ; un appui bref ne fait rien), ou maintenir Échap au clavier. Le jeu reste en Play : Stop (F5) ramène à l’édition.

**Zoom bloqué sur iPad** : la page bloque le pincement et le double-tap sur toute l’interface, et les champs de saisie n’agrandissent plus la page. Trois choses restent hors de portée de la page :
- le **Zoom d’accessibilité** d’iOS (double-tap à trois doigts) : le désactiver dans Réglages → Accessibilité → Zoom ;
- le zoom de la **page qui contient la démo** quand on pince en dehors du jeu (cadre de l’artifact) ;
- quitter Safari : pour qu’un enfant reste dans le jeu, utiliser **Accès guidé** (Réglages → Accessibilité → Accès guidé, puis triple-clic sur le bouton latéral).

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
| Partie | Menu de sauvegarde (équivalent de P) |
| ✺ Pouvoir | Pouvoir de ton espèce (H) ; le bouton porte son nom (Souffle, Noix, Terrier…) |
| ☯ Convertir | Maintenir 2,5 s près d’une créature (T) ; n’apparaît qu’à portée |
| Peuple | Panneau du peuple (J) : un bouton par tâche pour chaque habitant |
| Sac | Sac (I) : manger, poser, sorts, accessoires, fusion |
| ✋ Utiliser | Le bouton Parler devient Utiliser près d’un coffre, d’un lit ou d’un feu de camp (U) |
| ✦ Sort, Sort ⇄ | Lancer le sort choisi (Y), passer au suivant (O) ; visibles dès qu’un sort est connu |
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
| Terrain | terrain | Monde ouvert (génération), pinceaux de sculpture, eau, cartes simples |
| Partie | save | Emplacements de sauvegarde, export / import |
| Météores | meteor | Faire tomber une météorite ou une pluie (en Play) |
| Son | audio | Volumes, musique par biome, import d’un fichier par son et pour la musique |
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

`GRASS_TOP 0`, `GRASS_SIDE 1`, `DIRT 2`, `STONE 3`, `COBBLE 4`, `PLANKS 5`, `BRICK 6`, `CRATE 7`, `WATER 8`, `SAND 9`, `LEAVES 10`, `SNOW 11`, `CUSTOM_1..3 12–14`, `LAVA 15`, `QUICKSAND 16`, `ICE 17`, `MUD 18`, `SLIME 19`, `FOREST_GRASS 20`, `DRY_GRASS 21`, `CAVE_STONE 22`, `WATERFALL 23`. Un bloc a trois tuiles : dessus, côté (première rangée de la face), dessous (reste de la face).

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

Monde ouvert sculptable façon Populous, sans brique : il vit dans la scène (`ext.terrain`, format v2 compressé).

- **Grille** : cellules de 1×1, jusqu’à 256×256. Hauteur par demi-unités (−6 à +20 en y). Sept couches par cellule : hauteur, biome, surface imposée, eau, liquide (eau ou slime), sol et hauteur de grotte.
- **Monde ouvert** (onglet Terrain) : taille 32 à 256, graine, « Garder la carte actuelle au centre » (elle reste au milieu, raccordée par un anneau de transition), « Peupler » (faune et flore). **🎲 Graine** tire une graine au hasard. La démo est un monde de 192×192, graine 7.
- **Ce que génère le monde** : continent bruité, chaînes de montagnes, 10 biomes (plaine, forêt, désert, toundra, marais, montagne, plage, savane, **jungle** chaude et humide, et une **région cybernétique** : plateau de métal plat, unique, loin du départ, où vit le peuple mécha), rivières qui descendent vers la mer avec cascades, mares dans les marais, banquise dans la toundra, grottes creusées dans la roche (entrée en pente, salle au bout), sables mouvants dans le désert.
- **Pinceaux** : ▲ Élever, ▼ Abaisser, ▬ Aplanir (à la hauteur du premier clic), ≈ Lisser, ⛰ Montagne, ≋ Fleuve (creuse sous le niveau d’eau), ◠ Grotte (à la hauteur choisie), ◌ Sable mouvant, 🖌 Matière (herbe, sable, pierre, neige, glace, terre, boue), ◍ Biome. Réglages Rayon et Force ; maintenir le clic répète l’effet.
- **Contrainte Populous** : la pente entre deux cellules voisines est limitée, le relief voisin suit le pinceau (pas pour les pinceaux de surface et de biome).
- **Annuler** : 30 niveaux (toutes les couches).
- **Grottes** : en entrant, la roche au-dessus du joueur s’efface en fondu (coupe) pour qu’on voie dedans ; signaux `terrain:cave-enter` / `terrain:cave-exit`. Creuser (V) dans une grotte agit sur son sol.
- **Sables mouvants** : on s’y enfonce, on y marche lentement, on n’y saute presque plus, et on perd un demi-cœur toutes les 3,5 s. Sortir par le bord.
- **Eau** : nappes à niveau, cascades (rideaux animés) là où une rivière tombe. Toute eau peut devenir du **slime** (voir bestiary), qui freine la nage.
- **Rendu** : le monde est découpé en tronçons de 16×16 dessinés en un appel chacun, seulement s’ils sont dans le champ de la caméra. Les collisions sont lues directement dans la grille (aucune entité par cellule).
- Les séismes déforment le terrain (service `terrain.perturb`).

### locomotion

À placer **après** PlayerController sur le joueur.

**Swimmer** — nage et bateau. `maxSpeed` (2,8), `floatDepth` (0,35 : profondeur des pieds sous la surface), `buoyancy` (12), `drag` (3,5), `leap` (8 : impulsion pour sortir), `boatSpeed` (6,5 : vitesse en bateau), `animSwim` (hero_swim). La compétence Natation accélère la nage ; le slime la freine (viscosité 2,6). Avec un objet `bateau` en inventaire, le joueur navigue (état `boat`, bateau visible sous lui) et ne gèle pas.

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
- **Bouclier** : porté au flanc, du côté opposé à l’arme ; il se lève devant le héros à chaque parade. Il bloque entièrement les coups venus de face (pas pendant une attaque).
- **Baguette** : G lance un éclair magique (portée ~10 m) qui frappe la première créature touchée.
- **Creuser (V)** : abaisse d’un demi-bloc la case devant soi et rapporte la matière (terre, sable, pierre, neige). Pierre et neige exigent une pioche ; pioche en main = deux fois plus profond.
- **Construire (B)** : remonte d’un demi-bloc la case devant soi en dépensant terre, sable, pierre ou neige (dans cet ordre).
- **Miner (X)** : si aucune ressource ni brique volcanique n’est à portée, X creuse aussi.

Réglages : `digKey` (KeyV), `buildKey` (KeyB), `mineKey` (KeyX). Service `equipment` : `equipped`, `owned()`, `equip(id)`, `dig()`, `build()`. Signaux : `equipment:changed`, `hero:dig`, `hero:build`, `hero:block`, `hero:bolt-hit`.

Moteur : `entity.attach = { to, offset: [x, y, z], mirror }` attache une entité à une autre au rendu (objet tenu, chapeau, effet).

### save

Sauvegarde de **partie** (à ne pas confondre avec l’export de **scène** de l’éditeur).

- **Ce qui est gardé** : le monde tel qu’il est en jeu (terrain creusé ou bâti, briques posées, créatures restantes et leurs PV, ressources épuisées, position du héros, point de réapparition), l’inventaire, la vie, l’objet en main, l’avancement des scripts et zones, l’état du volcan et des événements. Les compétences sont déjà gardées à part, pour toutes les parties.
- **Menu Partie** (P en jeu, bouton « Partie » sur iPad) : 3 emplacements + 1 automatique, avec date, cœurs, nombre d’objets et temps de jeu. Effacer demande une deuxième touche (« Sûr ? »). Le jeu est en pause pendant le menu.
- **Sauvegarde automatique** : toutes les 60 s de jeu (réglage `autosave`, 0 = jamais), et dès que la page passe en arrière-plan (changement d’app sur iPad, onglet fermé). Pas de sauvegarde pendant une mort.
- **Exporter / Importer** : un fichier `partie-m25d-AAAAMMJJ-HHMM.json`, pour passer d’un appareil à l’autre ou garder une copie.
- **Depuis l’éditeur** : onglet **Partie**. Charger lance Play ; Stop revient à la scène éditée, intacte.

Réglages : `key` (KeyP), `autosave` (60). Service `save` : `save(emplacement)`, `load(emplacement)`, `read(emplacement)`, `remove(emplacement)`, `capture()`, `restore(données)`, `open()`, `close()`, `toggle()`, `isOpen`, `playTime`.

Pour qu’un plugin garde son état dans la partie : écouter `game:save { state }` (écrire `state.<id>`) et `game:load { state }` (relire). Pour une brique : exposer `saveState()` et `loadState(état)` (voir § 11).

### bestiary

Bestiaire du monde ouvert. Le générateur place les créatures selon le biome ; chacune vit autour de son nid, chasse le joueur à portée, et **dort** au-delà de 48 m (corps figé : 100 créatures ne coûtent que les proches).

| Espèce | Biome | Déplacement | PV (demi-cœurs) | Butin |
|---|---|---|---|---|
| Slime | plaine, forêt | sauts | 2 | gelée |
| Blob | eau | nage (ne sort pas de l’eau) | 3 | gelée |
| Scorpion | désert | marche | 3 | carapace |
| Loup | forêt | marche rapide, chasse de loin | 4 | fourrure |
| Yéti | toundra | marche ; ses coups gèlent | 8 | fourrure ×2 |
| Crapaud géant | marais | sauts, amphibie | 3 | gelée ×2 |
| Chauve-souris | grottes | vol | 1 | aile |
| Crabe | plage | marche, amphibie | 2 | carapace |
| Golem de pierre | montagne | marche lente, frappe fort | 12 | minerai ×3 |
| Tigre | jungle | caché dans un buisson, bondit et poursuit ~9 s | 5 | fourrure ×2 |
| Raptor | météorites | course, en meute | 4 | os |
| Tricératops | météorites | charge à mi-distance | 12 | corne |
| T-rex | météorites (rare) | grand, mord de loin | 30 | métal ×4 |

- **Un blob tué dans l’eau** change l’eau autour (rayon 2,6) en **slime** vert. Se placer au bord et appuyer sur X récolte une gelée et rend la case à l’eau.
- **Cactus** : leur contact pique (un demi-cœur).
- **Flore générée** : arbres, sapins enneigés, palmiers (bois), rochers (pierre), filons (minerai), buissons, roseaux, champignons lumineux, cactus. Tout ce qui est généré porte le tag `genere` ; regénérer le monde le remplace.

**Creature** — comportement. `species` (slime, blob, scorpion, loup, yeti, crapaud, chauve_souris, crabe, golem, raptor, triceratops, trex), `homeRadius` (rayon d’errance), `aggro` (−1 : valeur de l’espèce), `speed` (0 : valeur de l’espèce). PV, dégâts et butin viennent de la brique Health, qui gagne `damageCause` (hit, ice, lava : la mort qui en résulte).

### meteor

Météorites et dinosaures. En Play, une météorite tombe près du héros à intervalle régulier : bandeau d’alerte et **cercle rouge** au sol (s’en écarter), chute en feu, **cratère**, secousse, puis des **morceaux de météorite** à miner (X, plus vite avec une pioche) qui donnent du **métal**. Souvent, des dinosaures en sortent : raptors en meute, un tricératops qui charge, parfois un T-rex. Un cratère creusé sous le niveau de la mer se remplit d’eau.

Réglages : `interval` (150 s ; 0 = seulement à la demande), `firstDelay` (60 s), `minDistance` / `maxDistance` (9–22 m du héros), `chunks` (3 au minimum), `dinoChance` (0,75), `trex` (vrai), `maxDinos` (10). Onglet Météores : une météorite, une pluie de trois, ou une sans dinosaure. Depuis un scénario : émettre `meteor:call`.

### mecha

Armure mécha. Elle **ne se fabrique plus** : on la gagne en battant le **Grand Squelette**, boss de la nuit (voir *boss*). Ensuite **N** (ou le bouton tactile **Mécha**) pour monter dedans ou en descendre. Une ancienne recette « item mecha » gardée dans une sauvegarde est ignorée.

- Son dessin vient du dessin du fils de David : tête ronde et claire, deux grands yeux ronds sous des sourcils en V qui ne se touchent pas, corne-antenne, pointes aux épaules, torse large et noir, longs bras noirs à grandes griffes, jambes courtes et grands pieds clairs. La nuit, ses yeux éclairent autour de lui.

- Un robot de travail trapu, aux proportions du yéti : gros torse arrondi, épaulières à bande orange, tête en dôme dont la visière sombre montre deux yeux obliques en V qui ne se touchent pas.
- Le **blindage** (12 demi-cœurs, jauge bleue sous la barre d’objets) encaisse tous les coups à la place des cœurs.
- **G** : coup de poing de zone (5 dégâts, rayon 2,2 m) qui frappe toutes les créatures proches.
- Blindage à zéro : on est éjecté ; il se recharge hors du mécha (1 point toutes les 4 s, après 15 s d’attente).
- Le mécha ne nage pas : en eau profonde, le pilote saute dehors.

Réglages : `key` (KeyN), `armor`, `punchDamage`, `punchRadius`, `punchCooldown`, `regenTime`, `rechargeDelay`.

### avatar

Choix de l’espèce jouée. Au lancement (Play), une fenêtre propose 8 peuples : humain, yéti, homme-palmier, grenouille, ver de sable, loup, slime, golem (touches 1 à 8, ou au doigt). Le jeu reste en pause tant qu’elle est ouverte. On en change plus tard depuis le panneau du peuple (J → « Changer d’avatar »).

| Espèce | Atout | Pouvoir (H) |
|---|---|---|
| Humain | seul à utiliser outils, armes, bouclier, mécha | Ralliement : redonne du lien aux habitants proches |
| Yéti | +1 cœur, insensible à la glace, frappe fort | Souffle glacé : gèle les créatures devant lui |
| Homme-palmier | se soigne au soleil sur l’herbe | Noix de coco : projectile à distance |
| Grenouille | saute ×1,6, nage ×1,7 | Coup de langue : frappe à 2,6 m |
| Ver de sable | insensible aux sables mouvants | Terrier : 5 s sous terre, intouchable et plus rapide |
| Loup | le plus rapide (×1,35) | Hurlement : fait fuir les créatures |
| Slime | rebondit, se soigne dans l’eau changée en slime | Rebond écrasant : dégâts à l’atterrissage |
| Golem | +2 cœurs, insensible à la lave, lent | Séisme : dégâts tout autour |

Les espèces non humaines attaquent (G) avec leur attaque naturelle et ne tiennent pas d’objet. Le choix est gardé dans la sauvegarde.

Lien direct sans fenêtre de choix : `index.html?avatar=yeti` (identifiants : humain, yeti, palmier, grenouille, ver, loup, slime, golem), combinable avec le mode jeu : `index.html?jeu=1&avatar=golem`.

Réglages : `askAtStart` (proposer le choix), `defaultPeople`, `abilityKey` (KeyH).

### village

Peuples et villages. Le joueur est le **chaman** du peuple de son espèce : il convainc, il ne contraint jamais.

- **Conversion** : près d’une créature (2,8 m), maintenir **T** (ou le bouton tactile **Convertir**, qui n’apparaît qu’à portée) pendant 2,5 s. La créature s’apaise pendant le rituel. Réussite plus probable pour une créature de la même famille et quand ton peuple est heureux (harmonie). **Refus** si la créature est blessée, si tu viens d’attaquer, ou pour un T-rex. Un habitant d’un autre peuple ne vient que s’il y est malheureux.
- **Habitants** : chacun a un nom, une humeur et trois **besoins** : 🍖 faim, 💤 repos, 💛 lien. Leur moyenne fait la **satisfaction** (+ logement, + tâche préférée de son espèce). Heureux, il travaille plus vite (×1,25) ; malheureux, il ralentit et se plaint (bulles) ; en détresse plus de 45 s, il **quitte le peuple** et redevient sauvage.
- **Tâches** (panneau J, un bouton par tâche) : libre (te suit tant qu’il n’y a pas de village), bûcheron (bois), mineur (pierre, minerai, métal des météorites), cueilleur (nourriture), guerrier (défend le village), bâtisseur (huttes). Un habitant épuisé refuse de travailler.
- **Village** : « Fonder le village ici » pose un totem et un feu de camp. Les récoltes vont dans le **stock commun** ; « Échanger avec le peuple » y verse ton bois, ta pierre, ton minerai, ton métal et ta gelée (→ nourriture), et te remet les cristaux de pouvoir que les mineurs ont trouvés. Le bâtisseur élève une **hutte** (6 bois + 3 pierre, 2 lits) quand il manque des lits. Les habitants mangent au stock et dorment dans les huttes.
- **Lien** : ta présence, ton Ralliement ou ton Hurlement, et la **Fête** (nourriture = nombre d’habitants, 3 au minimum) le font remonter.
- **Peuples voisins** : au lancement, deux peuples d’autres espèces s’installent à 24–42 m, chacun avec totem, feu, 2 huttes et 4 habitants. Leur chef est le jeu : il répartit les tâches selon leurs besoins et organise des fêtes.
- **Plusieurs chefs** : chaque peuple a un identifiant et un chef (`player`, `ai`, et `remote` réservé au jeu à distance). Le peuple du joueur s’appelle `joueur` ; les voisins `pnj-<espèce>`.

Briques : **Villager** (`people`, `species`, `name`, `task`, `speed`) et **Totem** (`people`, `chief`, `species`) ; on peut donc poser un village à la main dans l’éditeur. Tout est sauvegardé : habitants, besoins, tâches, huttes, stock, harmonie.

Réglages : `convertKey` (KeyT), `panelKey` (KeyJ), `neighbours` (2, de 0 à 5), `leaveAfter` (45 s).

### survival

Survie et bases.

- **Satiété** (jauge 🍖 sous les cœurs, 0 à 100) : elle baisse lentement, plus vite en marchant (×1,4) ou en nageant (×2), deux fois moins près d’un feu. Rassasié (75 et plus) : un demi-cœur rendu toutes les 12 s (8 s près d’un feu). À zéro : un demi-cœur perdu toutes les 15 s, jusqu’à manger.
- **Nourriture** : baies (buissons, X), champignons (sous-bois, grottes), gelée, provisions ; au feu de camp : **brochette** (baies ×2 + champignon) et **ragoût** (baies ×2 + champignons ×2 + gelée), qui rendent aussi de la vie.
- **Sac** (I, bouton Sac, ou toucher la jauge) : manger, cuisiner si un feu est à moins de 3 m, poser les pièces de base devant soi ; les plugins magic et autres y ajoutent leurs rubriques.
- **Pièces de base** (atelier, puis Sac → Poser ; U ou bouton ✋ Utiliser à côté) :
  - **Coffre** : ranger ou prendre ses objets (tout, ou un objet à la fois). Le contenu est sauvegardé.
  - **Lit** : dormir rend toute la vie et fait du lit le **point de retour** après une mort (impossible si une créature rôde à moins de 8 m).
  - **Feu de camp** : cuisine, chaleur.
  - Chaque pièce se ramasse (« Ramasser ») ; un coffre doit être vide.

Brique **BasePiece** (`kind` : coffre, lit, feu) : on peut aussi poser une base à la main dans l’éditeur. Réglages : `enabled` (faim), `rate` (vitesse de la faim), `bagKey` (KeyI), `useKey` (KeyU).

### magic

Cristaux de pouvoir, magie élémentaire, accessoires et fusion.

- **Cristaux** : feu (désert, savane), glace (toundra, montagne), foudre (plaine, marais), terre (forêt, plage). Surtout dans les grottes, rares en surface ; à miner (X), une pioche aide. Les mineurs du village en rapportent aussi (« Échanger avec le peuple »).
- **Runes** (atelier : 2 cristaux + 1 gelée) : chaque rune apprend un sort, pour toujours tant qu’on la garde.

| Sort | Mana | Effet |
|---|---|---|
| 🔥 Boule de feu | 3 | projectile, 3 dégâts, la cible brûle 3 s (1 dégât par seconde) |
| ❄ Pic de glace | 3 | projectile, 2 dégâts, la cible est gelée 3 s |
| ⚡ Foudre | 4 | frappe jusqu’à 3 créatures proches l’une de l’autre |
| ⛰ Rempart | 5 | mur de pierre de 3 blocs devant soi pendant 12 s, repousse et blesse |

- **Mana** : 10 points, +1 toutes les 2 s (jauge bleue ✦ ; la toucher change de sort). Y lance, O passe au sort suivant.
- **Accessoires** (atelier) : anneau (+1 dégât par ★), amulette (+1 cœur par ★), bottes (+8 % de vitesse par ★). Un de chaque se porte (Sac → Accessoires).
- **Fusion** (Sac → Fusion, au doigt : choisir deux objets puis ✨ Fusionner) : deux accessoires identiques donnent le rang suivant (★★★ au plus) ; un accessoire + un cristal donne un accessoire **enchanté** : le sort de cet élément coûte 1 mana de moins et fait 1 dégât de plus ; dès ★★, insensible à la lave (feu) ou au gel (glace). Deux éléments différents ne se mélangent pas.

Réglages : `castKey` (KeyY), `nextKey` (KeyO).

### boss

Trois **gardiens** dorment dans leur antre (cercle doré au sol), à 45–95 m du départ, dans leurs biomes :

| Gardien | Biomes | Attaque spéciale | Faiblesse | Récompense |
|---|---|---|---|---|
| Golem de magma | désert, savane, montagne | rochers de lave (cercles rouges au sol) | ❄ glace | anneau de feu ★★, 3 cristaux de feu |
| Reine des neiges | toundra, montagne | souffle glacé (cône annoncé) ; enragée : appelle des loups | 🔥 feu | bottes de glace ★★, 3 cristaux de glace |
| Slime-mère | marais, plaine, forêt | bond écrasant (cercle) ; enragée : petits slimes | ⚡ foudre | amulette de terre ★★, 3 cristaux de foudre |

- Il se réveille quand on approche à 12 m (le cercle devient rouge, barre de vie en haut). Chaque attaque spéciale est annoncée au sol avant de frapper : le temps de s’écarter.
- Sous 50 % de vie, il **enrage** : plus rapide, attaques plus fréquentes.
- Il est **insensible à son propre élément** et prend **double dégâts** de sa faiblesse ; il ne recule pas sous les coups.
- Si l’on s’éloigne ou si l’on meurt, il rentre se rendormir (sa vie ne remonte pas).

**Le Grand Squelette, boss de la nuit.** Un énorme squelette à couronne et cape violette, rigolo plutôt qu’effrayant. Il n’a pas d’antre : quand la nuit est bien noire, il **sort de terre** à 14–20 m du héros (une fois par nuit) et le suit. À l’aube, il **retourne dormir** sous terre et revient la nuit suivante, avec toute sa vie, tant qu’il n’est pas vaincu.

- **Seule la foudre ⚡ le blesse** (double dégâts) : le **pouvoir de l’éclair** (3 torches à l’atelier, voir *thunder*) ou le sort Foudre. Épée, poings du mécha et autres éléments ne lui font rien ; un bandeau le rappelle.
- Attaque spéciale : **pluie d’os** annoncée par des cercles au sol ; enragé, il appelle deux squelettes farceurs.
- Récompense : **l’armure mécha**, un anneau de foudre ★★, 3 cristaux de foudre et un cœur de plus. Vaincu, il ne revient plus (gardé dans la sauvegarde).
- Vaincu : récompenses ci-dessus, vie pleine et **+1 cœur** par gardien (3 au plus). Un gardien vaincu ne revient pas dans cette partie (sauvegardé).

Brique **Boss** (`boss`, `home`) avec une brique Health : on peut placer un gardien à la main. Réglage : `enabled`.

### creator — créateur en mode dieu

Onglet **Créateur** de l’éditeur : tes monstres, PNJ, objets et règles, enregistrés **avec la scène** (`scene.ext.creator`), exportables en fichier (« Exporter mes créations ») et importables dans une autre scène.

- **Monstres** : nom, apparence (toute animation de l’atlas, aperçu à côté), taille, couleur, vie, dégâts au contact, vitesse, comportement, élément, morsure (coup, gel, brûlure), butin et expérience. « Placer » le pose au centre de la vue.
  - Comportements : *errant* (se promène autour de chez lui), *chasseur* (poursuit le joueur repéré), *gardien* (défend sa place puis y revient), *peureux* (fuit), *immobile*.
  - Élément : insensible au sien, double dégâts de l’élément qui le domine (cycle 🔥 > ❄ > ⚡ > ⛰ > 🔥, affiché dans la liste).
- **PNJ** : nom, apparence, répliques (séparées par `|`), comportement (*immobile*, *promeneur*, *suiveur* qui accompagne le héros) et rôle :
  - *conteur* : parle seulement ;
  - *marchand* : à chaque conversation, échange « N objets demandés → M objets donnés » si tu les as ;
  - *quête* : même échange, une seule fois, puis son remerciement.
- **Objets** : nom, sorte (nourriture, potion, matériau), effets (satiété, soin, mana), recette (`baies*2 + gelee*1`) et quantité fabriquée. La recette apparaît à l’atelier (C) ; on les utilise dans le Sac (I), rubrique « Mes objets ».
- **Règles « quand… alors… »** — chaque règle se lit comme une phrase :
  - quand : au lancement du jeu, le joueur entre dans une zone (« Zone ici » prend le centre de la vue), on a battu N monstres d’un nom, on a N objets, on a parlé à un PNJ, toutes les N secondes ;
  - alors : afficher un message, donner des objets, faire apparaître des monstres (création, espèce du bestiaire ou gardien), séisme, éruption, météorite, soigner, émettre un signal pour un autre plugin ;
  - « une seule fois » ou à chaque fois. Les règles déjà jouées sont sauvegardées avec la partie.

**Mode dieu en jeu** : bouton ✨ du bord droit (ou **F2**). Faire apparaître tes créations, le bestiaire ou un gardien près du héros ; donner des objets (×5) ; déclencher éruption, séisme, météorite ou une de tes règles ; invincibilité, vie / mana pleins, plus faim, créatures calmes une minute. Le jeu est en pause tant que la palette est ouverte. Caché en **mode jeu verrouillé** (pour que l’enfant ne tombe pas dessus), sauf réglage `godInKiosk`.

Briques : **Brain** (`behaviour`, `speed`, `aggro`, `element`, `home`) et **NpcRole** (`role`, `want`, `wantQty`, `give`, `giveQty`, `thanks`), utilisables à la main dans l’inspecteur. Réglages : `godButton`, `godInKiosk`, `godKey`.

### coop — jouer à deux

Bouton 👥 du bord droit, en Play. Pas de compte ni de serveur de jeu : les deux appareils se parlent directement (WebRTC).

1. **Celui qui accueille** touche « Inviter un ami » : un code apparaît. Il l’envoie (📋 Copier ou 📤 Partager : message, mail…).
2. **L’ami** touche « Rejoindre un ami », colle l’invitation, puis renvoie le **code de réponse** qu’il obtient.
3. Celui qui accueille colle la réponse : c’est parti. L’ami arrive à côté de lui, **dans son monde** (terrain, constructions, créations).

Pendant la partie :
- chacun garde **son sac, son espèce et sa vie** ; les créatures sont celles de l’hôte, les coups de l’ami comptent (une petite expérience de combat pour lui aussi) ;
- creuser et construire se voient chez les deux ;
- 👋 ❤ 👍 ⚠ 🆘 😄 s’affichent au-dessus du personnage ; « Offrir » donne un objet de son sac à l’ami ;
- un ami tombé (os, statue, glace) peut être **relevé** : s’approcher et toucher « 🤝 Relever » ; il repart sur place avec la moitié de sa vie ;
- le jeu ne se met pas en pause quand le panneau est ouvert.

En quittant (bouton « Quitter la partie à deux » ou retour à l’éditeur), l’ami **retrouve son propre monde, intact**.

**Réseau** : par défaut **même Wi-Fi seulement**, aucune adresse ne sort de la maison. Pour jouer entre deux maisons, cocher le réglage `internet` : un serveur public de mise en relation (STUN, `stunUrl`, Google par défaut) voit alors l’adresse internet des deux appareils, jamais la partie. Certains réseaux (école, 4G d’opérateur) bloquent quand même la connexion directe.

**Sécurité** : chaque message de l’ami est revérifié (types, bornes, débit) ; l’ami ne peut ni créer de créatures ni toucher une créature hors de portée ; la scène reçue ne contient que des données (terrain, studio, créations). Réglages : `playerName`, `internet`, `stunUrl`, `sendRate`.

### daynight — jour et nuit

En Play, le temps avance : **jour** (5 min) → **crépuscule** → **nuit** (2 min 30) → **aube**. Le bandeau du haut indique « ☀ Jour 1 · nuit dans 4:12 » : c’est le temps qu’il reste pour construire un abri et poser des lampes. Il passe à l’orange au crépuscule.

- L’éclairage de la scène (onglet Scène, environnement) est le plein jour ; la nuit le fait glisser vers un bleu sombre, et les lumières (torches, lampes, feux, lave) prennent le relais.
- **Dormir dans un lit** la nuit fait passer directement à l’aube.
- L’éditeur reste toujours en plein jour. En jeu à deux, l’ami suit l’heure de l’hôte.

Réglages : `enabled`, `dayLength`, `duskLength`, `nightLength`, `dawnLength`, `startPhase`, `speed` (0 = temps figé).

### building — construire en blocs

Maisons, murs, bases : des blocs d’un mètre posés case par case **devant le héros**, empilés jusqu’à 8 de haut. Ils sont solides (on monte dessus, les créatures ne passent pas) et gardés par la sauvegarde de partie.

| Bloc | Recette (atelier C) |
|---|---|
| Bloc de bois | bois ×1 → 2 |
| Brique | pierre ×2 → 4 |
| Pierre taillée | pierre ×1 → 1 |
| Bloc de sable | sable ×2 → 2 |
| Lampe (posable, éclaire) | bois ×2 + goutte de lave ×1 → 2 |

1. Sac (**I**), rubrique **Construire** : choisir le matériau (ou **🔨 Démolir**).
2. **L** ou le bouton tactile **🧱 Bloc** : poser ; en mode Démolir, le bloc du dessus revient dans le sac.

Astuce : un mur de **2 blocs** de haut arrête les créatures de la nuit ; laisse une porte et mets une lampe devant.

Réglage : `placeKey` (KeyL).

### nightlife — la nuit : créatures, lumières, lave

**Créatures de la nuit** (rigolotes, pas effrayantes) : elles sortent dans l’obscurité, à 14–23 m du héros et loin des lumières, puis **rentrent se coucher à l’aube**.

| Créature | Comportement | Vie | Butin |
|---|---|---|---|
| Squelette farceur | s’approche en cliquetant, ½ cœur au contact | 4 | os |
| Ombrelet | petite boule d’ombre aux yeux dorés, rapide | 2 | poussière d’étoile |
| Hibou-lune | vole tranquillement, ne fait pas mal | 2 | plume de hibou |

**La lumière les chasse** : une créature éclairée s’enfuit ; si elle reste coincée dans la lumière, elle disparaît en étincelles. Sources : torche du héros, lampes posées, feux de camp, lave, champignons lumineux (16 lumières rendues à la fois, les plus proches).

- **Torche** (bois ×1 + goutte de lave ×1 → 3) : avoir une torche dans le sac suffit, elle **s’allume toute seule dans le noir** et le héros la tient en main.
- **Lave** : des **mares de lave** dans les déserts, savanes et montagnes (plus le volcan). Sans protection, elles brûlent (statue de lave).
- **Armure en gelée de slime** (gelée ×8) : la mettre dans le Sac, rubrique **Nuit**. La lave ne brûle plus : on marche dedans, et **V** au bord d’une mare récolte une **goutte de lave** (pour les torches et les lampes). Sans l’armure : « Trop chaud ! ».

Réglages : `creatures`, `maxCreatures`, `spawnEvery`, `lightTolerance`, `lights`, `autoTorch`, `lavaPools`.

### jungle — de branche en branche

Dans la jungle, les arbres portent deux longues branches. **Sauter sous une branche suffit pour s’y accrocher** (pas de bouton en plus).

- Accroché, **Saut** lance le héros vers la branche de l’arbre suivant (2 à 8,5 m), dans la direction du joystick ou des flèches, sinon droit devant. Sans arbre à portée, Saut fait lâcher avec un bond.
- **Creuser** (V, bouton Creuser) lâche la branche sur place.
- Le vol est piloté par le moteur (trajectoire en creux de liane, même résultat quel que soit le nombre d’images par seconde). Pas d’accroche en mécha, à la nage, en bateau.
- Chaque saut de branche donne de l’expérience d’escalade. Un arbre de jungle abattu (souche) n’a plus de branche.

Réglage : `enabled`. Service `jungle` : `hanging`, `swinging`, `tree`, `jump([x, z])`, `release()`, `grab(arbre)`, `hangPoint(arbre, côté)`.

**Tigres de la jungle.** Ils se cachent dans des buissons épais (on ne voit que leurs yeux et leurs oreilles rayées). Quand on passe à moins de 6,5 m, ou qu’on frappe le buisson, le tigre **bondit** et poursuit le héros environ 9 s, puis abandonne et retourne se cacher près de son nid. ½ cœur par contact, 5 PV, butin : fourrure. Leur apparence (cycles `tigre`, `tigre_cache`) se modifie dans le Studio.

### thunder — pouvoir de l’éclair

« Il faut trois flammes pour avoir l’éclair » : les flammes du jeu sont les **torches**. Recette à l’atelier : **Éclair (pouvoir) : torche ×3**. Le pouvoir reste acquis.

- **Z** (sur un clavier AZERTY, la touche **W**) ou le bouton tactile **⚡ Éclair** : le tonnerre gronde et la foudre tombe du ciel sur **jusqu’à 3 créatures** à moins de 10 m, le boss d’abord (3 dégâts, élément foudre). Sans cible, elle tombe devant le héros. Recharge : 2,5 s.
- C’est l’arme contre le **Grand Squelette**.

Réglage : `key` (KeyZ). Service `thunder` : `owned`, `cooldown`, `strike()`.

### mechapeople — le peuple mécha

Le monde ouvert contient une **région cybernétique** (sol de métal, bornes lumineuses, tas de ferraille). En son centre se dresse l’**usine du peuple mécha**. Les robots ont la silhouette du mécha, en vert d’eau et or.

1. **Ramasser la ferraille** (X sur un tas, ou laisser les robots le faire).
2. À l’usine, Sac (**I**) → rubrique **Peuple mécha** → **🤖 Construire un robot** (ferraille ×6). 8 robots au plus.
3. Les robots travaillent seuls : ils **rapportent la ferraille** au stock de l’usine, un **bâtisseur** construit un **hangar** dès que le stock atteint 6, et **la nuit ils veillent** autour de l’usine, yeux allumés : leur lumière fait fuir les créatures de la nuit.
4. Tant qu’ils dépendent de toi, leur **énergie** baisse (5 min) : **🔋 Recharger** à l’usine (ferraille ×2). À zéro, un robot s’endort. **🔩 Donner 4 ferrailles** accélère les hangars.
5. Avec **3 robots et 2 hangars**, **🗽 Rendre le peuple indépendant** : les robots se rechargent seuls à l’usine, construisent **eux-mêmes** un robot toutes les 2 min (8 ferrailles du stock) et **t’offrent 2 métal** quand tu passes à l’usine (toutes les 3 min).

Tout est gardé dans la sauvegarde. Réglage : `enabled`. Service `mechapeople` : `usine`, `robots()`, `hangars()`, `stock`, `independent`, `status()`, `buildRobot()`, `recharge()`, `giveScrap(n)`, `makeIndependent()`, `energyOf(robot)`, `taskOf(robot)`. Brique `Robot` (énergie). Règles pures : `src/wilds.js`.

### kiosk

Mode jeu verrouillé (voir section 2) et garde-fous contre le zoom de page. Réglages : `fullscreen` (demander le plein écran), `guards` (bloquer pincement et double-tap).

### audio

Effets sonores et musique, tout synthétisé dans le navigateur (aucun fichier).

- **Effets** branchés sur les signaux : saut, coup, blessure, monstre vaincu, objet ramassé, récolte, creuser, bâtir, plongeon, bateau, éclair, parade, fabrication, niveau, soin, slime, sable mouvant, séisme, éruption, sauvegarde, entrée de grotte, et une mort par cause (os, lave, gel).
- **Musique** chiptune générée pour chaque biome, et un thème de grotte ; elle change à la mesure quand on passe d’un biome à l’autre, et ne joue qu’en Play. Elle baisse quand le menu Partie met le jeu en pause.
- **Importer ses sons** (onglet Son) : ⤓ remplace un effet ou la musique par un fichier (mp3, ogg, wav, m4a ; 8 Mo maximum), ▶ l’écoute, ↺ revient au son intégré. Les fichiers restent sur l’appareil (IndexedDB) d’une visite à l’autre.
- Réglages : `master` (0,8), `sfx` (0,9), `music` (0,45), `musicOn`, `muted`, `muteKey` (KeyM).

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
| `game:save` / `game:load` | `{ state }` : chaque plugin écrit / relit `state.<id>` | save |
| `game:saved` / `game:loaded` | `{ slot, record }` | save |
| `game:menu` | `{ open }` | save |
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
| `terrain:generated` | `{ seed, size, stats, spawn }` | terrain |
| `terrain:cave-enter` / `-exit`, `terrain:quicksand` | `{ entity }` | terrain |
| `water:liquid-changed` | `{ x, z, kind, cells }` | terrain (eau ↔ slime) |
| `player:boat-start` / `-end` | `{ entity }` | locomotion |
| `bestiary:slime-water`, `bestiary:slime-harvest`, `bestiary:populated` | `{ x, z, cells }`, `{ x, z }`, `{ flora, fauna }` | bestiary |
| `meteor:incoming`, `meteor:fall`, `meteor:impact`, `meteor:dino` | `{ target }`, `{ position, dinos, chunks }`, `{ entity, species }` | meteor |
| `meteor:call` | `{ target?, dinos? }` | à émettre |
| `mecha:enter` / `exit` / `punch` / `damage` / `broken` / `step` | `{ entity, armor }`, `{ hits }`, `{ amount, armor }` | mecha |
| `rpg:before-attack` | `{ entity, cancel }` : un plugin peut prendre l’attaque à son compte | rpg |
| `kiosk:enter` / `kiosk:exit` | — | kiosk |
| `avatar:chosen`, `avatar:ability` | `{ id, changed, people }`, `{ id, people }` | avatar |
| `avatar:rally`, `avatar:howl`, `avatar:pound` | `{ position, radius }` | avatar |
| `village:ritual`, `village:convert-target` | `{ state: start/cancel, target }`, `{ available }` | village |
| `village:converted`, `village:convert-failed` | `{ entity, people, species, from }`, `{ target, reason, chance }` | village |
| `village:founded`, `village:hut`, `village:feast`, `village:task` | `{ people, entity }`, `{ people, entity, roof }`, `{ people, cost }`, `{ people, villager, task }` | village |
| `village:produced`, `village:ate`, `village:fight` | `{ people, item, villager }`, `{ people }`, `{ people, villager }` | village |
| `village:left`, `village:neighbours`, `village:panel` | `{ people, name, reason, species }`, `{ count }`, `{ open }` | village |
| `survival:ate`, `survival:cooked`, `survival:starving` | `{ food, value }`, `{ recipe }`, — | survival |
| `survival:placed`, `survival:picked`, `survival:slept`, `survival:stored`, `survival:taken` | `{ kind, entity }`, `{ kind }`, `{ entity }`, `{ item, qty }` | survival |
| `survival:use-target`, `survival:panel` | `{ available, kind }`, `{ open, mode }` | survival |
| `magic:cast`, `magic:fizzle`, `magic:selected`, `magic:spells` | `{ spell, element, cost, mana }`, `{ spell }`, `{ spell }`, `{ count }` | magic |
| `magic:fused`, `magic:accessories` | `{ a, b, result }`, `{ worn, effects }` | magic |
| `boss:lairs`, `boss:awake`, `boss:sleep`, `boss:phase` | `{ count }`, `{ boss, entity }`, `{ boss }`, `{ boss, phase }` | boss |
| `boss:special`, `boss:impact`, `boss:defeated` | `{ boss, kind }`, `{ boss, kind }`, `{ boss, defeated }` | boss |
| `rpg:before-hit` | `{ entity, damage, element, source, knockback }` : un plugin ajuste les dégâts reçus par une créature | rpg |
| `rpg:resisted` | `{ entity, element }` | rpg |
| `creator:changed`, `creator:spawned`, `creator:rule` | `{ counts }`, `{ kind, id, entity }`, `{ id, text }` | creator |
| `creator:talked`, `creator:deal`, `creator:used`, `creator:god` | `{ entity, name }`, `{ entity, role, take, give }`, `{ item }`, `{ open }` | creator |
| `jungle:grab`, `jungle:swing`, `jungle:release` | `{ tree, entity }`, `{ from, to, entity }`, `{ entity, reason }` | jungle |
| `bestiary:ambush`, `bestiary:hide` | `{ entity, species }` : un tigre bondit / retourne se cacher | bestiary |
| `thunder:strike` | `{ count, targets }` | thunder |
| `mechapeople:usine`, `mechapeople:robot-built`, `mechapeople:gathered`, `mechapeople:hangar`, `mechapeople:asleep`, `mechapeople:recharged`, `mechapeople:independent`, `mechapeople:gift` | usine posée, robot construit (`by` : `player` ou `people`), ferraille au stock, hangar, robot endormi, recharge, indépendance, cadeau | mechapeople |
| `daynight:phase` | `{ phase, day, previous }` (`day`, `dusk`, `night`, `dawn`) | daynight |
| `building:placed`, `building:removed`, `building:selected` | `{ kind, entity, cell, level }`, `{ kind, cell }`, `{ kind }` | building |
| `nightlife:spawned`, `nightlife:scared`, `nightlife:lava`, `nightlife:armor` | `{ species, entity }`, `{ entity, reason }` (`light`, `dawn`), `{ entity }`, `{ on }` | nightlife |
| `hero:before-dig` | `{ cancel, byMineKey, entity }` : un plugin peut prendre la main avant de creuser | hero |
| `engine:lights` | `{ add(position, rayon, couleur) }` : ajouter des lumières ponctuelles pour ce frame | moteur |
| `coop:connected`, `coop:closed` | `{ role }` (`host` ou `guest`), `{ reason }` | coop |
| `coop:gift`, `coop:emote`, `coop:rescued`, `coop:hit` | `{ from, item, qty }`, `{ from, e }`, `{ by }`, `{ entity }` | coop |
| `audio:unlocked`, `audio:music`, `audio:played`, `audio:imported` | `{ theme }`, `{ name, custom }`, `{ key, name }` | audio |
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
Bateau : bois*8 + gelee*1 -> item bateau 1
Rune de feu : cristal_feu*2 + gelee*1 -> item rune_feu 1
Rune de glace : cristal_glace*2 + gelee*1 -> item rune_glace 1
Rune de foudre : cristal_foudre*2 + gelee*1 -> item rune_foudre 1
Rune de terre : cristal_terre*2 + gelee*1 -> item rune_terre 1
Anneau : minerai*2 + metal*1 -> item anneau1 1
Amulette : minerai*1 + gelee*2 + metal*1 -> item amulette1 1
Bottes : bois*2 + gelee*2 + minerai*1 -> item bottes1 1
Coffre : bois*6 -> item coffre 1
Lit : bois*4 + gelee*2 -> item lit 1
Feu de camp : bois*3 + pierre*2 -> item feu 1
Mur de bois : bois*3 -> block PLANKS 1 2 1
Blocs de bois : bois*1 -> item bloc_bois 2
Briques : pierre*2 -> item brique 4
Pierre taillée : pierre*1 -> item pierre_taillee 1
Blocs de sable : sable*2 -> item bloc_sable 2
Torches : bois*1 + lave*1 -> item torche 3
Lampes : bois*2 + lave*1 -> item lampe 2
Armure en gelée : gelee*8 -> item armure_gelee 1
Éclair (pouvoir) : torche*3 -> item eclair 1
Plancher : bois*2 -> block PLANKS 1 0.25 1
Marche : brique*2 -> block BRICK 1 0.5 1
Mur : brique*4 -> block BRICK 1 1 1
Passerelle : brique*2 + coin*2 -> block PLANKS 2 0.25 1
Bloc de lave : brique*6 + coin*3 -> block LAVA 1 1 1
```

Objets connus : `bois`, `pierre`, `minerai`, `terre`, `sable`, `neige`, `brique` (volcanique), `coin` (pièces), `gelee` (slimes), `hache`, `pioche`, `epee`, `bouclier`, `baguette`, `bateau`, `carapace`, `fourrure`, `aile`, `metal` (météorites), `os`, `corne`, `mecha` (armure mécha, gagnée contre le Grand Squelette), `ferraille` (région cybernétique), `eclair` (pouvoir de l’éclair), `torche`, `lave`, `baies`, `champignon`, `brochette`, `ragout`, `cristal_feu` / `_glace` / `_foudre` / `_terre`, `rune_<élément>`, accessoires `anneau1` à `anneau3` (+ `_<élément>`), `amulette…`, `bottes…`, `coffre`, `lit`, `feu`. Seules les 9 premières recettes ont un raccourci clavier ; toutes sont cliquables. Tout nouveau nom d’objet est accepté. Un bloc fabriqué est posé devant le joueur, aligné sur une grille de 0,5, et tagué `crafted`. Le signal `craft:<id>` utilise le nom en minuscules sans accents (`craft:hache`, `craft:bloc-de-lave`).

## 10. Services entre plugins

Un service est un objet partagé : `ctx.engine.services.get('nom')`. Il peut être absent si le plugin n’est pas chargé : toujours tester.

| Service | API principale |
|---|---|
| `inventory` | `count(item)`, `add(item, qty)`, `all()`, `banner(texte)` |
| `terrain` | `heightAt(x, z, y?)` (avec `y` : sol de la grotte si on est dessous), `cellOf(x, z)`, `raycast(ro, rd)`, `exists`, `size`, `perturb(x, z, rayon, amplitude)`, `biomeAt(x, z)`, `surfaceAt(x, z)`, `inCave(x, z, y)`, `generate({ size, seed, preserveScene, populate })`, `crater(x, z, rayon, profondeur)`, `biomes` |
| `water` | `levelAt(x, z)` → hauteur d’eau ou `null`, `liquidAt(x, z)` → `'eau'`, `'slime'` ou `null`, `viscosity(x, z)`, `isFreezing(x, z)`, `setLiquid(x, z, rayon, 'eau'\|'slime')` → cellules changées |
| `skills` | `level(id)`, `xp(id)`, `add(id, xp)`, `list()`, `damagePlayer(n, depuis, cause)`, `strike(pos, rayon, dégâts, depuis, { element })`, `strikeAll(…)` (toutes les créatures du rayon), `hitEntity(entité, dégâts, depuis, { element })`, `healthOf(entité)`, `heal(n)`, `hp`, `maxHp` (demi-cœurs), `dead`, `setBonusHearts(n, source)`, `setDamageBonus(n, source)`, `damageBonus`, `damage(n, depuis, cause)` (borné, pour les dégâts venus d’ailleurs), `rescue()` (relever sur place), `setProxy(relais)` (créatures distantes du jeu à deux) |
| `equipment` | `equipped`, `owned()`, `equip(id)`, `dig()`, `build()` |
| `terrain` (suite) | `materialAt(x, z, y?)`, `adjustCell(x, z, delta, y?)` |
| `fx` | `burst(position, { count, tile, tint, speed, life, size })` |
| `world` | `quake(options)`, `eruption()`, `quaking` (booléen) |
| `studio` | `prefabs()` (liste id/nom/catégorie), `place(id)` (au centre de la caméra) |
| `guide` | `steps`, `progress()`, `reset()`, `complete(id)` |
| `touch` | `visible` (commandes affichées), `refresh()` |
| `world-builder` | `populate(résultat, { replace, movePlayer })`, `clear()`, `spawn(espèce, position, tags)`, `harvestSlime(joueur)`, `species`, `flora` |
| `meteor` | `call({ target, dinos })`, `shower(n)`, `falling`, `groups` |
| `mecha` | `active`, `armor`, `owned`, `enter()`, `exit()`, `toggle()` |
| `kiosk` | `active`, `enter()`, `exit()`, `holdTime` |
| `avatar` | `id`, `def`, `open`, `cooldown`, `choose(id)`, `openPicker()`, `useAbility()`, `setSpeedBonus(v, source)`, `peoples` |
| `survival` | `food`, `open`, `canUse`, `eat(nourriture)`, `cook(recette)`, `place(pièce)`, `pickUp(entité)`, `sleep(lit)`, `use()`, `chest(coffre)`, `nearFire()`, `openPanel()`, `closePanel()`, `toggle()`, `addSection({ id, label, render })` |
| `magic` | `mana`, `spell`, `known`, `worn`, `effects`, `cast()`, `next()`, `select(élément)`, `equip(objet)`, `unequip(type)`, `fuse(a, b)` |
| `boss` | `defeated`, `alive()`, `settle()`, `spawn(id, position)`, `list` |
| `village` | `open`, `canConvert`, `peoples()`, `villagers(peuple)`, `setTask(entité, tâche)`, `found(position)`, `feast()`, `give()`, `convert(cible)`, `settleNeighbours()`, `openPanel()`, `closePanel()`, `toggle()` |
| `audio` | `play(nom, { volume, rate })`, `unlock()`, `state`, `theme`, `sounds`, `themes`, `import(clé, fichier)`, `reset(clé)`, `hasCustom(clé)` |
| `creator` | `project`, `setProject(p)`, `addMonster(d)`, `addNpc(d)`, `addItem(d)`, `addRule(d)`, `placeMonster(id, pos)`, `placeNpc(id, pos)`, `spawn(id, pos)`, `useItem(id)`, `invincible`, `openGod()`, `closeGod()`, `godOpen` |
| `terrain.biomeRegion(nom)` | Plus grande tache d’un biome : `{ x, z, y, radius, cells }` ou null (ex. `'jungle'`, `'cybernétique'`) |
| `daynight` | `time`, `phase`, `darkness` (0–1), `isNight`, `state`, `setPhase(phase, fraction)`, `skipToMorning()` |
| `building` | `selected`, `select(bloc)`, `place(bloc)`, `demolish()`, `placeables`, `key` |
| `nightlife` | `lights`, `armor`, `setArmor(oui)`, `torchLit`, `spawn()`, `spawnAt(espèce, position)`, `sendHome()`, `placeLavaPools()`, `creatures` |
| `coop` | `role`, `connected`, `partner`, `code`, `status`, `invite()`, `join(code)`, `acceptAnswer(code)`, `leave()`, `emote(e)`, `give(objet)`, `rescue()`, `openPanel()`, `closePanel()` |
| `save` | `save(emplacement)`, `load(emplacement)`, `read(…)`, `remove(…)`, `capture()`, `restore(données)`, `open()`, `close()`, `toggle()` |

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
- **État de partie** : `saveState()` renvoie l’état à garder (JSON pur : nombres, textes, tableaux, objets) ; `loadState(état)` le relit à la reprise d’une partie, **avant** `start()`. Exemple : un script narratif garde ses règles « once » déjà déclenchées et ne rejoue pas son `start`.
- **Pause** : `ctx.engine.paused = true` fige le monde ; `engine:update` n’est plus émis tant que dure la pause.
- **Verrou de mode** : `ctx.engine.modeLocked = true` rend F5 et le bouton Play inopérants (mode jeu).
- **ctx** : `engine`, `renderer`, `signals`, `input`, `camera`, `physics`, `math`, `registry`, `overlay` (calque HTML du viewport), `settings`, `log(...)`, `on(signal, fn)` (désabonnement automatique au déchargement).
- **Extensions de l’éditeur** : `ctx.engine.ui.addTab({ id, label, render(panel), onShow })`, `removeTab(id)`, `setViewportTool({ down, move, up, hover, deactivate, cursor })`, `openPixelCell(atlas, cellule)`.
- **Données de scène** : écoute `scene:serialize` (écrire dans `ext.<id>`) et `scene:deserialize` (relire). Les entités `transient: true` ne sont jamais sauvegardées.
- **Gizmos** : écoute `render:lines` et ajoute des segments.
- **Collisions sans entité** : `ctx.physics.addProvider(fn)` (retourne la fonction de retrait). `fn(minX, minY, minZ, maxX, maxY, maxZ, out, but)` pousse dans `out` les boîtes `{ min, max, owner }` qui touchent la zone ; `but` vaut `'collide'` ou `'ray'`. C’est ainsi que le terrain fournit ses colonnes.
- **Gros décors statiques** : `ctx.renderer.createBlockLayer()`, `updateBlockLayer(couche, données, nombre, min, max)`, `deleteBlockLayer(couche)` : un lot de blocs dessiné en un appel, écarté s’il sort du champ (boîte `min`/`max`), restauré après une perte de contexte.
- **Coupe** : `ctx.engine.cutaway = { x, y, z, radius }` efface en fondu ce qui est au-dessus de `y` dans le rayon (grottes, intérieurs) ; `null` pour l’arrêter.
- **Animation** : `entity.runtime.animLock = 'cycle'` reprend la main sur l’animation du joueur ; `entity.runtime.moveState` indique l’état (`swim`, `climb`, `boat`, `mecha`).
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

Résolution interne choisie dans la barre (270 par défaut), largeur déduite du ratio de la fenêtre. Textures filtrées au plus proche. Éclairage hémisphérique + soleil, paliers de lumière, occlusion de contact, brouillard exponentiel. Lumières ponctuelles : `engine.addLight(position, rayon, [r, g, b])` (valable un frame, ou via le signal `engine:lights`) ; les 16 plus proches de la caméra éclairent terrain et sprites, en paliers. Sprites en billboards cylindriques avec test alpha binaire (pas de tri). Le terrain est dessiné par tronçons de 16×16 (couches de blocs) avec élimination hors champ ; l’eau et les cascades sont animées dans le shader. Perte du contexte WebGL gérée.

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
| La conversion échoue toujours | La créature est blessée (attends 20 s sans la frapper), tu viens d’attaquer, ou c’est un T-rex ; un peuple malheureux convainc moins |
| Un habitant est parti | Il était en détresse : nourris le village (cueilleurs, « Échanger avec le peuple »), construis des huttes, fais une fête |
| Pas de fenêtre de choix d’espèce | Partie chargée (l’espèce sauvegardée est reprise), lien `?avatar=…`, ou réglage `askAtStart` décoché |
| Le sort ne part pas | Mana insuffisant (jauge ✦) ou aucune rune dans le sac : 2 cristaux + 1 gelée à l’atelier |
| « Impossible de dormir » | Une créature rôde à moins de 8 m : l’éloigner ou la calmer |
| Un gardien ne prend aucun dégât | Il est insensible à son élément : utiliser sa faiblesse (barre de vie) ou l’épée |
| Plus de faim du tout | Réglage `enabled` du plugin survival décoché ; `rate` règle la vitesse |
| Pas de commandes tactiles | Plugin touch : réglage `mode` sur « toujours » ; elles n’apparaissent qu’en Play |
| L’IA ne répond pas | Ollama lancé ? `OLLAMA_ORIGINS` contient l’adresse de la page ? |
| La partie ne se sauvegarde pas | Navigation privée ou stockage plein : exporter la partie en fichier, effacer un emplacement |
| La page zoome sur iPad et ne revient plus | Pincer pour dézoomer ; désactiver Réglages → Accessibilité → Zoom ; jouer en Mode jeu, idéalement avec Accès guidé |
| Impossible de quitter le mode jeu | Maintenir 3 s le bouton ⚙ du bord droit (ou Échap) ; un appui bref ne suffit pas, c’est voulu |
| Pas de son | Toucher l’écran ou appuyer sur une touche une fois (règle des navigateurs) ; vérifier M et l’onglet Son ; sur iPhone, le bouton silencieux coupe aussi le son |
| Un son importé ne joue pas | Format non lu par ce navigateur (indiqué ⚠ dans l’onglet Son) : convertir en mp3 ou m4a |
| Le monde est lent | Réduire la taille du monde (onglet Terrain) ou la résolution (barre du haut) |
| Le jeu à deux ne se connecte pas | Même Wi-Fi ? (réseau invité ou « isolement des clients » de la box : désactiver) ; entre deux maisons, cocher `internet` dans le plugin coop ; recopier les codes en entier |
| Mon monde a disparu après le jeu à deux | Il revient en quittant la partie à deux ; si l’onglet a été fermé, l’autosave de l’éditeur garde le dernier monde édité |
| Le bouton ✨ n’apparaît pas | Seulement en Play, et caché en mode jeu verrouillé (réglage `godInKiosk`) |
| Mon objet créé n’est pas à l’atelier | Il lui faut une recette (`ingrédient*N + …`) ; sinon, le donner par le mode dieu ou une règle |
| Pas de jungle ni de peuple mécha | Ils naissent avec le monde ouvert : onglet Terrain → Générer (une ancienne scène n’en a pas). L’autosave v5 est ignorée, la démo est régénérée |
| Le Grand Squelette ne perd pas de vie | Seule la foudre le blesse : pouvoir de l’éclair (3 torches) ou sort Foudre |
| Je n’arrive pas à m’accrocher | Sauter juste sous la branche d’un arbre de jungle (pas un arbre ordinaire), hors du mécha |
| Rien ne se passe la nuit | Réglage `creatures` du plugin nightlife ; elles n’apparaissent pas dans la lumière (torche dans le sac !) |
| « Trop chaud ! » au bord de la lave | Mettre l’armure en gelée (Sac → Nuit) ; elle se fabrique avec 8 gelées de slime |
| Impossible de poser un bloc | Choisir un matériau dans le Sac (Construire) et en avoir ; reculer si le bloc toucherait le héros ; 8 blocs de haut au plus |
| Plugin en erreur | Message dans le journal et l’onglet Plugins ; corriger puis Recharger |
