import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Vec3 } from '../src/mesh.ts';
import { bind, createSprings, deform, frameOf, lowest, matrices, mirroredPose, mixed, playback, poseAt, sharing, solved, tidyPose, type Pose } from '../src/rig.ts';
import { EMPTY, parse, serialize } from '../src/saved.ts';
import { createShapes } from '../src/shapes.ts';

const near = (a: ArrayLike<number>, b: ArrayLike<number>, by = 1e-6) => {
  assert.equal(a.length, b.length);
  for (let i = 0; i < a.length; i++) assert.ok(Math.abs(a[i] - b[i]) <= by, `${[...Array.from(a)]} au lieu de ${[...Array.from(b)]}`);
};
const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** A small body with its arms out. */
function body() {
  const { api, rig, finish } = createShapes();
  api.bone({ name: 'bassin', at: [0, 32, 0], to: [0, 42, 0] });
  api.bone({ name: 'torse', parent: 'bassin', at: [0, 42, 0], to: [0, 60, 0] });
  api.bone({ name: 'tête', parent: 'torse', at: [0, 60, 0], to: [0, 98, 0] });
  api.bone({ name: 'bras', parent: 'torse', at: [9, 55, 0], to: [19, 55, 0], radius: 6, mirror: true });
  api.bone({ name: 'avant-bras', parent: 'bras', at: [19, 55, 0], to: [28, 55, 0], mirror: true });
  api.bone({ name: 'main', parent: 'avant-bras', at: [28, 55, 0], to: [34, 55, 0], mirror: true });
  api.bone({ name: 'cuisse', parent: 'bassin', at: [6, 30, 0], to: [6, 17, 0], mirror: true });
  api.bone({ name: 'jambe', parent: 'cuisse', at: [6, 17, 0], to: [6, 5, 0], mirror: true });
  api.bone({ name: 'pied', parent: 'jambe', at: [6, 5, 0], to: [6, 1, 6], mirror: true });
  return { api, finish, rig, bones: rig().bones };
}
const at = (bones: { id: string }[], id: string) => bones.findIndex((b) => b.id === id);

test('at rest, the skeleton changes nothing', () => {
  const { api, finish, bones } = body();
  api.loft({ name: 'corps', color: '#ffffff', slices: [{ y: 30, rx: 9, rz: 6 }, { y: 45, rx: 9, rz: 6 }, { y: 58, rx: 8, rz: 5 }] });
  const [part] = finish();
  const [p, n] = [new Float32Array(part.positions.length), new Float32Array(part.normals.length)];
  deform(part, bind(part, bones), matrices(bones, frameOf(bones, {})), p, n);
  near(p, part.positions, 1e-4);
  near(n, part.normals, 1e-4);
});

test('each place goes to the right bones, evenly from one to the next', () => {
  const { bones } = body();
  const share = sharing(bones);
  const out = new Float64Array(bones.length);
  const most = (p: Vec3) => {
    share(p, out);
    assert.ok(Math.abs(out.reduce((a, b) => a + b) - 1) < 1e-9);
    return bones[out.indexOf(Math.max(...out))].id;
  };
  for (const [p, id] of [
    [[0, 80, 10], 'tête'], [[0, 50, 8], 'torse'], [[9, 46, 0], 'torse'], [[14, 57, 0], 'bras'], [[24, 53, 0], 'avant-bras'], [[-32, 55, 0], 'main (miroir)'],
    [[6, 24, 3], 'cuisse'], [[-6, 10, 0], 'jambe (miroir)'], [[2, 20, 0], 'cuisse'], [[6, 1, 8], 'pied'], [[0, 33, 0], 'bassin'],
  ] as [Vec3, string][]) assert.equal(most(p), id, `${p}`);
  // The fingers go further than the bone of the hand.
  assert.equal(most([44, 55, 0]), 'main');
  // The side of the body, just under the arm, stays with the body.
  share([9.5, 44, 0], out);
  assert.ok(out[at(bones, 'bras')] < 0.05);
  // Between the legs, both count as much.
  share([0, 24, 0], out);
  assert.ok(Math.abs(out[at(bones, 'cuisse')] - out[at(bones, 'cuisse (miroir)')]) < 1e-9);
  // Nothing jumps from one place to the next.
  const before = new Float64Array(bones.length);
  share([0, 20, 1], before);
  for (let x = 0; x < 34; x += 0.05) {
    share([x, 20 + x, 1], out);
    assert.ok(Math.max(...out.map((v, i) => Math.abs(v - before[i]))) < 0.12, `x = ${x}`);
    before.set(out);
  }
});

