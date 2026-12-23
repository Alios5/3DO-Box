// Listens to a voice, and finds how the mouth moves with it. Nothing here needs a sound card, nor the network.
import { FPS, poseAt, type Animation, type Pose } from './rig.ts';
import { WEIGHTS } from './sounds.ts';

/** The shapes of a speaking mouth. A script gives them the names of the expressions below. */
export const SHAPES = ['closed', 'A', 'E', 'O', 'F'] as const;
export type Shape = (typeof SHAPES)[number];
/** How open each shape is, from 0 to 100, at `FPS` moments per second. */
export type Mouth = Record<Shape, number[]>;

export interface Voice {
  name: string;
  /** The sound itself, as a data: address. */
  data: string;
  /** In seconds. */
  duration: number;
  mouth: Mouth;
  /** How much younger it is made, from 0 to 100. The mouth is the same. */
  young?: number;
  /** The animation that goes with it, if any. */
  with?: string;
}

/** The sounds must come at this many samples per second. */
export const RATE = 16000;
/** What a moment of a voice may be: lips closed (m, b, p), f or v, another consonant, then the vowels. */
export const SOUNDS = ['M', 'F', 'S', 'A', 'E', 'O'] as const;

const HOP = 160;
const WINDOW = 400;
const SIZE = 512;
const BANDS = 24;
const KEPT = 12;
/** What was heard just before and just after also counts, in steps of 10 ms. */
const AROUND = [-6, -3, 0, 3, 6];
/** Quieter than the loud moments by this much, in decibels, it is a pause. */
const SILENCE = -34;
/** A sound where nothing is louder than this has no voice. */
const FAINTEST = -60;
/** Every voice is brought to this level before it is described. */
const LEVEL = -20;
export const FEATURES = AROUND.length * (KEPT + 1) + 1;
/** What is looked for in them, on the way to the sounds. */
const TRAITS = 24;

const clamp = (v: number, low = 0, high = 1) => Math.max(low, Math.min(high, v));
const smooth = (v: number) => clamp(v) ** 2 * (3 - 2 * clamp(v));

const TURNS = Float64Array.from({ length: SIZE }, (_, i) => (i % 2 ? Math.sin : Math.cos)((-2 * Math.PI * (i >> 1)) / SIZE));

/** The power of each frequency of a short piece of sound. */
function spectrum(piece: Float64Array): Float64Array {
  const re = piece;
  const im = new Float64Array(SIZE);
  for (let i = 1, j = 0; i < SIZE; i++) {
    let bit = SIZE >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) [re[i], re[j]] = [re[j], re[i]];
  }
  for (let size = 2; size <= SIZE; size *= 2) {
    for (let k = 0; k < size / 2; k++) {
      const turn = ((k * SIZE) / size) * 2;
      const c = TURNS[turn];
      const s = TURNS[turn + 1];
      for (let a = k; a < SIZE; a += size) {
        const b = a + size / 2;
        const x = re[b] * c - im[b] * s;
        const y = re[b] * s + im[b] * c;
        re[b] = re[a] - x;
        im[b] = im[a] - y;
        re[a] += x;
        im[a] += y;
      }
    }
  }
  return Float64Array.from({ length: SIZE / 2 }, (_, i) => re[i] ** 2 + im[i] ** 2);
}

const mel = (hertz: number) => 2595 * Math.log10(1 + hertz / 700);
/** How much each band hears each frequency: narrow bands for low sounds, wide ones for high sounds, as the ear does. */
const EARS = (() => {
  const [low, high] = [mel(100), mel(7000)];
  const edges = Array.from({ length: BANDS + 2 }, (_, i) => (700 * (10 ** ((low + ((high - low) * i) / (BANDS + 1)) / 2595) - 1) * SIZE) / RATE);
  return Array.from({ length: BANDS }, (_, b) => Float64Array.from({ length: SIZE / 2 }, (_, i) =>
    Math.max(0, Math.min((i - edges[b]) / (edges[b + 1] - edges[b]), (edges[b + 2] - i) / (edges[b + 2] - edges[b + 1])))));
})();

