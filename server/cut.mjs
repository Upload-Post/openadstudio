import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';

import { checkVideo, findingsOf } from './check.mjs';
import { findChrome } from './chrome.mjs';
import { ROOT, writeJson } from './config.mjs';
import { CANVAS, SAFE } from './creative.mjs';
import { FINISH, hearLines } from './finish.mjs';
import { headOf } from './files.mjs';
import { discard } from './held.mjs';
import { ffmpeg, mp4Facts, probe, videoTools } from './media.mjs';
import { cardsLine } from './script.mjs';
import { hearWords, soundOf, turnsOf } from './shoot.mjs';
import { EAR, whisperModel } from './theirs.mjs';

/**
 * A filmed scene is cut by the person's own agent, on its own computer and with its own tools: no program of ours makes
 * that video (the owner's order, 28 Dec 2026). This is what the agent is given for it (`layOutCut`), what it is told
 * (`cutBrief`, agent/tasks/cut-films.md), what is measured in what it made (`lookAtCut`) and how what it says of its cut is
 * read (`readCut`). Nothing here is paid and nothing here draws over the film. The free draft of a scene nobody filmed yet
 * is another matter: finish.mjs draws it, in seconds, from the sketch.
 */

export const CUT = {
  /** Where one scene is cut, in the folder of the business. The agent's own files stay there for the next change. */
  folder: (id) => `creative/cut/${id}`,
  /** Frames as pictures: two a second, small enough for three sheets to hold a whole ad. */
  sheet: { perSecond: 2, width: 270, height: 480, across: 6, down: 3 },
  /** How much longer than its film and its closing a video may be, and how short. */
  room: 1.5,
  least: 5,
  most: 60,
  /** What the agent writes of how it did it, for whoever changes the video next. */
  how: 3000,
  /** How much the picture has to change for it to be another shot of the film (shoot.mjs turnsOf). */
  turn: 7,
  /** A line of which less than this is kept is not in the video. */
  kept: 0.5,
};

const FONTS = ['Montserrat-ExtraBold.ttf', 'Montserrat-SemiBold.ttf'];
/** What the film was listened to with, beside it: an agent that wants to hear a piece again would else look for it all over the computer. */
const LISTENER = 'whisper.bin';
const round = (value, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits;
const listed = (items) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items.join(''));
const quoted = (text) => `“${text}”`;

/** The longest the video of a scene may be: its film, its closing, and a little. */
export const mostOf = (hook) => round(Math.min(CUT.most, hook.seconds + (hook.end ? (hook.edit?.end ?? FINISH.closing) : 0) + CUT.room), 1);

// ---------------------------------------------------------------- what the agent is given

/**
 * Sheets of a video's frames, each with its second in the corner: `<name>-1.jpg` and on, in `dir`. `clear`: with the part
 * of the picture TikTok leaves free drawn on them.
 */
async function sheetsOf(file, dir, name, seconds, { clear = false, signal = null } = {}) {
  const { perSecond, width, height, across, down } = CUT.sheet;
  for (const old of readdirSync(dir)) if (old.startsWith(`${name}-`) && /^\d+\.jpg$/.test(old.slice(name.length + 1))) discard(join(dir, old));
  const font = join(dir, '.letters.ttf');
  copyFileSync(join(ROOT, 'assets', 'fonts', FONTS[1]), font);
  const scale = width / CANVAS.width;
  const box = clear ? `,drawbox=x=${Math.round(SAFE.left * scale)}:y=${Math.round(SAFE.top * scale)}:w=${Math.round((SAFE.right - SAFE.left) * scale)}:h=${Math.round((SAFE.bottom - SAFE.top) * scale)}:color=0xFF2D55@0.8:t=1` : '';
  const second = `drawtext=fontfile=.letters.ttf:text='%{eif\\:t\\:d}.%{eif\\:mod(t*10\\,10)\\:d} s':x=6:y=6:fontsize=20:fontcolor=white:box=1:boxcolor=black@0.8:boxborderw=5`;
  try {
    await ffmpeg(['-i', file, '-vf', `fps=${perSecond}:round=up,scale=${width}:${height}${box},${second},tile=${across}x${down}`, '-q:v', '3', `${name}-%d.jpg`], { signal, cwd: dir, timeoutMs: 3 * 60_000 });
  } finally {
    discard(font);
  }
  return Array.from({ length: Math.ceil(Math.ceil(seconds * perSecond) / (across * down)) }, (_, index) => join(dir, `${name}-${index + 1}.jpg`)).filter(existsSync);
}

