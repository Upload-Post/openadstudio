import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, unwatchFile, watchFile, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';

import { ROOT, cloud, currentWorkspace, helping, home, readJson, writeJson } from './config.mjs';
import {
  CANVAS,
  textMoments,
  aiKind,
  aiNotice,
  closeLetters,
  LIPSYNC,
  LOCAL_VOICE,
  localLanguageProblem,
  MUSIC,
  MUSIC_STYLES,
  PACE,
  STAND_IN,
  MODELS,
  OWN_VOICE,
  PRESENTER_MODELS,
  FIELDS,
  fieldOf,
  LOOK,
  VOICES,
  VOICE_ABOUT,
  FINDER,
  LEAD_HOLD,
  cents4,
  ledgerAdd,
  markOnWords,
  glassFade,
  ledgerTotals,
  paidVersions,
  seededLedger,
  MAX_OPENINGS,
  bandRect,
  bandTop,
  cameraInputs,
  previewTimeline,
  shotWords,
  litBottom,
  markAfter,
  shotSpeed,
  snappedMark,
  videoShots,
  buildAss,
  buildTimeline,
  cameraNotes,
  cameraStays,
  driftView,
  figureIn,
  answerFigure,
  chosenFromBefore,
  windowAfter,
  windowEverywhere,
  answerOnCard,
  goesOnFrom,
  litFromStart,
  heldViews,
  markBox,
  onBand,
  recordedAt,
  shotCamera,
  speedText,
  withEvents,
  clipCost,
  facePoint,
  costLines,
  editPlan,
  estimateCost,
  evenWords,
  firstJobs,
  draftMark,
  draftStandIn,
  draftTakes,
  believableProof,
  openings,
  ownVoiceKey,
  paced,
  pieceKeys,
  placeBand,
  playback,
  shotSeconds,
  splitFrame,
  jobKey,
  keepPaid,
  layoutOf,
  lineSeconds,
  presenterInput,
  normalizePlan,
  presenterLines,
  presenterModel,
  resolveModel,
  resultShot,
  reviewPlan,
  sceneInputs,
  scenesOf,
  spokenLines,
  takeOf,
  versionKey,
  voiceInput,
  wordTimes,
  REF_KEY,
  alignedWords,
  localVoice,
  localVoiceInput,
  takeBounds,
  CASTING,
  STILL_MODELS,
  bareLook,
  castFace,
  castLook,
  pictureCost,
  sexOf,
  castJobs,
  faceKey,
} from './creative.mjs';
import { brandState } from './brand.mjs';
import { pickFace } from './cast.mjs';
import { findChrome } from './chrome.mjs';
import { checkFilm, checkFilms, checkLayout, checkPlan as lintPlan, checkVideo, findingsFrom, findingsOf, languageOf, measuresFrom, priceFindings, wordingRules } from './check.mjs';
import { download, runAttempts, submissionKey, withFal } from './fal.mjs';
import { CUT, cutBrief, faultsOf, linesOf, mostOf, packCut, readCut, shotsOfCut } from './cut.mjs';
import { copyKept, dropKept, firstOf, headOf, holdUpload, kept as onFile, needRoom, toTake } from './files.mjs';
import { MUSIC_CHOICE_VERSION, MUSIC_MODELS, bedStart, usualMusicModel, makeEffects, mixBounds, mixGraph, musicCostOf, musicModel, nextGain, readLevels, soundEvents, speechTimes, LEVEL } from './sound.mjs';
import { footageDir, indexFootage, listFootage } from './footage.mjs';
import { FINISH, colourOf, finishFilm, filmAss, misheard } from './finish.mjs';
import { copyOver, discard, moveFile, removeAll } from './held.mjs';
import { localVoiceStatus, makeReference, sayLocally } from './localvoice.mjs';
import { perspectiveFilter } from './camera.mjs';
import { clock, contactSheets, ffmpeg, knownTools, mp4Facts, pictureFacts, probe, videoTools } from './media.mjs';
import { columnsOf, figureBox, readLines, snapRect, snapToInk, textLines } from './screen.mjs';
import { ACTED, FILMING, FILMS, filmingCost, isActed, keepFilmed, networksIn, sketchKey, takeKey } from './script.mjs';
import { FILM_ROOM, bringTake, cutFilm, drawSketch, filmTakes, getListener, guideSound, listenerState, logoSize, readHeld, soundOf as soundOfFile, stageSheet, takeKept, takeRecord, takesDue, wordsOfTake } from './shoot.mjs';
import { STAGE } from './stage.mjs';
import { PROVIDED, SCENE, hyperframesFindings, inspectScene, knownSceneTools, lookAtScene, noticeBox, readSceneFolder, renderScene, roomCrop, sceneFinding, sceneHash, sceneWording, sceneSettings, sceneTextNodes, sceneTools, sceneVariables, stillFindings } from './scenes.mjs';
import { UserError, listBusinesses, normalizeBusiness, normalizePatterns, readAds, readCompetitors, readInputs, withQuotes, workspaceDir } from './workspace.mjs';

/**
 * Makes the videos of a plan: generates what is missing on fal, then cuts
 * each version together with ffmpeg. Everything generated is kept under a
 * name derived from its exact input, so making the plan again after a change
 * pays only for what changed, and a production that failed half way picks up
 * where it stopped.
 */

const DEFAULT_IMAGE_COST = 0.07;
const PRICES_MAX_AGE_MS = 30 * 60_000;
const DAY_MS = 24 * 3_600_000;

export const creativeDir = (ws = currentWorkspace()) => join(workspaceDir(ws), 'creative');
const assetsDir = (ws) => join(creativeDir(ws), 'assets');
const outDir = (ws) => join(creativeDir(ws), 'out');
const workDir = (ws) => join(creativeDir(ws), 'work');
const planFile = (ws) => join(creativeDir(ws), 'plan.json');
const productionFile = (ws) => join(creativeDir(ws), 'production.json');
/** The last casting of the presenter: which photographs there were, which was kept, by whom and why. */
const castFile = (ws) => join(creativeDir(ws), 'cast.json');
// What fal was paid, entry by entry, never reset (creative.mjs ledgerAdd).
const ledgerFile = (ws) => join(creativeDir(ws), 'ledger.json');
/**
 * What one make paid, as the ledger has it (notes I9 9: the run said null): its entries, by when the make started, or
 * `counted`, what the make added up itself, when that is more (a line the ledger could not write).
 */
export function paidIn(ws, make, counted = 0) {
  const usd = ledgerTotals(ledgerOf(ws)).makes[make];
  // The larger of the two: a payment fal took whose ledger line failed to write (a full disk) is still counted here
  // (review of I9), and one the count missed is on the ledger.
  return cents4(Math.max(Number.isFinite(usd) ? usd : 0, Number.isFinite(counted) ? counted : 0));
}

/** What the workspace paid fal in all, per version and per make (creative.mjs ledgerTotals). */
export const spending = (ws = currentWorkspace()) => ledgerTotals(ledgerOf(ws));
/** Every payment on it, with when it was made: `{ at, usd, kind, make, versions }`. */
export const paidEntries = (ws = currentWorkspace()) => ledgerOf(ws).entries ?? [];

/**
 * The ledger on file; with none yet, what was paid before it existed, so a total never starts at nothing: the makes'
 * own spend from their runs (only the default workspace makes them) and the looks kept (seededLedger).
 */
function ledgerOf(ws) {
  return readJson(ledgerFile(ws)) ?? seededLedger({ runs: ws === 'default' ? earlierRuns() : [], looks: earlierLooks(ws) });
}

function earlierRuns() {
  const dir = join(home(), 'runs');
  if (!existsSync(dir)) return [];
  // Runs from before businesses were told apart carry no name and are the first one's; another business's are not.
  return readdirSync(dir).filter((name) => name.endsWith('.json')).map((name) => readJson(join(dir, name))).filter((run) => run && (run.workspace ?? 'default') === 'default');
}

function earlierLooks(ws) {
  const dir = join(creativeDir(ws), 'watch');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => name.endsWith('.json') && !name.startsWith('.')).map((name) => readJson(join(dir, name))).filter(Boolean);
}

/**
 * Writes one payment to the ledger the moment it is made (notes I7 8). Every path that pays fal goes through it: a
 * make, a voice sample, a look. `entry` as creative.mjs ledgerAdd takes it.
 */
export function recordPaid(ws, entry) {
  if (!(entry?.usd > 0)) return;
  mkdirSync(creativeDir(ws), { recursive: true, mode: 0o700 });
  writeJson(ledgerFile(ws), ledgerAdd(ledgerOf(ws), { at: new Date().toISOString(), ...entry }));
}
const previewDir = (ws) => join(creativeDir(ws), 'preview');
// The free drafts, kept apart from the made videos: a draft is never a version that can be launched.
const draftDir = (ws) => join(creativeDir(ws), 'draft');
// A short sample of each format, cut as a draft from the workspace's own recording for the Create page's gallery.
// The sound effects, made once by ffmpeg and named after their recipe (sound.mjs effectFile).
const effectsDir = (ws) => join(creativeDir(ws), 'sfx');

const asset = (ws, kind, key, ext) => join(assetsDir(ws), `${kind}-${key}.${ext}`);
// The samples of the owner's speech their voice is made from on this Mac (localvoice.mjs makeReference), by key.
const voiceRefDir = (ws) => join(creativeDir(ws), 'voice');
const refFiles = (ws, key) => ({ audio: join(voiceRefDir(ws), `ref-${key}.wav`), text: join(voiceRefDir(ws), `ref-${key}.txt`), info: join(voiceRefDir(ws), `ref-${key}.json`) });
const round = (value, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits;

let prices = { at: 0, values: {}, image: DEFAULT_IMAGE_COST };
let reading = false;

/** fal's current prices for the models used, asked at most every half hour. Falls back to the last known ones. */
async function refreshPrices(plan, { force = false, connect = withFal } = {}) {
  if (!force && Date.now() - prices.at < PRICES_MAX_AGE_MS) return prices;
  try {
    prices = await connect(async (fal) => {
      const values = await fal.prices([...new Set([FILMING.endpoint, ...Object.values(MODELS), ...STILL_MODELS.map((model) => model.endpoint), ...MUSIC_MODELS.map((model) => model.endpoint)])]);
      const image = plan?.presenter ? await fal.estimate(MODELS.still, { prompt: 'A person at a desk looking into the camera.', aspect_ratio: '9:16', resolution: '2K', num_images: 1 }) : null;
      // fal's own estimate of a bed of the plan's model: musicCostOf takes it only when it is above the card's price,
      // since fal's list gives Mureka per "unit" and may count a share of Eleven Music's started minute.
      if (plan?.music) {
        const model = musicModel(plan);
        const usd = await fal.estimate(model.endpoint, model.input(plan.music.prompt, 0)).catch(() => null);
        if (Number.isFinite(usd) && usd > 0) values[model.endpoint] = { ...(values[model.endpoint] ?? {}), estimate: usd };
      }
      return { at: Date.now(), values, image: image ?? prices.image };
    });
  } catch {
    // Offline or not connected: the estimate uses the last prices it knew.
  }
  return prices;
}

/**
 * The plan as the brain left it, coerced, with what stops it from being made
 * and `model`: the competitor ad it follows, checked against the ads on file
 * every time it is read, because an ad search can replace them.
 */
export function readPlan(ws = currentWorkspace()) {
  fromBefore(ws);
  return checkRaw(readJson(planFile(ws)), ws);
}

/**
 * Once per workspace (review of I11): a plan saved before the owner's window was recorded as theirs (`chosen`) gets
 * it from `presenter.corner`, which only the page's tick set then (creative.mjs chosenFromBefore). The mark beside the
 * plan says it was done, so a window the planner writes later is never taken for the owner's.
 */
function fromBefore(ws) {
  const mark = join(creativeDir(ws), '.chosen');
  if (existsSync(mark) || !existsSync(workspaceDir(ws))) return;
  const next = chosenFromBefore(readJson(planFile(ws)));
  if (next) writeJson(planFile(ws), next);
  mkdirSync(creativeDir(ws), { recursive: true, mode: 0o700 });
  writeFileSync(mark, '');
}

function checkRaw(raw, ws) {
  if (!raw) return null;
  const read = normalizePlan(raw, listFootage(ws));
  if (!read) return null;
  const { model, warnings, problems } = resolveModel(read.plan, read.modelled_on, {
    ads: readAds(ws),
    patterns: normalizePatterns(readJson(join(workspaceDir(ws), 'patterns.json'))),
    competitors: readCompetitors(ws).competitors,
    ran: launchedNames(ws),
  });
  const photo = read.plan.presenter?.photo;
  const lost = photo && !existsSync(asset(ws, 'still', photo, 'jpg')) ? ['The photo of the presenter is not on this computer any more. Add it again, or go back to a generated presenter.'] : [];
  const clip = read.plan.presenter?.clip;
  if (clip && !existsSync(asset(ws, 'base', clip, 'mp4'))) lost.push('The clip of you is not on this computer any more. Add it again, or go back to a generated presenter.');
  else if (clip && read.plan.voice.own && !existsSync(asset(ws, 'base', clip, 'wav'))) lost.push('Your clip has no voice to copy. Choose one of the voices, or add a clip where you can be heard.');
  if (localVoice(read.plan) && !existsSync(refFiles(ws, read.plan.voice.ref).audio)) lost.push('The sample of your voice is not on this computer any more. Pick it again, or choose one of the other voices.');
  // A line copied from their ad stops the plan like any other problem; the warnings are only for whoever is writing it.
  // What normalizePlan dropped without stopping the plan (a key phrase not in its line) is told like a warning.
  return { plan: read.plan, problems: [...read.problems, ...problems, ...lost], warnings: [...(read.notes ?? []), ...warnings], model };
}

/**
 * The owner's change to the plan (see editPlan). A change that would stop the plan from being made (a
 * script that got too long, a line that repeats their ad) is refused with the reason, and the file is
 * left as it was. Nothing is generated: the change only makes pieces due.
 */
export function patchPlan(patch, ws = currentWorkspace()) {
  fromBefore(ws);
  const raw = readJson(planFile(ws));
  if (!raw || typeof raw !== 'object') throw new UserError('There is no plan yet.');
  const before = checkRaw(raw, ws);
  // A face made before is named by its key: what it was asked with is read here, never taken from the page.
  if (typeof patch?.face === 'string') {
    const face = keptFaces(ws).find((item) => item.key === patch.face);
    if (!face || !existsSync(asset(ws, 'still', face.key, 'jpg'))) throw new UserError('That face is not on this computer any more.');
    patch = { presenter: { face: { look: face.look, frame: face.frame, take: face.take, still: face.still } } };
  }
  let next = editPlan(raw, patch, listFootage(ws));
  // Other faces is a new casting of people not seen yet: the asking moves on past those already made, and the plan's
  // own description becomes the first person of that asking (castLook), so the face being left is not made once more.
  if (patch?.retake === 'still') {
    const footage = listFootage(ws);
    for (let n = 0; n < 99; n += 1) {
      const face = castFace(checkRaw(next, ws)?.plan);
      if (!face) break;
      // With the usual model, which takes a seed: an asking of it is always a new photograph.
      const { still: _, ...usual } = face;
      const first = { ...usual, look: castLook(face.look, face.take) };
      if (first.look !== face.look || face.still) next = editPlan(next, { presenter: { face: first } }, footage);
      if (!existsSync(asset(ws, 'still', faceKey(first), 'jpg'))) break;
      next = editPlan(next, { retake: 'still' }, footage);
    }
  }
  const after = checkRaw(next, ws);
  const fresh = (after?.problems ?? ['The plan could not be read after that change.']).filter((problem) => !before?.problems.includes(problem));
  if (fresh.length) throw new UserError(fresh[0]);
  writeJson(planFile(ws), next);
}

/**
 * What the owner chose for the presenter, as the changes that would choose it again: their clip or photo, the
 * model that films it, whether it stays in a corner, their own voice. A new plan is written by the brain, which
 * knows none of this, so the choices are read before it starts and put back on the plan it leaves.
 */
export function ownerChoices(ws = currentWorkspace()) {
  const plan = readPlan(ws)?.plan;
  // Filmed scenes have no presenter: what was chosen for one waits in its own file for a plan that does (keepChoices).
  if (isActed(plan)) return choicesOf(readJson(choicesFile(ws)));
  const presenter = plan?.presenter;
  // Their voice made on this Mac is theirs with a presenter or without one.
  const local = localVoice(plan) ? [{ local_voice: { ref: plan.voice.ref } }] : [];
  if (!presenter) return local;
  return [
    ...local,
    presenter.clip ? { presenter: { clip: presenter.clip } } : presenter.photo ? { presenter: { photo: presenter.photo } } : null,
    presenter.model ? { presenter: { model: presenter.model } } : null,
    // Only a window the owner chose on the page (notes I11 4): one the planner turned on is its own to keep or drop.
    windowEverywhere(plan) ? { presenter: { corner: true } } : null,
    plan.voice.own ? { own_voice: true } : null,
  ].filter(Boolean);
}

const choicesFile = (ws) => join(creativeDir(ws), 'choices.json');

/** The owner's choices as they were kept, in the shapes ownerChoices gives and no other: the brain can write in that folder. */
function choicesOf(kept) {
  const text = (value) => typeof value === 'string' && value.length <= 200;
  return (Array.isArray(kept) ? kept : []).flatMap((choice) => {
    const [presenter, local] = [choice?.presenter, choice?.local_voice];
    if (text(local?.ref)) return [{ local_voice: { ref: local.ref } }];
    if (choice?.own_voice === true) return [{ own_voice: true }];
    if (presenter?.corner === true) return [{ presenter: { corner: true } }];
    const name = ['clip', 'photo', 'model'].find((one) => text(presenter?.[one]));
    return name ? [{ presenter: { [name]: presenter[name] } }] : [];
  });
}

/** The plan as written on disk, before anything reads it into shape: what a change is compared with and put back to. */
export const rawPlan = (ws = currentWorkspace()) => {
  fromBefore(ws);
  return readJson(planFile(ws));
};

/**
 * A copy of the plan on file, kept under `creative/plans/` before another takes its place, when any of its scenes is
 * filmed (their captions, cards and closings can only be made again from it) or, of the other kind, when it has videos.
 */
export function keepPlan(ws = currentWorkspace()) {
  const plan = readPlan(ws)?.plan;
  if (!plan) return;
  if (isActed(plan) ? !paidScenes(plan, ws).length : !madeVideos(ws).some((video) => video.current)) return;
  const dir = join(creativeDir(ws), 'plans');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeJson(join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}.json`), rawPlan(ws));
}

/** Puts a plan back as it was written (a change that failed half way leaves nothing of itself). */
export function restorePlan(raw, ws = currentWorkspace()) {
  if (raw && typeof raw === 'object') writeJson(planFile(ws), raw);
}

/**
 * The scenes as they are before a change (a copy beside them), so a change that fails can put them back with the plan:
 * a scene is part of a version's fingerprint, and one left edited would make videos already made due again. Null
 * when there are none.
 */
export function keepScenes(ws = currentWorkspace()) {
  const dir = scenesDir(ws);
  if (!existsSync(dir)) return null;
  const copy = join(creativeDir(ws), '.scenes-before');
  removeAll(copy);
  cpSync(dir, copy, { recursive: true, verbatimSymlinks: true });
  return copy;
}

/** The scenes put back as keepScenes found them (`copy`), or let go when the change stands (`restore` false). */
export function sceneSnapshot(copy, { restore = false } = {}, ws = currentWorkspace()) {
  const dir = scenesDir(ws);
  if (restore) {
    removeAll(dir);
    if (copy && existsSync(copy)) moveFile(copy, dir);
  }
  if (copy) discard(copy);
}

/**
 * After a change: what it may not touch put back from the plan before it (creative.mjs keepPaid). `reshoot`: the owner's
 * words were about the scene itself, so a film already paid for may be planned again (script.mjs keepFilmed).
 */
export function holdPaid(before, { owner = false, opens = true, model = false, reshoot = false } = {}, ws = currentWorkspace()) {
  const next = rawPlan(ws);
  if (!next || !before) return [];
  const films = isActed(normalizePlan(before)?.plan);
  const kept = films ? keepFilmed(next, before, { reshoot, model, filmed: filmedIn(before, ws) }) : keepPaid(next, before, { owner, opens, model });
  if (JSON.stringify(kept) === JSON.stringify(next)) return [];
  writeJson(planFile(ws), kept);
  if (!films) return [];
  // The scenes the brain changed and may not: the chat says they stayed as they were, or its reply would tell of a change nobody sees.
  const takes = (raw) => {
    const plan = normalizePlan(raw)?.plan;
    return new Map((plan?.hooks ?? []).map((hook) => [hook.id, takeKey(plan, hook)]));
  };
  const written = takes({ ...next, kind: kept.kind, version: kept.version });
  return [...takes(kept)].filter(([id, key]) => written.has(id) && written.get(id) !== key).map(([id]) => id);
}

/** Puts the owner's choices back on a plan just written. One that no longer fits (the new plan has no presenter) is let go. */
export function keepChoices(choices, ws = currentWorkspace()) {
  // A filmed scene has its own people and voices: none of the presenter's choices are about it, so they are put aside.
  if (isActed(readPlan(ws)?.plan)) {
    if (choices?.length) writeJson(choicesFile(ws), choices);
    return;
  }
  // `chosen` is written by the page alone: one the brain wrote is taken off, and the owner's choices put it back.
  const raw = rawPlan(ws);
  if (raw && typeof raw === 'object' && raw.chosen !== undefined) {
    const { chosen: _, ...rest } = raw;
    writeJson(planFile(ws), rest);
  }
  // So is the voice made on this Mac (its sample is the owner's pick): one the brain wrote is taken off too.
  const written = rawPlan(ws);
  if (written?.voice && typeof written.voice === 'object' && (written.voice.engine !== undefined || written.voice.ref !== undefined)) {
    const { engine: _, ref: __, ...voice } = written.voice;
    writeJson(planFile(ws), { ...written, voice });
  }
  const presenter = Boolean(readPlan(ws)?.plan?.presenter);
  for (const choice of choices ?? []) {
    if (!presenter && !choice?.local_voice) continue;
    try {
      patchPlan(choice, ws);
    } catch {
      // The new plan stands as the brain wrote it; but the owner's voice made on this Mac stays chosen even in a language
      // it does not speak: the plan then says so and is not made, rather than paying another voice without a word.
      const ref = choice?.local_voice?.ref;
      const now = rawPlan(ws);
      if (REF_KEY.test(ref ?? '') && now?.voice && typeof now.voice === 'object') {
        const { own: _, ...voice } = now.voice;
        writeJson(planFile(ws), { ...now, voice: { ...voice, engine: 'local', ref } });
      }
    }
  }
}

const MAX_PHOTO_BYTES = 30 * 1024 * 1024;

/**
 * The owner's own photograph as the presenter. It is cut to the shape of the screen and kept beside the
 * generated pieces under a name made from its content, and the plan is pointed at it.
 */
export async function savePresenterPhoto(stream, ws = currentWorkspace()) {
  if (!readJson(planFile(ws))) throw new UserError('Plan the ad first.');
  const tools = await videoTools();
  if (!tools.ok) throw new UserError(`${tools.problem} OpenAdStudio reads the photo with ffmpeg: install it (brew install ffmpeg) and try again.`);
  mkdirSync(assetsDir(ws), { recursive: true, mode: 0o700 });
  const partial = join(assetsDir(ws), '.photo.part');
  const cut = join(assetsDir(ws), '.photo.jpg');
  let size = 0;
  try {
    await pipeline(
      stream,
      async function* limit(source) {
        for await (const chunk of source) {
          size += chunk.length;
          if (size > MAX_PHOTO_BYTES) throw new UserError('That photo is larger than 30 MB. Export it smaller.');
          yield chunk;
        }
      },
      createWriteStream(partial, { mode: 0o600 })
    );
    if (!size) throw new UserError('That file is empty.');
    try {
      await ffmpeg(['-i', partial, '-vf', `scale=${CANVAS.width}:${CANVAS.height}:force_original_aspect_ratio=increase:flags=lanczos,crop=${CANVAS.width}:${CANVAS.height},setsar=1`, '-frames:v', '1', '-q:v', '2', '-pix_fmt', 'yuvj420p', cut], { timeoutMs: 60_000 });
    } catch {
      throw new UserError('That file is not a photo OpenAdStudio can read. Use a JPEG or PNG.');
    }
    const key = `own${createHash('sha256').update(readFileSync(cut)).digest('hex').slice(0, 16)}`;
    moveFile(cut, asset(ws, 'still', key, 'jpg'));
    patchPlan({ presenter: { photo: key } }, ws);
  } finally {
    discard(partial);
    discard(cut);
  }
}

const MAX_CLIP_BYTES = 400 * 1024 * 1024;
/** How much of the owner's clip is kept, and the least it has to last: the longest line, with room to start it at different moments. */
const CLIP = { keepSeconds: 60, minSeconds: 12, fps: 25, voiceSeconds: 30 };

/**
 * A clip of the owner talking to the camera, as the presenter. It is cut to the shape of the screen and kept
 * beside the generated pieces under a name made from its content, with a still to show on the page and, when
 * the owner can be heard in it, the sound their voice is copied from. Every line is then filmed by moving the
 * lips of a piece of this clip.
 */
export async function savePresenterClip(stream, ws = currentWorkspace()) {
  if (!readJson(planFile(ws))) throw new UserError('Plan the ad first.');
  const tools = await videoTools();
  if (!tools.ok) throw new UserError(`${tools.problem} OpenAdStudio reads the clip with ffmpeg: install it (brew install ffmpeg) and try again.`);
  mkdirSync(assetsDir(ws), { recursive: true, mode: 0o700 });
  const partial = join(assetsDir(ws), '.clip.part');
  const cut = join(assetsDir(ws), '.clip.mp4');
  const sound = join(assetsDir(ws), '.clip.wav');
  let size = 0;
  try {
    await pipeline(
      stream,
      async function* limit(source) {
        for await (const chunk of source) {
          size += chunk.length;
          if (size > MAX_CLIP_BYTES) throw new UserError('That clip is larger than 400 MB. Record a shorter one: 20 to 30 seconds is plenty.');
          yield chunk;
        }
      },
      createWriteStream(partial, { mode: 0o600 })
    );
    if (!size) throw new UserError('That file is empty.');
    let info;
    try {
      info = await probe(partial);
    } catch {
      info = null;
    }
    if (!info?.width || !Number.isFinite(info.seconds)) throw new UserError('That file is not a video OpenAdStudio can read. Use an MP4 or MOV from your phone.');
    if (info.seconds < CLIP.minSeconds) throw new UserError(`That clip lasts ${Math.round(info.seconds)} seconds. Record at least 15, talking to the camera the whole time.`);
    const { width: W, height: H } = CANVAS;
    await ffmpeg(
      ['-i', partial, '-t', String(CLIP.keepSeconds), '-an', '-vf', `scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${H},fps=${CLIP.fps},setsar=1`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', cut],
      { timeoutMs: 10 * 60_000 }
    );
    const key = `clip${createHash('sha256').update(readFileSync(cut)).digest('hex').slice(0, 16)}`;
    // The voice, when there is one that can be heard: a clip filmed without sound is still a face.
    let heard = false;
    if (info.sound) {
      try {
        await ffmpeg(['-i', partial, '-t', String(CLIP.voiceSeconds), '-vn', '-ac', '1', '-ar', '44100', '-c:a', 'pcm_s16le', sound], { timeoutMs: 2 * 60_000 });
        const measured = await loudness(sound, {});
        heard = measured !== null && measured > -45;
      } catch {
        heard = false;
      }
    }
    await ffmpeg(['-ss', '1', '-i', cut, '-frames:v', '1', '-vf', 'scale=540:-2', '-q:v', '3', asset(ws, 'base', key, 'jpg')], { timeoutMs: 60_000 });
    if (heard) moveFile(sound, asset(ws, 'base', key, 'wav'));
    else removeAll(asset(ws, 'base', key, 'wav'));
    moveFile(cut, asset(ws, 'base', key, 'mp4'));
    patchPlan({ presenter: { clip: key } }, ws);
  } finally {
    for (const file of [partial, cut, sound]) discard(file);
  }
}

/** The sample a plan's voice is made from on this Mac, as the page shows it: its key, where it came from, what it says. */
function localSample(ws, key) {
  const info = readJson(refFiles(ws, key).info);
  return { ref: key, source: typeof info?.source === 'string' ? info.source : null, text: typeof info?.text === 'string' ? info.text : null, seconds: Number.isFinite(info?.seconds) ? info.seconds : null, on_disk: existsSync(refFiles(ws, key).audio) };
}

/**
 * The owner's voice, made on this Mac from a few seconds of their speech: `source` is their clip (`{ from: 'clip' }`,
 * the sound kept with it) or one of their recordings with sound (`{ from: 'footage', name }`). The sample is cut at a
 * pause and written down (localvoice.mjs makeReference), and every line of the plan is then said in that voice, for
 * nothing (`local_voice`). Nothing is said yet: the takes are made by "Hear it" and by the make.
 */
export async function useLocalVoice(source, ws = currentWorkspace()) {
  const plan = readPlan(ws)?.plan;
  if (!plan) throw new UserError('Plan the ad first.');
  const tools = await videoTools();
  if (!tools.ok) throw new UserError(`${tools.problem} OpenAdStudio cuts the sample with ffmpeg: install it (brew install ffmpeg) and try again.`);
  let file = null;
  let label = null;
  if (source?.from === 'clip') {
    const clip = plan.presenter?.clip;
    file = clip ? asset(ws, 'base', clip, 'wav') : null;
    if (!file || !existsSync(file)) throw new UserError('Your clip has no voice that can be heard. Pick a recording of yours where you talk.');
    label = 'Your clip';
  } else if (source?.from === 'footage' && typeof source.name === 'string') {
    const found = listFootage(ws).find((item) => item.name === source.name);
    if (!found || found.kind !== 'video') throw new UserError('That recording is not in your files any more.');
    if (!found.sound) throw new UserError('That recording has no sound. Pick one where you talk.');
    file = join(footageDir(ws), found.name);
    label = found.name;
  } else if (typeof source?.file === 'string') {
    // A recording sent from the page (saveVoiceSample): never named by a request.
    file = source.file;
    label = source.label ?? 'Your recording';
  } else throw new UserError('Pick your clip or one of your recordings.');
  const made = await makeReference(file, voiceRefDir(ws), { label });
  patchPlan({ local_voice: { ref: made.key } }, ws);
  return made;
}

const MAX_SAMPLE_BYTES = 200 * 1024 * 1024;

/**
 * A recording of the owner's voice sent from the page (a voice memo, or a video of them talking), for their voice made
 * on this Mac: kept apart from their recordings, so the planner never takes it for footage of the ad, and gone once the
 * sample is cut from it (useLocalVoice).
 */
export async function saveVoiceSample(stream, ws = currentWorkspace()) {
  if (!readJson(planFile(ws))) throw new UserError('Plan the ad first.');
  mkdirSync(voiceRefDir(ws), { recursive: true, mode: 0o700 });
  const partial = join(voiceRefDir(ws), '.upload.part');
  let size = 0;
  try {
    await pipeline(
      stream,
      async function* limit(source) {
        for await (const chunk of source) {
          size += chunk.length;
          if (size > MAX_SAMPLE_BYTES) throw new UserError('That recording is larger than 200 MB. A minute of you talking is plenty.');
          yield chunk;
        }
      },
      createWriteStream(partial, { mode: 0o600 })
    );
    if (!size) throw new UserError('That file is empty.');
    return await useLocalVoice({ file: partial, label: 'Your recording' }, ws);
  } finally {
    discard(partial);
  }
}

/** Checked after the brain writes a plan: a plan nothing can be made from fails the run that wrote it. */
export function checkPlan(ws = currentWorkspace()) {
  const read = readPlan(ws);
  if (!read) throw new Error('creative/plan.json is not a plan.');
  // Of filmed scenes, a script to film: a plan of the other kind read as one has versions and nothing said in them.
  const told = isActed(read.plan) ? read.plan.hooks.some((hook) => hook.lines.length) : read.plan.beats.length;
  if (!read.plan.hooks.length || !told) throw new Error(read.problems[0] ?? 'The plan is empty.');
  return read;
}

/** The file type each kind of generation is kept as. */
const EXT = { still: 'jpg', image: 'jpg', voice: 'mp3', music: 'mp3' };

/** Which generations of this plan already exist on disk, and how long its existing takes are. `only`: see openings(). */
function inventory(plan, ws, only = null) {
  // The names come from the plan alone (pieceKeys); this only looks at what of them is on disk. The takes already made
  // are read first: the closing's clip is named, and asked for, by the length its take needs (filmsWhole).
  const has = (key) => existsSync(asset(ws, 'presenter', key, 'mp4'));
  const hasMusic = (key) => existsSync(asset(ws, 'music', key, 'mp3'));
  const takes = {};
  for (const [id, key] of Object.entries(pieceKeys(plan, { only, has, hasMusic }).voiceKeys)) {
    const take = existsSync(asset(ws, 'voice', key, 'mp3')) ? readJson(asset(ws, 'voice', key, 'json')) : null;
    if (take) takes[id] = take;
  }
  const { jobs, voiceKeys, ownVoiceKeys, lipsyncKeys, stillKey } = pieceKeys(plan, { only, has, hasMusic, takes });
  const have = new Set();
  const takeSeconds = {};
  for (const job of jobs) {
    if (!existsSync(asset(ws, job.kind, job.key, EXT[job.kind]))) continue;
    have.add(job.key);
    if (job.kind === 'voice') takeSeconds[job.id] = readJson(asset(ws, 'voice', job.key, 'json'))?.seconds;
  }
  for (const [id, key] of Object.entries(ownVoiceKeys)) {
    if (!existsSync(asset(ws, 'voice', key, 'mp3'))) continue;
    have.add(key);
    takeSeconds[id] = readJson(asset(ws, 'voice', key, 'json'))?.seconds ?? takeSeconds[id];
  }
  for (const key of Object.values(lipsyncKeys)) if (existsSync(asset(ws, 'presenter', key, 'mp4'))) have.add(key);
  return { have, takeSeconds, takes, lipsyncKeys, voiceKeys, ownVoiceKeys, jobs, stillKey };
}

/**
 * The other photographs of the casting still to make (castJobs after the plan's own). Only while the plan's own is
 * not made: a face on disk was chosen already, by the owner or by the casting before.
 */
function castDue(plan, ws, only = null) {
  const [own, ...others] = castJobs(plan, only);
  if (!own || existsSync(asset(ws, 'still', own.key, 'jpg'))) return [];
  return others.filter((job) => !existsSync(asset(ws, 'still', job.key, 'jpg')));
}

function estimateFor(plan, ws, only = null) {
  if (isActed(plan)) return estimateCost(plan, { prices: prices.values, have: filmedTakes(plan, ws), only });
  const { have, takeSeconds, takes, lipsyncKeys, ownVoiceKeys } = inventory(plan, ws, only);
  // The takes with their words: the estimate asks the same length of each clip as generatePresenter does.
  return estimateCost(plan, { prices: prices.values, imageCost: prices.image, have, takeSeconds, takes, lipsyncKeys, ownVoiceKeys, only, cast: castDue(plan, ws, only).map((job) => ({ key: job.key, endpoint: job.endpoint })) });
}

/**
 * The pieces of the plan on file that are on disk, line by line, as the reviser reads them (notes I6 8: a reply said a
 * clip and a take "can be reused" that were never paid for). Only these can be called reused.
 */
export function paidText(ws = currentWorkspace()) {
  const plan = readPlan(ws)?.plan;
  if (!plan) return 'There is no plan on file.';
  if (isActed(plan)) return paidFilms(plan, ws);
  const { have, jobs, ownVoiceKeys, lipsyncKeys } = inventory(plan, ws, plan.hooks.map((hook) => hook.id));
  const lines = [...plan.hooks, ...plan.beats].filter((line) => line.say).map((line) => {
    // The take of the voice model (the one the owner's voice is made from, when it is theirs).
    const take = jobs.find((job) => job.kind === 'voice' && job.id === line.id)?.key;
    const made = [have.has(take) && 'its voice take', ownVoiceKeys[line.id] && have.has(ownVoiceKeys[line.id]) && 'its take in the owner\'s voice', lipsyncKeys[line.id] && have.has(lipsyncKeys[line.id]) && 'its clip of the person'].filter(Boolean);
    const wanted = [lipsyncKeys[line.id] && !have.has(lipsyncKeys[line.id]) && 'a clip of the person', take && !have.has(take) && 'a voice take', ownVoiceKeys[line.id] && !have.has(ownVoiceKeys[line.id]) && 'its take in the owner\'s voice'].filter(Boolean);
    return `- \`${line.id}\` (“${line.say}”): ${made.length ? `on disk: ${made.join(', ')}` : 'nothing on disk'}${wanted.length ? `; still to pay: ${wanted.join(', ')}` : ''}.`;
  });
  const one = (kind, name) => {
    const job = jobs.find((item) => item.kind === kind);
    return job ? `- ${name}: ${have.has(job.key) ? 'on disk' : 'not made yet'}.` : null;
  };
  return [...lines, one('still', 'The presenter photo'), one('music', 'The music')].filter(Boolean).join('\n');
}

