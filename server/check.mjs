import { spawn } from 'node:child_process';

import { LEGIBLE } from './camera.mjs';
import { CANVAS, LOOK, PIECE_WORDS, PROOF_TOPIC, SAFE, TYPE, adTopic, adTopicWords, answerFigure, askRows, believableProof, buildAss, claimsReach, copiedRun, figuresOfText, inSafe, openingStyle, openings, ownSite, presenterLines, offTopic, proofOptions, proofParts, proofRefusal, quotesEntry, resultShot, shotSeconds, textWidth, words } from './creative.mjs';
import { textWidth as filmTextWidth } from './finish.mjs';
import { MediaError, ffmpeg, probe, videoTools } from './media.mjs';
import { activity, median, readFrame, trustedHeights } from './screen.mjs';
import { filmFindings, filmWords, plainOf } from './script.mjs';

/**
 * The check of a finished video: what a viewer would trip on, measured from its pixels and its sound with ffmpeg
 * alone, in a few seconds and for nothing. `checkVideo` only reads the file into measures; every rule is in
 * `findingsOf`, a pure function of those measures, so the rules are tested without ffmpeg. A finding names the
 * second and the shot, says what is wrong in the owner's words, and what to do about it.
 */

/**
 * What a finished ad is held to. Sizes are px of the canvas, times seconds, sound LUFS and dB.
 * A finding is a `fail` when a platform may refuse the ad or a viewer loses part of it (cannot read it, cannot hear
 * it, sees it stop); a `warn` when it plays, but weaker than it should.
 * - `smallest`: TikTok refuses a picture under 540x960; `seconds`: an in-feed ad runs 5 to 60 s, most viewers are
 *   gone by 34.
 * - `still`: a stretch where the picture does not change fails from 3 s and is weak past 2 s; in the first `opening`
 *   seconds, where a viewer decides to stay, past `early`. `share`: TikTok's line for an ad that is mostly still
 *   pictures; `near`: close enough to it to warn. A still that is `dark` (this `share` of it under grey `level`) looks
 *   like the video has ended.
 * - `letters`: the recording's letters on the canvas, the camera's own minimum, at the closest view a shot holds.
 *   `wide`: small letters on screen this long, and longer than readable ones, are more than the camera's wide opening
 *   (0.8 s and a move): most of the shot cannot be read. `edge`: a line whose ink touches a side of the window (within
 *   this share of its height, for the soft pixels of a letter) runs past it. Not more: a line faded out by the look's
 *   72 px ramp stops 23 px or more before the side, and must not count as cut.
 * - `loudness`: the range ads play at (the voice is mixed to -14); `peak`: true peak, over which an app's own
 *   encoding can crackle; `silence`: under `level` for longer than `seconds` is heard as nothing; `audible`: a whole
 *   sound under this many LUFS is heard as none (TikTok asks for a sound track that can be heard).
 */
export const CHECK = {
  size: { width: CANVAS.width, height: CANVAS.height },
  smallest: { width: 540, height: 960 },
  seconds: { least: 5, most: 60, long: 34 },
  still: { fail: 3, warn: 2, opening: 3, early: 1, share: 0.5, near: 0.4 },
  dark: { level: 40, share: 0.9 },
  letters: LEGIBLE.min,
  wide: 2,
  edge: 0.06,
  loudness: { low: -16, high: -12 },
  peak: -1,
  silence: { level: -50, seconds: 1.5 },
  audible: -45,
};

/** How TikTok's rules are put to the owner: what may happen, never a promise that it will. */
export const TIKTOK_RISK = 'TikTok may reject it or deliver it less';

// Activity is followed on a copy this small (long side), ten frames a second, the way screen.mjs follows a recording.
// Each of its frames is the picture up to 0.05 s after its time, so a still's ends are known to about that.
const MOTION = { side: 192, fps: 10 };
// The recording is read twice a second at the video's own size, never in the first or last 0.2 s of a shot: a frame
// there may still hold the shot before or the one after. Each frame must be the picture at its own time for that.
const LETTERS = { fps: 2, inset: 0.2 };
// The level of the sound every 50 ms, on a mono copy at 8 kHz: enough to hear a gap, small enough to keep whole.
const LEVELS = { rate: 8000, step: 0.05 };

const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const round = (value, places = 1) => Math.round(value * 10 ** places) / 10 ** places;
/** Seconds as the owner reads them: one decimal, none when whole. */
const sec = (value) => String(round(value, 1));

// ---------------------------------------------------------------------------
// Reading the file. Thin: ffmpeg gives grey frames and samples, the pure parts below make sense of them.

/**
 * Checks a finished video. `shots`: `[{ id, kind, start, seconds }]` as the cut records them beside the video
 * (`out/<hook>.json`); a shot may also carry `face: 'full'` (the person on camera), `window` (its own) and `lead`
 * (the recording it starts on, `{ seconds, window }`: read as a part of its own, see shotsOf). `window`:
 * the rectangle of the canvas where the recordings are shown, `{ x, y, w, h }` in canvas px; without it, the whole
 * picture. Recording shots (`kind: 'footage'`) and shots with a window of their own are read for their letters and
 * for lines cut at an edge; with no shots at all, only what holds for the whole video is checked. A window that is
 * given but holds no part of the canvas (in fractions, with no size, off it) throws: it would switch the reading off.
 * `quiet`: the stretches meant to be silent, `[{ from, to }]` in seconds (the lines of a free draft that have no take
 * yet): no gap in them is reported, nor how loud the whole is, which those lines leave lower than the ad will be.
 * Answers `{ findings: [{ id, level, at, shot, what, fix }], measures }`: fails first, then by time.
 */
export async function checkVideo(file, { shots = null, window = null, quiet = null, signal = null } = {}) {
  const started = Date.now();
  windowOf(window, 'The window');
  for (const shot of Array.isArray(shots) ? shots : []) {
    windowOf(shot?.window, `The window of shot ${shot?.id ?? '(no id)'}`);
    windowOf(shot?.lead?.window, `The window of the start of shot ${shot?.id ?? '(no id)'}`);
  }
  const tools = await videoTools();
  if (!tools.ffmpeg || !tools.ffprobe) throw new MediaError('ffmpeg is not installed.');
  const info = await probe(file);
  if (!info.picture || !info.width || !info.height) throw new MediaError('It has no picture.');
  // A file written to a pipe may not say how long it is: its length is then what the picture lasts.
  const known = info.seconds > 0 ? info.seconds : null;
  const parts = shotsOf(shots, known);
  const [motion, recording, sound] = await Promise.all([
    readMotion(file, info, { signal }),
    readRecording(file, info, parts, window, { signal }),
    info.sound ? readSound(file, { signal }) : null,
  ]);
  const seconds = known ?? motion.seconds;
  const timed = parts
    .map((shot, index) => ({ ...shot, end: Math.min(shot.end, seconds), ...(recording[index] ?? {}) }))
    .filter((shot) => shot.start < seconds);
  const measures = {
    width: info.width,
    height: info.height,
    fps: finite(info.fps) ? round(info.fps, 3) : null,
    seconds: round(seconds, 2),
    still: stillsOf(motion.still, timed),
    still_share: motion.share,
    change: motion.change.map((value) => round(value, 3)),
    shots: timed.map((shot) => ({ ...shot, start: round(shot.start, 2), end: round(shot.end, 2) })),
    sound: Boolean(sound),
    // The sound is heard against the picture: a sound that ends before it leaves the rest silent.
    ...(sound ? { ...sound.loudness, silence: quietStretches(levelsOf(sound.samples, LEVELS.rate, LEVELS.step, { seconds }), LEVELS.step, CHECK.silence) } : {}),
    ...(Array.isArray(quiet) && quiet.length ? { quiet } : {}),
    ms: Date.now() - started,
  };
  return { findings: findingsOf(measures), measures };
}

/** The picture's activity: its still stretches (each until the frame that changes), how dark each is, change per second. */
async function readMotion(file, info, { signal }) {
  const small = fitSide(info, MOTION.side);
  const motion = activity({ width: small.width, height: small.height, fps: MOTION.fps });
  const dark = [];
  await eachFrame(
    ['-i', file, '-map', '0:V:0', '-an', '-sn', '-dn', '-vf', `fps=${MOTION.fps},scale=${small.width}:${small.height}:flags=area,format=gray`, '-f', 'rawvideo', '-'],
    small.width * small.height,
    (frame) => {
      motion.push(frame);
      dark.push(darkShare(frame));
    },
    { signal, timeoutMs: timeFor(info.seconds) }
  );
  if (!dark.length) throw new MediaError('No picture came out of it.');
  const seconds = info.seconds > 0 ? info.seconds : dark.length / MOTION.fps;
  const read = motion.finish(seconds);
  return { seconds, change: read.change, ...heldStills(read.still, dark, { fps: MOTION.fps, seconds }) };
}

/**
 * The recording in each shot that shows one, read twice a second inside its window: `[reading | null]` by shot, a
 * reading with `read: 0` when its window misses the picture or the shot is too short to read.
 * One pass over the whole video at its own size; each frame is cut to the window of the shot it falls in.
 */
async function readRecording(file, info, shots, window, { signal }) {
  const toVideo = info.width / CANVAS.width;
  const frame = { x: 0, y: 0, w: info.width, h: info.height };
  const plans = shots.map((shot) => {
    const asked = rectOf(shot.window) ?? (shot.kind === 'footage' ? (rectOf(window) ?? { x: 0, y: 0, w: CANVAS.width, h: CANVAS.height }) : null);
    if (!asked) return null;
    const box = clip({ x: asked.x * toVideo, y: asked.y * toVideo, w: asked.w * toVideo, h: asked.h * toVideo }, frame);
    return { box, from: shot.start + LETTERS.inset, to: shot.end - LETTERS.inset, frames: [] };
  });
  // Letters are read in px of the video; the rule is in px of the canvas.
  const readings = () => plans.map((plan) => plan && readShot(plan.frames, plan.box?.w ?? 0, { scale: 1 / toVideo }));
  if (!plans.some((plan) => plan?.box && plan.to >= plan.from)) return readings();
  let index = -1;
  await eachFrame(
    // `round=up` makes frame k the picture on screen at k / fps s (its last frame by then). The default rounding hands
    // over the picture of up to 0.25 s later, which is the next shot's when a shot ends just after.
    ['-i', file, '-map', '0:V:0', '-an', '-sn', '-dn', '-vf', `fps=${LETTERS.fps}:round=up,format=gray`, '-f', 'rawvideo', '-'],
    info.width * info.height,
    (gray) => {
      index += 1;
      const at = index / LETTERS.fps;
      const plan = plans.find((item) => item?.box && at >= item.from - 1e-6 && at <= item.to + 1e-6);
      if (!plan) return;
      const { box } = plan;
      plan.frames.push({ at, ...readFrame(cropGray(gray, info.width, box), box.w, box.h) });
    },
    { signal, timeoutMs: timeFor(info.seconds) }
  );
  return readings();
}

/**
 * The sound: its loudness and true peak (ebur128, as BS.1770 measures them) and its samples on the video's clock,
 * for levelsOf: silent where the sound starts late or has a hole.
 */
async function readSound(file, { signal }) {
  const timeoutMs = 2 * 60_000;
  const [meter, samples] = await Promise.all([
    // Printed as each 100 ms is measured, so no log level can hide it. Its times are the video's.
    ffmpeg(['-i', file, '-map', '0:a:0', '-vn', '-af', 'ebur128=peak=true:metadata=1,ametadata=mode=print:file=-', '-f', 'null', '-'], { signal, timeoutMs }),
    // Raw samples carry no times: `first_pts=0` pads with silence up to where the sound starts, `async=1` fills a hole.
    ffmpeg(['-i', file, '-map', '0:a:0', '-vn', '-af', 'aresample=async=1:first_pts=0', '-ac', '1', '-ar', String(LEVELS.rate), '-f', 'f32le', '-'], { signal, timeoutMs, binary: true }),
  ]);
  // A copy, so the samples start on a four-byte boundary whatever buffer the output landed in.
  const bytes = new Uint8Array(samples.stdout.subarray(0, samples.stdout.length - (samples.stdout.length % 4)));
  return { loudness: readLoudness(meter.stdout) ?? { loudness: null, range: null, peak: null, peak_at: null }, samples: new Float32Array(bytes.buffer) };
}

/** Generous: the file is decoded at many times real time, but a busy machine is slower. */
const timeFor = (seconds) => 60_000 + (seconds > 0 ? seconds : 600) * 2000;

/**
 * Runs ffmpeg and hands each raw frame of `bytes` bytes to `each` as it arrives, so only the frame in hand is kept
 * (screen.mjs reads its recordings the same way). Every frame is a fresh buffer.
 */
