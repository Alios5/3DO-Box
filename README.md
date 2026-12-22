# 3DO-Box

Une app de bureau où Claude construit un personnage 3D en code à partir de ses vues de face, de profil et de dos.

Le but, les choix et la suite du projet sont dans [PLAN.md](PLAN.md).

## Démarrer

```powershell
pnpm install
pnpm tauri dev
```

Pour créer l'app installable : `pnpm tauri build`. Pour lancer les tests : `pnpm test`.

## Connecter Claude

L'app doit être ouverte. Dans ce dossier, Claude Code lit [.mcp.json](.mcp.json) et propose le serveur `3do-box`. Ailleurs :

```powershell
claude mcp add --transport http 3do-box http://127.0.0.1:43110/mcp
```

## Préparer les images

- Face, profil et dos à la même échelle, sur un fond uni ou transparent.
- Le profil regarde vers la droite (le bouton « Retourner » l'inverse).
- Bras écartés du corps, sans ombre au sol : elle serait mesurée comme une partie du personnage.

Le personnage est enregistré dans `Documents/3DO-Box`. Chaque version remplacée est gardée dans `history`.

## Organisation

| Fichier | Rôle |
|---|---|
| `src/silhouette.ts` | Détoure et mesure les images |
| `src/shapes.ts` | Formes utilisables par un script de personnage |
| `src/mesh.ts` | Calcul des surfaces : épaisseur, courbes, projection |
| `src/sandbox.worker.ts` | Exécute le script sans accès au réseau ni aux fichiers |
| `src/compare.ts` | Compare le modèle aux images |
| `src/tools.json`, `src/tools.ts` | Outils MCP : description et exécution |
| `src-tauri/src/mcp.rs` | Serveur MCP local, qui transmet les appels à l'interface |