/** What a casting of this plan's presenter costs, and how many photographs it is: for the page's button. */
function castPrice(plan) {
  const jobs = castJobs(plan, plan.hooks.map((hook) => hook.id));
  // `cast_sexes`: whether it shows men and women (castJobs), for the page to say so.
  return { cast_count: jobs.length || CASTING.count, cast_sexes: new Set(jobs.map((job) => sexOf(job.face.look))).size > 1, cast_usd: round(jobs.reduce((sum, job) => sum + pictureCost(job.endpoint, { prices: prices.values, imageCost: prices.image }), 0), 3) };
}

/**
 * What is left to pay, for the page. `made` are the versions whose video is up to date: they are not paid for
 * again. `by_version` is what each opening adds by itself (its voice take and its presenter clip), whether or
 * not it is part of the test, so the page can say what ticking one costs.
 */
function pageEstimate(plan, ws, made) {
  const due = openings(plan).map((hook) => hook.id).filter((id) => !made.has(id));
  const estimate = due.length ? estimateFor(plan, ws, due) : { ...costLines([]), items: [] };
  const all = estimateFor(plan, ws, plan.hooks.map((hook) => hook.id));
  const byVersion = Object.fromEntries(plan.hooks.map((hook) => [hook.id, round(all.items.filter((item) => item.hook === hook.id).reduce((sum, item) => sum + item.usd, 0), 3)]));
  // The presenter's photograph alone, for looking at it before anything is filmed from it.
  const stills = all.items.filter((item) => item.kind === 'still');
  const still = stills.length ? { usd: stills.reduce((sum, item) => sum + item.usd, 0) } : null;
  // What the person's window adds (a clip for each line said over a recording or a picture, once for all versions),
  // counted the way the bill is: the same plan with the window turned the other way, against this one.
  const total = (items) => items.reduce((sum, item) => sum + item.usd, 0);
  const on = windowEverywhere(plan);
  const flipped = plan.presenter ? estimateFor({ ...plan, presenter: { ...plan.presenter, corner: !on }, chosen: { ...(plan.chosen ?? {}), corner: !on } }, ws, plan.hooks.map((hook) => hook.id)) : null;
  const corner = flipped ? round(Math.abs(total(flipped.items) - total(all.items)), 3) : 0;
  // What making one version alone costs now, shared pieces included (its voice lines, the music): the price of "Make this one".
  // Every version not made gets one, a version left out of the test too (the page shows each). `one_pieces` is how many
  // paid pieces that is: a version is free only when it is 0, never when its price rounds to $0.00 (a $0.004 voice take).
  const alone = Object.fromEntries(plan.hooks.filter((hook) => !made.has(hook.id)).map((hook) => [hook.id, estimateFor(plan, ws, [hook.id])]));
  const oneUsd = Object.fromEntries(Object.entries(alone).map(([id, one]) => [id, one.usd]));
  // A take in the owner's voice made on this Mac is no paid piece: a version that needs only those is cut for free.
  const onePieces = Object.fromEntries(Object.entries(alone).map(([id, one]) => [id, one.items.filter((item) => item.kind !== 'localvoice').length]));
  // What each of those pays for, as the lines of a bill, shown before the owner confirms.
  const oneLines = Object.fromEntries(Object.entries(alone).map(([id, one]) => [id, one.lines]));
  // The same bill split the way the page shows it: what every version shares (paid once, whichever are made) and
  // what each one adds, so ticking versions on the page adds up to what the make will ask.
  const shared = costLines(estimate.items.filter((item) => !item.hook));
  const adds = Object.fromEntries(due.map((id) => [id, costLines(estimate.items.filter((item) => item.hook === id))]));
  return { ...estimate, shared: { usd: shared.usd, lines: shared.lines }, adds: Object.fromEntries(Object.entries(adds).map(([id, one]) => [id, { usd: one.usd, lines: one.lines }])), by_version: byVersion, one_usd: oneUsd, one_pieces: onePieces, one_lines: oneLines, still_usd: still ? round(still.usd, 3) : 0, image_usd: round(prices.image, 3), corner_usd: corner, ...castPrice(plan) };
}

/**
 * What making every version of the plan on file still costs, in USD (the pieces not on disk yet), or null with no
 * plan. Read before and after the brain changes a plan, so the chat can say what a change will cost.
 */
export function dueUsd(ws = currentWorkspace()) {
  const plan = readPlan(ws)?.plan;
  if (!plan) return null;
  const ids = openings(plan).map((hook) => hook.id);
  return ids.length ? round(estimateFor(plan, ws, ids).usd, 2) : 0;
}

/** The pieces making every version of the plan on file still needs, each with its name (estimateCost items); [] with no plan. */
export function dueItems(ws = currentWorkspace()) {
  const plan = readPlan(ws)?.plan;
  const ids = plan ? openings(plan).map((hook) => hook.id) : [];
  return ids.length ? estimateFor(plan, ws, ids).items : [];
}

/**
 * A fingerprint of the whole plan. It names the plan a production was made from; whether one video is still
 * up to date is decided by the fingerprint of its own version (versionKey).
 */
export const planHash = (plan) => jobKey('plan', { ...plan, generated_at: null, needs: null, notes: null, test: null, concept: null });

/**
 * The fingerprint a version's video must carry to be current: the plan's, with what its camera reads from the footage
 * and from ffmpeg (cameraInputs), and what its scenes are drawn from (sceneInputsOf). `ocr` is whether this ffmpeg reads
 * text; until ffmpeg has been asked in this run, what the video was cut with.
 */
export function versionHash(plan, hookId, { ws = currentWorkspace(), footage = listFootage(ws), ocr = knownTools()?.ocr, scenes = undefined } = {}, video = null) {
  if (isActed(plan)) return versionKey(plan, hookId, filmInputs(plan, hookId, ws, footage));
  const reads = ocr ?? video?.camera_inputs?.ocr ?? video?.scene_inputs?.ocr ?? false;
  // `scenes`: what a cut took its scenes from when it started (cutVersion), so a scene edited while it runs is due.
  return versionKey(plan, hookId, cameraInputs(plan, hookId, { footage, ocr: reads }), scenes === undefined ? sceneInputsOf(plan, hookId, ws, video, reads) : scenes);
}

/** Whether the video a record is about is there. On the server a file is known by its hash: another one in its place (the process ended before its record was written) is not that video. */
function hasVideo(dir, record) {
  const there = record ? onFile(join(dir, `${record.hook}.mp4`)) : null;
  return Boolean(there) && (!cloud() || !record.sha256 || record.sha256 === there.sha256);
}

/** The records in a folder of videos: their checks, and the notes of where a file is kept, are beside them. */
const isRecord = (name) => name.endsWith('.json') && !name.endsWith('.check.json') && !name.endsWith('.kept.json');

/** The finished videos on disk, newest plan or not. `current` says a video is the one its version of the plan asks for. */
function readVideos(ws, plan) {
  const dir = outDir(ws);
  if (!existsSync(dir)) return [];
  const whole = plan ? planHash(plan) : null;
  const footage = plan ? listFootage(ws) : [];
  // As the plan has them, its best bet first; then the ones that are not in it, by their names.
  const place = new Map(plan?.hooks.map((hook, index) => [hook.id, index]));
  return readdirSync(dir)
    .filter(isRecord)
    .map((name) => readJson(join(dir, name)))
    .filter((video) => hasVideo(dir, video))
    .map((video) => {
      const key = plan ? versionHash(plan, video.hook, { ws, footage }, video) : null;
      // A video made before each version had a fingerprint of its own gets one the first time it is seen beside the plan it was made from.
      if (key && !video.version_hash && video.plan_hash === whole) {
        video.version_hash = key;
        writeJson(join(dir, `${video.hook}.json`), video);
      }
      const current = Boolean(key && video.version_hash === key);
      // The check of this very cut only: sealed with the fingerprint it was made for and the moment it was cut.
      const check = current ? readJson(join(dir, `${video.hook}.check.json`)) : null;
      const sealed = check && check.version_hash === key && check.made_at === video.made_at && Array.isArray(check.findings);
      const still = cloud() ? stillFile(video.hook, ws) : null;
      return { ...video, current, ...(sealed ? { check: check.findings } : {}), ...(still ? { cover: onFile(still).sha256 } : {}) };
    })
    .sort((a, b) => (place.get(a.hook) ?? place.size) - (place.get(b.hook) ?? place.size) || a.hook.localeCompare(b.hook));
}

/** Which finished videos there are and when each was cut, without working out whether the plan still asks for it. */
export function videoMarks(ws = currentWorkspace()) {
  const dir = outDir(ws);
  return existsSync(dir) ? readdirSync(dir).filter(isRecord).map((name) => readJson(join(dir, name))).filter((video) => hasVideo(dir, video)).map(({ hook, made_at }) => ({ hook, made_at })) : [];
}

/** The finished videos beside the plan as it is now; `current` marks the ones that plan still asks for. */
export const madeVideos = (ws = currentWorkspace()) => readVideos(ws, readPlan(ws)?.plan ?? null);

/**
 * The music models the page offers a plan, with what one bed costs (musicCostOf): the usual one for new plans, and
 * the plan's own and its usual one when they are another (a plan saved with an Eleven Music bed keeps showing it).
 */
function musicChoices(plan) {
  const shown = [usualMusicModel({ version: MUSIC_CHOICE_VERSION }), usualMusicModel(plan), musicModel(plan)];
  return [...new Set(shown)].map((model) => ({ id: model.id, name: model.name, about: model.about, usd: round(musicCostOf(model, plan.seconds, prices.values), 3) }));
}

/** The beds on offer: the one the plan came with, when it is none of ours, then ours. */
function musicStyles(ws) {
  const music = readJson(planFile(ws))?.music;
  const planned = music && typeof music === 'object' ? [music.planned, music.prompt].find((prompt) => typeof prompt === 'string' && prompt.trim()) : null;
  const own = planned && !MUSIC_STYLES.some((style) => style.prompt === planned.trim());
  return [...(own ? [{ id: 'planned', name: 'As planned', prompt: planned.trim().slice(0, 400) }] : []), ...MUSIC_STYLES];
}

/** The generated pieces the page can show before any video exists: the presenter's photograph and the music. */
function pieces(plan, ws) {
  if (isActed(plan)) return { clip: null, still: null, music: null, voice: null };
  const { jobs, stillKey } = inventory(plan, ws);
  const stamp = (file) => (existsSync(file) ? Math.round(statSync(file).mtimeMs) : null);
  const musicKey = jobs.find((job) => job.kind === 'music')?.key;
  const still = stillKey ? stamp(asset(ws, 'still', stillKey, 'jpg')) : null;
  const music = musicKey ? stamp(asset(ws, 'music', musicKey, 'mp3')) : null;
  // The take of the first opening in the plan's voice: what 'Hear it' plays without generating anything.
  const take = plan.hooks[0] ? takeOf(plan, `voice:${plan.hooks[0].id}`) : 0;
  const said = plan.hooks[0] ? (localVoice(plan) ? jobKey(LOCAL_VOICE.endpoint, localVoiceInput(plan, plan.hooks[0].say, take)) : jobKey(MODELS.voice, voiceInput(plan, plan.hooks[0].say, take))) : null;
  const clip = plan.presenter?.clip ?? null;
  const first = said && clip && plan.voice.own ? ownVoiceKey(clip, said) : said;
  return {
    // The sample the owner's voice is made from on this Mac: where it came from and what it says.
    ...(localVoice(plan) ? { local: localSample(ws, plan.voice.ref) } : {}),
    // The owner's clip: the still shown for it, and whether their voice can be copied from it.
    clip: clip ? { stamp: stamp(asset(ws, 'base', clip, 'jpg')), voice: existsSync(asset(ws, 'base', clip, 'wav')) } : null,
    still: still ? { stamp: still, own: Boolean(plan.presenter?.photo) } : null,
    music: music ? { stamp: music } : null,
    voice: first && existsSync(asset(ws, 'voice', first, 'mp3')) ? first : null,
  };
}

const facesFile = (ws) => join(creativeDir(ws), 'faces.json');
const FACES = { shown: 12, kept: 60 };
const faceEntry = (item) => item && typeof item === 'object' && /^[a-f0-9]{20}$/.test(item.key ?? '') && typeof item.look === 'string' && item.look;

/** The faces written down so far (`creative/faces.json`): `{ key, look, frame?, take, at }`, oldest first. */
function keptFaces(ws) {
  const list = readJson(facesFile(ws));
  return Array.isArray(list) ? list.filter(faceEntry) : [];
}

/**
 * Every generated presenter made in this business, newest first, as `{ key, look, current }`: the photographs stay on
 * disk under the name of what asked for them, so one made before can be chosen again for nothing. The plan's own face
 * (and its earlier askings) is written down here the first time its photograph is seen on disk: a face is never lost
 * because its description changed afterwards. Only faces whose photograph is still there are given.
 */
export function facesOf(plan, ws = currentWorkspace()) {
  const kept = keptFaces(ws);
  const known = new Set(kept.map((item) => item.key));
  const now = castFace(plan);
  const fresh = [];
  for (let take = 0; now && take <= Math.min(now.take, 99); take += 1) {
    const face = { ...now, take };
    const key = faceKey(face);
    const file = asset(ws, 'still', key, 'jpg');
    if (!known.has(key) && existsSync(file)) fresh.push({ key, ...face, at: new Date(statSync(file).mtimeMs).toISOString() });
  }
  const all = [...kept, ...fresh].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  if (fresh.length) writeJson(facesFile(ws), all.slice(-FACES.kept));
  const current = now ? faceKey(now) : null;
  // The one the brain kept at the last casting stays marked as its recommendation after the owner chooses another.
  const cast = readJson(castFile(ws));
  const pick = cast?.by === 'brain' && typeof cast.pick === 'string' ? cast.pick : null;
  const why = typeof cast?.why === 'string' ? cast.why.slice(0, 300) : null;
  return all
    .filter((item) => existsSync(asset(ws, 'still', item.key, 'jpg')))
    .reverse()
    .slice(0, FACES.shown)
    .map((item) => ({ key: item.key, look: item.look, current: item.key === current, ...(item.key === pick ? { pick: true, ...(why ? { why } : {}) } : {}) }));
}

/** The photograph of a face made before, for the page to show. */
export function faceFile(key, ws = currentWorkspace()) {
  if (!keptFaces(ws).some((item) => item.key === key)) return null;
  const file = asset(ws, 'still', key, 'jpg');
  return existsSync(file) ? { file, type: 'image/jpeg' } : null;
}

/** One generated piece for the page to show or play: the presenter's photograph, the music, or a voice take by its key. */
export function pieceFile(name, ws = currentWorkspace()) {
  const voice = /^voice-([a-f0-9]{20})$/.exec(name);
  if (voice) {
    const file = asset(ws, 'voice', voice[1], 'mp3');
    return existsSync(file) ? { file, type: 'audio/mpeg' } : null;
  }
  const plan = readPlan(ws)?.plan;
  if (!plan) return null;
  const { jobs, stillKey } = inventory(plan, ws);
  const clip = plan.presenter?.clip ?? null;
  const found =
    name === 'voice-sample' && localVoice(plan)
      ? { file: refFiles(ws, plan.voice.ref).audio, type: 'audio/wav' }
      : name === 'clip' && clip
      ? { file: asset(ws, 'base', clip, 'mp4'), type: 'video/mp4' }
      : name === 'clip-still' && clip
        ? { file: asset(ws, 'base', clip, 'jpg'), type: 'image/jpeg' }
        : name === 'still' && stillKey
      ? { file: asset(ws, 'still', stillKey, 'jpg'), type: 'image/jpeg' }
      : name === 'music' && jobs.some((job) => job.kind === 'music')
        ? { file: asset(ws, 'music', jobs.find((job) => job.kind === 'music').key, 'mp3'), type: 'audio/mpeg' }
        : null;
  return found && existsSync(found.file) ? found : null;
}

/** The voice takes of a plan that are made, as the cut plays them (paced), by line. */
function voiceTakes(plan, ws) {
  const takes = {};
  for (const [id, key] of Object.entries(inventory(plan, ws).voiceKeys)) {
    const take = existsSync(asset(ws, 'voice', key, 'mp3')) ? readJson(asset(ws, 'voice', key, 'json')) : null;
    if (Array.isArray(take?.words)) takes[id] = paced(take);
  }
  return takes;
}

/**
 * The proof on file a stranger would believe for `plan`, best first (creative.mjs believableProof): business.json's and
 * the owner's own quotes. Null with no business facts yet: then nothing is said about proof.
 */
function proofsOf(plan, ws = currentWorkspace()) {
  const inputs = readInputs(ws);
  const business = withQuotes(normalizeBusiness(readJson(join(workspaceDir(ws), 'business.json')), { site: inputs?.url }), inputs?.quotes ?? []);
  return believableProof(plan, business, readCompetitors(ws).competitors, { sites: [inputs?.url].filter(Boolean) });
}

/**
 * The checks before paying (check.mjs): the plan against SPEC 4.4 and TikTok's rules, with each version it makes timed as
 * the cut will time it (its takes once made, else a guess), and the text each of them draws against the safe area. A
 * check that cannot run is left out: it never keeps the page from showing the plan.
 */
export function planChecks(plan, ws = currentWorkspace(), footage = listFootage(ws)) {
  if (isActed(plan)) return filmChecks(plan, ws, footage);
  const takes = voiceTakes(plan, ws);
  const timelines = {};
  for (const hook of openings(plan)) {
    try {
      timelines[hook.id] = previewTimeline(plan, hook.id, takes);
    } catch {
      // A version that cannot be timed yet is one the plan's own problems already name.
    }
  }
  // The owner's own quotes count as facts: a plan may quote them word for word (notes I9 4).
  const business = withQuotes(normalizeBusiness(readJson(join(workspaceDir(ws), 'business.json')), { site: readInputs(ws)?.url }), readInputs(ws)?.quotes ?? []);
  const competitors = readCompetitors(ws).competitors;
  const findings = [];
  try {
    findings.push(...lintPlan(plan, { footage, timelines, business, competitors, readings: footageText(ws, footage), moments: footageMoments(ws, footage) }));
    const seen = new Set(findings.map((finding) => `${finding.id}|${finding.shot}`));
    for (const timeline of Object.values(timelines)) {
      for (const finding of checkLayout(plan, timeline)) {
        if (seen.has(`${finding.id}|${finding.shot}`)) continue;
        seen.add(`${finding.id}|${finding.shot}`);
        findings.push(finding);
      }
    }
    // What each version costs to make from nothing, against the others (notes I10 4): the planner reads it in its preview.
    findings.push(...priceFindings(plan, versionPrices(plan, ws)));
  } catch {
    // The checks are advice: a plan they cannot read is shown without them.
  }
  return findings;
}

/**
 * What each version of `plan` costs to make from nothing, alone, at the last known prices: `{ [hookId]: { usd, due,
 * items } }`. The music is left out: one track serves every version and is paid once (review of I10: counted in each
 * version, it put all five of the owner's over $1). `usd` is the plan's shape, nothing on disk taken off; `due` is what
 * of it is still to pay, so a version already paid for is not warned about.
 */
export function versionPrices(plan, ws = currentWorkspace()) {
  return Object.fromEntries(
    openings(plan).map((hook) => {
      const { have, takeSeconds, takes, lipsyncKeys, ownVoiceKeys } = inventory(plan, ws, [hook.id]);
      const one = estimateCost(plan, { prices: prices.values, imageCost: prices.image, have: new Set(), takeSeconds, takes, lipsyncKeys, ownVoiceKeys, only: [hook.id] });
      const items = one.items.filter((item) => item.kind !== 'music');
      const sum = (list) => Math.round(list.reduce((total, item) => total + item.usd, 0) * 1000) / 1000;
      return [hook.id, { usd: sum(items), due: sum(items.filter((item) => !have.has(item.key))), items }];
    })
  );
}

/** What a scene's own words are held to (scenes.mjs sceneWording): the business's facts, its competitors and their ads. */
function sceneRules(ws) {
  const business = withQuotes(normalizeBusiness(readJson(join(workspaceDir(ws), 'business.json')), { site: readInputs(ws)?.url }), readInputs(ws)?.quotes ?? []);
  return { ...wordingRules(business, readCompetitors(ws).competitors), ads: readAds(ws) };
}

/** The camera's notes on a plan (cameraNotes) as the page lists them with the rest of what would make it stronger. */
function cameraAdvice(plan, footage, ws) {
  if (isActed(plan)) return [];
  // A view the camera already framed tighter is done, not something to fix: the planner reads it in its preview, the
  // owner is not asked to act on it (nor counted it as something that would make the ad stronger).
  return cameraNotes(plan, footage, voiceTakes(plan, ws))
    .filter((note) => !/ was framed tighter so its text can be read/.test(note.text))
    .map((note, index) => ({ id: `camera-${note.shot}-${index + 1}`, text: note.text, wish: /Record that part again/.test(note.text) ? '' : note.text }));
}

/**
 * Recordings read in this run whose reading still failed, by name and size: not read again each time the page looks
 * (it asks every second and a half while something is being read), only once the file changes or OpenAdStudio restarts.
 */
const triedReading = new Set();
/** Recordings whose text was looked for in this run (readFootageText), and whether it is being read now. */
const triedText = new Set();
let readingText = false;
const readingKey = (file) => `${file.name}:${file.bytes}`;

/** The sizes read from files the index does not know yet, by readingKey (see sizedFootage). */
const probed = new Map();

/**
 * The footage as listFootage gives it, with the size and length of a file the index does not know yet (just added, or
 * changed since) read from the file itself, once: a draft never waits on the index for them (notes I7 2 and 9). Such a file is `probed`; its reading of the picture still comes with the index.
 */
async function sizedFootage(ws, footage = listFootage(ws)) {
  return Promise.all(
    footage.map(async (file) => {
      if (file.problem || (file.width > 0 && file.height > 0)) return file;
      const key = readingKey(file);
      if (!probed.has(key)) {
        try {
          const info = await probe(join(footageDir(ws), file.name));
          probed.set(key, info.picture && info.width && info.height ? { width: info.width, height: info.height, seconds: file.kind === 'video' ? round(info.seconds ?? 0, 1) : 0 } : null);
        } catch {
          probed.set(key, null);
        }
      }
      const size = probed.get(key);
      return size ? { ...file, ...size, probed: true } : file;
    })
  );
}

/** The footage a plan's versions show (their openings, the result an opening starts on, every shot) with no reading yet. */
function unreadIn(plan, versions, footage) {
  const visuals = [...versions.flatMap((hook) => [hook.visual, hook.lead_visual]), plan.hook_visual, ...plan.beats.map((beat) => beat.visual)];
  const names = new Set(visuals.filter((visual) => visual?.kind === 'footage').map((visual) => visual.file));
  return footage.filter((file) => names.has(file.name) && file.ready && !file.screen && !triedReading.has(readingKey(file)));
}

/**
 * The last make as it was written down, and all that was paid beside it. On the server a make ends with the process that
 * was doing it: one still written as going, with nobody doing it, was cut short, and its film comes, and is paid for,
 * afterwards (bringTakes): what it spent is what the ledger says.
 */
function productionOf(ws) {
  const last = readJson(productionFile(ws));
  if (!last) return last;
  const online = cloud() ? { spent_usd: paidIn(ws, last.started_at, last.spent_usd), ...(last.status === 'running' && !producing.has(ws) ? { status: 'cancelled' } : {}) } : {};
  return { ...last, ...online, paid: spending(ws) };
}

/** Everything the Create page shows. Reads the disk only; prices are refreshed in the background. */
export async function creativeState(ws = currentWorkspace(), { refreshTools = false } = {}) {
  const tools = await videoTools({ refresh: refreshTools });
  const drawing = refreshTools && !cloud() ? await sceneTools({ refresh: true }) : knownSceneTools();
  const footage = listFootage(ws);
  const read = readPlan(ws);
  // A file dropped into the folder by hand is read as soon as the page asks, without holding the page up; so is a
  // recording the plan shows that was indexed before its picture was read, since the camera frames with that reading.
  const unread = tools.ok && (footage.some((file) => !file.ready && !file.problem) || (read?.plan ? unreadIn(read.plan, read.plan.hooks, footage).length > 0 : false));
  if (unread && !reading) {
    reading = true;
    indexFootage(ws)
      .catch(() => {})
      .finally(() => {
        reading = false;
        for (const file of listFootage(ws)) if (file.ready && !file.screen) triedReading.add(readingKey(file));
      });
  }
  // What the recordings say is read once in the background, so the plan's figures can be held to it (checkPlan).
  if (tools.ocr && !unread && !readingText && footage.some((file) => file.ready && !triedText.has(readingKey(file)))) {
    readingText = true;
    for (const file of footage) triedText.add(readingKey(file));
    readFootageText(ws)
      .catch(() => {})
      .finally(() => {
        readingText = false;
      });
  }
  // Also before there is a plan: the page says what filming a scene costs from the start.
  refreshPrices(read?.plan ?? null).catch(() => {});
  const videos = readVideos(ws, read?.plan ?? null);
  const plan = read?.plan ?? null;
  return {
    // `ocr`: whether this ffmpeg reads text back; without it a scene whose code writes words is not used (scenes.mjs).
    tools: { ok: tools.ok, problem: tools.problem, version: tools.version, ocr: Boolean(tools.ocr) },
    // Whether the scenes the planner composes can be drawn here (HyperFrames, optional), once it has been looked for.
    scenes: drawing ? { ok: drawing.ok, problem: drawing.problem, version: drawing.version } : null,
    // With how tall each recording's letters can be made on a phone, the camera as close as it may go (notes I4b 7).
    footage: footage.map((file) => ({ ...file, close_letters: closeLetters(file) })),
    reading: unread,
    // Folders of the server are nobody's to open.
    footage_dir: cloud() ? null : footageDir(ws),
    plan: read?.plan ?? null,
    problems: read?.problems ?? [],
    // Which competitor ad the plan follows, for the page to draw beside ours. Null when there is none to show.
    model: read?.model ?? null,
    estimate: read?.plan ? pageEstimate(read.plan, ws, new Set(videos.filter((video) => video.current).map((video) => video.hook))) : null,
    pieces: read?.plan ? pieces(read.plan, ws) : null,
    faces: read?.plan ? facesOf(read.plan, ws) : [],
    cast: read?.plan ? castOf(read.plan, ws) : null,
    // What would make this plan sell better, for the owner to read before paying (see reviewPlan).
    // Then what the camera cannot do with the recordings as planned (text too small to read even up close, a cue word
    // the line does not say), shot by shot: what a new plan can mend goes to the planner, the rest only the owner can.
    advice: read?.plan ? [...reviewPlan(read.plan, { checks: planChecks(read.plan, ws, footage), proofs: proofsOf(read.plan, ws) }), ...cameraAdvice(read.plan, footage, ws)] : [],
    // The shot whose recording shows the result: what an opening can start on.
    result_shot: read?.plan?.hook_visual?.kind === 'presenter' ? (resultShot(read.plan)?.id ?? null) : null,
    // The models that can film the presenter, and the one this plan uses.
    presenter_models: PRESENTER_MODELS.map((model) => ({ id: model.id, from: model.from, name: model.name, about: model.about, usd_per_second: round(model.usd_per_second, 3), block_seconds: model.block_seconds ?? null })),
    presenter_model: read?.plan ? (presenterModel(read.plan)?.id ?? null) : null,
    // What the owner can choose between on the page.
    voices: VOICES.map((name) => ({ name, about: VOICE_ABOUT[name] ?? null })),
    // The owner's voice made on this Mac (localvoice.mjs): whether it can be used, is being installed or needs installing.
    local_voice: { ...(cloud() ? { status: 'unsupported' } : localVoiceStatus()), languages: LOCAL_VOICE.languages, ...(read?.plan && localVoice(read.plan) && localLanguageProblem(read.plan.language) ? { problem: localLanguageProblem(read.plan.language) } : {}) },
    music_styles: musicStyles(ws),
    // The models that can make the bed, with the price of one: the usual one for this plan, and the one it has, if other.
    music_models: plan ? musicChoices(plan) : [],
    music_model: plan?.music ? musicModel(plan).id : null,
    // The free drafts of the versions (draftsOf), and the AI line each one carries (aiKind).
    drafts: plan ? draftsOf(plan, ws, footage) : {},
    ai: plan ? Object.fromEntries(plan.hooks.map((hook) => [hook.id, aiKind(plan, hook.id)])) : {},
    // Of a plan of filmed scenes: which are filmed already (any change of the cut is then free) and what filming each
    // costs, and whether what is said in them can be heard here (shoot.mjs LISTENER: `missing` is downloaded with the make).
    ...(isActed(plan) ? { films: filmsState(plan, ws), listener: await listenerState() } : {}),
    // On the web the person's agent finishes them, on their computer: the ones whose film is here.
    ...(cloud() ? { to_finish: toFinish(ws), unheard: unheard(ws) } : {}),
    // What a second of film costs, for the page to say what a scene costs before there is one.
    film_price: filmPrice(),
    // A make's own spend and, beside it, what this workspace has paid in all (notes I7 8).
    production: productionOf(ws),
    // Shown with no make too: a voice sample or a look is paid as well.
    paid: spending(ws),
    videos,
    out_dir: cloud() ? null : outDir(ws),
  };
}

export function videoFile(hook, ws = currentWorkspace()) {
  if (!/^[a-z0-9-]{1,40}$/.test(hook)) return null;
  const file = join(outDir(ws), `${hook}.mp4`);
  return onFile(file) ? file : null;
}

export function posterFile(hook, ws = currentWorkspace()) {
  if (!/^[a-z0-9-]{1,40}$/.test(hook)) return null;
  const file = join(outDir(ws), `${hook}.jpg`);
  return onFile(file) ? file : null;
}

/** The still of a finished video at its full size, for the cover of its ad: whoever cuts it leaves it beside the video. Null without one. */
export function coverFile(hook, ws = currentWorkspace()) {
  if (!/^[a-z0-9-]{1,40}$/.test(hook)) return null;
  const file = join(outDir(ws), `${hook}-cover.jpg`);
  return onFile(file) ? file : null;
}

/**
 * The still a finished video is shown with, on the pages and beside the question of its ad. In the web version it is the
 * very cover its ad takes: nobody says yes to one they did not see.
 */
export const stillFile = (hook, ws = currentWorkspace()) => (cloud() ? coverFile(hook, ws) : null) ?? posterFile(hook, ws);

/** Cuts the cover of an ad from its video, at its full size: a cover smaller than the video is what TikTok turns down. */
export const cutCover = (file, cover, { signal = null } = {}) => ffmpeg(['-ss', '1', '-i', file, '-frames:v', '1', '-q:v', '2', '-pix_fmt', 'yuvj420p', cover], { signal, timeoutMs: 60_000 });

/**
 * What a yes to publish a video, to launch it or to add it is given to: that version of its scene and, on the server, that
 * very file (another one of the same version may be sent after it).
 */
export const sealOf = (video) => (video ? [video.version_hash, video.sha256].filter(Boolean).join(' ') || null : null);

// ------------------------------------------------------------- generating

const even = (value) => Math.max(2, Math.round(value / 2) * 2);

/**
 * The attempt each piece is asked of fal under (fal.mjs submissionKey), by its storage key, kept beside the pieces. fal
 * never starts a name twice, so a piece lost after it was made is asked again under its next attempt; its file name
 * stays the storage key, so every piece paid for is still found. `jobs` are the jobs fal took whose answer was not
 * read yet (runAttempts): a piece lost while it ran is read from its job, not paid again. `sent` are the ones whose
 * sending fal never answered: they may be paid for, so they are not asked again without a word (runAttempts). In the web
 * version, `stopped`: when the owner pressed Stop on one fal had taken, until fal takes it again (afterStop).
 *
 * `maybe`: films that fal may have charged for and no ledger has, `{ usd, at }` by the name of the sending or of the job: one
 * whose sending was never answered, or that somebody stopped when fal had it. fal does not say whether those are paid for,
 * so whoever films inside a budget has them counted (agency.mjs): stopping and filming again would else cost nothing. One
 * goes once fal answers to that very sending, or its film is here and on the ledger.
 */
const attemptsFile = (ws) => join(assetsDir(ws), 'attempts.json');
function attemptsOf(ws) {
  const kept = readJson(attemptsFile(ws));
  const map = (value, ok) => (value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).filter(([, item]) => ok(item))) : {});
  const stopped = map(kept?.stopped, (at) => typeof at === 'string');
  const maybe = map(kept?.maybe, (one) => Number.isFinite(one?.usd) && one.usd > 0 && Number.isFinite(Date.parse(one.at)));
  return {
    ...(Object.keys(stopped).length ? { stopped } : {}),
    ...(Object.keys(maybe).length ? { maybe } : {}),
    attempts: map(kept?.attempts, (value) => Number.isInteger(value) && value > 0),
    jobs: map(kept?.jobs, (job) => job && typeof job.request_id === 'string' && typeof job.endpoint_id === 'string' && Number.isInteger(job.attempt)),
    sent: map(kept?.sent, (value) => Number.isInteger(value) && value >= 0),
  };
}

/** Changes what is kept of the pieces asked of fal, read again first: two pieces may be asked for at once. */
function saveAttempts(ws, change) {
  mkdirSync(assetsDir(ws), { recursive: true, mode: 0o700 });
  const now = attemptsOf(ws);
  change(now);
  writeJson(attemptsFile(ws), now);
}

/** Writes in `now` that fal may have charged `usd` under a name, or takes it back (null). */
function mayHavePaid(now, name, usd) {
  const { [name]: _, ...others } = now.maybe ?? {};
  now.maybe = usd > 0 ? { ...others, [name]: { usd, at: now.maybe?.[name]?.at ?? new Date().toISOString() } } : others;
  if (!Object.keys(now.maybe).length) delete now.maybe;
}

/** Lets go of the jobs of these pieces: nothing is to be read from them any more. */
function letGo(ws, ...stores) {
  const held = attemptsOf(ws).jobs;
  if (stores.some((store) => held[store])) saveAttempts(ws, (now) => stores.forEach((store) => delete now.jobs[store]));
}

/**
 * `each` for keepAll, that lets go of the job of each piece (named by `store(item)`) once it is here. Only when its file could
 * not come just now, or the owner pressed stop, does the job stay: the next make reads the piece from there, where asking
 * again would pay again. One fal has no more, or that came and is of no use, is asked for again as always.
 */
const lettingGo = (ws, { results, store, signal = null }, each) => async (item, index) => {
  let stays = !results[index]?.ok;
  try {
    await each(item, index);
  } catch (error) {
    stays ||= Boolean(error?.passing || signal?.aborted);
    throw error;
  } finally {
    if (!stays) letGo(ws, store(item));
  }
};