async function eachFrame(args, bytes, each, { signal = null, timeoutMs = 120_000 } = {}) {
  const tools = await videoTools();
  if (!tools.ffmpeg) throw new MediaError('ffmpeg is not installed.');
  if (signal?.aborted) throw signal.reason ?? new MediaError('Stopped.');
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(tools.ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'error', ...args], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (error) {
      reject(new MediaError(`Could not start ffmpeg: ${error.message}`));
      return;
    }
    let frame = Buffer.allocUnsafe(bytes);
    let filled = 0;
    let failure = null;
    let err = '';
    child.stdout.on('data', (chunk) => {
      let offset = 0;
      while (offset < chunk.length && !failure) {
        const take = Math.min(bytes - filled, chunk.length - offset);
        chunk.copy(frame, filled, offset, offset + take);
        filled += take;
        offset += take;
        if (filled === bytes) {
          const done = frame;
          frame = Buffer.allocUnsafe(bytes);
          filled = 0;
          try {
            each(done);
          } catch (error) {
            failure = error;
            child.kill('SIGKILL');
          }
        }
      }
    });
    child.stderr.on('data', (chunk) => {
      err = (err + chunk).slice(-2000);
    });
    const timer = setTimeout(() => {
      failure = failure ?? new MediaError('Reading the video took too long.');
      child.kill('SIGKILL');
    }, timeoutMs);
    const abort = () => child.kill('SIGKILL');
    signal?.addEventListener('abort', abort, { once: true });
    child.on('error', (error) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      reject(new MediaError(`Could not start ffmpeg: ${error.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (signal?.aborted) reject(signal.reason ?? new MediaError('Stopped.'));
      else if (failure) reject(failure);
      else if (code !== 0) reject(new MediaError(err.trim().split(/\r?\n/).filter(Boolean).slice(-2).join(' ').slice(0, 300) || `ffmpeg stopped with code ${code}.`));
      else resolve();
    });
  });
}

// ---------------------------------------------------------------------------
// Pure parts: numbers in, numbers or findings out.

/**
 * The shots on the video's clock, `{ id, kind, start, end }` in order of start, cut to its `seconds`; `face` and
 * `window` are kept when given, and a shot a scene drew is of kind `scene`. A shot that starts on a recording (`lead: { seconds, window }`, the opening on the
 * result) is two parts under its id: that recording, read in its own window, then the rest. With no usable shot, the
 * whole video as one shot with no name.
 */
export function shotsOf(shots, seconds) {
  const length = finite(seconds) && seconds > 0 ? seconds : Infinity;
  const list = (Array.isArray(shots) ? shots : [])
    .filter((shot) => shot && finite(shot.start) && finite(shot.seconds) && shot.seconds > 0 && shot.start >= 0 && shot.start < length)
    .flatMap((shot) => {
      const id = typeof shot.id === 'string' && shot.id ? shot.id : null;
      const end = Math.min(length, shot.start + shot.seconds);
      const rest = {
        id,
        // A shot a scene drew (`scene`) is not read as a recording: its scene was checked before it was used.
        kind: typeof shot.scene === 'string' && shot.scene ? 'scene' : typeof shot.kind === 'string' && shot.kind ? shot.kind : null,
        ...(shot.face === 'full' || shot.face === 'corner' ? { face: shot.face } : {}),
        ...(rectOf(shot.window) ? { window: rectOf(shot.window) } : {}),
        start: shot.start,
        end,
      };
      const lead = shot.lead;
      if (!(finite(lead?.seconds) && lead.seconds > 0 && shot.start + lead.seconds < end)) return [rest];
      const cut = shot.start + lead.seconds;
      // The glimpse of the result an opening starts on: its figure is read in large type above it, the recording only shows it is real.
      return [{ id, kind: 'footage', glimpse: true, ...(rectOf(lead.window) ? { window: rectOf(lead.window) } : {}), start: shot.start, end: cut }, { ...rest, start: cut }];
    })
    .sort((one, other) => one.start - other.start);
  return list.length ? list : [{ id: null, kind: null, start: 0, end: length }];
}

/** The shot a moment falls in: the last one started by then that has not ended. null in a gap or past the end. */
export function shotAt(shots, at) {
  let found = null;
  for (const shot of shots) if (at >= shot.start - 1e-6 && at < shot.end - 1e-6) found = shot;
  return found ?? (shots.length && Math.abs(at - shots[shots.length - 1].end) < 1e-6 ? shots[shots.length - 1] : null);
}

/**
 * activity()'s still stretches as a viewer sees them. activity() ends a still on its last frame that looks the same;
 * the picture holds until the next frame comes, so each runs one frame (of `fps`) longer, never past `seconds`. A
 * still is `dark` when its frames are, on average, CHECK.dark.share under grey CHECK.dark.level: `darks` is the dark
 * share of each frame read, `fps` a second. Answers `{ still: [{ from, to, dark }], share }`, `share` the part of
 * `seconds` the stills fill.
 */
export function heldStills(stills, darks, { fps = MOTION.fps, seconds = null } = {}) {
  const end = finite(seconds) && seconds > 0 ? seconds : Infinity;
  const shares = Array.isArray(darks) || ArrayBuffer.isView(darks) ? darks : [];
  const still = [];
  for (const { from, to } of (Array.isArray(stills) ? stills : []).filter((one) => finite(one?.from) && finite(one?.to) && one.to > one.from)) {
    const seen = Array.from(shares.slice(Math.round(from * fps), Math.round(to * fps) + 1)).filter(finite);
    const dark = seen.length > 0 && seen.reduce((sum, share) => sum + share, 0) / seen.length >= CHECK.dark.share;
    still.push({ from: round(from, 2), to: round(to < end - 1e-6 ? Math.min(end, to + 1 / fps) : to, 2), dark });
  }
  const share = end < Infinity ? round(still.reduce((sum, one) => sum + one.to - one.from, 0) / end, 3) : null;
  return { still, share };
}

/**
 * The still stretches with the shots they fall in: `[{ from, to, shot, shots, dark }]`, `shots` the ids of the shots
 * it shows in, in order, `shot` the first (null in no named shot). A real cut changes the picture and so ends a still:
 * one that runs on past a listed cut is a cut nobody sees (the same picture on both sides, or shot times that are
 * off), so the still is kept whole, as the viewer sees it. A proof that is meant to hold is still judged by its own
 * length: the cut to the card after it ends the still. A shot the still is in for less than `least` is not counted:
 * a still's ends are known to a tenth of a second, so a sliver past a cut is that.
 */
export function stillsOf(stills, shots, { least = 1 / MOTION.fps } = {}) {
  const list = (Array.isArray(shots) ? shots : []).filter((shot) => finite(shot?.start) && finite(shot?.end));
  const edges = [...new Set(list.flatMap((shot) => [shot.start, shot.end]))].sort((one, other) => one - other);
  const found = [];
  for (const still of Array.isArray(stills) ? stills : []) {
    if (!(finite(still?.from) && finite(still?.to) && still.to > still.from)) continue;
    const cuts = [still.from, ...edges.filter((edge) => edge > still.from + 1e-6 && edge < still.to - 1e-6), still.to];
    const ids = [];
    for (let at = 0; at + 1 < cuts.length; at += 1) {
      if (cuts[at + 1] - cuts[at] < least - 1e-6) continue;
      const id = shotAt(list, (cuts[at] + cuts[at + 1]) / 2)?.id ?? null;
      if (id !== null && !ids.includes(id)) ids.push(id);
    }
    found.push({ from: round(still.from, 2), to: round(still.to, 2), shot: ids[0] ?? null, shots: ids, dark: Boolean(still.dark) });
  }
  return found;
}

/** The share of a grey frame darker than `level`: near 1 for a nearly black picture. */
export function darkShare(gray, level = CHECK.dark.level) {
  if (!gray?.length) return 0;
  let dark = 0;
  for (let index = 0; index < gray.length; index += 1) if (gray[index] < level) dark += 1;
  return dark / gray.length;
}

/**
 * The lines of one frame (as readFrame gives them) whose ink touches a side of the window `width` px wide: within
 * CHECK.edge of the line's height, and never less than 2 px, since the soft edge of a cut letter may read as
 * background. Each comes back with `side`: 'left', 'right' or 'both'.
 */
export function cutLines(lines, width) {
  const cut = [];
  for (const line of Array.isArray(lines) ? lines : []) {
    if (!(finite(line?.x) && finite(line?.w) && finite(line?.h))) continue;
    const near = Math.max(2, CHECK.edge * line.h);
    const left = line.x <= near;
    const right = line.x + line.w >= width - near;
    if (left || right) cut.push({ ...line, side: left && right ? 'both' : left ? 'left' : 'right' });
  }
  return cut;
}

/**
 * What the frames read in one shot say about its recording. `frames`: `[{ at, lines }]` in order, `lines` as
 * readFrame gives them; `width` of the window they were read in, px; `scale`: px of the canvas for each px read;
 * `step`: seconds between two frames read. What one frame alone shows does not count when more were read: it may be
 * caught in a camera move, or hold the next shot when the shot list is a little off.
 * - `letters`: the letter height (canvas px) at the closest view the shot holds: the largest median of a frame's
 *   trusted lines (screen.mjs) that two frames reach. The wide view a shot opens on is there to show where we are,
 *   not to be read. `letters_at`: the first frame that reaches it.
 * - `small`, `readable`: the seconds read with letters under CHECK.letters and with letters at least that tall;
 *   `small_at` the first frame of the small ones. A shot small for most of it shows more than its wide opening.
 * - `cut`: the most lines that run past a side in two frames (the fewer of the two); `cut_at` the first frame with as
 *   many, `sides` its sides.
 */
export function readShot(frames, width, { scale = 1, step = 1 / LETTERS.fps } = {}) {
  const list = (Array.isArray(frames) ? frames : []).filter(Boolean).map((frame) => ({ at: frame.at, lines: Array.isArray(frame.lines) ? frame.lines : [] }));
  const need = Math.min(2, list.length);
  const sizes = trustedHeights(list)
    .map((heights, index) => ({ at: list[index].at, value: median(heights) }))
    .filter((size) => size.value !== null)
    .map((size) => ({ at: size.at, value: round(size.value * scale, 1) }));
  const letters = held(sizes, need);
  const small = sizes.filter((size) => size.value < CHECK.letters);
  const cut = held(list.map((frame) => ({ at: frame.at, lines: cutLines(frame.lines, width) })).map((frame) => ({ ...frame, value: frame.lines.length })), need);
  const worst = cut && cut.value > 0 ? cut : null;
  const sides = worst ? [...new Set(worst.lines.flatMap((line) => (line.side === 'both' ? ['left', 'right'] : [line.side])))].sort() : [];
  return {
    read: list.length,
    letters: letters?.value ?? null,
    letters_at: letters?.at ?? null,
    small: round(small.length * step, 2),
    small_at: small[0]?.at ?? null,
    readable: round((sizes.length - small.length) * step, 2),
    cut: worst ? worst.value : 0,
    cut_at: worst ? worst.at : null,
    sides,
  };
}

/** The largest `value` that `need` of the entries reach: the first entry that reaches it, with that value; null with fewer entries. */
function held(entries, need) {
  if (!(need >= 1) || entries.length < need) return null;
  const value = entries.map((entry) => entry.value).sort((one, other) => other - one)[need - 1];
  return { ...entries.find((entry) => entry.value >= value), value };
}

/**
 * The level of each `step` seconds of mono samples (-1 to 1), in dB of their RMS; silence reads -120. With `seconds`,
 * the levels cover that long and no more, silent where there are no samples: a sound that ends before the picture.
 */
export function levelsOf(samples, rate, step, { seconds = null } = {}) {
  const size = Math.round(rate * step);
  const levels = [];
  if (!(size >= 1)) return levels;
  const length = samples?.length ?? 0;
  const count = finite(seconds) && seconds > 0 ? Math.floor(seconds / step + 1e-6) : Math.floor(length / size);
  for (let at = 0; at < count; at += 1) {
    let energy = 0;
    for (let index = at * size; index < Math.min(length, (at + 1) * size); index += 1) energy += samples[index] * samples[index];
    levels.push(Math.max(-120, 10 * Math.log10(energy / size)));
  }
  return levels;
}

/** Stretches where every level (one each `step` s) is under `level` dB for longer than `seconds`: `[{ from, to }]`. */
export function quietStretches(levels, step, { level = CHECK.silence.level, seconds = CHECK.silence.seconds } = {}) {
  const found = [];
  let start = -1;
  const close = (end) => {
    if (start >= 0 && (end - start) * step > seconds + 1e-9) found.push({ from: round(start * step, 2), to: round(end * step, 2) });
    start = -1;
  };
  (Array.isArray(levels) ? levels : []).forEach((value, index) => {
    if (finite(value) && value < level) {
      if (start < 0) start = index;
    } else close(index);
  });
  close(levels?.length ?? 0);
  return found;
}

/**
 * The loudness of a sound from what ffmpeg's ebur128 printed through ametadata: the integrated loudness (LUFS) and
 * range (LU) of the last 100 ms it measured, the true peak in dB (the largest of any channel; FFmpeg 4.4 prints only
 * the channels') and the moment it was first reached. null when nothing was measured.
 */
export function readLoudness(text) {
  let at = null;
  let loudness = null;
  let range = null;
  let peak = null;
  let peakAt = null;
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    const time = line.match(/\bpts_time:\s*(-?\d+(?:\.\d+)?)/);
    if (time) {
      at = Number(time[1]);
      continue;
    }
    const pair = line.match(/^lavfi\.r128\.([A-Za-z_.0-9]+)=(-?[\d.]+(?:e[-+]?\d+)?|-?inf)$/i);
    if (!pair) continue;
    const value = /inf$/i.test(pair[2]) ? (pair[2].startsWith('-') ? -Infinity : Infinity) : Number(pair[2]);
    if (pair[1] === 'I') loudness = value;
    else if (pair[1] === 'LRA') range = value;
    else if (/^true_peaks?(_ch\d+)?$/.test(pair[1]) && finite(value) && (peak === null || value > peak)) {
      peak = value;
      peakAt = at;
    }
  }
  if (loudness === null) return null;
  return {
    loudness: finite(loudness) ? round(loudness, 1) : null,
    range: finite(range) ? round(range, 1) : null,
    peak: peak > 0 ? round(20 * Math.log10(peak), 1) : null,
    peak_at: peak > 0 && finite(peakAt) ? round(peakAt, 1) : null,
  };
}

/** A grey frame's rectangle `{ x, y, w, h }` (whole px, inside it) as a frame of its own. */
export function cropGray(gray, width, box) {
  const out = new Uint8Array(box.w * box.h);
  for (let row = 0; row < box.h; row += 1) {
    const from = (box.y + row) * width + box.x;
    out.set(gray.subarray(from, from + box.w), row * box.w);
  }
  return out;
}

// ------------------------------------------------------------------ findings

/** A shot as the owner knows it: the opening, or shot N. */
function named(shot) {
  if (!shot?.id) return null;
  if (/^h\d+$/.test(shot.id)) return 'the opening';
  const beat = shot.id.match(/^b(\d+)$/);
  if (beat) return `shot ${beat[1]}`;
  // A filmed scene is one shot after another without names of their own: its parts are its lines, then its closing card.
  const line = shot.id.match(/^l(\d+)$/);
  if (line) return `line ${line[1]}`;
  return shot.kind === 'closing' ? 'the closing card' : `shot ${shot.id}`;
}

const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
/** "In shot 5, from 18 s to 20.6 s,", "In shot 3 and shot 4, ..." or "From 18 s to 20.6 s," when no shot has a name. */
function when(shots, from, to) {
  const span = `from ${sec(from)} s to ${sec(to)} s`;
  const names = [...new Set(shots.map(named).filter(Boolean))];
  if (!names.length) return `${capital(span)},`;
  return `In ${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]}, ${span},`;
}

/** What to do about a shot that stops moving, by what the shot is. */
function stillFix(shot, dark) {
  const light = dark ? ' on a light background' : '';
  if (shot?.face === 'full' || shot?.kind === 'presenter') return 'The clip of the person stops before the line does: make the clip as long as what is said.';
  if (shot?.kind === 'proof') return `Let the proof move${light}: the stars or the figure pop, the quote appears as it is said, and it ends a beat after its line.`;
  if (shot?.kind === 'card') return `Let the words come in as they are said${light}, and end the card a beat after its line.`;
  if (shot?.kind === 'footage') return 'Let the camera move over the recording, or use a part of it where something happens.';
  if (shot?.kind === 'image') return 'Let the picture move: a slow push in.';
  if (shot?.kind === 'scene') return 'Nobody moves there: ask Claude to leave that stretch out of the cut, or film the scene again.';
  return `Keep something moving${light}: a camera move, words that appear as they are said, the person talking.`;
}

/**
 * Every rule of the check, from the measures `checkVideo` takes. `measures.shots` are the shots of shotsOf, each with
 * the reading of its recording when it was read (readShot). Answers the findings, fails first, then by time.
 */
export function findingsOf(measures) {
  const m = measures ?? {};
  const listed = (Array.isArray(m.shots) ? m.shots : []).filter((shot) => shot && typeof shot === 'object');
  const shots = listed.length ? listed : shotsOf(null, m.seconds);
  const byId = (id) => shots.find((shot) => shot.id === id) ?? null;
  const findings = [];
  const add = (id, level, at, shot, what, fix) => findings.push({ id, level, at: round(finite(at) ? at : 0, 1), shot: shot?.id ?? null, what, fix });
  const { size, smallest, seconds: length, still: hold } = CHECK;
  // A filmed scene has no recordings, no music and no shots to add: what mends it is another cut, or filming it again.
  const film = shots.some((shot) => shot.kind === 'scene');
  const shorter = film ? 'Leave a stretch out of the cut, or tell it in 15 to 21 s.' : 'Cut it to 20 to 30 s: drop a shot or shorten the lines.';
  const mute = film ? 'Finish it again. If it still cannot be heard, film the scene again.' : 'Cut it again with its voice and music.';

  if (finite(m.width) && finite(m.height) && (m.width !== size.width || m.height !== size.height)) {
    const upright = Math.abs(m.width / m.height - size.width / size.height) <= 0.01 * (size.width / size.height);
    const refused = !upright || m.width < smallest.width || m.height < smallest.height;
    add('size', refused ? 'fail' : 'warn', 0, null, upright ? `The video is ${m.width}x${m.height}; it should be ${size.width}x${size.height}.` : `The video is ${m.width}x${m.height}: an ad here is upright, 9:16.`, `Cut it again at ${size.width}x${size.height}.`);
  }

  if (finite(m.seconds)) {
    const lasts = `The video lasts ${String(round(m.seconds, 2))} s`;
    if (m.seconds < length.least) add('short', 'fail', 0, null, `${lasts}; under ${length.least} s ${TIKTOK_RISK}.`, film ? 'Leave less of it out of the cut, or write a longer scene.' : 'Add a shot, or give the lines room.');
    else if (m.seconds > length.most) add('long', 'fail', 0, null, `${lasts}; over ${length.most} s ${TIKTOK_RISK}.`, shorter);
    else if (m.seconds > length.long) add('long', 'warn', 0, null, `${lasts}; most viewers are gone by ${length.long} s.`, shorter);
  }

  // A still is judged whole, as the viewer sees it, and named by the shots it shows in (stillsOf); its fix by the first.
  const stills = (Array.isArray(m.still) ? m.still : []).filter((still) => finite(still?.from) && finite(still?.to));
  for (const still of stills) {
    const spans = [...new Set([still.shot, ...(Array.isArray(still.shots) ? still.shots : [])])].map(byId).filter(Boolean);
    const shot = spans[0] ?? null;
    const long = still.to - still.from;
    const early = Math.min(still.to, hold.opening) - Math.max(still.from, 0);
    const dark = still.dark ? 'is dark and ' : '';
    const ended = still.dark ? ': on a feed that looks like the video has ended' : '';
    const what = `${when(spans, still.from, still.to)} the picture ${dark}does not move`;
    if (long >= hold.fail - 1e-9 || (still.dark && long > hold.warn + 1e-9)) add('still', 'fail', still.from, shot, `${what} (${sec(long)} s)${ended}.`, stillFix(shot, still.dark));
    else if (long > hold.warn + 1e-9) add('still', 'warn', still.from, shot, `${what} (${sec(long)} s): more than ${hold.warn} s still loses viewers.`, stillFix(shot, still.dark));
    else if (early > hold.early + 1e-9) add('still', 'warn', still.from, shot, `${what} (${sec(long)} s): the first ${hold.opening} seconds decide whether a viewer stays.`, stillFix(shot, still.dark));
  }
  if (finite(m.still_share) && m.still_share > hold.near + 1e-9 && finite(m.seconds)) {
    const first = stills[0];
    const over = m.still_share > hold.share + 1e-9;
    const stands = `The picture stands still for ${sec(m.still_share * m.seconds)} of its ${sec(m.seconds)} s`;
    const what = over ? `${stands}; mostly still pictures, ${TIKTOK_RISK}.` : `${stands}, close to half; past half ${TIKTOK_RISK}.`;
    add('mostly-still', over ? 'fail' : 'warn', first?.from ?? 0, null, what, film ? 'Leave the still stretches out of the cut, or film the scene again with something happening in it.' : 'Make every shot move: camera moves over the recordings, words that appear as they are said.');
  }

  for (const shot of shots) {
    const name = named(shot) ?? 'the recording';
    const where = named(shot) ? `In ${name}` : 'In the recording';
    // A glimpse is not read for its letters: the opening's figure says it in large type (LOOK 6, result first).
    if (shot.glimpse) {
      // Nothing to read in it but where its lines run past the window, below.
    } else if (finite(shot.letters) && shot.letters < CHECK.letters) {
      add('small-letters', 'fail', shot.letters_at, shot, `${where} the letters of the recording are at most ${round(shot.letters, 1)} px tall; on a phone, text under ${CHECK.letters} px is hard to read.`, 'Frame the shot tighter on what must be read, or record the screen zoomed in (150 % or more).');
    } else if (finite(shot.small) && shot.small >= CHECK.wide - 1e-9 && shot.small > (finite(shot.readable) ? shot.readable : 0) + 1e-9) {
      const close = finite(shot.letters_at) ? `; only the close view at ${sec(shot.letters_at)} s can be read` : '';
      add('small-letters', 'warn', shot.small_at, shot, `${where} the letters of the recording are under ${CHECK.letters} px for ${sec(shot.small)} s, most of the shot${close}.`, 'Get close sooner: stay wide for a moment only, or start the shot where it is close.');
    }
    if (finite(shot.cut) && shot.cut > 0) {
      const sides = Array.isArray(shot.sides) && shot.sides.length === 2 ? 'both edges' : `the ${shot.sides?.[0] ?? 'right'} edge`;
      const lines = shot.cut === 1 ? 'a line of the recording runs' : `${shot.cut} lines of the recording run`;
      add('cut-lines', 'fail', shot.cut_at, shot, `${where}, at ${sec(shot.cut_at ?? shot.start)} s, ${lines} past ${sides} of the window and ${shot.cut === 1 ? 'is' : 'are'} cut off.`, 'Record the screen in a narrower window so its lines wrap, or frame the shot so it holds whole lines.');
    }
  }

  // A draft's lines with no take are silent on purpose: neither the gaps they leave nor the loudness they lower are faults.
  const meant = (Array.isArray(m.quiet) ? m.quiet : []).filter((one) => finite(one?.from) && finite(one?.to) && one.to > one.from);
  const planned = (gap) => meant.some((one) => gap.from < one.to && gap.to > one.from);
  if (m.sound === false) add('no-sound', 'fail', 0, null, `The video has no sound; without one ${TIKTOK_RISK}.`, mute);
  else if (m.sound && !meant.length && (m.loudness === null || (finite(m.loudness) && m.loudness < CHECK.audible))) {
    const level = finite(m.loudness) ? ` (${sec(m.loudness)} LUFS)` : '';
    add('no-sound', 'fail', 0, null, `The sound cannot be heard${level}; without a sound that can be heard ${TIKTOK_RISK}.`, mute);
  } else if (m.sound) {
    const { low, high } = CHECK.loudness;
    if (!meant.length && finite(m.loudness) && m.loudness < low) add('quiet', 'warn', 0, null, `The sound measures ${sec(m.loudness)} LUFS; ads play at about -14, so this one sounds weaker than the ads around it.`, 'Bring the voice up to -14 LUFS and cut it again.');
    if (finite(m.loudness) && m.loudness > high) add('loud', 'warn', 0, null, `The sound measures ${sec(m.loudness)} LUFS; ads play at about -14, so the app turns it down or it sounds harsh.`, 'Bring the mix down to -14 LUFS and cut it again.');
    if (finite(m.peak) && m.peak > CHECK.peak + 1e-9) {
      const at = finite(m.peak_at) ? m.peak_at : 0;
      add('peak', 'warn', at, shotAt(shots, at), `At ${sec(at)} s the sound peaks at ${sec(m.peak)} dB; over ${CHECK.peak} dB an app's own encoding can make it crackle.`, `Hold the peaks under ${CHECK.peak} dB and cut it again.`);
    }
    for (const gap of (Array.isArray(m.silence) ? m.silence : []).filter((one) => finite(one?.from) && finite(one?.to) && !planned(one))) {
      const shot = shotAt(shots, gap.from);
      add('silence', 'fail', gap.from, shot, `Nothing is heard from ${sec(gap.from)} s to ${sec(gap.to)} s${named(shot) ? `, in ${named(shot)}` : ''}.`, film ? 'Leave that stretch out of the cut.' : 'Fill the gap: end the shot closer to its line, or let the music run under it.');
    }
  }

  return findings.sort((one, other) => (one.level === other.level ? 0 : one.level === 'fail' ? -1 : 1) || one.at - other.at);
}

