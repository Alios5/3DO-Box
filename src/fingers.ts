// The fingers: finding them on a hand, naming them, and how they close. Nothing here needs a graphics card.
import { refine } from './cut.ts';
import { cross, sub, type Mesh, type Vec3 } from './mesh.ts';
import type { Digit, Finger, Hand, Held, Side } from './rig.ts';

type Surface = Pick<Mesh, 'positions' | 'indices'>;

/** From the thumb to the other side of the hand. "fingers" is all of them but the thumb, in one piece. */
export const DIGITS: Digit[] = ['thumb', 'index', 'middle', 'ring', 'little', 'fingers'];
export const DIGIT_LABELS: Record<Digit, string> = { thumb: 'Pouce', index: 'Index', middle: 'Majeur', ring: 'Annulaire', little: 'Auriculaire', fingers: 'Doigts' };
/** How many bones a hand gets: only its own, one for the thumb and one for the rest, or one per finger. */
export type HandKind = 'whole' | 'thumb' | 'all';
export const digitsOf = (hand: Hand = {}) => DIGITS.filter((d) => hand[d]);
export const kindOf = ({ hand }: Side): HandKind => (!digitsOf(hand).length ? 'whole' : hand!.fingers ? 'thumb' : 'all');
/** The fingers of a hand that has so many, thumb included. A drawn hand often has only four: it lacks the ring finger. */
const usual = (count: number): Digit[] =>
  count >= 5 ? ['thumb', 'index', 'middle', 'ring', 'little'] : count === 4 ? ['thumb', 'index', 'middle', 'little'] : ['thumb', 'index', 'middle'];

