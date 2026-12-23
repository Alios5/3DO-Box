// Reads a GLB file, such as those made by 3D generators, into shapes like those of a script.
import type { Material as Look } from './look.ts';
import { smoothNormals } from './mesh.ts';
import type { MapName, Part, Surface } from './shapes.ts';

const MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BINARY_CHUNK = 0x004e4942;
const MAX_VERTICES = 3_000_000;
/** The part of the character whose middle gives the axis of the head, as in the images. */
const HEAD = 0.85;

/** The size, the reader and the largest value of each type of number. */
const TYPES = {
  5120: [1, 'getInt8', 127], 5121: [1, 'getUint8', 255], 5122: [2, 'getInt16', 32767],
  5123: [2, 'getUint16', 65535], 5125: [4, 'getUint32', 4294967295], 5126: [4, 'getFloat32', 1],
} as const;
const WIDTHS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

interface View { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number; extensions?: Record<string, unknown> }
interface Accessor { bufferView?: number; byteOffset?: number; componentType: keyof typeof TYPES; count: number; type: string; normalized?: boolean; sparse?: unknown }
interface TextureInfo { index: number; texCoord?: number; extensions?: { KHR_texture_transform?: { offset?: number[]; scale?: number[]; rotation?: number; texCoord?: number } } }
interface Material {
  name?: string; alphaMode?: string; alphaCutoff?: number; doubleSided?: boolean;
  pbrMetallicRoughness?: { baseColorFactor?: number[]; baseColorTexture?: TextureInfo; metallicFactor?: number; roughnessFactor?: number; metallicRoughnessTexture?: TextureInfo };
  normalTexture?: TextureInfo & { scale?: number }; occlusionTexture?: TextureInfo; emissiveTexture?: TextureInfo; emissiveFactor?: number[];
  extensions?: {
    KHR_materials_pbrSpecularGlossiness?: { diffuseFactor?: number[]; diffuseTexture?: TextureInfo; glossinessFactor?: number };
    KHR_materials_clearcoat?: { clearcoatFactor?: number };
    KHR_materials_emissive_strength?: { emissiveStrength?: number };
  };
}
interface Primitive { attributes: Record<string, number>; indices?: number; material?: number; mode?: number; extensions?: Record<string, unknown> }
interface Node { name?: string; mesh?: number; skin?: number; children?: number[]; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }
interface Gltf {
  extensionsRequired?: string[]; scene?: number; scenes?: { nodes?: number[] }[]; nodes?: Node[];
  meshes?: { name?: string; primitives: Primitive[] }[]; skins?: { joints: number[]; inverseBindMatrices?: number }[];
  accessors?: Accessor[]; bufferViews?: View[]; materials?: Material[];
  textures?: { source?: number; extensions?: Record<string, { source: number }> }[];
  images?: { bufferView?: number; mimeType?: string }[];
}
/** 4 × 4, column after column. */
type Matrix = ArrayLike<number>;

/** A shape as the file describes it, with the numbers of its images. */
export type RawPart = Part & { image?: number; images: Partial<Record<MapName, number>> };
export interface Glb {
  parts: RawPart[];
  images: (Blob | undefined)[];
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function times(a: Matrix, b: Matrix): number[] {
  return IDENTITY.map((_, i) => {
    const [row, column] = [i % 4, i - (i % 4)];
    return a[row] * b[column] + a[row + 4] * b[column + 1] + a[row + 8] * b[column + 2] + a[row + 12] * b[column + 3];
  });
}

function matrixOf({ matrix, translation: t = [0, 0, 0], rotation: [x, y, z, w] = [0, 0, 0, 1], scale: s = [1, 1, 1] }: Node): number[] {
  return matrix ?? [
    (1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + w * z) * s[0], 2 * (x * z - w * y) * s[0], 0,
    2 * (x * y - w * z) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + w * x) * s[1], 0,
    2 * (x * z + w * y) * s[2], 2 * (y * z - w * x) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0,
    t[0], t[1], t[2], 1,
  ];
}

const hex = (rgb: number[]) => `#${rgb.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('')}`;
/** A colour of the file, measured as an amount of light, as written on a screen. */
const display = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

