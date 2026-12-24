// What the user changes by hand, on top of the script. Each shape turns and grows around its own
// centre, and a face layer first follows the shape it is laid on. A shape put under another one keeps
// its own change: moving the one above writes the same movement in all those below.
import { tidyMaterial, type Material } from './look.ts';
import { centreOf, cross, type Vec3 } from './mesh.ts';
import type { Part } from './shapes.ts';

export interface Adjustment {
  move?: Vec3;
  /** Degrees around x, then y, then z. */
  turn?: Vec3;
  scale?: Vec3;
  color?: string;
  material?: Partial<Material>;
  /** Only hidden in the scene: the shape still counts in the comparison. */
  hidden?: boolean;
  removed?: boolean;
  /** The shape the user put it under, whose movements it follows. Empty when they took it out of where the script puts it. */
  parent?: string;
}
/** Adjustments by shape id. */
export type Layers = Record<string, Adjustment>;
/** x, y, z, w */
export type Quat = [number, number, number, number];

const RADIAN = Math.PI / 180;
const round = (v: number) => Math.round(v * 1000) / 1000 + 0;

export function quatOf([x, y, z]: Vec3 = [0, 0, 0]): Quat {
  const [sx, sy, sz] = [x, y, z].map((v) => Math.sin((v * RADIAN) / 2));
  const [cx, cy, cz] = [x, y, z].map((v) => Math.cos((v * RADIAN) / 2));
  return [
    sx * cy * cz - cx * sy * sz,
    cx * sy * cz + sx * cy * sz,
    cx * cy * sz - sx * sy * cz,
    cx * cy * cz + sx * sy * sz,
  ];
}

type Rows = [Vec3, Vec3, Vec3];

/** The rotation as three rows. */
function rowsOf([x, y, z, w]: Quat): Rows {
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
    [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
    [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)],
  ];
}

function turnOfRows([a, b, c]: Rows): Vec3 {
  const y = Math.asin(Math.max(-1, Math.min(1, -c[0])));
  // A quarter turn around y makes the two others the same: all of it goes to x.
  const [x, z] = Math.abs(c[0]) > 1 - 1e-9 ? [Math.atan2(-c[0] * a[1], b[1]), 0] : [Math.atan2(c[1], c[2]), Math.atan2(b[0], a[0])];
  return [x / RADIAN, y / RADIAN, z / RADIAN];
}
export const turnOf = (q: Quat): Vec3 => turnOfRows(rowsOf(q));

/** The same change on the other side of the body. */
export function mirrorOf(change: Adjustment): Adjustment {
  const out = { ...change };
  if (change.move) out.move = [-change.move[0], change.move[1], change.move[2]];
  if (change.turn) out.turn = [change.turn[0], -change.turn[1], -change.turn[2]];
  return out;
}

/** The same change once everything has made a quarter turn around the vertical axis. */
export function quarterOf(change: Adjustment): Adjustment {
  const out = { ...change };
  if (change.move) out.move = [change.move[2], change.move[1], -change.move[0]];
  if (change.scale) out.scale = [change.scale[2], change.scale[1], change.scale[0]];
  if (change.turn) {
    const [x, y, z, w] = quatOf(change.turn);
    out.turn = turnOf([z, y, -x, w]);
  }
  return out;
}

/** Rounds the values and leaves out those that change nothing. */
export function tidy({ move, turn, scale, color, material, hidden, removed, parent }: Adjustment): Adjustment | null {
  const out: Adjustment = {};
  const keep = (key: 'move' | 'turn' | 'scale', value: Vec3 | undefined, neutral: number) => {
    const rounded = value?.map(round) as Vec3 | undefined;
    if (rounded?.some((v) => v !== neutral)) out[key] = rounded;
  };
  keep('move', move, 0);
  keep('turn', turn, 0);
  keep('scale', scale, 1);
  if (color) out.color = color;
  const made = tidyMaterial(material);
  if (made) out.material = made;
  if (hidden) out.hidden = true;
  if (removed) out.removed = true;
  if (parent !== undefined) out.parent = parent;
  return Object.keys(out).length ? out : null;
}

