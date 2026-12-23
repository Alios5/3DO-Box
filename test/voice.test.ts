import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeGlb } from '../src/gltf.ts';
import { EMPTY, parse, serialize } from '../src/saved.ts';
import { createShapes } from '../src/shapes.ts';
import { canSpeak, describe, listen, mouthAt, RATE, SHAPES, speaking, spoken, type Mouth, type Voice } from '../src/voice.ts';
import { changeFor, pitchOf, wavOf, younger } from '../src/younger.ts';
import { play, readFile } from './player.ts';

/** A buzz through two resonances, as a throat and a mouth make a vowel. */
function vowel(seconds: number, first: number, second: number, loud = 0.3): Float32Array {
  const out = new Float32Array(Math.round(seconds * RATE));
  const state = [[0, 0], [0, 0], [0, 0]];
  const poles = [[first, 80], [second, 110], [2700, 170]].map(([f, width]) => {
    const r = Math.exp((-Math.PI * width) / RATE);
    return [2 * r * Math.cos((2 * Math.PI * f) / RATE), -r * r, 1 - r];
  });
  for (let i = 0; i < out.length; i++) {
    let v = i % 133 === 0 ? 1 : 0;
    poles.forEach(([a, b, gain], k) => {
      const y = v * gain * 4 + a * state[k][0] + b * state[k][1];
      state[k] = [y, state[k][0]];
      v = y;
    });
    out[i] = v;
  }
  const top = out.reduce((most, v) => Math.max(most, Math.abs(v)), 0);
  return out.map((v) => (v / top) * loud);
}
const join = (...pieces: Float32Array[]) => Float32Array.from(pieces.flatMap((p) => [...p]));
const silence = (seconds: number) => new Float32Array(Math.round(seconds * RATE));

test('the mouth opens with the voice, and rests in the pauses', () => {
  const mouth = listen(join(silence(0.5), vowel(0.4, 750, 1300), silence(0.6), vowel(0.4, 330, 750), silence(0.5)));
  assert.equal(mouth.A.length, Math.ceil(2.4 * 30) + 1);
  const at = (seconds: number) => SHAPES.map((s) => mouth[s][Math.round(seconds * 30)]);
  for (const pause of [0.2, 1.2, 2.2]) assert.deepEqual(at(pause), [0, 0, 0, 0, 0], `à ${pause} s`);
  for (const spoken of [0.7, 1.7]) assert.ok(at(spoken)[1] + at(spoken)[2] + at(spoken)[3] > 40, `à ${spoken} s : ${at(spoken)}`);
  for (const shape of SHAPES) assert.ok(mouth[shape].every((v) => Number.isInteger(v) && v >= 0 && v <= 100));
});

test('a voice sounds the same, loud or not', () => {
  const sound = join(silence(0.3), vowel(0.4, 750, 1300), vowel(0.3, 330, 2200), silence(0.3));
  const [loud, low] = [listen(sound), listen(sound.map((v) => v * 0.2))];
  for (const shape of SHAPES) loud[shape].forEach((v, i) => assert.ok(Math.abs(v - low[shape][i]) <= 4, `${shape} ${i}`));
  assert.ok(Object.values(listen(silence(1))).every((moments) => moments.every((v) => v === 0)));
  assert.equal(describe(new Float32Array(3)).loud.length, 1);
});

test('a voice gets younger without changing its pace', () => {
  const sound = join(silence(0.3), vowel(0.8, 750, 1300), silence(0.3));
  const child = younger(sound, RATE, 1);
  assert.equal(child.length, sound.length);
  const middle = (s: Float32Array) => [...pitchOf(s, RATE).subarray(50, 90)].sort((a, b) => a - b)[20];
  assert.ok(Math.abs(middle(sound) - RATE / 133) < 2, `${middle(sound)}`);
  const change = changeFor(RATE / 133, 1);
  assert.ok(change.throat > 1.2 && change.pitch > 2);
  assert.ok(Math.abs(middle(child) / (middle(sound) * change.pitch) - 1) < 0.03, `${middle(child)}`);
  // The pauses stay where they were, and nothing is louder.
  for (const at of [0.1, 1.3]) assert.ok(child.subarray(at * RATE, (at + 0.05) * RATE).every((v) => Math.abs(v) < 1e-3));
  assert.ok(child.every((v) => Math.abs(v) <= 0.301));
  // The resonances move up too, as in a smaller throat.
  const power = (s: Float32Array, hertz: number) => {
    let [re, im] = [0, 0];
    for (let i = 0; i < 4000; i++) {
      re += s[9000 + i] * Math.cos((2 * Math.PI * hertz * i) / RATE);
      im += s[9000 + i] * Math.sin((2 * Math.PI * hertz * i) / RATE);
    }
    return re * re + im * im;
  };
  const centre = (s: Float32Array) => {
    const all = Array.from({ length: 200 }, (_, i) => [200 + i * 10, power(s, 200 + i * 10)]);
    return all.reduce((sum, [f, p]) => sum + f * p, 0) / all.reduce((sum, [, p]) => sum + p, 0);
  };
  assert.ok(centre(child) / centre(sound) > 1.12, `${centre(child) / centre(sound)}`);
  assert.deepEqual(younger(sound, RATE, 0), sound);
  assert.ok(younger(silence(0.5), RATE, 1).every((v) => v === 0));
  assert.equal(younger(new Float32Array(3), RATE, 1).length, 3);
  const file = new DataView(wavOf(Float32Array.of(0, 1, -2), 44100).buffer);
  assert.deepEqual([file.byteLength, file.getUint32(24, true), file.getInt16(46, true), file.getInt16(48, true)], [50, 44100, 32767, -32767]);
});

