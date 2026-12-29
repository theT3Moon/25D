# M25D

**Moteur et éditeur de jeu 2.5D en WebGL2 pur** : des sprites pixel art dans un monde 3D, vus à la troisième personne. Tout tourne dans le navigateur, sans bibliothèque, sans npm et sans étape de build.

> **Logiciel propriétaire, tous droits réservés.** Toute réutilisation, modification, distribution ou vente demande l'accord écrit de l'auteur. Voir [Licence](#licence).

![L'éditeur : vue 3D, pinceaux de terrain et tutoriel](docs/images/editeur.jpg)

| Mode jeu, avatar golem | Panneau du peuple |
|---|---|
| ![Mode jeu plein cadre](docs/images/mode-jeu.jpg) | ![Habitants, besoins et tâches](docs/images/peuple.jpg) |

## Fonctionnalités

**Moteur**
- Rendu WebGL2 instancié, shaders GLSL ES 3.00, textures `NEAREST`, framebuffer basse résolution agrandi en pixels entiers, filtre CRT désactivable.
- Physique AABB à pas fixe (1/60 s), déterministe et indépendante du nombre d'images par seconde.
- Atlas de sprites et de tuiles générés par le code, sons et musique synthétisés dans le navigateur : aucun asset externe.

**Éditeur**
- Hiérarchie de scène, inspecteur généré à partir des schémas des briques, éditeur pixel 16×16, export et import JSON.
- Sculpture du terrain, studio d'animations et d'archétypes, tutoriel interactif en 13 étapes.
- Plugins rechargeables à chaud. Une brique en erreur est désactivée sans arrêter le moteur.
- Génération de plugins par une IA locale (Ollama), facultative.
- Créateur en mode dieu : monstres, PNJ (marchand, quête), objets et règles « quand… alors… » sans écrire de code.

**Jeu de démonstration**
- Monde ouvert de 192×192 cases généré à partir d'une graine : 10 biomes dont une jungle et une région cybernétique, rivières, cascades, grottes, sables mouvants.
- Récolte, fabrication, compétences, combat, nage, escalade, bateau.
- 8 espèces jouables avec leurs pouvoirs, un village à développer et des peuples voisins.
- 16 espèces de créatures (dont des tigres cachés dans la jungle), volcan, séismes, météorites, dinosaures.
- Survie (faim, cuisine, coffre, lit, feu de camp), magie élémentaire, accessoires à fusionner, 3 gardiens.
- Cycle jour et nuit, construction en blocs (maisons, bases), créatures de la nuit chassées par la lumière, torches et lampes, armure en gelée pour la lave.
- Jungle où l'on se balance de branche en branche, pouvoir de l'éclair, Grand Squelette de la nuit qui donne l'armure mécha, peuple mécha à construire puis à rendre indépendant.
- Jeu à deux en pair à pair par code d'invitation : même Wi-Fi par défaut, Internet en option.
- Sauvegarde de partie : 3 emplacements, une sauvegarde automatique, export en fichier.
- Commandes tactiles et mode jeu verrouillé pour tablette.

## Démarrage

Les modules ES exigent un serveur HTTP : ouvrir `index.html` directement (`file://`) ne fonctionne pas. Depuis la racine du dépôt :

```sh
python3 -m http.server 8080
```

Puis ouvrir <http://localhost:8080/>. Tout autre serveur de fichiers statiques convient.

Navigateur avec WebGL2 : Chrome ou Edge 110+, Firefox 115+, Safari 16.4+.

| Adresse | Effet |
|---|---|
| `/` | Éditeur et scène de démonstration |
| `/?jeu=1` | Mode jeu plein cadre (maintenir ⚙ ou Échap 3 s pour en sortir) |
| `/?avatar=yeti` | Choisit l'espèce : `humain`, `yeti`, `palmier`, `grenouille`, `ver`, `loup`, `slime`, `golem` |

### IA locale (facultatif)

```sh
ollama pull qwen2.5-coder:3b
OLLAMA_ORIGINS="http://localhost:8080" ollama serve
```

Le code généré passe une analyse statique puis un essai dans un Worker avant d'être chargé. C'est un garde-fou, pas une isolation complète : une fois chargé, le plugin s'exécute dans la page. Relis-le avant de l'utiliser.

## Commandes principales

| Touche | Action |
|---|---|
| F5 | Basculer entre édition et jeu |
| ZQSD / WASD / flèches, Espace | Se déplacer, sauter |
| Q / E, R / F | Tourner, incliner la caméra |
| E | Parler à un personnage proche |
| X, V, B | Récolter ou miner, creuser, construire |
| G, H | Attaquer, utiliser le pouvoir de l'espèce |
| C, K, J, P | Atelier, compétences, peuple, menu de partie |

La liste complète, avec le tactile et les gestes de l'éditeur, est dans la [notice](docs/NOTICE.md).

## Architecture

```text
index.html, style.css     Page, barre d'outils, panneaux
src/
  main.js                 Démarrage, scène de démonstration, autosave
  engine.js               Boucle, entités, entrées, modes édition / jeu
  renderer.js, shaders.js Rendu WebGL2 et GLSL
  camera.js, physics.js   Caméra orbitale, collisions AABB
  math.js                 Vecteurs et matrices
  sprites.js              Atlas pixel art procéduraux
  worldgen.js, peoples.js Génération du monde, règles des peuples
  plugin-system.js        Registre, schémas, bus de signaux
  ai-plugin-builder.js    Génération de plugins via Ollama
  editor.js               Interface de l'éditeur
plugins/                  Une fonction de jeu ou d'éditeur par fichier
docs/NOTICE.md            Notice complète
tests/                    Tests Node et scénarios navigateur
```

Le noyau reste indépendant du jeu : terrain, combat, village ou commandes tactiles sont des plugins qui communiquent par signaux et par services.

## Écrire un plugin

```js
// plugins/tourne.js
export default {
  id: 'tourne',
  name: 'Tourne',
  version: '1.0.0',
  nodes: [{
    type: 'Tourne',
    schema: {
      rayon: { type: 'number', default: 1, min: 0, max: 10, step: 0.1 },
    },
    create(entity, props) {
      const [x, , z] = entity.position;
      let t = 0;
      return {
        update(dt) {
          t += dt;
          entity.position[0] = x + Math.cos(t) * props.rayon;
          entity.position[2] = z + Math.sin(t) * props.rayon;
        },
      };
    },
  }],
};
```

Ajoute son chemin à `FILE_PLUGINS` dans `src/main.js`, ou charge-le depuis l'onglet Plugins. La brique apparaît alors dans l'inspecteur avec son réglage. Le contrat complet, les signaux et les services sont décrits aux sections 7 à 11 de la [notice](docs/NOTICE.md).

## Tests

Tests unitaires, avec Node 22 ou plus récent :

```sh
node tests/unit.mjs "$PWD"
```

Les scénarios `tests/cdp*.mjs` pilotent un Chrome ouvert avec `--remote-debugging-port=9222`, pendant que le serveur local tourne :

```sh
mkdir -p /tmp/captures
node tests/cdp3.mjs "http://localhost:8080/?avatar=humain" /tmp/captures
```

## Données et réseau

Scènes, parties et sons importés restent dans le navigateur (`localStorage` et IndexedDB). La politique de sécurité de la page limite les connexions au serveur d'origine et à Ollama sur la machine locale.

## Licence

Copyright © 2026 [theT3Moon](https://github.com/theT3Moon). **Tous droits réservés.**

M25D est un logiciel propriétaire. La publication du code permet de le consulter, pas de le réutiliser : copie dans un autre projet, modification, distribution, hébergement et vente demandent un accord écrit préalable. Si le dépôt est public, les conditions d'utilisation de GitHub permettent aux autres utilisateurs de le voir et de le forker sur GitHub, sans leur donner d'autre droit.

Texte complet : [LICENSE](LICENSE).
