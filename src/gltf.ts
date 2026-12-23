// Writes the character as a GLB file, with its skeleton and its animations, for Blender, Unity or Godot.
import type { Layers, Quat } from './adjust.ts';
import { chosenFor, originOf, styleOf, type Look } from './look.ts';
import { sub, type Vec3 } from './mesh.ts';
import { back, bind, createSprings, drawingsOf, poseAt, rotate, times, type Animation, type Bone, type Frame, type Rig } from './rig.ts';
import type { Part } from './shapes.ts';
import { canSpeak, mouthAt, spoken, type Voice } from './voice.ts';

/** The file counts in metres: the character, 100 units tall here, is 1 metre tall there. */
const METRE = 0.01;
/** How long springs swing before the recording of a loop starts, so that its end joins its beginning. */
const WARM_UP = 5;
const [FLOAT, BYTE, SHORT, INT] = [5126, 5121, 5123, 5125];
const [VERTICES, TRIANGLES] = [34962, 34963];
const REPEAT = 10497;

export interface Picture {
  type: 'image/png' | 'image/jpeg';
  bytes: Uint8Array;
}
export interface Character {
  name: string;
  /** With the changes made by hand. */
  parts: Part[];
  layers: Layers;
  rig: Rig;
  /** Each one becomes a movement of the mouth, with the animation that goes with it. The file can't hold the sound. */
  voices?: Voice[];
  look: Look;
  /** Whether it comes from an imported model, which is realistic unless told otherwise. */
  imported: boolean;
  pictures: Map<ImageBitmap, Picture>;
}

/** The shapes the user sees: a layer goes with the shape it lies on. */
export const visibleParts = (parts: Part[], layers: Layers) => parts.filter((p) => !layers[p.id]?.hidden && !(p.on && layers[p.on]?.hidden));

/** A colour written as on a screen, as amounts of light. */
const light = (hex: string) => [1, 3, 5].map((i) => {
  const v = parseInt(hex.slice(i, i + 2), 16) / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});

/** The images that a character needs, each once. */
export const bitmapsOf = (parts: Part[]) =>
  [...new Set(parts.flatMap(({ surface }) => [surface?.bitmap, ...Object.values(surface?.maps ?? {})]))].filter((b) => b !== undefined);

/** Where the bones are all along an animation, springs included. The file can't swing by itself. */
export function bake(bones: Bone[], animation: Animation): { times: number[]; frames: Frame[] } {
  const { duration, loop, poses } = animation;
  const count = loop ? poses.length : poses.length - 1;
  const step = duration / count;
  const springs = createSprings(bones);
  if (loop && bones.some((b) => b.spring)) {
    for (let i = -Math.ceil(WARM_UP / duration) * count; i < 0; i++) springs.step(poseAt(animation, i * step), step);
  }
  const frames = Array.from({ length: loop ? count : count + 1 }, (_, i) => springs.step(poseAt(animation, i * step), step));
  if (loop) frames.push(frames[0]);
  return { times: frames.map((_, i) => i * step), frames };
}

/** Where each bone is from the one that carries it. */
function local(bones: Bone[], { points, turns }: Frame, i: number): { point: Vec3; turn: Quat } {
  const { parent } = bones[i];
  if (parent < 0) return { point: points[i], turn: turns[i] };
  const undo = back(turns[parent]);
  return { point: rotate(undo, sub(points[i], points[parent])), turn: times(undo, turns[i]) };
}

/** The drawings of the face that change a shape. One laid on a face also knows those that leave its own place alone. */
const drawingsIn = (part: Part) => drawingsOf([part]).filter((id) => part.keys![id].positions.some((v, i) => Math.abs(v - part.positions[i]) > 1e-3));

