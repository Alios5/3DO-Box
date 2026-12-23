// Geometry behind the shapes. Every closed surface shares its vertices along its edges: the ink
// outline pushes vertices along their normals, so an edge with split normals would leave a gap.

export type Vec3 = [number, number, number];
export type Vec2 = [number, number];
export interface Mesh {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
}

/** Width of the small bevel that keeps an edge crisp although its vertices are shared. */
const BEVEL = 0.15;

export const sub = (a: readonly number[], b: readonly number[]): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const along = (p: Vec3, dir: Vec3, d: number): Vec3 => [p[0] + dir[0] * d, p[1] + dir[1] * d, p[2] + dir[2] * d];
const distance = (a: Vec3, b: Vec3) => Math.hypot(...sub(a, b));
/** The point at distance `d` from `a` towards `b`. */
const towards = (a: Vec3, b: Vec3, d: number): Vec3 => {
  const len = distance(a, b);
  return len < 1e-9 ? [...a] : along(a, sub(b, a), d / len);
};

/** Smooth normals. Each face counts by its angle, so its size doesn't tilt them. */
function finish(points: Vec3[], indices: number[]): Mesh {
  const normals = points.map((): Vec3 => [0, 0, 0]);
  for (let t = 0; t < indices.length; t += 3) {
    const corner = [indices[t], indices[t + 1], indices[t + 2]];
    const face = cross(sub(points[corner[1]], points[corner[0]]), sub(points[corner[2]], points[corner[0]]));
    const area = Math.hypot(...face);
    if (area < 1e-12) continue;
    corner.forEach((v, k) => {
      const u = sub(points[corner[(k + 1) % 3]], points[v]);
      const w = sub(points[corner[(k + 2) % 3]], points[v]);
      const angle = Math.atan2(area, dot(u, w));
      normals[v] = along(normals[v], face, angle / area);
    });
  }
  return {
    positions: new Float32Array(points.flat()),
    normals: new Float32Array(normals.flatMap((n) => {
      const len = Math.hypot(...n);
      return len > 1e-9 ? [n[0] / len, n[1] / len, n[2] / len] : [0, 1, 0];
    })),
    indices: new Uint32Array(indices),
  };
}

/** For each vertex, the first one at the same place. Files repeat a vertex wherever its image is cut. */
export function weld(positions: Float32Array): Uint32Array {
  const count = positions.length / 3;
  const size = 2 ** Math.ceil(Math.log2(count * 2 + 1));
  const table = new Int32Array(size).fill(-1);
  const bits = new Int32Array(positions.map((v) => v + 0).buffer); // -0 becomes 0
  return new Uint32Array(count).map((_, i) => {
    let slot = Math.imul(bits[i * 3], 73856093) ^ Math.imul(bits[i * 3 + 1], 19349663) ^ Math.imul(bits[i * 3 + 2], 83492791);
    slot = (slot ^ (slot >>> 15)) & (size - 1);
    for (; table[slot] >= 0; slot = (slot + 1) & (size - 1)) {
      const j = table[slot];
      if (bits[j * 3] === bits[i * 3] && bits[j * 3 + 1] === bits[i * 3 + 1] && bits[j * 3 + 2] === bits[i * 3 + 2]) return j;
    }
    table[slot] = i;
    return i;
  });
}

/** Normals for a surface that has none, the same for all vertices at one place. */
export function smoothNormals(p: Float32Array, indices: Uint32Array): Float32Array {
  const first = weld(p);
  const sum = new Float64Array(p.length);
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
    const n = cross([p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]], [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]]);
    for (let k = 0; k < 3; k++) {
      const v = first[indices[t + k]] * 3;
      for (let j = 0; j < 3; j++) sum[v + j] += n[j];
    }
  }
  const out = new Float32Array(p.length);
  first.forEach((v, i) => {
    const length = Math.hypot(sum[v * 3], sum[v * 3 + 1], sum[v * 3 + 2]);
    for (let j = 0; j < 3; j++) out[i * 3 + j] = length ? sum[v * 3 + j] / length : j === 1 ? 1 : 0;
  });
  return out;
}

