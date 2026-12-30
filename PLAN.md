# Plan de 3DO-Box

Ce fichier contient tout le contexte du projet, pour le reprendre sur un autre PC ou dans une nouvelle session. À mettre à jour à la fin de chaque phase.

**État au 26 décembre 2026 : phases 1, 2 et 2 bis et atelier terminés. « Little Boy », premier vrai personnage, est construit et validé. Un modèle de Tripo est importé, séparé en parties fermées, avec une tenue creuse et un corps dessous : découpage validé dans l'ensemble par l'utilisateur. Le rendu se choisit maintenant, réaliste ou dessin, avec des matières et une lumière réglables : validé par l'utilisateur. Le squelette (phase 3) est posé sur le modèle importé, et animé : une marche et un repos, validés par l'utilisateur. Un squelette automatique, comme celui de Mixamo, se crée maintenant dans l'app en plaçant quelques points, avec des doigts au choix : main entière, pouce et doigts, ou tous les doigts (à valider). Le visage s'anime : clignements, regard, sourcils et parole, validés par l'utilisateur ; « boy character 3d model » a reçu lui aussi ce visage et ces animations (à valider). L'export en GLB (phase 4) est fait et contrôlé, mais pas encore essayé dans Blender. Le menu « Claude » de l'app prépare la demande « Séparer la tenue du corps » et contrôle les raccords (à valider). « Alios Boy », premier personnage passé par cette demande, est séparé en grands calques avec leurs sous-calques, un corps et un squelette ; il a maintenant des textures refaites pour le pull et les cheveux, un os souple par mèche, un visage animé les huit animations de « boy », et neuf de plus : sprint, chute et atterrissage maîtrisés, pousser, soulever, porter, lancer, objet trouvé et power-up (à valider). Les quatre personnages animés ont aussi un repos avec la caisse levée (à valider). « Grand sister » est séparée à son tour, avec des mains refaites à trois doigts et un pouce, un visage animé, des cheveux souples et les 17 animations de « Alios Boy » (à valider). « Ema » est séparée aussi, avec un crâne rond, un nez et des textures refaits, une chaîne mobile, un visage animé, des cheveux souples et les 17 mêmes animations (à valider). « Good Boy » est séparé à son tour, avec une sacoche qui balance, un corps, un crâne rond, des textures nettoyées, les pieds redressés, des mains refaites à trois doigts et un pouce, un visage animé et les 18 mêmes animations (à valider).**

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

### Publication

Le code est sous licence MIT. Le `README.md` présente l'app à quelqu'un qui ne la connaît pas ; ses captures sont dans `docs/images`. Les personnages de l'utilisateur ne sont pas dans le dépôt, seulement visibles sur ces captures.

## Choix techniques

| Rôle | Choix | Raison |
|---|---|---|
| Bureau | Tauri 2 | Demandé au départ |
| Interface | React + Ant Design | Ant Design est fait pour React. Svelte, envisagé au début, a été écarté : ce serait une deuxième interface à maintenir. |
| Rendu 3D | PixiJS 3D (`@pixi/3d`) | Gère le rendu réaliste (PBR), le toon, les contours, les os et les animations. Version 0.2.1 : son API peut encore changer. |
| MCP | Serveur dans l'app, en Rust (`rmcp`), sur `127.0.0.1:43110` | Rien d'autre à installer ni à lancer |
| Export (phase 4) | GLB écrit par l'app (`src/gltf.ts`) | Aucun export 3D trouvé dans la documentation de PixiJS 3D. glTF-Transform, prévu au début, n'a pas été nécessaire. Le GLB s'ouvre dans Blender, Unity et Godot. |

## Fonctionnement

1. Les images déposées dans l'app sont détourées et mesurées.
2. Claude appelle un outil MCP. Rust transmet l'appel à l'interface, où se fait tout le travail, puis renvoie la réponse.
3. Un personnage est **un script JavaScript** qui appelle `loft`, `ellipsoid`, `tube`, `body`, `strand`, `cloth`, `layer`, `take`, `drop`, `skeleton`, `bone`, `joint`, `mix`, `pose` et `animation`. Il tourne dans un worker isolé, sans réseau ni fichiers, arrêté après 30 secondes.
4. L'app compare le contour du modèle à chaque image et donne un score. Claude corrige jusqu'à ce que ça corresponde.
5. L'utilisateur peut régler chaque forme à la main dans la scène. Ses réglages s'ajoutent au script sans le modifier.

Repères : le personnage mesure 100 unités, `y = 0` au sol, `x = 0` et `z = 0` sur l'axe de la tête. Il regarde vers `+z` et sa main gauche est en `+x`. Le profil regarde vers la droite de l'image.

Outils MCP : `list_projects`, `open_project`, `create_project`, `get_references`, `measure`, `read_code`, `write_code`, `set_look`, `set_pose`, `export`, `check`, `compare`, `render`. Leur description est dans `src/tools.json` et la méthode donnée à Claude dans `src/instructions.md`.

### Projets

Un projet est **un seul fichier `.3dobox`** (du JSON) : images, script, réglages manuels, anciennes versions du script et vignette. Il est **hors de ce dépôt**, dans `Documents/3DO-Box` par défaut, ou ailleurs avec « Enregistrer sous ».

- L'enregistrement est automatique, 1,5 seconde après chaque changement et à la fermeture.
- « Mettre à la corbeille » déplace le fichier dans `Documents/3DO-Box/Corbeille`.
- L'ancien format (`character.js` et `history`) est converti au premier lancement. Les originaux vont dans `Ancien format`.
- La liste des projets récents est dans `recents.json`, dans le dossier de configuration de l'app.

### Modèle importé

Un projet peut contenir **un modèle GLB fait ailleurs**, par exemple avec Tripo, en plus des formes du script. Il s'importe par le menu Fichier, par la page des projets, ou en le déposant dans la fenêtre.

- `src/glb.ts` lit le fichier et `settle` le met aux repères de l'app : 100 unités de haut, pieds au sol, tête sur l'axe. « Quart de tour » le tourne vers l'avant, car les générateurs ne placent pas tous la face du même côté.
- Lus : couleurs, matière d'origine (brillance, métal, reliefs, ombres peintes, lueur, vernis), textures PNG, JPEG et WebP, compression meshopt, pose d'un modèle avec squelette. Refusés avec un message : Draco, nuages de points, plus de 100 Mo ou de 3 millions de sommets.
- Pas repris : os et animations du fichier.
- Ses formes sont des calques nommés `Modèle importé` ou `Import : …`. Claude les voit avec `render` et `read_code`, qui numérote les morceaux séparés.
- `take`, dans le script, prend des morceaux du modèle, les coupe selon un plan ou selon une ligne quelconque, ferme les trous ou donne une épaisseur (`src/cut.ts`).
- Un modèle d'une seule surface, sans couleur, se découpe aussi : `folds` le sépare le long de ses plis (manche et poignet, mèche et crâne) et `cut` trace les lignes qu'il n'a pas, d'après les images (ligne des cheveux, œil, rayure). `read_code` avec `folds` donne les numéros de ces morceaux.
- `heal`, option de `take`, efface un relief ou un dessin de la peau : la surface est retendue d'après ce qui l'entoure, avec sa couleur. `drop` laisse des morceaux hors de la scène. Avec `skin`, une paupière (`layer`) prend la couleur de la peau dessous. Ces couleurs sont portées par les points, sans image.
- `repaint`, autre option de `take`, efface seulement la couleur et garde la forme : l'ombre d'une manche ou la couleur d'un short, peintes sur la peau d'un bras ou d'une jambe. Le membre reste alors une seule forme, et l'image d'origine reste partout ailleurs. Avec `seam`, un plan ou une ligne que les couleurs ne traversent pas, il déplace un bord peint, en restant net.
- `paint`, autre option de `take`, donne une couleur unie à un endroit choisi, avec un bord net : les anneaux d'une mèche, que l'image rendait flous. Seul avec `color`, il met d'abord la couleur de fond, puis les marques.
- `close` peut donner un nombre : la forme se termine alors par un bout arrondi de cette longueur, d'une seule surface avec elle. Le bord peut monter et descendre, comme autour d'un crâne. Plus bas que le bord, il fait une pente droite vers le milieu, comme une épaule vers le cou. `close` peut aussi donner une boule, `{ center, radius }` : la surface part du bord avec sa propre pente, puis suit la boule, pour un crâne rond sous les cheveux.
- `smooth` retire l'ombrage que laisse un vêtement là où il touchait un membre (haut d'une jambe, poignet) : c'est ce qui rendait le raccord avec le corps visible.
- `hold` garde une partie d'une forme sur un seul os : la capuche reste sur la poitrine quand les bras bougent, et n'est plus étirée aux épaules.
- `body` fait un corps d'une seule peau : ses volumes se fondent les uns dans les autres, et il prolonge la tête, les bras et les jambes du modèle à partir de leur coupe, avec leur contour et leur couleur (`src/body.ts`).
- Dès qu'un script l'utilise, ses formes remplacent le modèle dans la scène, et ce qu'il n'a pas pris reste dans « Reste du modèle ». « Quart de tour » est alors désactivé, car les coupes ne seraient plus au bon endroit.
- Le GLB d'origine est gardé entier dans le `.3dobox` (format 2). Les projets sans modèle restent au format 1. Le format 3 sert seulement quand un rendu ou une matière a été choisi, le format 4 quand une pose est gardée, le format 5 quand un calque est rangé dans un autre, le format 6 quand le projet a des voix.

