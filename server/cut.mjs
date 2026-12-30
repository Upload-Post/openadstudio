import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';

import { ROOT } from './config.mjs';
import { CANVAS, SAFE } from './creative.mjs';
import { FINISH } from './finish.mjs';
import { mp4Facts } from './media.mjs';
import { cardsLine } from './script.mjs';
import { LISTENER } from './shoot.mjs';
import { EAR } from './theirs.mjs';

/**
 * A filmed scene is cut by the person's own agent, on its own computer and with its own tools: no program of ours makes
 * that video, and none is installed there (the owner's orders, 28 and 30 Dec 2026). This is what the agent is given for it
 * (`packCut`), what it is told (`cutBrief`, agent/tasks/cut-films.md) and how what it hands over is read (`readCut`,
 * `faultsOf`). It runs on the server, which starts no program: whatever has to be seen, heard or measured is done by the
 * agent, with the lines the brief gives it. Nothing here is paid and nothing here draws over the film. The free draft of a
 * scene nobody filmed yet is another matter: finish.mjs draws it, in seconds, from the sketch.
 */

export const CUT = {
  /** How much longer than its film and its closing a video may be, and how short. */
  room: 1.5,
  least: 5,
  most: 60,
  /** What the agent writes of how it did it, for whoever changes the video next. */
  how: 3000,
  /** A line of which less than this is kept is not in the video. */
  kept: 0.5,
  /** What it hands over, by the name it has in its folder. */
  files: { video: 'video.mp4', cover: 'cover.jpg', cut: 'cut.json' },
  /** The size of a frame on the sheets the brief has it make. */
  sheet: { width: 270, height: 480 },
  /** Where the file it listens with is, once for the whole computer: the one the OpenAdStudio of a computer uses (helper/doctor.mjs). */
  ear: '$HOME/.openadstudio/whisper',
};

const FONTS = ['Montserrat-ExtraBold.ttf', 'Montserrat-SemiBold.ttf'];
/** The letters the second of each frame is written in, for whoever takes a video apart in pictures. */
export const LETTERS = { path: `fonts/${FONTS[1]}`, file: join(ROOT, 'assets', 'fonts', FONTS[1]) };
/** How each system gets an ffmpeg that can write on a picture, as a brief says it. */
export const FFMPEG = '`brew install ffmpeg-full` on a Mac (not plain `ffmpeg`, which has no words), `winget install --id Gyan.FFmpeg --exact` on Windows, `sudo apt install ffmpeg` on Linux';
const round = (value, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits;
const listed = (items) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items.join(''));
const quoted = (text) => `“${text}”`;

/** The longest the video of a scene may be: its film, its closing, and a little. */
export const mostOf = (hook) => round(Math.min(CUT.most, hook.seconds + (hook.end ? (hook.edit?.end ?? FINISH.closing) : 0) + CUT.room), 1);

// ---------------------------------------------------------------- what the agent is given

/**
 * What is said in the film, line by line, with its seconds: the ones whoever cut it before found (`said`), or else the
 * ones of the script. `shots`: the seconds at which the sketch changes shot, which the film follows.
 */
export function linesOf(hook, { said = [], seconds }) {
  const found = new Map(said.map((one) => [one.line, one]));
  return {
    seconds: round(seconds),
    lines: hook.lines.map(({ who, say, key, caption, how, from, to }, at) => {
      const { from: start, to: end } = found.get(at + 1) ?? { from, to };
      return { line: at + 1, who, say, ...(key ? { key } : {}), ...(caption === false ? { caption } : {}), ...(how ? { how } : {}), from: round(start), to: round(end) };
    }),
  };
}

/**
 * All that whoever cuts this film needs, as what goes in its folder: `[{ path, file | text }]`. `film` and `before`: the
 * files of the take and of the video there is of it already. `networks`: the icons of the plan (assets/networks.json) that
 * this ad may show.
 */
