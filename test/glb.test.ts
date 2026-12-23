import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adjust, quarterOf } from '../src/adjust.ts';
import { parseGlb, settle } from '../src/glb.ts';
import { boundsOf, centreOf, type Vec3 } from '../src/mesh.ts';
import { parse, serialize, EMPTY } from '../src/saved.ts';

type Numbers = Float32Array | Uint32Array | Uint16Array | Int16Array | Uint8Array;
const CODES = new Map<unknown, number>([[Float32Array, 5126], [Uint32Array, 5125], [Uint16Array, 5123], [Int16Array, 5122], [Uint8Array, 5121]]);
const TYPES: Record<number, string> = { 1: 'SCALAR', 2: 'VEC2', 3: 'VEC3', 4: 'VEC4', 16: 'MAT4' };

/** Writes a GLB file. `data` gives the accessors: numbers, how many go together, and whether they are normalized. */
function glb(json: object, data: [Numbers, number, boolean?][], image?: Uint8Array) {
  const chunks: Uint8Array[] = [];
  const bufferViews: object[] = [];
  let at = 0;
  const add = (bytes: Uint8Array) => {
    bufferViews.push({ buffer: 0, byteOffset: at, byteLength: bytes.length });
    const padded = new Uint8Array(Math.ceil(bytes.length / 4) * 4);
    padded.set(bytes);
    chunks.push(padded);
    at += padded.length;
  };
  const accessors = data.map(([values, width, normalized], i) => {
    add(new Uint8Array(values.buffer, values.byteOffset, values.byteLength));
    return { bufferView: i, componentType: CODES.get(values.constructor), count: values.length / width, type: TYPES[width], normalized };
  });
  if (image) add(image);
  const text = new TextEncoder().encode(JSON.stringify({ asset: { version: '2.0' }, bufferViews, accessors, buffers: [{ byteLength: at }], ...json }));
  const head = new Uint8Array(Math.ceil(text.length / 4) * 4).fill(32);
  head.set(text);
  const out = new Uint8Array(12 + 8 + head.length + 8 + at);
  const view = new DataView(out.buffer);
  [0x46546c67, 2, out.length, head.length, 0x4e4f534a].forEach((v, i) => view.setUint32(i * 4, v, true));
  out.set(head, 20);
  view.setUint32(20 + head.length, at, true);
  view.setUint32(24 + head.length, 0x004e4942, true);
  let place = 28 + head.length;
  for (const chunk of chunks) {
    out.set(chunk, place);
    place += chunk.length;
  }
  return out;
}

/** A box from (0, 0, 0) to (1, 2, 3). */
const BOX = new Float32Array([0, 1, 2, 3, 4, 5, 6, 7].flatMap((c) => [c & 1 ? 1 : 0, c & 2 ? 2 : 0, c & 4 ? 3 : 0]));
const FACES = new Uint16Array([0, 2, 3, 0, 3, 1, 4, 5, 7, 4, 7, 6, 0, 1, 5, 0, 5, 4, 2, 6, 7, 2, 7, 3, 0, 4, 6, 0, 6, 2, 1, 3, 7, 1, 7, 5]);
const box = { meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }] };
const near = (a: ArrayLike<number>, b: ArrayLike<number>, gap = 1e-4) =>
  assert.ok(a.length === b.length && Array.from(a).every((v, i) => Math.abs(v - b[i]) < gap), `${Array.from(a)} ≠ ${Array.from(b)}`);

/** A closed shape that faces outwards has a positive volume. */
function volume({ positions: p, indices }: { positions: Float32Array; indices: Uint32Array }) {
  let v = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => p.subarray(indices[t + k] * 3, indices[t + k] * 3 + 3));
    v += a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  }
  return v / 6;
}

test('reads the shapes of a GLB where the file places them', async () => {
  const file = glb({
    ...box, scenes: [{ nodes: [0] }],
    nodes: [
      { name: 'corps', translation: [10, 0, 0], scale: [2, 2, 2], children: [1, 2] },
      { name: 'main', mesh: 0, translation: [1, 0, 0], rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2] },
      { name: 'main', mesh: 0, scale: [-1, 1, 1] },
      { name: 'oublié', mesh: 0 },
    ],
  }, [[BOX, 3], [FACES, 1]]);
  const { parts } = await parseGlb(file);
  assert.deepEqual(parts.map((p) => p.id), ['main', 'main #2']);
  near(boundsOf(parts[0]).flat(), [8, 0, 0, 12, 2, 6]);
  near(boundsOf(parts[1]).flat(), [8, 0, 0, 10, 4, 6]);
  for (const part of parts) {
    // Mirrored shapes keep their outside outside.
    near([volume(part)], [48], 1e-3);
    const centre = centreOf(part);
    for (let i = 0; i < 24; i += 3) {
      assert.ok([0, 1, 2].reduce((sum, k) => sum + part.normals[i + k] * (part.positions[i + k] - centre[k]), 0) > 0);
    }
  }
});