const mouth = Object.fromEntries(SHAPES.map((s) => [s, Array<number>(31).fill(0)])) as Mouth;
mouth.A.fill(80, 10, 21);
mouth.closed.fill(100, 25, 28);
const voice: Voice = { name: 'Bonjour', data: 'data:audio/wav;base64,AAAA', duration: 1, mouth };
const FACES = ['bouche A', 'Bouche Fermée', 'bouche sourire', 'yeux fermés'];

test('the voice only takes the mouth over', () => {
  assert.ok(canSpeak(FACES));
  assert.ok(!canSpeak(['yeux fermés', 'bouche sourire']));
  assert.deepEqual(mouthAt(voice, FACES, 0.5), { 'bouche A': { amount: 0.8 }, 'Bouche Fermée': { amount: 0 } });
  assert.ok(Math.abs(mouthAt(voice, FACES, 9.5 / 30)['bouche A'].amount! - 0.4) < 1e-9);
  assert.equal(mouthAt(voice, FACES, 40)['bouche A'].amount, 0);
  const pose = speaking({ 'tête': { turn: [0, 10, 0] }, 'yeux fermés': { amount: 1 }, 'bouche sourire': { amount: 1 }, 'bouche A': { amount: 0.1 } }, voice, FACES, 0.5);
  assert.deepEqual(pose, { 'tête': { turn: [0, 10, 0] }, 'yeux fermés': { amount: 1 }, 'bouche A': { amount: 0.8 }, 'Bouche Fermée': { amount: 0 } });
});

test('voices are saved, in a format that older versions refuse', () => {
  const saved = { ...EMPTY, voices: [{ ...voice, young: 60, with: 'Repos' }] };
  const text = serialize(saved);
  assert.equal(JSON.parse(text).version, 6);
  assert.deepEqual(parse(text).voices, saved.voices);
  assert.equal(JSON.parse(serialize({ ...EMPTY, voices: [] })).version, 1);
  const odd = [{ ...voice, data: 'https://example.com/a.mp3' }, { ...voice, duration: -1 }, { ...voice, duration: 1e9 }, { ...voice, mouth: null }, null, { ...voice, name: 'x', mouth: { A: [900, 'z', 50] } }, { ...voice, name: 'x' }];
  const read = parse(JSON.stringify({ ...JSON.parse(text), voices: odd })).voices!;
  assert.deepEqual(read.map((v) => [v.name, v.mouth.A, v.mouth.O]), [['x', [100, 0, 50], []]]);
});

test('another program gets the mouth, alone or with the body', () => {
  const { api, rig, finish } = createShapes();
  const color = '#8f5434';
  api.bone({ name: 'bassin', at: [0, 32, 0], to: [0, 42, 0] });
  api.bone({ name: 'tête', parent: 'bassin', at: [0, 60, 0], to: [0, 98, 0] });
  api.ellipsoid({ name: 'visage', color, center: [0, 80, 0], radius: [16, 20, 16], bone: 'tête', keys: { 'bouche A': (x: number, y: number, z: number) => [x, y - 3, z] } });
  api.ellipsoid({ name: 'œil', color, center: [6, 80, 15], radius: [2, 2, 2], bone: 'tête', keys: { 'yeux fermés': (x: number, y: number, z: number) => [x, 80, z] } });
  api.animation({ name: 'Repos', duration: 0.4, at: (t) => ({ 'tête': { turn: [0, 20 * Math.sin(2 * Math.PI * t), 0] }, 'yeux fermés': 1 }) });
  const [parts, made] = [finish(), rig()];
  const voices = [voice, { ...voice, name: 'Salut', with: 'Repos' }, { ...voice, name: 'Perdu', with: 'Danse' }];
  const character = { name: 'Essai', parts, layers: {}, rig: made, voices, look: {}, imported: false, pictures: new Map() };
  const file = readFile(writeGlb(character));
  const movements = file.json.animations as unknown as { name: string; channels: { target: { path: string } }[] }[];
  assert.deepEqual(movements.map((a) => a.name), ['Repos', 'Voix : Bonjour', 'Voix : Salut', 'Voix : Perdu']);
  const paths = (k: number) => movements[k].channels.map((c) => c.target.path).sort();
  assert.deepEqual(paths(1), ['weights']);
  assert.deepEqual(paths(2), ['rotation', 'rotation', 'weights', 'weights']);
  assert.deepEqual(paths(3), ['weights']);
  const face = parts.find((p) => p.id === 'visage')!;
  const shown = play(file, 'Voix : Bonjour', 0.5).get('visage')!;
  assert.ok(Math.abs(shown[1] * 100 - (face.positions[1] - 3 * 0.8)) < 1e-3);

  const both = spoken(voices[1], ['bouche A', 'yeux fermés'], made.animations);
  assert.equal(both.poses.length, 31);
  assert.ok(!both.loop && both.poses[15]['yeux fermés'].amount === 1 && both.poses[15]['bouche A'].amount === 0.8);
  // A character without a mouth keeps its own movements only.
  const still = readFile(writeGlb({ ...character, parts: parts.map(({ keys: _, ...p }) => p) }));
  assert.equal((still.json.animations as unknown[]).length, 1);
});
