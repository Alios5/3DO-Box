import { Alert, Button, ColorPicker, Dropdown, Empty, Input, InputNumber, Popconfirm, Select, Typography, Upload, type MenuProps } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { branchOf, parentsOf, type Adjustment } from './adjust.ts';
import { useCommands } from './commands.tsx';
import { Icon } from './icons.tsx';
import { MaterialSection } from './LookPanel.tsx';
import type { Vec3 } from './mesh.ts';
import { trianglesOf, type Model } from './model.ts';
import {
  adjustLayer, choose, dividesModel, flipProfile, importReference, nestLayers, removeLayers, removeReference, resetLayers, restoreRemoved, setHidden, VIEW_LABELS, warnings, type Project,
} from './project.ts';
import { Section } from './Section.tsx';
import { ui } from './settings.ts';
import type { Part } from './shapes.ts';
import { VIEWS, type ViewName } from './silhouette.ts';
import { useStore } from './store.ts';
import { getViewport } from './viewport.ts';

/** Marks what is dragged as layers, unlike a file. */
export const LAYER_DRAG = 'application/x-3dobox-layers';

interface RowProps {
  part: Part;
  change?: Adjustment;
  depth: number;
  /** Whether it can be taken out of a group. */
  grouped: boolean;
  /** Whether it is folded, or undefined when nothing follows it. */
  folded?: boolean;
  muted: boolean;
  /** Whether what is dragged would land here. */
  target: boolean;
  onFold(): void;
  onPick(e: React.MouseEvent): void;
  drag: React.HTMLAttributes<HTMLLIElement>;
}

function LayerRow({ part, change = {}, depth, grouped, folded, muted, target, onFold, onPick, drag }: RowProps) {
  const c = useCommands();
  const { selected } = useStore(ui);
  const row = useRef<HTMLLIElement>(null);
  const { id } = part;
  const active = selected.includes(id);
  const latest = selected[selected.length - 1] === id;
  useEffect(() => {
    if (latest) row.current?.scrollIntoView({ block: 'nearest' });
  }, [latest]);

  const hidden = Boolean(change.hidden);
  const changed = Boolean(change.move || change.turn || change.scale || change.color || change.material);
  // The menu of a chosen layer is for all of those that are chosen.
  const ids = active ? selected : [id];
  const actions: MenuProps['items'] = [
    { key: 'frame', label: 'Cadrer', onClick: () => getViewport()?.frame(ids) },
    { key: 'isolate', label: 'Isoler, ou tout afficher', onClick: () => c.isolate(ids) },
    { key: 'hide', label: hidden ? 'Afficher' : 'Masquer', onClick: () => setHidden(ids, !hidden) },
    { key: 'reset', label: 'Remettre à zéro', disabled: !changed && ids.length < 2, onClick: () => resetLayers(ids) },
    { key: 'out', label: 'Sortir du groupe', disabled: !grouped && ids.length < 2, onClick: () => nestLayers(ids, null) },
    { type: 'divider' },
    { key: 'remove', label: 'Supprimer', danger: true, onClick: () => removeLayers(ids) },
  ];
  return (
    <Dropdown menu={{ items: actions }} trigger={['contextMenu']}>
      <li ref={row} className={`layer ${active ? 'active' : ''} ${hidden || muted ? 'off' : ''} ${target ? 'target' : ''}`} style={{ paddingLeft: depth * 14 }} {...drag}>
        {folded === undefined ? <span className="layer-fold" /> : (
          <button type="button" className="layer-fold" aria-expanded={!folded} aria-label={`${folded ? 'Déplier' : 'Replier'} ${id}`} onClick={onFold}><Icon name="chevron" size={12} /></button>
        )}
        <button type="button" className="layer-name" aria-pressed={active} onClick={onPick} onDoubleClick={() => getViewport()?.frame([id])} title={changed ? `${id} (modifié à la main)` : id}>
          <i className="swatch" style={{ background: change.color ?? part.color }} />
          <span>{id}</span>
          {changed && <b aria-hidden>•</b>}
        </button>
        <button type="button" className="layer-eye" aria-label={`${hidden ? 'Afficher' : 'Masquer'} ${id}`} onClick={() => setHidden([id], !hidden)}>
          <Icon name={hidden ? 'eyeOff' : 'eye'} size={15} />
        </button>
      </li>
    </Dropdown>
  );
}

