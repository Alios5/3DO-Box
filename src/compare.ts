import type { Part } from './shapes.ts';
import { measure, type Silhouette, type ViewName } from './silhouette.ts';

/** Draws the model flat in the frame of a reference image, so both can be compared pixel by pixel. */
export function projectModel(parts: Part[], view: ViewName, frame: Silhouette): Uint8Array {
  const { width: w, height: h, axis, bottom, scale } = frame;
  const mask = new Uint8Array(w * h);
  // The profile looks to the right of the image, so +z goes right.
  const [column, way] = { front: [0, 1], side: [2, 1], back: [0, -1] }[view];
  const toPixels = way * scale;
  for (const { positions: p, indices } of parts) {
    for (let t = 0; t < indices.length; t += 3) {
      // Written out without lists: an imported model can have millions of triangles.
      const [i, j, k] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
      const ax = axis + p[i + column] * toPixels, ay = bottom - p[i + 1] * scale;
      const bx = axis + p[j + column] * toPixels, by = bottom - p[j + 1] * scale;
      const cx = axis + p[k + column] * toPixels, cy = bottom - p[k + 1] * scale;
      const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
      if (area === 0) continue;
      const yEnd = Math.min(h - 1, Math.floor(Math.max(ay, by, cy)));
      const xStart = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
      const xEnd = Math.min(w - 1, Math.floor(Math.max(ax, bx, cx)));
      for (let y = Math.max(0, Math.floor(Math.min(ay, by, cy))); y <= yEnd; y++) {
        for (let x = xStart; x <= xEnd; x++) {
          if (mask[y * w + x]) continue;
          const [px, py] = [x + 0.5, y + 0.5];
          if (((bx - ax) * (py - ay) - (by - ay) * (px - ax)) * area < 0) continue;
          if (((cx - bx) * (py - by) - (cy - by) * (px - bx)) * area < 0) continue;
          if (((ax - cx) * (py - cy) - (ay - cy) * (px - cx)) * area < 0) continue;
          mask[y * w + x] = 1;
        }
      }
    }
  }
  return mask;
}

export interface Comparison {
  /** Shared area over total area: 1 is a perfect match. */
  score: number;
  /** The rows where the outlines differ most: [left, right] of the image and of the model. */
  worst: { y: number; image: [number, number] | null; model: [number, number] | null }[];
  model: Uint8Array;
}

export function compare(parts: Part[], view: ViewName, ref: Silhouette): Comparison {
  const model = projectModel(parts, view, ref);
  let both = 0;
  let either = 0;
  for (let i = 0; i < model.length; i++) {
    both += model[i] & ref.mask[i];
    either += model[i] | ref.mask[i];
  }
  const outline = (mask: Uint8Array) =>
    measure({ ...ref, mask }, { rows: 41 }).map(({ spans }): [number, number] | null =>
      spans.length ? [spans[0][0], spans[spans.length - 1][1]] : null,
    );
  const image = outline(ref.mask);
  const mine = outline(model);
  const gap = (i: number) => {
    const [a, b] = [image[i], mine[i]];
    if (a && b) return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
    const only = a ?? b;
    return only ? only[1] - only[0] : 0;
  };
  const worst = image
    .map((_, i) => i)
    .filter((i) => gap(i) >= 1)
    .sort((a, b) => gap(b) - gap(a))
    .slice(0, 8)
    .map((i) => ({ y: i * 2.5, image: image[i], model: mine[i] }));
  return { score: both / either, worst, model };
}
