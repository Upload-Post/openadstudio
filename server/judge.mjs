// The second opinion: the finished videos, looked at by the brain as a stranger would see them. It cannot
// watch a video or hear a voice, so each version is laid out for it as pictures (a frame per second, and
// close frames of the person while they talk) with what is said and when, what the checks measured and, when a
// model that can listen watched it, what it heard. What it writes back is advice (pairs, an order, the weakest
// second, scores only where something backs them), not a verdict: only the numbers from TikTok decide the winner.
// A plan of filmed scenes is laid out and scored in its own way (layOutFilm, FILM_SCORES); the rest is the same.

import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { ROOT, currentWorkspace, readJson, writeJson } from './config.mjs';
import { CANVAS, LEAD_SECONDS, faceOf, openingVisual } from './creative.mjs';
import { LETTERS } from './cut.mjs';
import { firstOf } from './files.mjs';
import { FINISH, finishFilm } from './finish.mjs';
import { discard, removeAll } from './held.mjs';
import { ffmpeg, mp4Facts, probe } from './media.mjs';
import { bestOfOurs } from './ours.mjs';
import { ACTED, calledOf, isActed, leftOut, takeKey } from './script.mjs';
import { hearWords, soundOf, takeRecord } from './shoot.mjs';
import { onCamera } from './stage.mjs';
import { creativeDir, madeVideos, readPlan } from './studio.mjs';
import { UserError, workspaceDir } from './workspace.mjs';

const outDir = (ws) => join(creativeDir(ws), 'out');
const watchFile = (ws, hook) => join(creativeDir(ws), 'watch', `${hook}.json`);

/** What each version is scored on, from 1 to 10, with the name the page gives it. */
export const JUDGE_SCORES = [
  ['stops_the_scroll', 'Stops the scroll'],
  ['promise_by_second_8', 'Promise by second 8'],
  ['result_shown', 'Result on screen'],
  ['proof', 'Proof'],
  ['call_to_action', 'Asks for the click'],
  ['presenter', 'Presenter'],
  ['lip_sync', 'Lips'],
  ['legibility', 'Readable'],
  // Only from a brain that heard the video itself (`sound` in the index).
  ['sound', 'Sound'],
  ['overall', 'Overall'],
];

/**
 * What a filmed scene is scored on: it has no presenter, no recording and no proof card, but people who act. `overall`
 * is the average of the other four, worked out here and never asked for: the judge's own gave the
 * same mark to an ad that sold and to three that hardly did, so it told nothing apart, and the four did put the best one first.
 */
export const FILM_SCORES = [
  ['stop', 'Stops the scroll'],
  ['acting', 'Looks and sounds real'],
  ['clear', 'Clear what it is'],
  ['ending', 'The ending'],
  ['overall', 'Overall'],
];

/** The scores of a kind of ad: `films` for one of filmed scenes. */
const scoresOf = (films) => (films ? FILM_SCORES : JUDGE_SCORES);

const FONT = 'Montserrat-SemiBold.ttf';
/** The part of the frame that holds a face talking to the camera, mouth included: the person is below the words band (LOOK.face). */
const FACE = { crop: 'crop=820:980:130:700', width: 328, height: 392, perSecond: 4, across: 6, most: 24 };
const SHEET = { width: 300, height: 534, across: 7 };
/**
 * A filmed scene close up: the picture above its captions and cards, as wide as it is, since the people may be anywhere
 * in it and their mouths are always kept up there (stage.mjs CAPTION_LINE). `seconds` of it to each image.
 */
const CLOSE = { tall: Math.floor(Math.min(FINISH.caption.opening.top, FINISH.cards.y) / 2) * 2, width: 380, perSecond: 4, across: 5, seconds: 5 };
/** The whole picture once a line, larger than in the seconds: the hands and the clothes under the words, and the same people from one cut to the next. */
const WHOLE = { width: 470, height: 836, across: 4, most: 8 };

const judgeDir = (ws) => join(creativeDir(ws), 'judge');
const judgeFile = (ws) => join(creativeDir(ws), 'judge.json');
const round = (value, digits = 1) => Math.round(value * 10 ** digits) / 10 ** digits;

/**
 * Lays the current videos out as pictures in `creative/judge/` and writes `index.json` beside them: what the
 * brain reads, and all it reads. Made again on every run, so it never judges a video that is gone.
 */
/** What a brain that can listen is given of each video: everything the viewer hears, small enough to take in whole. */
const SOUND = ['-vn', '-ac', '1', '-ar', '24000', '-b:a', '64k'];