/**
 * The name a piece is asked of fal under on the server. fal starts a name once, whoever asks: the same scene of two people,
 * or of two businesses of one, are two pieces.
 */
function nameFor(ws) {
  const whose = createHash('sha256').update(`${cloud().person}/${ws}`).digest('hex').slice(0, 12);
  return (store, attempt) => submissionKey(`${whose}-${store}`, attempt);
}

/**
 * Runs pieces on fal named by their storage key (`{ endpoint, input, store }`), each under its attempt (runAttempts). The
 * job of one that is made is let go by whoever asked, once the piece is here (lettingGo).
 */
async function runPieces(fal, ws, requests, options = {}) {
  // Whose they are at fal is kept with each: only that account can say later what became of it.
  const account = (await fal.account?.()) ?? null;
  const { attempts, jobs, sent, maybe = {} } = attemptsOf(ws);
  const put = (map, store, value) => {
    if (value === null) delete map[store];
    else map[store] = value;
  };
  const priceOf = (store) => requests.find((one) => one.store === store)?.about?.usd;
  // Sent before under the same name and never answered: what fal says of this sending says nothing of that one.
  const doubted = new Set(Object.keys(maybe));
  const answers = await runAttempts(fal, requests, {
    attempts,
    jobs,
    sent,
    onAttempt: (store, attempt) => saveAttempts(ws, (now) => put(now.attempts, store, attempt)),
    onJob: (store, job) =>
      saveAttempts(ws, (now) => {
        put(now.jobs, store, job);
        if (job && now.stopped) delete now.stopped[store];
      }),
    onSent: (store, attempt) =>
      saveAttempts(ws, (now) => {
        const name = `${store}/${attempt ?? now.sent[store] ?? 0}`;
        if (Number.isFinite(priceOf(store)) && !doubted.has(name)) mayHavePaid(now, name, attempt === null ? null : priceOf(store));
        put(now.sent, store, attempt);
      }),
    account,
    hold: true,
    ...(cloud() ? { careful: true, name: nameFor(ws) } : {}),
    ...options,
  });
  // One in doubt that was there after all goes on the ledger now.
  const here = requests.filter((_, index) => answers[index]?.ok).map(({ store }) => `${store}/${attempts[store] ?? 0}`).filter((name) => doubted.has(name));
  if (here.length) saveAttempts(ws, (now) => here.forEach((name) => mayHavePaid(now, name, null)));
  return answers;
}

/** The first of each piece (`by` its storage key): two lines with the same words are one piece, made and paid once. */
const once = (items, by) => items.filter((item, index) => items.findIndex((other) => by(other) === by(item)) === index);

/**
 * Keeps every piece fal finished, whatever became of the others (`each(item, index)` keeps one and counts its cost),
 * then says what failed: a job billed and finished is never left behind because one before it failed.
 */
export async function keepAll(items, each, signal = null) {
  const failed = [];
  for (const [index, item] of items.entries()) {
    try {
      await each(item, index);
    } catch (error) {
      if (signal?.aborted) throw error;
      failed.push(String(error?.message ?? error).split('\n')[0]);
    }
  }
  if (!failed.length) return;
  if (failed.length === 1) throw new UserError(failed[0]);
  throw new UserError(`${failed[0]} ${failed.length - 1} more ${failed.length === 2 ? 'piece' : 'pieces'} could not be made either. Everything else fal finished is kept and counted.`);
}

/** Keeps what fal made for one job under the job's key, and counts what it cost. */
async function keep(job, answer, ws, spend) {
  const named = { voice: 'a voice take', still: 'the presenter', image: 'an image', music: 'the music' };
  if (!answer?.ok) throw new UserError(`fal could not make ${job.kind === 'voice' ? `the voice take for “${job.input.text.slice(0, 60)}”` : named[job.kind]}: ${answer?.error ?? 'no answer'}`);
  const url = job.kind === 'voice' || job.kind === 'music' ? answer.result?.audio?.url : answer.result?.images?.[0]?.url;
  if (typeof url !== 'string') throw new UserError(`fal finished ${named[job.kind]} without a file.`);
  const file = asset(ws, job.kind, job.key, EXT[job.kind]);
  await download(url, `${file}.part`);
  if (job.kind === 'voice') {
    const info = await probe(`${file}.part`);
    const timed = wordTimes(answer.result.timestamps);
    writeJson(asset(ws, 'voice', job.key, 'json'), { text: job.input.text, seconds: round(info.seconds, 3), words: timed.length ? timed : evenWords(job.input.text, info.seconds) });
    spend((job.input.text.length / 1000) * (prices.values[MODELS.voice]?.price ?? 0.08), 'voice', job.id);
  } else if (job.kind === 'music') {
    spend(musicCostOf(job.model ?? musicModel(null).id, null, prices.values), 'music');
  } else {
    spend(pictureCost(job.endpoint, { prices: prices.values, imageCost: prices.image }), job.kind);
  }
  copyFileSync(`${file}.part`, file);
  discard(`${file}.part`);
}

/**
 * The opening line in another voice, to hear it before choosing. It is a voice take like any other, kept
 * under the same key the plan would use, so choosing that voice afterwards does not pay for it twice.
 * Returns the key the page plays it by.
 */
export async function sampleVoice(name, ws = currentWorkspace()) {
  const plan = readPlan(ws)?.plan;
  if (!plan?.hooks.length) throw new UserError('Plan the ad first.');
  // 'local' is the owner's voice made on this Mac: the opening's own take, made for nothing and kept for the make.
  if (name === 'local') {
    if (!localVoice(plan)) throw new UserError('Choose your voice on this Mac first.');
    const tools = await videoTools();
    if (!tools.ok) throw new UserError(`${tools.problem} OpenAdStudio measures the take with ffmpeg: install it (brew install ffmpeg) and try again.`);
    const job = firstJobs(plan, [plan.hooks[0].id]).find((item) => item.kind === 'voice' && item.id === plan.hooks[0].id);
    if (!existsSync(asset(ws, 'voice', job.key, 'mp3'))) await sayJobs(plan, [job], ws);
    return job.key;
  }
  // 'own' is the owner's voice: the opening in the plan's voice, turned into theirs from the sound of their clip.
  const own = name === 'own';
  const clip = plan.presenter?.clip ?? null;
  if (own && !(clip && existsSync(asset(ws, 'base', clip, 'wav')))) throw new UserError('Add a clip of you where you can be heard: your voice is taken from it.');
  if (!own && !VOICES.includes(name)) throw new UserError('That voice is not one OpenAdStudio has.');
  const line = plan.hooks[0];
  const input = voiceInput(own ? plan : { ...plan, voice: { name } }, line.say, takeOf(plan, `voice:${line.id}`));
  const job = { kind: 'voice', id: line.id, endpoint: MODELS.voice, input, key: jobKey(MODELS.voice, input) };
  const wanted = own ? ownVoiceKey(clip, job.key) : job.key;
  if (!existsSync(asset(ws, 'voice', wanted, 'mp3'))) {
    const tools = await videoTools();
    if (!tools.ok) throw new UserError(`${tools.problem} OpenAdStudio measures the take with ffmpeg: install it (brew install ffmpeg) and try again.`);
    mkdirSync(assetsDir(ws), { recursive: true, mode: 0o700 });
    await withFal(async (fal) => {
      if (!existsSync(asset(ws, 'voice', job.key, 'mp3'))) {
        const results = await runPieces(fal, ws, [{ endpoint: job.endpoint, input: job.input, store: job.key }]);
        await lettingGo(ws, { results, store: () => job.key }, () => keep(job, results[0], ws, (usd, kind) => recordPaid(ws, { usd, kind: `${kind} sample` })))(job, 0);
      }
      if (own) await ownVoices([job], clip, ws, { fal, spend: (usd, kind) => recordPaid(ws, { usd, kind: `${kind} sample` }) });
    });
  }
  return wanted;
}

