import { AmbientLight, Camera3D, DirectionalLight, FlatMaterial, Geometry3D, Mesh3D, MeshPass, View3D } from '@pixi/3d';
import { OrbitCamera, OutlinePass, ToonMaterial } from '@pixi/3d/extras';
import { Application, Color, RenderTexture } from 'pixi.js';
import type { Part } from './shapes.ts';

const SHOT = 768;
const SHOT_BACKGROUND = 0x1d2429;
const CENTER = { x: 0, y: 50, z: 0 };
const INK = { width: 0.3, color: 0x2a1f2d };
// The toon material keeps 40 % of the ambient light. Both lights add up to 1, so that lit areas
// show exactly the colour written in the script.
const SHADE = 0.6;

/** What a picture shows: from which angle, and which part of the character. */
export interface Shot {
  yaw: number;
  pitch: number;
  y0?: number;
  y1?: number;
  x?: number;
  z?: number;
}

let current: { setParts(parts: Part[]): void; shoot(shot: Shot): Promise<Blob>; destroy(): void } | null = null;
export const getViewport = () => current;

export async function createViewport(host: HTMLElement) {
  const app = new Application();
  await app.init({ resizeTo: host, backgroundAlpha: 0, antialias: true, autoDensity: true, resolution: devicePixelRatio });
  host.appendChild(app.canvas);

  const view = new View3D({ autoResize: true });
  app.stage.addChild(view);
  const sun = new DirectionalLight({ intensity: 1 - SHADE });
  view.root.addChild(sun, new AmbientLight({ intensity: SHADE / 0.4 }));
  // The light follows the viewer: from behind, the character would otherwise be one flat shadow.
  const light = (angle: number) => {
    const a = angle + 0.35;
    sun.position.set(CENTER.x + 130 * Math.sin(a), CENTER.y + 40, CENTER.z + 130 * Math.cos(a));
    sun.lookAt(CENTER);
  };

  Object.assign(view.camera, { fov: 30, near: 1, far: 2000 });
  view.camera.position.set(70, 75, 230);
  const orbit = new OrbitCamera({ view, target: CENTER, enableDamping: true });
  const follow = () => light(Math.atan2(view.camera.position.x - CENTER.x, view.camera.position.z - CENTER.z));
  orbit.on('change', follow);
  follow();

  // A second camera takes Claude's pictures without moving the one the user is holding.
  const film = RenderTexture.create({ width: SHOT, height: SHOT, antialias: true });
  const camera = new Camera3D({ mode: 'orthographic', orthographicSize: 58, near: 1, far: 1000, renderTexture: film });
  view.root.addChild(camera);
  // The second 'outline' pass takes its ink from the OutlinePass: only one of them may define it.
  const filming = ['opaque', 'outline'].map((name) => new MeshPass({ name, camera, enabled: false }));
  view.passes = [new OutlinePass(INK), ...filming];

  let meshes: Mesh3D[] = [];
  const viewport = {
    setParts(parts: Part[]) {
      for (const mesh of meshes) {
        const { geometry, material } = mesh;
        mesh.destroy();
        geometry?.destroy();
        material?.destroy();
      }
      meshes = parts.map(({ name, color, flat, positions, normals, indices }) =>
        new Mesh3D({
          label: name,
          geometry: new Geometry3D({ positions, normals, indices }),
          material: flat
            ? new FlatMaterial({ baseColor: color })
            : new ToonMaterial({ baseColor: color, bands: 1, specularSize: -1, rimIntensity: 0 }),
          parent: view.root,
        }),
      );
    },
    async shoot({ yaw, pitch, y0 = 0, y1 = 100, x = 0, z = 0 }: Shot) {
      const [a, b] = [(yaw * Math.PI) / 180, (pitch * Math.PI) / 180];
      const target = { x, y: (y0 + y1) / 2, z };
      camera.orthographicSize = ((y1 - y0) / 2) * 1.16;
      camera.position.set(
        target.x + 400 * Math.sin(a) * Math.cos(b),
        target.y + 400 * Math.sin(b),
        target.z + 400 * Math.cos(a) * Math.cos(b),
      );
      camera.lookAt(target);
      light(a);
      for (const pass of filming) pass.enabled = true;
      app.renderer.render(app.stage);
      for (const pass of filming) pass.enabled = false;
      follow();
      const shot = app.renderer.extract.canvas({ target: film }) as HTMLCanvasElement;
      const picture = new OffscreenCanvas(SHOT, SHOT);
      const context = picture.getContext('2d')!;
      context.fillStyle = new Color(SHOT_BACKGROUND).toHex();
      context.fillRect(0, 0, SHOT, SHOT);
      context.drawImage(shot, 0, 0, SHOT, SHOT);
      return picture.convertToBlob();
    },
    destroy() {
      if (current === viewport) current = null;
      orbit.destroy();
      app.destroy({ removeView: true }, { children: true });
    },
  };
  current = viewport;
  return viewport;
}