/** What describes each hundredth of a second of a voice, whoever speaks and however loud. */
export function describe(samples: Float32Array): { features: Float64Array[]; loud: Float64Array } {
  const count = Math.max(1, Math.floor(samples.length / HOP));
  const start = (f: number) => f * HOP + HOP / 2 - WINDOW / 2;
  const loud = Float64Array.from({ length: count }, (_, f) => {
    let power = 0;
    for (let at = Math.max(0, start(f)); at < Math.min(samples.length, start(f) + WINDOW); at++) power += samples[at] ** 2;
    return 10 * Math.log10(power / WINDOW + 1e-10);
  });
  // The loud moments are the reference, not a click or the noise of the room.
  const top = Math.max(FAINTEST, [...loud].sort((a, b) => a - b)[Math.floor(count * 0.92)]);
  for (let f = 0; f < count; f++) loud[f] -= top;
  const gain = 10 ** ((LEVEL - top) / 20);
  const tones = Array.from({ length: count }, (_, f) => {
    const piece = new Float64Array(SIZE);
    for (let i = 0, at = start(f); i < WINDOW; i++, at++) {
      piece[i] = gain * ((samples[at] ?? 0) - 0.95 * (samples[at - 1] ?? 0)) * (0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (WINDOW - 1)));
    }
    const heard = spectrum(piece);
    const bands = EARS.map((ear) => Math.log(ear.reduce((sum, v, i) => sum + v * heard[i], 0) + 1e-7));
    return Float64Array.from({ length: KEPT }, (_, k) => bands.reduce((sum, v, b) => sum + v * Math.cos((Math.PI * (k + 1) * (b + 0.5)) / BANDS), 0) / BANDS);
  });
  // Each voice and each microphone has its own colour: only what changes along the way matters.
  const speaking = [...loud.keys()].filter((f) => loud[f] > SILENCE + 10);
  const mean = Float64Array.from({ length: KEPT }, (_, k) => speaking.reduce((sum, f) => sum + tones[f][k], 0) / (speaking.length || 1));
  const features = tones.map((_, f) => {
    const out = new Float64Array(FEATURES);
    AROUND.forEach((step, a) => {
      const near = clamp(f + step, 0, count - 1);
      for (let k = 0; k < KEPT; k++) out[a * (KEPT + 1) + k] = tones[near][k] - mean[k];
      out[a * (KEPT + 1) + KEPT] = clamp(loud[near], -50, 5) / 20;
    });
    out[FEATURES - 1] = 1;
    return out;
  });
  return { features, loud };
}

/** How likely each of the sounds is. */
function guess(features: Float64Array): number[] {
  const traits = Array.from({ length: TRAITS }, (_, t) => {
    let sum = 0;
    for (let i = 0; i < FEATURES; i++) sum += features[i] * WEIGHTS[t * FEATURES + i];
    return Math.tanh(sum);
  });
  const sums = SOUNDS.map((_, s) => [...traits, 1].reduce((sum, v, t) => sum + v * WEIGHTS[TRAITS * FEATURES + s * (TRAITS + 1) + t], 0));
  const most = Math.max(...sums);
  const powers = sums.map((v) => Math.exp(v - most));
  const all = powers.reduce((a, b) => a + b, 0);
  return powers.map((v) => v / all);
}

