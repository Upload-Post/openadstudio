import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { ffmpeg } from './media.mjs';

/**
 * The sound of a cut: the music bed and what it really costs, the sound
 * effects, and the one ffmpeg graph that lays the voice, the bed and the
 * effects together. The voice comes in already at the loudness the apps play
 * at and is left alone; the bed steps aside while a line is said; an effect
 * lands on the sample it was asked for. All of it is worked out here as text
 * and numbers, so it is tested without ffmpeg; only making the effects and
 * reading a track's levels run it.
 */

/**
 * 48 kHz stereo. The voice and the effects sit in the middle at 0.7071 a side, which keeps the loudness measured
 * on their mono track; the limiter holds the same ceiling as the voice's own in studio.mjs. The bed fades in and
 * out as it always has.
 */
export const MIX = { rate: 48000, centre: 0.7071, peak: 0.8, fadeIn: 0.4, fadeOut: 1.2 };
/** The bed's volume is worked out every 240 samples (5 ms): a 12 dB move in steps too small to hear. */
const DUCK_STEP = 240;
/** The limiter of the mix, the voice's own in studio.mjs: 3 ms to catch a peak, 60 ms to let go. */
const LIMITER = { attack: 3, release: 60 };
/**
 * alimiter holds the sound back by its attack less one sample: 143 samples. Its `latency` option gives them back,
 * but only from FFmpeg 5.1 (Ubuntu 22.04 ships 4.4): the mix runs that much longer and as many are cut off its front.
 */
const LOOKAHEAD = Math.floor((MIX.rate * LIMITER.attack) / 1000) - 1;

const round = (value, digits = 3) => Math.round(value * 10 ** digits) / 10 ** digits;
const num = (value) => round(value, 3).toFixed(3);

// ------------------------------------------------------------------- music

/** Eleven Music is asked for this much: a little longer than any ad. */
const ELEVEN_SECONDS = 36;
// Another take changes the words: Eleven Music takes `seed` only with a composition plan, Mureka only words.
const anotherTake = (prompt, take) => (take > 0 ? `${prompt} Take ${take + 1}.` : prompt);

/**
 * The models that can make the bed; the first is the usual one. Mureka answers a whole track (about three minutes
 * that open on a quieter introduction, hence `intro`) for one price; Eleven Music makes the length asked and bills
 * every minute it starts. Eleven Music's first take is asked exactly as before, so a bed already made keeps its key;
 * one made as another take was sent with a seed, and is asked differently now.
 */
export const MUSIC_MODELS = [
  {
    id: 'mureka',
    name: 'Mureka V9',
    about: 'A whole track for one price. The bed starts where the music is fully going.',
    endpoint: 'mureka/v9/generate/instrumental',
    unit: 'track',
    usd: 0.045,
    seconds: null,
    intro: true,
    input: (prompt, take = 0) => ({ prompt: anotherTake(prompt, take) }),
  },
  {
    id: 'elevenlabs',
    name: 'Eleven Music',
    about: 'A 36-second track, steady from the first second. Billed by the started minute.',
    endpoint: 'elevenlabs/music/v2.5',
    unit: 'minute started',
    usd: 0.6,
    seconds: ELEVEN_SECONDS,
    intro: false,
    input: (prompt, take = 0) => ({
      prompt: anotherTake(`${prompt} Instrumental only, no vocals.`, take),
      music_length_ms: ELEVEN_SECONDS * 1000,
      force_instrumental: true,
      output_format: 'mp3_44100_192',
    }),
  },
];

/**
 * Plans are written as version 2 from the build that lets the owner choose the music model. A plan saved before
 * (version 1, or none) had its bed made by Eleven Music, the only model then.
 */
export const MUSIC_CHOICE_VERSION = 2;

/**
 * The model a plan's bed comes from when the plan names none: the usual one (Mureka), except for a plan saved
 * before the choice existed, which keeps Eleven Music. Its bed is then the one already made, under the same key.
 */
export function usualMusicModel(plan) {
  return Number(plan?.version) >= MUSIC_CHOICE_VERSION ? MUSIC_MODELS[0] : MUSIC_MODELS.find((model) => model.id === 'elevenlabs');
}

