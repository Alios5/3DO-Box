import { Alert, Button, Dropdown, Empty, Input, Segmented, Spin, type MenuProps } from 'antd';
import { useEffect, useState } from 'react';
import { useCommands } from './commands.tsx';
import { Icon } from './icons.tsx';
import { listProjects, messageOf, projects, type Entry } from './project.ts';
import { settings } from './settings.ts';
import { useStore } from './store.ts';

const relative = new Intl.RelativeTimeFormat('fr', { numeric: 'auto' });
const calendar = new Intl.DateTimeFormat('fr', { dateStyle: 'medium' });

function ago(time: number) {
  const minutes = Math.round((Date.now() - time) / 60_000);
  if (minutes < 1) return 'à l’instant';
  if (minutes < 60) return relative.format(-minutes, 'minute');
  if (minutes < 24 * 60) return relative.format(-Math.round(minutes / 60), 'hour');
  if (minutes < 7 * 24 * 60) return relative.format(-Math.round(minutes / (24 * 60)), 'day');
  return `le ${calendar.format(time)}`;
}
const count = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`;

function Card({ entry }: { entry: Entry }) {
  const c = useCommands();
  const { path, name, missing } = entry;
  const actions: MenuProps['items'] = [
    { key: 'open', label: 'Ouvrir', disabled: missing, onClick: () => c.openPath(path) },
    { key: 'rename', label: 'Renommer…', disabled: missing, onClick: () => c.rename(entry) },
    { key: 'copy', label: 'Dupliquer', disabled: missing, onClick: () => c.duplicate(path) },
    { key: 'show', label: 'Afficher dans le dossier', disabled: missing, onClick: () => c.reveal(path) },
    { type: 'divider' },
    ...(entry.outside || missing ? [{ key: 'forget', label: 'Retirer de la liste', onClick: () => c.forget(path) }] : []),
    { key: 'trash', label: 'Mettre à la corbeille…', danger: true, disabled: missing, onClick: () => c.trash(entry) },
  ];
  return (
    <Dropdown menu={{ items: actions }} trigger={['contextMenu']}>
      <article className={`card ${missing ? 'missing' : ''}`}>
        <button type="button" className="card-open" disabled={missing} onClick={() => c.openPath(path)} aria-label={`Ouvrir ${name}`}>
          <span className="thumbnail">
            {entry.thumbnail ? <img src={entry.thumbnail} alt="" /> : <span>{missing ? 'Fichier introuvable' : typeof entry.shapes === 'number' ? 'Pas encore de modèle' : 'Aperçu à la première ouverture'}</span>}
          </span>
        </button>
        <div className="card-text">
          <h3 title={name}>{name}</h3>
          <p>
            {missing ? 'Le fichier a été déplacé ou son disque est débranché.' : [
              entry.modified ? `Modifié ${ago(entry.modified)}` : '',
              typeof entry.shapes === 'number' ? count(entry.shapes, 'calque') : '',
              count(entry.images ?? 0, 'image'),
            ].filter(Boolean).join(' · ')}
          </p>
          <p className="path" title={path}>{entry.folder}</p>
        </div>
        <Dropdown menu={{ items: actions }} trigger={['click']} placement="bottomRight">
          <Button className="card-more" size="small" type="text" aria-label={`Actions pour ${name}`} icon={<Icon name="more" />} />
        </Dropdown>
      </article>
    </Dropdown>
  );
}

export function Home() {
  const c = useCommands();
  const { list } = useStore(projects);
  const { sort } = useStore(settings);
  const [query, setQuery] = useState('');
  const [problem, setProblem] = useState('');

  useEffect(() => {
    const read = () => void listProjects().then(() => setProblem(''), (e) => setProblem(messageOf(e)));
    read();
    // Files may have been added, moved or deleted while the window was in the background.
    window.addEventListener('focus', read);
    return () => window.removeEventListener('focus', read);
  }, []);

  const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const shown = (list ?? []).filter((p) => plain(p.name).includes(plain(query.trim())));
  if (sort === 'name') shown.sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true }));

  return (
    <main className="home">
      <div className="home-inner">
        <header>
          <h1>Projets</h1>
          <Button icon={<Icon name="folder" />} onClick={c.open}>Ouvrir un fichier…</Button>
          <Button onClick={() => c.importModel()}>Importer un modèle 3D…</Button>
          <Button type="primary" icon={<Icon name="plus" />} onClick={c.create}>Nouveau projet</Button>
        </header>
        {problem && <Alert type="error" showIcon title={problem} />}
        {Boolean(list?.length) && (
          <div className="filters">
            <Input allowClear prefix={<Icon name="search" />} placeholder="Chercher un projet" aria-label="Chercher un projet" value={query} onChange={(e) => setQuery(e.target.value)} />
            <Segmented value={sort} onChange={(value) => c.set({ sort: value })} options={[{ label: 'Récents', value: 'recent' as const }, { label: 'Par nom', value: 'name' as const }]} />
          </div>
        )}
        {!list && !problem && <Spin />}
        {list && !shown.length && (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={list.length ? `Aucun projet ne s’appelle « ${query} ».` : 'Aucun projet pour l’instant. Chaque personnage que tu crées apparaîtra ici.'}
          />
        )}
        <div className="cards">{shown.map((entry) => <Card key={entry.path} entry={entry} />)}</div>
      </div>
    </main>
  );
}
