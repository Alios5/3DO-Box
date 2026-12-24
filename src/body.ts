// One skin over several volumes that melt into each other, and into limbs that already exist: shoulders, hips and neck.
import { colorAt, linear } from './cut.ts';
import { cross, sub, type Mesh, type Vec3 } from './mesh.ts';
import type { Part, Slice } from './shapes.ts';

/** How far a point is from a surface: below 0 inside. */
type Field = (x: number, y: number, z: number) => number;
export type Volume = { points: [number, number, number, number][] } | { slices: Slice[] } | { center: Vec3; radius: Vec3 };
/** A limb to carry on, from the plane where it is cut. `towards` points to the limb. */
export interface Join {
  part: Pick<Part, 'positions' | 'normals' | 'indices' | 'color' | 'surface'>;
  at: Vec3;
  towards: Vec3;
  /** How far the limb goes on inside the body. */
  reach: number;
}
interface Box { low: Vec3; high: Vec3 }

/** How many directions describe the outline of a limb. */
const AROUND = 72;
/** How far the skin goes on inside the limb, for no gap to open when they fold, and how much thinner it gets. */
const [TONGUE, THINNER] = [1.2, 0.25];
/** Over what length the fillets grow from the place where a limb is cut. */
const CALM = 3.5;
/** Over what length the outline of a limb becomes round, and its own shading fades away. */
const [EASE, FADE] = [3, 2.5];
/** How far the colour of a limb spreads on the body. */
const SPREAD = 8;
const MAX_CELLS = 2_000_000;
const BLOCK = 4;

const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: Vec3): Vec3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const smooth = (v: number) => { const u = Math.max(0, Math.min(1, v)); return u * u * (3 - 2 * u); };
/** The distance to an ellipse or an ellipsoid, right near its surface. */
const oval = (p: number[], r: number[]) => {
  const near = Math.hypot(...p.map((v, k) => v / r[k]));
  const slope = Math.hypot(...p.map((v, k) => v / r[k] ** 2));
  return slope < 1e-9 ? -Math.min(...r) : (near * (near - 1)) / slope;
};

function fieldOf(volume: Volume): Field & Box {
  if ('center' in volume) {
    const { center: c, radius: r } = volume;
    return Object.assign((x: number, y: number, z: number) => oval([x - c[0], y - c[1], z - c[2]], r), { low: sub(c, r), high: c.map((v, k) => v + r[k]) as Vec3 });
  }
  if ('points' in volume) {
    const { points } = volume;
    const field: Field = (x, y, z) => {
      let best = Infinity;
      for (let i = 0; i < points.length - 1; i++) {
        const [a, b] = [points[i], points[i + 1]];
        const [d, e] = [[b[0] - a[0], b[1] - a[1], b[2] - a[2]], [x - a[0], y - a[1], z - a[2]]];
        const t = Math.max(0, Math.min(1, dot(d, e) / (dot(d, d) || 1)));
        best = Math.min(best, Math.hypot(e[0] - d[0] * t, e[1] - d[1] * t, e[2] - d[2] * t) - (a[3] + (b[3] - a[3]) * t));
      }
      return best;
    };
    return Object.assign(field, { low: [0, 1, 2].map((k) => Math.min(...points.map((p) => p[k] - p[3]))) as Vec3, high: [0, 1, 2].map((k) => Math.max(...points.map((p) => p[k] + p[3]))) as Vec3 });
  }
  const rows = volume.slices.map(({ y, x = 0, z = 0, rx, rz }) => [y, x, z, rx, rz]).sort((a, b) => a[0] - b[0]);
  const last = rows.length - 1;
  const field: Field = (x, y, z) => {
    const h = Math.max(rows[0][0], Math.min(rows[last][0], y));
    let i = 0;
    while (i < last - 1 && rows[i + 1][0] <= h) i++;
    const [a, b, c, d] = [rows[Math.max(0, i - 1)], rows[i], rows[i + 1], rows[Math.min(last, i + 2)]];
    const long = c[0] - b[0];
    const t = (h - b[0]) / long;
    // A curve through the slices, for the sides to have no corner.
    const [[cx], [cz], [rx, spreadX], [rz, spreadZ]] = [1, 2, 3, 4].map((k) => {
      const [u, v] = [((c[k] - a[k]) / (c[0] - a[0])) * long, ((d[k] - b[k]) / (d[0] - b[0])) * long];
      const [q, w] = [3 * (c[k] - b[k]) - 2 * u - v, 2 * (b[k] - c[k]) + u + v];
      return [b[k] + t * (u + t * (q + t * w)), (u + t * (2 * q + t * 3 * w)) / long];
    });
    // Where the side leans, the surface is closer than it looks at this height.
    const side = oval([x - cx, z - cz], [rx, rz]) / Math.hypot(1, Math.max(Math.abs(spreadX), Math.abs(spreadZ)));
    const over = Math.abs(y - h);
    return over ? Math.hypot(Math.max(0, side), over) : side;
  };
  return Object.assign(field, { low: [Math.min(...rows.map((r) => r[1] - r[3])), rows[0][0], Math.min(...rows.map((r) => r[2] - r[4]))] as Vec3, high: [Math.max(...rows.map((r) => r[1] + r[3])), rows[last][0], Math.max(...rows.map((r) => r[2] + r[4]))] as Vec3 });
}