/**
 * Leaves in `dir` all that whoever cuts this film needs: the film, its frames, every word with its second, the logo, the
 * letters and the icons. `film`: the file of the take. `heard`: its words (shoot.mjs wordsOfTake). `networks`: the icons
 * of the plan (assets/networks.json) that this ad may show. Answers what the brief says of it.
 */
export async function layOutCut(hook, { dir, film, heard = null, logo = null, networks = [], signal = null }) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  copyFileSync(film, join(dir, 'film.mp4'));
  const [info, sound, shots] = await Promise.all([probe(film), soundOf(film, { signal }), turnsOf(film, { least: CUT.turn, signal })]);
  const sheets = await sheetsOf(film, dir, 'film', info.seconds, { signal });

  const said = hearLines(hook, { heard, levels: sound.levels, seconds: info.seconds });
  const lines = said.map((one) => {
    const { who, say, key, caption, how } = hook.lines[one.line];
    return { line: one.line + 1, who, say, ...(key ? { key } : {}), ...(caption === false ? { caption } : {}), ...(how ? { how } : {}), ...(one.match !== null && one.match < 0.2 ? { guessed: true } : {}), from: one.from, to: one.to, words: one.words.map(({ text, from, to }) => ({ text, from, to })) };
  });
  const edges = [0, ...lines.flatMap((line) => [line.from, line.to]), info.seconds];
  const quiet = [];
  for (let at = 0; at < edges.length; at += 2) if (edges[at + 1] - edges[at] > 0.12) quiet.push([round(edges[at]), round(edges[at + 1])]);
  writeJson(join(dir, 'said.json'), { seconds: round(info.seconds), lines, quiet, shots: shots.map((at) => round(at)), heard: heard?.length ? heard.map((word) => word.text).join(' ') : null });

  mkdirSync(join(dir, 'fonts'), { recursive: true });
  for (const name of FONTS) copyFileSync(join(ROOT, 'assets', 'fonts', name), join(dir, 'fonts', name));
  let mark = null;
  if (logo) {
    mark = `logo${extname(logo).toLowerCase()}`;
    copyFileSync(logo, join(dir, mark));
  }
  const icons = [];
  if (networks.length) {
    const drawn = JSON.parse(readFileSync(join(ROOT, 'assets', 'networks.json'), 'utf8'));
    mkdirSync(join(dir, 'icons'), { recursive: true });
    for (const name of networks.filter((one) => drawn[one])) {
      const { box, d, color } = drawn[name];
      writeFileSync(join(dir, 'icons', `${name}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}"><path fill="${color}" d="${d}"/></svg>\n`);
      icons.push(`${name}.svg`);
    }
  }
  return { film: { width: info.width, height: info.height, fps: info.fps ? round(info.fps, 2) : CANVAS.fps, seconds: round(info.seconds) }, sheets, logo: mark, icons, heard: Boolean(heard?.length), ear: await earIn(dir) };
}

