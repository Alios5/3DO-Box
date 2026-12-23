import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adjust } from '../src/adjust.ts';
import { bake, writeGlb } from '../src/gltf.ts';
import { boundsOf, type Vec2 } from '../src/mesh.ts';
import { bind, deform, drawingsOf, drawn, frameOf, matrices, mirroredPose, poseAt, solved, tidyPose } from '../src/rig.ts';
import { createShapes, type Part } from '../src/shapes.ts';
import { play, readFile } from './player.ts';

const color = '#8f5434';
const lid = (low: number): [Vec2[], Vec2[]] => {
  const top = [-3, -1.5, 0, 1.5, 3].map((x): Vec2 => [6 + x, 80 + 3 * Math.sqrt(1 - (x / 3) ** 2)]);
  return [top, top.map(([x, y]): Vec2 => [x, 80 + (y - 80) * low])];
};

function face() {
  const made = createShapes();
  const { api } = made;
  api.bone({ name: 'bassin', at: [0, 32, 0], to: [0, 42, 0] });
  api.bone({ name: 'tête', parent: 'bassin', at: [0, 60, 0], to: [0, 98, 0] });
  // The jaw goes down, and what is drawn on it follows.
  api.ellipsoid({ name: 'tête ronde', color, center: [0, 80, 0], radius: [16, 20, 16], bone: 'tête', segments: 64, keys: { 'bouche A': (x: number, y: number, z: number) => [x, y - 2 * Math.max(0, (72 - y) / 12), z] } });
  api.layer({ name: 'bouche', color, on: 'tête ronde', line: [[-3, 70, 0.1], [0, 69, 0.2], [3, 70, 0.1]], keys: { 'bouche A': { line: [[-2, 70, 0.2], [0, 69, 2], [2, 70, 0.2]] } } });
  api.layer({ name: 'paupière', color, on: 'tête ronde', edges: lid(1), shaded: true, lift: 0.3, mirror: true, keys: { 'yeux fermés': { edges: lid(-1) } } });
  api.layer({ name: 'iris', color, on: 'tête ronde', center: [6, 80], radius: [1.5, 1.5], keys: { 'regard à gauche': (x: number, y: number) => [Math.min(8.5, x + 1.5), y], 'yeux fermés': { center: [6, 80], radius: [1.5, 1] } } });
  api.tube({ name: 'sourcil', color, points: [[4, 88, 14, 0.5], [8, 88, 13, 0.5]], mirror: true, keys: { 'sourcils levés': { points: [[4, 90, 14, 0.5], [8, 90, 13, 0.5]] } } });
  return made;
}
const byName = (parts: Part[], name: string) => parts.find((p) => p.id === name)!;
/** How far above the head each point of a drawing is. */
const heights = ({ positions: p }: Pick<Part, 'positions'>) => Array.from({ length: p.length / 3 }, (_, i) => p[i * 3 + 2] - 16 * Math.sqrt(1 - (p[i * 3] / 16) ** 2 - ((p[i * 3 + 1] - 80) / 20) ** 2));

test('each expression keeps the same points, laid on the surface', () => {
  const parts = face().finish();
  assert.deepEqual(drawingsOf(parts), ['bouche A', 'yeux fermés', 'regard à gauche', 'sourcils levés']);
  for (const part of parts) {
    for (const key of Object.values(part.keys ?? {})) {
      assert.equal(key.positions.length, part.positions.length);
      assert.ok([...key.positions, ...key.normals].every(Number.isFinite));
    }
  }
  for (const [name, id] of [['paupière', 'yeux fermés'], ['paupière (miroir)', 'yeux fermés'], ['iris', 'regard à gauche']]) {
    const part = byName(parts, name);
    const above = heights(part.keys![id]);
    assert.ok(Math.min(...above) > 0.1 && Math.max(...above) < 0.9, `${name} : ${Math.min(...above)} à ${Math.max(...above)}`);
  }
  // An eyelid takes the light like the skin, on both sides, and faces the front although it is closed at rest.
  const [left, right] = ['paupière', 'paupière (miroir)'].map((n) => byName(parts, n));
  assert.ok(left.shaded && left.normals[0] > 0.1 && right.normals[0] < -0.1);
  for (const { indices, keys } of [left, right]) {
    const p = keys!['yeux fermés'].positions;
    for (let t = 0; t < indices.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => p.subarray(indices[t + k] * 3, indices[t + k] * 3 + 3));
      assert.ok((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > -1e-4);
    }
  }
  assert.ok(Math.max(...byName(parts, 'iris').keys!['regard à gauche'].positions.filter((_, i) => i % 3 === 0)) <= 8.5);
});