export function writeGlb({ name, parts: all, layers, rig: { bones, animations }, voices = [], look, imported, pictures }: Character): Uint8Array<ArrayBuffer> {
  const parts = visibleParts(all, layers);
  if (!parts.length) throw new Error('Il n’y a aucune forme visible à exporter.');

  const chunks: Uint8Array[] = [];
  let size = 0;
  const bufferViews: object[] = [];
  const accessors: object[] = [];
  const view = (data: ArrayBufferView, target?: number) => {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    bufferViews.push({ buffer: 0, byteOffset: size, byteLength: bytes.length, ...(target && { target }) });
    const padded = new Uint8Array(Math.ceil(bytes.length / 4) * 4);
    padded.set(bytes);
    chunks.push(padded);
    size += padded.length;
    return bufferViews.length - 1;
  };
  const accessor = (data: Float32Array | Uint8Array | Uint16Array | Uint32Array, type: string, width: number, { target, bounds }: { target?: number; bounds?: boolean } = {}) => {
    const componentType = data instanceof Float32Array ? FLOAT : data instanceof Uint8Array ? BYTE : data instanceof Uint16Array ? SHORT : INT;
    const [min, max] = [Array<number>(width).fill(Infinity), Array<number>(width).fill(-Infinity)];
    if (bounds) data.forEach((v, i) => {
      min[i % width] = Math.min(min[i % width], v);
      max[i % width] = Math.max(max[i % width], v);
    });
    accessors.push({ bufferView: view(data, target), componentType, count: data.length / width, type, ...(bounds && { min, max }) });
    return accessors.length - 1;
  };

  // --- What the shapes are made of
  const images: object[] = [];
  const textures: object[] = [];
  const numbers = new Map<ImageBitmap, number>();
  const texture = (bitmap?: ImageBitmap) => {
    const picture = bitmap && pictures.get(bitmap);
    if (!picture) return undefined;
    if (!numbers.has(bitmap)) {
      images.push({ bufferView: view(picture.bytes), mimeType: picture.type });
      textures.push({ sampler: 0, source: images.length - 1 });
      numbers.set(bitmap, textures.length - 1);
    }
    return { index: numbers.get(bitmap)! };
  };

  const used = new Set<string>();
  const materials: object[] = [];
  const known = new Map<string, number>();
  const real = styleOf(look, imported) === 'real';
  /** The same choices as in the scene, without its light. */
  const materialOf = (part: Part) => {
    const { surface } = part;
    const recoloured = layers[part.id]?.color;
    const worn = recoloured ? undefined : surface;
    const chosen = chosenFor(part, look, layers[part.id]?.material);
    const { shine, metal, coat, glow, relief, opacity } = { ...originOf(part, real ? 'real' : 'toon'), ...chosen };
    const maps = real && surface?.uvs ? surface.maps : undefined;
    const gloss = chosen.metal === undefined ? texture(maps?.gloss) : undefined;
    const { factors = { metal: 0, rough: 1 } } = surface ?? {};
    const mean = Math.max(0.02, (1 - (part.origin?.shine ?? 0)) / (factors.rough || 1));
    const tint = light(recoloured ?? worn?.tint ?? part.color);
    const picture = worn?.uvs ? texture(worn.bitmap) : undefined;
    const mode = opacity < 1 ? 'blend' : worn?.mode ?? 'opaque';
    const alpha = mode === 'opaque' ? 1 : (worn?.alpha ?? 1) * opacity;
    const extensions: Record<string, object> = {};
    if (real && coat > 0) extensions.KHR_materials_clearcoat = { clearcoatFactor: coat, clearcoatRoughnessFactor: 0.06 };
    const own = surface?.glow;
    const power = real ? glow * (own?.strength ?? 1) : 0;
    if (power > 1) extensions.KHR_materials_emissive_strength = { emissiveStrength: power };
    const [bumps, shade, shining] = [texture(maps?.relief), texture(maps?.shade), power > 0 ? (own ? texture(maps?.glow) : picture) : undefined];
    const material = {
      pbrMetallicRoughness: {
        baseColorFactor: [...tint, alpha], ...(picture && { baseColorTexture: picture }),
        metallicFactor: gloss ? factors.metal : real ? metal : 0,
        roughnessFactor: Math.min(1, gloss ? (1 - shine) / mean : 1 - shine), ...(gloss && { metallicRoughnessTexture: gloss }),
      },
      ...(bumps && { normalTexture: { ...bumps, scale: relief } }),
      ...(shade && { occlusionTexture: shade }),
      ...(power > 0 && { emissiveFactor: (own ? light(own.color) : tint).map((v) => v * Math.min(1, power)) }),
      ...(shining && { emissiveTexture: shining }),
      ...(mode !== 'opaque' && { alphaMode: mode.toUpperCase() }),
      ...(mode === 'mask' && { alphaCutoff: worn!.cutoff }),
      ...(surface?.doubleSided && { doubleSided: true }),
      ...(Object.keys(extensions).length && { extensions }),
    };
    Object.keys(extensions).forEach((e) => used.add(e));
    const key = JSON.stringify(material);
    if (!known.has(key)) {
      materials.push({ name: part.id, ...material });
      known.set(key, materials.length - 1);
    }
    return known.get(key)!;
  };

  // --- The skeleton: first the character, then its bones, then its shapes
  const nodes: Record<string, unknown>[] = [{ name }];
  const FIRST = 1;
  const metres = (v: Vec3) => v.map((k) => k * METRE);
  bones.forEach((b, i) => {
    const children = bones.flatMap((c, k) => (c.parent === i ? [FIRST + k] : []));
    nodes.push({ name: b.id, translation: metres(b.parent < 0 ? b.at : sub(b.at, bones[b.parent].at)), ...(children.length && { children }) });
  });
  const roots = bones.flatMap((b, i) => (b.parent < 0 ? [FIRST + i] : []));
  const skins = bones.length ? [{
    name, skeleton: roots[0], joints: bones.map((_, i) => FIRST + i),
    // The bones are not turned at rest: a shape only has to be brought back to the joint.
    inverseBindMatrices: accessor(new Float32Array(bones.flatMap(({ at }) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...metres(at).map((v) => -v), 1])), 'MAT4', 16),
  }] : undefined;

  const meshes = parts.map((part) => {
    const { positions, normals, indices, surface } = part;
    const count = positions.length / 3;
    const units = normals.slice();
    for (let i = 0; i < units.length; i += 3) {
      const length = Math.hypot(units[i], units[i + 1], units[i + 2]);
      if (length > 1e-6) for (let k = 0; k < 3; k++) units[i + k] /= length;
      else units.set([0, 1, 0], i);
    }
    // The drawings of the face, as what each of them adds to the shape.
    const drawings = drawingsIn(part);
    const targets = drawings.map((id) => {
      const key = part.keys![id];
      return {
        POSITION: accessor(key.positions.map((v, i) => (v - positions[i]) * METRE), 'VEC3', 3, { target: VERTICES, bounds: true }),
        NORMAL: accessor(key.normals.map((v, i) => v - units[i]), 'VEC3', 3, { target: VERTICES }),
      };
    });
    const attributes: Record<string, number> = {
      POSITION: accessor(positions.map((v) => v * METRE), 'VEC3', 3, { target: VERTICES, bounds: true }),
      NORMAL: accessor(units, 'VEC3', 3, { target: VERTICES }),
    };
    if (surface?.uvs) attributes.TEXCOORD_0 = accessor(surface.uvs, 'VEC2', 2, { target: VERTICES });
    if (surface?.colors && !layers[part.id]?.color) attributes.COLOR_0 = accessor(surface.colors, 'VEC4', 4, { target: VERTICES });
    if (bones.length) {
      const binding = bind(part, bones, part.bones);
      const joints = new Uint8Array(count * 4);
      const weights = new Float32Array(count * 4);
      if ('bone' in binding) {
        for (let v = 0; v < count; v++) {
          joints[v * 4] = binding.bone;
          weights[v * 4] = 1;
        }
      } else {
        joints.set(binding.joints);
        weights.set(binding.weights);
      }
      attributes.JOINTS_0 = accessor(joints, 'VEC4', 4, { target: VERTICES });
      attributes.WEIGHTS_0 = accessor(weights, 'VEC4', 4, { target: VERTICES });
    }
    const list = count < 65535 ? new Uint16Array(indices) : indices;
    return {
      name: part.id,
      primitives: [{ attributes, indices: accessor(list, 'SCALAR', 1, { target: TRIANGLES }), material: materialOf(part), ...(targets.length && { targets }) }],
      ...(targets.length && { weights: drawings.map(() => 0), extras: { targetNames: drawings } }),
    };
  });
  const shapes = meshes.map((mesh, i) => nodes.push({ name: mesh.name, mesh: i, ...(skins && { skin: 0 }) }) - 1);
  // What follows a skeleton is placed by it alone, and stands next to it. The rest goes inside the character.
  nodes[0].children = skins ? roots : shapes;

  // --- Its movements
  const faces = parts.map(drawingsIn);
  const drawings = drawingsOf(parts);
  const said = canSpeak(drawings) ? voices.map((v) => ({ label: `Voix : ${v.name}`, animation: spoken(v, drawings, animations), alone: v.with === undefined || !animations[v.with] })) : [];
  const mouth = Object.keys(said.length ? mouthAt(voices[0], drawings, 0) : {});
  const movements = !bones.length ? [] : [...Object.entries(animations).map(([label, animation]) => ({ label, animation, alone: false })), ...said].map(({ label, animation, alone }) => {
    const { times: moments, frames } = bake(bones, animation);
    const input = accessor(new Float32Array(moments), 'SCALAR', 1, { bounds: true });
    const samplers: object[] = [];
    const channels: object[] = [];
    const add = (node: number, path: string, data: Float32Array, type: string, width: number) => {
      samplers.push({ input, output: accessor(data, type, width), interpolation: 'LINEAR' });
      channels.push({ sampler: samplers.length - 1, target: { node, path } });
    };
    // A mouth alone leaves the body free, for a game to play it on top of another movement.
    if (!alone) bones.forEach((b, i) => {
      const places = frames.map((f) => local(bones, f, i));
      const rest = b.parent < 0 ? b.at : sub(b.at, bones[b.parent].at);
      const turns = new Float32Array(places.length * 4);
      let last: Quat = [0, 0, 0, 1];
      places.forEach(({ turn }, k) => {
        const length = Math.hypot(...turn);
        // Two opposite writings mean the same turn: the nearest one keeps the movement short.
        const sign = turn.reduce((s, v, j) => s + v * last[j], 0) < 0 ? -1 / length : 1 / length;
        last = turn.map((v) => v * sign) as Quat;
        turns.set(last, k * 4);
      });
      // Every bone gets its turn, so that nothing is left over from the movement before.
      add(FIRST + i, 'rotation', turns, 'VEC4', 4);
      if (places.some(({ point }) => point.some((v, k) => Math.abs(v - rest[k]) > 1e-4))) {
        add(FIRST + i, 'translation', new Float32Array(places.flatMap(({ point }) => metres(point))), 'VEC3', 3);
      }
    });
    // As with the bones, a movement without any expression puts the face back at rest.
    faces.forEach((drawings, i) => {
      if (alone && !drawings.some((id) => mouth.includes(id))) return;
      if (drawings.length) add(shapes[i], 'weights', new Float32Array(frames.flatMap(({ amounts }) => drawings.map((id) => amounts[id] ?? 0))), 'SCALAR', 1);
    });
    // The character moves on the spot: a game needs to know how fast it should go.
    return { name: label, samplers, channels, extras: { loop: animation.loop, travel: animation.travel * METRE } };
  });

  const json = {
    asset: { version: '2.0', generator: '3DO-Box' },
    scene: 0, scenes: [{ name, nodes: [0, ...(skins ? shapes : [])] }],
    nodes, meshes, materials, accessors, bufferViews, buffers: [{ byteLength: size }],
    ...(skins && { skins }), ...(movements.length && { animations: movements }),
    ...(images.length && { images, textures, samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: REPEAT, wrapT: REPEAT }] }),
    ...(used.size && { extensionsUsed: [...used] }),
  };
  const text = new TextEncoder().encode(JSON.stringify(json));
  const header = Math.ceil(text.length / 4) * 4;
  const out = new Uint8Array(12 + 8 + header + 8 + size);
  const data = new DataView(out.buffer);
  data.setUint32(0, 0x46546c67, true);
  data.setUint32(4, 2, true);
  data.setUint32(8, out.length, true);
  data.setUint32(12, header, true);
  data.setUint32(16, 0x4e4f534a, true);
  out.fill(0x20, 20, 20 + header);
  out.set(text, 20);
  data.setUint32(20 + header, size, true);
  data.setUint32(24 + header, 0x004e4942, true);
  let at = 28 + header;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}
