import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseGlb } from '../src/glb.ts';
import { bake, writeGlb, type Character } from '../src/gltf.ts';
import { bind, deform, matrices } from '../src/rig.ts';
import { createShapes } from '../src/shapes.ts';
import { play, readFile } from './player.ts';

const near = (a: ArrayLike<number>, b: ArrayLike<number>, by: number, what: string) => {
  assert.equal(a.length, b.length, what);
  let worst = 0;
  for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
  assert.ok(worst <= by, `${what} : écart de ${worst}`);
};

function character(): Character {
  const { api, rig, finish } = createShapes();
  api.bone({ name: 'bassin', at: [0, 32, 0], to: [0, 42, 0] });
  api.bone({ name: 'torse', parent: 'bassin', at: [0, 42, 0], to: [0, 60, 0] });
  api.bone({ name: 'tête', parent: 'torse', at: [0, 60, 0], to: [0, 98, 0] });
  api.bone({ name: 'natte', parent: 'tête', at: [0, 88, -14], to: [0, 60, -18], spring: { stiffness: 0.3, damping: 0.4, hang: 0.5 } });
  api.bone({ name: 'bras', parent: 'torse', at: [9, 55, 0], to: [19, 55, 0], radius: 6, mirror: true });
  api.bone({ name: 'avant-bras', parent: 'bras', at: [19, 55, 0], to: [28, 55, 0], mirror: true });
  api.bone({ name: 'main', parent: 'avant-bras', at: [28, 55, 0], to: [34, 55, 0], mirror: true });
  api.loft({ name: 'corps', color: '#3366cc', slices: [{ y: 0, rx: 5, rz: 4 }, { y: 45, rx: 9, rz: 6 }, { y: 58, rx: 8, rz: 5 }] });
  api.ellipsoid({ name: 'crâne', color: '#c08050', center: [0, 80, 0], radius: [16, 20, 16], bone: 'tête' });
  api.tube({ name: 'manche', color: '#ffffff', mirror: true, points: [[8, 55, 0, 3], [20, 55, 0, 3], [33, 55, 0, 2]] });
  api.strand({ name: 'tresse', color: '#302010', points: [[0, 88, -14, 2], [0, 75, -18, 2], [0, 60, -18, 1]], bone: ['tête', 'natte'] });
  api.animation({
    name: 'Danse', duration: 1, travel: 20,
    at: (t) => ({
      bassin: { move: [0, 2 * Math.sin(2 * Math.PI * t), 0], turn: [0, 200 * Math.sin(2 * Math.PI * t), 0] },
      main: { reach: [22, 60 + 8 * Math.sin(2 * Math.PI * t), 10], turn: [0, 0, 30], steady: true },
      'tête': { turn: [25 * Math.sin(4 * Math.PI * t), 0, 10] },
    }),
  });
  api.animation({ name: 'Salut', duration: 0.5, loop: false, at: (t) => ({ bras: { turn: [0, 0, 60 * t] } }) });
  return { name: 'Essai', parts: finish(), layers: {}, rig: rig(), look: {}, imported: false, pictures: new Map() };
}

test('another program sees the same movements, springs included', () => {
  const made = character();
  const file = readFile(writeGlb(made));
  assert.deepEqual(file.json.animations.map((a) => a.name), ['Danse', 'Salut']);
  for (const [name, animation] of Object.entries(made.rig.animations)) {
    const { times, frames } = bake(made.rig.bones, animation);
    assert.ok(Math.abs(times.at(-1)! - animation.duration) < 1e-6);
    for (const k of [0, 7, 11, frames.length - 1]) {
      const shown = play(file, name, times[k]);
      for (const part of made.parts) {
        const [p, n] = [new Float32Array(part.positions.length), new Float32Array(part.normals.length)];
        deform(part, bind(part, made.rig.bones, part.bones), matrices(made.rig.bones, frames[k]), p, n);
        near(shown.get(part.id)!.map((v) => v * 100), p, 2e-3, `${name}, image ${k}, ${part.id}`);
      }
    }
  }
});