/** Finds the shapes of the mouth all along a voice, given at `RATE` samples per second. */
export function listen(samples: Float32Array): Mouth {
  const { features, loud } = describe(samples);
  const count = loud.length;
  const heard = features.map((f) => guess(f));
  // A pause is quiet for a while. A shorter one is the mouth closing on a consonant.
  const quiet = new Uint8Array(count);
  for (let f = 0; f < count; f++) {
    let end = f;
    while (end < count && loud[end] < SILENCE) end++;
    if (end - f >= 14 || (end > f && (f === 0 || end === count))) quiet.fill(1, f, end);
    f = Math.max(f, end);
  }
  const mouth: Mouth = { closed: [], A: [], E: [], O: [], F: [] };
  const moments = Math.ceil((samples.length / RATE) * FPS) + 1;
  for (let i = 0; i < moments; i++) {
    const at = (i / FPS) * (RATE / HOP);
    const sum = { closed: 0, A: 0, E: 0, O: 0, F: 0 };
    let weight = 0;
    for (let f = Math.max(0, Math.floor(at - 5)); f <= Math.min(count - 1, at + 5); f++) {
      // The lips start to move a little before the sound.
      const near = Math.max(0, 1 - Math.abs(f - at - 1.5) / 4.5);
      weight += near;
      if (quiet[f]) continue;
      const [M, F, S, A, E, O] = heard[f];
      // A louder vowel is wider open.
      const open = near * (0.55 + 0.45 * smooth((loud[f] + 22) / 20));
      sum.closed += near * M;
      sum.F += near * F;
      sum.A += open * A;
      sum.E += open * E + near * S * 0.35;
      sum.O += open * O;
    }
    // Closed lips and teeth on the lip are short, and must still be seen.
    const share = { ...sum, closed: smooth((sum.closed / (weight || 1)) * 1.6), F: smooth((sum.F / (weight || 1)) * 1.5) };
    const left = Math.max(0, 1 - Math.max(share.closed, share.F));
    for (const shape of SHAPES) mouth[shape].push(Math.round(100 * clamp(shape === 'closed' || shape === 'F' ? share[shape] : ((sum[shape] / (weight || 1)) * left * 1.25))));
  }
  return mouth;
}

// --- The mouth of a character

const plain = (name: string) => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const isMouth = (drawing: string) => plain(drawing).startsWith('bouche ');
const NAMES: Record<Shape, string> = { closed: 'bouche fermee', A: 'bouche a', E: 'bouche e', O: 'bouche o', F: 'bouche f' };

/** Whether a character has what it takes to speak. */
export const canSpeak = (drawings: string[]) => drawings.some((d) => plain(d) === NAMES.A);

/** What the mouth of a character does so many seconds after a voice began. A missing shape is left at rest. */
export function mouthAt({ mouth }: Pick<Voice, 'mouth'>, drawings: string[], seconds: number): Pose {
  const at = Math.max(0, seconds * FPS);
  const i = Math.floor(at);
  const out: Pose = {};
  for (const shape of SHAPES) {
    const drawing = drawings.find((d) => plain(d) === NAMES[shape]);
    const [from, to] = [mouth[shape][i] ?? 0, mouth[shape][i + 1] ?? 0];
    if (drawing) out[drawing] = { amount: (from + (to - from) * (at - i)) / 100 };
  }
  return out;
}

/** A pose while the character speaks: the voice moves the mouth, whatever the pose says of it. */
export const speaking = (pose: Pose, voice: Pick<Voice, 'mouth'>, drawings: string[], seconds: number): Pose =>
  ({ ...Object.fromEntries(Object.entries(pose).filter(([id]) => !isMouth(id))), ...mouthAt(voice, drawings, seconds) });

/** A voice as a movement that lasts as long as it does, with the animation that goes with it. */
export function spoken(voice: Voice, drawings: string[], animations: Record<string, Animation>): Animation {
  const body = voice.with === undefined ? undefined : animations[voice.with];
  const count = Math.max(1, Math.round(voice.duration * FPS));
  return {
    duration: voice.duration, loop: false, travel: body ? (body.travel * voice.duration) / body.duration : 0,
    poses: Array.from({ length: count + 1 }, (_, i) => {
      const seconds = (i / count) * voice.duration;
      return speaking(body ? poseAt(body, seconds) : {}, voice, drawings, seconds);
    }),
  };
}