test('a shape tied to one bone stays rigid, and its copy follows the other side', () => {
  const { api, finish, bones } = body();
  api.ellipsoid({ name: 'crâne', color: '#ffffff', center: [0, 80, 0], radius: [15, 18, 15], bone: 'tête' });
  api.ellipsoid({ name: 'pouce', color: '#ffffff', center: [30, 57, 0], radius: [1, 1, 1], bone: 'main', mirror: true });
  api.ellipsoid({ name: 'joue', color: '#ffffff', center: [8, 70, 10], radius: [1, 1, 1], bone: 'tête', mirror: true });
  api.layer({ name: 'œil', color: '#000000', on: 'crâne', center: [5, 80], radius: [2, 2] });
  const parts = finish();
  assert.deepEqual(parts.map((p) => p.bones), [['tête'], ['main'], ['main (miroir)'], ['tête'], ['tête'], ['tête']]);
  assert.deepEqual(bind(parts[2], bones, parts[2].bones), { bone: at(bones, 'main (miroir)') });
  api.ellipsoid({ name: 'x', color: '#ffffff', center: [0, 80, 0], radius: [1, 1, 1], bone: 'queue' });
  assert.throws(finish, /x : aucun os "queue"/);
});

test('hair tied to the head may hang lower than the neck', () => {
  const { api, rig } = createShapes();
  api.bone({ name: 'torse', at: [0, 30, 0], to: [0, 60, 0] });
  api.bone({ name: 'tête', parent: 'torse', at: [0, 60, 0], to: [0, 98, 0] });
  api.bone({ name: 'natte', parent: 'tête', at: [0, 88, -16], to: [0, 70, -22] });
  const { bones } = rig();
  const tip = { positions: new Float32Array([0, 88, -8, 0, 45, -24]) };
  const binding = bind(tip, bones, ['tête', 'natte']);
  assert.ok('joints' in binding);
  assert.deepEqual([binding.joints[0], binding.joints[4], binding.weights[4]], [1, 2, 1]);
});

test('a lock of hair that points at a hand does not drag it along', () => {
  const { api, rig } = createShapes();
  api.bone({ name: 'bassin', at: [0, 40, 0], to: [0, 50, 0] });
  api.bone({ name: 'tête', parent: 'bassin', at: [0, 60, 0], to: [0, 90, 0] });
  api.bone({ name: 'bras', parent: 'bassin', at: [8, 55, 0], to: [30, 55, 0], radius: 5 });
  // Its line goes down right through the hand.
  api.bone({ name: 'mèche', parent: 'tête', at: [15.5, 84, 0], to: [18, 79, 0], radius: 0.1 });
  const { bones } = rig();
  const share = new Float64Array(bones.length);
  sharing(bones)([30, 55, 3], share);
  assert.ok(share[at(bones, 'bras')] > 0.99, `${share}`);
  sharing(bones)([18.5, 78, 0], share);
  assert.ok(share[at(bones, 'mèche')] > 0.9, `${share}`);
});

test('turning a bone carries what comes after it', () => {
  const { bones } = body();
  const { points } = frameOf(bones, { bras: { turn: [0, 0, -90] } });
  near(points[at(bones, 'main')], [9, 36, 0]);
  near(points[at(bones, 'main (miroir)')], [-28, 55, 0]);
  near(frameOf(bones, { bassin: { move: [0, -3, 0] } }).points[at(bones, 'pied')], [6, 2, 0]);
});

