// A 3D model made elsewhere and brought into a project.
import { brightest, colorOf } from './cut.ts';
import { parseGlb, settle } from './glb.ts';
import type { MapName } from './shapes.ts';
import type { Part } from './shapes.ts';

const MAX_BYTES = 100 * 1024 * 1024;
/** Side of the small image that gives the colours: fine enough for a line painted on a shoe. */
const PIXELS = 1024;
const TYPE = 'model/gltf-binary';

export interface Model {
  /** Name of the file it came from. */
  name: string;
  /** Quarter turns that bring its face to the front. */
  turn: number;
  /** The file itself, as a data: address. */
  data: string;
  /** Its shapes as the file has them, then as the scene shows them. */
  raw: Part[];
  parts: Part[];
}

/** The image file behind each image of a model, to give it back untouched. */
export const fileOf = new WeakMap<ImageBitmap, Blob>();

export function bytesOf(url: string): Uint8Array<ArrayBuffer> {
  const text = atob(url.slice(url.indexOf(',') + 1));
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}

export function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function shapes(bytes: Uint8Array): Promise<Part[]> {
  const { parts, images } = await parseGlb(bytes);
  const used = new Set(parts.flatMap((p) => [p.image, ...Object.values(p.images)]));
  const pictures = await Promise.all(images.map(async (blob, i) => {
    if (!blob || !used.has(i)) return undefined;
    const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none' }).catch(() => {
      throw new Error('Une image de ce modèle est dans un format que 3DO-Box ne lit pas. Exporte-le avec des textures PNG, JPEG ou WebP.');
    });
    fileOf.set(bitmap, blob);
    const context = new OffscreenCanvas(PIXELS, PIXELS).getContext('2d')!;
    context.drawImage(bitmap, 0, 0, PIXELS, PIXELS);
    return { bitmap, pixels: { width: PIXELS, height: PIXELS, data: context.getImageData(0, 0, PIXELS, PIXELS).data } };
  }));
  return parts.map(({ image, images: numbers, ...part }) => {
    const picture = image === undefined ? undefined : pictures[image];
    // The name of the app comes first, so that a shape of the script can't take the same one.
    const label = (id: string) => (parts.length > 1 ? `Import : ${id}` : 'Modèle importé');
    const maps = Object.fromEntries((Object.entries(numbers) as [MapName, number][]).flatMap(([name, i]) => (pictures[i] ? [[name, pictures[i].bitmap]] : [])));
    const relief = numbers.relief === undefined ? undefined : pictures[numbers.relief]?.pixels;
    const surface = { ...part.surface!, ...picture, maps, ...(picture && relief && { pale: brightest(picture.pixels, relief) }) };
    const origin = { ...part.origin };
    const gloss = numbers.gloss === undefined ? undefined : pictures[numbers.gloss]?.pixels.data;
    if (gloss && surface.factors) {
      // The usual value of the image, to show on the sliders: green is the roughness, and blue the metal.
      const mean = (channel: number) => gloss.reduce((sum, v, i) => (i % 4 === channel ? sum + v : sum), 0) / (gloss.length / 4) / 255;
      origin.shine = 1 - mean(1) * surface.factors.rough;
      origin.metal = mean(2) * surface.factors.metal;
    }
    return { ...part, origin, id: label(part.id), name: label(part.name), color: colorOf({ ...part, surface }), surface };
  });
}

export async function loadModel(name: string, turn: number, data: string): Promise<Model> {
  const raw = await shapes(bytesOf(data));
  return { name, turn, data, raw, parts: settle(raw, turn) };
}

export async function readModel(file: File): Promise<Model> {
  if (file.size > MAX_BYTES) throw new Error('Ce fichier dépasse 100 Mo. Exporte le modèle avec moins de triangles ou des textures plus petites.');
  const name = file.name.replace(/\.glb$/i, '');
  return loadModel(name, 0, await dataUrl(new Blob([file], { type: TYPE })));
}

export const turned = (model: Model): Model => {
  const turn = (model.turn + 1) % 4;
  return { ...model, turn, parts: settle(model.raw, turn) };
};

export const trianglesOf = (parts: Part[]) => parts.reduce((sum, p) => sum + p.indices.length / 3, 0);
