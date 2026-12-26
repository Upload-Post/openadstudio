// A look at a finished video by a model that sees the picture and hears the sound: Gemini, through fal's video
// router. It gets concrete questions tied to the seconds of each shot and answers yes, no or cannot tell with a line
// of evidence. Never a score: nothing shows a model can tell which ad will sell, only TikTok's numbers can. It is
// never told the script, so what it says it heard can be checked against it here. It sees about one frame a second,
// so it is not asked about lips: its verdict on them was wrong when that was tried (9 Dec 2026).

import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { cloud, currentWorkspace, readJson, writeJson } from './config.mjs';
import { CANVAS, LEAD_SECONDS, faceOf, jobKey, openingVisual, openings, resultShot } from './creative.mjs';
import { FalError, runAttempts, withFal } from './fal.mjs';
import { ffmpeg } from './media.mjs';
import { isActed } from './script.mjs';
import { creativeDir, madeVideos, readPlan, recordPaid, videoFile } from './studio.mjs';
import { UserError } from './workspace.mjs';

/**
 * The model that watches. The router refuses it without `reasoning`. fal bills it by token: solved from the usage of
 * two answers (9 Dec 2026, 2,917 in and 1,826 out for $0.0181; 3,856 and 881 for $0.0124), $1.50 a million tokens in
 * and $7.50 out, its thinking counted as output. Looks cost $0.012 to $0.043 (10 Dec, 6,000 tokens allowed): `usd` is
 * what the page says a look costs, about; the approval is held to `watchBound`, the most one can cost.
 */
export const WATCH = { endpoint: 'openrouter/router/video', model: 'google/gemini-3.8-flash', usd: 0.05, price: { input: 1.5 / 1e6, output: 7.5 / 1e6 } };

/** What is sent: a 720 by 1280 copy, about 2 MB for 30 s. The router has no setting for frame rate or detail, so a larger file buys nothing. */
const COPY = { width: 720, height: 1280, crf: 26, audio: '96k' };
const SYSTEM = 'You review short vertical video ads. You answer only with what you can actually see and hear in the file. When you cannot tell, you say so.';
/**
 * How it is asked, besides the video and the questions. Part of what names a look: another way of asking is another look.
 * `max_tokens` bounds its thinking and its answer together: an answer is about 600 tokens and its thinking was 1,200 to
 * 4,400, so 6,000 is kept (a look cut short is paid and cannot be read). It bounds the price (watchBound).
 */
export const ASK = { reasoning: true, temperature: 0, max_tokens: 6000 };
/** Tokens a second of video can take at most (Google: about 100 at low detail, 300 at high), and the rest of a request. */
const VIDEO_TOKENS = 300;
const OVERHEAD_TOKENS = 500;
/** Timed questions of each kind at most: every question asked takes some attention from the others. */
const MOST = { window: 4, moves: 6 };
/** Under this, a stretch is too short to ask whether anything moves in it: the model sees about one frame a second. */
const SHORTEST = 1.5;
/** Heard right: this share of the script's letters, or of its words in order, came back. */
const SAME = 0.8;
/** A copy this old was left by a look that was killed: making and sending one takes minutes at most. */
const STALE_MS = 60 * 60_000;

const watchDir = (ws) => join(creativeDir(ws), 'watch');
const watchFile = (ws, hook) => join(watchDir(ws), `${hook}.json`);
/** The name each look is asked of fal under (fal.mjs runAttempts), kept so a name fal has seen is never asked twice. */
const attemptsFile = (ws) => join(watchDir(ws), '_attempts.json');
const round = (value, digits = 1) => Math.round(value * 10 ** digits) / 10 ** digits;
/** Seconds as the questions write them: one decimal, none when whole. */
const sec = (value) => String(round(value));
const num = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
/** One line of the model's text, cut to length. It is shown to the owner and given to the planner as it is. */
const line = (value, max = 240) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) || null : null);
/** A quote inside a problem, without its last stop, so the sentence around it ends once. */
const quoted = (text) => `“${String(text).replace(/[\s.!?…,;:]+$/u, '')}”`;

// ------------------------------------------------------------------ the cut

/**
 * The cut of a finished video as the questions need it: where each shot starts and ends, what is said in it and how
 * it looks, under the names buildTimeline gives those fields (none of its frames, words or voice times). Read from the
 * record kept beside the video (`out/<hook>.json`) and the plan: that record is what was really cut, and the voice
 * takes are not needed to ask about it.
 */
export function timelineOf(plan, video) {
  const hook = plan?.hooks?.find((item) => item.id === video?.hook);
  if (!hook) return null;
  if (isActed(plan)) return sceneTimeline(hook, video);
  // A version whose opening is said over a recording has no presenter anywhere (see faceOf).
  const bare = Boolean(hook.visual);
  const segments = [];
  for (const shot of Array.isArray(video.shots) ? video.shots : []) {
    const opening = shot?.id === hook.id;
    const said = opening ? { id: hook.id, say: hook.say, show: hook.show, visual: openingVisual(plan, hook) } : plan.beats.find((beat) => beat.id === shot?.id);
    const start = num(shot?.start);
    const seconds = num(shot?.seconds);
    if (!said || start === null || seconds === null) continue;
    const face = faceOf(plan, said, { bare });
    const frames = Math.round(seconds * CANVAS.fps);
    segments.push({
      id: said.id,
      kind: typeof shot.kind === 'string' ? shot.kind : (said.visual?.kind ?? 'card'),
      face,
      hook: opening,
      visual: said.visual ?? null,
      // The recording an opening on the result starts on, for as long as the cut gives it (see buildTimeline).
      ...(opening && hook.lead_visual && face === 'full' ? { lead: { visual: hook.lead_visual, frames: Math.min(Math.round(LEAD_SECONDS * CANVAS.fps), Math.floor(frames / 2)), ...(hook.lead_show ? { show: hook.lead_show } : {}) } } : {}),
      show: said.show ?? null,
      say: said.say ?? null,
      start,
      seconds,
      end: start + seconds,
    });
  }
  return { hook: hook.id, fps: CANVAS.fps, seconds: num(video.seconds) ?? segments.at(-1)?.end ?? 0, segments };
}

/**
 * The same of a filmed scene (script.mjs): a segment for each line, as the record says it was cut, then its closing
 * card. `face: 'full'`: there is always somebody in it, so it is never asked whether anything moves.
 */
