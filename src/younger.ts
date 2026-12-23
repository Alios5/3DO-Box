// Makes a voice sound younger: a higher pitch and a smaller throat, at the same pace, so that the mouth still follows it.
// Each beat of the voice is cut out, shortened, and laid down again closer to the next one.

/** The pitch of a child of about eight, in hertz. */
const CHILD = 290;
const [LOWEST, HIGHEST] = [70, 450];
/** The pitch is looked for this many times per second. */
const STEPS = 100;
/** Pieces of the sounds without a pitch (s, f, ch), in seconds. */
const BREATH = 0.006;

const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));
const median = (list: number[]) => [...list].sort((a, b) => a - b)[list.length >> 1];

/** The pitch of a voice in hertz, `STEPS` times per second. 0 where it has none. */
export function pitchOf(samples: Float32Array, rate: number): Float64Array {
  // The pitch is in the low sounds: fewer samples are enough.
  const every = Math.max(1, Math.round(rate / 8000));
  const low = Float64Array.from({ length: Math.floor(samples.length / every) }, (_, i) => {
    let sum = 0;
    for (let k = 0; k < every; k++) sum += samples[i * every + k];
    return sum / every;
  });
  const speed = rate / every;
  const [shortest, longest] = [Math.floor(speed / HIGHEST), Math.ceil(speed / LOWEST)];
  const size = longest * 2;
  const count = Math.max(1, Math.floor((samples.length / rate) * STEPS));
  let top = 0;
  for (const v of low) top = Math.max(top, Math.abs(v));
  const found = new Float64Array(count);
  const like = new Float64Array(longest + 2);
  for (let f = 0; f < count; f++) {
    const start = Math.round((f / STEPS) * speed - size / 2 - longest / 2);
    if (start < 0 || start + size + longest + 1 >= low.length) continue;
    let here = 0;
    for (let i = start; i < start + size; i++) here += low[i] ** 2;
    if (here / size < (top * 0.02) ** 2) continue;
    let best = 0;
    for (let lag = shortest - 1; lag <= longest + 1; lag++) {
      let both = 0;
      let there = 0;
      for (let i = start; i < start + size; i++) {
        both += low[i] * low[i + lag];
        there += low[i + lag] ** 2;
      }
      like[lag] = both / Math.sqrt(here * there + 1e-12);
      if (lag >= shortest && lag <= longest) best = Math.max(best, like[lag]);
    }
    if (best < 0.55) continue;
    // Two beats look like one another as much as one: the shortest wins.
    for (let lag = shortest; lag <= longest; lag++) {
      if (like[lag] < best * 0.88 || like[lag] < like[lag - 1] || like[lag] < like[lag + 1]) continue;
      const bend = like[lag - 1] - 2 * like[lag] + like[lag + 1];
      found[f] = speed / (lag + (bend < 0 ? clamp((like[lag - 1] - like[lag + 1]) / (2 * bend), -0.5, 0.5) : 0));
      break;
    }
  }
  // One moment that disagrees with those around it is a mistake.
  return found.map((_, f) => median([...found.subarray(Math.max(0, f - 2), f + 3)]));
}

/** Where each beat of the voice is, in samples, and how long it lasts. Even steps where there is no pitch. */
function beatsOf(samples: Float32Array, rate: number, pitch: Float64Array) {
  const beats: { at: number; long: number; voiced: boolean }[] = [];
  let at = 0;
  while (at < samples.length) {
    const hertz = pitch[Math.min(pitch.length - 1, Math.floor((at / rate) * STEPS))];
    if (!hertz) {
      beats.push({ at, long: BREATH * rate, voiced: false });
      at += Math.round(BREATH * rate);
      continue;
    }
    const long = rate / hertz;
    const last = beats.at(-1);
    let best = at;
    if (last?.voiced) {
      // The next beat is where the sound looks most like the last one.
      let most = -Infinity;
      const reach = Math.round(long / 2);
      const from = Math.round(last.at + long);
      for (let try_ = from - Math.round(long * 0.15); try_ <= from + Math.round(long * 0.15); try_++) {
        let both = 0;
        let there = 1e-9;
        for (let i = -reach; i <= reach; i += 2) {
          const v = samples[try_ + i] ?? 0;
          both += (samples[last.at + i] ?? 0) * v;
          there += v * v;
        }
        const score = both / Math.sqrt(there);
        if (score > most) [most, best] = [score, try_];
      }
    } else {
      // The first one is the loudest moment of a turn.
      for (let i = at; i < Math.min(samples.length, at + long); i++) if (Math.abs(samples[i]) > Math.abs(samples[best])) best = i;
    }
    beats.push({ at: best, long, voiced: true });
    at = Math.max(at + 1, Math.round(best + long));
  }
  return beats;
}