/** Joins rings of points, listed counter-clockwise around the direction of travel, into a closed surface. */
export function skin(source: Vec3[][]): Mesh {
  const n = source[0].length;
  const rings = [...source];
  const bevel = (end: Vec3[], next: Vec3[]) => {
    const centre = [0, 1, 2].map((k) => end.reduce((sum, p) => sum + p[k], 0) / n) as Vec3;
    const radius = Math.min(...end.map((p) => distance(p, centre)));
    const size = Math.min(BEVEL, radius / 4, Math.min(...end.map((p, i) => distance(p, next[i]))) / 4);
    if (size < 1e-4) return [end];
    return [end.map((p) => towards(p, centre, size)), end, end.map((p, i) => towards(p, next[i], size))];
  };
  rings.splice(0, 1, ...bevel(source[0], source[1]));
  rings.splice(-1, 1, ...bevel(source[source.length - 1], source[source.length - 2]).reverse());

  const indices: number[] = [];
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < n; i++) {
      const a = r * n + i;
      const b = r * n + ((i + 1) % n);
      indices.push(a, b, a + n, b, b + n, a + n);
    }
  }
  const top = (rings.length - 1) * n;
  for (let i = 1; i < n - 1; i++) indices.push(0, i + 1, i, top, top + i, top + i + 1);
  return finish(rings.flat(), indices);
}

/** Gives a thickness, towards the inside, to a sheet described like the rings of `skin`. */
export function shell(source: Vec3[][], thickness: number, closed: boolean): Mesh {
  const edge = <T>(list: T[], mix: (a: T, b: T) => T) =>
    [list[0], mix(list[0], list[1]), ...list.slice(1, -1), mix(list[list.length - 1], list[list.length - 2]), list[list.length - 1]];
  const near = (a: Vec3, b: Vec3) => towards(a, b, Math.min(BEVEL, distance(a, b) / 4));
  let rows = edge(source, (a, b) => a.map((p, i) => near(p, b[i])));
  if (!closed) rows = rows.map((row) => edge(row, near));

  const n = rows[0].length;
  const outer = rows.flat();
  const sheet: number[] = [];
  const quads = (visit: (a: number, b: number, c: number, d: number, row: number, i: number) => void) => {
    for (let r = 0; r < rows.length - 1; r++) {
      for (let i = 0; i < (closed ? n : n - 1); i++) {
        const [a, b] = [r * n + i, r * n + ((i + 1) % n)];
        visit(a, b, a + n, b + n, r, i);
      }
    }
  };
  quads((a, b, c, d) => sheet.push(a, b, c, b, d, c));
  const { normals } = finish(outer, sheet);
  const inner = outer.map((p, i) => along(p, [normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]], -thickness));

  const m = outer.length;
  const indices = [...sheet];
  for (let t = 0; t < sheet.length; t += 3) indices.push(sheet[t] + m, sheet[t + 2] + m, sheet[t + 1] + m);
  // Closes the gap along an edge that the sheet travels from p to q.
  const rim = (p: number, q: number) => indices.push(q, p, p + m, q, p + m, q + m);
  quads((a, b, c, d, r, i) => {
    if (r === 0) rim(a, b);
    if (r === rows.length - 2) rim(d, c);
    if (!closed && i === 0) rim(c, a);
    if (!closed && i === n - 2) rim(b, d);
  });
  return finish([...outer, ...inner], indices);
}

export function mirrored<T extends Mesh>(mesh: T): T {
  const flipX = (v: number, i: number) => (i % 3 === 0 ? -v : v);
  const indices = mesh.indices.slice();
  for (let i = 0; i < indices.length; i += 3) [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]];
  return { ...mesh, positions: mesh.positions.map(flipX), normals: mesh.normals.map(flipX), indices };
}

/** The lowest and highest corners of the box around a mesh. */
export function boundsOf({ positions }: Pick<Mesh, 'positions'>): [Vec3, Vec3] {
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  positions.forEach((v, i) => {
    if (v < low[i % 3]) low[i % 3] = v;
    if (v > high[i % 3]) high[i % 3] = v;
  });
  return [low as Vec3, high as Vec3];
}

export function centreOf(mesh: Mesh): Vec3 {
  const [low, high] = boundsOf(mesh);
  return low.map((v, k) => (v + high[k]) / 2) as Vec3;
}

/** A smooth curve through the points, whatever their number of coordinates. */
export function curve(points: readonly number[][], steps: number): number[][] {
  const at = (i: number) => points[Math.max(0, Math.min(points.length - 1, i))];
  const out: number[][] = [];
  for (let s = 0; s < points.length - 1; s++) {
    const [a, b, c, d] = [at(s - 1), at(s), at(s + 1), at(s + 2)];
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      out.push(b.map((_, j) =>
        b[j] + 0.5 * t * (c[j] - a[j] + t * (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j] + t * (3 * (b[j] - c[j]) + d[j] - a[j]))),
      ));
    }
  }
  out.push([...points[points.length - 1]]);
  return out;
}

