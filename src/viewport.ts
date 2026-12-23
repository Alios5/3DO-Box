import {
  AmbientLight, Camera3D, Container3D, DirectionalLight, FlatMaterial, Geometry3D, Material3D, Matrix4, Mesh3D, MeshPass, PlaneGeometry, Vector3, View3D,
} from '@pixi/3d';
import { OrbitCamera, OutlinePass, ToonMaterial, TransformGizmo } from '@pixi/3d/extras';
import { Application, Color, ImageSource, Point, RendererType, RenderTexture, Texture, type WebGLRenderer } from 'pixi.js';
import { branchOf, changeOne, moveTogether, quatOf, rootsOf, turnOf, type Adjustment, type Layers, type Quat } from './adjust.ts';
import { palmOf } from './fingers.ts';
import { chosenFor, LIGHT, originOf, styleOf, type Light, type Look as Appearance } from './look.ts';
import { boundsOf as boxOf, centreOf, cross, sub, type Vec3 } from './mesh.ts';
import { dress, realMaterial, STUDIO_LIGHT, studioCube } from './real.ts';
import { back, bind, carry, createSprings, deform, drawingsOf, drawn, frameOf, limbOf, mainBone, matrices, playback, poseAt, rotate, times, type Animation, type Binding, type Bone, type Frame, type Pose, type Rig, type Side } from './rig.ts';
import type { Draft, Frame as Area, Settings, Tool } from './settings.ts';
import type { Part } from './shapes.ts';
import { VIEWS, type Silhouette, type ViewName } from './silhouette.ts';
import { speechTime } from './speech.ts';
import { speaking, type Voice } from './voice.ts';

const SHOT = 768;
const SHOT_BACKGROUND = 0x1d2429;
const CENTER = { x: 0, y: 50, z: 0 };
const INK = 0x2a1f2d;
const CLAY = '#cfc8c0';
const FOV = 30;
const HALF_FOV = Math.tan((FOV / 2) * (Math.PI / 180));
/** Distance of the camera without perspective: far enough never to enter the character. */
const FAR_AWAY = 400;
const GRID = 100;
const CELL = 10;
const IMAGE_DISTANCE = 70;
const AXES = { x: 0xe04a4a, y: 0x3fa34d, z: 0x3a88e8 };
const DEGREE = Math.PI / 180;

/** What a picture shows: from which angle, and which part of the character. */
export interface Shot {
  yaw: number;
  pitch: number;
  y0?: number;
  y1?: number;
  x?: number;
  z?: number;
  /** The shapes to show, instead of all of them. */
  only?: string[];
  /** How the skeleton stands, instead of at rest. */
  pose?: Pose;
}

/** Everything the 3D view shows. */
export interface Scene {
  parts: Part[];
  layers: Layers;
  /** The same shapes with the changes of the user, which the skeleton moves. */
  rest: Part[];
  rig: Rig;
  pose: Pose;
  /** Whether the skeleton shows and moves, instead of the shapes at rest. */
  posing: boolean;
  /** The movement to play while posing, instead of the pose. */
  playing: Animation | null;
  /** The voice being heard, which moves the mouth on top of it. */
  voice: Voice | null;
  paused: boolean;
  speed: number;
  bone: string | null;
  look: Appearance;
  /** A value being dragged on a slider. */
  draft: Draft | null;
  /** Whether the character comes from an imported model. */
  imported: boolean;
  references: Partial<Record<ViewName, { bitmap: ImageBitmap; silhouette: Silhouette }>>;
  selected: string[];
  isolated: string[] | null;
  tool: Tool;
  spin: boolean;
  settings: Settings;
  dark: boolean;
  accent: string;
}

/** Yaw and pitch of each preset, in degrees, as for a Shot. */
export const LOOKS = {
  front: [0, 0], side: [-90, 0], back: [180, 0], top: [0, 89.9], angle: [30, 15],
} satisfies Record<string, [number, number]>;
export type Look = keyof typeof LOOKS;

interface Node {
  part: Part;
  mesh: Mesh3D;
  centre: Vec3;
  half: Vec3;
  /** What its material currently shows. */
  paint: string;
  /** Whether its surface is bent by the skeleton, or changed by the face, right now. */
  bent: boolean;
  wires?: Mesh3D;
}

type Viewport = Awaited<ReturnType<typeof createViewport>>;
/** The scene on screen, and how many were asked for: one that is ready late, and already given up, must not replace it. */
let current: Viewport | null = null;
let asked = 0;
export const getViewport = () => current;

const lines = (positions: ArrayLike<number>, indices: ArrayLike<number> | undefined, color: string | number, alpha = 1) =>
  new Mesh3D({
    geometry: new Geometry3D({
      positions: new Float32Array(positions),
      indices: new Uint32Array(indices ?? Array.from({ length: positions.length / 3 }, (_, i) => i)),
      topology: 'line-list',
    }),
    material: new FlatMaterial({ baseColor: color, ...(alpha < 1 && { alphaMode: 'blend', alpha }) }),
    eventMode: 'none', castShadow: false, receiveShadow: false,
  });

function dispose(mesh: Mesh3D) {
  const { geometry, material } = mesh;
  mesh.destroy();
  geometry?.destroy();
  material?.destroy();
}

function boxLines([x, y, z]: Vec3, color: string, alpha: number) {
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((c) => [c & 1 ? x : -x, c & 2 ? y : -y, c & 4 ? z : -z]);
  return lines(corners, [0, 1, 2, 3, 4, 5, 6, 7, 0, 2, 1, 3, 4, 6, 5, 7, 0, 4, 1, 5, 2, 6, 3, 7], color, alpha);
}