/** The model that makes this plan's bed: the one the plan names, or its usual one. */
export function musicModel(plan) {
  return MUSIC_MODELS.find((model) => model.id === plan?.music?.model) ?? usualMusicModel(plan);
}

/**
 * What fal charges for one bed, in USD. A track costs the model's price per track (fal's list gives Mureka per
 * "unit", which is not a track) and a minute model counts every started minute whole: 36 s is billed as 60.
 * A model asked for a set length (Eleven Music, 36 s) is billed for that length; `seconds` counts only for one
 * that is not. fal's own estimate of the request (`prices[endpoint].estimate`) is only a floor raiser: it may work
 * out a unit or a share of a minute, so it can only ever add to what the card says, never take away.
 * `model` is a row of MUSIC_MODELS or its id; `prices` is what fal.prices() answers.
 */
export function musicCostOf(model, seconds, prices = {}) {
  const row = typeof model === 'string' ? MUSIC_MODELS.find((item) => item.id === model) : model;
  if (!row) throw new Error(`Unknown music model ${model}`);
  const listed = prices?.[row.endpoint];
  const asked = Number.isFinite(row.seconds) ? row.seconds : seconds;
  const minutes = Math.max(1, Math.ceil((Number.isFinite(asked) ? asked : 0) / 60 - 1e-9));
  const card = row.unit === 'track' ? row.usd : minutes * (Number.isFinite(listed?.price) && listed.price > 0 ? listed.price : row.usd);
  // A price of nothing or less is a mistake in what fal answered, not a free bed.
  const estimate = Number.isFinite(listed?.estimate) && listed.estimate > 0 ? listed.estimate : 0;
  return round(Math.max(card, estimate), 4);
}

/** The level of each whole second of a sound, in dB of its RMS; silence reads -120. `samples` are mono, -1 to 1. */
export function secondLevels(samples, rate) {
  const levels = [];
  // A rate that is not a whole number of samples above 0 has no whole seconds to measure.
  if (!Number.isInteger(rate) || rate < 1 || !samples?.length) return levels;
  for (let start = 0; start + rate <= samples.length; start += rate) {
    let energy = 0;
    for (let index = start; index < start + rate; index += 1) energy += samples[index] * samples[index];
    levels.push(Math.max(-120, 10 * Math.log10(energy / rate)));
  }
  return levels;
}

const LEVEL_RATE = 8000;

/**
 * The level of each second of a sound file. Plain RMS, not the weighted loudness: an introduction differs from
 * the rest mostly in its bass and drums, which the loudness weighting discounts (on a Mureka track, 5.8 dB apart
 * against 4).
 */
export async function readLevels(file, { signal = null } = {}) {
  const { stdout } = await ffmpeg(['-i', file, '-vn', '-ac', '1', '-ar', String(LEVEL_RATE), '-f', 'f32le', '-'], { signal, binary: true, timeoutMs: 2 * 60_000 });
  // A copy, so the samples start on a four-byte boundary whatever buffer the output landed in.
  const bytes = new Uint8Array(stdout.subarray(0, stdout.length - (stdout.length % 4)));
  return secondLevels(new Float32Array(bytes.buffer), LEVEL_RATE);
}