const turn = (a: Vec2, b: Vec2, c: Vec2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/** Cuts a flat outline, listed counter-clockwise, into triangles by clipping its corners one by one. Null when it crosses itself. */
export function ears(points: Vec2[]): number[][] | null {
  const triangles: number[][] = [];
  const left = points.map((_, i) => i);
  while (left.length > 2) {
    const ear = left.findIndex((_, k) => {
      const [a, b, c] = [-1, 0, 1].map((o) => points[left[(k + o + left.length) % left.length]]);
      if (turn(a, b, c) < -1e-12) return false;
      return !left.some((v) => {
        const p = points[v];
        return p !== a && p !== b && p !== c && turn(a, b, p) > 1e-12 && turn(b, c, p) > 1e-12 && turn(c, a, p) > 1e-12;
      });
    });
    if (ear < 0) return null;
    triangles.push([-1, 0, 1].map((o) => left[(ear + o + left.length) % left.length]));
    left.splice(ear, 1);
  }
  return triangles;
}

/** Cuts a flat outline into small triangles facing +z. Returns null when the outline crosses itself. */
export function fill(outline: Vec2[], maxEdge: number): { points: Vec2[]; indices: number[] } | null {
  const points = outline.filter((p, i) => {
    const q = outline[(i + 1) % outline.length];
    return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6;
  });
  const area = points.reduce((sum, p, i) => {
    const q = points[(i + 1) % points.length];
    return sum + p[0] * q[1] - q[0] * p[1];
  }, 0);
  if (area < 0) points.reverse();

  const cut = ears(points);
  if (!cut) return null;
  let triangles = cut;

  // An edge is cut the same way in both triangles that share it, so no gap can open.
  const middles = new Map<string, number>();
  const middle = (i: number, j: number) => {
    const [p, q] = [points[i], points[j]];
    if (Math.hypot(p[0] - q[0], p[1] - q[1]) <= maxEdge) return -1;
    const key = i < j ? `${i},${j}` : `${j},${i}`;
    if (!middles.has(key)) middles.set(key, points.push([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]) - 1);
    return middles.get(key)!;
  };
  for (let changed = true; changed; ) {
    changed = false;
    triangles = triangles.flatMap(([a, b, c]) => {
      const m = [middle(a, b), middle(b, c), middle(c, a)];
      const cuts = m.filter((v) => v >= 0).length;
      if (!cuts) return [[a, b, c]];
      changed = true;
      if (cuts === 3) return [[a, m[0], m[2]], [m[0], b, m[1]], [m[2], m[1], c], [m[0], m[1], m[2]]];
      // Turns the triangle so that the first edge is cut, and with two cuts the second one too.
      const start = cuts === 1 ? m.findIndex((v) => v >= 0) : (m.findIndex((v) => v < 0) + 1) % 3;
      const [p, q, r] = [0, 1, 2].map((k) => [a, b, c][(start + k) % 3]);
      const [pq, qr] = [m[start], m[(start + 1) % 3]];
      return cuts === 1 ? [[p, pq, r], [pq, q, r]] : [[pq, q, qr], [p, pq, qr], [p, qr, r]];
    });
  }
  return { points, indices: triangles.flat() };
}

/** Returns the height z of the surface as seen from the front, or null beside it. */
export function facing(meshes: Mesh[], [x0, y0, x1, y1]: [number, number, number, number]) {
  const triangles: number[][] = [];
  for (const { positions: p, indices } of meshes) {
    for (let t = 0; t < indices.length; t += 3) {
      const v = [0, 1, 2].flatMap((k) => [...p.subarray(indices[t + k] * 3, indices[t + k] * 3 + 3)]);
      if (Math.max(v[0], v[3], v[6]) < x0 || Math.min(v[0], v[3], v[6]) > x1) continue;
      if (Math.max(v[1], v[4], v[7]) < y0 || Math.min(v[1], v[4], v[7]) > y1) continue;
      const area = turn([v[0], v[1]], [v[3], v[4]], [v[6], v[7]]);
      if (area > 1e-9) triangles.push([...v, area]);
    }
  }
  return ([x, y]: Vec2): number | null => {
    let best: number | null = null;
    for (const [ax, ay, az, bx, by, bz, cx, cy, cz, area] of triangles) {
      const a = ((bx - x) * (cy - y) - (by - y) * (cx - x)) / area;
      const b = ((cx - x) * (ay - y) - (cy - y) * (ax - x)) / area;
      const c = 1 - a - b;
      if (a < -1e-6 || b < -1e-6 || c < -1e-6) continue;
      const z = a * az + b * bz + c * cz;
      if (best === null || z > best) best = z;
    }
    return best;
  };
}