/** `sound`: for a brain that takes audio in (Codex with a model that listens), each version's sound beside its pictures. */
export async function prepareJudging(ws = currentWorkspace(), { signal = null, sound = false } = {}) {
  const plan = readPlan(ws)?.plan;
  const out = leftOut(plan);
  const videos = madeVideos(ws).filter((video) => video.current && !out.has(video.hook));
  if (!plan || !videos.length) throw new Error('There are no videos of this plan to judge.');
  const dir = judgeDir(ws);
  removeAll(dir);
  mkdirSync(join(dir, 'fonts'), { recursive: true, mode: 0o700 });
  copyFileSync(join(ROOT, 'assets', 'fonts', FONT), join(dir, 'fonts', FONT));
  const run = (args) => ffmpeg(args, { signal, cwd: dir, timeoutMs: 5 * 60_000 });
  const films = isActed(plan);
  const ran = films ? bestOfOurs(ws) : null;
  const label = (text, size) => `drawtext=fontfile=fonts/${FONT}:text='${text}':x=8:y=8:fontsize=${size}:fontcolor=white:box=1:boxcolor=black@0.85:boxborderw=6`;

  const versions = [];
  for (const video of videos) {
    const hook = plan.hooks.find((item) => item.id === video.hook);
    if (!hook) continue;
    const source = join(creativeDir(ws), 'out', `${video.hook}.mp4`);
    if (films) {
      versions.push(await layOutFilm(plan, hook, video, ws, { source, sound, run, label, signal }));
      continue;
    }
    const bare = Boolean(hook.visual);
    const said = [];
    const talking = [];
    for (const shot of video.shots ?? []) {
      const line = shot.id === hook.id ? { id: hook.id, say: hook.say, visual: openingVisual(plan, hook) } : plan.beats.find((beat) => beat.id === shot.id);
      if (!line) continue;
      const face = faceOf(plan, line, { bare });
      const kind = line.visual?.kind ?? 'card';
      const shows = face === 'full' ? 'the person, talking to the camera' : kind === 'footage' ? `a recording of the product${face === 'corner' ? ', with the person in a round window' : ''}` : kind === 'proof' ? 'a review or a figure on a card' : kind === 'card' ? 'the closing card' : 'a photograph';
      // An opening that starts on the recording shows the person only after it.
      const lead = shot.id === hook.id && hook.lead_visual && face === 'full' ? Math.min(LEAD_SECONDS, shot.seconds / 2) : 0;
      said.push({ from: round(shot.start), to: round(shot.start + shot.seconds), says: line.say ?? null, shows: lead ? `a recording of the product for ${round(lead)} seconds, then the person, talking to the camera` : shows });
      if (face === 'full' && line.say && shot.seconds - lead > 1) talking.push({ from: shot.start + lead, seconds: shot.seconds - lead, says: line.say });
    }

    const frames = await everySecond(video, source, { run, label });
    const faces = [];
    for (const [index, part] of talking.entries()) {
      const image = `${video.hook}-face-${index + 1}.png`;
      const count = Math.min(FACE.most, Math.floor(part.seconds * FACE.perSecond));
      await run([
        '-ss', part.from.toFixed(3), '-t', part.seconds.toFixed(3), '-i', source,
        '-vf', `fps=${FACE.perSecond},${FACE.crop},scale=${FACE.width}:${FACE.height},${label('+%{eif\\:t*100\\:d}', 20)},tile=${FACE.across}x${Math.ceil(count / FACE.across)}`,
        '-frames:v', '1', image,
      ]);
      faces.push({ image: `creative/judge/${image}`, from: round(part.from), says: part.says });
    }
    const heard = sound ? await soundBeside(video, source, { run }) : null;
    versions.push({ hook: video.hook, version_hash: video.version_hash, seconds: video.seconds, headline: hook.show ?? null, frames: `creative/judge/${frames}`, ...(heard ? { sound: `creative/judge/${heard}` } : {}), talking: faces, said, ...measured(video, ws) });
  }
  // The owner's ad that works best, looked at beside the new ones as one more: what a score is worth is only told by what
  // an ad with known numbers gets. The judge is not told which one it is, only that nothing is changed in it.
  if (ran && HOOK.test(ran.id) && !versions.some((version) => version.hook === ran.id)) {
    try {
      versions.push(await layOutRan(ran, plan.language, { sound, run, label, signal, dir }));
      versions.sort((one, other) => one.hook.localeCompare(other.hook));
    } catch (error) {
      // It is only there to compare with: without it the new ones are judged alone.
      if (signal?.aborted) throw error;
    }
  }
  discard(join(dir, 'fonts'));
  const given = { checks: versions.filter((version) => version.check).map((version) => version.hook), watch: versions.filter((version) => version.heard).map((version) => version.hook), ...(sound ? { sound: versions.map((version) => version.hook) } : {}) };
  writeJson(join(dir, 'index.json'), { ...(films ? { kind: ACTED } : {}), canvas: `${CANVAS.width} by ${CANVAS.height}`, language: plan.language, given, versions });
  return versions.filter((version) => version.changes !== false).length;
}