test('reads small numbers, colours and the place of the image', async () => {
  const uvs = new Uint16Array(16).map((_, i) => (i % 2 ? 65535 : 0));
  const file = glb({
    nodes: [{ mesh: 0 }],
    meshes: [{ name: 'tête', primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 2, COLOR_0: 3 }, indices: 1, material: 0 }] }],
    materials: [{ alphaMode: 'MASK', doubleSided: true, pbrMetallicRoughness: {
      baseColorFactor: [1, 0.2158605, 0, 1], baseColorTexture: { index: 0, extensions: { KHR_texture_transform: { offset: [0.5, 0], scale: [1, 0.5] } } },
    } }],
    textures: [{ extensions: { EXT_texture_webp: { source: 0 } } }], images: [{ bufferView: 4, mimeType: 'image/webp' }],
  }, [
    [new Int16Array(BOX.map((v) => v * 10922)), 3, true], [FACES, 1], [uvs, 2, true], [new Uint8Array(24).fill(255), 3, true],
  ], new Uint8Array([1, 2, 3]));
  const { parts: [part], images } = await parseGlb(file);
  assert.deepEqual([part.name, part.color, part.image], ['tête', '#ff8000', 0]);
  near(boundsOf(part)[1], [1 / 3, 2 / 3, 1], 1e-3);
  near(part.surface!.uvs!.slice(0, 2), [0.5, 0.5]);
  assert.deepEqual([...part.surface!.colors!.slice(0, 4)], [1, 1, 1, 1]);
  assert.deepEqual([part.surface!.mode, part.surface!.doubleSided], ['mask', true]);
  assert.deepEqual([...new Uint8Array(await images[0]!.arrayBuffer())], [1, 2, 3]);
});

test('a model that follows a skeleton is placed by its bones', async () => {
  const joints = new Uint8Array(32).map((_, i) => (i % 4 === 0 ? 1 : 0));
  const weights = new Float32Array(32).map((_, i) => (i % 4 === 0 ? 1 : 0));
  const file = glb({
    scenes: [{ nodes: [0, 1] }],
    nodes: [{ mesh: 0, skin: 0, translation: [50, 50, 50] }, { children: [2] }, { translation: [0, 5, 0] }],
    skins: [{ joints: [1, 2] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, JOINTS_0: 2, WEIGHTS_0: 3 }, indices: 1 }] }],
  }, [[BOX, 3], [FACES, 1], [joints, 4], [weights, 4]]);
  near(boundsOf((await parseGlb(file)).parts[0]).flat(), [0, 5, 0, 1, 7, 3]);
});

test('explains why a file cannot be used', async () => {
  const data: [Numbers, number][] = [[BOX, 3], [FACES, 1]];
  const nodes = [{ mesh: 0 }];
  await assert.rejects(parseGlb(new Uint8Array(100)), /pas un modèle GLB/);
  await assert.rejects(parseGlb(glb({ ...box, nodes }, data).slice(0, -8)), /incomplet/);
  await assert.rejects(parseGlb(glb({ nodes, meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 0 }] }] }, data)), /aucune surface/);
  await assert.rejects(parseGlb(glb({ ...box, nodes }, [[BOX, 3], [new Uint16Array([0, 1, 99]), 1]])), /abîmé/);
  await assert.rejects(parseGlb(glb({ nodes, meshes: [{ primitives: [{ attributes: { POSITION: 7 } }] }] }, data)), /abîmé/);
  const draco = { primitives: [{ attributes: { POSITION: 0 }, extensions: { KHR_draco_mesh_compression: {} } }] };
  await assert.rejects(parseGlb(glb({ nodes, meshes: [draco] }, data)), /Draco/);
});

test('an imported model stands like the characters, and turns by quarters with its changes', async () => {
  // A nose towards +x: one quarter turn brings it... to the back, three to the front.
  const { parts } = await parseGlb(glb({ ...box, nodes: [{ name: 'corps', mesh: 0 }, { name: 'nez', mesh: 0, translation: [1, 1, 1], scale: [0.2, 0.1, 0.2] }] }, [[BOX, 3], [FACES, 1]]));
  const [body, nose] = settle(parts, 0);
  near(boundsOf(body).flat(), [-25, 0, -75, 25, 100, 75], 1e-3);
  assert.ok(centreOf(nose)[0] > 25);
  assert.ok(centreOf(settle(parts, 3)[1])[2] > 25);
  assert.deepEqual([...settle(parts, 4)[0].positions], [...body.positions]);

  const edit = { move: [1, 2, 3] as Vec3, turn: [10, 20, 30] as Vec3, scale: [1.5, 1, 2] as Vec3 };
  const before = adjust([{ ...body, id: 'a' }], { a: edit })[0].positions;
  const after = adjust([{ ...settle(parts, 1)[0], id: 'a' }], { a: quarterOf(edit) })[0].positions;
  near(after, before.map((_, i) => (i % 3 === 0 ? before[i + 2] : i % 3 === 2 ? -before[i - 2] : before[i])), 1e-3);
});

test('the imported model is saved with the project', () => {
  const model = { name: 'héros', turn: 3, data: 'data:model/gltf-binary;base64,AAAA' };
  assert.deepEqual(parse(serialize({ ...EMPTY, model })).model, model);
  assert.equal(JSON.parse(serialize(EMPTY)).version, 1);
  assert.equal(JSON.parse(serialize({ ...EMPTY, model })).version, 2);
  assert.equal(parse(serialize({ ...EMPTY, model: { ...model, data: 'https://example.com/a.glb' } })).model, undefined);
});