function open(bytes: Uint8Array) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (data.byteLength < 20 || data.getUint32(0, true) !== MAGIC) throw new Error('Ce fichier n’est pas un modèle GLB.');
  if (data.getUint32(4, true) !== 2) throw new Error('Ce GLB est d’une version que 3DO-Box ne lit pas : il faut la version 2.');
  let json: Gltf | undefined;
  const buffers: Uint8Array[] = [];
  for (let at = 12; at + 8 <= data.byteLength; ) {
    const [length, type] = [data.getUint32(at, true), data.getUint32(at + 4, true)];
    const chunk = bytes.subarray(at + 8, at + 8 + length);
    if (chunk.length < length) throw new Error('Ce GLB est incomplet : télécharge-le de nouveau.');
    if (type === JSON_CHUNK) json = JSON.parse(new TextDecoder().decode(chunk));
    else if (type === BINARY_CHUNK) buffers.push(chunk);
    at += 8 + length;
  }
  if (!json) throw new Error('Ce GLB est abîmé.');
  return { json, buffers };
}

/** Undoes the compression that many generators offer to make the file lighter. */
async function unpack(json: Gltf, buffers: Uint8Array[]): Promise<Uint8Array[]> {
  if (!json.bufferViews?.some(({ extensions: e }) => e?.EXT_meshopt_compression ?? e?.KHR_meshopt_compression)) return buffers;
  const { decodeMeshoptBufferViews } = await import('@pixi/3d');
  const raw = buffers.map((b) => b.slice().buffer);
  await decodeMeshoptBufferViews(json as Parameters<typeof decodeMeshoptBufferViews>[0], raw);
  return raw.map((b) => new Uint8Array(b));
}
function read(json: Gltf, buffers: Uint8Array[]): Glb {
  const { nodes = [], meshes = [], materials = [], accessors = [], bufferViews = [], skins = [] } = json;

  const bytesOf = (index: number) => {
    const { buffer, byteOffset = 0, byteLength } = bufferViews[index];
    return buffers[buffer].subarray(byteOffset, byteOffset + byteLength);
  };
  function values(index: number): Float32Array;
  function values<T extends Float32Array | Uint32Array>(index: number, make: new (size: number) => T): T;
  function values(index: number, make: new (size: number) => Float32Array | Uint32Array = Float32Array) {
    const { bufferView, byteOffset = 0, componentType, count, type, normalized, sparse } = accessors[index];
    if (sparse) throw new Error('Ce GLB range ses formes d’une façon que 3DO-Box ne lit pas (« sparse »).');
    const [size, reader, most] = TYPES[componentType];
    const width = WIDTHS[type];
    if (count > MAX_VERTICES * 6) throw new Error('Ce modèle est trop lourd.');
    const out = new make(count * width);
    if (bufferView === undefined) return out;
    const bytes = bytesOf(bufferView);
    const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const stride = bufferViews[bufferView].byteStride || size * width;
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < width; k++) {
        const v = data[reader](byteOffset + i * stride + k * size, true);
        out[i * width + k] = normalized ? Math.max(-1, v / most) : v;
      }
    }
    return out;
  }

  // Where each node of the file stands.
  const worlds = new Map<number, number[]>();
  const visit = (index: number, parent: Matrix) => {
    if (worlds.has(index) || !nodes[index]) return;
    const world = times(parent, matrixOf(nodes[index]));
    worlds.set(index, world);
    nodes[index].children?.forEach((child) => visit(child, world));
  };
  const children = new Set(nodes.flatMap((n) => n.children ?? []));
  const roots = json.scenes?.[json.scene ?? 0]?.nodes ?? nodes.flatMap((_, i) => (children.has(i) ? [] : [i]));
  roots.forEach((root) => visit(root, IDENTITY));

  const triangles = ({ indices, mode = 4 }: Primitive, count: number): Uint32Array => {
    const list = indices === undefined ? Uint32Array.from({ length: count }, (_, i) => i) : values(indices, Uint32Array);
    if (mode === 4) return list.subarray(0, list.length - (list.length % 3));
    // A strip or a fan: each new point makes a triangle with two of the previous ones.
    const out: number[] = [];
    for (let i = 2; i < list.length; i++) {
      if (mode === 6) out.push(list[0], list[i - 1], list[i]);
      else out.push(list[i - 2 + (i % 2)], list[i - 1 - (i % 2)], list[i]);
    }
    return new Uint32Array(out);
  };

  const parts: RawPart[] = [];
  const names = new Map<string, number>();
  let vertices = 0;

  const build = (primitive: Primitive, name: string, world: Matrix, skin?: { joints: number[]; inverseBindMatrices?: number }) => {
    const { attributes, mode = 4, extensions } = primitive;
    if (mode < 4 || attributes.POSITION === undefined) return;
    if (extensions?.KHR_draco_mesh_compression) {
      throw new Error('Ce GLB est compressé avec Draco, que 3DO-Box ne lit pas. Exporte-le de nouveau sans compression.');
    }
    const source = values(attributes.POSITION);
    const count = source.length / 3;
    vertices += count;
    if (vertices > MAX_VERTICES) throw new Error(`Ce modèle est trop lourd : plus de ${MAX_VERTICES / 1e6} millions de sommets. Exporte-le avec moins de triangles.`);
    const indices = triangles(primitive, count);
    if (!indices.length) return;
    if (indices.some((v) => v >= count)) throw new Error('Ce GLB est abîmé : une forme utilise des points qui n’existent pas.');
    const given = attributes.NORMAL === undefined ? undefined : values(attributes.NORMAL);
    const positions = new Float32Array(source.length);
    const normals = new Float32Array(source.length);

    // A shape that follows a skeleton is placed by its bones, and not by its node.
    const bones = skin && attributes.JOINTS_0 !== undefined && attributes.WEIGHTS_0 !== undefined && {
      joints: values(attributes.JOINTS_0, Uint32Array), weights: values(attributes.WEIGHTS_0),
      matrices: skin.joints.map((joint, i) => {
        const bind = skin.inverseBindMatrices === undefined ? IDENTITY : values(skin.inverseBindMatrices).subarray(i * 16, i * 16 + 16);
        return times(worlds.get(joint) ?? IDENTITY, bind);
      }),
    };
    // Normals follow the cofactors of the matrix, so that an uneven scale doesn't tilt them.
    const cofactors = (m: Matrix) => [
      m[5] * m[10] - m[6] * m[9], m[6] * m[8] - m[4] * m[10], m[4] * m[9] - m[5] * m[8],
      m[2] * m[9] - m[1] * m[10], m[0] * m[10] - m[2] * m[8], m[1] * m[8] - m[0] * m[9],
      m[1] * m[6] - m[2] * m[5], m[2] * m[4] - m[0] * m[6], m[0] * m[5] - m[1] * m[4],
    ];
    const flipped = (m: Matrix, c = cofactors(m)) => m[0] * c[0] + m[1] * c[1] + m[2] * c[2] < 0;
    const mirror = flipped(bones ? bones.matrices[0] ?? IDENTITY : world);
    const sign = mirror ? -1 : 1;
    const blend = new Float64Array(16);
    let matrix = world;
    let turn = cofactors(world);
    for (let i = 0; i < count; i++) {
      if (bones) {
        blend.fill(0);
        let total = 0;
        for (let k = 0; k < 4; k++) {
          const weight = bones.weights[i * 4 + k];
          const bone = bones.matrices[bones.joints[i * 4 + k]];
          if (!weight || !bone) continue;
          total += weight;
          for (let j = 0; j < 16; j++) blend[j] += bone[j] * weight;
        }
        if (total) for (let j = 0; j < 16; j++) blend[j] /= total;
        matrix = total ? blend : world;
        turn = cofactors(matrix);
      }
      const [x, y, z] = [source[i * 3], source[i * 3 + 1], source[i * 3 + 2]];
      for (let k = 0; k < 3; k++) positions[i * 3 + k] = matrix[k] * x + matrix[k + 4] * y + matrix[k + 8] * z + matrix[k + 12];
      if (!given) continue;
      const [a, b, c] = [given[i * 3], given[i * 3 + 1], given[i * 3 + 2]];
      const n = [0, 1, 2].map((k) => sign * (turn[k] * a + turn[k + 3] * b + turn[k + 6] * c));
      const length = Math.hypot(n[0], n[1], n[2]) || 1;
      for (let k = 0; k < 3; k++) normals[i * 3 + k] = n[k] / length;
    }
    if (!positions.every(Number.isFinite)) throw new Error('Ce GLB est abîmé : la position d’un point n’est pas un nombre.');
    if (mirror) for (let t = 0; t < indices.length; t += 3) [indices[t + 1], indices[t + 2]] = [indices[t + 2], indices[t + 1]];

    const material: Material = materials[primitive.material ?? -1] ?? {};
    const old = material.extensions?.KHR_materials_pbrSpecularGlossiness;
    const factor = material.pbrMetallicRoughness?.baseColorFactor ?? old?.diffuseFactor ?? [1, 1, 1, 1];
    const info = material.pbrMetallicRoughness?.baseColorTexture ?? old?.diffuseTexture;
    const tint = hex(factor.slice(0, 3).map(display));
    const surface: Surface = {
      tint, alpha: factor[3] ?? 1, doubleSided: material.doubleSided === true,
      mode: material.alphaMode === 'BLEND' ? 'blend' : material.alphaMode === 'MASK' ? 'mask' : 'opaque', cutoff: material.alphaCutoff ?? 0.5,
    };
    const pbr = material.pbrMetallicRoughness;
    const found: Partial<Record<MapName, TextureInfo>> = {
      gloss: pbr?.metallicRoughnessTexture, relief: material.normalTexture, shade: material.occlusionTexture, glow: material.emissiveTexture,
    };
    // Without a material, a file means a metal, which is never what its author wanted to show.
    const rough = pbr ? pbr.roughnessFactor ?? 1 : old ? 1 - (old.glossinessFactor ?? 1) : 0.5;
    const metal = pbr ? pbr.metallicFactor ?? 1 : 0;
    const emission = material.emissiveFactor ?? [0, 0, 0];
    const strength = material.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1;
    const glows = strength > 0 && emission.some((v) => v > 0);
    if (glows) surface.glow = { color: hex(emission.map(display)), strength };
    const origin: Partial<Look> = {
      shine: 1 - rough, metal, coat: material.extensions?.KHR_materials_clearcoat?.clearcoatFactor ?? 0,
      relief: material.normalTexture?.scale ?? 1, glow: glows ? 1 : 0,
    };
    const imageOf = ({ index }: TextureInfo) => {
      const texture = json.textures?.[index];
      return texture?.extensions?.EXT_texture_webp?.source ?? texture?.extensions?.EXT_texture_avif?.source ?? texture?.source;
    };

    let image: number | undefined;
    const images: RawPart['images'] = {};
    // All the images of a shape are laid on it in the same way. In practice, generators do just that.
    const guide = info ?? Object.values(found).find((map) => map);
    const wayOf = ({ texCoord = 0, extensions }: TextureInfo) => JSON.stringify([extensions?.KHR_texture_transform?.texCoord ?? texCoord, extensions?.KHR_texture_transform]);
    const change = guide?.extensions?.KHR_texture_transform;
    const uv = guide && attributes[`TEXCOORD_${change?.texCoord ?? guide.texCoord ?? 0}`];
    if (guide && uv !== undefined) {
      if (info) image = imageOf(info);
      for (const [name, map] of Object.entries(found) as [MapName, TextureInfo | undefined][]) {
        if (map && wayOf(map) === wayOf(guide)) images[name] = imageOf(map);
      }
      if (images.gloss !== undefined) surface.factors = { metal, rough };
      surface.uvs = values(uv);
      if (change) {
        const { offset: [ox, oy] = [0, 0], scale: [sx, sy] = [1, 1], rotation = 0 } = change;
        const [cos, sin] = [Math.cos(rotation), Math.sin(rotation)];
        for (let i = 0; i < surface.uvs.length; i += 2) {
          const [u, v] = [surface.uvs[i] * sx, surface.uvs[i + 1] * sy];
          surface.uvs[i] = u * cos - v * sin + ox;
          surface.uvs[i + 1] = u * sin + v * cos + oy;
        }
      }
    }
    if (attributes.COLOR_0 !== undefined) {
      const colors = values(attributes.COLOR_0);
      const width = colors.length / count;
      surface.colors = new Float32Array(count * 4).map((_, i) => (i % 4 < width ? colors[Math.floor(i / 4) * width + (i % 4)] : 1));
    }

    const number = (names.get(name) ?? 0) + 1;
    names.set(name, number);
    parts.push({
      id: number > 1 ? `${name} #${number}` : name, name, color: tint, positions, indices, surface, image, images, origin,
      normals: given ? normals : smoothNormals(positions, indices),
    });
  };

  nodes.forEach(({ mesh, skin, name }, index) => {
    const world = worlds.get(index);
    if (mesh === undefined || !world) return;
    const label = (name || meshes[mesh].name || 'pièce').replace(/\s+/g, ' ').trim().slice(0, 60);
    for (const primitive of meshes[mesh].primitives) build(primitive, label, world, skin === undefined ? undefined : skins[skin]);
  });
  if (!parts.length) throw new Error('Ce GLB ne contient aucune surface : seulement des points, des lignes ou rien.');

  const images = (json.images ?? []).map(({ bufferView, mimeType }) =>
    bufferView === undefined ? undefined : new Blob([bytesOf(bufferView).slice()], { type: mimeType }),
  );
  return { parts, images };
}

