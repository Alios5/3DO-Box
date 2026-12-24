// A whole skeleton from a few points placed on the character, as Mixamo does: the chin, the shoulders, the
// elbows, the wrists, the crotch, the knees and the ankles. Nothing here needs a graphics card.
import { curlsOf, DIGIT_LABELS, DIGITS, digitsOf, findHand, kindOf, tieFingers, type HandKind } from './fingers.ts';
import { sub, type Mesh, type Vec3 } from './mesh.ts';
import { closing, type Bone, type Digit, type Finger, type Hand, type Markers, type Pose, type Side } from './rig.ts';

export const LIMB = ['shoulder', 'elbow', 'wrist', 'knee', 'ankle'] as const;
export type Joint = (typeof LIMB)[number];
/** What a script writes: the right side is the mirror of the left one when it is left out. */
export type MarkerOptions = Omit<Markers, 'right'> & { right?: Side };

const isPoint = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
/** Reads what a script gives, and says what is wrong with it. */
export function readMarkers(raw: MarkerOptions): Markers {
  const point = (v: unknown, name: string) => {
    if (!isPoint(v)) throw new Error(`skeleton : "${name}" vaut [x, y, z].`);
  };
  if (typeof raw !== 'object' || raw === null) throw new Error('skeleton attend { chin, groin, left: { shoulder, elbow, wrist, knee, ankle } }.');
  point(raw.chin, 'chin');
  point(raw.groin, 'groin');
  for (const side of raw.right ? (['left', 'right'] as const) : (['left'] as const)) {
    for (const j of LIMB) point(raw[side]?.[j], `${side}.${j}`);
    const { hand = {} } = raw[side]!;
    if (typeof hand !== 'object' || hand === null) throw new Error(`skeleton : "${side}.hand" vaut { thumb: [début, bout], … }.`);
    for (const [d, finger] of Object.entries(hand)) {
      if (!DIGITS.includes(d as Digit)) throw new Error(`skeleton : "${side}.hand" ne connaît pas "${d}", seulement ${DIGITS.join(', ')}.`);
      if (!Array.isArray(finger) || finger.length !== 2 || !finger.every(isPoint)) throw new Error(`skeleton : "${side}.hand.${d}" vaut [début, bout], deux points [x, y, z].`);
    }
    if (hand.fingers && digitsOf(hand).some((d) => d !== 'thumb' && d !== 'fingers')) throw new Error(`skeleton : dans "${side}.hand", "fingers" remplace index, middle, ring et little.`);
  }
  for (const key of ['arm', 'foot'] as const) if (raw[key] !== undefined && !(raw[key]! > 0)) throw new Error(`skeleton : "${key}" doit être plus grand que 0.`);
  const markers = whole(raw);
  const problem = problemOf(markers);
  if (problem) throw new Error(`skeleton : ${problem}`);
  return markers;
}

/** A point the user can move: "chin", "left elbow"... */
export type Handle = 'chin' | 'groin' | `${'left' | 'right'} ${Joint}` | `${'left' | 'right'} ${Digit} ${'base' | 'tip'}`;
const SIDES = ['left', 'right'] as const;
/** The points of the body, then those of the fingers. */
export const handlesOf = (markers: Markers): Handle[] => [
  'chin', 'groin', ...LIMB.flatMap((j): Handle[] => [`left ${j}`, `right ${j}`]),
  ...SIDES.flatMap((s) => digitsOf(markers[s].hand).flatMap((d): Handle[] => [`${s} ${d} base`, `${s} ${d} tip`])),
];
export const HANDLE_LABELS: Record<'chin' | 'groin' | Joint, string> = {
  chin: 'Menton', groin: 'Entrejambe', shoulder: 'Épaule', elbow: 'Coude', wrist: 'Poignet', knee: 'Genou', ankle: 'Cheville',
};

const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const mix = (a: Vec3, b: Vec3, k: number): Vec3 => add(a, sub(b, a), k);
const size = (a: Vec3) => Math.hypot(...a);
const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));
export const flip = ([x, y, z]: Vec3): Vec3 => [-x + 0, y, z];
const flipFinger = ([a, b]: Finger): Finger => [flip(a), flip(b)];
const flipHand = (hand: Hand): Hand => Object.fromEntries(digitsOf(hand).map((d) => [d, flipFinger(hand[d]!)]));
const flipSide = (side: Side) => ({ ...Object.fromEntries(LIMB.map((j) => [j, flip(side[j])])), ...(side.hand && { hand: flipHand(side.hand) }) }) as Side;
export const whole = (options: MarkerOptions): Markers => ({ ...options, right: options.right ?? flipSide(options.left) });

