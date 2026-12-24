import { invoke } from '@tauri-apps/api/core';
import { adjust, branchOf, change, changeOne, nest, quarterOf, reset, type Adjustment, type Layers } from './adjust.ts';
import { guess, markersFrom, withHands, withSkeleton } from './autorig.ts';
import type { HandKind } from './fingers.ts';
import { compare, type Comparison } from './compare.ts';
import { tidyLook, type Light, type Look, type Material, type Style } from './look.ts';
import { bytesOf, dataUrl, loadModel, turned, type Model } from './model.ts';
import { drawingsOf, mirroredPose, NO_RIG, solved, tidyPose, type Markers, type Pose, type Rig, type Turn } from './rig.ts';
import { runCode } from './sandbox.ts';
import { EMPTY, parse, remember, serialize, type Version } from './saved.ts';
import { settings, ui } from './settings.ts';
import type { Part } from './shapes.ts';
import { extractMask, silhouette, VIEWS, type Silhouette, type ViewName } from './silhouette.ts';
import { createStore } from './store.ts';
import { getViewport } from './viewport.ts';
import type { Voice } from './voice.ts';

export const VIEW_LABELS: Record<ViewName, string> = { front: 'Face', side: 'Profil', back: 'Dos' };
const MAX_SIDE = 4096;
const MAX_UNDO = 100;
const SAVE_DELAY = 1500;
const THUMBNAIL = 360;

export const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface Reference {
  bitmap: ImageBitmap;
  /** The image itself, as a data: address. */
  url: string;
  silhouette: Silhouette;
}
export interface Match extends Comparison {
  overlay: OffscreenCanvas;
  url: string;
}
export interface Project {
  /** Changes each time a project is opened. */
  session: number;
  path: string;
  name: string;
  references: Partial<Record<ViewName, Reference>>;
  /** The model made elsewhere, if there is one. */
  model?: Model;
  /** How the whole character looks. */
  look: Look;
  code: string;
  /** The shapes that the script makes. */
  script: Part[];
  /** The skeleton that the script describes, and its poses. */
  rig: Rig;
  /** How the user left the skeleton. The shapes above are always at rest. */
  pose: Pose;
  /** What the character can say. */
  voices: Voice[];
  /** All shapes before the user's changes: those of the model, then those of the script. */
  source: Part[];
  /** The user's changes on top of them. */
  layers: Layers;
  /** The result of both. */
  parts: Part[];
  matches: Partial<Record<ViewName, Match>>;
  versions: Version[];
  problems: string[];
  save: 'saved' | 'dirty' | 'saving' | 'failed';
  undo: number;
  redo: number;
}
export interface Entry {
  path: string;
  name: string;
  folder: string;
  opened: number;
  outside: boolean;
  modified?: number;
  thumbnail?: string | null;
  shapes?: number | null;
  images?: number;
  missing?: boolean;
}

export const projects = createStore<{ project: Project | null; list: Entry[] | null }>({ project: null, list: null });
export const getProject = () => projects.get().project;
export function openedProject(): Project {
  const project = getProject();
  if (!project) throw new Error('Aucun projet n’est ouvert dans 3DO-Box : ouvres-en un ou crées-en un (outils list_projects, open_project et create_project).');
  return project;
}

type Snapshot = Pick<Project, 'model' | 'code' | 'script' | 'rig' | 'pose' | 'voices' | 'layers' | 'look'>;
let past: Snapshot[] = [];
let future: Snapshot[] = [];
let sessions = 0;

const nameOf = (path: string) => path.split(/[\\/]/).pop()!.replace(/\.3dobox$/, '');

function patch(session: number, next: Partial<Project>) {
  const project = getProject();
  if (project?.session === session) projects.set({ project: { ...project, ...next } });
}

/** Whether the script takes the imported model apart: its shapes then stand for the model. */
export const dividesModel = (script: Part[]) => script.some((p) => p.from !== undefined);

