import type { Finding } from './check.ts';
import type { RequestKind } from './requests.ts';
import type { Light, Material } from './look.ts';
import type { Markers, Pose } from './rig.ts';
import { createStore } from './store.ts';

export type Tool = 'select' | 'translate' | 'rotate' | 'scale';

/** The user's preferences, kept from one session to the next. */
export interface Settings {
  theme: 'system' | 'light' | 'dark';
  accent: string;
  grid: boolean;
  /** How to look at the work: as it will be, or its volumes, or its triangles. */
  shading: 'final' | 'clay' | 'wire';
  projection: 'perspective' | 'orthographic';
  /** Reference images in the scene: behind the character, or in front of it. */
  images: 'off' | 'behind' | 'front';
  opacity: number;
  snap: boolean;
  symmetry: boolean;
  space: 'world' | 'local';
  sort: 'recent' | 'name';
  /** The width of each side panel, in pixels. */
  left: number;
  right: number;
  /** The sections of the panels that are folded. */
  folded: string[];
}

export const PANEL = { min: 220, max: 560, usual: 272 } as const;

const KEY = '3do-box.settings';
const DEFAULTS: Settings = {
  theme: 'system', accent: '#c78800', grid: true, shading: 'final', projection: 'perspective',
  images: 'off', opacity: 0.5, snap: false, symmetry: true, space: 'world', sort: 'recent', left: PANEL.usual, right: PANEL.usual, folded: [],
};

function stored(): Partial<Settings> {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    // The drawn style used to be one of these views. It now belongs to the character.
    return saved.shading === 'toon' ? { ...saved, shading: 'final' } : saved;
  } catch {
    return {};
  }
}

export const settings = createStore<Settings>({ ...DEFAULTS, ...stored() });
settings.subscribe(() => localStorage.setItem(KEY, JSON.stringify(settings.get())));

/** A value being dragged on a slider: it shows at once, and is only kept when the slider is released. */
export interface Draft {
  /** The layer it is for, or null for the whole character. */
  id: string | null;
  material?: Partial<Material>;
  light?: Partial<Light>;
}

export interface Frame {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** What the window shows right now. */
export const ui = createStore<{
  /** Building the character, or moving its skeleton. */
  mode: 'model' | 'pose';
  /** The bone chosen in the second case. */
  bone: string | null;
  /** Where the window of that bone is in the scene, or null once it is closed. */
  boneAt: { x: number; y: number } | null;
  /** The pose while a slider is being dragged. */
  draftPose: Pose | null;
  /** The points of the automatic skeleton, while the user puts them in place. `sure` is false when the arms were hard to find, `fingers` when the fingers were. */
  placing: { markers: Markers; sure: boolean; fingers: boolean } | null;
  /** The animation that plays, instead of the pose. */
  playing: string | null;
  /** The voice being heard, by its name. */
  speaking: string | null;
  paused: boolean;
  /** 1 is its real speed. */
  speed: number;
  tool: Tool;
  /** The chosen shapes, the latest last. */
  selected: string[];
  /** The only shapes to show, if any. */
  isolated: string[] | null;
  /** The frame being drawn around shapes to choose them, in pixels from the corner of the scene. */
  frame: Frame | null;
  draft: Draft | null;
  spin: boolean;
  /** What the last check found, while it shows. */
  checked: Finding[] | null;
  /** The request for Claude being prepared. */
  asking: RequestKind | null;
  /** What Claude is doing, if it called a tool. */
  activity: string;
  url: string;
  serverProblem: string;
}>({ mode: 'model', bone: null, boneAt: null, draftPose: null, placing: null, playing: null, speaking: null, paused: false, speed: 1, tool: 'select', selected: [], isolated: null, frame: null, draft: null, spin: false, checked: null, asking: null, activity: '', url: '', serverProblem: '' });