type Parts = ['chin' | 'groin'] | ['left' | 'right', Joint] | ['left' | 'right', Digit, 'base' | 'tip'];
const partsOf = (handle: Handle) => handle.split(' ') as Parts;
export function pointOf(markers: Markers, handle: Handle): Vec3 {
  const [a, joint, end] = partsOf(handle);
  if (end) return markers[a as 'left'].hand![joint as Digit]![end === 'base' ? 0 : 1];
  return joint ? markers[a as 'left'][joint as Joint] : markers[a as 'chin'];
}
/** Moves a point, and the same one on the other side when both must stay alike. */
export function withPoint(markers: Markers, handle: Handle, point: Vec3, symmetry: boolean): Markers {
  const [a, joint, end] = partsOf(handle);
  if (!joint) return { ...markers, [a]: symmetry ? [0, point[1], point[2]] : point };
  const moved = (side: Side, to: Vec3): Side => {
    if (!end) return { ...side, [joint]: to };
    const finger = side.hand?.[joint as Digit];
    return finger ? { ...side, hand: { ...side.hand, [joint]: end === 'base' ? [to, finger[1]] : [finger[0], to] } } : side;
  };
  const [side, other] = a === 'left' ? (['left', 'right'] as const) : (['right', 'left'] as const);
  const next = { ...markers, [side]: moved(markers[side], point) };
  return symmetry ? { ...next, [other]: moved(markers[other], flip(point)) } : next;
}
export const isSymmetric = (markers: Markers) =>
  digitsOf(markers.left.hand).join() === digitsOf(markers.right.hand).join()
  && handlesOf(markers).every((h) => !h.startsWith('left') || size(sub(flip(pointOf(markers, h)), pointOf(markers, h.replace('left', 'right') as Handle))) < 0.05);

/** Gives the hands the fingers of this kind, found on the surface as well as possible. */
export function withHands(markers: Markers, meshes: Pick<Mesh, 'positions' | 'indices'>[], kind: HandKind, count?: number): { markers: Markers; found: boolean } {
  const bare = ({ hand: _, ...side }: Side): Side => side;
  const [left, right] = [bare(markers.left), bare(markers.right)];
  if (kind === 'whole') return { markers: { ...markers, left, right }, found: true };
  const alike = isSymmetric({ ...markers, left, right });
  let [l, r] = [findHand(meshes, left, kind, count), findHand(meshes, right, kind, count)];
  // What one hand does not show, the other one may.
  if (l.found !== r.found && alike) [l, r] = l.found ? [l, { hand: flipHand(l.hand), found: true }] : [{ hand: flipHand(r.hand), found: true }, r];
  if (alike && digitsOf(l.hand).join() === digitsOf(r.hand).join()) {
    const other = flipHand(r.hand);
    const even: Hand = Object.fromEntries(digitsOf(l.hand).map((d) => [d, [0, 1].map((k) => mix(l.hand[d]![k], other[d]![k], 0.5))]));
    [l, r] = [{ ...l, hand: even }, { ...r, hand: flipHand(even) }];
  }
  return { markers: { ...markers, left: { ...left, hand: l.hand }, right: { ...right, hand: r.hand } }, found: l.found && r.found };
}
export const handsOf = (markers: Markers): HandKind => kindOf(markers.left);
/** The usual names of the bones. French words change with the side: "main droite", but "bras droit". */
export function namesOf(side: 'left' | 'right') {
  const [m, f] = side === 'left' ? ['gauche', 'gauche'] : ['droit', 'droite'];
  return {
    shoulder: `épaule ${f}`, arm: `bras ${m}`, forearm: `avant-bras ${m}`, hand: `main ${f}`,
    thigh: `cuisse ${f}`, shin: `jambe ${f}`, foot: `pied ${m}`, toes: `orteils ${m}`,
  };
}
/** The two bones of a finger: "index gauche", then "index gauche 2" for its end. */
export function fingerNames(digit: Digit, side: 'left' | 'right'): [string, string] {
  const name = `${DIGIT_LABELS[digit].toLowerCase()} ${side === 'left' ? 'gauche' : 'droit'}${digit === 'fingers' ? 's' : ''}`;
  return [name, `${name} 2`];
}
const TRUNK = { hips: 'bassin', belly: 'ventre', chest: 'poitrine', neck: 'cou', head: 'tête' };

/** The crotch is a little below the joints of the hips. */
const hipsAbove = ({ chin, groin }: Pick<Markers, 'chin' | 'groin'>) => groin[1] + 0.1 * (chin[1] - groin[1]);