function gather(model: Model | undefined, script: Part[]): Part[] {
  if (dividesModel(script)) return script;
  const taken = new Set(model?.parts.map((p) => p.id));
  const same = script.find((p) => taken.has(p.id));
  if (same) throw new Error(`Le nom « ${same.id} » est celui d’une forme du modèle importé : donne un autre nom à celle du script.`);
  return model ? [...model.parts, ...script] : script;
}

/** Changes the opened project, then compares and saves it in the background. */
function commit(next: Partial<Project>) {
  const project = openedProject();
  const merged = { ...project, ...next };
  if (merged.model !== project.model || merged.script !== project.script) merged.source = gather(merged.model, merged.script);
  if (merged.source !== project.source || merged.layers !== project.layers) merged.parts = adjust(merged.source, merged.layers);
  projects.set({ project: { ...merged, save: 'dirty', undo: past.length, redo: future.length } });
  const { selected, isolated, bone, playing, speaking } = ui.get();
  if (bone && !merged.rig.bones.some((b) => b.id === bone)) ui.set({ bone: null });
  if (playing && !merged.rig.animations[playing]) ui.set({ playing: null });
  if (speaking && !merged.voices.some((v) => v.name === speaking)) ui.set({ speaking: null });
  const ids = new Set(merged.parts.map((p) => p.id));
  const exists = (id: string) => ids.has(id);
  if (!selected.every(exists)) ui.set({ selected: selected.filter(exists) });
  if (isolated && !isolated.every(exists)) ui.set({ isolated: isolated.some(exists) ? isolated.filter(exists) : null });
  void rematch();
  scheduleSave();
}

function snapshot(): Snapshot {
  const { model, code, script, rig, pose, voices, layers, look } = openedProject();
  return { model, code, script, rig, pose, voices, layers, look };
}
function commitUndoable(next: Partial<Project>) {
  past = [...past, snapshot()].slice(-MAX_UNDO);
  future = [];
  commit(next);
}
export function undo() {
  const last = past.pop();
  if (!last) return;
  future.push(snapshot());
  commit(last);
}
export function redo() {
  const next = future.pop();
  if (!next) return;
  past.push(snapshot());
  commit(next);
}

// Comparison with the images. Only the latest state counts: the ones in between are skipped.
let matching = Promise.resolve();
let matched: Partial<Project> = {};
function rematch() {
  matching = matching.then(async () => {
    const project = getProject();
    if (!project) return;
    const { session, parts, references } = project;
    if (matched.parts === parts && matched.references === references) return;
    const matches: Project['matches'] = {};
    const drop = (all: Project['matches']) => Object.values(all).forEach((m) => URL.revokeObjectURL(m.url));
    for (const view of VIEWS) {
      const ref = references[view];
      if (ref && parts.length) matches[view] = await match(parts, view, ref);
      const now = getProject();
      if (now?.session !== session || now.parts !== parts || now.references !== references) return drop(matches);
    }
    matched = { parts, references };
    const old = openedProject().matches;
    patch(session, { matches });
    drop(old);
  });
  return matching;
}

async function match(parts: Part[], view: ViewName, ref: Reference): Promise<Match> {
  const result = compare(parts, view, ref.silhouette);
  const { mask, width, height } = ref.silhouette;
  const pixels = new ImageData(width, height);
  const px = new Uint32Array(pixels.data.buffer); // 0xAABBGGRR
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] || result.model[i]) px[i] = !result.model[i] ? 0xff4a4ae0 : !mask[i] ? 0xffe8883a : 0xffb4aca6;
  }
  const overlay = new OffscreenCanvas(width, height);
  overlay.getContext('2d')!.putImageData(pixels, 0, 0);
  return { ...result, overlay, url: URL.createObjectURL(await overlay.convertToBlob()) };
}

const blobOf = (url: string) => new Blob([bytesOf(url)], { type: url.slice(5, url.indexOf(';')) });

