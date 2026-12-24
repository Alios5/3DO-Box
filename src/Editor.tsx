import { Alert, Button, Popover, Segmented, Slider, Tabs, Tooltip, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { BoneWindow } from './BoneWindow.tsx';
import { CheckDialog } from './CheckDialog.tsx';
import { useCommands } from './commands.tsx';
import { Icon, type IconName } from './icons.tsx';
import { LookPanel } from './LookPanel.tsx';
import { PosePanel } from './PosePanel.tsx';
import { ImagesPanel, Inspector, LayersPanel, MatchPanel } from './panels.tsx';
import { choose, messageOf, setLayers, setPose, type Project } from './project.ts';
import { RequestDialog } from './RequestDialog.tsx';
import { RigPoints } from './RigPoints.tsx';
import { ScriptDialog } from './ScriptDialog.tsx';
import { Edge } from './Section.tsx';
import { settings, ui, type Settings, type Tool } from './settings.ts';
import { useStore } from './store.ts';
import { createViewport, getViewport, type Look, type Scene } from './viewport.ts';

/** Between a click on the character and the window it opens, so that the handles stay free. */
const BESIDE = 130;
const TOOLS: [Tool, IconName, string][] = [
  ['select', 'select', 'Sélectionner (V)'], ['translate', 'translate', 'Déplacer (D)'], ['rotate', 'rotate', 'Tourner (T)'], ['scale', 'scale', 'Échelle (E)'],
];
const VIEW_BUTTONS: [Look, string, string][] = [
  ['front', 'Face', '1'], ['side', 'Profil', '2'], ['back', 'Dos', '3'], ['top', 'Dessus', '4'], ['angle', '3/4', '5'],
];

function ToolButton({ icon, label, active, onClick, disabled }: { icon: IconName; label: string; active?: boolean; onClick: () => void; disabled?: boolean }) {
  return (
    <Tooltip title={label} mouseEnterDelay={0.5}>
      <button type="button" className="tool" aria-label={label} aria-pressed={active} disabled={disabled} onClick={onClick}><Icon name={icon} size={18} /></button>
    </Tooltip>
  );
}

function SceneOptions() {
  const c = useCommands();
  const s = useStore(settings);
  const row = (label: string, field: React.ReactNode) => <div className="field"><span>{label}</span>{field}</div>;
  return (
    <div className="scene-options">
      {row('Vue', <Segmented size="small" value={s.shading} onChange={(shading) => c.set({ shading })}
        options={[{ label: 'Finale', value: 'final' }, { label: 'Argile', value: 'clay' }, { label: 'Fil de fer', value: 'wire' }] satisfies { label: string; value: Settings['shading'] }[]} />)}
      {row('Images dans la scène', <Segmented size="small" value={s.images} onChange={(images) => c.set({ images })}
        options={[{ label: 'Non', value: 'off' }, { label: 'Derrière', value: 'behind' }, { label: 'Devant', value: 'front' }] satisfies { label: string; value: Settings['images'] }[]} />)}
      {row('Opacité des images', <Slider min={0.1} max={1} step={0.05} value={s.opacity} disabled={s.images === 'off'} onChange={(opacity) => c.set({ opacity })}
        tooltip={{ formatter: (v) => `${Math.round((v ?? 0) * 100)} %` }} />)}
      {row('Axes des poignées', <Segmented size="small" value={s.space} onChange={(space) => c.set({ space })}
        options={[{ label: 'De la scène', value: 'world' }, { label: 'Du calque', value: 'local' }] satisfies { label: string; value: Settings['space'] }[]} />)}
    </div>
  );
}

export function Editor({ project, dark }: { project: Project; dark: boolean }) {
  const c = useCommands();
  const prefs = useStore(settings);
  const { tool, selected, isolated, frame, spin, draft, mode, bone, draftPose, placing, playing, speaking, paused, speed, checked, asking } = useStore(ui);
  const host = useRef<HTMLDivElement>(null);
  const [problem, setProblem] = useState('');
  const [script, setScript] = useState(false);
  const [tab, setTab] = useState('layer');

  const { parts: shown, source, layers, look, references, rig, pose } = project;
  // The points are put in place on the character at rest.
  const posing = mode === 'pose' && rig.bones.length > 0 && !placing;
  const scene: Scene = {
    parts: source, rest: shown, rig, pose: draftPose ?? pose, posing, playing: (posing && playing && rig.animations[playing]) || null, voice: (posing && project.voices.find((v) => v.name === speaking)) || null, paused, speed, bone, layers, look, draft, imported: Boolean(project.model), references, selected, isolated, tool, spin, settings: prefs, dark, accent: prefs.accent,
  };
  const latest = useRef(scene);
  latest.current = scene;

  useEffect(() => {
    const viewport = createViewport(host.current!, {
      select: (id, adding) => ui.get().mode === 'pose' || choose(id, adding),
      frame: (area, inside = []) => ui.set({ frame: area, ...(inside.length && { selected: [...new Set([...ui.get().selected, ...inside])] }) }),
      arrange: setLayers,
      selectBone: (id, x, y) => ui.set({ bone: id, boneAt: id ? { x: x + BESIDE, y: y - 60 } : null }),
      pose: setPose,
    });
    viewport.then((v) => {
      v.update(latest.current);
      v.frame();
    }).catch((e) => setProblem(messageOf(e)));
    return () => void viewport.then((v) => v.destroy(), () => {});
  }, []);
  useEffect(() => getViewport()?.update(scene));

  return (
    <div className="editor" style={{ '--left': `${prefs.left}px`, '--right': `${prefs.right}px` } as React.CSSProperties}>
      <aside className="panel left" aria-label="Calques et images">
        <Tabs items={[
          { key: 'layers', label: 'Calques', children: <LayersPanel project={project} /> },
          { key: 'images', label: 'Images', children: <ImagesPanel project={project} /> },
        ]} />
      </aside>

      <main className="stage">
        <div className="canvas" ref={host} />
        {frame && <div className="selection-frame" style={{ left: frame.left, top: frame.top, width: frame.right - frame.left, height: frame.bottom - frame.top }} />}
        <div className="float top">
          <div className="group" role="toolbar" aria-label="Outils">
            {TOOLS.map(([value, icon, label]) => <ToolButton key={value} icon={icon} label={label} active={tool === value} disabled={posing && value === 'scale'} onClick={() => c.tool(value)} />)}
          </div>
          <div className="group" role="toolbar" aria-label="Aides">
            <ToolButton icon="magnet" label="Aimanter : 1 unité, 15°, 10 %" active={prefs.snap} onClick={() => c.toggle('snap')} />
            <ToolButton icon="symmetry" label="Symétrie : la copie en miroir suit" active={prefs.symmetry} disabled={mode === 'pose' && !placing} onClick={() => c.toggle('symmetry')} />
            <ToolButton icon="grid" label="Grille (G)" active={prefs.grid} onClick={() => c.toggle('grid')} />
            <ToolButton icon="spin" label="Rotation automatique" active={spin} onClick={c.toggleSpin} />
          </div>
          <div className="group">
            <Popover trigger="click" placement="bottom" content={<SceneOptions />}><Button type="text" size="small">Affichage</Button></Popover>
            <Button type="text" size="small" icon={<Icon name="code" />} onClick={() => setScript(true)}>Script</Button>
            <ToolButton icon="camera" label="Exporter une image" disabled={!shown.length} onClick={c.exportImage} />
          </div>
        </div>

        {isolated && (
          <div className="float notice">
            <div className="group">{isolated.length > 1 ? `${isolated.length} calques isolés` : `Calque isolé : ${isolated[0]}`} <Button size="small" type="link" onClick={() => ui.set({ isolated: null })}>Tout afficher</Button></div>
          </div>
        )}
        {problem && <div className="float notice"><Alert type="error" showIcon title={`La vue 3D n’a pas pu démarrer : ${problem}`} /></div>}
        {!source.length && (
          <div className="hint">
            <Typography.Title level={4}>Aucun modèle pour l’instant</Typography.Title>
            <Typography.Text type="secondary">
              Ajoute tes images dans l’onglet Images, puis demande à Claude : « Construis le personnage dans 3DO-Box ».
              <br />Tu peux aussi partir d’un modèle fait ailleurs, avec Tripo par exemple : dépose ici son fichier GLB.
            </Typography.Text>
            <div><Button onClick={() => c.importModel()}>Importer un modèle 3D…</Button></div>
          </div>
        )}

        {posing && <BoneWindow project={project} />}
        {placing && <RigPoints />}

        <div className="float bottom">
          <div className="group" role="toolbar" aria-label="Points de vue">
            {VIEW_BUTTONS.map(([look, label, key]) => (
              <Tooltip key={look} title={`${label} (${key})`} mouseEnterDelay={0.5}>
                <button type="button" className="tool text" onClick={() => c.look(look)}>{label}</button>
              </Tooltip>
            ))}
          </div>
          <div className="group" role="toolbar" aria-label="Caméra">
            <ToolButton icon="minus" label="Éloigner" onClick={() => c.zoom(0.8)} />
            <ToolButton icon="frame" label="Cadrer la sélection, ou tout (F)" onClick={c.frame} />
            <ToolButton icon="plus" label="Rapprocher" onClick={() => c.zoom(1.25)} />
            <Tooltip title="Avec ou sans perspective (P)" mouseEnterDelay={0.5}>
              <button type="button" className="tool text" aria-pressed={prefs.projection === 'perspective'} onClick={c.toggleProjection}>Perspective</button>
            </Tooltip>
          </div>
        </div>
      </main>

      <aside className="panel right" aria-label="Réglages et comparaison">
        <Tabs
          tabBarGutter={20}
          activeKey={mode === 'pose' ? 'pose' : tab}
          onChange={(key) => {
            if (key !== 'pose') setTab(key);
            if ((key === 'pose') !== (mode === 'pose')) c.posing(key === 'pose');
          }}
          items={[
          { key: 'layer', label: 'Calque', children: <Inspector project={project} /> },
          { key: 'look', label: 'Rendu', children: <LookPanel project={project} /> },
          { key: 'pose', label: 'Pose', children: <PosePanel project={project} /> },
          { key: 'match', label: 'Écart', children: <MatchPanel project={project} /> },
        ]} />
      </aside>
      <Edge side="left" label="Largeur du panneau de gauche" />
      <Edge side="right" label="Largeur du panneau de droite" />
      {script && <ScriptDialog project={project} onClose={() => setScript(false)} />}
      {asking ? <RequestDialog project={project} kind={asking} findings={checked ?? []} /> : checked && <CheckDialog findings={checked} />}
    </div>
  );
}