/** What is wrong with the points, or nothing. */
export function problemOf(m: Markers): string | null {
  if (m.chin[1] <= m.groin[1] + 5) return 'Le menton doit être bien au-dessus de l’entrejambe.';
  for (const side of ['left', 'right'] as const) {
    const { shoulder, elbow, wrist, knee, ankle } = m[side];
    const label = side === 'left' ? 'à gauche' : 'à droite';
    if (shoulder[1] >= m.chin[1] || shoulder[1] <= m.groin[1]) return `L’épaule doit être entre l’entrejambe et le menton (${label}).`;
    if (size(sub(elbow, shoulder)) < 1 || size(sub(wrist, elbow)) < 1) return `Les points du bras sont trop proches les uns des autres (${label}).`;
    if (knee[1] >= m.groin[1] || ankle[1] >= knee[1]) return `Le genou doit être sous l’entrejambe, et la cheville sous le genou (${label}).`;
    if ((side === 'left' ? 1 : -1) * (shoulder[0] - m.chin[0]) <= 0) return `L’épaule est du mauvais côté du corps (${label}).`;
    for (const d of digitsOf(m[side].hand)) if (size(sub(...m[side].hand![d]!)) < 0.3) return `Les deux points d’un doigt sont trop proches : ${DIGIT_LABELS[d].toLowerCase()}, ${label}.`;
  }
  return null;
}

/** The bones that go with the points, parents first. */
export function skeletonOf(m: Markers): Bone[] {
  const bones: Bone[] = [];
  const put = (id: string, parent: string | null, at: Vec3, to: Vec3, blend: number, radius = Infinity, bend: Vec3 = [0, 0, -1]) => {
    bones.push({ id, parent: parent ? bones.findIndex((b) => b.id === parent) : -1, at, to, blend: Math.max(0.5, blend), radius, bend });
  };
  const { chin, groin, left, right } = m;
  const hip = hipsAbove(m);
  const level = (left.shoulder[1] + right.shoulder[1]) / 2;
  const between = (k: number): Vec3 => [chin[0], level + (chin[1] - level) * k, left.shoulder[2] + (chin[2] - left.shoulder[2]) * k];
  const hips: Vec3 = [groin[0], hip, groin[2]];
  const [neck, head] = [between(0.2), between(0.6)];
  const trunk = neck[1] - hip;
  const [waist, ribs] = [mix(hips, neck, 0.28), mix(hips, neck, 0.6)];
  put(TRUNK.hips, null, hips, waist, trunk * 0.28);
  put(TRUNK.belly, TRUNK.hips, waist, ribs, trunk * 0.32);
  put(TRUNK.chest, TRUNK.belly, ribs, neck, trunk * 0.32);
  put(TRUNK.neck, TRUNK.chest, neck, head, (head[1] - neck[1]) * 0.9);
  put(TRUNK.head, TRUNK.neck, head, [chin[0], Math.max(98, chin[1] + 5), chin[2]], (head[1] - neck[1]) * 0.9);
  for (const side of ['left', 'right'] as const) {
    const names = namesOf(side);
    const { shoulder, elbow, wrist, knee, ankle } = m[side];
    const [upper, lower] = [size(sub(elbow, shoulder)), size(sub(wrist, elbow))];
    const arm = m.arm ?? upper * 0.45;
    const collar: Vec3 = [neck[0] + (shoulder[0] - neck[0]) * 0.3, shoulder[1], shoulder[2]];
    put(names.shoulder, TRUNK.chest, collar, shoulder, arm * 1.1, arm * 0.9);
    put(names.arm, names.shoulder, shoulder, elbow, Math.min(arm * 1.1, upper * 0.6), arm);
    put(names.forearm, names.arm, elbow, wrist, Math.min(upper, lower) * 0.42, arm);
    const hand = m[side].hand ?? {};
    const digits = digitsOf(hand);
    const knuckles = digits.filter((d) => d !== 'thumb').map((d) => hand[d]![0]);
    const palm = knuckles.reduce((sum, p) => add(sum, p, 1 / knuckles.length), [0, 0, 0] as Vec3);
    put(names.hand, names.forearm, wrist, knuckles.length ? palm : add(wrist, sub(wrist, elbow), 0.8), lower * 0.22, arm * 1.5);
    const curls = curlsOf(m[side], side);
    for (const d of digits) {
      const [base, tip] = hand[d]!;
      const long = size(sub(tip, base));
      const half = mix(base, tip, 0.5);
      const { axis, angles } = curls[d]!;
      const [first, second] = fingerNames(d, side);
      // Seen from its bone, a finger is thin, and all of them together are wide.
      const thick = long * (d === 'fingers' ? 1.2 : 0.4);
      put(first, names.hand, base, half, long * 0.3, thick);
      put(second, first, half, tip, long * 0.25, thick);
      [bones[bones.length - 2].curl, bones[bones.length - 1].curl] = [{ axis, angle: angles[0] }, { axis, angle: angles[1] }];
    }
    const top: Vec3 = [knee[0] + (ankle[0] - knee[0]) * -0.1, hip - trunk * 0.02, groin[2]];
    const thigh = size(sub(knee, top));
    const shin = size(sub(ankle, knee));
    const foot = m.foot ?? Math.max(shin * 0.6, ankle[1] * 1.5);
    const tip = Math.max(0.3, ankle[1] * 0.2);
    const ball: Vec3 = [ankle[0], tip, ankle[2] + foot * 0.56];
    put(names.thigh, TRUNK.hips, top, knee, thigh * 0.54, Infinity, [0, 0, 1]);
    put(names.shin, names.thigh, knee, ankle, Math.min(thigh, shin) * 0.4, Infinity, [0, 0, 1]);
    put(names.foot, names.shin, ankle, add(ball, [0, tip * 0.25, 0]), Math.min(shin * 0.25, ankle[1] * 0.6), Infinity, [0, 0, 1]);
    put(names.toes, names.foot, ball, [ankle[0], tip, ankle[2] + foot], foot * 0.33, Infinity, [0, 0, 1]);
  }
  const pair = (['shoulder', 'arm', 'forearm', 'hand', 'thigh', 'shin', 'foot', 'toes'] as const).map((k) => [namesOf('left')[k], namesOf('right')[k]]);
  for (const d of digitsOf(left.hand)) if (right.hand?.[d]) for (const k of [0, 1]) pair.push([fingerNames(d, 'left')[k], fingerNames(d, 'right')[k]]);
  for (const names of pair) {
    const [a, b] = names.map((n) => bones.findIndex((o) => o.id === n));
    [bones[a].twin, bones[b].twin] = [b, a];
  }
  return bones;
}