test('the arm brings the hand to a point, and the elbow folds backwards', () => {
  const { bones } = body();
  const target: Vec3 = [14, 45, 10];
  const pose: Pose = { torse: { turn: [0, 20, 0] }, main: { reach: target } };
  const { points } = frameOf(bones, pose);
  near(points[at(bones, 'main')], target, 1e-3);
  const [arm, elbow, hand] = ['bras', 'avant-bras', 'main'].map((id) => points[at(bones, id)]);
  assert.ok(Math.abs(distance(arm, elbow) - 10) < 1e-6 && Math.abs(distance(elbow, hand) - 9) < 1e-3);
  assert.ok(elbow[2] < (arm[2] + hand[2]) / 2);
  // The same pose, once the turns are worked out.
  const turned = solved(bones, pose);
  assert.equal(turned.main, undefined);
  near(frameOf(bones, turned).points[at(bones, 'main')], target, 0.01);
  // Too far, the arm stretches out towards the point without growing.
  const far = frameOf(bones, { main: { reach: [100, 55, 0] } }).points;
  near(far[at(bones, 'main')], [28, 55, 0], 0.01);
  // A knee folds forwards.
  const squat = frameOf(bones, { bassin: { move: [0, -8, 0] }, pied: { reach: [6, 5, 0] } }).points;
  assert.ok(squat[at(bones, 'jambe')][2] > 3);
});

test('a hand that reaches straight down is not twisted', () => {
  const { bones } = body();
  const { turns } = frameOf(bones, { main: { reach: [9, 36.01, 0] } });
  // The same as turning the arm by hand.
  const plain = frameOf(bones, { bras: { turn: [0, 0, -90] } }).turns;
  near(turns[at(bones, 'main')].map(Math.abs), plain[at(bones, 'main')].map(Math.abs), 0.05);
});

test('a pose can be seen in a mirror', () => {
  const { bones } = body();
  const pose: Pose = { torse: { turn: [10, 5, 0] }, bras: { turn: [0, 0, -70] }, main: { turn: [0, 30, 0] } };
  const other = mirroredPose(bones, pose);
  assert.deepEqual(other['bras (miroir)'], { turn: [0, 0, 70] });
  const [a, b] = [frameOf(bones, pose).points, frameOf(bones, other).points];
  bones.forEach((bone, i) => {
    const [x, y, z] = b[bone.twin ?? i];
    near(a[i], [-x, y, z], 1e-6);
  });
  assert.deepEqual(mirroredPose(bones, other), pose);
});

test('goes from a hand that holds something to a hand that hangs, without a jump', () => {
  const { api, rig, bones } = body();
  const free = { torse: { turn: [4, 0, 0] as Vec3 }, bras: { turn: [0, -10, -65] as Vec3 }, 'avant-bras': { turn: [0, -20, 0] as Vec3 }, pied: { reach: [6, 5, 0] as Vec3, steady: true }, sourire: 1 };
  const held = { bassin: { move: [0, -6, 0] as Vec3 }, torse: { turn: [20, 0, 0] as Vec3 }, main: { reach: [8, 40, 16] as Vec3, pole: [1, -1, 0] as Vec3, turn: [-90, 0, 90] as Vec3, steady: true }, pied: { reach: [8, 5, 2] as Vec3, steady: true } };
  assert.throws(() => api.mix(free, held, 0.5), /sourire/);
  const { sourire: _, ...loose } = free;
  const show = (written: Parameters<typeof api.mix>[0]) => {
    api.pose({ name: 'essai', bones: written });
    return frameOf(bones, rig().poses.essai);
  };
  const hand = at(bones, 'main');
  const foot = at(bones, 'pied');
  for (const [k, whole] of [[0, loose], [1, held]] as const) {
    const [a, b] = [show(api.mix(loose, held, k)), show(whole)];
    a.points.forEach((p, i) => near(p, b.points[i], 0.01));
    a.turns.forEach((q, i) => assert.ok(Math.abs(q.reduce((sum, v, n) => sum + v * b.turns[i][n], 0)) > 0.99999, bones[i].id));
  }
  let before = show(loose).points[hand];
  const whole = distance(before, show(held).points[hand]);
  for (let i = 1; i <= 40; i++) {
    const frame = show(api.mix(loose, held, i / 40));
    assert.ok(distance(frame.points[hand], before) < whole / 12, `${i}`);
    // A foot that both poses put somewhere goes straight from one place to the other.
    near(frame.points[foot], [6 + (2 * i) / 40, 5, (2 * i) / 40], 0.01);
    before = frame.points[hand];
  }
});