// ------------------------------------------------------------ measured on another computer

const listed = (value, most) => (Array.isArray(value) ? value : []).filter((item) => item && typeof item === 'object' && !Array.isArray(item)).slice(0, most);
const numbersIn = (item, names) => Object.fromEntries(names.filter((name) => finite(item[name])).map((name) => [name, item[name]]));
const nameIn = (value) => (typeof value === 'string' && /^[\w-]{1,40}$/.test(value) ? value : null);

/**
 * The measures of a filmed scene's video as somebody else wrote them down, in the shape `checkVideo` gives: numbers where it
 * gives numbers, and nothing else of what came. Null when there are none.
 */
export function measuresFrom(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const spans = (value) => listed(value, 200).map((item) => numbersIn(item, ['from', 'to']));
  const sound = raw.sound === true;
  return {
    ...numbersIn(raw, ['width', 'height', 'fps', 'seconds']),
    still: listed(raw.still, 200).map((item) => ({ ...numbersIn(item, ['from', 'to']), shot: nameIn(item.shot), shots: (Array.isArray(item.shots) ? item.shots : []).map(nameIn).filter(Boolean).slice(0, 60), dark: item.dark === true })),
    ...numbersIn(raw, ['still_share']),
    shots: listed(raw.shots, 60).map((shot) => ({ id: nameIn(shot.id), kind: nameIn(shot.kind), ...numbersIn(shot, ['start', 'end']) })),
    sound,
    // A sound nobody could measure is null, and is told apart from one nobody measured.
    ...(sound ? { ...(raw.loudness === null ? { loudness: null } : {}), ...numbersIn(raw, ['loudness', 'range', 'peak', 'peak_at']), silence: spans(raw.silence) } : {}),
  };
}

/** What somebody else found in a video, in the shape of a finding and no other. */
export function findingsFrom(raw) {
  const words = (value) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 600) : '');
  return listed(raw, 60)
    .map((item) => ({ id: nameIn(item.id), level: item.level === 'fail' ? 'fail' : 'warn', at: finite(item.at) ? item.at : 0, shot: nameIn(item.shot), what: words(item.what), fix: words(item.fix) }))
    .filter((item) => item.id && item.what);
}

// ------------------------------------------------------------ before paying

/**
 * What a plan is held to before anything is paid (SPEC 4.4, with TikTok's ad rules as checked on 9 Dec 2026). Sizes
 * are words and seconds. `pace`: words a second a viewer follows; `opening`: words an opening can say in its three
 * seconds; `show`: words of a line on screen; `recording`: seconds a recording shot holds attention; `frames`: how many
 * different first frames a test needs to tell its openings apart.
 */
// `quote`: words a quote card needs for each second it stays (notes I7 5), `quoteMost` the most it can hold and still be
// read in that time; `wait`: the most seconds a dialog or a wait may stay on screen (notes I7 6).
// `ask`: the most words of a question-and-answer opening's question; `setup`: the most seconds of setup shots (connecting,
// permissions) in an ad (notes I8 6); `topic`: the terms an ad needs before its quote is judged against them (notes I10 5).
export const PLAN = { pace: 2.5, opening: 9, show: 5, recording: 8, frames: 3, feature: 3, face: 2.5, quote: 2, quoteMost: 5, wait: 1.5, ask: 8, setup: 6, setupShot: 3, topic: PROOF_TOPIC, corner: { shots: 1, seconds: 3.5 } };

/**
 * What a recording shows while nothing happens for the viewer: a permission dialog, a spinner. Only words such screens
 * carry and an ordinary one does not: a Continue or Cancel button, or Claude's "Thinking" label, are on screens where
 * something is done (review of I7).
 */
const WAITING = /\b(?:allow once|always allow|allow for this chat|wants to use|loading|please wait|connecting|authori[sz]ing|permitir una vez|permitir siempre|quiere usar|cargando)\b/i;
/** A line that talks about the dialog or the wait ("Claude asks before each tool"): then the shot may show it, briefly. */
const ABOUT_WAITING = /\b(?:asks?\s+(?:before|first|you|for)|allow\w*|approv\w*|permission\w*|confirm\w*|wait\w*|load\w*|pregunta\w*|permit\w*|aprueb\w*|confirm\w*|esper\w*)\b/i;

/**
 * What a shot of setting things up says: connecting, signing in, settings, installing, a permission, waiting. Only on a
 * shot that is not the result, the proof or the close (notes I9 2).
 */
// Words that only name a setting-up step: "allows you to", "te permite", "don't wait", "it reads your settings" are what
// a product does, not a step the viewer waits through; so are "Upload-Post connects Claude to...", "paste the post link
// and ask", "it never asks first" and "you wait for nothing" (review of I9). Pasting is setup when it is an address or a key.
const SETUP_WORDS = /\b(?:connect(?:ed|ing)?\s+(?:it|to|your|with|claude|the\s+(?:app|account|server|connector))|sign(?:s|ed|ing)?\s+in|log(?:s|ged|ging)?\s+in|(?:open|in|into|to)\s+(?:the\s+|your\s+)?settings|install(?:s|ed|ing)?\s+(?:it|the)|paste[sd]?\s+(?:(?:it|the|one|a|this|your)\s+)?(?:\S+\s+)?(?:url|address|key|token|server|connector|code|endpoint)\b|paste[sd]?\s+(?:it|this|one)\s+(?:in|into)\b|permission|allow\s+(?:it\s+)?(?:once|always|access)|always\s+allow|approv(?:e|es|ed)\s+(?:it|once|the)|authori[sz]e\s+(?:it|the)|(?<!(?:n['’]t|not|never|no|need\s+to)\s)wait(?:s|ing)?\s+for(?!\s+(?:nothing|no\b|none))|(?<!(?:no|without)\s)loading|(?<!(?:never|not|n['’]t)\s)asks?\s+(?:before|first)|con[eé]ct(?:a|alo|ala|as|ar)\s+(?:a|con|tu|el|la)|inicia\w*\s+sesi[oó]n|(?:abre|en)\s+(?:los\s+)?ajustes|instal(?:a|alo|ar)\s+(?:el|la|lo)|pega(?:lo|r)?\s+(?:el|la|una|un)|permiso|perm[ií]te(?:lo)?\s+(?:una\s+vez|siempre)|aprueb(?:a|alo)|esper(?:a|ar)\s+a)\b/i;

// A shot of how (role `how`) is setup when it is about connecting, pasting an address, approving or permissions (notes
// I10 6: "Claude gets its tools" over the tool permissions screen was 3.7 s of setup counted as none): in its words, or
// on the screen its recording shows. Its words count only when they name the step itself (a URL, an approval, the
// tools it is given), never what the product does ("connects Claude to your Instagram", review of I9).
const HOW_SETUP_WORDS = /(?<![\p{L}\p{N}])(?:url|server\s+address|approv(?:e|es|ed|al|ing)|permissions?|authori[sz]\w*|(?:gets?|adds?|gives?)\s+(?:it\s+)?(?:its|the|their)\s+tools|tool\s+access|aprueb\w*|aprobar|permisos?|autoriz\w*)(?![\p{L}\p{N}])/iu;
const HOW_SETUP_SCREEN = /(?<![\p{L}\p{N}])(?:permissions?|connectors?|custom\s+connector|server\s+url|allowed\s+to\s+use|always\s+allow|allow\s+once|sign\s+in|log\s+in|authori[sz]e|paste|api\s+key|conectores?|permisos?|iniciar\s+sesi[oó]n)(?![\p{L}\p{N}])/iu;

/** Whether a shot sets things up: its role says so, or it is not the result, proof or close and its words or its dialog do. */
export function isSetup(beat, moments = null) {
  if (beat?.role === 'setup') return true;
  if (['result', 'proof', 'offer'].includes(beat?.role)) return false;
  const how = beat?.role === 'how';
  if (SETUP_WORDS.test(`${beat?.say ?? ''} ${beat?.show ?? ''}`)) return true;
  if (how && HOW_SETUP_WORDS.test(`${beat?.say ?? ''} ${beat?.show ?? ''}`)) return true;
  const visual = beat?.visual;
  if (visual?.kind !== 'footage' || !Array.isArray(moments?.[visual.file])) return false;
  const from = Number(visual.from) || 0;
  const to = Number.isFinite(Number(visual.to)) ? Number(visual.to) : Infinity;
  const screen = how ? (text) => WAITING.test(text) || HOW_SETUP_SCREEN.test(text) : (text) => WAITING.test(text);
  return moments[visual.file].some((moment) => moment && moment.at >= from - 0.75 && moment.at <= to + 0.75 && (moment.lines ?? []).some(screen));
}

/** A recording's own speed label, as a screen recorder burns it in ("10x speed", "2.5× faster", "velocidad 4x"). */
const SPEED_TAG = /\b\d+(?:[.,]\d+)?\s?[x×]\s*(?:speed|faster|velocidad|vitesse)\b|\b(?:speed|velocidad|vitesse)\s*:?\s*\d+(?:[.,]\d+)?\s?[x×]/i;
/** Words that point back to something an opening has not said yet: the first line of an ad has nothing before it. */
// "This" and "those" are left out: they mostly come before their noun ("this one", "those posts").
const POINTS_BACK = /^(?:it|its|it's|they|them|their|he|she|his|her)\b/i;
/**
 * The pronoun an opening points back with (POINTS_BACK at its start, or "they"/"them" later), or null. A later one
 * with a plural noun before it in the line ("your posts ... how they did") points to that noun and is left alone.
 */
export function pointsBack(say) {
  const text = String(say ?? '').trim();
  const first = POINTS_BACK.exec(text);
  if (first) return first[0];
  const later = /\b(they|them)\b/i.exec(text);
  if (!later) return null;
  const named = /\b(?:your|the|my|our|his|her|these|all|its|their|those|some|many|\d[\d,.]*)\s+(?:\w+\s+)?\w+s\b/i.test(text.slice(0, later.index));
  return named ? null : later[0];
}
/** The figures (two digits or more) in a text, as bare digits with the word after them (`unit`, null when none). */
const figuresIn = (text) =>
  [...String(text ?? '').matchAll(/(\d[\d,.]*\d|\d)(?:\s*([%a-z]+))?/gi)]
    .map((match) => ({ digits: match[1].replace(/\D/g, ''), unit: match[2]?.toLowerCase() ?? null }))
    .filter((one) => one.digits.length >= 2);
/**
 * Whether a figure is the one shown before: the same digits and the same word after them. "41 saves" and "41 seconds"
 * are two figures; a bare figure of three digits or more ("1,922") is the same whatever follows it.
 */
const sameFigure = (one, other) => one.digits === other.digits && (one.unit === other.unit || ((!one.unit || !other.unit) && one.digits.length >= 3));

// TikTok's rules, matched on the words a version says or shows, in every language an ad is made in (aiNotice writes
// six: English, Spanish, French, German, Portuguese, Italian). Each rule is one list of word patterns, whole words
// only: JS's \b knows no accented letters, so a word's edges are any letter or digit (`whole`).
const whole = (parts, flags = 'giu') => new RegExp(`(?<![\\p{L}\\p{N}])(?:${parts.join('|')})(?![\\p{L}\\p{N}])`, flags);

// What an opening can promise and a later shot must give (notes I9 3), in the languages aiNotice writes. A "why" is
// given by a reason ("because", "thanks to"; not "so it reads", which says what the product does); a "how" by a shot of how or setup, or one that says the steps; a
// count of tips or steps by that many shots after the opening.
const WHY = whole(['why', 'por\\s+qu[ée]', 'pourquoi', 'warum', 'wieso', 'por\\s+que', 'porqu[êe]', 'perch[ée]'], 'iu');
const HOW = whole(['how\\s+(?:to|it|you|they|we|this|that)', 'here[\x27’]?s\\s+how', 'c[óo]mo\\s+(?:se|lo|la|hacer)', 'comment\\s+(?:faire|il|on)', 'wie\\s+(?:man|es|du)'], 'iu');
const BECAUSE = whole(['because', 'since\\s+(?:it|they|you|we|people|viewers|your|its|their)', 'thanks\\s+to', 'due\\s+to', 'the\\s+reason', 'that[\x27’]?s\\s+why', 'which\\s+is\\s+why', 'it\\s+(?:won|worked|did\\s+best)\\s+(?:because|with|by|on)', 'porque', 'gracias\\s+a', 'parce\\s+que', 'gr[âa]ce\\s+[àa]', 'weil', 'dank', 'gra[çc]as\\s+a', 'perch[ée]', 'grazie\\s+a'], 'iu');
// A why put to the viewer about what they do today: the ad answers it with the product, not with a reason.
const RHETORICAL = /^\s+(?:(?:do|would|are|should|did|does|is)\s+(?:you|we|people|anyone|it)\s+(?:still|keep|ever|even|always|bother|need|have\s+to)|not\b|bother\b|(?:guess|wait|pay|spend|waste|struggle|settle)\w*\b|sigues|seguir|todav[ií]a)/iu;
const STEPS = whole(['first', 'then', 'next', 'step', 'steps', 'primero', 'luego', 'despu[ée]s', 'paso', 'pasos'], 'iu');
const NUMBER_WORDS = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10 };
const PROMISED_COUNT = /(?<![\p{L}\p{N},.])(\d{1,2}|two|three|four|five|six|seven|eight|nine|ten|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)\s+(?:\p{L}+\s+)?(tips|ways|steps|reasons|things|tricks|hacks|mistakes|secrets|consejos|formas|maneras|pasos|razones|trucos|errores|secretos)(?![\p{L}\p{N}])/iu;

// An opening about which post did best (notes I10 7), and what names one post: its date ("Oct 8", "8 de octubre") or
// its title in quotation marks. POST_IN_READING finds the date the recording gives a post ("the Oct 8 reel").
const MONTHS = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre|ene|abr|ago|dic)(?![\\p{L}])\\.?';
// Two shapes only (review of I10: "Post your best videos to ten platforms" and "Qué publicaciones programar" matched):
// one post, singular, that is yours and the best ("your top reel", "tu mejor vídeo"), or a question of which posts did
// best ("which of your posts did best", "qué vídeo funcionó mejor").
const POST_NOUN = '(?:post|reel|video|tiktok|short|carousel|publicaci[oó]n|v[ií]deo)';
const POST_NOUNS = '(?:posts?|reels?|videos?|tiktoks?|shorts?|carousels?|publicaci[oó]n(?:es)?|v[ií]deos?)';
export const WHICH_POST = new RegExp(
  [
    `(?<![\\p{L}\\p{N}])(?:your|my|their|tu|mi|su)\\s+(?:\\p{L}+\\s+)?(?:best|top|winning|best-performing|mejor)\\s+(?:\\p{L}+\\s+)?${POST_NOUN}(?![\\p{L}\\p{N}])`,
    `(?<![\\p{L}\\p{N}])(?:which|what|cu[aá]l(?:es)?|qu[eé])\\s+(?:of\\s+)?(?:(?:your|my|the|their|tu|tus|mi|mis|el|la|los|las|de)\\s+)*(?:\\p{L}+\\s+)?${POST_NOUNS}\\s+(?:\\p{L}+\\s+){0,2}?(?:did|does|do|performed|performs|won|wins|worked|works|got|gets|went|funcion\\p{L}*|gan\\p{L}*|tuvo|tuvieron|rindi\\p{L}*)(?![\\p{L}\\p{N}])`,
  ].join('|'),
  'iu'
);
const NAMED_POST = new RegExp(`(?<![\\p{L}\\p{N}])(?:${MONTHS}\\s+\\d{1,2}(?!\\d)|\\d{1,2}\\s+(?:de\\s+)?${MONTHS}(?![\\p{L}])|(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)['’]s)`, 'iu');
const QUOTED_TITLE = /[“"«][^”"»]*\p{L}{2,}[^”"»]*\s[^”"»]*\p{L}{2,}[^”"»]*[”"»]/u;
const POST_IN_READING = new RegExp(`(${MONTHS}\\s+\\d{1,2})(?!\\d)\\s+(reel|post|video|carousel|short|tiktok)`, 'iu');

