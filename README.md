# 3DO-Box

**Un atelier 3D de bureau que Claude pilote par MCP.** Donne-lui les dessins d'un personnage, ou un modèle généré par une IA comme Tripo ou Meshy : il le construit ou le découpe proprement, lui pose un squelette, l'anime, et tu l'exportes en GLB pour ton jeu.

![L'atelier de 3DO-Box, avec un personnage découpé en 138 calques](docs/images/atelier.jpg)

| Repos | Marche | Course |
|:---:|:---:|:---:|
| ![Repos](docs/images/repos.png) | ![Marche](docs/images/marche.png) | ![Course](docs/images/course.png) |
| **Saut** | **Chute** | **Atterrissage** |
| ![Saut](docs/images/saut.png) | ![Chute](docs/images/chute.png) | ![Atterrissage](docs/images/atterrissage.png) |

Ces six animations ont été écrites par Claude, par le MCP, sur un modèle importé. Les mèches et les cordons balancent tout seuls.

## Deux façons de commencer

### 1. Partir d'un modèle généré par une IA

1. Génère ton personnage avec **Tripo**, **Meshy** ou un autre générateur, puis télécharge-le en **GLB**, sans compression Draco. Choisis de préférence une pose debout, bras écartés.
2. Dépose le fichier dans 3DO-Box. S'il ne regarde pas vers l'avant, clique sur « Quart de tour ».
3. Demande à Claude : « Découpe ce personnage, mets-le en couleur d'après les images, puis fais-le marcher et courir. »

![À gauche le modèle brut, blanc et d'un seul bloc ; à droite le même, découpé et mis en couleur](docs/images/avant-apres.png)

À gauche, le fichier reçu : une seule surface blanche, sans yeux. À droite, le même modèle séparé en parties fermées, avec un corps sous les vêtements, des couleurs, des yeux et des sourcils.

> Essayé avec des modèles de Tripo. Les fichiers de Meshy passent par le même import GLB, mais n'ont pas encore été essayés.

### 2. Partir de dessins

Ajoute le personnage de face, de profil et de dos. Claude mesure les images, écrit le personnage **entièrement en code**, compare son contour aux dessins et corrige jusqu'à ce que ça corresponde.

![Un personnage construit en code, de face, de trois quarts et de dos](docs/images/en-code.png)

![Un personnage en style Dessin](docs/images/dessin.png)

Dans l'image des écarts, le gris correspond au dessin. Le rouge et le bleu montrent ce qui diffère.

![Écart entre le modèle et le dessin, de face et de profil](docs/images/comparaison.png)

## Tout ce qu'on peut faire

**Découper un modèle importé**
- Séparer les cheveux, le visage, les vêtements, les mains et les chaussures, même quand tout est d'un seul bloc
- Couper au cou, aux poignets ou ailleurs, et fermer chaque coupe
- Donner une épaisseur aux vêtements et construire le corps qui manque dessous
- Mettre en couleur, ajouter des yeux, des sourcils, une bouche
- Effacer des yeux en relief ou une bouche peinte, pour les remplacer par un visage qui bouge

**Construire en code**
- Corps, mèches de cheveux, vêtements avec des plis, détails du visage
- Score de ressemblance avec chaque dessin

**Retoucher à la main**
- Déplacer, tourner, agrandir, recolorer, masquer ou supprimer chaque calque, avec symétrie et annulation
- Ranger un calque dans un autre par glisser-déposer, ou en bouger plusieurs d'un bloc
- Claude voit ces retouches et les garde quand il modifie le personnage

**Choisir le rendu**
- Style réaliste ou dessin, avec contour
- Mat, satiné, brillant, vernis, métal ou velours, pour tout le personnage ou une seule forme
- Lumière et ombres réglables

![Réglage des matières et de la lumière](docs/images/matieres.jpg)

**Poser un squelette**
- Squelette automatique, dans l'esprit de Mixamo : l'app propose les articulations, tu corriges celles qui sont mal placées
- Mains d'un bloc, pouce et doigts, ou tous les doigts
- Squelette à refaire à tout moment, en gardant les poses et les animations
- Bras et jambes qui se plient quand on tire la main ou le pied

![Un personnage qui salue, avec ses os visibles](docs/images/squelette.jpg)

**Animer**
- Marche, course, saut, chute, repos, ou le mouvement que tu décris à Claude
- Cheveux et tissus qui balancent grâce à des ressorts
- Visage qui vit : clignements, regard, sourcils, sourire, et une bouche qui parle, même en marchant
- Bouche synchronisée avec une voix : un fichier son, ou une phrase dite par Windows
- Lecture dans l'app, avec pause et vitesse

**Exporter**
- Un fichier GLB avec les formes, les matières, le squelette, les expressions du visage et toutes les animations
- Une image PNG de la scène

## Installer

L'app est développée et essayée sous **Windows 11**. Il n'y a pas encore d'installateur à télécharger : elle se lance depuis le code.

Il faut [Node.js 24](https://nodejs.org), [pnpm](https://pnpm.io), [Rust](https://rustup.rs) et les outils de compilation C++ de Visual Studio 2022.

```powershell
git clone https://github.com/Alios5/3DO-Box.git
cd 3DO-Box
pnpm install
pnpm tauri dev
```

La première compilation prend quelques minutes. Pour créer l'app installable : `pnpm tauri build`. Pour lancer les tests : `pnpm test`.

## Connecter Claude

L'app ne contient pas d'IA : c'est Claude, par exemple dans Claude Code, qui s'y connecte. Elle doit être ouverte. Dans ce dossier, Claude Code lit [.mcp.json](.mcp.json) et propose le serveur `3do-box`. Ailleurs :

```powershell
claude mcp add --transport http 3do-box http://127.0.0.1:43110/mcp
```

Le serveur n'écoute que sur ton ordinateur. Les scripts des personnages tournent isolés, sans accès au réseau ni à tes fichiers.

| Outil MCP | Rôle |
|---|---|
| `list_projects`, `open_project`, `create_project` | Trouver, ouvrir ou créer un personnage |
| `get_references`, `measure` | Voir les dessins et les mesurer |
| `read_code`, `write_code` | Lire et écrire le personnage : formes, découpe, squelette, animations |
| `compare`, `render` | Vérifier le résultat, sous tous les angles et dans chaque pose |
| `set_look`, `set_pose` | Changer le rendu, montrer une pose ou jouer une animation |
| `export` | Écrire le fichier GLB |

### Exemples de demandes

- « Construis le personnage dans 3DO-Box d'après les images. »
- « Sépare les vêtements du corps et coupe les mains aux poignets. »
- « Ajoute-lui une course dynamique, comme dans un jeu d'aventure. »
- « Dans la course, tends plus la jambe avant. »

## Utiliser l'app

### Préparer les images

- Face, profil et dos à la même échelle, sur un fond uni ou transparent.
- Le profil regarde vers la droite (le bouton « Retourner » l'inverse).
- Bras écartés du corps, sans ombre au sol : elle serait mesurée comme une partie du personnage.

### Calques et rendu

Dans la liste des calques, glisse un calque sur un autre pour qu'il suive ses mouvements. Ctrl clic, ou Maj glisser dans la scène avec l'outil « Sélectionner », choisit plusieurs calques : les déplacer, les tourner ou les agrandir se fait alors d'un bloc.

L'onglet « Rendu » choisit entre le style **Réaliste**, qui garde la matière d'origine d'un modèle importé, et le style **Dessin**. La touche R passe de l'un à l'autre. Pour une seule forme, sélectionne-la et ouvre « Matière » dans l'onglet « Calque ».

### Squelette et poses

Dans l'onglet « Pose », clique sur « Créer un squelette ». L'app propose l'emplacement des articulations : fais glisser celles qui sont mal placées, de face puis de profil, et valide. Cela convient à un personnage debout, avec deux bras et deux jambes, de préférence les bras écartés du corps. Pour une queue de cheval, une cape ou un animal, demande à Claude.

« Refaire le squelette… », en haut du même onglet, permet de recommencer quand tu veux : les poses et les animations sont gardées.

« Os des mains » choisit comment les mains bougent. Ensuite, clique sur une main et tire « Fermer » pour serrer le poing, ou sur un doigt et tire « Plier ».

Un clic sur une partie du personnage ouvre une petite fenêtre pour la tourner. Avec l'outil « Déplacer », tire une main ou un pied : le membre se plie pour suivre.

La section « Voix » fait parler le personnage. « Ajouter un son… » prend un fichier WAV, MP3, OGG, M4A ou FLAC, qu'on peut aussi déposer dans la fenêtre. « Écrire une phrase… » la fait dire par une voix de Windows. La bouche suit le son, et la liste à côté choisit l'animation qui l'accompagne. « Plus jeune » rapproche n'importe quelle voix de celle d'un enfant, sans changer son rythme, et « Enregistrer le son… » donne le fichier à lancer dans le jeu avec l'animation. Avec un compte [ElevenLabs](https://elevenlabs.io), ses voix s'ajoutent à la liste et « Créer une voix… » en invente une d'après une description : l'app lit la clé dans la variable d'environnement `ELEVENLABS_API_KEY` ou, en développement, dans un fichier `.env` à la racine. Avec un abonnement Premium à [KidVoice](https://kid-voices-ai.com) et sa clé dans `KIDVOICE_API_KEY`, la liste propose aussi des voix d'enfants, avec leur âge et un exemple à écouter. Il faut un personnage dont la bouche bouge : sinon, demande à Claude « Donne-lui un visage qui parle ».

Quand Claude a donné des expressions au personnage, la section « Visage » du même onglet les règle une par une, de 0 à 100 %.

### Exporter vers un jeu

Menu Fichier, « Exporter le personnage (GLB)… ». Le format GLB est lu par Blender, Unity (avec une extension comme glTFast) et Godot. Le personnage mesure 1 mètre et bouge sur place : c'est le jeu qui l'avance ou le fait monter. La distance d'un cycle de marche ou de course, en mètres, est dans `extras.travel` de l'animation.

Les expressions du visage sont des « morph targets » (ou « shape keys »), avec leurs noms. Les animations les utilisent déjà, et un jeu peut aussi les piloter lui-même si son moteur le permet.

Le contour et les ombres du style Dessin ne passent pas dans le fichier.

### Projets

Chaque personnage est un fichier `.3dobox`, dans `Documents/3DO-Box` par défaut. Il s'enregistre tout seul et contient les images, le modèle importé, le script, les réglages manuels et les anciennes versions du script. Les raccourcis clavier sont dans le menu Aide.

## Limites connues

- La méthode convient aux personnages stylisés, beaucoup moins au réalisme.
- Le découpage n'est pas un bouton : c'est Claude qui l'écrit, et un modèle très lisse demande plus d'essais.
- Le score ne juge que le contour, pas le visage ni les couleurs.
- La parole suit une phrase écrite à l'avance : elle n'est pas calée sur un fichier son.
- L'export est contrôlé par des tests et par le vérificateur glTF de Khronos, mais pas encore essayé dans Blender.

Les choix, les détails et la suite du projet sont dans [PLAN.md](PLAN.md).

## Organisation du code

Tauri 2, React, Ant Design et PixiJS 3D (`@pixi/3d`).

| Fichier | Rôle |
|---|---|
| `src/Home.tsx`, `src/Editor.tsx`, `src/panels.tsx` | Page des projets, atelier et ses panneaux |
| `src/TitleBar.tsx`, `src/commands.tsx` | Barre de titre, commandes et raccourcis |
| `src/viewport.ts` | Scène 3D : grille, sélection, poignées, prises de vue |
| `src/project.ts`, `src/saved.ts` | Projet ouvert, annulation, enregistrement et format du fichier |
| `src/look.ts`, `src/real.ts`, `src/LookPanel.tsx` | Style, matières et lumière : valeurs, rendu réaliste et panneau |
| `src/autorig.ts`, `src/RigPoints.tsx` | Squelette automatique : recherche des articulations, os, et points à déplacer dans la scène |
| `src/fingers.ts` | Doigts : recherche sur la surface, os, et fermeture de la main |
| `src/rig.ts`, `src/PosePanel.tsx`, `src/BoneWindow.tsx` | Squelette : ce qui suit chaque os, poses, ressorts, panneau, et fenêtre de l'os choisi |
| `src/Section.tsx` | Sections repliables et bord à tirer des panneaux de côté |
| `src/gltf.ts`, `src/export.ts` | Export du personnage animé en GLB |
| `src/glb.ts`, `src/model.ts` | Lecture d'un modèle GLB et mise aux repères de l'app |
| `src/cut.ts` | Découpe d'un modèle importé : morceaux, coupes, fermeture, épaisseur |
| `src/adjust.ts` | Réglages manuels posés sur le script |
| `src/silhouette.ts` | Détoure et mesure les images |
| `src/shapes.ts` | Formes utilisables par un script de personnage |
| `src/mesh.ts` | Calcul des surfaces : épaisseur, courbes, projection |
| `src/sandbox.worker.ts` | Exécute le script sans accès au réseau ni aux fichiers |
| `src/compare.ts` | Compare le modèle aux images |
| `src/tools.json`, `src/tools.ts` | Outils MCP : description et exécution |
| `src-tauri/src/project.rs` | Fichiers de projet, récents, corbeille et boîtes de dialogue |
| `src-tauri/src/mcp.rs` | Serveur MCP local, qui transmet les appels à l'interface |

## Licence

[MIT](LICENSE) : tu peux utiliser, modifier et redistribuer ce code, même dans un projet commercial. Les personnages montrés dans les captures ne sont pas fournis avec le code.