/** Turns voice takes into the owner's voice. The words keep their times: the conversion keeps the rhythm of the take. */
async function ownVoices(jobs, clip, ws, { fal, signal = null, spend }) {
  const sample = asset(ws, 'base', clip, 'wav');
  if (!existsSync(sample)) throw new UserError('Your clip has no voice to copy. Choose one of the voices, or add a clip where you can be heard.');
  const target = await fal.upload(sample, 'audio/wav');
  const requests = [];
  for (const job of jobs) {
    const source = await fal.upload(asset(ws, 'voice', job.key, 'mp3'), 'audio/mpeg');
    requests.push({ endpoint: OWN_VOICE.endpoint, input: { source_audio_url: source, target_voice_audio_url: target }, store: ownVoiceKey(clip, job.key) });
  }
  const results = await runPieces(fal, ws, requests, { signal });
  await keepAll(jobs, lettingGo(ws, { results, store: (job) => ownVoiceKey(clip, job.key), signal }, async (job, index) => {
    const answer = results[index];
    const url = answer?.ok ? answer.result?.audio?.url : null;
    if (typeof url !== 'string') throw new UserError(`fal could not say “${job.input.text.slice(0, 60)}” in your voice: ${answer?.error ?? 'no file'}`);
    const key = ownVoiceKey(clip, job.key);
    const file = asset(ws, 'voice', key, 'mp3');
    await download(url, `${file}.part`);
    await ffmpeg(['-i', `${file}.part`, '-vn', '-ac', '1', '-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '192k', '-f', 'mp3', `${file}.cut`], { signal, timeoutMs: 60_000 });
    const said = readJson(asset(ws, 'voice', job.key, 'json'));
    const info = await probe(`${file}.cut`);
    writeJson(asset(ws, 'voice', key, 'json'), { text: job.input.text, seconds: round(info.seconds, 3), words: said.words, own: true });
    spend((said.seconds / 60) * OWN_VOICE.usd_per_minute, 'own voice', job.id);
    moveFile(`${file}.cut`, file);
    discard(`${file}.part`);
  }), signal);
}

async function generateOwnVoice(plan, ws, { fal, emit, signal, spend, only = null }) {
  const { have, ownVoiceKeys, jobs } = inventory(plan, ws, only);
  const due = once(jobs.filter((job) => job.kind === 'voice' && ownVoiceKeys[job.id] && !have.has(ownVoiceKeys[job.id])), (job) => ownVoiceKeys[job.id]);
  if (!due.length) return;
  emit(`Saying ${due.length} ${due.length === 1 ? 'line' : 'lines'} in your voice.`);
  await ownVoices(due, plan.presenter.clip, ws, { fal, signal, spend });
}

/**
 * Says the lines of `jobs` (local voice jobs, firstJobs) in the owner's voice on this Mac (localvoice.mjs), and keeps
 * each take as the voice model's are kept: `voice-<key>.mp3` with its `.json` (`seconds`, `words` timed by the aligner,
 * else spread evenly). Free: nothing is spent or written to the ledger. Every take made is kept before a failure is told.
 */
async function sayJobs(plan, jobs, ws, { signal = null } = {}) {
  if (!jobs.length) return;
  const ref = refFiles(ws, plan.voice.ref);
  if (!existsSync(ref.audio) || !existsSync(ref.text)) throw new UserError('The sample of your voice is not on this computer any more. Pick it again, or choose one of the other voices.');
  mkdirSync(assetsDir(ws), { recursive: true, mode: 0o700 });
  const wav = (job) => join(assetsDir(ws), `.say-${job.key}.wav`);
  try {
    const said = await sayLocally(
      jobs.map((job) => ({ text: job.input.text, seed: job.input.seed, out: wav(job), ...takeBounds(job.input.text) })),
      { ref, lang: plan.language, signal }
    );
    await keepAll(jobs, async (job, index) => {
      const answer = said[index];
      if (!answer?.ok || !existsSync(wav(job))) throw new UserError(`Your voice on this Mac could not say “${job.input.text.slice(0, 60)}”: ${answer?.error ?? 'no sound'}. Try a new take, or reword the line.`);
      const file = asset(ws, 'voice', job.key, 'mp3');
      await ffmpeg(['-i', wav(job), '-vn', '-ac', '1', '-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '192k', '-f', 'mp3', `${file}.cut`], { signal, timeoutMs: 60_000 });
      const info = await probe(`${file}.cut`);
      const timed = alignedWords(job.input.text, answer.words, info.seconds);
      writeJson(asset(ws, 'voice', job.key, 'json'), { text: job.input.text, seconds: round(info.seconds, 3), words: timed ?? evenWords(job.input.text, info.seconds), local: true, seed: answer.seed ?? job.input.seed, aligned: Boolean(timed) });
      moveFile(`${file}.cut`, file);
    }, signal);
  } finally {
    for (const job of jobs) discard(wav(job));
  }
}

/**
 * Before a free draft: the takes in the owner's voice made on this Mac that it still needs, made here (they are free
 * and never touch fal), so the draft is not mute. Answers the one line the draft then says when some stay silent (the
 * voice not installed, or a line it could not say), else null; `waiting` when it was for want of the voice, so the
 * draft is cut again once it is installed (draftsOf). A stop still stops the draft.
 */
async function draftLocalVoice(plan, ws, only, { emit, signal }) {
  if (!localVoice(plan)) return null;
  const mac = localVoiceStatus();
  if (mac.status === 'installing') return { line: 'Your voice is still being installed on this Mac, so its lines are silent in this draft.', waiting: true };
  if (mac.status !== 'ready') return { line: 'Your voice is not installed on this Mac, so its lines are silent in this draft. Install it under Connections.', waiting: true };
  try {
    await generateLocalVoice(plan, ws, { emit, signal, only });
    return null;
  } catch (error) {
    if (signal?.aborted) throw error;
    return { line: `Some lines are silent in this draft. ${String(error?.message ?? error).split('\n')[0]}`, waiting: false };
  }
}

/** The takes in the owner's voice made on this Mac that `only` still needs (none for a plan that does not use it). */
async function generateLocalVoice(plan, ws, { emit, signal, only = null }) {
  if (!localVoice(plan)) return;
  const { jobs, have } = inventory(plan, ws, only);
  const due = once(jobs.filter((job) => job.local && !have.has(job.key)), (job) => job.key);
  if (!due.length) return;
  emit(`Saying ${due.length} ${due.length === 1 ? 'line' : 'lines'} in your voice, on this Mac.`);
  await sayJobs(plan, due, ws, { signal });
}

async function generateFirst(plan, ws, { fal, emit, signal, spend, only = null, kinds = null }) {
  const { jobs, have } = inventory(plan, ws, only);
  // A take in the owner's voice made on this Mac is never asked of fal (generateLocalVoice makes it).
  const own = jobs.filter((job) => !job.local && !have.has(job.key) && (!kinds || kinds.includes(job.kind)));
  // With the presenter's photograph, the other photographs of its casting (castDue): one of them is kept afterwards.
  const cast = own.some((job) => job.kind === 'still') ? castDue(plan, ws, only) : [];
  const due = once([...own, ...cast], (job) => job.key);
  if (!due.length) return { cast: false };
  const count = (kind) => due.filter((job) => job.kind === kind).length;
  const parts = [count('still') > 1 ? `${count('still')} photos of the presenter` : count('still') ? 'the presenter' : null, count('voice') ? `${count('voice')} voice ${count('voice') === 1 ? 'take' : 'takes'}` : null, count('image') ? `${count('image')} ${count('image') === 1 ? 'image' : 'images'}` : null, count('music') ? 'the music' : null].filter(Boolean);
  emit(`Generating ${parts.join(', ')} on fal.`);

  const results = await runPieces(fal, ws, due.map((job) => ({ endpoint: job.endpoint, input: job.input, store: job.key })), { signal });
  await keepAll(due, lettingGo(ws, { results, store: (job) => job.key, signal }, (job, index) => keep(job, results[index], ws, spend)), signal);
  return { cast: cast.length > 0 };
}

/**
 * After a casting: the brain keeps the photograph that looks least generated (cast.mjs), and the plan is given that
 * face the way the owner gives it one made before (patchPlan `face`), so its photograph is the plan's own. The other
 * candidates stay with the faces kept, free to choose. Written down in `creative/cast.json` for the page. Answers the
 * plan to go on with. When the brain cannot be asked the first one stays, and the make goes on.
 */
async function chooseCast(plan, ws, { emit, signal, ask }) {
  const made = castJobs(plan, plan.hooks.map((hook) => hook.id)).filter((job) => existsSync(asset(ws, 'still', job.key, 'jpg')));
  if (made.length < 2) return plan;
  emit(`Choosing the most natural of the ${made.length} photos.`);
  const lines = presenterLines(plan, plan.hooks.map((hook) => hook.id)).map((line) => line.say);
  const choice = await pickFace(made.map((job) => asset(ws, 'still', job.key, 'jpg')), { ws, look: bareLook(plan.presenter.look), lines, signal, ...(ask ? { ask } : {}) });
  const kept = made[choice.index] ?? made[0];
  // The candidates are written down with the faces, each with the description that asked for it, before one is
  // chosen by its key.
  const known = new Set(keptFaces(ws).map((item) => item.key));
  const fresh = made.filter((job) => !known.has(job.key)).map((job) => ({ key: job.key, ...job.face, at: new Date().toISOString() }));
  if (fresh.length) writeJson(facesFile(ws), [...keptFaces(ws), ...fresh].slice(-FACES.kept));
  const cast = { at: new Date().toISOString(), candidates: made.map((job) => job.key), pick: kept.key, by: choice.by, why: choice.why ?? null };
  writeJson(castFile(ws), cast);
  if (kept.key === made[0].key) return plan;
  patchPlan({ face: kept.key }, ws);
  const next = readPlan(ws)?.plan ?? plan;
  // A person of the other sex was kept: the voice went with them (editPlan), and the page says so.
  if (next.voice?.name !== plan.voice?.name) writeJson(castFile(ws), { ...cast, voice: next.voice.name });
  return next;
}

/** The last casting, for the page, while the face it kept is the plan's: how many photographs, who chose and why. */
function castOf(plan, ws) {
  const cast = readJson(castFile(ws));
  const now = castFace(plan);
  if (!cast || !now || typeof cast.pick !== 'string' || !Array.isArray(cast.candidates) || cast.pick !== faceKey(now)) return null;
  return { count: cast.candidates.length, by: cast.by === 'brain' ? 'brain' : 'first', why: typeof cast.why === 'string' ? cast.why.slice(0, 300) : null, ...(VOICES.includes(cast.voice) && cast.voice === plan.voice?.name ? { voice: cast.voice } : {}) };
}

async function generatePresenter(plan, ws, { fal, emit, signal, spend, cap, spent, only = null }) {
  const { have, lipsyncKeys, voiceKeys, stillKey } = inventory(plan, ws, only);
  const due = once(presenterLines(plan, only).filter((line) => !have.has(lipsyncKeys[line.id])), (line) => lipsyncKeys[line.id]);
  if (!due.length) return;
  const model = presenterModel(plan);
  const clip = plan.presenter.clip ?? null;
  const takes = due.map((line) => {
    const voiceKey = voiceKeys[line.id];
    const meta = readJson(asset(ws, 'voice', voiceKey, 'json'));
    // The closing said to camera is filmed for its whole shot (lineSeconds); every other line as before.
    const seconds = lineSeconds(plan, line, meta, model);
    if (model.max_seconds && seconds > model.max_seconds) throw new UserError(`“${line.say.slice(0, 60)}” takes ${seconds.toFixed(1)} seconds to say, and ${model.name} films ${model.max_seconds} at most. Shorten the line, or choose another model.`);
    return { line, voiceKey, seconds };
  });
  const cost = takes.reduce((sum, take) => sum + clipCost(model, take.seconds), 0);
  // The takes are real now, so this is the real figure: it must still fit what the user approved.
  if (spent() + cost > cap + 0.01) throw new UserError(`The presenter clips would bring this to about $${(spent() + cost).toFixed(2)}, over the $${cap.toFixed(2)} you approved. Approve the new estimate to go on.`);

  emit(`Filming ${due.length} presenter ${due.length === 1 ? 'clip' : 'clips'} on fal with ${model.name} (${round(takes.reduce((sum, take) => sum + take.seconds, 0), 1)} s in all). This is the slow part.`);
  const stillUrl = clip ? null : await fal.upload(asset(ws, 'still', stillKey, 'jpg'), 'image/jpeg');
  const base = clip ? asset(ws, 'base', clip, 'mp4') : null;
  const baseSeconds = clip ? (await probe(base)).seconds : 0;
  // Each line starts at another moment of the owner's clip, always the same one for that line, so no two shots look alike.
  const order = spokenLines(plan, plan.hooks.map((hook) => hook.id)).map((line) => line.id);
  const requests = [];
  for (const take of takes) {
    const wav = join(workDir(ws), `lip-${take.voiceKey}.wav`);
    // The speech sits a moment into the sound and is followed by silence: the model needs both, and at least five seconds.
    await ffmpeg(
      ['-i', asset(ws, 'voice', take.voiceKey, 'mp3'), '-af', `adelay=${Math.round(LIPSYNC.speechAt * 1000)}:all=1,apad=whole_dur=${take.seconds}`, '-t', String(take.seconds), '-ar', '44100', '-ac', '1', '-c:a', 'pcm_s16le', wav],
      { signal, timeoutMs: 60_000 }
    );
    const audioUrl = await fal.upload(wav, 'audio/wav');
    let input;
    if (clip) {
      const room = Math.max(0, baseSeconds - take.seconds - 0.3);
      const at = room ? round((Math.max(0, order.indexOf(take.line.id)) * 2.9) % room, 1) : 0;
      const piece = join(workDir(ws), `base-${lipsyncKeys[take.line.id]}.mp4`);
      await ffmpeg(['-ss', at.toFixed(2), '-i', base, '-t', String(take.seconds), '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-pix_fmt', 'yuv420p', piece], { signal, timeoutMs: 2 * 60_000 });
      const videoUrl = await fal.upload(piece, 'video/mp4');
      input = presenterInput(model, { video: videoUrl, audio: audioUrl, motion: take.line.motion });
    } else input = presenterInput(model, { still: stillUrl, audio: audioUrl, motion: take.line.motion });
    requests.push({ endpoint: model.endpoint, input, store: lipsyncKeys[take.line.id] });
  }
  const results = await runPieces(fal, ws, requests, { signal, onWait: () => {} });
  await keepAll(takes, lettingGo(ws, { results, store: (take) => lipsyncKeys[take.line.id], signal }, async (take, index) => {
    const answer = results[index];
    const url = answer?.ok ? answer.result?.video?.url : null;
    if (typeof url !== 'string') throw new UserError(`fal could not film the presenter saying “${take.line.say.slice(0, 60)}”: ${answer?.error ?? 'no file'}`);
    const file = asset(ws, 'presenter', lipsyncKeys[take.line.id], 'mp4');
    await download(url, `${file}.part`);
    copyFileSync(`${file}.part`, file);
    discard(`${file}.part`);
    spend(clipCost(model, take.seconds), 'clip', take.line.id);
  }), signal);
}

// ---------------------------------------------------------------- cutting

/**
 * The colours every picture is written in, and said to be in: BT.709 at TV range. Shots are put together in RGB and
 * turned into video once, at the end of their filter (`TO_VIDEO`), so shots joined end to end are read alike and the
 * field is the same colour in all of them. `TAGS` only says it, for frames that are already in it.
 */
const TAGS = 'setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=bt709';
const TO_VIDEO = `scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,${TAGS}`;
const ENCODE = ['-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14', '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-r', String(CANVAS.fps), '-video_track_timescale', '24000'];

/** A colour of the look as ffmpeg writes it. */
const hex = (colour) => `0x${String(colour).replace('#', '')}`;

/**
 * Pictures that are the same on every frame (masks, edges, the ring, the tile) are drawn once by ffmpeg and kept in
 * the work folder under their numbers, so every shot and version that needs the same one reuses it.
 */
async function drawnOnce(work, name, filter, { size, signal }) {
  if (existsSync(join(work, name))) return name;
  await ffmpeg(['-f', 'lavfi', '-i', `color=c=black:s=${size.width}x${size.height}:d=1`, '-vf', filter, '-frames:v', '1', `part-${name}`], { signal, cwd: work, timeoutMs: 60_000 });
  moveFile(join(work, `part-${name}`), join(work, name));
  return name;
}

/** How much of a pixel at X, Y a rounded box covers, 0 to 1, as a geq expression (soft by half a pixel). */
const inBox = ({ x, y, w, h }, r) => {
  const n = (value) => String(round(value, 2));
  return `clip(${n(r)}-hypot(max(max(${n(x + r)}-X,X-${n(x + w - r)}),0),max(max(${n(y + r)}-Y,Y-${n(y + h - r)}),0))+0.5,0,1)`;
};

/** The spotlight: white over the lit lines (recording px, rounded and feathered), black over the glass. */
const spotMask = (work, source, spot, options) => {
  const box = { x: Math.round(spot.x), y: Math.round(spot.y), w: Math.round(spot.w), h: Math.round(spot.h) };
  const radius = LOOK.spot.radius;
  return drawnOnce(work, `spot-${source.width}x${source.height}-${box.x}-${box.y}-${box.w}-${box.h}.png`, `format=gray,geq=lum='255*${inBox(box, radius)}',gblur=sigma=3`, { size: source, ...options });
};

/** The band's dark edges and its dark fall towards the bottom: ink with the alpha of each, for a band from `top`. */
const bandEdges = (work, top, options) => {
  const { ramp, fade } = LOOK.band;
  const W = CANVAS.width;
  const smooth = (p) => `(${p})*(${p})*(3-2*(${p}))`;
  const side = `max(${smooth(`clip((${ramp}-X)/${ramp},0,1)`)},${smooth(`clip((X-${W - 1 - ramp})/${ramp},0,1)`)})`;
  const fall = `${fade.amount}*${smooth(`clip((Y+${top}-${fade.from})/${fade.length},0,1)`)}`;
  const ink = parseInt(LOOK.ink.slice(1, 3), 16);
  return drawnOnce(work, `edges-${top}.png`, `format=rgba,geq=r=${ink}:g=${ink}:b=${ink}:a='255*max(${side},${fall})'`, { size: { width: W, height: CANVAS.height - top }, ...options });
};

/** The person's round window: a soft disc to cut the face with, and the white disc behind it that shows as the ring. */
const disc = (work, size, options) => drawnOnce(work, `disc-${size}.png`, `format=gray,geq=lum='255*clip(${size / 2}-hypot(X-${(size - 1) / 2},Y-${(size - 1) / 2})+0.5,0,1)'`, { size: { width: size, height: size }, ...options });
const ring = (work, size, options) => drawnOnce(work, `ring-${size}.png`, `format=rgba,geq=r=255:g=255:b=255:a='255*clip(${size / 2}-hypot(X-${(size - 1) / 2},Y-${(size - 1) / 2})+0.5,0,1)'`, { size: { width: size, height: size }, ...options });

/** The logo's tile: white, ink outline, hard ink shadow down and right. */
const tileFrame = (work, options) => {
  const { size, radius, outline, shadow } = LOOK.tile;
  const whole = size + shadow;
  const tile = inBox({ x: 0, y: 0, w: size, h: size }, radius);
  const fill = inBox({ x: outline, y: outline, w: size - 2 * outline, h: size - 2 * outline }, radius - outline);
  const cast = inBox({ x: shadow, y: shadow, w: size, h: size }, radius);
  const ink = parseInt(LOOK.ink.slice(1, 3), 16);
  const level = `${ink}+${255 - ink}*${fill}`;
  return drawnOnce(work, `tile-${size}-${radius}-${outline}-${shadow}.png`, `format=rgba,geq=r='${level}':g='${level}':b='${level}':a='255*max(${tile},${cast})'`, { size: { width: whole, height: whole }, ...options });
};

/** One grey frame of a recording (or a picture) at `at`, at its own size up to 1920 a side, for the reading of its lines. */
async function greyFrame(file, at, { signal }) {
  const info = await probe(file);
  const side = Math.max(info.width, info.height);
  const k = side > 1920 ? 1920 / side : 1;
  const width = even(info.width * k);
  const height = even(info.height * k);
  const seek = info.still ? [] : ['-ss', Math.max(0, Math.min(at, (info.seconds || at + 1) - 0.05)).toFixed(3)];
  const { stdout } = await ffmpeg([...seek, '-i', file, '-map', '0:V:0', '-frames:v', '1', '-vf', `scale=${width}:${height}:flags=area,format=gray`, '-f', 'rawvideo', '-'], { signal, binary: true, timeoutMs: 60_000 });
  return stdout?.length >= width * height ? { gray: stdout, width, height } : null;
}

/** Where two boxes (fractions) overlap, or null. */
const common = (one, other) => {
  const x = Math.max(one.x, other.x);
  const y = Math.max(one.y, other.y);
  const w = Math.min(one.x + one.w, other.x + other.w) - x;
  const h = Math.min(one.y + one.h, other.y + other.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
};

/** The smallest box (fractions) that holds both. */
const union = (one, other) => {
  if (!one || !other) return one ?? other ?? null;
  const x = Math.min(one.x, other.x);
  const y = Math.min(one.y, other.y);
  return { x, y, w: Math.max(one.x + one.w, other.x + other.w) - x, h: Math.max(one.y + one.h, other.y + other.h) - y };
};

/** A grey frame of a recording, read once per cut (`context.greys`), with its text lines in recording px. */
async function frameAt(path, at, source, context) {
  context.greys ??= new Map();
  const key = `${path}|${round(at, 3)}`;
  if (!context.greys.has(key)) {
    const picture = await greyFrame(path, at, context);
    const k = picture ? source.height / picture.height : 1;
    // Each line with the height of its small letters and where its words start and end, for framing it to be read
    // (creative.mjs readingView); `found` keeps them at the size the frame was read, for reading their words (ocr).
    const found = picture ? textLines(picture.gray, picture.width, picture.height) : [];
    const lines = found.map((line) => ({ x: line.x * k, y: line.y * k, w: line.w * k, h: line.h * k, xh: line.xh * k, words: columnsOf(picture.gray, picture.width, picture.height, line).words.map(([start, end]) => [start * k, end * k]) }));
    context.greys.set(key, picture && { ...picture, at, found, lines });
  }
  return context.greys.get(key);
}

/**
 * Where what is found in a recording is kept (a mark snapped to its ink, a figure read): beside the pieces, under the
 * file's fingerprint, the moment, the box and the rules that found it (FINDER), so each is worked out once and every
 * later cut and preview reuses it, until those rules change.
 */
const foundFile = (ws, kind, input) => asset(ws, kind, jobKey(kind, { ...input, rules: FINDER }), 'json');

/**
 * A mark the planner set, snapped to the ink it covers at the moment it lands (snapToInk), once (see foundFile). A snap
 * that strays from the box (snappedMark), or a frame that cannot be read, leaves the planner's box.
 */
async function inkOf(path, fingerprint, at, box, source, context) {
  const asked = { x: box.x, y: box.y, w: box.w, h: box.h };
  const name = foundFile(context.ws, 'ink', { file: fingerprint, at: round(at, 2), box: asked });
  const kept = readJson(name);
  if (kept?.rect) return kept.rect;
  let snapped;
  try {
    snapped = await snapToInk(path, at, asked, { signal: context.signal });
  } catch (error) {
    if (context.signal?.aborted) throw error;
    return asked;
  }
  const rect = snappedMark(asked, snapped, source);
  writeJson(name, { rect });
  return rect;
}

/**
 * Where the figure of a result (`figure`, from its title: "1,922 views") is written in the recording at `at`, near
 * what the shot is about (`near`, fractions), as a mark: read with ffmpeg's `ocr` when this ffmpeg has it, and only
 * when its words are read for sure (screen.mjs figureBox). Kept like a snapped mark (an ffmpeg without `ocr` keeps
 * nothing, so one that has it reads it later); null when it is not found, and then the shot has no mark (never one
 * in the wrong place).
 */
async function figureMark(path, fingerprint, at, near, figure, { source, light }, context) {
  const name = foundFile(context.ws, 'figure', { file: fingerprint, at: round(at, 2), near, figure: figure.word, unit: figure.unit ?? null });
  const kept = readJson(name);
  if (kept) return kept.mark ?? null;
  const tools = await videoTools();
  if (!tools.ocr) return null;
  const picture = await frameAt(path, at, source, context);
  if (!picture) return null;
  const box = near ?? { x: 0, y: 0, w: 1, h: 1 };
  const k = picture.height / source.height;
  // The lines of the frame (at the size it was read) that are in or touch what the shot is about.
  const lines = textLines(picture.gray, picture.width, picture.height).filter((line) => line.y + line.h > box.y * picture.height && line.y < (box.y + box.h) * picture.height && line.x < (box.x + box.w) * picture.width && line.x + line.w > box.x * picture.width);
  // An ffmpeg that lists `ocr` may still fail to run it (Tesseract without its language data): no reading, no mark,
  // and the version is cut all the same. Only a stop is passed on.
  let texts = null;
  try {
    texts = await readLines(path, at, lines, { size: { width: picture.width, height: picture.height }, light, dir: context.work, signal: context.signal });
  } catch (error) {
    if (context.signal?.aborted) throw error;
  }
  const found = texts && figureBox(lines.map((line, index) => ({ ...line, ...columnsOf(picture.gray, picture.width, picture.height, line), text: texts[index] })), figure.word, { unit: figure.unit, near: { x: (box.x + box.w / 2) * picture.width, y: (box.y + box.h / 2) * picture.height } });
  // The room around it in recording px: the highlighter's box stops short of the ink beside it.
  const px = (value) => (Number.isFinite(value) ? (value * source.width) / picture.width : null);
  const mark = found ? { x: found.x / picture.width, y: found.y / picture.height, w: found.w / picture.width, h: found.h / picture.height, room: { left: px(found.room.left), right: px(found.room.right) } } : null;
  // A reading that failed (texts null) is not kept: the next cut tries again.
  if (texts) writeJson(name, { mark, k });
  return mark;
}

/**
 * What each text line of a frame says (`picture` as frameAt reads it), read with ffmpeg's `ocr` once and kept like a
 * found mark: the camera keeps lines in another language out of the frame (notes I7 5). Null when this ffmpeg cannot
 * read text, or the reading failed (then it is tried again next time).
 */
async function linesSaid(path, fingerprint, picture, { light }, context) {
  const name = foundFile(context.ws, 'lines', { file: fingerprint, at: round(picture.at, 2), count: picture.found.length });
  const kept = readJson(name);
  if (Array.isArray(kept?.texts)) return kept.texts;
  const tools = await videoTools();
  if (!tools.ocr || !picture.found.length) return null;
  let texts = null;
  try {
    texts = await readLines(path, picture.at, picture.found, { size: { width: picture.width, height: picture.height }, light, dir: context.work, signal: context.signal });
  } catch (error) {
    if (context.signal?.aborted) throw error;
  }
  if (Array.isArray(texts)) writeJson(name, { texts });
  return texts;
}

/** A shot's figure as the highlighter looks for it: the number of its title and the word after it ("1,922 views"). */
function figureOfShow(show) {
  const figure = figureIn(show);
  if (!figure) return null;
  const all = String(show).trim().split(/\s+/);
  const at = all.findIndex((word) => /\d/.test(word));
  const unit = all[at + 1] && !/\d/.test(all[at + 1]) ? all[at + 1].replace(/[,.;:!?]+$/, '') : null;
  return { word: figure.word, unit };
}

/**
 * The camera of one recording shot, with its mark where the recording has it (notes I1b 5): the planned mark snapped
 * to the ink it covers when it lands, or, on a result whose plan marks nothing, the figure of its title found in the
 * recording. The cut and the preview both aim with it, so the preview frames what the cut will. `figure` is the result's
 * figure (figureOfShow) or null, `after` the earliest a figure is looked for. Answers the visual as framed (`plan`, with
 * the mark found), its camera (shotCamera) and the room around a figure (for markBox).
 */
async function aimCamera(visual, { file, seconds, words = [], framed = LOOK.band.top, shot = 'This shot', figure = null, after = 0, hold, tight = false, follows = false }, context) {
  const path = join(footageDir(context.ws), visual.file);
  const stat = statSync(path);
  const fingerprint = [visual.file, stat.size, Math.round(stat.mtimeMs)];
  const source = { width: file.width, height: file.height };
  const play = file.kind === 'video' ? playback(visual, seconds) : null;
  const moment = (at) => (play ? recordedAt(play, at) : 0);
  const light = Boolean(file.screen?.light);
  let lines = null;
  const language = context.plan?.language ?? null;
  let thenLines = null;
  const aim = (plan) => shotCamera(plan, { file, seconds, words, framed, shot, hold, lines, thenLines, language, tight, follows });

  let plan = visual;
  let camera = aim(plan);
  // The text lines of the frame the camera first settles on, so a view narrowed to be read starts at the first of them,
  // and the line it is about is framed to be read at phone size, clear of lines in another language (notes I7 4, 5).
  if (camera.letters || file.kind === 'video') {
    const picture = await frameAt(path, moment(cameraStays(camera.keys, seconds).stays[0]?.from ?? 0), source, context);
    const said = async (one) => {
      const texts = await linesSaid(path, fingerprint, one, { light }, context);
      return one.lines.map((line, index) => ({ ...line, ...(texts?.[index] ? { lang: languageOf(texts[index]), text: texts[index] } : {}) }));
    };
    if (picture?.lines?.length) {
      lines = await said(picture);
      camera = aim(plan);
    }
    // The second view, on the frame it settles on: what it shows may only be there by then (a dialog).
    const next = plan.then ? cameraStays(camera.keys, seconds).stays[1] : null;
    if (next) {
      const later = await frameAt(path, moment(next.from), source, context);
      if (later?.lines?.length) {
        thenLines = await said(later);
        camera = aim(plan);
      }
    }
  }
  let room = null;
  if (plan.mark && camera.mark) {
    // The planner's box, snapped to the ink it covers when it lands; the camera then frames what was snapped.
    // Then onto the whole words of its line, so the highlighter never ends inside one ('.../m|cp', notes I7 3).
    const inked = await inkOf(path, fingerprint, moment(camera.mark.at), plan.mark, source, context);
    const ink = markOnWords(inked, [...(lines ?? []), ...(thenLines ?? [])], source);
    const snapped = aim({ ...plan, mark: { ...ink, ...(plan.mark.on ? { on: plan.mark.on } : {}) } });
    if (snapped.mark) [plan, camera] = [{ ...plan, mark: { ...ink, ...(plan.mark.on ? { on: plan.mark.on } : {}) } }, snapped];
  } else if (!plan.mark && figure) {
    // A result whose title has a figure and whose plan marks nothing: the figure, where the recording shows it.
    const lands = cameraStays(camera.keys, seconds).stays[0]?.from ?? 0;
    const found = await figureMark(path, fingerprint, moment(Math.max(lands, after)), plan.focus, figure, { source, light }, context);
    // Said in the line, it lands as it is said, with its box in the caption.
    const said = words.find((word) => figure.word.replace(/\D+/g, '') === String(word.text).replace(/\D+/g, ''));
    const box = found && { x: found.x, y: found.y, w: found.w, h: found.h, ...(said ? { on: said.text } : {}) };
    const marked = box && aim({ ...plan, mark: box });
    if (marked?.mark) [plan, camera, room] = [{ ...plan, mark: box }, marked, found.room];
  }
  // A mark may not land before `after` (the band of an opening on the result is still rising): moved, or left out.
  const mark = markAfter(camera.mark, after, seconds);
  if (mark !== camera.mark) camera = { ...camera, mark };
  return { plan, camera, room, path, source, play, moment, light };
}

/**
 * One recording's band, with everything only the cut can know (notes I1b): the camera's path on the shot's clock
 * (`seconds` long, its line's `words` timed from its start) with its mark (aimCamera), the light on each view the
 * camera settles on (snapped to whole words), the text lines the band's top must fall between, and where the lit
 * lines end on the canvas. `framed` is the band's top the camera frames its views for; `after`, the earliest a mark may
 * land (the opening on the result shows its band from 0.95 s). Kept by its numbers in `context.bands`, so the versions
 * of one cut work each out once.
 */
async function recordingBand(visual, { seconds, words = [], framed = LOOK.band.top, shot = 'This shot', figure = null, after = 0, hold, tight = false, follows = false }, context) {
  const file = context.footage.find((item) => item.name === visual.file);
  const stat = statSync(join(footageDir(context.ws), visual.file));
  const key = JSON.stringify([[visual.file, stat.size, Math.round(stat.mtimeMs)], visual, round(seconds, 3), words.map((word) => [word.text, round(word.start, 3)]), framed, figure, after, hold ?? null, tight, follows]);
  context.bands ??= new Map();
  if (context.bands.has(key)) return context.bands.get(key);
  const { plan, camera, room, path, source, play, moment, light } = await aimCamera(visual, { file, seconds, words, framed, shot, figure, after, hold, tight, follows }, context);
  const mark = camera.mark;

  const { wide, stays } = cameraStays(camera.keys, seconds);
  // A close view framed for reading lights the line it reads (camera.spot), not the whole focus.
  const boxes = [camera.spot ?? plan.focus, camera.thenSpot ?? plan.then];
  const lights = [];
  const lines = [];
  const seen = new Set();
  const read = async (at) => {
    const picture = await frameAt(path, moment(at), source, context);
    if (picture && !seen.has(picture)) {
      seen.add(picture);
      lines.push(...picture.lines);
    }
    return picture;
  };
  for (const [index, stay] of stays.entries()) {
    // What the line is about, as far as the camera shows it: a focus larger than its view is lit where it is seen.
    const box = boxes[index] ? (common(boxes[index], stay.view) ?? boxes[index]) : null;
    let spot = null;
    for (const at of [stay.from, stay.to]) {
      const picture = await read(at);
      if (picture && box) spot = union(spot, snapRect(picture.gray, picture.width, picture.height, box));
    }
    if (!box) continue;
    spot ??= box;
    // The lit lines in recording px, with a little room around the words so the light does not end on a letter. Across,
    // under a third of a small letter when the line is read large: a word gap is not much more, and 10 px lit the "a"
    // of the next word (notes I7 3).
    const across = camera.reading ? Math.min(10, Math.round(camera.reading.xh * 0.3)) : 10;
    // The shot right after an opening opens within READING.follow of its close view (notes I9 7): its glass is there from
    // its first frame, as an opening's band's is, or the lines the window cuts stay crisp until it lands (review of I9).
    lights.push({ from: follows && index === 0 ? 0 : stay.from, to: stay.to, spot, views: [stay.view, stay.end], box: { x: Math.round(spot.x * source.width - across), y: Math.round(spot.y * source.height - 8), w: Math.round(spot.w * source.width + 2 * across), h: Math.round(spot.h * source.height + 16) } });
  }
  if (wide) await read(wide.to);
  const first = stays[0];
  const lit = lights[0] && first ? onBand(lights[0].spot, first.view, { source, top: framed, framed }) : null;
  // The person's window stays under what is lit in every view the camera settles on, a second one lower too.
  const bottom = litBottom(lights, { source, framed });
  const band = {
    file: visual.file,
    source,
    framed,
    play,
    light,
    camera: { keys: camera.keys, mark: mark && { ...mark, box: markBox(mark.rect, source, room), ...(plan.mark?.on ? { on: plan.mark.on } : {}) }, notes: camera.notes },
    letters: camera.letters ?? null,
    lights: lights.map(({ from, to, box }) => ({ from, to, box })),
    lines: lines.map((line) => ({ y: line.y, h: line.h })),
    held: heldViews(camera.keys, seconds),
    arrives: first?.from ?? 0,
    wide: Boolean(wide),
    lit,
    bottom,
  };
  context.bands.set(key, band);
  return band;
}

/** How a shot is named to whoever reads its notes: the opening, or its number after it. */
const shotName = (segment, plan) => (segment.hook ? 'The opening' : `Shot ${plan.beats.findIndex((beat) => beat.id === segment.id) + 1}`);

/** Whether a shot shows the result: the plan calls it one, or it is the shot an opening starts on. */
const showsResult = (segment, plan) => !segment.hook && (plan.beats.find((beat) => beat.id === segment.id)?.role === 'result' || resultShot(plan)?.id === segment.id);

/**
 * Where everything of one shot goes that the words must know too (the band's top, the camera with its mark, the
 * person's window), set on `segment.frame` before the picture and the words are made. `before` is the frame of the
 * shot before it, so the window only enters when it was not already there.
 */
async function frameOf(segment, context, before = null, { follows = false } = {}) {
  const layout = layoutOf(segment, { notice: context.notice });
  const plan = context.plan;
  if (layout.name === 'result') {
    // A glimpse of two seconds still opens wide and moves to its close view (LOOK 6): its close view need only stay
    // as long as its mark takes to draw and be seen (LEAD_HOLD).
    const lead = await recordingBand(segment.lead.visual, { seconds: segment.lead.frames / CANVAS.fps, framed: LOOK.result.band, shot: 'The start of the opening', figure: figureOfShow(segment.lead.show), after: LOOK.result.rise[1] + 0.1, hold: LEAD_HOLD, tight: true }, context);
    return { lead: { ...lead, band: bandTop({ held: lead.held, lines: lead.lines, source: lead.source, framed: lead.framed, lit: lead.lit }) } };
  }
  if (segment.open) {
    // An opening of stage I2 with a recording band (typed, compare, split, ask): the result shot's recording, framed by the
    // same camera and highlighter as the shot itself, on the band's own clock (it starts as the band rises).
    const open = segment.open;
    if (layout.band === null || layout.band === undefined || !open.band) return {};
    const asks = open.style === 'ask';
    const still = asks || open.style === 'split';
    const rises = still ? 0 : LOOK.typed.rise;
    const recording = await recordingBand(open.band.visual, { seconds: open.band.seconds, framed: layout.band, shot: 'The opening', figure: figureOfShow(open.band.show), after: asks ? 0 : rises + 0.1, hold: still ? undefined : LEAD_HOLD, tight: true }, context);
    // A question's answer is lit from frame 0 (notes I8 1): the highlighter already drawn on the figure. A recording on
    // which no figure was found to light shows the answer on its card instead (answerOnCard).
    if (asks && answerOnCard(open, recording.camera.mark)) return { card: true };
    const band = bandTop({ held: recording.held, lines: recording.lines, source: recording.source, framed: recording.framed, least: layout.least, lit: recording.lit });
    const shown = asks ? litFromStart(recording) : recording;
    // The shot after it that plays the same recording goes on from it (goesOnFrom).
    return { band, recording: { ...shown, top: band, offset: open.rise ?? 0 }, ...(asks && shown.camera.mark ? { asked: open.band.visual.file } : {}) };
  }
  if (layout.name !== 'words') return {};
  const visual = segment.visual;
  const words = shotWords(segment);
  // Right after a question whose answer was this recording, lit: on its close view, still lit, not wide again and lit a
  // second time (review of I8: the same figure lit twice in the first eight seconds, a grey wide view between).
  const goesOn = goesOnFrom(before, visual);
  // The shot right after an opening opens near its close view (`follows`, notes I9 7): a cut from the promise to a
  // wide, dim wall of small text loses the viewer the opening just won.
  const band = visual.kind === 'footage' ? await recordingBand(visual, { seconds: segment.seconds, words, framed: LOOK.band.top, shot: shotName(segment, plan), figure: showsResult(segment, plan) ? figureOfShow(segment.show) : null, tight: Boolean(segment.hook) || goesOn, follows: follows && !segment.hook }, context) : null;
  const recording = goesOn ? litFromStart(band) : band;
  // A window that goes on from the shot before never leaves and comes back (notes I11 4: it blinked between two
  // windowed shots): over a wide view, where the lower left is the recording still being read, it keeps to the words band.
  const goesOnWindow = segment.face === 'corner' && Boolean(before?.corner);
  const side = goesOnWindow && (before.corner.side === 'right' || recording?.wide) ? 'right' : null;
  const placed = placeBand(layout, { corner: segment.face === 'corner', spotBottom: recording?.bottom ?? null, camera: recording && { held: recording.held, source: recording.source, framed: recording.framed, lit: recording.lit }, lines: recording?.lines ?? [], pill: Boolean(shotSpeed(segment)), side });
  // The person's window enters once the camera is on what is read, never over the wide view (LOOK 6); after a shot
  // with a window it is there from the first frame.
  const corner = windowAfter(placed.corner, goesOnWindow ? before.corner : null, { wide: Boolean(recording?.wide), arrives: recording?.arrives ?? 0 });
  return { band: placed.band, recording: recording && { ...recording, top: placed.band }, corner };
}

/** A soft-edged white mask of `size`, fading to black over `feather` px along the sides named in `sides` (t, b, l, r). */
const featherMask = (work, size, sides, feather, options) => {
  const edge = (side, distance) => (sides.includes(side) ? `clip((${distance})/${feather},0,1)` : '1');
  const lum = `255*${edge('t', 'Y+0.5')}*${edge('b', `${size.height}-Y-0.5`)}*${edge('l', 'X+0.5')}*${edge('r', `${size.width}-X-0.5`)}`;
  return drawnOnce(work, `feather-${size.width}x${size.height}-${sides || 'none'}-${feather}.png`, `format=gray,geq=lum='${lum}'`, { size, ...options });
};

/** The highlighter's shape: a white rounded box (radius 9 recording px, LOOK 5) of the mark's size. */
const markMask = (work, box, options) => drawnOnce(work, `mark-${box.w}x${box.h}.png`, `format=gray,geq=lum='255*${inBox({ x: 0, y: 0, w: box.w, h: box.h }, Math.min(9, box.h / 2, box.w / 2))}'`, { size: { width: box.w, height: box.h }, ...options });

/** A colour of the look as its three channels, 0 to 255. */
const channels = (colour) => [1, 3, 5].map((at) => parseInt(String(colour).slice(at, at + 2), 16));

/**
 * The filter that turns a recording (at its own size, on the shot's clock, `[in]`) into the band (`[out]`), with its
 * inputs named by the caller: `masks` (one spotlight a light), `hl` (the highlighter's shape), `[edges]`. In order:
 * - the light (LOOK 3, 5): the recording is sharp while the camera opens wide; as it lands on a view, everything but
 *   the lit lines turns to glass (dimmed, softened) over 0.3 s, and back as it leaves for the next;
 * - the highlighter (LOOK 5): the figure's ink, thresholded, drawn in ink on a field-coloured rounded box, there whole
 *   from the frame its word's box lands on (notes I9 6);
 * - the camera: only the part of the recording the band ever shows goes through it. The keys' views are what the
 *   band shows, in recording px (a recording's are extended from its readable window to the whole band by bandRect);
 *   where that runs past the recording, the band shows ink, the recording's edge feathered into it, and the dark
 *   edges go on top.
 */
export async function bandFilter({ source, top, keys, lights = [], masks = [], mark = null, figure = true, hl = null, light = false, letters = null, field, work, signal }) {
  const { width: W, height: H } = source;
  const fps = CANVAS.fps;
  const band = { width: CANVAS.width, height: CANVAS.height - top };
  // The keys' views are what the band shows of the recording, in its px (see bandRect).
  const rects = keys.map((key) => key.view);
  const chain = [];
  // Dark glass only around a lit figure (`figure`: the shot's words say one, litFigure); where the shot's point is the
  // screen itself (a setup, the prompt typed, a line lit that is not a figure) the rest of it stays light and near
  // sharp (notes I11 8: those recordings read dim and blurred).
  // The figure's words decide it, highlighter or not (review of I11: a result shot whose mark was dropped lost its dark glass).
  const glass = figure ? LOOK.glass : { ...LOOK.glass, ...LOOK.glass.screen };
  const dim = glass.dim;
  const outs = ['sharp', ...(lights.length ? ['soft'] : []), ...(mark ? ['ink'] : [])];
  chain.push(`[in]format=gbrp,split=${outs.length}${outs.map((name) => `[${name}]`).join('')}`);
  let shown = 'sharp';
  if (lights.length) {
    // About 3 px of blur on the canvas at the closest view, more as the letters grow (`LOOK.glass.share` of their height
    // there): a view framed to be read makes the lines around it large, and they must stay texture (notes I7 4).
    const closest = Math.max(...rects.map((rect) => band.width / rect.w));
    const blur = Math.max(glass.blur, letters > 0 ? glass.share * letters * closest : 0);
    chain.push(`[soft]gblur=sigma=${round(Math.max(0.6, blur / closest), 2)},colorchannelmixer=rr=${dim}:gg=${dim}:bb=${dim}[glass]`);
    lights.forEach((one, index) => {
      const out = index < lights.length - 1 ? `,fade=t=out:st=${round(one.to, 3)}:d=${LOOK.spot.fade}` : '';
      // The glass comes in while the camera moves in, not once it has landed: the lines it passes on the way are cut
      // by the window's edge and must already be texture (notes I7 3, 'ach, 41 saves').
      const { st, d } = glassFade(one.from);
      chain.push(`[${masks[index]}]format=gray,negate${d > 0 ? `,fade=t=in:st=${st}:d=${d}` : ''}${out}[dark${index}]`);
    });
    const dark = lights.length > 1 ? lights.slice(1).reduce((sum, _, index) => {
      chain.push(`[${sum}][dark${index + 1}]blend=all_mode=addition[sum${index + 1}]`);
      return `sum${index + 1}`;
    }, 'dark0') : 'dark0';
    chain.push(`[${dark}]negate,format=gbrp[light]`, `[glass][sharp][light]maskedmerge[lit]`);
    shown = 'lit';
  }
  if (mark) {
    const { box } = mark;
    const [fr, fg, fb] = channels(field);
    const [ir, ig, ib] = channels(LOOK.ink);
    // How much of a pixel is the figure's ink: light letters on a dark screen, or dark ones on a light screen.
    const ink = light ? 'clip((203-val)/150,0,1)' : 'clip((val-52)/150,0,1)';
    const luma = 'colorchannelmixer=rr=0.2126:rg=0.7152:rb=0.0722:gr=0.2126:gg=0.7152:gb=0.0722:br=0.2126:bg=0.7152:bb=0.0722';
    // It comes in whole on the frame it lands, with its word's box: swiped across its figure, a frame cut the letters it
    // had not reached ('1,922 view|s', notes I9 6). A mark lit from the first frame (a question's answer) is there before it.
    const starts = mark.lit ? -1 : round(mark.at - LOOK.key.early, 3);
    chain.push(
      `[ink]crop=${box.w}:${box.h}:${box.x}:${box.y},${luma},lutrgb=r='${fr}+(${ir - fr})*${ink}':g='${fg}+(${ig - fg})*${ink}':b='${fb}+(${ib - fb})*${ink}',format=gbrap[inked]`,
      `[${hl}]format=gray,geq=lum='lum(X,Y)*gte(T,${starts})'[reveal]`,
      `[inked][reveal]alphamerge[marker]`,
      `[${shown}][marker]overlay=${box.x}:${box.y}:format=gbrp[marked]`
    );
    shown = 'marked';
  }
  // Only the part of the recording the band ever shows goes through the camera.
  const region = {
    x0: Math.floor(Math.min(...rects.map((rect) => rect.x))),
    y0: Math.floor(Math.min(...rects.map((rect) => rect.y))),
    x1: Math.ceil(Math.max(...rects.map((rect) => rect.x + rect.w))),
    y1: Math.ceil(Math.max(...rects.map((rect) => rect.y + rect.h))),
  };
  const inside = { x0: Math.max(0, region.x0), y0: Math.max(0, region.y0), x1: Math.min(W, region.x1), y1: Math.min(H, region.y1) };
  const rw = region.x1 - region.x0;
  const rh = region.y1 - region.y0;
  // No more detail than the band shows at the closest view, with a quarter to spare for the camera's resampling.
  const k = Math.min(1, (1.25 * band.width) / Math.min(...rects.map((rect) => rect.w)));
  const size = { width: even(rw * k), height: even(rh * k) };
  const local = (rect) => ({ x: (rect.x - region.x0) / rw, y: (rect.y - region.y0) / rh, w: rect.w / rw, h: rect.h / rh });
  const camera = perspectiveFilter(keys.map((key, index) => ({ ...key, view: local(rects[index]) })), { fps, source: size, window: band });
  const crop = `crop=${inside.x1 - inside.x0}:${inside.y1 - inside.y0}:${inside.x0}:${inside.y0}`;
  const sides = `${inside.y0 > region.y0 ? 't' : ''}${inside.y1 < region.y1 ? 'b' : ''}${inside.x0 > region.x0 ? 'l' : ''}${inside.x1 < region.x1 ? 'r' : ''}`;
  if (!sides) chain.push(`[${shown}]${crop},scale=${size.width}:${size.height}:flags=area,${camera}[moved]`);
  else {
    const cut = { width: even((inside.x1 - inside.x0) * k), height: even((inside.y1 - inside.y0) * k) };
    const at = { x: Math.round((inside.x0 - region.x0) * k), y: Math.round((inside.y0 - region.y0) * k) };
    // Past the recording the band shows ink (notes I1b 1), the recording's edge feathered into it.
    const feather = await featherMask(work, cut, sides, Math.max(8, Math.round(0.04 * cut.height)), { signal });
    chain.push(
      `color=c=${hex(LOOK.ink)}:s=${size.width}x${size.height}:r=${fps},format=gbrp[backing]`,
      `movie=${feather},format=gray,loop=loop=-1:size=1[fade]`,
      `[${shown}]${crop},scale=${cut.width}:${cut.height}:flags=area,format=gbrap[sharpcut]`,
      `[sharpcut][fade]alphamerge[edged]`,
      `[backing][edged]overlay=${at.x}:${at.y}:format=gbrp:shortest=1,${camera}[moved]`
    );
  }
  chain.push(`[moved][edges]overlay=0:0:format=gbrp[out]`);
  return { chain, band };
}

/** A still view of a recording (recording px, which may reach past its edges, padded with ink) at `size`. */
function framedView(view, source, size) {
  const region = { x0: Math.floor(view.x), y0: Math.floor(view.y), x1: Math.ceil(view.x + view.w), y1: Math.ceil(view.y + view.h) };
  const inside = { x0: Math.max(0, region.x0), y0: Math.max(0, region.y0), x1: Math.min(source.width, region.x1), y1: Math.min(source.height, region.y1) };
  return `crop=${inside.x1 - inside.x0}:${inside.y1 - inside.y0}:${inside.x0}:${inside.y0},pad=${region.x1 - region.x0}:${region.y1 - region.y0}:${inside.x0 - region.x0}:${inside.y0 - region.y0}:color=${hex(LOOK.ink)},scale=${size.width}:${size.height}:flags=area,setsar=1`;
}

/** The presenter's clip for this line, from just before the speech: it plays at the pace of the cut, like its voice, so the lips stay on the words. */
async function filmed(segment, context) {
  const { width: W, height: H, fps } = CANVAS;
  const synced = context.lipsyncKeys[segment.id] ? asset(context.ws, 'presenter', context.lipsyncKeys[segment.id], 'mp4') : null;
  if (context.draft && !(synced && existsSync(synced))) {
    // A draft pays for no clip: the owner's own clip or the presenter's photo, its lips not moved, held as long as asked.
    return { clip: await draftPerson(context), from: 0, fill: `setpts=PTS-STARTPTS,scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${H},fps=${fps},tpad=stop_mode=clone:stop_duration=60` };
  }
  const clip = synced;
  const rate = (await probe(clip)).fps || fps;
  return { clip, from: Math.max(0, Math.floor((LIPSYNC.speechAt - (3 / fps) * PACE) * rate) / rate), fill: `setpts=(PTS-STARTPTS)/${PACE},scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${H},fps=${fps},tpad=stop_mode=clone:stop_duration=2` };
}

/**
 * The person of a draft, once per cut: the owner's clip as it was added (silent, upright), else the presenter's photo
 * made into a still clip, else a plain dark picture where the person will be. Nothing is generated for it.
 */
async function draftPerson(context) {
  if (context.person) return context.person;
  const { ws, work, plan, stillKey, signal } = context;
  const { width: W, height: H, fps } = CANVAS;
  const base = plan.presenter?.clip ? asset(ws, 'base', plan.presenter.clip, 'mp4') : null;
  if (base && existsSync(base)) return (context.person = base);
  const photo = stillKey ? asset(ws, 'still', stillKey, 'jpg') : null;
  const name = 'draft-person.mp4';
  const shown = photo && existsSync(photo);
  // With no photo yet, a plain figure that says the presenter is filmed when paid (draftStandIn), not a blank slab.
  if (!shown) writeFileSync(join(work, 'draft-person.ass'), draftStandIn(8, fps));
  const source = shown ? ['-loop', '1', '-framerate', String(fps), '-t', '8', '-i', photo] : ['-f', 'lavfi', '-i', `color=c=0x${STAND_IN.field.slice(1)}:s=${W}x${H}:r=${fps}:d=8`];
  await ffmpeg([...source, '-vf', `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${fps},${shown ? '' : 'ass=draft-person.ass:fontsdir=fonts,'}format=yuv420p`, '-t', '8', ...ENCODE, name], { signal, cwd: work, timeoutMs: 2 * 60_000 });
  return (context.person = join(work, name));
}

/** The size of the grey frames a clip's face is found on: a tenth of the canvas a side is plenty for a face. */
const FACE_GRID = { width: 108, height: 192, fps: 8, seconds: 6 };

/**
 * Where the face is in a presenter clip (canvas px, the clip filling the canvas; see facePoint), measured once from
 * its first seconds and kept beside the cut's other pieces. Null when it cannot tell: then the look's own point is used.
 */
async function faceIn(clip, context) {
  const name = `face-v1-${basename(clip, '.mp4')}.json`;
  const file = join(context.work, name);
  if (existsSync(file)) return readJson(file).point ?? null;
  const { width, height, fps, seconds } = FACE_GRID;
  const { stdout } = await ffmpeg(['-t', String(seconds), '-i', clip, '-an', '-vf', `fps=${fps},scale=${CANVAS.width}:${CANVAS.height}:force_original_aspect_ratio=increase,crop=${CANVAS.width}:${CANVAS.height},scale=${width}:${height}:flags=area,format=gray`, '-f', 'rawvideo', '-'], { signal: context.signal, binary: true, timeoutMs: 60_000 });
  const size = width * height;
  const frames = [];
  for (let at = 0; stdout && at + size <= stdout.length; at += size) frames.push(stdout.subarray(at, at + size));
  const point = facePoint(frames, width, height);
  writeJson(file, { point });
  return point;
}

/**
 * Where a clip goes so its face lands at `at` (canvas y): how far down it moves, and the square of it the round
 * window shows, centred on the face. A face found far from where faces are (LOOK.face.source) is not trusted.
 */
function facePlace(point, at) {
  const { source } = LOOK.face;
  const trusted = point && Math.abs(point.y - source.y) <= 350 && Math.abs(point.x - source.x) <= 300 ? point : source;
  const square = 800;
  return {
    shift: Math.max(0, Math.round(Math.min(at, FACE_LOWEST) - trusted.y)),
    square: { size: square, x: Math.max(0, Math.min(CANVAS.width - square, Math.round(trusted.x - square / 2))), y: Math.max(0, Math.min(CANVAS.height - square, Math.round(trusted.y - square / 2))) },
  };
}

// The face's middle lands no lower than this: its mouth, about 100 px under it in the clips measured, stays inside
// the readable area and clear of the app's caption, even under a closing band that grew to 840.
const FACE_LOWEST = 1100;

/**
 * The first recording of the plan, for the glass under a card or a proof: its file and the moment its shot starts.
 * Null when the plan shows no recording (then the footer is a drifting ink gradient).
 */
function footerSource(context) {
  for (const beat of context.plan.beats) {
    const visual = beat.visual;
    if (visual?.kind !== 'footage') continue;
    const file = context.footage.find((item) => item.name === visual.file);
    if (!file) continue;
    const path = join(footageDir(context.ws), visual.file);
    return { path, image: file.kind === 'image', from: file.kind === 'image' ? 0 : visual.from, stat: [statSync(path).size, Math.round(statSync(path).mtimeMs)] };
  }
  return null;
}

/** The footer: glass of the first recording, darker and tinted to ink, drifting; `[footer]` from input `index`. */
function footerFilter(source, index, seconds, top = LOOK.footer.top) {
  const { tint, drift } = LOOK.footer;
  const height = CANVAS.height - top;
  const width = CANVAS.width;
  if (!source) return [`[${index}:v]format=rgb24,setsar=1[footer]`];
  const big = { width: even(width * (1 + drift)), height: even(height * (1 + drift)) };
  const keep = LOOK.glass.dim * (1 - tint);
  const ink = parseInt(LOOK.ink.slice(1, 3), 16) * tint;
  return [
    `[${index}:v]fps=${CANVAS.fps},scale=${big.width}:${big.height}:force_original_aspect_ratio=increase:flags=area,crop=${big.width}:${big.height},crop=${width}:${height}:x='(iw-${width})*min(t/${round(seconds, 3)},1)':y='(ih-${height})/2',gblur=sigma=${LOOK.glass.blur},format=gbrp,colorchannelmixer=rr=${round(keep, 3)}:gg=${round(keep, 3)}:bb=${round(keep, 3)},lutrgb=r='val+${round(ink, 1)}':g='val+${round(ink, 1)}':b='val+${round(ink, 1)}',format=rgb24,setsar=1[footer]`,
  ];
}

/** The ffmpeg input of the footer: the recording from its moment, or a slow ink gradient. */
function footerInput(source, seconds, top = LOOK.footer.top) {
  const { width, height } = { width: CANVAS.width, height: CANVAS.height - top };
  const length = (seconds + 0.5).toFixed(3);
  if (!source) return ['-f', 'lavfi', '-i', `gradients=s=${width}x${height}:c0=${hex(LOOK.ink)}:c1=0x2B2B2B:x0=0:y0=0:x1=${width}:y1=${height}:speed=0.004:r=${CANVAS.fps}:d=${length}`];
  if (source.image) return ['-loop', '1', '-framerate', String(CANVAS.fps), '-t', length, '-i', source.path];
  return ['-ss', source.from.toFixed(3), '-t', length, '-i', source.path];
}

/** The recording or picture of a shot as an ffmpeg input, timed to a shot of `length` seconds, and what to add to its filter. */
function recordingInput(shot, length, context) {
  const { fps } = CANVAS;
  const file = context.footage.find((item) => item.name === shot.file);
  const path = join(footageDir(context.ws), shot.file);
  if (file.kind === 'image') return { args: ['-loop', '1', '-framerate', String(fps), '-t', (length + 0.5).toFixed(3), '-i', path], timing: `fps=${fps}` };
  // Never slower than recorded, at most twice as fast; a range shorter than the shot holds its last frame while the
  // camera goes on moving (see playback). The camera's clock is the shot's, after that speed.
  const { start, span, speed, hold } = playback(shot, length);
  return { args: ['-ss', start.toFixed(3), '-t', span.toFixed(3), '-i', path], timing: `setpts=(PTS-STARTPTS)/${speed.toFixed(5)},fps=${fps},tpad=stop_mode=clone:stop_duration=${hold.toFixed(3)}` };
}

/**
 * The band of a recording shot of `length` seconds (`recording` from recordingBand, its top in `band`): its inputs
 * starting at `first` (the recording, a spotlight a light, the highlighter's shape, the dark edges), ending in `[band]`.
 * The built-in shots draw it under their words; a scene is given it whole as its band.mp4 (sceneBand).
 */
async function recordingBandInputs(shot, recording, length, first, context, { figure = true } = {}) {
  const { work, signal } = context;
  const { fps } = CANVAS;
  const top = recording.band ?? recording.top;
  const input = recordingInput(shot, length, context);
  const masks = [];
  for (const one of recording.lights) masks.push(await spotMask(work, recording.source, one.box, { signal }));
  const mark = recording.camera.mark;
  const shape = mark ? await markMask(work, mark.box, { signal }) : null;
  const edges = await bandEdges(work, top, { signal });
  const looped = (file) => ['-loop', '1', '-framerate', String(fps), '-i', file];
  const args = [...input.args, ...masks.flatMap(looped), ...(shape ? looped(shape) : []), ...looped(edges)];
  const shapeAt = first + 1 + masks.length;
  const edgesAt = shapeAt + (shape ? 1 : 0);
  const keys = recording.camera.keys.map((key) => ({ ...key, view: bandRect(key.view, { source: recording.source, top, framed: recording.framed }) }));
  const filter = await bandFilter({ source: recording.source, top, keys, lights: recording.lights, masks: masks.map((_, index) => `${first + 1 + index}:v`), mark, figure, hl: shape ? `${shapeAt}:v` : null, light: recording.light, letters: recording.letters ?? null, field: context.field, work, signal });
  const chain = [`[${first}:v]${input.timing},setsar=1[in]`, `[${edgesAt}:v]format=rgba[edges]`, ...filter.chain.map((part) => part.replace('[out]', '[band]'))];
  return { args, chain, next: edgesAt + 1 };
}

/**
 * The picture of one shot, without its words (they are one subtitle script over the whole cut), in the look of
 * LOOK.md: the field, the recording band with its lit lines and glass, the person below a rule or in a round window,
 * the logo's tile, the footer glass under a card or a proof. Kept under a name made of everything that shows in it.
 */
async function renderSegment(segment, context) {
  const { ws, work, plan, signal, voiceKeys, stillKey } = context;
  const { width: W, height: H, fps } = CANVAS;
  const frames = String(segment.frames);
  const seconds = segment.seconds;
  const visual = segment.visual ?? { kind: 'card' };
  const layout = segment.kind === 'lead' ? { name: 'lead' } : layoutOf(segment, { notice: context.notice });
  const frame = segment.frame ?? {};
  const field = context.field;
  /** What of a recording's band shows in the picture: the camera, its light and mark, the band's top, how it plays. */
  const drawn = (band) => band && { top: band.band ?? band.top, framed: band.framed, keys: band.camera.keys, mark: band.camera.mark && { box: band.camera.mark.box, at: band.camera.mark.at, ...(band.camera.mark.lit ? { lit: true } : {}) }, lights: band.lights, play: band.play, light: band.light };
  const descriptor = {
    // 10: one colour space for every shot, glass under a band that runs past its recording, the face placed where it is.
    // 11: the camera of stage I1b, its light and its highlighter. 12: glass from the first frame of a band that opens on
    // its close view (glassFade), and a highlighter lit from it (review of I8). 13: a highlighter that comes in whole,
    // never swiped across its figure (notes I9 6), and glass from the first frame of the shot after an opening.
    // 14: the proof card sinks to its end, the person's window inside the safe area and steady between two shots, light
    // glass on a recording with no figure lit (notes I11).
    v: 14,
    // Whether its words name a figure: the dark glass or the light (notes I11 8).
    figure: segment.open?.band ? litFigure(segment.open.band.show, segment.open.answer) : figureShot(segment, plan),
    pace: PACE,
    layout: layout.name,
    field,
    visual,
    face: segment.face ?? null,
    frames: segment.frames,
    voice: voiceKeys[segment.id] ?? null,
    still: segment.face ? (stillKey ?? plan.presenter?.clip ?? null) : null,
    clip: segment.face ? (context.draft ? basename((await filmed(segment, context)).clip) : context.lipsyncKeys[segment.id]) : null,
    place: segment.face ? await faceIn((await filmed(segment, context)).clip, context) : null,
    frame: segment.kind === 'lead' ? drawn(frame) : { band: frame.band ?? null, corner: frame.corner ?? null, recording: drawn(frame.recording) },
    look: { band: LOOK.band, glass: LOOK.glass, spot: LOOK.spot, drift: LOOK.drift, face: LOOK.face, corner: LOOK.corner, tile: LOOK.tile, footer: LOOK.footer },
  };
  if (visual.kind === 'footage') {
    const stat = statSync(join(footageDir(ws), visual.file));
    descriptor.file = [stat.size, Math.round(stat.mtimeMs)];
  }
  if (['card', 'proof', 'headline', 'typed', 'compare', 'ask'].includes(layout.name)) descriptor.footer = footerSource(context);
  if (layout.name === 'card' || layout.name === 'close') {
    descriptor.tile = layout.tile ?? null;
    if (visual.logo) {
      const logo = join(footageDir(ws), visual.logo);
      descriptor.logo = existsSync(logo) ? [statSync(logo).size, Math.round(statSync(logo).mtimeMs)] : null;
    }
    descriptor.band = layout.band ?? null;
  }
  if (segment.lead) descriptor.lead = { ...segment.lead, frame: drawn(frame.lead) };
  // An opening of stage I2: what it shows and when, and where its parts sit (the ink half, the seam, the person).
  if (segment.open) Object.assign(descriptor, { open: segment.open, parts: { half: layout.half ?? null, split: layout.name === 'split' ? { ...LOOK.split, place: splitFrame(descriptor.place) } : null, rise: LOOK.typed.rise, ...(layout.card ? { card: layout.card } : {}) } });
  const name = `seg-${jobKey('segment', descriptor)}.mp4`;
  if (existsSync(join(work, name))) return name;
  const out = `${name}.part.mp4`;
  const run = (args) => ffmpeg(args, { signal, cwd: work, timeoutMs: 10 * 60_000 });
  const length = (seconds + 0.5).toFixed(3);
  const fieldInput = ['-f', 'lavfi', '-i', `color=c=${hex(field)}:s=${W}x${H}:r=${fps}:d=${length}`];

  // The dark glass is for a shot whose words name a figure (notes I11 8); an opening on the result always does.
  const bandOf = (shot, recording, length, first, figure = figureShot(segment, plan)) => recordingBandInputs(shot, recording, length, first, context, { figure });

  /** A generated picture in the band: as large as covers it, pushed in by LOOK.push about its middle, no light (it is all subject). */
  const pictureBand = async (path, top, length, first) => {
    const info = await probe(path);
    const source = { width: info.width, height: info.height };
    const scale = Math.max(W / source.width, (H - top) / source.height);
    const view = { x: (source.width - W / scale) / 2, y: (source.height - (H - top) / scale) / 2, w: W / scale, h: (H - top) / scale };
    const edges = await bandEdges(work, top, { signal });
    const keys = [
      { at: 0, view, move: 'cut' },
      { at: length, view: driftView(view, { x: view.x + view.w / 2, y: view.y + view.h / 2 }, LOOK.push), move: 'glide', drift: true },
    ];
    const filter = await bandFilter({ source, top, keys, field, work, signal });
    const args = ['-loop', '1', '-framerate', String(fps), '-t', (length + 0.5).toFixed(3), '-i', path, '-loop', '1', '-framerate', String(fps), '-i', edges];
    const chain = [`[${first}:v]fps=${fps},setsar=1[in]`, `[${first + 1}:v]format=rgba[edges]`, ...filter.chain.map((part) => part.replace('[out]', '[band]'))];
    return { args, chain, next: first + 2 };
  };

  /** The person below a rule: the clip (in RGB) moved down so its face lands at `at`, the field above `band`. */
  const personFilter = ({ band, at }) => {
    const { shift } = facePlace(descriptor.place, at);
    const half = LOOK.face.rule / 2;
    return `format=gbrp,crop=${W}:${H - shift}:0:0,pad=${W}:${H}:0:${shift}:color=${hex(LOOK.ink)},drawbox=x=0:y=0:w=${W}:h=${band - half}:color=${hex(field)}:t=fill,drawbox=x=0:y=${band - half}:w=${W}:h=${LOOK.face.rule}:color=${hex(LOOK.ink)}:t=fill`;
  };

  /** The logo's tile and the logo in it, over `[base]`, into `[tiled]`; inputs from `first`. */
  const tileOf = async (part, first) => {
    if (!part) return { args: [], chain: ['[base]null[tiled]'], next: first };
    const frameName = await tileFrame(work, { signal });
    const logo = visual.logo ? join(footageDir(ws), visual.logo) : null;
    const args = ['-loop', '1', '-framerate', String(fps), '-i', frameName];
    const chain = [`[base][${first}:v]overlay=${part.x}:${part.y}:format=gbrp[framed]`];
    if (logo && existsSync(logo)) {
      const size = LOOK.tile.logo;
      const inset = Math.round((LOOK.tile.size - size) / 2);
      args.push('-loop', '1', '-framerate', String(fps), '-i', logo);
      chain.push(`[${first + 1}:v]scale=${size}:${size}:force_original_aspect_ratio=decrease:flags=lanczos,format=rgba,pad=${size}:${size}:(ow-iw)/2:(oh-ih)/2:color=0x00000000[logo]`, `[framed][logo]overlay=${part.x + inset}:${part.y + inset}:format=gbrp[tiled]`);
      return { args, chain, next: first + 2 };
    }
    chain.push('[framed]null[tiled]');
    return { args, chain, next: first + 1 };
  };

  const encode = (args, chain) => run([...args, '-filter_complex', chain.join(';'), '-map', '[v]', '-frames:v', frames, ...ENCODE, out]);

  /**
   * The recording band of an opening of stage I2 over `[under]`, into `[over]`: inputs from `first`. It rises from the
   * bottom over LOOK.typed.rise (easeOutCubic) once its time comes (`open.rise`); a split's is there from frame 0. Its
   * recording plays from that moment, on the band's own clock: until then its first frame waits under the canvas.
   */
  const risingBand = async (first) => {
    const open = segment.open;
    const recording = frame.recording;
    if (!recording) return { args: [], chain: ['[under]null[over]'], next: first };
    const band = await bandOf(open.band.visual, recording, open.band.seconds, first, litFigure(open.band.show, open.answer));
    const top = frame.band;
    const from = round(open.rise ?? 0, 3);
    const to = round(from + LOOK.typed.rise, 3);
    const y = open.style === 'split' || open.style === 'ask' ? `${top}` : `if(lt(t,${from}),${H},if(lt(t,${to}),${top}+${H - top}*pow(1-(t-${from})/${round(to - from, 3)},3),${top}))`;
    const delay = from > 0 ? `,tpad=start_mode=clone:start_duration=${from}` : '';
    return { args: band.args, chain: [...band.chain, `[band]setpts=PTS-STARTPTS${delay}[rising]`, `[under][rising]overlay=x=0:y='${y}':eval=frame:format=gbrp[over]`], next: band.next };
  };

  if (layout.name === 'typed' || layout.name === 'compare' || layout.name === 'ask') {
    // The field (and the ink of the old way's half), the words drawn over it by buildAss, the footer glass below them
    // until the recording rises over it (LOOK 3: no frame without a recording ends in a flat slab).
    const ink = layout.name === 'compare' ? `,drawbox=x=0:y=0:w=${W}:h=${layout.half}:color=${hex(LOOK.ink)}:t=fill` : '';
    const source = footerSource(context);
    const band = await risingBand(2);
    // With no recording to rise, the glass starts where the words of these openings end (LOOK.footer.open), not at the
    // readable window's bottom: a field running empty to y 1480 for three seconds is a flat slab too (notes I7 4). Under
    // a question's answer card, from a little below the card.
    const top = frame.recording ? LOOK.footer.top : layout.card ? Math.min(LOOK.footer.top, even(Math.max(LOOK.footer.open, layout.card.y + layout.card.h + 40))) : LOOK.footer.open;
    await encode(
      [...fieldInput, ...footerInput(source, seconds, top), ...band.args],
      [...footerFilter(source, 1, seconds, top), `[0:v]format=gbrp${ink}[plain]`, `[plain][footer]overlay=0:${top}:format=gbrp[under]`, ...band.chain, `[over]${TO_VIDEO},setsar=1[v]`]
    );
  } else if (layout.name === 'headline') {
    // Words alone on the field, the footer glass below them: as a card, with no tile.
    const source = footerSource(context);
    await encode([...fieldInput, ...footerInput(source, seconds)], [...footerFilter(source, 1, seconds), `[0:v][footer]overlay=0:${LOOK.footer.top}:format=gbrp[base]`, `[base]${TO_VIDEO},setsar=1[v]`]);
  } else if (layout.name === 'split') {
    // The person on top, the measured face where LOOK.split puts it (splitFrame: cut higher, or enlarged about the face
    // when it sits high), the field's seam, ink under it for the line, and the recording's band below.
    const { clip, from, fill } = await filmed(segment, context);
    const { person, seam } = LOOK.split;
    const place = splitFrame(descriptor.place);
    const zoom = place.scale > 1 ? `,scale=${place.w}:${place.h}:flags=bicubic` : '';
    const band = await risingBand(1);
    await encode(
      ['-ss', from.toFixed(4), '-i', clip, ...band.args],
      [
        `[0:v]${fill}${zoom},format=gbrp,crop=${W}:${person}:${place.x}:${place.y},pad=${W}:${H}:0:0:color=${hex(LOOK.ink)},drawbox=x=0:y=${person}:w=${W}:h=${seam}:color=${hex(field)}:t=fill[under]`,
        ...band.chain,
        `[over]${TO_VIDEO},setsar=1[v]`,
      ]
    );
  } else if (layout.name === 'lead') {
    // The opening on the result: the field with the figure (written by the words), then the recording rises into a
    // band at 910 between 0.5 and 0.95 s, lit on the figure.
    const recording = segment.frame;
    const band = await bandOf(visual, recording, seconds, 1, true);
    const [from, to] = LOOK.result.rise;
    const top = recording.band;
    const y = `if(lt(t,${from}),${H},if(lt(t,${to}),${top}+${H - top}*pow(1-(t-${from})/${round(to - from, 3)},3),${top}))`;
    await encode([...fieldInput, ...band.args], [...band.chain, `[0:v][band]overlay=x=0:y='${y}':eval=frame:format=gbrp,${TO_VIDEO},setsar=1[v]`]);
  } else if (layout.name === 'face' || layout.name === 'result' || layout.name === 'close') {
    const { clip, from, fill } = await filmed(segment, context);
    const person = layout.name === 'close' ? { band: layout.band, at: layout.at } : { band: LOOK.face.band, at: LOOK.face.at };
    const tile = layout.name === 'close' ? await tileOf(layout.tile, 1) : { args: [], chain: ['[base]null[tiled]'] };
    await encode(['-ss', from.toFixed(4), '-i', clip, ...tile.args], [`[0:v]${fill},${personFilter(person)}[base]`, ...tile.chain, `[tiled]${TO_VIDEO},setsar=1[v]`]);
  } else if (layout.name === 'words') {
    const band = visual.kind === 'image'
      ? await pictureBand(asset(ws, 'image', firstJobs(plan).find((job) => job.kind === 'image' && job.id === (segment.hook ? 'hook' : segment.id))?.key, 'jpg'), frame.band ?? LOOK.band.top, seconds, 1)
      : await bandOf(visual, frame.recording, seconds, 1);
    const top = visual.kind === 'image' ? frame.band ?? LOOK.band.top : frame.band;
    const chain = [...band.chain, `[0:v][band]overlay=0:${top}:format=gbrp[base]`];
    const args = [...fieldInput, ...band.args];
    if (frame.corner) {
      // The person's round window, over glass or in the words band, entering once with a short rise.
      const { ring: edge, fade, rise, enter } = LOOK.corner;
      // Smaller on the words band's right than over the glass (LOOK.corner.right.size).
      const size = frame.corner.size ?? LOOK.corner.size;
      const { clip, from, fill } = await filmed(segment, context);
      const at = band.next;
      const cut = await disc(work, size, { signal });
      const halo = await ring(work, size + 2 * edge, { signal });
      args.push('-ss', from.toFixed(4), '-i', clip, '-loop', '1', '-framerate', String(fps), '-i', cut, '-loop', '1', '-framerate', String(fps), '-i', halo);
      const face = facePlace(descriptor.place, LOOK.face.at).square;
      const y = frame.corner.y - edge;
      // It enters as the camera lands on what is read (frame.corner.at), never over the wide view.
      const enters = round(frame.corner.at ?? 0, 3);
      // One that goes on from the shot before glides from where it was (windowAfter `from`), never jumps.
      const glide = Number.isFinite(frame.corner.from) ? frame.corner.from - frame.corner.y : 0;
      const moving = frame.corner.enters ? `'${y}+${rise}*pow(1-min(max(t-${enters},0)/${enter},1),3)'` : glide ? `'${y}+${glide}*pow(1-min(t/${enter},1),3)'` : `${y}`;
      chain.push(
        `[${at}:v]${fill},crop=${face.size}:${face.size}:${face.x}:${face.y},scale=${size}:${size}:flags=lanczos,format=rgba[face]`,
        `[${at + 1}:v]format=gray[cut]`,
        `[face][cut]alphamerge[round]`,
        `[${at + 2}:v]format=rgba[halo]`,
        `[halo][round]overlay=${edge}:${edge}:format=auto${frame.corner.enters ? `,fade=t=in:st=${enters}:d=${fade}:alpha=1` : ''}[window]`,
        `[base][window]overlay=x=${frame.corner.x - edge}:y=${moving}:eval=frame:format=gbrp[framed]`,
        `[framed]${TO_VIDEO},setsar=1[v]`
      );
    } else chain.push(`[base]${TO_VIDEO},setsar=1[v]`);
    await encode(args, chain);
  } else {
    // A card or a proof: the field, the footer glass below it, the logo's tile on a card.
    const source = footerSource(context);
    const tile = layout.name === 'card' ? await tileOf(layout.tile, 2) : { args: [], chain: ['[base]null[tiled]'] };
    await encode([...fieldInput, ...footerInput(source, seconds), ...tile.args], [...footerFilter(source, 1, seconds), `[0:v][footer]overlay=0:${LOOK.footer.top}:format=gbrp[base]`, ...tile.chain, `[tiled]${TO_VIDEO},setsar=1[v]`]);
  }

  if (segment.lead && layout.name === 'result') {
    // The opening starts on the result: the field with the figure and the recording rising for its first frames, then
    // the person from that same moment of the clip, so the lips stay on the words.
    const first = await renderSegment({ id: `${segment.id}-lead`, kind: 'lead', frames: segment.lead.frames, seconds: segment.lead.frames / fps, visual: segment.lead.visual, face: null, frame: frame.lead }, context);
    const plain = `${name}.plain.mp4`;
    moveFile(join(work, out), join(work, plain));
    await run(['-i', first, '-i', plain, '-filter_complex', `[1:v]trim=start_frame=${segment.lead.frames},setpts=PTS-STARTPTS[rest];[0:v][rest]concat=n=2:v=1:a=0,${TAGS},setsar=1[v]`, '-map', '[v]', '-frames:v', frames, ...ENCODE, out]);
    discard(join(work, plain));
  }
  copyFileSync(join(work, out), join(work, name));
  discard(join(work, out));
  return name;
}

// ------------------------------------------------------------- scenes (notes I5)

/** The scenes the planner composed, one folder each (creative/scenes/<id>/index.html, scene.json beside it). */
export const scenesDir = (ws = currentWorkspace()) => join(creativeDir(ws), 'scenes');
// Scenes drawn and checked, kept by everything that went into them: a recut of a scene that did not change draws and
// checks nothing again.
const sceneCacheDir = (ws) => join(creativeDir(ws), 'scene-cache');

/**
 * What a version's scenes are drawn from, for its fingerprint (creative.mjs sceneInputs): each scene folder's files and
 * the HyperFrames that draws them. Until HyperFrames has been looked for in this run, the one the video was cut with.
 */
function sceneInputsOf(plan, hookId, ws, video = null, ocr = knownTools()?.ocr ?? video?.scene_inputs?.ocr ?? false) {
  const known = knownSceneTools();
  const renderer = known ? (known.ok ? known.renderer : null) : (video?.scene_inputs?.renderer ?? null);
  return sceneInputs(plan, hookId, { hashOf: (id) => sceneHash(join(scenesDir(ws), id)), renderer, ocr });
}

/**
 * The recording's band a scene is given (notes I5 2, its assets/band.mp4): the band the built-in shot would show, cut
 * by the same camera, light and highlighter, full width from its top down to the bottom of the canvas, on its own clock.
 * For an opening on the result, the recording it starts on; for a typed, compare or split opening, the one that rises
 * under it (`from`, when on the shot's clock); for a recording shot, its own. Null for a shot with no recording.
 */
async function sceneBand(segment, context) {
  const { work, signal } = context;
  const frame = segment.frame ?? {};
  let shown = null;
  if (segment.lead && frame.lead) shown = { recording: frame.lead, visual: segment.lead.visual, seconds: segment.lead.frames / CANVAS.fps, from: 0 };
  else if (segment.open?.band && frame.recording) shown = { recording: frame.recording, visual: segment.open.band.visual, seconds: segment.open.band.seconds, from: segment.open.rise ?? 0 };
  else if (segment.visual?.kind === 'footage' && frame.recording) shown = { recording: frame.recording, visual: segment.visual, seconds: segment.seconds, from: 0 };
  if (!shown || !context.footage.some((item) => item.name === shown.visual.file && item.kind === 'video')) return null;
  const { recording } = shown;
  const top = recording.band ?? recording.top;
  const frames = Math.max(1, Math.round(shown.seconds * CANVAS.fps));
  // v 4: light glass where no figure is lit (notes I11 8); v 5: that glass blurred more, and the glass in the key.
  const shownFigure = segment.lead && frame.lead ? true : segment.open?.band && frame.recording ? litFigure(segment.open.band.show, segment.open.answer) : figureShot(segment, context.plan);
  const stat = statSync(join(footageDir(context.ws), shown.visual.file));
  const mark = recording.camera.mark;
  const name = `band-${jobKey('scene-band', { v: 5, figure: shownFigure, glass: LOOK.glass, letters: recording.letters ?? null, visual: shown.visual, file: [stat.size, Math.round(stat.mtimeMs)], top, framed: recording.framed, keys: recording.camera.keys, mark: mark && { box: mark.box, at: mark.at, ...(mark.lit ? { lit: true } : {}) }, lights: recording.lights, play: recording.play, light: recording.light, field: context.field, frames })}.mp4`;
  if (!existsSync(join(work, name))) {
    const band = await recordingBandInputs(shown.visual, recording, shown.seconds, 0, context, { figure: shownFigure });
    await ffmpeg([...band.args, '-filter_complex', [...band.chain, `[band]${TO_VIDEO},setsar=1[v]`].join(';'), '-map', '[v]', '-frames:v', String(frames), ...ENCODE, `${name}.part.mp4`], { signal, cwd: work, timeoutMs: 10 * 60_000 });
    moveFile(join(work, `${name}.part.mp4`), join(work, name));
  }
  return { file: join(work, name), name, top, seconds: shown.seconds, from: shown.from, arrives: recording.arrives ?? 0, mark: mark ? { at: round(mark.at, 3) } : null };
}

/**
 * A scene's shot as it is cut (notes I5 3): the scene's picture held to exactly the shot's frames, and the person of
 * the shot, when it has one, in the room the scene left (roomCrop: the face centred across, 42 % down; a round room is
 * cut round). The words and the AI line go over it with the rest of the cut. Answers its file's name in the work folder.
 */
async function composeScene(segment, file, settings, context) {
  const { work, signal } = context;
  const { fps } = CANVAS;
  const frames = segment.frames;
  const room = settings.room;
  let person = null;
  if (segment.face && room) {
    const { clip, from, fill } = await filmed(segment, context);
    person = { clip, from, fill, crop: roomCrop(await faceIn(clip, context), room) };
  }
  const name = `seg-scene-${jobKey('scene-shot', { v: 1, scene: basename(file), frames, room, person: person && { clip: basename(person.clip), from: person.from, crop: person.crop } })}.mp4`;
  if (existsSync(join(work, name))) return name;
  const args = ['-i', file];
  const chain = [`[0:v]setpts=PTS-STARTPTS,fps=${fps},format=gbrp,tpad=stop_mode=clone:stop_duration=${(frames / fps + 1).toFixed(3)}[scene]`];
  let last = 'scene';
  if (person) {
    const { crop } = person;
    args.push('-ss', person.from.toFixed(4), '-i', person.clip);
    chain.push(`[1:v]${person.fill},scale=${crop.width}:${crop.height}:flags=lanczos,crop=${room.w}:${room.h}:${crop.x}:${crop.y},format=gbrp[person]`);
    if (room.shape === 'round') {
      const cut = await disc(work, room.w, { signal });
      args.push('-loop', '1', '-framerate', String(fps), '-i', cut);
      chain.push('[person]format=gbrap[opaque]', '[2:v]format=gray[cut]', '[opaque][cut]alphamerge[round]', `[scene][round]overlay=${room.x}:${room.y}:format=gbrp[placed]`);
    } else chain.push(`[scene][person]overlay=${room.x}:${room.y}:format=gbrp[placed]`);
    last = 'placed';
  }
  chain.push(`[${last}]${TO_VIDEO},setsar=1[v]`);
  await ffmpeg([...args, '-filter_complex', chain.join(';'), '-map', '[v]', '-frames:v', String(frames), ...ENCODE, `${name}.part.mp4`], { signal, cwd: work, timeoutMs: 10 * 60_000 });
  moveFile(join(work, `${name}.part.mp4`), join(work, name));
  return name;
}

/** A problem said as the end of a sentence: "It has no index.html." becomes "it has no index.html". */
const clause = (text) => String(text).trim().replace(/\.$/, '').replace(/^[A-Z](?=[a-z ])/, (first) => first.toLowerCase());

/**
 * Makes a shot from the scene the planner composed for it (notes I5), as cutVersion's `renderShot`: answers the shot's
 * file in the work folder, or null to leave it to renderSegment, the built-in drawing. Null whenever the scene cannot be
 * used: HyperFrames is not there or not ready (said once per cut), the scene is refused (inspectScene, sceneSettings),
 * cannot be drawn, fails HyperFrames' check or one of ours (lookAtScene on its picture, stillFindings on the shot with
 * the person), changed since the cut began, or anything past its render goes wrong (its kept files are then dropped).
 * Each time the owner and the planner are told why (`context.scenes`, kept in the check and in the draft's scenes
 * file). A scene used marks its segment (`drawn`), so the words leave it to its own text, the AI line goes over it for
 * the surface its frames show there (surfaceOf), and its sounds are its scene.json's.
 */
async function sceneShot(segment, context) {
  const id = segment.scene;
  if (!id) return null;
  const { ws, plan, work, signal } = context;
  const report = { shot: segment.id, scene: id, used: false, findings: [], notes: [] };
  context.scenes?.push(report);
  const fail = (what, at = 0) => {
    report.findings.push(sceneFinding(what, { segment, plan, hookId: context.hookId, at }));
    return null;
  };
  const tools = context.sceneTools;
  if (!tools?.ok) {
    const problem = tools?.problem ?? 'HyperFrames was not looked for.';
    if (!context.sceneNotice) {
      context.sceneNotice = true;
      context.emit?.(`Scenes are drawn the usual way: ${problem}`);
    }
    return fail(`could not be drawn on this machine (${clause(problem)})`);
  }
  const source = join(scenesDir(ws), id);
  if (!existsSync(join(source, 'index.html'))) return fail(`is missing: there is no scenes/${id}/index.html`);
  // The files the video's fingerprint holds (taken when the cut began): a scene changed since is not drawn into it.
  const files = context.sceneInputs?.files?.[id] ?? sceneHash(source);
  if (sceneHash(source) !== files) return fail('changed while the video was being cut; cut it again to use it');
  const folder = readSceneFolder(source);
  const settings = sceneSettings(readJson(join(source, 'scene.json')), { seconds: segment.seconds, face: segment.face });
  report.notes.push(...settings.notes);
  const refused = [...inspectScene(folder.files, { over: folder.over }).problems, ...settings.problems];
  if (refused.length) return fail(`was not drawn: ${refused.slice(0, 3).map(clause).join('; ')}`);

  // What it is given: its variables and the files put in its folder (fonts, GSAP, logo, the recording's band).
  // A recording that cannot be cut for it leaves the shot to the built-in drawing: a scene never fails the version.
  let band;
  try {
    band = await sceneBand(segment, context);
  } catch (error) {
    if (signal?.aborted) throw error;
    return fail(`could not be given its recording (${clause(error?.message ?? error)})`);
  }
  if (!band) {
    // The recording is given only to a shot that shows one: a scene that counts on it would show an empty window.
    const without = inspectScene(folder.files, { over: folder.over, provided: Object.values(PROVIDED).filter((name) => name !== PROVIDED.band) }).problems.filter((text) => text.includes(PROVIDED.band));
    if (settings.band || without.length) return fail(`shows the recording (${PROVIDED.band}), but this shot has no recording to give it`);
  }
  const logo = closingLogo(plan, ws);
  const logoName = logo ? `${PROVIDED.logo}${extname(logo).toLowerCase()}` : null;
  const variables = sceneVariables({ plan, segment, timeline: context.timeline, band, logo: logoName, room: settings.room });
  const fonts = join(ROOT, 'assets', 'fonts');
  const provided = { [PROVIDED.gsap]: tools.gsap, [PROVIDED.heavy]: join(fonts, 'Montserrat-ExtraBold.ttf'), [PROVIDED.medium]: join(fonts, 'Montserrat-SemiBold.ttf'), ...(band ? { [PROVIDED.band]: band.file } : {}), ...(logo ? { [logoName]: logo } : {}) };
  const logoStat = logo ? [statSync(logo).size, Math.round(statSync(logo).mtimeMs)] : null;
  const key = jobKey('scene', { v: 3, renderer: tools.renderer, files, variables, band: band?.name ?? null, logo: logoStat });
  const cache = sceneCacheDir(ws);
  mkdirSync(cache, { recursive: true, mode: 0o700 });
  const drawn = join(cache, `scene-${key}.mp4`);
  const checked = join(cache, `scene-${key}.json`);
  // Whatever goes wrong past the render is that scene's, never the cut's: its kept files go, so the next cut draws it again.
  const forget = (error) => {
    if (signal?.aborted) throw error;
    discard(drawn);
    discard(checked);
    return fail(clause(error?.message ?? error));
  };
  let kept = readJson(checked);
  // A scene that hung is not drawn again for every draft and every version: its files or variables must change first.
  // Named by its files alone: a page that loops forever does so with any version's words.
  const hung = join(cache, `scene-hung-${jobKey('scene-hung', { renderer: tools.renderer, files })}.json`);
  const stuck = readJson(hung);
  if (stuck?.what && !kept?.hyperframes) return fail(stuck.what);
  if (!existsSync(drawn) || !kept?.hyperframes) {
    const dir = join(work, `scene-${key}`);
    try {
      const done = await renderScene(source, { dir, out: join(work, `scene-${key}.mp4`), variables, seconds: segment.seconds, provided, signal, tools });
      // Its files are what they were when the cut began, or what was drawn is not what the video is sealed with.
      if (sceneHash(source) !== files) return fail('changed while the video was being cut; cut it again to use it');
      copyFileSync(done.file, `${drawn}.part`);
      moveFile(`${drawn}.part`, drawn);
      kept = { hyperframes: hyperframesFindings(done.report) };
      writeJson(checked, kept);
    } catch (error) {
      if (signal?.aborted) throw error;
      const what = clause(error?.message ?? error);
      if (/took more than/.test(what)) writeJson(hung, { what });
      return fail(what);
    } finally {
      discard(dir);
      discard(`${dir}.variables.json`);
    }
  }
  report.notes.push(...kept.hyperframes.notes);
  if (kept.hyperframes.fails.length) return fail(`failed HyperFrames' own check (${clause(kept.hyperframes.fails[0])})`);

  // Its look, as HyperFrames drew it (the person is not in it yet), kept beside its picture. v 10: also held to a clear
  // area left black or bare and a stray mark on its first frame (notes I9 5).
  const notice = noticeBox(context.notice);
  const early = segment.start < SCENE.still.opening;
  const lookFile = join(cache, `scene-${key}-${jobKey('scene-look', { v: 10, start: early ? round(segment.start, 3) : null, notice, ocr: Boolean(context.ocr), room: settings.room, band: settings.band, sample: SCENE.sample })}.json`);
  let look = readJson(lookFile);
  let name;
  try {
    if (!look) {
      // GSAP as given is OpenAdStudio's own file, not the scene's code (a copy in its folder is replaced before drawing).
      const texts = folder.files.filter((file) => typeof file.text === 'string' && file.path !== PROVIDED.gsap);
      const pages = texts.filter((file) => /\.html?$/i.test(file.path)).flatMap((file) => sceneTextNodes(file.text));
      const scripts = texts.map((file) => file.text).join('\n');
      look = await lookAtScene(drawn, { frames: segment.frames, start: segment.start, room: settings.room, band: settings.band, bandFile: band?.file ?? null, notice, variables, pages, scripts, ocr: Boolean(context.ocr), work, signal });
      writeJson(lookFile, look);
    }
    report.measures = look.measures;
    // Its own words, held to the rules the plan is held to: a scene may not say what a plan line may not.
    const wording = sceneWording(look.texts, variables, sceneRules(ws));
    if (look.findings.length || wording.length) {
      for (const finding of [...look.findings, ...wording.map((what) => ({ what, at: 0 }))].slice(0, 3)) fail(finding.what, finding.at);
      return null;
    }
    name = await composeScene(segment, drawn, settings, context);
    // Its stills as the shot is cut, with the person moving in the room.
    const stillFile = join(cache, `${name.replace(/\.mp4$/, '')}-still-${early ? round(segment.start, 3) : 'late'}.json`);
    let stills = readJson(stillFile);
    if (!Array.isArray(stills)) {
      stills = stillFindings((await checkVideo(join(work, name), { signal })).measures.still, { start: segment.start });
      writeJson(stillFile, stills);
    }
    if (stills.length) {
      for (const finding of stills) fail(finding.what, finding.at);
      return null;
    }
  } catch (error) {
    return forget(error);
  }
  if (look.surface !== settings.surface) report.notes.push(`It said the AI line sits on ${settings.surface === 'picture' ? 'a picture' : `the ${settings.surface}`}, but its frames show ${look.surface === 'picture' ? 'a picture' : `the ${look.surface}`} there: the line is drawn for that.`);
  segment.drawn = 'scene';
  segment.sceneSurface = look.surface;
  segment.sceneEvents = settings.events;
  report.used = true;
  return name;
}

/** The logo of the closing card, as a file of the footage, or null. */
function closingLogo(plan, ws) {
  const logo = [...plan.beats].reverse().find((beat) => beat.visual?.kind === 'card' && beat.visual.logo)?.visual.logo;
  const file = logo ? join(footageDir(ws), logo) : null;
  return file && existsSync(file) ? file : null;
}

/**
 * The sheet of a draft (notes I5 6): one frame every half second, the second written on it, ten to a row, so the
 * planner can look at a whole draft and fix its scenes before anything is paid.
 */
async function draftSheet(file, out, seconds, context) {
  const count = Math.max(1, Math.ceil(seconds / SCENE.sheet));
  const columns = Math.min(10, count);
  const rows = Math.ceil(count / columns);
  const stamp = "drawtext=fontfile=fonts/Montserrat-SemiBold.ttf:text='%{eif\\:floor(n/2)\\:d}.%{eif\\:mod(n\\,2)*5\\:d} s':x=10:y=10:fontsize=26:fontcolor=white:box=1:boxcolor=black@0.7:boxborderw=6";
  await ffmpeg(['-i', file, '-an', '-vf', `fps=${1 / SCENE.sheet}:round=up,scale=216:384:flags=area,${stamp},tile=${columns}x${rows}:padding=4:color=white`, '-frames:v', '1', '-update', '1', out], { signal: context.signal, cwd: context.work, timeoutMs: 2 * 60_000 });
}

/** Short video apps play sound at about -14 LUFS; the peak is held at -1.5 dB. */
const LOUDNESS = { target: -14, peak: 0.8 };

/** How loud a sound file is, in LUFS, as the apps measure it. Null when it cannot be read (silence). */
async function loudness(file, options) {
  const { stderr } = await ffmpeg(['-loglevel', 'info', '-i', file, '-af', 'loudnorm=print_format=json', '-f', 'null', '-'], { ...options, timeoutMs: 2 * 60_000 });
  const value = Number(/"input_i"\s*:\s*"(-?[\d.]+)"/.exec(String(stderr))?.[1]);
  return Number.isFinite(value) ? value : null;
}

/**
 * Brings a sound to the target loudness: measured, raised by what is missing with a limiter holding the peaks, and
 * measured again until it is within LEVEL.within (sound.mjs nextGain: each step follows what the gain really bought,
 * since the limiter takes back more the harder it is driven). A filter that guesses on the fly lands well under the
 * target on a short track with pauses. Answers what the written file measures (null for silence, copied as it is).
 */
async function level(source, target, { signal, cwd, bounds = {} }) {
  const measured = await loudness(source, { signal, cwd });
  if (measured === null) {
    copyFileSync(join(cwd, source), join(cwd, target));
    return null;
  }
  const tries = [{ gain: 0, measured }];
  let gain = nextGain(tries, LOUDNESS.target, bounds) ?? 0;
  let now = measured;
  for (let round = 0; round < LEVEL.rounds; round += 1) {
    await ffmpeg(['-i', source, '-af', `volume=${gain.toFixed(2)}dB,alimiter=limit=${LOUDNESS.peak}:attack=3:release=60:level=false`, '-ar', '48000', '-c:a', 'pcm_s16le', target], { signal, cwd, timeoutMs: 2 * 60_000 });
    now = await loudness(target, { signal, cwd });
    if (now === null) break;
    tries.push({ gain, measured: now });
    const next = nextGain(tries, LOUDNESS.target, bounds);
    if (next === null) break;
    gain = next;
  }
  return now;
}

/**
 * The bed of a cut: the plan's music file, the gain that brings it to the bed's level, its levels second by second
 * (read once, kept beside the file as music-<key>.levels.json) and the model that made it, for where the bed starts.
 * Null when the plan has no music or its file is not on disk (a draft before paying).
 */
async function musicBed(plan, ws, key, { signal }) {
  if (!key) return null;
  const file = asset(ws, 'music', key, 'mp3');
  if (!existsSync(file)) return null;
  const kept = asset(ws, 'music', key, 'levels.json');
  let read = readJson(kept);
  if (!(read?.v === 1 && Array.isArray(read.levels))) {
    read = { v: 1, lufs: await loudness(file, { signal }), levels: (await readLevels(file, { signal })).map((value) => round(value, 1)) };
    writeJson(kept, read);
  }
  if (!Number.isFinite(read.lufs)) return null;
  return { file, gain: Math.max(-40, Math.min(20, MUSIC.lufs - read.lufs)), levels: read.levels, model: musicModel(plan) };
}

/**
 * Cuts one version: every shot, the words over them, the sound, then the poster, the contact sheets and the record of
 * it. Each shot is made by `context.renderShot` when one is given (a scene renderer plugs in here, shot by shot; it
 * answers the name of the shot's file in the work folder, or null to leave the shot to renderSegment).
 * With `context.draft`, it is the free draft: takes already on disk are used and every other line is silent, timed at
 * the pace its take is expected at (draftTakes); the person is a clip already filmed for that line, else the owner's clip or the photo, unsynced
 * (or a plain figure before there is a photo, draftStandIn); a DRAFT mark sits at the top right; and
 * it is written to creative/draft/, apart from the videos that can be launched.
 */
async function cutVersion(plan, hook, ws, context) {
  const { work, signal, voiceKeys, draft = false } = context;
  const made = {};
  for (const [id, key] of Object.entries(voiceKeys)) {
    if (draft && !existsSync(asset(ws, 'voice', key, 'mp3'))) continue;
    made[id] = paced(readJson(asset(ws, 'voice', key, 'json')));
  }
  const { takes, silent } = draft ? draftTakes(plan, hook.id, made) : { takes: made, silent: [] };
  const timeline = buildTimeline(plan, hook.id, takes);

  // What the picture decides that the words follow (the band's top, the person's window) is settled first.
  context.notice = timeline.notice;
  context.field = timeline.field;
  let before = null;
  for (const [index, segment] of timeline.segments.entries()) {
    segment.frame = await frameOf(segment, context, before, { follows: index > 0 && Boolean(timeline.segments[index - 1].hook) });
    before = segment.frame;
  }
  // What the scenes of this version came to (sceneShot): told to the owner in the check and to the planner beside a draft.
  context.timeline = timeline;
  context.hookId = hook.id;
  context.scenes = [];
  // What its scenes are, taken once before any is drawn: the video is sealed with this, and a scene whose files change
  // before it is drawn is not used (sceneShot), so a video never shows what its fingerprint does not hold.
  context.sceneInputs = sceneInputsOf(plan, hook.id, ws, null, context.ocr);
  const names = [];
  for (const segment of timeline.segments) {
    let own = null;
    try {
      own = context.renderShot ? await context.renderShot(segment, context) : null;
    } catch (error) {
      if (signal?.aborted) throw error;
      // A scene that breaks where its own checks did not look leaves the shot to the built-in drawing: it never fails
      // the version (notes I7 2).
      delete segment.drawn;
      const report = context.scenes?.findLast((one) => one.shot === segment.id);
      report?.findings.push(sceneFinding(`could not be drawn (${clause(error?.message ?? error)})`, { segment, plan, hookId: hook.id, at: 0 }));
    }
    names.push(own ?? (await renderSegment(segment, context)));
  }

  writeFileSync(join(work, `${hook.id}.txt`), names.map((name) => `file '${name}'`).join('\n'));
  // The words say when each key-word box lands; with the camera's moves and marks, those are the sound's events.
  const landed = [];
  const script = buildAss(timeline, { landed });
  writeFileSync(join(work, `${hook.id}.ass`), draft ? `${script.replace(/\n*$/, '\n')}${draftMark(timeline.seconds, timeline.fps).join('\n')}\n` : script);
  withEvents(timeline, landed);

  // A silent line of a draft has no take to play.
  const spoken = timeline.segments.filter((segment) => segment.voice_at !== null && !silent.includes(segment.id));
  const total = timeline.seconds.toFixed(3);
  // The voice of the whole version as one track: evened out, then brought to the loudness the apps play at.
  const voice = `${hook.id}.voice.wav`;
  const said = `${hook.id}.said.wav`;
  if (spoken.length) {
    const inputs = [];
    const chains = [];
    spoken.forEach((segment, index) => {
      inputs.push('-i', asset(ws, 'voice', voiceKeys[segment.id], 'mp3'));
      chains.push(`[${index}:a]aresample=48000,atempo=${PACE},adelay=${Math.round(segment.voice_at * 1000)}:all=1[a${index}]`);
    });
    await ffmpeg(
      [...inputs, '-filter_complex', `${chains.join(';')};${spoken.map((_, index) => `[a${index}]`).join('')}amix=inputs=${spoken.length}:normalize=0:dropout_transition=0,highpass=f=70,acompressor=threshold=-20dB:ratio=3:attack=8:release=120:makeup=1,apad=whole_dur=${total},atrim=0:${total}[a]`, '-map', '[a]', '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', voice],
      { signal, cwd: work, timeoutMs: 5 * 60_000 }
    );
    await level(voice, said, { signal, cwd: work });
  }

  // One mix every time (SPEC 2.5): the voice at its level, the bed ducked 12 dB under every line, the effects at the
  // cuts and marks; then the whole brought to the target once more, by a dB or two at most, since the bed and the
  // effects add to it. A mix with no line heard is left as it is (mixBounds).
  const music = context.music;
  const events = plan.sound?.effects === false ? [] : soundEvents(timeline);
  const effects = events.length ? await makeEffects(effectsDir(ws), { signal }) : {};
  const from = music?.model?.intro ? bedStart(music.levels, timeline.seconds) : 0;
  const graph = mixGraph({
    voices: spoken.length ? [{ file: said, at: 0, lines: speechTimes({ segments: spoken }) }] : [],
    music: music ? { file: music.file, gain: music.gain, from } : null,
    events,
    seconds: timeline.seconds,
    effects,
  });
  const mixed = `${hook.id}.mix.wav`;
  const sound = `${hook.id}.sound.wav`;
  await ffmpeg([...graph.inputs, '-filter_complex', graph.filter, '-map', graph.out, '-ar', '48000', '-c:a', 'pcm_s16le', mixed], { signal, cwd: work, timeoutMs: 5 * 60_000 });
  const bounds = mixBounds(spoken.length > 0);
  if (bounds) await level(mixed, sound, { signal, cwd: work, bounds });
  else copyFileSync(join(work, mixed), join(work, sound));

  const dir = draft ? draftDir(ws) : outDir(ws);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, `${hook.id}.mp4`);
  await ffmpeg(
    [
      '-f', 'concat', '-safe', '0', '-i', `${hook.id}.txt`, '-i', sound,
      '-filter_complex', `[0:v]ass=${hook.id}.ass:fontsdir=fonts,${TAGS}[v]`,
      '-map', '[v]', '-map', '1:a',
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-r', String(CANVAS.fps),
      '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', '-movflags', '+faststart', '-t', total, `${hook.id}.out.mp4`,
    ],
    { signal, cwd: work, timeoutMs: 15 * 60_000 }
  );
  copyOver(join(work, `${hook.id}.out.mp4`), file);
  discard(join(work, `${hook.id}.out.mp4`));

  await ffmpeg(['-ss', '0.7', '-i', file, '-frames:v', '1', '-vf', 'scale=540:-2', '-q:v', '3', join(dir, `${hook.id}.jpg`)], { signal, timeoutMs: 60_000 });
  await contactSheets(file, join(dir, 'sheets'), hook.id, { seconds: timeline.seconds, maxTiles: 12, columns: 6, rows: 2, tileWidth: 270, signal });
  const video = {
    hook: hook.id,
    say: hook.say,
    show: hook.show,
    seconds: round(timeline.seconds, 1),
    bytes: statSync(file).size,
    made_at: new Date().toISOString(),
    plan_hash: planHash(plan),
    version_hash: versionHash(plan, hook.id, { ws, footage: context.footage, ocr: context.ocr, scenes: context.sceneInputs }),
    // What the camera read outside the plan (cameraInputs), in the fingerprint above.
    camera_inputs: cameraInputs(plan, hook.id, { footage: context.footage, ocr: context.ocr }),
    presenter: timeline.segments.some((segment) => segment.face),
    music: Boolean(music),
    // Where the bed starts in its track, and the effects as they play, for whoever measures the mix.
    sound: { effects: events, bed_from: music ? from : null, model: music?.model?.id ?? null },
    shots: videoShots(timeline),
    // What its scenes were drawn from (in the fingerprint above) and which of them were used.
    ...(context.scenes.length ? { scene_inputs: context.sceneInputs, scenes: context.scenes.map((report) => ({ shot: report.shot, scene: report.scene, used: report.used })) } : {}),
    ...(draft ? { draft: true, silent } : {}),
    // Why a draft in the owner's voice made on this Mac has silent lines (draftLocalVoice), when some are.
    ...(draft && context.said && silent.length ? { said: context.said.line, ...(context.said.waiting ? { said_waiting: true } : {}) } : {}),
  };
  if (!draft) Object.assign(video, firstMade(video, dir));
  writeJson(join(dir, `${hook.id}.json`), video);
  // A draft's lines with no take are silent on purpose: the check does not report them (checkVideo `quiet`).
  const quiet = timeline.segments.filter((segment) => silent.includes(segment.id)).map((segment) => ({ from: segment.start, to: segment.start + segment.seconds }));
  if (context.check !== false) await checkCut(file, video, plan, timeline, dir, { ...context, quiet });
  if (draft) {
    // What the planner looks at before anything is paid (notes I5 6): the frames of the draft, and what came of each scene.
    discard(join(dir, `${hook.id}-sheet.png`));
    try {
      await draftSheet(file, join(dir, `${hook.id}-sheet.png`), timeline.seconds, context);
    } catch (error) {
      if (signal?.aborted) throw error;
      context.emit?.(`The sheet of the draft of ${hook.id} could not be made: ${String(error?.message ?? error).split('\n')[0]}`);
    }
    writeJson(join(dir, `${hook.id}-scenes.json`), { hook: hook.id, version_hash: video.version_hash, made_at: video.made_at, renderer: context.sceneTools?.renderer ?? null, problem: context.sceneTools && !context.sceneTools.ok ? context.sceneTools.problem : null, scenes: context.scenes });
  }
  return video;
}

/** The same version cut again is not a new video: the day it was first made goes on with it (launch.mjs launchWaiting). */
function firstMade(video, dir) {
  const replaced = readJson(join(dir, `${video.hook}.json`));
  return replaced?.version_hash === video.version_hash ? { first_made_at: replaced.first_made_at ?? replaced.made_at } : {};
}

/**
 * The check of a cut just made (check.mjs checkVideo, and checkLayout on the very frames it was cut with), kept as
 * <hook>.check.json beside it, sealed with its fingerprint and the moment it was cut: a check is shown for that cut
 * only. A finding is a warning to read, never a stop, and a check that cannot run leaves the cut as it is.
 */
async function checkCut(file, video, plan, timeline, dir, context) {
  return keepCheck(file, video, dir, context, () => checkLayout(plan, timeline));
}

/** The check of a cut whose drawing is looked at by `layout()`: checkVideo on the file, then what it finds. */
async function keepCheck(file, video, dir, context, layout) {
  const kept = join(dir, `${video.hook}.check.json`);
  discard(kept);
  // A scene that was not used, or why it was drawn the usual way (sceneShot), is a finding of this cut too.
  const scenes = (context.scenes ?? []).flatMap((report) => report.findings);
  const seal = { hook: video.hook, version_hash: video.version_hash, made_at: video.made_at };
  try {
    const { findings, measures } = await checkVideo(file, { shots: video.shots, quiet: context.quiet ?? null, signal: context.signal });
    const { change, ...measured } = measures;
    writeJson(kept, { ...seal, checked_at: new Date().toISOString(), findings: [...findings, ...layout(), ...scenes], measures: measured });
  } catch (error) {
    if (context.signal?.aborted) throw error;
    if (scenes.length) writeJson(kept, { ...seal, checked_at: new Date().toISOString(), findings: scenes, measures: null });
    context.emit?.(`The check of ${video.hook} could not run: ${String(error?.message ?? error).split('\n')[0]}`);
  }
}

// ------------------------------------------------------------- production

/**
 * Makes the versions of the plan. `cap` is the amount the user approved; the
 * production stops before spending past it. `emit(text)` reports progress.
 *
 * `hooks` names the versions to make; without it they are the ones the owner
 * has not left out. The videos of the other versions are left as they are.
 * `piece: 'still'` makes the presenter's photograph and nothing else, so it
 * can be looked at before anything is filmed from it.
 *
 * `draft: true` makes the free drafts of the versions instead (`only` or `hooks` names them): nothing is asked of fal,
 * not even a price, and nothing counts as a made video (see draftVersions). One draft at a time, and none while the
 * videos are being made: a draft's work folder is one for the workspace. Every cut, draft or kept, draws the shots
 * the plan gave a scene with that scene (sceneShot, notes I5) when it can; `renderShot(segment, context)` replaces that
 * for a draft only (cutVersion), since a kept video holds in its fingerprint only what the plan's scenes draw.
 * `connect` is how fal is reached (withFal), replaced in tests.
 */
export async function produce(options) {
  const { draft = false, renderShot = null, ws = currentWorkspace() } = options ?? {};
  // A kept video draws only the plan's scenes (sceneShot), which its fingerprint holds (sceneInputs): a shot made by
  // anything else would be sealed with a fingerprint that does not say so.
  if (renderShot && !draft) throw new Error('renderShot cuts drafts only: a kept video draws its scenes itself, and only what its fingerprint holds.');
  if (!draft) return whileMaking(ws, () => produceNow(options));
  // Taken before anything is awaited, so a second click finds it.
  if (drafting.has(ws)) throw new UserError('A draft is being cut. Wait for it to finish.');
  if (producing.has(ws)) throw new UserError('The videos are being made. Cut the draft when they are done.');
  drafting.add(ws);
  try {
    return await produceNow(options);
  } finally {
    drafting.delete(ws);
  }
}

// What is being cut now, by workspace: the drafts, and the productions (how many).
const drafting = new Set();
const producing = new Map();

/** Runs a make counted as one, so nothing else that writes over it begins meanwhile. */
async function whileMaking(ws, work) {
  producing.set(ws, (producing.get(ws) ?? 0) + 1);
  try {
    return await work();
  } finally {
    producing.set(ws, producing.get(ws) - 1);
    if (!producing.get(ws)) producing.delete(ws);
  }
}

/**
 * What a make writes down as it goes (`production.json`) and what it pays, in the ledger as it is paid. `only` are the
 * versions it is for, and `piece` the one thing it makes, if it is not a video. `run(work)` does it and says how it ended.
 */
function makeOf(ws, { plan, cap, estimate, only, piece = null, signal, emit }) {
  let spentUsd = 0;
  const state = { status: 'running', started_at: new Date().toISOString(), finished_at: null, error: null, approved_usd: round(cap), estimate_usd: estimate.usd, spent_usd: 0, step: 'Starting', plan_hash: planHash(plan), hooks: piece ? [] : only, piece };
  // Kept to a ten-thousandth: a make of one voice take costs under a cent, and rounding it to $0 hid it (notes I7 8).
  const save = () => writeJson(productionFile(ws), { ...state, spent_usd: cents4(spentUsd), paid: spending(ws) });
  const paid = () => paidIn(ws, state.started_at, spentUsd);
  return {
    state,
    paid,
    spent: () => spentUsd,
    step: (text) => {
      state.step = text;
      save();
      emit(text);
    },
    // Every dollar is written to the ledger as it is paid, before anything else can fail. A piece of one version (its
    // opening's take or clip, `line`) is that version's; a piece every version shows is shared by them.
    spend: (usd, kind = null, line = null) => {
      if (!(usd > 0)) return;
      spentUsd += usd;
      recordPaid(ws, { usd, kind, make: state.started_at, versions: paidVersions(line, only, Boolean(piece)) });
      save();
    },
    async run(work) {
      save();
      try {
        return await work();
      } catch (error) {
        state.status = signal?.aborted ? 'cancelled' : 'failed';
        state.error = signal?.aborted ? null : String(error.message ?? error).slice(0, 600);
        // A make that fails after paying for some pieces still says what it paid (the run records it).
        if (error && typeof error === 'object') error.spent_usd = paid();
        throw error;
      } finally {
        state.finished_at = new Date().toISOString();
        save();
      }
    },
  };
}

/** A folder to cut in, empty but for the fonts the words are drawn in. */
function freshWork(work) {
  try {
    removeAll(work);
  } catch {
    // Nothing is cut among what an earlier cut left there: a piece of it could be taken for one of this one.
    throw new UserError(`Another program on this computer is using ${work}. Close it, or wait a moment, and try again.`);
  }
  mkdirSync(join(work, 'fonts'), { recursive: true, mode: 0o700 });
  for (const font of readdirSync(join(ROOT, 'assets', 'fonts')).filter((name) => name.endsWith('.ttf'))) copyFileSync(join(ROOT, 'assets', 'fonts', font), join(work, 'fonts', font));
  return work;
}

/** Why nothing can be cut here, and what to do about it: the program that draws has a command that knows the right words for each computer. */
const cannotCut = (tools) => new UserError(cloud() ? tools.problem : `${tools.problem} ${helping() ? 'Run `node openadstudio.mjs doctor`: it says what to install and how.' : 'OpenAdStudio cuts the videos with ffmpeg: install it (brew install ffmpeg) and try again.'}`);

/** The plan on file as something that can be made; throws, in words, when it is not. */
function readyPlan(ws) {
  const read = readPlan(ws);
  if (!read?.plan) throw new UserError('There is no plan yet. Plan the ad first.');
  if (read.problems.length) throw new UserError(`The plan cannot be made as it is: ${read.problems[0]}`);
  return read.plan;
}

async function produceNow({ cap, hooks = null, only: chosen = null, piece = null, draft = false, renderShot = null, ws = currentWorkspace(), signal = null, emit = () => {}, connect = withFal, ask = null }) {
  // The plan as read; after a casting, the plan with the face that was kept (chooseCast).
  let plan = readyPlan(ws);
  const tools = await videoTools({ refresh: true });
  if (!tools.ok) throw cannotCut(tools);
  const asked = chosen?.length ? chosen : hooks;
  const versions = openings(plan, asked?.length ? asked : null);
  const only = versions.map((hook) => hook.id);
  if (!piece && !only.length) throw new UserError('Choose at least one version to make.');
  if (draft) return isActed(plan) ? draftFilms(plan, versions, { ws, signal, emit }) : draftVersions(plan, versions, { ws, signal, emit, tools, renderShot });
  if (piece && !(plan.presenter?.look && !plan.presenter.photo && !plan.presenter.clip)) throw new UserError('This plan has no generated presenter.');

  await refreshPrices(plan, { force: true, connect });
  // The presenter's photograph alone is asked for every version (as the page prices it): the ones chosen may all be
  // said by the voice, and then none of them needs it.
  const scope = piece ? plan.hooks.map((hook) => hook.id) : only;
  const whole = estimateFor(plan, ws, scope);
  const estimate = piece ? { ...costLines(whole.items.filter((item) => item.kind === piece)) } : whole;
  if (!Number.isFinite(cap) || estimate.usd > cap + 0.01) throw new UserError(`This now costs about $${estimate.usd.toFixed(2)} to make. Approve that amount to go on.`);

  for (const dir of [assetsDir(ws), outDir(ws)]) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const work = freshWork(workDir(ws));
  const make = makeOf(ws, { plan, cap, estimate, only, piece, signal, emit });
  const { state, step, spend, spent } = make;
  // An opening that is not in the plan any more is not this test any more. A filmed scene's video stays: it is the only one.
  const forgetOthers = () => {
    const keep = new Set(plan.hooks.map((hook) => hook.id));
    const films = new Set(finishedFilms(ws));
    for (const name of readdirSync(outDir(ws))) {
      const stem = name.replace(/\.(mp4|jpg|check\.json|json)$/, '');
      if (stem !== name && !keep.has(stem) && !films.has(stem)) discard(join(outDir(ws), name));
    }
  };
  const ready = (videos) => {
    state.status = 'done';
    state.step = `${videos.length} ${videos.length === 1 ? 'video' : 'videos'} ready.`;
    return { videos, spent_usd: make.paid() };
  };

  return make.run(async () => {
    await keepLaunched(ws);
    if (isActed(plan)) {
      const videos = await makeFilms(plan, versions, { ws, work, signal, connect, spend, left: () => cap - spent(), make: state.started_at, step, emit });
      // Nothing is taken away here: the finished video of a film is the only one there is, also when its scene left the plan.
      return ready(videos);
    }
    // The takes in the owner's voice made on this Mac first: free, and the presenter is filmed saying them.
    if (!piece) await generateLocalVoice(plan, ws, { emit: step, signal, only });
    // Only a line that is paid opens fal: a version with nothing but takes made on this Mac pays nothing.
    const needsFal = estimate.lines.some((line) => !line.local);
    if (needsFal) {
      await connect(async (fal) => {
        const first = await generateFirst(plan, ws, { fal, emit: step, signal, spend, only: scope, kinds: piece ? [piece] : null });
        // A casting was made: the photograph that looks least generated becomes the plan's before anything is filmed from it.
        if (first.cast) {
          plan = await chooseCast(plan, ws, { emit: step, signal, ask });
          state.plan_hash = planHash(plan);
        }
        if (!piece) await generateOwnVoice(plan, ws, { fal, emit: step, signal, spend, only });
        if (!piece) await generatePresenter(plan, ws, { fal, emit: step, signal, spend, cap, spent, only });
      });
    }
    if (piece) {
      state.status = 'done';
      state.step = 'The presenter is ready to look at.';
      return { videos: [], spent_usd: make.paid() };
    }

    const { jobs, stillKey, lipsyncKeys, voiceKeys } = inventory(plan, ws, only);
    // The camera frames with the reading of the footage (how tall its letters are, light or dark): a recording the
    // versions show that has none yet (indexed before it was read, or by older rules) is read first.
    let footage = listFootage(ws);
    if (unreadIn(plan, versions, footage).length) {
      step('Reading your recordings.');
      await indexFootage(ws, { signal });
      footage = listFootage(ws);
      for (const file of unreadIn(plan, versions, footage)) triedReading.add(readingKey(file));
    }
    footage = await sizedFootage(ws, footage);
    const context = { ws, work, plan, signal, voiceKeys, lipsyncKeys, stillKey, footage, ocr: tools.ocr, music: null, renderShot: sceneShot, sceneTools: await scenesReady(plan, versions), emit };
    context.music = await musicBed(plan, ws, jobs.find((job) => job.kind === 'music')?.key, { signal });
    const videos = [];
    for (const [index, hook] of versions.entries()) {
      signal?.throwIfAborted();
      step(versions.length === 1 ? 'Cutting the video.' : `Cutting version ${index + 1} of ${versions.length}.`);
      videos.push(await cutVersion(plan, hook, ws, context));
    }
    forgetOthers();
    return ready(videos);
  }).finally(() => discard(work));
}

/** HyperFrames, looked for again when one of `versions` names a scene (a new install is found without a restart). */
const scenesReady = (plan, versions) => (versions.some((hook) => scenesOf(plan, hook.id).length) ? sceneTools({ refresh: true }) : Promise.resolve(knownSceneTools()));

/**
 * The free drafts of `versions`: cut as the videos are (cutVersion with `draft`), from what is already on disk, into
 * creative/draft/. No fal client is opened and nothing is spent; the production record of the made videos is left as
 * it is. Answers `{ drafts, spent_usd: 0 }`.
 */
async function draftVersions(plan, versions, { ws, signal, emit, tools, renderShot }) {
  // The owner's voice made on this Mac is free: its missing takes are made first, so the draft speaks.
  const said = await draftLocalVoice(plan, ws, versions.map((hook) => hook.id), { emit, signal });
  const { jobs, stillKey, lipsyncKeys, voiceKeys } = inventory(plan, ws, versions.map((hook) => hook.id));
  const work = freshWork(join(creativeDir(ws), 'draft-work'));
  try {
    const footage = await sizedFootage(ws);
    const context = { ws, work, plan, signal, voiceKeys, lipsyncKeys, stillKey, footage, ocr: tools.ocr, music: null, draft: true, renderShot: renderShot ?? sceneShot, sceneTools: await scenesReady(plan, versions), emit, ...(said ? { said } : {}) };
    context.music = await musicBed(plan, ws, jobs.find((job) => job.kind === 'music')?.key, { signal });
    const drafts = [];
    // One version that cannot be cut does not keep the others from theirs: the error names the ones that failed.
    const failed = [];
    let first = null;
    for (const [index, hook] of versions.entries()) {
      signal?.throwIfAborted();
      emit(versions.length === 1 ? 'Cutting the draft.' : `Cutting draft ${index + 1} of ${versions.length}.`);
      try {
        drafts.push(await cutVersion(plan, hook, ws, context));
      } catch (error) {
        if (signal?.aborted) throw error;
        failed.push(hook.id);
        first ??= error;
      }
    }
    if (first) throw Object.assign(first instanceof Error ? first : new Error(String(first)), { failed });
    return { drafts, spent_usd: 0 };
  } finally {
    discard(work);
  }
}

// ------------------------------------------------------------- filmed scenes

/**
 * A plan of filmed scenes (script.mjs) goes through the same doors as any other: the same approval, ledger, folders,
 * records and checks. What differs is here: each version is one take, sketched for nothing (stage.mjs), filmed once on
 * fal and finished for nothing as many times as wanted (shoot.mjs, finish.mjs).
 */
const takeFile = (ws) => (key) => asset(ws, 'take', key, 'mp4');
const sketchDir = (ws) => join(creativeDir(ws), 'sketch');

/** The takes of the plan's versions already paid for, by the name they are kept under. */
const filmedTakes = (plan, ws) => new Set(plan.hooks.map((hook) => takeKey(plan, hook)).filter((key) => takeKept(takeFile(ws)(key))));

/**
 * The films fal took whose answer never came back, by the name of their take: made, or being made, and paid for if so.
 * They are read before anything else is filmed (makeFilms), and until then their scenes are as good as filmed: a change
 * to one would leave a paid film behind and pay for another.
 */
const heldTakes = (ws) => Object.fromEntries(Object.entries(attemptsOf(ws).jobs).filter(([key, job]) => job.endpoint_id === FILMING.endpoint && !takeKept(takeFile(ws)(key))));

/** The same, to be read now. The job of a film that is written down is let go first: the process was closed right between the two. */
function toRead(ws) {
  const held = heldTakes(ws);
  letGo(ws, ...Object.keys(attemptsOf(ws).jobs).filter((key) => !held[key] && takeKept(takeFile(ws)(key))));
  return held;
}

/** The scenes of a plan whose film is paid for and here, by name. */
export const filmedScenes = (plan, ws = currentWorkspace()) => {
  const have = filmedTakes(plan, ws);
  return plan.hooks.filter((hook) => have.has(takeKey(plan, hook))).map((hook) => hook.id);
};

/**
 * What the films that are on no ledger may cost, in dollars: `held`, the ones fal took and has not given back, and `maybe`,
 * the ones it may have charged for and nobody will ever know (attemptsFile), begun after `since`.
 */
export function filmsAtFal(ws = currentWorkspace(), { since = null } = {}) {
  const held = Object.values(heldTakes(ws));
  const ids = new Set(held.map((job) => job.request_id));
  const add = (list) => list.reduce((sum, usd) => sum + (Number.isFinite(usd) ? usd : 0), 0);
  const maybe = Object.entries(attemptsOf(ws).maybe ?? {}).filter(([name, { at }]) => !ids.has(name) && !(Date.parse(at) < Date.parse(since ?? '')));
  return { held: add(held.map((job) => job.about?.usd)), maybe: round(add(maybe.map(([, { usd }]) => usd)), 2) };
}

/** The scenes of a plan whose film is paid for, by name: it is here, or fal has it and it comes by itself (heldTakes). */
export const paidScenes = (plan, ws = currentWorkspace()) => {
  const have = new Set([...filmedTakes(plan, ws), ...Object.keys(heldTakes(ws))]);
  return plan.hooks.filter((hook) => have.has(takeKey(plan, hook))).map((hook) => hook.id);
};

/** Whether a version of the plan before a change (as written) is filmed: then only the owner's words may change its scene. */
function filmedIn(before, ws) {
  const plan = normalizePlan(before)?.plan;
  const done = new Set(paidScenes(plan, ws));
  const written = Array.isArray(before.hooks) ? before.hooks : [];
  return (hook) => done.has(plan.hooks[written.indexOf(hook)]?.id);
}

/**
 * The versions that are or were ads (`launch/launch.json`, and `launch/history/` for the launches before it). A new
 * version takes none of their names, or its numbers would be read as its own and its video kept over theirs.
 */
export function launchedNames(ws = currentWorkspace()) {
  const names = launches(ws).flatMap((launch) => [...Object.keys(launch?.ads ?? {}), ...(Array.isArray(launch?.settings?.hooks) ? launch.settings.hooks : [])]);
  return [...new Set(names)].filter((name) => /^[a-z0-9-]{1,40}$/.test(name));
}

/** The launch on file first (null when there is none), then the ones before it. */
function launches(ws) {
  const dir = join(workspaceDir(ws), 'launch');
  const past = existsSync(join(dir, 'history')) ? readdirSync(join(dir, 'history')).filter((name) => name.endsWith('.json')) : [];
  return [join(dir, 'launch.json'), ...past.map((name) => join(dir, 'history', name))].map(readJson);
}

/** The scenes whose finished video is on disk, whatever plan they were in. */
export const finishedFilms = (ws = currentWorkspace()) =>
  (existsSync(outDir(ws)) ? readdirSync(outDir(ws)) : [])
    .filter((name) => /^[a-z0-9-]{1,40}\.json$/.test(name) && onFile(join(outDir(ws), name.replace(/json$/, 'mp4'))) && readJson(join(outDir(ws), name))?.kind === ACTED)
    .map((name) => name.replace(/\.json$/, ''));

/**
 * Keeps the video of every version that is an ad beside its launch (`launch/videos/<id>.mp4` and its still), before a
 * make can write over it or take it away: it is what people are shown, and TikTok gives no copy back.
 */
export async function keepLaunched(ws = currentWorkspace()) {
  const [launch, ...past] = launches(ws);
  const dir = join(workspaceDir(ws), 'launch', 'videos');
  for (const name of launchedNames(ws)) {
    const video = readJson(join(outDir(ws), `${name}.json`));
    // The launch on file says which video its ad is; the ones before it only speak for a name it does not have.
    const known = launch?.videos?.[name] || launch?.ads?.[name] ? [launch] : past;
    const ran = known.map((one) => one?.videos?.[name]).filter(Boolean);
    if (!video || ![video.version_hash, video.plan_hash].some((hash) => hash && ran.includes(hash)) || !hasVideo(outDir(ws), { ...video, hook: name }) || onFile(join(dir, `${name}.mp4`))) continue;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const ext of ['jpg', 'mp4']) {
      const [made, copy] = [join(outDir(ws), `${name}.${ext}`), join(dir, `${name}.${ext}`)];
      if (!onFile(made)) continue;
      // Without its copy nothing is written over it: an error here stops whoever was about to.
      if (cloud()) await copyKept(made, copy);
      else copyFileSync(made, copy);
    }
  }
}

/** What a second of film costs, at the last known price. */
export const filmPrice = () => filmingCost({ seconds: 1 }, prices.values);

/**
 * Which versions are filmed and what filming each one costs at the last known price, for the page and the chat. `held`:
 * fal took it and its answer never came back; it is looked for first, and that price is only paid if it is not there.
 * `earlier`: it is asked to be filmed again, and the film of the take before is here for the scene as it is now. In the
 * web version, `sketch`: whether its drawing came, which is what fal films from; `lost`: it was filmed and paid for, and
 * fal had its film no more when it was brought; `key`: the name of the film of its script as it is, for the yes to pay it;
 * `doubt`: fal may have charged for one that is not here, since the owner stopped it (`stopped`) or since fal never
 * answered when it was asked (`asked`).
 */
function filmsState(plan, ws) {
  const have = filmedTakes(plan, ws);
  const held = heldTakes(ws);
  const { sent, stopped } = attemptsOf(ws);
  const doubt = (key) => (stopped?.[key] ? 'stopped' : sent[key] !== undefined ? 'asked' : null);
  return Object.fromEntries(
    plan.hooks.map((hook) => {
      const key = takeKey(plan, hook);
      const earlier = !have.has(key) && hook.take && takeKept(takeFile(ws)(takeKey(plan, { ...hook, take: hook.take - 1 })));
      return [hook.id, { filmed: have.has(key), usd: round(filmingCost(hook, prices.values)), ...(!have.has(key) && held[key] ? { held: true } : {}), ...(earlier ? { earlier: true } : {}), ...(cloud() ? { key, sketch: sketchOn(ws, hook), ...(!have.has(key) && takeRecord(takeFile(ws)(key))?.lost ? { lost: true } : {}), ...(!have.has(key) && doubt(key) ? { doubt: doubt(key) } : {}) } : {}) }];
    })
  );
}

function paidFilms(plan, ws) {
  const films = filmsState(plan, ws);
  return plan.hooks
    .map((hook) =>
      films[hook.id].filmed || films[hook.id].held
        ? `- \`${hook.id}\`: ${films[hook.id].filmed ? 'filmed and paid for' : 'sent to be filmed already, and its film is still to be brought'}. Its captions, cards, closing and pace change for nothing. Its people, place, light, lines, times, action and sketch are what was filmed: changing any of them means filming it again, about $${films[hook.id].usd.toFixed(2)}.`
        : `- \`${hook.id}\`: not filmed yet, so anything in it changes for nothing. Filming it costs about $${films[hook.id].usd.toFixed(2)}.`
    )
    .join('\n');
}

const marks = new Map();
/** What a picture file is, by its content: read once while the file stays the same. */
function markOf(file) {
  const { mtimeMs, size } = statSync(file);
  const known = marks.get(file);
  if (known?.at === mtimeMs && known.size === size) return known.mark;
  const mark = createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 16);
  marks.set(file, { at: mtimeMs, size, mark });
  return mark;
}

/**
 * Whose ad it is, as its cards and closing show it: the business's name, its colour unless the plan has its own, its
 * logo, and the networks it says it posts to, in its own words about what it does.
 */
function brandOn(plan, hook, ws, footage = listFootage(ws)) {
  const brand = brandState(ws);
  const business = normalizeBusiness(readJson(join(workspaceDir(ws), 'business.json')));
  const logo = [hook?.end?.logo, brand?.logo].find((name) => name && footage.some((file) => file.name === name && file.kind === 'image'));
  return {
    name: business?.name ?? null,
    color: plan.look ? null : (brand?.color ?? null),
    logo: logo ? join(footageDir(ws), logo) : null,
    networks: networksIn([business?.one_liner, business?.offer?.what, ...(business?.value_props ?? [])].filter(Boolean).join('\n')),
  };
}

/** What the finish of a version takes from outside its plan (in its fingerprint, script.mjs filmKey). */
function filmInputs(plan, hookId, ws, footage = listFootage(ws)) {
  const hook = plan.hooks.find((one) => one.id === hookId);
  const { name, color, logo, networks } = brandOn(plan, hook, ws, footage);
  return { name, color, logo: logo && existsSync(logo) ? markOf(logo) : null, ...(hook?.cards && networks.length ? { networks } : {}) };
}

/** The checks of a plan of filmed scenes before anything is paid: its words, its script and sketch, and what its finish would draw. */
function filmChecks(plan, ws, footage) {
  const business = withQuotes(normalizeBusiness(readJson(join(workspaceDir(ws), 'business.json')), { site: readInputs(ws)?.url }), readInputs(ws)?.quotes ?? []);
  try {
    // A head at the side of the picture is told while the scene can still be drawn again: nobody films one twice for it.
    const paid = new Set(paidScenes(plan, ws));
    const findings = checkFilms(plan, { business, competitors: readCompetitors(ws).competitors }).filter((finding) => finding.id !== 'sketch-head-aside' || !paid.has(finding.shot));
    for (const hook of openings(plan)) {
      if (!hook.stage || !hook.lines.length) continue;
      const { name, color } = brandOn(plan, hook, ws, footage);
      const film = finishFilm(plan, hook, { brand: { name, color, logo: null }, notice: aiNotice(plan, hook.id) });
      findings.push(...checkFilm(film, filmAss(film).ass).map((finding) => ({ ...finding, film: hook.id })));
    }
    return findings;
  } catch {
    // The checks are advice: a plan they cannot read is shown without them.
    return [];
  }
}

const sketchFile = (hook, ws) => join(sketchDir(ws), `${sketchKey(hook)}.mp4`);
/** Whether the sketch of that very scene is kept. */
export const sketchOn = (ws, hook) => Boolean(hook?.stage && onFile(sketchFile(hook, ws)));

/** The sketch of a version as a video, drawn once for each state of its scene. The server draws nothing: there it is the one the person's agent sent. */
async function sketchOf(hook, ws, { signal }) {
  const file = sketchFile(hook, ws);
  if (onFile(file)) return file;
  if (cloud()) throw new UserError(`Your agent has not drawn “${hook.name ?? hook.id}” yet, and fal films from the drawing.`);
  mkdirSync(sketchDir(ws), { recursive: true, mode: 0o700 });
  return drawSketch(hook, file, { signal });
}

/**
 * Sketches of scenes the plan does not have any more: drawn again in seconds, so they are not kept. On the server, where
 * only the person's agent can draw them again, they stay a day: a change that is taken back finds them.
 */
async function forgetSketches(plan, ws) {
  if (!existsSync(sketchDir(ws))) return;
  const wanted = new Set(plan.hooks.filter((hook) => hook.stage).map((hook) => `${sketchKey(hook)}.mp4`));
  for (const name of new Set(readdirSync(sketchDir(ws)).map((one) => one.replace(/\.kept\.json$/, '')))) {
    const file = join(sketchDir(ws), name);
    if (!wanted.has(name) && !(cloud() && Date.now() - Date.parse(onFile(file)?.at) < DAY_MS)) await dropKept(file);
  }
}

/**
 * Finishes one version from its take, or as a free draft: from the take when it is filmed already, else from its
 * sketch with the computer's own voices reading the lines. It leaves the same files as cutVersion.
 */
async function finishVersion(plan, hook, ws, { work, signal, draft = false, emit = () => {} }) {
  const take = takeFile(ws)(takeKey(plan, hook));
  const real = Boolean(onFile(take));
  if (!real && !draft) throw new UserError(`“${hook.name ?? hook.id}” is not filmed yet.`);
  const [source, sound, heard] = await Promise.all(
    real
      ? [take, soundOfFile(take, { signal }), wordsOfTake(take, { language: plan.language, work, signal })]
      : [sketchOf(hook, ws, { signal }), guideSound(plan, hook, { work, signal }), null]
  );
  const inputs = filmInputs(plan, hook.id, ws);
  const { name, color, logo, networks } = brandOn(plan, hook, ws);
  const brand = { name, color, logo: await logoSize(logo), networks };
  const { film, ass, bytes, drawn } = await cutFilm(plan, hook, { source, sound, heard, draft, sketch: !real, brand, logo: brand.logo ? logo : null, notice: aiNotice(plan, hook.id), work, level: (from, to) => level(from, to, { signal, cwd: work }), tags: TAGS, signal });

  if (real && film.cards && !drawn) emit(`“${hook.name ?? hook.id}” has its product on plain cards: ${findChrome() ? 'the animation could not be drawn this time. Finish it again, for nothing, to try once more.' : 'the animation needs Google Chrome on this computer.'}`);

  const dir = draft ? draftDir(ws) : outDir(ws);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, `${hook.id}.mp4`);
  copyOver(join(work, `${hook.id}.out.mp4`), file);
  discard(join(work, `${hook.id}.out.mp4`));
  await Promise.all([
    ffmpeg(['-ss', '0.7', '-i', file, '-frames:v', '1', '-vf', 'scale=540:-2', '-q:v', '3', join(dir, `${hook.id}.jpg`)], { signal, timeoutMs: 60_000 }),
    contactSheets(file, join(dir, 'sheets'), hook.id, { seconds: film.seconds, maxTiles: 12, columns: 6, rows: 2, tileWidth: 270, signal }),
    draft ? draftSheet(file, join(dir, `${hook.id}-sheet.png`), film.seconds, { signal, work }) : null,
    // The server cannot cut the cover of the ad: it goes with the video.
    helping() && !draft ? cutCover(file, join(dir, `${hook.id}-cover.jpg`), { signal }) : null,
  ]);
  const video = {
    hook: hook.id,
    say: hook.say,
    show: hook.show,
    seconds: round(film.seconds, 1),
    bytes,
    made_at: new Date().toISOString(),
    plan_hash: planHash(plan),
    version_hash: versionKey(plan, hook.id, inputs),
    kind: plan.kind,
    // The film it is cut from, by the name of its take.
    ...(real ? { take: takeKey(plan, hook) } : {}),
    presenter: false,
    music: false,
    sound: { effects: [], bed_from: null, model: null },
    shots: film.shots,
    // Which second of the film each stretch of the video is, for a cut asked for in seconds of the video (tasks.mjs checksText).
    pieces: film.pieces.map((piece) => ({ at: round(piece.at / film.fps, 2), from: round(piece.from / film.fps, 2), to: round(piece.to / film.fps, 2) })),
    ...(draft ? { draft: true, sketch: !real, silent: sound ? [] : film.shots.filter((shot) => shot.say).map((shot) => shot.id) } : {}),
    // Which file this is about: the server believes no other.
    ...(helping() ? { sha256: createHash('sha256').update(readFileSync(file)).digest('hex') } : {}),
  };
  if (!draft) Object.assign(video, firstMade(video, dir));
  writeJson(join(dir, `${hook.id}.json`), video);
  const layout = () => [...checkFilm(film, ass), ...misheard(film).map((line) => ({ id: 'misheard', level: 'warn', shot: `l${line.line}`, at: round(line.at, 1), what: `Line ${line.line} is written “${line.say}” and sounds like “${line.heard}”.`, fix: 'Listen to it before you launch it. If it is wrong, film it again.' }))];
  // A sketch stands still and flat on purpose: only what is drawn over it is checked.
  if (real) await keepCheck(file, video, dir, { signal, emit }, layout);
  else writeJson(join(dir, `${hook.id}.check.json`), { hook: hook.id, version_hash: video.version_hash, made_at: video.made_at, checked_at: new Date().toISOString(), findings: layout(), measures: null });
  return video;
}

/** The free drafts of a plan of filmed scenes: nothing is asked of fal, not even a price. */
async function draftFilms(plan, versions, { ws, signal, emit }) {
  const work = freshWork(join(creativeDir(ws), 'draft-work'));
  await forgetSketches(plan, ws);
  try {
    const drafts = [];
    const failed = [];
    let first = null;
    for (const [index, hook] of versions.entries()) {
      signal?.throwIfAborted();
      emit(versions.length === 1 ? 'Drawing the free preview.' : `Drawing free preview ${index + 1} of ${versions.length}.`);
      try {
        drafts.push(await finishVersion(plan, hook, ws, { work, signal, draft: true, emit }));
      } catch (error) {
        if (signal?.aborted) throw error;
        failed.push(hook.id);
        first ??= error;
      }
    }
    if (first) throw Object.assign(first instanceof Error ? first : new Error(String(first)), { failed });
    return { drafts, spent_usd: 0 };
  } finally {
    discard(work);
  }
}

/** Films what is not filmed yet, all at once, and finishes every version asked for. `make` is when this one started. */
async function makeFilms(plan, versions, { ws, work, signal, connect, spend, left, make, step, emit }) {
  let listening = null;
  await haveFilms(plan, versions, {
    ws, signal, connect, spend, left, make, step, emit,
    // The listener is downloaded, the first time, while fal films: neither waits for the other.
    meanwhile: (due) => {
      listening = getListener({ signal, emit: due.length ? emit : step }).then(
        () => null,
        (error) => error
      );
    },
  });
  await listening;
  signal?.throwIfAborted();
  return finishAll(plan, versions, { ws, work, signal, step, emit });
}

/**
 * The half of a make that pays, and the one the server does: every film of `versions` is here when it ends. First what
 * fal has from before and what is paid for and was not brought; then the ones nobody filmed, all at once, for no more
 * than `left()`. `meanwhile(due)` is told which ones those are before fal is asked.
 */
async function haveFilms(plan, versions, { ws, signal, connect, spend, left, make, step, emit, meanwhile = () => {} }) {
  // No film is asked for, and paid, while one like it is there to be brought. A make that only finishes what is filmed
  // needs nothing of fal, connected or not.
  const held = toRead(ws);
  const films = versions.some((hook) => !takeKept(takeFile(ws)(takeKey(plan, hook))));
  let still = {};
  if (films && Object.keys(held).length) {
    step('Looking for the films fal had already been asked for.');
    still =
      (await connect((fal) => readHeld(held, { fal, needed: new Set(versions.map((hook) => takeKey(plan, hook))), ...heldIn(ws), emit: step, signal })).catch((error) => {
        if (!cloud() || signal?.aborted || error instanceof UserError) throw error;
        throw new UserError('fal cannot be reached now, so nothing new was asked for. The film it was asked for before is not lost: it comes by itself, and is not paid for again. Try again in a few minutes.');
      })) ?? {};
  }
  const due = await takesDue(plan, versions, { takeFile: takeFile(ws), emit: step, signal });
  meanwhile(due);
  // One that fal has and would not give now is not asked for again: it would be paid twice. The others go on without it.
  const kept = due.filter(({ key }) => still[key]);
  const asked = due.filter(({ key }) => !still[key]);
  const bare = cloud() ? asked.filter(({ hook }) => !sketchOn(ws, hook)) : [];
  const wanted = asked.filter((one) => !bare.includes(one));
  if (wanted.length) {
    needRoom(wanted.length * FILM_ROOM);
    await connect((fal) =>
      filmTakes(plan, wanted, { fal, sketchFile: (hook) => sketchOf(hook, ws, { signal }), ...(cloud() ? { look: (hook, path) => lookAgain(ws, hook, path) } : {}), run: (requests) => runPieces(fal, ws, requests, { signal }), keepAll: (items, each) => keepAll(items, each, signal), spend, drop: (key) => letGo(ws, key), prices: prices.values, left, make, emit: step, signal })
    ).catch(async (error) => {
      if (signal?.aborted) saveAttempts(ws, (now) => {
        for (const { key } of wanted) if (now.jobs[key]) mayHavePaid(now, now.jobs[key].request_id, now.jobs[key].about?.usd);
      });
      if (cloud() && signal?.aborted && (await afterStop(ws, wanted.map(({ key }) => key), connect)) && error && typeof error === 'object') error.left = 'fal had it already and was told to stop. It may charge for it all the same.';
      // Cut off while fal films: the job is kept, so the owner is told it is not lost, instead of how the call failed.
      const waiting = heldTakes(ws);
      if (signal?.aborted || error instanceof UserError) throw error;
      if (cloud() && wanted.some(({ key }) => attemptsOf(ws).sent[key] !== undefined)) throw new UserError('The connection to fal was lost while it was being asked to film, and it may have begun. Press the button again: if it has, you are told before anything more is asked.');
      if (!wanted.some(({ key }) => waiting[key])) throw error;
      // On the server no button brings it: whoever is there, or nobody, it is looked for until it comes (bringTakes).
      throw new UserError(`The connection to fal was lost while it was filming. fal goes on with it: ${cloud() ? 'the film comes by itself when it is ready, and is not paid for again.' : 'press the button again in a few minutes and the film is brought, not paid again.'}`);
    });
  }
  if (kept.length) throw new UserError(`fal could not film “${kept[0].hook.name ?? kept[0].hook.id}”: ${still[kept[0].key]}`);
  if (bare.length) throw new UserError(`Your agent has not drawn ${bare.map(({ hook }) => `“${hook.name ?? hook.id}”`).join(' and ')} yet, and fal films from the drawing. ${wanted.length ? 'The others are filmed.' : 'Nothing was asked of fal.'}`);
}

/** How long whoever pressed Stop waits for what fal says of it. */
const STOP_MS = 10_000;

/**
 * Stop was pressed when fal had these films already, and fal was told to stop them too. It is asked at once what became of
 * each: one that was made all the same is paid for and comes like any other, and one it goes on with is brought later. One
 * it let go may be charged for too, which fal does not say: the mark stays, for the page and their agent to tell it.
 * Answers whether fal had any.
 */
async function afterStop(ws, keys, connect) {
  const held = Object.fromEntries(Object.entries(heldTakes(ws)).filter(([key]) => keys.includes(key)));
  if (!Object.keys(held).length) return false;
  const at = new Date().toISOString();
  saveAttempts(ws, (now) => (now.stopped = { ...now.stopped, ...Object.fromEntries(Object.keys(held).map((key) => [key, at])) }));
  // As one that is being brought: whoever looks for films meanwhile waits for this answer, and none is paid for twice.
  if (!bringing.has(ws)) bringing.set(ws, connect((fal) => readHeld(held, { fal, ...heldIn(ws) })).then(() => [], () => []).finally(() => bringing.delete(ws)));
  let timer;
  await Promise.race([bringing.get(ws), new Promise((done) => (timer = setTimeout(done, STOP_MS)))]);
  clearTimeout(timer);
  return true;
}

/**
 * What fal had been asked for when the make of a run begun at `since` was cut short, of the scenes it was for: `film` when
 * fal took one, or had made it; `asking` when one was on its way there and no answer came, so nobody knows; `nothing` when
 * none had gone yet.
 */
export function askedOfFal(ws, since) {
  const make = productionOf(ws);
  // It ended before it wrote anything down: what is on file is another one's.
  if (!(make?.started_at >= since)) return 'nothing';
  const plan = readPlan(ws)?.plan;
  const keys = isActed(plan) ? plan.hooks.filter((hook) => make.hooks?.includes(hook.id)).map((hook) => takeKey(plan, hook)) : [];
  const [held, { sent }] = [heldTakes(ws), attemptsOf(ws)];
  if (make.spent_usd > 0 || keys.some((key) => held[key])) return 'film';
  return keys.some((key) => sent[key] !== undefined) ? 'asking' : 'nothing';
}

/** What the films held at fal are read with (shoot.mjs readHeld): one that is made goes in the ledger, under the make that asked for it. */
const heldIn = (ws) => ({
  takeFile: takeFile(ws),
  // A make films a scene once: a line of that make for that scene is this very payment, written right before the process was closed.
  paid: ({ usd, make, hook }) => {
    const there = make && hook && ledgerOf(ws).entries.some((entry) => entry.kind === 'take' && entry.make === make && entry.versions?.includes(hook));
    if (!there) recordPaid(ws, { usd, kind: 'take', make, versions: hook ? [hook] : [] });
  },
  drop: (key, answer) =>
    saveAttempts(ws, (now) => {
      // Made all the same, it is on the ledger.
      if (answer?.ok && now.jobs[key]) mayHavePaid(now, now.jobs[key].request_id, null);
      delete now.jobs[key];
      // fal said it failed, so nothing was paid: asked again, it is another piece, and not one it has seen (runAttempts `careful`).
      if (cloud() && answer?.ended) now.attempts[key] = (now.attempts[key] ?? 0) + 1;
    }),
});

/** The other half, for nothing: each version cut from its film. */
async function finishAll(plan, versions, { ws, work, signal, step, emit }) {
  const videos = [];
  for (const [index, hook] of versions.entries()) {
    signal?.throwIfAborted();
    step(versions.length === 1 ? 'Editing the video.' : `Editing video ${index + 1} of ${versions.length}.`);
    videos.push(await finishVersion(plan, hook, ws, { work, signal, emit }));
  }
  return videos;
}

// ------------------------------------------------------------- the web version: each half on its own

/**
 * The scene whose script is not the one the owner said yes to film, in words, or null. `scripts`: the key of each film as
 * it was on their page: an agent may have written another since, or a longer one inside the same limit.
 */
export function rewritten(plan, scripts) {
  const other = isActed(plan) && plan.hooks.find((hook) => Object.hasOwn(scripts ?? {}, hook.id) && takeKey(plan, hook) !== scripts[hook.id]);
  return other ? `The script of “${other.name ?? other.id}” changed since you were asked, so nothing was filmed. Look at it first.` : null;
}

/**
 * The server's half of a make: the films of `hooks` (without it, of every scene in the test) for no more than `cap`, which
 * the person approved, each from the script they saw (`scripts`). Their agent cuts them on their own computer
 * (finishScenes) and sends them back (acceptVideo).
 */
export async function filmScenes({ cap, hooks = null, scripts = null, ws = currentWorkspace(), signal = null, emit = () => {}, connect = withFal } = {}) {
  if (helping()) throw new UserError('Nothing is paid from here: films are made from the dashboard.');
  return whileMaking(ws, async () => {
    // What is being brought right now is waited for: read twice, it would be written down as paid twice.
    await bringing.get(ws)?.catch(() => {});
    const plan = readyPlan(ws);
    if (!isActed(plan)) throw new UserError('Only a plan of filmed scenes can be filmed here.');
    const other = rewritten(plan, scripts);
    if (other) throw new UserError(other);
    const versions = openings(plan, hooks?.length ? hooks : null);
    if (!versions.length) throw new UserError('Choose at least one scene to film.');
    await refreshPrices(plan, { force: true, connect });
    const only = versions.map((hook) => hook.id);
    const estimate = estimateFor(plan, ws, only);
    if (!Number.isFinite(cap) || estimate.usd > cap + 0.01) throw new UserError(`This now costs about $${estimate.usd.toFixed(2)} to make. Approve that amount to go on.`);
    mkdirSync(assetsDir(ws), { recursive: true, mode: 0o700 });
    const here = () => versions.filter((hook) => onFile(takeFile(ws)(takeKey(plan, hook)))).map((hook) => hook.id);
    const before = here();
    const make = makeOf(ws, { plan, cap, estimate, only, signal, emit });
    return make.run(async () => {
      await haveFilms(plan, versions, { ws, signal, connect, spend: make.spend, left: () => cap - make.spent(), make: make.state.started_at, step: make.step, emit });
      const filmed = here().filter((id) => !before.includes(id));
      make.state.status = 'done';
      make.state.step = `${filmed.length} ${filmed.length === 1 ? 'scene' : 'scenes'} filmed.`;
      return { filmed, spent_usd: make.paid() };
    });
  });
}

/**
 * The other half, in the workshop of whoever has one (helper/steps.mjs): the scenes of `hooks`, or every one that is ready,
 * cut from the films that came with the work. For nothing and asking nobody: no price, no payment, no connection. The
 * listener is for whoever calls it to bring.
 */
export async function finishScenes({ hooks = null, ws = currentWorkspace(), signal = null, emit = () => {} } = {}) {
  return whileMaking(ws, async () => {
    const plan = readyPlan(ws);
    if (!isActed(plan)) throw new UserError('Only a plan of filmed scenes can be finished here.');
    const tools = await videoTools({ refresh: true });
    if (!tools.ok) throw cannotCut(tools);
    const versions = openings(plan, hooks?.length ? hooks : toFinish(ws));
    if (!versions.length) throw new UserError('No scene is waiting to be finished.');
    mkdirSync(outDir(ws), { recursive: true, mode: 0o700 });
    const work = freshWork(workDir(ws));
    try {
      return { videos: await finishAll(plan, versions, { ws, work, signal, step: emit, emit }) };
    } finally {
      discard(work);
    }
  });
}

// ---- a film that its owner's agent cuts by itself (cut.mjs), on the computer of the person

const cutDir = (ws, id) => join(workspaceDir(ws), ...CUT.folder(id).split('/'));

/** The icons an ad may show: of the networks it names, or, when what it shows is a post and it names none, of the ones the business posts to. */
function iconsOf(hook, networks) {
  const { title, tag, items = [] } = hook.cards ?? {};
  const named = networksIn([...hook.lines.map((line) => line.say), title, tag, ...items.flatMap((item) => [item.title, item.line])].filter(Boolean).join('\n'));
  const own = [...new Set([...named, ...items.flatMap((item) => item.networks ?? [])])];
  return own.length ? own : hook.cards ? networks : [];
}

/**
 * What whoever cuts the film of a scene is given, as what goes in its folder (`given`), and its brief (`brief(told)`, with
 * what the server says of working there). No program is started for it: the film is here, and what it is like is read in its
 * first bytes. The video there is of it, when it is of this very film, goes beside it: a change is made from there.
 */
export async function filmToCut(id, { ws = currentWorkspace() } = {}) {
  const { plan, hook } = sceneOf(ws, id);
  const take = takeKey(plan, hook);
  const film = takeFile(ws)(take);
  const first = await firstOf(film);
  if (!first) throw new UserError(`“${hook.name ?? hook.id}” is not filmed yet.`);
  // One whose index is not among them is as every film is asked for.
  const facts = mp4Facts(first);
  const seen = facts?.seconds && facts.frames ? { width: facts.width, height: facts.height, seconds: facts.seconds, fps: Math.round(facts.frames / facts.seconds) } : { width: 720, height: 1280, seconds: takeRecord(film)?.seconds ?? hook.seconds, fps: 24 };
  const { name, color, logo, networks } = brandOn(plan, hook, ws);
  const video = join(outDir(ws), `${id}.mp4`);
  const made = readJson(join(outDir(ws), `${id}.json`));
  const same = made?.take === take;
  const before = same && onFile(video) ? video : null;
  const said = same ? (made.said ?? []) : [];
  const given = packCut(hook, { film, before, said, seconds: seen.seconds, logo: logo && existsSync(logo) ? logo : null, networks: iconsOf(hook, networks) });
  const { one_liner: does } = normalizeBusiness(readJson(join(workspaceDir(ws), 'business.json'))) ?? {};
  return {
    given,
    brief: (told = {}) =>
      cutBrief(hook, {
        film: seen,
        given,
        brand: { name, color: colourOf(plan, { color }), about: does ?? null },
        before: same && (made.how || before) ? { how: made.how ?? null, video: before ? 'before.mp4' : null } : null,
        found: said.length > 0,
        notice: aiNotice(plan, id),
        language: plan.language,
        ...told,
      }),
  };
}

/** Whether what came as the video of a scene can be one, by its first bytes: throws a UserError that says all that is wrong with it. */
export function lookAtVideo(id, first, { bytes }, { ws = currentWorkspace() } = {}) {
  const faults = faultsOf(first, sceneOf(ws, id).hook, { bytes });
  if (faults.length) throw new UserError(faults.join(' '));
  return { seconds: mp4Facts(first).seconds };
}

/** The same for its cover: a picture of the size of the video. */
export const lookAtCover = (first, facts) => isStill({ whole: true })(first, facts);

/** What an agent says of its cut (cut.mjs readCut), with the seconds of the film it cut. Throws a UserError that says what is wrong with it. */
export async function readCutOf(id, raw, { ws = currentWorkspace() } = {}) {
  const { plan, hook } = sceneOf(ws, id);
  const film = takeFile(ws)(takeKey(plan, hook));
  const seconds = mp4Facts((await firstOf(film)) ?? Buffer.alloc(0))?.seconds ?? hook.seconds;
  const { problem, ...cut } = readCut(raw, { film: round(seconds), lines: hook.lines.length });
  if (problem) throw new UserError(problem);
  return { ...cut, seconds };
}

/**
 * What is written down of a video an agent cut and handed over: `video` is what came of it, `{ bytes, sha256, seconds, at }`,
 * and `raw` what the agent says of its cut. It is the record `acceptVideo` takes.
 */
export async function recordCut(id, { ws = currentWorkspace(), video, raw }) {
  const { plan, hook } = sceneOf(ws, id);
  const { pieces, lines, how, seconds } = await readCutOf(id, raw, { ws });
  const hash = versionHash(plan, id, { ws });
  const was = readJson(join(outDir(ws), `${id}.json`));
  if (was?.how && was.version_hash !== hash && was.sha256 === video.sha256) throw new UserError('`video.mp4` is the very video there was before what was asked of it. Change it as the brief says and hand it over again.');
  const said = linesOf(hook, { said: lines, seconds }).lines;
  return { seconds: video.seconds, bytes: video.bytes, sha256: video.sha256, made_at: video.at, version_hash: hash, shots: shotsOfCut(hook, { pieces, said, seconds: video.seconds }), pieces, said: lines, how };
}

/** The scenes in the test whose film is here and whose finished video is not of the plan as it is: what is left to do, for nothing. */
export function toFinish(ws = currentWorkspace()) {
  const read = readPlan(ws);
  if (!isActed(read?.plan) || read.problems.length) return [];
  const { plan } = read;
  const done = new Set(readVideos(ws, plan).filter((video) => video.current).map((video) => video.hook));
  return openings(plan).filter((hook) => !done.has(hook.id) && onFile(takeFile(ws)(takeKey(plan, hook)))).map((hook) => hook.id);
}

/**
 * The scenes whose finished video is right and whose film nobody could listen to: its captions follow the script, and can go
 * on the words for nothing. Not the ones an agent cut: it put each word where it saw it said.
 */
export function unheard(ws = currentWorkspace()) {
  const read = readPlan(ws);
  if (!isActed(read?.plan) || read.problems.length) return [];
  const { plan } = read;
  const done = new Set(readVideos(ws, plan).filter((video) => video.current && !video.how).map((video) => video.hook));
  const film = (hook) => takeFile(ws)(takeKey(plan, hook));
  return openings(plan).filter((hook) => done.has(hook.id) && onFile(film(hook)) && !Array.isArray(takeRecord(film(hook))?.heard)).map((hook) => hook.id);
}

/** The films being brought with nobody waiting for them, by business. */
const bringing = new Map();

/**
 * Brings every film that is paid for and is not here: the ones fal took whose answer never came back, as soon as they are
 * made, and the ones whose file did not arrive, also of scenes that are not in the plan any more. It asks fal for nothing
 * new, and what cannot be brought now stays for the next time. Without `ws`, of every business. Answers the scenes whose
 * film came.
 */
export async function bringTakes(ws = null, options = {}) {
  if (ws === null) {
    const came = [];
    for (const { id } of listBusinesses()) came.push(...(await bringTakes(id, options)));
    return came;
  }
  // A make brings what it needs by itself.
  if (producing.has(ws)) return [];
  if (!bringing.has(ws)) bringing.set(ws, bringNow(ws, options).finally(() => bringing.delete(ws)));
  return bringing.get(ws);
}

async function bringNow(ws, { signal = null, emit = () => {}, connect = withFal, get } = {}) {
  /** Nobody asked for this: what goes wrong is told in one line, and tried again another time. */
  const quietly = async (work) => {
    try {
      await work();
      return true;
    } catch (error) {
      signal?.throwIfAborted();
      emit(String(error?.message ?? error).split('\n')[0]);
      return false;
    }
  };
  const held = toRead(ws);
  if (Object.keys(held).length) await quietly(() => connect((fal) => readHeld(held, { fal, ...heldIn(ws), signal })));
  const came = [];
  const names = existsSync(assetsDir(ws)) ? readdirSync(assetsDir(ws)) : [];
  for (const key of names.map((name) => /^take-([0-9a-f]+)\.json$/.exec(name)?.[1]).filter(Boolean)) {
    const file = takeFile(ws)(key);
    const record = takeRecord(file);
    if (typeof record?.url !== 'string' || onFile(file)) continue;
    if ((await quietly(() => bringTake(file, { signal, get }))) && record.hook) came.push(record.hook);
  }
  return [...new Set(came)];
}

// What comes back is somebody else's work, from a computer nobody here knows. It is kept only when it is of the plan as it is
// here, cut from the film that is here, and the file is what its record says. What is written down of it is worked out
// again from this plan; of the record that came, only what was measured is taken.

const MB = 1024 * 1024;

/** The scene of the plan on file that something came for. */
function sceneOf(ws, id) {
  const plan = readPlan(ws)?.plan;
  const hook = isActed(plan) ? plan.hooks.find((one) => one.id === id) : null;
  if (!hook) throw new UserError('the plan has no such scene any more.');
  return { plan, hook };
}

/** Whether the first bytes of a file are of the video it has to be: the server has no program to open one with. */
const isVideo = ({ width, height, seconds, sound }) => (first, { bytes }) => {
  const facts = mp4Facts(first);
  if (!facts) throw new UserError('it is not an MP4.');
  if (!facts.indexed) throw new UserError('its index is not at its start (-movflags +faststart), so nobody can play it while it loads.');
  if (facts.bytes > bytes) throw new UserError('it did not come whole: a part of the video is missing. Cut it again.');
  if (facts.width !== width || facts.height !== height) throw new UserError(`it is ${facts.width}x${facts.height}, and it has to be ${width}x${height}.`);
  if (facts.video !== 'h264' || facts.sound !== sound) throw new UserError(`it has to be H.264 ${sound ? 'with AAC sound' : 'with no sound'}.`);
  if (!(Math.abs(facts.seconds - seconds) <= 0.3)) throw new UserError(`it lasts ${round(facts.seconds ?? 0, 1)} s, and it was said to last ${round(seconds, 1)} s.`);
};

/**
 * The same for the sketch of a scene, which fal films from: it charges the seconds that are in it, whatever its header says.
 * So all it says of its length has to agree, with no more frames than are drawn (stage.mjs) and nothing beside them.
 */
const isSketch = (hook) => (first, { bytes }) => {
  isVideo({ width: STAGE.width, height: STAGE.height, seconds: hook.seconds, sound: null })(first, { bytes });
  const { lengths, frames, alone, bytes: said } = mp4Facts(first);
  if (!alone || said !== bytes || lengths.length < 2 || !lengths.every((length) => Math.abs(length - hook.seconds) <= 0.3) || frames > (hook.seconds + 0.3) * STAGE.fps) throw new UserError(`what is in it does not last the ${round(hook.seconds, 1)} s of its scene.`);
};

/**
 * The last look at a sketch, right before fal is given it: one that came with a business that was brought was looked at by
 * nobody. One that is not of its scene goes, so that it can be drawn again.
 */
async function lookAgain(ws, hook, path) {
  try {
    isSketch(hook)(headOf(path), { bytes: statSync(path).size });
  } catch (error) {
    if (!(error instanceof UserError)) throw error;
    await dropKept(sketchFile(hook, ws));
    throw new UserError(`The drawing of “${hook.name ?? hook.id}” cannot be filmed from: ${error.message} Nothing was paid. Ask your agent to draw it again.`);
  }
}

/** The same for a picture: a JPEG, upright, and of the size of the video when it is a cover. */
const isStill = ({ whole = false } = {}) => (first, { bytes }) => {
  const facts = pictureFacts(first);
  if (facts?.type !== 'image/jpeg' || bytes > 20 * MB) throw new UserError('its picture has to be a JPEG of up to 20 MB.');
  if (whole ? facts.width !== CANVAS.width || facts.height !== CANVAS.height : facts.height <= facts.width) throw new UserError(`its picture is ${facts.width}x${facts.height}${whole ? `, and it has to be ${CANVAS.width}x${CANVAS.height}` : ', and it has to be upright'}.`);
};

const text = (value, most = 400) => (typeof value === 'string' ? value.slice(0, most) : null);
const listOf = (value, most) => (Array.isArray(value) ? value : []).filter((item) => item && typeof item === 'object').slice(0, most);
/** When something was made on another computer, never later than now: its clock may be ahead. */
const madeAt = (value) => new Date(Math.min(Date.parse(value) || Date.now(), Date.now())).toISOString();

/** What is written down of a video that came: what its own plan says of it and, of the record it came with, only what was measured. */
function recordOf(plan, hook, sent) {
  return {
    hook: hook.id,
    say: hook.say,
    show: hook.show,
    seconds: round(sent.seconds, 1),
    bytes: sent.bytes,
    made_at: madeAt(sent.made_at),
    plan_hash: planHash(plan),
    version_hash: sent.version_hash,
    kind: plan.kind,
    ...(sent.sketch === true ? {} : { take: takeKey(plan, hook) }),
    presenter: false,
    music: false,
    sound: { effects: [], bed_from: null, model: null },
    shots: listOf(sent.shots, 60)
      .filter((shot) => /^(?:l\d{1,2}|end)$/.test(shot.id ?? '') && Number.isFinite(shot.start) && Number.isFinite(shot.seconds))
      .map(({ id, who, say, start, seconds }) => ({ id, kind: id === 'end' ? 'closing' : 'scene', ...(id === 'end' ? {} : { who: text(who, 40) }), say: text(say), start, seconds })),
    pieces: listOf(sent.pieces, 200)
      .filter(({ at, from, to }) => [at, from, to].every(Number.isFinite))
      .map(({ at, from, to }) => ({ at, from, to })),
    // Where it found that each line is said, in seconds of the film: whoever changes it next starts from there.
    ...(listOf(sent.said, FILMS.lines).length ? { said: listOf(sent.said, FILMS.lines).filter(({ line, from, to }) => [line, from, to].every(Number.isFinite)).map(({ line, from, to }) => ({ line, from, to })) } : {}),
    // Cut by an agent: how it did it, in its words, for whoever changes it next.
    ...(text(sent.how, CUT.how) ? { how: text(sent.how, CUT.how) } : {}),
  };
}

/** What was found wrong in it, kept beside it: what was said of it where it was cut, and what this server finds by itself in the measures that came. */
function writeCheck(dir, video, sent) {
  const file = join(dir, `${video.hook}.check.json`);
  // The check of another cut says nothing of this one.
  if (!sent) return removeAll(file);
  const read = measuresFrom(sent.measures);
  // What the file itself says goes before what was said of it.
  const measures = read && { ...read, width: CANVAS.width, height: CANVAS.height, seconds: video.seconds };
  const own = measures ? findingsOf(measures) : [];
  const said = findingsFrom(sent.findings).filter((one) => !own.some((other) => other.id === one.id && other.at === one.at));
  writeJson(file, { hook: video.hook, version_hash: video.version_hash, made_at: video.made_at, checked_at: madeAt(sent.checked_at), findings: [...own, ...said], measures });
}

/** Keeps the sketch of a scene, which is what fal films from: of a scene the plan has, as long as it is. */
export async function acceptSketch(ws, key, upload) {
  const plan = readPlan(ws)?.plan;
  const hook = (isActed(plan) ? plan.hooks : []).find((one) => one.stage && sketchKey(one) === key);
  if (!hook) throw new UserError('it is of no scene of the plan as it is now.');
  // Its name says what it draws: the one that is there is as good.
  if (!sketchOn(ws, hook)) await (await holdUpload(upload, sketchFile(hook, ws), { look: isSketch(hook) })).place();
  await forgetSketches(plan, ws);
}

/** Keeps a free draft: of the scene as the plan has it now, whatever it is cut from. */
export async function acceptDraft(ws, id, { uploads = {}, record, check = null } = {}) {
  const { plan, hook } = sceneOf(ws, id);
  if (record?.version_hash !== versionHash(plan, id, { ws })) throw new UserError('it is of the scene as it was before its last change.');
  const dir = draftDir(ws);
  const silent = (Array.isArray(record.silent) ? record.silent : []).filter((shot) => /^l\d{1,2}$/.test(shot)).slice(0, 60);
  await keepCut(dir, 'creative/draft', { ...recordOf(plan, hook, record), draft: true, sketch: record.sketch === true, silent }, { uploads, record, check, stills: { [`${id}.jpg`]: isStill() } });
}

/**
 * Keeps the finished video of a scene. A yes to publish it, to launch it or to add it is for this very file: its hash is
 * in its record (sealOf). The video an ad runs with is kept apart first.
 */
export async function acceptVideo(ws, id, { uploads = {}, record, check = null } = {}) {
  const { plan, hook } = sceneOf(ws, id);
  if (record?.draft) throw new UserError('that is a free draft, not a finished video.');
  const film = takeFile(ws)(takeKey(plan, hook));
  if (!onFile(film) || !takeRecord(film)?.endpoint) throw new UserError('that scene is not filmed as it is now.');
  if (record?.version_hash !== versionHash(plan, id, { ws })) throw new UserError('it is of the scene as it was before its last change: call begin again, and it is cut as it is now.');
  // Its film, which may be a little longer than it was asked for, and the closing card after it.
  const most = mostOf(hook);
  if (record.seconds > most) throw new UserError(`it lasts ${round(record.seconds, 1)} s, and that scene and its closing are ${round(most - CUT.room, 1)} s.`);
  const dir = outDir(ws);
  await keepLaunched(ws);
  const video = recordOf(plan, hook, { ...record, sketch: false });
  // Whoever cuts it by hand sends one picture of it, and the page shows that one small too.
  const [still, cover] = [`${id}.jpg`, `${id}-cover.jpg`];
  const one = Boolean(uploads[`creative/out/${cover}`]) && !uploads[`creative/out/${still}`];
  await keepCut(dir, 'creative/out', { ...video, ...firstMade(video, dir) }, { uploads, record, check, stills: { ...(one ? {} : { [still]: isStill() }), [cover]: isStill({ whole: true }) }, same: one ? { [still]: cover } : {} });
}

/**
 * Puts a cut that came in its place: its pictures, the video, and only then what is written down of it. All of it is looked
 * at first, so one that is not right leaves what was there as it was. A file nobody sent is here already, to the byte
 * (cloud/jobs.mjs placesFor); so are all of them when the same cut comes again because an answer was lost on its way.
 * `same`: a picture that is the copy of another, by their names.
 */
async function keepCut(dir, folder, video, { uploads, record, check, stills, same = {} }) {
  const name = `${video.hook}.mp4`;
  if (!Number.isFinite(record.seconds) || !/^[0-9a-f]{64}$/.test(record.sha256 ?? '')) throw new UserError('its record does not say how long it is and which file it is about.');
  const again = onFile(join(dir, name))?.sha256 === record.sha256;
  const held = [];
  try {
    for (const [one, look] of Object.entries({ ...stills, [name]: isVideo({ width: CANVAS.width, height: CANVAS.height, seconds: record.seconds, sound: 'aac' }) })) {
      const upload = uploads?.[`${folder}/${one}`];
      if (upload && !(again && !toTake(upload))) held.push({ name: one, ...(await holdUpload(upload, join(dir, one), { look })) });
      else if (!onFile(join(dir, one))) throw new UserError(`${one} did not come with it.`);
    }
    if ((held.find((one) => one.name === name) ?? onFile(join(dir, name))).sha256 !== record.sha256) throw new UserError('the video that came is not the one its record is about.');
  } catch (error) {
    for (const one of held) await one.drop();
    throw error;
  }
  for (const one of held) await one.place();
  for (const [to, from] of Object.entries(same)) await copyKept(join(dir, from), join(dir, to));
  const { bytes, sha256 } = onFile(join(dir, name));
  const made = { ...video, bytes, sha256 };
  writeJson(join(dir, `${video.hook}.json`), made);
  writeCheck(dir, made, check);
}

/**
 * The pictures of a plan of filmed scenes after each save: one sheet a scene, its sketch at the moments that matter,
 * with what stops the plan, what would spoil the filming and what each scene costs (`creative/preview/`).
 */
async function previewFilms(read, ws, { dir, ready, signal }) {
  const { plan, problems } = read;
  const films = [];
  const skipped = [];
  for (const hook of plan.hooks) {
    if (!hook.stage) continue;
    const image = `${hook.id}.png`;
    try {
      const { at } = await stageSheet(hook, join(dir, image), { work: dir, signal });
      films.push({ film: hook.id, name: hook.name ?? null, seconds: hook.seconds, image: `creative/preview/${image}`, moments: at.map((t) => round(t, 1)), costs_usd: round(filmingCost(hook, prices.values)) });
    } catch (error) {
      if (signal?.aborted) throw error;
      skipped.push(`${hook.id}: its sketch could not be drawn (${String(error?.message ?? error).split('\n')[0]}).`);
    }
  }
  writeJson(ready, {
    status: 'done',
    note: 'Each image is the sketch of one film at the moments that matter, in order: every line and every stop of the camera, with its second and who is talking. The sketch is what the camera model follows: whoever talks must be seen talking unless they are meant to be off camera, faces must not be cut or hidden, hands must reach what they hold, and nobody may float, sink or overlap.',
    problems,
    warnings: [...skipped, ...read.warnings],
    checks: planChecks(plan, ws).map(({ id, level, film, shot, at, what, fix }) => ({ id, level, ...(film ?? shot ? { film: film ?? shot } : {}), ...(at !== undefined ? { at } : {}), what, ...(fix ? { fix } : {}) })),
    films,
  });
}

/**
 * The drafts of the plan's versions as the Create page shows them, by version: whether one exists and is the version
 * as the plan has it now (`current`), when it was cut, its checks (sealed with its fingerprint) and what came of the
 * scenes it names (how many Claude drew, how many were drawn the usual way, and the reason HyperFrames gave, if any).
 */
export function draftsOf(plan, ws = currentWorkspace(), footage = listFootage(ws)) {
  const dir = draftDir(ws);
  const out = {};
  for (const hook of plan?.hooks ?? []) {
    const video = readJson(join(dir, `${hook.id}.json`));
    if (!video?.version_hash || !hasVideo(dir, { ...video, hook: hook.id })) continue;
    const check = readJson(join(dir, `${hook.id}.check.json`));
    const sealed = check?.version_hash === video.version_hash && check.made_at === video.made_at && Array.isArray(check.findings);
    const scenes = readJson(join(dir, `${hook.id}-scenes.json`));
    const reports = scenes?.version_hash === video.version_hash && Array.isArray(scenes.scenes) ? scenes.scenes : (video.scenes ?? []);
    out[hook.id] = {
      // A draft left silent for want of the owner's voice on this Mac is cut again once it is installed.
      current: video.version_hash === versionHash(plan, hook.id, { ws, footage }, video) && !(video.said_waiting && localVoice(plan) && localVoiceStatus().status === 'ready'),
      made_at: video.made_at ?? null,
      seconds: video.seconds ?? null,
      stamp: onFile(join(dir, `${hook.id}.mp4`)).stamp,
      check: sealed ? check.findings : null,
      // Of a filmed scene: whether the draft shows its sketch or the film itself.
      ...(video.sketch !== undefined ? { sketch: video.sketch } : {}),
      scenes: { named: scenesOf(plan, hook.id).length, used: reports.filter((report) => report.used).length, usual: reports.filter((report) => !report.used).length, problem: scenes?.problem ?? null },
      ...(video.said ? { said: video.said } : {}),
    };
  }
  return out;
}

/** A draft's video or still, by the name of its version; null when there is none. */
export function draftFile(hook, ext, ws = currentWorkspace()) {
  if (!/^[a-z0-9-]{1,40}$/.test(hook) || !['mp4', 'jpg'].includes(ext)) return null;
  const file = join(draftDir(ws), `${hook}.${ext}`);
  return onFile(file) ? file : null;
}

/** Whether a draft is being cut, or the videos made, in this workspace: the Create page waits for it. */
export const cutting = (ws = currentWorkspace()) => drafting.has(ws) || producing.has(ws);

/** Run before the brain plans: it needs the contact sheets to see the footage. */
export async function prepareFootage(ws = currentWorkspace()) {
  mkdirSync(creativeDir(ws), { recursive: true, mode: 0o700 });
  await indexFootage(ws);
  await readFootageText(ws);
}

/** How what a recording says is read: change it and every recording is read again. */
// 2: what is read is also kept moment by moment, for the checks of a shot's own range (notes I6 8 and 11).
const TEXT_READER = 2;
const textFile = (ws, name) => join(footageDir(ws), '.text', `${name}.json`);
const textPrint = (file) => [file.name, file.bytes, file.modified ?? null, TEXT_READER];

/**
 * What the recordings say on screen, read with ffmpeg's `ocr` once per file (kept beside it under its size and time):
 * the figures a plan shows are held to it (check.mjs checkPlan, `readings`). An ffmpeg without `ocr`, or one whose
 * reading fails, keeps nothing, and then the figures are not checked against the recordings.
 */
export async function readFootageText(ws = currentWorkspace(), { signal = null } = {}) {
  const tools = await videoTools();
  if (!tools.ok || !tools.ocr) return;
  for (const file of listFootage(ws).filter((one) => one.ready && (one.kind === 'video' || one.kind === 'image'))) {
    if (JSON.stringify(readJson(textFile(ws, file.name))?.print) === JSON.stringify(textPrint(file))) continue;
    const path = join(footageDir(ws), file.name);
    const lines = new Set();
    const moments = [];
    let read = 0;
    const dir = mkdtempSync(join(footageDir(ws), '.reading-'));
    try {
      for (const at of textMoments(file)) {
        signal?.throwIfAborted();
        try {
          const picture = await greyFrame(path, at, { signal });
          if (!picture) continue;
          const found = textLines(picture.gray, picture.width, picture.height);
          const texts = await readLines(path, at, found, { size: { width: picture.width, height: picture.height }, light: Boolean(file.screen?.light), dir, signal });
          if (!texts) continue;
          read += 1;
          for (const text of texts) if (text) lines.add(text);
          moments.push({ at: round(at, 2), lines: texts.filter(Boolean).slice(0, 80) });
        } catch (error) {
          if (signal?.aborted) throw error;
        }
      }
    } finally {
      discard(dir);
    }
    if (!read) continue;
    mkdirSync(dirname(textFile(ws, file.name)), { recursive: true, mode: 0o700 });
    writeJson(textFile(ws, file.name), { print: textPrint(file), lines: [...lines].slice(0, 3000), moments: moments.slice(0, 400) });
  }
}

/** What each recording says moment by moment (`[{ at, lines }]`), by name: null for one not read so. */
export function footageMoments(ws = currentWorkspace(), footage = listFootage(ws)) {
  return Object.fromEntries(
    footage.map((file) => {
      const kept = readJson(textFile(ws, file.name));
      return [file.name, JSON.stringify(kept?.print) === JSON.stringify(textPrint(file)) && Array.isArray(kept.moments) ? kept.moments : null];
    })
  );
}

/** What each recording says as readFootageText kept it, by name: null for one not read (or read before it changed). */
export function footageText(ws = currentWorkspace(), footage = listFootage(ws)) {
  return Object.fromEntries(
    footage.map((file) => {
      const kept = readJson(textFile(ws, file.name));
      return [file.name, JSON.stringify(kept?.print) === JSON.stringify(textPrint(file)) && Array.isArray(kept.lines) ? kept.lines : null];
    })
  );
}

// ---------------------------------------------------------------- preview

const PREVIEW = { width: 432, height: 768 };

/** What `creative/preview/ready.json` says while the pictures of a save are drawn, and before the first save. */
export const PREVIEW_DRAWING = { status: 'drawing', wait: 'Drawing the pictures of the plan you just saved. Read this file again: it says "done" in a few seconds.', problems: [], shots: [] };
export const PREVIEW_IDLE = { status: 'idle', wait: 'Nothing drawn yet. Every time you save creative/plan.json, OpenAdStudio draws its recording shots here and this file says "drawing", then "done".', problems: [], shots: [] };

/**
 * How the range of a shot's recording fits the shot (playback), as the planner reads it: the speed, whether its last
 * frame holds, and one sentence that says both.
 */
function playsOf(visual, seconds) {
  const play = playback(visual, seconds);
  const range = visual.to - visual.from;
  const still = Math.max(0, seconds - play.span / play.speed);
  const told = speedText(play.speed);
  const parts = [];
  if (play.span < range - 0.05) parts.push(`only its last ${round(play.span, 1)} s are shown, because the range is more than twice as long as the shot`);
  parts.push(play.speed > 1.005 ? `it plays ${round(play.speed, 2)} times faster than recorded${told ? `, and the video says "${told}" while it does` : ''}` : 'it plays at its own speed');
  if (play.holds) parts.push(`then its last frame holds for ${round(still, 1)} s while the camera goes on moving`);
  return { speed: round(play.speed, 2), holds: play.holds, text: `${round(range, 1)} s of recording under a shot of about ${round(seconds, 1)} s: ${parts.join(', ')}.` };
}

/**
 * Pictures of every recording shot of the plan as the camera will frame it, before anything is paid for (notes I1b 9):
 * the wide view it opens on, the view it moves in to (and its second view, with `then`), each at the moment the camera
 * is on it, in the band of the finished video, with how tall the recording's text is on the phone screen in each and
 * where the highlighter lands. Written to `creative/preview/` with `ready.json`, which repeats the shots as they were
 * read, how each plays, what the camera could not do (cameraNotes) and what stops the plan from being made. Whoever
 * wrote the plan looks at them and corrects it.
 */
export async function previewPlan(ws = currentWorkspace(), { signal = null } = {}) {
  const dir = previewDir(ws);
  const ready = join(dir, 'ready.json');
  mkdirSync(join(dir, 'fonts'), { recursive: true, mode: 0o700 });
  // Never missing while it draws (notes I10 2: twelve "File does not exist" in one run): it says it is drawing.
  writeJson(ready, PREVIEW_DRAWING);
  const fontName = 'Montserrat-SemiBold.ttf';
  if (!existsSync(join(dir, 'fonts', fontName))) copyFileSync(join(ROOT, 'assets', 'fonts', fontName), join(dir, 'fonts', fontName));

  const read = readPlan(ws);
  if (!read) {
    writeJson(ready, { status: 'done', problems: ['creative/plan.json is not a valid JSON document yet.'], shots: [] });
    return;
  }
  if (isActed(read.plan)) return previewFilms(read, ws, { dir, ready, signal });
  const { plan, problems } = read;
  const footage = listFootage(ws);
  const tools = await videoTools();
  const scale = PREVIEW.width / CANVAS.width;
  const field = hex(fieldOf(plan));
  const shots = [];
  const lead = openings(plan).find((hook) => hook.lead_visual);
  const result = resultShot(plan);
  // The figure the highlighter looks for on a result shot whose plan marks nothing, as the cut does (aimCamera).
  const figureOf = (beat) => (beat.role === 'result' || result?.id === beat.id ? figureOfShow(beat.show) : null);
  // Each line timed as the cut times it: by its voice take once that is made, else by a guess at its length.
  const takes = voiceTakes(plan, ws);
  const timed = (hookId, id) => {
    const segment = hookId ? previewTimeline(plan, hookId, takes).segments.find((one) => one.id === id) : null;
    return segment && { segment, words: shotWords(segment) };
  };
  const first = plan.hooks[0]?.id ?? null;
  const all = [
    { name: 'opening', say: plan.hooks[0]?.say ?? null, visual: plan.hook_visual, timed: timed(first, first) },
    ...openings(plan).filter((hook) => hook.visual).map((hook) => ({ name: `opening-${plan.hooks.indexOf(hook) + 1}`, say: hook.say, visual: hook.visual, timed: timed(hook.id, hook.id) })),
    ...(lead ? [{ name: 'opening-start', say: null, framed: LOOK.result.band, visual: lead.lead_visual, figure: lead.lead_show ? figureOfShow(lead.lead_show) : null, after: LOOK.result.rise[1] + 0.1, hold: LEAD_HOLD, lead: timed(lead.id, lead.id)?.segment.lead ?? null }] : []),
    ...plan.beats.map((beat, index) => ({ name: `shot-${index + 1}`, say: beat.say, visual: beat.visual, figure: figureOf(beat), timed: timed(first, beat.id), follows: index === 0 })),
  ];
  // Found marks are kept beside the pieces (foundFile): timed by the same take, the cut reuses what a preview read.
  mkdirSync(assetsDir(ws), { recursive: true, mode: 0o700 });
  const context = { ws, work: dir, signal, footage };
  const skipped = [];
  for (const shot of all) {
    if (shot.visual?.kind !== 'footage') continue;
    const file = footage.find((item) => item.name === shot.visual.file);
    if (!file?.ready || !file.width || !file.height || !tools.ok) continue;
    // The recording as the cut plays it (the end of an opening's range, at its own speed) for as long as the cut shows it.
    const seconds = shot.lead ? shot.lead.frames / CANVAS.fps : shot.timed?.segment.seconds ?? shotSeconds(shot.say, 'footage');
    const visual = shot.lead?.visual ?? (shot.timed?.segment.visual?.file === shot.visual.file ? shot.timed.segment.visual : shot.visual);
    const framed = shot.framed ?? LOOK.band.top;
    const words = shot.timed?.words ?? [];
    let aimed;
    try {
      aimed = await aimCamera(visual, { file, seconds, words, framed, shot: shot.name, figure: shot.figure ?? null, after: shot.after ?? 0, hold: shot.hold, follows: Boolean(shot.follows) }, context);
    } catch (error) {
      if (signal?.aborted) throw error;
      skipped.push(`${shot.name}: OpenAdStudio could not read its recording, so it is not in the preview (${String(error?.message ?? error).split('\n')[0]}).`);
      continue;
    }
    const { camera, path, source, play } = aimed;
    const { wide, stays } = cameraStays(camera.keys, seconds);
    const moment = (at) => round(play ? recordedAt(play, at) : 0, 2);
    const views = [
      ...(wide ? [{ name: 'wide', at: 0, view: wide.view }] : []),
      ...stays.slice(0, 2).map((stay, index) => ({ name: index ? 'then' : 'close', at: stay.from, view: stay.view, until: stay.to })),
    ];
    const band = { width: PREVIEW.width, height: even((CANVAS.height - framed) * scale) };
    const tiles = views.map((one) => {
      const rect = bandRect(one.view, { source, top: framed, framed });
      const text = camera.letters ? Math.round(camera.letters * rect.scale) : null;
      // The highlighter, on the view it lands in.
      const marked = camera.mark && camera.mark.at >= one.at - 1e-6 && (one.until === undefined || camera.mark.at <= one.until + 1e-6) && one.name !== 'wide' ? onBand(camera.mark.rect, one.view, { source, top: framed, framed }) : null;
      return { ...one, rect, text, marked };
    });
    const label = (tile) => `${tile.name} ${file.kind === 'video' ? clock(moment(tile.at)).replace(':', '\\:') : 'image'}, ${tile.text ? `text ${tile.text} px` : 'text size not known'}`;
    const box = (canvas) => {
      const y = PREVIEW.height - band.height + (canvas.y - framed) * scale;
      return `drawbox=x=${Math.round(canvas.x * scale) - 2}:y=${Math.round(y) - 2}:w=${Math.round(canvas.w * scale) + 4}:h=${Math.round(canvas.h * scale) + 4}:color=${field}:t=3,`;
    };
    const tile = (tileOne, index) =>
      `[${index}:v]${framedView(tileOne.rect, source, band)},pad=${PREVIEW.width}:${PREVIEW.height}:0:${PREVIEW.height - band.height}:color=${field},` +
      (tileOne.marked ? box(tileOne.marked) : '') +
      `drawtext=fontfile=fonts/${fontName}:text='${label(tileOne)}':x=12:y=h-46:fontsize=22:fontcolor=white:box=1:boxcolor=black@0.8:boxborderw=8,` +
      `drawbox=x=0:y=0:w=iw:h=ih:color=white@0.5:t=2,setsar=1[t${index}]`;
    const inputs = tiles.flatMap((one) => (file.kind === 'video' ? ['-ss', String(moment(one.at)), '-i', path] : ['-i', path]));
    const graph = tiles.length > 1 ? `${tiles.map(tile).join(';')};${tiles.map((_, index) => `[t${index}]`).join('')}hstack=inputs=${tiles.length}` : tile(tiles[0], 0).replace(/\[t0\]$/, '');
    const image = `${shot.name}.jpg`;
    try {
      await ffmpeg([...inputs, '-filter_complex', graph, '-frames:v', '1', '-q:v', '3', image], { signal, cwd: dir, timeoutMs: 60_000 });
    } catch (error) {
      if (signal?.aborted) throw error;
      continue;
    }
    shots.push({
      shot: shot.name,
      line: shot.say,
      file: file.name,
      from: shot.visual.from,
      to: shot.visual.to,
      focus: shot.visual.focus,
      ...(shot.visual.wide ? { wide: shot.visual.wide } : {}),
      ...(shot.visual.then ? { then: shot.visual.then } : {}),
      ...(shot.visual.mark ? { mark: shot.visual.mark } : {}),
      // A figure of the result found in the recording, where the plan marks nothing: where its highlighter goes.
      ...(!shot.visual.mark && aimed.plan.mark ? { figure_found: { x: round(aimed.plan.mark.x, 3), y: round(aimed.plan.mark.y, 3), w: round(aimed.plan.mark.w, 3), h: round(aimed.plan.mark.h, 3) } } : {}),
      image: `creative/preview/${image}`,
      // Each picture of the image in order: the view, its moment in the recording, and its text on the phone screen.
      views: tiles.map((one) => ({ view: one.name, at: moment(one.at), text_px: one.text })),
      ...(camera.opens === 'short' ? { opens: 'on its close view: the shot is too short to open wide first' } : {}),
      ...(camera.opens === 'same' ? { opens: 'on its close view: its wide view shows about the same' } : {}),
      ...(camera.mark ? { mark_lands_at: round(camera.mark.at, 2) } : {}),
      ...(play ? { plays: playsOf(visual, seconds) } : {}),
    });
  }
  const seconds = plan.seconds;
  writeJson(ready, {
    status: 'done',
    note: 'Each image shows one recording shot as the camera frames it on the phone: the wide view it opens on, then the view it moves in to (and its second view, with then), each at the moment the camera is on it. The words sit in the coloured band above the recording. Under each picture: the view, its time in the recording, and how tall the recording\'s text is on the screen; 30 px is the least that can be read, 42 is the aim. A box shows where the highlighter lands.',
    problems,
    // What the camera could not do as planned, shot by shot, then what does not hold about the competitor ad the plan says it follows.
    warnings: [...cameraNotes(plan, footage, takes).map((note) => note.text), ...skipped, ...read.warnings],
    // The checks before paying (check.mjs checkPlan and checkLayout), each with where and what to do: the same findings
    // the owner reads under "Make it stronger".
    checks: planChecks(plan, ws, footage).map(({ id, level, shot, what, fix }) => ({ id, level, ...(shot ? { shot } : {}), what, ...(fix ? { fix } : {}) })),
    words: plan.words,
    about_seconds: seconds,
    shots,
  });
}

/**
 * While a plan is being written, redraws the preview every time the plan file
 * changes. Returns the function that stops it.
 */
export function watchPlan(ws = currentWorkspace()) {
  const file = planFile(ws);
  discard(previewDir(ws));
  // The file the brain reads exists from the start and says what to do (notes I10 2).
  mkdirSync(previewDir(ws), { recursive: true, mode: 0o700 });
  writeJson(join(previewDir(ws), 'ready.json'), PREVIEW_IDLE);
  const controller = new AbortController();
  let busy = false;
  let again = false;
  let stopped = false;
  const draw = async () => {
    if (busy) {
      again = true;
      return;
    }
    busy = true;
    try {
      do {
        again = false;
        await previewPlan(ws, { signal: controller.signal });
      } while (again && !stopped);
    } catch (error) {
      // A preview that could not be drawn must never stop the run that is writing the plan, nor leave it waiting on a
      // file that says "drawing" (notes I10 2).
      if (!stopped) writeJson(join(previewDir(ws), 'ready.json'), { status: 'done', problems: [], warnings: [`OpenAdStudio could not draw the pictures of this save (${String(error?.message ?? error).split('\n')[0].slice(0, 200)}). Save the plan again to retry.`], shots: [] });
    } finally {
      busy = false;
    }
  };
  const changed = (now, before) => {
    if (!stopped && now.mtimeMs && now.mtimeMs !== before.mtimeMs) draw();
  };
  watchFile(file, { interval: 250 }, changed);
  return () => {
    if (stopped) return;
    stopped = true;
    unwatchFile(file, changed);
    controller.abort(new Error('Stopped.'));
    discard(previewDir(ws));
  };
}

// ------------------------------------------------------------- drafts the brain asks for

/**
 * The free drafts the brain asks for while it writes or changes a plan (notes I4a 8 and 10). It has no shell, so it
 * asks by writing `creative/draft/ask.json` (`{ "round": 1, "hooks": ["h1"] }`, every version when `hooks` is left
 * out); OpenAdStudio cuts those drafts for free and answers in `creative/draft/ready.json` with the same `round`, each
 * draft's sheet of frames, what came of its scenes and its checks. At most `DRAFT_ROUNDS` in one run: past that the
 * plan is handed to the owner as it is.
 */
export const DRAFT_ROUNDS = 3;
/**
 * How long a draft takes to cut, for the seconds_left ready.json counts down: seconds a version (measured 10 Dec
 * 2026: 12 to 25 s each on the owner's data), and on top of the versions. The rounds of a run learn their own pace.
 * `tick`: seconds between two rewrites of ready.json while it cuts; `grace`: how far past zero `seconds_left` may go
 * before the brain may call a round lost (notes I10 1).
 */
export const DRAFT_TIME = { perVersion: 25, extra: 10, tick: 5, grace: 60 };
/** How long an ask.json that does not read is left to its writer before it is answered as not one (watchDrafts). */
const ASK_SETTLE_MS = 1000;

/** What the brain asked for in ask.json, in a known shape: its round (a number it chose) and the versions, or null. */
export function draftAsk(raw, plan) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const round = Number.isInteger(raw.round) && raw.round >= 0 && raw.round < 1000 ? raw.round : null;
  const known = new Set((plan?.hooks ?? []).map((hook) => hook.id));
  const asked = Array.isArray(raw.hooks) ? raw.hooks.filter((hook) => typeof hook === 'string' && known.has(hook)) : [];
  return { round, hooks: [...new Set(asked)].slice(0, MAX_OPENINGS) };
}