/** Applies a change to some shapes, and gives back the new list of adjustments. */
export function change(layers: Layers, ids: string[], edit: (old: Adjustment, id: string) => Adjustment): Layers {
  const out = { ...layers };
  for (const id of ids) {
    const next = tidy(edit(out[id] ?? {}, id));
    if (next) out[id] = next;
    else delete out[id];
  }
  return out;
}

function transformed(part: Part, centre: Vec3, { move = [0, 0, 0], turn, scale = [1, 1, 1] }: Adjustment): Part {
  const [a, b, c] = rowsOf(quatOf(turn));
  const [sx, sy, sz] = scale;
  const [ox, oy, oz] = [0, 1, 2].map((k) => centre[k] + move[k]);
  const apply = (of: Pick<Part, 'positions' | 'normals'>) => {
    const positions = of.positions.slice();
    const normals = of.normals.slice();
    for (let i = 0; i < positions.length; i += 3) {
      const x = (positions[i] - centre[0]) * sx, y = (positions[i + 1] - centre[1]) * sy, z = (positions[i + 2] - centre[2]) * sz;
      positions[i] = ox + a[0] * x + a[1] * y + a[2] * z;
      positions[i + 1] = oy + b[0] * x + b[1] * y + b[2] * z;
      positions[i + 2] = oz + c[0] * x + c[1] * y + c[2] * z;
      const u = normals[i] / sx, v = normals[i + 1] / sy, w = normals[i + 2] / sz;
      const length = Math.sqrt(u * u + v * v + w * w) || 1;
      normals[i] = (a[0] * u + a[1] * v + a[2] * w) / length;
      normals[i + 1] = (b[0] * u + b[1] * v + b[2] * w) / length;
      normals[i + 2] = (c[0] * u + c[1] * v + c[2] * w) / length;
    }
    return { positions, normals };
  };
  // What the face can look like moves along.
  const keys = part.keys && Object.fromEntries(Object.entries(part.keys).map(([name, key]) => [name, apply(key)]));
  return { ...part, ...apply(part), ...(keys && { keys }) };
}

/** The shapes as the user left them. */
export function adjust(parts: Part[], layers: Layers): Part[] {
  const byId = new Map(parts.map((part) => [part.id, part]));
  return parts.flatMap((part) => {
    const chain = [part, part.on ? byId.get(part.on) : undefined].filter((p) => p !== undefined);
    if (chain.some(({ id }) => layers[id]?.removed)) return [];
    let out = part;
    for (const step of chain) {
      const a = layers[step.id];
      if (a?.move || a?.turn || a?.scale) out = transformed(out, centreOf(step), a);
    }
    const color = layers[part.id]?.color;
    return [color ? { ...out, color } : out];
  });
}

// --- Shapes that move together

/** The shape that each one follows: the one it is drawn on, or else the one the user put it under, or else the script. */
export function parentsOf(parts: Part[], layers: Layers): Map<string, string> {
  const known = new Set(parts.map((p) => p.id));
  const out = new Map<string, string>();
  for (const { id, on, under } of parts) {
    const chosen = layers[id]?.parent;
    const parent = on ?? (chosen === '' || (chosen !== undefined && known.has(chosen)) ? chosen : under);
    if (parent === undefined || !known.has(parent)) continue;
    // A file may hold a loop: the link that would close it is left out.
    let above: string | undefined = parent;
    while (above !== undefined && above !== id) above = out.get(above);
    if (above === undefined) out.set(id, parent);
  }
  return out;
}

/** These shapes and all those that follow them. */
export function branchOf(parts: Part[], layers: Layers, ids: Iterable<string>): Set<string> {
  const parents = parentsOf(parts, layers);
  const wanted = new Set(ids);
  return new Set(parts.filter(({ id }) => {
    for (let at: string | undefined = id; at !== undefined; at = parents.get(at)) if (wanted.has(at)) return true;
    return false;
  }).map((p) => p.id));
}

/** Those of the shapes that don't follow another one of them. */
export function rootsOf(parts: Part[], layers: Layers, ids: string[]): string[] {
  const parents = parentsOf(parts, layers);
  const chosen = new Set(ids);
  return ids.filter((id) => {
    for (let at = parents.get(id); at !== undefined; at = parents.get(at)) if (chosen.has(at)) return false;
    return true;
  });
}