/**
 * The same for an agent on another computer, which takes the pictures out of the videos itself: `{ index, looks }`, all of it
 * worked out here with no program. `looks`: for each video, the lines that make its pictures there. The owner's ad that
 * works best goes with them, and nothing says which one it is.
 */
export async function indexToJudge(ws = currentWorkspace(), { sound = false } = {}) {
  const plan = readPlan(ws)?.plan;
  const out = leftOut(plan);
  const videos = madeVideos(ws).filter((video) => video.current && !out.has(video.hook) && plan.hooks.some((hook) => hook.id === video.hook));
  if (!plan || !videos.length) throw new UserError('There is no finished video of the scenes as they are now, so there is nothing to give an opinion on.');
  const versions = [];
  for (const video of videos) versions.push(await layOutFilm(plan, plan.hooks.find((hook) => hook.id === video.hook), video, ws, {}));
  const ran = bestOfOurs(ws);
  const facts = ran && !versions.some((version) => version.hook === ran.id) && HOOK.test(ran.id) ? mp4Facts((await firstOf(ran.file)) ?? Buffer.alloc(0)) : null;
  if (facts?.seconds) versions.push({ hook: ran.id, version_hash: `${RAN}${ran.id}`, changes: false, seconds: round(facts.seconds), name: ran.name, video: relative(workspaceDir(ws), ran.file).split(sep).join('/') });
  versions.sort((one, other) => one.hook.localeCompare(other.hook));
  const given = { checks: versions.filter((version) => version.check).map((version) => version.hook), watch: versions.filter((version) => version.heard).map((version) => version.hook), ...(sound ? { sound: versions.map((version) => version.hook) } : {}) };
  const shots = (hook) => (videos.find((video) => video.hook === hook)?.shots ?? []).filter((shot) => shot.kind === 'scene');
  return {
    index: { kind: ACTED, canvas: `${CANVAS.width} by ${CANVAS.height}`, language: plan.language, given, versions },
    looks: versions.map(({ hook, video }) => lookLines(hook, video, { middles: middlesOf(shots(hook)), sound })),
  };
}

/** The lines that take a video apart, for a terminal: one frame a second, the people close up, the middle of each line and, for whoever can listen, its sound. */
function lookLines(id, video, { middles, sound }) {
  const clock = `drawtext=fontfile=${LETTERS.path}:text='%{pts\\:hms}':x=8:y=8:fontsize=20:fontcolor=white:box=1:boxcolor=black@0.85:boxborderw=6`;
  const line = (name, filters, more = '') => `ffmpeg -v error -y -i ${video} -vf "${filters}"${more} -q:v 3 look/${id}-${name}-%d.jpg`;
  const fit = `scale=${CANVAS.width}:${CANVAS.height}:force_original_aspect_ratio=increase,crop=${CANVAS.width}:${CANVAS.height}`;
  const wide = Math.min(WHOLE.across, middles.length);
  return [
    line('seconds', `fps=1:round=up,scale=${SHEET.width}:${SHEET.height},${clock},tile=6x3`),
    line('close', `fps=${CLOSE.perSecond}:round=up,${fit},crop=${CANVAS.width}:${CLOSE.tall}:0:0,scale=${CLOSE.width}:-2,${clock},tile=${CLOSE.across}x4`),
    ...(wide ? [line('lines', `select='${middles.map((frame) => `eq(n,${frame})`).join('+')}',scale=${WHOLE.width}:${WHOLE.height},${clock},tile=${wide}x${Math.ceil(middles.length / wide)}`, ' -frames:v 1')] : []),
    ...(sound ? [`ffmpeg -v error -y -i ${video} ${SOUND.join(' ')} look/${id}-sound.mp3`] : []),
  ].join('\n');
}

/** The mark of an ad that ran, in place of a video's fingerprint: it is never one of the plan's. */
const RAN = 'ran:';

/** A sentence of what was heard ends at its mark or at a silence this long. */
const BREATH = 0.45;

