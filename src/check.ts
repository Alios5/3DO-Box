// Looks for what goes wrong when a character is taken apart: holes, joints that open, skin through the clothes, paint left behind.
import { colorAt, openEdges } from './cut.ts';
import { cross, sub, weld, type Vec3 } from './mesh.ts';
import { bind, deform, frameOf, lowest, matrices, poseAt, type Pose, type Rig } from './rig.ts';
import { REST, type Part } from './shapes.ts';

export interface Finding {
  /** Whether it surely shows, or only deserves a look. */
  sure: boolean;
  shapes: string[];
  text: string;
  at?: Vec3;
  /** The movement and its moment, from 0 to 1, or the name of a pose. */
  when?: { animation: string; time: number } | { pose: string };
}

const CELL = 1.5;
/** How far a garment may be from what it covers. */
const COVER = 4;
/** Closer than this, two edges meet. */
const MEET = 0.35;
const SEAM = 0.15;
/** How far skin must come out, or a seam open, to be seen. */
const [OUT, GAP] = [0.2, 0.5];
/** Moments looked at in each animation. */
const MOMENTS = 6;
/** How deep a foot may sink into the ground. */
const SINK = 1.2;
/** What goes below this height may touch the ground. */
const KNEE = 15;
/** Differences of colour, out of 255: from the first one they show, and beyond the second they are meant. */
const [SHOWS, MEANT] = [22, 70];
const MOST = 40;

const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const along = (p: Vec3, d: Vec3, t: number): Vec3 => [p[0] + d[0] * t, p[1] + d[1] * t, p[2] + d[2] * t];
const of = (list: ArrayLike<number>, i: number): Vec3 => [list[i * 3], list[i * 3 + 1], list[i * 3 + 2]];
const apart = (a: Vec3, b: Vec3) => Math.max(...a.map((v, k) => Math.abs(v - b[k]))) * 255;
const middle = (list: number[]) => [...list].sort((a, b) => a - b)[list.length >> 1];

const add = <K>(map: Map<K, number[]>, key: K, v: number) => {
  const list = map.get(key);
  if (list) list.push(v);
  else map.set(key, [v]);
};

/** Leaves the window some time to answer. A timer would wait a full second once the window is hidden. */
const breath = () => new Promise<void>((resolve) => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => {
    port1.close();
    resolve();
  };
  port2.postMessage(0);
});

/** A place on a triangle: `weights` says how close it is to each corner. */
interface Spot { part: number; corners: Vec3; weights: Vec3; away: number }

/** The point of a triangle that is the closest to another one, as weights of its corners. */
function closest(p: Vec3, a: Vec3, b: Vec3, c: Vec3): Vec3 {
  const [ab, ac, ap] = [sub(b, a), sub(c, a), sub(p, a)];
  const [d1, d2] = [dot(ab, ap), dot(ac, ap)];
  if (d1 <= 0 && d2 <= 0) return [1, 0, 0];
  const bp = sub(p, b);
  const [d3, d4] = [dot(ab, bp), dot(ac, bp)];
  if (d3 >= 0 && d4 <= d3) return [0, 1, 0];
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return [1 - d1 / (d1 - d3), d1 / (d1 - d3), 0];
  const cp = sub(p, c);
  const [d5, d6] = [dot(ab, cp), dot(ac, cp)];
  if (d6 >= 0 && d5 <= d6) return [0, 0, 1];
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return [1 - d2 / (d2 - d6), 0, d2 / (d2 - d6)];
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + d5 - d6);
    return [0, 1 - w, w];
  }
  const all = va + vb + vc;
  return all ? [va / all, vb / all, vc / all] : [1, 0, 0];
}