function sceneTimeline(hook, video) {
  const segments = (Array.isArray(video.shots) ? video.shots : [])
    .filter((shot) => num(shot?.start) !== null && num(shot?.seconds) !== null && ['scene', 'closing'].includes(shot.kind))
    .map((shot, index) => ({
      id: shot.id,
      kind: shot.kind,
      face: shot.kind === 'scene' ? 'full' : null,
      hook: index === 0,
      visual: null,
      show: null,
      say: shot.kind === 'scene' ? (shot.say ?? null) : null,
      start: shot.start,
      seconds: shot.seconds,
      end: shot.start + shot.seconds,
    }));
  return { hook: hook.id, fps: CANVAS.fps, seconds: num(video.seconds) ?? segments.at(-1)?.end ?? 0, segments };
}

/** The shots of a timeline that have a place on the clock, each with its end. */
function shotsOf(timeline) {
  return (Array.isArray(timeline?.segments) ? timeline.segments : [])
    .filter((segment) => num(segment?.start) !== null && (num(segment.end) ?? num(segment.seconds)) !== null)
    .map((segment) => ({ ...segment, end: num(segment.end) ?? segment.start + segment.seconds }));
}

/** How a shot looks, in a stranger's words. Nothing of what it says or shows: that is for the model to report. */
function looks(segment) {
  if (segment.kind === 'scene') return 'somebody in the scene talks, seen or only heard';
  if (segment.face === 'full' || segment.kind === 'presenter') return 'a person talking to the camera';
  const corner = segment.face === 'corner' ? ' with a person in a round window' : '';
  if (segment.kind === 'footage') return `a screen recording${corner}`;
  if (segment.kind === 'image') return `a photograph${corner}`;
  if (segment.kind === 'proof') return 'a review or a figure on a card';
  if (segment.kind === 'card' || segment.kind === 'closing') return 'a closing card';
  return null;
}

const nameOf = (segment) => (segment.hook ? 'the opening' : segment.kind === 'scene' ? `line ${segment.id.slice(1)}` : segment.kind === 'closing' ? 'the end' : /^b\d+$/.test(segment.id) ? `shot ${segment.id.slice(1)}` : String(segment.id));

/** The whole second nearest the middle of a stretch, half a second inside it: the model sees about one frame a second. */
function middle(from, to) {
  const low = Math.ceil(from + 0.5);
  const high = Math.floor(to - 0.5);
  return low <= high ? Math.min(high, Math.max(low, Math.round((from + to) / 2))) : round((from + to) / 2);
}

/** The shots that show the result: what a viewer most needs to read. The plan names them; an older plan, resultShot picks one. */
function resultsOf(plan) {
  const beats = (Array.isArray(plan?.beats) ? plan.beats : []).filter(isObject);
  const named = beats.filter((beat) => beat.role === 'result').map((beat) => beat.id);
  return new Set(named.length ? named : [resultShot({ beats })?.id].filter(Boolean));
}

/**
 * The `most` of `list` best worth a question, given back in the order of the cut: lower `rank` first, then the longer
 * stretch. A limit taken in the order of the cut would always cost the last shots, and the proof screen is one of them.
 */
function mostTelling(list, most) {
  return list
    .map((item, order) => ({ item, order }))
    .sort((one, other) => one.item.rank - other.item.rank || (other.item.length ?? 0) - (one.item.length ?? 0) || one.order - other.order)
    .slice(0, most)
    .sort((one, other) => one.order - other.order)
    .map(({ item }) => item);
}

const OBJECT = '"answer": "yes", "no" or "cannot tell"';

/**
 * What a filmed scene is asked instead of the music, which it has none of: what a camera model gets wrong, and whether a
 * stranger knows what is offered. Not whether the lips follow the words, as nobody is asked that (see the top).
 */
const SCENE_QUESTIONS = [
  { id: 'what_is_offered', kind: 'line', asked: 'What a stranger thinks is being offered', ask: 'one line on what is being offered and what it does, as somebody who saw only this video would say it, or "cannot tell".' },
  {
    id: 'person_changes', kind: 'yesno', bad: 'yes',
    asked: 'Does anybody become another person, or change clothes, between shots',
    ask: `does the face, the hair or the clothes of anybody change from one moment to another, as if it were another person? An object {${OBJECT}, "at": the second, or null, "evidence": one short line}.`,
    problem: () => 'Somebody does not look the same all the way through.',
  },
  {
    id: 'body_wrong', kind: 'yesno', bad: 'yes',
    asked: 'Is there a hand, a body or an object that is not possible',
    ask: `is there a hand, a body or an object that could not be real: a finger too many, an arm that bends wrong, a thing that melts, appears or goes through another? An object {${OBJECT}, "at": the second, or null, "evidence": one short line}.`,
    problem: () => 'Something in the picture could not be real.',
  },
  {
    id: 'letters_wrong', kind: 'yesno', bad: 'yes',
    asked: 'Are there letters in the scene itself that make no sense',
    ask: `apart from the captions, the cards and the closing card, are there letters or signs in the scene itself that make no sense? An object {${OBJECT}, "at": the second, or null, "evidence": one short line}.`,
    problem: () => 'There are letters in the scene that make no sense.',
  },
  {
    id: 'voice_machine', kind: 'yesno', bad: 'yes',
    asked: 'Does any voice sound like a machine reading',
    ask: `does any voice sound like a machine reading, or like somebody announcing, and not like a person talking to another? An object {${OBJECT}, "at": the second, or null, "evidence": one short line}.`,
    problem: () => 'A voice does not sound like a person talking.',
  },
  {
    id: 'dead_air', kind: 'yesno', bad: 'yes',
    asked: 'Is there a second or more in which nobody talks and nothing happens',
    ask: `before the closing card, is there a second or more in which nobody talks and nothing happens? An object {${OBJECT}, "at": the second it starts, or null, "evidence": one short line}.`,
    problem: () => 'Nobody talks and nothing happens for a second or more.',
  },
];

/**
 * The questions for one cut, in the order they are asked; each `id` is the key its answer comes back under.
 * `bad` is the answer that is a problem. Asked of the person nothing but where they are: never their lips.
 */