/** Puts the listener's file beside the film by a plain name. Null when there is none, or this ffmpeg cannot listen, or this system lets nobody make a link. */
async function earIn(dir) {
  discard(join(dir, LISTENER));
  const model = whisperModel();
  if (!model || !(await videoTools()).whisper) return null;
  try {
    symlinkSync(model, join(dir, LISTENER));
    return LISTENER;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- what the agent is told

const TOOL = () => process.env.OPENADSTUDIO_FFMPEG || 'ffmpeg';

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
    `${video ? `It is \`${video}\`. Take its frames out and look at them first.` : 'It is not on this computer.'} ${how ? 'Whoever cut it left this note, and may have left in this folder the files it was made with:' : 'Whoever cut it left no note.'}`,
    ...(how ? [how.split('\n').map((row) => `> ${row}`).join('\n')] : []),
    'Start from it: what is asked above and what this brief says goes first, and what nobody complained about stays as it was.',
  ].join('\n\n');
}

/**
 * The brief of one cut: agent/tasks/cut-films.md with this scene in it. `given`: what layOutCut answered. `brand`: `{ name,
 * color, about }`. `before`: `{ how, video }` of the video there is of this film already: what whoever cut it wrote, and its file.
 */
export function cutBrief(hook, { folder, given, brand = null, before = null, notice = null, language = 'en' }) {
  const asks = asksOf(hook.edit);
  const chrome = findChrome();
  const values = {
    scene: sceneText(hook),
    folder,
    film: `${given.film.width}x${given.film.height}, ${given.film.fps} frames a second, ${given.film.seconds} s, with its sound.`,
    film_size: `${given.film.width}x${given.film.height}`,
    materials: [
      ...(given.logo ? [`- \`${given.logo}\`: the logo of the business.`] : []),
      `- \`fonts/\`: ${listed(FONTS.map((name) => `\`${name}\``))}, which anybody may use in an ad.`,
      ...(given.icons.length ? [`- \`icons/\`: ${listed(given.icons.map((name) => `\`${name}\``))}. Never as a button, and never as if TikTok or another of them said anything.`] : []),
      ...(given.ear ? [`- \`${given.ear}\`: to hear a piece again, word by word, in this folder: \`${TOOL()} -i film.mp4 -af "${EAR.filter},whisper=model=${given.ear}:language=${/^[a-z]{2}$/.test(language) ? language : 'auto'}:queue=30:max_len=1:destination=-:format=json" -f null -\`. It begins with ${EAR.lead} s of silence, or what is said at once would be missed: take them off its times.`] : []),
      ...(brand?.name ? [`- The business is ${brand.name}${brand.about ? `: ${brand.about}` : '.'}`] : []),
      ...(brand?.color ? [`- Its colour is \`${brand.color}\`. Everything that is not the film is made of it: that colour, its dark, its light, and white.`] : []),
      ...(given.heard ? [] : ['- Nobody could listen to the film on this computer, so the times of `said.json` are the ones of the script and may be off by half a second: put each word where its mouth says it.']),
    ].join('\n'),
    ffmpeg: TOOL(),
    chrome: chrome ? `\`${chrome}\` is a Chrome: a page you write, drawn one frame at a time on a clear ground, is the best way to animate what is not plain words. ` : '',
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
    fps: CANVAS.fps,
    least: CUT.least,
    most: mostOf(hook),
  };
  return readFileSync(join(ROOT, 'agent', 'tasks', 'cut-films.md'), 'utf8').replace(/\{\{(\w+)\}\}/g, (whole, name) => (name in values ? String(values[name]) : whole));
}

// ---------------------------------------------------------------- what came back

