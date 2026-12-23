// Takes an imported model apart: its separate pieces, flat cuts, closed holes and thick clothes.
import { cross, ears, sub, weld, type Vec3 } from './mesh.ts';
import type { Part, Surface } from './shapes.ts';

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

/** The colour of a vertex as displayed, each channel from 0 to 1. */
export function colorAt({ color, surface }: Pick<Part, 'color' | 'surface'>, i: number): Vec3 {
  const tint = [1, 3, 5].map((at) => parseInt((surface?.tint ?? color).slice(at, at + 2), 16) / 255) as Vec3;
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
    const at = (i: number) => curve(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
    const heights = new Float64Array(p.length / 3).map((_, i) => at(first[i]));
    const splits = new Map<number, boolean>();
    const long = (i: number, j: number) => {
      const [a, b] = [Math.min(first[i], first[j]), Math.max(first[i], first[j])];
      const key = a * heights.length + b;
      let split = splits.get(key);
      if (split === undefined) {
        const [q, r] = [a, b].map((v): Vec3 => [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]]);
        const length = Math.hypot(...sub(r, q));
        const middle = () => Math.abs(curve((q[0] + r[0]) / 2, (q[1] + r[1]) / 2, (q[2] + r[2]) / 2));
        split = length > detail && (heights[a] * heights[b] <= 0 || Math.min(Math.abs(heights[a]), Math.abs(heights[b])) < length || middle() < length);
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
    const middles = new Map<string, number>();
    const middle = (i: number, j: number) => {
      const [a, b] = first[i] < first[j] ? [i, j] : [j, i];
      const key = `${a},${b}`;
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
        const step = (sum / from.length - values[i * size + k]) * 1.7;
        values[i * size + k] += step;
        change = Math.max(change, Math.abs(step));
      }
    }
    for (let i = 0; i < count; i++) if (hidden[i] && first[i] !== i) values.copyWithin(i * size, first[i] * size, first[i] * size + width);
  };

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

  const plain = { color: '#ffffff', surface: { ...surface, tint: '#ffffff', colors: undefined } };
  const colors = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    colorAt(plain, i).forEach((v, k) => (colors[i * 4 + k] = linear(v) * (surface.colors ? surface.colors[i * 4 + k] : 1)));
    colors[i * 4 + 3] = surface.colors ? surface.colors[i * 4 + 3] : 1;
  }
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
function openEdges({ positions, indices }: Skinned, first = weld(positions)): { a: number; b: number; inside: number }[] {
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

/**
 * Closes the holes with a surface of their own, in the colour found around it: all of them, or those whose
 * middle suits `which`. Given a point, each hole is closed by a cone to that point instead of a flat lid,
 * which would show through the surface when the edge of the hole is not flat.
 */
export function closeHoles<T extends Skinned>(source: T, how?: Vec3 | ((x: number, y: number, z: number) => boolean)): T {
  const which = typeof how === 'function' ? how : undefined;
  const centre = Array.isArray(how) ? how : undefined;
  const { positions: p, indices } = source;
  const first = weld(p);
  const next = new Map<number, { a: number; b: number; inside: number }[]>();
  for (const edge of openEdges(source, first)) next.set(first[edge.a], [...(next.get(first[edge.a]) ?? []), edge]);
  if (!next.size) return source;

  // Follows the edges, and sets a loop aside each time the path comes back on itself.
  const loops: { a: number; inside: number }[][] = [];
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
    if (which) {
      const [x, y, z] = [0, 1, 2].map((k) => points.reduce((sum, q) => sum + q[k], 0) / points.length);
      if (!which(x, y, z)) continue;
    }
    const normal: Vec3 = [0, 0, 0];
    points.forEach((q, i) => {
      const r = points[(i + 1) % points.length];
      for (let k = 0; k < 3; k++) normal[k] += (q[(k + 1) % 3] - r[(k + 1) % 3]) * (q[(k + 2) % 3] + r[(k + 2) % 3]);
    });
    const size = Math.hypot(...normal);
    if (size < 1e-9) continue;
    const n = normal.map((v) => v / size) as Vec3;
    const side = cross(Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], n);
    const width = Math.hypot(...side);
    const u = side.map((v) => v / width) as Vec3;
    const v = cross(n, u);
    const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

    // One place on the image for the whole lid: the most usual colour just inside the edge.
    const shades = ring.map(({ inside }) => colorAt(source, inside));
    const mean = [0, 1, 2].map((k) => shades.map((s) => s[k]).sort((a, b) => a - b)[shades.length >> 1]);
    const away = (s: Vec3) => s.reduce((sum, c, k) => sum + Math.abs(c - mean[k]), 0);
    const { inside } = ring[shades.reduce((best, s, i) => (away(s) < away(shades[best]) ? i : best), 0)];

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
      const middle = add([0, 1, 2].map((k) => points.reduce((sum, q) => sum + q[k], 0) / points.length) as Vec3);
      places.forEach((place, i) => out.indices.push(middle, place, places[(i + 1) % places.length]));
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