function questionsOf(plan, timeline) {
  const shots = shotsOf(timeline);
  const total = num(timeline?.seconds) ?? shots.at(-1)?.end ?? 0;
  const fps = num(timeline?.fps) ?? CANVAS.fps;
  const results = resultsOf(plan);
  const cut = [];
  const stretches = [];
  const windows = [];
  for (const segment of shots) {
    const lead = segment.lead && num(segment.lead.frames) ? Math.min(segment.lead.frames / fps, segment.end - segment.start) : 0;
    if (lead) {
      cut.push(`${sec(segment.start)} to ${sec(segment.start + lead)}: ${nameOf(segment)}, a screen recording with large words over it`);
      cut.push(`${sec(segment.start + lead)} to ${sec(segment.end)}: ${nameOf(segment)} goes on, ${looks(segment)}`);
      stretches.push({ id: `${segment.id}_lead`, shot: segment.id, from: segment.start, to: segment.start + lead, recording: false, corner: false, rank: 1 });
    } else {
      cut.push(`${sec(segment.start)} to ${sec(segment.end)}: ${[nameOf(segment), looks(segment)].filter(Boolean).join(', ')}`);
    }
    // A person talking always moves; anything else may be a still, which TikTok rejects when it is most of an ad.
    // First asked about: the proof (it was a dark still), then an opening (every opening must move), then the result.
    const rank = segment.kind === 'proof' ? 0 : segment.hook ? 1 : results.has(segment.id) ? 2 : 3;
    if (segment.face !== 'full' && !['presenter', 'closing'].includes(segment.kind)) stretches.push({ id: segment.id, shot: segment.id, from: segment.start, to: segment.end, recording: segment.kind === 'footage', corner: segment.face === 'corner', rank });
    if (segment.kind === 'footage' && segment.face !== 'full' && segment.end - segment.start >= 1) windows.push({ shot: segment.id, at: middle(segment.start, segment.end), rank: segment.hook || results.has(segment.id) ? 0 : 1 });
  }

  const questions = [
    { id: 'first_spoken_sentence', kind: 'quote', asked: 'The first sentence the voice says', ask: 'quote word for word the first sentence the voice says, in the language it is spoken, or null if you hear no voice.' },
    { id: 'last_spoken_sentence', kind: 'quote', asked: 'The last sentence the voice says', ask: 'quote word for word the last sentence the voice says, or null if you hear no voice.' },
    { id: 'first_second', kind: 'line', asked: 'What is on screen in the first second', ask: 'one line on what is on screen during the first second.' },
  ];
  for (const { shot, at } of mostTelling(windows, MOST.window)) {
    questions.push({
      id: `window_${shot}`, kind: 'yesno', bad: 'no', at, shot,
      asked: `Can the text in the screen recording be read at second ${sec(at)}`,
      ask: `can you read the text inside the screen recording at second ${sec(at)}? An object {${OBJECT}, "quote": the words you can read there, or null, "evidence": one short line}.`,
      problem: () => `The text in the recording cannot be read at second ${sec(at)}.`,
    });
  }
  const long = stretches.filter((stretch) => stretch.to - stretch.from >= SHORTEST).map((stretch) => ({ ...stretch, length: stretch.to - stretch.from }));
  for (const { id, shot, from, to, recording, corner } of mostTelling(long, MOST.moves)) {
    // The person in the corner always moves: the question is about what is behind them.
    const what = recording ? 'the screen recording' : 'anything in the picture';
    const apart = corner ? 'the captions and the person in the round window' : 'the captions';
    questions.push({
      id: `moves_${id}`, kind: 'yesno', bad: 'no', at: round(from), shot,
      asked: `Does ${what} move between second ${sec(from)} and ${sec(to)}`,
      ask: `does ${what} move or change between second ${sec(from)} and second ${sec(to)}, apart from ${apart}? An object {${OBJECT}, "evidence": one short line}.`,
      problem: () => `Nothing moves between second ${sec(from)} and ${sec(to)}.`,
    });
  }
  const music = {
    id: 'music_over_voice', kind: 'yesno', bad: 'yes',
    asked: 'Is the music louder than the voice anywhere',
    ask: `is the music louder than the voice at any moment? An object {${OBJECT}, "at": the second, or null, "evidence": one short line}.`,
    problem: () => 'The music is louder than the voice.',
  };
  questions.push(
    ...(isActed(plan) ? SCENE_QUESTIONS : [music]),
    {
      id: 'text_cut', kind: 'yesno', bad: 'yes',
      asked: 'Is any text cut off by an edge of the picture',
      ask: `is any text cut off by an edge of the picture? An object {${OBJECT}, "at": the second, or null, "quote": the text that is cut, or null, "evidence": one short line}.`,
      problem: (answer) => (answer.quote ? `Text is cut off by an edge: ${quoted(answer.quote)}.` : 'Text is cut off by an edge.'),
    },
    // Its reason comes under a key of its own, as the model wrote it unasked on 9 Dec.
    { id: 'second_i_would_scroll', kind: 'second', asked: 'The second a stranger would scroll away, and why', ask: 'the second at which a stranger would most likely scroll away, as a number.' }
  );
  return { total, shots, cut, questions };
}

function languageName(code) {
  try {
    const name = typeof code === 'string' ? new Intl.DisplayNames(['en'], { type: 'language' }).of(code) : null;
    return name && name !== code ? name : null;
  } catch {
    return null;
  }
}

/** The questions for one version, with the seconds of each shot. What is said is left out on purpose: the model reports it. */
export function watchPrompt(plan, timeline) {
  const { total, cut, questions } = questionsOf(plan, timeline);
  const language = languageName(plan?.language);
  return [
    `This is a vertical video ad of ${sec(total)} seconds${language ? `, spoken in ${language}` : ''}. Watch it and listen to it, then answer with one JSON object and nothing else, with exactly the keys below.`,
    '',
    'Answer only from what you see and hear in this file, never from what ads usually do. When you cannot see or hear something well enough to be sure, answer "cannot tell".',
    ...(cut.length ? ['', 'The shots, in seconds from the start:', ...cut.map((text) => `- ${text}`)] : []),
    '',
    'The keys:',
    ...questions.map((question) => `"${question.id}": ${question.ask}`),
    '"second_i_would_scroll_why": one line on why.',
    '',
    'In every object, "answer" is "yes", "no" or "cannot tell", and "evidence" is one short line on what you saw or heard.',
  ].join('\n');
}

// ---------------------------------------------------------------- reading

/** The JSON object in what the model wrote: bare, in a code fence, or with words around it. Null when there is none. */
function parseAnswer(output) {
  if (isObject(output)) return output;
  if (typeof output !== 'string') return null;
  const text = output.trim();
  const fenced = /```[a-z]*\s*([\s\S]*?)```/i.exec(text)?.[1];
  const open = text.indexOf('{');
  const close = text.lastIndexOf('}');
  for (const candidate of [text, fenced, open >= 0 && close > open ? text.slice(open, close + 1) : null]) {
    if (!candidate) continue;
    try {
      const value = JSON.parse(candidate);
      if (isObject(value)) return value;
      if (Array.isArray(value) && value.length === 1 && isObject(value[0])) return value[0];
    } catch {
      // Not this way: try the next.
    }
  }
  return null;
}