async function analyse(blob: Blob, url?: string): Promise<Reference> {
  const bitmap = await createImageBitmap(blob).catch(() => {
    throw new Error('Ce fichier n’est pas une image lisible.');
  });
  const { width, height } = bitmap;
  if (Math.max(width, height) > MAX_SIDE) throw new Error(`Image trop grande : ${MAX_SIDE} pixels de côté au maximum.`);
  const context = new OffscreenCanvas(width, height).getContext('2d')!;
  context.drawImage(bitmap, 0, 0);
  const mask = extractMask(context.getImageData(0, 0, width, height).data, width, height);
  return { bitmap, url: url ?? (await dataUrl(blob)), silhouette: silhouette(mask, width, height) };
}

// Saving. The file always holds the whole project.
let timer: ReturnType<typeof setTimeout> | undefined;
let saving = Promise.resolve();
let pictured: { parts?: Part[]; dress?: string; thumbnail?: string } = {};
/** What the picture of a project depends on, besides its shapes. */
const dressOf = (look: Look, layers: Layers) => JSON.stringify([look, Object.entries(layers).map(([id, a]) => [id, a.material])]);

function scheduleSave() {
  clearTimeout(timer);
  timer = setTimeout(() => void saveProject().catch(() => {}), SAVE_DELAY);
}

async function content(): Promise<string> {
  const { parts, references, model, look, code, pose, voices, layers, versions } = openedProject();
  const dress = dressOf(look, layers);
  if (pictured.parts !== parts || pictured.dress !== dress) {
    const viewport = getViewport();
    if (!parts.length) pictured = { parts, dress };
    else if (viewport) {
      const picture = await viewport.picture(THUMBNAIL, { yaw: 25, pitch: 8 });
      pictured = { parts, dress, thumbnail: await dataUrl(await picture.convertToBlob({ type: 'image/webp', quality: 0.85 })) };
    }
  }
  return serialize({
    thumbnail: pictured.thumbnail,
    shapes: parts.length,
    references: Object.fromEntries(Object.entries(references).map(([view, ref]) => [view, ref.url])),
    model: model && { name: model.name, turn: model.turn, data: model.data },
    look, code, layers, versions,
    ...(Object.keys(pose).length > 0 && { pose }),
    ...(voices.length > 0 && { voices }),
  });
}

/** Saves now. Does nothing when the file is up to date. */
export function saveProject(): Promise<void> {
  clearTimeout(timer);
  const job = saving.then(async () => {
    const project = getProject();
    if (!project || project.save === 'saved') return;
    const { session, path } = project;
    patch(session, { save: 'saving' });
    try {
      await invoke('save_project', new TextEncoder().encode(`${path}\n${await content()}`));
    } catch (e) {
      patch(session, { save: 'failed' });
      throw e;
    }
    // A change made in the meantime is dirty again, and has its own timer.
    if (getProject()?.save === 'saving') patch(session, { save: 'saved' });
  });
  saving = job.catch(() => {});
  return job;
}

export async function saveProjectAs(): Promise<boolean> {
  await saving;
  const { session, name } = openedProject();
  const path = await invoke<string | null>('save_project_as', { name, content: await content() });
  if (!path) return false;
  patch(session, { path, name: nameOf(path), save: 'saved' });
  return true;
}

export async function listProjects(): Promise<Entry[]> {
  const list = (await invoke<Entry[]>('list_projects')) ?? [];
  list.sort((a, b) => Math.max(b.opened, b.modified ?? 0) - Math.max(a.opened, a.modified ?? 0));
  projects.set({ list });
  return list;
}

export async function closeProject() {
  await saveProject();
  clearTimeout(timer);
  for (const m of Object.values(getProject()?.matches ?? {})) URL.revokeObjectURL(m.url);
  projects.set({ project: null });
  ui.set({ selected: [], isolated: null, frame: null, spin: false, tool: 'select', mode: 'model', bone: null, draftPose: null, placing: null, playing: null, speaking: null, checked: null, asking: null });
}

