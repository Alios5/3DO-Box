import assert from 'node:assert/strict';
import { test } from 'node:test';
import { colorAt } from '../src/cut.ts';
import { boundsOf } from '../src/mesh.ts';
import { createShapes } from '../src/shapes.ts';
import { countOpenEdges } from '../src/cut.ts';

const color = '#884d32';
const towards: [number, number, number] = [1, 0, 0];

test('melts volumes into one closed skin', () => {
  const { api, parts } = createShapes();
  api.body({ name: 'corps', color, volumes: [{ center: [0, 50, 0], radius: [8, 12, 6] }, { points: [[0, 56, 0, 3], [12, 56, 0, 2]], mirror: true }] });
  const [corps] = parts;
  assert.equal(parts.length, 1);
  assert.equal(countOpenEdges(corps), 0);
  const [low, high] = boundsOf(corps);
  assert.ok(Math.abs(high[0] - 14) < 0.1 && Math.abs(low[0] + 14) < 0.1, `${low[0]} ${high[0]}`);
  assert.ok(Math.abs(low[1] - 38) < 0.1 && Math.abs(high[2] - 6) < 0.3);
  // Every normal leaves the surface.
  let volume = 0;
  const { positions: p, indices: t } = corps;
  for (let i = 0; i < t.length; i += 3) {
    const [a, b, c] = [t[i] * 3, t[i + 1] * 3, t[i + 2] * 3];
    volume += (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) + p[a + 1] * (p[b + 2] * p[c] - p[b] * p[c + 2]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) / 6;
  }
  assert.ok(volume > (4 / 3) * Math.PI * 8 * 12 * 6, `${volume}`);
});

test('carries on a limb with its outline and its colour', () => {
  const { api, parts } = createShapes();
  api.tube({ name: 'bras', color: '#a06040', points: [[10, 50, 0, 2.5], [30, 50, 0, 2.5]] });
  api.body({ name: 'corps', color, smooth: 2, volumes: [{ center: [0, 50, 0], radius: [6, 10, 5] }], join: [{ on: 'bras', at: [14, 0, 0], towards, reach: 9 }] });
  const corps = parts[1];
  let met = 0;
  for (let i = 0; i < corps.positions.length / 3; i++) {
    const [x, y, z] = corps.positions.subarray(i * 3, i * 3 + 3);
    if (Math.abs(x - 14) > 1e-3) continue;
    const r = Math.hypot(y - 50, z);
    if (r < 2) continue;
    met++;
    assert.ok(Math.abs(r - 2.5) < 0.03, `rayon ${r}`);
    colorAt(corps, i).forEach((v, k) => assert.ok(Math.abs(v * 255 - [0xa0, 0x60, 0x40][k]) < 3, `couleur ${v * 255}`));
  }
  assert.ok(met > 12, `${met} points sur la coupe`);
});

test('explains what is wrong', () => {
  const { api } = createShapes();
  const ball = { center: [0, 50, 0] as [number, number, number], radius: [6, 10, 5] as [number, number, number] };
  api.tube({ name: 'bras', color, points: [[10, 50, 0, 2.5], [30, 50, 0, 2.5]] });
  assert.throws(() => api.body({ name: 'a', color, volumes: [] }), /"volumes" est une liste/);
  assert.throws(() => api.body({ name: 'b', color, volumes: [ball], join: [{ on: 'jambe', at: [14, 0, 0], towards }] }), /aucune forme "jambe"/);
  assert.throws(() => api.body({ name: 'c', color, volumes: [ball], join: [{ on: 'bras', at: [60, 0, 0], towards }] }), /n’est pas coupé en un seul contour/);
  assert.throws(() => api.body({ name: 'd', color, volumes: [{ center: [0, 50, 0], radius: [90, 90, 90] }], detail: 0.2 }), /trop de détails/);
});
