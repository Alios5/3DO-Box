// The functions a character script can call. They run inside the sandbox worker.

export interface Part {
  name: string;
  color: string;
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
}

type Vec3 = [number, number, number];
interface Common {
  name: string;
  color: string;
  segments?: number;
  /** Also adds the same shape on the other side of the body (x becomes -x). */
  mirror?: boolean;
}
export interface Slice {
  y: number;
  x?: number;
  z?: number;
  /** Half width and half depth. */
  rx: number;
  rz: number;
  /** 2 is an ellipse; higher gets closer to a box. */
  power?: number;
}

const MAX_VERTICES = 500_000;

/** Joins rings of points, listed counter-clockwise around the direction of travel, into a closed surface. */
function skin(rings: Vec3[][]): Omit<Part, 'name' | 'color'> {
  const n = rings[0].length;
  const points = rings.flat();
  const indices: number[] = [];
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < n; i++) {
      const a = r * n + i;
      const b = r * n + ((i + 1) % n);
      indices.push(a, b, a + n, b, b + n, a + n);
    }
  }
  // Caps use their own vertices to keep a crisp edge.
  for (const [ring, flip] of [[rings[0], true], [rings[rings.length - 1], false]] as const) {
    const start = points.length;
    points.push(...ring);
    for (let i = 1; i < n - 1; i++) {
      if (flip) indices.push(start, start + i + 1, start + i);
      else indices.push(start, start + i, start + i + 1);
    }
  }

  const positions = new Float32Array(points.flat());
  const normals = new Float32Array(positions.length);
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
    const u = [0, 1, 2].map((k) => positions[b + k] - positions[a + k]);
    const v = [0, 1, 2].map((k) => positions[c + k] - positions[a + k]);
    const face = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    for (const i of [a, b, c]) for (let k = 0; k < 3; k++) normals[i + k] += face[k];
  }
  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    for (let k = 0; k < 3; k++) normals[i + k] /= len;
  }
  return { positions, normals, indices: new Uint32Array(indices) };
}

function mirrored(part: Part): Part {
  const flipX = (v: number, i: number) => (i % 3 === 0 ? -v : v);
  const indices = part.indices.slice();
  for (let i = 0; i < indices.length; i += 3) [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]];
  return {
    ...part,
    name: `${part.name} (miroir)`,
    positions: part.positions.map(flipX),
    normals: part.normals.map(flipX),
    indices,
  };
}

export function createShapes() {
  const parts: Part[] = [];
  let vertices = 0;

  const add = (options: Common, rings: Vec3[][]) => {
    const { name, color, mirror } = options;
    if (typeof name !== 'string' || !name) throw new Error('Chaque forme a besoin d’un "name".');
    if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Error(`${name} : "color" doit s’écrire "#rrggbb".`);
    if (!rings.flat(2).every(Number.isFinite)) throw new Error(`${name} : une valeur est absente ou n’est pas un nombre.`);
    const part: Part = { name, color, ...skin(rings) };
    const added = mirror ? [part, mirrored(part)] : [part];
    vertices += (added.length * part.positions.length) / 3;
    if (vertices > MAX_VERTICES) throw new Error(`Modèle trop lourd : plus de ${MAX_VERTICES} sommets.`);
    parts.push(...added);
  };

  const ringSize = ({ name, segments = 32 }: Common) => {
    if (!Number.isInteger(segments) || segments < 3 || segments > 256) {
      throw new Error(`${name} : "segments" doit être un entier entre 3 et 256.`);
    }
    return segments;
  };

  function loft(options: Common & { slices: Slice[] }) {
    if (!(options.slices?.length >= 2)) throw new Error(`${options.name} : il faut au moins 2 "slices".`);
    const n = ringSize(options);
    const slices = [...options.slices].sort((a, b) => a.y - b.y);
    add(
      options,
      slices.map(({ y, x = 0, z = 0, rx, rz, power = 2 }) =>
        Array.from({ length: n }, (_, i): Vec3 => {
          const angle = (i / n) * Math.PI * 2;
          const round = (v: number) => Math.sign(v) * Math.abs(v) ** (2 / power);
          return [x + rx * round(Math.sin(angle)), y, z + rz * round(Math.cos(angle))];
        }),
      ),
    );
  }

  function ellipsoid(options: Common & { center: Vec3; radius: Vec3 }) {
    const { center, radius } = options;
    if (center?.length !== 3 || radius?.length !== 3) throw new Error(`${options.name} : "center" et "radius" valent [x, y, z].`);
    const steps = Math.max(4, ringSize(options) >> 1);
    loft({
      ...options,
      slices: Array.from({ length: steps + 1 }, (_, i) => {
        const a = (i / steps - 0.5) * Math.PI;
        const r = i === 0 || i === steps ? 0 : Math.cos(a);
        return { x: center[0], y: center[1] + radius[1] * Math.sin(a), z: center[2], rx: radius[0] * r, rz: radius[2] * r };
      }),
    });
  }

  /** A limb: points are [x, y, z, radius]. Both ends are rounded, so it sticks out by the radius. */
  function tube(options: Common & { points: [number, number, number, number][] }) {
    const { points } = options;
    if (!(points?.length >= 2)) throw new Error(`${options.name} : il faut au moins 2 "points" [x, y, z, rayon].`);
    const n = ringSize(options);
    const sub = (a: readonly number[], b: readonly number[]): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const unit = (a: Vec3): Vec3 => {
      const len = Math.hypot(...a);
      if (!(len > 1e-6)) throw new Error(`${options.name} : deux points qui se suivent sont confondus.`);
      return [a[0] / len, a[1] / len, a[2] / len];
    };

    let side: Vec3 | null = null;
    const last = points.length - 1;
    const rings: Vec3[][] = [];
    points.forEach((p, i) => {
      const dir = unit(sub(points[Math.min(last, i + 1)], points[Math.max(0, i - 1)]));
      // Carrying the previous side vector along keeps the tube from twisting.
      const seed: Vec3 = side ?? (Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [0, 0, 1]);
      const up: Vec3 = unit(cross(dir, seed));
      const across: Vec3 = cross(up, dir);
      side = across;
      const ring = (offset: number, r: number) =>
        Array.from({ length: n }, (_, k): Vec3 => {
          const a = (k / n) * Math.PI * 2;
          const [c, s] = [Math.cos(a) * r, Math.sin(a) * r];
          return [0, 1, 2].map((j) => p[j] + dir[j] * offset + across[j] * c + up[j] * s) as Vec3;
        });
      const dome = [0, 1, 2, 3].map((k) => (k / 4) * (Math.PI / 2)); // 0 = equator
      if (i === 0) for (const a of [...dome].reverse()) rings.push(ring(-Math.sin(a) * p[3], Math.cos(a) * p[3]));
      else if (i === last) for (const a of dome) rings.push(ring(Math.sin(a) * p[3], Math.cos(a) * p[3]));
      else rings.push(ring(0, p[3]));
    });
    add(options, rings);
  }

  return { parts, api: { loft, ellipsoid, tube } };
}
