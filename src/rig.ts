// The skeleton: which bone moves which vertex, and where a pose puts everything. Nothing here needs a
// graphics card. A bone has no direction of its own at rest: its turns are around the axes of the scene.
import { quatOf, turnOf, type Quat } from './adjust.ts';
import { cross, sub, type Mesh, type Vec3 } from './mesh.ts';

export interface Spring {
  /** 0 is loose and slow, 1 follows at once. */
  stiffness: number;
  /** 0 swings for long, 1 stops without swinging. */
  damping: number;
  /** How much of the tilt it gives back to keep hanging down. */
  hang: number;
  /** For what lies against the body, such as a cord on a chest: the way out, which it never swings back from. */
  away?: Vec3;
}
export interface Bone {
  id: string;
  /** The number of its parent, or -1 for the first one. Parents come first. */
  parent: number;
  /** The joint it turns around, then its other end. */
  at: Vec3;
  to: Vec3;
  /** Size of the zone around the joint where the surface bends. */
  blend: number;
  /** How far from the bone the surface still follows it. */
  radius: number;
  /** Where its joint points when the limb folds. */
  bend: Vec3;
  spring?: Spring;
  /** For a finger: the turn that closes it, in degrees around an axis of the scene. */
  curl?: { axis: Vec3; angle: number };
  /** The number of the same bone on the other side. */
  twin?: number;
}
/** What a pose does to one bone. */
export interface Turn {
  /** Degrees around x, then y, then z, from the rest pose. */
  turn?: Vec3;
  move?: Vec3;
  /** Where its joint must go: the two bones before it fold to bring it there. */
  reach?: Vec3;
  /** Where the fold then points, instead of `bend`. */
  pole?: Vec3;
  /** Its turn is from the rest pose in the scene, whatever carries it does: a foot flat on the ground. */
  steady?: boolean;
  /** For a hand or a finger, how much it closes, from 0 to 1. Only read by `spelled`, which writes the turns instead. */
  curl?: number;
  /** For a drawing of the face, how much of it shows, from 0 to 1. A script writes the number alone. */
  amount?: number;
}
/** What it does to each bone, and how much of each drawing of the face shows. */
export type Pose = Record<string, Turn>;
/** A pose as a script writes it. */
export type Written = Record<string, Turn | number>;
/** A movement, as poses taken `FPS` times per second. */
export interface Animation {
  /** In seconds. */
  duration: number;
  /** Whether the end joins the beginning. */
  loop: boolean;
  /** How far the character would go in that time. It stays in place: the ground goes by instead. */
  travel: number;
  poses: Pose[];
}
export const FPS = 30;
export interface Rig {
  bones: Bone[];
  poses: Record<string, Pose>;
  animations: Record<string, Animation>;
  /** The points of the automatic skeleton, if the script has one. */
  markers?: Markers;
}

/** Where each bone is: its joint, and how much it turned in all. */
export interface Frame {
  points: Vec3[];
  turns: Quat[];
  /** How much of each drawing of the face shows. */
  amounts: Record<string, number>;
}

/** The points on one side of the body. */
export type Side = Record<'shoulder' | 'elbow' | 'wrist' | 'knee' | 'ankle', Vec3> & { hand?: Hand };
export type Digit = 'thumb' | 'index' | 'middle' | 'ring' | 'little' | 'fingers';
/** Where a finger starts, then its tip. */
export type Finger = [Vec3, Vec3];
/** The fingers that have their own bones. "fingers" stands for all of them but the thumb. */
export type Hand = Partial<Record<Digit, Finger>>;
/** The points from which `src/autorig.ts` makes a whole skeleton. */
export interface Markers {
  chin: Vec3;
  groin: Vec3;
  /** The character's own left, on +x. */
  left: Side;
  right: Side;
  /** How far from its bone the surface of an arm still follows it. */
  arm?: number;
  /** From the ankle to the tip of the foot. */
  foot?: number;
}