export async function openProject(path: string) {
  if (getProject()?.path === path) return;
  // Read first: if the file is unreadable, the current project stays open.
  const saved = parse(new TextDecoder().decode(await invoke<ArrayBuffer>('open_project', { path })));
  const problems: string[] = [];
  const references: Project['references'] = {};
  for (const view of VIEWS) {
    const url = saved.references[view];
    try {
      if (url) references[view] = await analyse(blobOf(url), url);
    } catch (e) {
      problems.push(`${VIEW_LABELS[view]} : ${messageOf(e)}`);
    }
  }
  // Even when it can't be shown, the file stays in the project.
  let model: Model | undefined = saved.model && { ...saved.model, raw: [], parts: [] };
  if (saved.model) {
    const { name, turn, data } = saved.model;
    model = await loadModel(name, turn, data).catch((e) => {
      problems.push(`Modèle importé : ${messageOf(e)}`);
      return model;
    });
  }
  const { parts: script, rig } = await (saved.code ? runCode(saved.code, model?.parts) : Promise.resolve({ parts: [], rig: NO_RIG })).catch((e) => {
    problems.push(`Script : ${messageOf(e)}`);
    return { parts: [] as Part[], rig: NO_RIG };
  });
  let source = model?.parts ?? [];
  try {
    source = gather(model, script);
  } catch (e) {
    problems.push(`Script : ${messageOf(e)}`);
  }
  await closeProject();
  [past, future, matched] = [[], [], {}];
  const parts = adjust(source, saved.layers);
  // A project without a picture, such as one from the old format, gets it at the first save.
  const incomplete = parts.length > 0 && !saved.thumbnail;
  const look = saved.look ?? {};
  pictured = incomplete ? {} : { parts, dress: dressOf(look, saved.layers), thumbnail: saved.thumbnail };
  projects.set({
    project: {
      session: ++sessions, path, name: nameOf(path), references, model, look, code: saved.code, script, rig, pose: saved.pose ?? {}, voices: saved.voices ?? [], source, layers: saved.layers, parts,
      matches: {}, versions: saved.versions, problems, save: incomplete ? 'dirty' : 'saved', undo: 0, redo: 0,
    },
  });
  if (incomplete) scheduleSave();
  await rematch();
}

export async function createProject(name: string): Promise<string> {
  const path = await invoke<string>('create_project', { name, content: serialize({ ...EMPTY, shapes: 0 }) });
  await openProject(path);
  return path;
}

/** Lets the user choose a file. Returns false when they gave up. */
export async function pickProject(): Promise<boolean> {
  const path = await invoke<string | null>('pick_project');
  if (path) await openProject(path);
  return Boolean(path);
}

export async function renameProject(path: string, name: string) {
  const project = getProject();
  if (project?.path === path) {
    await saveProject();
    const renamed = await invoke<string>('rename_project', { path, name });
    patch(project.session, { path: renamed, name: nameOf(renamed) });
  } else await invoke('rename_project', { path, name });
}

/** Runs a job on the opened project, and drops its result if another one was opened meanwhile. */
let jobs: Promise<unknown> = Promise.resolve();
function exclusive<T>(job: () => Promise<T>, done: (result: T) => void): Promise<void> {
  const { session } = openedProject();
  const run = jobs.then(async () => {
    const result = await job();
    if (getProject()?.session !== session) throw new Error('Le projet a été fermé entre-temps.');
    done(result);
  });
  jobs = run.catch(() => {});
  return run;
}

async function setReference(view: ViewName, draw: () => Promise<OffscreenCanvas>) {
  await exclusive(
    async () => analyse(await (await draw()).convertToBlob({ type: 'image/png' })),
    (reference) => commit({ references: { ...openedProject().references, [view]: reference } }),
  );
  await matching;
}