/**
 * What one draft came to, as the brain reads it: where its video and its sheet are, its scenes (used or drawn the usual
 * way, and why), and its checks (what is wrong, the second, what to do). Read from the files the draft left.
 */
/** Whether any of a shot's words name a figure ("41 saves"), so its recording keeps the dark glass around it (notes I11 8). */
export const litFigure = (...texts) => texts.some((text) => Boolean(answerFigure(text)));

/**
 * Whether a shot is about a figure, so the glass around what it lights stays dark (LOOK 3, notes I11 8): it is the
 * plan's result, or its title, key or line names one. Review of I11: a result shot titled "Your real numbers" lit
 * "1,922 views" through light glass, its neighbours readable around it.
 */
export const figureShot = (segment, plan) => Boolean(plan && showsResult(segment, plan)) || litFigure(segment.show, segment.key, segment.say);

/** What a draft round's ready.json tells the brain to do with its sheets (notes I11 7): open every one, by name. */
export const lookAtSheets = (sheets) => `Open all ${sheets.length} ${sheets.length === 1 ? 'sheet' : 'sheets'} in look_at before you change the plan, ask again or finish: ${sheets.map((sheet) => sheet.split('/').pop()).join(', ')}. A draft whose sheet you did not open is a draft you have not checked; say only the ones you opened were checked.`;