/** Every edge of a shape once, just above its surface. */
function wireLines({ positions, normals, indices }: Part, centre: Vec3, color: string) {
  const count = positions.length / 3;
  const seen = new Set<number>();
  const edges: number[] = [];
  for (let t = 0; t < indices.length; t++) {
    const [a, b] = [indices[t], indices[t % 3 === 2 ? t - 2 : t + 1]];
    const key = Math.min(a, b) * count + Math.max(a, b);
    if (seen.has(key)) continue;
    seen.add(key);
    edges.push(a, b);
  }
  return lines(positions.map((v, i) => v - centre[i % 3] + normals[i] * 0.05), edges, color);
}

/** A bone as eight faces, thick near its joint, with its joint at the origin. */
function boneMesh({ at, to }: Bone) {
  const [x, y, z] = [0, 1, 2].map((k) => to[k] - at[k]);
  const size = Math.hypot(x, y, z);
  const width = Math.min(1.1, size * 0.14);
  const seed: Vec3 = Math.abs(y) < size * 0.9 ? [0, 1, 0] : [0, 0, 1];
  const side = cross([x / size, y / size, z / size], seed);
  const long = Math.hypot(...side);
  const a = side.map((v) => (v / long) * width) as Vec3;
  const b = cross([x / size, y / size, z / size], a);
  const ring = [a, b, a.map((v) => -v), b.map((v) => -v)].flatMap((v) => [x * 0.16 + v[0], y * 0.16 + v[1], z * 0.16 + v[2]]);
  return new Mesh3D({
    geometry: new Geometry3D({
      positions: new Float32Array([0, 0, 0, ...ring, x, y, z]),
      indices: new Uint32Array([1, 2, 3, 4].flatMap((v) => [0, v, (v % 4) + 1, 5, (v % 4) + 1, v])),
    }),
    material: new FlatMaterial({ baseColor: 0xffffff, alphaMode: 'blend', alpha: 0.5, doubleSided: true }),
    eventMode: 'none', castShadow: false, receiveShadow: false, renderOrder: 10,
  });
}

