import assert from 'node:assert/strict';
import { test } from 'node:test';
import { brightest, clip, closeHoles, colorAt, countOpenEdges, pick, piecesOf, refine, soften, suiting, thicken, type Ball } from '../src/cut.ts';
import { boundsOf, type Vec3 } from '../src/mesh.ts';
import { createShapes, type Part } from '../src/shapes.ts';

const color = '#ffffff';
const near = (a: number, b: number, gap: number) => assert.ok(Math.abs(a - b) < gap, `${a} ≠ ${b}`);

function volume({ positions: p, indices }: Pick<Part, 'positions' | 'indices'>) {
  let v = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => p.subarray(indices[t + k] * 3, indices[t + k] * 3 + 3));
    v += a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  }
  return v / 6;
}

/** A ball and an arm in a single shape, as in the file of a generator: red on the left, blue on the right. */
function sample(): Part {
  const { api, parts } = createShapes();
  api.ellipsoid({ name: 'ball', color, center: [0, 50, 0], radius: [10, 10, 10], segments: 64 });
  api.tube({ name: 'arm', color, points: [[20, 50, 0, 3], [30, 52, 0, 2], [40, 50, 0, 3]] });
  const count = parts[0].positions.length;
  const positions = new Float32Array([...parts[0].positions, ...parts[1].positions]);
  return {
    id: 'Modèle importé', name: 'Modèle importé', color, positions, normals: new Float32Array([...parts[0].normals, ...parts[1].normals]),
    indices: new Uint32Array([...parts[0].indices, ...parts[1].indices.map((v) => v + count / 3)]),
    surface: {
      tint: color, alpha: 1, mode: 'opaque', cutoff: 0.5, doubleSided: false,
      pixels: { width: 2, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]) },
      uvs: new Float32Array(positions.length / 3 * 2).map((_, i) => (i % 2 ? 0.5 : positions[(i / 2) * 3] < 0 ? 0.25 : 0.75)),
    },
  };
}

test('finds the separate pieces of a model', () => {
  const model = sample();
  const pieces = piecesOf([model, model]);
  assert.deepEqual(pieces.map((p) => p.part), [0, 0, 1, 1]);
  assert.equal(pieces[0].triangles.length + pieces[1].triangles.length, model.indices.length / 3);
  assert.ok(pieces[0].triangles.length > pieces[1].triangles.length);
});

test('a cut leaves two closed halves that fill the same space', () => {
  const [arm] = createShapesFrom((api) => api.take({ name: 'bras', pieces: [2] }));
  const planes: [Vec3, Vec3][] = [[[30, 50, 0], [1, 0, 0]], [[27, 50, 0.3], [1, 0.4, -0.2]], [[0, 50, 0], [0, 1, 0]]];
  for (const [at, towards] of planes) {
    const halves = [towards, towards.map((v) => -v) as Vec3].map((way) => closeHoles(clip(arm, { at, towards: way })));
    for (const half of halves) {
      assert.equal(countOpenEdges(half), 0);
      assert.ok(volume(half) > 1);
    }
    near(volume(halves[0]) + volume(halves[1]), volume(arm), 1e-2);
  }
  // The cut is where it was asked for, and its lid is flat.
  const hand = closeHoles(clip(arm, { at: [30, 50, 0], towards: [1, 0, 0] }));
  near(boundsOf(hand)[0][0], 30, 1e-3);
});

test('a script takes the model apart, and what it leaves still shows', () => {
  const parts = createShapesFrom((api) => {
    api.take({ name: 'main', pieces: [2], keep: { at: [30, 0, 0], towards: [1, 0, 0] } });
    api.ellipsoid({ name: 'chapeau', color, center: [0, 62, 0], radius: [5, 2, 5] });
  });
  assert.deepEqual(parts.map((p) => p.id), ['main', 'chapeau', 'Reste du modèle']);
  assert.deepEqual(parts.map((p) => p.from), [0, undefined, 0]);
  assert.equal(parts[0].color, '#0000ff');
  assert.equal(parts[0].surface!.uvs!.length / 2, parts[0].positions.length / 3);
  // A model that the script leaves alone stays out of it.
  assert.equal(createShapesFrom((api) => api.ellipsoid({ name: 'chapeau', color, center: [0, 62, 0], radius: [5, 2, 5] })).length, 1);
});

