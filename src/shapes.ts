// The functions a character script can call. They run inside the sandbox worker.
import { cross, curve, facing, fill, mirrored, shell, skin, sub, type Mesh, type Vec2, type Vec3 } from './mesh.ts';

export interface Part extends Mesh {
  name: string;
  color: string;
  /** Drawn in its plain colour, without shading nor outline. */
  flat?: boolean;
}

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
type Limb = [number, number, number, number];

const MAX_VERTICES = 500_000;
/** Layers float just above the surface, each one a little higher than the previous one. */
const LAYER_BASE = 0.15;
const LAYER_STEP = 0.04;
const LAYER_EDGE = 0.6;

export function createShapes() {
  const parts: Part[] = [];
  const layers = new Map<string, number>();
  let vertices = 0;

  const check = ({ name, color }: Common, values: number[]) => {
    if (typeof name !== 'string' || !name) throw new Error('Chaque forme a besoin d’un "name".');
    if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Error(`${name} : "color" doit s’écrire "#rrggbb".`);
    if (!values.every(Number.isFinite)) throw new Error(`${name} : une valeur est absente ou n’est pas un nombre.`);
  };
  const push = (...added: Part[]) => {
    for (const { positions } of added) vertices += positions.length / 3;
    if (vertices > MAX_VERTICES) throw new Error(`Modèle trop lourd : plus de ${MAX_VERTICES} sommets.`);
    parts.push(...added);
  };
  const copyName = (name: string) => `${name} (miroir)`;
  const add = (options: Common, points: Vec3[][], build: (points: Vec3[][]) => Mesh) => {
    check(options, points.flat(2));
    const part: Part = { name: options.name, color: options.color, ...build(points) };
    push(part, ...(options.mirror ? [{ ...mirrored(part), name: copyName(part.name) }] : []));
  };

  const ringSize = ({ name, segments }: Common, fallback = 32) => {
    const size = segments ?? fallback;
    if (!Number.isInteger(size) || size < 3 || size > 256) throw new Error(`${name} : "segments" doit être un entier entre 3 et 256.`);
    return size;
  };
  const unit = (name: string, a: Vec3): Vec3 => {
    const len = Math.hypot(...a);
    if (!(len > 1e-6)) throw new Error(`${name} : deux points qui se suivent sont confondus.`);
    return [a[0] / len, a[1] / len, a[2] / len];
  };
  const isPoint = (p: unknown, size: number) => Array.isArray(p) && p.length === size;

  /** Horizontal rings. `at` gives the angle of each point: 0 is the front, a quarter turn is +x. */
  const sliceRings = (name: string, slices: Slice[], angles: number[], swell = (_: Slice, _angle: number) => 0) => {
    if (!(slices?.length >= 2)) throw new Error(`${name} : il faut au moins 2 "slices".`);
    return [...slices].sort((a, b) => a.y - b.y).map((slice) => {
      const { y, x = 0, z = 0, rx, rz, power = 2 } = slice;
      const round = (v: number) => Math.sign(v) * Math.abs(v) ** (2 / power);
      return angles.map((angle): Vec3 => {
        const more = swell(slice, angle);
        return [x + (rx + more) * round(Math.sin(angle)), y, z + (rz + more) * round(Math.cos(angle))];
      });
    });
  };

  /** Rings across a path. The path's own direction, then two directions across it, are given for each point. */
  const limbRings = (name: string, points: Limb[], n: number, rounded: boolean) => {
    if (!(points?.length >= 2) || !points.every((p) => isPoint(p, 4))) throw new Error(`${name} : il faut au moins 2 "points" [x, y, z, rayon].`);
    let side: Vec3 | null = null;
    const last = points.length - 1;
    const rings: Vec3[][] = [];
    points.forEach((p, i) => {
      const dir = unit(name, sub(points[Math.min(last, i + 1)], points[Math.max(0, i - 1)]));
      // Carrying the previous side vector along keeps the tube from twisting.
      const seed: Vec3 = side ?? (Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [0, 0, 1]);
      const up = unit(name, cross(dir, seed));
      const across = cross(up, dir);
      side = across;
      const ring = (offset: number, r: number) =>
        Array.from({ length: n }, (_, k): Vec3 => {
          const a = (k / n) * Math.PI * 2;
          const [c, s] = [Math.cos(a) * r, Math.sin(a) * r];
          return [0, 1, 2].map((j) => p[j] + dir[j] * offset + across[j] * c + up[j] * s) as Vec3;
        });
      const dome = [0, 1, 2, 3, 4].map((k) => (k / 4) * (Math.PI / 2)); // 0 = equator, 4 = tip
      if (rounded && i === 0) for (const a of [...dome].reverse()) rings.push(ring(-Math.sin(a) * p[3], Math.cos(a) * p[3]));
      else if (rounded && i === last) for (const a of dome) rings.push(ring(Math.sin(a) * p[3], Math.cos(a) * p[3]));
      else rings.push(ring(0, p[3]));
    });
    return rings;
  };
  const circle = (n: number) => Array.from({ length: n }, (_, i) => (i / n) * Math.PI * 2);

  function loft(options: Common & { slices: Slice[] }) {
    add(options, sliceRings(options.name, options.slices, circle(ringSize(options))), skin);
  }

  function ellipsoid(options: Common & { center: Vec3; radius: Vec3 }) {
    const { center, radius } = options;
    if (!isPoint(center, 3) || !isPoint(radius, 3)) throw new Error(`${options.name} : "center" et "radius" valent [x, y, z].`);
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
  function tube(options: Common & { points: Limb[] }) {
    add(options, limbRings(options.name, options.points, ringSize(options), true), skin);
  }

  /** A lock of hair: a smooth ribbon through [x, y, z, half width], lying flat around the centre of the head. */
  function strand(options: Common & { points: Limb[]; flat?: number; around?: Vec3 }) {
    const { name, points, flat = 0.4, around = [0, 80, 0] } = options;
    if (!(points?.length >= 2) || !points.every((p) => isPoint(p, 4))) {
      throw new Error(`${name} : il faut au moins 2 "points" [x, y, z, demi-largeur].`);
    }
    if (!isPoint(around, 3)) throw new Error(`${name} : "around" vaut [x, y, z].`);
    check(options, [...points.flat(), flat, ...around]);
    const n = ringSize(options, 12);
    const path = curve(points, 6);
    let out: Vec3 = [0, 0, 1];
    const rings = path.map((p, i) => {
      const dir = unit(name, sub(path[Math.min(path.length - 1, i + 1)], path[Math.max(0, i - 1)]));
      // The thin side of the ribbon points away from the head.
      const away = sub(p, around);
      const slope = away[0] * dir[0] + away[1] * dir[1] + away[2] * dir[2];
      const square = sub(away, dir.map((d) => d * slope));
      if (Math.hypot(...square) > 1e-3) out = unit(name, square);
      const across = unit(name, cross(out, dir));
      const up = cross(dir, across);
      const r = Math.max(0, p[3]);
      return circle(n).map((a) =>
        [0, 1, 2].map((j) => p[j] + across[j] * Math.cos(a) * r + up[j] * Math.sin(a) * r * flat) as Vec3,
      );
    });
    add(options, rings, skin);
  }

  /** A garment: an open tube with a thickness. Its outside is what `slices` or `points` describe. */
  function cloth(options: Common & {
    slices?: (Slice & { fold?: number })[];
    points?: Limb[];
    thickness?: number;
    folds?: number;
    open?: number;
  }) {
    const { name, slices, points, thickness = 0.6, folds = 0, open = 0 } = options;
    if (!slices === !points) throw new Error(`${name} : donne "slices" ou "points", pas les deux.`);
    if (!(thickness > 0)) throw new Error(`${name} : "thickness" doit être plus grand que 0.`);
    if (!Number.isInteger(folds) || folds < 0 || folds > 32) throw new Error(`${name} : "folds" est un nombre entier de plis, de 0 à 32.`);
    if (!(open >= 0 && open < 360)) throw new Error(`${name} : "open" est un angle, de 0 à 359.`);
    if (points && (open || folds)) throw new Error(`${name} : "open" et "folds" demandent des "slices".`);
    const radii = slices ? slices.flatMap((s) => [s.rx - Math.abs(s.fold ?? 0), s.rz - Math.abs(s.fold ?? 0)]) : points!.map((p) => p[3]);
    if (radii.some((r) => r <= thickness)) throw new Error(`${name} : chaque rayon, plis déduits, doit dépasser l’épaisseur (${thickness}).`);

    const n = ringSize(options, Math.max(32, folds * 8));
    const gap = (open / 360) * Math.PI * 2;
    const angles = open ? Array.from({ length: n + 1 }, (_, i) => gap / 2 + (i / n) * (Math.PI * 2 - gap)) : circle(n);
    const rings = slices
      ? sliceRings(name, slices, angles, (s, a) => ((s as { fold?: number }).fold ?? 0) * Math.cos(a * folds))
      : limbRings(name, points!, n, false);
    add(options, rings, (r) => shell(r, thickness, !open));
  }

  /** A flat drawing laid on the front of another shape. Later layers cover earlier ones. */
  function layer(options: Common & { on: string; points?: Vec2[]; line?: Vec3[]; center?: Vec2; radius?: Vec2 }) {
    const { name, on, points, line, center, radius, mirror } = options;
    if ([points, line, center].filter(Boolean).length !== 1) throw new Error(`${name} : donne "points", "line" ou "center" avec "radius".`);
    const target = parts.filter((p) => !p.flat && (p.name === on || p.name === copyName(on)));
    if (!target.length) throw new Error(`${name} : aucune forme "${on}" avant cette couche ("on").`);

    let outline: Vec2[];
    if (points) {
      if (!(points.length >= 3) || !points.every((p) => isPoint(p, 2))) throw new Error(`${name} : il faut au moins 3 "points" [x, y].`);
      outline = points.map((p) => [...p]);
    } else if (line) {
      if (!(line.length >= 2) || !line.every((p) => isPoint(p, 3))) throw new Error(`${name} : "line" contient au moins 2 [x, y, demi-épaisseur].`);
      const path = curve(line, 8);
      const edge = (sign: number) => path.map(([x, y, r], i): Vec2 => {
        const [a, b] = [path[Math.max(0, i - 1)], path[Math.min(path.length - 1, i + 1)]];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const w = (sign * Math.max(0, r)) / len;
        return [x - (b[1] - a[1]) * w, y + (b[0] - a[0]) * w];
      });
      outline = [...edge(-1), ...edge(1).reverse()];
    } else {
      if (!isPoint(center, 2) || !isPoint(radius, 2)) throw new Error(`${name} : "center" et "radius" valent [x, y].`);
      outline = circle(48).map((a) => [center![0] + radius![0] * Math.cos(a), center![1] + radius![1] * Math.sin(a)]);
    }
    check(options, outline.flat());

    const order = layers.get(on) ?? 0;
    layers.set(on, order + 1);
    const lift = LAYER_BASE + order * LAYER_STEP;
    // The mirrored copy is laid on its own side: the shape below may not be symmetrical.
    const place = (contour: Vec2[], label: string): Part => {
      const flat = fill(contour, LAYER_EDGE);
      if (!flat?.indices.length) throw new Error(`${name} : le contour se croise ou n’a pas de surface.`);
      const [xs, ys] = [0, 1].map((k) => flat.points.map((p) => p[k]));
      const heightAt = facing(target, [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
      const positions = new Float32Array(flat.points.flatMap((p) => {
        const z = heightAt(p);
        if (z === null) throw new Error(`${label} : le point x=${p[0].toFixed(1)}, y=${p[1].toFixed(1)} dépasse de "${on}".`);
        return [p[0], p[1], z + lift];
      }));
      const normals = new Float32Array(positions.length).map((_, i) => (i % 3 === 2 ? 1 : 0));
      return { name: label, color: options.color, flat: true, positions, normals, indices: new Uint32Array(flat.indices) };
    };
    push(place(outline, name), ...(mirror ? [place(outline.map(([x, y]) => [-x, y]), copyName(name))] : []));
  }

  return { parts, api: { loft, ellipsoid, tube, strand, cloth, layer } };
}