/** What is said in a video whose script is not here, from the words the free listener heard: `[{ from, to, says }]`, or null when nothing here can hear. */
export function heardLines(words) {
  if (!words?.length) return null;
  const lines = [];
  for (const word of words) {
    const last = lines.at(-1);
    if (last && word.from - last.to < BREATH && !/[.!?]["”']?$/.test(last.says)) Object.assign(last, { to: word.to, says: `${last.says} ${word.text}` });
    else lines.push({ from: word.from, to: word.to, says: word.text });
  }
  return lines.map((line) => ({ from: round(line.from, 2), to: round(line.to, 2), says: line.says }));
}

/**
 * An ad of the owner's own that ran, laid out like the filmed scenes it is compared with: its seconds, the people close
 * up, its sound and what is said. OpenAdStudio may not have made it, so there is no script to give, and its size may be another.
 */
async function layOutRan({ id, name, file }, language, { sound, run, label, signal, dir }) {
  const { seconds } = await probe(file);
  const video = { hook: id, seconds };
  const frames = await everySecond(video, file, { run, label, exact: true });
  const close = await closeUp(video, file, seconds, { run, label, fit: `scale=${CANVAS.width}:${CANVAS.height}:force_original_aspect_ratio=increase,crop=${CANVAS.width}:${CANVAS.height},` });
  const heard = sound ? await soundBeside(video, file, { run }) : null;
  const said = heardLines(await hearWords(file, { language, work: dir, signal }));
  return { hook: id, version_hash: `${RAN}${id}`, changes: false, seconds: round(seconds), name, frames: `creative/judge/${frames}`, close, ...(heard ? { sound: `creative/judge/${heard}` } : {}), ...(said ? { said } : {}) };
}

/** One frame for every second of a video in one picture, each with its second. `exact`: the frame that second starts on, not one inside it. */
async function everySecond(video, source, { run, label, exact = false }) {
  const frames = `${video.hook}-seconds.png`;
  const rows = Math.ceil(Math.ceil(video.seconds) / SHEET.across);
  await run(['-i', source, '-vf', `fps=1${exact ? ':round=up' : ''},scale=${SHEET.width}:${SHEET.height},${label('%{eif\\:t\\:d}s', 22)},tile=${SHEET.across}x${rows}`, '-frames:v', '1', frames]);
  return frames;
}

/** What the viewer hears of a video, beside its pictures. */
async function soundBeside(video, source, { run }) {
  const file = `${video.hook}-sound.mp3`;
  await run(['-i', source, ...SOUND, file]);
  return file;
}

/** The second of the video itself, to its hundredth: "7.25", as `said` counts them. `from`: where what is read starts. */
const clockFrom = (label, from) => label(`%{eif\\:t+${from}\\:d}.%{eif\\:(t-trunc(t))*100\\:d\\:2}`, 20);

/** The people of a scene close up from its first frame to `end`, a few seconds to each picture. `fit`: a filter first, for a video of another size. */
async function closeUp(video, source, end, { run, label, fit = '' }) {
  const close = [];
  const tall = Math.round((CLOSE.width * CLOSE.tall) / CANVAS.width / 2) * 2;
  for (let from = 0; end - from > 1 / CLOSE.perSecond; from += CLOSE.seconds) {
    const seconds = Math.min(CLOSE.seconds, end - from);
    const count = Math.ceil(seconds * CLOSE.perSecond);
    const across = Math.min(CLOSE.across, count);
    const image = `${video.hook}-close-${close.length + 1}.png`;
    await run([
      '-ss', String(from), '-t', seconds.toFixed(3), '-i', source,
      '-vf', `fps=${CLOSE.perSecond}:round=up,${fit}crop=${CANVAS.width}:${CLOSE.tall}:0:0,scale=${CLOSE.width}:${tall},${clockFrom(label, from)},tile=${across}x${Math.ceil(count / across)}`,
      '-frames:v', '1', image,
    ]);
    close.push({ image: `creative/judge/${image}`, from, to: round(from + seconds) });
  }
  return close;
}

/**
 * A filmed scene laid out for a brain that cannot play it: its seconds, a larger picture of each line, the people close
 * up from the first frame to the last, every line with who says it and when, the cards, the closing card, and what the
 * free listener made of each line. All its times are the finished video's. A viewer sees none of the script, so nothing
 * else of it is given.
 */
async function layOutFilm(plan, hook, video, ws, { source, sound = false, run = null, label, signal }) {
  const film = run ? await finishedAs(plan, hook, video, ws, { signal }) : null;
  const shots = (video.shots ?? []).filter((shot) => shot.kind === 'scene');
  const closing = (video.shots ?? []).find((shot) => shot.kind === 'closing') ?? null;
  const said = shots.map((shot, index) => {
    // By its own name: one that whoever cut the film left out does not move the ones after it.
    const line = hook.lines[Number(shot.id?.slice(1)) - 1] ?? hook.lines[index];
    const one = film?.lines[index];
    // `on_camera` false: a friend who films, or a line heard over the face of whoever listens.
    const seen = Boolean(line) && !hook.people.find((person) => person.id === line.who)?.unseen && onCamera(hook.stage, line);
    return {
      from: round(one?.from ?? shot.start, 2),
      to: round(one?.to ?? shot.start + shot.seconds, 2),
      who: calledOf(hook, shot.who),
      on_camera: seen,
      says: shot.say,
      ...(one?.heard ? { sounds_like: one.heard } : {}),
    };
  });

  const pictures = run ? await picturesOf(video, source, { shots, end: closing?.start ?? video.seconds, sound, run, label }) : { video: videoPath(video) };

  const { title, tag, items } = film?.cards ?? hook.cards ?? {};
  return {
    hook: video.hook,
    version_hash: video.version_hash,
    seconds: video.seconds,
    name: hook.name ?? null,
    ...pictures,
    said,
    // Without the take there is no telling when each card comes in: the frames show it.
    ...(items ? { cards: { ...(film?.cards ? { from: round(film.cards.from), to: round(film.cards.to) } : {}), title: title ?? null, ...(tag ? { tag } : {}), items: items.map((item) => ({ ...(film?.cards ? { at: round(item.from) } : {}), title: item.title, line: item.line ?? null })) } } : {}),
    ...(closing && hook.end ? { closing: { from: round(closing.start), to: round(closing.start + closing.seconds), title: hook.end.title ?? null, second: hook.end.second ?? null, button: hook.end.button ?? null, url: hook.end.url ?? null } } : {}),
    ...measured(video, ws),
  };
}

const videoPath = ({ hook }) => `creative/out/${hook}.mp4`;

/** The frames that show each line best, from the middle of it: at most `WHOLE.most`, from the first to the last. */
const middlesOf = (shots) => {
  const middles = shots.map((shot) => Math.floor((shot.start + shot.seconds / 2) * CANVAS.fps));
  return middles.length > WHOLE.most ? Array.from({ length: WHOLE.most }, (_, index) => middles[Math.round((index * (middles.length - 1)) / (WHOLE.most - 1))]) : middles;
};

/** The pictures of a filmed scene, and its sound: its seconds, a larger one of each line, and the people close up until `end`. */
async function picturesOf(video, source, { shots, end, sound, run, label }) {
  const frames = await everySecond(video, source, { run, label, exact: true });
  const at = middlesOf(shots);
  const lines = `${video.hook}-lines.png`;
  const wide = Math.min(WHOLE.across, at.length);
  await run(['-i', source, '-vf', `select='${at.map((frame) => `eq(n,${frame})`).join('+')}',scale=${WHOLE.width}:${WHOLE.height},${clockFrom(label, 0)},tile=${wide}x${Math.ceil(at.length / wide)}`, '-frames:v', '1', lines]);
  const close = await closeUp(video, source, end, { run, label });
  const heard = sound ? await soundBeside(video, source, { run }) : null;
  return { frames: `creative/judge/${frames}`, lines: `creative/judge/${lines}`, close, ...(heard ? { sound: `creative/judge/${heard}` } : {}) };
}

/**
 * The finish of a film worked out again from its take, for what the record beside the video does not keep: when each
 * voice stops, when each card comes in and what was heard. Null when the take is not on disk, or when it does not come
 * out as the video was cut.
 */
async function finishedAs(plan, hook, video, ws, { signal }) {
  const take = join(creativeDir(ws), 'assets', `take-${takeKey(plan, hook)}.mp4`);
  if (!existsSync(take)) return null;
  try {
    const { seconds, levels } = await soundOf(take, { signal });
    const film = finishFilm(plan, hook, { take: { seconds, heard: takeRecord(take)?.heard ?? null, levels } });
    return JSON.stringify(film.shots) === JSON.stringify(video.shots) ? film : null;
  } catch (error) {
    if (signal?.aborted) throw error;
    return null;
  }
}

/**
 * What the checks measured and the watcher heard of a video (notes I4a 2), for the judge to read beside the pictures:
 * only of this very cut (sealed with its fingerprint), and only what a viewer could notice. Nothing when neither ran.
 */
function measured(video, ws) {
  const out = {};
  const check = readJson(join(outDir(ws), `${video.hook}.check.json`));
  if (check?.version_hash && check.version_hash === video.version_hash) {
    const shots = (check.measures?.shots ?? []).filter((shot) => Number.isFinite(shot.letters)).map((shot) => ({ shot: shot.id, from: round(shot.start), to: round(shot.end), letters_px: shot.letters }));
    out.check = {
      findings: (check.findings ?? []).map(({ level, at, shot, what }) => ({ level, at, shot, what })),
      ...(check.measures
        ? {
            measures: {
              seconds: check.measures.seconds,
              loudness_lufs: check.measures.loudness ?? null,
              peak_db: check.measures.peak ?? null,
              still_share: check.measures.still_share ?? null,
              still: (check.measures.still ?? []).map((part) => ({ from: part.from, to: part.to, shot: part.shot })),
              silence: check.measures.silence ?? [],
              letters: shots,
            },
          }
        : {}),
    };
  }
  const watch = readJson(watchFile(ws, video.hook));
  if (watch?.readable && watch.version_hash === video.version_hash) {
    // Only a filmed scene is asked what it offers (watch.mjs SCENE_QUESTIONS).
    const offered = (watch.answers ?? []).find((answer) => answer.id === 'what_is_offered')?.evidence;
    out.heard = { first: watch.heard?.first ?? null, last: watch.heard?.last ?? null, said_right: watch.said_right ?? null, ...(offered ? { offered } : {}), problems: (watch.problems ?? []).map(({ at, what }) => ({ at, what })) };
  }
  return out;
}

const text = (value, max) => (typeof value === 'string' && value.trim() ? value.trim().replace(/\s+/g, ' ').slice(0, max) : null);
const texts = (value, most, max) => (Array.isArray(value) ? value.map((item) => text(item, max)).filter(Boolean).slice(0, most) : []);
const HOOK = /^[a-z0-9-]{1,40}$/;
/** A number as the brain may write one, in digits or in quotes; NaN for anything else. */
const numberOf = (value) => (typeof value === 'number' || (typeof value === 'string' && value.trim()) ? Number(value) : NaN);
const hookOf = (value) => (typeof value === 'string' && HOOK.test(value.trim()) ? value.trim() : null);
const hooksOf = (value) => [...new Set((Array.isArray(value) ? value : []).map(hookOf).filter(Boolean))];

/**
 * What the brain wrote, coerced (notes I4a 2). Each version: scores from 1 to 10, only those it gave (a score is
 * written only where the pictures, the checks or the watcher back it, but `overall` always), the weakest second with what happens there,
 * its problems and the one fix. Then the versions ranked in pairs (`pairs`: which of two a stranger keeps watching,
 * and why) and in order (`ranking`, best first), what it read besides the pictures (`read`), and its notes for the
 * planner, kept whole: they are followed to the letter, so they are never cut short. Null when it says nothing.
 *
 * `films`: an opinion of filmed scenes, which has scores of its own and never asks for a recording: there is no
 * recording in them. checkJudge writes the kind down in the opinion itself.
 */
export function normalizeJudge(raw, { films = isActed(raw) } = {}) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.versions)) return null;
  const versions = raw.versions
    .map((item) => {
      const hook = hookOf(item?.hook);
      if (!hook) return null;
      const scores = {};
      for (const [key] of scoresOf(films)) {
        const value = Math.round(numberOf(item.scores?.[key]));
        if (Number.isFinite(value)) scores[key] = Math.min(10, Math.max(1, value));
      }
      if (films) {
        const parts = scoresOf(films).filter(([key]) => key !== 'overall').map(([key]) => scores[key]);
        if (parts.every(Number.isFinite)) scores.overall = round(parts.reduce((sum, value) => sum + value, 0) / parts.length);
      }
      const at = numberOf(item.weakest?.at);
      const weakest = Number.isFinite(at) && at >= 0 && text(item.weakest?.what, 600) ? { at: Math.round(at * 10) / 10, what: text(item.weakest.what, 600) } : null;
      const version = {
        hook,
        version_hash: text(item.version_hash, 40),
        scores,
        keeps_watching: item.keeps_watching === true,
        understands: text(item.understands, 600),
        gives_it_away: text(item.gives_it_away, 600),
        weakest,
        problems: texts(item.problems, 6, 600),
        fix: text(item.fix, 2000),
      };
      // `overall` is the bottom line every version gets (the page shows it and ranks by it); the other scores only where backed.
      return Number.isFinite(scores.overall) ? version : null;
    })
    .filter(Boolean);
  if (!versions.length) return null;
  const judged = new Set(versions.map((version) => version.hook));
  const pairs = (Array.isArray(raw.pairs) ? raw.pairs : [])
    .map((pair) => {
      const [a, b, keeps] = [hookOf(pair?.a), hookOf(pair?.b), hookOf(pair?.keeps)];
      if (!a || !b || a === b || !judged.has(a) || !judged.has(b) || (keeps !== a && keeps !== b)) return null;
      return { a, b, keeps, why: text(pair.why, 600) };
    })
    .filter(Boolean)
    .slice(0, 20);
  const ranking = hooksOf(raw.ranking).filter((hook) => judged.has(hook));
  const best = judged.has(hookOf(raw.best)) ? hookOf(raw.best) : (ranking[0] ?? null);
  const listened = hooksOf(raw.read?.sound).filter((hook) => judged.has(hook));
  // `sound` only from a brain that listened: an opinion from the pictures alone keeps the shape it always had.
  const read = { checks: hooksOf(raw.read?.checks).filter((hook) => judged.has(hook)), watch: hooksOf(raw.read?.watch).filter((hook) => judged.has(hook)), ...(listened.length ? { sound: listened } : {}) };
  // `to_record`: what no change of plan gives the ad, a recording to make (the page asks for it instead of one more round).
  // `must_fix`: what would waste the money, told apart from what would only make it better (`for_the_planner`). `ran`: the
  // owner's ad it was compared with, written down by checkJudge.
  const ran = films && hookOf(raw.ran?.hook) && judged.has(hookOf(raw.ran.hook)) ? { hook: hookOf(raw.ran.hook), name: text(raw.ran.name, 80) ?? hookOf(raw.ran.hook) } : null;
  return { generated_at: text(raw.generated_at, 40), versions, pairs, ranking, best, read, ...(films ? { ran, must_fix: texts(raw.must_fix, 3, 4000) } : {}), for_the_planner: texts(raw.for_the_planner, 5, 4000), to_record: films ? [] : texts(raw.to_record, 2, 600) };
}

