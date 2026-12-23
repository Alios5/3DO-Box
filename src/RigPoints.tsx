// The points of the automatic skeleton, over the scene, for the user to drag them onto the joints.
import { useEffect, useRef } from 'react';
import { HANDLE_LABELS, handlesOf, pointOf, withPoint, type Handle } from './autorig.ts';
import { DIGIT_LABELS, digitsOf } from './fingers.ts';
import type { Vec3 } from './mesh.ts';
import type { Digit, Markers } from './rig.ts';
import { settings, ui } from './settings.ts';
import { useStore } from './store.ts';
import { getViewport } from './viewport.ts';

const SIDES = ['left', 'right'] as const;
/** What the lines join. */
const linesOf = (markers: Markers): [Handle, Handle][] => [
  ['chin', 'groin'],
  ...SIDES.flatMap((s): [Handle, Handle][] => [
    [`${s} shoulder`, `${s} elbow`], [`${s} elbow`, `${s} wrist`], ['groin', `${s} knee`], [`${s} knee`, `${s} ankle`],
    ...digitsOf(markers[s].hand).flatMap((d): [Handle, Handle][] => [[`${s} wrist`, `${s} ${d} base`], [`${s} ${d} base`, `${s} ${d} tip`]]),
  ]),
];
/** The points of the fingers only show once the hand is this large on the screen, in pixels: they would hide it. */
const HAND_SIZE = 110;
const isFinger = (handle: Handle) => handle.split(' ').length > 2;
/** What is written beside a point. */
const nameOf = (handle: Handle) => {
  const [a, joint, end] = handle.split(' ');
  return end ? `${DIGIT_LABELS[joint as Digit]}${end === 'base' ? '' : ', bout'}` : HANDLE_LABELS[(joint ?? a) as 'chin'];
};
const labelOf = (handle: Handle) => {
  const [a, joint, end] = handle.split(' ');
  if (end) return `${end === 'base' ? 'Début' : 'Bout'} : ${DIGIT_LABELS[joint as Digit].toLowerCase()}, main ${a === 'left' ? 'gauche' : 'droite'}`;
  return joint ? `${nameOf(handle)} ${a === 'left' ? 'gauche' : joint === 'shoulder' || joint === 'ankle' ? 'droite' : 'droit'}` : nameOf(handle);
};
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-3, 0], ArrowRight: [3, 0], ArrowUp: [0, -3], ArrowDown: [0, 3] };

export function RigPoints() {
  const { placing } = useStore(ui);
  const frame = useRef<HTMLDivElement>(null);

  const move = (handle: Handle, to: Vec3) => {
    const { placing: now } = ui.get();
    if (now) ui.set({ placing: { ...now, markers: withPoint(now.markers, handle, to, settings.get().symmetry) } });
  };
  /** Moves a point by some pixels on the screen. */
  const nudge = (handle: Handle, dx: number, dy: number) => {
    const [now, viewport] = [ui.get().placing, getViewport()];
    if (!now || !viewport) return;
    const point = pointOf(now.markers, handle);
    const at = viewport.toScreen(point);
    if (at) move(handle, viewport.pull(point, at.x + dx, at.y + dy));
  };
  const grab = (handle: Handle, e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const button = e.currentTarget;
    let [x, y] = [e.clientX, e.clientY];
    const drag = (m: PointerEvent) => {
      nudge(handle, m.clientX - x, m.clientY - y);
      [x, y] = [m.clientX, m.clientY];
    };
    const stop = () => {
      button.removeEventListener('pointermove', drag);
      button.removeEventListener('pointerup', stop);
      button.removeEventListener('pointercancel', stop);
    };
    button.setPointerCapture(e.pointerId);
    button.addEventListener('pointermove', drag);
    button.addEventListener('pointerup', stop);
    button.addEventListener('pointercancel', stop);
  };

  // They follow the camera, which moves without telling React.
  useEffect(() => {
    let next = 0;
    const follow = () => {
      next = requestAnimationFrame(follow);
      const [now, viewport, box] = [ui.get().placing, getViewport(), frame.current];
      if (!now || !viewport || !box) return;
      const handles = handlesOf(now.markers);
      const lines = linesOf(now.markers);
      const at = new Map(handles.map((h) => [h, viewport.toScreen(pointOf(now.markers, h))]));
      const large = new Map(SIDES.map((s) => {
        const wrist = at.get(`${s} wrist`);
        const tips = handles.filter((h) => h.startsWith(s) && h.endsWith('tip')).map((h) => at.get(h));
        return [s, Boolean(wrist && tips.some((p) => p && Math.hypot(p.x - wrist.x, p.y - wrist.y) > HAND_SIZE))];
      }));
      box.querySelectorAll<HTMLElement>('.rig-point').forEach((button, i) => {
        if (!handles[i]) return;
        const p = at.get(handles[i]);
        button.hidden = !p || (isFinger(handles[i]) && !large.get(handles[i].startsWith('left') ? 'left' : 'right'));
        if (p) button.style.transform = `translate(${p.x}px, ${p.y}px)`;
      });
      box.querySelectorAll('line').forEach((line, i) => {
        const [a, b] = (lines[i] ?? []).map((h) => at.get(h));
        for (const [name, v] of Object.entries({ x1: a?.x, y1: a?.y, x2: b?.x, y2: b?.y })) line.setAttribute(name, String(v ?? 0));
      });
    };
    follow();
    return () => cancelAnimationFrame(next);
  }, []);

  if (!placing) return null;
  return (
    <div ref={frame} className="rig-points" role="group" aria-label="Points du squelette">
      <svg aria-hidden="true">{linesOf(placing.markers).map((pair) => <line key={pair.join()} />)}</svg>
      {handlesOf(placing.markers).map((handle) => (
        <button
          key={handle} type="button" className={`rig-point ${handle}${isFinger(handle) ? ' finger' : ''}`} aria-label={`${labelOf(handle)}, les flèches le déplacent`}
          onPointerDown={(e) => grab(handle, e)}
          onKeyDown={(e) => {
            const step = ARROWS[e.key];
            if (!step) return;
            e.preventDefault();
            nudge(handle, ...step);
          }}
        >
          <span>{nameOf(handle)}</span>
        </button>
      ))}
    </div>
  );
}