/** A few poses to see at once whether the skeleton suits the character. */
export function posesOf(m: Markers, bones: Bone[]): Record<string, Pose> {
  /** Turns an arm, seen from the front, until it makes this angle with the horizontal. */
  const arm = (side: 'left' | 'right', angle: number) => {
    const s = side === 'left' ? 1 : -1;
    const { shoulder, elbow } = m[side];
    const now = (Math.atan2(elbow[1] - shoulder[1], s * (elbow[0] - shoulder[0])) * 180) / Math.PI;
    return s * Math.round(angle - now);
  };
  const [l, r] = [namesOf('left'), namesOf('right')];
  const down = -68;
  return {
    'Bras le long du corps': { [l.arm]: { turn: [0, 0, arm('left', down)] }, [r.arm]: { turn: [0, 0, arm('right', down)] } },
    'Bras levés': {
      [l.shoulder]: { turn: [0, 0, 12] }, [r.shoulder]: { turn: [0, 0, -12] },
      [l.arm]: { turn: [0, 0, arm('left', 55)] }, [r.arm]: { turn: [0, 0, arm('right', 55)] },
    },
    'Un pas': {
      [l.thigh]: { turn: [-26, 0, 0] }, [l.shin]: { turn: [8, 0, 0] }, [l.foot]: { turn: [6, 0, 0] },
      [r.thigh]: { turn: [22, 0, 0] }, [r.shin]: { turn: [20, 0, 0] }, [r.foot]: { turn: [-12, 0, 0] },
      [l.arm]: { turn: [28, 0, arm('left', down)] }, [r.arm]: { turn: [-28, 0, arm('right', down)] },
      [TRUNK.hips]: { move: [0, -1.5, 0] },
    },
    ...(bones.some((b) => b.curl) && { 'Poings fermés': closing(bones, 0, 1) }),
  };
}

/** The points of a skeleton that already has the usual names. */
export function markersFrom(bones: Bone[]): Markers | null {
  const at = (id: string) => bones.find((b) => b.id === id)?.at;
  const sides = (['left', 'right'] as const).map((side) => {
    const n = namesOf(side);
    const found = { shoulder: at(n.arm), elbow: at(n.forearm), wrist: at(n.hand), knee: at(n.shin), ankle: at(n.foot) };
    const hand: Hand = Object.fromEntries(DIGITS.flatMap((d) => {
      const [first, second] = fingerNames(d, side).map((name) => bones.find((b) => b.id === name));
      return first && second ? [[d, [first.at, second.to]]] : [];
    }));
    return Object.values(found).every(Boolean) ? ({ ...found, ...(digitsOf(hand).length && { hand }) } as Side) : null;
  });
  const [neck, head, hips] = [at(TRUNK.neck), at(TRUNK.head), at(TRUNK.hips)];
  const [left, right] = sides;
  if (!left || !right || !neck || !head || !hips) return null;
  // The same rules as above, the other way round.
  const level = (left.shoulder[1] + right.shoulder[1]) / 2;
  const chin: Vec3 = [head[0], level + (head[1] - level) / 0.6, head[2]];
  return { chin, groin: [hips[0], (hips[1] - 0.1 * chin[1]) / 0.9, hips[2]], left, right };
}