export async function createViewport(
  host: HTMLElement,
  on: {
    /** With `adding`, to choose it on top of the others, or to leave it out. */
    select(id: string | null, adding: boolean): void;
    /** The frame that the user is drawing, then null and the shapes inside it. */
    frame(area: Area | null, inside?: string[]): void;
    /** Returns false when nothing changes. */
    arrange(layers: Layers): boolean;
    selectBone(id: string | null, x: number, y: number): void;
    pose(pose: Pose): void;
  },
) {
  const turn = ++asked;
  const app = new Application();
  await app.init({ resizeTo: host, backgroundAlpha: 0, antialias: true, autoDensity: true, resolution: devicePixelRatio });
  host.appendChild(app.canvas);
  if (app.renderer.type === RendererType.WEBGL) {
    // A picture is drawn upside down, which swaps the front and the back of triangles. PixiJS 8.24 puts that
    // right only once something hides its back faces: until then, shapes with two sides are lit from behind.
    const { state, renderTarget } = app.renderer as WebGLRenderer;
    renderTarget.onRenderTargetChange.add({
      onRenderTargetChange: () => state.setFrontFace((state as unknown as { _frontFace: boolean })._frontFace),
    });
  }

  const view = new View3D({ autoResize: true, environment: studioCube(), shadowQuality: 'high', shadowFilter: 'pcf-high' });
  app.stage.addChild(view);
  const sun = new DirectionalLight();
  const around = new AmbientLight();
  let scene: Scene | null = null;
  // Whatever only helps the user: Claude's pictures leave it out.
  const helpers = new Container3D({ eventMode: 'none' });
  view.root.addChild(sun, around, helpers);
  const lightOf = (): Light => ({ ...LIGHT, ...scene?.look.light, ...scene?.draft?.light });
  // The light follows the viewer: from behind, the character would otherwise be one flat shadow.
  const light = (angle: number) => {
    const { angle: side, height } = lightOf();
    const [a, b] = [angle + side * DEGREE, height * DEGREE];
    sun.position.set(CENTER.x + 136 * Math.sin(a) * Math.cos(b), CENTER.y + 136 * Math.sin(b), CENTER.z + 136 * Math.cos(a) * Math.cos(b));
    sun.lookAt(CENTER);
  };

  const eye = view.camera;
  Object.assign(eye, { fov: FOV, near: 1, far: 3000 });
  eye.position.set(120, 100, 240);
  const orbit = new OrbitCamera({
    view, target: CENTER, enableDamping: true, dampingFactor: 0.12, minDistance: 6, maxDistance: 1200, minZoom: 0.1, maxZoom: 40,
  });
  const follow = () => light(Math.atan2(eye.position.x - orbit.target.x, eye.position.z - orbit.target.z));
  orbit.on('change', follow);

  // A second camera takes Claude's pictures without moving the one the user is holding.
  const film = RenderTexture.create({ width: SHOT, height: SHOT, antialias: true });
  const camera = new Camera3D({ mode: 'orthographic', orthographicSize: 58, near: 1, far: 1000, renderTexture: film });
  view.root.addChild(camera);
  let outline = new OutlinePass({ width: LIGHT.ink, color: INK });
  let ink: number = LIGHT.ink;
  // The second 'outline' pass takes its ink from the OutlinePass: only one of them may define it.
  const filming = ['opaque', 'outline', 'transparent'].map((name) => new MeshPass({ name, camera, enabled: false }));
  view.passes = [outline, ...filming];

  const gizmo = new TransformGizmo({ view, colors: AXES, size: 90 });

  let nodes = new Map<string, Node>();
  let boxes: Mesh3D[] = [];
  let grid: Mesh3D[] = [];
  let images: Mesh3D[] = [];
  /** The images that cover an imported model, on the graphics card. */
  const skins = { toon: new Map<ImageBitmap, Texture>(), real: new Map<ImageBitmap, Texture>() };
  const skinOf = (bitmap: ImageBitmap | undefined, style: 'toon' | 'real') => {
    if (!bitmap) return undefined;
    let texture = skins[style].get(bitmap);
    if (!texture) {
      // The toon material takes the colours of an image as amounts of light. The first format makes the graphics
      // card turn them into that, or else they would look washed out. The other materials do it themselves.
      const format = style === 'toon' ? 'rgba8unorm-srgb' : 'rgba8unorm';
      texture = new Texture({ source: new ImageSource({ resource: bitmap, format, autoGenerateMipmaps: true, addressMode: 'repeat' }) });
      skins[style].set(bitmap, texture);
    }
    return texture;
  };
  /** Half of the height seen without perspective, at zoom 1. */
  let span = 60;

  const aspect = () => app.screen.width / Math.max(1, app.screen.height);
  const fit = () => {
    if (eye.mode === 'orthographic') eye.orthographicSize = span * aspect();
  };
  const watcher = new ResizeObserver(() => {
    app.resize();
    fit();
  });
  watcher.observe(host);

  /** Moves the camera to look at a point, showing `half` units above and below it. */
  const aim = (target: Vector3, half: number) => {
    const back = eye.position.clone().subtract(orbit.target).normalize();
    const needed = half * Math.max(1, 1 / aspect());
    span = needed;
    eye.zoom = 1;
    fit();
    orbit.target.copyFrom(target);
    eye.position.copyFrom(back.multiplyScalar(eye.mode === 'orthographic' ? FAR_AWAY : needed / HALF_FOV).add(target));
    orbit.update();
  };

  /** Turns the camera around what it looks at, in degrees. */
  const turnTo = (yaw: number, pitch: number) => {
    // Ends the previous move at once, so that two quick clicks don't add up.
    orbit.enableDamping = false;
    orbit.rotate(0, 0);
    orbit.enableDamping = true;
    const around = orbit.azimuthAngle - yaw * DEGREE;
    orbit.rotate(Math.atan2(Math.sin(around), Math.cos(around)), orbit.polarAngle - (90 - pitch) * DEGREE);
  };

  const setProjection = (mode: Settings['projection']) => {
    if (eye.mode === mode) return;
    const half = eye.mode === 'orthographic' ? span / eye.zoom : orbit.distance * HALF_FOV;
    eye.mode = mode;
    aim(orbit.target.clone(), half / Math.max(1, 1 / aspect()));
  };

  const adjustmentOf = (id: string) => scene?.layers[id] ?? {};

  /** Puts a shape where its adjustment says. A layer is a child of the shape it is laid on. */
  const place = ({ part, mesh, centre }: Node, { move = [0, 0, 0], turn, scale = [1, 1, 1] }: Adjustment) => {
    const base = part.on ? nodes.get(part.on)?.centre ?? [0, 0, 0] : [0, 0, 0];
    mesh.position.set(centre[0] - base[0] + move[0], centre[1] - base[1] + move[1], centre[2] - base[2] + move[2]);
    const [x, y, z, w] = quatOf(turn);
    mesh.quaternion.set(x, y, z, w);
    mesh.scale.set(...scale);
  };

  // --- The skeleton
  /** What each shape follows. Worked out when the skeleton first needs it. */
  let bindings = new WeakMap<Part, Binding>();
  let springs = createSprings([]);
  let skeleton: Mesh3D[] = [];
  /** What the handles hold when they move a bone. */
  const joint = new Container3D({ eventMode: 'none' });
  /** What they hold when they move several shapes at once, and where it was at first. */
  const hub = new Container3D({ eventMode: 'none' });
  const start = new Vector3();
  view.root.addChild(joint, hub);
  /** The pose while a handle is being dragged. */
  let dragged: Pose | null = null;
  /** The bones as they show right now, springs included. */
  let frame: Frame | null = null;
  let stale = false;
  /** Seconds since the animation started. */
  let clock = 0;
  const poseNow = () => {
    const pose = scene?.playing ? poseAt(scene.playing, playback(scene.playing, clock).time) : dragged ?? scene?.pose ?? {};
    return scene?.voice ? speaking(pose, scene.voice, drawingsOf(scene.rest), speechTime()) : pose;
  };

  const bindingOf = (rest: Part): Binding => {
    let found = bindings.get(rest);
    if (!found) bindings.set(rest, (found = bind(rest, scene!.rig.bones, rest.bones)));
    return found;
  };
  /** A shape tied to a single bone by its script only turns with it: its surface never changes. */
  const stiff = (part: Part) => part.bones?.length === 1;

  const write = ({ mesh: { geometry } }: Node, fill: (positions: Float32Array, normals: Float32Array) => void) => {
    const positions = geometry.positions as Float32Array;
    fill(positions, geometry.normals as Float32Array);
    for (const name of ['aPosition', 'aNormal']) geometry.attributes[name].buffer.update();
    // A click only looks at the triangles inside this box.
    const [low, high] = boxOf({ positions });
    geometry.bounds3D.set({ x: low[0], y: low[1], z: low[2] }, { x: high[0], y: high[1], z: high[2] });
  };
  const unbend = (node: Node) => {
    if (node.bent) write(node, (positions, normals) => {
      positions.set(node.part.positions.map((v, i) => v - node.centre[i % 3]));
      normals.set(node.part.normals);
    });
    node.bent = false;
  };
  /** Shows the expression of the face on a shape that keeps its place: rigid, or drawn on a rigid one. */
  const express = (node: Node, amounts: Frame['amounts']) => {
    const { part, centre } = node;
    const now = drawn(part, amounts);
    if (now === part) return unbend(node);
    write(node, (positions, normals) => {
      for (let i = 0; i < positions.length; i++) positions[i] = now.positions[i] - centre[i % 3];
      normals.set(now.normals);
    });
    node.bent = true;
  };

  /** Puts every shape where the bones say, or back at rest. */
  const stand = (now: Frame | null) => {
    if (!scene) return;
    const { rig: { bones }, rest } = scene;
    const moves = now && matrices(bones, now);
    const shown = new Map(moves ? rest.map((p) => [p.id, p]) : []);
    const solid = new Map<string, number>();
    for (const node of nodes.values()) {
      const { id, on: below } = node.part;
      const a = adjustmentOf(id);
      const part = shown.get(id);
      if (!now || !moves || !part) {
        unbend(node);
        place(node, a);
        continue;
      }
      const binding = bindingOf(part);
      // A drawing on a rigid shape is already carried by it.
      if (below !== undefined && solid.has(below)) {
        solid.set(id, solid.get(below)!);
        express(node, now.amounts);
        place(node, a);
      } else if (below === undefined && 'bone' in binding) {
        express(node, now.amounts);
        solid.set(id, binding.bone);
        const [move, turn] = [a.move ?? [0, 0, 0], now.turns[binding.bone]];
        node.mesh.position.set(...carry(now, bones, binding.bone, [0, 1, 2].map((k) => node.centre[k] + move[k]) as Vec3));
        node.mesh.quaternion.set(...times(turn, quatOf(a.turn)));
        node.mesh.scale.set(...(a.scale ?? [1, 1, 1]));
      } else {
        write(node, (positions, normals) => deform(drawn(part, now.amounts), binding, moves, positions, normals));
        node.bent = true;
        node.mesh.position.set(0, 0, 0);
        node.mesh.quaternion.set(0, 0, 0, 1);
        node.mesh.scale.set(1, 1, 1);
      }
    }
    bones.forEach((_, i) => {
      if (!now || !skeleton[i]) return;
      skeleton[i].position.set(...now.points[i]);
      skeleton[i].quaternion.set(...now.turns[i]);
    });
  };

  /** The character stays in place when it walks: the ground goes by under its feet. */
  const slideGround = () => {
    const { playing } = scene!;
    if (grid.length) grid[0].position.z = playing ? -((playing.travel * playback(playing, clock).time) / playing.duration) % CELL : 0;
  };

  const animate = (seconds: number) => {
    if (!scene?.posing) return;
    const { playing, voice, paused, speed } = scene;
    const running = (playing || voice) && !paused;
    if (!running && !stale && springs.calm) return;
    stale = false;
    if (running && playing) {
      const { round } = playback(playing, clock);
      clock += seconds * speed;
      // Back at the start of a movement that doesn't loop, nothing should swing from the jump.
      if (playback(playing, clock).round !== round) springs.reset();
      slideGround();
    }
    frame = springs.step(poseNow(), seconds);
    stand(frame);
  };
  app.ticker.add(({ deltaMS }) => animate(deltaMS / 1000));

  const buildSkeleton = ({ rig: { bones } }: Scene) => {
    skeleton.forEach(dispose);
    skeleton = bones.map(boneMesh);
    // The bones show through the body.
    for (const mesh of skeleton) mesh.material.state.depthTest = false;
    if (skeleton.length) helpers.addChild(...skeleton);
    bindings = new WeakMap();
    springs = createSprings(bones);
    frame = null;
    dragged = null;
  };

  /** Shows the bones, and puts the handles on the chosen one. */
  const showSkeleton = () => {
    const { posing, playing, voice, rig: { bones }, tool, accent, dark } = scene!;
    const chosen = playing ? -1 : bones.findIndex((b) => b.id === scene!.bone);
    skeleton.forEach((mesh, i) => {
      mesh.visible = posing && !playing && !voice;
      const material = mesh.material as FlatMaterial;
      material.baseColor = i === chosen ? accent : dark ? 0xffffff : 0x303030;
      material.alpha = i === chosen ? 0.9 : 0.4;
    });
    if (!posing) return;
    if (chosen >= 0) {
      const still = frameOf(bones, poseNow());
      joint.position.set(...still.points[chosen]);
      joint.quaternion.set(...still.turns[chosen]);
    }
    gizmo.target = chosen >= 0 && (tool === 'rotate' || tool === 'translate') ? joint : null;
    if (tool === 'rotate' || tool === 'translate') gizmo.mode = tool;
  };

  /** The pose once the handles have moved the chosen bone. */
  const held = (): Pose | null => {
    const { rig: { bones }, bone, pose } = scene!;
    const i = bones.findIndex((b) => b.id === bone);
    if (i < 0) return null;
    const { id, parent } = bones[i];
    const still = frameOf(bones, pose);
    const { position: p, quaternion: q } = joint;
    if (gizmo.mode === 'rotate') {
      const turn = parent < 0 ? ([q.x, q.y, q.z, q.w] as Quat) : times(back(still.turns[parent]), [q.x, q.y, q.z, q.w]);
      return { ...pose, [id]: { ...pose[id], turn: turnOf(turn) } };
    }
    if (limbOf(bones, i)) return { ...pose, [id]: { ...pose[id], reach: [p.x, p.y, p.z] } };
    const from = parent < 0 ? bones[i].at : carry(still, bones, parent, bones[i].at);
    const move = rotate(parent < 0 ? [0, 0, 0, 1] : back(still.turns[parent]), [p.x - from[0], p.y - from[1], p.z - from[2]]);
    return { ...pose, [id]: { ...pose[id], move } };
  };

  /** The adjustment that a mesh moved by the handles stands for. */
  const read = ({ part, mesh, centre }: Node): Adjustment => {
    const base = part.on ? nodes.get(part.on)?.centre ?? [0, 0, 0] : [0, 0, 0];
    const { position: p, quaternion: q, scale: s } = mesh;
    return {
      move: [p.x - centre[0] + base[0], p.y - centre[1] + base[1], p.z - centre[2] + base[2]],
      turn: turnOf([q.x, q.y, q.z, q.w] as Quat),
      scale: [s.x, s.y, s.z].map((v) => Math.max(0.01, Math.abs(v))) as Vec3,
    };
  };

  const styleNow = () => styleOf(scene?.look ?? {}, scene?.imported ?? false);

  /** What a shape is made of now, with the value being dragged. */
  const materialOf = (part: Part) => {
    const { look = {}, draft, settings } = scene!;
    const mine = draft && (draft.id === part.id || (settings.symmetry && draft.id && part.twin === draft.id));
    const all = draft && draft.id === null ? { ...look, material: { ...look.material, ...draft.material } } : look;
    const chosen = chosenFor(part, all, { ...adjustmentOf(part.id).material, ...(mine && draft.material) });
    return { chosen, wanted: { ...originOf(part, styleNow()), ...chosen } };
  };

  /**
   * Both styles share the light between the studio, or what surrounds a drawing, and the sun, so that a matt
   * surface in full light shows its own colour.
   */
  const illuminate = (real: boolean) => {
    const { power, contrast, shadows } = lightOf();
    // The realistic light is written from the studio, that nothing can dim: `exposureNow` does it.
    sun.intensity = real ? (Math.PI * STUDIO_LIGHT * contrast) / (1 - contrast) : contrast * power;
    // The toon material keeps 40 % of the ambient light.
    around.intensity = real ? 0 : ((1 - contrast) * power) / 0.4;
    sun.castShadow = real && shadows;
  };
  const exposureNow = () => {
    const { power, contrast } = lightOf();
    return (power * (1 - contrast)) / STUDIO_LIGHT;
  };
  const showInk = (on: boolean) => {
    const width = lightOf().ink;
    if (width !== ink && width > 0) {
      ink = width;
      const old = outline;
      outline = new OutlinePass({ width, color: INK });
      view.passes = [outline, ...filming];
      old.destroy();
    }
    outline.enabled = on && width > 0;
  };

  const paint = (node: Node, shading: Settings['shading']) => {
    const { part, mesh } = node;
    const { surface } = part;
    const recoloured = adjustmentOf(part.id).color;
    const color = recoloured ?? part.color;
    const wires = shading === 'wire';
    const style = shading === 'final' ? styleNow() : 'toon';
    const { chosen, wanted } = materialOf(part);
    const { maps } = surface ?? {};
    // Choosing how much metal there is takes the place of the image that says it.
    const mapped = Boolean(maps?.gloss) && chosen.metal === undefined;
    const mode = shading === 'final' && wanted.opacity < 1 ? 'blend' : surface && !recoloured ? surface.mode : 'opaque';
    const key = `${shading} ${style} ${color} ${surface && !recoloured} ${mode} ${mapped} ${wires && scene?.dark} ${wires && scene?.accent}`;
    const finish = () => {
      if (shading !== 'final') return;
      if (mesh.material instanceof Material3D) dress(mesh.material, part, wanted, exposureNow(), mapped);
      else {
        mesh.material.alpha = (surface && !recoloured ? surface.alpha : 1) * wanted.opacity;
        if (mesh.material instanceof ToonMaterial) {
          Object.assign(mesh.material.data, { specularSize: wanted.shine * 0.07 - 0.02, rimPower: 3, rimIntensity: wanted.rim * 0.8 });
          mesh.material.update();
        }
      }
    };
    if (node.paint === key) return finish();
    node.paint = key;
    const old = mesh.material;
    if (wires) mesh.material = new FlatMaterial({ baseColor: scene?.dark ? 0x1f1f1f : 0xf2f2f2 });
    else {
      const worn = shading === 'final' && !recoloured ? surface : undefined;
      const common = {
        baseColor: shading === 'clay' ? CLAY : worn?.tint ?? color, alphaMode: mode, alphaCutoff: worn?.cutoff, doubleSided: surface?.doubleSided,
        baseColorTexture: skinOf(worn?.bitmap, style), vertexColors: Boolean(worn?.colors),
      };
      if (style === 'real') {
        const own = surface?.glow;
        mesh.material = realMaterial({
          ...common,
          metallicRoughnessTexture: mapped ? skinOf(maps?.gloss, 'real') : undefined,
          normalTexture: skinOf(maps?.relief, 'real'), occlusionTexture: skinOf(maps?.shade, 'real'),
          // Without a light of its own in the file, a shape glows in its own colours.
          emissive: { color: own?.color ?? common.baseColor, texture: skinOf(own ? maps?.glow : worn?.bitmap, 'real') },
        });
      } else if (part.flat && !part.shaded) mesh.material = new FlatMaterial(common);
      else mesh.material = new ToonMaterial({ ...common, outline: mode === 'opaque' && !part.flat, bands: shading === 'clay' ? 5 : 1, specularSize: -1, rimIntensity: 0 });
    }
    finish();
    old?.destroy();
    if (node.wires) dispose(node.wires);
    node.wires = wires ? wireLines(part, node.centre, scene?.accent ?? '#c78800') : undefined;
    if (node.wires) mesh.addChild(node.wires);
  };

  const build = ({ parts, rig }: Scene) => {
    gizmo.cancel();
    gizmo.target = null;
    boxes.forEach(dispose);
    boxes = [];
    for (const { mesh, wires } of [...nodes.values()].reverse()) {
      if (wires) dispose(wires);
      dispose(mesh);
    }
    nodes = new Map();
    const byId = new Map(parts.map((p) => [p.id, p]));
    const bends = (part: Part) => rig.bones.length > 0 && (Boolean(part.keys) || !(stiff(part) && (part.on === undefined || stiff(byId.get(part.on)!))));
    for (const part of parts) {
      const centre = centreOf(part);
      const half: Vec3 = [0, 0, 0];
      const positions = part.positions.map((v, i) => {
        const local = v - centre[i % 3];
        half[i % 3] = Math.max(half[i % 3], Math.abs(local));
        return local;
      });
      const mesh = new Mesh3D({
        label: part.id,
        geometry: new Geometry3D({
          positions, normals: part.normals.slice(), indices: part.indices, uvs: part.surface?.uvs, colors: part.surface?.colors,
          // Only these can bend while they show.
          ...(bends(part) && { dynamic: true, quantizeNormals: false }),
        }),
        material: new FlatMaterial(),
        eventMode: 'static', castShadow: !part.flat,
        parent: (part.on && nodes.get(part.on)?.mesh) || view.root,
      });
      mesh.hitVolume = 'geometry';
      nodes.set(part.id, { part, mesh, centre, half, paint: '', bent: false });
    }
    const worn = new Set(parts.flatMap(({ surface }) => [surface?.bitmap, ...Object.values(surface?.maps ?? {})]));
    for (const all of Object.values(skins)) {
      for (const [bitmap, texture] of all) {
        if (worn.has(bitmap)) continue;
        texture.destroy(true);
        all.delete(bitmap);
      }
    }
  };

  const showGrid = (dark: boolean) => {
    grid.forEach(dispose);
    const thin: number[] = [];
    for (let i = -GRID; i <= GRID; i += CELL) {
      if (i) thin.push(i, 0, -GRID, i, 0, GRID, -GRID, 0, i, GRID, 0, i);
    }
    grid = [
      lines(thin, undefined, dark ? 0xffffff : 0x000000, dark ? 0.2 : 0.16),
      lines([-GRID, 0, 0, GRID, 0, 0], undefined, AXES.x),
      lines([0, 0, -GRID, 0, 0, GRID], undefined, AXES.z),
    ];
    helpers.addChild(...grid);
  };

  const showImages = ({ references, settings }: Scene) => {
    for (const mesh of images) {
      const texture = mesh.material.textures.baseColor as Texture | undefined;
      dispose(mesh);
      texture?.destroy(true);
    }
    images = [];
    if (settings.images === 'off') return;
    const side = settings.images === 'front' ? 1 : -1;
    const yaw = { front: 0, side: -90, back: 180 };
    images = VIEWS.flatMap((name) => {
      const ref = references[name];
      if (!ref) return [];
      const { width, height, scale, axis, bottom } = ref.silhouette;
      const angle = yaw[name] * DEGREE;
      const mesh = new Mesh3D({
        geometry: new PlaneGeometry({ width: width / scale, height: height / scale, flipV: true }),
        material: new FlatMaterial({ baseColorTexture: Texture.from(ref.bitmap, true), alphaMode: 'blend', alpha: settings.opacity }),
        eventMode: 'none', castShadow: false, receiveShadow: false,
      });
      const right = (width / 2 - axis) / scale;
      mesh.position.set(
        right * Math.cos(angle) + side * IMAGE_DISTANCE * Math.sin(angle),
        (bottom - height / 2) / scale,
        -right * Math.sin(angle) + side * IMAGE_DISTANCE * Math.cos(angle),
      );
      mesh.quaternion.set(0, Math.sin(angle / 2), 0, Math.cos(angle / 2));
      return [mesh];
    });
    if (images.length) helpers.addChild(...images);
  };

  const isolatedWith = (id: string) => {
    const only = scene?.isolated;
    if (!only?.some((o) => nodes.has(o))) return true;
    return only.some((o) => id === o || nodes.get(id)?.part.on === o || nodes.get(o)?.part.on === id);
  };

  const showing = ({ part, mesh }: Node) => mesh.visible && (!part.on || Boolean(nodes.get(part.on)?.mesh.visible));

  const refresh = () => {
    if (!scene) return;
    const { settings, selected, tool, posing } = scene;
    // The edges of the triangles would have to be drawn again for each move.
    const shading = posing && settings.shading === 'wire' ? 'clay' : settings.shading;
    const real = shading === 'final' && styleNow() === 'real';
    illuminate(real);
    follow();
    for (const node of nodes.values()) {
      const { id } = node.part;
      const a = adjustmentOf(id);
      paint(node, shading);
      node.mesh.visible = !a.hidden && !a.removed && isolatedWith(id);
    }
    if (posing) frame ??= springs.step(poseNow(), 0);
    stand(posing ? frame : null);
    stale = posing;
    helpers.visible = true;
    showInk(!real && shading !== 'wire');
    showSkeleton();
    const chosen = posing ? [] : selected.flatMap((id) => nodes.get(id) ?? []).filter(showing);
    if (!posing) {
      const roots = rootsOf(scene.rest, scene.layers, chosen.map((n) => n.part.id));
      if (roots.length > 1) {
        // The middle of the centres, unlike that of the box around them, stays the same when they turn.
        start.set(0, 0, 0);
        for (const id of roots) start.addScaledVector(nodes.get(id)!.mesh.getGlobalPosition(), 1 / roots.length);
        hub.position.copyFrom(start);
        hub.quaternion.set(0, 0, 0, 1);
        hub.scale.set(1, 1, 1);
      }
      gizmo.target = tool === 'select' || !roots.length ? null : roots.length > 1 ? hub : nodes.get(roots[0])!.mesh;
      if (tool !== 'select') gizmo.mode = tool;
    }
    boxes.forEach(dispose);
    boxes = chosen.map(({ mesh, half }) => mesh.addChild(boxLines(half.map((v) => v + 0.4) as Vec3, scene!.accent, chosen.length > 8 ? 0.35 : 1)));
  };

  /** The adjustments once the handles have moved what is chosen, along with whatever follows it. */
  const arranged = (): Layers => {
    const { parts, layers, selected, settings: { symmetry } } = scene!;
    if (gizmo.target !== hub) return changeOne(parts, layers, gizmo.target!.label!, read(nodes.get(gizmo.target!.label!)!), symmetry);
    const { position: p, quaternion: q, scale: s } = hub;
    const edit: Adjustment = {
      move: [p.x - start.x, p.y - start.y, p.z - start.z],
      turn: turnOf([q.x, q.y, q.z, q.w]),
      scale: [s.x, s.y, s.z].map((v) => Math.max(0.01, Math.abs(v))) as Vec3,
    };
    return moveTogether(parts, layers, selected.filter((id) => nodes.has(id) && showing(nodes.get(id)!)), [start.x, start.y, start.z], edit, symmetry);
  };

  gizmo.on('change', () => {
    if (scene?.posing) {
      dragged = held();
      stale = true;
      return;
    }
    if (!scene || !gizmo.target) return;
    const next = arranged();
    for (const node of nodes.values()) {
      if (node.mesh !== gizmo.target) place(node, next[node.part.id] ?? {});
    }
  });
  gizmo.on('end', () => {
    if (scene?.posing) {
      const pose = dragged;
      dragged = null;
      if (pose) on.pose(pose);
      // A hand pulled too far away leaves the handles there.
      return refresh();
    }
    if (scene && gizmo.target && !on.arrange(arranged())) refresh();
  });

  /** The shapes that show entirely inside a part of the screen. */
  const inside = ({ left, top, right, bottom }: Area): string[] => {
    const matrix = new Matrix4();
    const [world, seen] = [new Vector3(), new Point()];
    const found = [...nodes.values()].filter((node) => {
      if (!showing(node)) return false;
      const p = node.mesh.geometry.positions as Float32Array;
      node.mesh.getGlobalTransform(matrix);
      const step = 3 * Math.max(1, Math.floor(p.length / 3 / 300));
      for (let i = 0; i < p.length; i += step) {
        world.set(p[i], p[i + 1], p[i + 2]).applyAffineMatrix4(matrix);
        const at = view.worldToScreen(world, seen);
        if (!at || at.x < left || at.x > right || at.y < top || at.y > bottom) return false;
      }
      return true;
    }).map((n) => n.part);
    const ids = new Set(found.map((p) => p.id));
    // What is drawn on a chosen shape goes with it.
    return found.filter((p) => !p.on || !ids.has(p.on)).map((p) => p.id);
  };

  /** Follows the mouse until its button is released, to choose everything inside a frame. */
  let endFrame: (() => void) | null = null;
  const drawFrame = () => {
    endFrame?.();
    const [x, y] = [pressed.x, pressed.y];
    let area: Area | null = null;
    orbit.enabled = false;
    const onMove = (e: PointerEvent) => {
      const corner = app.canvas.getBoundingClientRect();
      const [a, b] = [e.clientX - corner.left, e.clientY - corner.top];
      if (!area && Math.hypot(a - x, b - y) < 6) return;
      area = { left: Math.min(a, x), top: Math.min(b, y), right: Math.max(a, x), bottom: Math.max(b, y) };
      on.frame(area);
    };
    const stop = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', stop);
      orbit.enabled = true;
      endFrame = null;
      if (area) on.frame(null);
    };
    const onUp = () => {
      const last = area;
      stop();
      if (last) on.frame(null, inside(last));
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', stop);
    endFrame = stop;
  };

  // A click selects; the end of a drag that turned the camera doesn't.
  const pressed = new Point();
  view.on('pointerdowncapture', (e) => {
    pressed.copyFrom(e.global);
    if (e.button === 0 && e.shiftKey && scene?.tool === 'select' && !scene.posing) drawFrame();
  });
  view.on('pointertap', (e) => {
    if (e.button !== 0 || Math.hypot(e.global.x - pressed.x, e.global.y - pressed.y) >= 6) return;
    if (!scene?.posing) return on.select(e.target3D?.label || null, e.ctrlKey || e.shiftKey || e.metaKey);
    if (scene.playing) return;
    // The bone that moves the place that was clicked.
    const part = scene.rest.find((p) => p.id === e.target3D?.label);
    const { x, y } = e.global;
    if (!part) return on.selectBone(null, x, y);
    on.selectBone(scene.rig.bones[mainBone(bindingOf(part), part.indices[(e.hit3D?.triangleIndex ?? 0) * 3])]?.id ?? null, x, y);
  });

  const corner = new Vector3();
  const boundsOf = (list: Node[]) => {
    const low = new Vector3(Infinity, Infinity, Infinity);
    const high = new Vector3(-Infinity, -Infinity, -Infinity);
    const matrix = new Matrix4();
    for (const { mesh, half: [x, y, z] } of list) {
      mesh.getGlobalTransform(matrix);
      for (let c = 0; c < 8; c++) {
        corner.set(c & 1 ? x : -x, c & 2 ? y : -y, c & 4 ? z : -z).applyAffineMatrix4(matrix);
        low.set(Math.min(low.x, corner.x), Math.min(low.y, corner.y), Math.min(low.z, corner.z));
        high.set(Math.max(high.x, corner.x), Math.max(high.y, corner.y), Math.max(high.z, corner.z));
      }
    }
    return { low, high };
  };

  /** One picture of the finished character: no grid, no handles. Hidden shapes show, unless "asSeen". */
  const photograph = async ({ yaw, pitch, y0 = 0, y1 = 100, x = 0, z = 0, only, pose }: Shot, size: number, background?: number, asSeen = false) => {
    const [a, b] = [yaw * DEGREE, pitch * DEGREE];
    const target = { x, y: (y0 + y1) / 2, z };
    camera.orthographicSize = ((y1 - y0) / 2) * 1.16;
    camera.position.set(
      target.x + 400 * Math.sin(a) * Math.cos(b),
      target.y + 400 * Math.sin(b),
      target.z + 400 * Math.cos(a) * Math.cos(b),
    );
    camera.lookAt(target);
    const real = styleNow() === 'real';
    illuminate(real);
    light(a);
    film.resize(size, size);
    for (const node of nodes.values()) {
      paint(node, 'final');
      const { id, on: below } = node.part;
      if (!asSeen) node.mesh.visible = !adjustmentOf(id).removed && (!only || only.includes(id) || Boolean(below && only.includes(below)));
    }
    if (!asSeen) stand(pose && Object.keys(pose).length ? frameOf(scene!.rig.bones, pose) : null);
    helpers.visible = false;
    showInk(!real);
    for (const box of boxes) box.visible = false;
    gizmo.root.visible = false;
    for (const pass of filming) pass.enabled = true;
    app.renderer.render(app.stage);
    for (const pass of filming) pass.enabled = false;
    const shot = app.renderer.extract.canvas({ target: film }) as HTMLCanvasElement;
    const picture = new OffscreenCanvas(size, size);
    const context = picture.getContext('2d')!;
    if (background !== undefined) {
      context.fillStyle = new Color(background).toHex();
      context.fillRect(0, 0, size, size);
    }
    context.drawImage(shot, 0, 0, size, size);
    // The user's view comes back before the screen has time to show the other one.
    if (!gizmo.dragging) refresh();
    else if (scene?.posing) stand(frame);
    gizmo.update();
    follow();
    app.renderer.render(app.stage);
    return picture;
  };

  const viewport = {
    update(next: Scene) {
      const last = scene;
      scene = next;
      if (next.parts !== last?.parts || next.rig !== last.rig) {
        build(next);
        buildSkeleton(next);
      }
      if (next.posing !== last?.posing || next.playing !== last.playing) {
        // A new version of the same movement goes on from where it was.
        if (!next.playing || !last?.playing || next.rig === last.rig) clock = 0;
        springs.reset();
        frame = null;
      }
      const { settings } = next;
      if (next.dark !== last?.dark) showGrid(next.dark);
      for (const mesh of grid) mesh.visible = settings.grid;
      slideGround();
      if (next.references !== last?.references || settings.images !== last.settings.images || settings.opacity !== last.settings.opacity) {
        showImages(next);
      }
      setProjection(settings.projection);
      orbit.autoRotate = next.spin;
      gizmo.space = settings.space;
      gizmo.colors = { active: next.accent };
      gizmo.translationSnap = settings.snap ? 1 : null;
      gizmo.rotationSnap = settings.snap ? 15 * DEGREE : null;
      gizmo.scaleSnap = settings.snap ? 0.1 : null;
      if (!gizmo.dragging) refresh();
    },
    look(name: Look) {
      turnTo(...LOOKS[name]);
    },
    /** The back of a hand, as large as possible. */
    lookAtHand(points: Side, side: 'left' | 'right') {
      const [x, y, z] = palmOf(points, side).map((v) => -v);
      const tips = Object.values(points.hand ?? {}).map((f) => f[1]);
      const far = tips.length ? Math.max(...tips.map((p) => Math.hypot(...sub(p, points.wrist)))) : 12;
      const middle = tips.length ? tips.reduce((sum, p) => sum.add(new Vector3(...p).multiplyScalar(1 / tips.length)), new Vector3()) : new Vector3(...points.wrist);
      // Almost from above, the camera keeps the front of the character at the bottom.
      turnTo(Math.abs(y) > 0.8 ? 0 : Math.atan2(x, z) / DEGREE, Math.max(-89.9, Math.min(89.9, Math.abs(y) > 0.8 ? 90 * Math.sign(y) : Math.asin(y) / DEGREE)));
      aim(middle.add(new Vector3(...points.wrist)).multiplyScalar(0.5), far * 0.75);
    },
    /** Where a point of the scene shows, in pixels from the corner of the scene, or null behind the camera. */
    toScreen: ([x, y, z]: Vec3) => view.worldToScreen({ x, y, z }, new Point()),
    /** Where a point goes when it is dragged to a place of the scene: it stays as far from the camera. */
    pull(point: Vec3, x: number, y: number): Vec3 {
      const { origin: o, direction: d } = view.screenToRay({ x, y });
      const [nx, ny, nz] = [orbit.target.x - eye.position.x, orbit.target.y - eye.position.y, orbit.target.z - eye.position.z];
      const t = ((point[0] - o.x) * nx + (point[1] - o.y) * ny + (point[2] - o.z) * nz) / (d.x * nx + d.y * ny + d.z * nz);
      return [o.x + d.x * t, o.y + d.y * t, o.z + d.z * t];
    },
    /** Shows the given shapes and those that follow them, or the whole character, as large as possible. */
    frame(ids: string[] = []) {
      if (scene?.posing) {
        const i = scene.rig.bones.findIndex((b) => b.id === scene!.bone);
        const point = i < 0 ? null : frameOf(scene.rig.bones, scene.pose).points[i];
        return point ? aim(new Vector3(...point), 22) : aim(new Vector3(0, 50, 0), 62);
      }
      const branch = scene ? branchOf(scene.parts, scene.layers, ids) : new Set<string>();
      const all = [...nodes.values()];
      const list = branch.size ? all.filter((n) => branch.has(n.part.id)) : all;
      if (!list.length) return aim(new Vector3(0, 50, 0), 62);
      const { low, high } = boundsOf(list);
      aim(low.clone().add(high).multiplyScalar(0.5), low.distanceTo(high) / 2 * 1.1 + 5);
    },
    zoom(factor: number) {
      orbit.zoom(factor);
    },
    /** Gives up the handle being dragged. */
    cancel() {
      if (endFrame) {
        endFrame();
        return true;
      }
      const dragging = gizmo.dragging;
      gizmo.cancel();
      if (dragging && scene?.posing) {
        dragged = null;
        refresh();
      }
      return dragging;
    },
    async shoot(shot: Shot): Promise<Blob> {
      return (await photograph(shot, SHOT, SHOT_BACKGROUND)).convertToBlob();
    },
    /** The character on a transparent background: whole from the given angle, or else as the user sees it. */
    async picture(size: number, shot?: Shot): Promise<OffscreenCanvas> {
      return photograph(shot ?? { yaw: orbit.azimuthAngle / DEGREE, pitch: 90 - orbit.polarAngle / DEGREE }, size, undefined, !shot);
    },
    destroy() {
      if (current === viewport) current = null;
      endFrame?.();
      watcher.disconnect();
      gizmo.destroy();
      orbit.destroy();
      app.destroy({ removeView: true }, { children: true });
    },
  };
  if (turn === asked) current = viewport as Viewport;
  return viewport;
}