const median = (list) => {
  const sorted = [...list].sort((one, other) => one - other);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const energyMean = (list) => 10 * Math.log10(list.reduce((sum, value) => sum + 10 ** (value / 10), 0) / list.length);

/**
 * Where a bed starts in its track, in whole seconds: the first second that is as loud as the track usually is
 * (within `tolerance` dB of its median second) and from which every `span`-second stretch of the `seconds`
 * needed stays so. A single second is too unsteady to judge alone; three are not. When the music dips somewhere
 * in every such stretch, the start from which it stays so the longest: the bed still opens on the music fully
 * going, never on a quieter passage that merely has fewer dips after it. A track shorter than needed starts at 0
 * and loops, as the bed always has.
 */
export function bedStart(levels, seconds, { tolerance = 3, span = 3 } = {}) {
  const need = Math.ceil((Number.isFinite(seconds) ? seconds : 0) - 1e-9);
  const list = (Array.isArray(levels) ? levels : []).map((value) => (Number.isFinite(value) ? value : -120));
  if (need < 1 || list.length < need) return 0;
  const floor = median(list) - tolerance;
  const width = Math.min(span, need);
  // From each second, how long the music stays at its level: up to the end of the first stretch that dips.
  const stays = [];
  let dip = list.length - width + 1;
  for (let at = list.length - width; at >= 0; at -= 1) {
    if (energyMean(list.slice(at, at + width)) < floor) dip = at;
    stays[at] = dip + width - 1 - at;
  }
  let best = null;
  for (let at = 0; at + need <= list.length; at += 1) {
    if (list[at] < floor) continue;
    if (stays[at] >= need) return at;
    if (!best || stays[at] > best.stays) best = { at, stays: stays[at] };
  }
  return best?.at ?? 0;
}

// ----------------------------------------------------------------- effects

/** A band-pass filter moved from `low` Hz up to `high` over `up` seconds and back over `down`, every 20 ms. */
function sweep(low, high, up, down = 0) {
  const steps = [];
  for (let index = 0; index * 0.02 <= up + down + 1e-9; index += 1) {
    const at = index * 0.02;
    const height = at <= up + 1e-9 ? Math.min(1, at / up) : Math.max(0, 1 - (at - up) / down);
    steps.push(`${at.toFixed(2)} bandpass f ${Math.round(low * (high / low) ** height)}`);
  }
  return `asendcmd=c='${steps.join(';')}',bandpass=f=${low}:width_type=o:w=1.4`;
}

// Three soft keystrokes, a click of noise over a dull thud, unevenly spaced and each a little different: even
// strokes would sound like a machine.
const strokes = [
  [0, 0.9, 170],
  [0.07, 0.65, 150],
  [0.165, 0.8, 190],
]
  .map(([at, level, thud]) => `${level}*gte(t,${at})*((2*random(0)-1)*exp(-250*(t-${at}))+0.35*sin(2*PI*${thud}*(t-${at}))*exp(-80*(t-${at})))`)
  .join('+');

/**
 * The effects, made by ffmpeg's own generators: nothing shipped, nothing licensed, nothing paid. `make` is the
 * whole recipe (the file is named after it), `seconds` its length, `lead` how long it builds before the moment it
 * marks (a whoosh is brightest 0.2 s in, so it starts 0.2 s before a move), `db` how far under full scale it plays:
 * each file is made to peak near full scale, and in the mix each side gets 0.71 of it, like the voice.
 */
export const EFFECTS = {
  // A camera move, and the cut from the opening into the first shot.
  whoosh: {
    make: `anoisesrc=d=0.46:c=pink:r=48000:a=1:seed=5,${sweep(500, 3000, 0.2, 0.26)},afade=t=in:d=0.2:curve=qsin,afade=t=out:st=0.22:d=0.24:curve=qsin,volume=11dB`,
    seconds: 0.46,
    lead: 0.2,
    db: -12,
  },
  // A mark landing on the recording.
  tick: {
    make: "aevalsrc='0.75*sin(2*PI*2100*t)*exp(-220*t)+0.25*sin(2*PI*3400*t)*exp(-320*t)':s=48000:d=0.03",
    seconds: 0.03,
    lead: 0,
    db: -10,
  },
  // A figure or a line of a card appearing: a short drop in pitch.
  pop: {
    make: "aevalsrc='0.9*sin(2*PI*40*(1-exp(-15*t)))*exp(-38*t)':s=48000:d=0.14,afade=t=out:st=0.12:d=0.02",
    seconds: 0.14,
    lead: 0,
    db: -8,
  },
  // Typing under a typed opening: one event every 0.25 s keeps the keys going.
  key: {
    make: `aevalsrc='${strokes}':s=48000:d=0.25,highpass=f=150,lowpass=f=7000,volume=5dB`,
    seconds: 0.25,
    lead: 0,
    db: -16,
  },
  // Building to a reveal: noise that rises in level and brightness and ends on the moment.
  rise: {
    make: `aevalsrc='(2*random(0)-1)*pow(10,-1.8*(1-t/0.8))':s=48000:d=0.8,${sweep(400, 5000, 0.8)},afade=t=out:st=0.785:d=0.015,volume=3dB`,
    seconds: 0.8,
    lead: 0.8,
    db: -12,
  },
};

/** How the effect files are written: mono, 16-bit samples at the rate of the mix. Part of their name, like the recipe. */
const SAMPLES = 's16';

/** The file an effect is kept in, named after its recipe: a changed recipe makes a new file, never reuses an old one. */
export function effectFile(kind) {
  const effect = EFFECTS[kind];
  if (!effect) throw new Error(`Unknown sound effect ${kind}`);
  return `sfx-${kind}-${createHash('sha256').update(`${effect.make}|${MIX.rate}|${SAMPLES}`).digest('hex').slice(0, 12)}.wav`;
}

/** Writes each effect's file into `dir` once and answers where they are: `{ whoosh: path, ... }`. */
export async function makeEffects(dir, { signal = null } = {}) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const files = {};
  for (const kind of Object.keys(EFFECTS)) {
    const file = join(dir, effectFile(kind));
    if (!existsSync(file)) {
      // Made beside its name and moved in whole, so a stopped run never leaves half a file to be reused. The name is
      // this call's own: two cuts making the effects at once must not write, or move, each other's half file.
      const part = `${file}.${process.pid}-${randomBytes(4).toString('hex')}.part`;
      try {
        await ffmpeg(['-f', 'lavfi', '-i', EFFECTS[kind].make, '-ar', String(MIX.rate), '-ac', '1', '-c:a', `pcm_${SAMPLES}le`, '-f', 'wav', part], { signal, timeoutMs: 60_000 });
        renameSync(part, file);
      } finally {
        rmSync(part, { force: true });
      }
    }
    files[kind] = file;
  }
  return files;
}

