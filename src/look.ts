// How the character looks: drawn or realistic, what it is made of, and its light.
import type { Part } from './shapes.ts';

/** Every value goes from 0 to 1, except the relief, which goes up to 2. */
export interface Material {
  /** 0 is matt, 1 is a mirror. */
  shine: number;
  metal: number;
  /** A clear varnish on top. */
  coat: number;
  /** Light on the edges, seen from the camera. */
  rim: number;
  /** Light of its own. */
  glow: number;
  /** Strength of the bumps drawn on the model's own relief image. */
  relief: number;
  opacity: number;
}
export type Style = 'toon' | 'real';
export interface Light {
  power: number;
  /** Where the light comes from, in degrees: around the character from the camera, and above it. */
  angle: number;
  height: number;
  /** How much darker the shaded side is. */
  contrast: number;
  /** Whether shapes cast shadows on each other. Only in the realistic style. */
  shadows: boolean;
  /** Thickness of the outline. Only in the drawn style. */
  ink: number;
}
export interface Look {
  /** When missing: realistic for an imported model, which keeps its own material, and drawn otherwise. */
  style?: Style;
  /** For every shape, except where a script or a layer says otherwise. */
  material?: Partial<Material>;
  light?: Partial<Light>;
}

export const NEUTRAL: Material = { shine: 0.5, metal: 0, coat: 0, rim: 0, glow: 0, relief: 1, opacity: 1 };
export const LIGHT: Light = { power: 1, angle: 20, height: 17, contrast: 0.4, shadows: true, ink: 0.3 };
export const MATERIAL_KEYS = Object.keys(NEUTRAL) as (keyof Material)[];
/** Lowest and highest value of each number. */
export const LIMITS = {
  shine: [0, 1], metal: [0, 1], coat: [0, 1], rim: [0, 1], glow: [0, 1], relief: [0, 2], opacity: [0.05, 1],
  power: [0.2, 2], angle: [-180, 180], height: [-30, 85], contrast: [0, 0.9], ink: [0, 1],
} as const satisfies Record<Exclude<keyof Material | keyof Light, 'shadows'>, readonly [number, number]>;
/** The drawn style only knows these. */
export const DRAWN: readonly (keyof Material)[] = ['shine', 'rim', 'opacity'];

/** Ready-made materials. They leave the rest, such as the opacity, as it is. */
export const PRESETS: { label: string; material: Pick<Material, 'shine' | 'metal' | 'coat' | 'rim'> }[] = [
  { label: 'Mat', material: { shine: 0.1, metal: 0, coat: 0, rim: 0 } },
  { label: 'Satiné', material: { shine: 0.5, metal: 0, coat: 0, rim: 0 } },
  { label: 'Brillant', material: { shine: 0.8, metal: 0, coat: 0, rim: 0 } },
  { label: 'Vernis', material: { shine: 0.6, metal: 0, coat: 1, rim: 0 } },
  { label: 'Métal', material: { shine: 0.7, metal: 1, coat: 0, rim: 0 } },
  { label: 'Velours', material: { shine: 0.1, metal: 0, coat: 0, rim: 0.5 } },
];

const round = (v: number) => Math.round(v * 1000) / 1000 + 0;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const some = <T extends object>(v: T): T | undefined => (Object.keys(v).length ? v : undefined);

function numbers<K extends keyof typeof LIMITS>(raw: unknown, keys: readonly K[]): Partial<Record<K, number>> {
  const out: Partial<Record<K, number>> = {};
  if (!isObject(raw)) return out;
  for (const key of keys) {
    const value = raw[key];
    if (typeof value !== 'number' || !Number.isFinite(value)) continue;
    const [low, high] = LIMITS[key];
    out[key] = round(Math.min(high, Math.max(low, value)));
  }
  return out;
}

/** Keeps the values that make sense, within their limits. */
export const tidyMaterial = (raw: unknown): Partial<Material> | undefined => some(numbers(raw, MATERIAL_KEYS));

export function tidyLook(raw: unknown): Look {
  if (!isObject(raw)) return {};
  const light: Partial<Light> = numbers(raw.light, ['power', 'angle', 'height', 'contrast', 'ink']);
  if (isObject(raw.light) && typeof raw.light.shadows === 'boolean') light.shadows = raw.light.shadows;
  for (const key of Object.keys(light) as (keyof Light)[]) if (light[key] === LIGHT[key]) delete light[key];
  const material = tidyMaterial(raw.material);
  return {
    ...((raw.style === 'toon' || raw.style === 'real') && { style: raw.style }),
    ...(material && { material }),
    ...(some(light) && { light }),
  };
}

export const styleOf = (look: Look, imported: boolean): Style => look.style ?? (imported ? 'real' : 'toon');

type Dressed = Pick<Part, 'material' | 'origin'>;
/** What a shape is made of before anyone sets anything. A drawing shows no reflection unless asked. */
export const originOf = (part: Dressed, style: Style): Material => (style === 'toon' ? { ...NEUTRAL, shine: 0 } : { ...NEUTRAL, ...part.origin });

/** What was chosen for a shape: for the whole character, then by the script, then by hand on its layer. */
export const chosenFor = (part: Dressed, look: Look, layer?: Partial<Material>): Partial<Material> => ({ ...look.material, ...part.material, ...layer });
