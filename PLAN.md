# Plan de 3DO-Box

Ce fichier contient tout le contexte du projet, pour le reprendre sur un autre PC ou dans une nouvelle session. À mettre à jour à la fin de chaque phase.

**État au 22 décembre 2026 : phase 1 terminée. Phase 2 : les outils sont prêts, il manque les vraies images du personnage pour la valider.**

## Le projet

3DO-Box est une app de bureau où Claude construit un personnage 3D **entièrement en code**, à partir d'images du personnage de face, de profil et de dos. Le modèle doit respecter les proportions des images. À terme, il aura des vêtements, un squelette (rig) et des animations.

L'app ne contient pas d'IA. Elle donne à Claude, par un serveur MCP, des outils pour voir les images, les mesurer, écrire le personnage et vérifier le résultat.

### Point de départ

L'idée vient d'[une vidéo publiée sur X](https://x.com/gamemangaanime/status/2135116115558961374), faite avec Opus 5.6 et three.js, sans Blender. Ses étapes servent de modèle :

1. **Plan** : le personnage de face, de profil et de dos, puis sans la robe, puis la robe seule.
2. **Mesure** : sur chaque ligne de pixels, les bords gauche et droit. La largeur de face et la profondeur de profil donnent une tranche.
3. **Construction** : les tranches sont reliées en surface, les cheveux ajoutés mèche par mèche, les yeux faits de 10 couches plates sans texture.
4. **Rig** : le bras suit l'éventail tenu en main, une physique anime cheveux et tissus.
5. **Lumière** : couleur à plat, contour, puis lueur.
6. **Décor**, animation et son.

## Choix techniques

| Rôle | Choix | Raison |
|---|---|---|
| Bureau | Tauri 2 | Demandé au départ |
| Interface | React + Ant Design | Ant Design est fait pour React. Svelte, envisagé au début, a été écarté : ce serait une deuxième interface à maintenir. |
| Rendu 3D | PixiJS 3D (`@pixi/3d`) | Gère le toon, les contours, les os et les animations. Version 0.2.1 : son API peut encore changer. |
| MCP | Serveur dans l'app, en Rust (`rmcp`), sur `127.0.0.1:43110` | Rien d'autre à installer ni à lancer |
| Export (phase 4) | GLB avec glTF-Transform | Aucun export 3D trouvé dans la documentation de PixiJS 3D. Le GLB s'ouvre dans Blender, Unity et Godot. |

## Fonctionnement

1. Les images déposées dans l'app sont détourées et mesurées.
2. Claude appelle un outil MCP. Rust transmet l'appel à l'interface, où se fait tout le travail, puis renvoie la réponse.
3. Un personnage est **un script JavaScript** qui appelle `loft`, `ellipsoid`, `tube`, `strand`, `cloth` et `layer`. Il tourne dans un worker isolé, sans réseau ni fichiers, arrêté après 10 secondes.
4. L'app compare le contour du modèle à chaque image et donne un score. Claude corrige jusqu'à ce que ça corresponde.

Repères : le personnage mesure 100 unités, `y = 0` au sol, `x = 0` et `z = 0` sur l'axe de la tête. Il regarde vers `+z` et sa main gauche est en `+x`. Le profil regarde vers la droite de l'image.

Outils MCP : `get_references`, `measure`, `read_code`, `write_code`, `compare`, `render`. Leur description est dans `src/tools.json` et la méthode donnée à Claude dans `src/instructions.md`.

Le personnage en cours est dans `Documents/3DO-Box`, **hors de ce dépôt** : images, `character.js` et anciennes versions dans `history`.

## Phases

### Phase 1 : boucle de base (terminée)

- [x] Import des trois vues, détourage, avertissement si l'échelle diffère ou si le personnage est coupé
- [x] Mesure, formes de base, comparaison avec score et image des écarts
- [x] Serveur MCP et exécution isolée des scripts
- [x] Validation : un personnage de test simple, construit par les outils MCP, correspond à 98,9 % de face, 97,9 % de profil et 98,2 % de dos

Pas encore essayé :
- [x] La connexion depuis Claude Code : elle fonctionne, app ouverte. Après un changement de `tools.json`, il faut relancer l'app, puis ouvrir une nouvelle session Claude Code pour qu'il voie les nouvelles descriptions.
- [ ] De vraies images de personnage
- [ ] L'installateur créé par `pnpm tauri build`

### Phase 2 : personnage complet (en cours)

- [ ] Partir des vraies images du personnage
- [x] `strand` : une mèche de cheveux
- [x] `layer` : couches plates posées sur le visage, pour les yeux et la bouche
- [x] `cloth` : vêtement séparé du corps, avec une épaisseur, des plis et une ouverture devant
- [x] Rendu toon : `ToonMaterial` et `OutlinePass`, dans `@pixi/3d/extras`
- [x] Cadrer `render` sur une zone (`y0`, `y1`, `x`, `z`), pour vérifier le visage de près

Essayé avec un personnage inventé de 58 formes, sans image de référence.

*Validée si les vues de face, de profil et de dos correspondent aux images, visage et vêtements compris.*

### Phase 3 : rig (à faire)

- [ ] `bone` : squelette décrit dans le script
- [ ] Déformation du corps et des vêtements par les os
- [ ] `spring` : mouvement des cheveux et des tissus
- [ ] Bras qui suit la main (cinématique inverse)
- [ ] `render` dans une pose donnée

*Validée si le bras se lève sans que le vêtement traverse le corps.*

### Phase 4 : animation et export (à faire)

- [ ] Animations de repos et de marche
- [ ] Outil `export` : fichier GLB avec squelette et animations
- [ ] Convertir la physique en animation à l'export, car le GLB standard ne la contient pas

*Validée si le fichier s'anime correctement dans Blender.*

### Laissé de côté pour l'instant

Décor, son, vidéo, génération des vues manquantes, éditeur 3D manuel, gestion de plusieurs personnages.

## Images à fournir

- Face, profil et dos à la **même échelle**, pieds alignés, fond uni ou transparent, sans ombre au sol.
- Bras écartés du corps, sinon ils se confondent avec le torse à la mesure.
- Si possible, le personnage sans ses vêtements amples, et ces vêtements à part.

## Limites et pièges connus

- La méthode convient à un style chibi ou low-poly, beaucoup moins au réalisme. Les plis et les mains demanderont le plus d'essais.
- Le score ne juge que le contour. Visage, couleurs et volumes intérieurs se vérifient avec `render`.
- Un vide entouré par le personnage (main sur la hanche) compte comme plein sur fond uni. Un PNG transparent l'évite.
- Ne pas importer `pixi.js/unsafe-eval` pour retirer `'unsafe-eval'` de la CSP : ce module ne connaît pas les types ajoutés par PixiJS 3D et le rendu plante. C'est `connect-src` et le worker qui isolent les scripts.
- Le contour gonfle le modèle le long de ses normales : une arête aux normales séparées laisse un trou. `src/mesh.ts` soude donc toutes les arêtes, avec un petit biseau.
- Une forme qui s'enfonce dans une autre n'a pas de contour à cet endroit.
- Les deux lumières totalisent 1, pour que les zones éclairées aient exactement la couleur du script. Les changer fausse les couleurs.
- `layer` se pose seulement sur l'avant d'une forme (vers `+z`).
- Le port 43110 est écrit à deux endroits : `src-tauri/src/mcp.rs` et `.mcp.json`.

## Reprendre sur un autre PC

1. Installer Node 24, pnpm, Rust et les outils de compilation C++ de Visual Studio 2022. Windows 11 fournit déjà WebView2.
2. Récupérer le dépôt et passer sur la branche `feat/phase-1`.
3. Lancer `pnpm install`, `pnpm test`, puis `pnpm tauri dev`. La première compilation prend quelques minutes.
4. Pour garder le personnage en cours, copier aussi `Documents/3DO-Box`.
5. App ouverte, démarrer Claude Code dans le dossier du projet et accepter le serveur `3do-box`. Demander par exemple : « Lis PLAN.md et commence la phase 2 ».
