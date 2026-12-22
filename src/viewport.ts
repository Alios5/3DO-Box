import { Camera3D, DirectionalLight, Geometry3D, Material3D, Mesh3D, MeshPass, View3D } from '@pixi/3d';
import { OrbitCamera } from '@pixi/3d/extras';
import { Application, Color, RenderTexture } from 'pixi.js';
import type { Part } from './shapes.ts';

const SHOT = 768;
const SHOT_BACKGROUND = 0x1d2429;
const CENTER = { x: 0, y: 50, z: 0 };

let current: { setParts(parts: Part[]): void; shoot(yaw: number, pitch: number): Promise<Blob>; destroy(): void } | null = null;
export const getViewport = () => current;

export async function createViewport(host: HTMLElement) {
  const app = new Application();
  await app.init({ resizeTo: host, backgroundAlpha: 0, antialias: true, autoDensity: true, resolution: devicePixelRatio });
  host.appendChild(app.canvas);

  const view = new View3D({ autoResize: true, environment: { skyColor: 0xe6eef2, groundColor: 0x59636b, intensity: 0.7 } });
  app.stage.addChild(view);
  const sun = new DirectionalLight({ intensity: 2.2 });
  sun.position.set(60, 140, 120);
  sun.lookAt(CENTER);
  view.root.addChild(sun);

  Object.assign(view.camera, { fov: 30, near: 1, far: 2000 });
  view.camera.position.set(70, 75, 230);
  const orbit = new OrbitCamera({ view, target: CENTER, enableDamping: true });

  // A second camera takes Claude's pictures without moving the one the user is holding.
  const film = RenderTexture.create({ width: SHOT, height: SHOT, antialias: true });
  const camera = new Camera3D({ mode: 'orthographic', orthographicSize: 58, near: 1, far: 1000, renderTexture: film });
  view.root.addChild(camera);
  const filming = new MeshPass({ name: 'opaque', camera, enabled: false });
  view.passes = [filming];

  let meshes: Mesh3D[] = [];
  const viewport = {
    setParts(parts: Part[]) {
      for (const mesh of meshes) {
        const { geometry, material } = mesh;
        mesh.destroy();
        geometry?.destroy();
        material?.destroy();
      }
      meshes = parts.map(({ name, color, positions, normals, indices }) =>
        new Mesh3D({
          label: name,
          geometry: new Geometry3D({ positions, normals, indices }),
          material: new Material3D({ baseColor: color, roughness: 0.85, metallic: 0 }),
          parent: view.root,
        }),
      );
    },
    async shoot(yaw: number, pitch: number) {
      const [a, b] = [(yaw * Math.PI) / 180, (pitch * Math.PI) / 180];
      camera.position.set(
        CENTER.x + 400 * Math.sin(a) * Math.cos(b),
        CENTER.y + 400 * Math.sin(b),
        CENTER.z + 400 * Math.cos(a) * Math.cos(b),
      );
      camera.lookAt(CENTER);
      filming.enabled = true;
      app.renderer.render(app.stage);
      filming.enabled = false;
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
