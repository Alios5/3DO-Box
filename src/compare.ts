import type { Part } from './shapes.ts';
import { measure, type Silhouette, type ViewName } from './silhouette.ts';

/** Draws the model flat in the frame of a reference image, so both can be compared pixel by pixel. */
export function projectModel(parts: Part[], view: ViewName, frame: Silhouette): Uint8Array {
  const { width: w, height: h, axis, bottom, scale } = frame;
  const mask = new Uint8Array(w * h);
  // The profile looks to the right of the image, so +z goes right.
  const across = { front: [0, 1], side: [2, 1], back: [0, -1] }[view];
  for (const { positions: p, indices } of parts) {
    for (let t = 0; t < indices.length; t += 3) {
      const xs: number[] = [];
      const ys: number[] = [];
      for (let k = 0; k < 3; k++) {
        const i = indices[t + k] * 3;
        xs.push(axis + p[i + across[0]] * across[1] * scale);
        ys.push(bottom - p[i + 1] * scale);
      }
      const area = (xs[1] - xs[0]) * (ys[2] - ys[0]) - (xs[2] - xs[0]) * (ys[1] - ys[0]);
      if (area === 0) continue;
      const yEnd = Math.min(h - 1, Math.floor(Math.max(...ys)));
      const xEnd = Math.min(w - 1, Math.floor(Math.max(...xs)));
      for (let y = Math.max(0, Math.floor(Math.min(...ys))); y <= yEnd; y++) {
        for (let x = Math.max(0, Math.floor(Math.min(...xs))); x <= xEnd; x++) {
          let inside = true;
          for (let k = 0; k < 3 && inside; k++) {
            const j = (k + 1) % 3;
            inside = ((xs[j] - xs[k]) * (y + 0.5 - ys[k]) - (ys[j] - ys[k]) * (x + 0.5 - xs[k])) * area >= 0;
          }
          if (inside) mask[y * w + x] = 1;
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
