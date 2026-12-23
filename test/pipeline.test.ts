import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compare } from '../src/compare.ts';
import { createShapes, type Part } from '../src/shapes.ts';
import { extractMask, measure, silhouette } from '../src/silhouette.ts';

/** Draws `inside(x, y)` in dark on a plain, slightly noisy white background. */
function picture(w: number, h: number, inside: (x: number, y: number) => boolean) {
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const v = inside(i % w, Math.floor(i / w)) ? 60 : 250 - (i % 5);
    rgba.set([v, v, v, 255], i * 4);
  }
  return silhouette(extractMask(rgba, w, h), w, h);
}

function volume({ positions: p, indices }: Part) {
  let v = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => p.subarray(indices[t + k] * 3, indices[t + k] * 3 + 3));
    v += a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  }
  return v / 6;
}

test('finds the character, ignores specks, and measures it in units', () => {
  // Two 20 px legs under a 60 px wide body, 200 px tall, plus one stray pixel at the top.
  const s = picture(200, 260, (x, y) => {
    if (x === 5 && y === 5) return true;
    if (y < 30 || y >= 230) return false;
    return y < 130 ? x >= 70 && x < 130 : (x >= 70 && x < 90) || (x >= 110 && x < 130);
  });
  assert.deepEqual([s.top, s.bottom, s.axis, s.scale, s.cropped], [30, 230, 100, 2, false]);
  assert.deepEqual(measure(s, { y0: 75, rows: 1, y1: 75 })[0].spans, [[-15, 15]]);
  assert.deepEqual(measure(s, { y0: 25, rows: 1, y1: 25 })[0].spans, [[-15, -5], [5, 15]]);
  assert.deepEqual(measure(s, { y0: 25, rows: 1, y1: 25, x0: 0 })[0].spans, [[5, 15]]);
});

test('keeps white clothes on a white background, without the shadow on the ground', () => {
  const [w, h] = [400, 400];
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // A shadow that fades out around the feet, and a shirt eight levels darker than the background.
      let v = 238 - 45 * Math.max(0, 1 - Math.hypot((x - 200) / 160, (y - 340) / 50));
      if (x >= 150 && x < 250 && y >= 60 && y < 340) v = y < 120 || y >= 300 ? 60 : 224;
      rgba.set([v, v, v, 255], (y * w + x) * 4);
    }
  }
  const s = silhouette(extractMask(rgba, w, h), w, h);
  assert.deepEqual([s.top, s.bottom], [60, 340]);
  for (const { y, spans } of measure(s, { y0: 5, y1: 95, rows: 19 })) {
    assert.equal(spans.length, 1, `y = ${y}`);
    assert.ok(Math.abs(spans[0][0] + 17.9) < 1 && Math.abs(spans[0][1] - 17.9) < 1, `y = ${y} : ${spans[0]}`);
  }
});

test('reads transparent images and reports cropped or empty ones', () => {
  const rgba = new Uint8ClampedArray(20 * 20 * 4);
  assert.throws(() => silhouette(extractMask(rgba, 20, 20), 20, 20), /Aucun personnage/);
  for (let y = 5; y < 20; y++) for (let x = 8; x < 12; x++) rgba[(y * 20 + x) * 4 + 3] = 255;
  const s = silhouette(extractMask(rgba, 20, 20), 20, 20);
  assert.equal(s.top, 5);
  assert.equal(s.cropped, true);
});

test('every shape faces outwards, mirrored copies included', () => {
  const { api, parts } = createShapes();
  const color = '#ffffff';
  api.loft({ name: 'loft', color, mirror: true, slices: [{ y: 0, x: 5, rx: 2, rz: 1 }, { y: 10, x: 5, rx: 2, rz: 1 }] });
  api.ellipsoid({ name: 'ball', color, center: [3, 3, 3], radius: [1, 2, 3] });
  api.tube({ name: 'down', color, points: [[0, 10, 0, 1], [0, 5, 0, 1], [0, 0, 0, 1]] });
  api.tube({ name: 'bent', color, mirror: true, points: [[1, 10, 0, 1], [6, 8, 0, 1], [8, 2, 3, 1]] });
  assert.equal(parts.length, 6);
  for (const part of parts) assert.ok(volume(part) > 0, part.name);
  assert.ok(Math.abs(volume(parts[2]) - (4 / 3) * Math.PI * 6) < 1.5);
  // Normals agree with the outside of the ball.
  const ball = parts[2];
  for (let i = 0; i < ball.positions.length; i += 3) {
    const out = [0, 1, 2].reduce((sum, k) => sum + (ball.positions[i + k] - 3) * ball.normals[i + k], 0);
    assert.ok(out >= 0);
  }
});