/** No two effects closer than `spacing` seconds, and none sounding in the last `quietEnd`, where the address is read. */
export const EVENTS = { spacing: 0.25, quietEnd: 1 };

/**
 * The effects of a cut, `[{ at, kind }]` in order, `at` being where the sound starts on the video's clock. It does
 * not guess what the picture does: whoever builds a segment puts its `events` on it. Added here: a whoosh that swells
 * into the cut from the opening into the first shot. Dropped: anything before the start, anything still sounding in
 * the last second (an effect is judged by where it ends: a rise is loudest on its last sample), or closer than
 * `spacing` to the one kept before it.
 */
export function soundEvents(timeline) {
  const segments = Array.isArray(timeline?.segments) ? timeline.segments : [];
  const end = (Number.isFinite(timeline?.seconds) ? timeline.seconds : 0) - EVENTS.quietEnd;
  const asked = [];
  // Times are kept to the millisecond they are given back in, so the spacing is judged on the times returned.
  const ask = (at, kind) => {
    if (Object.hasOwn(EFFECTS, kind) && Number.isFinite(at)) asked.push({ at: round(at), kind });
  };
  for (const segment of segments) {
    for (const event of Array.isArray(segment?.events) ? segment.events : []) ask(event?.at, event?.kind);
  }
  const cut = segments[1]?.start;
  if (Number.isFinite(cut)) ask(cut - EFFECTS.whoosh.lead, 'whoosh');
  asked.sort((one, other) => one.at - other.at);
  const kept = [];
  for (const event of asked) {
    if (event.at < 0 || event.at + EFFECTS[event.kind].seconds > end + 1e-9) continue;
    if (kept.length && event.at - kept[kept.length - 1].at < EVENTS.spacing - 1e-9) continue;
    kept.push(event);
  }
  return kept;
}

// ------------------------------------------------------------------ level

/** How close to its target a sound is brought (LU), and how many times it is measured at most to get there. */
export const LEVEL = { within: 0.2, rounds: 5, least: -12, most: 24, mix: 2 };

/**
 * How far the finished mix may be moved to the target, once the bed and the effects are in (`{ least, most }` in dB
 * for nextGain), or null to leave it as mixed. The voice was already brought to the target, so the mix only needs the
 * dB or so the bed and the effects add. With no line heard (a draft before any take is paid) there is nothing to level
 * to: the bed or the effects alone would be pushed up to the voice's loudness, and sound like the ad they are not.
 */
export function mixBounds(voiced) {
  return voiced ? { least: -LEVEL.mix, most: LEVEL.mix } : null;
}