/**
 * Checked after the brain writes: an opinion that says nothing fails the run. Each opinion is stamped with the
 * fingerprint of the video it was given, so it stops being shown the moment that video is made again; what it says it
 * read besides the pictures is held to what it was given (`given` in the index).
 */
export function checkJudge(ws = currentWorkspace()) {
  const raw = readJson(judgeFile(ws));
  const index = readJson(join(judgeDir(ws), 'index.json'));
  // What was judged says how it is read, not what the brain copied.
  const films = isActed(index);
  const judged = normalizeJudge(raw, { films });
  if (!judged) throw new Error('creative/judge.json is not a second opinion.');
  const given = new Map((index?.versions ?? []).map((version) => [version.hook, version.version_hash]));
  const had = { checks: new Set(index?.given?.checks ?? []), watch: new Set(index?.given?.watch ?? []), sound: new Set(index?.given?.sound ?? []) };
  const listened = (judged.read.sound ?? []).filter((hook) => had.sound.has(hook));
  const read = { checks: judged.read.checks.filter((hook) => had.checks.has(hook)), watch: judged.read.watch.filter((hook) => had.watch.has(hook)), ...(listened.length ? { sound: listened } : {}) };
  // A score for the sound stands only for a version it was given the sound of and says it listened to.
  const versions = raw.versions.map((version) => {
    const scores = version?.scores && typeof version.scores === 'object' && !listened.includes(version?.hook) ? Object.fromEntries(Object.entries(version.scores).filter(([key]) => key !== 'sound')) : version?.scores;
    return { ...version, ...(scores ? { scores } : {}), version_hash: given.get(version?.hook) ?? null };
  });
  const beside = films ? (index?.versions ?? []).find((version) => version.changes === false) : null;
  writeJson(judgeFile(ws), { ...raw, ...(films ? { kind: ACTED, to_record: [], ran: beside ? { hook: beside.hook, name: beside.name ?? null } : null } : {}), read, given: { checks: [...had.checks], watch: [...had.watch], ...(had.sound.size ? { sound: [...had.sound] } : {}) }, versions });
  return judged;
}

