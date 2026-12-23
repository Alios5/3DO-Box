// What the side panels are made of: sections that fold, and an edge to pull to make a panel wider.
import type { ReactNode } from 'react';
import { Icon } from './icons.tsx';
import { PANEL, settings } from './settings.ts';
import { useStore } from './store.ts';

/** A part of a panel, folded by a click on its title. It stays so from one session to the next. */
export function Section({ id, title, extra, children }: { id: string; title: string; extra?: ReactNode; children: ReactNode }) {
  const { folded } = useStore(settings);
  const open = !folded.includes(id);
  return (
    <section className="section">
      <header>
        <h3>
          <button type="button" aria-expanded={open} onClick={() => settings.set({ folded: open ? [...folded, id] : folded.filter((other) => other !== id) })}>
            <Icon name="chevron" size={14} />{title}
          </button>
        </h3>
        {extra}
      </header>
      {open && <div className="section-body">{children}</div>}
    </section>
  );
}

const widest = () => Math.min(PANEL.max, Math.floor(innerWidth * 0.35));
const fitting = (width: number) => Math.round(Math.max(PANEL.min, Math.min(widest(), width)));

/** The edge between a panel and the scene. The width is only kept once the edge is released. */
export function Edge({ side, label }: { side: 'left' | 'right'; label: string }) {
  const width = useStore(settings)[side];
  const outwards = side === 'left' ? 1 : -1;
  return (
    <div
      className={`edge ${side}`} role="separator" aria-orientation="vertical" aria-label={label} tabIndex={0}
      aria-valuenow={width} aria-valuemin={PANEL.min} aria-valuemax={PANEL.max}
      title="Glisser pour changer la largeur, double-clic pour la remettre d’origine"
      onDoubleClick={() => settings.set({ [side]: PANEL.usual })}
      onKeyDown={(e) => {
        const step = e.key === 'ArrowRight' ? 16 : e.key === 'ArrowLeft' ? -16 : 0;
        if (!step) return;
        e.preventDefault();
        settings.set({ [side]: fitting(width + step * outwards) });
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        const edge = e.currentTarget;
        const editor = edge.parentElement!;
        const start = editor.querySelector<HTMLElement>(`.panel.${side}`)!.offsetWidth;
        const from = e.clientX;
        let next: number | null = null;
        const move = (m: PointerEvent) => {
          next = fitting(start + (m.clientX - from) * outwards);
          editor.style.setProperty(`--${side}`, `${next}px`);
        };
        const stop = (kept: boolean) => {
          edge.removeEventListener('pointermove', move);
          edge.removeEventListener('pointerup', end);
          edge.removeEventListener('pointercancel', give);
          if (kept && next !== null) settings.set({ [side]: next });
          else editor.style.setProperty(`--${side}`, `${width}px`);
        };
        const end = () => stop(true);
        const give = () => stop(false);
        edge.setPointerCapture(e.pointerId);
        edge.addEventListener('pointermove', move);
        edge.addEventListener('pointerup', end);
        edge.addEventListener('pointercancel', give);
      }}
    />
  );
}
