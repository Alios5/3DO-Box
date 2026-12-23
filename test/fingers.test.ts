import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fingerNames, markersFrom, tieHands, withHands, withPoint, withSkeleton, type MarkerOptions } from '../src/autorig.ts';
import { digitsOf } from '../src/fingers.ts';
import type { Vec3 } from '../src/mesh.ts';
import { bind, closed, closing, curling, deform, frameOf, limbOf, matrices, mirroredPose, solved, type Bone, type Hand, type Markers, type Pose } from '../src/rig.ts';
import { createShapes, type Part } from '../src/shapes.ts';

const HAND: Hand = {
  thumb: [[30, 54.5, 3.5], [32.5, 53.5, 6.5]], index: [[34, 55, 2.4], [38, 55, 2.8]], middle: [[34.5, 55, 0], [39, 55, 0]], little: [[34, 55, -2.4], [37.5, 55, -2.8]],
};
const POINTS: MarkerOptions = {
  chin: [0, 64, 0], groin: [0, 29, 0],
  left: { shoulder: [9, 55, 0], elbow: [18, 55, 0], wrist: [27, 55, 0], knee: [6, 18, 0], ankle: [6, 6, 0] },
};
const near = (a: ArrayLike<number>, b: ArrayLike<number>, by: number, what: string) => {
  for (let i = 0; i < a.length; i++) assert.ok(Math.abs(a[i] - b[i]) <= by, `${what} : ${a[i]} au lieu de ${b[i]}`);
};

/** Hands with separate fingers, on arms turned by some degrees around the shoulder. */
function hands(lowered: number, fingers: Hand = HAND) {
  const { api, finish, rig } = createShapes();
  const [c, s] = [Math.cos((lowered * Math.PI) / 180), Math.sin((lowered * Math.PI) / 180)];
  const put = ([x, y, z]: Vec3): Vec3 => [9 + (x - 9) * c + (y - 55) * s, 55 - (x - 9) * s + (y - 55) * c, z];
  api.ellipsoid({ name: 'paume', color: '#aa8866', mirror: true, center: put([31, 55, 0]), radius: lowered ? [2.4, 4, 3.6] : [4, 1.6, 3.6] });
  for (const d of digitsOf(fingers)) {
    const [a, b] = fingers[d]!.map(put);
    const way = (k: number) => a.map((v, i) => v + (b[i] - v) * k) as Vec3;
    api.tube({ name: d, color: '#aa8866', mirror: true, points: [[...way(-0.4), 1], [...way(0.8), 0.9]] });
  }
  const { left } = POINTS;
  const turned = { ...left, shoulder: put(left.shoulder), elbow: put(left.elbow), wrist: put(left.wrist) };
  return { parts: finish(), points: { ...POINTS, left: turned }, put, api, rig };
}
const read = (points: MarkerOptions): Markers => {
  const { api, rig } = createShapes();
  api.skeleton(points);
  return rig().markers!;
};
const indexOf = (bones: Bone[], id: string) => bones.findIndex((b) => b.id === id);

for (const lowered of [0, 60]) test(`the fingers are found on both hands, arms lowered by ${lowered} degrees`, () => {
  const { parts, points, put } = hands(lowered);
  const { markers, found } = withHands(read(points), parts, 'all');
  assert.ok(found);
  assert.deepEqual(digitsOf(markers.left.hand), ['thumb', 'index', 'middle', 'little']);
  assert.deepEqual(digitsOf(markers.right.hand), ['thumb', 'index', 'middle', 'little']);
  for (const d of digitsOf(HAND)) near(markers.left.hand![d]![1], put(HAND[d]![1]), 1.2, d);
  near(markers.right.hand!.index![1], markers.left.hand!.index![1].map((v, k) => (k ? v : -v)), 0.01, 'index droit');
});

test('a hand is one piece, a thumb and the rest, or every finger', () => {
  const { parts, points } = hands(0);
  const start = read(points);
  const count = (m: Markers) => {
    const { api, rig } = createShapes();
    api.skeleton(m);
    return rig().bones.length;
  };
  assert.equal(count(withHands(start, parts, 'whole').markers), 21);
  const two = withHands(start, parts, 'thumb').markers;
  assert.deepEqual(digitsOf(two.left.hand), ['thumb', 'fingers']);
  assert.equal(count(two), 21 + 2 * 2 * 2);
  assert.equal(count(withHands(two, parts, 'all').markers), 21 + 4 * 2 * 2);
  assert.equal(count(withHands(two, parts, 'whole').markers), 21);
});

test('fingers that do not show are placed at a likely spot, and said to be so', () => {
  const { api, finish } = createShapes();
  api.ellipsoid({ name: 'moufle', color: '#aa8866', mirror: true, center: [31, 55, 0], radius: [5, 2, 3] });
  for (const [kind, count, wanted] of [['all', undefined, 5], ['all', 3, 3], ['thumb', undefined, 2]] as const) {
    const { markers, found } = withHands(read(POINTS), finish(), kind, count);
    assert.ok(!found);
    assert.equal(digitsOf(markers.left.hand).length, wanted);
  }
});