/** The promises a line of an opening makes, each `{ kind, word, what, fix, count }`. */
export function promisesIn(text) {
  const line = String(text ?? '');
  const found = [];
  const why = WHY.exec(line);
  WHY.lastIndex = 0;
  // A why the line answers itself ("That's why it won") or asks of the viewer ("Why do you still guess?") is no promise.
  const answered = BECAUSE.test(line);
  BECAUSE.lastIndex = 0;
  if (why && !answered && !RHETORICAL.test(line.slice(why.index + why[0].length))) found.push({ kind: 'why', word: why[0], what: 'a reason', fix: 'Say why in a later shot, read from the recording or the business facts (“It won because…”), or take “why” out of the opening.' });
  const how = HOW.exec(line);
  HOW.lastIndex = 0;
  if (how) found.push({ kind: 'how', word: how[0], what: 'how it is done', fix: 'Show how in a later shot (what the viewer types or clicks), or take “how” out of the opening.' });
  const counted = PROMISED_COUNT.exec(line);
  if (counted) {
    const count = Number(counted[1]) || NUMBER_WORDS[counted[1].toLowerCase()] || 0;
    if (count >= 2) found.push({ kind: 'count', count, word: counted[0], what: `${count} ${counted[2].toLowerCase()}`, fix: `Give each of the ${count} its own shot after the opening, or promise as many as the ad shows.` });
  }
  return found;
}

/** Whether the shots after an opening (`beats`, the close left out) give what it promised. */
export function keepsPromise(promise, beats) {
  const text = (beat) => `${beat.say ?? ''} ${beat.show ?? ''} ${beat.visual?.kind === 'card' ? `${beat.visual.title ?? ''} ${beat.visual.line ?? ''}` : ''}`;
  const test = (pattern, value) => {
    pattern.lastIndex = 0;
    const hit = pattern.test(value);
    pattern.lastIndex = 0;
    return hit;
  };
  if (promise.kind === 'why') return beats.some((beat) => test(BECAUSE, text(beat)));
  // A how is a shot of how, or one that walks through steps: two step words in it ("First connect it, then ask"), or
  // "step"; one "first" or "then" alone ("Claude asks first.") is in nearly every plan (review of I9).
  const stepped = (beat) => {
    const said = text(beat);
    return /(?<![\p{L}\p{N}])(?:steps?|pasos?)(?![\p{L}\p{N}])/iu.test(said) || new Set((said.match(new RegExp(STEPS.source, 'giu')) ?? []).map((word) => word.toLowerCase())).size >= 2;
  };
  if (promise.kind === 'how') return beats.some((beat) => ['how', 'setup'].includes(beat.role) || stepped(beat));
  // A tip is a shot of its own that gives something: setting up, the proof and the close are not tips.
  if (promise.kind === 'count') return beats.filter((beat) => !['offer', 'proof'].includes(beat.role) && !isSetup(beat)).length >= promise.count;
  return true;
}


// Absolute or ranking words about the product, with no exception for a proof: only inside a name of a feature the
// business itself uses ("best time to post"). "The first" of a span of time or a step ("in the first week", "the first
// 3 seconds") and "make the most of" are ordinary phrases, not a ranking. In the other languages the ranking word is
// matched with its article ("la mejor", "le meilleur"), which "your best post" ("tu mejor post") never has.
const ABSOLUTE = whole([
  'no\\.?\\s*1',
  '#\\s*1',
  'n[º°o]\\.?\\s*1',
  'n\\.\\s*º\\s*1',
  'nr\\.\\s*1',
  'number\\s+one',
  'best',
  'the\\s+only',
  'the\\s+first(?!\\s+(?:\\d|few\\b|(?:time|times|step|steps|thing|second|seconds|minute|minutes|hour|hours|day|days|week|weeks|month|months|year|years|post|posts|video|line|try|click|frame|shot)\\b))',
  'fastest',
  'the\\s+most(?!\\s+of\\b)',
  "world[\\x27’]s",
  // es
  '(?:el|la|los|las|lo)\\s+mejor(?:es)?',
  'n[úu]mero\\s+uno',
  '(?:el|la)\\s+[úu]nic[oa]',
  '(?:el|la|los|las)\\s+m[áa]s\\s+(?:r[áa]pid|f[áa]cil|potente|complet|barat|avanzad|popular|vendid)\\p{L}*',
  'insuperable',
  // fr
  '(?:le|la|les)\\s+meilleur(?:e|s|es)?',
  'num[ée]ro\\s+un',
  '(?:le|la)\\s+seul(?:e)?\\s+(?:outil|app|application|logiciel|solution|plateforme)',
  '(?:le|la|les)\\s+plus\\s+(?:rapide|simple|facile|puissant|complet|populaire)\\p{L}*',
  // de
  '(?:der|die|das|den|dem)\\s+beste[nrms]?',
  'nummer\\s+eins',
  '(?:der|die|das)\\s+einzige',
  'schnellste[nrms]?',
  // pt
  '(?:o|a|os|as)\\s+melhor(?:es)?',
  'n[úu]mero\\s+um',
  '(?:o|a)\\s+[úu]nic[oa]',
  '(?:o|a|os|as)\\s+mais\\s+(?:r[áa]pid|f[áa]cil|complet|barat|popular)\\p{L}*',
  // it
  '(?:il|la|i|le|lo)\\s+miglior[ei]?',
  'numero\\s+uno',
  "(?:l[\\x27’]|il\\s+|la\\s+)unic[oa]",
  '(?:il|la|i|le)\\s+pi[ùu]\\s+(?:veloc|facil|complet|economic|popolar)\\p{L}*',
]);
// An outcome promised to the viewer: what they will get, or by when.
const RESULTS = '(?:views|followers|likes|reach|sales|customers|clients|leads|revenue|visitas|vistas|visualizaciones|seguidores|me\\s+gusta|ventas|clientes|alcance|ingresos|vues|abonn[ée]s|ventes|revenus|aufrufe|follower|kunden|umsatz|verk[äa]ufe|reichweite|visualiza[çc][õo]es|curtidas|vendas|receita|visualizzazioni|vendite|clienti|fatturato)';
const PROMISE = [
  whole(['guarantee(?:d|s)?', 'garantiz\\p{L}*', 'garanti(?:e|t|s|es|r|rt|rte|ert|erte|ertes)?', 'garantiert\\p{L}*', 'garant(?:e|ido|ida|imos|ia)', 'garantit\\p{L}*', 'garantit[oa]', 'garantiamo', 'garantisce']),
  whole([`(?:get|gets|gain|grow|boost|double|triple|increase|multiply|skyrocket|consigue|consigues|conseguir[áa]s|gana|ganar[áa]s|obt[ée]n|obtendr[áa]s|duplica|triplica|aumenta|multiplica|obtenez|gagnez|doublez|triplez|augmentez|boostez|multipliez|verdopple|verdreifache|steigere|ganhe|dobre|triplique|aumente|multiplique|ottieni|raddoppia|triplica|aumenta|moltiplica)\\s+(?:\\S+\\s+){0,2}${RESULTS}`]),
  whole([`you[\\x27’]?ll\\s+(?:get|have|see|reach)\\s+(?:\\w+\\s+){0,2}${RESULTS}`, `(?:m[áa]s|plus\\s+d[\\x27’]|plus\\s+de|mehr|mais|pi[ùu])\\s*${RESULTS}`]),
  whole(['in\\s+(?:\\d+|one|two|three|four|five|a\\s+few)\\s+(?:days?|weeks?|months?|tagen|wochen|monaten|giorni|settimane|mesi)', 'en\\s+(?:\\d+|un|una|dos|tres|cuatro|cinco|pocos|pocas|quelques|deux|trois)\\s+(?:d[íi]as?|semanas?|mes(?:es)?|jours?|semaines?|mois)', 'em\\s+(?:\\d+|um|uma|dois|duas|tr[êe]s|poucos)\\s+(?:dias?|semanas?|meses?)']),
];
// A claim with a count or a comparison in it, to be found among the business's own facts.
const COUNTED = [
  whole(['\\d+(?:[.,]\\d+)?\\s*(?:x|times|veces|fois|mal|vezes|volte)\\s+(?:faster|quicker|cheaper|more|better|less|m[áa]s|plus|mehr|schneller|mais|pi[ùu])']),
  whole(['\\d+(?:[.,]\\d+)?-?mal\\s+(?:schneller|mehr|billiger|besser)']),
  whole(['(?:saves?|ahorra|ahorras|ahorrar[áa]s|[ée]conomisez|gagnez|spare|sparst|spart|economize|economiza|poupe|risparmia|risparmi)\\s+(?:you\\s+)?(?:up\\s+to\\s+|hasta\\s+|jusqu[\\x27’][àa]\\s+|bis\\s+zu\\s+|at[ée]\\s+|fino\\s+a\\s+)?\\d+(?:[.,]\\d+)?\\s*(?:%|percent|hours?|hrs?|minutes?|mins?|days?|weeks?|horas?|minutos?|d[íi]as?|semanas?|heures?|jours?|stunden|minuten|tage|ore|minuti|giorni|por\\s+ciento|pour\\s+cent|prozent)']),
  whole(['\\d+(?:[.,]\\d+)?\\s*%\\s+(?:faster|quicker|cheaper|more|less|better|m[áa]s|menos|plus|moins|mehr|weniger|mais|pi[ùu]|meno)']),
];
const CALL = whole(['swipe\\s+up', 'tap\\s+here', 'click\\s+(?:the|this|on\\s+the)\\s+link', 'click\\s+here', 'desliza(?:\\s+hacia\\s+arriba)?', 'toca\\s+aqu[íi]', 'pulsa\\s+aqu[íi]', 'haz\\s+clic', 'clica\\s+aqu[íi]', 'glisse[zr]?\\s+vers\\s+le\\s+haut', 'appuyez\\s+ici', 'cliquez\\s+(?:ici|sur\\s+le\\s+lien)', 'nach\\s+oben\\s+wischen', 'wisch(?:e)?\\s+nach\\s+oben', 'hier\\s+tippen', 'tipp(?:e)?\\s+hier', 'klick(?:e)?\\s+hier', 'hier\\s+klicken', 'deslize\\s+para\\s+cima', 'arraste\\s+para\\s+cima', 'toque\\s+aqui', 'clique\\s+aqui', 'scorri\\s+(?:verso\\s+l[\\x27’]alto|in\\s+su)', 'tocca\\s+qui', 'clicca\\s+qui'], 'iu');
const NEGATIVE = whole(['unlike', 'instead\\s+of', 'better\\s+than', 'cheaper\\s+than', 'faster\\s+than', 'worse', 'slow', 'clunky', 'expensive', 'overpriced', 'broken', 'ditch', 'tired\\s+of', 'no\\s+more', 'forget', 'hate', 'vs\\.?', 'versus', 'a\\s+diferencia\\s+de', 'en\\s+lugar\\s+de', 'mejor\\s+que', 'peor', 'm[áa]s\\s+(?:barato|r[áa]pido)\\s+que', 'lent[oa]', 'car[oa]', 'olv[íi]date\\s+de', 'adi[óo]s\\s+a', 'hart[oa]\\s+de', 'contrairement\\s+[àa]', 'au\\s+lieu\\s+de', 'mieux\\s+que', 'moins\\s+cher\\s+que', 'plus\\s+rapide\\s+que', 'lente?', 'ch[èe]re?', 'marre\\s+de', 'im\\s+gegensatz\\s+zu', 'statt', 'besser\\s+als', 'billiger\\s+als', 'schneller\\s+als', 'langsam', 'teuer', 'schluss\\s+mit', 'ao\\s+contr[áa]rio\\s+de', 'em\\s+vez\\s+de', 'melhor\\s+(?:que|do\\s+que)', 'chega\\s+de', 'a\\s+differenza\\s+di', 'invece\\s+di', 'meglio\\s+di', 'costoso', 'basta\\s+con'], 'iu');
const BEFORE_AFTER = whole(['before\\s*(?:and|&|\\/|-)\\s*after', 'antes\\s*(?:y|e|&|\\/|-)\\s*despu[ée]s', 'antes\\s*(?:e|&|\\/|-)\\s*depois', 'avant\\s*(?:et|&|\\/|-)\\s*apr[èe]s', 'vorher\\s*(?:und|&|\\/|-)?\\s*nachher', 'prima\\s*(?:e|&|\\/|-)\\s*dopo'], 'iu');
// A generated presenter speaking as if they had used the product: they are a host, never a customer.
const FIRST_PERSON = whole([
  'i\\s+(?:use|used|tried|switched|started|love|found|swear\\s+by|was\\s+spending|spent|had\\s+to|run|built)',
  "i[\\x27’]ve\\s+(?:been|used|tried|switched)",
  'saved\\s+me',
  'helped\\s+me',
  'changed\\s+my',
  'my\\s+(?:business|clients|team|agency|store|channel|accounts?|posts?)',
  'yo\\s+(?:uso|us[ée]|utilizo|prob[ée])', 'lo\\s+(?:uso|us[ée]|prob[ée])', 'empec[ée]\\s+a\\s+usar', 'me\\s+(?:ayud[óo]|ahorr[óo]|cambi[óo])', 'mi\\s+(?:negocio|equipo|agencia|tienda|canal|cuenta|empresa)', 'mis\\s+(?:clientes|publicaciones|posts|cuentas)',
  "j[\\x27’]utilise", "j[\\x27’]ai\\s+(?:utilis[ée]|essay[ée]|test[ée])", "m[\\x27’]a\\s+(?:aid[ée]|fait\\s+gagner|sauv[ée])", 'mon\\s+(?:business|entreprise|[ée]quipe|agence|magasin|compte)', 'ma\\s+(?:boutique|cha[îi]ne|soci[ée]t[ée])', 'mes\\s+(?:clients|publications|posts|comptes)',
  'ich\\s+(?:nutze|benutze|verwende|liebe)', 'hat\\s+mir\\s+(?:geholfen|gespart)', 'mein(?:e|en)?\\s+(?:business|firma|team|agentur|kunden|kanal|account|posts|shop)',
  'eu\\s+(?:uso|usei|testei|adoro)', 'me\\s+(?:ajudou|poupou)', 'meu\\s+(?:neg[óo]cio|canal|time)', 'meus\\s+(?:clientes|posts)', 'minha\\s+(?:equipe|ag[êe]ncia|loja|empresa|conta)',
  'io\\s+uso', 'ho\\s+(?:usato|provato)', 'mi\\s+ha\\s+(?:aiutato|fatto\\s+risparmiare)', 'il\\s+mio\\s+(?:business|team|negozio|canale|account)', 'i\\s+miei\\s+(?:clienti|post)', 'la\\s+mia\\s+(?:agenzia|attivit[àa]|azienda)',
], 'iu');
// What somebody says they got out of the product: hours or money saved, followers or sales gained. A customer may say it;
// the people of a filmed scene are actors, so there it is a made-up review.
const SOME = '(?:[\\p{L}\\p{N}.,$€£%\\x27’-]+\\s+)';
const TIME_WON = '(?:time|hours?|minutes?|days?|weeks?|tiempo|horas?|minutos?|d[íi]as?|semanas?|temps|heures?|jours?|semaines?|zeit|stunden?|minuten?|tage?|wochen?|tempo|dias?|ore|ora|minut[oi]|giorn[oi]|settiman[ae])';
const MONEY_WON = '(?:money|dollars?|euros?|followers?|subscribers?|views|likes|reach|sales|customers?|clients?|leads|orders|revenue|income|dinero|seguidores|suscriptores|visitas|ventas|clientes|ingresos|argent|abonn[ée]s|vues|ventes|revenus|geld|abonnenten|aufrufe|verk[äa]ufe|kunden|umsatz|dinheiro|vendas|receita|soldi|iscritti|vendite|clienti|fatturato)';
const COUNT_WON = '(?:[$€£]?\\d[\\d.,]*\\s?(?:k|m|mil|%)?|hundreds|thousands|millions|cientos|miles|millones|centaines|milliers|hunderte|tausende|centenas|milhares|centinaia|migliaia|more|m[áa]s|plus|mehr|mais|pi[ùu])';
const GAINED = whole([
  `(?:sav(?:es?|ed)|ma(?:kes?|de)|earn(?:s|ed)|w(?:in|on)|g[eo]t|gets|br(?:ings|ought))\\s+(?:me|us)\\s+${SOME}{0,4}(?:${MONEY_WON}|[$€£]\\s?\\d[\\d.,]*)`,
  `sav(?:es?|ed)\\s+(?:me|us)\\s+${SOME}{0,4}${TIME_WON}`,
  `(?:i|we)(?:[\\x27’]ve|\\s+have)?\\s+(?:just\\s+|already\\s+)?(?:saved|save)\\s+${SOME}{0,4}(?:${TIME_WON}|${MONEY_WON}|[$€£]\\s?\\d[\\d.,]*)`,
  `(?:i|we)(?:[\\x27’]ve|\\s+have)?\\s+(?:just\\s+|already\\s+)?(?:got|gained|earned|made|won|hit|reached)\\s+(?:${SOME}{0,3}${COUNT_WON}\\s+(?:of\\s+|new\\s+){0,2}${MONEY_WON}|${SOME}{0,2}[$€£]\\s?\\d[\\d.,]*)`,
  `(?:i|we)(?:[\\x27’]ve|\\s+have)?\\s+(?:just\\s+|already\\s+)?(?:doubled|tripled|grew|increased|multiplied)\\s+${SOME}{0,2}${MONEY_WON}`,
  `(?:my|our)\\s+${MONEY_WON}\\s+(?:(?:have|has|just|almost|more|than)\\s+){0,3}(?:doubled|tripled|grew|exploded|skyrocketed|took\\s+off|went\\s+(?:up|crazy)|(?:is|are)\\s+(?:way\\s+up|up\\s+(?:by\\s+)?\\d+))`,
  `(?:me|nos)\\s+(?:ha\\s+|han\\s+)?(?:ahorra(?:n|do)?|ahorr[óo]|hecho\\s+ganar|hizo\\s+ganar)\\s+${SOME}{0,4}(?:${TIME_WON}|${MONEY_WON})`,
  `(?:he|hemos)\\s+(?:ganado|conseguido|ahorrado|duplicado|triplicado)\\s+${SOME}{0,4}(?:${TIME_WON}|${MONEY_WON})`,
  `(?:gan[ée]|consegu[íi]|ahorr[ée]|dupliqu[ée]|tripliqu[ée])\\s+${SOME}{0,4}(?:${TIME_WON}|${MONEY_WON})`,
  `(?:mis|nuestr[ao]s)\\s+${MONEY_WON}\\s+se\\s+(?:han\\s+)?(?:duplic|triplic|dispar|multiplic)\\p{L}+`,
  `m[\\x27’]a\\s+fait\\s+(?:gagner|[ée]conomiser)`,
  `j[\\x27’]ai\\s+(?:gagn[ée]|[ée]conomis[ée]|doubl[ée]|tripl[ée])\\s+${SOME}{0,4}(?:${TIME_WON}|${MONEY_WON})`,
  `mes\\s+${MONEY_WON}\\s+ont\\s+(?:doubl|tripl|explos)\\p{L}+`,
  `(?:hat|haben)\\s+mir\\s+${SOME}{0,5}(?:gespart|eingebracht)`,
  `ich\\s+habe\\s+${SOME}{0,4}(?:${TIME_WON}|${MONEY_WON})\\s+(?:gespart|gewonnen|verdient|bekommen)`,
  `mein[e]?\\s+${MONEY_WON}\\s+(?:hat|haben)\\s+sich\\s+(?:verdoppelt|verdreifacht)`,
  `me\\s+(?:poup|economiz)\\p{L}+\\s+${SOME}{0,4}(?:${TIME_WON}|${MONEY_WON})`,
  `(?:economizei|poupei|ganhei|dobrei|tripliquei)\\s+${SOME}{0,4}(?:${TIME_WON}|${MONEY_WON})`,
  `(?:minhas?|meus?)\\s+${MONEY_WON}\\s+(?:dobr|triplic|explod)\\p{L}+`,
  `mi\\s+(?:ha|fa)\\s+(?:fatto\\s+)?(?:risparmia(?:re|to)|guadagnare)`,
  `ho\\s+(?:risparmiato|guadagnato|raddoppiato|triplicato)\\s+${SOME}{0,4}(?:${TIME_WON}|${MONEY_WON})`,
  `(?:mie|miei|mio)\\s+${MONEY_WON}\\s+(?:sono|[èe])\\s+(?:raddoppi|triplic|esplos)\\p{L}+`,
], 'iu');
// What the close must hold: something to do, and where.
const DO = whole([
  'start', 'try', 'get', 'sign\\s+up', 'download', 'install', 'book', 'join', 'visit', 'go\\s+to', 'open', 'grab', 'claim', 'search', 'create', 'connect',
  'empieza', 'empezar', 'comienza', 'prueba(?:lo)?', 'consigue(?:lo)?', 'reg[íi]strate', 'descarga(?:lo)?', 'instala(?:lo)?', 'reserva', '[úu]nete', 'visita', 've\\s+a', 'entra\\s+en', 'abre', 'conecta', 'crea', 'busca', 'pide',
  'commencez', 'commence', 'essayez', 'essaie', 'obtenez', 'inscrivez-vous', 't[ée]l[ée]chargez', 'installez', 'r[ée]servez', 'rejoignez', 'visitez', 'allez\\s+sur', 'ouvrez', 'connectez', 'cr[ée]ez', 'cherchez',
  'starte', 'starten', 'teste', 'testen', 'probier', 'hol', 'hole', 'registriere', 'lade', 'installiere', 'buche', 'besuche', '[öo]ffne', 'verbinde', 'erstelle', 'suche',
  'comece', 'experimente', 'obtenha', 'cadastre-se', 'baixe', 'instale', 'visite', 'acesse', 'abra', 'conecte', 'crie',
  'inizia', 'prova', 'ottieni', 'iscriviti', 'scarica', 'installa', 'prenota', 'vai\\s+su', 'apri', 'collega', 'crea', 'cerca',
], 'iu');
const WHERE = whole(['[a-z0-9-]+\\.(?:com|ai|app|io|co|net|org|dev|es|fr|de|it|pt|eu)', 'link', 'below', 'app\\s+store', 'google\\s+play', 'bio', 'enlace', 'lien', 'abajo', 'ci-dessous', 'unten', 'abaixo', 'sotto'], 'iu');

