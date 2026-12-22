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