function redraw({ width, height }: ImageBitmap, draw: (c: OffscreenCanvasRenderingContext2D) => void) {
  const canvas = new OffscreenCanvas(width, height);
  draw(canvas.getContext('2d')!);
  return canvas;
}

export const importReference = (view: ViewName, file: Blob) =>
  setReference(view, async () => {
    const { bitmap } = await analyse(file, '');
    return redraw(bitmap, (c) => c.drawImage(bitmap, 0, 0));
  });

/** Mirrors the profile, which must look to the right. */
export const flipProfile = () =>
  setReference('side', async () => {
    const { bitmap } = openedProject().references.side!;
    return redraw(bitmap, (c) => {
      c.scale(-1, 1);
      c.drawImage(bitmap, -bitmap.width, 0);
    });
  });

export function removeReference(view: ViewName) {
  const { [view]: _, ...references } = openedProject().references;
  commit({ references });
}

/**
 * Runs a new script. The user's changes stay on the shapes that still exist, unless `forget`: only what is
 * put under what then stays, since a script can't say it.
 * Returns the names of the changed shapes that are gone.
 */
export async function setCode(code: string, forget = false): Promise<string[]> {
  let lost: string[] = [];
  await exclusive(
    async () => {
      const model = getProject()?.model;
      const made = await runCode(code, model?.parts);
      if (!made.parts.length && !(model && made.rig.bones.length)) throw new Error('Le script n’a créé aucune forme.');
      gather(model, made.parts);
      return made;
    },
    ({ parts: script, rig }) => {
      const { model, layers, versions, pose } = openedProject();
      const ids = new Set(gather(model, script).map((p) => p.id));
      // Those of the model wait for a script that shows it whole again.
      const imported = new Set(model?.parts.map((p) => p.id));
      lost = Object.keys(layers).filter((id) => !ids.has(id) && !imported.has(id));
      const present = Object.fromEntries(Object.entries(layers).filter(([id]) => imported.has(id) || ids.has(id)));
      const kept = forget ? change(present, Object.keys(present).filter((id) => !imported.has(id)), ({ parent }) => ({ parent })) : present;
      const faces = drawingsOf(script);
      const posed = Object.fromEntries(Object.entries(pose).filter(([id]) => faces.includes(id) || rig.bones.some((b) => b.id === id)));
      commitUndoable({ code, script, rig, pose: posed, layers: kept, versions: remember(versions, code, Date.now()), problems: [] });
    },
  );
  await matching;
  return forget ? [] : lost;
}

/**
 * Puts a model in the project, in place of the previous one, or takes it out. A script that took the
 * previous one apart may not suit it: the model then shows whole, and the script is left to correct.
 */
export async function setModel(model?: Model) {
  await exclusive(
    async () => {
      const { code } = openedProject();
      const problems: string[] = [];
      let made = { parts: [] as Part[], rig: NO_RIG };
      try {
        if (code) made = await runCode(code, model?.parts);
        gather(model, made.parts);
      } catch (e) {
        made = { parts: [], rig: NO_RIG };
        problems.push(`Script : ${messageOf(e)}`);
      }
      return { script: made.parts, rig: made.rig, problems };
    },
    ({ script, rig, problems }) => {
      const { model: old, layers } = openedProject();
      const gone = new Set(old?.parts.map((p) => p.id));
      commitUndoable({ model, script, rig, problems, layers: Object.fromEntries(Object.entries(layers).filter(([id]) => !gone.has(id))) });
    },
  );
}

/** Generators don't agree on where the front of a model is: turns it by a quarter. */
export function turnModel() {
  const { model, layers, script } = openedProject();
  if (!model?.parts.length || dividesModel(script)) return;
  commitUndoable({ model: turned(model), layers: change(layers, model.parts.map((p) => p.id), quarterOf) });
}