// A few short words common in each language and rare in the others: how the language of a line is told (oneLanguage).
const STOPWORDS = {
  en: ['the', 'and', 'with', 'your', 'you', 'is', 'it', 'what', 'which', 'this', 'that', 'from', 'of', 'for', 'to', 'in', 'my', 'was', 'are', 'how'],
  es: ['el', 'la', 'los', 'las', 'y', 'con', 'tu', 'tus', 'es', 'qué', 'que', 'esto', 'del', 'para', 'por', 'en', 'mi', 'una', 'cómo', 'muy', 'pero'],
  fr: ['le', 'les', 'et', 'avec', 'ton', 'tes', 'votre', 'vos', 'est', 'quel', 'quelle', 'ce', 'du', 'des', 'pour', 'dans', 'mon', 'une', 'comment', 'très', 'mais'],
  de: ['der', 'die', 'das', 'und', 'mit', 'dein', 'deine', 'ist', 'was', 'welche', 'dies', 'von', 'für', 'zu', 'im', 'mein', 'eine', 'wie', 'sehr', 'aber', 'nicht'],
  pt: ['o', 'os', 'as', 'e', 'com', 'seu', 'sua', 'teu', 'tua', 'é', 'que', 'isto', 'do', 'da', 'para', 'em', 'meu', 'uma', 'como', 'muito', 'mas', 'não'],
  it: ['il', 'lo', 'gli', 'e', 'con', 'tuo', 'tua', 'è', 'che', 'questo', 'del', 'della', 'per', 'nel', 'mio', 'una', 'come', 'molto', 'ma', 'non'],
};

const LANGUAGE_NAMES = { en: 'English', es: 'Spanish', fr: 'French', de: 'German', pt: 'Portuguese', it: 'Italian' };

/**
 * The language a line is written in, when it says so clearly: the language whose short words it holds most, with at
 * least two of them and two more than any other. Null for a line too short or too mixed to tell (a name, a figure).
 */
export function languageOf(text) {
  const all = String(text ?? '').toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
  if (all.length < 4) return null;
  const counts = Object.entries(STOPWORDS).map(([code, list]) => [code, all.filter((word) => list.includes(word)).length]).sort((one, other) => other[1] - one[1]);
  const [[code, most], [, next]] = counts;
  return most >= 2 && most >= next + 2 ? code : null;
}

/**
 * TikTok's wording rules on one line said or shown (pure): `[{ id, level, word }]`, `word` what was matched. `names` are
 * the words in which the business names what it sells (featureText), `corpus` all its facts (a counted claim is found
 * there), `rivals` the competitors the research found. checkPlan words these for the plan; a scene's own words are held
 * to the same rules (scenes.mjs).
 */
export function wordingOf(text, { names = '', corpus = '', rivals = [] } = {}) {
  const line = String(text ?? '');
  const found = [];
  for (const match of line.matchAll(ABSOLUTE)) {
    if (inFeature(line, match.index, names)) continue;
    found.push({ id: 'absolute', level: 'fail', word: match[0].trim() });
    break;
  }
  const promised = PROMISE.map((rule) => new RegExp(rule.source, 'iu').exec(line)).find(Boolean);
  if (promised) found.push({ id: 'promise', level: 'fail', word: promised[0].trim() });
  for (const rule of COUNTED) {
    for (const match of line.matchAll(rule)) {
      const number = /\d+(?:[.,]\d+)?/.exec(match[0])?.[0];
      if (number && corpus && new RegExp(`(^|[^\\d.,])${number.replace(/[.,]/g, '[.,]')}([^\\d]|$)`).test(corpus)) continue;
      found.push({ id: 'counted', level: 'fail', word: match[0] });
    }
  }
  for (const rival of rivals) {
    if (mentions(line, rival) && NEGATIVE.test(line)) found.push({ id: 'competitor', level: 'fail', word: rival });
  }
  const call = CALL.exec(line);
  if (call) found.push({ id: 'call', level: 'fail', word: call[0] });
  const shown = BEFORE_AFTER.exec(line);
  if (shown) found.push({ id: 'before-after', level: 'warn', word: shown[0] });
  return found;
}