/** The best video of an opinion, its score, how well it shows the result and what it asked to be recorded: `{ hook, score, shown, to_record }`, or null. */
function lastOf(judged) {
  const versions = judged?.versions ?? [];
  const best = versions.find((version) => version.hook === judged.best) ?? [...versions].sort((one, other) => other.scores.overall - one.scores.overall)[0];
  return best ? { hook: best.hook, score: best.scores.overall, shown: best.scores.result_shown ?? null, to_record: judged.to_record ?? [] } : null;
}

/** When the opinion was written, from its file: a recording added after it is one it has not seen. */
function judgedAt(ws) {
  try {
    return Math.round(statSync(judgeFile(ws)).mtimeMs);
  } catch {
    return null;
  }
}

/** What the Create page shows: the opinions of the videos as they are now, and how many are of earlier ones. */
export function judgeState(ws = currentWorkspace()) {
  const raw = readJson(judgeFile(ws));
  const judged = normalizeJudge(raw);
  const plan = readPlan(ws)?.plan;
  const films = isActed(plan);
  const out = leftOut(plan);
  const current = new Map(
    madeVideos(ws)
      .filter((video) => video.current && !out.has(video.hook))
      .map((video) => [video.hook, video.version_hash])
  );
  // The best of the scenes still in the test: the score of one left out is not said of another, nor the one of the ad it was compared with.
  const isRan = (version) => Boolean(version.version_hash?.startsWith(RAN));
  const last = lastOf(judged && { ...judged, versions: judged.versions.filter((version) => !out.has(version.hook) && !isRan(version)) });
  const fresh = (judged?.versions ?? []).filter((version) => version.version_hash && current.get(version.hook) === version.version_hash);
  const now = new Set(fresh.map((version) => version.hook));
  const ran = fresh.length && judged.ran ? (judged.versions.find((version) => version.hook === judged.ran.hook) ?? null) : null;
  // Not what it asks of a scene left out since: each ask starts with its name ("dinner, free: ...", judge-films.md).
  const asked = (asks) => (fresh.length ? (asks ?? []).filter((ask) => !out.has(/^\W*([a-z0-9-]+)\W*,/i.exec(ask)?.[1].toLowerCase())) : []);
  return {
    scores: scoresOf(films).map(([key, name]) => ({ key, name })),
    generated_at: fresh.length ? judged.generated_at : null,
    versions: fresh,
    // A pair or a place in the order is shown only while both of its videos are the ones that were judged.
    pairs: (judged?.pairs ?? []).filter((pair) => now.has(pair.a) && now.has(pair.b)),
    ranking: (judged?.ranking ?? []).filter((hook) => now.has(hook)),
    best: now.has(judged?.best) ? judged.best : ran ? ((judged.ranking ?? []).find((hook) => now.has(hook)) ?? null) : null,
    // The owner's ad that works best, as the same judge scored it beside these without being told: what a score is worth.
    ...(films ? { ran: ran ? { ...judged.ran, scores: ran.scores, why: judged.pairs.filter((pair) => pair.a === ran.hook || pair.b === ran.hook).map(({ a, b, keeps, why }) => ({ hook: a === ran.hook ? b : a, ahead: keeps !== ran.hook, why })) } : null } : {}),
    read: { checks: (judged?.read.checks ?? []).filter((hook) => now.has(hook)), watch: (judged?.read.watch ?? []).filter((hook) => now.has(hook)) },
    // What would waste the money as it is, and what would only make it better.
    ...(films ? { must_fix: asked(judged?.must_fix) } : {}),
    for_the_planner: asked(judged?.for_the_planner),
    // What it asks to be recorded, and when it was written: a recording newer than that answers it (web/core.js needsRecording).
    to_record: fresh.length ? judged.to_record : [],
    at: judged ? judgedAt(ws) : null,
    // Where the last opinion left its best video, kept after the plan moved on: the page says what the next round
    // starts from. Null while that opinion is the one shown, or with none.
    // What it asked to be recorded is of no use to filmed scenes, whatever ad it was said of.
    last: fresh.length ? null : last && films ? { ...last, shown: null, to_record: [] } : last,
    // Videos made again since they were judged, and ones never judged.
    waiting: [...current.keys()].filter((hook) => !now.has(hook)).length,
  };
}

/**
 * The whole of the last second opinion, as the planner and the reviser are given it (notes I4a 2): every version's
 * problems, weakest second and fix, the pairs, the order and the notes, uncut. `current` keeps only the versions
 * whose video is still the one judged. Null when there is none.
 */
export function judgeNotes(ws = currentWorkspace(), { current = false } = {}) {
  const raw = readJson(judgeFile(ws));
  const judged = normalizeJudge(raw);
  if (!judged) return null;
  // The ad it was compared with is not one of theirs to change.
  if (!current) return judged.ran ? { ...judged, versions: judged.versions.filter((version) => version.hook !== judged.ran.hook) } : judged;
  const state = judgeState(ws);
  return state.versions.length ? { ...judged, versions: state.versions, pairs: state.pairs, ranking: state.ranking, best: state.best, read: state.read } : null;
}

export const judgePictures = (ws = currentWorkspace()) => (existsSync(judgeDir(ws)) ? readdirSync(judgeDir(ws)).filter((name) => name.endsWith('.png')) : []);