export function draftReport(hook, ws = currentWorkspace()) {
  const dir = draftDir(ws);
  const video = readJson(join(dir, `${hook}.json`));
  if (!video) return { hook, made: false };
  const scenes = readJson(join(dir, `${hook}-scenes.json`));
  const check = readJson(join(dir, `${hook}.check.json`));
  return {
    hook,
    made: true,
    seconds: video.seconds,
    video: `creative/draft/${hook}.mp4`,
    sheet: existsSync(join(dir, `${hook}-sheet.png`)) ? `creative/draft/${hook}-sheet.png` : null,
    scenes: (scenes?.scenes ?? []).map((report) => ({ scene: report.scene, shot: report.shot, used: report.used, why: (report.findings ?? []).map((finding) => finding.what), notes: report.notes ?? [] })),
    ...(scenes?.problem ? { scenes_problem: scenes.problem } : {}),
    ...(video.silent?.length ? { silent: video.silent } : {}),
    ...(video.said ? { voice_problem: video.said } : {}),
    checks: (check?.version_hash === video.version_hash ? check.findings ?? [] : []).map(({ level, at, shot, what, fix }) => ({ level, at, shot, what, fix })),
  };
}

/**
 * The versions of `plan` whose draft on disk is of another plan (draftsOf `current` false), in the plan's order. With
 * `missing`, also those with no draft at all, once some version has one: a version the brain added after its last
 * draft (h6) is one it never saw.
 */