### Demandes à Claude et contrôle

Menu « Claude » de la barre de titre, et bouton « Séparer la tenue… » du modèle importé.

- **Demandes prêtes** : « Séparer la tenue du corps » et « Vérifier et corriger les raccords ». Le texte, en français, nomme le projet ouvert, donne la méthode entière et demande un contrôle à la fin. On peut y ajouter ses précisions (`src/requests.ts`, `src/RequestDialog.tsx`).
- **« Ouvrir dans Claude »** : le lien `claude://code/new` ouvre une nouvelle session de l'app Claude avec la demande déjà écrite. L'utilisateur l'envoie lui-même : un serveur MCP ne peut pas lancer une demande, c'est Claude qui l'appelle. Le dossier est ce dépôt en développement, sinon `Documents/3DO-Box`, où l'app écrit un `.mcp.json` s'il manque (`src-tauri/src/claude.rs`).
- **« Copier la demande »** : pour une session déjà ouverte.
- **« Contrôler le personnage »**, ou l'outil MCP `check` : `src/check.ts` cherche les trous, les formes reliées à rien, les raccords qui s'ouvrent et la peau qui traverse les habits dans les poses et six moments de chaque animation, les changements de couleur à un raccord, la couleur des habits restée sur la peau, les surfaces en double, ce qui reste du modèle et les pieds dans le sol. « Problème » se voit sûrement, « À regarder » peut être caché ou voulu. Un clic choisit les calques.
- Limites : le visage et les formes sur ressort (mèches, cordons) ne sont pas contrôlés en mouvement. Il compte les calques masqués et les réglages manuels. Environ 10 secondes.

### Réglages manuels

Chaque forme du script est un calque, reconnu par son nom (`main`, `main (miroir)`, `cils #2`). Un réglage contient `move`, `turn`, `scale`, `color`, `material`, `hidden`, `removed` ou `parent`. `read_code` les montre à Claude et `write_code` les garde, sauf ceux nommés dans `reset_manual_changes`. Si Claude renomme une forme, son réglage ne s'applique plus.

**Ranger un calque dans un autre** : on le glisse sur l'autre dans la liste, ou on choisit « Rangé dans » dans l'onglet « Calque ». Il suit alors ses déplacements, rotations et changements d'échelle, est masqué et supprimé avec lui, mais garde sa couleur et sa matière. Il ne bouge pas quand on le range ou qu'on le sort. Une couche posée sur une forme (`layer`) reste avec elle.

**Choisir plusieurs calques** : Ctrl clic dans la scène ou la liste, Maj clic dans la liste pour une suite, ou Maj glisser dans la scène avec l'outil « Sélectionner », pour prendre ce qui est entièrement dans le cadre, même caché derrière. Les outils agissent alors sur l'ensemble, autour du milieu des formes.

Le script peut aussi ranger une forme, avec l'option `parent` : « mèche avant gauche 1 » dans « cheveux », lui-même dans « tête ». Ce que l'utilisateur range ou sort à la main passe avant.

Quand l'utilisateur range ou déplace des calques, le mouvement est écrit dans le réglage de chaque calque (`src/adjust.ts`) : rien d'autre ne dépend du groupe. Un script qui déplace une forme ne déplace donc pas celles rangées dedans. « Remettre à zéro » et `reset_manual_changes` gardent les groupes.

Un calque masqué l'est seulement dans la scène et dans les images exportées : il compte toujours dans le score et Claude le voit.

### Rendu et matières

Le rendu fait partie du projet : il est enregistré, annulable, et suivi par les images exportées, les vignettes et `render`.