/** What the agent wrote of its cut (`cut.json`), read as somebody else's: `{ pieces, how }`, or what is wrong with it. */
export function readCut(raw, { film }) {
  const wrong = (why) => ({ pieces: [], how: null, problem: why });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return wrong('`cut.json` has to be one JSON object with `pieces` and `how`.');
  const pieces = [];
  for (const [index, one] of (Array.isArray(raw.pieces) ? raw.pieces : []).slice(0, 200).entries()) {
    const { at, from, to } = one && typeof one === 'object' ? one : {};
    if (![at, from, to].every(Number.isFinite) || at < 0 || from < 0 || to <= from || to > film + 0.2) return wrong(`Piece ${index + 1} of \`cut.json\` has to say \`at\`, \`from\` and \`to\` in seconds, inside the ${film} s of the film.`);
    if (pieces.length && at <= pieces.at(-1).at) return wrong(`Piece ${index + 1} of \`cut.json\` starts at ${at} s of the video, not after the one before it.`);
    pieces.push({ at: round(at), from: round(from), to: round(to) });
  }
  if (!pieces.length) return wrong('`cut.json` does not say which `pieces` of the film are in the video.');
  if (pieces[0].at > 0.05) return wrong(`The first piece of \`cut.json\` starts at ${pieces[0].at} s of the video: say what is in it from second 0.`);
  const how = typeof raw.how === 'string' ? raw.how.trim().slice(0, CUT.how) : '';
  if (how.length < 40) return wrong('`cut.json` has to say in `how` what whoever changes this video next needs to know.');
  return { pieces, how, problem: null };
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
 * it starts, and the end. `said`: the lines of said.json, in seconds of the film. `seconds`: of the video.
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

/** What is wrong with the file itself, which nobody would take: one line each. */
async function fileFaults(file, hook, info) {
  // From its first bytes alone, as the server reads it (studio.mjs isVideo): an index at the end is not seen there.
  const facts = mp4Facts(headOf(file));
  if (!facts) return ['`video.mp4` is not an MP4.'];
  const out = [];
  if (!facts.indexed) return ['Its index is not at its start: write it with `-movflags +faststart`.'];
  if (facts.width !== CANVAS.width || facts.height !== CANVAS.height) out.push(`It is ${facts.width}x${facts.height}, and it has to be ${CANVAS.width}x${CANVAS.height}.`);
  if (facts.video !== 'h264' || facts.sound !== 'aac') out.push('It has to be H.264 with AAC sound.');
  if (info.seconds > mostOf(hook)) out.push(`It lasts ${round(info.seconds, 1)} s, and the most for this scene is ${mostOf(hook)} s.`);
  if (info.seconds < CUT.least) out.push(`It lasts ${round(info.seconds, 1)} s, and the least is ${CUT.least} s.`);
  return out;
}

/**
 * What is measured in the video an agent cut, before it is sent: what nobody would take (`problems`), what the checks found
 * (`findings`), what each line sounds like now, and its frames with the part TikTok leaves free drawn on them.
 */
export async function lookAtCut(hook, { dir, language = 'en', signal = null }) {
  const file = join(dir, 'video.mp4');
  if (!existsSync(file) || !statSync(file).size) return { problems: [`There is no video.mp4 in ${dir} yet.`], findings: [], measures: null, lines: [], sheets: [] };
  await videoTools();
  const info = await probe(file);
  if (!info.picture || !info.sound) return { problems: [`video.mp4 has no ${info.picture ? 'sound' : 'picture'}.`], findings: [], measures: null, lines: [], sheets: [] };
  const problems = await fileFaults(file, hook, info);
  const said = JSON.parse(readFileSync(join(dir, 'said.json'), 'utf8'));
  let raw = null;
  try {
    raw = JSON.parse(readFileSync(join(dir, 'cut.json'), 'utf8'));
  } catch (error) {
    problems.push(existsSync(join(dir, 'cut.json')) ? `cut.json is not valid JSON: ${String(error.message).slice(0, 160)}.` : 'There is no cut.json yet.');
  }
  const cut = raw ? readCut(raw, { film: said.seconds }) : { pieces: [], how: null, problem: null };
  if (cut.problem) problems.push(cut.problem);
  const shots = cut.pieces.length ? shotsOfCut(hook, { pieces: cut.pieces, said: said.lines, seconds: info.seconds }) : null;

  const [{ measures }, sheets, heard, sound] = await Promise.all([
    checkVideo(file, { shots, signal }),
    sheetsOf(file, dir, 'check', info.seconds, { clear: true, signal }),
    hearWords(file, { language, work: dir, signal }),
    soundOf(file, { signal }),
  ]);
  const inside = (shots ?? []).filter((shot) => shot.kind === 'scene');
  const kept = inside.map((shot) => ({ ...hook.lines[Number(shot.id.slice(1)) - 1], from: shot.start, to: shot.start + shot.seconds }));
  const now = heard?.length && kept.length ? hearLines({ lines: kept, seconds: info.seconds }, { heard, levels: sound.levels, seconds: info.seconds }) : [];
  return {
    problems,
    findings: findingsOf(measures),
    measures,
    shots,
    pieces: cut.pieces,
    how: cut.how,
    seconds: round(info.seconds),
    lines: inside.map((shot, at) => ({ id: shot.id, say: shot.say, start: shot.start, match: now[at]?.match ?? null })),
    heard: heard?.length ? heard.map((word) => word.text).join(' ') : null,
    out: hook.lines.map((line, at) => ({ id: `l${at + 1}`, say: line.say })).filter((line) => shots && !inside.some((shot) => shot.id === line.id)),
    sheets,
  };
}
