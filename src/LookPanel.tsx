// The look of the character: its style, what it is made of, and its light.
import { Button, Empty, Segmented, Switch, Typography } from 'antd';
import type { ReactNode } from 'react';
import { DRAWN, LIGHT, LIMITS, NEUTRAL, originOf, PRESETS, styleOf, type Light, type Material, type Style } from './look.ts';
import { clearMaterials, setLook, setMaterial, type Project } from './project.ts';
import { Section } from './Section.tsx';
import { settings, ui, type Draft } from './settings.ts';
import type { Part } from './shapes.ts';
import { useStore } from './store.ts';
import { Value } from './Value.tsx';

const percent = (v: number) => `${Math.round(v * 100)} %`;
const degrees = (v: number) => `${Math.round(v)}°`;

const MATERIAL: [keyof Material, string, string][] = [
  ['shine', 'Brillance', 'De mat, à gauche, à poli comme un miroir, à droite'],
  ['metal', 'Métal', 'À fond, la forme reflète tout autour d’elle dans sa propre couleur'],
  ['coat', 'Vernis', 'Une couche transparente et lisse par-dessus la couleur'],
  ['rim', 'Bords lumineux', 'Une lumière sur le bord de la forme, comme sur du velours ou à contre-jour'],
  ['glow', 'Lueur', 'La forme brille d’elle-même, même dans l’ombre'],
  ['relief', 'Relief', 'La force des creux et bosses dessinés dans l’image du modèle'],
  ['opacity', 'Opacité', 'À gauche, la forme devient transparente'],
];

const drag = (draft: Draft) => {
  // In the other views, no change of material can be seen.
  if (settings.get().shading !== 'final') settings.set({ shading: 'final' });
  ui.set({ draft });
};
/** Keeps the new value before letting go of the draft, so that the scene never shows the old one again. */
const keep = (change: () => void) => {
  change();
  ui.set({ draft: null });
};

const mean = (list: number[]) => list.reduce((sum, v) => sum + v, 0) / Math.max(1, list.length);

/** The material of one layer, or of the whole character when no part is given. */
export function MaterialSection({ project, part, children }: { project: Project; part?: Part; children?: ReactNode }) {
  const { look, layers, source, model } = project;
  const { draft } = useStore(ui);
  const style = styleOf(look, Boolean(model));
  const id = part?.id ?? null;
  const own = part ? layers[part.id]?.material : look.material;
  const dragged = draft?.id === id ? draft.material : undefined;
  const shown = part ? [part] : source;
  const has = (key: keyof Material) => (style === 'toon' ? DRAWN.includes(key) : key !== 'relief' || shown.some((p) => p.surface?.maps?.relief));
  // The value without any change here: the one of the character for a layer, and the usual one of the shapes for the character.
  const before = (key: keyof Material) => (part?.material?.[key] ?? (part && look.material?.[key]) ?? mean(shown.map((p) => originOf(p, style)[key])));
  const set = (edit: Partial<Material> | null) => (part ? setMaterial(part.id, edit) : setLook({ material: edit }));
  const now = { ...NEUTRAL, ...Object.fromEntries(MATERIAL.map(([key]) => [key, dragged?.[key] ?? own?.[key] ?? before(key)])) } as Material;

  return (
    <Section id={part ? 'layer-material' : 'material'} title="Matière" extra={<Button size="small" type="text" disabled={!own} onClick={() => set(null)}>{part ? 'Comme le personnage' : 'D’origine'}</Button>}>
      {style === 'real' && (
        <div className="presets" role="group" aria-label="Matières toutes prêtes">
          {PRESETS.map(({ label, material }) => {
            const active = (Object.keys(material) as (keyof typeof material)[]).every((key) => Math.abs(now[key] - material[key]) < 0.005);
            return (
              <button key={label} type="button" className="tool" aria-pressed={active} onClick={() => { settings.set({ shading: 'final' }); set(material); }}>
                <i className={`ball ball-${label.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '')}`} />{label}
              </button>
            );
          })}
        </div>
      )}
      {MATERIAL.filter(([key]) => has(key)).map(([key, label, hint]) => (
        <Value
          key={key} label={label} hint={hint} value={now[key]} range={LIMITS[key]} format={percent} changed={own?.[key] !== undefined}
          onDrag={(v) => drag({ id, material: { [key]: v } })} onSet={(v) => keep(() => set({ [key]: v }))} onReset={() => set({ [key]: undefined })}
        />
      ))}
      {style === 'toon' && <Typography.Text type="secondary" className="small">Le métal, le vernis et la lueur se règlent avec le style Réaliste.</Typography.Text>}
      {children}
    </Section>
  );
}

export function LookPanel({ project }: { project: Project }) {
  const { look, layers, source, model } = project;
  const { draft } = useStore(ui);
  if (!source.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Le rendu se règle dès qu’il y a un modèle." />;

  const style = styleOf(look, Boolean(model));
  const light: Light = { ...LIGHT, ...look.light, ...draft?.light };
  const apart = Object.values(layers).filter((a) => a.material).length;
  const value = (key: Exclude<keyof Light, 'shadows'>, label: string, hint: string, format: (v: number) => string) => (
    <Value
      label={label} hint={hint} value={light[key]} range={LIMITS[key]} format={format} changed={look.light?.[key] !== undefined}
      onDrag={(v) => drag({ id: null, light: { [key]: v } })} onSet={(v) => keep(() => setLook({ light: { [key]: v } }))} onReset={() => setLook({ light: { [key]: undefined } })}
    />
  );
  return (
    <>
      <Section id="style" title="Style">
        <Segmented block value={style} aria-label="Style" onChange={(next) => { settings.set({ shading: 'final' }); setLook({ style: next }); }}
          options={[{ label: 'Réaliste', value: 'real' }, { label: 'Dessin', value: 'toon' }] satisfies { label: string; value: Style }[]} />
        <Typography.Text type="secondary" className="small">
          {style === 'toon' ? 'Couleurs à plat et contour, comme un dessin animé.' : model ? 'La matière d’origine du modèle, avec ses reflets et ses ombres.' : 'Une matière qui réagit à la lumière, avec reflets et ombres.'}
        </Typography.Text>
      </Section>
      <MaterialSection project={project}>
        {apart > 0 && (
          <div className="view-head">
            <Typography.Text type="secondary" className="small">{apart > 1 ? `${apart} calques ont leur propre matière.` : '1 calque a sa propre matière.'}</Typography.Text>
            <Button size="small" type="link" onClick={clearMaterials}>Tout aligner</Button>
          </div>
        )}
      </MaterialSection>
      <Section id="light" title="Lumière" extra={<Button size="small" type="text" disabled={!look.light} onClick={() => setLook({ light: null })}>D’origine</Button>}>
        {value('power', 'Force', 'La quantité de lumière', percent)}
        {value('contrast', 'Contraste', 'La différence entre les côtés éclairés et les ombres', percent)}
        {value('angle', 'Direction', 'D’où vient la lumière autour du personnage : 0° est face à toi', degrees)}
        {value('height', 'Hauteur', 'D’où vient la lumière, du sol ou d’en haut', degrees)}
        {style === 'toon' ? value('ink', 'Contour', 'L’épaisseur du trait autour des formes', percent) : (
          <label className="value"><span title="Les formes se font de l’ombre entre elles">Ombres</span><Switch size="small" checked={light.shadows} onChange={(shadows) => setLook({ light: { shadows } })} /></label>
        )}
      </Section>
    </>
  );
}
