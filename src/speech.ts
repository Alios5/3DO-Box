// Reads sound files, and plays the voice that the character says.
import { bytesOf } from './model.ts';
import { ui } from './settings.ts';
import { RATE, type Voice } from './voice.ts';
import { wavOf, younger } from './younger.ts';

/** The sound of a file, in one channel. */
export async function soundOf(bytes: ArrayBuffer, rate = RATE): Promise<{ samples: Float32Array; duration: number }> {
  const sound = await new OfflineAudioContext(1, 1, rate).decodeAudioData(bytes).catch(() => {
    throw new Error('Ce fichier n’est pas un son lisible.');
  });
  const samples = new Float32Array(sound.length);
  for (let c = 0; c < sound.numberOfChannels; c++) sound.getChannelData(c).forEach((v, i) => (samples[i] += v / sound.numberOfChannels));
  return { samples, duration: sound.duration };
}

/** Enough for a voice, and lighter than what the sound card uses. */
const FINE = 44100;
/** The last voice that was changed, so that hearing it again is immediate. */
let changed: { data: string; young: number; samples: Float32Array<ArrayBuffer> } | undefined;
async function heardAs({ data, young = 0 }: Voice): Promise<Float32Array<ArrayBuffer>> {
  if (changed?.data !== data || changed.young !== young) {
    const { samples } = await soundOf(bytesOf(data).buffer, FINE);
    changed = { data, young, samples: younger(samples, FINE, young / 100) };
  }
  return changed.samples;
}

const KINDS: Record<string, string> = { mpeg: 'mp3', mp4: 'm4a' };
/** The file of a voice as it is heard, with the end of its name. */
export async function fileOf(voice: Voice): Promise<{ bytes: Uint8Array<ArrayBuffer>; kind: string }> {
  if (voice.young) return { bytes: wavOf(await heardAs(voice), FINE), kind: 'wav' };
  const kind = /^data:audio\/([\w.+-]+)/.exec(voice.data)![1];
  return { bytes: bytesOf(voice.data), kind: KINDS[kind] ?? kind };
}

let context: AudioContext | undefined;
/** What is being heard: where it was in the voice, at some time of the sound card. */
let playing: { source: AudioBufferSourceNode; from: number; since: number; speed: number } | null = null;
let asked = 0;

/** How many seconds of the voice were heard so far. */
export function speechTime(): number {
  if (!playing || !context) return 0;
  // What is heard now left the app a moment ago.
  const passed = context.currentTime - (context.outputLatency || 0) - playing.since;
  return Math.max(0, playing.from + passed * playing.speed);
}

function stop() {
  asked++;
  const old = playing;
  playing = null;
  if (!old) return;
  old.source.onended = null;
  old.source.stop();
}

/** Plays a voice from its beginning, and says when it ends. */
export async function playVoice(voice: Voice, onEnd: () => void) {
  stop();
  stopTrial();
  const turn = asked;
  context ??= new AudioContext();
  let sound: AudioBuffer;
  if (voice.young) {
    const samples = await heardAs(voice);
    sound = new AudioBuffer({ length: samples.length, sampleRate: FINE });
    sound.copyToChannel(samples, 0);
  } else sound = await context.decodeAudioData(bytesOf(voice.data).buffer);
  if (ui.get().paused) await context.suspend();
  else await context.resume();
  if (turn !== asked) return;
  const { speed } = ui.get();
  const source = new AudioBufferSourceNode(context, { buffer: sound, playbackRate: speed });
  source.connect(context.destination);
  source.onended = () => {
    playing = null;
    onEnd();
  };
  source.start();
  playing = { source, from: 0, since: context.currentTime, speed };
}

/** Plays a sound by itself, to choose a voice. */
let trial: AudioBufferSourceNode | undefined;
export async function tryOut(data: string) {
  ui.set({ speaking: null });
  stopTrial();
  context ??= new AudioContext();
  const sound = await context.decodeAudioData(bytesOf(data).buffer);
  await context.resume();
  stopTrial();
  trial = new AudioBufferSourceNode(context, { buffer: sound });
  trial.connect(context.destination);
  trial.start();
}
export function stopTrial() {
  trial?.stop();
  trial = undefined;
}

// The sound follows what the window shows: stopped, paused, slower or faster.
ui.subscribe(() => {
  const { speaking, paused, speed } = ui.get();
  if (!speaking) return playing ? stop() : undefined;
  if (!playing || !context) return;
  if (paused !== (context.state === 'suspended')) void (paused ? context.suspend() : context.resume());
  if (speed !== playing.speed) {
    playing = { ...playing, from: speechTime(), since: context.currentTime - (context.outputLatency || 0), speed };
    playing.source.playbackRate.value = speed;
  }
});