test('separates by colour and closes with the colour around the hole', () => {
  const [red, blue] = createShapesFrom((api) => {
    api.take({ name: 'rouge', pieces: [1], where: (t) => t.r > t.b });
    api.take({ name: 'bleu', pieces: [1], where: (t) => t.r <= t.b });
  });
  assert.ok(boundsOf(red)[1][0] < 1 && boundsOf(blue)[0][0] > -1);
  for (const half of [red, blue]) assert.equal(countOpenEdges(half), 0);
  assert.equal(createShapesFrom((api) => api.take({ name: 'vert', pieces: [1], color: '#00ff00' }))[0].surface, undefined);
});

test('a garment gets a thickness and keeps its openings', () => {
  const ball = createShapesFrom((api) => api.take({ name: 'boule', pieces: [1] }))[0];
  const shell = thicken(clip(ball, { at: [0, 45, 0], towards: [0, 1, 0] }), 1);
  assert.equal(countOpenEdges(shell), 0);
  const cap = (r: number, h: number) => (Math.PI * h * h * (3 * r - h)) / 3;
  near(volume(shell), cap(10, 15) - cap(9, 14), 25);
  const open = pick(ball, suiting(ball, Array(ball.indices.length / 3).keys(), (t) => t.y < 55));
  assert.ok(countOpenEdges(open) > 0);
});

/** A pawn: a ball on a wide foot, in a single surface with a crease between them. */
function pawn(): Part {
  const { api, parts } = createShapes();
  api.loft({ name: 'pion', color, segments: 48, slices: [{ y: 0, rx: 10, rz: 10 }, { y: 10, rx: 10, rz: 10 }, { y: 11, rx: 3, rz: 3 }, { y: 14, rx: 8, rz: 8 }, { y: 20, rx: 8, rz: 8 }] });
  return { ...parts[0], id: 'Modèle importé', name: 'Modèle importé' };
}

test('parts a single surface along its folds', () => {
  const model = pawn();
  assert.equal(piecesOf([model]).length, 1);
  const pieces = piecesOf([model], 25);
  assert.equal(pieces.reduce((n, p) => n + p.triangles.length, 0), model.indices.length / 3);
  const ranges = pieces.filter((p) => p.triangles.length > 90).map((p) => boundsOf(pick(model, p.triangles)).map((b) => b[1]));
  assert.ok(ranges.some(([low, high]) => low < 0.5 && high < 12), 'le pied seul');
  assert.ok(ranges.some(([low, high]) => low > 10 && high > 19), 'la tête seule');
});

test('cuts along any line, and both sides fill the same space', () => {
  const [ball] = createShapesFrom((api) => api.take({ name: 'boule', pieces: [1] }));
  const eye = (x: number, y: number, z: number) => (z < 0 ? -4 : 4 - Math.hypot(x, y - 50));
  const sides = [eye, (x: number, y: number, z: number) => -eye(x, y, z)].map((f) => clip(refine(ball, f, 0.3), f));
  // The edge of the cut is a true circle.
  const [inside] = sides;
  let widest = 0;
  for (let i = 0; i < inside.positions.length; i += 3) widest = Math.max(widest, Math.hypot(inside.positions[i], inside.positions[i + 1] - 50));
  near(widest, 4, 0.02);
  const closed = sides.map((s) => closeHoles(s, [0, 50, 0]));
  for (const s of closed) assert.equal(countOpenEdges(s), 0);
  near(volume(closed[0]) + volume(closed[1]), volume(ball), 0.5);
});

test('takes the rest, lays a shape over another and closes only some holes', () => {
  const scene = () => createShapes([pawn()]);
  const { api, finish } = scene();
  api.take({ name: 'pied', pieces: [1], where: (t) => t.y < 5 });
  api.take({ name: 'haut', pieces: [1], rest: true, where: (t) => t.y > 11 });
  api.take({ name: 'milieu', pieces: [1], rest: true, where: (t) => t.y <= 11 });
  const parts = finish();
  assert.deepEqual(parts.map((p) => p.name), ['pied', 'haut', 'milieu']);
  const flat = (p: Part) => { let n = 0; for (let t = 0; t < p.indices.length; t++) n = Math.max(n, p.positions[p.indices[t] * 3 + 1]); return n; };
  assert.ok(flat(parts[0]) < 12);

  const band = { pieces: [1], keep: [{ at: [0, 2, 0], towards: [0, 1, 0] }, { at: [0, 8, 0], towards: [0, -1, 0] }] as { at: Vec3; towards: Vec3 }[] };
  const made = scene();
  made.api.take({ ...band, name: 'posé', lift: 0.5, close: false });
  made.api.take({ ...band, name: 'tube', thickness: 0.5, close: (_x, y) => y > 5 });
  made.api.take({ ...band, name: 'plein', close: [0, 5, 0] });
  const [laid, tube, full] = made.finish();
  near(boundsOf(laid)[1][0], 10.5, 0.05);
  assert.ok(countOpenEdges(laid) > 0);
  for (const p of [tube, full]) assert.equal(countOpenEdges(p), 0);
  // Two cones towards the middle are missing from the cylinder.
  near(volume(full), (Math.PI * 100 * 6 * 2) / 3, 25);
});

