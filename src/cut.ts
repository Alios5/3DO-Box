// Takes an imported model apart: its separate pieces, flat cuts, closed holes and thick clothes.
import { cross, ears, sub, weld, type Vec3 } from './mesh.ts';
import type { Pale, Part, Picture, Surface } from './shapes.ts';

/** A corner of a triangle always comes with its place on the image, and its colour if it has one. */
type Skinned = Pick<Part, 'positions' | 'normals' | 'indices' | 'color' | 'surface'>;

export interface Piece {
  /** Which shape of the model it belongs to. */
  part: number;
  triangles: Uint32Array;
}
/** The side of a plane to keep: the one that `towards` points to, from the point `at`. */
export interface Plane {
  at: Vec3;
  towards: Vec3;
}
export interface Triangle {
  x: number;
  y: number;
  z: number;
  /** The direction it faces. */
  nx: number;
  ny: number;
  nz: number;
  /** Its colour, from 0 to 255. */
  r: number;
  g: number;
  b: number;
}

const SAMPLES = 2000;
/** Beyond this, a hole is closed around its middle: finding the best triangles would take too long. */
const MAX_LOOP = 1500;
const TOUCH = 1e-4;
/** How many times the edges along a cut can be halved. */
const MAX_PASSES = 8;
const MAX_REFINED = 300_000;

const rgb = (color: string) => [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16) / 255) as Vec3;

/** The colour of a vertex as displayed, each channel from 0 to 1. */
export function colorAt({ color, surface }: Pick<Part, 'color' | 'surface'>, i: number): Vec3 {
  const tint = rgb(surface?.tint ?? color);
  if (!surface) return tint;
  const { uvs, colors, pixels } = surface;
  let at = -1;
  if (uvs && pixels) {
    const { width, height } = pixels;
    const [u, v] = [uvs[i * 2], uvs[i * 2 + 1]];
    at = (Math.min(height - 1, Math.floor((v - Math.floor(v)) * height)) * width + Math.min(width - 1, Math.floor((u - Math.floor(u)) * width))) * 4;
  }
  return tint.map((v, k) => v * (at < 0 ? 1 : pixels!.data[at + k] / 255) * (colors ? colors[i * 4 + k] ** (1 / 2.2) : 1)) as Vec3;
}