/** The end of a limb: its outline, the way it faces and its colours all around, and the field that carries it on. */
function ending({ part, at, towards, reach }: Join) {
  const out = unit(towards);
  const { positions: p, normals: n, indices } = part;
  // Just past the cut, where the surface of the limb is whole.
  const height = (i: number) => (p[i * 3] - at[0]) * out[0] + (p[i * 3 + 1] - at[1]) * out[1] + (p[i * 3 + 2] - at[2]) * out[2] - 0.03;
  const segments: { at: Vec3; normal: Vec3; light: Vec3 }[][] = [];
  for (let t = 0; t < indices.length; t += 3) {
    const v = [indices[t], indices[t + 1], indices[t + 2]];
    const h = v.map(height);
    const ends = [0, 1, 2].flatMap((k) => {
      const [i, j] = [k, (k + 1) % 3];
      if (h[i] > 0 === h[j] > 0) return [];
      const s = h[i] / (h[i] - h[j]);
      const mix = (a: ArrayLike<number>, x: number, b: ArrayLike<number>, y: number) => [0, 1, 2].map((q) => a[x + q] + (b[y + q] - a[x + q]) * s) as Vec3;
      return [{ at: mix(p, v[i] * 3, p, v[j] * 3), normal: mix(n, v[i] * 3, n, v[j] * 3), light: mix(colorAt(part, v[i]).map(linear), 0, colorAt(part, v[j]).map(linear), 0) }];
    });
    if (ends.length === 2) segments.push(ends);
  }
  if (segments.length < 3) return undefined;
  const all = segments.flat();
  const centre = [0, 1, 2].map((k) => (Math.min(...all.map((e) => e.at[k])) + Math.max(...all.map((e) => e.at[k]))) / 2) as Vec3;
  const origin = centre.map((v, k) => v - out[k] * 0.03) as Vec3;
  const u = unit(cross(Math.abs(out[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], out));
  const w = cross(out, u);
  const flat = (q: Vec3) => { const d = sub(q, centre); return [dot(d, u), dot(d, w)]; };
  const ring = Array.from({ length: AROUND }, (_, i) => {
    const a = (i / AROUND) * 2 * Math.PI;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    let best: { r: number; slope: number; normal: Vec3; light: Vec3; at: Vec3 } | undefined;
    for (const [e, f] of segments) {
      const [[ax, ay], [bx, by]] = [flat(e.at), flat(f.at)];
      const [da, db] = [ax * s - ay * c, bx * s - by * c];
      if (da * db > 0 || da === db) continue;
      const t = da / (da - db);
      const r = (ax + (bx - ax) * t) * c + (ay + (by - ay) * t) * s;
      if (r <= 0 || (best && r <= best.r)) continue;
      const mix = (x: Vec3, y: Vec3) => x.map((v, k) => v + (y[k] - v) * t) as Vec3;
      const normal = unit(mix(e.normal, f.normal));
      const outwards = dot(normal, u) * c + dot(normal, w) * s;
      // How much wider the limb gets on its way into the body.
      best = { r, normal, light: mix(e.light, f.light), at: mix(e.at, f.at), slope: Math.max(-0.6, Math.min(0.6, dot(normal, out) / Math.max(0.3, outwards))) };
    }
    return best;
  });
  if (ring.some((e) => !e)) return undefined;
  const whole = ring as NonNullable<(typeof ring)[number]>[];
  // The same outline, rounder: the limb of a low model has corners that the body should lose.
  const even = <T,>(value: (e: (typeof whole)[number]) => number, wide = 9) => whole.map((_, i) => {
    let [sum, total] = [0, 0];
    for (let k = -wide; k <= wide; k++) { const m = 1 + Math.cos((k / (wide + 1)) * Math.PI); sum += value(whole[(i + k + AROUND) % AROUND]) * m; total += m; }
    return sum / total;
  });
  const [round, slopes] = [even((e) => e.r), even((e) => e.slope)];
  const place = (x: number, y: number, z: number) => {
    const d: Vec3 = [x - origin[0], y - origin[1], z - origin[2]];
    const [a, b] = [dot(d, u), dot(d, w)];
    const turn = ((Math.atan2(b, a) / (2 * Math.PI)) * AROUND + AROUND) % AROUND;
    const i = Math.floor(turn) % AROUND;
    return { inside: -dot(d, out), r: Math.hypot(a, b), i, j: (i + 1) % AROUND, t: turn - Math.floor(turn) };
  };
  const field: Field = (x, y, z) => {
    const { inside, r, i, j, t } = place(x, y, z);
    const eased = smooth(inside / EASE);
    const between = (list: number[]) => list[i] + (list[j] - list[i]) * t;
    const sharp = whole[i].r + (whole[j].r - whole[i].r) * t;
    const wide = sharp + (between(round) - sharp) * eased + (inside > 0 ? between(slopes) * 1.5 * (1 - Math.exp(-inside / 1.5)) : -THINNER * smooth(-inside / 0.6));
    // It ends like a ball: a flat end would leave a ridge on the body.
    if (inside > 0) return Math.hypot(r, Math.max(0, inside - Math.max(0, reach - wide))) - wide;
    const side = r - wide;
    const over = -TONGUE - inside;
    return over > 0 ? Math.hypot(Math.max(0, side), over) : Math.max(side, over);
  };
  /** How much the body may swell here: not at all where the limb is cut, for the outlines to be the same. */
  const free: Field = (x, y, z) => {
    const { inside, r } = place(x, y, z);
    return Math.max(smooth(inside / CALM), smooth((r - far) / CALM));
  };
  /** The shading of the limb close to it, and how much of it to keep. */
  const facing = (x: number, y: number, z: number): [Vec3, number] => {
    const { inside, r, i, j, t } = place(x, y, z);
    const near = r < whole[i].r + 1.5 && inside < FADE ? 1 - smooth(inside / FADE) : 0;
    return [whole[i].normal.map((v, k) => v + (whole[j].normal[k] - v) * t) as Vec3, near];
  };
  /** Brings a point of a cell that the plane goes through onto the outline, for both surfaces to share it. */
  const meet = (p: number[], half: number): Vec3 | undefined => {
    const { inside, r, i, j, t } = place(p[0], p[1], p[2]);
    const edge = whole[i].r + (whole[j].r - whole[i].r) * t;
    if (Math.abs(inside) > half || Math.abs(r - edge) > half * 2) return undefined;
    return [0, 1, 2].map((k) => { const on = p[k] + out[k] * inside; return origin[k] + ((on - origin[k]) * edge) / r; }) as Vec3;
  };
  const far = Math.max(...whole.map((e) => e.r)) + 1;
  const ends = [origin.map((v, k) => v + out[k] * (TONGUE + 0.5)), origin.map((v, k) => v - out[k] * (reach + 0.5))];
  return {
    field, free, facing, meet, out, ring: whole,
    low: [0, 1, 2].map((k) => Math.min(ends[0][k], ends[1][k]) - far * Math.sqrt(1 - out[k] ** 2)) as Vec3,
    high: [0, 1, 2].map((k) => Math.max(ends[0][k], ends[1][k]) + far * Math.sqrt(1 - out[k] ** 2)) as Vec3,
  };
}

/** Two distances, with a fillet as wide as `k` where they meet. */
const melt = (a: number, b: number, k: number) => {
  const h = Math.max(0, k - Math.abs(a - b)) / k;
  return Math.min(a, b) - (h * h * k) / 4;
};

/**
 * Builds the skin. A limb is met exactly where it is cut, as long as no volume sticks out there. `lost` gives the number of a limb that the plane does not cut into one outline.
 */
export function body(volumes: Volume[], joins: Join[], width: number, detail: number, base: Vec3): { mesh: Mesh; colors: Float32Array } | { lost: number } | { heavy: true } {
  const ends = joins.map(ending);
  const lost = ends.findIndex((e) => !e);
  if (lost >= 0) return { lost };
  const limbs = ends as NonNullable<(typeof ends)[number]>[];
  const solids = volumes.map(fieldOf);
  const all: Field[] = [...solids, ...limbs.map((l) => l.field)];
  // Only where the rest of the body comes close to the cut: elsewhere its fillet does not reach it.
  const tight = limbs.filter((l) => l.ring.some(({ at }) => all.some((f) => f !== l.field && f(...at) < width * 0.9)));
  const field: Field = (x, y, z) => {
    const k = Math.max(1e-3, tight.reduce((least, l) => Math.min(least, l.free(x, y, z)), 1) * width);
    return all.reduce((sum, f) => melt(sum, f(x, y, z), k), 1e6);
  };
  const boxes: Box[] = [...solids, ...limbs];
  const margin = width / 2 + detail * 2;
  const low = [0, 1, 2].map((k) => Math.min(...boxes.map((b) => b.low[k])) - margin);
  const size = [0, 1, 2].map((k) => Math.ceil((Math.max(...boxes.map((b) => b.high[k])) + margin - low[k]) / detail) + 1);
  if (!(size[0] * size[1] * size[2] <= MAX_CELLS)) return { heavy: true };

  const values = new Float32Array(size[0] * size[1] * size[2]);
  const at = (i: number, j: number, k: number) => i + size[0] * (j + size[1] * k);
  // Block by block: far from the surface, one value is enough for all.
  const far = BLOCK * detail * 2.2;
  for (let k = 0; k < size[2]; k += BLOCK) for (let j = 0; j < size[1]; j += BLOCK) for (let i = 0; i < size[0]; i += BLOCK) {
    const middle = field(low[0] + (i + BLOCK / 2) * detail, low[1] + (j + BLOCK / 2) * detail, low[2] + (k + BLOCK / 2) * detail);
    for (let c = k; c < Math.min(size[2], k + BLOCK); c++) for (let b = j; b < Math.min(size[1], j + BLOCK); b++) for (let a = i; a < Math.min(size[0], i + BLOCK); a++) {
      values[at(a, b, c)] = Math.abs(middle) > far ? middle : field(low[0] + a * detail, low[1] + b * detail, low[2] + c * detail);
    }
  }

  const slope = (x: number, y: number, z: number, e = 0.02): Vec3 => [field(x + e, y, z) - field(x - e, y, z), field(x, y + e, z) - field(x, y - e, z), field(x, y, z + e) - field(x, y, z - e)].map((v) => v / (2 * e)) as Vec3;
  const positions: number[] = [];
  const spots = new Int32Array(values.length).fill(-1);
  // One point in each cell that the surface goes through, brought onto it.
  for (let k = 0; k < size[2] - 1; k++) for (let j = 0; j < size[1] - 1; j++) for (let i = 0; i < size[0] - 1; i++) {
    const sum = [0, 0, 0];
    let count = 0;
    for (let axis = 0; axis < 3; axis++) for (let c = 0; c < 4; c++) {
      const from = [i, j, k];
      from[(axis + 1) % 3] += c & 1;
      from[(axis + 2) % 3] += c >> 1;
      const to = [...from];
      to[axis]++;
      const [a, b] = [values[at(from[0], from[1], from[2])], values[at(to[0], to[1], to[2])]];
      if (a < 0 === b < 0) continue;
      count++;
      for (let q = 0; q < 3; q++) sum[q] += from[q] + (q === axis ? a / (a - b) : 0);
    }
    if (!count) continue;
    const start = sum.map((v, q) => low[q] + (v / count) * detail);
    const p = [...start];
    for (let turn = 0; turn < 4; turn++) {
      const s = slope(p[0], p[1], p[2]);
      const step = field(p[0], p[1], p[2]) / Math.max(0.2, dot(s, s));
      for (let q = 0; q < 3; q++) p[q] = Math.max(start[q] - detail, Math.min(start[q] + detail, p[q] - s[q] * step));
    }
    const middle = [i, j, k].map((v, q) => low[q] + (v + 0.5) * detail);
    for (const { meet, out, ring } of limbs) {
      if (Math.abs(dot(out, middle) - dot(out, ring[0].at)) > (detail / 2) * (Math.abs(out[0]) + Math.abs(out[1]) + Math.abs(out[2]))) continue;
      const on = meet(p, detail);
      if (on) p.splice(0, 3, ...on);
    }
    spots[at(i, j, k)] = positions.length / 3;
    positions.push(...p);
  }
  const indices: number[] = [];
  const point = (i: number): Vec3 => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
  const step = [1, size[0], size[0] * size[1]];
  for (let k = 1; k < size[2] - 1; k++) for (let j = 1; j < size[1] - 1; j++) for (let i = 1; i < size[0] - 1; i++) for (let axis = 0; axis < 3; axis++) {
    const cell = at(i, j, k);
    const [a, b] = [values[cell], values[cell + step[axis]]];
    if (a < 0 === b < 0) continue;
    const [s, t] = [step[(axis + 1) % 3], step[(axis + 2) % 3]];
    const around = [cell - s - t, cell - t, cell, cell - s].map((c) => spots[c]);
    const [p, q, r, o] = a < 0 ? around : around.toReversed();
    const long = (x: number, y: number) => Math.hypot(...sub(point(x), point(y)));
    if (long(p, r) < long(q, o)) indices.push(p, q, r, p, r, o);
    else indices.push(q, r, o, q, o, p);
  }

  const count = positions.length / 3;
  const [normals, colors] = [new Float32Array(count * 3), new Float32Array(count * 4)];
  for (let i = 0; i < count; i++) {
    const p = point(i);
    let normal = unit(slope(...p));
    const light = [0, 0, 0];
    let total = 0;
    for (const limb of limbs) {
      const [own, near] = limb.facing(...p);
      if (near > 0) normal = unit(normal.map((v, k) => v + (own[k] - v) * near) as Vec3);
      const away = limb.ring.map((e) => Math.max(0.05, Math.hypot(...sub(p, e.at))));
      const share = 1 - smooth(Math.min(...away) / SPREAD);
      if (!share) continue;
      const weights = away.map((d) => d ** -4);
      const sum = weights.reduce((a, b) => a + b);
      limb.ring.forEach((e, n) => { for (let k = 0; k < 3; k++) light[k] += (e.light[k] * weights[n] * share) / sum; });
      total += share;
    }
    // Far from every limb, the skin has its own colour.
    if (total < 1) for (let k = 0; k < 3; k++) light[k] += base[k] * (1 - total);
    total = Math.max(1, total);
    normals.set(normal, i * 3);
    colors.set([...light.map((v) => v / total), 1], i * 4);
  }
  return { mesh: { positions: new Float32Array(positions), normals, indices: new Uint32Array(indices) }, colors };
}
