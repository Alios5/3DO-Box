import assert from 'node:assert/strict';
import { test } from 'node:test';
import { guess, markersFrom, problemOf, withPoint, withSkeleton, type MarkerOptions } from '../src/autorig.ts';
import type { Vec3 } from '../src/mesh.ts';
import { bind, deform, frameOf, matrices } from '../src/rig.ts';
import { createShapes } from '../src/shapes.ts';

const POINTS: MarkerOptions = {
  chin: [0, 64, 1], groin: [0, 29, 1],
  left: { shoulder: [9, 55, 1], elbow: [19, 55, 1], wrist: [28, 55, 1], knee: [6, 18, 1], ankle: [6, 6, 0] },
};
const near = (a: readonly number[], b: readonly number[], by: number, what: string) =>
  assert.ok(a.every((v, i) => Math.abs(v - b[i]) <= by), `${what} : [${a.map((v) => v.toFixed(1))}] au lieu de [${b}]`);

/** Someone standing, made of simple shapes, with the arms lowered by some degrees. */
function person(lowered: number) {
  const { api, finish } = createShapes();
  const color = '#aa8866';
  const [c, s] = [Math.cos((lowered * Math.PI) / 180), Math.sin((lowered * Math.PI) / 180)];
  const arm = (d: number): Vec3 => [8 + d * c, 70 - d * s, 0];
  api.ellipsoid({ name: 'tête', color, center: [0, 90, 0], radius: [7, 10, 8] });
  api.loft({ name: 'cou', color, slices: [{ y: 72, rx: 3, rz: 3 }, { y: 84, rx: 3, rz: 3 }] });
  api.loft({ name: 'torse', color, slices: [{ y: 45, rx: 9, rz: 5 }, { y: 60, rx: 8, rz: 5 }, { y: 72, rx: 9, rz: 5 }, { y: 75, rx: 4, rz: 4 }] });
  api.tube({ name: 'bras', color, mirror: true, points: [[...arm(0), 3], [...arm(15), 2.6], [...arm(30), 1.8]] });
  api.ellipsoid({ name: 'main', color, mirror: true, center: arm(35), radius: [5, 3, 3] });
  api.tube({ name: 'jambe', color, mirror: true, points: [[5, 48, 0, 4], [5, 26, 0, 3.4], [5, 5, 0, 2.5]] });
  api.ellipsoid({ name: 'pied', color, mirror: true, center: [5, 2.2, 3], radius: [2.8, 2.2, 6.5] });
  return { parts: finish(), arm };
}

for (const lowered of [0, 40]) test(`the points are found on someone standing, arms lowered by ${lowered} degrees`, () => {
  const { parts, arm } = person(lowered);
  const { markers, sure } = guess(parts);
  assert.ok(sure);
  assert.equal(problemOf(markers), null);
  near(markers.chin, [0, 80, 0], 3, 'menton');
  near(markers.groin, [0, 45, 0], 4, 'entrejambe');
  near(markers.left.shoulder, arm(0), 3.5, 'épaule');
  near(markers.left.elbow, arm(15), 3.5, 'coude');
  near(markers.left.wrist, arm(30), 3, 'poignet');
  near(markers.left.knee, [5, 26, 0], 3.5, 'genou');
  near(markers.left.ankle, [5, 5, 0], 3, 'cheville');
  near(markers.right.wrist, [-arm(30)[0], arm(30)[1], 0], 3, 'poignet droit');
});

test('arms that hang at rest still follow their bones, and leave the body alone', () => {
  const { api, rig, finish } = createShapes();
  const { parts, arm } = person(50);
  api.skeleton(guess(parts).markers);
  const { bones, poses } = rig();
  const moves = matrices(bones, frameOf(bones, poses['Bras levés']));
  const at = (id: string) => {
    const part = parts.find((p) => p.id === id)!;
    const [p, n] = [new Float32Array(part.positions.length), new Float32Array(part.positions.length)];
    deform(part, bind(part, bones), moves, p, n);
    return { before: part.positions, after: p };
  };
  const hand = at('main');
  for (let i = 1; i < hand.after.length; i += 3) assert.ok(hand.after[i] > 70, `la main reste à ${hand.after[i]}`);
  assert.ok(arm(35)[1] < 50);
  const chest = at('torse');
  for (let i = 0; i < chest.after.length; i += 3) if (chest.before[i + 1] < 55) near(chest.after.slice(i, i + 3) as never, chest.before.slice(i, i + 3) as never, 0.3, 'torse');
  assert.equal(finish().length, 0);
});

test('arms against the body are said to be uncertain', () => {
  const { markers, sure } = guess(person(88).parts);
  assert.ok(!sure);
  assert.equal(problemOf(markers), null);
});

test('one line makes a skeleton that works on both sides', () => {
  const { api, rig } = createShapes();
  api.skeleton(POINTS);
  const { bones, poses, markers } = rig();
  assert.equal(bones.length, 21);
  bones.forEach((b, i) => assert.ok(b.parent < i));
  assert.equal(bones.filter((b) => b.parent < 0).length, 1);
  for (const b of bones) if (b.twin !== undefined) near(bones[b.twin].at, [-b.at[0], b.at[1], b.at[2]], 1e-9, b.id);
  assert.equal(bones.filter((b) => b.twin !== undefined).length, 16);
  assert.deepEqual(Object.keys(poses), ['Bras le long du corps', 'Bras levés', 'Un pas']);
  // The points can be read back from it.
  const found = markersFrom(bones)!;
  near(found.chin, markers!.chin, 1e-6, 'menton');
  near(found.groin, markers!.groin, 1e-6, 'entrejambe');
  near(found.left.elbow, markers!.left.elbow, 1e-6, 'coude');
  // Both arms go down in the usual pose.
  const frame = frameOf(bones, poses['Bras le long du corps']);
  for (const hand of ['main gauche', 'main droite']) assert.ok(frame.points[bones.findIndex((b) => b.id === hand)][1] < 40);
});