export function packCut(hook, { film, before = null, said = [], seconds, logo = null, networks = [] }) {
  const drawn = networks.length ? JSON.parse(readFileSync(join(ROOT, 'assets', 'networks.json'), 'utf8')) : {};
  return [
    { path: 'film.mp4', file: film },
    ...(before ? [{ path: 'before.mp4', file: before }] : []),
    { path: 'lines.json', text: `${JSON.stringify(linesOf(hook, { said, seconds }), null, 2)}\n` },
    ...FONTS.map((name) => ({ path: `fonts/${name}`, file: join(ROOT, 'assets', 'fonts', name) })),
    ...(logo ? [{ path: `logo${extname(logo).toLowerCase()}`, file: logo }] : []),
    ...networks.filter((one) => drawn[one]).map((one) => ({ path: `icons/${one}.svg`, text: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${drawn[one].box}"><path fill="${drawn[one].color}" d="${drawn[one].d}"/></svg>\n` })),
  ];
}

// ---------------------------------------------------------------- what the agent is told

/** What the owner, or the second opinion, has asked of this cut in the plan: one line each. */
export function asksOf(edit) {
  if (!edit) return [];
  return [
    ...(edit.notes ?? []),
    ...(edit.pause !== undefined ? [`Between two lines, no silence longer than ${edit.pause} s.`] : []),
    ...(edit.tail !== undefined ? [`Hold the last picture ${edit.tail} s after the last word.`] : []),
    ...(edit.end !== undefined ? [`The end stays ${edit.end} s.`] : []),
    ...(edit.cuts ?? []).map(([from, to]) => `Leave out the film from ${from} to ${to} s.`),
    ...(edit.zoom === false ? ['Never go closer than it was filmed.'] : []),
  ];
}

const sceneText = (hook) =>
  [
    `${quoted(hook.name ?? hook.id)}. ${hook.idea ?? ''}`.trim(),
    hook.people?.length ? `Who is in it:\n${hook.people.map((one) => `- \`${one.id}\`${one.name ? `, ${one.name}` : ''}: ${one.who ?? ''}${one.unseen ? ' Never seen, only heard.' : ''}`).join('\n')}` : '',
    `What is said:\n${hook.lines.map((line, at) => `${at + 1}. \`${line.who}\`: ${quoted(line.say)}${line.how ? ` (${line.how})` : ''}`).join('\n')}`,
    hook.action?.length ? `What was asked to happen, in the seconds of the script, which the film follows more or less:\n${hook.action.map((one) => `- ${one.from} to ${one.to} s: ${one.what}`).join('\n')}` : '',
  ].filter(Boolean).join('\n\n');

function cardsText(hook) {
  if (!hook.cards) return 'This scene has none: what is said is enough. What is written below about it is for other scenes.';
  const { title, tag, items } = hook.cards;
  const said = hook.lines[cardsLine(hook)]?.say;
  // What the line goes on to say after the last of them is on no card, and is missed by whoever watches with no sound.
  const last = items.at(-1)?.on;
  const at = said && last ? said.toLowerCase().lastIndexOf(last.toLowerCase()) : -1;
  const rest = at < 0 ? '' : said.slice(at + last.length).replace(/^[^\p{L}\p{N}]+/u, '');
  return [
    `${said ? `It is the line ${quoted(said)}. ` : ''}While it is said, the viewer sees what the product does. What has to be read there, with these words and no others:`,
    ...(title ? [`  - the name of the product: ${quoted(title)}${tag ? `, and with it ${quoted(tag)}` : ''}`] : []),
    ...items.map((item) => `  - when ${quoted(item.on ?? item.title)} is heard: ${quoted(item.title)}${item.line ? `, and with it ${quoted(item.line)}` : ''}`),
    ...(rest ? [`  - what the line goes on to say, when it is heard: ${quoted(rest)}`] : []),
  ].join('\n');
}

function endText(hook) {
  if (!hook.end) return 'This scene has no end of its own: it finishes on the last face, held as long as it is worth it.';
  const { title, second, button, url } = hook.end;
  return `After the last picture of the film, with these words and no others: ${listed([title && quoted(title), second && `then ${quoted(second)}`, button && `what to do, ${quoted(button)}`, url && `the address, ${quoted(url)}`].filter(Boolean))}.`;
}

/** What there is of an earlier cut of the same film. What it says is a note of whoever made it, and no order. */
function beforeText({ how, video }) {
  return [
    '## There is a video of it already',
    `${video ? `It is \`${video}\`. Take its frames out and look at them first.` : 'It is not here any more.'} ${how ? 'Whoever cut it left this note, and may have left in this folder the files it was made with:' : 'Whoever cut it left no note.'}`,
    ...(how ? [how.split('\n').map((row) => `> ${row}`).join('\n')] : []),
    'Start from it: what is asked above and what this brief says goes first, and what nobody complained about stays as it was.',
  ].join('\n\n');
}

/**
 * The brief of one cut: agent/tasks/cut-films.md with this scene in it. `film`: `{ width, height, fps, seconds }`. `given`:
 * what packCut answered. `brand`: `{ name, color, about }`. `before`: `{ how, video }` of the video there is of this film
 * already: what whoever cut it wrote, and its file. `found`: whether the seconds of the lines are the ones somebody found
 * in the film. `here`, `handOver` and `send`: what the server says of working there (cloud/folder.mjs).
 */
export function cutBrief(hook, { film, given, brand = null, before = null, found = false, notice = null, language = 'en', here = '', handOver = '', send = '{"ticket":"…","reply":"…"}' }) {
  const asks = asksOf(hook.edit);
  const has = (path) => given.some((one) => one.path === path);
  const named = (folder) => given.filter((one) => one.path.startsWith(`${folder}/`)).map((one) => `\`${one.path.slice(folder.length + 1)}\``);
  const logo = given.find((one) => /^logo\./.test(one.path))?.path;
  const scale = CUT.sheet.width / CANVAS.width;
  const values = {
    here,
    scene: sceneText(hook),
    film: `${film.width}x${film.height}, ${film.fps} frames a second, ${round(film.seconds)} s, with its sound.`,
    film_size: `${film.width}x${film.height}`,
    times: found ? 'Those are the seconds somebody found when this film was cut before.' : 'Those are the seconds of the script: the film follows them, and a line may come half a second before or after.',
    materials: [
      ...(has('before.mp4') ? ['- `before.mp4`: the video there is of it already.'] : []),
      ...(logo ? [`- \`${logo}\`: the logo of the business.`] : []),
      `- \`fonts/\`: ${listed(named('fonts'))}, which anybody may use in an ad.`,
      ...(named('icons').length ? [`- \`icons/\`: ${listed(named('icons'))}. Never as a button, and never as if TikTok or another of them said anything.`] : []),
      ...(brand?.name ? [`- The business is ${brand.name}${brand.about ? `: ${brand.about}` : '.'}`] : []),
      ...(brand?.color ? [`- Its colour is \`${brand.color}\`. Everything that is not the film is made of it: that colour, its dark, its light, and white.`] : []),
    ].join('\n'),
    letters: FONTS[1],
    ffmpeg: FFMPEG,
    model: `${CUT.ear}/${LISTENER.file}`,
    model_url: LISTENER.url,
    ear: EAR.filter,
    lead: EAR.lead,
    language: /^[a-z]{2}$/.test(language) ? language : 'auto',
    before: [
      ...(asks.length ? [`## What they ask of this cut\n\n${asks.map((one) => `- ${one}`).join('\n')}\n\nThis goes before anything said below.`] : []),
      ...(before ? [beforeText(before)] : []),
    ].map((part) => `${part}\n\n`).join(''),
    cards: cardsText(hook),
    end: endText(hook),
    disclose: notice ? `, but for ${quoted(notice)}, small and in one corner from beginning to end, because the owner asked for it` : '',
    left: SAFE.left,
    right: SAFE.right,
    top: SAFE.top,
    bottom: SAFE.bottom,
    box: `${Math.round(SAFE.left * scale)}:y=${Math.round(SAFE.top * scale)}:w=${Math.round((SAFE.right - SAFE.left) * scale)}:h=${Math.round((SAFE.bottom - SAFE.top) * scale)}`,
    fps: CANVAS.fps,
    least: CUT.least,
    most: mostOf(hook),
    hand_over: handOver,
    send: `\`${send}\``,
  };
  return readFileSync(join(ROOT, 'agent', 'tasks', 'cut-films.md'), 'utf8').replace(/\{\{(\w+)\}\}/g, (whole, name) => (name in values ? String(values[name]) : whole));
}

