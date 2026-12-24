import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  createProject, dividesModel, getProject, listProjects, messageOf, openedProject, openProject, setCode, setLook, setPose, VIEW_LABELS, warnings,
} from './project.ts';
import { inspect, lineOf } from './check.ts';
import { exportModel } from './export.ts';
import { colorOf, countOpenEdges, pick, piecesOf } from './cut.ts';
import { originOf, styleOf, tidyLook, type Look, type Material } from './look.ts';
import { boundsOf } from './mesh.ts';
import { dataUrl, trianglesOf, type Model } from './model.ts';
import { curling, drawingsOf, limbOf, lowest, poseAt, spelled, tidyPose, type Animation, type Pose, type Written } from './rig.ts';
import { ui } from './settings.ts';
import { measure, VIEWS, type ViewName } from './silhouette.ts';
import { getViewport } from './viewport.ts';
import { canSpeak, spoken } from './voice.ts';

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
type Args = Record<string, unknown>;

const IMAGE_SIDE = 1024;
const MAX_ROWS = 100;
/** Pictures of an animation, side by side. */
const TILE = 384;
const PER_ROW = 4;
const text = (value: string): Content => ({ type: 'text', text: value });

async function image(source: ImageBitmap | OffscreenCanvas | Blob): Promise<Content> {
  let blob = source as Blob;
  if (!(source instanceof Blob)) {
    const ratio = Math.min(1, IMAGE_SIDE / Math.max(source.width, source.height));
    const canvas = new OffscreenCanvas(Math.round(source.width * ratio), Math.round(source.height * ratio));
    canvas.getContext('2d')!.drawImage(source, 0, 0, canvas.width, canvas.height);
    blob = await canvas.convertToBlob();
  }
  const url = await dataUrl(blob);
  return { type: 'image', data: url.slice(url.indexOf(',') + 1), mimeType: 'image/png' };
}

function number(args: Args, key: string): number | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`"${key}" doit être un nombre.`);
  return value;
}

function viewOf(args: Args): ViewName {
  const view = args.view as ViewName;
  if (!VIEWS.includes(view)) throw new Error(`"view" vaut ${VIEWS.join(', ')}.`);
  return view;
}

const percent = (score: number) => `${(score * 100).toFixed(1)} %`;
const scores = () => VIEWS.flatMap((v) => {
  const m = openedProject().matches[v];
  return m ? [`${v}: ${percent(m.score)}`] : [];
}).join(', ');

/** The 3D view starts a moment after its project opens. */
async function viewportReady() {
  for (let i = 0; i < 50 && !getViewport(); i++) await new Promise((resolve) => setTimeout(resolve, 100));
  return getViewport();
}

const valuesOf = (values: object) => Object.entries(values).map(([key, value]) => `${key} ${typeof value === 'number' ? Math.round(value * 1000) / 1000 : value}`).join(', ');

/** How the character is shown, for Claude to know what the pictures come from. */
function lookNow(): string {
  const { look, model } = openedProject();
  const style = styleOf(look, Boolean(model));
  const origin = model?.parts[0] && `The material of the imported model${model.parts.length > 1 ? ' (first shape)' : ''}: ${valuesOf(originOf(model.parts[0], 'real'))}.`;
  return [
    `Look of the character: style ${style}${look.style ? '' : ' (default)'}`,
    look.material && `material for every shape: ${valuesOf(look.material)}`, look.light && `light: ${valuesOf(look.light)}`,
  ].filter(Boolean).join('; ') + (origin ? `.\n${origin}` : '.');
}

const TURNS = ['turn', 'move', 'reach', 'pole'];

function animationOf(name: unknown): Animation {
  const { animations } = openedProject().rig;
  if (typeof name !== 'string' || !Object.hasOwn(animations, name)) throw new Error(`Aucune animation "${name}". Le script connaît : ${Object.keys(animations).join(', ') || 'aucune'}.`);
  return animations[name];
}

/** A voice as a movement of the character. */
function voiceOf(name: unknown): Animation {
  const { voices, parts, rig } = openedProject();
  const voice = voices.find((v) => v.name === name);
  if (!voice) throw new Error(`Aucune voix "${name}". Il y a : ${voices.map((v) => v.name).join(', ') || 'aucune'}.`);
  if (!canSpeak(drawingsOf(parts))) throw new Error('Ce personnage n’a pas de bouche qui bouge : il lui faut l’expression "bouche A", et de préférence "bouche É", "bouche O", "bouche F" et "bouche fermée".');
  return spoken(voice, drawingsOf(parts), rig.animations);
}

