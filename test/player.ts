// Plays a GLB the way the glTF standard says, without anything from the app: what other programs will show.

type Matrix = number[];
interface Json {
  scenes: { nodes: number[] }[];
  nodes: { name?: string; mesh?: number; skin?: number; children?: number[]; translation?: number[]; rotation?: number[]; scale?: number[]; weights?: number[] }[];
  meshes: { name: string; primitives: { attributes: Record<string, number>; indices: number; material: number; targets?: Record<string, number>[] }[]; weights?: number[]; extras?: { targetNames: string[] } }[];
  materials: { alphaMode?: string; doubleSided?: boolean; pbrMetallicRoughness: Record<string, unknown> }[];
  skins?: { joints: number[]; inverseBindMatrices: number }[];
  animations: { name: string; samplers: { input: number; output: number }[]; channels: { sampler: number; target: { node: number; path: 'translation' | 'rotation' | 'scale' | 'weights' } }[] }[];
  accessors: { bufferView: number; componentType: number; count: number; type: string }[];
  bufferViews: { byteOffset: number; byteLength: number }[];
  images?: object[];
  extensionsUsed?: string[];
}

export function readFile(bytes: Uint8Array) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (data.getUint32(8, true) !== bytes.length) throw new Error('longueur fausse');
  const header = data.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + header))) as Json;
  const values = (index: number): number[] => {
    const { bufferView, componentType, count, type } = json.accessors[index];
    const total = count * { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type]!;
    const start = 28 + header + json.bufferViews[bufferView].byteOffset;
    return Array.from({ length: total }, (_, i) =>
      componentType === 5126 ? data.getFloat32(start + i * 4, true)
        : componentType === 5125 ? data.getUint32(start + i * 4, true)
          : componentType === 5123 ? data.getUint16(start + i * 2, true) : data.getUint8(start + i));
  };
  return { json, values };
}

const multiply = (a: Matrix, b: Matrix): Matrix =>
  a.map((_, i) => [0, 1, 2, 3].reduce((s, k) => s + a[(i % 4) + k * 4] * b[i - (i % 4) + k], 0));
const compose = ([x, y, z]: number[] = [0, 0, 0], [a, b, c, d]: number[] = [0, 0, 0, 1], [u, v, w]: number[] = [1, 1, 1]): Matrix => [
  (1 - 2 * (b * b + c * c)) * u, 2 * (a * b + c * d) * u, 2 * (a * c - b * d) * u, 0,
  2 * (a * b - c * d) * v, (1 - 2 * (a * a + c * c)) * v, 2 * (b * c + a * d) * v, 0,
  2 * (a * c + b * d) * w, 2 * (b * c - a * d) * w, (1 - 2 * (a * a + b * b)) * w, 0,
  x, y, z, 1,
];

/** The points of each shape at a moment of an animation. */
export function play({ json, values }: ReturnType<typeof readFile>, name: string, seconds: number): Map<string, number[]> {
  const nodes = json.nodes.map((n) => ({ ...n }));
  const movement = json.animations.find((a) => a.name === name)!;
  for (const { sampler, target: { node, path } } of movement.channels) {
    const [times, output] = [values(movement.samplers[sampler].input), values(movement.samplers[sampler].output)];
    const width = output.length / times.length;
    let i = 0;
    while (i < times.length - 2 && times[i + 1] <= seconds) i++;
    const k = Math.min(1, Math.max(0, (seconds - times[i]) / (times[i + 1] - times[i])));
    const mixed = Array.from({ length: width }, (_, j) => output[i * width + j] * (1 - k) + output[(i + 1) * width + j] * k);
    const length = path === 'rotation' ? Math.hypot(...mixed) : 1;
    nodes[node][path] = mixed.map((v) => v / length);
  }
  const worlds: Matrix[] = [];
  const visit = (index: number, parent: Matrix) => {
    const { translation, rotation, scale, children = [] } = nodes[index];
    worlds[index] = multiply(parent, compose(translation, rotation, scale));
    children.forEach((c) => visit(c, worlds[index]));
  };
  json.scenes[0].nodes.forEach((n) => visit(n, compose()));

  const out = new Map<string, number[]>();
  nodes.forEach(({ mesh, skin, weights: own }) => {
    if (mesh === undefined || skin === undefined) return;
    const { joints, inverseBindMatrices } = json.skins![skin];
    const inverse = values(inverseBindMatrices);
    const bones = joints.map((j, i) => multiply(worlds[j], inverse.slice(i * 16, i * 16 + 16)));
    const { attributes, targets = [] } = json.meshes[mesh].primitives[0];
    const [p, which, weights] = [values(attributes.POSITION), values(attributes.JOINTS_0), values(attributes.WEIGHTS_0)];
    // The shape changes first, then follows the bones.
    targets.forEach((target, k) => {
      const amount = (own ?? json.meshes[mesh].weights ?? [])[k] ?? 0;
      values(target.POSITION).forEach((v, i) => (p[i] += v * amount));
    });
    out.set(json.meshes[mesh].name, p.map((_, i) => {
      const [v, row] = [Math.floor(i / 3), i % 3];
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        const m = bones[which[v * 4 + k]];
        sum += weights[v * 4 + k] * (m[row] * p[v * 3] + m[row + 4] * p[v * 3 + 1] + m[row + 8] * p[v * 3 + 2] + m[row + 12]);
      }
      return sum;
    }));
  });
  return out;
}