export const NO_RIG: Rig = { bones: [], poses: {}, animations: {} };
const STILL: Quat = [0, 0, 0, 1];
const LEAST = 0.01;

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const length = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => {
  const l = length(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const clamp = (v: number, low = 0, high = 1) => Math.max(low, Math.min(high, v));
const smooth = (v: number) => {
  const t = clamp(v);
  return t * t * (3 - 2 * t);
};

export const times = ([ax, ay, az, aw]: Quat, [bx, by, bz, bw]: Quat): Quat => [
  aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx,
  aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz,
];
export const back = ([x, y, z, w]: Quat): Quat => [-x, -y, -z, w];
export function rotate([x, y, z, w]: Quat, v: Vec3): Vec3 {
  const t = cross([x, y, z], v).map((k) => k * 2) as Vec3;
  return add(add(v, t, w), cross([x, y, z], t));
}
const normal = (q: Quat): Quat => {
  const l = Math.hypot(...q) || 1;
  return q.map((v) => v / l) as Quat;
};
/** The shortest turn that takes one direction to another. */
function between(a: Vec3, b: Vec3): Quat {
  const w = 1 + dot(a, b);
  // Opposite directions: any half turn across them will do.
  if (w < 1e-6) return normal([...unit(cross(a, Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])), 0]);
  return normal([...cross(a, b), w]);
}
/** Part of a turn: 0 is none of it, 1 all of it. */
function partly([x, y, z, w]: Quat, k: number): Quat {
  const s = w < 0 ? -1 : 1;
  const angle = Math.acos(clamp(w * s, -1, 1)) * k;
  const axis = unit([x * s, y * s, z * s]);
  return [...(axis.map((v) => v * Math.sin(angle)) as Vec3), Math.cos(angle)];
}
/** The turn that takes one pair of directions to another: the first exactly, the second as near as possible. */
function framed(dir: Vec3, side: Vec3, newDir: Vec3, newSide: Vec3): Quat {
  const first = between(dir, newDir);
  const flat = (v: Vec3) => unit(add(v, newDir, -dot(v, newDir)));
  const [from, to] = [flat(rotate(first, side)), flat(newSide)];
  const angle = Math.atan2(dot(cross(from, to), newDir), dot(from, to));
  return times([...(newDir.map((v) => v * Math.sin(angle / 2)) as Vec3), Math.cos(angle / 2)], first);
}

// --- Which bone moves which vertex

/** One bone for the whole shape, or up to four per vertex. */
export type Binding = { bone: number } | { joints: Uint16Array; weights: Float32Array };

/** What keeps part of a shape on one bone: how much for each vertex, from 0 to 1. The rest follows the bones around it. */
export interface Held {
  bone: string;
  amounts: Float32Array;
}

/**
 * How far a point is from a bone. The last bone of a limb goes on past its end, for the fingers and the toes, but
 * not much further than its own length: a lock of hair would point at a hand far below, and drag it along.
 */
function toBone(p: Vec3, { at: a, to: b, radius }: Bone, last: boolean): number {
  const ab = sub(b, a);
  const size = length(ab) || 1;
  const t = clamp(dot(sub(p, a), ab) / size ** 2, 0, last ? 2 + (2 * radius) / size : 1);
  return length(sub(p, add(a, ab, t)));
}

/**
 * Shares the space between the bones: a point belongs to the first bone, then each child takes its part of
 * what its parent had, beyond its joint. It only depends on the place, never on the shape: the skin and the
 * clothes over it get the same bones, and so move together.
 */
export function sharing(bones: Bone[]) {
  const children = bones.map((_, i) => bones.flatMap((b, k) => (b.parent === i ? [k] : [])));
  const below = bones.map((_, i): number[] => {
    const all = [i];
    for (const k of all) all.push(...children[k]);
    return all;
  });
  const cuts = bones.map((b) => {
    const along = unit(sub(b.to, b.at));
    const parent = bones[b.parent];
    // Where two bones follow each other, the cut is halfway between their directions.
    const joined = parent && length(sub(parent.to, b.at)) < 1;
    const sum = joined ? add(along, unit(sub(parent.to, parent.at))) : along;
    return length(sum) > 0.3 ? unit(sum) : along;
  });
  /** An arm that hangs at rest is lower than the joint of the chest, but still belongs to it. */
  const hanging = below.map((all, k) => all.filter((n) => n !== k && bones[n].radius < Infinity && dot(sub(bones[n].to, bones[k].at), cuts[k]) < bones[k].blend / 2));
  return (p: Vec3, out: Float64Array) => {
    out.fill(0);
    out[0] = 1;
    for (let i = 0; i < bones.length; i++) {
      if (out[i] < 1e-4 || !children[i].length) continue;
      let near = 0;
      const claims = children[i].map((k) => {
        const { at, blend } = bones[k];
        let beyond = smooth(dot(sub(p, at), cuts[k]) / blend + 0.5);
        if (!beyond && !hanging[k].length) return { k, claim: 0, pull: 0 };
        let far = Infinity;
        let excess = Infinity;
        for (const n of below[k]) {
          const d = toBone(p, bones[n], !children[n].length);
          far = Math.min(far, d);
          excess = Math.min(excess, d - bones[n].radius);
          if (hanging[k].includes(n)) beyond = Math.max(beyond, 1 - smooth((d - bones[n].radius) / bones[n].blend));
        }
        if (!beyond) return { k, claim: 0, pull: 0 };
        const claim = beyond * (1 - smooth(excess / blend));
        // Between two bones that both want a point, such as the legs, the nearest one wins.
        const pull = claim / Math.max(far, 0.05) ** 6;
        near += pull;
        return { k, claim, pull };
      });
      const all = out[i];
      for (const { k, claim, pull } of claims) {
        if (!claim) continue;
        const share = all * claim * (pull / near);
        out[k] = share;
        out[i] -= share;
      }
    }
  };
}

/** Ties a shape to the bones. `only` keeps it to some of them: with a single one, it stays rigid. */
export function bind({ positions, held }: Pick<Mesh, 'positions'> & { held?: Held }, bones: Bone[], only?: string[]): Binding {
  const kept = bones.flatMap((b, i) => (!only?.length || only.includes(b.id) ? [i] : []));
  if (kept.length === 1) return { bone: kept[0] };
  // The others are left out altogether: a ponytail tied to the head may hang lower than the neck.
  const share = sharing(kept.map((i, k) => {
    let parent = bones[i].parent;
    while (parent >= 0 && !kept.includes(parent)) parent = bones[parent].parent;
    return { ...bones[i], parent: k ? Math.max(0, kept.indexOf(parent)) : -1 };
  }));
  const count = positions.length / 3;
  const joints = new Uint16Array(count * 4);
  const weights = new Float32Array(count * 4);
  const parts = new Float64Array(kept.length);
  const holder = held ? kept.findIndex((i) => bones[i].id === held.bone) : -1;
  for (let v = 0; v < count; v++) {
    share([positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]], parts);
    if (holder >= 0) {
      const k = held!.amounts[v];
      for (let i = 0; i < parts.length; i++) parts[i] *= 1 - k;
      parts[holder] += k;
    }
    const best = [...kept.keys()].filter((i) => parts[i] > LEAST).sort((a, b) => parts[b] - parts[a]).slice(0, 4);
    const sum = best.reduce((s, i) => s + parts[i], 0);
    best.forEach((i, k) => {
      joints[v * 4 + k] = kept[i];
      weights[v * 4 + k] = parts[i] / sum;
    });
  }
  const one = joints[0];
  for (let v = 0; v < count; v++) if (joints[v * 4] !== one || weights[v * 4] < 1) return { joints, weights };
  return { bone: one };
}

