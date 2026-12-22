import { Alert, App as AntApp, Button, Tag, Typography, Upload } from 'antd';
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { flipProfile, getProject, importReference, loadProject, subscribe, VIEW_LABELS, warnings } from './project.ts';
import { VIEWS, type ViewName } from './silhouette.ts';
import { serveTools } from './tools.ts';
import { createViewport, getViewport } from './viewport.ts';

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function App() {
  const project = useSyncExternalStore(subscribe, getProject);
  const { message } = AntApp.useApp();
  const host = useRef<HTMLDivElement>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [url, setUrl] = useState('');
  const [activity, setActivity] = useState('');

  useEffect(() => {
    const report = (e: unknown) => setProblems((all) => [...all, messageOf(e)]);
    const viewport = createViewport(host.current!);
    viewport.then((v) => v.setParts(getProject().parts)).catch(report);
    const tools = serveTools(setActivity);
    tools.catch(report);
    loadProject().then((found) => setProblems((all) => [...all, ...found]), report);
    invoke<string>('mcp_url').then(setUrl, report);
    return () => {
      viewport.then((v) => v.destroy(), () => {});
      tools.then((stop) => stop(), () => {});
    };
  }, []);

  useEffect(() => getViewport()?.setParts(project.parts), [project.parts]);

  const attempt = (job: Promise<void>) => job.catch((e) => message.error(messageOf(e)));
  const upload = (view: ViewName) => (file: File) => {
    void attempt(importReference(view, file));
    return false;
  };

  return (
    <>
      <header className="bar">
        <h1>3DO-Box</h1>
        {url && (
          <Typography.Text type="secondary" copyable={{ text: `claude mcp add --transport http 3do-box ${url}`, tooltips: ['Copier la commande pour Claude Code', 'Copié'] }}>
            {url}
          </Typography.Text>
        )}
        <span className="status" role="status">
          {activity ? <Tag color="green">Claude {activity}</Tag> : <Tag>En attente de Claude</Tag>}
        </span>
      </header>

      <aside className="panel" aria-label="Images de référence">
        <h2>Images de référence</h2>
        {VIEWS.map((view) => {
          const ref = project.references[view];
          return (
            <section key={view}>
              <div className="view-head">
                <h3>{VIEW_LABELS[view]}</h3>
                {view === 'side' && ref && (
                  <Button size="small" onClick={() => attempt(flipProfile())}>Retourner</Button>
                )}
              </div>
              <Upload.Dragger accept="image/*" showUploadList={false} beforeUpload={upload(view)}>
                {ref ? (
                  <img src={ref.url} alt={`${VIEW_LABELS[view]} : cliquer pour remplacer`} />
                ) : (
                  <Typography.Text type="secondary">
                    Dépose ou choisis une image{view === 'side' && ', le personnage regardant vers la droite'}
                  </Typography.Text>
                )}
              </Upload.Dragger>
            </section>
          );
        })}
      </aside>

      <main className="stage">
        <div className="canvas" ref={host} />
        {!project.parts.length && (
          <div className="hint">
            <Typography.Title level={4}>Aucun modèle pour l’instant</Typography.Title>
            <Typography.Text type="secondary">
              Importe tes vues, puis demande à Claude : « Construis le personnage dans 3DO-Box ».
            </Typography.Text>
          </div>
        )}
      </main>

      <aside className="panel" aria-label="Écart avec les images">
        <h2>Écart avec les images</h2>
        {[...problems, ...warnings(project)].map((text) => (
          <Alert key={text} type="warning" showIcon title={text} />
        ))}
        {VIEWS.map((view) => {
          const match = project.matches[view];
          return match && (
            <section key={view}>
              <div className="view-head">
                <h3>{VIEW_LABELS[view]}</h3>
                <strong>{(match.score * 100).toFixed(1).replace('.', ',')} %</strong>
              </div>
              <img src={match.url} alt={`Superposition du modèle et de l’image, vue ${VIEW_LABELS[view].toLowerCase()}`} />
            </section>
          );
        })}
        {Object.keys(project.matches).length ? (
          <div className="legend">
            <span><i style={{ background: '#a6acb4' }} />Identique</span>
            <span><i style={{ background: '#e04a4a' }} />Manque au modèle</span>
            <span><i style={{ background: '#3a88e8' }} />Dépasse de l’image</span>
          </div>
        ) : (
          <Typography.Text type="secondary">La comparaison apparaîtra dès qu’il y aura une image et un modèle.</Typography.Text>
        )}
      </aside>
    </>
  );
}