/**
 * Keeps in one piece whatever belongs to the head: the face, the eyes and the hair would otherwise bend with
 * the neck. A shape that also covers the shoulders still follows each bone.
 */
export function tieHead<T extends Pick<Mesh, 'positions'> & { bones?: string[]; held?: unknown }>(parts: T[], { chin, groin, left }: Markers): T[] {
  const lowest = groin[1] + (left.shoulder[1] - groin[1]) * 0.5;
  return parts.map((part) => {
    if (part.bones || part.held) return part;
    let [above, low, wide] = [0, Infinity, 0];
    const { positions: p } = part;
    for (let i = 0; i < p.length; i += 3) {
      if (p[i + 1] > chin[1]) above++;
      else if (p[i + 1] < left.shoulder[1]) wide = Math.max(wide, Math.abs(p[i] - chin[0]));
      low = Math.min(low, p[i + 1]);
    }
    const apart = above / (p.length / 3) > 0.6 && low > lowest && wide < Math.abs(left.shoulder[0] - chin[0]);
    return apart ? { ...part, bones: [TRUNK.head] } : part;
  });
}

/** Gets the shapes ready for the fingers that have bones. */
export function tieHands<T extends Mesh & { color: string; bones?: string[] }>(parts: T[], markers: Markers, bones: Bone[]): T[] {
  const grips = SIDES.flatMap((s) => {
    const digits = digitsOf(markers[s].hand);
    return digits.length ? [{ side: markers[s], bone: namesOf(s).hand, names: Object.fromEntries(digits.map((d) => [d, fingerNames(d, s)])) }] : [];
  });
  return grips.length ? tieFingers(parts, grips, bones.map((b) => b.id)) : parts;
}

// --- In the script

const TITLE = '// Squelette automatique, écrit par l’app à partir des points placés sur le personnage';
const WRITTEN = /^\/\/ Squelette automatique[^\n]*\r?\nskeleton\([^\n]*\);?[ \t]*$/m;
const short = (v: unknown): unknown => (typeof v === 'number' ? Math.round(v * 100) / 100 : v);

/** The script with these points, instead of the ones the app wrote before. */
export function withSkeleton(code: string, markers: Markers): string {
  const { right, ...half } = markers;
  const line = `${TITLE}\nskeleton(${JSON.stringify(isSymmetric(markers) ? half : markers, (_, v) => short(v))});`;
  if (WRITTEN.test(code)) return code.replace(WRITTEN, () => line);
  return `${code.trimEnd()}${code.trim() ? '\n\n' : ''}${line}\n`;
}

// --- Finding the points

const CELL = 0.5;

