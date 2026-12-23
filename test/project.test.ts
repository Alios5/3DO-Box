import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adjust, change, mirrorOf, quatOf, tidy, turnOf } from '../src/adjust.ts';
import { centreOf, type Vec3 } from '../src/mesh.ts';
import { EMPTY, parse, remember, serialize } from '../src/saved.ts';
import { createShapes, type Part } from '../src/shapes.ts';

const color = '#ffffff';
const near = (a: ArrayLike<number>, b: ArrayLike<number>, gap = 1e-3) =>
  assert.ok(Array.from(a).every((v, i) => Math.abs(v - b[i]) < gap), `${Array.from(a)} ≠ ${Array.from(b)}`);
const sizeOf = ({ positions }: Part) =>
  [0, 1, 2].map((k) => {
    const values = positions.filter((_, i) => i % 3 === k);
    return values.reduce((a, b) => Math.max(a, b)) - values.reduce((a, b) => Math.min(a, b));
  });

function sample() {
  const { api, parts } = createShapes();
  api.ellipsoid({ name: 'head', color, center: [0, 80, 0], radius: [10, 12, 8], segments: 64 });
  api.ellipsoid({ name: 'ear', color, center: [12, 85, 0], radius: [2, 4, 1], mirror: true });
  api.layer({ name: 'eye', color, on: 'head', center: [4, 80], radius: [1, 1], mirror: true });
  api.layer({ name: 'spot', color, on: 'ear', center: [-12, 85], radius: [0.5, 0.5] });
  api.ellipsoid({ name: 'ear', color, center: [0, 95, 0], radius: [1, 1, 1] });
  return parts;
}

test('each shape has its own id, and knows its twin and the shape below', () => {
  const parts = sample();
  assert.deepEqual(parts.map((p) => p.id), ['head', 'ear', 'ear (miroir)', 'eye', 'eye (miroir)', 'spot', 'ear #2']);
  assert.deepEqual(parts.map((p) => p.twin), [undefined, 'ear (miroir)', 'ear', 'eye (miroir)', 'eye', undefined, undefined]);
  assert.deepEqual(parts.map((p) => p.on), [undefined, undefined, undefined, 'head', 'head', 'ear (miroir)', undefined]);
});

test('degrees and quaternions agree', () => {
  for (const turn of [[0, 0, 0], [30, 0, 0], [0, -45, 0], [0, 0, 120], [20, 35, -50], [-170, 10, 95]] as Vec3[]) near(turnOf(quatOf(turn)), turn, 1e-6);
  near(quatOf([0, 90, 0]), [0, Math.SQRT1_2, 0, Math.SQRT1_2]);
});

test('a shape moves, turns and grows around its own centre', () => {
  const parts = sample();
  const [head] = adjust(parts, { head: { move: [5, 0, -2], turn: [0, 0, 90], scale: [2, 1, 1] } });
  near(centreOf(head), [5, 80, -2]);
  near(sizeOf(head), [24, 40, 16], 0.05);
  // On an ellipsoid, normals still point away from the centre.
  for (let i = 0; i < head.positions.length; i += 3) {
    const n = head.normals.subarray(i, i + 3);
    assert.ok(Math.abs(Math.hypot(...n) - 1) < 1e-3);
    assert.ok(n[0] * (head.positions[i] - 5) + n[1] * (head.positions[i + 1] - 80) + n[2] * (head.positions[i + 2] + 2) > 0);
  }
  near(centreOf(parts[0]), [0, 80, 0]);
});

test('a face layer follows its shape, then its own change', () => {
  const parts = sample();
  const before = centreOf(parts[3]);
  const moved = adjust(parts, { head: { move: [0, 3, 0], scale: [2, 2, 2] }, eye: { move: [1, 0, 0] } });
  // The layer moves by 1 inside a head twice as large.
  near(centreOf(moved[3]), [(before[0] + 1) * 2, 83 + (before[1] - 80) * 2, before[2] * 2]);
});

test('removing a shape removes its layers; hiding one changes nothing in the model', () => {
  const parts = sample();
  assert.deepEqual(adjust(parts, { head: { removed: true } }).map((p) => p.id), ['ear', 'ear (miroir)', 'spot', 'ear #2']);
  assert.deepEqual(adjust(parts, { head: { hidden: true } }), parts);
  assert.equal(adjust(parts, { ear: { color: '#123456' } })[1].color, '#123456');
});

test('the mirrored change gives the mirrored shape', () => {
  const parts = sample();
  const edit = { move: [1, 2, 3] as Vec3, turn: [10, 20, 30] as Vec3, scale: [1.5, 1, 2] as Vec3 };
  const [, ear, copy] = adjust(parts, { ear: edit, 'ear (miroir)': mirrorOf(edit) });
  near(copy.positions, ear.positions.map((v, i) => (i % 3 === 0 ? -v : v)));
});

test('changes that do nothing are left out', () => {
  assert.equal(tidy({ move: [0, 1e-6, 0], turn: [0, 0, 0], scale: [1, 1, 1], hidden: false }), null);
  assert.deepEqual(change({ a: { move: [1, 0, 0] }, b: { hidden: true } }, ['a'], () => ({ move: [0, 0, 0] })), { b: { hidden: true } });
});

test('a project comes back as it was saved', () => {
  const saved = {
    thumbnail: 'data:image/webp;base64,AAAA', references: { front: 'data:image/png;base64,AAAA' }, code: 'loft()',
    layers: { head: { move: [1, 2, 3] as Vec3, color: '#123456', hidden: true } }, versions: [{ at: 5, code: 'loft()' }],
  };
  assert.deepEqual(parse(serialize({ ...saved, shapes: 3 })), saved);
  assert.deepEqual(parse(serialize(EMPTY)), { ...EMPTY, thumbnail: undefined });
});

test('a damaged or foreign file is refused, and odd values are ignored', () => {
  assert.throws(() => parse('{'), /pas un projet/);
  assert.throws(() => parse('{"a":1}'), /pas un projet/);
  assert.throws(() => parse('{"format":"3do-box","version":99}'), /plus récente/);
  const odd = parse(JSON.stringify({
    format: '3do-box', version: 1, thumbnail: 'https://example.com/a.png', references: { front: 'https://example.com', top: 'data:image/png;base64,AA' },
    code: 4, layers: { a: { move: [1, 'x', 2], scale: [0, 1, 1], color: 'red' }, b: { turn: [0, 90, 0] } }, versions: [{ at: 'x' }, null],
  }));
  assert.deepEqual(odd, { thumbnail: undefined, references: {}, code: '', layers: { b: { turn: [0, 90, 0] } }, versions: [] });
});

test('old scripts are kept, the latest first and without repeats', () => {
  const one = remember([], 'a', 1);
  assert.equal(remember(one, 'a', 2), one);
  assert.deepEqual(remember(one, 'b', 3), [{ at: 3, code: 'b' }, { at: 1, code: 'a' }]);
  let many = one;
  for (let i = 0; i < 80; i++) many = remember(many, `v${i}`, i);
  assert.equal(many.length, 50);
});