/** Puts shapes under another one, or out of any. Whatever would make a loop, or is drawn on a shape, stays where it is. */
export function nest(parts: Part[], layers: Layers, ids: string[], under: string | null, symmetry: boolean): Layers {
  const byId = new Map(parts.map((p) => [p.id, p]));
  const target = under === null ? undefined : byId.get(under)?.on ?? under;
  let next = layers;
  const put = (id: string, parent: string | undefined) => {
    if (byId.get(id)?.on || (parent !== undefined && branchOf(parts, next, [id]).has(parent))) return;
    // Back where the script has it, there is nothing left to say.
    const from = byId.get(id)?.under;
    next = change(next, [id], (old) => ({ ...old, parent: parent === from ? undefined : parent ?? '' }));
  };
  for (const id of rootsOf(parts, layers, ids)) {
    put(id, target);
    const twin = symmetry ? byId.get(id)?.twin : undefined;
    if (twin && !ids.includes(twin)) put(twin, target && (byId.get(target)?.twin ?? target));
  }
  return next;
}

/** A movement of space: where each axis goes, by rows, then a shift. */
interface Motion {
  rows: Rows;
  shift: Vec3;
}
const STILL: Rows = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const turned = (rows: Rows, v: Vec3) => rows.map((row) => dot(row, v)) as Vec3;
const flip = ([a, b, c]: Rows): Rows => [[a[0], b[0], c[0]], [a[1], b[1], c[1]], [a[2], b[2], c[2]]];
const product = (a: Rows, b: Rows): Rows => flip(flip(b).map((column) => turned(a, column)) as Rows);
/** The inverse, with rows and columns swapped. */
const inverse = ([a, b, c]: Rows): Rows => {
  const size = dot(a, cross(b, c));
  return [cross(b, c), cross(c, a), cross(a, b)].map((row) => row.map((v) => v / size)) as Rows;
};
const after = (a: Motion, b: Motion): Motion => ({ rows: product(a.rows, b.rows), shift: turned(a.rows, b.shift).map((v, k) => v + a.shift[k]) as Vec3 });
const undoing = ({ rows, shift }: Motion): Motion => {
  const back = flip(inverse(rows));
  return { rows: back, shift: turned(back, shift).map((v) => -v) as Vec3 };
};
/** The same movement on the other side of the body. */
const opposite = ({ rows, shift: [x, y, z] }: Motion): Motion => ({ rows: rows.map((row, i) => row.map((v, j) => ((i === 0) !== (j === 0) ? -v : v))) as Rows, shift: [-x, y, z] });

/** What an adjustment does to space, around a given centre. */
export function motionOf(centre: Vec3, { move = [0, 0, 0], turn, scale = [1, 1, 1] }: Adjustment): Motion {
  const rows = rowsOf(quatOf(turn)).map((row) => row.map((v, k) => v * scale[k])) as Rows;
  const from = turned(rows, centre);
  return { rows, shift: centre.map((v, k) => v + move[k] - from[k]) as Vec3 };
}

/** The turn and the scale closest to a change of the axes. Exact, unless a turned shape is stretched along one axis only. */
function split(rows: Rows): Required<Pick<Adjustment, 'turn' | 'scale'>> {
  const columns = flip(rows);
  const scale = columns.map((c) => Math.hypot(...c)) as Vec3;
  let pure = flip(columns.map((c, k) => c.map((v) => v / scale[k])) as Rows);
  for (let i = 0; i < 12; i++) {
    const other = inverse(pure);
    pure = pure.map((row, a) => row.map((v, b) => (v + other[a][b]) / 2)) as Rows;
  }
  return { turn: turnOfRows(pure), scale };
}

const centres = new WeakMap<Part, Vec3>();
const middle = (part: Part) => {
  let found = centres.get(part);
  if (!found) centres.set(part, (found = centreOf(part)));
  return found;
};

/** Values are rounded each time they are written: there and back would leave a trace. */
const settle = (v: Vec3, neutral = 0) => v.map((n) => (Math.abs(n - neutral) < 0.005 ? neutral : n)) as Vec3;