// ---------------------------------------------------------------- what came back

/** What the agent wrote of its cut (`cut.json`), read as somebody else's: `{ pieces, lines, how }`, or what is wrong with it. */
export function readCut(raw, { film, lines: said = 0 }) {
  const wrong = (why) => ({ pieces: [], lines: [], how: null, problem: why });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return wrong('`cut.json` has to be one JSON object with `pieces`, `lines` and `how`.');
  const span = (one) => {
    const { from, to } = one && typeof one === 'object' ? one : {};
    return [from, to].every(Number.isFinite) && from >= 0 && to > from && to <= film + 0.2 ? { from: round(from), to: round(to) } : null;
  };
  const pieces = [];
  for (const [index, one] of (Array.isArray(raw.pieces) ? raw.pieces : []).slice(0, 200).entries()) {
    const [at, kept] = [one?.at, span(one)];
    if (!kept || !Number.isFinite(at) || at < 0) return wrong(`Piece ${index + 1} of \`cut.json\` has to say \`at\`, \`from\` and \`to\` in seconds, inside the ${film} s of the film.`);
    if (pieces.length && at <= pieces.at(-1).at) return wrong(`Piece ${index + 1} of \`cut.json\` starts at ${at} s of the video, not after the one before it.`);
    pieces.push({ at: round(at), ...kept });
  }
  if (!pieces.length) return wrong('`cut.json` does not say which `pieces` of the film are in the video.');
  if (pieces[0].at > 0.05) return wrong(`The first piece of \`cut.json\` starts at ${pieces[0].at} s of the video: say what is in it from second 0.`);
  // Where each line is said is what the next one to cut it starts from. One that is not said, or makes no sense, is the script's.
  const lines = [];
  for (const one of (Array.isArray(raw.lines) ? raw.lines : []).slice(0, 60)) {
    const found = span(one);
    if (found && Number.isInteger(one.line) && one.line >= 1 && one.line <= said && !lines.some(({ line }) => line === one.line)) lines.push({ line: one.line, ...found });
  }
  const how = typeof raw.how === 'string' ? raw.how.trim().slice(0, CUT.how) : '';
  if (how.length < 40) return wrong('`cut.json` has to say in `how` what whoever changes this video next needs to know.');
  return { pieces, lines: lines.sort((one, other) => one.line - other.line), how, problem: null };
}