/** The usual colour of a shape, seen from some of its vertices. */
export function colorOf(part: Pick<Part, 'color' | 'surface' | 'indices'>): string {
  const { indices } = part;
  const step = Math.max(1, Math.floor(indices.length / SAMPLES));
  const sum = [0, 0, 0];
  let total = 0;
  for (let t = 0; t < indices.length; t += step, total++) colorAt(part, indices[t]).forEach((v, k) => (sum[k] += v));
  return `#${sum.map((v) => Math.round((v / Math.max(1, total)) * 255).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * The surfaces of a model that don't touch each other, the largest first within each shape. With `folds`, a
 * surface is also parted along its hollow folds, where it turns inwards by more than this many degrees: that
 * is where a sleeve meets a cuff, or a lock of hair the head.
 */
export function piecesOf(parts: Pick<Part, 'positions' | 'indices'>[], folds?: number): Piece[] {
  return parts.flatMap(({ positions, indices }, part) => {
    const first = weld(positions);
    const root = folds === undefined ? first.slice() : new Uint32Array(indices.length / 3);
    const find = (v: number) => {
      while (root[v] !== v) v = root[v] = root[root[v]];
      return v;
    };
    if (folds === undefined) {
      for (let t = 0; t < indices.length; t += 3) {
        const a = find(first[indices[t]]);
        root[find(first[indices[t + 1]])] = a;
        root[find(first[indices[t + 2]])] = a;
      }
    } else {
      // Here the triangles are what is joined, across the edges that are not hollow.
      for (let i = 0; i < root.length; i++) root[i] = i;
      joinFlat(positions, indices, first, folds, (a, b) => (root[find(a)] = find(b)));
    }
    const groups = new Map<number, number[]>();
    for (let t = 0; t < indices.length; t += 3) {
      const key = folds === undefined ? find(first[indices[t]]) : find(t / 3);
      const group = groups.get(key);
      if (group) group.push(t / 3);
      else groups.set(key, [t / 3]);
    }
    return [...groups.values()].sort((a, b) => b.length - a.length || a[0] - b[0]).map((list) => ({ part, triangles: Uint32Array.from(list) }));
  });
}

/** Calls `join` for each pair of neighbour triangles, unless the edge between them is a hollow fold. */
function joinFlat(p: Float32Array, indices: Uint32Array, first: Uint32Array, folds: number, join: (a: number, b: number) => void) {
  const count = p.length / 3;
  const point = (i: number): Vec3 => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
  const flat = Array.from({ length: indices.length / 3 }, (_, t) => {
    const [a, b, c] = [0, 1, 2].map((k) => point(indices[t * 3 + k]));
    const n = cross(sub(b, a), sub(c, a));
    const length = Math.hypot(...n) || 1;
    return { n: n.map((v) => v / length) as Vec3, middle: a.map((v, k) => (v + b[k] + c[k]) / 3) as Vec3 };
  });
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const limit = Math.cos((folds * Math.PI) / 180);
  const seen = new Map<number, number>();
  for (let i = 0; i < indices.length; i++) {
    const t = Math.floor(i / 3);
    const [a, b] = [first[indices[i]], first[indices[i % 3 === 2 ? i - 2 : i + 1]]];
    const key = Math.min(a, b) * count + Math.max(a, b);
    const other = seen.get(key);
    seen.set(key, t);
    if (other === undefined) continue;
    const [s, u] = [flat[other], flat[t]];
    if (dot(s.n, u.n) < limit && dot(sub(u.middle, s.middle), s.n) > 0) continue;
    join(other, t);
  }
}

/** Vertices that can be added to one by one. */
function builder({ surface }: Skinned) {
  const [positions, normals, uvs, colors, indices]: number[][] = [[], [], [], [], []];
  const push = (values: ArrayLike<number>, from: number, size: number, to: number[]) => {
    for (let k = 0; k < size; k++) to.push(values[from * size + k]);
  };
  return {
    indices,
    copy(source: Skinned, i: number) {
      push(source.positions, i, 3, positions);
      push(source.normals, i, 3, normals);
      if (surface?.uvs) push(source.surface!.uvs!, i, 2, uvs);
      if (surface?.colors) push(source.surface!.colors!, i, 4, colors);
      return positions.length / 3 - 1;
    },
    set(i: number, position: ArrayLike<number>, normal: ArrayLike<number>) {
      for (let k = 0; k < 3; k++) [positions[i * 3 + k], normals[i * 3 + k]] = [position[k], normal[k]];
    },
    /** Moves a vertex along the way to another one. */
    blend(i: number, source: Skinned, j: number, s: number) {
      const mix = (to: number[], values: ArrayLike<number>, size: number) => {
        for (let k = 0; k < size; k++) to[i * size + k] += (values[j * size + k] - to[i * size + k]) * s;
      };
      mix(positions, source.positions, 3);
      mix(normals, source.normals, 3);
      const length = Math.hypot(normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]) || 1;
      for (let k = 0; k < 3; k++) normals[i * 3 + k] /= length;
      if (surface?.uvs) mix(uvs, source.surface!.uvs!, 2);
      if (surface?.colors) mix(colors, source.surface!.colors!, 4);
    },
    done<T extends Skinned>(source: T): T {
      const worn: Surface | undefined = surface && {
        ...surface, uvs: surface.uvs && new Float32Array(uvs), colors: surface.colors && new Float32Array(colors),
      };
      return { ...source, positions: new Float32Array(positions), normals: new Float32Array(normals), indices: new Uint32Array(indices), surface: worn };
    },
  };
}

/** Keeps some triangles, and only the vertices that they use. */
export function pick<T extends Skinned>(source: T, triangles: Iterable<number>): T {
  const out = builder(source);
  const places = new Map<number, number>();
  for (const t of triangles) {
    for (let k = 0; k < 3; k++) {
      const v = source.indices[t * 3 + k];
      let place = places.get(v);
      if (place === undefined) places.set(v, (place = out.copy(source, v)));
      out.indices.push(place);
    }
  }
  return out.done(source);
}

/** Those of these triangles that suit `where`. */
export function suiting(source: Skinned, triangles: Iterable<number>, where: (triangle: Triangle) => boolean): number[] {
  const { positions: p, indices } = source;
  const kept: number[] = [];
  for (const t of triangles) {
    const v = [0, 1, 2].map((k) => indices[t * 3 + k]);
    const [a, b, c] = v.map((i): Vec3 => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]);
    const [x, y, z] = [0, 1, 2].map((k) => (a[k] + b[k] + c[k]) / 3);
    const n = cross(sub(b, a), sub(c, a));
    const length = Math.hypot(...n) || 1;
    const shades = v.map((i) => colorAt(source, i));
    const [r, g, blue] = [0, 1, 2].map((k) => ((shades[0][k] + shades[1][k] + shades[2][k]) / 3) * 255);
    if (where({ x, y, z, nx: n[0] / length, ny: n[1] / length, nz: n[2] / length, r, g, b: blue })) kept.push(t);
  }
  return kept;
}

/** A cut of any form: positive on the side to keep, and about the distance to the line of the cut. */
export type Curve = (x: number, y: number, z: number) => number;

/**
 * Makes the triangles smaller along a cut that is not flat, for its edge to be smooth. Whether an edge is
 * split only depends on that edge, so neighbours stay joined, and both sides of the cut get the same points.
 */
export function refine<T extends Skinned>(source: T, curve: Curve, detail: number): T {
  let mesh = source;
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const { positions: p, indices } = mesh;
    const first = weld(p);
    // The curve of a script can be slow: it is asked once for each place.
    const heights = new Float64Array(p.length / 3);
    for (let i = 0; i < heights.length; i++) if (first[i] === i) heights[i] = curve(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
    const splits = new Map<number, boolean>();
    const long = (i: number, j: number) => {
      const [a, b] = [Math.min(first[i], first[j]), Math.max(first[i], first[j])];
      const key = a * heights.length + b;
      let split = splits.get(key);
      if (split === undefined) {
        const [x, y, z, u, v, w] = [p[a * 3], p[a * 3 + 1], p[a * 3 + 2], p[b * 3], p[b * 3 + 1], p[b * 3 + 2]];
        const length = Math.sqrt((u - x) ** 2 + (v - y) ** 2 + (w - z) ** 2);
        split = length > detail && (heights[a] * heights[b] <= 0 || Math.min(Math.abs(heights[a]), Math.abs(heights[b])) < length || Math.abs(curve((x + u) / 2, (y + v) / 2, (z + w) / 2)) < length);
        splits.set(key, split);
      }
      return split;
    };
    const out = builder(mesh);
    const places = new Map<number, number>();
    const old = (v: number) => {
      let place = places.get(v);
      if (place === undefined) places.set(v, (place = out.copy(mesh, v)));
      return place;
    };
    const middles = new Map<number, number>();
    const middle = (i: number, j: number) => {
      const [a, b] = first[i] < first[j] ? [i, j] : [j, i];
      const key = a * heights.length + b;
      let place = middles.get(key);
      if (place === undefined) {
        place = out.copy(mesh, a);
        out.blend(place, mesh, b, 0.5);
        middles.set(key, place);
      }
      return place;
    };
    let changed = false;
    for (let t = 0; t < indices.length; t += 3) {
      const v = [indices[t], indices[t + 1], indices[t + 2]];
      const cuts = [0, 1, 2].map((k) => long(v[k], v[(k + 1) % 3]));
      const n = cuts.filter(Boolean).length;
      if (!n) {
        out.indices.push(...v.map(old));
        continue;
      }
      changed = true;
      // Turned so that the first edge is split, and the last one is not unless all are.
      let k = 0;
      while (!cuts[k] || (n < 3 && cuts[(k + 2) % 3])) k++;
      const [a, b, c] = [v[k], v[(k + 1) % 3], v[(k + 2) % 3]];
      const ab = middle(a, b);
      if (n === 1) out.indices.push(old(a), ab, old(c), ab, old(b), old(c));
      else {
        const bc = middle(b, c);
        if (n === 2) out.indices.push(ab, old(b), bc, old(a), ab, bc, old(a), bc, old(c));
        else {
          const ca = middle(c, a);
          out.indices.push(old(a), ab, ca, ab, old(b), bc, ca, bc, old(c), ab, bc, ca);
        }
      }
    }
    if (!changed) return mesh;
    mesh = out.done(mesh);
    if (mesh.positions.length / 3 > MAX_REFINED) throw new Error('Une coupe demande trop de triangles : augmente "detail".');
  }
  return mesh;
}

/** From a colour as displayed to an amount of light. */
export const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
/** How many times each healed point takes the mean of its neighbours, at most. */
const MAX_ROUNDS = 600;
/** How many points of its edge give a healed place its form. */
const EDGE_POINTS = 32;

/** Solves a set of linear equations, each a row that ends with its result. */
function solve(rows: number[][]): number[] {
  const n = rows.length;
  for (let i = 0; i < n; i++) {
    let best = i;
    for (let k = i; k < n; k++) if (Math.abs(rows[k][i]) > Math.abs(rows[best][i])) best = k;
    [rows[i], rows[best]] = [rows[best], rows[i]];
    if (Math.abs(rows[i][i]) < 1e-9) return Array(n).fill(0);
    for (let k = 0; k < n; k++) {
      if (k === i) continue;
      const f = rows[k][i] / rows[i][i];
      if (f) for (let c = i; c <= n; c++) rows[k][c] -= f * rows[i][c];
    }
  }
  return rows.map((row, i) => row[n] / row[i]);
}

/** The smoothest surface through some points: how high it is at any place, seen along `up`. */
function sheet(points: Vec3[], up: Vec3) {
  const side = cross(Math.abs(up[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], up);
  const width = Math.hypot(...side);
  const u = side.map((v) => v / width) as Vec3;
  const v = cross(up, u);
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const bend = (r2: number) => (r2 > 1e-12 ? r2 * Math.log(r2) : 0);
  const flat = points.map((p) => [dot(p, u), dot(p, v)]);
  const n = points.length;
  const rows = flat.map(([a, b], i) => [...flat.map(([c, d]) => bend((a - c) ** 2 + (b - d) ** 2)), 1, a, b, dot(points[i], up)]);
  for (const k of [0, 1, 2]) rows.push([...flat.map(([a, b]) => [1, a, b][k]), 0, 0, 0, 0]);
  const w = solve(rows);
  return (p: Vec3): Vec3 => {
    const [a, b] = [dot(p, u), dot(p, v)];
    const height = flat.reduce((sum, [c, d], i) => sum + w[i] * bend((a - c) ** 2 + (b - d) ** 2), w[n] + w[n + 1] * a + w[n + 2] * b);
    const rise = height - dot(p, up);
    return p.map((c, k) => c + up[k] * rise) as Vec3;
  };
}

/** The points next to each hidden one, and how to fill the hidden ones with values from around them. */
function spreading(indices: Uint32Array, first: Uint32Array, hidden: Uint8Array) {
  const count = hidden.length;
  const near = new Map<number, Set<number>>();
  for (let t = 0; t < indices.length; t++) {
    const [a, b] = [first[indices[t]], first[indices[t % 3 === 2 ? t - 2 : t + 1]]];
    for (const [from, to] of [[a, b], [b, a]]) {
      if (!hidden[from]) continue;
      if (!near.has(from)) near.set(from, new Set());
      near.get(from)!.add(to);
    }
  }
  const around = new Map([...near].map(([i, list]) => [i, Uint32Array.from(list)]));

  /** Values that come in from the edge, one row of points at a time, then even out. */
  const spread = (values: Float32Array, size: number, width: number) => {
    const known = Uint8Array.from(hidden, (v) => 1 - v);
    let left = [...around.keys()];
    while (left.length) {
      const found = left.filter((i) => around.get(i)!.some((n) => known[n]));
      if (!found.length) break;
      const means = found.map((i) => {
        const from = around.get(i)!.filter((n) => known[n]);
        return Array.from({ length: width }, (_, k) => from.reduce((sum, n) => sum + values[n * size + k], 0) / from.length);
      });
      found.forEach((i, at) => {
        values.set(means[at], i * size);
        known[i] = 1;
      });
      left = left.filter((i) => !known[i]);
    }
    const list = [...around].filter(([i]) => known[i]);
    for (let round = 0, change = 1; round < MAX_ROUNDS && change > 1e-4; round++) {
      change = 0;
      for (const [i, from] of list) for (let k = 0; k < width; k++) {
        let sum = 0;
        for (let n = 0; n < from.length; n++) sum += values[from[n] * size + k];
        // A step a little too long gets there much sooner.
        const step = (sum / from.length - values[i * size + k]) * 1.85;
        values[i * size + k] += step;
        change = Math.max(change, Math.abs(step));
      }
    }
    for (let i = 0; i < count; i++) if (hidden[i] && first[i] !== i) values.copyWithin(i * size, first[i] * size, first[i] * size + width);
  };
  return { around, spread };
}

/** The light that each vertex sends back, its image included. */
function lights(surface: Surface, count: number): Float32Array {
  const plain = { color: '#ffffff', surface: { ...surface, tint: '#ffffff', colors: undefined } };
  const colors = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    colorAt(plain, i).forEach((v, k) => (colors[i * 4 + k] = linear(v) * (surface.colors ? surface.colors[i * 4 + k] : 1)));
    colors[i * 4 + 3] = surface.colors ? surface.colors[i * 4 + 3] : 1;
  }
  return colors;
}

/** How far from flat a spot of the image of relief may be, out of 255. */
const FLAT = 5;

/**
 * The brightest even spot of an image: where it is, and the light it sends back. With the image of relief, the
 * spot is also flat, or what takes its colour would be lit as if it leaned.
 */
export function brightest({ width, height, data }: Picture, relief?: Picture): Pale {
  if (relief && (relief.width !== width || relief.height !== height)) relief = undefined;
  let [best, at] = [-1, 0];
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    let least = 255;
    for (let i = 0; i < 9 && least > best; i++) {
      const p = ((y + Math.floor(i / 3) - 1) * width + x + (i % 3) - 1) * 4;
      least = Math.min(least, data[p], data[p + 1], data[p + 2]);
      if (relief && (Math.abs(relief.data[p] - 128) > FLAT || Math.abs(relief.data[p + 1] - 128) > FLAT)) least = -1;
    }
    if (least > best) [best, at] = [least, y * width + x];
  }
  if (best < 0 && relief) return brightest({ width, height, data });
  return { u: ((at % width) + 0.5) / width, v: (Math.floor(at / width) + 0.5) / height, light: [0, 1, 2].map((k) => Math.max(0.01, linear(data[at * 4 + k] / 255))) };
}

const pales = new WeakMap<Picture, Pale>();
/** The same spot for every shape that wears this image: it takes a while to find. */
function paleOf({ pale }: Surface, pixels: Picture): Pale {
  const found = pale ?? pales.get(pixels) ?? brightest(pixels);
  pales.set(pixels, found);
  return found;
}

/**
 * Takes a colour off a surface where `marks` is positive, and leaves its form alone: for a shadow painted along
 * a limb. Colours don't go through the seams, which part the surface with a sharp edge. The image stays on
 * everything else: only what is painted again moves to a pale spot of it, and gets one colour per point.
 */
export function repaint<T extends Skinned>(source: T, marks: Curve, detail: number, seams: (Plane | Curve)[] = []): T {
  let cells = [source];
  for (const seam of seams) {
    cells = cells.flatMap((cell) => {
      if (typeof seam !== 'function') return [clip(cell, seam), clip(cell, { at: seam.at, towards: seam.towards.map((v) => -v) as Vec3 })];
      const fine = refine(cell, seam, detail);
      return [clip(fine, seam), clip(fine, (x, y, z) => -seam(x, y, z))];
    }).filter((cell) => cell.indices.length);
  }
  const pale = source.surface?.pixels && source.surface.uvs && paleOf(source.surface, source.surface.pixels);
  let seen = false;
  const [positions, normals, uvs, colors, indices]: number[][] = [[], [], [], [], []];
  for (const cell of cells) {
    const mesh = refine(cell, (x, y, z) => Math.min(0, marks(x, y, z)), detail);
    const { positions: p, surface } = mesh;
    const count = p.length / 3;
    const first = weld(p);
    const hidden = Uint8Array.from({ length: count }, (_, i) => (marks(p[first[i] * 3], p[first[i] * 3 + 1], p[first[i] * 3 + 2]) > 0 ? 1 : 0));
    seen ||= hidden.includes(0);
    const light = surface ? lights(surface, count) : new Float32Array(count * 4);
    // Whatever has nothing around to take a colour from keeps its own.
    const known = Float32Array.from(hidden, (v) => 1 - v);
    const { spread } = spreading(mesh.indices, first, hidden);
    spread(light, 4, 3);
    spread(known, 1, 1);
    const places = new Map<number, number>();
    for (let t = 0; t < mesh.indices.length; t += 3) {
      const corners = mesh.indices.subarray(t, t + 3);
      const again = corners.some((v) => hidden[v] && known[v] > 0.5);
      for (const v of corners) {
        const key = v * 2 + (again ? 1 : 0);
        let place = places.get(key);
        if (place === undefined) {
          places.set(key, (place = positions.length / 3));
          for (let k = 0; k < 3; k++) {
            positions.push(p[v * 3 + k]);
            normals.push(mesh.normals[v * 3 + k]);
          }
          if (surface?.uvs) {
            // Not all at the very same spot, or the other images of the material would have no direction there.
            const { width, height } = surface.pixels ?? { width: 1, height: 1 };
            if (again && pale) uvs.push(pale.u + (p[v * 3] - p[v * 3 + 2]) / 200 / width, pale.v + p[v * 3 + 1] / 200 / height);
            else uvs.push(surface.uvs[v * 2], surface.uvs[v * 2 + 1]);
          }
          for (let k = 0; k < 4; k++) {
            if (again) colors.push(k < 3 && pale ? light[v * 4 + k] / pale.light[k] : light[v * 4 + k]);
            else colors.push(surface?.colors ? surface.colors[v * 4 + k] : 1);
          }
        }
        indices.push(place);
      }
    }
  }
  if (!seen) throw new Error('"repaint" couvre toute la forme : il faut un peu de peau autour.');
  const { surface } = source;
  return {
    ...source, positions: new Float32Array(positions), normals: new Float32Array(normals), indices: new Uint32Array(indices),
    surface: surface && { ...surface, uvs: surface.uvs && new Float32Array(uvs), colors: new Float32Array(colors) },
  };
}

/**
 * Gives a colour of its own to a whole surface, or to the places where `where` is positive, with a sharp edge:
 * the stripes of a lock of hair, or a logo. As for `repaint`, the rest keeps its image.
 */
export function paint<T extends Skinned>(source: T, color: string, where: Curve | undefined, detail: number): T {
  const fine = where && refine(source, where, detail);
  const cells: [T, boolean][] = fine ? [[clip(fine, (x, y, z) => -where(x, y, z)), false], [clip(fine, where), true]] : [[source, true]];
  const old = source.surface;
  const pale = old?.pixels && old.uvs && paleOf(old, old.pixels);
  const tint = rgb(old?.tint ?? '#ffffff').map(linear);
  const light = rgb(color).map((v, k) => linear(v) / Math.max(1e-4, pale ? pale.light[k] * tint[k] : tint[k]));
  const { width, height } = old?.pixels ?? { width: 1, height: 1 };
  const [positions, normals, uvs, colors, indices]: number[][] = [[], [], [], [], []];
  for (const [{ positions: p, normals: n, indices: list, surface }, mine] of cells) {
    const start = positions.length / 3;
    for (const v of p) positions.push(v);
    for (const v of n) normals.push(v);
    for (const v of list) indices.push(start + v);
    for (let i = 0; i < p.length / 3; i++) {
      if (surface?.uvs) {
        if (mine && pale) uvs.push(pale.u + (p[i * 3] - p[i * 3 + 2]) / 200 / width, pale.v + p[i * 3 + 1] / 200 / height);
        else uvs.push(surface.uvs[i * 2], surface.uvs[i * 2 + 1]);
      }
      if (mine) colors.push(...light, 1);
      else for (let k = 0; k < 4; k++) colors.push(surface?.colors ? surface.colors[i * 4 + k] : 1);
    }
  }
  return {
    ...source, positions: new Float32Array(positions), normals: new Float32Array(normals), indices: new Uint32Array(indices),
    surface: old && { ...old, uvs: old.uvs && new Float32Array(uvs), colors: new Float32Array(colors) },
  };
}

/**
 * Takes a drawing off a surface, such as the eyes or the mouth of a face: where `marks` is positive, the skin
 * around comes and meets, with its colours and its form. The image cannot be changed for one shape alone, so
 * its colours go to the points of the surface instead, which has to be fine enough for them.
 */
export function heal<T extends Skinned>(source: T, marks: Curve, detail: number): T {
  const mesh = refine(source, () => 0, detail);
  const { positions: p, normals, indices, surface } = mesh;
  const count = p.length / 3;
  const first = weld(p);
  const hidden = Uint8Array.from({ length: count }, (_, i) => (marks(p[first[i] * 3], p[first[i] * 3 + 1], p[first[i] * 3 + 2]) > 0 ? 1 : 0));
  if (!hidden.includes(0)) throw new Error('"heal" couvre toute la forme : il faut un peu de peau autour.');
  const { around, spread } = spreading(indices, first, hidden);

  // The form: each place gets the smoothest surface that passes through its edge.
  const [positions, facing] = [p.slice(), normals.slice()];
  const waiting = new Set(around.keys());
  for (const start of around.keys()) {
    if (!waiting.delete(start)) continue;
    const place = [start];
    const edge = new Set<number>();
    for (const i of place) for (const n of around.get(i)!) {
      if (!hidden[n]) edge.add(n);
      else if (waiting.delete(n)) place.push(n);
    }
    const ring = [...edge];
    if (ring.length < 6) continue;
    const up: Vec3 = [0, 0, 0];
    for (const i of ring) for (let k = 0; k < 3; k++) up[k] += normals[i * 3 + k];
    const length = Math.hypot(...up);
    if (length < 1e-6) continue;
    const direction = up.map((v) => v / length) as Vec3;
    // Taken in order around the place, for the ones that are kept to be spread along its edge.
    const at = (i: number): Vec3 => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
    const middle = [0, 1, 2].map((k) => ring.reduce((sum, i) => sum + p[i * 3 + k], 0) / ring.length) as Vec3;
    const from = sub(at(ring[0]), middle);
    const across = cross(direction, from);
    const angle = (i: number) => { const d = sub(at(i), middle); return Math.atan2(d[0] * across[0] + d[1] * across[1] + d[2] * across[2], d[0] * from[0] + d[1] * from[1] + d[2] * from[2]); };
    const sorted = ring.map((i) => [angle(i), i]).sort((a, b) => a[0] - b[0]);
    const step = Math.max(1, sorted.length / EDGE_POINTS);
    // The skin also arrives with its slope: a second point is taken a little further out, the way it faces.
    const kept = Array.from({ length: Math.floor(sorted.length / step) }, (_, i) => sorted[Math.floor(i * step)][1]).flatMap((i) => {
      const n = [0, 1, 2].map((k) => normals[i * 3 + k]);
      const out = sub(at(i), middle);
      const slope = (out[0] * n[0] + out[1] * n[1] + out[2] * n[2]) / (n[0] ** 2 + n[1] ** 2 + n[2] ** 2 || 1);
      return [at(i), at(i).map((v, k) => v + (out[k] - n[k] * slope) * 0.25) as Vec3];
    });
    const lay = sheet(kept, direction);
    for (const i of place) positions.set(lay(at(i)), i * 3);
  }
  for (let i = 0; i < count; i++) if (hidden[i] && first[i] !== i) positions.copyWithin(i * 3, first[i] * 3, first[i] * 3 + 3);
  spread(facing, 3, 3);
  for (let i = 0; i < count; i++) if (hidden[i]) {
    const length = Math.hypot(facing[i * 3], facing[i * 3 + 1], facing[i * 3 + 2]) || 1;
    for (let k = 0; k < 3; k++) facing[i * 3 + k] /= length;
  }
  const healed = { ...mesh, positions, normals: facing };
  if (!surface) return healed;

  const colors = lights(surface, count);
  spread(colors, 4, 3);
  return { ...healed, surface: { ...surface, colors, pixels: undefined, bare: true } };
}

/** Cuts along a plane or a curve, straight through the triangles, and keeps one side. */
export function clip<T extends Skinned>(source: T, side: Plane | Curve): T {
  const { positions: p, indices } = source;
  const first = weld(p);
  const flat = ({ at, towards }: Plane): Curve => {
    const length = Math.hypot(...towards);
    return (x, y, z) => ((x - at[0]) * towards[0] + (y - at[1]) * towards[1] + (z - at[2]) * towards[2]) / length;
  };
  const height = typeof side === 'function' ? side : flat(side);
  const heights = new Float64Array(p.length / 3).map((_, i) => {
    const v = first[i] * 3;
    const d = height(p[v], p[v + 1], p[v + 2]);
    return Math.abs(d) < TOUCH ? 0 : d;
  });
  const out = builder(source);
  const places = new Map<number, number>();
  const old = (v: number) => {
    let place = places.get(v);
    if (place === undefined) places.set(v, (place = out.copy(source, v)));
    return place;
  };
  const crossings = new Map<string, number>();
  const crossing = (a: number, b: number) => {
    // Always in the same order, so that both sides of a seam of the image give exactly the same point.
    const [from, to] = first[a] < first[b] ? [a, b] : [b, a];
    const key = `${from},${to}`;
    let place = crossings.get(key);
    if (place === undefined) {
      place = out.copy(source, from);
      out.blend(place, source, to, heights[from] / (heights[from] - heights[to]));
      crossings.set(key, place);
    }
    return place;
  };
  for (let t = 0; t < indices.length; t += 3) {
    const v = [indices[t], indices[t + 1], indices[t + 2]];
    // A triangle lying on the plane belongs to neither side: closing the cut puts one back.
    if (!v.some((i) => heights[i] > 0)) continue;
    const corners: number[] = [];
    v.forEach((a, k) => {
      const b = v[(k + 1) % 3];
      if (heights[a] >= 0) corners.push(old(a));
      if (heights[a] * heights[b] < 0) corners.push(crossing(a, b));
    });
    for (let k = 1; k < corners.length - 1; k++) out.indices.push(corners[0], corners[k], corners[k + 1]);
  }
  return out.done(source);
}

/** The edges of a surface that have no neighbour, as pairs of vertices in the direction of their triangle. */
export function openEdges({ positions, indices }: Skinned, first = weld(positions)): { a: number; b: number; inside: number }[] {
  const count = positions.length / 3;
  const ways = new Map<number, number>();
  const visit = (each: (a: number, b: number, t: number, k: number) => void) => {
    for (let t = 0; t < indices.length; t += 3) for (let k = 0; k < 3; k++) each(indices[t + k], indices[t + ((k + 1) % 3)], t, k);
  };
  visit((a, b) => {
    const key = first[a] * count + first[b];
    ways.set(key, (ways.get(key) ?? 0) + 1);
  });
  const out: { a: number; b: number; inside: number }[] = [];
  visit((a, b, t, k) => {
    // More than two triangles can share an edge: what counts is how many have no counterpart.
    const [there, back] = [first[a] * count + first[b], first[b] * count + first[a]];
    if (first[a] === first[b] || ways.get(there)! <= (ways.get(back) ?? 0)) return;
    ways.set(there, ways.get(there)! - 1);
    out.push({ a, b, inside: indices[t + ((k + 2) % 3)] });
  });
  return out;
}
export const countOpenEdges = (part: Skinned) => openEdges(part).length;

/** A ball, or an egg, that a surface goes on into. */
export interface Ball { center: Vec3; radius: Vec3 }
/** Says from the middle of a hole whether to close it, how long its rounded end is, or which ball it goes on into. */
export type Closing = (x: number, y: number, z: number) => boolean | number | Ball;
/** How many rows of triangles a rounded end has. */
const DOME_ROWS = 8;
/** How many rows of triangles there are up to the top of a ball, and the part of the way taken to settle on it. */
const BALL_ROWS = 24, SETTLED = 0.55;

/**
 * The points of a surface that goes from an edge on to a ball, and the way they face, row by row for each point of
 * the edge. It leaves the edge with the slope of the skin there, whatever the form of the edge, then settles on
 * the ball: a skull that goes on from the forehead, the temples and the nape.
 */
function ontoBall(edge: Vec3[], facing: Vec3[], up: Vec3, { center, radius }: Ball): { at: Vec3; normal: Vec3 }[][] {
  const count = edge.length;
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const unit = (v: Vec3) => { const l = Math.hypot(...v) || 1; return v.map((c) => c / l) as Vec3; };
  const ways = edge.map((q) => {
    const from = q.map((c, k) => (c - center[k]) / radius[k]) as Vec3;
    const far = Math.hypot(...from) || 1;
    const start = from.map((c) => c / far) as Vec3;
    const angle = Math.acos(Math.max(-1, Math.min(1, dot(start, up))));
    // The direction to leave in, along the ball.
    return { far, start, angle, side: unit(up.map((c, k) => c - start[k] * dot(start, up)) as Vec3) };
  });
  // How fast the skin goes away from the ball there, evened out along the edge: its small bumps stop at the edge.
  let slopes = ways.map(({ far, start, angle, side }, i) => {
    const along = side.reduce((sum, c, k) => sum + c * radius[k] * facing[i][k], 0) * angle * far;
    const out = start.reduce((sum, c, k) => sum + c * radius[k] * facing[i][k], 0);
    return Math.max(-angle, Math.min(angle, -along / Math.max(1e-3, out)));
  });
  const reach = Math.max(1, Math.round(count / 40));
  for (let round = 0; round < 3; round++) {
    slopes = slopes.map((_, i) => {
      let sum = 0;
      for (let k = -reach; k <= reach; k++) sum += slopes[(i + k + count * reach) % count];
      return sum / (2 * reach + 1);
    });
  }
  const grid = ways.map(({ far, start, angle, side }, i) => Array.from({ length: BALL_ROWS + 1 }, (_, row): Vec3 => {
    if (!row) return edge[i];
    const t = row / BALL_ROWS, u = Math.min(1, t / SETTLED);
    const size = 1 + (far - 1) * (1 - u) ** 2 * (1 + 2 * u) + slopes[i] * SETTLED * u * (1 - u) ** 2;
    const [c, s] = [Math.cos(angle * t), Math.sin(angle * t)];
    return center.map((m, k) => m + radius[k] * size * (row === BALL_ROWS ? up[k] : start[k] * c + side[k] * s)) as Vec3;
  }));
  // Lit like the ball, leaning with the slope of the way up. The triangles themselves are too thin along the edge to say it.
  const leaning = (line: Vec3[], row: number) => {
    const n = unit(line[row].map((c, k) => (c - center[k]) / radius[k] ** 2) as Vec3);
    if (row === BALL_ROWS) return n;
    const way = unit(sub(line[row + 1], line[Math.max(0, row - 1)]));
    return unit(n.map((c, k) => c - way[k] * dot(n, way)) as Vec3);
  };
  return grid.map((line, i) => {
    // What the skin has of its own at the edge, such as a small bump, fades away on the ball.
    const own = sub(facing[i], leaning(line, 0));
    return line.map((at, row) => {
      const left = Math.max(0, 1 - row / BALL_ROWS / SETTLED) ** 2;
      return { at, normal: row ? unit(leaning(line, row).map((c, k) => c + own[k] * left) as Vec3) : facing[i] };
    });
  });
}

/**
 * Closes the holes with a surface of their own, in the colour found around it: all of them, or those whose
 * middle suits `which`. Given a point, each hole is closed by a cone to that point instead of a flat lid,
 * which would show through the surface when the edge of the hole is not flat. When `which` gives a number, the
 * surface goes on into a rounded end of that length, such as the heel of a sock. Where the edge is higher than that,
 * it goes straight down to the middle instead, such as a shoulder down to the neck. When it gives a ball, the
 * surface goes on into that ball.
 */
export function closeHoles<T extends Skinned>(source: T, how?: Vec3 | Closing): T {
  const which = typeof how === 'function' ? how : undefined;
  const centre = Array.isArray(how) ? how : undefined;
  const { positions: p, indices } = source;
  const first = weld(p);
  const next = new Map<number, { a: number; b: number; inside: number }[]>();
  for (const edge of openEdges(source, first)) next.set(first[edge.a], [...(next.get(first[edge.a]) ?? []), edge]);
  if (!next.size) return source;

  // Follows the edges, and sets a loop aside each time the path comes back on itself.
  const loops: { a: number; b: number; inside: number }[][] = [];
  for (const start of next.keys()) {
    let path: { a: number; b: number; inside: number }[] = [];
    let at = start;
    const passed = new Map<number, number>([[at, 0]]);
    for (let edge = next.get(at)?.pop(); edge; edge = next.get(at)?.pop()) {
      path.push(edge);
      at = first[edge.b];
      const back = passed.get(at);
      if (back === undefined) passed.set(at, path.length);
      else {
        const loop = path.slice(back);
        if (loop.length > 2) loops.push(loop);
        loop.slice(0, -1).forEach(({ b }) => passed.delete(first[b]));
        path = path.slice(0, back);
      }
    }
  }

  const out = builder(source);
  for (let i = 0; i < p.length / 3; i++) out.copy(source, i);
  for (const v of indices) out.indices.push(v);
  for (const loop of loops) {
    // The lid turns the other way, for its edges to meet those of the surface.
    const ring = loop.toReversed();
    const points = ring.map(({ a }): Vec3 => [p[a * 3], p[a * 3 + 1], p[a * 3 + 2]]);
    const middle = [0, 1, 2].map((k) => points.reduce((sum, q) => sum + q[k], 0) / points.length) as Vec3;
    const end = which ? which(...middle) : true;
    if (!end) continue;
    const normal: Vec3 = [0, 0, 0];
    points.forEach((q, i) => {
      const r = points[(i + 1) % points.length];
      for (let k = 0; k < 3; k++) normal[k] += (q[(k + 1) % 3] - r[(k + 1) % 3]) * (q[(k + 2) % 3] + r[(k + 2) % 3]);
    });
    const size = Math.hypot(...normal);
    if (size < 1e-9) continue;
    const n = normal.map((v) => v / size) as Vec3;
    // One place on the image for the whole lid: the most usual colour just inside the edge.
    const shades = ring.map(({ inside }) => colorAt(source, inside));
    const mean = [0, 1, 2].map((k) => shades.map((s) => s[k]).sort((a, b) => a - b)[shades.length >> 1]);
    const away = (s: Vec3) => s.reduce((sum, c, k) => sum + Math.abs(c - mean[k]), 0);
    const usual = shades.reduce((best, s, i) => (away(s) < away(shades[best]) ? i : best), 0);
    const { inside } = ring[usual];
    const ball = typeof end === 'object' ? end : undefined;
    if (ball && !([ball.center, ball.radius].every((v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)) && ball.radius.every((r) => r > 0))) {
      throw new Error('La boule de "close" vaut { center: [x, y, z], radius: [rx, ry, rz] }.');
    }
    if (ball || typeof end === 'number') {
      // Painted again, the edge has its colours on its points: they fade into one towards the tip, instead of making streaks.
      const uvs = source.surface?.uvs;
      const painted = (v: number) => !uvs || source.surface?.bare || [0, 1].every((k) => Math.abs(uvs[v * 2 + k] - uvs[ring[usual].a * 2 + k]) < 0.002);
      const fades = Boolean(source.surface?.colors) && ring.every(({ a }) => painted(a));
      // Each edge goes down to the tip in a strip of its own, with its two places on the image.
      const rows = ball ? BALL_ROWS : DOME_ROWS;
      const of = (list: Float32Array, v: number): Vec3 => [list[v * 3], list[v * 3 + 1], list[v * 3 + 2]];
      const grid = ball && ontoBall(loop.map(({ a }) => of(p, a)), loop.map(({ a }) => of(source.normals, a)), n, ball);
      const strip = (v: number, i: number) => {
        if (grid) return grid[i % loop.length].map(({ at, normal }, row) => {
          const place = out.copy(source, v);
          if (!row) return place;
          // One colour over the ball itself, or the shades of the edge would meet in a star at the top.
          const part = Math.min(1, row / rows / SETTLED);
          if (fades) out.blend(place, source, ring[usual].a, part * part * (3 - 2 * part));
          out.set(place, at, normal);
          return place;
        });
        const long = end as number;
        const from = sub([p[v * 3], p[v * 3 + 1], p[v * 3 + 2]], middle);
        // The edge may go up and down, as around a skull: every strip leaves from its own height.
        const high = from[0] * n[0] + from[1] * n[1] + from[2] * n[2];
        const out3 = from.map((d, i) => d - n[i] * high);
        const wide = Math.hypot(...out3) || 1;
        const rise = Math.abs(long - high) < 1e-3 ? 1e-3 : long - high;
        return Array.from({ length: DOME_ROWS + 1 }, (_, row) => {
          const place = out.copy(source, v);
          if (!row) return place;
          if (fades) out.blend(place, source, ring[usual].a, row / DOME_ROWS);
          const [c, s] = [Math.cos((row / DOME_ROWS) * Math.PI / 2), row === DOME_ROWS ? 1 : Math.sin((row / DOME_ROWS) * Math.PI / 2)];
          const across = row === DOME_ROWS ? 0 : c;
          const drop = rise < 0;
          const way = n.map((k, i) => (drop ? (row === DOME_ROWS ? 0 : (out3[i] / wide) * rise) + k * wide : (out3[i] / wide) * (across / wide) + k * (s / rise)));
          const length = Math.hypot(...way);
          out.set(place, middle.map((m, i) => m + out3[i] * across + n[i] * (high + rise * (drop ? 1 - across : s))), way.map((k) => k / length));
          return place;
        });
      };
      for (const [i, { a, b }] of loop.entries()) {
        const [from, to] = [strip(a, i), strip(b, i + 1)];
        for (let row = 0; row < rows; row++) {
          out.indices.push(to[row], from[row], from[row + 1]);
          if (row < rows - 1) out.indices.push(to[row], from[row + 1], to[row + 1]);
        }
      }
      continue;
    }
    const side = cross(Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], n);
    const width = Math.hypot(...side);
    const u = side.map((v) => v / width) as Vec3;
    const v = cross(n, u);
    const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

    const add = (point: Vec3, facing = n) => {
      const place = out.copy(source, inside);
      out.set(place, point, facing);
      return place;
    };
    if (centre) {
      points.forEach((q, i) => {
        const r = points[(i + 1) % points.length];
        const facing = cross(sub(q, centre), sub(r, centre));
        const length = Math.hypot(...facing);
        out.indices.push(...[centre, q, r].map((c) => add(c, length > 1e-9 ? facing.map((k) => k / length) as Vec3 : n)));
      });
      continue;
    }
    const places = points.map((q) => add(q));
    const lid = points.length > MAX_LOOP ? null : ears(points.map((q) => [dot(q, u), dot(q, v)]));
    if (lid) for (const triangle of lid) out.indices.push(...triangle.map((i) => places[i]));
    else {
      const centre = add(middle);
      places.forEach((place, i) => out.indices.push(centre, place, places[(i + 1) % places.length]));
    }
  }
  return out.done(source);
}

/**
 * The way a surface faces at each vertex, the same for all those at one place. Taken from its own normals
 * rather than from its triangles: the very thin ones left along a cut face anywhere.
 */
function facings({ positions, normals }: Skinned): Float64Array {
  const first = weld(positions);
  const sums = new Float64Array(normals.length);
  for (let i = 0; i < normals.length; i++) sums[first[(i / 3) | 0] * 3 + (i % 3)] += normals[i];
  return sums.map((_, i) => {
    const at = first[(i / 3) | 0] * 3;
    return sums[at + (i % 3)] / (Math.hypot(sums[at], sums[at + 1], sums[at + 2]) || 1);
  });
}

/**
 * Shades part of a surface from its own triangles alone. A limb taken from a model keeps, where a garment touched
 * it, the shading of the fold between the two. `where` says how much to change it, from 0 to 1.
 */
export function soften<T extends Skinned>(source: T, where: Curve): T {
  const { positions: p, indices } = source;
  const first = weld(p);
  const sums = new Float64Array(p.length);
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => first[indices[t + k]] * 3);
    const at = (i: number): Vec3 => [p[i], p[i + 1], p[i + 2]];
    // As long as the triangle is large: the small ones along a fold weigh little.
    const n = cross(sub(at(b), at(a)), sub(at(c), at(a)));
    for (const v of [a, b, c]) for (let k = 0; k < 3; k++) sums[v + k] += n[k];
  }
  const normals = source.normals.slice();
  for (let i = 0; i < p.length / 3; i++) {
    const at = first[i] * 3;
    const amount = Math.max(0, Math.min(1, where(p[at], p[at + 1], p[at + 2])));
    const size = Math.hypot(sums[at], sums[at + 1], sums[at + 2]);
    if (!amount || !size) continue;
    const n = [0, 1, 2].map((k) => normals[i * 3 + k] * (1 - amount) + (sums[at + k] / size) * amount);
    const length = Math.hypot(...n) || 1;
    for (let k = 0; k < 3; k++) normals[i * 3 + k] = n[k] / length;
  }
  return { ...source, normals };
}

/** Moves a surface along the way it faces, to lay it over another one. */
export function raise<T extends Skinned>(source: T, height: number): T {
  const outwards = facings(source);
  return { ...source, positions: source.positions.map((v, i) => v + outwards[i] * height) };
}

/** Gives a thickness, towards the inside, to an open surface such as a garment. */
export function thicken<T extends Skinned>(source: T, thickness: number): T {
  const { positions: p, normals, indices } = source;
  const inwards = facings(source);
  const count = p.length / 3;
  const out = builder(source);
  for (let i = 0; i < count; i++) out.copy(source, i);
  for (const v of indices) out.indices.push(v);
  const inner = (i: number): Vec3 => [0, 1, 2].map((k) => p[i * 3 + k] - inwards[i * 3 + k] * thickness) as Vec3;
  for (let i = 0; i < count; i++) out.set(out.copy(source, i), inner(i), [-normals[i * 3], -normals[i * 3 + 1], -normals[i * 3 + 2]]);
  for (let t = 0; t < indices.length; t += 3) out.indices.push(indices[t] + count, indices[t + 2] + count, indices[t + 1] + count);
  for (const { a, b } of openEdges(source)) {
    const [q, r]: Vec3[] = [a, b].map((i) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]);
    const [s, t] = [inner(a), inner(b)];
    const n = cross(sub(q, r), sub(s, r));
    const size = Math.hypot(...n) || 1;
    const corners = ([[b, r], [a, q], [a, s], [b, t]] as [number, Vec3][]).map(([i, at]) => {
      const place = out.copy(source, i);
      out.set(place, at, n.map((v) => v / size));
      return place;
    });
    out.indices.push(corners[0], corners[1], corners[2], corners[0], corners[2], corners[3]);
  }
  return out.done(source);
}