test('takes a drawing off the skin', () => {
  // A ball with a black mark painted in front, on skin that is darker on the left.
  const model = sample();
  const size = 64;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const mark = Math.hypot(x - 32, y - 32) < 6;
    data.set(mark ? [0, 0, 0] : [100 + x * 2, 80, 60], (y * size + x) * 4);
  }
  const uvs = new Float32Array(model.positions.length / 3 * 2).map((_, i) => (i % 2 ? (model.positions[(i >> 1) * 3 + 1] - 40) / 20 : (model.positions[(i >> 1) * 3] + 10) / 20) * 0.98 + 0.01);
  const painting = { ...model.surface!, uvs, pixels: { width: size, height: size, data } };
  const { api, finish } = createShapes([{ ...model, surface: painting }]);
  const marks = (x: number, y: number) => 2.6 - Math.hypot(x, y - 50);
  api.take({ name: 'peau', pieces: [1], detail: 0.8, heal: marks, keys: { rire: (x, y, z) => [x, y + 1, z] } });
  const [skin] = finish();
  assert.equal(skin.surface!.bare, true);
  // The ball keeps its form where the drawing was.
  for (let i = 0; i < skin.positions.length; i += 3) near(Math.hypot(skin.positions[i], skin.positions[i + 1] - (skin.keys ? 50 : 0), skin.positions[i + 2]), 10, 0.06);
  assert.equal(skin.surface!.colors!.length / 4, skin.positions.length / 3);
  assert.equal(countOpenEdges(skin), 0);
  let seen = 0;
  for (let i = 0; i < skin.positions.length / 3; i++) {
    const [x, y] = [skin.positions[i * 3], skin.positions[i * 3 + 1]];
    const [r, g] = colorAt(skin, i);
    if (Math.hypot(x, y - 50) < 9) near(g, 80 / 255, 0.03);
    if (marks(x, y) > 0) {
      seen++;
      near(r, (100 + (x + 10) * 6.3) / 255, 0.04);
    }
  }
  assert.ok(seen > 20);
  // An eyelid drawn on it has its colours, seen where it covers the most.
  api.layer({ name: 'paupière', on: 'peau', color, skin: true, edges: [[[-2, 52], [2, 52]], [[-2, 52], [2, 52]]], keys: { fermé: { edges: [[[-2, 52], [2, 52]], [[-2, 48], [2, 48]]] } } });
  const lid = finish()[1];
  assert.equal(lid.shaded, true);
  const shut = lid.keys!['fermé'].positions;
  for (let i = 0; i < shut.length / 3; i++) near(colorAt(lid, i)[0], (100 + (shut[i * 3] + 10) * 6.3) / 255, 0.04);
  // What a drawing replaces can leave the scene.
  const less = createShapes([model]);
  less.api.take({ name: 'peau', pieces: [1] });
  less.api.drop({ pieces: [2] });
  assert.deepEqual(less.finish().map((p) => p.name), ['peau']);
  assert.throws(() => less.api.drop({ pieces: [9] }), /de 1 à 2/);
  // A hollow behind an eye is filled, even under a chosen colour.
  const hollow = { ...model, positions: model.positions.slice() };
  for (let i = 0; i < hollow.positions.length; i += 3) if (hollow.positions[i] < 15 && hollow.positions[i + 2] > 0 && marks(hollow.positions[i], hollow.positions[i + 1]) > 1.3) hollow.positions[i + 2] -= 1.5;
  const again = createShapes([hollow]);
  again.api.take({ name: 'peau', pieces: [1], color, detail: 0.8, heal: marks });
  const filled = again.finish()[0].positions;
  for (let i = 0; i < filled.length; i += 3) near(Math.hypot(filled[i], filled[i + 1] - 50, filled[i + 2]), 10, 0.08);
  // With repaint, the colours go and the hollow stays.
  const kept = createShapes([{ ...hollow, surface: painting }]);
  kept.api.take({ name: 'peau', pieces: [1], detail: 0.8, repaint: marks });
  const [painted] = kept.finish();
  let deepest = 10;
  for (let i = 0; i < painted.positions.length / 3; i++) {
    const [x, y, z] = painted.positions.subarray(i * 3, i * 3 + 3);
    if (x > 15 || marks(x, y) <= 0 || z < 0) continue;
    deepest = Math.min(deepest, Math.hypot(x, y - 50, z));
    near(colorAt(painted, i)[0], (100 + (x + 10) * 6.3) / 255, 0.04);
  }
  assert.ok(deepest < 8.7, `${deepest}`);
  // The image stays on the rest, with its own places on it.
  assert.ok(painted.surface!.pixels && !painted.surface!.bare);
  for (const option of ['heal', 'repaint']) assert.throws(() => api.take({ name: 'a', pieces: [1], [option]: () => 1 }), new RegExp(`"${option}".*un peu de peau`));
});

