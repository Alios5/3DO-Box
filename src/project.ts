import { invoke } from '@tauri-apps/api/core';
import { compare, type Comparison } from './compare.ts';
import { runCode } from './sandbox.ts';
import type { Part } from './shapes.ts';
import { extractMask, silhouette, VIEWS, type Silhouette, type ViewName } from './silhouette.ts';

export const VIEW_LABELS: Record<ViewName, string> = { front: 'Face', side: 'Profil', back: 'Dos' };
const MAX_SIDE = 4096;

export interface Reference {
  bitmap: ImageBitmap;
  url: string;
  silhouette: Silhouette;
}
export interface Match extends Comparison {
  overlay: OffscreenCanvas;
  url: string;
}
interface Project {
  references: Partial<Record<ViewName, Reference>>;
  code: string;
  parts: Part[];
  matches: Partial<Record<ViewName, Match>>;
}

let project: Project = { references: {}, code: '', parts: [], matches: {} };
const listeners = new Set<() => void>();
export const getProject = () => project;
export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

// One change at a time: each one starts from the result of the previous one.
let queue = Promise.resolve();
function update(change: (p: Project) => Partial<Project>) {
  const done = queue.then(() => apply(change));
  queue = done.catch(() => {});
  return done;
}

async function apply(change: (p: Project) => Partial<Project>) {
  const next = { ...project, ...change(project) };
  const old = project.matches;
  next.matches = {};
  if (next.parts.length) {
    for (const view of VIEWS) {
      const ref = next.references[view];
      if (ref) next.matches[view] = await match(next.parts, view, ref);
    }
  }
  project = next;
  listeners.forEach((l) => l());
  for (const m of Object.values(old)) URL.revokeObjectURL(m.url);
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

async function analyse(blob: Blob): Promise<Reference> {
  const bitmap = await createImageBitmap(blob).catch(() => {
    throw new Error('Ce fichier n’est pas une image lisible.');
  });
  const { width, height } = bitmap;
  if (Math.max(width, height) > MAX_SIDE) throw new Error(`Image trop grande : ${MAX_SIDE} pixels de côté au maximum.`);
  const context = new OffscreenCanvas(width, height).getContext('2d')!;
  context.drawImage(bitmap, 0, 0);
  const mask = extractMask(context.getImageData(0, 0, width, height).data, width, height);
  return { bitmap, url: URL.createObjectURL(blob), silhouette: silhouette(mask, width, height) };
}

const save = async (name: string, blob: Blob) =>
  invoke('write_file', new Uint8Array(await blob.arrayBuffer()), { headers: { name } });

async function setReference(view: ViewName, canvas: OffscreenCanvas) {
  const png = await canvas.convertToBlob({ type: 'image/png' });
  const reference = await analyse(png);
  await save(`${view}.png`, png);
  const old = project.references[view];
  await update((p) => ({ references: { ...p.references, [view]: reference } }));
  if (old) URL.revokeObjectURL(old.url);
}

function redraw({ width, height }: ImageBitmap, draw: (c: OffscreenCanvasRenderingContext2D) => void) {
  const canvas = new OffscreenCanvas(width, height);
  draw(canvas.getContext('2d')!);
  return canvas;
}

export async function importReference(view: ViewName, file: Blob) {
  const { bitmap } = await analyse(file);
  await setReference(view, redraw(bitmap, (c) => c.drawImage(bitmap, 0, 0)));
}

/** Mirrors the profile, which must look to the right. */
export async function flipProfile() {
  const bitmap = project.references.side!.bitmap;
  await setReference('side', redraw(bitmap, (c) => {
    c.scale(-1, 1);
    c.drawImage(bitmap, -bitmap.width, 0);
  }));
}

export async function setCode(code: string) {
  const parts = await runCode(code);
  if (!parts.length) throw new Error('Le script n’a créé aucune forme.');
  await save('character.js', new Blob([code]));
  await update(() => ({ code, parts }));
}

/** Problems with the images that would make the measurements wrong. */
export function warnings({ references }: Project): string[] {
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

/** Reopens the saved character. Returns what could not be read. */
export async function loadProject(): Promise<string[]> {
  const problems: string[] = [];
  const attempt = async <T>(label: string, job: () => Promise<T>) => {
    try {
      return await job();
    } catch (e) {
      problems.push(`${label} : ${e instanceof Error ? e.message : e}`);
    }
  };
  const read = (name: string) => invoke<ArrayBuffer>('read_file', { name });
  const references: Project['references'] = {};
  for (const view of VIEWS) {
    await attempt(VIEW_LABELS[view], async () => {
      const bytes = await read(`${view}.png`);
      if (bytes.byteLength) references[view] = await analyse(new Blob([bytes], { type: 'image/png' }));
    });
  }
  let code = '';
  const parts = await attempt('Script', async () => {
    code = new TextDecoder().decode(await read('character.js'));
    return code ? runCode(code) : [];
  });
  await update(() => ({ references, code, parts: parts ?? [] }));
  return problems;
}