/** The character seen from the front, with where it begins and ends in depth. */
function frontOf(meshes: Pick<Mesh, 'positions' | 'indices'>[]) {
  let half = 10;
  for (const { positions: p } of meshes) for (let i = 0; i < p.length; i += 3) half = Math.max(half, Math.abs(p[i]));
  const w = 2 * Math.ceil(Math.min(half, 200) / CELL) + 2;
  const h = Math.ceil(110 / CELL);
  const near = new Float32Array(w * h).fill(-Infinity);
  const far = new Float32Array(w * h).fill(Infinity);
  const column = (x: number) => Math.floor(x / CELL + w / 2);
  const row = (y: number) => Math.floor(y / CELL);
  for (const { positions: p, indices } of meshes) {
    for (let t = 0; t < indices.length; t += 3) {
      const [i, j, k] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
      const ax = p[i] / CELL + w / 2, ay = p[i + 1] / CELL;
      const bx = p[j] / CELL + w / 2, by = p[j + 1] / CELL;
      const cx = p[k] / CELL + w / 2, cy = p[k + 1] / CELL;
      const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
      if (Math.abs(area) < 1e-9) continue;
      for (let y = Math.max(0, Math.floor(Math.min(ay, by, cy))); y <= Math.min(h - 1, Math.floor(Math.max(ay, by, cy))); y++) {
        for (let x = Math.max(0, Math.floor(Math.min(ax, bx, cx))); x <= Math.min(w - 1, Math.floor(Math.max(ax, bx, cx))); x++) {
          const [px, py] = [x + 0.5, y + 0.5];
          const u = ((bx - px) * (cy - py) - (cx - px) * (by - py)) / area;
          const v = ((cx - px) * (ay - py) - (ax - px) * (cy - py)) / area;
          if (u < 0 || v < 0 || u + v > 1) continue;
          const z = u * p[i + 2] + v * p[j + 2] + (1 - u - v) * p[k + 2];
          const o = y * w + x;
          if (z > near[o]) near[o] = z;
          if (z < far[o]) far[o] = z;
        }
      }
    }
  }
  const filled = (x: number, y: number) => x >= 0 && x < w && y >= 0 && y < h && near[y * w + x] > -Infinity;
  /** The filled stretches of a line, from left to right, as units. */
  const runs = (height: number): [number, number][] => {
    const out: [number, number][] = [];
    const y = row(height);
    for (let x = 0; x < w; x++) {
      if (!filled(x, y)) continue;
      const from = x;
      while (filled(x, y)) x++;
      out.push([(from - w / 2) * CELL, (x - w / 2) * CELL]);
    }
    return out;
  };
  /** The one in the middle of the body, or the nearest. */
  const middle = (height: number): [number, number] | null => {
    const away = ([a, b]: [number, number]) => (a <= 0 && b >= 0 ? 0 : Math.min(Math.abs(a), Math.abs(b)));
    return runs(height).reduce<[number, number] | null>((best, r) => (!best || away(r) < away(best) ? r : best), null);
  };
  /** Halfway through the character at a place seen from the front, or nothing beside it. */
  const depth = (x: number, y: number): number | null => {
    let [sum, n] = [0, 0];
    const [cx, cy] = [column(x), row(y)];
    for (let r = 0; r <= 3 && !n; r++) {
      for (let j = cy - r; j <= cy + r; j++) for (let i = cx - r; i <= cx + r; i++) {
        if (!filled(i, j)) continue;
        sum += (near[j * w + i] + far[j * w + i]) / 2;
        n++;
      }
    }
    return n ? sum / n : null;
  };
  return { w, h, near, far, column, row, filled, runs, middle, depth, x: (c: number) => (c + 0.5 - w / 2) * CELL, y: (r: number) => (r + 0.5) * CELL };
}
export type Front = ReturnType<typeof frontOf>;
export { frontOf };

/** The way from the chest to every place of the character, and through what. */
function walk(front: Front, from: Vec3, groin: number, chin: number) {
  const { w, h, filled, column, row, middle } = front;
  const cost = new Float32Array(w * h).fill(Infinity);
  const previous = new Int32Array(w * h).fill(-1);
  /** 1 once past the hips, 2 once past the chin: neither is an arm. */
  const zone = new Uint8Array(w * h);
  const [legs, neck] = [middle(groin + 1), middle(chin - 1)];
  const start = row(from[1]) * w + column(from[0]);
  const steps: [number, number, number][] = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
  // Costs only grow by 1 or 1.41, so a list per whole number is enough to visit the nearest ones first.
  const lists: number[][] = [[start]];
  cost[start] = 0;
  for (let c = 0; c < lists.length; c++) {
    for (const cell of lists[c] ?? []) {
      if (Math.floor(cost[cell]) !== c) continue;
      const [x, y] = [cell % w, Math.floor(cell / w)];
      for (const [dx, dy, d] of steps) {
        const [nx, ny] = [x + dx, y + dy];
        const next = ny * w + nx;
        if (!filled(nx, ny) || cost[cell] + d >= cost[next]) continue;
        cost[next] = cost[cell] + d;
        previous[next] = cell;
        const at = front.x(nx);
        zone[next] = zone[cell] || (front.y(ny) < groin && legs && at > legs[0] && at < legs[1] ? 1 : front.y(ny) > chin && neck && at > neck[0] - 1 && at < neck[1] + 1 ? 2 : 0);
        (lists[Math.floor(cost[next])] ??= []).push(next);
      }
    }
  }
  return { cost, previous, zone };
}

/** The middle of the limb around a point, looking across it, and half its thickness there. */
function centred(front: Front, [x, y]: [number, number], [dx, dy]: [number, number]) {
  const reach = (s: number) => {
    let t = 0;
    while (t < 14 && front.filled(front.column(x - dy * s * (t + CELL / 2)), front.row(y + dx * s * (t + CELL / 2)))) t += CELL / 2;
    return t;
  };
  const [a, b] = [reach(1), reach(-1)];
  return { x: x - (dy * (a - b)) / 2, y: y + (dx * (a - b)) / 2, half: (a + b) / 2 };
}

/**
 * A first guess, from the outline of the character seen from the front. It suits someone standing, arms away
 * from the body; `sure` is false when the arms could not be told from it.
 */
