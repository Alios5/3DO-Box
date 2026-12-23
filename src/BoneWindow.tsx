// The small window that opens beside the chosen bone, to turn it.
import { Button, Typography } from 'antd';
import { useLayoutEffect, useRef, useState } from 'react';
import { Icon } from './icons.tsx';
import type { Vec3 } from './mesh.ts';
import { copyAcross, setBone, setPose, type Project } from './project.ts';
import { closed, closing, curling, limbOf } from './rig.ts';
import { ui } from './settings.ts';
import { useStore } from './store.ts';
import { Value } from './Value.tsx';

const AXES = ['X', 'Y', 'Z'] as const;

export function BoneWindow({ project: { rig: { bones }, pose } }: { project: Project }) {
  const { bone, boneAt, draftPose, playing } = useStore(ui);
  const frame = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  const index = bones.findIndex((b) => b.id === bone);
  const chosen = bones[index];
  const shown = Boolean(chosen && boneAt && !playing);
  // Its height, to keep it whole inside the scene.
  useLayoutEffect(() => {
    if (frame.current) setHeight(frame.current.offsetHeight);
  }, [bone, shown]);
  if (!chosen || !boneAt || playing) return null;

  const { id } = chosen;
  const now = (draftPose ?? pose)[id];
  const limb = limbOf(bones, index);
  const folds = Boolean(chosen.curl) || bones.some((b) => b.parent === index && b.curl);
  const fingers = folds ? curling(bones, index) : [];
  const fold = closed(bones, index, draftPose ?? pose);
  const row = (key: 'turn' | 'move', label: string, hint: string, limit: number, unit: string) => {
    const value = (now?.[key] ?? [0, 0, 0]) as Vec3;
    return AXES.map((axis, k) => {
      const edit = (v: number) => ({ [key]: value.map((old, i) => (i === k ? v : old)) as Vec3 });
      return (
        <Value
          key={key + axis} label={`${label} ${axis}`} hint={`${hint} ${axis}, à partir de la pose de repos`} value={value[k]} range={[-limit, limit]}
          format={(v) => `${Math.round(v)}${unit}`} changed={Boolean(value[k])}
          onDrag={(v) => ui.set({ draftPose: { ...pose, [id]: { ...pose[id], ...edit(v) } } })}
          onSet={(v) => { setBone(id, edit(v)); ui.set({ draftPose: null }); }}
          onReset={() => setBone(id, edit(0))}
        />
      );
    });
  };
  /** Moves the window by its title. */
  const grab = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    const bar = e.currentTarget;
    const { offsetLeft, offsetTop } = frame.current!;
    const [x, y] = [e.clientX - offsetLeft, e.clientY - offsetTop];
    const move = (m: PointerEvent) => ui.set({ boneAt: { x: m.clientX - x, y: m.clientY - y } });
    const stop = () => {
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('pointerup', stop);
      bar.removeEventListener('pointercancel', stop);
    };
    bar.setPointerCapture(e.pointerId);
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', stop);
    bar.addEventListener('pointercancel', stop);
  };

  return (
    <div
      ref={frame} className="bone-window" role="dialog" aria-label={`Réglages de l’os ${id}`}
      style={{ '--x': `${boneAt.x}px`, '--y': `${boneAt.y}px`, '--h': `${height}px` } as React.CSSProperties}
    >
      <header onPointerDown={grab}>
        <h3 title={id}>{id}</h3>
        <button type="button" className="tool" aria-label="Fermer" title="Fermer (Échap)" onClick={() => ui.set({ boneAt: null })}><Icon name="close" size={14} /></button>
      </header>
      <div className="bone-body">
        {folds && (
          <Value
            label={chosen.curl ? 'Plier' : 'Fermer'} hint={chosen.curl ? 'Plier ce doigt vers la paume' : 'Fermer les doigts que porte cet os'} value={fold} range={[0, 1]}
            format={(v) => `${Math.round(v * 100)} %`} changed={fold > 0.004}
            onDrag={(v) => ui.set({ draftPose: { ...pose, ...closing(bones, index, v) } })}
            onSet={(v) => { setPose({ ...pose, ...closing(bones, index, v) }); ui.set({ draftPose: null }); }}
            onReset={() => setPose({ ...pose, ...closing(bones, index, 0) })}
          />
        )}
        {row('turn', 'Tourner', 'Tourner autour de l’axe', 180, '°')}
        {(chosen.parent < 0 || now?.move) && row('move', 'Déplacer', 'Déplacer le long de l’axe', 50, '')}
        <Typography.Text type="secondary" className="small">
          {limb ? 'Avec l’outil Déplacer, tire-le où tu veux : le membre se plie pour suivre.' : 'Avec l’outil Tourner, tourne-le directement dans la scène.'}
        </Typography.Text>
        <div className="actions">
          <Button size="small" disabled={!pose[id] && !fingers.some((i) => pose[bones[i].id])} onClick={() => setPose({ ...pose, ...(folds && closing(bones, index, 0)), [id]: {} })}>Au repos</Button>
          {chosen.twin !== undefined && <Button size="small" onClick={() => copyAcross(id)}>Copier de l’autre côté</Button>}
        </div>
      </div>
    </div>
  );
}