export async function parseGlb(bytes: Uint8Array): Promise<Glb> {
  const { json, buffers } = open(bytes);
  try {
    return read(json, await unpack(json, buffers));
  } catch (e) {
    // Reading outside the file is what happens when it lies about its own content.
    if (e instanceof RangeError || e instanceof TypeError) throw new Error('Ce GLB est abîmé.');
    throw e;
  }
}

/**
 * Stands the model like the characters of the app: 100 units tall, feet on the ground, the head on the
 * axis. `turn` is a number of quarter turns, since generators don't agree on where the front is.
 */
export function settle<T extends Part>(parts: T[], turn: number): T[] {
  const turned = parts.map((part) => {
    const spin = (list: Float32Array) => {
      const out = list.slice();
      for (let q = 0; q < turn % 4; q++) {
        for (let i = 0; i < out.length; i += 3) [out[i], out[i + 2]] = [out[i + 2], -out[i]];
      }
      return out;
    };
    return { ...part, positions: spin(part.positions), normals: spin(part.normals) };
  });

  let [low, high] = [Infinity, -Infinity];
  for (const { positions: p } of turned) {
    for (let i = 1; i < p.length; i += 3) [low, high] = [Math.min(low, p[i]), Math.max(high, p[i])];
  }
  if (!(high > low)) throw new Error('Ce modèle n’a pas de hauteur.');
  const scale = 100 / (high - low);

  // The same axis as in the images: the usual middle of the rows of the head.
  const ROWS = 24;
  const head = low + (high - low) * HEAD;
  const middle = (axis: number) => {
    const rows = Array.from({ length: ROWS }, () => [Infinity, -Infinity]);
    for (const { positions: p } of turned) {
      for (let i = 0; i < p.length; i += 3) {
        if (p[i + 1] < head) continue;
        const row = rows[Math.min(ROWS - 1, Math.floor(((p[i + 1] - head) / (high - head)) * ROWS))];
        const v = p[i + axis];
        if (v < row[0]) row[0] = v;
        if (v > row[1]) row[1] = v;
      }
    }
    const middles = rows.filter(([a, b]) => a <= b).map(([a, b]) => (a + b) / 2).sort((a, b) => a - b);
    return middles[middles.length >> 1];
  };
  const origin = [middle(0), low, middle(2)];
  for (const { positions: p } of turned) {
    for (let i = 0; i < p.length; i++) p[i] = (p[i] - origin[i % 3]) * scale;
  }
  return turned;
}