export function staleDrafts(plan, ws = currentWorkspace(), footage = listFootage(ws), { missing = false } = {}) {
  const drafts = draftsOf(plan, ws, footage);
  const any = Object.keys(drafts).length > 0;
  return openings(plan)
    .map((hook) => hook.id)
    .filter((hook) => (drafts[hook] ? !drafts[hook].current : missing && any));
}

/**
 * Once the brain's run has ended and the plan is as it leaves it (notes I9 1): every draft that is not of that plan is cut
 * again, for free, and a version it added with no draft yet is cut too, so no run ends on drafts of an older plan. `cut(hooks, signal)` as watchDrafts takes it. Answers the
 * versions cut again.
 */
export async function redraftStale(ws = currentWorkspace(), { signal = null, cut = (hooks, stop) => produce({ draft: true, only: hooks, ws, signal: stop }) } = {}) {
  const plan = readPlan(ws)?.plan;
  if (!plan) return [];
  const stale = staleDrafts(plan, ws, listFootage(ws), { missing: true });
  if (!stale.length) return [];
  // A draft still winding down holds the cut a moment.
  for (let tries = 0; cutting(ws) && tries < 40 && !signal?.aborted; tries += 1) await new Promise((resolve) => setTimeout(resolve, 500));
  await prepareFootage(ws);
  await cut(stale, signal);
  return stale;
}