/** Keeps new adjustments. Returns whether they change anything. */
export function setLayers(next: Layers): boolean {
  const changes = JSON.stringify(next) !== JSON.stringify(openedProject().layers);
  if (changes) commitUndoable({ layers: next });
  return changes;
}

/** Changes a shape by hand, and its twin too when symmetry is on. Those put under it move along. */
export function adjustLayer(id: string, edit: Adjustment) {
  const { layers, source } = openedProject();
  setLayers(changeOne(source, layers, id, edit, settings.get().symmetry));
}

/** Puts shapes under another one, or out of any. */
export function nestLayers(ids: string[], under: string | null) {
  const { layers, source } = openedProject();
  setLayers(nest(source, layers, ids, under, settings.get().symmetry));
}

/** Chooses a shape. With `adding`, the others stay chosen, and a second time leaves it out. */
export function choose(id: string | null, adding = false) {
  const { selected } = ui.get();
  if (!adding) ui.set({ selected: id ? [id] : [] });
  else if (id) ui.set({ selected: selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id] });
}

/** These shapes and those put under them, without what is drawn on them, which already shows and goes with them. */
function wholeBranch(ids: string[]): string[] {
  const { layers, source } = openedProject();
  const branch = branchOf(source, layers, ids);
  return source.filter((p) => branch.has(p.id) && (!p.on || ids.includes(p.id))).map((p) => p.id);
}

/** Changes what a shape is made of. A value left undefined goes back to what it was, and null forgets them all. */
export function setMaterial(id: string, edit: Partial<Material> | null) {
  adjustLayer(id, { material: edit ? { ...openedProject().layers[id]?.material, ...edit } : undefined });
}

/** Changes the look of the whole character, in the same way. */
export function setLook(edit: { style?: Style; material?: Partial<Material> | null; light?: Partial<Light> | null }) {
  const { look } = openedProject();
  const next = tidyLook({
    style: edit.style ?? look.style,
    material: edit.material === null ? undefined : { ...look.material, ...edit.material },
    light: edit.light === null ? undefined : { ...look.light, ...edit.light },
  });
  if (JSON.stringify(next) !== JSON.stringify(look)) commitUndoable({ look: next });
}

/** Every layer goes back to the material of the character. */
export function clearMaterials() {
  const { layers } = openedProject();
  commitUndoable({ layers: change(layers, Object.keys(layers), (old) => ({ ...old, material: undefined })) });
}

/** What the points of the skeleton are looked for on. */
function visibleShapes(): Part[] {
  const { parts, layers } = openedProject();
  const shown = parts.filter((p) => !p.flat && !layers[p.id]?.hidden);
  if (!shown.length) throw new Error('Il faut d’abord un personnage.');
  return shown;
}
/** Where to put the points of the automatic skeleton at first: as they are now, unless `anew`, or else as they look best. */
export function findMarkers(anew = false): { markers: Markers; sure: boolean } {
  const { rig } = openedProject();
  const shown = visibleShapes();
  if (rig.markers && !anew) return { markers: rig.markers, sure: true };
  const found = guess(shown);
  const { arm, foot } = found.markers;
  const old = anew ? null : markersFrom(rig.bones);
  return old ? { markers: { arm, foot, ...old }, sure: true } : found;
}
/** Looks for the fingers of both hands, past the wrists. */
export const findFingers = (markers: Markers, kind: HandKind, count?: number) => withHands(markers, visibleShapes(), kind, count);
/** Writes the automatic skeleton in the script, in place of the one before. */
export const setSkeleton = (markers: Markers) => setCode(withSkeleton(openedProject().code, markers));

/** Puts the skeleton in a pose. */
export function setPose(pose: Pose) {
  const { rig, pose: old } = openedProject();
  const next = solved(rig.bones, tidyPose(pose));
  if (JSON.stringify(next) !== JSON.stringify(old)) commitUndoable({ pose: next });
}

