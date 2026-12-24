import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adjust, branchOf, change, changeOne, moveTogether, nest, parentsOf, quatOf, reset, rootsOf, turnOf, type Layers } from '../src/adjust.ts';
import { centreOf, type Vec3 } from '../src/mesh.ts';
import { EMPTY, parse, serialize } from '../src/saved.ts';
import { createShapes, type Part } from '../src/shapes.ts';

const color = '#ffffff';
const near = (a: ArrayLike<number>, b: ArrayLike<number>, gap = 0.01) => {
  assert.equal(a.length, b.length);
  assert.ok(Array.from(a).every((v, i) => Math.abs(v - b[i]) < gap), `${Array.from(a).slice(0, 6)} ≠ ${Array.from(b).slice(0, 6)}`);
};

function sample(): Part[] {
  const { api, parts } = createShapes();
  api.ellipsoid({ name: 'tête', color, center: [0, 80, 0], radius: [10, 12, 8] });
  api.ellipsoid({ name: 'chapeau', color, center: [0, 95, 0], radius: [8, 3, 6] });
  api.ellipsoid({ name: 'plume', color, center: [5, 100, 1], radius: [1, 4, 2] });
  api.ellipsoid({ name: 'oreille', color, center: [12, 85, 0], radius: [2, 4, 1], mirror: true });
  api.layer({ name: 'œil', color, on: 'tête', center: [4, 80], radius: [1, 1], mirror: true });
  return parts;
}
const shape = (parts: Part[], layers: Layers, id: string) => adjust(parts, layers).find((p) => p.id === id)!;
/** A quarter turn around z, then a move. */
const quarter = (p: ArrayLike<number>, [cx, cy]: number[], [mx, my, mz] = [0, 0, 0]) =>
  Array.from(p, (_, i) => (i % 3 === 0 ? cx - (p[i + 1] - cy) + mx : i % 3 === 1 ? cy + (p[i - 1] - cx) + my : p[i] + mz));

test('a shape goes under another one without moving, and never under itself', () => {
  const parts = sample();
  let layers = nest(parts, {}, ['plume'], 'chapeau', false);
  layers = nest(parts, layers, ['chapeau'], 'tête', false);
  assert.deepEqual(layers, { plume: { parent: 'chapeau' }, chapeau: { parent: 'tête' } });
  assert.deepEqual(adjust(parts, layers), parts);
  assert.equal(nest(parts, layers, ['tête'], 'plume', false), layers);
  assert.equal(nest(parts, layers, ['tête'], 'tête', false), layers);
  // A drawing stays on its shape, and what is dropped on it goes under that shape.
  assert.equal(nest(parts, layers, ['œil'], 'chapeau', false), layers);
  assert.equal(nest(parts, {}, ['chapeau'], 'œil', false).chapeau.parent, 'tête');
  assert.deepEqual([...branchOf(parts, layers, ['chapeau'])], ['chapeau', 'plume']);
  assert.deepEqual(rootsOf(parts, layers, ['plume', 'tête', 'oreille']), ['tête', 'oreille']);
  // Moved together, what is already under another one of them stays there.
  assert.deepEqual(nest(parts, layers, ['chapeau', 'plume'], null, false), { plume: { parent: 'chapeau' } });
  assert.deepEqual(nest(parts, {}, ['oreille'], 'tête', true), { oreille: { parent: 'tête' }, 'oreille (miroir)': { parent: 'tête' } });
});

test('a loop in a file, or a parent that is gone, does no harm', () => {
  const parts = sample();
  const parents = parentsOf(parts, { plume: { parent: 'chapeau' }, chapeau: { parent: 'plume' }, tête: { parent: 'parti' } });
  assert.deepEqual([parents.get('chapeau'), parents.get('plume'), parents.get('tête')], ['plume', undefined, undefined]);
});

test('what is under a shape follows its moves, turns and growth, then goes back', () => {
  const parts = sample();
  const layers = nest(parts, nest(parts, { plume: { turn: [20, 0, 10], move: [0, 1, 0] } }, ['plume'], 'chapeau', false), ['chapeau'], 'tête', false);
  const before = shape(parts, layers, 'plume');
  const after = changeOne(parts, layers, 'tête', { turn: [0, 0, 90], move: [3, 0, -2] }, false);
  const centre = centreOf(parts[0]);
  for (const id of ['tête', 'chapeau', 'plume', 'œil']) near(shape(parts, after, id).positions, quarter(shape(parts, layers, id).positions, centre, [3, 0, -2]));
  assert.equal(after.œil, undefined);
  assert.equal(after.oreille, undefined);

  const grown = changeOne(parts, after, 'tête', { scale: [2, 2, 2] }, false);
  assert.deepEqual(grown.plume.scale!.map((v) => Math.round(v * 100) / 100), [2, 2, 2]);
  const back = reset(parts, grown, ['tête'], false);
  near(shape(parts, back, 'plume').positions, before.positions);
  assert.deepEqual([back.tête, back.chapeau], [undefined, { parent: 'tête' }]);
  // The colour of a shape is its own.
  assert.equal(changeOne(parts, layers, 'tête', { color: '#112233' }, false).chapeau.color, undefined);
});

