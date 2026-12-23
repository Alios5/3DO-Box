// Gathers the open character into a GLB file, and hands it to Windows.
import { invoke } from '@tauri-apps/api/core';
import { bitmapsOf, visibleParts, writeGlb, type Picture } from './gltf.ts';
import { dataUrl, fileOf, trianglesOf } from './model.ts';
import { openedProject } from './project.ts';
import { drawingsOf } from './rig.ts';
import { canSpeak } from './voice.ts';

/** The image as the model's own file had it, or as a PNG when other programs may not read that. */
async function pictureOf(bitmap: ImageBitmap): Promise<Picture> {
  let blob = fileOf.get(bitmap);
  if (blob?.type !== 'image/png' && blob?.type !== 'image/jpeg') {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
    blob = await canvas.convertToBlob({ type: 'image/png' });
  }
  return { type: blob.type as Picture['type'], bytes: new Uint8Array(await blob.arrayBuffer()) };
}

/** Saves the character where the user wants it, or in the exports folder without asking. Gives nothing when they gave up. */
export async function exportModel(ask: boolean) {
  const { name, parts, layers, rig, voices, look, model } = openedProject();
  if (!parts.length) throw new Error('Il n’y a aucun modèle à exporter.');
  const visible = visibleParts(parts, layers);
  const pictures = new Map(await Promise.all(bitmapsOf(visible).map(async (b) => [b, await pictureOf(b)] as const)));
  const bytes = writeGlb({ name, parts, layers, rig, voices, look, imported: Boolean(model), pictures });
  const url = await dataUrl(new Blob([bytes]));
  const path = await invoke<string | null>('export_model', { name, data: url.slice(url.indexOf(',') + 1), ask });
  return path === null ? null : {
    path, bytes: bytes.length, shapes: visible.length, triangles: trianglesOf(visible), bones: rig.bones.length,
    animations: rig.bones.length ? [...Object.keys(rig.animations), ...(canSpeak(drawingsOf(visible)) ? voices.map((v) => `Voix : ${v.name}`) : [])] : [],
  };
}