test('a loop ends where it started, and the springs already swing in it', () => {
  const { rig: { bones, animations } } = character();
  const { frames } = bake(bones, animations.Danse);
  assert.equal(frames.length, 31);
  assert.equal(frames[0], frames[30]);
  // The last recorded step and the first are as close as any two others.
  const braid = bones.findIndex((b) => b.id === 'natte');
  const jump = (a: number, b: number) => Math.hypot(...frames[a].turns[braid].map((v, i) => v - Math.sign(frames[a].turns[braid].reduce((s, w, j) => s + w * frames[b].turns[braid][j], 0)) * frames[b].turns[braid][i]));
  const usual = Math.max(...Array.from({ length: 28 }, (_, i) => jump(i, i + 1)));
  assert.ok(jump(29, 0) <= usual * 1.2, `${jump(29, 0)} au lieu de ${usual} au plus`);
});

test('at rest, the file gives back the same shapes, 1 metre tall', async () => {
  const made = character();
  const { parts } = await parseGlb(writeGlb(made));
  assert.deepEqual(parts.map((p) => p.id), made.parts.map((p) => p.id));
  parts.forEach((p, i) => {
    near(p.positions.map((v) => v * 100), made.parts[i].positions, 1e-3, p.id);
    assert.deepEqual([...p.indices], [...made.parts[i].indices]);
    assert.equal(p.color, made.parts[i].color);
  });
  // The same without a skeleton.
  const bare = await parseGlb(writeGlb({ ...made, rig: { bones: [], poses: {}, animations: {} } }));
  near(bare.parts[0].positions, parts[0].positions, 1e-6, 'sans squelette');
});

test('what the user changed is in the file: hidden shapes, colours and materials', async () => {
  const made = character();
  const bitmap = {} as ImageBitmap;
  const [corps] = made.parts;
  corps.surface = {
    tint: '#ffffff', alpha: 1, mode: 'opaque', cutoff: 0.5, doubleSided: true, bitmap, uvs: new Float32Array((corps.positions.length / 3) * 2),
    maps: { gloss: bitmap }, factors: { metal: 0.2, rough: 1 },
  };
  corps.origin = { shine: 0.4, metal: 0.1 };
  const pictures = new Map([[bitmap, { type: 'image/png' as const, bytes: new Uint8Array([1, 2, 3]) }]]);
  const write = (change: Partial<Character>) => readFile(writeGlb({ ...made, imported: true, pictures, ...change })).json;

  const plain = write({ layers: { 'crâne': { hidden: true }, manche: { color: '#ff0000', material: { opacity: 0.5, coat: 1, glow: 2 } } } });
  assert.deepEqual(plain.meshes.map((m) => m.name), ['corps', 'manche', 'manche (miroir)', 'tresse']);
  const of = (json: typeof plain, name: string) => json.materials[json.meshes.find((m) => m.name === name)!.primitives[0].material];
  const body = of(plain, 'corps');
  assert.equal(plain.images!.length, 1);
  assert.deepEqual(body.pbrMetallicRoughness, {
    baseColorFactor: [1, 1, 1, 1], baseColorTexture: { index: 0 }, metallicFactor: 0.2, roughnessFactor: 1, metallicRoughnessTexture: { index: 0 },
  });
  assert.equal(body.doubleSided, true);
  const sleeve = of(plain, 'manche');
  assert.deepEqual(sleeve.pbrMetallicRoughness.baseColorFactor, [1, 0, 0, 0.5]);
  assert.equal(sleeve.alphaMode, 'BLEND');
  assert.deepEqual(plain.extensionsUsed, ['KHR_materials_clearcoat', 'KHR_materials_emissive_strength']);

  // A colour chosen by hand takes the place of the image, and the drawn style knows no reflection.
  const drawn = write({ look: { style: 'toon' }, layers: { corps: { color: '#00ff00' } } });
  assert.deepEqual(of(drawn, 'corps').pbrMetallicRoughness, { baseColorFactor: [0, 1, 0, 1], metallicFactor: 0, roughnessFactor: 1 });
  assert.equal(drawn.images, undefined);
  assert.throws(() => write({ layers: Object.fromEntries(made.parts.map((p) => [p.id, { hidden: true }])) }), /aucune forme visible/);
});