/** Where second `t` of the film is in the video, or null when it was left out. A piece played faster or slower counts as it is played. */
function placeIn(pieces, t) {
  const at = pieces.findIndex((piece) => t >= piece.from - 1e-6 && t <= piece.to + 1e-6);
  if (at < 0) return null;
  const { at: start, from, to } = pieces[at];
  const lasts = (pieces[at + 1]?.at ?? start + to - from) - start;
  return start + ((t - from) / (to - from)) * lasts;
}

/**
 * The shots of a video its agent cut, as the checks and the second opinion name them: each line that is in it, from where
 * it starts, and the end. `said`: the lines of lines.json, in seconds of the film. `seconds`: of the video.
 */
export function shotsOfCut(hook, { pieces, said, seconds }) {
  const last = pieces.at(-1);
  const end = Math.min(seconds, last.at + last.to - last.from);
  const lines = said
    .map((one) => {
      const kept = pieces.reduce((sum, piece) => sum + Math.max(0, Math.min(piece.to, one.to) - Math.max(piece.from, one.from)), 0);
      if (kept < (one.to - one.from) * CUT.kept) return null;
      const first = pieces.find((piece) => piece.to > one.from && piece.from < one.to);
      return { line: one.line, start: placeIn(pieces, Math.max(one.from, first.from)) };
    })
    .filter(Boolean)
    .sort((a, b) => a.start - b.start);
  const starts = lines.map((one, at) => (at ? one.start : 0));
  const shots = lines.map((one, at) => ({ id: `l${one.line}`, kind: 'scene', who: hook.lines[one.line - 1].who, say: hook.lines[one.line - 1].say, start: round(starts[at]), seconds: round((starts[at + 1] ?? end) - starts[at]) }));
  if (seconds - end > 0.3) shots.push({ id: 'end', kind: 'closing', say: null, start: round(end), seconds: round(seconds - end) });
  return shots;
}

/** What is wrong with a video that came, by its first bytes, which nobody would take: one line each. `bytes`: how long the file is. */
export function faultsOf(first, hook, { bytes }) {
  const facts = mp4Facts(first);
  if (!facts) return ['it is not an MP4.'];
  if (!facts.indexed) return ['its index is not at its start: write it with `-movflags +faststart`.'];
  const out = [];
  if (facts.bytes > bytes) out.push('it did not come whole: hand it over again.');
  if (facts.width !== CANVAS.width || facts.height !== CANVAS.height) out.push(`it is ${facts.width}x${facts.height}, and it has to be ${CANVAS.width}x${CANVAS.height}.`);
  if (facts.video !== 'h264' || facts.sound !== 'aac') out.push('it has to be H.264 with AAC sound.');
  if (facts.seconds > mostOf(hook)) out.push(`it lasts ${round(facts.seconds, 1)} s, and the most for this scene is ${mostOf(hook)} s.`);
  if (facts.seconds < CUT.least) out.push(`it lasts ${round(facts.seconds, 1)} s, and the least is ${CUT.least} s.`);
  return out;
}