/** Where the points of a shape go in a pose. */
function moved(part: Part, bones: Bone[], pose: Pose) {
  const [p, n] = [new Float32Array(part.positions.length), new Float32Array(part.positions.length)];
  deform(part, bind(part, bones, part.bones), matrices(bones, frameOf(bones, pose)), p, n);
  return p;
}
for (const lowered of [0, 60]) test(`closing the hands brings every finger over the palm, arms lowered by ${lowered} degrees`, () => {
  const { parts, points, put, api, rig } = hands(lowered);
  api.skeleton(withHands(read(points), parts, 'all').markers);
  const { bones, poses, markers } = rig();
  const tied = tieHands(parts, markers!, bones);
  const palm = tied.find((p) => p.id === 'paume')!;
  near(moved(palm, bones, poses['Poings fermés']), palm.positions, 1e-3, 'paume');
  const [origin, down] = [put([0, 55, 0]), put([0, 54, 0])];
  const wrist = markers!.left.wrist;
  for (const id of ['index', 'middle', 'little']) {
    const part = tied.find((p) => p.id === id)!;
    const after = moved(part, bones, poses['Poings fermés']);
    let [low, far, farAfter] = [0, 0, 0];
    for (let i = 0; i < after.length; i += 3) {
      const sum = (of: (k: number) => number) => of(0) + of(1) + of(2);
      // How far below the middle of the hand, on the side of the palm, then how far from the wrist.
      low = Math.max(low, sum((k) => (after[i + k] - origin[k]) * (down[k] - origin[k])));
      far = Math.max(far, Math.sqrt(sum((k) => (part.positions[i + k] - wrist[k]) ** 2)));
      farAfter = Math.max(farAfter, Math.sqrt(sum((k) => (after[i + k] - wrist[k]) ** 2)));
    }
    assert.ok(low > 2 && farAfter < far - 1, `${id} : descend de ${low.toFixed(1)}, passe de ${far.toFixed(1)} à ${farAfter.toFixed(1)}`);
    // At rest, it is exactly where the script put it.
    near(moved(part, bones, {}), part.positions, 1e-3, id);
  }
});

test('a finger that touches the next one leaves it alone', () => {
  const { parts, points, api, rig } = hands(0, { ...HAND, index: [[34, 55, 1.9], [38, 55, 1.9]] });
  api.skeleton(withHands(read(points), parts, 'all').markers);
  const { bones, markers } = rig();
  const middle = tieHands(parts, markers!, bones).find((p) => p.id === 'middle')!;
  const pose = closing(bones, indexOf(bones, 'index gauche'), 1);
  assert.deepEqual(Object.keys(pose), ['index gauche', 'index gauche 2']);
  near(moved(middle, bones, pose), middle.positions, 1e-3, 'majeur');
});

test('curl closes a hand by a part, and what is said of a finger wins', () => {
  const { api, rig } = createShapes();
  api.skeleton({ ...POINTS, left: { ...POINTS.left, hand: HAND } });
  api.pose({ name: 'Montrer', bones: { 'index gauche': { curl: 0 }, 'main gauche': { curl: 0.8, turn: [10, 0, 0] } } });
  const { bones, poses: { Montrer: pose } } = rig();
  const part = (id: string, now: Pose) => closed(bones, indexOf(bones, id), now);
  assert.deepEqual(pose['main gauche'], { turn: [10, 0, 0] });
  near([part('majeur gauche', pose), part('index gauche', pose), part('majeur droit', pose)], [0.8, 0, 0], 0.01, 'fermeture');
  const flipped = mirroredPose(bones, pose);
  near([part('majeur droit', flipped), part('majeur gauche', flipped)], [0.8, 0], 0.01, 'autre main');
  near([part('main gauche', solved(bones, closing(bones, indexOf(bones, 'main gauche'), 0.5)))], [0.5], 0.01, 'à moitié');
  assert.equal(curling(bones, indexOf(bones, 'main gauche')).length, 8);
  assert.equal(limbOf(bones, indexOf(bones, 'index gauche 2')), null);
  assert.throws(() => api.pose({ name: 'Non', bones: { tête: { curl: 1 } } }), /curl/);
  // Going back to a hand in one piece keeps the poses that closed it.
  const plain = createShapes();
  plain.api.skeleton(POINTS);
  plain.api.pose({ name: 'Poing', bones: { 'main gauche': { curl: 1, turn: [10, 0, 0] } } });
  assert.deepEqual(plain.rig().poses.Poing, { 'main gauche': { turn: [10, 0, 0] } });
});

test('the points of the fingers are written, read back and moved', () => {
  const run = (code: string) => {
    const { api, rig } = createShapes();
    new Function(...Object.keys(api), code)(...Object.values(api));
    return rig();
  };
  const { markers, bones } = run(`skeleton(${JSON.stringify({ ...POINTS, left: { ...POINTS.left, hand: HAND } })});`);
  assert.deepEqual(run(withSkeleton('', markers!)).markers, markers);
  assert.deepEqual(markersFrom(bones)!.right.hand, markers!.right.hand);
  const both = withPoint(markers!, 'left index tip', [39, 54, 3], true);
  assert.deepEqual([both.left.hand!.index![1], both.right.hand!.index![1]], [[39, 54, 3], [-39, 54, 3]]);
  const one = withPoint(markers!, 'left index base', [34, 54, 3], false);
  assert.deepEqual(one.right, markers!.right);
  assert.deepEqual(run(withSkeleton('', one)).markers, one);
  bones.forEach((b, i) => b.curl && assert.equal(bones[b.twin!].twin, i));
  assert.deepEqual(fingerNames('fingers', 'right'), ['doigts droits', 'doigts droits 2']);
});

test('mistakes about fingers are said clearly', () => {
  const { api } = createShapes();
  const wrong = (hand: unknown) => () => api.skeleton({ ...POINTS, left: { ...POINTS.left, hand: hand as Hand } });
  assert.throws(wrong({ toe: HAND.index }), /toe/);
  assert.throws(wrong({ index: [[1, 2, 3]] }), /début, bout/);
  assert.throws(wrong({ index: HAND.index, fingers: HAND.middle }), /remplace/);
  assert.throws(wrong({ index: [[34, 55, 2], [34, 55, 2]] }), /trop proches/);
});
