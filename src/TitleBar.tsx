import { getCurrentWindow } from '@tauri-apps/api/window';
import { Dropdown, Tag, Tooltip, type MenuProps } from 'antd';
import { useEffect, useState } from 'react';
import { useCommands } from './commands.tsx';
import { Icon, type IconName } from './icons.tsx';
import { styleOf } from './look.ts';
import { projects, type Project } from './project.ts';
import { settings, ui, type Settings } from './settings.ts';
import { useStore } from './store.ts';
import { ACCENTS } from './theme.ts';

type Items = NonNullable<MenuProps['items']>;

const SAVE_LABELS: Record<Project['save'], string> = {
  saved: 'Enregistré', dirty: 'Modifié', saving: 'Enregistrement…', failed: 'Non enregistré',
};
const THEMES: Record<Settings['theme'], string> = { system: 'Comme Windows', light: 'Clair', dark: 'Sombre' };

function useMaximized() {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    const win = getCurrentWindow();
    const read = () => void win.isMaximized().then(setMaximized, () => {});
    read();
    const stop = win.onResized(read);
    return () => void stop.then((off) => off(), () => {});
  }, []);
  return maximized;
}

function BarButton({ icon, label, onClick, disabled, active, className = '' }: {
  icon: IconName; label: string; onClick: () => void; disabled?: boolean; active?: boolean; className?: string;
}) {
  return (
    <Tooltip title={label} mouseEnterDelay={0.6}>
      <button type="button" className={`bar-button ${className}`} aria-label={label} aria-pressed={active} disabled={disabled} onClick={onClick}>
        <Icon name={icon} />
      </button>
    </Tooltip>
  );
}