function ModelCard({ model, divided }: { model: Model; divided: boolean }) {
  const c = useCommands();
  const about = divided ? 'Séparé en parties par le script' : `${trianglesOf(model.parts).toLocaleString('fr')} triangles`;
  return (
    <Section id="model" title="Modèle importé">
      <h2 title={model.name}>{model.name}</h2>
      <Typography.Text type="secondary">
        {model.parts.length ? about : 'Ce modèle importé n’a pas pu être lu.'}
      </Typography.Text>
      <div className="actions">
        <Button size="small" disabled={!model.parts.length || divided} title={divided ? 'Impossible une fois le modèle séparé : les coupes ne seraient plus au bon endroit' : 'Tourner le modèle jusqu’à ce qu’il regarde vers l’avant'} onClick={c.turnModel}>Quart de tour</Button>
        <Button size="small" onClick={() => c.importModel()}>Remplacer…</Button>
        <Button size="small" disabled={!model.parts.length} title="Préparer la demande pour Claude" onClick={() => c.ask('split')}>Séparer la tenue…</Button>
        <Button size="small" danger onClick={c.removeModel}>Retirer</Button>
      </div>
    </Section>
  );
}

export function LayersPanel({ project }: { project: Project }) {
  const { model } = project;
  return (
    <>
      {model && <ModelCard model={model} divided={dividesModel(project.script)} />}
      <LayerList project={project} />
    </>
  );
}