/** The bone that moves a vertex the most. */
export const mainBone = (binding: Binding, vertex: number) => ('bone' in binding ? binding.bone : binding.joints[vertex * 4]);

// --- Where a pose puts the bones

export const restFrame = (bones: Bone[]): Frame => ({ points: bones.map((b) => [...b.at]), turns: bones.map(() => STILL), amounts: {} });

/** Moves a point from the rest pose along with a bone. */
export const carry = ({ points, turns }: Pick<Frame, 'points' | 'turns'>, bones: Bone[], bone: number, p: Vec3): Vec3 =>
  add(points[bone], rotate(turns[bone], sub(p, bones[bone].at)));

/** The bones that bring this one to a point: the one before it, and the one before that. */
export function limbOf(bones: Bone[], bone: number): [number, number] | null {
  const middle = bones[bone]?.parent ?? -1;
  const top = bones[middle]?.parent ?? -1;
  // The first bone carries the whole body: it is not a limb. Nor is a finger, which would fold the hand.
  return top > 0 && !bones[bone].curl ? [top, middle] : null;
}

/** The turns of both bones of a limb that bring the end of it to a point, as close as it can get. */
function fold(bones: Bone[], bone: number, { points, turns }: Pick<Frame, 'points' | 'turns'>, target: Vec3, pole?: Vec3): [Quat, Quat] {
  const [top, middle] = limbOf(bones, bone)!;
  const [a, b, c] = [bones[top].at, bones[middle].at, bones[bone].at];
  const [upper, lower] = [length(sub(b, a)), length(sub(c, b))];
  const from = points[top];
  const wanted = sub(target, from);
  const reach = clamp(length(wanted), Math.abs(upper - lower) + 1e-3, (upper + lower) * 0.9999);
  const along = length(wanted) > 1e-6 ? unit(wanted) : unit(sub(c, a));
  const carrier = turns[bones[top].parent];
  let out = pole ?? rotate(carrier, bones[middle].bend);
  out = add(out, along, -dot(out, along));
  if (length(out) < 1e-3) out = cross(along, Math.abs(along[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]);
  out = unit(out);
  const forward = (upper ** 2 - lower ** 2 + reach ** 2) / (2 * reach);
  const elbow = add(add(from, along, forward), out, Math.sqrt(Math.max(0, upper ** 2 - forward ** 2)));
  const end = add(from, along, reach);
  // Both bones keep the side they show to the fold, so that the limb does not twist.
  const side = cross(unit(sub(c, a)), bones[middle].bend);
  const newSide = cross(along, out);
  return [framed(unit(sub(b, a)), side, unit(sub(elbow, from)), newSide), framed(unit(sub(c, b)), side, unit(sub(end, elbow)), newSide)];
}

/** Lets a hanging bone give back part of the tilt it got from the others. It keeps facing the same way. */
const hung = (q: Quat, hang: number): Quat => (hang ? times(partly(between(rotate(q, [0, 1, 0]), [0, 1, 0]), hang), q) : q);

/** Keeps a bone that lies against something from going into it: at rest it touches, and it can only move away. */
function outside({ at, to, spring }: Bone, carrier: Quat, turn: Quat): Quat {
  if (!spring?.away) return turn;
  const rest = sub(to, at);
  const way = unit(spring.away);
  const least = dot(rest, way);
  const out = rotate(carrier, way);
  const now = rotate(turn, rest);
  if (dot(now, out) >= least) return turn;
  const flat = (v: Vec3) => add(v, out, -dot(v, out));
  let along = flat(now);
  if (length(along) < 1e-3) along = flat(rotate(carrier, rest));
  if (length(along) < 1e-3) return turn;
  const aim = add([out[0] * least, out[1] * least, out[2] * least], unit(along), Math.sqrt(Math.max(0, dot(rest, rest) - least ** 2)));
  return times(between(unit(now), unit(aim)), turn);
}

/** Where a pose puts each bone. `sway` lets the springs change a bone on the way. */
export function frameOf(bones: Bone[], pose: Pose, sway?: (bone: number, point: Vec3, turn: Quat, carrier: Quat) => Quat): Frame {
  const own = bones.map(({ id }) => (pose[id]?.turn ? quatOf(pose[id].turn) : STILL));
  const out = restFrame(bones);
  for (const [id, { amount }] of Object.entries(pose)) if (amount) out.amounts[id] = amount;
  const run = (swinging: boolean) => bones.forEach((b, i) => {
    const move = pose[b.id]?.move ?? [0, 0, 0];
    const parent = bones[b.parent];
    if (!parent) {
      out.points[i] = add(b.at, move);
      out.turns[i] = own[i];
    } else {
      out.points[i] = carry(out, bones, b.parent, add(b.at, move));
      out.turns[i] = pose[b.id]?.steady ? own[i] : times(out.turns[b.parent], own[i]);
    }
    if (!b.spring) return;
    const carrier = parent ? out.turns[b.parent] : STILL;
    out.turns[i] = outside(b, carrier, hung(out.turns[i], b.spring.hang));
    if (swinging && sway) out.turns[i] = sway(i, out.points[i], out.turns[i], carrier);
  });
  run(false);
  bones.forEach(({ id }, i) => {
    const { reach, pole } = pose[id] ?? {};
    const limb = reach && limbOf(bones, i);
    if (!limb) return;
    const [upper, lower] = fold(bones, i, out, reach, pole);
    own[limb[0]] = times(back(out.turns[bones[limb[0]].parent]), upper);
    own[limb[1]] = times(back(upper), lower);
    run(false);
  });
  if (sway) run(true);
  return out;
}

const round = (v: number) => Math.round(v * 1000) / 1000 + 0;
/** The same pose without `reach` nor `steady`: each bone gets its own turn. */
export function solved(bones: Bone[], pose: Pose): Pose {
  const { turns } = frameOf(bones, pose);
  const out: Pose = { ...pose };
  const local = (k: number) => {
    const { steady: _, ...rest } = out[bones[k].id] ?? {};
    const above = bones[k].parent;
    out[bones[k].id] = { ...rest, turn: turnOf(above < 0 ? turns[k] : times(back(turns[above]), turns[k])).map(round) as Vec3 };
  };
  bones.forEach((b, i) => {
    if (pose[b.id]?.steady) local(i);
    if (!pose[b.id]?.reach) return;
    const { reach: _, pole: __, ...rest } = out[b.id];
    out[b.id] = rest;
    for (const k of limbOf(bones, i) ?? []) local(k);
  });
  return tidyPose(out);
}

/** The bones of the fingers that a hand closes, or those of one finger. */
export const curling = (bones: Bone[], bone: number): number[] => {
  const under = new Set([bone]);
  bones.forEach((b, i) => under.has(b.parent) && under.add(i));
  return [...under].filter((i) => bones[i]?.curl);
};
/** The turns that close a hand or a finger by some part. */
export const closing = (bones: Bone[], bone: number, part: number): Pose =>
  Object.fromEntries(curling(bones, bone).map((i) => {
    const { axis, angle } = bones[i].curl!;
    const half = (angle * part * Math.PI) / 360;
    return [bones[i].id, { turn: turnOf([...(axis.map((v) => v * Math.sin(half)) as Vec3), Math.cos(half)]).map(round) as Vec3 }];
  }));
/** How much a hand or a finger is closed in a pose. */
export function closed(bones: Bone[], bone: number, pose: Pose): number {
  const all = curling(bones, bone);
  const parts = all.map((i) => {
    const { axis, angle } = bones[i].curl!;
    const [x, y, z, w] = quatOf(pose[bones[i].id]?.turn);
    return (Math.atan2(dot([x, y, z], axis) * (w < 0 ? -1 : 1), Math.abs(w)) * 360) / Math.PI / angle;
  });
  return clamp(parts.reduce((sum, v) => sum + v, 0) / (all.length || 1));
}
/** A pose of a script, with a turn for each finger instead of `curl`. What it says of a finger itself comes first. */
export function spelled(bones: Bone[], written: Written): Pose {
  const pose: Pose = Object.fromEntries(Object.entries(written).map(([id, t]) => [id, typeof t === 'number' ? { amount: t } : t]));
  const curls = Object.entries(pose).filter(([, t]) => t?.curl !== undefined);
  if (!curls.length) return pose;
  const out: Pose = {};
  const depth = ([id]: [string, Turn]) => -curling(bones, bones.findIndex((b) => b.id === id)).length;
  for (const [id, { curl }] of curls.sort((a, b) => depth(a) - depth(b))) Object.assign(out, closing(bones, bones.findIndex((b) => b.id === id), curl!));
  for (const [id, { curl: _, ...rest }] of Object.entries(pose)) out[id] = { ...out[id], ...rest };
  return out;
}

/** Leaves out what changes nothing, or what is not a pose. */
export function tidyPose(raw: unknown): Pose {
  const out: Pose = {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out;
  for (const [id, value] of Object.entries(raw)) {
    if (typeof value !== 'object' || value === null) continue;
    const kept: Turn = {};
    for (const key of ['turn', 'move', 'reach', 'pole'] as const) {
      const v = (value as Record<string, unknown>)[key];
      if (!Array.isArray(v) || v.length !== 3 || !v.every(Number.isFinite)) continue;
      const rounded = v.map(round) as Vec3;
      if (key === 'reach' || rounded.some(Boolean)) kept[key] = rounded;
    }
    if (!kept.reach) delete kept.pole;
    if ((value as Turn).steady === true) kept.steady = true;
    const { amount } = value as Turn;
    if (Number.isFinite(amount) && round(clamp(amount!))) kept.amount = round(clamp(amount!));
    if (Object.keys(kept).length) out[id] = kept;
  }
  return out;
}

/** The same pose with left and right exchanged. */
export function mirroredPose(bones: Bone[], pose: Pose): Pose {
  const flip = ({ turn, move, reach, pole, steady }: Turn): Turn => ({
    ...(steady && { steady }),
    ...(turn && { turn: [turn[0], -turn[1], -turn[2]] }),
    ...(move && { move: [-move[0], move[1], move[2]] }),
    ...(reach && { reach: [-reach[0], reach[1], reach[2]] }),
    ...(pole && { pole: [-pole[0], pole[1], pole[2]] }),
  });
  const face = Object.entries(pose).filter(([, { amount }]) => amount);
  return tidyPose(Object.fromEntries([...face, ...bones.flatMap((b): [string, Turn][] => {
    const from = pose[b.twin === undefined ? b.id : bones[b.twin].id];
    return from ? [[b.id, flip(from)]] : [];
  })]));
}

const NONE: Vec3 = [0, 0, 0];
/** Part of the way from one turn to another, by the shortest way. */
const turned = (from: Vec3 = NONE, to: Vec3 = NONE, k: number): Vec3 => {
  const [a, b] = [quatOf(from), quatOf(to)];
  return turnOf(times(partly(times(b, back(a)), k), a));
};

/** Part of the way from one pose to another. */
export function blend(a: Pose, b: Pose, k: number): Pose {
  const way = (from: Vec3 = NONE, to: Vec3 = NONE) => from.map((v, i) => v + (to[i] - v) * k) as Vec3;
  return Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((id) => {
    const [from, to] = [a[id] ?? {}, b[id] ?? {}];
    if (from.amount || to.amount) return [id, { amount: (from.amount ?? 0) + ((to.amount ?? 0) - (from.amount ?? 0)) * k }];
    const reach = from.reach && to.reach ? way(from.reach, to.reach) : from.reach ?? to.reach;
    const pole = from.pole && to.pole ? way(from.pole, to.pole) : from.pole ?? to.pole;
    // Three angles may jump while the bone itself hardly turns.
    const far = (from.turn ?? NONE).some((v, i) => Math.abs(v - (to.turn ?? NONE)[i]) > 90);
    return [id, { turn: far ? turned(from.turn, to.turn, k) : way(from.turn, to.turn), move: way(from.move, to.move), ...(reach && { reach }), ...(pole && { pole }), ...((from.steady || to.steady) && { steady: true }) }];
  }));
}

/**
 * Part of the way between two poses as a script writes them. Where only one of them brings a hand or a foot to a
 * place, that limb is first turned into angles: the hand leaves what it holds without a jump.
 */
export function mixed(bones: Bone[], first: Written, second: Written, k: number): Written {
  const poses = [spelled(bones, first), spelled(bones, second)];
  const [a, b] = poses.map((pose, n) => {
    const other = poses[1 - n];
    const alone = bones.flatMap(({ id }, i) => {
      const [reach, steady] = (['reach', 'steady'] as const).map((key) => Boolean(pose[id]?.[key] && !other[id]?.[key]));
      return reach || steady ? [{ id, i, reach, steady }] : [];
    });
    if (!alone.length) return pose;
    const angles = solved(bones, pose);
    const out = { ...pose };
    for (const { id, i, reach, steady } of alone) {
      const { reach: to, pole, steady: still, ...rest } = out[id];
      out[id] = { ...rest, ...(!reach && to && { reach: to, ...(pole && { pole }) }), ...(steady ? { turn: angles[id]?.turn } : still && { steady: still }) };
      if (reach) for (const limb of limbOf(bones, i) ?? []) out[bones[limb].id] = { ...out[bones[limb].id], turn: angles[bones[limb].id]?.turn };
    }
    return out;
  });
  return Object.fromEntries(Object.entries(blend(a, b, k)).map(([id, turn]) => [id, (a[id] ?? b[id]).amount !== undefined ? turn.amount ?? 0 : { ...turn, turn: turned(a[id]?.turn, b[id]?.turn, k) }]));
}

/** Where an animation is after so many seconds. */
export function poseAt({ poses, duration, loop }: Animation, seconds: number): Pose {
  const last = loop ? poses.length : poses.length - 1;
  const at = (loop ? (((seconds / duration) % 1) + 1) % 1 : clamp(seconds / duration)) * last;
  const i = Math.min(Math.floor(at), poses.length - 1);
  return blend(poses[i], poses[loop ? (i + 1) % poses.length : Math.min(i + 1, last)], at - i);
}

/** How long a movement that happens once, such as a jump, stays at its end before the app shows it again. */
const HOLD = 0.8;
/** Where the app is in an animation it has been playing for so many seconds, and how many times it started it. */
export function playback({ duration, loop }: Pick<Animation, 'duration' | 'loop'>, seconds: number): { time: number; round: number } {
  if (loop) return { time: seconds, round: 0 };
  const round = Math.floor(seconds / (duration + HOLD));
  return { time: Math.min(seconds - round * (duration + HOLD), duration), round };
}

/** The height of the lowest point of some shapes in each pose: 0 is the ground. */
export function lowest(shapes: (Pick<Mesh, 'positions' | 'normals'> & { bones?: string[]; held?: Held })[], bones: Bone[], poses: Pose[]): number[] {
  const tied = shapes.map((s) => ({ s, binding: bind(s, bones, s.bones), p: new Float32Array(s.positions.length), n: new Float32Array(s.normals.length) }));
  return poses.map((pose) => {
    const m = matrices(bones, frameOf(bones, pose));
    let low = Infinity;
    for (const { s, binding, p, n } of tied) {
      deform(s, binding, m, p, n);
      for (let i = 1; i < p.length; i += 3) low = Math.min(low, p[i]);
    }
    return low;
  });
}

// --- The surface that follows them
type Surface = Pick<Mesh, 'positions' | 'normals'>;

/** How each bone moves space, three rows of four numbers per bone. */
export function matrices(bones: Bone[], { points, turns }: Pick<Frame, 'points' | 'turns'>): Float64Array {
  const out = new Float64Array(bones.length * 12);
  bones.forEach(({ at }, i) => {
    const columns = [rotate(turns[i], [1, 0, 0]), rotate(turns[i], [0, 1, 0]), rotate(turns[i], [0, 0, 1])];
    for (let r = 0; r < 3; r++) {
      const o = i * 12 + r * 4;
      for (let c = 0; c < 3; c++) out[o + c] = columns[c][r];
      out[o + 3] = points[i][r] - (columns[0][r] * at[0] + columns[1][r] * at[1] + columns[2][r] * at[2]);
    }
  });
  return out;
}

/** The drawings of the face that some shapes know, in the order of the script. */
export const drawingsOf = (parts: { keys?: Record<string, unknown> }[]): string[] => [...new Set(parts.flatMap((p) => Object.keys(p.keys ?? {})))];

/** Which numbers of a list a drawing changes, and by how much: most of a face stays still. */
const changes = new WeakMap<Float32Array, { rest: Float32Array; at: Uint32Array; by: Float32Array }>();
function changeOf(rest: Float32Array, drawing: Float32Array) {
  const known = changes.get(drawing);
  if (known?.rest === rest) return known;
  const at: number[] = [];
  for (let i = 0; i < rest.length; i++) if (Math.abs(drawing[i] - rest[i]) > 1e-6) at.push(i);
  const change = { rest, at: Uint32Array.from(at), by: Float32Array.from(at, (i) => drawing[i] - rest[i]) };
  changes.set(drawing, change);
  return change;
}

/** A shape once the drawings of the face have changed it, or the shape itself when none does. */
export function drawn<T extends Surface & { keys?: Record<string, Surface> }>(shape: T, amounts: Record<string, number>): Surface {
  const shown = Object.entries(shape.keys ?? {}).filter(([name]) => amounts[name]);
  if (!shown.length) return shape;
  const mix = (of: 'positions' | 'normals') => {
    const out = shape[of].slice();
    for (const [name, key] of shown) {
      const amount = amounts[name];
      const { at, by } = changeOf(shape[of], key[of]);
      for (let i = 0; i < at.length; i++) out[at[i]] += by[i] * amount;
    }
    return out;
  };
  return { positions: mix('positions'), normals: mix('normals') };
}

/** Writes where the surface goes. */
export function deform({ positions: p, normals: n }: Surface, binding: Binding, m: Float64Array, positions: Float32Array, normals: Float32Array) {
  const t = new Float64Array(12);
  const rigid = 'bone' in binding;
  if (rigid) for (let k = 0; k < 12; k++) t[k] = m[binding.bone * 12 + k];
  for (let i = 0, v = 0; i < p.length; i += 3, v += 4) {
    if (!rigid) {
      t.fill(0);
      for (let j = 0; j < 4; j++) {
        const w = binding.weights[v + j];
        if (!w) break;
        const o = binding.joints[v + j] * 12;
        for (let k = 0; k < 12; k++) t[k] += m[o + k] * w;
      }
    }
    const x = p[i], y = p[i + 1], z = p[i + 2];
    positions[i] = t[0] * x + t[1] * y + t[2] * z + t[3];
    positions[i + 1] = t[4] * x + t[5] * y + t[6] * z + t[7];
    positions[i + 2] = t[8] * x + t[9] * y + t[10] * z + t[11];
    const a = n[i], b = n[i + 1], c = n[i + 2];
    const u = t[0] * a + t[1] * b + t[2] * c, s = t[4] * a + t[5] * b + t[6] * c, w = t[8] * a + t[9] * b + t[10] * c;
    const l = Math.sqrt(u * u + s * s + w * w) || 1;
    normals[i] = u / l;
    normals[i + 1] = s / l;
    normals[i + 2] = w / l;
  }
}

// --- What swings

const STEP = 1 / 120;
const WIDEST = Math.PI / 3;

/** Hair and cloth that lag behind the body, then come back. */
export function createSprings(bones: Bone[]) {
  const swinging = bones.flatMap(({ spring }, i) => (spring ? [i] : []));
  let tips = new Map<number, { point: Vec3; speed: Vec3 }>();
  let calm = true;
  return {
    /** Whether nothing swings any more. */
    get calm() {
      return calm;
    },
    /** Puts everything back in place, for a jump from one pose to another. */
    reset() {
      tips = new Map();
      calm = true;
    },
    /** The next image, `seconds` later. */
    step(pose: Pose, seconds: number): Frame {
      if (!swinging.length) return frameOf(bones, pose);
      // After a long stop, nothing should fly away.
      const steps = Math.max(1, Math.round(Math.min(seconds, 0.1) / STEP));
      let frame!: Frame;
      for (let n = 0; n < steps; n++) {
        calm = true;
        frame = frameOf(bones, pose, (i, from, turn, carrier) => {
          const { at, to, spring } = bones[i];
          const { stiffness, damping } = spring!;
          const rest = rotate(turn, sub(to, at));
          const goal = add(from, rest);
          const tip = tips.get(i) ?? { point: goal, speed: [0, 0, 0] as Vec3 };
          const pull = 2 * Math.PI * (1 + 7 * stiffness);
          const slow = 1 + 2 * (0.08 + 0.92 * damping) * pull * STEP;
          const speed = tip.speed.map((v, k) => (v + (goal[k] - tip.point[k]) * pull * pull * STEP) / slow) as Vec3;
          // The bone keeps its length, and never folds back on the body.
          const [now, before] = [unit(sub(add(tip.point, speed, STEP), from)), unit(rest)];
          const swing = between(before, now);
          const angle = 2 * Math.acos(clamp(swing[3], -1, 1));
          const kept = angle > WIDEST ? partly(swing, WIDEST / angle) : swing;
          const ends = outside(bones[i], carrier, times(kept, turn));
          const point = add(from, rotate(ends, sub(to, at)));
          const real = sub(point, tip.point).map((v) => v / STEP) as Vec3;
          tips.set(i, { point, speed: real });
          if (length(real) > 0.05 || length(sub(point, goal)) > 0.01) calm = false;
          return ends;
        });
      }
      return frame;
    },
  };
}