test('what is drawn on a surface that changes follows it', () => {
  const parts = face().finish();
  const [head, mouth] = [byName(parts, 'tête ronde'), byName(parts, 'bouche')];
  const lowest = (p: Float32Array) => p.reduce((low, v, i) => (i % 3 === 1 ? Math.min(low, v) : low), Infinity);
  assert.ok(Math.abs(lowest(head.positions) - lowest(head.keys!['bouche A'].positions) - 2) < 0.01);
  // The jaw is further forward at the same height once it is down.
  const shift = (name: string) => byName(parts, name).keys!['bouche A'].positions.map((v, i) => v - byName(parts, name).positions[i]);
  assert.ok(Math.max(...shift('iris').map(Math.abs)) < 1e-4);
  assert.ok(lowest(mouth.keys!['bouche A'].positions) < 67.2);
  // A little of an expression is a little of the way.
  const half = drawn(mouth, { 'bouche A': 0.5, inconnue: 1 });
  assert.ok(Math.abs(half.positions[4] - (mouth.positions[4] + mouth.keys!['bouche A'].positions[4]) / 2) < 1e-5);
  assert.equal(drawn(mouth, {}), mouth);
  assert.equal(drawn(mouth, { 'yeux fermés': 1 }), mouth);
});

test('a pose holds expressions next to the bones', () => {
  const { api, rig, finish } = face();
  api.pose({ name: 'Surpris', bones: { 'tête': { turn: [0, 20, 0] }, 'sourcils levés': 1, 'bouche A': 0.4 } });
  api.animation({ name: 'Clin', duration: 1, at: (t) => ({ 'yeux fermés': Math.sin(Math.PI * t) ** 2 }) });
  const { bones, poses, animations } = rig();
  finish();
  assert.deepEqual(poses.Surpris, { 'tête': { turn: [0, 20, 0] }, 'sourcils levés': { amount: 1 }, 'bouche A': { amount: 0.4 } });
  assert.deepEqual(solved(bones, poses.Surpris), poses.Surpris);
  assert.deepEqual(mirroredPose(bones, poses.Surpris)['sourcils levés'], { amount: 1 });
  assert.deepEqual(frameOf(bones, poses.Surpris).amounts, { 'sourcils levés': 1, 'bouche A': 0.4 });
  assert.deepEqual(tidyPose({ a: { amount: 0 }, b: { amount: 3 }, c: { amount: 'x' } }), { b: { amount: 1 } });
  assert.ok(Math.abs(poseAt(animations.Clin, 0.5)['yeux fermés'].amount! - 1) < 1e-3);
  assert.ok(Math.abs(poseAt(animations.Clin, 0.5 / 30)['yeux fermés'].amount! - Math.sin(Math.PI / 30) ** 2 / 2) < 1e-3);
});

test('the user can move a drawing: its expressions go with it', () => {
  const parts = face().finish();
  const [moved] = adjust(parts, { sourcil: { move: [0, 3, 0], scale: [2, 1, 1] } }).filter((p) => p.id === 'sourcil');
  const before = byName(parts, 'sourcil');
  const [a, b] = [moved, before].map((part) => {
    const [low, high] = boundsOf(part.keys!['sourcils levés']);
    return low.map((v, k) => (v + high[k]) / 2);
  });
  assert.ok(Math.abs(a[1] - b[1] - 3) < 1e-4);
  assert.ok(Math.abs(a[0] - b[0]) < 1e-3);
});