const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const size = (a: Vec3) => Math.hypot(...a);
/** The largest value of a list that may be too long for Math.max. */
const most = (all: ArrayLike<number>) => {
  let best = -Infinity;
  for (let i = 0; i < all.length; i++) if (all[i] > best) best = all[i];
  return best;
};
const unit = (a: Vec3): Vec3 => {
  const l = size(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const mean = (all: Vec3[]): Vec3 => {
  const sum = all.reduce((s, p) => add(s, p), [0, 0, 0] as Vec3);
  return sum.map((v) => v / (all.length || 1)) as Vec3;
};
/** What is left of a direction once another one is taken out of it. */
const across = (v: Vec3, along: Vec3) => unit(add(v, along, -dot(v, along)));

/** The direction in which some points spread the most. */
function spread(points: Vec3[]): { axis: Vec3; ratio: number } {
  const c = mean(points);
  const m = [0, 1, 2].map((i) => [0, 1, 2].map((j) => points.reduce((s, p) => s + (p[i] - c[i]) * (p[j] - c[j]), 0)));
  const longest = (skip?: Vec3): [Vec3, number] => {
    let v: Vec3 = skip ? across(Math.abs(skip[0]) < 0.7 ? [1, 0.1, 0.2] : [0.1, 1, 0.2], skip) : unit([1, 0.9, 0.8]);
    let length = 0;
    for (let n = 0; n < 40; n++) {
      let next = m.map((r) => dot(r as Vec3, v)) as Vec3;
      if (skip) next = add(next, skip, -dot(next, skip));
      length = size(next);
      v = unit(next);
    }
    return [v, length];
  };
  const [axis, first] = longest();
  return { axis, ratio: Math.sqrt(first / (longest(axis)[1] || 1e-9)) };
}

/** A separate piece of the hand, its points joined where they are at the same place. */
interface Piece {
  points: Vec3[];
  next: Set<number>[];
  triangles: [number, number, number][];
}

/** The pieces that lie past the wrist. What goes on far away, such as the body beside the hand, is not one. */
function piecesPast(meshes: Surface[], wrist: Vec3, along: Vec3, limit: number): Piece[] {
  const out: Piece[] = [];
  for (const { positions: p, indices } of meshes) {
    const ids = new Map<string, number>();
    const points: Vec3[] = [];
    const next: Set<number>[] = [];
    const triangles: [number, number, number][] = [];
    const idOf = (i: number): number => {
      const q: Vec3 = [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
      const d = sub(q, wrist);
      if (dot(d, along) < 0 || size(d) > limit * 1.3) return -1;
      const key = q.map((v) => Math.round(v * 100)).join();
      let id = ids.get(key);
      if (id === undefined) {
        ids.set(key, (id = points.length));
        points.push(q);
        next.push(new Set());
      }
      return id;
    };
    for (let t = 0; t < indices.length; t += 3) {
      const [a, b, c] = [idOf(indices[t]), idOf(indices[t + 1]), idOf(indices[t + 2])];
      if (a < 0 || b < 0 || c < 0 || a === b || b === c || a === c) continue;
      triangles.push([a, b, c]);
      for (const [i, j] of [[a, b], [b, c], [c, a]]) {
        next[i].add(j);
        next[j].add(i);
      }
    }
    const group = new Int32Array(points.length).fill(-1);
    for (let first = 0; first < points.length; first++) {
      if (group[first] >= 0 || !next[first].size) continue;
      const list = [first];
      group[first] = first;
      for (const i of list) for (const j of next[i]) if (group[j] < 0) {
        group[j] = first;
        list.push(j);
      }
      if (list.some((i) => size(sub(points[i], wrist)) > limit)) continue;
      const place = new Map(list.map((i, k) => [i, k]));
      out.push({
        points: list.map((i) => points[i]), next: list.map((i) => new Set([...next[i]].map((j) => place.get(j)!))),
        triangles: triangles.filter(([a]) => group[a] === first).map((t) => t.map((i) => place.get(i)!) as [number, number, number]),
      });
    }
  }
  return out;
}

/** Whether a point is inside a closed piece. */
function holds({ points, triangles }: Pick<Piece, 'points' | 'triangles'>, p: Vec3): boolean {
  const ray: Vec3 = unit([0.31, 0.87, 0.38]);
  let inside = false;
  for (const t of triangles) {
    const [a, b, c] = t.map((i) => points[i]);
    const [e, f] = [sub(b, a), sub(c, a)];
    const h = cross(ray, f);
    const det = dot(e, h);
    if (Math.abs(det) < 1e-9) continue;
    const s = sub(p, a);
    const u = dot(s, h) / det;
    const q = cross(s, e);
    const v = dot(ray, q) / det;
    if (u >= 0 && v >= 0 && u + v <= 1 && dot(f, q) / det > 0) inside = !inside;
  }
  return inside;
}

/** A finger, from some points of a piece and how far along each one is. */
function fingerOf({ points, next }: Piece, members: number[], along: (p: Vec3) => number, from: number): Finger | null {
  const own = new Set(members);
  const far = most(members.map((i) => along(points[i])));
  /** The middle of the outline at a part of the way. */
  const ring = (k: number): Vec3 | null => {
    const level = from + (far - from) * k;
    const crossed: Vec3[] = [];
    for (const i of own) {
      const high = along(points[i]);
      if (high <= level) continue;
      for (const j of next[i]) {
        const low = along(points[j]);
        if (low <= level) crossed.push(add(points[i], sub(points[j], points[i]), (high - level) / (high - low)));
      }
    }
    return crossed.length > 2 ? mean(crossed) : null;
  };
  const [base, middle] = [ring(0.04), ring(0.6)];
  if (!base || !middle) return null;
  const dir = unit(sub(middle, base));
  return [base, add(base, dir, most(members.map((i) => dot(sub(points[i], base), dir))))];
}

/**
 * The fingers of a hand, in any order. Going back from the furthest points to the wrist, the surface splits in as
 * many lobes as there are fingers, each one ending where it meets another. Fingers can also be separate shapes.
 */
function lobes(meshes: Surface[], elbow: Vec3, wrist: Vec3): { fingers: Finger[]; reach: number } {
  const forearm = size(sub(wrist, elbow));
  const along = unit(sub(wrist, elbow));
  const pieces = piecesPast(meshes, wrist, along, forearm * 1.9);
  const away = (p: Vec3) => size(sub(p, wrist));
  const reach = Math.max(0, ...pieces.map((p) => most(p.points.map(away))));
  const least = reach * 0.13;
  const fingers: Finger[] = [];
  const keep = (f: Finger | null) => {
    // The inside of a glove has the same fingers as its outside.
    if (f && size(sub(f[1], f[0])) > least && !fingers.some((o) => size(sub(o[1], f[1])) < reach * 0.06)) fingers.push(f);
  };
  for (const piece of pieces) {
    const { points, next } = piece;
    const far = points.map(away);
    const top = most(far);
    if (top < reach * 0.3) continue;
    // Points are added from the furthest one. Each lobe is known by its furthest point.
    const lobe = new Int32Array(points.length).fill(-1);
    const inside = new Map<number, number[]>();
    const done = new Set<number>();
    const finish = (peak: number, level: number) => {
      if (done.has(peak)) return;
      done.add(peak);
      keep(fingerOf(piece, inside.get(peak)!, away, level));
    };
    let met = false;
    for (const i of [...points.keys()].sort((a, b) => far[b] - far[a])) {
      const around = [...new Set([...next[i]].filter((j) => lobe[j] >= 0).map((j) => lobe[j]))].sort((a, b) => far[b] - far[a]);
      const main = around[0] ?? i;
      if (main === i) inside.set(i, []);
      for (const other of around.slice(1)) {
        if (far[other] - far[i] > least) {
          met = true;
          finish(main, far[i]);
          finish(other, far[i]);
        }
        for (const j of inside.get(other)!) {
          lobe[j] = main;
          inside.get(main)!.push(j);
        }
        inside.delete(other);
      }
      lobe[i] = main;
      inside.get(main)!.push(i);
    }
    if (met || pieces.length < 2) continue;
    // A long piece that starts inside another one, or against it, is a finger by itself.
    const { axis, ratio } = spread(points);
    if (ratio < 1.8) continue;
    const dir = dot(axis, sub(points[far.indexOf(top)], mean(points))) < 0 ? (axis.map((v) => -v) as Vec3) : axis;
    const go = (p: Vec3) => dot(p, dir);
    const from = -most(points.map((p) => -go(p)));
    const whole = fingerOf(piece, [...points.keys()], go, from);
    if (!whole) continue;
    const others = pieces.filter((o) => o !== piece && spread(o.points).ratio < 1.8);
    let k = 0;
    for (let t = 0.7; t > 0 && !k; t -= 0.05) if (others.some((o) => holds(o, add(whole[0], sub(whole[1], whole[0]), t)))) k = t;
    keep([add(whole[0], sub(whole[1], whole[0]), k), whole[1]]);
  }
  return { fingers, reach };
}

/** The direction the thumb is on, when nothing shows it: the front, for arms open or hanging. */
const frontOfHand = (along: Vec3) => across(Math.abs(along[2]) > 0.9 ? [0, 1, 0] : [0, 0, 1], along);

/** Puts fingers in order, the thumb first. It is at one end of the row, and starts nearer to the wrist. */
function inOrder(fingers: Finger[], elbow: Vec3, wrist: Vec3): Finger[] {
  if (fingers.length < 2) return fingers;
  const along = unit(sub(wrist, elbow));
  const middles = fingers.map(([a, b]) => mean([a, b]));
  const flat = middles.map((p) => add(sub(p, wrist), along, -dot(sub(p, wrist), along)));
  const { axis } = spread(flat);
  const row = [...fingers.keys()].sort((a, b) => dot(flat[a], axis) - dot(flat[b], axis)).map((i) => fingers[i]);
  const start = (f: Finger) => size(sub(f[0], wrist));
  const [first, last] = [row[0], row[row.length - 1]];
  const gap = start(first) - start(last);
  const longest = Math.max(...row.map((f) => size(sub(f[1], wrist))));
  const turned = Math.abs(gap) > longest * 0.08 ? gap > 0 : dot(sub(last[1], first[1]), frontOfHand(along)) > 0;
  return turned ? row.reverse() : row;
}

/** The usual places of the fingers, for the user to correct. */
function supposed(elbow: Vec3, wrist: Vec3, reach: number, count: number): Hand {
  const along = unit(sub(wrist, elbow));
  const front = frontOfHand(along);
  const at = (far: number, side: number): Vec3 => add(add(wrist, along, far * reach), front, side * reach);
  const hand: Hand = { thumb: [at(0.3, 0.2), at(0.55, 0.45)] };
  const others = usual(count).slice(1);
  others.forEach((d, i) => {
    const side = 0.24 - (0.48 * i) / (others.length - 1);
    hand[d] = [at(0.55, side), at(0.98 - Math.abs(side) * 0.3, side * 1.2)];
  });
  return hand;
}

/** One bone for all the fingers but the thumb. */
const joined = (hand: Hand): Hand => {
  const rest = digitsOf(hand).filter((d) => d !== 'thumb').map((d) => hand[d]!);
  return { ...(hand.thumb && { thumb: hand.thumb }), fingers: [mean(rest.map((f) => f[0])), mean(rest.map((f) => f[1]))] };
};

/** Where the fingers of a hand are. `found` is false when the surface does not show them. */
export function findHand(meshes: Surface[], { elbow, wrist }: Pick<Side, 'elbow' | 'wrist'>, kind: 'thumb' | 'all', count?: number): { hand: Hand; found: boolean } {
  const { fingers, reach } = lobes(meshes, elbow, wrist);
  const row = inOrder(fingers, elbow, wrist);
  const guessed = (n: number) => supposed(elbow, wrist, reach || size(sub(wrist, elbow)), n);
  if (kind === 'thumb') {
    if (row.length < 2) return { hand: joined(guessed(4)), found: false };
    const [thumb, ...rest] = row;
    return { hand: joined({ thumb, ...Object.fromEntries(rest.map((f, i) => [DIGITS[i + 1], f])) }), found: true };
  }
  if (row.length < 3 || row.length > 5 || (count && count !== row.length)) return { hand: guessed(count ?? 5), found: false };
  return { hand: Object.fromEntries(usual(row.length).map((d, i) => [d, row[i]])), found: true };
}

/** The palm faces this way. It follows from the side the thumb is on, wherever the arm points. */
export function palmOf({ hand = {}, wrist, elbow }: Side, side: 'left' | 'right'): Vec3 {
  const rest = digitsOf(hand).filter((d) => d !== 'thumb').map((d) => hand[d]!);
  const along = unit(sub(rest.length ? mean(rest.map((f) => f[0])) : wrist, rest.length ? wrist : elbow));
  let towards = frontOfHand(along);
  if (rest.length > 1) towards = across(sub(rest[0][0], rest[rest.length - 1][0]), along);
  else if (hand.thumb) {
    // A thumb also leans towards the palm: it only tells which way the hand is turned when it is far off.
    const lean = across(sub(hand.thumb[1], wrist), along);
    if (dot(lean, towards) < 0.6) towards = lean;
  }
  return side === 'left' ? cross(along, towards) : cross(towards, along);
}

/** How each finger folds when the hand closes: around what, and by how many degrees at each of its two joints. */
export function curlsOf(points: Side, side: 'left' | 'right'): Partial<Record<Digit, { axis: Vec3; angles: [number, number] }>> {
  const { hand = {}, wrist, elbow } = points;
  const palm = palmOf(points, side);
  const rest = digitsOf(hand).filter((d) => d !== 'thumb').map((d) => hand[d]!);
  const middle = rest.length ? mean(rest.map((f) => f[0])) : add(wrist, unit(sub(wrist, elbow)), 3);
  return Object.fromEntries(digitsOf(hand).map((d) => {
    const [base, tip] = hand[d]!;
    const dir = unit(sub(tip, base));
    if (d !== 'thumb') return [d, { axis: unit(cross(dir, across(palm, dir))), angles: [80, 95] }];
    // The thumb goes under the others, across the palm.
    const goal = add(middle, palm, size(sub(tip, base)) * 0.55);
    return [d, { axis: unit(cross(dir, across(sub(goal, base), dir))), angles: [45, 40] }];
  }));
}

/** How far a point is from a finger. */
function toFinger(p: Vec3, [a, b]: Finger): number {
  const ab = sub(b, a);
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / (dot(ab, ab) || 1)));
  return size(sub(p, add(a, ab, t)));
}

/** A hand and the names of its bones. */
export interface Grip {
  side: Side;
  bone: string;
  names: Partial<Record<Digit, [string, string]>>;
}
/**
 * Prepares the shapes for their fingers to fold. The surface of a finger gets enough points to bend, without
 * changing how it looks at rest. A finger that is a shape of its own follows its bones and no others, even where it
 * touches the next one, and the palm it comes out of stays still.
 */
export function tieFingers<T extends Mesh & { color: string; bones?: string[]; held?: Held }>(parts: T[], grips: Grip[], all: string[]): T[] {
  const apart = new Set<string>();
  const palms = new Set<number>();
  const out = parts.map((part, n) => {
    if (part.bones || part.held) return part;
    for (const { side, bone, names } of grips) {
      const { elbow, wrist, hand = {} } = side;
      const digits = digitsOf(hand);
      const along = unit(sub(wrist, elbow));
      const long = (d: Digit) => size(sub(hand[d]![1], hand[d]![0]));
      const wide = (d: Digit) => long(d) * (d === 'fingers' ? 1 : 0.45);
      const outside = (p: Vec3) => Math.max(0, Math.min(...digits.map((d) => toFinger(p, hand[d]!) - wide(d))));
      const points: Vec3[] = [];
      for (let i = 0; i < part.positions.length; i += 3) points.push([part.positions[i], part.positions[i + 1], part.positions[i + 2]]);
      if (!points.some((p) => !outside(p))) continue;
      const smooth = { ...part, ...refine(part, (x, y, z) => outside([x, y, z]), Math.min(...digits.map(long)) * 0.3) };
      const far = points.map((p) => size(sub(p, wrist)));
      const tip = points[far.indexOf(most(far))];
      const nearest = [...digits].sort((a, b) => toFinger(tip, hand[a]!) - toFinger(tip, hand[b]!))[0];
      const triangles = Array.from({ length: part.indices.length / 3 }, (_, t) => [0, 1, 2].map((k) => part.indices[t * 3 + k]) as [number, number, number]);
      const holdsOther = digits.some((d) => d !== nearest && holds({ points, triangles }, mean(hand[d]!)));
      if (points.every((p) => dot(sub(p, wrist), along) > -0.4 * long(nearest)) && spread(points).ratio >= 1.8 && !holdsOther && toFinger(tip, hand[nearest]!) < wide(nearest)) {
        for (const name of names[nearest]!) apart.add(name);
        return { ...smooth, bones: [bone, ...names[nearest]!] };
      }
      if (-most(far.map((v) => -v)) < Math.min(...digits.map((d) => size(sub(hand[d]![0], wrist)))) * 0.8) palms.add(n);
      return smooth;
    }
    return part;
  });
  return out.map((part, n) => (palms.has(n) && apart.size ? { ...part, bones: all.filter((name) => !apart.has(name)) } : part));
}