test('a face goes from one pose to another, even when nothing of it shows', () => {
  const { bones } = body();
  const face = mixed(bones, { sourire: 0, 'yeux fermés': 1 }, { 'yeux fermés': 0.5, 'bouche A': 0.4 }, 0.5);
  assert.deepEqual(face, { sourire: 0, 'yeux fermés': 0.75, 'bouche A': 0.2 });
});

test('a cord on a chest swings out, never in', () => {
  const swing = (away?: Vec3) => {
    const { api, rig } = createShapes();
    api.bone({ name: 'torse', at: [0, 40, 0], to: [0, 60, 0] });
    api.bone({ name: 'cordon', parent: 'torse', at: [3, 55, 8], to: [3, 47, 10], mirror: true, spring: { stiffness: 0.2, damping: 0.1, hang: 0.5, away } });
    const { bones } = rig();
    const springs = createSprings(bones);
    let [least, most] = [Infinity, -Infinity];
    for (let i = 0; i < 180; i++) {
      const pose: Pose = { torse: { turn: [14 * Math.sin(i / 9), 0, 0] } };
      const frame = springs.step(pose, 1 / 60);
      for (const n of [1, 2]) {
        // How far its end is from the chest, seen from the chest itself.
        const end = [0, 1, 2].map((k) => bones[n].to[k] - bones[n].at[k]) as Vec3;
        const [now, out] = [end, [0, 0, 1] as Vec3].map((v, k) => {
          const turns = k ? frame.turns[0] : frame.turns[n];
          const [x, y, z, w] = turns;
          const t = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])];
          return [v[0] + w * t[0] + y * t[2] - z * t[1], v[1] + w * t[1] + z * t[0] - x * t[2], v[2] + w * t[2] + x * t[1] - y * t[0]];
        });
        const depth = now[0] * out[0] + now[1] * out[1] + now[2] * out[2];
        [least, most] = [Math.min(least, depth), Math.max(most, depth)];
      }
    }
    return [least, most];
  };
  const [free] = swing();
  const [least, most] = swing([0, 0, 1]);
  assert.ok(free < 1.5, `${free}`);
  assert.ok(least > 2 - 1e-6, `${least}`);
  assert.ok(most > 3, `${most}`);
});

test('hair and cloth lag behind, never fly away, and come back', () => {
  const { api, rig } = createShapes();
  api.bone({ name: 'tête', at: [0, 60, 0], to: [0, 98, 0] });
  api.bone({ name: 'queue de cheval', parent: 'tête', at: [0, 90, -15], to: [0, 70, -18], spring: true });
  const { bones } = rig();
  const springs = createSprings(bones);
  const tip = (frame: { points: Vec3[]; turns: unknown[] }) => {
    const m = matrices(bones, frame as Parameters<typeof matrices>[1]);
    const [x, y, z] = bones[1].to;
    return [0, 1, 2].map((r) => m[12 + r * 4] * x + m[12 + r * 4 + 1] * y + m[12 + r * 4 + 2] * z + m[12 + r * 4 + 3]) as Vec3;
  };
  near(tip(springs.step({}, 1 / 60)), bones[1].to, 1e-3);
  assert.ok(springs.calm);
  const pose: Pose = { 'tête': { turn: [0, 60, 0] } };
  const goal = tip(frameOf(bones, pose));
  assert.ok(distance(tip(springs.step(pose, 1 / 60)), goal) > 5);
  let worst = 0;
  for (let i = 0; i < 240; i++) {
    const frame = springs.step(pose, i === 30 ? 5 : 1 / 60);
    worst = Math.max(worst, Math.abs(distance(tip(frame), frame.points[1]) - distance(bones[1].at, bones[1].to)));
  }
  assert.ok(worst < 1e-3);
  assert.ok(springs.calm);
  near(tip(springs.step(pose, 1 / 60)), goal, 0.05);
  // Hanging hair keeps pointing down when the head leans.
  const lean = tip(frameOf(bones, { 'tête': { turn: [60, 0, 0] } }));
  const stiff = createShapes();
  stiff.api.bone({ name: 'tête', at: [0, 60, 0], to: [0, 98, 0] });
  stiff.api.bone({ name: 'queue de cheval', parent: 'tête', at: [0, 90, -15], to: [0, 70, -18] });
  assert.ok(lean[1] < tip(frameOf(stiff.rig().bones, { 'tête': { turn: [60, 0, 0] } }))[1] - 2);
});

