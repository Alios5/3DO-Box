// The functions a character script can call. They run inside the sandbox worker.
import { namesOf, posesOf, readMarkers, skeletonOf, tieHands, tieHead, type MarkerOptions } from './autorig.ts';
import { body as melted, type Join, type Volume } from './body.ts';
import { clip, closeHoles, type Closing, colorAt, colorOf, heal, linear, paint as colour, pick, piecesOf, raise, refine, repaint as recolour, soften, suiting, thicken, type Curve, type Piece, type Plane, type Triangle } from './cut.ts';
import { LIMITS, MATERIAL_KEYS, tidyMaterial, type Material } from './look.ts';
import { bandIndices, between, centreOf, cross, curve, facing, fill, mirrored, moved, shell, skin as covered, sub, type Mesh, type Spot, type Vec2, type Vec3 } from './mesh.ts';
import { curling, drawingsOf, FPS, limbOf, mixed, spelled, tidyPose, type Animation, type Bone, type Held, type Markers, type Pose, type Rig, type Spring, type Turn, type Written } from './rig.ts';

export interface Part extends Mesh {
  /** The name, with a number when several shapes share it. */
  id: string;
  name: string;
  color: string;
  /** Drawn in its plain colour, without shading nor outline. */
  flat?: boolean;
  /** For a layer, whether it takes the light like the surface below, as an eyelid does. */
  shaded?: boolean;
  /** For a layer, the id of the shape below. */
  on?: string;
  /** The id of the same shape on the other side of the body. */
  twin?: string;
  /** The shape the script puts it under, unless the user chose another place. */
  under?: string;
  /** What covers a shape that comes from an imported model. */
  surface?: Surface;
  /** What the file of an imported model says it is made of. */
  origin?: Partial<Material>;
  /** What the script says it is made of. */
  material?: Partial<Material>;
  /** For what a script takes from the model: the number of the shape it comes from. */
  from?: number;
  /** The only bones it may follow. A single one keeps it rigid. */
  bones?: string[];
  /** The part of it that one bone keeps, such as a hood that arms must not pull down. */
  held?: Held;
  /** Other states of the same surface, by the name of the expression that brings each one: a closed eye, an open mouth. */
  keys?: Record<string, Pick<Mesh, 'positions' | 'normals'>>;
}
export interface Picture {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}
export interface Pale {
  u: number;
  v: number;
  light: number[];
}
export interface Surface {
  /** Multiplies the image and the colours below. */
  tint: string;
  alpha: number;
  mode: 'opaque' | 'mask' | 'blend';
  cutoff: number;
  doubleSided: boolean;
  /** Where each vertex falls on the image. */
  uvs?: Float32Array;
  bitmap?: ImageBitmap;
  /** The same image, small, to find colours without a graphics card. */
  pixels?: Picture;
  /** Where to look on the image for a pale and flat spot, for what is painted again. */
  pale?: Pale;
  /** One colour per vertex, red, green, blue and opacity. */
  colors?: Float32Array;
  /** The image no longer shows on it: its colours went to its vertices. */
  bare?: boolean;
  /** The other images: metal and roughness, bumps, soft shadows, and light of its own. */
  maps?: Partial<Record<MapName, ImageBitmap>>;
  /** What multiplies the image of metal and roughness. */
  factors?: { metal: number; rough: number };
  /** The light of its own, as in the file. */
  glow?: { color: string; strength: number };
}

export type MapName = 'gloss' | 'relief' | 'shade' | 'glow';