/** How much higher the pitch and the resonances get, for a voice of this pitch. `amount` goes from 0 to 1. */
export function changeFor(hertz: number, amount: number) {
  const throat = clamp(1.18 + 0.2 * Math.log2(210 / hertz), 1.08, 1.35);
  return { pitch: clamp(CHILD / hertz, throat, 2.5) ** amount, throat: throat ** amount };
}

/** A voice made younger, from 0 (as it is) to 1 (a child). It lasts exactly as long. */
export function younger(samples: Float32Array, rate: number, amount: number): Float32Array<ArrayBuffer> {
  if (!(amount > 0)) return Float32Array.from(samples);
  const pitch = pitchOf(samples, rate);
  const heard = [...pitch].filter(Boolean);
  const change = changeFor(heard.length ? median(heard) : 200, amount);
  const beats = beatsOf(samples, rate, pitch);
  const out = new Float32Array(samples.length);
  const weight = new Float32Array(samples.length);
  let near = 0;
  for (let at = 0; at < out.length;) {
    while (near + 1 < beats.length && Math.abs(beats[near + 1].at - at) <= Math.abs(beats[near].at - at)) near++;
    const beat = beats[near];
    const half = beat.voiced ? beat.long / change.throat : beat.long;
    // A breath stays where it is; a beat is moved to its new place.
    const centre = beat.voiced ? beat.at : at;
    for (let i = Math.max(0, Math.ceil(at - half)); i < Math.min(out.length, at + half); i++) {
      const from = centre + (i - at) * change.throat;
      const k = Math.floor(from);
      const t = from - k;
      const [a, b, c, d] = [samples[k - 1] ?? 0, samples[k] ?? 0, samples[k + 1] ?? 0, samples[k + 2] ?? 0];
      const w = 0.5 + 0.5 * Math.cos((Math.PI * (i - at)) / half);
      out[i] += w * (b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a))));
      weight[i] += w;
    }
    at += beat.voiced ? beat.long / change.pitch : beat.long;
  }
  let [before, after] = [0, 0];
  for (let i = 0; i < out.length; i++) {
    out[i] /= Math.max(weight[i], 0.3);
    before = Math.max(before, Math.abs(samples[i]));
    after = Math.max(after, Math.abs(out[i]));
  }
  // As loud as before, without going over the limit.
  const gain = after > 0 ? Math.min(before, 1) / after : 1;
  return out.map((v) => v * gain);
}

/** A sound as a WAV file, 16 bits, one channel. */
export function wavOf(samples: Float32Array, rate: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const word = (at: number, text: string) => [...text].forEach((c, i) => (bytes[at + i] = c.charCodeAt(0)));
  word(0, 'RIFF');
  view.setUint32(4, bytes.length - 8, true);
  word(8, 'WAVEfmt ');
  [[16, 16], [24, rate], [28, rate * 2], [40, samples.length * 2]].forEach(([at, v]) => view.setUint32(at, v, true));
  [[20, 1], [22, 1], [32, 2], [34, 16]].forEach(([at, v]) => view.setUint16(at, v, true));
  word(36, 'data');
  samples.forEach((v, i) => view.setInt16(44 + i * 2, Math.round(clamp(v, -1, 1) * 32767), true));
  return bytes;
}