export function TitleBar() {
  const c = useCommands();
  const { project, list } = useStore(projects);
  const prefs = useStore(settings);
  const { activity, url, serverProblem, selected, spin } = useStore(ui);
  const [pinned, setPinned] = useState(false);
  const maximized = useMaximized();
  const win = getCurrentWindow();

  const item = (label: string, onClick: () => void, keys = '', disabled = false) =>
    ({ key: label, label, disabled, onClick: () => onClick(), extra: keys || undefined });
  const check = (label: string, on: boolean, onClick: () => void, keys = '') =>
    ({ ...item(label, onClick, keys), icon: <span className="check">{on && '✓'}</span> });
  const line = { type: 'divider' as const };
  const none = !project;

  const recents = (list ?? []).filter((p) => p.opened && !p.missing && p.path !== project?.path).slice(0, 8);
  const menus: Record<string, Items> = {
    Fichier: [
      item('Nouveau projet…', c.create, 'Ctrl N'),
      item('Ouvrir…', c.open, 'Ctrl O'),
      {
        key: 'recents', label: 'Projets récents', disabled: !recents.length,
        children: recents.map((p) => ({ key: p.path, label: p.name, title: p.path, onClick: () => c.openPath(p.path) })),
      },
      item('Importer un modèle 3D (GLB)…', () => c.importModel()),
      line,
      item('Enregistrer', c.save, 'Ctrl S', none),
      item('Enregistrer sous…', c.saveAs, 'Ctrl Maj S', none),
      item('Renommer…', () => project && c.rename(project), '', none),
      item('Afficher dans le dossier', () => project && c.reveal(project.path), '', none),
      item('Exporter le personnage (GLB)…', c.exportModel, '', !project?.parts.length),
      item('Exporter une image…', c.exportImage, '', !project?.parts.length),
      line,
      item('Tous les projets', c.home, '', none),
      item('Quitter', () => void win.close(), 'Alt F4'),
    ],
    Édition: [
      item('Annuler', c.undo, 'Ctrl Z', !project?.undo),
      item('Rétablir', c.redo, 'Ctrl Y', !project?.redo),
      line,
      item('Masquer ou afficher le calque', c.toggleHidden, 'H', !selected.length),
      item('Isoler le calque', c.isolateSelected, 'I', !selected.length),
      item('Supprimer le calque', c.remove, 'Suppr', !selected.length),
      item('Remettre le calque à zéro', c.resetSelected, '', !selected.length),
      line,
      item('Effacer tous les réglages manuels', c.resetAll, '', !Object.keys(project?.layers ?? {}).length),
    ],
    Affichage: [
      item('Face', () => c.look('front'), '1', none),
      item('Profil', () => c.look('side'), '2', none),
      item('Dos', () => c.look('back'), '3', none),
      item('Dessus', () => c.look('top'), '4', none),
      item('Trois quarts', () => c.look('angle'), '5', none),
      item('Cadrer la sélection', c.frame, 'F', none),
      line,
      check('Grille', prefs.grid, () => c.toggle('grid'), 'G'),
      { ...check('Rendu réaliste', Boolean(project) && styleOf(project!.look, Boolean(project!.model)) === 'real', c.toggleStyle, 'R'), disabled: none },
      check('Perspective', prefs.projection === 'perspective', c.toggleProjection, 'P'),
      check('Rotation automatique', spin, c.toggleSpin),
      line,
      {
        key: 'theme', label: 'Thème',
        children: (Object.keys(THEMES) as Settings['theme'][]).map((t) => check(THEMES[t], prefs.theme === t, () => c.set({ theme: t }))),
      },
      {
        key: 'accent', label: 'Couleur',
        children: Object.entries(ACCENTS).map(([color, name]) => ({
          key: color, onClick: () => c.set({ accent: color }),
          icon: <span className="check">{prefs.accent === color && '✓'}</span>,
          label: <><i className="swatch" style={{ background: color }} /> {name}</>,
        })),
      },
      item('Plein écran', c.fullscreen, 'F11'),
    ],
    Claude: [
      item('Séparer la tenue du corps…', () => c.ask('split'), '', !project?.model?.parts.length),
      item('Vérifier et corriger les raccords…', () => c.ask('joints'), '', !project?.parts.length),
      line,
      item('Contrôler le personnage', c.check, '', !project?.parts.length),
    ],
    Aide: [
      item('Raccourcis clavier', c.shortcuts),
      item('Copier la commande pour Claude Code', c.copyCommand, '', !url),
    ],
  };

  const dark = document.documentElement.style.colorScheme === 'dark';
  const status = serverProblem ? <Tag color="red">Claude ne peut pas se connecter</Tag>
    : activity ? <Tag color="green">Claude {activity}</Tag>
    : <Tag>En attente de Claude</Tag>;

  return (
    <header className="titlebar" data-tauri-drag-region>
      <button type="button" className="brand" onClick={c.home} disabled={none} title={none ? undefined : 'Tous les projets'}>
        <Icon name="home" /> 3DO-Box
      </button>
      <nav aria-label="Menus">
        {Object.entries(menus).map(([name, items]) => (
          <Dropdown key={name} menu={{ items, className: 'menu' }} trigger={['click']} placement="bottomLeft">
            <button type="button" className="menu-button">{name}</button>
          </Dropdown>
        ))}
      </nav>
      <div className="document" data-tauri-drag-region>
        {project && (
          <>
            <button type="button" className="document-name" title={`${project.path}\nCliquer pour renommer`} onClick={() => c.rename(project)}>
              {project.name}
            </button>
            <span className={`save ${project.save}`} role="status">{SAVE_LABELS[project.save]}</span>
          </>
        )}
      </div>
      <Tooltip title={serverProblem || (url && `Serveur MCP : ${url}. Cliquer pour copier la commande.`)}>
        <button type="button" className="claude" role="status" onClick={c.copyCommand} disabled={!url}>{status}</button>
      </Tooltip>
      {project && (
        <>
          <BarButton icon="undo" label="Annuler (Ctrl Z)" onClick={c.undo} disabled={!project.undo} />
          <BarButton icon="redo" label="Rétablir (Ctrl Y)" onClick={c.redo} disabled={!project.redo} />
        </>
      )}
      <BarButton icon={dark ? 'sun' : 'moon'} label={dark ? 'Passer au thème clair' : 'Passer au thème sombre'} onClick={() => c.set({ theme: dark ? 'light' : 'dark' })} />
      <BarButton
        icon="pin" label="Garder la fenêtre au premier plan" active={pinned}
        onClick={() => c.attempt(async () => {
          await win.setAlwaysOnTop(!pinned);
          setPinned(!pinned);
        })}
      />
      <div className="window-buttons">
        <button type="button" aria-label="Réduire" onClick={() => void win.minimize()}><Icon name="minimize" /></button>
        <button type="button" aria-label={maximized ? 'Restaurer' : 'Agrandir'} onClick={() => void win.toggleMaximize()}>
          <Icon name={maximized ? 'restore' : 'maximize'} />
        </button>
        <button type="button" className="quit" aria-label="Fermer" onClick={() => void win.close()}><Icon name="close" /></button>
      </div>
    </header>
  );
}