/**
 * The next gain (dB) to bring a sound to `target` LUFS, from the gains tried so far and what each measured
 * (`[{ gain, measured }]`, in order). A limiter after the gain takes back more the louder it is driven, so one step of
 * the missing dB lands short: from the second try on, the step follows the line through the last two tries, how many
 * LU each dB really bought (never less than a quarter, never more than one). Null when the last try is close enough.
 */
export function nextGain(tries, target, { within = LEVEL.within, least = LEVEL.least, most = LEVEL.most } = {}) {
  const list = (Array.isArray(tries) ? tries : []).filter((one) => Number.isFinite(one?.gain) && Number.isFinite(one?.measured));
  const last = list.at(-1);
  if (!last || !Number.isFinite(target)) return null;
  const missing = target - last.measured;
  if (Math.abs(missing) < within) return null;
  const before = list.at(-2);
  const bought = before && Math.abs(last.gain - before.gain) > 0.05 ? (last.measured - before.measured) / (last.gain - before.gain) : 1;
  const rate = Math.min(1, Math.max(0.25, Number.isFinite(bought) ? bought : 1));
  const gain = Math.min(most, Math.max(least, last.gain + missing / rate));
  return Math.abs(gain - last.gain) < 0.01 ? null : round(gain, 2);
}

// --------------------------------------------------------------------- mix

/** The stretches of a cut where a line is being said, `[{ from, to }]` on the video's clock: what the bed steps aside for. */
export function speechTimes(timeline) {
  const lines = [];
  for (const segment of Array.isArray(timeline?.segments) ? timeline.segments : []) {
    if (!Number.isFinite(segment?.voice_at)) continue;
    const words = Array.isArray(segment.words) ? segment.words : [];
    const times = words.flatMap((word) => [word?.start, word?.end]);
    // The words' own times when every word has them; else the whole take, from where the voice starts for as long
    // as it speaks: a line left out would have the bed at full level under it.
    const [from, to] = words.length && times.every(Number.isFinite)
      ? [Math.min(...times), Math.max(...times)]
      : [segment.voice_at, segment.voice_at + (Number.isFinite(segment.spoken) ? segment.spoken : 0)];
    if (to > from) lines.push({ from: round(from), to: round(to) });
  }
  return lines;
}

// `max` takes two terms: a balanced tree keeps the expression shallow however many lines there are.
const tree = (terms) => (terms.length === 1 ? terms[0] : `max(${tree(terms.slice(0, terms.length >> 1))},${tree(terms.slice(terms.length >> 1))})`);
const since = (at) => (at >= 0 ? `t-${num(at)}` : `t+${num(-at)}`);

/**
 * The volume of the bed as an ffmpeg expression of `t`: `depth` dB down under each line, reached `down` seconds
 * after it starts to go and held to the last word, then back up over `up`. Ramps are straight in dB, and lines
 * closer than the ramps simply share the dip. With no line it is `1`.
 */
export function duckExpression(lines, { depth = 12, down = 0.12, up = 0.3 } = {}) {
  const terms = (Array.isArray(lines) ? lines : [])
    .filter((line) => Number.isFinite(line?.from) && Number.isFinite(line?.to) && line.to > line.from)
    .map((line) => `clip(min((${since(line.from - down)})/${down},(${num(line.to + up)}-t)/${up}),0,1)`);
  return terms.length ? `pow(10,-${depth}/20*${tree(terms)})` : '1';
}

/**
 * The ffmpeg inputs and filter that mix a cut's sound into one stereo track of `seconds`, ending at `out`.
 * - `voices`: `[{ file, at = 0, lines }]`, mono tracks already at the loudness they play at, placed at `at`;
 *   `lines` are the stretches where each speaks (speechTimes), which the bed steps aside for.
 * - `music`: `{ file, gain = 0, from = 0 }` or null: the track, the dB that bring it to the bed's level (studio.mjs
 *   works it out as MUSIC.lufs minus the track's measured loudness), and where in it the bed starts (bedStart). It
 *   loops if it runs out.
 * - `events`: soundEvents(); `effects`: makeEffects(). An event whose effect has no file is left out.
 * Every file is one input, however often it plays. The sum is not scaled (`normalize=0`), so the voice keeps its
 * level; the limiter only catches peaks, and gives back its 3 ms look-ahead so nothing lands late. Lengths and
 * places are counted in samples, never read off timestamps, and every filter and option is one FFmpeg 4.4 has.
 */