/** Finds what is around a point without looking at every triangle. */
function around(parts: Pick<Part, 'positions' | 'indices'>[]) {
  const count = parts.reduce((sum, p) => sum + p.indices.length / 3, 0);
  const cells = new Map<number, number[]>();
  const [owner, first] = [new Uint16Array(count), new Uint32Array(count)];
  /** The corners of each triangle, then the way it faces, its length being twice the area. */
  const [corner, face, size] = [new Float64Array(count * 9), new Float64Array(count * 3), new Float64Array(count)];
  const slot = (v: number) => Math.floor(v / CELL) + 512;
  const key = (x: number, y: number, z: number) => (x * 1024 + y) * 1024 + z;
  let next = 0;
  parts.forEach(({ positions: p, indices }, part) => {
    for (let t = 0; t < indices.length; t += 3) {
      const number = next++;
      owner[number] = part;
      first[number] = t;
      for (let k = 0; k < 9; k++) corner[number * 9 + k] = p[indices[t + Math.floor(k / 3)] * 3 + (k % 3)];
      const at = (k: number) => of(corner, number * 3 + k);
      const n = cross(sub(at(1), at(0)), sub(at(2), at(0)));
      face.set(n, number * 3);
      size[number] = Math.hypot(...n);
      const [low, high] = [Math.min, Math.max].map((pick) => [0, 1, 2].map((k) => slot(pick(corner[number * 9 + k], corner[number * 9 + 3 + k], corner[number * 9 + 6 + k]))));
      for (let x = low[0]; x <= high[0]; x++) for (let y = low[1]; y <= high[1]; y++) for (let z = low[2]; z <= high[2]; z++) {
        const list = cells.get(key(x, y, z));
        if (list) list.push(number);
        else cells.set(key(x, y, z), [number]);
      }
    }
  });
  const cornersOf = (number: number): Vec3 => {
    const { indices } = parts[owner[number]];
    return [indices[first[number]], indices[first[number] + 1], indices[first[number] + 2]];
  };
  const nearest = (p: Vec3, reach: number, skip = -1): Spot | undefined => {
    let [best, away] = [-1, reach];
    let weights: Vec3 = [1, 0, 0];
    const [low, high] = [p.map((v) => slot(v - reach)), p.map((v) => slot(v + reach))];
    for (let x = low[0]; x <= high[0]; x++) for (let y = low[1]; y <= high[1]; y++) for (let z = low[2]; z <= high[2]; z++) {
      const list = cells.get(key(x, y, z));
      if (!list) continue;
      for (const number of list) {
        const [i, n] = [number * 9, number * 3];
        if (owner[number] === skip) continue;
        // Its plane is already too far.
        if (Math.abs((p[0] - corner[i]) * face[n] + (p[1] - corner[i + 1]) * face[n + 1] + (p[2] - corner[i + 2]) * face[n + 2]) > away * size[number]) continue;
        const [a, b, c] = [of(corner, n), of(corner, n + 1), of(corner, n + 2)];
        const w = closest(p, a, b, c);
        const d = Math.hypot(a[0] * w[0] + b[0] * w[1] + c[0] * w[2] - p[0], a[1] * w[0] + b[1] * w[1] + c[1] * w[2] - p[1], a[2] * w[0] + b[2] * w[1] + c[2] * w[2] - p[2]);
        if (d <= away) [best, away, weights] = [number, d, w];
      }
    }
    return best < 0 ? undefined : { part: owner[best], corners: cornersOf(best), weights, away };
  };
  /** The first surface of another shape met on the way that faces `facing`. */
  const met = (p: Vec3, way: Vec3, reach: number, facing: Vec3, skip = -1): Spot | undefined => {
    let [best, away] = [-1, reach];
    let weights: Vec3 = [1, 0, 0];
    let last = -1;
    for (let s = 0; s <= reach && s <= away + CELL; s += CELL / 3) {
      const here = key(slot(p[0] + way[0] * s), slot(p[1] + way[1] * s), slot(p[2] + way[2] * s));
      if (here === last) continue;
      last = here;
      const list = cells.get(here);
      if (!list) continue;
      for (const number of list) {
        const [i, k] = [number * 9, number * 3];
        if (owner[number] === skip) continue;
        const [nx, ny, nz] = [face[k], face[k + 1], face[k + 2]];
        if (nx * facing[0] + ny * facing[1] + nz * facing[2] <= 0.3 * size[number]) continue;
        const d = ((corner[i] - p[0]) * nx + (corner[i + 1] - p[1]) * ny + (corner[i + 2] - p[2]) * nz) / (nx * way[0] + ny * way[1] + nz * way[2]);
        if (!(d >= 0 && d < away)) continue;
        const a = of(corner, k);
        const [ab, ac, e] = [sub(of(corner, k + 1), a), sub(of(corner, k + 2), a), sub(along(p, way, d), a)];
        const n: Vec3 = [nx, ny, nz];
        const square = size[number] ** 2;
        const v = dot(cross(e, ac), n) / square;
        const w = dot(cross(ab, e), n) / square;
        if (v >= -1e-6 && w >= -1e-6 && v + w <= 1 + 1e-6) [best, away, weights] = [number, d, [1 - v - w, v, w]];
      }
    }
    return best < 0 ? undefined : { part: owner[best], corners: cornersOf(best), weights, away };
  };
  return { nearest, met };
}

