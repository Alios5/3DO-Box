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

/** How the background is crossed: `far` from its colour, `across` and `down` per step, with a brush of radius `brush`. */
export interface Pass {
  far: number;
  across: number;
  down: number;
  brush: number;
}
// Sizes are for an image of 1024 px. The wide brush crosses the shadow on the ground, which gets
// darker towards the feet. The thin one then reaches the narrow places, but stops at the faintest
// edge: white clothes on a white background differ by a few levels only.
const WIDE: Pass = { far: 130, across: 14, down: 22, brush: 10 };
const THIN: Pass = { far: 90, across: 6, down: 6, brush: 3 };
/** How much the background may vary next to an edge. */
const NOISE = 10;

/** 1 for each pixel that has one marked in `from` within `radius`, in a square. */
function grow(from: Uint8Array, radius: number, w: number, h: number): Uint8Array {
  const spread = (source: Uint8Array, lines: number, length: number, line: number, step: number) => {
    const out = new Uint8Array(source.length);
    for (let l = 0; l < lines; l++) {
      for (let n = 0, left = 0; n < length + radius; n++) {
        if (n < length && source[l * line + n * step]) left = 2 * radius + 1;
        if (left > 0 && n >= radius) out[l * line + (n - radius) * step] = 1;
        left--;
      }
    }
    return out;
  };
  return spread(spread(from, h, w, w, 1), w, h, 1, w);
}

/** 1 where a plain background is, even with a soft shadow on it. */
export function findBackground(rgba: Uint8ClampedArray, w: number, h: number, border: number[], wide = WIDE, thin = THIN): Uint8Array {
  const plain = [0, 1, 2].map((c) => median(border.map((i) => rgba[i * 4 + c])));
  const unit = Math.max(w, h) / 1024;
  const reach = Math.max(1, Math.round(2 * unit));
  const at = (x: number, y: number) => Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x));

  // The average of 9 pixels hides the noise.
  const smooth = new Float32Array(w * h * 3);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const j = at(x + dx, y + dy) * 4;
        smooth[i * 3] += rgba[j] / 9;
        smooth[i * 3 + 1] += rgba[j + 1] / 9;
        smooth[i * 3 + 2] += rgba[j + 2] / 9;
      }
    }
  }
  /** Squared distances between colours: square roots would take most of the time. */
  const square = (r: number, g: number, b: number) => r * r + g * g + b * b;
  const gap = (i: number, j: number) => square(smooth[i * 3] - smooth[j * 3], smooth[i * 3 + 1] - smooth[j * 3 + 1], smooth[i * 3 + 2] - smooth[j * 3 + 2]);
  const distance = (i: number, r: number, g: number, b: number) => square(rgba[i * 4] - r, rgba[i * 4 + 1] - g, rgba[i * 4 + 2] - b);

  const cross = ({ far, across, down, brush }: Pass, seeds: number[]) => {
    const wall = new Uint8Array(w * h);
    for (let y = 0, i = 0; y < h; y++) {
      for (let x = 0; x < w; x++, i++) {
        if (
          distance(i, plain[0], plain[1], plain[2]) > far * far
          || gap(at(x - reach, y), at(x + reach, y)) > across * across
          || gap(at(x, y - reach), at(x, y + reach)) > down * down
        ) wall[i] = 1;
      }
    }
    const blocked = grow(wall, Math.max(1, Math.round(brush * unit)), w, h);
    return { wall, reached: flood(seeds, (i) => !blocked[i], new Uint8Array(w * h), w) };
  };
  const shadows = cross(wide, border).reached;
  const { wall, reached: narrow } = cross(thin, border.concat(shadows));
  const reached = shadows.concat(narrow);

  // The brush stays away from the edges: the background goes on up to them, with the colour it had nearby.
  const background = new Uint8Array(w * h);
  for (const i of reached) background[i] = 1;
  const steps = 2 * (Math.max(1, Math.round(thin.brush * unit)) + reach + 1);
  const origins = new Int32Array(w * h);
  let front = reached.filter((i) => {
    origins[i] = i;
    return !background[i - 1] || !background[i + 1] || !background[i - w] || !background[i + w];
  });
  for (let n = 0; n < steps && front.length; n++) {
    const next: number[] = [];
    for (const i of front) {
      const x = i % w;
      const y = (i - x) / w;
      const o = origins[i] * 3;
      for (const j of [at(x - 1, y), at(x + 1, y), at(x, y - 1), at(x, y + 1)]) {
        if (background[j] || (wall[j] && distance(j, smooth[o], smooth[o + 1], smooth[o + 2]) > NOISE * NOISE)) continue;
        background[j] = 1;
        origins[j] = origins[i];
        next.push(j);
      }
    }
    front = next;
  }
  return background;
}

/** 1 where the character is. Uses transparency when there is some, otherwise a plain background. */
export function extractMask(rgba: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const border = borderPixels(w, h);
  const mask = new Uint8Array(w * h);
  if (border.filter((i) => rgba[i * 4 + 3] < 128).length > border.length / 2) {
    for (let i = 0; i < mask.length; i++) mask[i] = rgba[i * 4 + 3] >= 128 ? 1 : 0;
  } else {
    // shortcut: background fully enclosed by the character (hand on hip) counts as character; use a transparent PNG
    const background = findBackground(rgba, w, h, border);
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