test('a planted foot stays flat, whatever the leg does', () => {
  const { bones } = body();
  const pose: Pose = { bassin: { move: [0, -4, 3], turn: [12, 0, 0] }, pied: { reach: [6, 5, 4], steady: true } };
  const flat = frameOf(bones, pose);
  near(flat.turns[at(bones, 'pied')], [0, 0, 0, 1]);
  near(flat.points[at(bones, 'pied')], [6, 5, 4], 1e-3);
  // The same pose, once each bone has its own turn.
  const turned = solved(bones, pose);
  assert.equal(turned.pied.steady, undefined);
  const q = frameOf(bones, turned).turns[at(bones, 'pied')];
  assert.ok(Math.abs(q[3]) > 0.99999);
});

test('an animation goes round, and gives any moment between its poses', () => {
  const { api, rig } = body();
  api.animation({ name: 'balance', duration: 2, travel: 20, at: (t) => ({ bras: { turn: [0, 0, 30 * Math.sin(2 * Math.PI * t)] } }) });
  api.animation({ name: 'salut', duration: 1, loop: false, at: (t) => ({ bras: { turn: [0, 0, 60 * t] } }) });
  const { balance, salut } = rig().animations;
  assert.equal(balance.poses.length, 60);
  const z = (seconds: number, a = balance) => poseAt(a, seconds).bras?.turn?.[2] ?? 0;
  assert.ok(Math.abs(z(0.5) - 30) < 0.01 && Math.abs(z(2.5) - 30) < 0.01 && Math.abs(z(2)) < 0.01);
  // Halfway between two poses, across the join as well.
  assert.ok(Math.abs(z(2 - 1 / 60) - 30 * Math.sin((-Math.PI) / 60)) < 0.05);
  assert.ok(Math.abs(z(0.25, salut) - 15) < 0.01);
  assert.equal(z(9, salut), 60);
  assert.throws(() => api.animation({ name: 'x', duration: 50, at: () => ({}) }), /"duration" va de/);
  assert.throws(() => api.animation({ name: 'x', duration: 1, at: () => ({ aile: { turn: [0, 0, 0] } }) }), /aucun os "aile"/);
  assert.throws(() => api.animation({ name: 'x', duration: 1, at: 3 as never }), /"at" est une fonction/);
});

test('the lowest point follows the pose', () => {
  const { api, finish, bones } = body();
  api.tube({ name: 'jambes', color: '#ffffff', mirror: true, points: [[6, 30, 0, 2], [6, 2, 0, 2]] });
  const [still, up] = lowest(finish(), bones, [{}, { bassin: { move: [0, 3, 0] } }]);
  assert.ok(Math.abs(still) < 0.01 && Math.abs(up - 3) < 0.01);
});