export function mixGraph({ voices = [], music = null, events = [], seconds, effects = {} }) {
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('A mix needs a length.');
  const { rate, centre } = MIX;
  const length = Math.round(seconds * rate);
  const middle = `pan=stereo|c0=${centre}*c0|c1=${centre}*c0`;
  const inputs = [];
  // amix times the sum by its first input and, with `duration=first`, ends with it: silence as long as the mix (and
  // the limiter's look-ahead) goes first. When the first input was an effect, the sum lost its timestamps as that
  // effect ended, and the padding after it was cut away.
  const chains = [`anullsrc=r=${rate}:cl=stereo,atrim=end_sample=${length + LOOKAHEAD}[clock]`];
  const parts = ['[clock]'];
  const input = (...args) => {
    inputs.push(...args);
    return inputs.filter((arg) => arg === '-i').length - 1;
  };

  (Array.isArray(voices) ? voices : []).forEach((voice, index) => {
    const delay = voice.at > 0 ? `adelay=delays=${Math.round(voice.at * rate)}S:all=1,` : '';
    chains.push(`[${input('-i', voice.file)}:a]aresample=${rate},aformat=channel_layouts=mono,${delay}${middle}[voice${index}]`);
    parts.push(`[voice${index}]`);
  });

  if (music?.file) {
    const lines = (Array.isArray(voices) ? voices : []).flatMap((voice) => voice.lines ?? []);
    const start = Math.round((Number.isFinite(music.from) ? Math.max(0, music.from) : 0) * rate);
    const gain = Number.isFinite(music.gain) ? music.gain : 0;
    chains.push(
      [
        `[${input('-stream_loop', '-1', '-i', music.file)}:a]aresample=${rate}`,
        'aformat=channel_layouts=stereo',
        // Cut by counting samples, then timed by them on the video's clock, which is the clock of the lines: a looped
        // track's timestamps jump ahead at every seam, its samples do not.
        `atrim=start_sample=${start}:end_sample=${start + length}`,
        'asetpts=N/SR/TB',
        `volume=${gain.toFixed(2)}dB`,
        `asetnsamples=n=${DUCK_STEP}:p=0`,
        `volume='${duckExpression(lines)}':eval=frame`,
        `afade=t=in:st=0:d=${MIX.fadeIn}`,
        `afade=t=out:st=${num(Math.max(0, seconds - MIX.fadeOut))}:d=${MIX.fadeOut}[bed]`,
      ].join(',')
    );
    parts.push('[bed]');
  }

  const byKind = new Map();
  for (const event of Array.isArray(events) ? events : []) {
    if (!Object.hasOwn(EFFECTS, event?.kind) || !effects?.[event.kind] || !Number.isFinite(event.at) || event.at < 0) continue;
    byKind.set(event.kind, [...(byKind.get(event.kind) ?? []), event]);
  }
  let count = 0;
  for (const [kind, list] of byKind) {
    const copies = list.map((_, index) => `[${kind}${index}]`);
    chains.push(`[${input('-i', effects[kind])}:a]aresample=${rate},aformat=channel_layouts=mono,volume=${EFFECTS[kind].db}dB,asplit=${list.length}${copies.join('')}`);
    list.forEach((event, index) => {
      chains.push(`${copies[index]}adelay=delays=${Math.round(event.at * rate)}S:all=1,${middle}[fx${count}]`);
      parts.push(`[fx${count}]`);
      count += 1;
    });
  }

  chains.push(
    [
      `${parts.join('')}amix=inputs=${parts.length}:duration=first:normalize=0:dropout_transition=0`,
      `alimiter=limit=${MIX.peak}:attack=${LIMITER.attack}:release=${LIMITER.release}:level=false`,
      // What the limiter held back is cut off the front: the sound is back on its samples, exactly `seconds` long.
      `atrim=start_sample=${LOOKAHEAD}:end_sample=${LOOKAHEAD + length}`,
      'asetpts=N/SR/TB[mix]',
    ].join(',')
  );
  return { inputs, filter: chains.join(';'), out: '[mix]' };
}