test('another program sees the same expressions', () => {
  const { api, rig, finish } = face();
  api.animation({ name: 'Parler', duration: 1, at: (t) => ({ 'tête': { turn: [0, 30 * Math.sin(2 * Math.PI * t), 0] }, 'bouche A': 0.5 - 0.5 * Math.cos(4 * Math.PI * t), 'yeux fermés': Math.max(0, Math.sin(2 * Math.PI * t)) }) });
  api.animation({ name: 'Rien', duration: 0.5, at: () => ({}) });
  const [parts, made] = [finish(), rig()];
  const file = readFile(writeGlb({ name: 'Essai', parts, layers: {}, rig: made, look: {}, imported: false, pictures: new Map() }));
  assert.deepEqual(file.json.meshes.find((m) => m.name === 'paupière')!.extras, { targetNames: ['yeux fermés'] });
  for (const [name, animation] of Object.entries(made.animations)) {
    const { times, frames } = bake(made.bones, animation);
    for (const k of [0, 4, 11]) {
      const shown = play(file, name, times[k]);
      for (const part of parts) {
        const [p, n] = [new Float32Array(part.positions.length), new Float32Array(part.normals.length)];
        deform(drawn(part, frames[k].amounts), bind(part, made.bones, part.bones), matrices(made.bones, frames[k]), p, n);
        const worst = p.reduce((most, v, i) => Math.max(most, Math.abs(v - shown.get(part.id)![i] * 100)), 0);
        assert.ok(worst < 2e-3, `${name}, image ${k}, ${part.id} : écart de ${worst}`);
      }
    }
  }
});

test('explains mistakes in an expression', () => {
  const { api, finish } = face();
  const on = 'tête ronde';
  const line: [number, number, number][] = [[-1, 75, 0.2], [1, 75, 0.2]];
  assert.throws(() => api.layer({ name: 'x', color, on, line, keys: { a: { line: [...line, [2, 75, 0.2]] } } }), /"a" doit garder autant de points/);
  assert.throws(() => api.layer({ name: 'x', color, on, line, keys: { a: { center: [0, 0] } } }), /attend pour "a" un "line" ou une fonction/);
  assert.throws(() => api.layer({ name: 'x', color, on, line, keys: { a: () => [NaN, 1] } }), /qui n’est pas un nombre/);
  assert.throws(() => api.layer({ name: 'x', color, on, line, keys: { a: (x: number, y: number) => [x + 40, y] } }), /"a" : le point .* dépasse/);
  assert.throws(() => api.layer({ name: 'x', color, on, edges: [[[0, 75], [1, 75]], [[0, 74]]] }), /avec autant de points/);
  assert.throws(() => api.tube({ name: 'x', color, points: [[0, 0, 0, 1], [0, 5, 0, 1]], keys: { a: { points: [[0, 0, 0, 1], [0, 5, 0, 1], [0, 9, 0, 1]] } } }), /garder autant de "points"/);
  assert.throws(() => api.strand({ name: 'x', color, points: [[0, 0, 0, 1], [0, 5, 0, 1]], keys: { a: {} } }), /une fonction \(x, y, z\)/);
  assert.throws(() => api.pose({ name: 'x', bones: { 'yeux fermés': 2 } }), /va de 0 à 1/);
  assert.throws(() => api.pose({ name: 'x', bones: { 'tête': 1 } }), /un os attend/);
  assert.throws(() => api.pose({ name: 'x', bones: { 'yeux ouverts': 1 } }), /ni aucune expression/);
  api.ellipsoid({ name: 'y', color, center: [0, 0, 0], radius: [1, 1, 1], keys: { 'tête': (x: number, y: number, z: number) => [x, y, z] } });
  assert.throws(() => finish(), /à la fois un os et une expression/);
});