test('explains mistakes in a skeleton', () => {
  const { api } = body();
  const b = { at: [0, 0, 0] as Vec3, to: [0, 5, 0] as Vec3 };
  assert.throws(() => api.bone({ name: 'seul', ...b }), /il manque "parent"/);
  assert.throws(() => api.bone({ name: 'x', parent: 'rien', ...b }), /l’os "rien" doit être créé avant/);
  assert.throws(() => api.bone({ name: 'torse', parent: 'bassin', ...b }), /déjà le nom/);
  assert.throws(() => api.bone({ name: 'x', parent: 'torse', at: b.at, to: b.at }), /confondus/);
  assert.throws(() => api.bone({ name: 'x', parent: 'torse', ...b, spring: { stiffness: 4 } }), /va de 0 à 1/);
  assert.throws(() => api.pose({ name: 'salut', bones: { doigt: { turn: [0, 0, 0] } } }), /aucun os "doigt"/);
  assert.throws(() => api.pose({ name: 'salut', bones: { torse: { reach: [0, 0, 0] } } }), /deux os à plier/);
  assert.throws(() => api.pose({ name: 'salut', bones: { torse: { rotate: [0, 0, 0] } as object } }), /"rotate" n’existe pas/);
});

test('the pose is saved with the project', () => {
  const pose: Pose = { bras: { turn: [0, 0, -70] } };
  const text = serialize({ ...EMPTY, pose });
  assert.equal(JSON.parse(text).version, 4);
  assert.deepEqual(parse(text).pose, pose);
  assert.equal(parse(serialize(EMPTY)).pose, undefined);
  assert.deepEqual(tidyPose({ a: { turn: [0, 0, 0] }, b: 3, c: { turn: ['x', 1, 2] }, d: { move: [1, 0, 0], autre: 1 } }), { d: { move: [1, 0, 0] } });
});

test('a movement that happens once is shown again after a rest at its end', () => {
  const jump = { duration: 1.4, loop: false };
  const at = (seconds: number) => { const { time, round } = playback(jump, seconds); return [Math.round(time * 1000) / 1000, round]; };
  assert.deepEqual([0, 0.7, 1.4, 2, 2.3, 4.5].map(at), [[0, 0], [0.7, 0], [1.4, 0], [1.4, 0], [0.1, 1], [0.1, 2]]);
  assert.deepEqual(playback({ duration: 0.6, loop: true }, 5), { time: 5, round: 0 });
});

test('part of a shape can stay on one bone', () => {
  const { positions, normals, indices } = (() => { const { api, finish } = createShapes(); api.loft({ name: 'x', color: '#ffffff', slices: [{ y: 50, rx: 20, rz: 4 }, { y: 55, rx: 20, rz: 4 }, { y: 60, rx: 20, rz: 4 }] }); return finish()[0]; })();
  const model = [{ id: 'Modèle importé', name: 'Modèle importé', color: '#ffffff', positions, normals, indices }];
  const { api, finish, rig } = createShapes(model);
  api.bone({ name: 'torse', at: [0, 42, 0], to: [0, 60, 0] });
  api.bone({ name: 'bras', parent: 'torse', at: [9, 55, 0], to: [22, 55, 0], radius: 8, mirror: true });
  api.take({ name: 'pull', pieces: [1], hold: { bone: 'torse', where: (x) => (x > 0 ? 1 : 0) } });
  const [part] = finish();
  const { bones } = rig();
  const [p, n] = [new Float32Array(positions.length), new Float32Array(positions.length)];
  deform(part, bind(part, bones), matrices(bones, frameOf(bones, { 'bras': { turn: [0, 0, -60] }, 'bras (miroir)': { turn: [0, 0, 60] } })), p, n);
  let moved = 0;
  for (let i = 0; i < p.length; i += 3) {
    const by = Math.hypot(...[0, 1, 2].map((k) => p[i + k] - part.positions[i + k]));
    if (part.positions[i] > 0.01) assert.ok(by < 1e-3);
    else moved = Math.max(moved, by);
  }
  assert.ok(moved > 3, `${moved}`);
  assert.throws(() => api.take({ name: 'x', pieces: [1], hold: { bone: 'torse' } as never }), /hold/);
});