/**
 * While the brain works, cuts the drafts it asks for (see DRAFT_ROUNDS). `cut(hooks, signal)` makes them (the free
 * draft of produce, replaced in tests). Returns the function that stops watching.
 *
 * The brain cannot see time pass (notes I6 5), nor tell the time (notes I10 1: it read `expected_by`, judged it past after
 * 66 s of a 135 s cut, and gave up): an ask is taken at once (ask.json removed) and ready.json says `"status":
 * "cutting"` with the round, the versions and `seconds_left`, rewritten every DRAFT_TIME.tick seconds with the time it
 * was written (`checked_at`), so the brain only reads a number; it says `"done"` with the drafts after. Before any ask it
 * says `"idle"` and how to ask; a round the run ended in the middle of says `"stopped"`, never `"cutting"`. An ask
 * written while a round is cutting waits its turn and is answered after it; the same round asked again of the same
 * plan is answered with what was cut, not cut twice.
 */
export function watchDrafts(ws = currentWorkspace(), { cut = (hooks, signal) => produce({ draft: true, only: hooks.length ? hooks : null, ws, signal }), rounds = DRAFT_ROUNDS, now = () => Date.now(), tick = DRAFT_TIME.tick * 1000 } = {}) {
  const dir = draftDir(ws);
  const askFile = join(dir, 'ask.json');
  const readyFile = join(dir, 'ready.json');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  removeAll(askFile);
  // Read before an ask, it says what to do rather than not exist (notes I10 2).
  writeJson(readyFile, DRAFT_IDLE);
  // The round being cut: what ready.json says of it, rewritten on a clock until it is done.
  let cuttingNow = null;
  const sayCutting = () => {
    if (!cuttingNow) return;
    const left = Math.round((cuttingNow.expected - now()) / 1000);
    const { hooks, round } = cuttingNow;
    writeJson(readyFile, { round, status: 'cutting', hooks, ...cuttingNow.also, seconds_left: left, checked_at: new Date(now()).toISOString(), wait: `Cutting ${hooks.length} ${hooks.length === 1 ? 'draft' : 'drafts'}, about ${Math.max(0, left)} s left. This file is written again every ${Math.round(tick / 1000)} s while it cuts. Read it again while status is "cutting" and seconds_left is above -${DRAFT_TIME.grace}; do not judge the time yourself. Change nothing in the plan meanwhile.`, drafts: [] });
  };
  const clock = setInterval(sayCutting, tick);
  const controller = new AbortController();
  let done = 0;
  let busy = false;
  let again = false;
  let stopped = false;
  // The last answer written, with the plan it was cut from: the same round asked again of the same plan is not cut twice.
  let last = null;
  // Seconds a version took to cut in this run, once one was cut (see DRAFT_TIME).
  let pace = DRAFT_TIME.perVersion;
  const answer = async () => {
    if (!existsSync(askFile)) return;
    const raw = readJson(askFile);
    // An ask that does not read may still be being written: it is looked at again until it is a second old (look).
    if (raw === null && Date.now() - (statSync(askFile, { throwIfNoEntry: false })?.mtimeMs ?? 0) < ASK_SETTLE_MS) return 'unsettled';
    // Taken at once: an ask left on disk would be read again, and one from a run before this one is never answered.
    removeAll(askFile);
    const plan = readPlan(ws)?.plan ?? null;
    const ask = draftAsk(raw, plan);
    if (!ask) return writeJson(readyFile, { round: null, status: 'done', problems: ['creative/draft/ask.json is not { "round": 1, "hooks": ["h1"] }.'], drafts: [] });
    const round = ask.round ?? done + 1;
    const planNow = plan ? planHash(plan) : null;
    if (last && last.answer.round === round && last.plan === planNow && last.hooks === JSON.stringify(ask.hooks)) return writeJson(readyFile, last.answer);
    if (done >= rounds) return writeJson(readyFile, { round, status: 'done', rounds_left: 0, problems: [`${rounds} drafts were cut in this run, the most there may be. Hand the plan over as it is.`], drafts: [] });
    done += 1;
    // A version whose draft is of an older plan is cut again with the ones asked for (notes I9 1): a change to a shared
    // shot left three drafts of the plan before it, and the brain reviewed what it had not cut.
    const all = openings(plan ?? { hooks: [] }).map((hook) => hook.id);
    const stale = plan && ask.hooks.length ? staleDrafts(plan, ws).filter((hook) => !ask.hooks.includes(hook)) : [];
    const hooks = ask.hooks.length ? all.filter((hook) => ask.hooks.includes(hook) || stale.includes(hook)) : all;
    const also = stale.length ? { also: stale, note: `${stale.join(', ')} ${stale.length === 1 ? 'was' : 'were'} cut again too: ${stale.length === 1 ? 'its draft was' : 'their drafts were'} of the plan before your last change.` } : {};
    const started = now();
    cuttingNow = { round, hooks, also, expected: started + (hooks.length * pace + DRAFT_TIME.extra) * 1000 };
    sayCutting();
    const problems = [];
    try {
      // A draft of the page still winding down holds the cut a moment: wait for it rather than spend a round.
      for (let tries = 0; cutting(ws) && tries < 20 && !stopped; tries += 1) await new Promise((resolve) => setTimeout(resolve, 500));
      await cut(ask.hooks.length ? hooks : [], controller.signal);
      if (hooks.length) pace = Math.max(5, (now() - started) / 1000 / hooks.length);
    } catch (error) {
      if (stopped) return;
      problems.push(String(error?.message ?? error).split('\n')[0].slice(0, 400));
      // A cut that never started (another was being cut) is not one of the rounds.
      if (/is being cut/.test(problems.at(-1))) done -= 1;
    }
    if (stopped) return;
    cuttingNow = null;
    const drafts = problems.length ? [] : hooks.map((hook) => draftReport(hook, ws));
    // Every sheet of the round, so none is left unopened (notes I11 7: five drafts asked, three sheets read).
    const sheets = drafts.map((draft) => draft.sheet).filter(Boolean);
    const result = { round, status: 'done', rounds_left: rounds - done, ...also, problems, ...(sheets.length ? { look_at: sheets, look: lookAtSheets(sheets) } : {}), drafts };
    // Only drafts are answered again unchanged: a round that failed (another cut was running, an ffmpeg hiccup) is
    // tried again when it is asked again.
    last = problems.length ? null : { answer: result, plan: planNow, hooks: JSON.stringify(ask.hooks) };
    writeJson(readyFile, result);
  };
  const draw = async () => {
    if (busy) {
      again = true;
      return;
    }
    busy = true;
    try {
      do {
        again = false;
        // Not read yet: looked at again on the next tick.
        if ((await answer()) === 'unsettled') seen = 0;
      } while (again && !stopped);
    } catch {
      // A draft that could not be cut must never stop the run that asked for it.
    } finally {
      busy = false;
    }
  };
  // Looked at on a clock against the last ask answered, not with watchFile: its first look is taken some time after
  // it starts, and an ask written before that look would be taken for the file as it was, and never answered.
  let seen = 0;
  const look = () => {
    if (stopped) return;
    let mtime = 0;
    try {
      mtime = statSync(askFile).mtimeMs;
    } catch {
      return;
    }
    if (mtime && mtime !== seen) {
      seen = mtime;
      draw();
    }
  };
  const timer = setInterval(look, 250);
  return () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    clearInterval(clock);
    // A round the run ended in the middle of is said to be stopped: the file is never left saying "cutting" (notes I10 1).
    if (cuttingNow) writeJson(readyFile, { round: cuttingNow.round, status: 'stopped', hooks: cuttingNow.hooks, problems: ['The run ended before this round was cut.'], drafts: [] });
    cuttingNow = null;
    controller.abort(new Error('Stopped.'));
    // An ask nobody will answer is not left for the next run to find.
    discard(askFile);
  };
}

/** What `creative/draft/ready.json` says before the brain asks for a draft (notes I10 2). */
export const DRAFT_IDLE = { round: null, status: 'idle', wait: 'No draft asked for yet. Ask by writing creative/draft/ask.json as { "round": 1, "hooks": ["h1"] }; this file then says "cutting" with seconds_left, then "done" with the drafts.', drafts: [] };