const lower = (text) => String(text ?? '').toLowerCase();
const plain = (text) => lower(text).replace(/[^\p{L}\p{N}'’#.%\s-]+/gu, ' ').replace(/\s+/g, ' ').trim();

/** Every line one shot or opening says or shows, `[{ text, said }]`: what TikTok reads in an ad, spoken or written. */
function linesOf(item) {
  const visual = item?.visual ?? {};
  const said = item?.say ? [{ text: item.say, said: true }] : [];
  const shown = [item?.show, item?.ask, item?.answer, item?.kicker, ...(Array.isArray(item?.before) ? item.before : []), visual.title, visual.line, visual.quote, visual.label, visual.figure]
    .filter((text) => typeof text === 'string' && text.trim())
    .map((text) => ({ text, said: false }));
  return [...said, ...shown];
}

/**
 * Whether an absolute word at `index` of `text` is not a claim about the product: about the viewer's own things ("your
 * best post"), how something did ("which post did best"), or the start of a feature name of `PLAN.feature` words or
 * more the business uses ("best time to post").
 */
function inFeature(text, index, corpus) {
  const before = lower(text.slice(0, index)).trim().split(/\s+/).at(-1) ?? '';
  if (/^(?:your|their|his|her|its|whose|tu|tus|su|sus|ton|ta|tes|votre|vos|son|sa|ses|dein|deine|deinen|deiner|deines|ihr|ihre|ihren|seu|sua|seus|suas|teu|tua|tuo|tuoi|tue)$/.test(before) || /^(?:did|does|do|done|performed|performs|worked|works|went|sold|ranked)$/.test(before)) return true;
  if (!corpus) return false;
  const rest = plain(text.slice(index)).split(' ');
  for (let count = rest.length; count >= PLAN.feature; count -= 1) {
    if (corpus.includes(rest.slice(0, count).join(' '))) return true;
  }
  return false;
}

/**
 * The words in which the business names what it sells, where a feature's name can be found: its name, its one line,
 * its offer, what it promises (value_props), the words it uses and any list of features. Not the research around it.
 */
function featureText(business) {
  if (!business || typeof business !== 'object') return '';
  const { name, one_liner, category, offer, value_props, features, voice } = business;
  return plain(JSON.stringify([name, one_liner, category, offer, value_props, features, voice?.words_they_use]));
}

// A word of a line past its first that starts with a capital: the name of a product ("Open Instagram Insights").
const NAMED = /\s(?!I\b)[A-Z][\p{L}\p{N}]/u;

/** The names a plan may not run down: the competitors the research found, as given. */
const competitorNames = (competitors) =>
  (Array.isArray(competitors) ? competitors : [])
    .map((item) => (typeof item === 'string' ? item : item?.name))
    .filter((name) => typeof name === 'string' && name.trim().length >= 3)
    .map((name) => name.trim());

const mentions = (text, name) => new RegExp(`(^|[^\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'iu').test(String(text ?? ''));

/** What wordingOf is given from the business and its competitors, as checkPlan gives it. */
export function wordingRules(business, competitors = []) {
  return { names: featureText(business), corpus: business ? plain(JSON.stringify(business)) : '', rivals: competitorNames(competitors) };
}

/** The first frame of an opening, as a viewer tells two apart: its style and what it starts on. */
function firstFrame(plan, hook) {
  const style = openingStyle(plan, hook);
  if (style === 'result') return `result:${hook.lead_visual?.file ?? ''}:${lower(hook.lead_show ?? '')}`;
  if (style === 'screen') return `screen:${hook.visual?.file ?? ''}@${hook.visual?.from ?? 0}`;
  if (style === 'split') return `split:${hook.with ?? ''}`;
  if (style === 'ask') return `ask:${lower(hook.ask ?? '')}`;
  return style ?? 'plain';
}

/**
 * Whether a proof's author is the business or one of its own products (`names`: the business's name, the product the
 * close names). Only the author is read, the part of `by` before a comma or "on" ("OSCAR, review on upload-post.com"
 * is Oscar), and only whole words: "Upload Post" and "UploadPost" are Upload-Post, "Kai" is not "AI" and "Repost" is
 * not "Post".
 */
export function ownVoice(by, names) {
  const words = (text) => String(text ?? '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const author = words(String(by ?? '').split(/,|\s[-–]\s|\s(?:on|via|from|at)\s/i)[0]);
  if (!author.length) return false;
  return (names ?? []).some((name) => {
    const own = words(name);
    const joined = own.join('');
    if (joined.length < 2) return false;
    if (author.join('') === joined) return true;
    // The name as words of the author's, or written as one word.
    for (let at = 0; at < author.length; at += 1) {
      if (own.every((word, index) => author[at + index] === word)) return true;
      if (own.length > 1 && author[at] === joined) return true;
    }
    return false;
  });
}

/** How long a shot lasts in the timelines given (the longest), or null without them. */
function shotLength(item, timelines) {
  const lengths = [...timelines.values()].map((timeline) => timeline?.segments?.find((segment) => segment.id === item.id)?.seconds).filter((value) => Number.isFinite(value));
  return lengths.length ? Math.max(...lengths) : null;
}

/** The recording seconds the longest run of waiting moments (each read every 1.5 s) covers, inside from..to. */
function waitSpan(waits, from, to) {
  let best = 0;
  let start = null;
  let last = null;
  for (const moment of waits) {
    if (last === null || moment.at - last > 1.6) start = moment.at;
    last = moment.at;
    best = Math.max(best, Math.min(to, last + 0.75) - Math.max(from, start - 0.75));
  }
  return best;
}

/**
 * What an opening shows on its first frame, by its style: what is typed or struck later is not there yet. A split over
 * the result's recording shows its figure, read from the first frame (the band opens on the line it reads).
 */
function firstFrameText(hook, result = null) {
  const style = hook.style ?? (hook.lead ? 'result' : null);
  // A line that comes word by word on the voice has only its first words there: a figure must lead it.
  const lead = (text) => words(text ?? '').slice(0, 2).join(' ');
  if (style === 'typed') return [hook.kicker].filter(Boolean);
  // A compare's line is whole from its first frame (notes I8 2), under the old way, when it fits its lines: one longer than
  // an opening may be comes word by word.
  if (style === 'compare') return [...(hook.before ?? []), words(hook.say).length <= PLAN.opening ? hook.say : lead(hook.say)].filter(Boolean);
  // A question and its answer are both there on frame 0: the answer lit on the recording, or on its card.
  if (style === 'ask') return askFirst(hook);
  if (style === 'card') return [hook.kicker, lead(hook.show)].filter(Boolean);
  if (style === 'split') return [hook.show, hook.band_show, result && hook.with === result.id ? result.show : null].filter(Boolean);
  return [hook.lead_show, hook.show, hook.kicker].filter(Boolean);
}

/** What a question-and-answer opening shows on frame 0: its kicker, the question, and the answer the cut draws (the recording's line when it has one, else `answer` on its card). */
function askFirst(hook) {
  return [hook.kicker, hook.ask, askAnswer(hook)].filter(Boolean);
}

/** The answer a question-and-answer opening draws: the recording's line when it shows one, else `answer` on its card. */
const askAnswer = (hook) => (hook.band_visual ? (hook.band_show ?? hook.answer) : hook.answer) ?? null;

/** Where an opening of each style can carry its figure from the first frame, for the hint of no-figure-first. */
const FIGURE_WHERE = { ask: 'as its answer (`answer`, or the result shot\'s `show` on its recording)', typed: 'in its kicker, above the question', compare: 'in its line (`say`), under the old way', card: 'in its kicker, or as the first words of its `show`', split: 'over the result\'s recording (`with` the result shot)', result: 'in the shot it leads with (`lead`)' };

/** Why an entry of business.json is no proof, in a few words for a finding: rankProof's own reason (proofRefusal). */
const notProof = (entry, plan, business, competitors) => proofRefusal(entry, proofOptions(plan, business, competitors)) ?? 'it is not one a stranger would believe';

/**
 * TikTok's wording rules on one line said or shown, told to the owner (`add` as checkPlan and checkFilms give it):
 * `where` names the line, `shot` is its shot, `language` the ad's (null: its language is not held to it).
 */
function wordFindings(text, { where, shot, language, names, corpus, rivals, add }) {
  const quoted = `“${String(text).trim()}”`;
  for (const found of wordingOf(text, { names, corpus, rivals })) {
    if (found.id === 'absolute') add('absolute', 'fail', shot, `${where} says ${quoted}: with “${found.word}” ${TIKTOK_RISK}, even with proof.`, `Drop “${found.word}”: say what it does, not that it is the best or the first.`);
    else if (found.id === 'promise') add('promise', 'fail', shot, `${where} promises the viewer a result (${quoted}); ${TIKTOK_RISK}.`, 'Say what the product does, not what the viewer is sure to get or by when.');
    else if (found.id === 'counted') add('counted', 'fail', shot, `${where} claims “${found.word}” and the business facts do not back it; an unbacked claim ${TIKTOK_RISK}.`, 'Use a figure from the business facts with where it was counted, or drop the number.');
    else if (found.id === 'competitor') add('competitor', 'fail', shot, `${where} runs down ${found.word} (${quoted}); naming a competitor to compare against ${TIKTOK_RISK}.`, 'Compare with the old way of doing it, never with a named product.');
    else if (found.id === 'call') add('call', 'fail', shot, `${where} says ${quoted}; a call like that in an ad ${TIKTOK_RISK}.`, 'Say what to do and where (“Start free at upload-post.com”): the ad has its own button.');
    else if (found.id === 'before-after') add('before-after', 'warn', shot, `${where} makes a before-and-after claim (${quoted}).`, 'Show the result itself, on the recording, instead of a before and after.');
  }
  // One language for the whole ad, the landing page's (plan.language): a line or a quote in another reads as a mix.
  const spoken = languageOf(text);
  const own = String(language ?? '').slice(0, 2).toLowerCase();
  if (spoken && own && spoken !== own) {
    add('language', 'fail', shot, `${where} is in ${LANGUAGE_NAMES[spoken] ?? spoken} (${quoted}) and the ad is in ${LANGUAGE_NAMES[own] ?? language}; an ad in two languages ${TIKTOK_RISK}.`, 'Use lines and proof in the language of the ad.');
  }
}

/**
 * What makes a scene a made-up review: its people are actors, so none of them says what they got out of the product,
 * carries a customer's name or says a customer's words (`proof` of the business facts, whose authors are real people).
 */
function customerFindings(plan, business, add) {
  const customers = (Array.isArray(business?.proof) ? business.proof : []).map((item) => proofParts(item)).filter((item) => item.author);
  const plainName = (text) => plainOf(text).join(' ');
  const names = customers.map(({ author }) => ({ author, name: plainName(author) })).filter(({ name }) => name.length >= 4);
  const quotes = customers.filter((item) => item.quote).map(({ author, quote }) => ({ id: author, hook: { text: quote } }));
  const fix = 'They are characters: let them say what they do with it, never what they earned, saved or gained.';
  for (const line of filmWords(plan)) {
    const got = GAINED.exec(line.text);
    if (got) add('made-up-result', 'fail', line.hook, `${line.where} says “${line.text.trim()}”: a result somebody got with the product, said by nobody real; ${TIKTOK_RISK}.`, fix);
    const said = ` ${plainName(line.text)} `;
    // A name of one word is a customer's only when it names somebody (below): "Zapier" in a line is the product.
    const named = names.find(({ name }) => name.includes(' ') && said.includes(` ${name} `));
    if (named) add('customer-name', 'fail', line.hook, `${line.where} names ${named.author}, who is a real customer; ${TIKTOK_RISK}.`, 'Leave real people out of a scene made up for the ad.');
    const copied = copiedRun(line.text, quotes);
    if (copied) add('customer-words', 'fail', line.hook, `${line.where} repeats what ${copied.ad} wrote about the product (“${copied.run}”), said here by an actor; ${TIKTOK_RISK}.`, 'Write the line in the character’s own words.');
  }
  for (const hook of plan.hooks) {
    for (const person of hook.people) {
      const named = names.find(({ name }) => name === plainName(person.name));
      if (named) add('customer-name', 'fail', hook.id, `${person.name} is the name of a real customer, and this one is an actor; ${TIKTOK_RISK}.`, 'Give them another name, or say who they are (“The barber”).');
    }
  }
}

/**
 * The checks of a plan of filmed scenes before anything is paid (script.mjs): TikTok's rules on every word said or
 * shown and on the caption, nobody passed off as a customer, then what would spoil the filming (filmFindings). `shot`
 * is the film's id. Fails first.
 */
export function checkFilms(plan, { business = null, competitors = [] } = {}) {
  const findings = [];
  const seen = new Set();
  const add = (id, level, shot, what, fix) => {
    const key = `${id}|${shot ?? ''}|${what}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push({ id, level, shot: shot ?? null, what, fix });
  };
  const rules = wordingRules(business, competitors);
  const on = plan.hooks.some((hook) => !hook.off) ? plan.hooks.filter((hook) => !hook.off) : plan.hooks;
  for (const line of filmWords({ ...plan, hooks: on })) wordFindings(line.text, { where: line.where, shot: line.hook, language: line.kind === 'caption' ? null : plan.language, ...rules, add });
  customerFindings({ ...plan, hooks: on }, business, add);
  const product = String(business?.name ?? '').split(/\s[-–|:(]/)[0].trim();
  findings.push(...filmFindings({ ...plan, hooks: on }, { product: product ? [product] : null }));
  return findings.sort((one, other) => (one.level === other.level ? 0 : one.level === 'fail' ? -1 : 1));
}

/**
 * What a filmed scene has drawn over it, held to the same look as any other cut (checkLayout): every text inside the part
 * of the screen TikTok leaves clear, large enough to read and whole. `film` is finish.mjs finishFilm's, `ass` its script.
 */
export function checkFilm(film, ass) {
  const findings = [];
  const once = new Set();
  const shotOf = (at) => film.shots.find((shot) => at >= shot.start - 1e-6 && at < shot.start + shot.seconds - 1e-6) ?? film.shots.at(-1);
  const add = (id, level, shot, what, fix) => {
    const key = `${id}|${shot?.id ?? ''}`;
    if (once.has(key)) return;
    once.add(key);
    findings.push({ id, level, shot: shot?.id ?? null, at: round(shot?.start ?? 0, 1), what, fix });
  };
  const texts = drawnTexts(ass);
  for (const item of texts) {
    const box = { ...textBox(item), w: filmTextWidth(item.text, item.em, { weight: item.weight, track: item.track, letters: film.letters }) };
    const shot = shotOf(item.start);
    const where = capital(named(shot) ?? 'the video');
    const shown = item.text.trim();
    if (!inSafe(box)) add('outside-safe', 'fail', shot, `${where}: “${shown}” reaches past the part of the screen TikTok leaves clear (x ${Math.round(box.x)} to ${Math.round(box.x + box.w)}, y ${Math.round(box.y)} to ${Math.round(box.y + box.h)}).`, 'Use fewer words there.');
    // The first line is whole on the first frame, so it may be a little smaller than the words that come one by one.
    const least = item.style === 'Caption' ? 60 : item.style === 'Opening' ? 54 : 30;
    if (item.em < least - 0.5) add('small-text', 'warn', shot, `${where}: “${shown}” is ${Math.round(item.em)} px, hard to read on a phone.`, 'Use fewer or shorter words there.');
    if (shown.endsWith('…') && !['Caption', 'Opening'].includes(item.style)) add('cut-text', 'warn', shot, `${where}: “${shown}” is cut short, the rest does not fit.`, 'Shorten it so it shows whole.');
  }
  return findings.sort((one, other) => (one.level === other.level ? 0 : one.level === 'fail' ? -1 : 1) || one.at - other.at);
}

/**
 * The checks of a plan before anything is paid (SPEC 4.4 and TikTok's rules): pure, from the plan, the footage index
 * (`footage`, for a recording's still stretches), the timelines of its versions (`timelines`, `{ [hookId]: timeline }`,
 * real or previewed; `timeline` for one), the business facts (`business`, for a counted claim and a feature's name) and
 * the competitors the research found (`competitors`). Answers `[{ id, level, shot, what, fix }]`, fails first: a fail is
 * what TikTok may reject or deliver less, a warn what sells less. None of them stops the plan.
 */
export function checkPlan(plan, { footage = [], timelines = null, timeline = null, business = null, competitors = [], readings = null, moments = null } = {}) {
  const findings = [];
  if (!plan || !Array.isArray(plan.hooks) || !Array.isArray(plan.beats)) return findings;
  const seen = new Set();
  const add = (id, level, shot, what, fix) => {
    const key = `${id}|${shot ?? ''}|${what}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push({ id, level, shot: shot ?? null, what, fix });
  };
  const versions = openings(plan).length ? openings(plan) : plan.hooks;
  const items = [...versions.map((hook) => ({ ...hook, opening: true })), ...plan.beats];
  // The owner's page calls an opening's video "Version N": the findings use the same name.
  const name = (item) => (item.opening ? `Version ${plan.hooks.findIndex((hook) => hook.id === item.id) + 1}` : `Shot ${plan.beats.findIndex((beat) => beat.id === item.id) + 1}`);
  // A counted claim is looked for among all the business's facts; a feature's name only where the business names what
  // it sells (featureText), never in research notes or third-party review titles quoted there.
  const corpus = business ? plain(JSON.stringify(business)) : '';
  const names = featureText(business);
  const rivals = competitorNames(competitors);
  const lines = new Map(Object.entries(timelines && typeof timelines === 'object' ? timelines : {}));
  // The proof on file a stranger would believe, best first (creative.mjs rankProof), or null with no business facts.
  const proofs = believableProof(plan, business, competitors);
  if (timeline?.hook && !lines.has(timeline.hook)) lines.set(timeline.hook, timeline);

  // TikTok's rules, on every line said or shown, and on the post's caption, which is the Spark ad's own text.
  const ruled = plan.caption ? [...items, { id: 'caption', caption: true, show: plan.caption }] : items;
  const named = (item) => (item.caption ? 'The caption' : name(item));
  for (const item of ruled) {
    for (const line of linesOf(item)) wordFindings(line.text, { where: named(item), shot: item.caption ? null : item.id, language: item.caption ? null : plan.language, names, corpus, rivals, add });
    if (item.style === 'compare') {
      for (const line of item.before ?? []) {
        const brand = rivals.some((rival) => mentions(line, rival)) || /\b[a-z0-9-]+\.(?:com|ai|app|io|co)\b/i.test(line) || /(?:^|\s)(?!I\b)[A-Z][a-z]+[A-Z]\w*/.test(line) || NAMED.test(line);
        if (/\d/.test(line) || brand) add('compare-before', 'warn', item.id, `${name(item)} names ${brand ? 'a brand' : 'a figure'} in the old way (“${line}”); ${TIKTOK_RISK}.`, 'Describe the old way in plain words: no product, no number.');
      }
    }
  }

  // Every figure said or shown is one its source states (TikTok's rules and truth.md): the business's facts, or what the
  // recordings the plan shows read on screen (`readings`, ffmpeg's ocr). Without a reading of every recording shown there
  // is nothing to hold a figure to, and it is let be.
  const shownFiles = [...new Set(items.flatMap((item) => [item.visual, item.lead_visual]).filter((visual) => visual?.kind === 'footage' && visual.file).map((visual) => visual.file))];
  const read = shownFiles.map((file) => readings?.[file]);
  if (read.every((lines) => Array.isArray(lines))) {
    const known = [...(business ? [JSON.stringify(business)] : []), ...read.flat()].flatMap((text) => String(text).match(/\d[\d,.]*/g) ?? []).map((number) => number.replace(/\D/g, ''));
    for (const item of ruled) {
      for (const line of linesOf(item)) {
        for (const number of String(line.text).match(/\d[\d,.]*\d|\d/g) ?? []) {
          const digits = number.replace(/\D/g, '');
          if (digits.length < 2 || known.some((one) => one.includes(digits))) continue;
          add('figure', 'fail', item.caption ? null : item.id, `${named(item)} ${line.said ? 'says' : 'shows'} ${number}, which is in neither the business facts nor ${shownFiles.length ? 'the recordings it shows' : 'anything else it has'}; a figure its source does not state ${TIKTOK_RISK}.`, 'Use the figure exactly as the recording or the business facts state it, or drop it.');
          break;
        }
      }
    }
  }

  // A generated person is a host, never a customer: they do not speak of their own use.
  const generated = Boolean(plan.presenter?.look && !plan.presenter.photo && !plan.presenter.clip);
  if (generated) {
    for (const line of presenterLines(plan)) {
      if (FIRST_PERSON.test(line.say ?? '')) {
        const item = items.find((one) => one.id === line.id) ?? { id: line.id };
        add('first-person', 'fail', line.id, `${item.opening || item.id?.startsWith('h') ? name({ ...item, opening: true }) : name(item)} has the generated presenter speak as a user (“${line.say}”); a made-up testimonial ${TIKTOK_RISK}.`, 'Have the presenter speak as a host: “you”, never “I use” or “it saved me”.');
      }
    }
  }

  // What the judge and the watcher found in the first real run (notes I6 11), where code can see it.
  for (const hook of versions) {
    // An opening that points back ("Claude reads them") points at nothing: it is the first thing the viewer hears.
    const back = pointsBack(hook.say);
    if (back) add('pronoun-opening', 'warn', hook.id, `${name({ ...hook, opening: true })} says “${back}” (“${hook.say}”) before saying what it is; the first line of an ad has nothing before it to point to.`, 'Name the thing: “your posts’ numbers”, not “them”.');
    // A figure the opening put on screen, said or shown again by the shots after it, is read twice and learnt once.
    const shown = [hook.show, hook.answer, hook.lead_show, hook.band_show].flatMap(figuresIn);
    if (shown.length) {
      for (const beat of plan.beats) {
        // The shot the opening led with does not draw its label again (buildTimeline `label: false`).
        const led = hook.lead_visual && hook.lead === beat.id && beat.show === hook.lead_show;
        const again = [...(led ? [] : figuresIn(beat.show)), ...figuresIn(beat.say)].find((figure) => shown.some((one) => sameFigure(one, figure)));
        if (!again) continue;
        add('repeat-line', 'warn', hook.id, `${name({ ...hook, opening: true })} shows ${Number(again.digits).toLocaleString('en-US')} and ${name(beat)} ${figuresIn(beat.say).some((one) => sameFigure(one, again)) ? 'says' : 'shows'} it again; the second time tells the viewer nothing new.`, `Let ${name(beat)} say what the figure means or what comes next, not the figure again.`);
        break;
      }
    }
  }
  // The seconds an opening on the result showed (its glimpse, hook.lead_visual) played again by a shot after it: the
  // viewer sees the same screen land twice (review of I6). Said once per shot. The shot the opening led with is left
  // out: the glimpse is the end of its own range, a look ahead at it, and it shows it framed for reading.
  for (const hook of versions) {
    const glimpse = hook.lead_visual;
    if (glimpse?.kind !== 'footage') continue;
    for (const beat of plan.beats) {
      if (beat.id === hook.lead) continue;
      const visual = beat.visual;
      if (visual?.kind !== 'footage' || visual.file !== glimpse.file) continue;
      const overlap = Math.min(visual.to, glimpse.to) - Math.max(visual.from, glimpse.from);
      if (!(overlap >= 1)) continue;
      add('repeat-picture', 'warn', beat.id, `${name(beat)} plays ${visual.file} from ${sec(visual.from)} s to ${sec(visual.to)} s, and the openings that start on the result already showed ${sec(glimpse.from)} s to ${sec(glimpse.to)} s of it; the viewer sees that screen twice.`, `Give ${name(beat)} the seconds before ${sec(glimpse.from)} s (how the answer arrives), or another view of the result.`);
    }
  }
  // A recording's own speed label, and text in another language than the ad's, in the seconds a shot shows (`moments`:
  // what ffmpeg's ocr read every 1.5 s of each recording, kept by studio readFootageText).
  const adLanguage = String(plan.language ?? '').slice(0, 2).toLowerCase();
  for (const item of items) {
    for (const visual of [item.visual, item.lead_visual]) {
      if (visual?.kind !== 'footage' || !Array.isArray(moments?.[visual.file])) continue;
      const from = Number(visual.from) || 0;
      const to = Number.isFinite(Number(visual.to)) ? Number(visual.to) : Infinity;
      const inside = moments[visual.file].filter((moment) => moment && moment.at >= from - 0.75 && moment.at <= to + 0.75);
      const tagged = inside.find((moment) => (moment.lines ?? []).some((text) => SPEED_TAG.test(text)));
      if (tagged) {
        const tag = SPEED_TAG.exec((tagged.lines ?? []).find((text) => SPEED_TAG.test(text)))[0];
        add('speed-tag', 'warn', item.id, `${name(item)} shows ${visual.file} at ${sec(tagged.at)} s, where the recording has its own label “${tag}”; it reads as a second speed next to ours.`, 'Use a range without it, or record that part again without the label.');
      }
      // A dialog or a wait held on screen: the viewer watches nothing happen (notes I7 6). Not when the line talks about
      // it ("Claude asks before each tool: allow once").
      const waits = inside.filter((moment) => (moment.lines ?? []).some((text) => WAITING.test(text)));
      const asked = waits.flatMap((moment) => (moment.lines ?? []).flatMap((text) => [...text.matchAll(new RegExp(WAITING.source, 'gi'))].map((found) => found[0].toLowerCase())));
      if (waits.length && !ABOUT_WAITING.test(item.say ?? '') && !asked.some((word) => plain(item.say ?? '').includes(plain(word)))) {
        const stays = shotLength(item, lines) ?? shotSeconds(item.say, 'footage', plan);
        const speed = Number.isFinite(Number(visual.to)) ? Math.max(1, (Number(visual.to) - from) / Math.max(0.1, stays)) : 1;
        const held = waitSpan(waits, from, to) / speed;
        if (held > PLAN.wait) add('waiting', 'warn', item.id, `${name(item)} shows ${visual.file} at ${sec(waits[0].at)} s, where it waits (“${asked[0]}”), for about ${sec(held)} s of the ad; the viewer watches nothing happen.`, `Cut that part: start after it, or end before it, so no dialog or wait stays over ${PLAN.wait} s.`);
      }
      const said = languageOf(inside.flatMap((moment) => moment.lines ?? []).join(' '));
      if (said && adLanguage && said !== adLanguage) {
        add('recording-language', 'warn', item.id, `${name(item)} shows ${visual.file} from ${sec(from)} s to ${sec(to)} s, whose text is in ${LANGUAGE_NAMES[said] ?? said}; the ad is in ${LANGUAGE_NAMES[adLanguage] ?? adLanguage}.`, 'Use a range whose text is in the language of the ad, record it again, or say in notes why it stays.');
      }
    }
  }

  // Every ad with believable proof on file shows one short shot of it (notes I9 4), naming the best entry to quote: one
  // about what the ad shows (notes I10 5). A review of another feature is never asked for.
  const fitting = (proofs ?? []).filter((entry) => !entry.off_topic);
  if (fitting.length && !plan.beats.some((beat) => beat.visual?.kind === 'proof')) {
    const [best] = fitting;
    add('no-proof', 'warn', null, `No shot quotes a review, though one a stranger would believe is on file: “${best.quote}” ${best.cite}${best.date ? `, ${best.date}` : ''}.`, `Add one short shot of proof quoting “${best.quote}” word for word, by ${best.author}, with where it was published.`);
  }
  // A quote that shares no term with what the ad promises or shows proves something else (notes I10 5: "so easy ...
  // upload to tiktok" under "Claude reads your Instagram numbers").
  const own = proofOptions(plan, business, competitors).names;
  const topic = adTopic(plan, own);
  // An ad of a few words (under PLAN.topic terms) says too little of what it is about to judge a quote against it.
  for (const beat of topic.size >= PLAN.topic ? plan.beats : []) {
    const quote = beat.visual?.kind === 'proof' ? String(beat.visual.quote ?? '').trim() : '';
    // A quote of common words alone ("It just works.") says too little to tell what it is about: it is let be.
    if (!quote || !offTopic(quote, topic, own)) continue;
    const closer = fitting.find((entry) => !quotesEntry(beat.visual, entry));
    const about = adTopicWords(plan, own).join(', ');
    add('proof-off-topic', 'warn', beat.id, `${name(beat)} quotes “${quote}”, which says nothing about what the ad shows (${about}); a review of another feature proves nothing the viewer just saw.`, closer ? `Quote “${closer.quote}” by ${closer.author} instead: it is about what the ad shows.` : 'Leave the review out and let the recording’s own figure be the proof, or quote one about this feature when there is one.');
  }

  // Setup (connecting, settings, permissions, waiting) is what a viewer sits through before anything is shown: a few
  // seconds of a 28 s ad at most (notes I8 6), all of it together (notes I9 2: a connect shot of 4 s and a permission
  // shot of 4.5 s each passed alone). A shot is setup by its role, by what it says, or by the dialog it shows.
  // Asking the product the question is not setup (notes I11 3, decided): "Then ask Claude in plain English" over the
  // prompt is the viewer seeing it used, and it belongs with the result. What is setup is what comes before the first
  // question can be asked, and one such shot is about PLAN.setupShot s: the connect shot of 4 s that passed alone was
  // the problem, so each shot is held to it as well as the whole.
  const setups = plan.beats.filter((beat) => isSetup(beat, moments));
  if (setups.length) {
    // In each version's timing as it will be made (its timeline: its takes once made, else the estimate the drafts are
    // timed with), the longest of them.
    const timedOf = (beat) => Math.max(0, ...[...lines.values()].map((line) => line?.segments?.find((segment) => segment.id === beat.id)?.seconds ?? 0)) || shotSeconds(beat.say, 'footage', plan);
    const each = setups.map((beat) => ({ beat, seconds: timedOf(beat) }));
    const timed = [...lines.values()].map((line) => setups.reduce((sum, beat) => sum + (line?.segments?.find((segment) => segment.id === beat.id)?.seconds ?? shotSeconds(beat.say, 'footage', plan)), 0));
    const setupSeconds = timed.length ? Math.max(...timed) : each.reduce((sum, one) => sum + one.seconds, 0);
    if (setupSeconds > PLAN.setup + 0.05) add('setup-long', 'warn', setups[0].id, `${setups.length === 1 ? `${name(setups[0])} sets things up` : `${setups.map(name).join(' and ')} set things up (connecting, settings, a permission)`} for about ${sec(setupSeconds)} s; setup is what the viewer waits through, about ${PLAN.setup} s of the ad at most, all of it together.`, `Keep the whole setup to about ${PLAN.setup} s: one connect shot of about ${PLAN.setupShot} s and one approval of about 2 s, in short lines, and give the time to the answer.`);
    else {
      for (const { beat, seconds } of each.filter((one) => one.seconds > PLAN.setupShot + 0.25)) {
        add('setup-long', 'warn', beat.id, `${name(beat)} sets things up for about ${sec(seconds)} s; one shot of setup is about ${PLAN.setupShot} s at most (the address, pasted, and on): the viewer waits through it.`, 'Say it in about six words over the moment the address is pasted (“One URL connects it.”), or start the range later, and give the time to the answer.');
      }
    }
  }

  // The person's round window (notes I11 4): off unless the owner chose it on the page. Over every shot it pays a clip a
  // line; the planner may put it on one short shot, and says its price in notes.
  if (plan.presenter) {
    const chosen = plan.chosen?.corner === true;
    const windowed = plan.beats.filter((beat) => beat.corner === true);
    if (plan.presenter.corner === true && !chosen) add('corner', 'warn', null, 'The plan puts the person in the round window over every shot, which the owner did not ask for: it is left out of the cut (each line under it would be a clip of the person to pay).', `Take \`"corner"\` off the presenter. If a face adds something, put \`"corner": true\` on one short shot (${PLAN.corner.seconds} s at most), and say in notes what it costs.`);
    else if (!chosen && windowed.length > PLAN.corner.shots) add('corner', 'warn', windowed[1].id, `${windowed.map(name).join(', ')} show the person in the round window; one short shot is the most without the owner asking.`, 'Keep the window on the one shot where a face adds most, and take it off the others.');
    for (const beat of chosen ? [] : windowed) {
      const seconds = Math.max(0, ...[...lines.values()].map((line) => line?.segments?.find((segment) => segment.id === beat.id)?.seconds ?? 0)) || shotSeconds(beat.say, 'footage', plan);
      if (seconds > PLAN.corner.seconds + 0.05) add('corner', 'warn', beat.id, `${name(beat)} shows the person in the round window for about ${sec(seconds)} s; the window is for one short shot, ${PLAN.corner.seconds} s at most.`, 'Put it on a shorter shot, or shorten this line.');
    }
    if (((plan.presenter.corner === true && chosen) || (!chosen && windowed.length)) && !pricedInNotes(plan)) add('corner-price', 'warn', null, 'The plan puts the person in the round window and its notes do not say what that costs.', 'Say in notes what the window adds to the price, in dollars, as the estimate gives it.');
  }

  // A promise the opening makes is kept by a later shot (notes I9 3: "Your top post, and why" and the why never came).
  for (const hook of versions) {
    const said = [hook.say, hook.show, hook.kicker, hook.ask, hook.answer].filter(Boolean).join(' ');
    const later = plan.beats.filter((beat) => beat.role !== 'offer');
    for (const promise of promisesIn(said)) {
      if (keepsPromise(promise, later)) continue;
      add('promise-kept', 'warn', hook.id, `${name({ ...hook, opening: true })} promises ${promise.what} (“${promise.word}”) and no shot after it gives it; a viewer who stayed for it leaves let down.`, promise.fix);
    }
  }

  // An ad that promises which post did best names it (notes I10 7: "your top reel" four times and never which): by its
  // date or its title, in a line said or shown. The recording's own words (its reading) say what to name it.
  const namesPost = (text) => NAMED_POST.test(text) || QUOTED_TITLE.test(text);
  const told = plan.beats.flatMap((beat) => [beat.say, beat.show]);
  const readNames = shownFiles.flatMap((file) => (Array.isArray(readings?.[file]) ? readings[file] : [])).map((line) => POST_IN_READING.exec(String(line))).filter(Boolean);
  for (const hook of versions) {
    const promise = [hook.say, hook.show, hook.ask, hook.kicker].filter((text) => typeof text === 'string').find((text) => WHICH_POST.test(text));
    if (!promise) continue;
    if ([hook.say, hook.show, hook.ask, hook.answer, hook.kicker, hook.lead_show, hook.band_show, ...told].some((text) => typeof text === 'string' && namesPost(text))) continue;
    const found = readNames[0];
    add('post-unnamed', 'warn', hook.id, `${name({ ...hook, opening: true })} promises which post did best (“${promise}”) and no line names it; a post nobody names is any post, a date or a title is this one.`, found ? `Name it as the recording does: “your ${found[1]} ${found[2].toLowerCase()}”, in a line said or shown.` : 'Name the post by its date or its title, as the recording shows it, in a line said or shown.');
  }

  // The figure, readable from the first frame, once (notes I7 4): an opening that has a figure to show starts on it,
  // and never shows the same one twice at once.
  const result = resultShot(plan);
  const known = figuresOfText(result?.show ?? '')[0] ?? null;
  for (const hook of versions) {
    const first = firstFrameText(hook, result);
    const where = FIGURE_WHERE[hook.style ?? (hook.lead ? 'result' : '')] ?? 'on screen';
    // A question's answer is its figure: one in the question itself ("the last 30 days") answers nothing (review of I8).
    const answered = hook.style === 'ask' ? Boolean(answerFigure(askAnswer(hook)) || figuresOfText(hook.kicker ?? '').length) : null;
    if (answered === false) add('no-figure-first', 'warn', hook.id, `${name({ ...hook, opening: true })} answers its question with no figure (“${askAnswer(hook) ?? ''}”); the answer's number is what stops the thumb.`, `Give it an \`answer\` with the figure ${known ? `(“${String(result.show).trim()}”) ` : ''}from the recording or the business facts, or give the result shot a show with its figure.`);
    else if (answered === null && known && !figuresOfText(first.join(' ')).length) add('no-figure-first', 'warn', hook.id, `${name({ ...hook, opening: true })} opens with no figure on screen; a number read in the first second stops the thumb, a sentence does not.`, `Put the result's figure (“${String(result.show).trim()}”) in its first frame, ${where}, from the recording or the business facts.`);
    // As the cut draws it: an opening on the result leaves out a line that only says its giant figure again (drawResult).
    const big = hook.lead_show ? figuresOfText(hook.lead_show)[0] : null;
    const dropped = big && figuresOfText(hook.show ?? '').includes(big);
    const shown = (hook.style === 'ask' ? askFirst(hook) : [hook.lead_show, dropped ? null : hook.show, hook.kicker, hook.answer, hook.band_show]).filter((text) => typeof text === 'string');
    const all = shown.flatMap((text) => [...new Set(figuresOfText(text))]);
    const twice = all.find((one, index) => all.indexOf(one) !== index);
    if (twice) add('figure-twice', 'warn', hook.id, `${name({ ...hook, opening: true })} puts ${twice} on screen twice at once; the second one reads as a mistake.`, 'Show the figure once, large, and let the other line say what it means.');
  }

  for (const hook of versions) {
    // A question asked in more words than a glance reads is a sentence, not a question (notes I8 1).
    if (hook.style === 'ask' && !String(hook.ask ?? '').trim()) add('ask-question', 'warn', hook.id, `${name({ ...hook, opening: true })} is a question and its answer with no question (\`ask\`).`, 'Write the question the owner asks, in the words they would type, about eight words at most.');
    else if (hook.style === 'ask' && words(hook.ask).length > PLAN.ask) add('ask-question', 'warn', hook.id, `${name({ ...hook, opening: true })} asks in ${words(hook.ask).length} words (“${hook.ask}”); its bubble is read at a glance, ${PLAN.ask} words at most.`, `Cut the question to ${PLAN.ask} words or fewer.`);
    // Two lines in the bubble at most (LOOK 6): a third pushes the answer down and is no longer read at a glance.
    else if (hook.style === 'ask' && askRows(hook.ask) > LOOK.ask.lines) add('ask-question', 'warn', hook.id, `${name({ ...hook, opening: true })} asks “${hook.ask}”, which takes ${askRows(hook.ask)} lines in its bubble; two are read at a glance.`, 'Shorten the question to about 40 letters, or use shorter words.');
    // The recording's lit line is the answer the cut shows: an `answer` saying another figure is not drawn (review of I8).
    if (hook.style === 'ask' && hook.band_visual && hook.answer) {
      const lit = answerFigure(hook.band_show);
      const own = answerFigure(hook.answer);
      if (lit && own && figuresOfText(lit.text)[0] !== figuresOfText(own.text)[0]) add('ask-answer', 'warn', hook.id, `${name({ ...hook, opening: true })} has the answer “${hook.answer}”, but its recording shows “${hook.band_show}” lit, and that is what is drawn: “${hook.answer}” shows only when no figure is found on the recording.`, `Make \`answer\` say the figure the result shot shows (${lit.text}), or change that shot's show.`);
    }
    if (words(hook.say).length > PLAN.opening) add('long-opening', 'warn', hook.id, `${name({ ...hook, opening: true })} says ${words(hook.say).length} words; an opening has about three seconds, ${PLAN.opening} words at most.`, `Cut it to ${PLAN.opening} words or fewer.`);
  }
  for (const item of items) {
    for (const [field, text] of [['show', item.show]]) {
      if (typeof text === 'string' && words(text).length > PLAN.show) add('long-show', 'warn', item.id, `${name(item)} puts ${words(text).length} words on screen (“${text}”); a line on screen is read at a glance, ${PLAN.show} words at most.`, `Cut the ${field === 'show' ? 'line on screen' : field} to ${PLAN.show} words.`);
    }
    // The word a camera move or a mark lands on must be said in the shot, or it lands on nothing.
    for (const box of ['then', 'mark']) {
      const word = item.visual?.[box]?.on;
      if (word && !plain(item.say).split(' ').some((said) => said.replace(/[.'’]+$/, '') === plain(word).replace(/[.'’]+$/, '')) && !plain(item.say).includes(plain(word))) {
        add('mark-word', 'warn', item.id, `${name(item)} ${box === 'mark' ? 'marks' : 'moves'} on “${word}”, which its line never says.`, `Land the ${box === 'mark' ? 'mark' : 'move'} on a word the line says.`);
      }
    }
    const visual = item.visual;
    // A named customer's review on the business's own reviews page is proof (notes I9 4); one on a site it does not run
    // is believed more, so it is named when one is on file and unused.
    const outside = visual?.kind === 'proof' && ownSite(plan, visual) ? proofs?.find((entry) => entry.rank === 0 && !quotesEntry(visual, entry)) : null;
    if (outside) add('own-proof', 'warn', item.id, `${name(item)} quotes your own site, and a review on a site you do not run is on file: “${outside.quote}” ${outside.cite}.`, `Quote “${outside.quote}” word for word instead, by ${outside.author}, with where it was published.`);
    // A quote copied from an entry that is no proof: a partner's or a competitor's page, an unnamed source, a rival named.
    const copied = visual?.kind === 'proof' && visual.quote && business ? (business.proof ?? []).find((entry) => ['review', 'case', 'logo', 'award'].includes(entry.type) && quotesEntry(visual, proofParts(entry))) : null;
    if (copied && !proofs?.some((entry) => entry.item === copied)) add('not-proof', 'warn', item.id, `${name(item)} quotes “${String(visual.quote).trim()}”, which a stranger does not take as proof: ${notProof(copied, plan, business, competitors)}.`, proofs?.[0] ? `Quote “${proofs[0].quote}” by ${proofs[0].author} instead.` : 'Prove it with a real figure the recording shows, and say in `needs` what review to collect.');
    // A quote that boasts reach, wherever it came from, implies the product brings views (truth.md; review of I9).
    else if (visual?.kind === 'proof' && visual.quote && claimsReach(visual.quote)) add('not-proof', 'warn', item.id, `${name(item)} quotes “${String(visual.quote).trim()}”, which boasts views or reach: the ad would promise them, and TikTok refuses that.`, proofs?.[0] ? `Quote “${proofs[0].quote}” by ${proofs[0].author} instead.` : 'Quote what the customer says the product does for them, not the reach they got.');
    // Proof said by the business or its own product is a claim, not proof (notes I7 5).
    if (visual?.kind === 'proof' && ownVoice(visual.by, [business?.name, ...plan.beats.map((beat) => (beat.visual?.kind === 'card' ? beat.visual.title : null)), ...versions.map((hook) => hook.product)])) add('own-voice', 'warn', item.id, `${name(item)} quotes ${String(visual.by).trim()}, the business itself; a stranger believes what someone else says about it.`, 'Quote a customer, a review or a partner, by name, from outside the business.');
    // A card that holds three words for four seconds is read at once and then stared at: it looks like filler.
    if (visual?.kind === 'proof' && visual.quote) {
      const stays = shotLength(item, lines) ?? shotSeconds(item.say, 'card', plan);
      const count = words(visual.quote).length;
      if (count < PLAN.quote * stays) add('short-quote', 'warn', item.id, `${name(item)} shows a quote of ${count} ${count === 1 ? 'word' : 'words'} (“${String(visual.quote).trim()}”) for ${sec(stays)} s; a card that short reads as filler, not proof.`, `Quote the whole sentence from the source, ${Math.ceil(PLAN.quote * stays)} to ${Math.floor(PLAN.quoteMost * stays)} words, or give the proof a shorter line.`);
      // One too long is not read before the cut, and the card shrinks its letters to hold it.
      else if (count > PLAN.quoteMost * stays) add('long-quote', 'warn', item.id, `${name(item)} shows a quote of ${count} words for ${sec(stays)} s; nobody reads that many before the cut.`, `Quote the sentence that carries the point, ${Math.floor(PLAN.quoteMost * stays)} words at most, or give the proof a longer line.`);
    }
    if (visual?.kind === 'footage') {
      const range = (visual.to ?? 0) - (visual.from ?? 0);
      const file = (Array.isArray(footage) ? footage : []).find((one) => one?.name === visual.file);
      const still = (file?.screen?.still ?? []).find((part) => part.from <= visual.from + 0.05 && part.to >= visual.to - 0.05);
      if (still && range > 0) add('still-recording', 'warn', item.id, `${name(item)} shows ${visual.file} from ${sec(visual.from)} s to ${sec(visual.to)} s, where nothing moves.`, 'Use a part of the recording where something happens.');
    }
  }

  // Each version's timeline: the length of its shots against their words.
  for (const [hookId, line] of lines) {
    const segments = Array.isArray(line?.segments) ? line.segments : [];
    const said = segments.reduce((sum, segment) => sum + words(segment.say).length, 0);
    const hook = plan.hooks.find((item) => item.id === hookId);
    if (finite(line?.seconds) && line.seconds > 0 && said > PLAN.pace * line.seconds + 0.5) {
      add('word-budget', 'warn', hookId, `${hook ? name({ ...hook, opening: true }) : hookId} says ${said} words in ${sec(line.seconds)} s; a viewer follows ${PLAN.pace} words a second.`, `Cut the script to ${Math.floor(PLAN.pace * line.seconds)} words or fewer.`);
    }
    for (const segment of segments) {
      const item = items.find((one) => one.id === segment.id) ?? { id: segment.id, opening: Boolean(segment.hook) };
      // A face on screen for less than PLAN.face seconds is a cut, not a person: it does no work (notes I6 11). An
      // opening on the result is left out: OpenAdStudio itself gives its first LEAD_SECONDS to the recording, and its words
      // are held to PLAN.opening, so the two could never both be met (review of I6).
      const faced = segment.face === 'full' && finite(segment.seconds) && !segment.lead?.frames ? segment.seconds : null;
      if (faced !== null && faced > 0 && faced < PLAN.face) add('short-face', 'warn', segment.id, `${name(item)} shows the person for ${sec(faced)} s; under ${PLAN.face} s a face is a flicker, not someone talking to the viewer.`, `Give the person a line of ${PLAN.face} s or more, or say it over the recording.`);
      if (finite(segment.spoken) && finite(segment.seconds) && segment.spoken > segment.seconds + 0.05) {
        add('short-shot', 'warn', segment.id, `${name(item)} lasts ${sec(segment.seconds)} s and its line ${sec(segment.spoken)} s; the line is cut off.`, 'Give the shot the length of its line.');
      }
      const visual = segment.visual;
      if (visual?.kind === 'footage' && !segment.hook && finite(segment.seconds)) {
        if (segment.seconds > PLAN.recording) add('long-recording', 'warn', segment.id, `${name(item)} holds a recording for ${sec(segment.seconds)} s; past ${PLAN.recording} s a viewer stops watching.`, `Split it in two shots, or cut its line to ${PLAN.recording} s.`);
        const range = (visual.to ?? 0) - (visual.from ?? 0);
        if (range > 0 && range + 0.3 < segment.seconds) add('short-recording', 'warn', segment.id, `${name(item)} needs ${sec(segment.seconds)} s and its recording has ${sec(range)} s; the picture stops before the line does.`, 'Use a longer part of the recording, or a shorter line.');
      }
    }
  }

  // The versions on: three different first frames at least, and no two the same.
  if (versions.length >= 2) {
    const frames = new Map();
    for (const hook of versions) frames.set(firstFrame(plan, hook), [...(frames.get(firstFrame(plan, hook)) ?? []), hook]);
    const same = [...frames.values()].filter((list) => list.length > 1);
    if (same.length && frames.size < Math.min(PLAN.frames, versions.length)) {
      const list = same[0].map((hook) => name({ ...hook, opening: true }).replace('Version ', ''));
      add('same-first-frame', 'warn', null, `Versions ${list.slice(0, -1).join(', ')} and ${list.at(-1)} start on the same picture; the test tells openings apart by what stops the thumb.`, `Give the versions at least ${Math.min(PLAN.frames, versions.length)} different first pictures: a face, the result, a typed question, a card.`);
    }
  }

  // The close: what to do, and where.
  const last = plan.beats.at(-1);
  if (last) {
    const told = [last.say, last.show, last.visual?.title, last.visual?.line].filter(Boolean).join(' ');
    const where = WHERE.test(told) || Boolean(last.visual?.url);
    if (!DO.test(told) || !where) add('close', 'warn', last.id, `The close does not say ${!DO.test(told) ? 'what to do' : 'where to go'}.`, 'End on one thing to do and where: “Start free at upload-post.com”.');
  }

  return findings.sort((one, other) => (one.level === other.level ? 0 : one.level === 'fail' ? -1 : 1));
}

/**
 * What one version may cost next to the others (notes I10 4): a version over `ratio` times the cheapest one's price
 * (and `step` dollars or more above it), or over `most` dollars, is named with what makes it dear.
 */
export const PRICE = { ratio: 2, most: 1, step: 0.25 };

/**
 * Whether the plan's notes say what a dear version costs and why (notes I11 4): a note with a price in dollars that
 * names what makes it dear (the person's clips or window, the version, its price). Then a version over PRICE.most is a
 * warning for the owner; without it, a problem the planner must fix.
 */
export const pricedInNotes = (plan) =>
  (Array.isArray(plan?.notes) ? plan.notes : []).some((note) => {
    // A price by the month or the year is the product's ("paid plans from $24/mo", review of I11), never the version's.
    const text = String(note).replace(/[$€£]\s?\d[\d.,]*\s*(?:\/\s*(?:mo|month|yr|year)\b|(?:a|per|each|every)\s+(?:month|year)\b|monthly\b|yearly\b|annually\b)/gi, '');
    return /[$€£]\s?\d/.test(text) && /\b(?:clips? of the person|person'?s clips?|presenter clips?|(?:round )?window|corner|(?:this|each|every|one|per|the) version|versions? costs?|to make)\b/i.test(text);
  });

/**
 * The versions of `plan` that cost far more than the others (pure, notes I10 4: the round window over every shot
 * tripled one version's price and nobody said so). `priced` is `{ [hookId]: { usd, due, items } }` (studio.mjs
 * versionPrices): what each version costs to make from nothing, the music aside (one track serves them all), and what
 * of it is still to pay. A version with nothing left to pay is not warned about: what was paid is not saved by changing
 * it. A version with the person in it is held against the cheapest other one with the person, so a version said over
 * the recording with nobody in it does not make the others look dear. Answers `price` warns, each naming its dearest pieces.
 */
export function priceFindings(plan, priced) {
  const findings = [];
  const versions = openings(plan).length ? openings(plan) : plan?.hooks ?? [];
  const rows = versions.map((hook) => ({ hook, usd: priced?.[hook.id]?.usd, due: priced?.[hook.id]?.due, items: priced?.[hook.id]?.items ?? [] })).filter((row) => finite(row.usd));
  const money = (usd) => `$${usd.toFixed(2)}`;
  const sum = (items) => items.reduce((total, item) => total + (item.usd ?? 0), 0);
  const faced = (row) => row.items.some((item) => item.kind === 'presenter');
  const last = plan?.beats?.at(-1)?.id;
  for (const row of rows) {
    if (finite(row.due) && row.due <= 0.005) continue;
    const peers = rows.filter((other) => other !== row && faced(other) === faced(row) && other.usd > 0).map((other) => other.usd);
    const cheapest = peers.length ? Math.min(...peers) : null;
    const gap = cheapest !== null && row.usd > PRICE.ratio * cheapest + 0.005 && row.usd - cheapest >= PRICE.step;
    const over = row.usd > PRICE.most + 0.005;
    if (!gap && !over) continue;
    const clips = row.items.filter((item) => item.kind === 'presenter');
    const windowed = clips.filter((item) => item.face === 'corner');
    const filmed = clips.filter((item) => item.face !== 'corner');
    // On camera in the middle of the ad: not the opening, not the close (the usual places of a face).
    const middle = filmed.filter((item) => item.line !== row.hook.id && item.line !== last);
    const parts = [
      windowed.length ? { usd: sum(windowed), text: `${windowed.length} ${windowed.length === 1 ? 'clip' : 'clips'} of the person in the round window` } : null,
      filmed.length ? { usd: sum(filmed), text: `${filmed.length} ${filmed.length === 1 ? 'clip' : 'clips'} of the person on camera` } : null,
      ...['still', 'image', 'voice', 'ownvoice'].map((kind) => {
        const some = row.items.filter((item) => item.kind === kind);
        return some.length ? { usd: sum(some), text: `${some.length} ${(some.length === 1 ? PIECE_WORDS[kind]?.[0] : PIECE_WORDS[kind]?.[1]) ?? kind}` } : null;
      }),
    ].filter((part) => part && part.usd >= 0.005).sort((one, other) => other.usd - one.usd).slice(0, 2);
    const why = parts.length ? parts.map((part) => `${part.text} (${money(part.usd)})`).join(' and ') : 'its pieces';
    const index = plan.hooks.findIndex((hook) => hook.id === row.hook.id) + 1;
    const against = gap ? `more than ${PRICE.ratio} times the ${money(cheapest)} of the cheapest ${faced(row) ? 'version with the person' : 'version'}` : `over ${money(PRICE.most)}`;
    const paid = finite(row.due) && row.due < row.usd - 0.005 ? ` (${money(row.due)} of it still to pay)` : '';
    const fix = windowed.length
      ? 'Keep the round window to the one or two short shots where a face adds something (`"corner": true` on those shots, not on the presenter), or leave it out.'
      : middle.length
        ? 'Let the voice say the lines in the middle of the ad over the recording, and keep the person on camera to the opening and the close.'
        : 'Keep the lines said on camera short: the person’s clips are paid by the second. Or say in notes why it is worth it.';
    // Over PRICE.most it is the planner's to fix or to justify in notes with the price (notes I11 4: $1.13 for one
    // version passed as a warning); far dearer than the others alone stays a warning.
    // The owner's own window (`chosen.corner`) is their choice to pay for: the planner is not told to undo it.
    const told = pricedInNotes(plan) || (plan.presenter?.corner === true && plan.chosen?.corner === true);
    const level = over && !told ? 'fail' : 'warn';
    findings.push({ id: 'price', level, shot: row.hook.id, what: `Version ${index} costs about ${money(row.usd)} to make from nothing, the music aside${paid}, ${against}: ${why}.`, fix: level === 'fail' ? `${fix} Or, if it is worth it, say in notes what this version costs and why.` : fix });
  }
  return findings;
}

/** What the cut draws as text, read back from its ASS script: `[{ style, text, x, y, em, weight, track, start, end }]`. */
export function drawnTexts(ass) {
  const time = (text) => {
    const [h, m, s] = String(text).split(':').map(Number);
    return h * 3600 + m * 60 + s;
  };
  return String(ass ?? '')
    .split('\n')
    .filter((line) => line.startsWith('Dialogue:') && !line.includes('\\p1'))
    .map((line) => {
      const fields = line.slice('Dialogue:'.length).split(',');
      const body = fields.slice(9).join(',');
      const tags = (body.match(/\{[^}]*\}/g) ?? []).join('');
      // What a line in another alphabet starts with takes no room (finish.mjs theirLine).
      const text = body.replace(/\{[^}]*\}/g, '').replace(/^\u200f?\u00a0/, '');
      const number = (tag) => Number(new RegExp(`\\\\${tag}(-?[\\d.]+)`).exec(tags)?.[1]);
      const move = /\\move\(([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+)/.exec(tags);
      const pos = /\\pos\(([-\d.]+),([-\d.]+)\)/.exec(tags);
      const [x, y] = move ? [Number(move[3]), Number(move[4])] : pos ? [Number(pos[1]), Number(pos[2])] : [NaN, NaN];
      const fs = number('fs');
      return {
        style: fields[3]?.trim(),
        text,
        x,
        y,
        em: finite(fs) ? fs * LOOK.fs : NaN,
        weight: /SemiBold/.test(tags) ? 'medium' : 'heavy',
        track: finite(number('fsp')) ? number('fsp') : 0,
        start: time(fields[1]),
        end: time(fields[2]),
      };
    })
    .filter((item) => item.text.trim() && finite(item.x) && finite(item.y) && finite(item.em));
}

/** The box a line of text drawn at `\an7\pos(x, y)` takes on the canvas: from its capitals' top to its baseline (descenders below when it has them). */
export function textBox(item) {
  const descends = /[gjpqy,;]/.test(item.text);
  const top = item.y + TYPE.capTop * item.em;
  const bottom = item.y + (descends ? TYPE.descent : TYPE.base) * item.em;
  return { x: item.x, y: top, w: textWidth(item.text, item.em, { weight: item.weight, track: item.track }), h: bottom - top };
}

/**
 * The look of LOOK 9, checked on what one version draws (pure): every line of text inside the safe area, words that
 * are said 60 px or more and every other text 30 or more, text on screen from the first frame, the person's window never
 * over the lit lines of a recording, and no face on a proof. `timeline` is the version's (buildTimeline, or a preview):
 * with the frames the cut sets on its segments, the window and the lit lines are checked too. Answers the findings of
 * checkPlan's shape, one per rule and shot.
 */
export function checkLayout(plan, timeline, { ass = null } = {}) {
  const findings = [];
  if (!timeline?.segments?.length) return findings;
  const script = ass ?? buildAss(timeline);
  const segments = timeline.segments;
  const shotAtTime = (at) => segments.find((segment) => at >= segment.start - 1e-6 && at < segment.start + segment.seconds - 1e-6) ?? segments.at(-1);
  const label = (segment) => (segment.hook ? 'the opening' : `shot ${(plan?.beats ?? []).findIndex((beat) => beat.id === segment.id) + 1}`);
  const once = new Set();
  const add = (id, level, segment, what, fix) => {
    const key = `${id}|${segment?.id ?? ''}`;
    if (once.has(key)) return;
    once.add(key);
    findings.push({ id, level, shot: segment?.id ?? null, at: round(segment?.start ?? 0, 1), what, fix });
  };
  const texts = drawnTexts(script);
  for (const item of texts) {
    const box = textBox(item);
    const segment = shotAtTime(item.start);
    if (!inSafe(box)) {
      add('outside-safe', 'fail', segment, `In ${label(segment)}, “${item.text.trim()}” reaches past the part of the screen TikTok leaves clear (x ${Math.round(box.x)} to ${Math.round(box.x + box.w)}, y ${Math.round(box.y)} to ${Math.round(box.y + box.h)}).`, `Keep text inside x ${SAFE.left} to ${SAFE.right}, y ${SAFE.top} to ${SAFE.bottom}.`);
    }
    const least = item.style === 'Caption' ? 60 : 30;
    if (item.em < least - 0.5) add('small-text', 'warn', segment, `In ${label(segment)}, “${item.text.trim()}” is ${Math.round(item.em)} px; ${item.style === 'Caption' ? 'words that are said' : 'text'} under ${least} px is hard to read on a phone.`, `Set it at ${least} px or more, with fewer words.`);
  }
  // Words the plan gives that the screen cannot hold whole: a line cut short with an ellipsis, a word too long for a
  // line broken in two (the tail of a word of the plan drawn on its own, not at a hyphen, a dot or a slash).
  const planned = [...(plan?.hooks ?? []), ...(plan?.beats ?? [])].flatMap((item) => linesOf(item)).filter((line) => !line.said);
  const bare = (word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  // Each long word of the plan, lower case, with how the plan writes it.
  const planWords = new Map(planned.flatMap((line) => String(line.text).split(/\s+/)).map(bare).filter((word) => word.length >= 6).map((word) => [word.toLowerCase(), word]));
  const drawn = new Set(texts.flatMap((item) => item.text.toLowerCase().split(/\s+/).map(bare)));
  for (const item of texts) {
    if (item.style === 'Notice') continue;
    const segment = shotAtTime(item.start);
    const shown = item.text.trim();
    if (shown.endsWith('…')) {
      // A line drawn word by word ends on its last word: the line is named whole, as the plan has it.
      const whole = planned.map((line) => String(line.text).trim()).find((line) => line.endsWith(shown)) ?? shown;
      add('cut-text', 'warn', segment, `In ${label(segment)}, “${whole}” is cut short: the rest of the line does not fit on screen.`, 'Shorten the line so it shows whole.');
    }
    if (item.style === 'Caption' && !planned.some((line) => String(line.text).includes(shown))) continue;
    for (const token of shown.toLowerCase().split(/\s+/).map(bare).filter((word) => word.length >= 3)) {
      // Both halves are drawn, each as a word of its own: a word typed letter by letter only ever shows its start.
      const whole = [...planWords.keys()].find((word) => {
        const head = word.slice(0, word.length - token.length);
        return word !== token && word.endsWith(token) && head.length >= 3 && !/[-./_]$/.test(head) && drawn.has(head);
      });
      if (whole) add('broken-word', 'warn', segment, `In ${label(segment)}, “${planWords.get(whole)}” is too long for a line and is broken in two.`, 'Use shorter words, or put a space or a hyphen where it may break.');
    }
  }

  const first = segments[0];
  // A scene writes its own words: its first frame is held to this by its own check (scenes.mjs lookAtScene).
  if (first && first.drawn !== 'scene' && !texts.some((item) => item.start <= 0.05 && item.style !== 'Notice')) add('empty-start', 'warn', first, 'The first frame has no words on it; frame 0 carries the promise.', 'Put the opening’s line on screen from the first frame.');

  for (const segment of segments) {
    if ((segment.kind === 'proof' || segment.visual?.kind === 'proof') && segment.face) add('face-on-proof', 'fail', segment, `In ${label(segment)} the person is on the proof; a face on a review reads as the reviewer.`, 'Show the proof alone.');
    const corner = segment.frame?.corner;
    const lit = segment.frame?.recording?.lit;
    if (corner && lit && finite(lit.x) && finite(lit.w)) {
      const { ring } = LOOK.corner;
      const size = (corner.size ?? LOOK.corner.size) + 2 * ring;
      const over = corner.x - ring < lit.x + lit.w && corner.x - ring + size > lit.x && corner.y - ring < lit.y + lit.h && corner.y - ring + size > lit.y;
      if (over) add('window-over-lit', 'fail', segment, `In ${label(segment)} the person's window covers the lines the shot lights up.`, 'Move the window to the other side, or frame the recording so what is lit sits above it.');
    }
    // The window, ring included, stays inside the safe area like every word (notes I11 4: 96 px past x 960).
    if (corner && finite(corner.x) && finite(corner.y)) {
      const { ring } = LOOK.corner;
      const size = (corner.size ?? LOOK.corner.size) + 2 * ring;
      if (!inSafe({ x: corner.x - ring, y: corner.y - ring, w: size, h: size })) add('window-outside', 'fail', segment, `In ${label(segment)} the person's window reaches outside the clear area (x ${SAFE.left} to ${SAFE.right}, y ${SAFE.top} to ${SAFE.bottom}), under the app's buttons.`, 'Keep the window where the cut places it.');
    }
  }
  return findings.sort((one, other) => (one.level === other.level ? 0 : one.level === 'fail' ? -1 : 1) || one.at - other.at);
}

// ---------------------------------------------------------------------------

/** A rectangle given as `{ x, y, w, h }` (or `width`, `height`), or null when it has no size. */
function rectOf(value) {
  if (!value || typeof value !== 'object') return null;
  const w = Number(value.w ?? value.width);
  const h = Number(value.h ?? value.height);
  if (!(Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0)) return null;
  const x = Number(value.x ?? 0);
  const y = Number(value.y ?? 0);
  return { x: Number.isFinite(x) ? x : 0, y: Number.isFinite(y) ? y : 0, w, h };
}

/**
 * A window as a caller gives it, in px of the canvas, or null when none is given. One the canvas holds too little of
 * to read a letter in (given in fractions, as views are, with no size, or off the canvas) is a mistake of the caller
 * and throws: read as it is, it would leave the recording unread without a word.
 */
function windowOf(value, what) {
  if (value === null || value === undefined) return null;
  const box = rectOf(value);
  const seen = box && clip(box, { x: 0, y: 0, w: CANVAS.width, h: CANVAS.height });
  if (!seen || seen.w < CHECK.letters || seen.h < CHECK.letters) {
    throw new Error(`${what} is ${JSON.stringify(value)}: give it as { x, y, w, h } in px of the ${CANVAS.width}x${CANVAS.height} canvas, over the picture.`);
  }
  return box;
}

/** A rectangle in whole px, cut to `frame`; null when nothing of it is left. */
function clip(box, frame) {
  const x0 = Math.max(frame.x, Math.round(box.x));
  const y0 = Math.max(frame.y, Math.round(box.y));
  const x1 = Math.min(frame.x + frame.w, Math.round(box.x + box.w));
  const y1 = Math.min(frame.y + frame.h, Math.round(box.y + box.h));
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

/** `{ width, height }` scaled so the long side is `side`, whole pixels, never under 1. */
function fitSide({ width, height }, side) {
  const factor = side / Math.max(width, height);
  return { width: Math.max(1, Math.round(width * factor)), height: Math.max(1, Math.round(height * factor)) };
}
