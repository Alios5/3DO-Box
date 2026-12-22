// Units: the character is 100 units tall, y = 0 at the feet, x = 0 on the axis of the head.

export type ViewName = 'front' | 'side' | 'back';
export const VIEWS: ViewName[] = ['front', 'side', 'back'];

export interface Silhouette {
  mask: Uint8Array;
  width: number;
  height: number;
  /** First and last (exclusive) rows of the character, in pixels. */
  top: number;
  bottom: number;
  /** Pixel column where x = 0. */
  axis: number;
  /** Pixels per unit. */
  scale: number;
  /** The character touches the edge of the image, so it is probably cut. */
  cropped: boolean;
}

const TOLERANCE = 32;

function borderPixels(w: number, h: number): number[] {
  const out: number[] = [];
  for (let x = 0; x < w; x++) out.push(x, (h - 1) * w + x);
  for (let y = 1; y < h - 1; y++) out.push(y * w, y * w + w - 1);
  return out;
}

const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1];

/** Fills `out` with 1 for every pixel connected to `seeds` through `open` pixels; returns them. */
function flood(seeds: number[], open: (i: number) => boolean, out: Uint8Array, w: number): number[] {
  const stack: number[] = [];
  const push = (i: number) => {
    if (out[i] || !open(i)) return;
    out[i] = 1;
    stack.push(i);
  };
  seeds.forEach(push);
  // The stack is read as a queue so that it ends up listing the whole region.
  for (let n = 0; n < stack.length; n++) {
    const i = stack[n];
    const x = i % w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (i >= w) push(i - w);
    if (i + w < out.length) push(i + w);
  }
  return stack;
}

/** 1 where the character is. Uses transparency when there is some, otherwise a plain background. */
export function extractMask(rgba: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const border = borderPixels(w, h);
  const mask = new Uint8Array(w * h);
  if (border.filter((i) => rgba[i * 4 + 3] < 128).length > border.length / 2) {
    for (let i = 0; i < mask.length; i++) mask[i] = rgba[i * 4 + 3] >= 128 ? 1 : 0;
  } else {
    const bg = [0, 1, 2].map((c) => median(border.map((i) => rgba[i * 4 + c])));
    const isBackground = (i: number) =>
      Math.hypot(rgba[i * 4] - bg[0], rgba[i * 4 + 1] - bg[1], rgba[i * 4 + 2] - bg[2]) < TOLERANCE;
    // shortcut: background fully enclosed by the character (hand on hip) counts as character; use a transparent PNG
    const background = new Uint8Array(w * h);
    flood(border, isBackground, background, w);
    for (let i = 0; i < mask.length; i++) mask[i] = background[i] ? 0 : 1;
  }

  // Drop specks: they would stretch the measured height.
  const seen = new Uint8Array(w * h);
  const regions: number[][] = [];
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] && !seen[i]) regions.push(flood([i], (j) => mask[j] === 1, seen, w));
  }
  const largest = regions.reduce((max, r) => Math.max(max, r.length), 0);
  for (const r of regions) if (r.length < largest * 0.002) for (const i of r) mask[i] = 0;
  return mask;
}

function rowBounds(mask: Uint8Array, w: number, y: number): [number, number] | null {
  const row = mask.subarray(y * w, (y + 1) * w);
  const left = row.indexOf(1);
  return left < 0 ? null : [left, row.lastIndexOf(1) + 1];
}

export function silhouette(mask: Uint8Array, width: number, height: number): Silhouette {
  const first = mask.indexOf(1);
  if (first < 0) throw new Error('Aucun personnage trouvé : il faut un fond uni ou transparent.');
  const top = Math.floor(first / width);
  const bottom = Math.floor(mask.lastIndexOf(1) / width) + 1;
  let cropped = top === 0 || bottom === height;
  // The head gives the axis: arms, props and skirts make the full width lopsided.
  const centers: number[] = [];
  for (let y = top; y < bottom; y++) {
    const b = rowBounds(mask, width, y);
    if (!b) continue;
    if (b[0] === 0 || b[1] === width) cropped = true;
    if (y < top + (bottom - top) * 0.15 || y === top) centers.push((b[0] + b[1]) / 2);
  }
  return { mask, width, height, top, bottom, axis: median(centers), scale: (bottom - top) / 100, cropped };
}

export interface MeasuredRow {
  y: number;
  /** [left, right] of each separate piece on this row, from left to right. */
  spans: [number, number][];
}

const round = (n: number) => Math.round(n * 10) / 10;

export function measure(
  s: Silhouette,
  { y0 = 0, y1 = 100, rows = 21, x0 = -Infinity, x1 = Infinity } = {},
): MeasuredRow[] {
  const out: MeasuredRow[] = [];
  for (let n = 0; n < rows; n++) {
    const y = rows === 1 ? (y0 + y1) / 2 : y0 + ((y1 - y0) * n) / (rows - 1);
    const py = Math.min(s.bottom - 1, Math.max(s.top, Math.floor(s.bottom - y * s.scale)));
    const from = Math.max(0, Math.round(s.axis + x0 * s.scale));
    const to = Math.min(s.width, Math.round(s.axis + x1 * s.scale));
    const spans: [number, number][] = [];
    for (let x = from, start = -1; x <= to; x++) {
      const on = x < to && s.mask[py * s.width + x] === 1;
      if (on && start < 0) start = x;
      if (!on && start >= 0) {
        spans.push([round((start - s.axis) / s.scale), round((x - s.axis) / s.scale)]);
        start = -1;
      }
    }
    out.push({ y: round(y), spans });
  }
  return out;
}