/** Changes one bone, or puts it back at rest. With `reach`, the limb before it folds to bring it to that point. */
export function setBone(id: string, edit: Turn | null) {
  const { pose } = openedProject();
  setPose({ ...pose, [id]: edit ? { ...pose[id], ...edit } : {} });
}

/** Keeps a voice, under a name that no other one has, and gives that name. */
export function addVoice(voice: Voice): string {
  const { voices } = openedProject();
  let { name } = voice;
  for (let n = 2; voices.some((v) => v.name === name); n++) name = `${voice.name} ${n}`;
  commitUndoable({ voices: [...voices, { ...voice, name }] });
  return name;
}
export const removeVoice = (name: string) => commitUndoable({ voices: openedProject().voices.filter((v) => v.name !== name) });
/** Chooses the animation that goes with a voice, or none. */
export const setVoiceWith = (name: string, animation?: string) =>
  commitUndoable({ voices: openedProject().voices.map((v) => (v.name === name ? { ...v, with: animation } : v)) });

/** Makes a voice younger, from 0 to 100. */
export const setVoiceYoung = (name: string, young: number) =>
  commitUndoable({ voices: openedProject().voices.map((v) => (v.name === name ? { ...v, young: young > 0 ? young : undefined } : v)) });

export function mirrorPose() {
  const { rig, pose } = openedProject();
  setPose(mirroredPose(rig.bones, pose));
}

/** Gives the other side the turn of a bone and of all those that it carries. */
export function copyAcross(id: string) {
  const { rig: { bones }, pose } = openedProject();
  const flipped = mirroredPose(bones, pose);
  const next = { ...pose };
  const under = new Set<number>();
  bones.forEach((b, i) => {
    if (b.id !== id && !under.has(b.parent)) return;
    under.add(i);
    if (b.twin === undefined) return;
    const twin = bones[b.twin].id;
    next[twin] = flipped[twin] ?? {};
  });
  setPose(next);
}

/** Shows or hides shapes, and those put under them. */
export function setHidden(ids: string[], hidden: boolean) {
  commitUndoable({ layers: change(openedProject().layers, wholeBranch(ids), (old) => ({ ...old, hidden })) });
}

/** Removes shapes, those put under them, and their twins when symmetry is on. */
export function removeLayers(ids: string[]) {
  const { layers, source } = openedProject();
  const twins = settings.get().symmetry ? source.flatMap((p) => (ids.includes(p.id) && p.twin ? [p.twin] : [])) : [];
  commitUndoable({ layers: change(layers, wholeBranch([...ids, ...twins]), (old) => ({ ...old, removed: true })) });
}

export function restoreRemoved() {
  const { layers } = openedProject();
  commitUndoable({ layers: change(layers, Object.keys(layers), (old) => ({ ...old, removed: false })) });
}

/** Back to what the script says, for some shapes (and their twins) or for all of them. */
export function resetLayers(ids?: string[]) {
  const { layers, source } = openedProject();
  setLayers(ids ? reset(source, layers, ids, settings.get().symmetry) : {});
}

/** Problems with the images that would make the measurements wrong. */
export function warnings({ references }: Pick<Project, 'references'>): string[] {
  const out: string[] = [];
  const views = VIEWS.filter((v) => references[v]);
  const heightOf = (v: ViewName) => references[v]!.silhouette.scale * 100;
  for (const v of views) {
    const label = VIEW_LABELS[v];
    if (references[v]!.silhouette.cropped) out.push(`${label} : le personnage touche le bord de l’image, il est peut-être coupé.`);
    const [mine, first] = [heightOf(v), heightOf(views[0])];
    if (Math.abs(mine - first) > first * 0.02) {
      out.push(`${label} : ${mine} px de haut contre ${first} px pour ${VIEW_LABELS[views[0]].toLowerCase()}. Les vues ne sont pas à la même échelle.`);
    }
  }
  return out;
}