test('moves the edge between two colours', () => {
  // A ball painted white above a line that leans, and blue below: the line becomes level.
  const model = sample();
  const size = 64;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (y < 32 + (x - 32) * 0.3) data.set([20, 40, 90], (y * size + x) * 4);
  const uvs = new Float32Array(model.positions.length / 3 * 2).map((_, i) => (i % 2 ? (model.positions[(i >> 1) * 3 + 1] - 40) / 20 : (model.positions[(i >> 1) * 3] + 10) / 20) * 0.98 + 0.01);
  const { api, finish } = createShapes([{ ...model, surface: { ...model.surface!, uvs, pixels: { width: size, height: size, data } } }]);
  const near50 = (_: number, y: number) => 4.5 - Math.abs(y - 50);
  api.take({ name: 'balle', pieces: [1], detail: 0.6, repaint: near50, seam: (x, y) => y - 50 });
  api.take({ name: 'plan', pieces: [1], detail: 0.6, repaint: near50, seam: { at: [0, 50, 0], towards: [0, 1, 0] } });
  for (const ball of finish().slice(0, 2)) {
    assert.equal(countOpenEdges(ball), 0);
    let [above, below] = [0, 0];
    for (let t = 0; t < ball.indices.length; t += 3) {
      const v = [...ball.indices.subarray(t, t + 3)];
      const y = v.reduce((sum, i) => sum + ball.positions[i * 3 + 1], 0) / 3;
      const [r] = v.map((i) => colorAt(ball, i)[0]).toSorted((a, b) => a - b).slice(1);
      if (y > 50) { above++; near(r, 1, 0.03); } else { below++; near(r, 20 / 255, 0.03); }
    }
    assert.ok(above > 100 && below > 100);
  }
  assert.throws(() => api.take({ name: 'a', pieces: [1], seam: () => 1 }), /repaint/);
});