export function guess(meshes: Pick<Mesh, 'positions' | 'indices'>[]): { markers: Markers; sure: boolean } {
  const front = frontOf(meshes);
  const { runs, middle, depth, filled, column, row } = front;
  const width = (y: number) => {
    const run = middle(y);
    return run ? run[1] - run[0] : 0;
  };

  // The neck: the narrowest place between the widest one of the head and the shoulders.
  let widest = 0;
  let thin = { y: 0, width: Infinity };
  let from = 100;
  for (let y = 97; y > 30; y -= CELL) {
    const now = width(y);
    if (now > widest && thin.y === 0) [widest, from] = [now, y];
    else if (now < widest * 0.72 && now < thin.width) thin = { y, width: now };
    else if (thin.y && now > thin.width * 1.35) break;
  }
  const necked = thin.y > 35;
  let chinY = necked ? thin.y : 80;
  if (necked) for (let y = thin.y; y < from; y += CELL) {
    chinY = y;
    if (width(y) > thin.width + (widest - thin.width) * 0.25) break;
  }

  // The crotch: the top of the longest empty stretch between the legs. Clothes make it look lower than it is.
  let [gap, best] = [0, { top: 0, long: 0 }];
  for (let y = CELL / 2; y < chinY * 0.75; y += CELL) {
    const line = runs(y);
    const open = !filled(column(0), row(y)) && line.some(([, b]) => b <= 0) && line.some(([a]) => a >= 0);
    gap = open ? gap + CELL : 0;
    if (gap > best.long) best = { top: y, long: gap };
  }
  const groinY = clamp(best.long > 3 ? best.top : 0, chinY * 0.44, chinY * 0.58);
  const torso = chinY - groinY;

  // The chest, below the arms.
  const chest = Array.from({ length: 9 }, (_, i) => width(groinY + torso * (0.12 + i * 0.05)) / 2).filter(Boolean).sort((a, b) => a - b);
  const side = chest[Math.floor(chest.length / 4)] ?? 8;
  const { cost, previous, zone } = walk(front, [0, groinY + torso * 0.6, 0], groinY, chinY);

  const z = (x: number, y: number, other: number) => depth(x, y) ?? other;
  const middleZ = z(0, groinY + torso * 0.5, 0);
  let sure = true;
  const thickness: number[] = [];
  const feet: number[] = [];
  /** Where arms usually are, a little away from the body, for the user to correct. */
  const lowered = (s: 1 | -1) => {
    const at = (d: number): Vec3 => [s * (side * 0.85 + torso * d * 0.57), chinY - torso * (0.2 + d * 0.82), middleZ];
    return { shoulder: at(0), elbow: at(0.42), wrist: at(0.84) };
  };
  const sideOf = (s: 1 | -1): Side => {
    // The tip of the hand is the furthest place that is neither a leg nor the head.
    let tip = -1;
    for (let i = 0; i < cost.length; i++) {
      if (cost[i] < Infinity && !zone[i] && s * front.x(i % front.w) > 0 && (tip < 0 || cost[i] > cost[tip])) tip = i;
    }
    const way: [number, number][] = [];
    for (let i = tip; i >= 0; i = previous[i]) way.push([front.x(i % front.w), front.y(Math.floor(i / front.w))]);
    way.reverse();
    const start = way.findIndex(([x]) => s * x > side * 0.95);
    const path = start < 0 ? [] : way.slice(start);
    // Pulled to the middle of the arm, twice, since the shortest way hugs its edges.
    let line = path;
    const halves: number[] = [];
    for (let pass = 0; pass < 2; pass++) {
      line = line.map((p, i) => {
        const [a, b] = [line[Math.max(0, i - 8)], line[Math.min(line.length - 1, i + 8)]];
        const long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const c = centred(front, p, [(b[0] - a[0]) / long, (b[1] - a[1]) / long]);
        halves[i] = c.half;
        return [c.x, c.y];
      });
    }
    const last = line.length - 1;
    const long = last > 0 ? Math.hypot(line[last][0] - line[0][0], line[last][1] - line[0][1]) : 0;
    let arm: Pick<Side, 'shoulder' | 'elbow' | 'wrist'>;
    if (long > torso * 0.4 && s * (path[path.length - 1]?.[0] ?? 0) > side * 1.3) {
      const at = (k: number) => {
        const i = clamp(Math.round(k * last), 1, last - 1);
        const near = line.slice(Math.max(0, i - 3), i + 4);
        return [0, 1].map((c) => near.reduce((sum, p) => sum + p[c], 0) / near.length) as [number, number];
      };
      // The hand begins where the arm stops being thin, about two thirds of the way.
      const girth = (k: number) => {
        const i = Math.round(k * last);
        const cell = row(line[i][1]) * front.w + column(line[i][0]);
        return halves[i] * 2 + Math.max(0, front.near[cell] - front.far[cell]);
      };
      let [wristAt, least] = [0.68, Infinity];
      for (let k = 0.5; k <= 0.82; k += 0.01) if (girth(k) < least) [wristAt, least] = [k, girth(k)];
      while (wristAt < 0.82 && girth(wristAt + 0.01) < least * 1.1) wristAt += 0.01;
      const wrist = at(wristAt);
      // The arm, carried on in a straight line up to the shoulder.
      const [a, b] = [at(0.25), at(0.5)];
      const slope = clamp((b[1] - a[1]) / Math.max(1, Math.abs(b[0] - a[0])), -2, 2);
      const joint = side * 0.92;
      const shoulder: [number, number] = [s * joint, clamp(a[1] + slope * (joint - Math.abs(a[0])), groinY + torso * 0.55, chinY - torso * 0.08)];
      const middleOf = at(0.5 * wristAt);
      thickness.push(Math.max(...halves.slice(Math.round(last * 0.15), Math.round(last * 0.5))));
      const p3 = ([x, y]: [number, number]): Vec3 => [x, y, z(x, y, middleZ)];
      arm = { shoulder: p3(shoulder), elbow: p3(middleOf), wrist: p3(wrist) };
      // Hair or a cape behind an arm hides where it is.
      if (Math.max(Math.abs(arm.elbow[2] - arm.shoulder[2]), Math.abs(arm.wrist[2] - arm.elbow[2])) > torso * 0.2) sure = false;
    } else {
      sure = false;
      arm = lowered(s);
    }

    const legAt = (y: number) => {
      const run = runs(y).filter(([a, b]) => s * (a + b) > 0 && Math.abs(a + b) / 2 < side * 1.8).sort((a, b) => Math.abs(a[0] + a[1]) - Math.abs(b[0] + b[1]))[0];
      return run ? (Math.max(s * run[0], 0) * s + Math.max(s * run[1], 0) * s) / 2 : s * side * 0.5;
    };
    /** Where a leg ends towards the front at some height. */
    const frontAt = (y: number) => {
      let z = -Infinity;
      for (let c = 0; c < front.w; c++) if (s * front.x(c) > 0 && s * front.x(c) < side * 2) z = Math.max(z, front.near[row(y) * front.w + c]);
      return z;
    };
    const shin = frontAt(groinY * 0.45);
    let toe = -Infinity;
    for (let y = CELL / 2; y < groinY * 0.25; y += CELL) toe = Math.max(toe, frontAt(y));
    // Above the ankle, the front of the foot is no longer in front of the shin.
    let ankleY = groinY * 0.28;
    while (ankleY > groinY * 0.08 && frontAt(ankleY - CELL) < shin + (toe - shin) * 0.35) ankleY -= CELL;
    ankleY = clamp(ankleY, groinY * 0.08, groinY * 0.24);
    const kneeY = ankleY + (groinY + 0.1 * torso - ankleY) * 0.5;
    /** A point in the middle of the leg. The ankle is below the middle of the shin, not of the shoe. */
    const p3 = (y: number, height = y): Vec3 => {
      const x = legAt(height);
      return [x, y, z(x, height, middleZ)];
    };
    const ankle = p3(ankleY, (ankleY + kneeY) / 2);
    feet.push(toe - ankle[2]);
    return { ...arm, knee: p3(kneeY), ankle };
  };
  const [left, right] = [sideOf(1), sideOf(-1)];
  if (!sure) {
    Object.assign(left, lowered(1));
    Object.assign(right, lowered(-1));
  }
  const markers: Markers = {
    chin: [0, chinY, clamp(z(0, necked ? thin.y : chinY, middleZ), middleZ - torso * 0.08, middleZ + torso * 0.08)], groin: [0, groinY, z(0, groinY + torso * 0.15, middleZ)], left, right,
    ...(sure && thickness.length && { arm: clamp(Math.max(...thickness) * 1.1, 1.5, torso * 0.4) }),
    foot: clamp(Math.max(...feet), 3, 30),
  };
  // Most characters are the same on both sides: small differences only come from the drawing.
  const close = LIMB.every((j) => size(sub(flip(left[j]), right[j])) < torso * 0.15);
  if (close) {
    const even = Object.fromEntries(LIMB.map((j) => [j, mix(left[j], flip(right[j]), 0.5)])) as Record<Joint, Vec3>;
    Object.assign(markers, { left: even, right: flipSide(even) });
  }
  return { markers, sure };
}