/** "yes", "no" or "cannot tell" in the words a model uses for them; null for anything else ("partly", "n/a"). */
function verdict(value) {
  if (value === true) return 'yes';
  if (value === false) return 'no';
  const text = typeof value === 'string' ? value.trim().toLowerCase().replace(/’/g, "'") : '';
  if (/^(cannot|can't|can not|unable to|not able to)[\s_](tell|say|determine)|^(not sure|unsure|unknown|unclear|uncertain)/.test(text)) return 'cannot tell';
  if (/^(n\/a|not applicable)/.test(text)) return null;
  if (/^(yes|yeah|yep|yup|true|correct)\b|^y\W*$/.test(text)) return 'yes';
  if (/^(no|nope|nah|false|not)\b|^n\W*$/.test(text)) return 'no';
  return null;
}

/** A moment the model named: 5, "5", "5 s", "0:05". Null when it names none; never past the end of the video. */
function secondOf(value, total) {
  if (Array.isArray(value)) return secondOf(value[0], total);
  let seconds = num(value);
  if (typeof value === 'string') {
    const clock = /(\d+):(\d{1,2}(?:\.\d+)?)/.exec(value);
    seconds = clock ? Number(clock[1]) * 60 + Number(clock[2]) : Number(/\d+(?:\.\d+)?/.exec(value)?.[0]);
  }
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  return round(total > 0 ? Math.min(seconds, total) : seconds);
}

/** What a model writes instead of null when it hears no voice, bare or as a note in brackets: "None.", "(no speech)", "[music]". */
const NO_VOICE = /^(null|none|nothing|n\/a|not applicable|no|nope|nah|n|false|silence|silent|music|music only|only music|instrumental|-+|[–—]|(there (is|was) )?no (voice|speech|spoken words|narration|dialogue|one (speaks|talks))\b.*)$/i;
/** A voice it could not make out: not the same as no voice. */
const UNSURE = /^((cannot|can't|can not|unable to|not able to)[\s_](tell|say|determine|hear)|not[\s_]sure|unsure|unknown|unclear|uncertain|inaudible|unintelligible)\b/i;
/** A bare yes under "answer": a voice was heard, its words not given. */
const YES = /^\W*(yes|yeah|yep|yup|true|correct|y)\W*$/i;

/**
 * What a quote question was answered: `said` is 'yes' with the `quote`, 'no' when it heard no voice, 'cannot tell',
 * or null when the key is not there. A missing key says nothing about the voice: only a null or its words say none.
 */
function quoteOf(value) {
  if (value === undefined) return { said: null, quote: null };
  if (value === null || value === false) return { said: 'no', quote: null };
  if (Array.isArray(value)) return value.length ? quoteOf(value[0]) : { said: 'no', quote: null };
  if (isObject(value)) {
    // The object form of the other answers: { "answer": "...", "evidence": "..." }, or the quote under a name of its
    // own. Words under a name of its own come first; then "answer", which may hold the sentence or a bare yes or no.
    const names = ['quote', 'sentence', 'text'];
    const key = names.find((name) => typeof value[name] === 'string' && /[\p{L}\p{N}]/u.test(value[name])) ?? (Object.hasOwn(value, 'answer') ? 'answer' : names.find((name) => Object.hasOwn(value, name)));
    if (!key) return { said: null, quote: null };
    if (key === 'answer' && (value.answer === true || (typeof value.answer === 'string' && YES.test(value.answer)))) return { said: 'yes', quote: null };
    return quoteOf(value[key]);
  }
  if (typeof value !== 'string') return { said: null, quote: null };
  const text = line(value, 300)?.replace(/^["“”'‘’]+|["“”'‘’]+$/g, '').trim() ?? '';
  const note = /^[([{].*[)\]}]\.?$/.test(text);
  const core = text.replace(/^[([{](.*)[)\]}]\.?$/, '$1').replace(/[.!?…]+$/u, '').trim();
  if (UNSURE.test(core)) return { said: 'cannot tell', quote: null };
  if (note || NO_VOICE.test(core) || !/[\p{L}\p{N}]/u.test(core)) return { said: 'no', quote: null };
  return { said: 'yes', quote: text };
}

/**
 * One answer in a known shape, whatever form the model gave it in: an object, a bare word, a number. For a quote
 * question, `answer` says whether a voice was heard: 'yes' (and `quote`), 'no', 'cannot tell', or null.
 */
function answerOf(question, given, total) {
  const value = given[question.id];
  const base = { id: question.id, asked: question.asked, answer: null, at: question.at ?? null, quote: null, evidence: null };
  if (question.kind === 'quote') {
    const { said, quote } = quoteOf(value);
    return { ...base, answer: said, quote, evidence: isObject(value) ? line(value.evidence) : null };
  }
  if (question.kind === 'line') return { ...base, evidence: line(isObject(value) ? (value.evidence ?? value.answer ?? value.description) : value) };
  if (question.kind === 'second') {
    const at = isObject(value) ? (value.at ?? value.second ?? value.seconds ?? value.answer) : value;
    return { ...base, at: secondOf(at, total), evidence: line(given[`${question.id}_why`] ?? (isObject(value) ? (value.why ?? value.evidence ?? value.reason) : null)) };
  }
  const fields = isObject(value) ? value : { answer: value };
  const answer = verdict(fields.answer);
  // A bare "No, the text is tiny." carries its evidence in the same words.
  const said = !isObject(value) && typeof value === 'string' && !/^\W*(yes|no|nope|yeah|yep|y|n|cannot tell)\W*$/i.test(value) ? value : null;
  return { ...base, answer, at: question.at ?? secondOf(fields.at, total), quote: quoteOf(fields.quote).quote, evidence: line(fields.evidence ?? fields.why ?? said) };
}

// What was heard against the script. A tolerant match, because the model's ear is not perfect: case, punctuation,
// hyphens, spaces inside a name and figures written in words do not count, and up to a fifth of the letters, or of the
// words, may differ, so a short word heard wrong passes. A name, a figure or a "not" that differs never does: "Cloud"
// for "Claude", "ten thousand" for "100,000", "can't" for "can".

const counted = (words, kind, first = 0) => words.map((word, index) => [word, [kind, first + index]]);
/** Number words, by language: what a model may write for a figure the script has in digits. Each is [kind, value]. */
const NUMBER_WORDS = {
  en: new Map([
    ...counted(['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'], 'unit'),
    ...counted(['ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'], 'teen', 10),
    ...['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'].map((word, index) => [word, ['tens', 20 + 10 * index]]),
    ['hundred', ['hundred', 100]],
    ['thousand', ['scale', 1e3]],
    ['million', ['scale', 1e6]],
    ['billion', ['scale', 1e9]],
    ['a', ['a', 1]],
    ['and', ['and', 0]],
    ['point', ['point', 0]],
  ]),
  es: new Map([
    ...counted(['cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve'], 'unit'),
    ...counted(['diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'dieciseis', 'diecisiete', 'dieciocho', 'diecinueve'], 'teen', 10),
    ['veinte', ['tens', 20]],
    // From 21 to 29 a number is one word, like a teen: nothing is added to it.
    ...counted(['veintiuno', 'veintidos', 'veintitres', 'veinticuatro', 'veinticinco', 'veintiseis', 'veintisiete', 'veintiocho', 'veintinueve'], 'teen', 21),
    ['veintiun', ['teen', 21]],
    ['veintiuna', ['teen', 21]],
    ...['treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa'].map((word, index) => [word, ['tens', 30 + 10 * index]]),
    ['cien', ['hundreds', 100]],
    ['ciento', ['hundreds', 100]],
    ...['dos', 'tres', 'cuatro', 'quinien', 'seis', 'sete', 'ocho', 'nove'].flatMap((stem, index) => {
      const word = stem === 'quinien' ? 'quinientos' : `${stem}cientos`;
      return [[word, ['hundreds', 100 * (index + 2)]], [word.replace(/os$/, 'as'), ['hundreds', 100 * (index + 2)]]];
    }),
    ['mil', ['scale', 1e3]],
    ['millon', ['scale', 1e6]],
    ['millones', ['scale', 1e6]],
    // An article, except before a scale ("un millón") or after "y" or a hundred ("treinta y un días", "ciento un").
    ['un', ['un', 1]],
    ['una', ['un', 1]],
    ['y', ['and', 0]],
    ['coma', ['point', 0]],
    ['punto', ['point', 0]],
  ]),
};
/** The "dot" of an address said aloud, by language. */
const DOTS = { en: 'dot', es: 'punto' };
/** Words that turn a line into its opposite. */
const NEGATIONS = new Set(['not', 'no', 'never', 'nothing', 'none', 'nobody', 'nowhere', 'neither', 'nor', 'without', 'nunca', 'nada', 'nadie', 'ningun', 'ninguno', 'ninguna', 'ni', 'sin', 'jamas', 'tampoco']);

/**
 * The number said or written from tokens[at] on: its digits, the way a figure is compared, and the token after it.
 * Null when none starts there. "two hundred and fifty" is 250, "one point five million" 1500000, and a figure written
 * in digits stays as written: 1.50 is 150.
 */
function readNumber(tokens, at, table) {
  const kindAt = (index) => {
    const token = tokens[index];
    // The words of one number are apart by spaces or hyphens only: "one, two" is two numbers.
    if (!token || (index > at && !/^[\s-]*$/.test(token.before))) return [null, 0];
    return /^\d/.test(token.word) ? ['digits', 0] : (table.get(token.word) ?? [null, 0]);
  };
  let whole = 0;
  let group = 0;
  let fraction = '';
  let written = null;
  let top = 0;
  let last = 'start';
  let index = at;
  for (; index < tokens.length; index += 1) {
    const [kind, value] = kindAt(index);
    const after = kindAt(index + 1)[0];
    if (kind === 'digits' && last === 'start') {
      const [int, decimals = ''] = tokens[index].word.split(/[.,]/);
      written = int + decimals;
      group = Number(int);
      fraction = decimals;
    } else if ((kind === 'a' || kind === 'un') && last === 'start' && (after === 'hundred' || after === 'scale')) {
      group = 1;
    } else if ((kind === 'unit' && ['start', 'tens', 'hundred', 'hundreds', 'scale', 'and'].includes(last)) || (kind === 'un' && ['tens', 'hundreds', 'and'].includes(last))) {
      group += value;
    } else if ((kind === 'teen' || kind === 'tens') && ['start', 'hundred', 'hundreds', 'scale', 'and'].includes(last)) {
      group += value;
    } else if (kind === 'hundred' && ['start', 'digits', 'unit', 'teen', 'tens'].includes(last) && group < 100 && !fraction) {
      group = (group || 1) * 100;
      written = null;
    } else if (kind === 'hundreds' && ['start', 'scale'].includes(last)) {
      group += value;
    } else if (kind === 'scale' && last === 'scale' && value > top) {
      // "mil millones": a larger scale after a smaller one multiplies all of it.
      whole *= value;
      written = null;
    } else if (kind === 'scale' && !['scale', 'and'].includes(last)) {
      const amount = last === 'start' ? 1 : group + Number(`0.${fraction || 0}`);
      whole = top && value > top ? Math.round((whole + amount) * value) : whole + Math.round(amount * value);
      group = 0;
      fraction = '';
      written = null;
    } else if (kind === 'and' && ((last === 'tens' && (after === 'unit' || after === 'un')) || (['hundred', 'hundreds', 'scale'].includes(last) && ['unit', 'un', 'teen', 'tens'].includes(after)))) {
      // "two hundred and fifty", "treinta y uno": the word joins the parts of one number.
      if (last !== 'tens') last = 'and';
      continue;
    } else if (kind === 'point' && !['start', 'scale', 'and'].includes(last) && !fraction && after === 'unit') {
      // Decimals are said one digit at a time: "one point five".
      while (kindAt(index + 1)[0] === 'unit') {
        index += 1;
        fraction += String(kindAt(index)[1]);
      }
      written = null;
      last = 'point';
      continue;
    } else {
      break;
    }
    if (kind === 'scale') top = value;
    last = kind === 'a' || kind === 'un' ? 'unit' : kind;
  }
  if (last === 'start') return null;
  return { digits: written ?? `${whole + group}${fraction}`, next: index };
}

/**
 * Words as they are compared: lower case, no accents or punctuation, a "not" as a word of its own, the "dot" of a
 * spoken address gone, and every figure one run of digits however it was written or said.
 */
function wordsOf(text, language = 'en') {
  const code = typeof language === 'string' ? language.slice(0, 2).toLowerCase() : 'en';
  const table = NUMBER_WORDS[code] ?? NUMBER_WORDS.en;
  const dot = DOTS[code] ?? DOTS.en;
  const clean = String(text ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/(\d)[,.](?=\d{3}(?!\d))/g, '$1')
    .replace(/\b(?:can['’]t|cannot)\b/g, 'can not')
    .replace(/\bwon['’]t\b/g, 'will not')
    .replace(/n['’]t\b/g, ' not')
    // "Canva's" is the name Canva and an s, so the name still comes back whole.
    .replace(/['’]s\b/g, ' s')
    .replace(/['’‘`´]/g, '');
  const tokens = [];
  let end = 0;
  for (const match of clean.matchAll(/\d+(?:[.,]\d+)?|[\p{L}\p{N}]+/gu)) {
    tokens.push({ word: match[0], before: clean.slice(end, match.index) });
    end = match.index + match[0].length;
  }
  const out = [];
  for (let at = 0; at < tokens.length; ) {
    const number = readNumber(tokens, at, table);
    if (!number) {
      if (!(tokens[at].word === dot && out.length && at < tokens.length - 1)) out.push(tokens[at].word);
      at += 1;
      continue;
    }
    // Numbers said one after the other are one figure: "nineteen ninety-nine" is 19.99, "twenty-four seven" is 24/7.
    let { digits, next } = number;
    for (let more; next < tokens.length && /^[\s/:-]*$/.test(tokens[next].before) && (more = readNumber(tokens, next, table)); next = more.next) digits += more.digits;
    out.push(digits);
    at = next;
  }
  return out;
}

/** The name in an address: "upload-post" in https://www.upload-post.com/pricing, "agentring" in app.agentring.co.uk. */
function siteName(url) {
  const labels = url.toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').split(/[/?#:]/)[0].split('.').filter((label) => label && label !== 'www');
  if (labels.length < 2) return null;
  labels.pop();
  if (labels.length > 1 && labels.at(-1).length <= 3) labels.pop();
  return labels.at(-1);
}

/** The names in a plan: products, brands, addresses. A line can be heard nearly right with its one name wrong, and that is the mistake that costs. */
function namesOf(plan, language) {
  const names = new Map();
  const keep = (word) => {
    const run = wordsOf(word, language);
    if (run.join('').length >= 2) names.set(run.join(' '), run);
  };
  const films = isActed(plan) && Array.isArray(plan.hooks) ? plan.hooks : [];
  const lines = [...(films.length ? films.flatMap((film) => film.lines ?? []) : Array.isArray(plan?.hooks) ? plan.hooks : []), ...(Array.isArray(plan?.beats) ? plan.beats : [])].map((item) => item?.say).filter((say) => typeof say === 'string');
  for (const said of lines) {
    let starts = true;
    for (const token of said.split(/\s+/).filter(Boolean)) {
      const word = token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').replace(/['’]s$/u, '');
      // An address, a word with a capital inside it, or a capital anywhere but at the start of a sentence ("I'm" aside).
      const named = /\p{L}\.\p{L}/u.test(word) || /\p{Ll}\p{Lu}|\p{Lu}{2}|\p{L}-\p{Lu}/u.test(word) || (!starts && /^\p{Lu}/u.test(word));
      if (word && named && !/^I(['’]\p{L}+)?$/u.test(word)) keep(word);
      starts = /[.!?…:。！？]["”’)]*$/.test(token);
    }
  }
  // The close names the business where a line may only say it first: its address, the name in it, and a one-word title.
  for (const visual of [plan?.hook_visual, ...films.map((film) => ({ kind: 'card', url: film.end?.url })), ...(Array.isArray(plan?.beats) ? plan.beats : []).map((beat) => beat?.visual)]) {
    if (visual?.kind !== 'card') continue;
    if (typeof visual.url === 'string') {
      keep(visual.url);
      const site = siteName(visual.url);
      if (site) keep(site);
    }
    if (typeof visual.title === 'string' && !/\s/.test(visual.title)) keep(visual.title);
  }
  return [...names.values()];
}

const hasRun = (all, run) => all.some((_, at) => run.every((word, index) => all[at + index] === word));

/** Whether whole words of `got`, one after another, spell `name`: "upload post" and "uploadpost" do; "canvas" does not spell "canva". */
function spells(got, name) {
  return got.some((_, at) => {
    let text = '';
    for (let index = at; index < got.length && text.length < name.length; index += 1) text += got[index];
    return text === name;
  });
}

/**
 * The fewest letters to change so that `needle` appears somewhere in the letters of `words` (words around it are
 * free), and the first and last of those words that stretch covers.
 */
function nearest(needle, words) {
  const hay = words.join('');
  const owner = words.flatMap((word, index) => new Array(word.length).fill(index));
  let cost = new Array(hay.length + 1).fill(0);
  let from = Array.from({ length: hay.length + 1 }, (_, j) => j);
  for (let i = 1; i <= needle.length; i += 1) {
    const row = [i];
    const start = [0];
    for (let j = 1; j <= hay.length; j += 1) {
      row[j] = cost[j - 1] + (needle[i - 1] === hay[j - 1] ? 0 : 1);
      start[j] = from[j - 1];
      if (cost[j] + 1 < row[j]) [row[j], start[j]] = [cost[j] + 1, from[j]];
      if (row[j - 1] + 1 < row[j]) [row[j], start[j]] = [row[j - 1] + 1, start[j - 1]];
    }
    cost = row;
    from = start;
  }
  let end = 0;
  for (let j = 1; j <= hay.length; j += 1) if (cost[j] < cost[end]) end = j;
  return { changes: cost[end], first: end > from[end] ? owner[from[end]] : -1, last: end > from[end] ? owner[end - 1] : -1 };
}

/** How many words of `want` come back in `got`, in order. */
function inOrder(want, got) {
  let previous = new Array(got.length + 1).fill(0);
  for (const word of want) {
    const row = [0];
    for (let j = 1; j <= got.length; j += 1) row[j] = word === got[j - 1] ? previous[j - 1] + 1 : Math.max(previous[j], row[j - 1]);
    previous = row;
  }
  return previous[got.length];
}

const negations = (words) => words.filter((word) => NEGATIONS.has(word)).length;

/**
 * Whether `heard` is `said`, give or take how it is written. Nothing to hear is heard right; nothing heard is not.
 * A name and a figure have to come back whole: "100,000" heard as "ten thousand" is one letter off and all wrong.
 */
function heardAs(heard, said, names, language) {
  const want = wordsOf(said, language);
  if (!want.length) return true;
  if (!heard) return false;
  const got = wordsOf(heard, language);
  if (names.some((run) => hasRun(want, run) && !spells(got, run.join('')))) return false;
  if (want.some((word) => /^\d+$/.test(word) && !got.includes(word))) return false;
  const letters = want.join('');
  const found = nearest(letters, got);
  if (1 - found.changes / letters.length < SAME && inOrder(want, got) / want.length < SAME) return false;
  // "can" heard as "can't" is one letter off and the opposite. Counted where the line was found, and the word before it.
  return negations(want) === negations(found.first < 0 ? got : got.slice(Math.max(0, found.first - 1), found.last + 1));
}

/** The sentences of a line: they end at . ! ? … and a space, or at 。！？ with no space after, as Japanese and Chinese write. */
const sentences = (text) => (typeof text === 'string' ? text.split(/(?<=[.!?…])\s+|(?<=[。！？])\s*/u).map((part) => part.trim()).filter(Boolean) : []);

/** The lines the voices say, in the order of the cut; from the plan alone when the timeline has none. */
function spokenOf(plan, shots, timeline) {
  const said = shots.filter((segment) => typeof segment.say === 'string' && segment.say);
  if (said.length) return said;
  const hooks = Array.isArray(plan?.hooks) ? plan.hooks.filter(isObject) : [];
  const hook = hooks.find((item) => item.id === timeline?.hook) ?? openings({ hooks })[0] ?? hooks[0];
  if (isActed(plan)) return (hook?.lines ?? []).map((line, index) => ({ id: `l${index + 1}`, say: line.say, start: 0 }));
  return [hook, ...(Array.isArray(plan?.beats) ? plan.beats : [])].filter((item) => typeof item?.say === 'string' && item.say).map((item) => ({ id: item.id, say: item.say, start: 0 }));
}

const shotAt = (shots, at) => shots.find((segment) => at >= segment.start && at < segment.end)?.id ?? (shots.length && at >= shots.at(-1).end ? shots.at(-1).id : null);

/**
 * What the model answered, in a known shape: what it heard first and last, whether that is the script
 * (`said_right`: null when it did not say what it heard, or there is no script), the problems it saw with their
 * second and shot (both null when it named no second), and every answer with its question. Null when the output
 * holds no answer to these questions (a refusal, a score, broken JSON).
 */
export function readWatch(output, { plan, timeline } = {}) {
  const raw = parseAnswer(output);
  if (!raw) return null;
  const { total, shots, questions } = questionsOf(plan, timeline);
  const asked = (object) => questions.some((question) => Object.hasOwn(object, question.id));
  // An answer wrapped in one more object ({ "answers": { ... } }) is still the answer.
  const given = asked(raw) ? raw : Object.values(raw).find((value) => isObject(value) && asked(value));
  if (!given) return null;
  const answers = questions.map((question) => answerOf(question, given, total));
  const answer = (id) => answers.find((item) => item.id === id);

  const language = typeof plan?.language === 'string' ? plan.language : 'en';
  const spoken = spokenOf(plan, shots, timeline);
  const said = { first: sentences(spoken[0]?.say)[0] ?? null, last: sentences(spoken.at(-1)?.say).at(-1) ?? null };
  const first = answer('first_spoken_sentence');
  const last = answer('last_spoken_sentence');
  const heard = { first: first.quote, last: last.quote };
  const names = namesOf(plan, language);
  // Heard right, heard wrong (or no voice where the script speaks), or null: the model did not say, or "cannot tell".
  const check = (item, text) => (!spoken.length ? null : item.answer === 'no' ? heardAs(null, text, names, language) : item.quote ? heardAs(item.quote, text, names, language) : null);
  const right = { first: check(first, said.first), last: check(last, said.last) };

  const problems = [];
  // A question about one shot names it: a second rounded to its tenth may fall on the shot before. A problem the
  // model gave no second for keeps none: it is not put on the opening.
  const add = (at, what, shot = null) => {
    const second = num(at) === null ? null : round(Math.max(0, at));
    problems.push({ at: second, shot: shot ?? (second === null ? null : shotAt(shots, second)), what });
  };
  const startOf = (item) => num(item?.start) ?? 0;
  if (first.answer === 'no' && last.answer === 'no' && right.first === false && right.last === false) add(startOf(spoken[0]), 'No voice was heard.');
  else {
    if (right.first === false) add(startOf(spoken[0]), heard.first ? `The first words were heard as ${quoted(heard.first)}. The script says ${quoted(said.first)}.` : 'No voice was heard at the start.');
    if (right.last === false) add(startOf(spoken.at(-1)), heard.last ? `The last words were heard as ${quoted(heard.last)}. The script says ${quoted(said.last)}.` : 'No voice was heard at the end.');
  }
  questions.forEach((question, index) => {
    const item = answers[index];
    if (question.kind === 'yesno' && item.answer === question.bad) add(item.at, [question.problem(item), item.evidence].filter(Boolean).join(' '), question.shot);
    // Watched to the last second is not a problem.
    if (question.kind === 'second' && item.at !== null && item.at < total - 1) add(item.at, ['A stranger would scroll away here.', item.evidence].filter(Boolean).join(' '));
  });
  problems.sort((one, other) => (one.at ?? Infinity) - (other.at ?? Infinity));

  const saidRight = right.first === false || right.last === false ? false : right.first === true && right.last === true ? true : null;
  return { heard, said_right: saidRight, problems, answers };
}

// ---------------------------------------------------------------- watching

/** The looks under way in this process, by workspace and version. */
const looking = new Map();

/** Waits for `promise`, one that never fails, unless `signal` stops the wait first. */
function waitFor(promise, signal) {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop, { once: true });
    promise.then(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    });
  });
}

/** Removes the copies of looks that were killed before they could clean up. */
function sweep(dir, hook) {
  for (const name of readdirSync(dir)) {
    if (!name.startsWith(`.${hook}.`)) continue;
    try {
      if (Date.now() - statSync(join(dir, name)).mtimeMs > STALE_MS) rmSync(join(dir, name), { recursive: true, force: true });
    } catch {
      // Gone already.
    }
  }
}

/**
 * Has one finished version watched and heard, and keeps the answer in `creative/watch/<hook>.json`, sealed with
 * the fingerprint of the video it was given (versionKey), so it is never shown for a video made after it. It costs
 * money and sends the video to a model of Google through fal: the caller asks the owner first. Asked again about
 * the same video, it gives back what it kept and spends nothing; asked twice at once, the second waits for the first.
 *
 * `fal` is the client withFal hands over. Returns the kept record with `spent_usd`, what this call cost.
 */
export async function watchVersion(hook, ws = currentWorkspace(), { fal, signal = null } = {}) {
  if (typeof fal?.upload !== 'function' || typeof fal?.run !== 'function') throw new Error('watchVersion needs the fal client.');
  const slot = JSON.stringify([ws, hook]);
  while (looking.has(slot)) await waitFor(looking.get(slot), signal);
  const look = lookAt(hook, ws, { fal, signal });
  const settled = look.then(
    () => {},
    () => {}
  );
  looking.set(slot, settled);
  try {
    return await look;
  } finally {
    if (looking.get(slot) === settled) looking.delete(slot);
  }
}

/**
 * A look asked from the server: fal is opened for it (`connect`, withFal) only when the owner approved at least what a
 * look costs (`cap` in USD, as produce's cap: WATCH.usd). A look already kept for this cut opens fal but pays nothing.
 * Answers what watchVersion answers, `spent_usd` included.
 */
export async function watchWithFal(hook, ws = currentWorkspace(), { cap, signal = null, connect = withFal } = {}) {
  // It is given a small copy of the video, cut here: there is nothing to cut it with on the web.
  if (cloud()) throw new UserError('That look is only in OpenAdStudio on a computer of your own.');
  const most = lookBound(hook, ws) ?? WATCH.usd;
  if (!Number.isFinite(cap) || cap + 1e-9 < most) throw new UserError(`A look at this video costs up to $${most.toFixed(2)}. Approve that amount to go on.`);
  return connect((fal) => watchVersion(hook, ws, { fal, signal }));
}

/**
 * The most one look can cost, in USD rounded up to the cent: every second of the video at the high count, the
 * questions (`promptChars`, about three letters a token), and every token it may write.
 */
export function watchBound(seconds, promptChars = 0) {
  const input = Math.ceil(Math.max(0, num(seconds) ?? 60)) * VIDEO_TOKENS + Math.ceil((Math.max(0, num(promptChars) ?? 0) + SYSTEM.length) / 3) + OVERHEAD_TOKENS;
  return Math.ceil((input * WATCH.price.input + ASK.max_tokens * WATCH.price.output) * 100 - 1e-9) / 100;
}

/** The most a look at a version as it is made now can cost (watchBound), or null when it has no current video. */
export function lookBound(hook, ws = currentWorkspace()) {
  const plan = readPlan(ws)?.plan;
  const video = plan && /^[a-z0-9-]{1,40}$/.test(String(hook)) ? madeVideos(ws).find((item) => item.hook === hook && item.current) : null;
  if (!video) return null;
  const timeline = timelineOf(plan, video);
  return watchBound(num(video.seconds) ?? timeline?.seconds ?? 60, timeline ? watchPrompt(plan, timeline).length : 0);
}

async function lookAt(hook, ws, { fal, signal }) {
  const plan = readPlan(ws)?.plan;
  if (!plan) throw new UserError('There is no plan yet.');
  const video = /^[a-z0-9-]{1,40}$/.test(String(hook)) ? madeVideos(ws).find((item) => item.hook === hook) : null;
  const source = video?.current ? videoFile(hook, ws) : null;
  if (!source) throw new UserError('This version has no video of the plan as it is now. Make it first.');

  const timeline = timelineOf(plan, video);
  const prompt = watchPrompt(plan, timeline);
  // Names what was asked: new questions are a new look at the same video.
  const promptKey = jobKey(WATCH.endpoint, { model: WATCH.model, system: SYSTEM, prompt, ...ASK });
  const kept = readJson(watchFile(ws, hook));
  const same = kept?.version_hash === video.version_hash && kept?.prompt_key === promptKey;
  if (same && kept.readable) return { ...kept, spent_usd: 0 };
  // An answer that could not be read is asked for again as a new job; any other look asked again is the same job.
  const attempt = same ? (num(kept.attempt) ?? 1) + 1 : 1;
  signal?.throwIfAborted();

  const dir = watchDir(ws);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  sweep(dir, hook);
  // A folder of its own for every copy, so that two looks never send or delete each other's.
  const work = mkdtempSync(join(dir, `.${hook}.`));
  const copy = join(work, `${hook}-${COPY.width}.mp4`);
  try {
    await ffmpeg(
      ['-i', source, '-vf', `scale=${COPY.width}:${COPY.height}:flags=lanczos,setsar=1`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(COPY.crf), '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', COPY.audio, '-ac', '2', '-movflags', '+faststart', copy],
      { signal, timeoutMs: 5 * 60_000 }
    );
    const url = await fal.upload(copy, 'video/mp4');
    signal?.throwIfAborted();
    const input = { video_urls: [url], prompt, system_prompt: SYSTEM, model: WATCH.model, ...ASK };
    // Named by what is asked, never by where the copy was put. fal never starts a name twice: a look lost before its
    // answer was read is read from the job fal took when it was kept, and else asked again, and paid again, under the
    // next name (runAttempts), which is kept so the name after it is the one asked next time.
    const key = `watch-${jobKey(WATCH.endpoint, { version: video.version_hash, prompt: promptKey, attempt })}`;
    const saved = readJson(attemptsFile(ws)) ?? {};
    const names = { attempts: { ...(saved.attempts ?? {}) }, jobs: { ...(saved.jobs ?? {}) }, sent: { ...(saved.sent ?? {}) } };
    // Only this look's names are written over what is on file: two versions may be watched at once.
    const save = () => {
      const now = readJson(attemptsFile(ws)) ?? {};
      const put = (map, value) => Object.fromEntries(Object.entries({ ...(map ?? {}), [key]: value }).filter(([, item]) => item !== undefined));
      writeJson(attemptsFile(ws), { attempts: put(now.attempts, names.attempts[key]), jobs: put(now.jobs, names.jobs[key]), sent: put(now.sent, names.sent[key]) });
    };
    const [answer] = await runAttempts(fal, [{ endpoint: WATCH.endpoint, input, store: key }], {
      attempts: names.attempts,
      jobs: names.jobs,
      sent: names.sent,
      onAttempt: save,
      onJob: save,
      onSent: save,
      name: (store, again) => (again ? `${store}-a${again}` : store),
      signal,
    });
    if (!answer?.ok) throw new FalError(`fal could not watch the video: ${answer?.error ?? 'it gave no answer.'}`);
    const output = answer.result?.output;
    const read = readWatch(output, { plan, timeline });
    const record = {
      hook,
      version_hash: video.version_hash,
      prompt_key: promptKey,
      attempt,
      model: WATCH.model,
      watched_at: new Date().toISOString(),
      // What fal reported for this answer; the usual price when it reported nothing.
      usd: round(num(answer.result?.usage?.cost) ?? WATCH.usd, 4),
      // An answer that could not be read is kept for whoever wants to see it, and is asked again next time.
      readable: Boolean(read),
      ...(read ?? { heard: { first: null, last: null }, said_right: null, problems: [], answers: [] }),
      output: (typeof output === 'string' ? output : JSON.stringify(output ?? null)).slice(0, 20_000),
    };
    // A look is paid like a piece of a make: the ledger has it, so the page's total does too (notes I7 8). Written
    // before the look is kept: a first ledger is seeded from the looks on file, and would count this one twice.
    recordPaid(ws, { usd: record.usd, kind: 'look', versions: [hook] });
    writeJson(watchFile(ws, hook), record);
    return { ...record, spent_usd: record.usd };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** What was heard and seen in the videos as they are now. An answer about an earlier cut of a version is not shown. */
export function watchState(ws = currentWorkspace()) {
  const current = madeVideos(ws).filter((video) => video.current);
  const versions = [];
  for (const video of current) {
    const kept = readJson(watchFile(ws, video.hook));
    if (!kept?.version_hash || kept.version_hash !== video.version_hash) continue;
    // The model's own text and how the look was named are for whoever reads the file, not for the page.
    versions.push(Object.fromEntries(Object.entries(kept).filter(([key]) => !['output', 'prompt_key', 'attempt'].includes(key))));
  }
  // `most`: what the page asks the owner to approve for each version, the most a look at it can cost (watchBound).
  const most = Object.fromEntries(current.map((video) => [video.hook, lookBound(video.hook, ws) ?? WATCH.usd]));
  return { usd: WATCH.usd, most, versions, waiting: current.length - versions.filter((version) => version.readable).length };
}