- **Style** : `real` (réaliste, avec la matière d'origine du modèle) ou `toon` (dessin, couleurs à plat et contour). Sans choix, un projet avec un modèle importé est en `real`, les autres en `toon`. La touche R passe de l'un à l'autre.
- **Matière** : brillance, métal, vernis, bords lumineux, lueur, relief, opacité, et six matières toutes prêtes. Le style Dessin n'utilise que la brillance, les bords lumineux et l'opacité. Le relief n'est proposé que si le modèle a une image de relief.
- **Lumière** : force, contraste, direction, hauteur, ombres (réaliste) et épaisseur du contour (dessin).
- **Où** : l'onglet « Rendu » règle tout le personnage, la section « Matière » de l'onglet « Calque » une seule forme.
- **Priorité** : réglage du calque, puis option `material` du script, puis personnage entier, puis fichier d'origine.
- **Fichiers** : `src/look.ts` (valeurs et limites), `src/real.ts` (rendu réaliste), `src/LookPanel.tsx` (panneau).
- L'argile et le fil de fer sont des vues de travail (bouton « Affichage ») : elles ignorent la matière.

### Squelette et poses

Le squelette est décrit dans le script, au repos, avec les formes. Il ne change ni le score ni les images de comparaison.

- **`bone`** : un os part de son articulation (`at`) et va vers la suivante (`to`). Le premier, le bassin, n'a pas de parent et porte tout le corps. `blend` est la longueur du pli, `radius` la distance jusqu'où l'os entraîne la surface, `bend` le sens du pli, `mirror` ajoute l'autre côté.
- **Ce qui suit quel os** : l'app le calcule selon **l'endroit seulement**, jamais selon la forme. La peau et le vêtement au même endroit suivent donc les mêmes os, et le vêtement ne traverse pas le corps. L'option `bone` d'une forme la rend rigide (un seul nom : tête, cheveux, chaussures) ou la limite à une liste d'os.
- **`skeleton`** : tout le squelette habituel en un seul appel, à partir de points : menton, entrejambe, épaules, coudes, poignets, genoux, chevilles. Il crée 21 os aux noms habituels et remplace ceux du même nom écrits avant lui. Les autres os du script (une natte, par exemple) sont gardés s'ils tiennent encore à quelque chose. Sans `pose` dans le script, trois poses sont ajoutées.
- **Squelette automatique dans l'app** : onglet « Pose », « Créer un squelette » ou, en haut de l'onglet, « Refaire le squelette… ». L'app cherche les points sur la silhouette de face, l'utilisateur les fait glisser, puis l'app écrit la ligne `skeleton(…)` dans le script (annulable). Un nouveau placement change cette même ligne.
- **`joint`** : donne l'endroit d'une articulation au repos. Les pas calculés à partir de `joint('pied gauche')` gardent les pieds au sol quand le squelette est refait.
- **`mix`** : `mix(poseA, poseB, k)` donne une pose entre deux autres, à l'intérieur d'une animation. Une main tenue à un endroit par `reach` y revient au balancement libre sans à-coup.
- **Doigts** : dans `skeleton`, `left` accepte `hand`, avec un début et un bout par doigt : `{ thumb, fingers }` pour le pouce et tous les autres ensemble, ou `{ thumb, index, middle, ring, little }`. Sans `hand`, la main reste d'un bloc. Chaque doigt a deux os, « index gauche » et « index gauche 2 ». L'app cherche les doigts sur la surface (`src/fingers.ts`) ; à défaut, elle propose un emplacement et le dit. Elle affine la surface des doigts pour qu'ils se plient, sans changer leur aspect au repos.
- **`curl`** : dans une pose ou une animation, ferme une main ou un doigt, de 0 à 1. Dans l'app, c'est le curseur « Fermer » de la fenêtre de la main, ou « Plier » d'un doigt.
- **`pose`** : une pose nommée. `turn` tourne un os, en degrés autour des axes de la scène ; `move` le déplace ; `reach` amène une main ou un pied à un point en pliant les deux os d'avant ; `pole` dit où pointe le coude ou le genou.
- **`steady`** : l'os garde son orientation dans la scène, quoi que fassent les os d'avant. Sert à un pied à plat ou à une tête qui regarde droit.
- **`animation`** : un mouvement nommé, écrit comme une fonction de `t`, de 0 à 1. Le script est calculé à 30 poses par seconde, et l'app complète entre deux. `travel` est la distance parcourue : le personnage reste sur place et la grille défile sous lui.
- **`spring`** : l'os balance après le corps puis revient, pour des cheveux ou un tissu. `hang` dit combien il pend droit. `away`, une direction, sert à ce qui est posé contre le corps, comme un cordon : il s'en écarte, mais n'y rentre jamais.
- **Dans l'app** : l'onglet « Pose » montre les os et les poses du script. Un clic sur le personnage ou dans la liste choisit l'os et ouvre à côté une petite fenêtre avec ses réglages, qu'on peut déplacer et fermer (la croix, ou Échap ; l'os reste choisi). « Tourner » le tourne ; « Déplacer » sur une main ou un pied plie le membre. Les animations du script s'y jouent aussi, avec pause et vitesse, sans changer la pose gardée. La pose est enregistrée et annulable. Les autres onglets remettent le personnage au repos.
- **Pour Claude** : `render` accepte une `pose`, sans rien changer dans l'app. Avec `animation`, il montre plusieurs moments côte à côte et la hauteur du point le plus bas, pour voir si les pieds touchent le sol. `set_pose` montre une pose ou joue une animation à l'utilisateur.
- **Fichiers** : `src/autorig.ts` (recherche des points et os automatiques), `src/RigPoints.tsx` (points dans la scène), `src/rig.ts` (poids, poses, membres qui se plient, ressorts, déformation), `src/PosePanel.tsx` (onglet), `src/BoneWindow.tsx` (petite fenêtre de l'os).
- La déformation se fait sur le processeur, pas par les os de PixiJS 3D : les clics, les ombres et les tests suivent ainsi la pose.

### Visage

Le visage bouge par **expressions**, écrites dans le script et indépendantes des os : on peut donc parler en marchant.

- **`keys`** : option de chaque forme, `{ "bouche A": … }`. Elle dit ce que devient la forme dans cette expression, avec d'autres valeurs ou une fonction qui déplace ses points. Une couche posée sur une forme qui change suit toute seule.
- **`edges`, `lift`, `shaded`** : options de `layer` pour les paupières et l'intérieur de la bouche. Une bande entre deux lignes, invisible quand elles se touchent ; sa hauteur au-dessus de la peau ; et la même lumière que la peau.
- **Dans une pose ou une animation**, une expression s'écrit à côté des os : `{ 'tête': { turn: […] }, 'bouche A': 0.7 }`, de 0 à 1.
- **Dans l'app** : section « Visage » de l'onglet « Pose », un curseur par expression.
- **Dans le GLB** : des « morph targets » standard, avec leurs noms dans `targetNames`, et une piste `weights` dans chaque animation.
- Le calcul coûte moins de 1 ms par image : seuls les points qui bougent sont comptés (`drawn`, dans `src/rig.ts`).

### Voix

Section « Voix » de l'onglet « Pose » : un fichier son, ou une phrase dite par une voix de Windows. La bouche suit le son.

- **Analyse** : `src/voice.ts` écoute le son tous les centièmes de seconde et y cherche six sortes de sons : lèvres fermées (m, b, p), f et v, autres consonnes, et les voyelles A, É et O. Il en tire cinq bouches, à 30 moments par seconde. Tout se passe sur le PC, sans internet : environ 3 secondes par minute de voix.
- **Réglage** : les nombres de `src/sounds.ts` ont été calculés sur 80 phrases, en français et en anglais, dites par trois voix de Windows dont les sons sont connus. À refaire de la même façon si `describe` change.
- **Expressions utilisées** : `bouche A`, `bouche É`, `bouche O`, `bouche F` et `bouche fermée`. Pendant la voix, elles remplacent la bouche de l'animation ; le reste du visage et le corps continuent.
- **Lecture** : `src/speech.ts` donne l'endroit exact du son, et la scène suit ce temps, même en pause ou au ralenti.
- **Enregistré** : le son et la bouche sont dans le `.3dobox`, 20 Mo et 5 minutes au maximum par voix. Annulable.
- **GLB** : une animation `Voix : …` par voix, avec le corps de l'animation choisie, ou la bouche seule. Le son n'est pas dans le GLB : le jeu lance le fichier son et l'animation en même temps.
- **Voix de Windows** : `src-tauri/src/voice.rs`.
- **« Plus jeune »** : `src/younger.ts` découpe chaque battement de la voix, le raccourcit (gorge plus petite) et le repose plus près du suivant (voix plus aiguë, jusqu'à 290 Hz, un enfant d'environ 8 ans). Le rythme ne change pas, donc la bouche reste juste. Le son d'origine est gardé : seul le réglage, de 0 à 100, est enregistré.
- **« Enregistrer le son… »** : donne le son tel qu'on l'entend, en WAV s'il est rajeuni, sinon le fichier d'origine.
- **KidVoice** (kid-voices-ai.com) : `src-tauri/src/kid.rs`, des voix d'enfants, avec leur âge et un exemple gratuit (bouton « Écouter »). La clé vient de `KIDVOICE_API_KEY`, ou de `.env` en développement : sans elle, ces voix ne sont pas dans la liste. Phrase en MP3 avec le modèle `v2` : 10 crédits par tranche de 500 caractères. La clé n'est envoyée ni à la liste publique, ni à l'adresse du son.
- **Réseau et clés** : `src-tauri/src/web.rs`, partagé par KidVoice et ElevenLabs.
- **ElevenLabs** : `src-tauri/src/eleven.rs`, avec le client HTTP de Windows, sans bibliothèque ajoutée. La clé vient de `ELEVENLABS_API_KEY`, ou de `.env` en développement, et l'interface ne la reçoit jamais. Liste des voix du compte, phrase (`eleven_v4`), voix créée d'après une description (`eleven_ttv_v4`). La voix proposée d'abord reste celle de Windows, pour ne pas dépenser de crédits sans l'avoir choisi.
- **Claude** : `read_code` liste les voix et `render` accepte `voice`, pour vérifier la bouche.

### Export

Menu Fichier, « Exporter le personnage (GLB)… », ou l'outil MCP `export`, qui écrit dans `Documents/3DO-Box/Exports` sans jamais remplacer un fichier.

- **Contenu** : les formes visibles avec leurs noms, les matières, les images, le squelette et toutes les animations du script. Un calque masqué n'y est pas.
- **Repères** : 1 mètre de haut, pieds au sol, face vers `+z`, au repos bras écartés. La pose laissée dans l'app n'est pas exportée.
- **Animations** : 30 images par seconde. Les ressorts y sont déjà joués, car un GLB ne contient pas de physique. Le personnage marche sur place : la distance d'un cycle, en mètres, est dans `extras.travel`.
- **Ce qui ne passe pas** : la lumière, le contour et les ombres du style Dessin, les bords lumineux.
- **Fichiers** : `src/gltf.ts` (écriture du fichier), `src/export.ts` (images et enregistrement), `test/player.ts` (relit un GLB en suivant la norme, sans le code de l'app).

## Phases

### Phase 1 : boucle de base (terminée)

- [x] Import des trois vues, détourage, avertissement si l'échelle diffère ou si le personnage est coupé
- [x] Mesure, formes de base, comparaison avec score et image des écarts
- [x] Serveur MCP et exécution isolée des scripts
- [x] Validation : un personnage de test simple, construit par les outils MCP, correspond à 98,9 % de face, 97,9 % de profil et 98,2 % de dos

Pas encore essayé :
- [x] La connexion depuis Claude Code : elle fonctionne, app ouverte. Après un changement de `tools.json`, il faut relancer l'app, puis ouvrir une nouvelle session Claude Code pour qu'il voie les nouvelles descriptions.
- [x] De vraies images de personnage
- [x] L'app compilée, sans installateur : `pnpm tauri build --no-bundle` donne `src-tauri/target/release/threedo-box.exe` (15 Mo, 6 minutes la première fois). Essayée le 24 décembre 2026 : MCP, ouverture, script, images, contrôle, export et enregistrement. Elle utilise le même port que la version de développement : ne pas ouvrir les deux.
- [ ] L'installateur créé par `pnpm tauri build` : il faut télécharger NSIS (2,4 Mo), ce que l'utilisateur n'a pas voulu pour l'instant

### Atelier : l'app comme outil de travail (terminé)

- [x] Page des projets : vignettes, récents, recherche, dupliquer, renommer, corbeille
- [x] Barre de titre maison : menus, nom du projet, état de l'enregistrement et de Claude, thème, premier plan, boutons de fenêtre
- [x] Scène 3D avec grille et axes, vues prédéfinies, perspective ou non, images de référence derrière ou devant
- [x] Sélection dans la scène, déplacer, tourner, échelle, pas fixes, symétrie, annuler et rétablir
- [x] Calques : chercher, masquer, isoler, supprimer, valeurs exactes, couleur
- [x] Vue finale, argile ou fil de fer, export d'une image PNG
- [x] Thème clair, sombre ou du système, et couleur principale
- [x] Panneaux de côté : barre de défilement, largeur réglable en tirant leur bord (double-clic pour la largeur d'origine), sections repliables. Largeurs et sections repliées sont retenues (`src/Section.tsx`).

- [x] Ranger un calque dans un autre par glisser-déposer, replier les groupes, choisir plusieurs calques et les bouger d'un bloc (à valider)

Les raccourcis sont dans le menu Aide.

### Phase 2 : personnage complet (terminée)

- [x] Partir des vraies images du personnage : « Little Boy », 104 calques, 95,3 % de face, 96,2 % de profil et 93,4 % de dos
- [x] Détourage des vêtements blancs sur fond presque blanc, et de l'ombre au sol
- [x] `strand` : une mèche de cheveux
- [x] `layer` : couches plates posées sur le visage, pour les yeux et la bouche
- [x] `cloth` : vêtement séparé du corps, avec une épaisseur, des plis et une ouverture devant
- [x] Rendu toon : `ToonMaterial` et `OutlinePass`, dans `@pixi/3d/extras`
- [x] Cadrer `render` sur une zone (`y0`, `y1`, `x`, `z`), pour vérifier le visage de près

Validée par l'utilisateur sur « Little Boy » le 22 décembre 2026. Différences connues avec ses images : pas de poches arrière (`layer` ne se pose que sur l'avant), et des pieds droits au lieu d'être un peu ouverts.

*Validée si les vues de face, de profil et de dos correspondent aux images, visage et vêtements compris.*

### Phase 2 bis : partir d'un modèle fait par une IA (terminée)

- [x] Importer un GLB, l'afficher, le régler, l'enregistrer avec le projet
- [x] Importer un vrai fichier de Tripo : « boy character 3d model », 10 917 triangles, 2,4 Mo. Ses 18 morceaux (cheveux, visage, t-shirt, short, bras, jambes, chaussures…) sont des surfaces déjà séparées, réunies dans un seul calque. Le t-shirt et le short n'ont pas de surface intérieure, et il n'y a ni torse ni bassin dessous. Coupes choisies : cou à `y = 61,5`, poignets à `x = ±27,7`, haut des chaussettes à `y = 12,8`.
- [x] Séparer les morceaux déjà distincts en calques nommés
- [x] Repérer les parties et couper au cou, aux poignets et en haut des chaussettes (pas les doigts)
- [x] Fermer chaque coupe, pour que chaque partie soit un volume entier
- [x] Séparer la tenue du corps et lui donner une épaisseur
- [x] Construire un corps sous la tenue, raccordé au cou, aux bras et aux jambes

Résultat : 30 calques. Habillé, le personnage a moins de 1 % de pixels différents du modèle d'origine, de face, de profil, de dos et de trois quarts. Limites : pas de pieds dans les chaussures ; sans les cheveux, la jonction entre le crâne et le visage se voit ; le corps est fait de parties qui s'enfoncent les unes dans les autres, pas d'une seule surface.

Découpage validé dans l'ensemble par l'utilisateur le 23 décembre 2026.

Deuxième modèle, « another little boy » (à valider) : 11 250 triangles, une seule surface blanche, sans couleur ni yeux. Le script le sépare en 135 formes fermées : 33 mèches et leurs anneaux verts, cheveux courts, visage, oreilles, nez, sweat, capuche, poche, cordons, short, chaussures en huit parties, mains et jambes, avec un corps et un crâne dessous. Couleurs relevées sur les images. Yeux, sourcils, bouche, joues et coutures ajoutés. La forme du modèle n'est pas changée : elle correspond à 89,3 % à l'image de face, 87,4 % au profil et 92,2 % au dos.

*Validée si un modèle d'un seul bloc devient des parties fermées, avec un corps complet sous la tenue.*

### Choix du rendu (terminé)

- [x] Garder la matière d'origine d'un modèle importé, ou passer au dessin
- [x] Régler la matière du personnage entier ou d'une seule forme
- [x] Régler la lumière, les ombres et le contour
- [x] Outil MCP `set_look` et option `material` dans le script

Validé par l'utilisateur le 23 décembre 2026.

### Phase 3 : rig (terminée)

- [x] `bone` : squelette décrit dans le script
- [x] Déformation du corps et des vêtements par les os
- [x] `spring` : mouvement des cheveux et des tissus, essayé sur une queue de cheval
- [x] Bras qui suit la main (cinématique inverse)
- [x] `render` dans une pose donnée
- [x] Onglet « Pose » et outil `set_pose`
- [x] Squelette de 19 os (21 depuis l'ajout des orteils) et quatre poses sur « boy character 3d model »

*Validée si le bras se lève sans que le vêtement traverse le corps.*

Résultat, mesuré sur 7 poses (bras levés, baissés, devant, coudes pliés, genou levé, pas, buste tourné) : la peau ne traverse pas le vêtement de façon visible. Le torse caché sous le t-shirt a été affiné aux aisselles pour cela. Au repos, l'image est identique à celle d'avant le squelette.

Limites : bras le long du corps, il reste environ 20° d'écart : plus bas, le bras entrerait dans le t-shirt. Pas d'os dans les doigts. Ses cheveux courts et sa tenue n'ont pas de ressort.

### Squelette automatique, comme Mixamo (à valider)

- [x] Fonction `skeleton` du script
- [x] Recherche automatique des points, même sur un modèle importé sans script
- [x] Points à déplacer dans la scène, avec symétrie
- [x] Bras qui pendent au repos : ils suivent leurs os, même plus bas que la poitrine
- [x] Doigts, au choix : main entière, pouce et doigts, ou tous les doigts (3, 4 ou 5 par main)

Adobe ne donne pas d'accès à Mixamo aux autres applications : c'est son principe qui est repris ici, pas son service.

Essayé sur des copies des trois personnages. « Little Boy » et le modèle de Tripo sans son script se posent bien sans corriger un seul point. Sur « boy character 3d model », les points trouvés sont à 1 unité au plus du squelette fait à la main (la profondeur du menton à part), et la marche continue de fonctionner : les pieds s'enfoncent de 0,73 unité au plus, au lieu de 0,17. Repartir du squelette existant, ce que fait « Refaire le squelette… », donne 0,26.

Limites : un personnage debout à deux jambes, bras visibles de face. Quand les cheveux ou une cape cachent les bras (« Mon personnage »), l'app le dit et les points sont à placer à la main. Une robe ou des manches très larges demandent des réglages de Claude.

Doigts : trouvés sans correction sur trois personnages (quatre doigts par main sur les deux modèles de Tripo, cinq sur « Little Boy »), et la main se ferme en poing. Sur « Mon personnage », ils ne sont pas trouvés, et l'app le dit. Ajoutés à « boy character 3d model », ils ne changent pas sa marche, et le GLB exporté donne les mêmes positions que l'app. Limites : deux os par doigt au lieu de trois dans Mixamo, car ces doigts n'ont que trois anneaux de points ; sur un modèle importé sans script, la surface des doigts n'est pas affinée ; une forme de main liée à un seul os par le script reste rigide.

*Validée si l'utilisateur crée le squelette d'un de ses personnages sans aide.*

### Phase 4 : animation et export (à valider)

- [x] `animation` : mouvement décrit dans le script, joué dans l'onglet « Pose »
- [x] Animations de repos (6 secondes) et de marche (1 seconde) sur « boy character 3d model » : validées par l'utilisateur
- [x] Outil `export` : fichier GLB avec squelette et animations
- [x] Convertir la physique en animation à l'export, car le GLB standard ne la contient pas
- [ ] Ouvrir le fichier dans Blender : il n'est pas installé sur ce PC

*Validée si le fichier s'anime correctement dans Blender.*

Contrôles de l'export : le GLB du personnage (2,7 Mo, 30 formes, 21 os), relu en suivant la norme, donne les mêmes points que l'app à 0,00001 unité près. Le lecteur glTF de PixiJS 3D l'affiche et l'anime. Le vérificateur officiel de Khronos ne trouve ni erreur ni avertissement sur deux personnages d'essai écrits par le même code, avec et sans squelette.

Mesuré sur la marche : les pieds s'enfoncent de 0,13 unité au plus et suivent le défilement du sol, les jambes atteignent toujours leur cible, les chaussures ne se touchent pas. Au repos, les pieds ne bougent pas. Le torse caché a encore été affiné, car il se voyait par l'aisselle du t-shirt.

Six animations sur « another little boy » (à valider), toutes sur place et au niveau du sol, car le jeu déplace lui-même le personnage : « Repos » (6 s), « Marche » (0,9 s), « Course » (0,64 s, jambe avant tendue avant de se poser sur le talon, d'après une image de l'utilisateur), « Saut » (0,75 s, s'arrête dans la pose du sommet ; les pieds quittent le sol à 0,3 s), « Chute » (1,2 s, en boucle) et « Atterrissage » (0,8 s, commence au contact et finit dans la pose du repos). Les mouvements sans boucle sont rejoués par l'app après une pause de 0,8 s. Chaque mèche a son os à ressort et chaque cordon son os, soit 72 os. Un cuir chevelu sombre et un fond vert ont été ajoutés sous les mèches et les cordons, car on voyait la peau quand ils se soulèvent. Les pieds s’enfoncent de 0,7 unité au plus, et le GLB relu donne les mêmes points que l’app.

Un os ajouté tout près d’un vêtement l’entraîne aussi, même avec un petit `radius`, car le dernier os d’une suite se prolonge au-delà de son bout, d’environ sa propre longueur : le faire pointer vers l’extérieur. Ce prolongement était sans fin, et la mèche de « Alios Boy » tirait la main baissée : `toBone`, dans `src/rig.ts`, le limite maintenant.

### Visage animé (terminé)

- [x] Expressions dans le script, l'app et le GLB
- [x] Paupières, regard, sourcils et bouche sur « another little boy » : 20 expressions, dont cinq bouches pour parler (fermée, A, É, O, F)
- [x] Visage ajouté aux six animations, sans changer les mouvements du corps
- [x] « Parler » (6 s, avec des gestes) et « Marche en parlant » (3,6 s, quatre cycles)
- [x] Caler la bouche sur un fichier son ou une phrase écrite (à valider)

« Marche » dure maintenant 3,6 secondes au lieu de 0,9, à la même vitesse, pour que les clignements ne reviennent pas à chaque pas.

Contrôlé : le GLB (10,7 Mo) relu donne les mêmes points que l'app à 0,0002 unité près, et le three.js fourni avec GDevelop (version 185) y joue le corps et le visage. Limite : de strict profil, la bouche se voit à peine s'ouvrir.

*Validée si l'utilisateur trouve le visage vivant au repos, en marche et en parlant.*

Validé par l'utilisateur le 23 décembre 2026.

### Voix synchronisées (à valider)

- [x] Ajouter un son, écrire une phrase, choisir l'animation, exporter
- [x] « Plus jeune », pour avoir une voix d'enfant à partir d'un adulte
- [x] Enregistrer le son à côté du GLB
- [x] ElevenLabs : voix du compte et voix créées d'après une description. Le compte et la liste ont été lus pour de vrai ; la création du son n'a été essayée qu'avec un faux service, pour ne pas dépenser de crédits.
- [x] KidVoice, demandé par l'utilisateur pour ses personnages enfants. La liste (133 voix) et un exemple ont été lus pour de vrai ; la phrase et le solde n'ont été essayés qu'avec un faux service, car la clé n'était pas encore sur le PC.

Usage de KidVoice (lu le 24 décembre 2026) : permis, même commercial, pour ce qui est créé pendant un abonnement Premium actif. Revendre l'accès à l'API est interdit.

Voix d'enfants chez ElevenLabs (règles lues le 23 décembre 2026) : leur bibliothèque n'en contient aucune, même imitée par un adulte. Il est interdit de leur envoyer l'enregistrement d'une personne de moins de 18 ans pour en faire une voix, sans exception prévue pour l'accord des parents. Un produit destiné aux moins de 18 ans demande leur accord écrit. Rien n'est dit d'une voix inventée pour un usage privé.

Mesuré sur les phrases qui ont servi au réglage : la bouche se ferme sur 90 à 98 % des m, b et p, et fait la bonne voyelle dans 77 à 83 % des cas en français. Sur une voix jamais entendue, l'analyse est juste 50 à 56 % du temps au centième de seconde près, contre 17 % au hasard. Pas encore essayé avec une vraie personne, ni avec de la musique ou du bruit derrière la voix.

### « boy character 3d model » : visage, doigts et 17 animations (à valider)

- [x] « Refaire le squelette… » en haut de l'onglet « Pose », au lieu d'être sous la liste des os
- [x] Yeux en relief et bouche peinte effacés, remplacés par un visage dessiné aux mêmes endroits, avec les 20 expressions. Le nez et les sourcils d'origine sont gardés.
- [x] Squelette automatique, avec pouce et trois doigts : 37 os au lieu de 21
- [x] Les huit animations de « another little boy », avec leur visage
- [x] Frontières effacées sur les bras et les jambes : chaque bras, sous la manche, et chaque jambe, sous le short, est une seule forme d'une seule peau, avec `repaint`. Les mains restent séparées au poignet : rien ne se voit en réaliste, un petit trait reste en style Dessin. Validé par l'utilisateur.
- [x] Bout blanc des chaussures redressé : Tripo l'avait peint droit devant alors que les pieds étaient ouverts de 17°. Son bord est maintenant en travers de chaque chaussure, telle que l'utilisateur l'a tournée.
- [x] Chaussettes terminées par un talon rond et blanches jusqu'en bas : leur coupe se voyait dans la chaussure quand la cheville se pliait.
- [x] Peau visible entre les jambes, à travers le short, dans « Saut » et « Atterrissage » : le bas du ventre est maintenant en retrait. L'entrejambe du short, peint en brun foncé par Tripo, a repris la couleur du tissu (short de 5 072 triangles au lieu de 1 344).
- [x] Corps sans les habits refait d'une seule peau lisse, avec `body` : cou, épaules, torse et bassin, au lieu de sept morceaux qui s'enfonçaient les uns dans les autres. Il reste sous la tenue dans toutes les animations. En style Dessin, de tout petits points peuvent rester au raccord des membres, sous la manche et le short.

- [x] Neuf animations de plus, reprises de « Alios Boy », pour avoir les mêmes 17 que les autres : sprint, chute et atterrissage maîtrisés, pousser, soulever, porter, lancer, objet trouvé et power-up. Il n'a ni mèches ni cordons souples. Dans « Lancer », les mains passent plus loin des oreilles, qui sont larges (`x = ±19`).
- [x] « Course » refaite d'après une image de l'utilisateur, en six poses (0,66 s, 88 unités parcourues) : talon posé devant, jambe presque tendue ; pied à plat sous le corps ; poussée sur la pointe. L'autre jambe reste repliée, tibia à l'horizontale et pied à la hauteur du genou. L'ancienne, dont le pied arrière traînait au sol, ne lui plaisait pas. « Alios Boy » et « Grand sister » ont la même, adaptée à leurs jambes. « Chute » : les bras ne passent plus dans la joue.
- [x] T-shirt affiné partout (`cut: () => 1` avec `detail`, car `detail` seul n'affine qu'autour d'une ligne) : il se plie en douceur quand les bras montent, et la peau ne perce plus sous les manches. Épaules limitées à 24° pour la même raison. De tout près, un filet de peau reste dans le pli de devant, bras levés.

Contrôlé : les pieds s'enfoncent de 0,4 unité au plus, dans la course, et restent au sol quand on déplace les chevilles et les genoux ou qu'on change les os des mains. Le GLB relu donne les mêmes points que l'app à 0,0001 unité près. Son ancienne marche et son ancien repos sont remplacés ; l'ancien script reste dans l'historique du projet.

Limites : `heal` convient à une surface assez régulière, comme un visage. Le script prend 1 à 4 secondes. Une animation écrite avec des nombres fixes, comme celles de « another little boy », ne suit pas un squelette dont on déplace les chevilles.

### « Alios Boy » : tenue, corps et squelette (à valider)

- [x] 75 calques, rangés sous six grands : tête, corps, pull, short, chaussure gauche et chaussure droite. La capuche est rangée sous le pull.
- [x] Mèches séparées une par une, cheveux ras à part, crâne fermé et couleur de peau dessous
- [x] Corps d'une seule peau, raccordé au cou, aux poignets et aux jambes
- [x] Squelette avec pouce et trois doigts, et quatre poses
- [x] Pull peu étiré bras baissés : 1,8 % de sa surface est étirée plus de deux fois, sous l'aisselle. La capuche est passée de 7,4 % à 2,2 %.

Contrôlé : `check` ne trouve aucun « Problème » ni aucun raccord qui s'ouvre dans les poses et les animations. Les pieds s'enfoncent de 0,43 unité au plus, dans la course, où les cheveux touchent aussi la capuche (0,3 unité). Le GLB relu donne les mêmes points que l'app. Pas encore regardé en style Dessin.

Ajouté ensuite, à la demande de l'utilisateur :

- [x] Pull : traces beiges et sombres effacées autour de la poche, des cordons, des poignets et dans la capuche ; poche et cordons d'une couleur unie
- [x] Cheveux : couleur unie, et deux anneaux verts nets et droits sur chacune des 34 mèches, comme sur les images
- [x] Un os à ressort par mèche, tenu à la racine : 34 os
- [x] Visage redessiné aux mêmes endroits, avec les expressions de « boy »
- [x] Chaussures redressées à la main par l'utilisateur : réglages gardés
- [x] Les huit animations de « boy ». Dans « Saut » et « Atterrissage », il se penche moins et sa tête suit le buste, sinon elle entre dans la capuche.
- [x] « Chute maîtrisée » (2,4 s, en boucle), demandée par l'utilisateur pour suivre « Saut » : jambe gauche tendue devant, droite pliée, bras en balancier, regard vers le sol. « Chute », où il se débat, est gardée.
- [x] « Atterrissage maîtrisé » (0,9 s) : part exactement de « Chute maîtrisée » et finit exactement dans la pose du repos. Le pied droit se pose sur la pointe, sinon la cheville se plie trop et la jambe entre dans la chaussure.
- [x] Chaussures repeintes d'après les images avec `paint` : tissu vert ; bout, semelle, languette, lacets et pastilles crème, à bords nets. Les zones sont écrites dans l'axe de chaque chaussure du modèle, donc avant le redressement fait à la main.
- [x] Torse, bras et poignets du corps élargis. C'est le maximum trouvé sans traverser le pull sous les aisselles quand les bras descendent. Les jambes n'ont pas changé.
- [x] Cordons de la capuche : un os à ressort chacun, avec `away`. Ils balancent dans les mouvements, rebondissent à la marche et se soulèvent dans les chutes. L'os est placé un peu devant le cordon, sinon il entraîne le pull.
- [x] Capuche séparée des épaules, à la demande de l'utilisateur : une forme à part, coupée le long de son pli, rangée sous « pull » et tenue par la poitrine. Elle ne s'étire plus. Son dessous est arrondi et s'enfonce dans les épaules, qui sont fermées dessous : pas de jour quand les bras descendent.
- [x] « Pousser » (3,2 s, en boucle, 40 unités parcourues), « Soulever » (3,4 s), « Porter » (3,3 s, en boucle, 72 unités parcourues), « Lancer » (1,6 s), « Objet trouvé » (3 s) et « Power-up » (3,6 s), sans objet ni effets. « Soulever » finit avec la caisse au-dessus de la tête, dans la pose où « Lancer » commence : ses bras étant courts, il se courbe, baisse la tête et plie les jambes, demandé par l'utilisateur. La caisse aurait environ 32 unités de large. « Porter » est une marche lourde dans cette même pose, où les mains gardent toujours le même écart. La caisse part à 0,68 s dans « Lancer ». « Objet trouvé » s'arrête main droite levée, comme dans Zelda. Pour lever un bras, ne pas trop monter l'épaule : au-delà d'environ 25°, la peau perce le pull.
- [x] « Repos avec la caisse » (5 s, en boucle), oublié d'abord et demandé par l'utilisateur, sur les quatre personnages (« boy », « Alios Boy », « Grand sister », « Ema »), soit 18 animations chacun. Il commence et finit exactement dans la pose où « Soulever » finit et d'où « Lancer » part : on peut donc enchaîner « Soulever », ce repos, « Porter » ou « Lancer ». Il respire fort, passe le poids d'une jambe à l'autre, regarde autour et remonte la caisse d'un coup de reins vers 3,3 s. Les pieds ne bougent pas et les mains gardent le même écart. « Porter » étant une marche, prévoir un court fondu pour y entrer. Chez « Grand sister » et « Ema », la prise a été rapprochée de 0,6 unité : leurs bras, tendus à fond, laissaient les mains glisser, dans « Porter » aussi.
- [x] « Sprint » refait sur les trois personnages d'après une vidéo dessinée de l'utilisateur, à la place de celui inspiré de Link enfant (0,4 s, 108 unités parcourues). Six dessins : contact, jambe tendue loin devant et autre pied replié haut ; écrasement, bras en bas ; envol, genou devant et autre jambe étirée. Le bras arrière est lancé sur le côté à hauteur d'épaule, l'autre poing passe devant la poitrine, coude levé. Il rebondit 5 fois par seconde : un os à ressort proche de ce rythme s'emballe. Garder au moins 12 unités entre la hanche et la cheville quand le pied passe sous le corps, sinon le genou traverse la semelle. « Course » avait ce défaut, corrigé.
- [x] Ombre des mèches effacée du front : elle se voyait quand elles se soulèvent.
- [x] Nez d'une seule couleur, comme celui de « Grand sister » : même forme, découpée à son pli d'après son relief, et peau nettoyée autour.

Son fichier Tripo contient une image de relief : une zone repeinte doit prendre sa couleur à un endroit plat de cette image, sinon elle est éclairée de travers (`brightest`, dans `src/cut.ts`).

### « Grand sister » : tenue, mains, visage et cheveux (à valider)

- [x] 48 calques : tête (visage, oreilles, cheveux, bandeau), corps (mains, jambes), pull (capuche, cordons), jupe (short cycliste), chaussettes et chaussures (lacets)
- [x] Short cycliste violet foncé sous la jupe, demandé par l'utilisateur : il dépasse d'environ 3 unités et se voit, au lieu de la peau, quand la jupe se soulève. Il est fait avec `body`, 0,4 unité plus large que la peau, et suit les mêmes os. Son bas se règle avec la première tranche des jambes (`y = 24,6`).
- [x] Corps d'une seule peau, crâne fermé sous les cheveux, jambes d'une seule couleur, chaussettes à bout rond
- [x] Mains refaites avec `body` : trois doigts et un pouce, demandés par l'utilisateur, car Tripo en fait toujours quatre et un pouce. Deux os par doigt, comme les autres personnages.
- [x] Textures : bandeau redessiné, traces effacées sur le pull, les manches, la jupe et les chaussettes, chaussures repeintes à bords nets
- [x] Visage redessiné aux mêmes endroits, avec les expressions de « Alios Boy ». Le nez et les sourcils en relief d'origine sont gardés.
- [x] Cheveux : une seule coiffure et 13 os à ressort. Près du bandeau, ils restent sur la tête (`hold`), donc aucun vide ne s'ouvre. Cordons souples aussi. Raidis ensuite, à la demande de l'utilisateur : l'écart passe de 1,7 à 0,3 unité dans la marche, et de 9 à 5,6 au plus dans le saut. Raidis encore pour le nouveau sprint, où ils se déformaient trop (`stiffness` 0,75, `damping` 0,5).
- [x] Nœud du bandeau : un os à ressort raide par boucle, le milieu reste sur la tête.
- [x] Oreilles refaites avec `body`, rondes avec un creux, à la même place. Celles de Tripo passaient sous la ligne des cheveux, qui leur coupait le haut ; `heal` lisse d'abord le côté de la tête.
- [x] Crâne rond, demandé par l'utilisateur : la peau continue sous les cheveux en une boule de la taille de la tête, dans la suite du front, des tempes et de la nuque. Il remplace un bout arrondi trop court, qui faisait une bosse derrière. Le bandeau est décollé de 0,3 unité, car la peau le traversait aux tempes.
- [x] Chaussures redressées à la main par l'utilisateur : réglages gardés
- [x] Jupe : elle reste surtout sur le bassin, et son devant se soulève avec la cuisse, juste assez pour passer dessus.
- [x] Nez d'une seule couleur : Tripo l'avait peint vu de face, donc l'orange débordait sur la joue et laissait un côté brun. La peau autour est nettoyée avec `repaint`.
- [x] Les 17 animations de « Alios Boy », adaptées : pieds plus écartés, semelles à ses mesures, vent et power-up dans la coiffure. Dans « Soulever », « Porter » et « Lancer », les mains sont plus écartées pour passer autour des cheveux : la caisse aurait environ 41 unités de large, au lieu de 32.

Contrôlé : `check` ne trouve aucun « Problème », dans les poses et les animations. Les pieds s'enfoncent de 0,5 unité au plus, dans la course. La silhouette diffère de l'original de 0,15 % au plus, hors mains. Le GLB relu donne les mêmes points que l'app, dans les 17 animations. Bras levés à la verticale, un point de peau peut se voir contre la capuche. Pas encore regardé en style Dessin.

`close` avec un nombre ou une boule ferme toutes les ouvertures qui conviennent, y compris celle du visage : donner un critère sur `z` pour ne fermer que le crâne. Le bord du crâne ne doit pas toucher cette ouverture, sinon les deux n'en font qu'une et la boule recouvre le visage.

### « Ema » : tenue, crâne, nez, chaîne, visage et animations (à valider)

- [x] 50 calques : tête (visage, oreilles, nez, cheveux), corps (bras, mains, jambes), débardeur, chaîne (anneau, étoile), short (revers, taille), chaussettes et chaussures (languettes, lacets)
- [x] Crâne rond, demandé par l'utilisateur : une boule de la taille de la tête, dans la suite du front, des tempes et de la nuque
- [x] Nez d'une seule couleur, sur sa forme d'origine, et peau nettoyée autour
- [x] Textures : yeux, sourcils et bouche redessinés aux mêmes endroits ; ombres effacées sur la peau ; débardeur, chaussettes et chaussures à bords nets ; entrejambe du short nettoyé
- [x] Corps d'une seule peau, bras et jambes d'une seule couleur, chaussettes à bout rond
- [x] Chaîne : un os à ressort pour elle et un pour l'étoile, avec `away`. L'étoile, dont le trou était seulement peint, est refaite ajourée avec `body`, à la même taille.
- [x] Squelette avec pouce et trois doigts, et quatre poses. L'entrejambe est donné 3 unités plus en avant (`z = 7,4`) : les cuisses se plient dans le creux de l'aine, et les revers du short les entourent même accroupie. Avant, la cuisse les traversait.
- [x] Visage animé, avec les 20 expressions de « Grand sister ». Au repos, il n'a pas changé.
- [x] Cheveux : une seule coiffure et 18 os à ressort, tenue sur la tête près du crâne (`stiffness` 0,8, `damping` 0,6). Plus souples, ils s'ouvrent au sprint et au saut. L'air les soulève dans les chutes.
- [x] Les 17 animations de « Grand sister », adaptées à son corps. Ses bras n'arrivent pas au-dessus de ses cheveux : dans « Soulever », « Porter » et « Lancer », les mains tiennent la caisse des deux côtés du visage, un peu en avant, et les cheveux des côtés reculent. La caisse aurait environ 41 unités de large et reposerait sur ses cheveux.
- [x] Genoux redressés, à la demande de l'utilisateur : ils restaient pliés de 25° debout, et de 40 à 50° quand la jambe devait se tendre. Il reste 5 à 11° debout, à peine visibles, et environ 10 à 25° au contact du talon et à la poussée. Le genou du squelette a été avancé (`z = 5,75`) et le bassin remonté dans chaque animation. `DEBOUT` est sa hauteur debout : tous les mouvements qui partent du repos ou y finissent l'utilisent. Un bassin plus bas de 0,4 unité suffit à plier les genoux de 15° : les mesurer, en plus des pieds, quand on reprend des animations pour un autre personnage.
- [x] Chaussures redressées et réduites à 90 % à la main par l'utilisateur : réglages gardés. Les pas suivent ces semelles, 0,49 unité plus hautes (`SEMELLE`) : si leur taille change encore, régler ce nombre.

Contrôlé dans les 17 animations : `check` ne trouve aucun « Problème ». Les pieds s'enfoncent de 0,27 unité au plus. L'étoile balance de 1,5 unité à la marche, reste à 0,3 unité au moins de la poitrine, et à 2 du visage dans le sprint et le saut. Le GLB (16 Mo) relu donne les mêmes points que l'app. Limites : bras levés, le bout des doigts entre dans les cheveux, de 1,9 unité au plus. Pas encore regardé en style Dessin.

`render` montre une animation sans ses ressorts : pour voir une chaîne ou une mèche balancer, il faut la lire dans l'app, ou calculer ses images avec `bake` (`src/gltf.ts`). Le modèle n'est pas centré : son milieu est à `x = 0,76`.

### « Good Boy » : tenue, sacoche, corps et squelette (à valider)

- [x] 60 calques, rangés sous de grands : tête, corps, t-shirt, veste, sacoche, pantalon, chaussettes et chaussures
- [x] Sacoche séparée, avec son fermoir et ses deux lanières : un os à ressort, tenu par la poitrine. Les lanières passent en douceur de la veste à la sacoche. Elle balance d'environ 3 unités à chaque pas, et `away` l'empêche de rentrer dans la hanche. Plus souple (`stiffness` 0,25), elle s'emballait au sprint : 0,5, avec un `damping` de 0,45. Le cordon et le jaune de la veste, peints sur les lanières, sont effacés.
- [x] Veste nettoyée de la lanière, de la sacoche et des cordons que Tripo y avait peints, avec leurs ombres. Fermeture éclair, bord côtelé, poche gauche et cordons refaits à la même place ; les cordons sont souples.
- [x] T-shirt refait en entier : le modèle n'avait que le devant
- [x] Crâne rond et fermé, cheveux ras et boucles à part. Les boucles sont rigides sur la tête.
- [x] Visage redessiné aux mêmes endroits, avec les 20 expressions de « Ema ». Le nez et les sourcils en relief d'origine sont gardés.
- [x] Pieds redressés de 17,6° par des réglages des calques « chaussure » et « languette », pas dans le script
- [x] Mains refaites avec `body` : trois doigts et un pouce, demandés par l'utilisateur, à la taille et à la place de celles de Tripo, qui en fait toujours quatre et un pouce
- [x] Squelette avec pouce et trois doigts, et quatre poses. Le bras gauche ne descend jamais dans la sacoche : sa hauteur est limitée dans l'outil `bras`.
- [x] Les 18 animations de « Ema », adaptées à son corps. La sacoche et les cordons se soulèvent dans les chutes. Dans « Soulever », « Porter » et « Lancer », les mains tiennent la caisse des deux côtés du visage : elle aurait environ 41 unités de large et reposerait sur ses cheveux.
- [x] Doublure jaune autour des épaules, sous la veste : quand les bras montent vers l'avant, la manche du t-shirt perçait la veste. Elle se plie comme le t-shirt, juste au-dessus.

Contrôlé : `check` ne trouve aucun « Problème ». La silhouette diffère de l'original de 0,38 % au plus, hors mains et avant le redressement des pieds. Debout, ses genoux sont pliés de 5 à 12°. Les pieds s'enfoncent de 0,44 unité au plus, dans l'atterrissage maîtrisé. Le GLB (17 Mo) relu donne les mêmes points que l'app, dans les 18 animations. Limites : bras levés vers l'avant, de petits plis de doublure se voient aux épaules ; la veste s'enfonce dans le dos de la sacoche, comme sur le modèle d'origine ; sans les cheveux, un petit pli se voit en haut du front. Pas encore regardé en style Dessin.

Sous une capuche posée sur une encolure ouverte, on voit le vêtement du dessous dès que les bras bougent : tenir la veste à la poitrine (`hold`) jusqu'à l'épaule, et glisser dessous un petit empiècement de sa couleur.

### Créer le modèle depuis l'app (idée de l'utilisateur, mise de côté à sa demande)

Envoyer les vues du projet à un générateur, choisir le genre de modèle, recevoir le GLB, puis faire la préparation habituelle : tenue, corps, squelette, visage. Chaque création coûte de l'argent : toujours demander l'accord avant.

Lu dans les documentations le 24 décembre 2026 :

- **Tripo** : `POST https://openapi.tripo3d.ai/v3/generation/multiview-to-model`, clé `Bearer`, images envoyées par `/v3/files`. Vues nommées `front`, `left`, `back`, `right` : la face et une autre au moins. Paiement à l'usage, sans abonnement : 0,30 $ (H3.1) ou 0,40 $ (H3.5) avec texture. H3.1 permet `smart_low_poly`, pour 0,10 $ de plus. Résultat gardé 7 jours.
- **Meshy** : une à quatre images, la face en premier. L'API demande un abonnement Pro ; 30 crédits avec texture. Résultat gardé 3 jours. Son API v1 s'arrête le 15 mars 2027 : utiliser la v2.
- **MCP** : Meshy en a un en ligne (`https://mcp.meshy.ai/mcp`), mais il ne lit pas les images du PC directement. Celui de Tripo trouvé sur GitHub passe par Blender et n'accepte qu'une image.
- **Conseil** : relier l'API de Tripo directement à l'app, comme les voix, avec un outil MCP pour Claude.

### Laissé de côté pour l'instant

Décor, musique, vidéo, génération des vues manquantes, sculpture des surfaces à la main, plusieurs personnages dans une même scène.

## Images à fournir

- Face, profil et dos à la **même échelle**, pieds alignés, fond uni ou transparent, sans ombre au sol.
- Bras écartés du corps, sinon ils se confondent avec le torse à la mesure.
- Si possible, le personnage sans ses vêtements amples, et ces vêtements à part.

## Limites et pièges connus

- La méthode convient à un style chibi ou low-poly, beaucoup moins au réalisme. Les plis et les mains demanderont le plus d'essais.
- Le score ne juge que le contour. Visage, couleurs et volumes intérieurs se vérifient avec `render`.
- Le détourage passe deux fois : un pinceau large traverse l'ombre au sol, puis un pinceau fin s'arrête aux bords les plus faibles. Il prend environ 1 seconde par image de 1024 pixels.
- Une image avec perspective ne peut pas correspondre à 100 % : le deuxième pied, plus loin, y dépasse du premier.
- Un vide entouré par le personnage (main sur la hanche) compte comme plein sur fond uni. Un PNG transparent l'évite.
- Ne pas importer `pixi.js/unsafe-eval` pour retirer `'unsafe-eval'` de la CSP : ce module ne connaît pas les types ajoutés par PixiJS 3D et le rendu plante. C'est `connect-src` et le worker qui isolent les scripts.
- Le contour gonfle le modèle le long de ses normales : une arête aux normales séparées laisse un trou. `src/mesh.ts` soude donc toutes les arêtes, avec un petit biseau.
- Une forme qui s'enfonce dans une autre n'a pas de contour à cet endroit.
- En style Dessin, les deux lumières totalisent 1 à la force 100 %, pour que les zones éclairées aient exactement la couleur du script.
- `ToonMaterial` ne convertit pas les couleurs d'une texture : il lui faut le format `rgba8unorm-srgb`. `Material3D` les convertit lui-même : il lui faut `rgba8unorm`. `src/viewport.ts` garde donc une texture par style.
- PixiJS 8.24 confond l'avant et l'arrière des triangles à deux côtés dans une image (`render`, export, vignette), si une forme est transparente. `src/viewport.ts` corrige leur sens à chaque changement de cible.
- Un modèle de générateur peut avoir la couleur des vêtements peinte sur la peau cachée dessous : l'effacer avec `repaint`. Une autre forme d'une seule couleur (`take` avec `color`) laisse une frontière qui se voit quand le membre se plie.
- `take` ferme un trou avec un couvercle plat. Si le bord n'est pas plat (mèche, oreille, cheveux), le couvercle peut dépasser : donner à `close` un point à l'intérieur.
- `folds` suppose des plis marqués. Un modèle très lisse, où la tenue se fond dans la peau, demandera des lignes tracées avec `cut`.
- Un modèle importé garde ses normales : à une arête vive, le contour peut laisser un petit trou.
- Avec 2 millions de triangles (57 Mo), l'app fonctionne mais se fige 4 secondes à l'import, et chaque enregistrement prend environ 5 secondes. Mesuré en version de développement.
- Étirer un groupe selon un seul axe déforme de façon approchée les formes déjà tournées : un réglage ne peut pas décrire une forme penchée. Déplacer, tourner et agrandir de la même façon partout sont exacts.
- En version de développement, React crée la scène deux fois. `createViewport` ne garde que la dernière demandée : sinon l'app perdait la bonne scène, et les points du squelette et les boutons de vue ne faisaient plus rien.
- `layer` se pose seulement sur l'avant d'une forme (vers `+z`).
- Une forme qui se plie doit mettre à jour sa boîte (`bounds3D`) à chaque changement, sinon les clics passent à travers.
- Les classes internes d'Ant Design changent d'une version à l'autre : `ant-tabs-content-holder` est devenue `ant-tabs-body-holder`, et les panneaux ne défilaient plus sans aucune erreur.
- Un `useEffect` ne doit rien renvoyer d'autre qu'une fonction : `scrollIntoView` renvoie maintenant une valeur, et React vide alors la fenêtre.
- Les boîtes de fichiers sont celles de Windows, mais un autre gestionnaire de fichiers peut les remplacer et ne pas bloquer l'app. `withDialog`, dans `src/commands.tsx`, empêche d'en ouvrir plusieurs.
- La barre de titre maison ne propose pas le menu de disposition de Windows 11 au survol du bouton « Agrandir ».
- Après une modification de `src/commands.tsx`, recharger la page : le rechargement à chaud casse les boutons.
- Le port 43110 est écrit à deux endroits : `src-tauri/src/mcp.rs` et `.mcp.json`.

## Reprendre sur un autre PC

1. Installer Node 24, pnpm, Rust et les outils de compilation C++ de Visual Studio 2022. Windows 11 fournit déjà WebView2.
2. Récupérer le dépôt : `git clone https://github.com/Alios5/3DO-Box.git`.
3. Lancer `pnpm install`, `pnpm test`, puis `pnpm tauri dev`. La première compilation prend quelques minutes.
4. Pour garder les projets, copier aussi `Documents/3DO-Box`.
5. App ouverte, démarrer Claude Code dans le dossier du projet et accepter le serveur `3do-box`. Demander par exemple : « Lis PLAN.md et commence la phase 3 ».
