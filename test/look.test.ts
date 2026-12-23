import assert from 'node:assert/strict';
import { test } from 'node:test';
import { change, mirrorOf } from '../src/adjust.ts';
import { chosenFor, NEUTRAL, originOf, PRESETS, styleOf, tidyLook, tidyMaterial } from '../src/look.ts';
import { EMPTY, parse, serialize } from '../src/saved.ts';
import { createShapes } from '../src/shapes.ts';

const versionOf = (saved: Parameters<typeof serialize>[0]) => JSON.parse(serialize(saved)).version;

test('an imported model keeps its own look, and a drawing stays a drawing', () => {
  assert.equal(styleOf({}, true), 'real');
  assert.equal(styleOf({}, false), 'toon');
  assert.equal(styleOf({ style: 'toon' }, true), 'toon');
  const part = { origin: { shine: 0.8, metal: 1 } };
  assert.deepEqual(originOf(part, 'real'), { ...NEUTRAL, shine: 0.8, metal: 1 });
  assert.equal(originOf(part, 'toon').shine, 0);
});

test('the layer wins over the script, which wins over the character', () => {
  const look = { material: { shine: 0.1, metal: 0.1, coat: 0.1 } };
  assert.deepEqual(chosenFor({ material: { shine: 0.2, metal: 0.2 } }, look, { shine: 0.3 }), { shine: 0.3, metal: 0.2, coat: 0.1 });
  assert.deepEqual(chosenFor({}, {}), {});
});

test('values out of their limits or unknown are put right', () => {
  assert.deepEqual(tidyMaterial({ shine: 4, metal: -1, relief: 1.23456, glow: '1', coat: NaN, other: 1 }), { shine: 1, metal: 0, relief: 1.235 });
  assert.equal(tidyMaterial({ shine: undefined }), undefined);
  assert.equal(tidyMaterial('mat'), undefined);
  assert.deepEqual(tidyLook({ style: 'autre', material: {}, light: { power: 1, angle: 400, shadows: false } }), { light: { angle: 180, shadows: false } });
  assert.deepEqual(tidyLook(null), {});
  for (const { material } of PRESETS) assert.deepEqual(tidyMaterial(material), material);
});

test('materials and light are saved, and older apps do not open what they would lose', () => {
  const look = { style: 'real' as const, material: { shine: 0.9 }, light: { angle: -60 } };
  const layers = change({}, ['a'], () => ({ material: { metal: 1 } }));
  const back = parse(serialize({ ...EMPTY, look, layers }));
  assert.deepEqual([back.look, back.layers], [look, layers]);
  assert.equal(versionOf({ ...EMPTY, look }), 3);
  assert.equal(versionOf({ ...EMPTY, layers }), 3);
  assert.equal(versionOf({ ...EMPTY, look: {} }), 1);
  assert.deepEqual(mirrorOf(layers.a), layers.a);
  assert.deepEqual(change(layers, ['a'], (old) => ({ ...old, material: undefined })), {});
});

test('a script gives a material to its shapes, and hears about its mistakes', () => {
  const { api, parts } = createShapes();
  const ball = { name: 'boucle', color: '#d0a040', center: [10, 80, 0] as [number, number, number], radius: [1, 1, 1] as [number, number, number] };
  api.ellipsoid({ ...ball, mirror: true, material: { metal: 1, shine: 0.7 } });
  assert.equal(parts.length, 2);
  for (const part of parts) assert.deepEqual(part.material, { metal: 1, shine: 0.7 });
  assert.throws(() => api.ellipsoid({ ...ball, name: 'b', material: { shiny: 1 } as object }), /ne connaît pas "shiny"/);
  assert.throws(() => api.ellipsoid({ ...ball, name: 'c', material: { shine: 3 } }), /"shine" va de 0 à 1/);
});