test('chosen shapes turn as one block around the given centre', () => {
  const parts = sample();
  const layers: Layers = { oreille: { turn: [0, 30, 0], scale: [1, 2, 1] }, plume: { parent: 'chapeau' } };
  const all = ['chapeau', 'oreille', 'plume'];
  const turned = moveTogether(parts, layers, ['chapeau', 'oreille'], [4, 90, 0], { turn: [0, 0, 90], move: [1, 2, 3] }, false);
  for (const id of all) near(shape(parts, turned, id).positions, quarter(shape(parts, layers, id).positions, [4, 90], [1, 2, 3]));
  // A plain move leaves the turns as they were written.
  assert.deepEqual(moveTogether(parts, layers, all, [0, 0, 0], { move: [1, 0, 0] }, false).oreille, { move: [1, 0, 0], turn: [0, 30, 0], scale: [1, 2, 1] });
  // Alone, a drawing moves in the scene too, whatever its shape did.
  const eye = changeOne(parts, {}, 'tête', { turn: [0, 0, 90], scale: [2, 2, 2] }, false);
  const moved = moveTogether(parts, eye, ['œil', 'plume'], [0, 0, 0], { move: [5, 0, 0] }, false);
  near(centreOf(shape(parts, moved, 'œil')), centreOf(shape(parts, eye, 'œil')).map((v, k) => v + (k ? 0 : 5)));
});

test('with symmetry, the other side follows, along with what is under it', () => {
  const parts = sample();
  const layers: Layers = { plume: { parent: 'oreille (miroir)' } };
  const flipped = (p: Part) => p.positions.map((v, i) => (i % 3 ? v : -v));
  const by = { turn: [0, 0, 90] as Vec3, move: [2, 1, 0] as Vec3 };
  for (const next of [changeOne(parts, layers, 'oreille', by, true), moveTogether(parts, layers, ['oreille'], centreOf(parts[3]), by, true)]) {
    near(shape(parts, next, 'oreille (miroir)').positions, flipped(shape(parts, next, 'oreille')));
    // The feather turns the other way, around the other ear.
    const [x, y] = centreOf(parts[4]);
    const start = parts[2].positions;
    near(shape(parts, next, 'plume').positions, start.map((_, i) => (i % 3 === 0 ? x + (start[i + 1] - y) - 2 : i % 3 === 1 ? y - (start[i - 1] - x) + 1 : start[i])));
  }
  // Both sides chosen: they turn as one, and nothing is mirrored.
  const both = moveTogether(parts, {}, ['oreille', 'oreille (miroir)'], [0, 85, 0], { turn: [0, 0, 90] }, true);
  near(centreOf(shape(parts, both, 'oreille')), [0, 97, 0]);
  near(centreOf(shape(parts, both, 'oreille (miroir)')), [0, 73, 0]);
});

test('a quarter turn keeps the other turns', () => {
  for (const turn of [[30, 90, 0], [-50, -90, 0], [30, 90, 20], [10, -90, 40]] as Vec3[]) {
    const [a, b] = [quatOf(turn), quatOf(turnOf(quatOf(turn)))];
    assert.ok(Math.abs(Math.abs(a.reduce((sum, v, i) => sum + v * b[i], 0)) - 1) < 1e-9, String(turn));
  }
});

test('groups are saved, in a format that older versions refuse', () => {
  const layers = change({}, ['a'], () => ({ parent: 'b' }));
  const text = serialize({ ...EMPTY, layers });
  assert.equal(JSON.parse(text).version, 5);
  assert.deepEqual(parse(text).layers, layers);
  assert.deepEqual(parse(text.replace('"parent":"b"', '"parent":4')).layers, {});
});

test('a script puts shapes under others, and the user has the last word', () => {
  const { api, finish } = createShapes();
  api.ellipsoid({ name: 'mèche', color, center: [6, 95, 0], radius: [1, 4, 2], mirror: true, parent: 'cheveux' });
  api.ellipsoid({ name: 'cheveux', color, center: [0, 95, 0], radius: [8, 3, 6], parent: 'tête' });
  api.ellipsoid({ name: 'tête', color, center: [0, 80, 0], radius: [10, 12, 8] });
  const parts = finish();
  assert.deepEqual([...parentsOf(parts, {})], [['mèche', 'cheveux'], ['mèche (miroir)', 'cheveux'], ['cheveux', 'tête']]);
  assert.equal(moveTogether(parts, {}, ['tête'], [0, 80, 0], { move: [0, 2, 0] }, false)['mèche'].move?.[1], 2);
  // Taken out, it stays out, even once saved. Back at the place the script gives it, nothing is left to say.
  const out = nest(parts, {}, ['mèche'], null, false);
  assert.deepEqual(out, { mèche: { parent: '' } });
  assert.equal(parentsOf(parts, parse(serialize({ ...EMPTY, layers: out })).layers).has('mèche'), false);
  assert.deepEqual(nest(parts, out, ['mèche'], 'cheveux', false), {});
  assert.equal(parentsOf(parts, nest(parts, {}, ['mèche'], 'tête', false)).get('mèche'), 'tête');
  // What the user chose is gone: the script decides again.
  assert.equal(parentsOf(parts, { mèche: { parent: 'parti' } }).get('mèche'), 'cheveux');
});

test('a script hears about a shape that cannot be put there', () => {
  const lone = createShapes();
  lone.api.ellipsoid({ name: 'poche', color, center: [0, 40, 8], radius: [4, 3, 1], parent: 'pull' });
  assert.throws(() => lone.finish(), /poche : aucune forme "pull"/);
  const loop = createShapes();
  loop.api.ellipsoid({ name: 'a', color, center: [0, 40, 8], radius: [4, 3, 1], parent: 'b' });
  loop.api.ellipsoid({ name: 'b', color, center: [0, 50, 8], radius: [4, 3, 1], parent: 'a' });
  assert.throws(() => loop.finish(), /rangée dans elle-même/);
});