const spotAt = (p: ArrayLike<number>, { corners, weights }: Spot): Vec3 => [0, 1, 2].map((k) => corners.reduce((sum, v, n) => sum + p[v * 3 + k] * weights[n], 0)) as Vec3;

/** The open edges of a shape, one list of vertices for each hole. */
function holesOf(part: Part): number[][] {
  const first = weld(part.positions);
  const edges = openEdges(part, first);
  const root = new Map<number, number>();
  const find = (v: number): number => {
    while ((root.get(v) ?? v) !== v) v = root.get(v)!;
    return v;
  };
  for (const { a, b } of edges) root.set(find(first[a]), find(first[b]));
  const holes = new Map<number, Set<number>>();
  for (const { a, b } of edges) {
    const at = find(first[a]);
    if (!holes.has(at)) holes.set(at, new Set());
    holes.get(at)!.add(a).add(b);
  }
  return [...holes.values()].map((s) => [...s]);
}

const number = (v: number) => v.toFixed(1).replace('.', ',').replace(/^-0,0$/, '0,0');
export const placeOf = ([x, y, z]: Vec3) => `x ${number(x)}, y ${number(y)}, z ${number(z)}`;

/** Checks the shapes as they are given, at rest, in every pose and all along every animation. */
export async function inspect(shapes: Part[], rig: Rig): Promise<Finding[]> {
  let last = performance.now();
  const rest = async () => {
    if (performance.now() - last < 40) return;
    await breath();
    last = performance.now();
  };
  const found: (Finding & { weight: number })[] = [];
  const say = (weight: number, finding: Finding) => found.push({ ...finding, weight });
  const parts = shapes.filter((p) => !p.flat && p.indices.length);
  if (!parts.length) return [];
  const { nearest, met } = around(parts);
  const id = (part: number) => `« ${parts[part].id} »`;
  const centre = (part: number, vertices: number[]) => [0, 1, 2].map((k) => vertices.reduce((sum, v) => sum + parts[part].positions[v * 3 + k], 0) / vertices.length) as Vec3;

  /** For each vertex, what covers it, and what it touches with the same direction. */
  const covers = parts.map(() => new Map<number, Spot>());
  const seams = parts.map(() => new Map<number, Spot>());
  /** For two shapes, the vertices of the first one under the second, and those above it. */
  const [under, above] = [new Map<string, number[]>(), new Map<string, number[]>()];
  const note = (map: Map<string, number[]>, a: number, b: number, v: number) => add(map, `${a} ${b}`, v);
  const group = parts.map((_, i) => i);
  const find = (v: number): number => (group[v] === v ? v : (group[v] = find(group[v])));
  const pairs = (map: Map<string, number[]>) => [...map].map(([k, list]) => [...k.split(' ').map(Number), list] as [number, number, number[]]);

  const firsts = parts.map((p) => weld(p.positions));
  for (const [a, { positions, normals }] of parts.entries()) {
    const first = firsts[a];
    for (let v = 0; v < first.length; v++) {
      if (first[v] !== v) continue;
      if (v % 64 === 0) await rest();
      const [p, n] = [of(positions, v), of(normals, v)];
      const lid = met(along(p, n, 0.01), n, COVER, n, a);
      if (lid) {
        covers[a].set(v, lid);
        note(under, a, lid.part, v);
        group[find(a)] = find(lid.part);
      } else {
        const floor = met(p, n.map((x) => -x) as Vec3, 1.2, n, a);
        if (floor) note(above, a, floor.part, v);
      }
      const touch = nearest(p, MEET, a);
      if (!touch) continue;
      group[find(a)] = find(touch.part);
      if (touch.away <= SEAM && dot(n, spotAt(parts[touch.part].normals, touch)) > 0.8) seams[a].set(v, touch);
    }
  }

  // What the model left aside, or gave twice.
  parts.forEach((part, a) => {
    if (part.name === REST) say(50, { sure: true, shapes: [part.id], at: centre(a, [...part.indices]), text: `Le script n’a pas pris ${part.indices.length / 3} triangles du modèle : ils sont dans ${id(a)}.` });
  });
  const places = new Map<string, number>();
  const shared = new Map<string, number[]>();
  parts.forEach(({ positions, indices }, a) => {
    for (let t = 0; t < indices.length; t += 3) {
      const corners = [0, 1, 2].map((k) => of(positions, indices[t + k]).map((x) => Math.round(x * 500)).join());
      const place = corners.sort().join(' ');
      const other = places.get(place);
      if (other === undefined) places.set(place, a);
      else if (other !== a) note(shared, a, other, indices[t]);
    }
  });
  for (const [a, b, list] of pairs(shared)) {
    // The hidden side of a thick shape may well follow another one: only a shape given twice shows.
    if (list.length > 0.5 * Math.min(parts[a].indices.length, parts[b].indices.length) / 3) say(40, { sure: true, shapes: [parts[a].id, parts[b].id], at: centre(a, list), text: `${id(a)} et ${id(b)} contiennent la même surface : elle est en double.` });
  }

  // Holes that nothing hides, and shapes that hang in the air.
  parts.forEach((part, a) => {
    for (const hole of holesOf(part)) {
      const at = centre(a, hole);
      const size = 2 * Math.max(...hole.map((v) => Math.hypot(...sub(of(part.positions, v), at))));
      const seen = hole.filter((v) => !covers[a].has(v) && !nearest(of(part.positions, v), MEET, a));
      if (size > 0.4 && seen.length > 0.25 * hole.length) say(30 + size, { sure: true, shapes: [part.id], at, text: `${id(a)} est ouvert, sur ${number(size)} unités : on peut voir l’intérieur.` });
    }
  });
  const apiece = () => new Set(parts.map((_, a) => find(a))).size;
  // A shape with few points may go through another one without any of them being close to it.
  if (apiece() > 1) {
    for (const [a, { positions, indices }] of parts.entries()) {
      for (let i = 0; i < indices.length; i++) {
        if (i % 64 === 0) await rest();
        const p = of(positions, indices[i]);
        const way = sub(of(positions, indices[i % 3 === 2 ? i - 2 : i + 1]), p);
        const long = Math.hypot(...way);
        if (!long) continue;
        const ahead = way.map((v) => v / long) as Vec3;
        for (const facing of [ahead, ahead.map((v) => -v) as Vec3]) {
          const hit = met(p, ahead, long, facing, a);
          if (hit) group[find(a)] = find(hit.part);
        }
      }
    }
  }
  const main = find(parts.reduce((best, p, i) => (p.positions.length > parts[best].positions.length ? i : best), 0));
  for (const loose of new Set(parts.map((_, a) => find(a)))) {
    if (loose === main) continue;
    const together = parts.flatMap((_, a) => (find(a) === loose ? [a] : []));
    const gap = Math.min(...together.flatMap((a) => {
      const { positions } = parts[a];
      const step = Math.max(1, Math.floor(positions.length / 3 / 400));
      return Array.from({ length: Math.floor(positions.length / 3 / step) }, (_, i) => {
        const spot = nearest(of(positions, i * step), 6, a);
        return spot && find(spot.part) !== loose ? spot.away : Infinity;
      });
    }));
    const others = together.length - 1;
    say(45, {
      sure: true, shapes: together.map((a) => parts[a].id), at: centre(together[0], [...parts[together[0]].indices]),
      text: `${id(together[0])}${others ? ` et ${others} autre${others > 1 ? 's' : ''} forme${others > 1 ? 's' : ''} ne sont reliés` : ' n’est relié'} à rien${gap < Infinity ? ` : il manque environ ${number(gap)} unité${gap >= 2 ? 's' : ''}` : ''}.`,
    });
  }

  // Colours on both sides of a joint, and those of the clothes left on the skin.
  const colours = parts.map(() => new Map<number, Vec3>());
  const colour = (part: number, v: number) => {
    let c = colours[part].get(v);
    if (!c) colours[part].set(v, (c = colorAt(parts[part], v)));
    return c;
  };
  const colourAt = ({ part, corners, weights }: Spot) => [0, 1, 2].map((k) => corners.reduce((sum, v, n) => sum + colour(part, v)[k] * weights[n], 0)) as Vec3;
  const told = new Set<string>();
  seams.forEach((list, a) => {
    const by = new Map<number, number[]>();
    for (const [v, { part }] of list) add(by, part, v);
    for (const [b, vertices] of by) {
      const twins = [a, b].sort().join();
      if (vertices.length < 6 || told.has(twins)) continue;
      const gap = middle(vertices.map((v) => apart(colour(a, v), colourAt(list.get(v)!))));
      if (gap < SHOWS || gap > MEANT) continue;
      told.add(twins);
      say(10 + gap / 10, { sure: false, shapes: [parts[a].id, parts[b].id], at: centre(a, vertices), text: `La couleur change au raccord de ${id(a)} et ${id(b)} (écart de ${Math.round(gap)} sur 255).` });
    }
  });
  for (const [a, b, list] of pairs(under)) {
    if (list.length < 12 || !parts[a].surface) continue;
    const bare = [...new Set(firsts[a])].filter((v) => !covers[a].has(v));
    if (bare.length < 12) continue;
    const usual = [0, 1, 2].map((k) => middle(bare.map((v) => colour(a, v)[k]))) as Vec3;
    const stained = list.filter((v) => {
      const [own, cloth] = [colour(a, v), colourAt(covers[a].get(v)!)];
      return apart(own, usual) > MEANT && apart(own, cloth) < 0.6 * apart(own, usual);
    });
    if (stained.length >= 8 && stained.length > 0.08 * list.length) say(12, { sure: false, shapes: [parts[a].id, parts[b].id], at: centre(a, stained), text: `Sous ${id(b)}, ${id(a)} garde la couleur de ${id(b)} peinte dessus.` });
  }

  // Skin through the clothes, at rest then in movement.
  /** Whether the first shape is meant to be under the second one, rather than beside or over it. */
  const covered = (a: number, b: number) => {
    const [below, over] = [under, above].map((map) => map.get(`${a} ${b}`)?.length ?? 0);
    return below >= 12 && below > 6 * over;
  };
  /** What comes out in the same colour does not show. */
  const usualOf = (part: number, list: number[]) => [0, 1, 2].map((k) => middle(list.map((v) => colour(part, v)[k]))) as Vec3;
  const contrast = (a: number, b: number, list: number[]) => apart(usualOf(a, list), [0, 1, 2].map((k) => middle(list.map((v) => {
    const lid = covers[a].get(v) ?? nearest(of(parts[a].positions, v), 1.5, a);
    return lid?.part === b ? colourAt(lid)[k] : colour(b, 0)[k];
  }))) as Vec3) > SHOWS;
  for (const [a, b, list] of pairs(above)) {
    if (list.length >= 3 && covered(a, b) && contrast(a, b, list)) say(25, { sure: false, shapes: [parts[a].id, parts[b].id], at: centre(a, list), text: `${id(a)} dépasse de ${id(b)} au repos.` });
  }
  if (rig.bones.length) {
    const { bones, poses, animations } = rig;
    const moments: [NonNullable<Finding['when']>, Pose][] = [
      ...Object.entries(poses).map(([pose, p]): [{ pose: string }, Pose] => [{ pose }, p]),
      ...Object.entries(animations).flatMap(([animation, a]) => Array.from({ length: MOMENTS }, (_, i): [{ animation: string; time: number }, Pose] => {
        const time = i / (a.loop ? MOMENTS : MOMENTS - 1);
        return [{ animation, time }, poseAt(a, time * a.duration)];
      })),
    ];
    const bindings = parts.map((p) => bind(p, bones, p.bones));
    const moved = parts.map((p) => ({ positions: new Float32Array(p.positions.length), normals: new Float32Array(p.normals.length) }));
    /** The face is left alone: a mouth that opens is meant to change. */
    const place = (pose: Pose, only: number[]) => {
      const m = matrices(bones, frameOf(bones, pose));
      for (const i of only) deform(parts[i], bindings[i], m, moved[i].positions, moved[i].normals);
    };
    const gather = (part: number, list: number[]) => [0, 1, 2].map((k) => list.reduce((sum, v) => sum + moved[part].positions[v * 3 + k], 0) / list.length) as Vec3;
    const dressed = pairs(under).filter(([a, b, list]) => covered(a, b) && contrast(a, b, list));
    /** The moments when a shape seems to come out the most, to look at more closely. */
    const doubts = dressed.map((): { out: number; moment: number }[] => []);
    /** Hair and strings leave their place on purpose. */
    const swings = (part: number) => parts[part].bones?.some((name) => bones.find((b) => b.id === name)?.spring);
    const joints = seams.flatMap((list, a) => {
      if (swings(a)) return [];
      const by = new Map<number, number[]>();
      for (const [v, { part }] of list) add(by, part, v);
      return [...by].filter(([b, vertices]) => vertices.length >= 6 && !swings(b) && !(b < a && seams[b].size && [...seams[b].values()].some((s) => s.part === a))).map(([b, vertices]) => ({ a, b, vertices, worst: undefined as undefined | { wide: number; at: Vec3; moment: number } }));
    });
    const all = [...new Set([...dressed, ...joints.map(({ a, b }) => [a, b])].flatMap(([a, b]) => [a, b] as number[]))];
    for (const [moment, [, pose]] of moments.entries()) {
      await rest();
      place(pose, all);
      dressed.forEach(([a, b, list], d) => {
        const [p, q] = [moved[a].positions, moved[b].positions];
        let out = 0;
        for (const v of list) {
          const { corners: [i, j, l], weights: w } = covers[a].get(v)!;
          const [u, s] = [sub(of(q, j), of(q, i)), sub(of(q, l), of(q, i))];
          const n = cross(u, s);
          const from: Vec3 = [0, 1, 2].map((k) => p[v * 3 + k] - q[i * 3 + k] * w[0] - q[j * 3 + k] * w[1] - q[l * 3 + k] * w[2]) as Vec3;
          if (dot(from, n) > OUT * Math.hypot(...n)) out++;
        }
        if (out >= 3) doubts[d].push({ out, moment });
      });
      for (const joint of joints) {
        const { a, b, vertices } = joint;
        const gaps = vertices.map((v) => Math.hypot(...sub(of(moved[a].positions, v), spotAt(moved[b].positions, seams[a].get(v)!))));
        const open = vertices.filter((_, i) => gaps[i] > GAP);
        const wide = Math.max(...gaps);
        if (open.length >= 4 && wide > (joint.worst?.wide ?? 0)) joint.worst = { wide, at: gather(a, open), moment };
      }
    }
    for (const { a, b, worst } of joints) {
      if (worst) say(28 + worst.wide, { sure: false, shapes: [parts[a].id, parts[b].id], at: worst.at, when: moments[worst.moment][0], text: `Le raccord de ${id(a)} et ${id(b)} s’écarte de ${number(worst.wide)} unité${worst.wide >= 2 ? 's' : ''}.` });
    }
    // A fold moves the garment along the skin: only the shapes as they really stand tell whether it comes out.
    for (const [d, [a, b, list]] of dressed.entries()) {
      let worst: { out: number[]; deep: number; at: Vec3; moment: number } | undefined;
      for (const { moment } of doubts[d].sort((x, y) => y.out - x.out).slice(0, 3)) {
        await rest();
        place(moments[moment][1], [a, b]);
        const cloth = around([{ positions: moved[b].positions, indices: parts[b].indices }]);
        let deep = 0;
        const out = list.filter((v) => {
          const [p, n] = [of(moved[a].positions, v), of(moved[a].normals, v)];
          if (cloth.met(p, n, COVER, n)) return false;
          const below = cloth.met(p, n.map((x) => -x) as Vec3, 1.5, n);
          if (!below || below.away < OUT) return false;
          deep = Math.max(deep, below.away);
          return true;
        });
        if (out.length >= 3 && out.length > (worst?.out.length ?? 0)) worst = { out, deep, at: gather(a, out), moment };
      }
      if (worst) say(20 + worst.deep + worst.out.length / 100, { sure: false, shapes: [parts[a].id, parts[b].id], at: worst.at, when: moments[worst.moment][0], text: `${id(a)} traverse ${id(b)}, de ${number(worst.deep)} unité${worst.deep >= 2 ? 's' : ''} au plus, sur ${worst.out.length} points.` });
    }
    const feet = parts.filter((p) => p.positions.some((v, i) => i % 3 === 1 && v < KNEE));
    for (const [animation, a] of Object.entries(animations)) {
      await rest();
      const some = a.poses.filter((_, i) => i % 3 === 0);
      const low = lowest(feet, bones, some);
      const deep = -Math.min(...low);
      if (deep > SINK) say(15 + deep, { sure: true, shapes: [], when: { animation, time: low.indexOf(-deep) / Math.max(1, some.length - 1) }, text: `Le personnage s’enfonce de ${number(deep)} unités dans le sol.` });
    }
  }
  return found.sort((a, b) => Number(b.sure) - Number(a.sure) || b.weight - a.weight).slice(0, MOST).map(({ weight: _, ...finding }) => finding);
}

/** One line for a finding, with the place and the moment where it shows. */
export const lineOf = ({ text, at, when }: Finding) => [
  text, when && ('pose' in when ? `Pose « ${when.pose} ».` : `Animation « ${when.animation} », moment ${when.time.toFixed(2)}.`), at && `Endroit : ${placeOf(at)}.`,
].filter(Boolean).join(' ');