interface Common {
  name: string;
  color: string;
  segments?: number;
  material?: Partial<Material>;
  bone?: string | string[];
  /** The shape it goes under in the list of layers, and follows when the user moves that one by hand. */
  parent?: string;
  /** Also adds the same shape on the other side of the body (x becomes -x). */
  mirror?: boolean;
  /** For each expression, the shape again with other values, or where each of its points goes. */
  keys?: Record<string, object | Move>;
}
type Move = (x: number, y: number, z: number) => number[];
/** What a layer draws: a filled outline, a stroke, an ellipse, or what lies between two lines. */
interface Drawing {
  points?: Vec2[];
  line?: Vec3[];
  center?: Vec2;
  radius?: Vec2;
  edges?: [Vec2[], Vec2[]];
  /** How much further from the surface it floats. */
  lift?: number;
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
const MAX_BONES = 100;
const MAX_SECONDS = 20;
/** Layers float just above the surface, each one a little higher than the previous one. */
const LAYER_BASE = 0.15;
const LAYER_STEP = 0.04;
const LAYER_EDGE = 0.6;

/** What the script leaves of the model. */
export const REST = 'Reste du modèle';

export function createShapes(model: Part[] = []) {
  const parts: Part[] = [];
  const layers = new Map<string, number>();
  let vertices = 0;

  const check = ({ name, color }: Common, values: number[]) => {
    if (typeof name !== 'string' || !name) throw new Error('Chaque forme a besoin d’un "name".');
    if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Error(`${name} : "color" doit s’écrire "#rrggbb".`);
    if (!values.every(Number.isFinite)) throw new Error(`${name} : une valeur est absente ou n’est pas un nombre.`);
  };
  /** Unlike a file, a script hears about its mistakes. */
  const madeOf = (name: string, raw?: Partial<Material>): Pick<Part, 'material'> => {
    if (raw === undefined) return {};
    for (const [key, value] of Object.entries(raw)) {
      if (!MATERIAL_KEYS.includes(key as keyof Material)) throw new Error(`${name} : "material" ne connaît pas "${key}", seulement ${MATERIAL_KEYS.join(', ')}.`);
      const [low, high] = LIMITS[key as keyof Material];
      if (!(value >= low && value <= high)) throw new Error(`${name} : "${key}" va de ${low} à ${high}.`);
    }
    return { material: tidyMaterial(raw) };
  };
  /** The bones a shape names. They are only checked at the end, since they may come after it. */
  const tied = (name: string, bone?: string | string[]): Pick<Part, 'bones'> => {
    if (bone === undefined) return {};
    const list = [bone].flat();
    if (!list.length || !list.every((b) => typeof b === 'string' && b)) throw new Error(`${name} : "bone" est un nom d’os, ou une liste de noms.`);
    return { bones: list };
  };
  /** The shape it is put under, by its name: it is only looked for at the end, since it may come after. */
  const nested = (name: string, parent?: string): Pick<Part, 'under'> => {
    if (parent === undefined) return {};
    if (typeof parent !== 'string' || !parent) throw new Error(`${name} : "parent" est le nom d’une autre forme.`);
    return { under: parent };
  };
  const push = (...added: Part[]) => {
    for (const { positions } of added) vertices += positions.length / 3;
    if (vertices > MAX_VERTICES) throw new Error(`Modèle trop lourd : plus de ${MAX_VERTICES} sommets.`);
    parts.push(...added);
  };
  const ids = new Set<string>();
  const unique = (name: string) => {
    let id = name;
    for (let n = 2; ids.has(id); n++) id = `${name} #${n}`;
    ids.add(id);
    return id;
  };
  const pair = (part: Part, copy: Part) => push({ ...part, twin: copy.id }, { ...copy, twin: part.id });
  const copyName = (name: string) => `${name} (miroir)`;
  const listed = (name: string, keys: Common['keys']) => {
    if (keys !== undefined && (typeof keys !== 'object' || keys === null || Array.isArray(keys))) throw new Error(`${name} : "keys" vaut { "nom de l’expression": la forme à ce moment-là }.`);
    return Object.entries(keys ?? {});
  };
  /** Moves a surface point by point, as a script says. */
  const displaced = (name: string, mesh: Mesh, move: Move) => moved(mesh, (p) => {
    const to = move(...p);
    if (!isPoint(to, 3) || !to.every(Number.isFinite)) throw new Error(`${name} : une fonction de "keys" renvoie [x, y, z].`);
    return to as Vec3;
  });
  /** `again` builds the points for other values. Without it, only functions can change the shape. */
  const add = (options: Common, points: Vec3[][], build: (points: Vec3[][]) => Mesh, again?: { from: string; rings(values: object): Vec3[][] }) => {
    check(options, points.flat(2));
    const mesh = build(points);
    const keys = listed(options.name, options.keys).map(([id, key]) => {
      if (typeof key === 'function') return [id, displaced(options.name, mesh, key as Move)];
      if (!again || !key || !(again.from in key)) throw new Error(`${options.name} : "keys" attend pour "${id}" ${again ? `un "${again.from}" ou ` : ''}une fonction (x, y, z) => [x, y, z].`);
      const rings = again.rings(key);
      check(options, rings.flat(2));
      const { positions, normals, indices } = build(rings);
      if (indices.length !== mesh.indices.length) throw new Error(`${options.name} : "${id}" doit garder autant de "${again.from}" que la forme au repos.`);
      return [id, { positions, normals }];
    });
    const part: Part = { id: unique(options.name), name: options.name, color: options.color, ...madeOf(options.name, options.material), ...tied(options.name, options.bone), ...nested(options.name, options.parent), ...mesh, ...(keys.length && { keys: Object.fromEntries(keys) }) };
    if (!options.mirror) return push(part);
    const name = copyName(part.name);
    const flipped = part.keys && Object.fromEntries(Object.entries(part.keys).map(([id, key]) => [id, mirrored({ ...key, indices: new Uint32Array() })]));
    pair(part, { ...mirrored(part), id: unique(name), name, ...(flipped && { keys: flipped }), ...(part.bones && { bones: part.bones.map(copyName) }), ...(part.under && { under: copyName(part.under) }) });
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
    const rings = ({ slices }: { slices?: Slice[] }) => sliceRings(options.name, slices!, circle(ringSize(options)));
    add(options, rings(options), covered, { from: 'slices', rings });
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
    const rings = ({ points }: { points?: Limb[] }) => limbRings(options.name, points!, ringSize(options), true);
    add(options, rings(options), covered, { from: 'points', rings });
  }

  /**
   * One skin over several volumes that melt into each other. With `join`, it also carries on limbs that are
   * already there, from the plane where they are cut, with their outline and their colours.
   */
  function body(options: Omit<Common, 'mirror' | 'segments'> & {
    volumes: (Volume & { mirror?: boolean })[];
    join?: { on: string; at: Vec3; towards: Vec3; reach?: number }[];
    smooth?: number;
    detail?: number;
  }) {
    const { name, color, volumes, join = [], smooth = 3, detail = 0.7 } = options;
    if (!Array.isArray(volumes) || !volumes.length) throw new Error(`${name} : "volumes" est une liste de { points }, { slices } ou { center, radius }.`);
    for (const v of volumes) {
      if ('center' in v ? !isPoint(v.center, 3) || !isPoint(v.radius, 3) : 'points' in v ? !(v.points?.length >= 2) || !v.points.every((p) => isPoint(p, 4)) : !(v.slices?.length >= 2)) {
        throw new Error(`${name} : un volume est { points: [[x, y, z, rayon], …] }, { slices: […] } avec au moins deux éléments, ou { center: [x, y, z], radius: [x, y, z] }.`);
      }
      const sizes = 'center' in v ? v.radius : 'points' in v ? v.points.map((p) => p[3]) : v.slices.flatMap((s) => [s.rx, s.rz]);
      check(options, ['center' in v ? v.center : 'points' in v ? v.points : v.slices.map((s) => [s.y, s.x ?? 0, s.z ?? 0]), sizes].flat(2) as number[]);
      if (!sizes.every((s) => s > 0)) throw new Error(`${name} : chaque rayon doit être plus grand que 0.`);
      if ('slices' in v && new Set(v.slices.map((s) => s.y)).size < v.slices.length) throw new Error(`${name} : deux "slices" sont à la même hauteur.`);
    }
    if (!(smooth > 0) || !(detail >= 0.2)) throw new Error(`${name} : "smooth" doit être plus grand que 0, et "detail" valoir au moins 0.2.`);
    const joins = join.map(({ on, at, towards, reach = 6 }): Join => {
      const part = parts.find((p) => p.name === on && !p.flat);
      if (!part) throw new Error(`${name} : aucune forme "${on}" avant celle-ci ("join").`);
      if (!isPoint(at, 3) || !isPoint(towards, 3) || ![...at, ...towards, reach].every(Number.isFinite) || !(Math.hypot(...towards) > 0) || !(reach > 0)) throw new Error(`${name} : "join" contient des { on, at: [x, y, z], towards: [x, y, z], reach }, "towards" allant vers le membre.`);
      return { part, at, towards, reach };
    });
    const across = ({ mirror: _, ...v }: Volume & { mirror?: boolean }): Volume =>
      'center' in v ? { ...v, center: [-v.center[0], v.center[1], v.center[2]] } : 'points' in v ? { points: v.points.map(([x, y, z, r]) => [-x, y, z, r]) } : { slices: v.slices.map((s) => ({ ...s, x: -(s.x ?? 0) })) };
    const base = [1, 3, 5].map((k) => linear(parseInt(color.slice(k, k + 2), 16) / 255)) as Vec3;
    const made = melted(volumes.flatMap((v) => (v.mirror ? [v, across(v)] : [v])), joins, smooth, detail, base);
    if ('lost' in made) throw new Error(`${name} : "${join[made.lost].on}" n’est pas coupé en un seul contour par ce plan ("join").`);
    if ('heavy' in made) throw new Error(`${name} : trop de détails pour cette taille : augmente "detail".`);
    const { mesh, colors } = made;
    const keys = listed(name, options.keys).map(([id, key]) => {
      if (typeof key !== 'function') throw new Error(`${name} : "keys" attend pour "${id}" une fonction (x, y, z) => [x, y, z].`);
      return [id, displaced(name, mesh, key as Move)];
    });
    push({
      id: unique(name), name, color, ...madeOf(name, options.material), ...tied(name, options.bone), ...nested(name, options.parent), ...mesh,
      ...(joins.length && { surface: { tint: '#ffffff', alpha: 1, mode: 'opaque' as const, cutoff: 0.5, doubleSided: false, colors } }),
      ...(keys.length && { keys: Object.fromEntries(keys) }),
    });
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
    add(options, rings, covered);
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
  function layer(options: Common & Drawing & { on: string; shaded?: boolean; skin?: boolean }) {
    const { name, on, points, line, center, radius, edges, mirror, lift: higher = 0, skin, shaded = skin } = options;
    if ([points, line, center, edges].filter(Boolean).length !== 1) throw new Error(`${name} : donne "points", "line", "edges" ou "center" avec "radius".`);
    const target = parts.filter((p) => !p.flat && (p.name === on || p.name === copyName(on)));
    if (!target.length) throw new Error(`${name} : aucune forme "${on}" avant cette couche ("on").`);

    /** The two sides of a stroke, or of a band, from one end to the other. */
    const sides = ({ line, edges }: Drawing): [Vec2[], Vec2[]] => {
      if (edges) {
        if (!isPoint(edges, 2) || edges[0]?.length !== edges[1]?.length || !edges.every((e) => e?.length >= 2 && e.every((p) => isPoint(p, 2)))) {
          throw new Error(`${name} : "edges" contient deux lignes de [x, y], celle du haut puis celle du bas, avec autant de points.`);
        }
        return edges.map((e) => curve(e, 4)) as [Vec2[], Vec2[]];
      }
      if (!(line!.length >= 2) || !line!.every((p) => isPoint(p, 3))) throw new Error(`${name} : "line" contient au moins 2 [x, y, demi-épaisseur].`);
      const path = curve(line!, 8);
      const edge = (sign: number) => path.map(([x, y, r], i): Vec2 => {
        const [a, b] = [path[Math.max(0, i - 1)], path[Math.min(path.length - 1, i + 1)]];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const w = (sign * Math.max(0, r)) / len;
        return [x - (b[1] - a[1]) * w, y + (b[0] - a[0]) * w];
      });
      return [edge(1), edge(-1)];
    };
    const own = listed(name, options.keys) as [string, Drawing | ((x: number, y: number) => number[])][];
    const kind = (['line', 'edges', 'center', 'points'] as const).find((k) => options[k])!;
    for (const [id, key] of own) {
      if (typeof key !== 'function' && (kind === 'points' || !key?.[kind])) throw new Error(`${name} : "keys" attend pour "${id}" ${kind === 'points' ? '' : `un "${kind}" ou `}une fonction (x, y) => [x, y].`);
    }
    /** How far above the surface it is in each state. */
    const above = new Map<string | undefined, number>([[undefined, higher], ...own.flatMap(([id, key]): [string, number][] => (typeof key === 'function' || key.lift === undefined ? [] : [[id, key.lift]]))]);
    if (![...above.values()].every(Number.isFinite)) throw new Error(`${name} : "lift" est une distance.`);

    // A drawing that changes is a band wherever it can be: the same points then suit all its states.
    let band: { states: Map<string | null, [Vec2[], Vec2[]]>; rows: number; indices: number[] } | undefined;
    let outline: Vec2[] = [];
    if (edges || (line && own.length)) {
      const states = new Map<string | null, [Vec2[], Vec2[]]>([[null, sides(options)]]);
      for (const [id, key] of own) if (typeof key !== 'function') states.set(id, sides(key));
      const columns = states.get(null)![0].length;
      for (const [id, [top]] of states) if (top.length !== columns) throw new Error(`${name} : "${id}" doit garder autant de points que le dessin au repos.`);
      const heights = [...states.values()].flatMap(([top, bottom]) => top.map((p, i) => Math.hypot(p[0] - bottom[i][0], p[1] - bottom[i][1])));
      const rows = Math.max(1, Math.ceil(Math.max(...heights) / LAYER_EDGE));
      band = { states, rows, indices: bandIndices(columns, rows) };
      check(options, [...states.values()].flat(3));
    } else if (points) {
      if (!(points.length >= 3) || !points.every((p) => isPoint(p, 2))) throw new Error(`${name} : il faut au moins 3 "points" [x, y].`);
      outline = points.map((p) => [...p]);
    } else if (line) {
      const [left, right] = sides(options);
      outline = [...right, ...left.reverse()];
    } else {
      if (!isPoint(center, 2) || !isPoint(radius, 2)) throw new Error(`${name} : "center" et "radius" valent [x, y].`);
      outline = circle(48).map((a) => [center![0] + radius![0] * Math.cos(a), center![1] + radius![1] * Math.sin(a)]);
    }
    check(options, outline.flat());
    /** Where a point goes in one of the states, for a drawing that is not a band. */
    const goes = (key: Drawing | ((x: number, y: number) => number[])) => ([x, y]: Vec2): Vec2 => {
      const { center: c = center!, radius: r = radius! } = typeof key === 'function' ? {} : key;
      const to = typeof key === 'function' ? key(x, y) : [0, 1].map((k) => c[k] + (([x, y][k] - center![k]) * r[k]) / radius![k]);
      if (!isPoint(to, 2) || !to.every(Number.isFinite)) throw new Error(`${name} : "keys" donne une valeur absente ou qui n’est pas un nombre.`);
      return to as Vec2;
    };

    const order = layers.get(on) ?? 0;
    layers.set(on, order + 1);
    const lift = LAYER_BASE + order * LAYER_STEP;
    // The mirrored copy is laid on its own side: the shape below may not be symmetrical.
    const place = (label: string, side: 1 | -1): Part => {
      const flip = ([x, y]: Vec2): Vec2 => [x * side, y];
      const flat = band ? { points: between(...band.states.get(null)!, band.rows).map(flip), indices: band.indices } : fill(outline.map(flip), LAYER_EDGE);
      if (!flat?.indices.length) throw new Error(`${name} : le contour se croise ou n’a pas de surface.`);
      const lay = (spots: Vec2[], id?: string) => {
        const [xs, ys] = [0, 1].map((k) => spots.map((p) => p[k]));
        const below = target.map((t) => (id !== undefined && t.keys?.[id] ? { ...t, ...t.keys[id] } : t));
        const surfaceAt = facing(below, [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
        const found = spots.map((p) => {
          const at = surfaceAt(p);
          if (!at) throw new Error(`${label}${id === undefined ? '' : `, "${id}"`} : le point x=${p[0].toFixed(1)}, y=${p[1].toFixed(1)} dépasse de "${on}".`);
          return at;
        });
        return {
          found, below,
          positions: new Float32Array(spots.flatMap((p, i) => [p[0], p[1], found[i].z + lift + (above.get(id) ?? higher)])),
          normals: new Float32Array(found.flatMap(({ normal }) => (shaded ? normal : [0, 0, 1]))),
        };
      };
      // What is drawn on a surface that changes follows it.
      const names = new Set([...own.map(([id]) => id), ...drawingsOf(target)]);
      const states = [...names].map((id): [string, Vec2[]] => {
        const key = own.find(([o]) => o === id)?.[1];
        const lines = band?.states.get(id);
        return [id, lines ? between(...lines, band!.rows).map(flip) : key ? flat.points.map((p) => flip(goes(key)(flip(p)))) : flat.points];
      });
      const indices = new Uint32Array(flat.indices);
      const area = (spots: Vec2[]) => {
        let sum = 0;
        for (let t = 0; t < indices.length; t += 3) {
          const [a, b, c] = [0, 1, 2].map((k) => spots[indices[t + k]]);
          sum += (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        }
        return sum;
      };
      // A band may be closed at rest: its widest state says which way it faces.
      const all = [flat.points, ...states.map(([, spots]) => spots)];
      if (all.map(area).reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a)) < 0) {
        for (let t = 0; t < indices.length; t += 3) [indices[t + 1], indices[t + 2]] = [indices[t + 2], indices[t + 1]];
      }
      // Where the drawing covers the most, what lies below gives an eyelid its colours.
      const widest = all.map(area).reduce((best, a, i, sizes) => (Math.abs(a) > Math.abs(sizes[best]) ? i : best), 0);
      const worn = ({ found, below }: { found: Spot[]; below: Part[] }): Surface => ({
        tint: '#ffffff', alpha: 1, mode: 'opaque', cutoff: 0.5, doubleSided: false,
        colors: new Float32Array(found.flatMap(({ mesh, corners, weights }) => {
          const from = corners.map((v) => (below[mesh].surface?.bare ? [...below[mesh].surface!.colors!.subarray(v * 4, v * 4 + 3)] : colorAt(below[mesh], v).map(linear)));
          return [...[0, 1, 2].map((k) => from.reduce((sum, c, n) => sum + c[k] * weights[n], 0)), 1];
        })),
      });
      const bare = ({ positions, normals }: Pick<Mesh, 'positions' | 'normals'>) => ({ positions, normals });
      const middle = [0, 1].map((k) => (flat.points.reduce((m, p) => Math.min(m, p[k]), Infinity) + flat.points.reduce((m, p) => Math.max(m, p[k]), -Infinity)) / 2);
      const gap = (p: Part) => Math.hypot(centreOf(p)[0] - middle[0], centreOf(p)[1] - middle[1]);
      const below = target.reduce((a, b) => (gap(b) < gap(a) ? b : a));
      return {
        id: unique(label), name: label, color: options.color, ...madeOf(name, options.material), ...tied(name, options.bone), flat: true, ...(shaded && { shaded }), on: below.id,
        ...bare(lay(flat.points)), indices, ...(skin && { surface: worn(widest ? lay(states[widest - 1][1], states[widest - 1][0]) : lay(flat.points)) }),
        ...(states.length && { keys: Object.fromEntries(states.map(([id, spots]) => [id, bare(lay(spots, id))])) }),
      };
    };
    const first = place(name, 1);
    if (mirror) pair(first, place(copyName(name), -1));
    else push(first);
  }

  /** The pieces of the model, as they are and for each way of parting them along their folds. */
  const pieces = new Map<number | undefined, Piece[]>();
  const piecesFor = (folds?: number) => {
    let found = pieces.get(folds);
    if (!found) pieces.set(folds, (found = piecesOf(model, folds)));
    return found;
  };
  /** The triangles that the script took, for each shape of the model. */
  const taken = new Map<number, Set<number>>();
  /** Those that end up in a shape, apart from the calls with `rest`: what `rest` leaves out. */
  const used = new Map<number, Set<number>>();
  const note = (map: typeof taken, from: number, triangles: Iterable<number>) => {
    if (!map.has(from)) map.set(from, new Set());
    for (const t of triangles) map.get(from)!.add(t);
  };

  /** Leaves pieces of the model out of the scene, such as the eyes that a drawing replaces. */
  function drop({ pieces: numbers, folds, where }: { pieces: number[]; folds?: number; where?: (triangle: Triangle) => boolean }) {
    if (!model.length) throw new Error('« drop » a besoin d’un modèle importé, et ce projet n’en a pas.');
    const all = piecesFor(folds);
    if (!Array.isArray(numbers) || !numbers.length || !numbers.every((n) => all[n - 1])) throw new Error(`drop : "pieces" est une liste de numéros de morceaux, de 1 à ${all.length}.`);
    for (const n of numbers) {
      const { part, triangles } = all[n - 1];
      const gone = where ? suiting(model[part], triangles, where) : triangles;
      note(taken, part, gone);
      note(used, part, gone);
    }
  }

  /** How much a bone keeps each point of a shape, whatever the bones around it do. */
  const holding = (name: string, { positions }: Pick<Mesh, 'positions'>, { bone, where }: { bone: string; where: (x: number, y: number, z: number) => number }): Held => {
    if (typeof bone !== 'string' || !bone || typeof where !== 'function') throw new Error(`${name} : "hold" vaut { bone: "nom de l’os", where: (x, y, z) => de 0 à 1 }.`);
    const amounts = Float32Array.from({ length: positions.length / 3 }, (_, i) => {
      const k = where(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
      if (!Number.isFinite(k)) throw new Error(`${name} : la fonction de "hold" renvoie un nombre de 0 à 1.`);
      return Math.max(0, Math.min(1, k));
    });
    return { bone, amounts };
  };

  /** Takes pieces of the imported model, to cut, close or thicken them. The model itself never changes. */
  function take(options: {
    name: string;
    pieces: number[];
    color?: string;
    material?: Partial<Material>;
    bone?: string | string[];
    parent?: string;
    hold?: { bone: string; where: (x: number, y: number, z: number) => number };
    keys?: Record<string, Move>;
    where?: (triangle: Triangle) => boolean;
    folds?: number;
    rest?: boolean;
    keep?: Plane | Plane[];
    cut?: Curve | Curve[];
    detail?: number;
    heal?: Curve;
    repaint?: Curve;
    seam?: Plane | Curve | (Plane | Curve)[];
    smooth?: Curve;
    paint?: { color: string; where?: Curve } | { color: string; where?: Curve }[];
    fill?: Vec3;
    lift?: number;
    thickness?: number;
    close?: boolean | Vec3 | Closing;
  }) {
    const { name, pieces: numbers, color, where, folds, rest, keep = [], cut = [], detail = 0.3, heal: marks, repaint, seam = [], smooth, paint = [], fill, lift = 0, thickness, close = !thickness } = options;
    if (!model.length) throw new Error(`${name} : « take » a besoin d’un modèle importé, et ce projet n’en a pas.`);
    if (folds !== undefined && !(folds > 0 && folds < 180)) throw new Error(`${name} : "folds" est un angle en degrés, par exemple 10.`);
    const all = piecesFor(folds);
    if (!Array.isArray(numbers) || !numbers.length) throw new Error(`${name} : "pieces" est une liste de numéros de morceaux.`);
    const chosen = numbers.map((n) => {
      const piece = all[n - 1];
      if (!piece) throw new Error(`${name} : le morceau ${n} n’existe pas, il y en a ${all.length}.`);
      return piece;
    });
    const from = chosen[0].part;
    if (chosen.some((p) => p.part !== from)) throw new Error(`${name} : ces morceaux viennent de formes différentes du modèle. Prends-les séparément.`);
    const planes = Array.isArray(keep) ? keep : [keep];
    const isPlane = ({ at, towards }: Plane) => isPoint(at, 3) && isPoint(towards, 3) && Math.hypot(...towards) > 0;
    if (!planes.every(isPlane)) {
      throw new Error(`${name} : "keep" contient des plans { at: [x, y, z], towards: [x, y, z] }.`);
    }
    const curves = [cut].flat();
    if (!curves.every((c) => typeof c === 'function')) throw new Error(`${name} : "cut" est une fonction (x, y, z) => nombre, positif du côté à garder.`);
    if (marks !== undefined && typeof marks !== 'function') throw new Error(`${name} : "heal" est une fonction (x, y, z) => nombre, positif là où le dessin de l’image doit disparaître.`);
    if (repaint !== undefined && typeof repaint !== 'function') throw new Error(`${name} : "repaint" est une fonction (x, y, z) => nombre, positif là où la couleur de l’image doit disparaître.`);
    if (smooth !== undefined && typeof smooth !== 'function') throw new Error(`${name} : "smooth" est une fonction (x, y, z) => de 0 à 1.`);
    const paints = [paint].flat();
    for (const p of paints) {
      if (!p || typeof p.color !== 'string' || (p.where !== undefined && typeof p.where !== 'function')) throw new Error(`${name} : "paint" vaut { color: "#4a7c59", where: (x, y, z) => nombre, positif là où il faut peindre }, ou une liste.`);
      check({ name, color: p.color }, []);
    }
    const seams = [seam].flat();
    if (!seams.every((s) => typeof s === 'function' || (s && isPlane(s)))) throw new Error(`${name} : "seam" est un plan { at: [x, y, z], towards: [x, y, z] } ou une fonction (x, y, z) => nombre, positif d’un côté de la ligne et négatif de l’autre.`);
    if (seams.length && !repaint) throw new Error(`${name} : "seam" sert avec "repaint", qui dit où les couleurs changent.`);
    if (Array.isArray(close) && !isPoint(close, 3)) throw new Error(`${name} : "close" est vrai, faux, un point [x, y, z] ou une fonction.`);
    if (fill && !isPoint(fill, 3)) throw new Error(`${name} : "fill" est un point [x, y, z].`);
    if (!Number.isFinite(lift)) throw new Error(`${name} : "lift" est une distance.`);
    if (!(detail >= 0.05)) throw new Error(`${name} : "detail" est une longueur d’au moins 0.05.`);
    if (thickness !== undefined && !(thickness > 0)) throw new Error(`${name} : "thickness" doit être plus grand que 0.`);
    check({ name, color: color ?? model[from].color }, planes.flatMap((p) => [...p.at, ...p.towards]));

    const { positions, normals, indices, surface } = model[from];
    const source = { positions, normals, indices, surface, color: model[from].color };
    const triangles = [...new Set(chosen)].flatMap((p) => [...p.triangles]);
    let kept = rest ? triangles.filter((t) => !used.get(from)?.has(t)) : triangles;
    if (where) kept = suiting(source, kept, where);
    let mesh = pick(source, kept);
    // On the points of the model itself: those added along a cut would show its flat sides.
    if (smooth) mesh = soften(mesh, smooth);
    if (fill) mesh = closeHoles(mesh, fill);
    for (const plane of planes) mesh = clip(mesh, plane);
    // Healed before the curves, for a shape to be cut out of the healed skin.
    if (marks) mesh = heal(mesh, marks, detail);
    if (repaint) mesh = recolour(mesh, repaint, detail, seams);
    // With something painted on it, a chosen colour is the first coat.
    const coats = paints.length && color ? [{ color, where: undefined }, ...paints] : paints;
    if (coats.length && !mesh.surface) mesh = { ...mesh, surface: { tint: color ?? model[from].color, alpha: 1, mode: 'opaque', cutoff: 0.5, doubleSided: false } };
    for (const coat of coats) mesh = colour(mesh, coat.color, coat.where, detail);
    for (const curve of curves) mesh = clip(refine(mesh, curve, detail), curve);
    if (lift) mesh = raise(mesh, lift);
    // The holes to close one by one are closed before the garment gets its thickness.
    if (typeof close === 'function') mesh = closeHoles(mesh, close);
    if (thickness) mesh = thicken(mesh, thickness);
    if (close === true || Array.isArray(close)) mesh = closeHoles(mesh, close === true ? undefined : close);
    if (!mesh.indices.length) throw new Error(`${name} : il ne reste rien de ces morceaux.`);
    const held = options.hold && holding(name, mesh, options.hold);
    note(taken, from, triangles);
    if (!rest) note(used, from, kept);
    // A chosen colour replaces the image.
    const keys = listed(name, options.keys).map(([id, key]) => {
      if (typeof key !== 'function') throw new Error(`${name} : "keys" attend pour "${id}" une fonction (x, y, z) => [x, y, z].`);
      return [id, displaced(name, mesh, key as Move)];
    });
    parts.push({ ...mesh, id: unique(name), name, color: color ?? colorOf(mesh), surface: color && !coats.length ? undefined : mesh.surface, origin: model[from].origin, ...madeOf(name, options.material), ...tied(name, options.bone), ...nested(name, options.parent), ...(held && { held }), from, ...(keys.length && { keys: Object.fromEntries(keys) }) });
  }

  const bones: Bone[] = [];
  const poses: Record<string, Pose> = {};
  const animations: Record<string, Animation> = {};

  /** The points of the automatic skeleton, and the bones it took out. */
  let markers: Markers | undefined;
  const gone = new Set<string>();

  /**
   * The usual skeleton of someone standing, from a few points. It takes the place of the bones of the same
   * name. The others stay, a plait for instance, as long as something still carries them.
   */
  function skeleton(options: MarkerOptions) {
    markers = readMarkers(options);
    const made = skeletonOf(markers);
    const old = bones.splice(0, bones.length, ...made);
    const usual = new Set(made.map((b) => b.id));
    for (const b of old) {
      if (usual.has(b.id)) continue;
      const parent = b.parent < 0 ? -1 : bones.findIndex((o) => o.id === old[b.parent].id);
      if (parent < 0) gone.add(b.id);
      else bones.push({ ...b, parent, twin: undefined });
    }
  }

  /** A bone of the skeleton. The first one carries the whole body. */
  function bone(options: {
    name: string;
    parent?: string;
    at: Vec3;
    to: Vec3;
    mirror?: boolean;
    blend?: number;
    radius?: number;
    bend?: Vec3;
    spring?: boolean | Partial<Spring>;
  }) {
    const { name, parent, at, to, mirror, blend = 5, bend, spring } = options;
    if (typeof name !== 'string' || !name) throw new Error('Chaque os a besoin d’un "name".');
    if (!isPoint(at, 3) || !isPoint(to, 3) || ![...at, ...to].every(Number.isFinite)) throw new Error(`${name} : "at" et "to" valent [x, y, z].`);
    if (Math.hypot(...sub(to, at)) < 0.1) throw new Error(`${name} : "at" et "to" sont confondus.`);
    const radius = options.radius ?? Infinity;
    if (!(blend > 0) || !(radius > 0)) throw new Error(`${name} : "blend" et "radius" doivent être plus grands que 0.`);
    if (bend && !(isPoint(bend, 3) && Math.hypot(...bend) > 0)) throw new Error(`${name} : "bend" est une direction [x, y, z].`);
    if (!parent && bones.length) throw new Error(`${name} : il manque "parent". Seul le premier os n’en a pas.`);
    const above = parent ? bones.findIndex((b) => b.id === parent) : -1;
    if (parent && above < 0) throw new Error(`${name} : l’os "${parent}" doit être créé avant.`);
    const loose: Spring = { stiffness: 0.35, damping: 0.4, hang: 0.5, ...(typeof spring === 'object' && spring) };
    const { away, ...amounts } = loose;
    if (away && !(isPoint(away, 3) && Math.hypot(...away) > 0)) throw new Error(`${name} : "away" est une direction [x, y, z].`);
    for (const key of Object.keys(amounts) as (keyof typeof amounts)[]) {
      if (!['stiffness', 'damping', 'hang'].includes(key)) throw new Error(`${name} : "spring" ne connaît pas "${key}", seulement stiffness, damping, hang et away.`);
      if (!(amounts[key] >= 0 && amounts[key] <= 1)) throw new Error(`${name} : "${key}" va de 0 à 1.`);
    }
    const down = to[1] - at[1] < -0.5 * Math.hypot(...sub(to, at));
    const push = (id: string, side: number, parentIndex: number) => {
      if (bones.some((b) => b.id === id)) throw new Error(`${name} : un os porte déjà le nom "${id}".`);
      if (bones.length >= MAX_BONES) throw new Error(`Trop d’os : ${MAX_BONES} au maximum.`);
      const flip = (v: Vec3): Vec3 => [v[0] * side, v[1], v[2]];
      // A knee folds forwards, an elbow backwards.
      bones.push({ id, parent: parentIndex, at: flip(at), to: flip(to), blend, radius: options.radius ?? bones[parentIndex]?.radius ?? Infinity, bend: flip(bend ?? [0, 0, down ? 1 : -1]), ...(spring && { spring: { ...loose, ...(away && { away: flip(away) }) } }) });
      return bones.length - 1;
    };
    const first = push(name, 1, above);
    if (!mirror) return;
    if (!parent) throw new Error(`${name} : le premier os n’a pas de copie en miroir.`);
    const other = bones.findIndex((b) => b.id === copyName(parent));
    push(copyName(name), -1, other < 0 ? above : other);
    [bones[first].twin, bones[first + 1].twin] = [first + 1, first];
  }

  /** Where a bone turns, at rest: movements written from it still suit the skeleton once the user moves its points. */
  function joint(name: string): Vec3 {
    const found = bones.find((b) => b.id === name);
    if (!found) throw new Error(`joint : aucun os "${name}" avant cette ligne.`);
    return [...found.at];
  }

  /** Part of the way between two poses, for a movement that goes from one to the other: 0 is the first, 1 the second. */
  function mix(first: Written, second: Written, amount: number): Written {
    for (const p of [first, second]) {
      if (typeof p !== 'object' || p === null) throw new Error('mix : il faut deux poses, puis un nombre de 0 à 1.');
      checkPose('mix', p);
    }
    if (!Number.isFinite(amount)) throw new Error('mix : il faut deux poses, puis un nombre de 0 à 1.');
    return mixed(bones, first, second, Math.max(0, Math.min(1, amount)));
  }

  /** A pose the user can choose in the app. */
  function pose(options: { name: string; bones: Written }) {
    const { name, bones: turns } = options;
    if (typeof name !== 'string' || !name) throw new Error('Chaque pose a besoin d’un "name".');
    if (typeof turns !== 'object' || turns === null) throw new Error(`${name} : "bones" vaut { "nom de l’os": { turn, move, reach } }.`);
    checkPose(name, turns);
    poses[name] = tidyPose(spelled(bones, turns));
  }
  /** A movement the user can play. `at` gives the pose for a moment that goes from 0 to 1. */
  function animation(options: { name: string; duration: number; at: (t: number) => Written; loop?: boolean; travel?: number }) {
    const { name, duration, at, loop = true, travel = 0 } = options;
    if (typeof name !== 'string' || !name) throw new Error('Chaque animation a besoin d’un "name".');
    if (!(duration >= 0.1 && duration <= MAX_SECONDS)) throw new Error(`${name} : "duration" va de 0.1 à ${MAX_SECONDS} secondes.`);
    if (typeof at !== 'function') throw new Error(`${name} : "at" est une fonction (t) => ({ "nom de l’os": { turn, move, reach } }), où t va de 0 à 1.`);
    if (!Number.isFinite(travel)) throw new Error(`${name} : "travel" est une distance.`);
    const count = Math.max(2, Math.round(duration * FPS));
    animations[name] = {
      duration, loop, travel,
      poses: Array.from({ length: loop ? count : count + 1 }, (_, i) => {
        const turns = at(i / count);
        if (typeof turns !== 'object' || turns === null) throw new Error(`${name} : "at" doit renvoyer une pose.`);
        checkPose(name, turns);
        return tidyPose(spelled(bones, turns));
      }),
    };
  }
  const checkPose = (name: string, turns: Written) => {
    const drawings = drawingsOf(parts);
    for (const [id, turn] of Object.entries(turns)) {
      const index = bones.findIndex((b) => b.id === id);
      if (index < 0 && !drawings.includes(id)) throw new Error(`${name} : aucun os "${id}"${drawings.length ? ', ni aucune expression de ce nom' : ''}.`);
      if (index < 0 || typeof turn === 'number') {
        if (index >= 0) throw new Error(`${name}, ${id} : un os attend { turn, move, reach }.`);
        if (typeof turn !== 'number' || !(turn >= -1e-6 && turn <= 1 + 1e-6)) throw new Error(`${name}, ${id} : une expression va de 0 à 1.`);
        continue;
      }
      for (const [key, value] of Object.entries(turn) as [keyof Turn, unknown][]) {
        if (key === 'steady') {
          if (typeof value !== 'boolean') throw new Error(`${name}, ${id} : "steady" vaut true ou false.`);
          continue;
        }
        if (key === 'curl') {
          if (!Number.isFinite(value)) throw new Error(`${name}, ${id} : "curl" va de 0, ouvert, à 1, fermé.`);
          // A hand of the automatic skeleton may have no fingers any more: it then stays as it is.
          const whole = markers && [namesOf('left').hand, namesOf('right').hand].includes(id);
          if (!whole && !curling(bones, index).length) throw new Error(`${name}, ${id} : "curl" ferme une main ou un doigt qui a ses os, donc "hand" dans skeleton.`);
          continue;
        }
        if (!['turn', 'move', 'reach', 'pole'].includes(key)) throw new Error(`${name}, ${id} : "${key}" n’existe pas, seulement turn, move, reach, pole, steady et curl.`);
        if (!isPoint(value, 3) || !(value as Vec3).every(Number.isFinite)) throw new Error(`${name}, ${id} : "${key}" vaut [x, y, z].`);
      }
      if (turn.reach && !limbOf(bones, index)) throw new Error(`${name}, ${id} : "reach" demande deux os à plier avant lui, sans compter le premier os.`);
    }
  };

  /** Finds the same bone on the other side when the names are not those of a mirror. */
  const pairBones = () => {
    bones.forEach((b, i) => {
      if (b.twin !== undefined || Math.abs(b.at[0]) + Math.abs(b.to[0]) < 1) return;
      const match = bones.findIndex((o, k) => k !== i && o.twin === undefined
        && Math.hypot(o.at[0] + b.at[0], o.at[1] - b.at[1], o.at[2] - b.at[2]) < 1.5 && Math.hypot(o.to[0] + b.to[0], o.to[1] - b.to[1], o.to[2] - b.to[2]) < 1.5);
      if (match >= 0) [b.twin, bones[match].twin] = [match, i];
    });
  };
  const rig = (): Rig => {
    pairBones();
    // Poses written for bones that are gone keep the rest.
    const kept = (pose: Pose): Pose => (gone.size ? Object.fromEntries(Object.entries(pose).filter(([id]) => !gone.has(id))) : pose);
    return {
      bones, ...(markers && { markers }),
      poses: markers && !Object.keys(poses).length ? posesOf(markers, bones) : Object.fromEntries(Object.entries(poses).map(([name, p]) => [name, kept(p)])),
      animations: Object.fromEntries(Object.entries(animations).map(([name, a]) => [name, { ...a, poses: a.poses.map(kept) }])),
    };
  };

  const finish = (): Part[] => {
    pairBones();
    const shared = drawingsOf(parts).find((id) => bones.some((b) => b.id === id));
    if (shared) throw new Error(`"${shared}" est à la fois un os et une expression.`);
    const known = new Set(bones.map((b) => b.id));
    const byId = new Map(parts.map((p) => [p.id, p]));
    /** For the copy in a mirror: the bone of the other side, or the same one when it is in the middle. */
    const across = (id: string) => {
      const plain = id.slice(0, -copyName('').length);
      const twin = bones.find((b) => b.id === plain)?.twin;
      return twin === undefined ? plain : bones[twin].id;
    };
    const tiedParts = placed(gathered()).map((part) => {
      if (part.held && gone.has(part.held.bone)) part = { ...part, held: undefined };
      if (part.held && !known.has(part.held.bone)) throw new Error(`${part.name} : aucun os "${part.held.bone}" ("hold").`);
      // A drawing follows the shape it is laid on.
      const all = part.bones ?? (part.on ? byId.get(part.on)?.bones : undefined);
      const named = all?.filter((id) => !gone.has(id));
      if (!named?.length) return part.bones ? { ...part, bones: undefined } : part;
      const real = named.map((id) => (known.has(id) || !id.endsWith(copyName('')) ? id : across(id)));
      const wrong = real.find((id) => !known.has(id));
      if (wrong) throw new Error(`${part.name} : aucun os "${wrong}".`);
      return { ...part, bones: real };
    });
    return markers ? tieHands(tieHead(tiedParts, markers), markers, bones) : tiedParts;
  };

  /** Finds the shape that each one is put under. */
  const placed = (all: Part[]): Part[] => {
    const named = (name: string) => all.find((p) => p.id === name) ?? all.find((p) => p.name === name);
    const out = all.map((part) => {
      if (!part.under) return part;
      const plain = part.under.endsWith(copyName('')) ? part.under.slice(0, -copyName('').length) : part.under;
      // A copy in a mirror goes under the copy of its parent, or under the same one when it is in the middle.
      const above = named(part.under) ?? named(plain);
      if (!above || above.flat) throw new Error(`${part.name} : aucune forme "${plain}" où la ranger ("parent").`);
      return { ...part, under: above.id };
    });
    const under = new Map(out.map((p) => [p.id, p.under]));
    for (const { id, name } of out) {
      let at = under.get(id);
      for (let n = 0; at !== undefined && at !== id && n < out.length; n++) at = under.get(at);
      if (at === id) throw new Error(`${name} : cette forme ne peut pas être rangée dans elle-même ("parent").`);
    }
    return out;
  };

  /** Every shape, with what the script left of the model once it started taking it apart. */
  const gathered = (): Part[] => {
    if (!taken.size) return parts;
    const rest = model.flatMap((part, from) => {
      const gone = taken.get(from);
      const left = Array.from({ length: part.indices.length / 3 }, (_, t) => t).filter((t) => !gone?.has(t));
      if (!left.length) return [];
      const mesh = pick(part, left);
      return [{ ...mesh, id: unique(REST), name: REST, color: colorOf(mesh), from }];
    });
    return [...parts, ...rest];
  };

  return { parts, finish, rig, api: { loft, ellipsoid, tube, body, strand, cloth, layer, take, drop, bone, joint, skeleton, mix, pose, animation } };
}