test('it takes the place of the bones of the same name, and keeps those it carries', () => {
  const { api, rig, finish } = createShapes();
  api.bone({ name: 'bassin', at: [0, 30, 0], to: [0, 60, 0] });
  api.bone({ name: 'tête', parent: 'bassin', at: [0, 60, 0], to: [0, 98, 0] });
  api.bone({ name: 'natte', parent: 'tête', at: [0, 80, -10], to: [0, 60, -12], spring: true });
  api.pose({ name: 'Penché', bones: { tête: { turn: [10, 0, 0] } } });
  api.ellipsoid({ name: 'nœud', color: '#ff0000', center: [0, 60, -12], radius: [2, 2, 2], bone: 'natte' });
  api.skeleton(POINTS);
  const { bones, poses } = rig();
  assert.equal(bones.length, 22);
  assert.equal(bones[bones.find((b) => b.id === 'natte')!.parent].id, 'tête');
  assert.deepEqual(Object.keys(poses), ['Penché']);
  assert.deepEqual(finish()[0].bones, ['natte']);
});

test('bones of another skeleton go away, with what the script says of them', () => {
  const { api, rig, finish } = createShapes();
  api.bone({ name: 'hanches', at: [0, 30, 0], to: [0, 60, 0] });
  api.bone({ name: 'crâne', parent: 'hanches', at: [0, 60, 0], to: [0, 98, 0] });
  api.pose({ name: 'Penché', bones: { crâne: { turn: [10, 0, 0] } } });
  api.ellipsoid({ name: 'genou', color: '#ff0000', center: [6, 18, 0], radius: [3, 3, 3], bone: 'crâne' });
  api.skeleton(POINTS);
  assert.equal(rig().bones.length, 21);
  assert.deepEqual(rig().poses, { Penché: {} });
  assert.equal(finish()[0].bones, undefined);
});

test('the head stays in one piece', () => {
  const { api, rig, finish } = createShapes();
  api.ellipsoid({ name: 'visage', color: '#aa8866', center: [0, 80, 0], radius: [14, 18, 14] });
  api.skeleton(POINTS);
  const [face] = finish();
  assert.deepEqual(face.bones, ['tête']);
  const { bones } = rig();
  const [p, n] = [new Float32Array(face.positions.length), new Float32Array(face.positions.length)];
  deform(face, bind(face, bones, face.bones), matrices(bones, frameOf(bones, {})), p, n);
  near(Array.from(p), Array.from(face.positions), 1e-3, 'visage');
});

test('mistakes are said clearly', () => {
  const { api } = createShapes();
  assert.throws(() => api.skeleton({ ...POINTS, chin: [0, NaN, 0] }), /"chin" vaut/);
  assert.throws(() => api.skeleton({ ...POINTS, chin: [0, 20, 0] }), /menton/);
  assert.throws(() => api.skeleton({ ...POINTS, left: { ...POINTS.left, knee: [6, 40, 0] } }), /genou/);
  assert.throws(() => api.skeleton({ ...POINTS, left: undefined as never }), /left\.shoulder/);
});

test('a point moves with the one on the other side, or alone', () => {
  const start = guess(person(0).parts).markers;
  const both = withPoint(start, 'right elbow', [-20, 50, 2], true);
  assert.deepEqual(both.left.elbow, [20, 50, 2]);
  assert.deepEqual(both.right.elbow, [-20, 50, 2]);
  assert.deepEqual(withPoint(start, 'right elbow', [-20, 50, 2], false).left.elbow, start.left.elbow);
  assert.deepEqual(withPoint(start, 'chin', [3, 81, 2], true).chin, [0, 81, 2]);
});

test('the app writes one line in the script, and changes that same line afterwards', () => {
  const run = (code: string) => {
    const { api, rig } = createShapes();
    new Function(...Object.keys(api), code)(...Object.values(api));
    return rig().markers!;
  };
  const markers = run(`skeleton(${JSON.stringify(POINTS)});`);
  const once = withSkeleton('// $& Mon personnage\r\nconst a = 1;', markers);
  assert.ok(once.startsWith('// $& Mon personnage\r\nconst a = 1;\n\n'));
  assert.deepEqual(run(once), markers);
  const later = `${once}bone({ name: 'natte', parent: 'tête', at: [0, 80, -10], to: [0, 60, -12] });\n`;
  const moved = withSkeleton(later, withPoint(markers, 'left elbow', [20, 54, 1], false));
  assert.equal(moved.split('skeleton(').length, 2);
  assert.match(moved, /natte/);
  assert.deepEqual(run(moved).left.elbow, [20, 54, 1]);
  assert.deepEqual(run(moved).right.elbow, [-19, 55, 1]);
  assert.match(withSkeleton('', markers), /^\/\/ Squelette automatique/);
});

test('gives a script the place of a joint, wherever the user puts it', () => {
  for (const y of [6, 7.5]) {
    const { api } = createShapes();
    assert.throws(() => api.joint('pied gauche'), /aucun os/);
    api.skeleton({ chin: [0, 63, 0], groin: [0, 28, 0], left: { shoulder: [8, 55, 0], elbow: [18, 55, 0], wrist: [27, 55, 0], knee: [6, 18, 0], ankle: [6, y, 0.5] } });
    assert.deepEqual(api.joint('pied gauche'), [6, y, 0.5]);
    assert.equal(api.joint('pied droit')[0], -6);
  }
});
