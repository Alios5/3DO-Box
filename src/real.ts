// The realistic style: materials that answer to light, in a small photo studio.
import { Material3D, type ShaderBit } from '@pixi/3d';
import { CubeTexture, ImageSource } from 'pixi.js';
import type { Material } from './look.ts';
import type { Part } from './shapes.ts';

const FACE = 128;

const smooth = (from: number, to: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** How bright the studio is in a direction: dark floor, pale ceiling, and four tall soft lamps all around. */
function studio(x: number, y: number, z: number): number {
  const wall = y < 0 ? mix(0.3, 0.12, smooth(0, 0.8, -y)) : mix(0.3, 0.6, smooth(0, 0.9, y));
  // The same on every quarter, so that the character is lit alike from the front and from the back.
  const around = Math.abs(Math.abs(Math.atan2(Math.abs(x), Math.abs(z))) - Math.PI / 4);
  const lamp = (1 - smooth(0.2, 0.32, around)) * smooth(-0.35, -0.2, y) * (1 - smooth(0.7, 0.8, y));
  return mix(wall, 1, Math.max(lamp, smooth(0.86, 0.93, y)));
}

/** The light that a matt surface standing upright gets from the studio. */
export const STUDIO_LIGHT = (() => {
  let [sum, total] = [0, 0];
  for (let i = 0; i < 64; i++) {
    for (let j = 0; j < 128; j++) {
      const [polar, turn] = [((i + 0.5) / 64) * Math.PI, ((j + 0.5) / 128) * 2 * Math.PI];
      const [x, y, z] = [Math.sin(polar) * Math.sin(turn), Math.cos(polar), Math.sin(polar) * Math.cos(turn)];
      const weight = Math.max(0, z) * Math.sin(polar);
      sum += studio(x, y, z) * weight;
      total += weight;
    }
  }
  return sum / total;
})();

export function studioCube(): CubeTexture {
  const face = (at: (s: number, t: number) => [number, number, number]) => {
    const pixels = new ImageData(FACE, FACE);
    for (let i = 0; i < FACE * FACE; i++) {
      const [x, y, z] = at(((i % FACE) + 0.5) / FACE * 2 - 1, (Math.floor(i / FACE) + 0.5) / FACE * 2 - 1);
      const length = Math.hypot(x, y, z);
      const value = 255 * studio(x / length, y / length, z / length) ** (1 / 2.2);
      pixels.data.set([value, value, value, 255], i * 4);
    }
    const canvas = new OffscreenCanvas(FACE, FACE);
    canvas.getContext('2d')!.putImageData(pixels, 0, 0);
    return new ImageSource({ resource: canvas as unknown as HTMLCanvasElement });
  };
  return CubeTexture.from({
    label: 'studio',
    faces: {
      right: face((s, t) => [1, -t, -s]), left: face((s, t) => [-1, -t, s]),
      top: face((s, t) => [s, 1, t]), bottom: face((s, t) => [s, -1, -t]),
      front: face((s, t) => [s, -t, 1]), back: face((s, t) => [-s, -t, -1]),
    },
  });
}

/** What the engine's own material lacks: its own exposure, and the light on the edges. */
const edgeBit: ShaderBit = {
  name: 'edge',
  bindings: { material: { expose: 'f32', rim: 'f32' } },
  gpu: { fragment: { lobePostLighting: `
  finalColor *= material.expose;
  finalColor += mix(albedo, vec3<f32>(1.0), 0.35) * (material.rim * pow(1.0 - max(dot(normal, viewDir), 0.0), 3.0));
` } },
  gl: { fragment: { lobePostLighting: `
  finalColor *= material.expose;
  finalColor += mix(albedo, vec3(1.0), 0.35) * (material.rim * pow(1.0 - max(dot(normal, viewDir), 0.0), 3.0));
` } },
};

type Options = ConstructorParameters<typeof Material3D>[0] & object;

/** A material with everything that `dress` can then change without building it again. */
export const realMaterial = (options: Options) =>
  new Material3D({ ...options, emissive: { strength: 0, ...options.emissive }, clearcoat: { factor: 0, roughness: 0.06 }, extraBits: [edgeBit] });

/**
 * Gives a material its values. `mapped` when the image of metal and roughness is on it: the shine
 * then brightens or dulls that image as a whole.
 */
export function dress(material: Material3D, { surface, origin }: Part, wanted: Material, exposure: number, mapped: boolean) {
  const { shine, metal, coat, rim, glow, relief, opacity } = wanted;
  const { factors = { metal: 0, rough: 1 } } = surface ?? {};
  const mean = Math.max(0.02, (1 - (origin?.shine ?? 0)) / (factors.rough || 1));
  material.roughness = mapped ? (1 - shine) / mean : 1 - shine;
  material.metallic = mapped ? factors.metal : metal;
  material.normalScale = relief;
  material.clearcoat!.factor = coat;
  // The exposure is for the light around, and not for the light that the shape gives itself.
  material.emissive!.strength = (glow * (surface?.glow?.strength ?? 1)) / exposure;
  material.alpha = (surface?.alpha ?? 1) * opacity;
  Object.assign(material.data, { expose: exposure, rim: rim * 0.8 });
  material.update();
}