/** Number of edges that don't have a neighbour travelling the other way: 0 for a closed surface. */
function openEdges({ positions: p, indices }: Part) {
  const id = (v: number) => [0, 1, 2].map((k) => Math.round(p[v * 3 + k] * 1e3) + 0).join();
  const edges = new Map<string, number>();
  for (let t = 0; t < indices.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const [a, b] = [id(indices[t + k]), id(indices[t + ((k + 1) % 3)])];
      if (a === b) continue;
      const [key, way] = a < b ? [`${a}|${b}`, 1] : [`${b}|${a}`, -1];
      edges.set(key, (edges.get(key) ?? 0) + way);
    }
  }
  return [...edges.values()].filter(Boolean).length;
}

test('hair and clothes are closed surfaces that face outwards', () => {
  const { api, parts } = createShapes();
  const color = '#ffffff';
  const slices = [{ y: 0, rx: 20, rz: 15, fold: 2 }, { y: 30, rx: 10, rz: 8 }];
  api.loft({ name: 'loft', color, slices: [{ y: 0, rx: 5, rz: 3 }, { y: 10, rx: 4, rz: 3 }] });
  api.strand({ name: 'strand', color, mirror: true, points: [[0, 100, 0, 3], [15, 90, 5, 4], [18, 60, 6, 0]] });
  api.cloth({ name: 'skirt', color, folds: 10, slices });
  api.cloth({ name: 'coat', color, open: 60, slices });
  api.cloth({ name: 'sleeve', color, mirror: true, points: [[10, 60, 0, 4], [25, 40, 0, 6]] });
  assert.equal(parts.length, 7);
  for (const part of parts) {
    assert.ok(volume(part) > 0, part.name);
    assert.equal(openEdges(part), 0, part.name);
    for (let i = 0; i < part.normals.length; i += 3) {
      assert.ok(Math.abs(Math.hypot(...part.normals.subarray(i, i + 3)) - 1) < 1e-3, part.name);
    }
  }
});

test('cloth has the thickness asked for and leaves its front open', () => {
  const { api, parts } = createShapes();
  const slices = [{ y: 0, rx: 10, rz: 10 }, { y: 20, rx: 10, rz: 10 }];
  api.cloth({ name: 'tube', color: '#ffffff', slices, thickness: 1, segments: 128 });
  assert.ok(Math.abs(volume(parts[0]) - Math.PI * (10 ** 2 - 9 ** 2) * 20) < 5);
  api.cloth({ name: 'cape', color: '#ffffff', slices, open: 90 });
  const p = parts[1].positions;
  for (let i = 0; i < p.length; i += 3) assert.ok(Math.abs(Math.atan2(p[i], p[i + 2])) > Math.PI / 4 - 0.02);
});

test('layers lie on the front of the shape, one above the other, on both sides', () => {
  const { api, parts } = createShapes();
  const color = '#ffffff';
  api.ellipsoid({ name: 'head', color, center: [0, 80, 0], radius: [20, 20, 20], segments: 128 });
  api.layer({ name: 'white', color, on: 'head', center: [8, 80], radius: [4, 5], mirror: true });
  api.layer({ name: 'mouth', color, on: 'head', line: [[-4, 70, 0], [0, 68, 0.6], [4, 70, 0]] });
  api.layer({ name: 'moon', color, on: 'head', points: [[-5, 90], [0, 85], [5, 90], [0, 87]] });
  const layers = parts.filter((p) => p.flat);
  assert.deepEqual(layers.map((p) => p.name), ['white', 'white (miroir)', 'mouth', 'moon']);
  const lift = (part: Part) => {
    const gaps: number[] = [];
    for (let i = 0; i < part.positions.length; i += 3) {
      const [x, y, z] = part.positions.subarray(i, i + 3);
      gaps.push(z - Math.sqrt(400 - x * x - (y - 80) ** 2));
    }
    return gaps;
  };
  const [white, copy, mouth] = layers.map((p) => lift(p));
  for (const gap of [...white, ...copy]) assert.ok(gap > 0.1 && gap < 0.2);
  for (const gap of mouth) assert.ok(gap > 0.14 && gap < 0.24);
  assert.ok(layers[1].positions.every((v, i) => i % 3 !== 0 || v < 0));
  // Each one covers its whole outline: an ellipse, then a chevron.
  const area = ({ positions: p, indices }: Part) => {
    let sum = 0;
    for (let t = 0; t < indices.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => p.subarray(indices[t + k] * 3, indices[t + k] * 3 + 2));
      const one = ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
      assert.ok(one > -1e-6);
      sum += one;
    }
    return sum;
  };
  assert.ok(Math.abs(area(layers[0]) - Math.PI * 20) < 0.5);
  assert.ok(Math.abs(area(layers[3]) - 10) < 1e-3);
});

