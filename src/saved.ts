// The content of a .3dobox file.
import { change, type Adjustment, type Layers } from './adjust.ts';
import { tidyLook, type Look } from './look.ts';
import type { Vec3 } from './mesh.ts';
import { tidyPose, type Pose } from './rig.ts';
import { VIEWS, type ViewName } from './silhouette.ts';
import { SHAPES, type Mouth, type Voice } from './voice.ts';

const FORMAT = '3do-box';
/**
 * The oldest version of the app that would not lose anything when saving: 2 knows imported models,
 * 3 knows materials and light, 4 knows poses, 5 knows shapes put under others,
 * 6 knows voices.
 */
const VERSION = 6;
const versionOf = ({ model, look, layers, pose, voices }: Saved) =>
  voices?.length ? 6 : Object.values(layers).some((a) => a.parent !== undefined) ? 5 : pose && Object.keys(pose).length ? 4 : look && Object.keys(look).length ? 3 : Object.values(layers).some((a) => a.material) ? 3 : model ? 2 : 1;
const MAX_VERSIONS = 50;
/** In seconds. */
export const LONGEST_VOICE = 300;

export interface Version {
  at: number;
  code: string;
}
export interface Saved {
  thumbnail?: string;
  /** Number of shapes, shown in the list of projects. */
  shapes?: number;
  /** Images as data: addresses. */
  references: Partial<Record<ViewName, string>>;
  /** A model made elsewhere: its file, as a data: address. */
  model?: { name: string; turn: number; data: string };
  look?: Look;
  code: string;
  layers: Layers;
  /** How the user left the skeleton. */
  pose?: Pose;
  /** What the character can say. */
  voices?: Voice[];
  /** Every script that ran, the latest first. */
  versions: Version[];
}

export const EMPTY: Saved = { references: {}, code: '', layers: {}, versions: [] };

export const serialize = (saved: Saved) => JSON.stringify({ format: FORMAT, version: versionOf(saved), ...saved });

export function remember(versions: Version[], code: string, at: number): Version[] {
  return versions[0]?.code === code ? versions : [{ at, code }, ...versions].slice(0, MAX_VERSIONS);
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const picture = (v: unknown) => (typeof v === 'string' && /^data:image\/(png|webp|jpeg);base64,/.test(v) ? v : undefined);

function adjustment(raw: unknown): Adjustment {
  if (!isObject(raw)) return {};
  const vector = (v: unknown) => (Array.isArray(v) && v.length === 3 && v.every(Number.isFinite) ? (v as Vec3) : undefined);
  const scale = vector(raw.scale);
  return {
    move: vector(raw.move),
    turn: vector(raw.turn),
    scale: scale?.every((s) => s > 0) ? scale : undefined,
    color: typeof raw.color === 'string' && /^#[0-9a-f]{6}$/i.test(raw.color) ? raw.color : undefined,
    material: isObject(raw.material) ? raw.material : undefined,
    hidden: raw.hidden === true,
    removed: raw.removed === true,
    parent: typeof raw.parent === 'string' ? raw.parent : undefined,
  };
}

function model(raw: unknown): Saved['model'] {
  if (!isObject(raw) || typeof raw.data !== 'string' || !raw.data.startsWith('data:model/gltf-binary;base64,')) return undefined;
  const { name, turn, data } = raw;
  return { name: typeof name === 'string' ? name : 'Modèle', turn: [0, 1, 2, 3].includes(turn as number) ? (turn as number) : 0, data };
}

function voice(raw: unknown): Voice[] {
  if (!isObject(raw) || typeof raw.name !== 'string' || typeof raw.data !== 'string' || !/^data:audio\/[\w.+-]+;base64,/.test(raw.data)) return [];
  const { name, data, duration, mouth } = raw;
  if (typeof duration !== 'number' || !(duration > 0 && duration <= LONGEST_VOICE) || !isObject(mouth)) return [];
  const moments = (v: unknown) => (Array.isArray(v) ? v.slice(0, LONGEST_VOICE * 31).map((n) => (Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0)) : []);
  return [{ name, data, duration, mouth: Object.fromEntries(SHAPES.map((s) => [s, moments(mouth[s])])) as Mouth, ...(Number.isFinite(raw.young) && (raw.young as number) > 0 && { young: Math.min(100, raw.young as number) }), ...(typeof raw.with === 'string' && { with: raw.with }) }];
}

/** The file may come from someone else: anything unexpected is left out. */
export function parse(text: string): Saved {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    raw = null;
  }
  if (!isObject(raw) || raw.format !== FORMAT) throw new Error('Ce fichier n’est pas un projet 3DO-Box, ou il est abîmé.');
  if (typeof raw.version !== 'number' || raw.version > VERSION) {
    throw new Error('Ce projet vient d’une version plus récente de 3DO-Box. Mets l’app à jour pour l’ouvrir.');
  }
  const imported = model(raw.model);
  const look = tidyLook(raw.look);
  const pose = tidyPose(raw.pose);
  const voices = Array.isArray(raw.voices) ? raw.voices.flatMap(voice).filter((v, i, all) => all.findIndex((o) => o.name === v.name) === i) : [];
  const images = isObject(raw.references) ? raw.references : {};
  const layers = isObject(raw.layers) ? raw.layers : {};
  const versions = Array.isArray(raw.versions) ? raw.versions : [];
  return {
    thumbnail: picture(raw.thumbnail),
    references: Object.fromEntries(VIEWS.flatMap((view) => {
      const data = picture(images[view]);
      return data ? [[view, data]] : [];
    })),
    ...(imported && { model: imported }),
    ...(Object.keys(look).length > 0 && { look }),
    ...(Object.keys(pose).length > 0 && { pose }),
    ...(voices.length > 0 && { voices }),
    code: typeof raw.code === 'string' ? raw.code : '',
    layers: change({}, Object.keys(layers), (_, id) => adjustment(layers[id])),
    versions: versions.filter((v): v is Version => isObject(v) && Number.isFinite(v.at) && typeof v.code === 'string').slice(0, MAX_VERSIONS),
  };
}