/** A pose given to a tool: the name of one from the script, or the bones themselves. */
function poseOf(value: unknown): Pose {
  const { rig: { bones, poses }, parts } = openedProject();
  if (!bones.length) throw new Error('Ce personnage n’a pas de squelette : le script doit appeler bone.');
  if (typeof value === 'string') {
    if (!Object.hasOwn(poses, value)) throw new Error(`Aucune pose "${value}". Le script connaît : ${Object.keys(poses).join(', ') || 'aucune'}.`);
    return poses[value];
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('"pose" est le nom d’une pose du script, ou { "nom de l’os": { turn, move, reach }, "nom d’une expression": 0 à 1 }.');
  // A mistake is told rather than ignored.
  const faces = drawingsOf(parts);
  for (const [id, turn] of Object.entries(value as Written)) {
    if (faces.includes(id)) {
      if (typeof turn !== 'number' || !(turn >= 0 && turn <= 1)) throw new Error(`${id} : une expression va de 0 à 1.`);
      continue;
    }
    const index = bones.findIndex((b) => b.id === id);
    if (index < 0) throw new Error(`Aucun os "${id}". Il y a : ${bones.map((b) => b.id).join(', ')}.${faces.length ? ` Expressions du visage : ${faces.join(', ')}.` : ''}`);
    if (typeof turn === 'number') throw new Error(`${id} : un os attend { turn, move, reach }.`);
    const wrong = Object.entries(turn ?? {}).filter(([key, v]) => (key === 'steady' ? typeof v !== 'boolean' : key === 'curl' ? !Number.isFinite(v) : !TURNS.includes(key) || !Array.isArray(v) || v.length !== 3 || !v.every(Number.isFinite)));
    if (wrong.length) throw new Error(`${id} : ${wrong.map(([key]) => key).join(', ')} : seulement turn, move, reach et pole, qui valent [x, y, z], steady, vrai ou faux, et curl, un nombre de 0 à 1.`);
    if (turn?.curl !== undefined && !curling(bones, index).length) throw new Error(`${id} : "curl" ferme une main ou un doigt qui a ses os.`);
    if (turn?.reach && !limbOf(bones, index)) throw new Error(`${id} : "reach" demande deux os à plier avant lui, sans compter le premier os.`);
  }
  return tidyPose(spelled(bones, value as Written));
}

/** The skeleton, and how the user left it. */
function skeleton(): string {
  const { rig: { bones, poses, animations }, pose, voices, parts } = openedProject();
  if (!bones.length) return '';
  const rows = Object.entries(pose).map(([id, turn]) => `- ${id}: ${Object.entries(turn).map(([key, v]) => Array.isArray(v) ? `${key} [${v.join(', ')}]` : `${key} ${v}`).join(', ')}`);
  const faces = drawingsOf(parts);
  return [
    `Skeleton, ${bones.length} bones: ${bones.map((b) => b.id).join(', ')}.`,
    faces.length && `Expressions of the face, from 0 to 1 in a pose: ${faces.join(', ')}.`,
    Object.keys(poses).length && `Poses of the script: ${Object.keys(poses).join(', ')}.`,
    Object.keys(animations).length && `Animations of the script: ${Object.entries(animations).map(([name, a]) => `${name} (${a.duration} s${a.loop ? ', loops' : ''})`).join(', ')}.`,
    voices.length && `Voices that the user gave it, which move the mouth by themselves: ${voices.map((v) => `${v.name} (${v.duration.toFixed(1)} s${v.with ? `, with ${v.with}` : ''})`).join(', ')}.`,
    rows.length ? `The user left it in this pose:\n${rows.join('\n')}` : 'The user left it at rest.',
  ].filter(Boolean).join('\n');
}

/** What the user changed by hand, for Claude to take into account. */
function manualChanges(): string {
  const lines = Object.entries(openedProject().layers).flatMap(([id, { move, turn, scale, color, material, removed, parent }]) => {
    const list = removed ? ['removed'] : [
      move && `move [${move.join(', ')}]`, turn && `turn [${turn.join(', ')}] degrees`, scale && `scale [${scale.join(', ')}]`, color && `color ${color}`,
      material && `material (${valuesOf(material)})`, parent !== undefined && (parent ? `put under "${parent}", which now carries it when moved by hand` : 'taken out of the shape that the script puts it under'),
    ].filter(Boolean);
    return list.length ? [`- ${id}: ${list.join(', ')}`] : [];
  });
  return lines.length ? `Manual changes made by the user in the app, applied on top of the script and of the imported model:\n${lines.join('\n')}` : '';
}

const rangeOf = (part: Parameters<typeof boundsOf>[0]) => {
  const [low, high] = boundsOf(part);
  return (['x', 'y', 'z'] as const).map((axis, k) => `${axis} [${low[k].toFixed(1)}, ${high[k].toFixed(1)}]`).join(', ');
};

/** The separate surfaces of the model, with the numbers that a script gives to "take". */
function modelPieces({ parts }: Model, folds?: number): string {
  const pieces = piecesOf(parts, folds);
  const rows = pieces.slice(0, MAX_ROWS).map(({ part, triangles }, i) => {
    const mesh = pick(parts[part], triangles);
    const open = countOpenEdges(mesh);
    return `- ${i + 1}: ${triangles.length} triangles, ${rangeOf(mesh)}, mostly ${colorOf(mesh)}, ${open ? `${open} open edges` : 'closed'}${parts.length > 1 ? `, from ${parts[part].id}` : ''}`;
  });
  if (pieces.length > MAX_ROWS) rows.push(`... and ${pieces.length - MAX_ROWS} more.`);
  return `Its separate pieces, as numbered for take()${folds === undefined ? '' : ` with folds: ${folds}`}, before any manual change:\n${rows.join('\n')}`;
}

/** The model made elsewhere, shape by shape. */
function importedModel(folds?: number): string {
  const { model, parts, script } = openedProject();
  if (!model) return '';
  if (!model.parts.length) return `Imported model "${model.name}": its file could not be read.`;
  if (dividesModel(script)) {
    const taken = parts.filter((p) => p.from !== undefined).map((p) => `- ${p.id}: ${rangeOf(p)}, ${p.color}, ${countOpenEdges(p) ? 'open' : 'closed'}`);
    return `Imported model "${model.name}", from a GLB file. The script takes it apart into these shapes:\n${taken.join('\n')}\n${modelPieces(model, folds)}`;
  }
  const ids = new Set(model.parts.map((p) => p.id));
  const kept = parts.filter((p) => ids.has(p.id));
  const rows = kept.slice(0, MAX_ROWS).map((part) => {
    return `- ${part.id}: ${trianglesOf([part])} triangles, ${rangeOf(part)}, ${part.surface?.bitmap ? 'textured, mostly' : 'color'} ${part.color}`;
  });
  if (kept.length > MAX_ROWS) rows.push(`... and ${kept.length - MAX_ROWS} more.`);
  return `Imported model "${model.name}", from a GLB file. The script adds its shapes to it, or takes it apart with take(). As it stands in the scene:\n${rows.join('\n')}\n${modelPieces(model, folds)}`;
}

const opened = () => `Opened "${openedProject().name}", ${openedProject().parts.length} shapes, images: ${Object.keys(openedProject().references).join(', ') || 'none'}.${openedProject().model ? ' It contains an imported model: read_code describes it.' : ''}`;

const handlers: Record<string, (args: Args) => Promise<Content[]>> = {
  async list_projects() {
    const list = await listProjects();
    const current = getProject()?.path;
    const rows = list.filter((p) => !p.missing).map((p) => `${p.path === current ? '(open) ' : ''}${p.name}: ${p.path}`);
    return [text(rows.join('\n') || 'No project yet: call create_project.')];
  },
  async open_project({ path }) {
    if (typeof path !== 'string') throw new Error('"path" est obligatoire.');
    await openProject(path);
    return [text(opened())];
  },
  async create_project({ name }) {
    if (typeof name !== 'string') throw new Error('"name" est obligatoire.');
    await createProject(name);
    return [text(opened())];
  },
  async get_references() {
    const project = openedProject();
    const views = VIEWS.filter((v) => project.references[v]);
    if (!views.length) throw new Error('Aucune image : il faut d’abord importer les vues dans 3DO-Box.');
    const out: Content[] = [];
    for (const v of views) out.push(text(v), await image(project.references[v]!.bitmap));
    const missing = VIEWS.filter((v) => !project.references[v]);
    if (missing.length) out.push(text(`Missing views: ${missing.join(', ')}`));
    return [...out, ...warnings(project).map(text)];
  },
  async measure(args) {
    const view = viewOf(args);
    const ref = openedProject().references[view];
    if (!ref) throw new Error(`Aucune image pour la vue ${view}.`);
    const rows = number(args, 'rows');
    if (rows !== undefined && !(Number.isInteger(rows) && rows >= 1 && rows <= 200)) throw new Error('"rows" va de 1 à 200.');
    const result = measure(ref.silhouette, {
      rows, y0: number(args, 'y0'), y1: number(args, 'y1'), x0: number(args, 'x0'), x1: number(args, 'x1'),
    });
    return [text(result.map(({ y, spans }) => `y=${y}: ${spans.map(([l, r]) => `[${l}, ${r}]`).join(' ') || '-'}`).join('\n'))];
  },
  async read_code({ folds }) {
    if (folds !== undefined && !(typeof folds === 'number' && folds > 0 && folds < 180)) throw new Error('"folds" est un angle en degrés, par exemple 25.');
    return [openedProject().code || 'No script yet.', importedModel(folds), skeleton(), lookNow(), manualChanges()].filter(Boolean).map(text);
  },
  async write_code({ code, reset_manual_changes: reset }) {
    if (typeof code !== 'string') throw new Error('"code" est obligatoire.');
    const lost = await setCode(code, reset === true);
    return [text([
      `Saved, ${openedProject().parts.length} shapes. ${scores() || 'No reference image to compare with.'}`,
      lost.length ? `These shapes no longer exist, so the user's manual changes to them are gone: ${lost.join(', ')}.` : '',
    ].filter(Boolean).join('\n'))];
  },
  async set_look({ style, material, light }) {
    if (style !== undefined && style !== 'toon' && style !== 'real') throw new Error('"style" vaut "toon" ou "real".');
    // Checked together, so that a mistake is told rather than ignored.
    const asked = { style, material: material ?? undefined, light: light ?? undefined } as Look;
    for (const key of ['material', 'light'] as const) {
      const known = tidyLook({ [key]: { shadows: false, ...Object.fromEntries(Object.keys(asked[key] ?? {}).map((name) => [name, name === 'shadows' ? false : 0.123])) } })[key] ?? {};
      const wrong = Object.entries(asked[key] ?? {}).filter(([name, value]) => !Object.hasOwn(known, name) || typeof value !== (name === 'shadows' ? 'boolean' : 'number'));
      if (wrong.length) throw new Error(`"${key}" : valeur inconnue ou incorrecte pour ${wrong.map(([name]) => name).join(', ')}.`);
    }
    setLook({ style: asked.style, material: material === null ? null : (material as Partial<Material>), light: light === null ? null : asked.light });
    return [text(lookNow())];
  },
  async set_pose({ pose, animation }) {
    // The user sees it at once. An animation plays without touching the pose they left.
    const playing = animation === undefined || animation === null ? null : (animationOf(animation), animation as string);
    if (!playing) setPose(pose === null || pose === undefined ? {} : poseOf(pose));
    ui.set({ mode: 'pose', tool: 'rotate', selected: [], isolated: null, bone: null, playing, speaking: null, paused: false });
    return [text(skeleton())];
  },
  async export() {
    const saved = (await exportModel(false))!;
    return [text(`Saved in ${saved.path}: ${(saved.bytes / 1e6).toFixed(1)} MB, ${saved.shapes} shapes, ${saved.triangles} triangles, ${saved.bones} bones, animations: ${saved.animations.join(', ') || 'none'}.`)];
  },
  async check() {
    const { parts, rig } = openedProject();
    if (!parts.length) throw new Error('Aucun modèle : appelle write_code d’abord.');
    const found = await inspect(parts, rig);
    if (!found.length) return [text('Nothing found: no hole, every shape is joined to the others, and nothing comes through the clothes. Look at the joints with render all the same.')];
    return [text(found.map((f) => `- ${f.sure ? 'Problème' : 'À regarder'} : ${lineOf(f)}`).join('\n'))];
  },
  async compare(args) {
    const view = viewOf(args);
    const project = openedProject();
    const m = project.matches[view];
    if (!m) throw new Error(project.parts.length ? `Aucune image pour la vue ${view}.` : 'Aucun modèle : appelle write_code d’abord.');
    const row = (b: [number, number] | null) => (b ? `[${b[0]}, ${b[1]}]` : 'nothing');
    const rows = m.worst.map((w) => `y=${w.y}: image ${row(w.image)}, model ${row(w.model)}`);
    return [text([`${view}: ${percent(m.score)}`, ...rows].join('\n')), await image(m.overlay)];
  },
  async render(args) {
    if (!openedProject().parts.length) throw new Error('Aucun modèle : appelle write_code d’abord.');
    const viewport = await viewportReady();
    if (!viewport) throw new Error('La vue 3D n’a pas démarré.');
    const [y0, y1] = [number(args, 'y0') ?? 0, number(args, 'y1') ?? 100];
    if (!(y1 - y0 >= 1)) throw new Error('"y1" doit dépasser "y0" d’au moins 1.');
    const { only, pose, animation, voice } = args;
    if (only !== undefined && !(Array.isArray(only) && only.length)) throw new Error('"only" est une liste de noms de formes.');
    const missing = (only as string[] | undefined)?.filter((id) => !openedProject().parts.some((p) => p.id === id));
    if (missing?.length) throw new Error(`Aucune forme ne porte ce nom : ${missing.join(', ')}.`);
    const shot = {
      only: only as string[] | undefined,
      yaw: number(args, 'yaw') ?? 30, pitch: number(args, 'pitch') ?? 10, y0, y1, x: number(args, 'x'), z: number(args, 'z'),
    };
    const said = voice !== undefined && voice !== null;
    if (!said && (animation === undefined || animation === null)) return [await image(await viewport.shoot({ ...shot, pose: pose === undefined || pose === null ? undefined : poseOf(pose) }))];

    const move = said ? voiceOf(voice) : animationOf(animation);
    const time = number(args, 'time');
    if (time !== undefined) return [await image(await viewport.shoot({ ...shot, pose: poseAt(move, time * move.duration) }))];
    const frames = number(args, 'frames') ?? 8;
    if (!(Number.isInteger(frames) && frames >= 2 && frames <= 16)) throw new Error('"frames" va de 2 à 16.');
    const times = Array.from({ length: frames }, (_, i) => i / (move.loop ? frames : frames - 1));
    const poses = times.map((t) => poseAt(move, t * move.duration));
    const sheet = new OffscreenCanvas(TILE * Math.min(frames, PER_ROW), TILE * Math.ceil(frames / PER_ROW));
    const context = sheet.getContext('2d')!;
    for (const [i, each] of poses.entries()) {
      const picture = await createImageBitmap(await viewport.shoot({ ...shot, pose: each }));
      context.drawImage(picture, (i % PER_ROW) * TILE, Math.floor(i / PER_ROW) * TILE, TILE, TILE);
      picture.close();
    }
    const { layers, parts, rig: { bones } } = openedProject();
    const low = lowest(parts.filter((p) => !p.on && !layers[p.id]?.hidden), bones, poses);
    return [
      text(`${said ? voice : animation}, ${move.duration} s, from left to right then down. Lowest point at each moment (0 is the ground):\n${times.map((t, i) => `t=${t.toFixed(2)}: ${low[i].toFixed(2)}`).join(', ')}`),
      await image(sheet),
    ];
  },
};

const LABELS: Record<string, string> = {
  list_projects: 'regarde tes projets',
  open_project: 'ouvre un projet',
  create_project: 'crée un projet',
  get_references: 'regarde tes images',
  measure: 'mesure',
  read_code: 'lit le script',
  write_code: 'construit le modèle',
  set_look: 'règle le rendu',
  set_pose: 'bouge le personnage',
  export: 'exporte le personnage',
  check: 'contrôle les raccords',
  compare: 'compare',
  render: 'observe le modèle',
};

/** Answers Claude's calls for as long as the app is open. */
export function serveTools(onCall: (label: string) => void) {
  let quiet: ReturnType<typeof setTimeout> | undefined;
  return listen<{ id: number; tool: string; args: Args }>('mcp-call', async ({ payload: { id, tool, args } }) => {
    const view = VIEW_LABELS[args.view as ViewName];
    clearTimeout(quiet);
    onCall((LABELS[tool] ?? tool) + (view ? ` (${view.toLowerCase()})` : ''));
    let result;
    try {
      if (!Object.hasOwn(handlers, tool)) throw new Error(`Outil inconnu : ${tool}`);
      result = { content: await handlers[tool](args) };
    } catch (e) {
      result = { isError: true, content: [text(messageOf(e))] };
    }
    await invoke('mcp_reply', { id, result });
    clearTimeout(quiet);
    quiet = setTimeout(() => onCall(''), 6000);
  });
}