function LayerList({ project: { source, layers } }: { project: Project }) {
  const { selected, mode } = useStore(ui);
  const [query, setQuery] = useState('');
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  /** The layers being dragged, and the one under the mouse: null for the place that takes them out of any. */
  const [dragged, setDragged] = useState<string[]>([]);
  const [over, setOver] = useState<string | null>();
  /** The same, known as soon as the drag starts, with what follows them: they can't go under themselves. */
  const held = useRef<{ ids: string[]; branch: Set<string> }>({ ids: [], branch: new Set() });
  /** Where a selection with Shift starts. */
  const anchor = useRef<string>(undefined);

  const parents = useMemo(() => parentsOf(source, layers), [source, layers]);
  const latest = selected[selected.length - 1];
  useEffect(() => {
    // A layer chosen in the scene shows in the list, even inside a folded one.
    const above = new Set<string>();
    for (let at = latest && parents.get(latest); at; at = parents.get(at)) above.add(at);
    setFolded((old) => ([...old].some((id) => above.has(id)) ? new Set([...old].filter((id) => !above.has(id))) : old));
  }, [latest]);
  if (!source.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chaque forme du modèle sera un calque ici." />;

  const kept = source.filter((p) => !layers[p.id]?.removed && !(p.on && layers[p.on]?.removed));
  const present = new Set(kept.map((p) => p.id));
  const under = new Map<string | undefined, Part[]>();
  for (const p of kept) {
    const parent = parents.get(p.id);
    const key = parent && present.has(parent) ? parent : undefined;
    under.set(key, [...(under.get(key) ?? []), p]);
  }
  // What follows a shape comes right below it.
  const search = query.trim().toLowerCase();
  const rows: { part: Part; depth: number }[] = [];
  const list = (parent: string | undefined, depth: number) => {
    for (const part of under.get(parent) ?? []) {
      rows.push({ part, depth });
      if (search || !folded.has(part.id)) list(part.id, depth + 1);
    }
  };
  list(undefined, 0);
  const shown = search ? rows.filter(({ part }) => part.id.toLowerCase().includes(search)) : rows;
  const ids = shown.map(({ part }) => part.id);
  const listed = search ? ids : [...present];
  const allHidden = listed.length > 0 && listed.every((id) => layers[id]?.hidden);
  const removed = Object.values(layers).filter((a) => a.removed).length;

  const pick = (id: string, e: React.MouseEvent) => {
    if (mode === 'pose') ui.set({ mode: 'model', tool: 'select', bone: null, playing: null, speaking: null });
    const from = e.shiftKey && anchor.current ? ids.indexOf(anchor.current) : -1;
    if (from >= 0) {
      const to = ids.indexOf(id);
      const range = ids.slice(Math.min(from, to), Math.max(from, to) + 1);
      return ui.set({ selected: [...new Set([...(e.ctrlKey ? selected : []), ...range.filter((r) => r !== id), id])] });
    }
    anchor.current = id;
    choose(!e.ctrlKey && selected.length === 1 && selected[0] === id ? null : id, e.ctrlKey);
  };

  const accepts = (id: string | null) => held.current.ids.length > 0 && (id === null || !held.current.branch.has(id));
  const endDrag = () => {
    held.current = { ids: [], branch: new Set() };
    setDragged([]);
    setOver(undefined);
  };
  /** Makes a place take what is dragged. */
  const landing = (id: string | null): React.HTMLAttributes<HTMLElement> => ({
    onDragOver: (e) => {
      if (!accepts(id)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (over !== id) setOver(id);
    },
    onDragLeave: (e) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((now) => (now === id ? undefined : now));
    },
    onDrop: (e) => {
      if (!accepts(id)) return;
      e.preventDefault();
      nestLayers(held.current.ids, id);
      if (id) setFolded((old) => new Set([...old].filter((f) => f !== id)));
      endDrag();
    },
  });
  const onDragStart = (part: Part) => (e: React.DragEvent) => {
    const moved = (selected.includes(part.id) ? selected : [part.id]).filter((id) => !source.find((p) => p.id === id)?.on);
    if (!moved.length) return e.preventDefault();
    e.dataTransfer.setData(LAYER_DRAG, '');
    e.dataTransfer.effectAllowed = 'move';
    held.current = { ids: moved, branch: branchOf(source, layers, moved) };
    // Changing the page while a drag starts would stop it.
    setTimeout(() => setDragged(held.current.ids));
  };

  return (
    <Section id="shapes" title={`Formes (${kept.length})`}>
      <div className="layer-tools">
        <Input size="small" allowClear prefix={<Icon name="search" size={14} />} placeholder={`Chercher dans ${kept.length} calque${kept.length > 1 ? 's' : ''}`} aria-label="Chercher un calque" value={query} onChange={(e) => setQuery(e.target.value)} />
        <Button size="small" type="text" disabled={!listed.length} aria-label={allHidden ? 'Afficher ces calques' : 'Masquer ces calques'} title={allHidden ? 'Afficher ces calques' : 'Masquer ces calques'} icon={<Icon name={allHidden ? 'eyeOff' : 'eye'} />} onClick={() => setHidden(listed, !allHidden)} />
        {dragged.some((id) => parents.has(id)) && <div className={`layer-out ${over === null ? 'target' : ''}`} {...landing(null)}>Dépose ici pour sortir du groupe</div>}
      </div>
      {!shown.length && <Typography.Text type="secondary">Aucun calque ne porte ce nom.</Typography.Text>}
      <ul className={shown.length > 100 ? 'layers many' : 'layers'}>
        {shown.map(({ part, depth }) => (
          <LayerRow
            key={part.id} part={part} change={layers[part.id]} depth={search ? 0 : depth} muted={Boolean(part.on && layers[part.on]?.hidden)} grouped={!part.on && parents.has(part.id)}
            folded={under.has(part.id) && !search ? folded.has(part.id) : undefined} target={over === part.id}
            onFold={() => setFolded((old) => (old.has(part.id) ? new Set([...old].filter((id) => id !== part.id)) : new Set([...old, part.id])))}
            onPick={(e) => pick(part.id, e)}
            drag={{ draggable: true, onDragStart: onDragStart(part), onDragEnd: endDrag, ...landing(part.id) }}
          />
        ))}
      </ul>
      {removed > 0 && (
        <div className="view-head">
          <Typography.Text type="secondary">{removed} supprimé{removed > 1 && 's'}</Typography.Text>
          <Button size="small" type="link" onClick={restoreRemoved}>Tout reprendre</Button>
        </div>
      )}
    </Section>
  );
}

/** A number that only changes the model once typed in full. */
function NumberField({ label, value, step, min, onCommit }: { label: string; value: number; step: number; min?: number; onCommit: (value: number) => void }) {
  const [draft, setDraft] = useState<number | null>(value);
  useEffect(() => setDraft(value), [value]);
  const commit = (next: number | null) => {
    if (next === null) setDraft(value);
    else if (next !== value) onCommit(next);
  };
  return (
    <InputNumber
      size="small" aria-label={label} title={label} value={draft} step={step} min={min} decimalSeparator=","
      formatter={(v, { userTyping, input }) => (userTyping ? input : v === undefined ? '' : String(Math.round(Number(v) * 100) / 100).replace('.', ','))}
      onChange={setDraft} onStep={(next) => commit(Number(next))} onBlur={() => commit(draft)} onPressEnter={() => commit(draft)}
    />
  );
}

const OUT = ' ';

/** Puts the chosen layers under another one, as dragging them in the list does. */
function ParentField({ project: { source, layers }, ids }: { project: Project; ids: string[] }) {
  const above = parentsOf(source, layers);
  const parents = [...new Set(ids.map((id) => above.get(id) ?? OUT))];
  const branch = branchOf(source, layers, ids);
  const options = source.filter((p) => !p.on && !branch.has(p.id) && !layers[p.id]?.removed).map((p) => ({ value: p.id, label: p.id }));
  return (
    <div className="field">
      <span>Rangé dans</span>
      <Select
        size="small" showSearch style={{ width: '100%' }} aria-label="Rangé dans" placeholder="Plusieurs" value={parents.length === 1 ? parents[0] : null}
        options={[{ value: OUT, label: 'Aucun groupe' }, ...options]} onChange={(id) => nestLayers(ids, id === OUT ? null : id)}
      />
    </div>
  );
}

/** What can be done with several layers at once. */
function GroupInspector({ project, ids }: { project: Project; ids: string[] }) {
  const { source, layers } = project;
  const c = useCommands();
  const { isolated } = useStore(ui);
  const hidden = ids.every((id) => layers[id]?.hidden);
  const loose = ids.filter((id) => !source.find((p) => p.id === id)?.on);
  return (
    <div className="stack">
      <h2>{ids.length} calques choisis</h2>
      <Typography.Text type="secondary">Déplacer, Tourner et Échelle agissent sur tous ensemble, autour de leur milieu.</Typography.Text>
      <div className="actions">
        <Button size="small" icon={<Icon name="translate" size={14} />} onClick={() => c.tool('translate')}>Déplacer</Button>
        <Button size="small" icon={<Icon name="rotate" size={14} />} onClick={() => c.tool('rotate')}>Tourner</Button>
        <Button size="small" icon={<Icon name="scale" size={14} />} onClick={() => c.tool('scale')}>Échelle</Button>
      </div>
      <div className="actions">
        <Button size="small" icon={<Icon name="frame" size={14} />} onClick={c.frame}>Cadrer</Button>
        <Button size="small" icon={<Icon name="isolate" size={14} />} onClick={c.isolateSelected}>{isolated ? 'Tout afficher' : 'Isoler'}</Button>
        <Button size="small" icon={<Icon name={hidden ? 'eyeOff' : 'eye'} size={14} />} onClick={c.toggleHidden}>{hidden ? 'Afficher' : 'Masquer'}</Button>
        <Button size="small" icon={<Icon name="reset" size={14} />} onClick={c.resetSelected}>Remettre à zéro</Button>
        <Button size="small" danger icon={<Icon name="trash" size={14} />} onClick={c.remove}>Supprimer</Button>
      </div>
      {loose.length > 0 && <ParentField project={project} ids={loose} />}
    </div>
  );
}

export function Inspector({ project }: { project: Project }) {
  const { source, layers } = project;
  const c = useCommands();
  const { selected, isolated } = useStore(ui);
  if (selected.length > 1) return <GroupInspector project={project} ids={selected} />;
  const part = source.find((p) => p.id === selected[0]);
  if (!part) {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Clique sur une forme, dans la scène ou dans les calques, pour la régler. Ctrl clic en ajoute d’autres." />;
  }
  const { id } = part;
  const a = layers[id] ?? {};
  const followers = branchOf(source, layers, [id]).size - 1;
  const vector = (key: 'move' | 'turn' | 'scale', title: string, neutral: number, step: number, min?: number) => {
    const value = a[key] ?? ([neutral, neutral, neutral] as Vec3);
    return (
      <div>
        <h4>{title}</h4>
        <div className="vector">
          {(['X', 'Y', 'Z'] as const).map((axis, k) => (
            <label key={axis} className={`axis-${axis.toLowerCase()}`}>
              <span aria-hidden>{axis}</span>
              <NumberField label={`${title} ${axis}`} value={value[k]} step={step} min={min} onCommit={(v) => adjustLayer(id, { [key]: value.map((old, i) => (i === k ? v : old)) as Vec3 })} />
            </label>
          ))}
        </div>
      </div>
    );
  };
  return (
    <>
      <div className="stack">
        <h2>{id}</h2>
        {(part.on || part.twin || followers > 0) && (
          <Typography.Text type="secondary">
            {[part.on && `Posé sur ${part.on}.`, part.twin && `En miroir de ${part.twin}.`, followers > 0 && `${followers} calque${followers > 1 ? 's suivent' : ' suit'} ses mouvements.`].filter(Boolean).join(' ')}
          </Typography.Text>
        )}
        <div className="actions">
          <Button size="small" icon={<Icon name="frame" size={14} />} onClick={c.frame}>Cadrer</Button>
          <Button size="small" icon={<Icon name="isolate" size={14} />} onClick={c.isolateSelected}>{isolated ? 'Tout afficher' : 'Isoler'}</Button>
          <Button size="small" icon={<Icon name={a.hidden ? 'eyeOff' : 'eye'} size={14} />} onClick={c.toggleHidden}>{a.hidden ? 'Afficher' : 'Masquer'}</Button>
          <Button size="small" icon={<Icon name="reset" size={14} />} disabled={!(a.move || a.turn || a.scale || a.color || a.material)} onClick={c.resetSelected}>Remettre à zéro</Button>
          <Button size="small" danger icon={<Icon name="trash" size={14} />} onClick={c.remove}>Supprimer</Button>
        </div>
        {!part.on && <ParentField project={project} ids={[id]} />}
      </div>
      <Section id="placement" title="Position et taille">
      {vector('move', 'Déplacement', 0, 0.5)}
      {vector('turn', 'Rotation (degrés)', 0, 5)}
      {vector('scale', 'Échelle', 1, 0.05, 0.01)}
      </Section>
      <Section id="colour" title="Couleur">
        <ColorPicker size="small" showText disabledAlpha format="hex" value={a.color ?? part.color} onChangeComplete={(color) => adjustLayer(id, { color: color.toHexString().slice(0, 7) })} />
      </Section>
      <MaterialSection project={project} part={part} />
    </>
  );
}

export function ImagesPanel({ project }: { project: Project }) {
  const c = useCommands();
  const upload = (view: ViewName) => (file: File) => {
    void c.attempt(() => importReference(view, file));
    return false;
  };
  return (
    <>
      {VIEWS.map((view) => {
        const ref = project.references[view];
        return (
          <Section
            key={view} id={`image-${view}`} title={VIEW_LABELS[view]}
            extra={ref && (
              <span>
                {view === 'side' && <Button size="small" type="text" onClick={() => c.attempt(flipProfile)}>Retourner</Button>}
                <Popconfirm title="Retirer cette image du projet ?" okText="Retirer" cancelText="Annuler" onConfirm={() => removeReference(view)}>
                  <Button size="small" type="text" aria-label={`Retirer l’image ${VIEW_LABELS[view].toLowerCase()}`} icon={<Icon name="trash" size={14} />} />
                </Popconfirm>
              </span>
            )}
          >
            <Upload.Dragger accept="image/*" showUploadList={false} beforeUpload={upload(view)}>
              {ref ? (
                <img src={ref.url} alt={`${VIEW_LABELS[view]} : cliquer pour remplacer`} />
              ) : (
                <Typography.Text type="secondary">
                  Dépose ou choisis une image{view === 'side' && ', le personnage regardant vers la droite'}
                </Typography.Text>
              )}
            </Upload.Dragger>
          </Section>
        );
      })}
    </>
  );
}

export function MatchPanel({ project }: { project: Project }) {
  const notes = [...project.problems, ...warnings(project)];
  return (
    <>
      {notes.length > 0 && <div className="stack">{notes.map((text) => <Alert key={text} type="warning" showIcon title={text} />)}</div>}
      {VIEWS.map((view) => {
        const match = project.matches[view];
        return match && (
          <Section key={view} id={`match-${view}`} title={VIEW_LABELS[view]} extra={<strong>{(match.score * 100).toFixed(1).replace('.', ',')} %</strong>}>
            <img src={match.url} alt={`Superposition du modèle et de l’image, vue ${VIEW_LABELS[view].toLowerCase()}`} />
          </Section>
        );
      })}
      <div className="stack">
        {Object.keys(project.matches).length ? (
          <div className="legend">
            <span><i style={{ background: '#a6acb4' }} />Identique</span>
            <span><i style={{ background: '#e04a4a' }} />Manque au modèle</span>
            <span><i style={{ background: '#3a88e8' }} />Dépasse de l’image</span>
          </div>
        ) : (
          <Typography.Text type="secondary">La comparaison apparaîtra dès qu’il y aura une image et un modèle.</Typography.Text>
        )}
      </div>
    </>
  );
}