test('paints clean marks over a blurred image', () => {
  const model = sample();
  // Noise everywhere, but for one pale corner, as in the image of a real model.
  const data = new Uint8ClampedArray(64 * 64 * 4).map((_, i) => (i % 4 === 3 ? 255 : (i >> 2) % 64 > 40 && i >> 8 > 40 ? 220 : 120 + (i * 37) % 90));
  const uvs = new Float32Array(model.positions.length / 3 * 2).map((_, i) => ((i * 7) % 16) / 16 + 0.02);
  const { api, finish } = createShapes([{ ...model, surface: { ...model.surface!, uvs, pixels: { width: 64, height: 64, data } } }]);
  const ring = (_: number, y: number) => 2 - Math.abs(y - 50);
  api.take({ name: 'anneau', pieces: [1], color: '#2e2320', paint: { color: '#47794c', where: ring }, detail: 0.6 });
  const [ball] = finish();
  assert.equal(countOpenEdges(ball), 0);
  let marked = 0;
  for (let t = 0; t < ball.indices.length; t += 3) {
    const v = [...ball.indices.subarray(t, t + 3)];
    const y = v.reduce((sum, i) => sum + ball.positions[i * 3 + 1], 0) / 3;
    const mine = ring(0, y) > 0;
    if (mine) marked++;
    // Not a single triangle is between the two colours. colorAt is 0.02 off on the darkest ones.
    for (const i of v) colorAt(ball, i).slice(0, 3).forEach((c, k) => near(c, (mine ? [0x47, 0x79, 0x4c] : [0x2e, 0x23, 0x20])[k] / 255, 0.03));
  }
  assert.ok(marked > 100);
  assert.throws(() => api.take({ name: 'a', pieces: [1], paint: { color: 'vert', where: ring } }), /#rrggbb/);
});

test('ends a cut with a round end', () => {
  // Half a ball of radius 10, given back the half that it lost.
  const { api, finish } = createShapes([sample()]);
  api.take({ name: 'rond', pieces: [1], keep: { at: [0, 50, 0], towards: [0, 1, 0] }, close: (_x, y) => (y < 51 ? 10 : false) });
  api.take({ name: 'plat', pieces: [1], keep: { at: [0, 50, 0], towards: [0, 1, 0] }, close: () => true });
  const [round, flat] = finish();
  for (const p of [round, flat]) assert.equal(countOpenEdges(p), 0);
  near(boundsOf(round)[0][1], 40, 0.01);
  near(boundsOf(flat)[0][1], 50, 0.01);
  near(volume(round), volume(flat) * 2, 60);
  for (let i = 0; i < round.positions.length; i += 3) {
    const at = [round.positions[i], round.positions[i + 1] - 50, round.positions[i + 2]];
    near(Math.hypot(...at), 10, 0.15);
    assert.ok(at.reduce((sum, v, k) => sum + v * round.normals[i + k], 0) > 9.5);
  }
});

test('explains mistakes in what a script takes', () => {
  const { api } = createShapes([sample()]);
  assert.throws(() => createShapes().api.take({ name: 'a', pieces: [1] }), /modèle importé/);
  assert.throws(() => api.take({ name: 'a', pieces: [3] }), /il y en a 2/);
  assert.throws(() => api.take({ name: 'a', pieces: [] }), /liste de numéros/);
  assert.throws(() => api.take({ name: 'a', pieces: [1], keep: { at: [0, 0, 0], towards: [0, 0, 0] } }), /"keep"/);
  assert.throws(() => api.take({ name: 'a', pieces: [1], keep: { at: [0, 90, 0], towards: [0, 1, 0] } }), /reste rien/);
});

function createShapesFrom(script: (api: ReturnType<typeof createShapes>['api']) => void): Part[] {
  const { api, finish } = createShapes([sample()]);
  script(api);
  return finish();
}

test('a round end leaves from an edge that goes up and down', () => {
  const { api, parts } = createShapes();
  api.ellipsoid({ name: 'crâne', color, center: [0, 50, 0], radius: [10, 10, 10], segments: 48 });
  const edge = (x: number, _y: number, z: number) => 53 + 2 * Math.cos(2 * Math.atan2(x, z));
  const open = clip(refine(parts[0], (x, y, z) => edge(x, y, z) - y, 1), (x, y, z) => edge(x, y, z) - y);
  const closed = closeHoles(open, () => 7);
  assert.equal(countOpenEdges(closed), 0);
  near(boundsOf(closed)[1][1], 60, 0.4);
  // Like the ball it was cut from: no fold goes inside.
  near(volume(closed), volume(parts[0]), volume(parts[0]) * 0.04);
});

test('a skull goes on into a ball, from an edge that goes up and down', () => {
  const { api, parts } = createShapes();
  api.ellipsoid({ name: 'tête', color, center: [0, 50, 0], radius: [10, 10, 10], segments: 48 });
  // A slanted edge, from the top of the forehead to the nape, that waves.
  const edge = (x: number, y: number, z: number) => 50 + 0.7 * z + Math.cos(4 * Math.atan2(x, z)) - y;
  const open = clip(refine(parts[0], edge, 1), edge);
  const added = (ball: Ball) => {
    const closed = closeHoles(open, () => ball);
    assert.equal(countOpenEdges(closed), 0);
    const points = Array.from({ length: (closed.positions.length - open.positions.length) / 3 }, (_, i) => {
      const at = open.positions.length + i * 3;
      return { at: [...closed.positions.subarray(at, at + 3)], normal: [...closed.normals.subarray(at, at + 3)] };
    });
    return { closed, points };
  };
  // Given back the ball it was cut from, nothing shows.
  const same = added({ center: [0, 50, 0], radius: [10, 10, 10] });
  for (const { at: [x, y, z], normal } of same.points) {
    near(Math.hypot(x, y - 50, z), 10, 0.12);
    assert.ok((x * normal[0] + (y - 50) * normal[1] + z * normal[2]) / 10 > 0.98);
  }
  near(volume(same.closed), volume(parts[0]), volume(parts[0]) * 0.01);
  // A larger ball: the skin leaves the edge smoothly, then settles on it.
  const large = added({ center: [0, 51, -1], radius: [11, 11, 12] });
  const far = large.points.map(({ at: [x, y, z] }) => Math.hypot(x / 11, (y - 51) / 11, (z + 1) / 12));
  assert.ok(Math.max(...far) < 1.03);
  assert.ok(far.filter((v) => Math.abs(v - 1) < 0.001).length > far.length * 0.4);
  assert.ok(volume(large.closed) > volume(parts[0]));
  assert.throws(() => closeHoles(open, () => ({ center: [0, 0, 0], radius: [1, 0, 1] })), /boule/);
  // Without its image, the shades of the edge fade into one before the top: no star there.
  const count = open.positions.length / 3;
  const colors = Float32Array.from({ length: count * 4 }, (_, i) => (i % 4 === 3 ? 1 : 0.4 + 0.1 * Math.sin(open.positions[Math.floor(i / 4) * 3])));
  const uvs = Float32Array.from({ length: count * 2 }, (_, i) => (i % 97) / 97);
  const shaded = closeHoles({ ...open, surface: { tint: '#ffffff', alpha: 1, mode: 'opaque' as const, cutoff: 0.5, doubleSided: false, uvs, colors, bare: true } }, () => ({ center: [0, 50, 0], radius: [10, 10, 10] }));
  const top = same.points.at(-1)!.at;
  const tops = Array.from({ length: shaded.positions.length / 3 }, (_, i) => i).filter((i) => Math.hypot(...top.map((v, k) => shaded.positions[i * 3 + k] - v)) < 0.01);
  assert.ok(tops.length > 50);
  for (const i of tops) near(shaded.surface.colors[i * 4], shaded.surface.colors[tops[0] * 4], 1e-6);
});

test('a lid lower than its edge goes straight down, lit from above', () => {
  const { api, parts } = createShapes();
  api.ellipsoid({ name: 'épaules', color, center: [0, 50, 0], radius: [10, 10, 10], segments: 48 });
  const edge = (x: number, z: number) => 53 + Math.cos(2 * Math.atan2(x, z));
  const open = clip(refine(parts[0], (x, y, z) => edge(x, z) - y, 1), (x, y, z) => edge(x, z) - y);
  const closed = closeHoles(open, () => -3);
  assert.equal(countOpenEdges(closed), 0);
  let seen = 0;
  for (let i = open.positions.length; i < closed.positions.length; i += 3) {
    const [x, y, z] = closed.positions.subarray(i, i + 3);
    const wide = Math.hypot(x, z);
    if (wide > 9) continue;
    seen++;
    assert.ok(closed.normals[i + 1] > 0.5);
    near(y, 50 + ((edge(x, z) - 50) * wide) / Math.sqrt(100 - (edge(x, z) - 50) ** 2), 0.15);
  }
  assert.ok(seen > 100);
});

test('takes off the shading that a garment left on a limb', () => {
  const arm = sample();
  const bent = { ...arm, normals: arm.normals.map((v, i) => (arm.positions[i - (i % 3)] > 30 ? [0, 1, 0][i % 3] : v)) };
  const smooth = soften(bent, (x) => (x > 30 ? 1 : 0));
  for (let i = 0; i < arm.positions.length; i += 3) {
    const [x, y, z] = arm.positions.subarray(i, i + 3);
    if (x < 30) assert.deepEqual([...smooth.normals.subarray(i, i + 3)], [...arm.normals.subarray(i, i + 3)]);
    // Not at the very end, where the lid is flat.
    else if (x > 32 && x < 38 && Math.hypot(y - 51, z) > 1) assert.ok([0, 1, 2].reduce((sum, k) => sum + smooth.normals[i + k] * arm.normals[i + k], 0) > 0.8);
  }
});

test('what is painted again takes its colour from a flat place of the relief', () => {
  const [width, height] = [12, 6];
  const image = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let i = 0; i < width * height; i++) if (i % width >= 6) image.set([200, 200, 200], i * 4);
  const relief = new Uint8ClampedArray(width * height * 4).fill(128);
  for (let i = 0; i < width * height; i++) if (i % width < 6) relief[i * 4] = 170;
  assert.ok(brightest({ width, height, data: image }).u < 0.5);
  assert.ok(brightest({ width, height, data: image }, { width, height, data: relief }).u > 0.5);
  // No flat place at all: the palest one will do.
  assert.ok(brightest({ width, height, data: image }, { width, height, data: relief.map(() => 200) }).u < 0.5);
});