test('explains mistakes in hair, clothes and layers', () => {
  const { api } = createShapes();
  const color = '#ffffff';
  const slices = [{ y: 0, rx: 5, rz: 5 }, { y: 10, rx: 5, rz: 5 }];
  api.ellipsoid({ name: 'head', color, center: [0, 80, 0], radius: [20, 20, 20] });
  assert.throws(() => api.layer({ name: 'a', color, on: 'tete', center: [0, 80], radius: [1, 1] }), /aucune forme "tete"/);
  assert.throws(() => api.layer({ name: 'a', color, on: 'head', center: [18, 80], radius: [5, 1] }), /dépasse de "head"/);
  assert.throws(() => api.layer({ name: 'a', color, on: 'head' }), /donne "points"/);
  assert.throws(() => api.cloth({ name: 'a', color, slices, thickness: 5 }), /dépasser l’épaisseur/);
  assert.throws(() => api.cloth({ name: 'a', color }), /"slices" ou "points"/);
  assert.throws(() => api.strand({ name: 'a', color, points: [[0, 0, 0, NaN], [0, 1, 0, 1]] }), /nombre/);
});

test('explains mistakes in a script', () => {
  const { api } = createShapes();
  const slices = [{ y: 0, rx: 1, rz: 1 }, { y: 1, rx: 1, rz: 1 }];
  assert.throws(() => api.loft({ name: 'a', color: 'red', slices }), /#rrggbb/);
  assert.throws(() => api.loft({ name: 'a', color: '#ff0000', slices: slices.slice(1) }), /au moins 2/);
  assert.throws(() => api.loft({ name: 'a', color: '#ff0000', slices: [{ y: 0, rx: NaN, rz: 1 }, slices[1]] }), /nombre/);
  assert.throws(() => api.tube({ name: 'a', color: '#ff0000', points: [[0, 0, 0, 1], [0, 0, 0, 1]] }), /confondus/);
});

test('a body built from the measurements matches the images', () => {
  const profile = (y: number, max: number) => max * (0.55 + 0.45 * Math.sin(y / 40));
  const front = picture(400, 500, (x, y) => y >= 50 && y < 450 && Math.abs(x - 200) < profile(y, 90));
  const side = picture(400, 500, (x, y) => y >= 50 && y < 450 && Math.abs(x - 200) < profile(y, 50));
  const depth = measure(side, { rows: 41 });
  const { api, parts } = createShapes();
  api.loft({
    name: 'corps',
    color: '#cccccc',
    slices: measure(front, { rows: 41 }).map(({ y, spans: [[l, r]] }, i) => {
      const [back, face] = depth[i].spans[0];
      return { y, x: (l + r) / 2, z: (back + face) / 2, rx: (r - l) / 2, rz: (face - back) / 2 };
    }),
  });
  assert.ok(compare(parts, 'front', front).score > 0.98);
  assert.ok(compare(parts, 'side', side).score > 0.98);
  assert.ok(compare(parts, 'back', front).score > 0.98);
  assert.deepEqual(compare(parts, 'front', front).worst, []);
});

test('compare places left, right, front and back on the correct side', () => {
  const { api, parts } = createShapes();
  api.loft({ name: 'corps', color: '#cccccc', slices: [{ y: 0, rx: 5, rz: 5 }, { y: 100, rx: 5, rz: 5 }] });
  api.ellipsoid({ name: 'main gauche', color: '#cccccc', center: [20, 50, 0], radius: [5, 5, 5] });
  api.ellipsoid({ name: 'nez', color: '#cccccc', center: [0, 80, 10], radius: [2, 2, 2] });
  const frame = picture(300, 300, (x, y) => y >= 50 && y < 250 && Math.abs(x - 150) < 10);
  const rowOf = (view: 'front' | 'side' | 'back', y: number) =>
    measure({ ...frame, mask: compare(parts, view, frame).model }, { y0: y, y1: y, rows: 1 })[0].spans.at(-1)!;
  assert.ok(rowOf('front', 50)[1] > 24);
  assert.ok(rowOf('back', 50)[1] < 6);
  assert.ok(rowOf('side', 80)[1] > 11);
});