/** Gives some shapes a movement of the scene. What is drawn on one that moves already goes with it. */
function push(parts: Part[], layers: Layers, ids: Set<string>, moving: Set<string>, by: Motion): Layers {
  const byId = new Map(parts.map((p) => [p.id, p]));
  let next = layers;
  for (const part of parts) {
    if (!ids.has(part.id) || (part.on && moving.has(part.on))) continue;
    const base = part.on ? byId.get(part.on) : undefined;
    const below = base && motionOf(middle(base), layers[base.id] ?? {});
    const { rows, shift } = below ? after(undoing(below), after(by, below)) : by;
    const centre = middle(part);
    next = change(next, [part.id], (old) => {
      const at = turned(rows, centre.map((v, k) => v + (old.move?.[k] ?? 0)) as Vec3);
      const move = at.map((v, k) => v + shift[k] - centre[k]) as Vec3;
      const slides = rows.every((row, i) => row.every((v, k) => Math.abs(v - STILL[i][k]) < 1e-9));
      if (slides) return { ...old, move: settle(move) };
      const { turn, scale } = split(product(rows, motionOf([0, 0, 0], { turn: old.turn, scale: old.scale }).rows));
      return { ...old, move: settle(move), turn: settle(turn), scale: settle(scale, 1) };
    });
  }
  return next;
}

/** Moves the shapes that are not `done` yet, then their twins and those that follow these on the other side. */
function spread(parts: Part[], layers: Layers, moving: Set<string>, done: Set<string>, by: Motion, symmetry: boolean): Layers {
  const left = new Set([...moving].filter((id) => !done.has(id)));
  let next = push(parts, layers, left, moving, by);
  if (!symmetry) return next;
  const twins = new Set([...done].filter((id) => !moving.has(id)));
  for (const { id, twin, on } of parts) {
    if (!left.has(id) || !twin || moving.has(twin) || done.has(twin) || (on && moving.has(on))) continue;
    twins.add(twin);
    const { move, turn, scale } = next[id] ?? {};
    next = change(next, [twin], (old) => ({ ...old, ...mirrorOf({ move, turn, scale }) }));
  }
  const others = new Set([...branchOf(parts, layers, twins)].filter((id) => !moving.has(id)));
  return push(parts, next, new Set([...others].filter((id) => !twins.has(id))), others, opposite(by));
}

/** Moves shapes as one block, along with those that follow them. `edit` turns and grows them around `centre`. */
export const moveTogether = (parts: Part[], layers: Layers, ids: string[], centre: Vec3, edit: Adjustment, symmetry: boolean): Layers =>
  spread(parts, layers, branchOf(parts, layers, ids), new Set(), motionOf(centre, edit), symmetry);

/** Changes one shape, and its twin too with `symmetry`. Those that follow it move along. */
export function changeOne(parts: Part[], layers: Layers, id: string, edit: Adjustment, symmetry: boolean): Layers {
  const byId = new Map(parts.map((p) => [p.id, p]));
  const part = byId.get(id);
  const { hidden, parent, ...shared } = edit;
  const twin = symmetry && Object.keys(shared).length ? part?.twin : undefined;
  let next = change(layers, [id], (old) => ({ ...old, ...edit }));
  if (twin) next = change(next, [twin], (old) => ({ ...old, ...mirrorOf(shared) }));
  if (!part || !('move' in edit || 'turn' in edit || 'scale' in edit)) return next;
  const place = (all: Layers) => {
    const own = motionOf(middle(part), all[id] ?? {});
    const base = part.on ? byId.get(part.on) : undefined;
    return base ? after(motionOf(middle(base), all[base.id] ?? {}), own) : own;
  };
  return spread(parts, next, branchOf(parts, layers, [id]), new Set(twin ? [id, twin] : [id]), after(place(next), undoing(place(layers))), symmetry);
}

/** Puts shapes back where the script has them, the ones above first. They stay hidden, and under the same shape. */
export function reset(parts: Part[], layers: Layers, ids: string[], symmetry: boolean): Layers {
  const parents = parentsOf(parts, layers);
  const depth = (id: string) => {
    let n = 0;
    for (let at = parents.get(id); at !== undefined; at = parents.get(at)) n++;
    return n;
  };
  return [...ids].sort((a, b) => depth(a) - depth(b))
    .reduce((next, id) => changeOne(parts, next, id, { move: undefined, turn: undefined, scale: undefined, color: undefined, material: undefined }, symmetry), layers);
}
