// Step 4: Create, on one screen (the owner asked for no steps of its own): the brain proposes, the page shows a free
// preview of every version and what making them costs, and a chat opens on request to change or ask something.
//   Before a plan   One button: the brain writes three little scenes and sketches each for free. The two ways to start
//                   by hand (one of their ads, a video of the owner's) open on request.
//   With a plan     Of filmed scenes: web/views/films.js. Of the kind made before them, cut from a presenter, recordings
//                   and cards (or from the owner's own video):
//                   1 What the brain says: which version it would start with and why (after the videos are made, which
//                     one it would bet on: the second opinion runs by itself, free).
//                   2 The previews: one card a version, its free draft (or its made video) to play, ticked to be made.
//                   3 The price: what the ticked versions cost and the one button that pays; its lines open on request.
//                   4 Change it or ask: what the brain would change next, each done with one click, and the chat.
//                   Nothing else is on the page until it is asked for: "Details" on a card shows that version in
//                   full, a link in the chat box shows what the brain chose, and one line at the foot has the
//                   recordings, another start and the earlier videos. One of those is open at a time (`panel`).

import {
  areRunning,
  askedFor,
  asksOf,
  BUSY,
  aboutMinutes,
  adById,
  adName,
  agentName,
  brain,
  adIdeas,
  changePlan,
  changedScenes,
  cloud,
  competitorName,
  copyText,
  counted,
  currentVideos,
  cutDrafts,
  dueVersions,
  failureText,
  fmtDay,
  fmtTime,
  followedAd,
  go,
  goWithNew,
  goesOn,
  h,
  hasBrain,
  hostOf,
  ideaFor,
  isFilmed,
  isFilms,
  judgeQuietly,
  keptText,
  link,
  listNames,
  lockFor,
  makeVideos,
  nextAction,
  NO_AGENT,
  nothingToPay,
  openFolder,
  paidText,
  plural,
  price,
  removeFootage,
  render,
  rich,
  READY,
  canRecord,
  needsRecording,
  requested,
  roundFirst,
  SENTENCE,
  calledFor,
  sendChat,
  signIn,
  startTask,
  state,
  takeBack,
  TASKS,
  uploadFootage,
  usd,
  useClip,
  usePhoto,
  uploadVoiceSample,
  useVoiceSample,
  versionName,
  videosInTest,
  voiceSample,
  watchVideo,
  WITHOUT_ADS,
  withoutAds,
  whoPays,
} from '../core.js';
import { ask, button, field, foldRow, locked, nextCard, openOver, openingLine, pageHead, sayBox, swatch } from '../parts.js';
import { lacksFor } from './agent.js';
import { films } from './films.js';

const ACCEPT = 'video/mp4,video/quicktime,video/webm,.m4v,image/png,image/jpeg,image/webp';
const PHOTO = 'image/png,image/jpeg,image/webp';
const CLIP = 'video/mp4,video/quicktime,video/webm,.m4v,.mov';
/** How to record the clip of yourself: what the models need to move your lips without it showing. */
const CLIP_HOW = [
  '15 to 30 seconds, phone upright, at arm’s length or on a stand.',
  'Look at the lens and keep talking the whole time, about anything, at the pace of an ad.',
  'Light on your face, a quiet room, nothing in front of your mouth.',
  'Head and shoulders in the upper half of the picture, the way you would film a story.',
];
/** How to record the screen so a phone can read it (notes I4b 7 and 11: TikTok's rules on real people's details). */
const RECORD_HOW = [
  'Record at phone width, or zoom the app to 150 to 200 %, so its letters are large.',
  'One thing per take: the question, then the answer.',
  'Leave the result on screen for two seconds.',
  'Hide the mouse pointer.',
  'Use demo data. TikTok rejects ads that show real people’s details, and blurring them or covering them with bars is a reason too.',
];
/** Under this, a recording's letters cannot be read on a phone however close the camera goes (camera.mjs LEGIBLE.min). */
const LEGIBLE = 30;
/** What a look by the watcher costs, about (watch.mjs WATCH.usd); the server sends the figure it uses, and the most. */
const WATCH_USD = 0.05;

/** Why a version carries its AI line, by the kind the server names (creative.mjs aiKind), in the owner's words. */
const AI_WHY = {
  synthetic: 'A made-up presenter: the video says so on screen, as the law asks in the EU, New York and California.',
  lipsVoice: 'Your face with new words and your copied voice: the video says so on screen, as EU law asks.',
  lips: 'Your face with new words and a made voice: the video says so on screen, as EU law asks.',
  photo: 'Your photo made to talk, with a made voice: the video says so on screen, as EU law asks.',
  cloned: 'Your copied voice: the video says so on screen, as EU law asks.',
  voice: 'A made voice: the video says so on screen, as EU law asks.',
  images: 'A made voice and made pictures: the video says so on screen, as EU law asks.',
};

export const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
const size = (bytes) => (bytes >= 1e6 ? `${(bytes / 1e6).toFixed(bytes >= 1e7 ? 0 : 1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`);
export const quiet = (label, run, extra = {}) => h('button', { class: 'link-btn', type: 'button', onclick: run, ...extra }, label);
/** The most a paid click may cost: room for the takes coming out a little longer than the guess; past it OpenAdStudio stops and asks again. */
export const capFor = (amount) => Math.ceil((amount * 1.25 + 0.1) * 100) / 100;

/** Opens or closes one of this page's panels and redraws. */
const flip = (id) => () => {
  if (!state.open.delete(id)) state.open.add(id);
  render();
};

// Dropping a file anywhere on this page adds it; without this the browser would open the file instead.
window.addEventListener('dragover', (event) => {
  if (state.view === 'create' && event.dataTransfer?.types?.includes('Files')) event.preventDefault();
});
window.addEventListener('drop', (event) => {
  if (state.view !== 'create' || !event.dataTransfer?.files?.length) return;
  event.preventDefault();
  // A filmed scene takes no file of the owner's, and before a plan only the start from their own video does.
  const plan = state.data?.creative.plan;
  if ((plan && !isFilms(plan)) || (state.open.has('create-own-start') && state.forms.start === 'video')) uploadFootage([...event.dataTransfer.files]);
});

/** The computer's file picker. The input lives outside the redrawn page, so a redraw cannot lose the choice. */
let chooser = null;
function chooseFiles({ accept = ACCEPT, multiple = true, then = uploadFootage } = {}) {
  chooser?.remove();
  chooser = h('input', {
    type: 'file',
    accept,
    multiple,
    hidden: true,
    onchange: (event) => {
      const files = [...event.target.files];
      event.target.remove();
      if (files.length) then(files);
    },
  });
  document.body.append(chooser);
  chooser.click();
}

/** A video over the page, from `at` seconds when a check or the watcher points at a moment. */
export function openPlayer(src, label, at = null) {
  const video = h('video', { src, controls: true, autoplay: true, playsinline: true });
  if (Number.isFinite(at)) video.addEventListener('loadedmetadata', () => (video.currentTime = Math.max(0, at - 0.3)), { once: true });
  openOver(video, label);
}

/** One voice at a time: a sample that starts stops the one before. */
let speaker = null;
function say(url) {
  speaker?.pause();
  speaker = new Audio(url);
  speaker.play().catch(() => {});
}

// ------------------------------------------------------------ words

/** How an opening looks, as creative.mjs openingStyle reads it from the fields the page has. */
function styleOf(plan, hook) {
  if (hook.style) return hook.style;
  if (hook.visual || hook.over) return 'screen';
  if (hook.lead) return 'result';
  return plan.hook_visual?.kind === 'presenter' ? 'face' : 'screen';
}

/** How a version opens, in plain words (notes I4b 1). */
function opensWith(plan, hook) {
  const who = plan.presenter?.clip || plan.presenter?.photo ? 'You' : 'The presenter';
  return { ask: 'A question and its answer', result: 'Opens on the result', typed: 'A question being typed', card: 'Words on screen', compare: 'The old way, then yours', split: `${who} and your screen`, face: `${who}, to camera`, screen: 'Your screen' }[styleOf(plan, hook)];
}

/** Who writes, where the panel of one's own computer says Claude whichever engine runs: on the web, the agent there is. */
const writer = () => (cloud() ? brain() : 'Claude');

/** A version named in the middle of a sentence: "version 2", or a filmed scene by its name, “The quiet phone”. */
export const called = (plan, hookId) => (isFilms(plan) ? `“${versionName(plan, hookId)}”` : versionName(plan, hookId).toLowerCase());

/** Claude's words with the plan's names for versions ("h2", "quiet-phone") said as the page says them. */
export function plainNames(plan, text) {
  // An id of one plain word ("boat") is only a name where it is marked as one: `boat`.
  if (isFilms(plan)) return plan.hooks.reduce((said, { id }) => said.replace(new RegExp(id.includes('-') ? `[\`"“]?(?<![\\w-])${id}(?![\\w-])[\`"”]?` : `\`${id}\``, 'g'), called(plan, id)), String(text));
  return String(text).replace(/\b(?:([Vv])ersion\s+)?(h\d{1,2}(?:-\d+)?)\b/g, (whole, first, id) => {
    if (!plan?.hooks.some((hook) => hook.id === id)) return whole;
    const name = versionName(plan, id);
    return first === 'V' ? name : name.toLowerCase();
  });
}

/** One change the second opinion asks for (core.js asksOf), under the name of its scene when there are several. */
export const wishText = (plan, wish, several) => `${several && plan.hooks.some((hook) => hook.id === wish.hook) ? `${called(plan, wish.hook)}: ` : ''}${plainNames(plan, wish.what)}`;

/** The findings worth showing first: what fails, then what warns, then the rest, earliest first. */
export function firstFindings(findings, most = 3) {
  const rank = { fail: 0, warn: 1 };
  return [...(findings ?? [])]
    .filter((item) => item?.what)
    .sort((a, b) => (rank[a.level] ?? 2) - (rank[b.level] ?? 2) || (a.at ?? 0) - (b.at ?? 0))
    .slice(0, most);
}

// ------------------------------------------------------------ the starts

/** Starts a plan from where the owner chose, with what they typed for Claude. Planning costs nothing. */
function planFrom(options) {
  const wishes = String(state.forms.wishes ?? '').trim();
  // Kept until a plan is written, so a run that fails is asked again from the same place (core.js planOptions).
  state.forms.plan_start = options.from === 'video' ? options : null;
  state.forms.create_panel = null;
  return startTask('plan-creatives', { ...options, ...(wishes ? { wishes } : {}) });
}

/** Where new scenes start: at the ad or the idea the owner picked on Winning ads or on Improve, else at what the brain finds best. */
const fromPick = () => {
  const ad = adById(state.forms.plan_model);
  const pattern = state.forms.plan_test ?? null;
  return { ...(ad ? { from: 'competitor', ad_id: ad.id } : { from: 'formats' }), ...(pattern ? { pattern_id: pattern } : {}) };
};

/** Has the brain write new scenes, for nothing: what is on Create and what runs stay as they are. */
export const writeScenes = () => planFrom(fromPick());

/** One line for Claude, in the owner's words. It goes with the next plan. */
const wishes = () =>
  h('input', {
    type: 'text',
    class: 'create-wishes',
    'data-key': 'wishes',
    'aria-label': `Anything ${writer()} should follow`,
    placeholder: 'Any wish? A family dinner, two friends…',
    maxlength: 600,
    autocomplete: 'off',
    value: state.forms.wishes ?? '',
    oninput: (event) => {
      state.forms.wishes = event.target.value;
    },
  });

const daysRunning = (ad) => (Number.isFinite(ad?.days_running) ? (ad.still_active === false ? `ran ${plural(ad.days_running, 'day')}` : `${plural(ad.days_running, 'day')} running`) : null);

/** The competitor ads the research found: Claude copies how one is built, never what is in it. */
function competitorBody({ canPlan }) {
  const seen = new Set();
  const rows = [];
  for (const idea of adIdeas()) {
    const ad = idea.ad_id ? adById(idea.ad_id) : null;
    if (!ad || seen.has(ad.id)) continue;
    seen.add(ad.id);
    rows.push({ ad, pattern: idea.pattern_id });
  }
  for (const ad of state.data.workspace.ads ?? []) {
    if (!seen.has(ad.id) && ad.media_type === 'video') {
      seen.add(ad.id);
      rows.push({ ad, pattern: ideaFor(ad.id)?.pattern_id ?? null });
    }
  }
  if (!rows.length) return [h('p', null, 'The research has found no competitor ads yet.'), h('div', { class: 'actions create-start-go' }, button('Find winning ads', () => go('ads'), { tone: 'sm' }))];
  const use = (ad, pattern) => () => planFrom({ from: 'competitor', ad_id: ad.id, ...(pattern ? { pattern_id: pattern } : {}) });
  return [
    h('p', { class: 'fine create-copy-rule' }, `${writer()} copies how it is built: its pacing and its kind of opening. Never its words, footage, music, logo or brand: TikTok rejects copied media.`),
    h(
      'ul',
      { class: 'create-pick-rows' },
      rows.slice(0, 8).map(({ ad, pattern }) =>
        h(
          'li',
          { class: 'create-pick-row' },
          h('span', { class: 'create-pick-what' }, h('span', { class: 'create-pick-quote clamp1' }, h('q', null, openingLine(ad) || 'No opening line noted')), h('span', { class: 'create-pick-who' }, [competitorName(ad), daysRunning(ad)].filter(Boolean).join(' · '))),
          h('span', { class: 'actions' }, ad.source_url ? link(ad.source_url, 'See it ↗', 'link-btn') : null, button('Make mine like it', use(ad, pattern), { tone: 'sm', disabled: !canPlan, busy: state.busy.has('run:plan-creatives') }))
        )
      )
    ),
  ];
}

/**
 * A video of the owner's: Claude picks its parts, frames them, writes the lines and adds the close. Its own sound is
 * not kept (OpenAdStudio cannot hear it), so the card says so, and a clip of the owner talking goes where it can be used:
 * the presenter's clip, under Presenter and voice.
 */
function videoBody(creative, { canPlan }) {
  const videos = creative.footage.filter((file) => file.kind === 'video');
  const chosen = videos.find((file) => file.name === state.forms.own_video) ?? videos[0] ?? null;
  const adding = state.busy.has('footage');
  // The video just added is the one the ad is built on.
  const add = () => chooseFiles({ accept: CLIP, multiple: false, then: (files) => uploadFootage(files, ([name]) => (state.forms.own_video = name)) });
  const open = state.open.has('own-how');
  return [
    h('p', null, 'A screen recording or a finished ad. Claude picks the parts worth showing, frames them so they can be read, writes the lines with captions and adds the close. Its own sound is not kept: the lines are said by the voice.'),
    h('p', { class: 'fine' }, 'Nobody is filmed for this one: it is cut from your video.'),
    videos.length
      ? h(
          'ul',
          { class: 'rows create-own' },
          videos.map((file) =>
            h(
              'li',
              null,
              h('label', { class: 'create-tick' }, h('input', { type: 'radio', name: 'own-video', checked: file === chosen, disabled: !file.ready, onchange: () => ((state.forms.own_video = file.name), render()) }), h('span', { class: 'lead' }, file.name)),
              h('span', { class: 'grow dim' }, file.ready ? `${clock(file.seconds)} · ${file.width} × ${file.height}` : 'Reading…')
            )
          )
        )
      : null,
    h(
      'div',
      { class: 'actions create-start-go' },
      chosen ? button('Build the ad on this video', () => planFrom({ from: 'video', video: chosen.name }), { tone: 'primary', disabled: !canPlan || !chosen.ready, busy: state.busy.has('run:plan-creatives') }) : null,
      button(adding ? `Adding ${state.forms.uploading ?? ''}`.trim() : videos.length ? 'Add another video' : 'Add your video', add, { tone: chosen ? 'sm' : 'primary', busy: adding }),
      quiet(open ? 'Hide how to record it' : 'How to record it so it can be read', flip('own-how'))
    ),
    open ? h('ul', { class: 'points create-record-how' }, RECORD_HOW.map((line) => h('li', null, line))) : null,
    h('p', { class: 'fine' }, 'Only your own face and voice, or someone who gave you written permission.'),
  ];
}

const STARTS = [
  { id: 'competitor', title: 'Like one of their ads', line: 'Claude copies how one of their ads is built.' },
  { id: 'video', title: 'From your own video', line: 'Claude cuts a video of yours into an ad.' },
];

/** The usual length of a scene in seconds, to say what one costs before there is any (server/script.mjs FILMS.seconds). */
const SCENE_SECONDS = 18;
const sceneCost = (creative) => `about ${price(SCENE_SECONDS * (creative.film_price ?? 0.16))}`;

/**
 * Where an ad starts: one button. The brain writes three little scenes and each is sketched for nothing; what filming
 * one costs is said before, and approved after. An ad of theirs picked under Winning ads is followed by the first
 * scene. The two ways to start by hand are one click behind.
 */
export function starts(creative, { canPlan, again }) {
  const own = state.open.has('create-own-start');
  // A video of the reader's own is cut on this computer: on the web there is no such start.
  const pick = state.forms.start === 'video' && !cloud() ? 'video' : 'competitor';
  const name = brain();
  const ad = adById(state.forms.plan_model);
  const without = withoutAds();
  const write = writeScenes;
  // Paid for and never an ad: only its scene can take it to TikTok, so it stays in the plan (server/tasks.mjs keepPaidScenes).
  const stay = again && isFilms(creative.plan) && pick !== 'video' ? creative.plan.hooks.filter((hook) => isFilmed(hook.id) && !state.data.launch.launch?.ads?.[hook.id]) : [];
  const gone = again ? creative.plan.hooks.length - stay.length : 0;
  const made = again && (creative.videos ?? []).some((video) => !stay.some((hook) => hook.id === video.hook));
  return h(
    'section',
    { class: 'create-start', 'aria-label': 'Where to start' },
    h(
      'div',
      { class: 'create-lead' },
      h('div', { class: 'create-start-head' }, h('h2', null, `Let ${name} write your ads`)),
      h('p', { class: 'create-lead-line' }, `${name} writes three little scenes with people in them and shows you each one as a free sketch. Filming one costs ${sceneCost(creative)}, only when you approve it.`),
      without ? h('p', { class: 'create-start-note' }, `${WITHOUT_ADS[without]} `, quiet('Look for their ads again', () => go('ads'))) : null,
      ad ? h('p', { class: 'create-lead-like' }, h('span', null, `The first one is built like ${competitorName(ad)}’s ad`, openingLine(ad) ? [': ', h('q', null, openingLine(ad))] : '.'), quiet('Not that one', () => ((state.forms.plan_model = null), (state.forms.plan_test = null), render()))) : null,
      // Scenes take nothing away: what is made waits under "Earlier videos". An ad cut from pieces takes the place of the last one.
      again ? h('p', { class: 'create-start-note' }, `${gone ? `It replaces the ${plural(gone, isFilms(creative.plan) ? 'scene' : 'version')} you have now.` : ''}${stay.length ? ` ${listNames(stay.map((hook) => adName(hook.id)))} ${stay.length === 1 ? 'is' : 'are'} filmed, and ${stay.length === 1 ? 'stays' : 'stay'} beside the new ones.` : ''}${!made ? '' : own && pick === 'video' ? ' Download the videos you want to keep first.' : ' Your videos stay, under “Earlier videos”.'}`.trim()) : null,
      canPlan ? wishes() : null,
      h(
        'div',
        { class: 'actions create-start-go' },
        button('Write my ads', write, { tone: 'primary', disabled: !canPlan, busy: state.busy.has('run:plan-creatives') }),
        h('span', { class: 'fine' }, `Free. About ${plural(aboutMinutes('plan-creatives'), 'minute')}.`)
      ),
      canPlan ? null : h('p', { class: 'fine' }, hasBrain() ? BUSY : cloud() ? NO_AGENT : 'Claude Code writes the ad. Set it up under Connections first.'),
      lacksFor('plan-creatives')
    ),
    h('p', { class: 'create-own' }, quiet(cloud() ? (own ? 'Hide their ads' : 'Or start from one of their ads') : own ? 'Hide the other ways to start' : 'Or start from one of their ads, or a video of yours', flip('create-own-start'), { 'aria-expanded': String(own) })),
    own && cloud() ? h('div', { class: 'start-body' }, competitorBody({ canPlan })) : null,
    own && !cloud()
      ? [
          h(
            'div',
            { class: 'start-cards', role: 'group', 'aria-label': 'Other ways to start' },
            STARTS.map((start) =>
              h(
                'button',
                {
                  class: `start-card ${pick === start.id ? 'on' : ''}`,
                  type: 'button',
                  'aria-pressed': String(pick === start.id),
                  onclick: () => {
                    state.forms.start = start.id;
                    render();
                  },
                },
                h('strong', null, start.title),
                h('span', null, start.line)
              )
            )
          ),
          h('div', { class: 'start-body' }, pick === 'video' ? videoBody(creative, { canPlan }) : competitorBody({ canPlan })),
        ]
      : null
  );
}

// ------------------------------------------------------------ recordings

function footageRow(file, busy) {
  const facts = file.ready ? [file.kind === 'video' ? clock(file.seconds) : 'Image', file.width ? `${file.width} × ${file.height}` : null, size(file.bytes)] : [size(file.bytes)];
  const small = Number.isFinite(file.close_letters) && file.close_letters < LEGIBLE;
  return h(
    'li',
    { class: small ? 'footage-small' : null },
    h('span', { class: 'lead' }, file.name),
    h('span', { class: 'grow dim' }, facts.filter(Boolean).join(' · ')),
    file.problem ? h('span', { class: 'bad-text', title: file.problem }, 'Could not be read') : !file.ready ? h('span', { class: 'dim' }, 'Reading…') : null,
    busy ? null : h('button', { class: 'link-btn', type: 'button', disabled: state.busy.has(`footage:${file.name}`), onclick: () => removeFootage(file.name) }, 'Remove'),
    small ? h('p', { class: 'fine warn-text footage-warn' }, `Its letters stay at ${Math.round(file.close_letters)} px even up close, under the ${LEGIBLE} a phone needs. Record it again zoomed in.`) : null
  );
}

/** The recordings, how to make one that reads on a phone, and the warning on one that does not. */
function footageBody(creative, busy) {
  const open = state.open.has('record-how');
  return [
    creative.footage.length ? h('ul', { class: 'rows footage' }, creative.footage.map((file) => footageRow(file, busy))) : h('p', null, 'No recording yet. 20 to 40 seconds of your product in use is enough.'),
    h(
      'div',
      { class: 'actions create-fold-actions' },
      busy ? null : button(state.busy.has('footage') ? `Adding ${state.forms.uploading ?? ''}`.trim() : creative.footage.length ? 'Add more' : 'Add a recording', () => chooseFiles(), { tone: 'sm', busy: state.busy.has('footage') }),
      quiet(open ? 'Hide how to record it' : 'How to record it so it can be read', flip('record-how')),
      creative.footage.length ? quiet('Open the folder', () => openFolder('footage')) : null
    ),
    open ? h('ul', { class: 'points create-record-how' }, RECORD_HOW.map((line) => h('li', null, line))) : null,
  ];
}

// ------------------------------------------------------------ the versions

/** What a version shows now: its made video, else its draft (current or older), else nothing yet. */
export function shownOf(hook, creative) {
  const video = currentVideos().find((item) => item.hook === hook.id);
  // Another cover can come with the same video: its picture is asked for again.
  if (video) return { kind: 'video', src: `/creative/${hook.id}.mp4?v=${Date.parse(video.made_at) || 0}`, pic: `/creative/${hook.id}.jpg?v=${Date.parse(video.made_at) || 0}${video.cover ? `-${video.cover.slice(0, 12)}` : ''}`, check: video.check ?? null, scenes: video.scenes ?? null, video };
  const draft = creative.drafts?.[hook.id];
  if (draft) return { kind: draft.current ? 'draft' : 'old', src: `/creative/draft/${hook.id}.mp4?v=${draft.stamp}`, pic: `/creative/draft/${hook.id}.jpg?v=${draft.stamp}`, check: draft.check, draft };
  return { kind: 'none' };
}

/** Whether Claude's own drawing of a shot was used in what is shown, in one plain line (notes I4b 13), or null. */
function sceneLine(plan, hook, shown, creative) {
  const named = [hook.scene, ...plan.beats.map((beat) => beat.scene)].filter(Boolean).length;
  if (!named) return null;
  if (creative.scenes && !creative.scenes.ok) return 'HyperFrames is not installed here, so the shots Claude drew are drawn the usual way.';
  const used = shown.draft ? shown.draft.scenes.used : (shown.scenes ?? []).filter((item) => item.used).length;
  const usual = shown.draft ? shown.draft.scenes.usual : (shown.scenes ?? []).filter((item) => !item.used).length;
  if (shown.kind === 'none' || shown.kind === 'old') return `Claude drew ${plural(named, 'shot')} of this version itself.`;
  // Without a reading of the frames the words a scene writes are checked less, and one whose code writes them is not used.
  const unread = creative.tools && !creative.tools.ocr ? ' This ffmpeg cannot read text back, so its words are checked less and some scenes are left out.' : '';
  if (usual && !used) return `Claude’s own drawing could not be used, so ${usual === 1 ? 'that shot is' : 'those shots are'} drawn the usual way.${unread}`;
  if (usual) return `Claude drew ${plural(used, 'shot')} itself; ${usual} could not be used and ${usual === 1 ? 'is' : 'are'} drawn the usual way.${unread}`;
  return used ? `Claude drew ${plural(used, 'shot')} of this version itself.${unread}` : null;
}

/** What the watcher heard and saw in a made version: the first and last words, and its problems with their second. */
function watchedBody(plan, hook, shown) {
  const look = (state.data.watch?.versions ?? []).find((item) => item.hook === hook.id);
  if (!look) return null;
  if (!look.readable) return h('p', { class: 'fine' }, `Its answer could not be read. Asking again is a new look: up to ${usd(watchMost(hook))}.`);
  const play = (at) => () => openPlayer(shown.src, versionName(plan, hook.id), at);
  return h(
    'div',
    { class: 'ver-watch' },
    look.heard?.first ? h('p', { class: 'fine' }, 'Heard first: ', h('q', null, look.heard.first)) : null,
    look.heard?.last ? h('p', { class: 'fine' }, 'Heard last: ', h('q', null, look.heard.last)) : null,
    look.said_right === false ? h('p', { class: 'fine warn-text' }, 'It heard other words than the script. Listen to it.') : null,
    (look.problems ?? []).slice(0, 3).map((problem) => h('button', { class: 'ver-check', type: 'button', onclick: play(problem.at) }, Number.isFinite(problem.at) ? h('span', { class: 'timecode' }, clock(problem.at)) : null, h('span', null, problem.what)))
  );
}

/** The picture of a version, to press and play: its made video, else its draft, else a note that none is cut yet. */
function versionMedia(name, shown, cutting) {
  if (shown.kind === 'none') return h('div', { class: 'ver-media is-none' }, h('span', null, cutting ? 'Cutting the draft…' : 'No draft yet'));
  return h(
    'button',
    { class: `ver-media is-${shown.kind}`, type: 'button', 'aria-label': `Play ${name}${shown.kind === 'video' ? '' : ', draft'}`, onclick: () => openPlayer(shown.src, name) },
    h('img', { src: shown.pic, alt: '', decoding: 'async' }),
    h('span', { class: `ver-tag is-${shown.kind}` }, shown.kind === 'video' ? 'Video' : shown.kind === 'draft' ? 'Free draft' : cutting ? 'Cutting again…' : 'Changed since'),
    h('span', { class: 'cut-go', 'aria-hidden': 'true' }, 'Play')
  );
}

/** A version's small picture, for the rows of versions; a grey tile while it has none. */
const thumbOf = (shown) => (shown.kind === 'none' ? h('span', { class: 'ver-thumb is-none', 'aria-hidden': 'true' }) : h('img', { class: 'ver-thumb', src: shown.pic, alt: '', decoding: 'async' }));

/** A version in full, left: the version to watch, what its checks found, and the two quick answers to Claude about it. */
function reviewMedia(plan, hook, index, creative, { busy, canChat }) {
  const name = `Version ${index + 1}`;
  const shown = shownOf(hook, creative);
  const job = state.data.panel?.job;
  const cutting = job?.kind === 'drafts' && job.hooks.includes(hook.id);
  const play = (at) => () => openPlayer(shown.src, name, at);
  const checks = shown.kind === 'video' || shown.kind === 'draft' ? firstFindings(shown.check) : [];
  const kind = creative.ai?.[hook.id];
  const scene = sceneLine(plan, hook, shown, creative);
  // A draft in the owner's voice made on this Mac with silent lines says why, in one line.
  const said = shown.kind === 'draft' ? (shown.draft?.said ?? null) : null;
  return h(
    'div',
    { class: 'review-media' },
    versionMedia(name, shown, cutting),
    shown.kind === 'draft' ? h('p', { class: 'fine' }, 'A free draft, rough on purpose: the voice or the moving lips may be missing until it is made.') : null,
    shown.kind === 'none' && !cutting ? h('p', null, quiet('See a free draft', () => cutDrafts([hook.id]), { disabled: busy || Boolean(job) })) : null,
    shown.kind === 'old' && !cutting ? h('p', null, quiet('Cut the draft again · free', () => cutDrafts([hook.id]), { disabled: busy || Boolean(job) })) : null,
    hook.off ? h('p', { class: 'fine warn-text' }, 'Left out of the test: it is not made with the others or launched.') : null,
    checks.length ? h('div', { class: 'ver-checks', 'aria-label': 'Checks' }, checks.map((finding) => h('button', { class: `ver-check ${finding.level ?? ''}`, type: 'button', onclick: play(finding.at), title: finding.fix ?? null }, Number.isFinite(finding.at) ? h('span', { class: 'timecode' }, clock(finding.at)) : null, h('span', null, finding.what)))) : null,
    scene ? h('p', { class: 'fine ver-scene' }, scene) : null,
    said ? h('p', { class: 'fine ver-scene warn-text' }, said) : null,
    kind ? h('p', { class: 'fine ver-ai' }, h('span', { class: 'ai-badge' }, 'AI'), ' ', AI_WHY[kind]) : null,
    canChat && !busy
      ? h(
          'div',
          { class: 'review-react', role: 'group', 'aria-label': `Tell Claude about ${name}` },
          button('I like it', () => sendChat({ hook: hook.id, reaction: 'like' }), { tone: 'sm' }),
          button('Not this one', () => sendChat({ hook: hook.id, reaction: 'not' }), { tone: 'sm' }),
          h('p', { class: 'fine' }, 'One click tells Claude. It keeps what works, or changes this version.')
        )
      : null
  );
}

/** A made version as a row: to download, have watched and heard, or take again. */
function makeRow(plan, hook, index, creative, { busy, ticked, several }) {
  const name = `Version ${index + 1}`;
  const shown = shownOf(hook, creative);
  const made = shown.kind === 'video';
  const fal = state.data.connections.fal.connected;
  const adds = creative.estimate?.adds?.[hook.id];
  const look = (state.data.watch?.versions ?? []).find((item) => item.hook === hook.id && item.readable);
  const thumb = shown.kind === 'none' ? thumbOf(shown) : h('button', { class: 'ver-thumb-play', type: 'button', 'aria-label': `Play ${name}${made ? '' : ', draft'}`, onclick: () => openPlayer(shown.src, name) }, thumbOf(shown));
  const tick = () => {
    const skip = new Set(state.forms.make_skip ?? []);
    if (!skip.delete(hook.id)) skip.add(hook.id);
    state.forms.make_skip = [...skip];
    render();
  };
  const mark = made
    ? h('span', { class: 'make-done', role: 'img', 'aria-label': 'Made' }, '✓')
    : hook.off
      ? h('span', { class: 'make-done off', 'aria-hidden': 'true' }, '–')
      : h('input', { type: 'checkbox', checked: ticked, disabled: busy, 'aria-label': `Make ${name.toLowerCase()}`, onchange: tick });
  // What ticking it adds to the bill on top of what every version shares, said only when it adds something.
  const extra = adds?.lines?.some((line) => !line.local);
  const side = made
    ? h('span', { class: 'tag ok' }, 'Made')
    : hook.off
      ? button('Put it back in the test', () => changePlan({ hook: { id: hook.id, off: false } }), { tone: 'sm', disabled: busy, busy: state.busy.has('plan') })
      : several && extra
        ? h('span', { class: 'make-adds' }, `+ ${price(adds.usd)}`)
        : null;
  const links = made
    ? h(
        'div',
        { class: 'make-links' },
        h('a', { class: 'link-btn', href: `/creative/${hook.id}.mp4?download=1`, download: `ad-${hook.id}.mp4` }, 'Download'),
        !look && state.data.active_run?.task !== 'plan-creatives' ? (fal ? quiet(`Have it watched and heard · up to ${usd(watchMost(hook.id))}`, () => ((state.forms.watch_ask = hook.id), render()), { disabled: state.busy.has(`watch:${hook.id}`) }) : quiet('Connect fal to have it watched', () => signIn('fal'))) : null
      )
    : null;
  return h(
    'li',
    { class: `make-row ${made ? 'is-made' : hook.off ? 'is-off' : ''}` },
    mark,
    thumb,
    h(
      'div',
      { class: 'make-text' },
      h('p', { class: 'make-name' }, h('strong', null, name), h('span', { class: 'ver-opens' }, opensWith(plan, hook))),
      h('p', { class: 'make-say clamp1', title: hook.say }, `“${hook.say}”`),
      hook.off ? h('p', { class: 'fine' }, 'Left out of the test: it is not made or launched.') : null,
      links,
      made ? watchedBody(plan, hook, shown) : null,
      busy ? null : retakes(plan, hook, made)
    ),
    side
  );
}

/**
 * The price: what making the ticked versions costs, in one line, and the one button that pays. Its lines (what is paid
 * once for every version, what each ticked one adds) open on request. The click is the approval: fal charges what it
 * charges, never more than the cap the server is given.
 */
/** Someone else to try as the presenter: each is sent to the brain as the owner's own words. */
const CAST = [
  { id: 'woman', label: 'A woman', not: /\b(woman|girl|female|she|her)\b/i, say: 'Make the presenter a woman of about the same age, in the same room, with a voice that fits her. Keep everything else.' },
  { id: 'man', label: 'A man', not: /\b(man|guy|male|he|his|him)\b/i, say: 'Make the presenter a man of about the same age, in the same room, with a voice that fits him. Keep everything else.' },
  { id: 'younger', label: 'Younger', say: 'Make the presenter about ten years younger, with a voice that fits. Keep everything else.' },
  { id: 'older', label: 'Older', say: 'Make the presenter about fifteen years older, with a voice that fits. Keep everything else.' },
];

const NO_PRESENTER = 'Make this ad without a presenter: nobody on screen. Show my recordings, cards and proof instead, with the voice over them, and change any opening that needs a face.';
const ADD_PRESENTER = 'Add a presenter to this ad: a person who says the opening and the close to camera, with a voice that fits them.';

/**
 * Who presents the ad, in sight before anything is paid: the generated presenter's face (or the one button that makes
 * it, alone, for the price of a photo), the faces made before to choose from for nothing, and someone else to try.
 * Only for a generated presenter: the owner's own photo or clip is theirs, and is changed where it was chosen.
 */
function castRow(plan, creative, { busy, canChat }) {
  const presenter = plan.presenter;
  const say = (text) => () => {
    state.open.add('create-chat');
    sendChat({ message: text });
  };
  const chatBusy = busy || state.busy.has('plan') || state.busy.has('run:make-creatives') || state.busy.has('run:revise-creatives');
  // An ad with nobody on screen is a choice too: it is said, with the way back.
  if (!presenter) {
    return h(
      'section',
      { class: 'cast none', 'aria-label': 'The presenter' },
      h('div', { class: 'cast-text' }, h('h2', { class: 'cast-title' }, 'No presenter'), h('p', { class: 'cast-head' }, 'Nobody is on screen: the ad is your recordings, cards and the voice.'), canChat ? h('div', { class: 'actions cast-actions' }, button('Add a presenter', say(ADD_PRESENTER), { tone: 'sm', disabled: chatBusy })) : null)
    );
  }
  if (!presenter.look || presenter.photo || presenter.clip) return null;
  const still = creative.pieces?.still ?? null;
  const faces = creative.faces ?? [];
  const fal = state.data.connections.fal.connected;
  const one = creative.estimate?.image_usd ?? 0.07;
  // A casting: several photographs are made and the brain keeps the one that looks least generated (studio.mjs chooseCast).
  const count = creative.estimate?.cast_count ?? 1;
  const all = creative.estimate?.cast_usd ?? Math.round(one * count * 100) / 100;
  const lockedNow = busy || state.busy.has('plan') || state.busy.has('run:make-creatives');
  const src = still ? `/creative/piece/still?v=${still.stamp}` : null;
  const see = () => makeVideos(capFor(all), { piece: 'still' });
  const pay = (label, run, tone) => (fal ? button(`${label} · ${count > 1 ? `${count} photos · ` : ''}${price(all)}`, run, { tone, disabled: lockedNow, busy: state.busy.has('run:make-creatives'), pays: true }) : button('Connect fal to see them', () => signIn('fal'), { tone }));
  const cast = creative.cast;
  const kept = still && cast?.count > 1 ? `${cast.by === 'brain' ? `${brain()} kept this one of ${cast.count}${cast.why ? `: ${cast.why}` : '.'}` : `The first of ${cast.count} photos. The others are below.`}${cast.voice ? ` The voice is now ${cast.voice}.` : ''}` : null;
  const change = () => {
    state.forms.create_panel = 'chose';
    state.open.add('create-presenter');
    render();
    requestAnimationFrame(() => document.getElementById('create-panel')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  };
  const tryOne = say;
  // The faces made before, the one in use among them. One alone that is the one in use says nothing new.
  const others = faces.length > 1 || (faces.length === 1 && !faces[0].current);
  // A face is looked at large before it is chosen: a click on a small one shows it in the large frame, with the one
  // button that uses it. Nothing changes until that button.
  const seen = faces.find((item) => item.key === state.forms.cast_see && !item.current) ?? null;
  const see_ = (key) => () => {
    state.forms.cast_see = key;
    render();
  };
  // The brain's recommendation of the last casting: marked on its photo, and said when another face is in use.
  const picked = faces.find((item) => item.pick) ?? null;
  const shown = seen ?? faces.find((item) => item.current) ?? null;
  const large = seen ? `/creative/face/${seen.key}` : src;
  const label = seen ? 'A face made before' : 'The presenter';
  const face = large
    ? h('button', { class: `cast-face ${seen ? 'is-seen' : ''}`, type: 'button', 'aria-label': `${label}. See it larger`, onclick: () => openOver(h('img', { class: 'player-pic', src: large, alt: label }), label) }, h('img', { src: large, alt: '' }), h('span', { class: `cast-flag ${seen ? '' : 'on'}` }, seen ? 'Not in use' : 'In use'), shown?.pick ? h('span', { class: 'cast-star' }, `${brain()}’s pick`) : null)
    : h('div', { class: 'cast-face empty' }, 'Not made yet');
  const pick = (item, at) => {
    const on = seen ? item.key === seen.key : item.current;
    return h(
      'li',
      null,
      h(
        'button',
        { class: `cast-pick ${on ? 'on' : ''} ${item.current ? 'used' : ''}`, type: 'button', title: item.look, 'aria-pressed': String(on), 'aria-label': `${item.current ? `Face ${faces.length - at}, in use` : `See face ${faces.length - at}`}${item.pick ? `, ${brain()}’s pick` : ''}`, onclick: see_(item.current ? null : item.key) },
        h('img', { src: `/creative/face/${item.key}`, alt: '', loading: 'lazy' }),
        item.current ? h('span', { class: 'cast-dot', 'aria-hidden': 'true' }) : null,
        item.pick ? h('span', { class: 'cast-pickmark', 'aria-hidden': 'true' }, '★') : null
      )
    );
  };
  const use = async () => {
    if (await changePlan({ face: seen.key })) state.forms.cast_see = null;
  };
  const tries = canChat ? CAST.filter((item) => !item.not?.test(presenter.look)) : [];
  const head = seen ? 'A face made before. Using it costs nothing; its clips are filmed when you make the videos.' : still ? 'Every clip is filmed from this photo.' : count > 1 ? `${count} different people are made${creative.estimate?.cast_sexes ? ', men and women,' : ''} and ${brain()} keeps the one that looks most real.` : 'See the face before you pay for the videos.';
  const about = seen ? seen.look : presenter.look;
  return h(
    'section',
    { class: 'cast', 'aria-label': 'The presenter' },
    face,
    h(
      'div',
      { class: 'cast-text' },
      h('div', { class: 'cast-top' }, h('h2', { class: 'cast-title' }, 'The presenter'), quiet('How these photos are made', () => go('casting'))),
      h('p', { class: 'cast-head' }, head),
      kept && !seen ? h('p', { class: 'cast-why clamp3', title: kept }, kept) : null,
      seen?.pick ? h('p', { class: 'cast-why clamp3' }, `${brain()} would use this one${seen.why ? `: ${seen.why}` : '.'}`) : null,
      !seen && still && picked && !picked.current ? h('p', { class: 'cast-why' }, `${brain()} would use another one. `, quiet('See it', see_(picked.key))) : null,
      h('p', { class: 'fine clamp2', title: about }, about),
      h(
        'div',
        { class: 'actions cast-actions' },
        seen ? button('Use this face · free', use, { tone: 'primary sm', disabled: lockedNow, busy: state.busy.has('plan') }) : null,
        seen ? quiet('Back to the one in use', see_(null)) : null,
        seen ? null : still ? pay(count > 1 ? 'Other faces' : 'Another face', async () => (await changePlan({ retake: 'still' })) && see(), 'sm') : pay('See the presenter', see, 'primary sm'),
        seen ? null : quiet('Your own photo, and more', change)
      ),
      others ? h('div', { class: 'cast-made' }, h('p', { class: 'cast-label' }, 'Faces made so far', h('span', { class: 'fine' }, ' Choose one to see it larger.')), h('ul', { class: 'cast-faces' }, faces.map(pick))) : null,
      canChat && !seen
        ? h(
            'p',
            { class: 'fine cast-try' },
            tries.length ? 'Try someone else: ' : null,
            tries.map((item) => quiet(item.label, tryOne(item.say), { class: 'link-btn', disabled: chatBusy })),
            h('span', { class: 'cast-or' }, 'or '),
            quiet('no presenter at all', say(NO_PRESENTER), { class: 'link-btn', disabled: chatBusy })
          )
        : null
    )
  );
}

function bill(plan, creative, { busy, due, chosen }) {
  const estimate = creative.estimate;
  const fal = state.data.connections.fal;
  const paid = paidText(creative.production, creative.paid);
  const foot = paid ? h('p', { class: 'fine bill-paid' }, paid) : null;
  if (!due.length || !estimate) {
    // Only the versions that are on: an off one may still have pieces to pay.
    const hooks = plan.hooks.filter((hook) => !hook.off).map((hook) => hook.id);
    const links = due.length
      ? null
      : h('p', { class: 'fine pricebox-links' }, quiet('Open the folder', () => openFolder('videos')), nothingToPay(estimate) && !busy ? quiet('Cut them again · free', () => makeVideos(0.05, { hooks }), { disabled: state.busy.has('run:make-creatives') }) : null);
    return h('div', { class: 'guide-pay is-done', role: 'group', 'aria-label': 'The price' }, due.length ? h('p', { class: 'fine' }, 'This plan cannot be priced yet.') : null, links, foot);
  }
  const number = (id) => plan.hooks.findIndex((hook) => hook.id === id) + 1;
  const shared = estimate.shared ?? { usd: 0, lines: [] };
  const addsOf = (id) => estimate.adds?.[id] ?? { usd: 0, lines: [] };
  const lines = chosen.length ? [...shared.lines, ...chosen.flatMap((hook) => addsOf(hook.id).lines)] : [];
  // Free only when no line is paid: a take in the owner's voice made on this Mac is a line at $0.
  const free = !lines.some((line) => !line.local);
  // The server's own figures where it gives them (every version due, or one alone); in between, the same pieces added up.
  const total = !chosen.length
    ? 0
    : chosen.length === due.length
      ? estimate.usd
      : chosen.length === 1 && Number.isFinite(estimate.one_usd?.[chosen[0].id])
        ? estimate.one_usd[chosen[0].id]
        : Math.round((shared.usd + chosen.reduce((sum, hook) => sum + addsOf(hook.id).usd, 0)) * 100) / 100;
  const row = (line) => h('li', null, h('span', null, `${line.count > 1 ? `${line.count} ` : ''}${line.label.toLowerCase()}`), h('span', { class: 'bill-usd' }, line.local ? 'free' : price(line.usd)));
  const group = (title, items) => (items.length ? [h('p', { class: 'bill-group' }, title), h('ul', { class: 'bill-lines' }, items.map(row))] : null);
  const several = due.length > 1;
  const ids = chosen.map((hook) => hook.id);
  const what = plural(chosen.length, 'video');
  const making = state.busy.has('run:make-creatives');
  let pay;
  if (!chosen.length) pay = button('Tick a version first', () => {}, { tone: 'primary', disabled: true });
  else if (free) pay = button(`Approve · make ${what} · free`, () => makeVideos(0, { hooks: ids }), { tone: 'primary', disabled: busy, busy: making });
  else if (!fal.connected) pay = button(fal.expired ? 'Sign in to fal again' : 'Connect fal to make them', () => signIn('fal'), { tone: 'primary', busy: state.busy.has('oauth:fal') });
  else pay = button(`Approve · make ${what} · about ${price(total)}`, () => makeVideos(capFor(total), { hooks: ids }), { tone: 'primary', disabled: busy, busy: making, pays: true });
  const open = state.open.has('create-price');
  // Why one version costs what four do, where that is so (the pieces are the shots they share).
  const sameForAll = several && shared.lines.some((line) => !line.local) && !due.some((hook) => addsOf(hook.id).lines.some((line) => !line.local));
  const head = !chosen.length
    ? 'Tick the versions you want made.'
    : free
      ? [`Making ${chosen.length === 1 ? 'it' : `these ${chosen.length}`} costs `, h('strong', null, 'nothing'), lines.length ? '.' : ': every piece is made already.']
      : [`Making ${chosen.length === 1 ? (several ? 'this one' : 'it') : `these ${chosen.length}`} costs about `, h('strong', null, price(total)), '.'];
  return h(
    'div',
    { class: 'guide-pay', role: 'group', 'aria-label': 'The price' },
    h(
      'div',
      { class: 'pricebox-main' },
      h(
        'div',
        { class: 'pricebox-say' },
        h('p', { class: 'pricebox-head' }, head),
        busy && chosen.length
          ? h('p', { class: 'fine' }, BUSY)
          : chosen.length && !free
            ? h('p', { class: 'fine' }, sameForAll ? 'One version costs the same: the paid pieces are in all of them. ' : null, whoPays(`Paid on your fal account when you press the button, never more than ${usd(capFor(total))}. `), lines.length ? quiet(open ? 'Hide what is in the price' : 'What is in the price', flip('create-price'), { 'aria-expanded': String(open) }) : null)
            : null
      ),
      pay
    ),
    open && chosen.length
      ? h('div', { class: 'pricebox-lines' }, group(several ? 'Paid once, for every version' : 'What it pays for', shared.lines), chosen.map((hook) => group(several ? `Only for version ${number(hook.id)}` : 'What it pays for', addsOf(hook.id).lines)), h('p', { class: 'bill-total' }, h('span', null, free ? 'Total' : 'Total, about'), h('strong', null, free ? '$0.00' : price(total))))
      : null,
    open ? foot : null
  );
}

/**
 * What the page shows only when asked for, one at a time (`state.forms.create_panel`): a version in full, what the
 * brain chose, what the checks found, the whole second opinion, the recordings, another start, the earlier videos.
 */
export const panelIs = (id) => state.forms.create_panel === id;
export const showPanel = (id) => () => {
  state.forms.create_panel = panelIs(id) ? null : id;
  render();
  if (state.forms.create_panel) requestAnimationFrame(() => document.getElementById('create-panel')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
};
export function panel(id, title, body, { heading = true } = {}) {
  if (!panelIs(id)) return null;
  return h('section', { class: 'cpanel', id: 'create-panel', 'aria-label': title }, h('div', { class: 'cpanel-head' }, heading ? h('h2', null, title) : h('span'), quiet('Close', showPanel(id))), body());
}

/**
 * One version as a card of the previews: its free draft (or its made video) to play, its name, the line it opens on,
 * and its tick: made with the others when the button is pressed. A made one has its download in the tick's place.
 */
function versionCard(plan, hook, index, creative, { busy, ticked, several }) {
  const name = `Version ${index + 1}`;
  const shown = shownOf(hook, creative);
  const made = shown.kind === 'video';
  const job = state.data.panel?.job;
  const cutting = job?.kind === 'drafts' && job.hooks.includes(hook.id);
  const adds = creative.estimate?.adds?.[hook.id];
  const extra = adds?.lines?.some((line) => !line.local);
  // The brain's own pick: the one the second opinion bets on once videos are judged, else the first it wrote.
  const best = state.data.judge?.best ?? plan.hooks.find((item) => !item.off)?.id;
  const tick = () => {
    const skip = new Set(state.forms.make_skip ?? []);
    if (!skip.delete(hook.id)) skip.add(hook.id);
    state.forms.make_skip = [...skip];
    render();
  };
  const on = panelIs('detail') && state.forms.review_hook === hook.id;
  const detail = () => {
    state.forms.create_panel = on ? null : 'detail';
    state.forms.review_hook = hook.id;
    render();
    if (!on) requestAnimationFrame(() => document.getElementById('create-panel')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  };
  const foot = made
    ? h('a', { class: 'link-btn', href: `/creative/${hook.id}.mp4?download=1`, download: `ad-${hook.id}.mp4` }, 'Download')
    : hook.off
      ? quiet('Put it back in the test', () => changePlan({ hook: { id: hook.id, off: false } }), { disabled: busy || state.busy.has('plan') })
      : several
        ? h('label', { class: 'vcard-tick' }, h('input', { type: 'checkbox', checked: ticked, disabled: busy, onchange: tick }), h('span', null, 'Make it', extra ? ` · + ${price(adds.usd)}` : ''))
        : null;
  return h(
    'li',
    { class: `vcard ${hook.off ? 'is-off' : ''} ${made ? 'is-made' : ''} ${on ? 'on' : ''}` },
    versionMedia(name, shown, cutting),
    h(
      'div',
      { class: 'vcard-text' },
      h('p', { class: 'vcard-name' }, h('strong', null, name), !hook.off && hook.id === best && plan.hooks.length > 1 ? h('span', { class: 'tag pick' }, `${brain()}’s pick`) : null, made ? h('span', { class: 'tag ok' }, 'Made') : hook.off ? h('span', { class: 'tag' }, 'Left out') : null),
      h('p', { class: 'vcard-say clamp3', title: hook.say }, `“${hook.say}”`),
      h('p', { class: 'vcard-foot' }, foot, quiet(on ? 'Hide details' : 'Details', detail, { 'aria-expanded': String(on) }))
    )
  );
}

/**
 * A version's own takes, done again or put back: the voice of its opening and, with a person on camera, its clip.
 * New takes are offered on a made version; the way back stays while a retake is set, made or not, so one asked by
 * mistake is undone without paying for it. Nothing is paid here: the version then shows "Make this one" with its price.
 */
function retakes(plan, hook, made) {
  const takes = plan.takes ?? {};
  const onCamera = Boolean(plan.presenter) && !hook.over && ['face', 'result', 'split'].includes(styleOf(plan, hook));
  const off = state.busy.has('plan');
  const links = [
    made ? quiet('New voice take', () => changePlan({ retake: `voice:${hook.id}` }, 'A new voice take is due.'), { disabled: off }) : null,
    made && onCamera ? quiet('Film it again', () => changePlan({ retake: `clip:${hook.id}` }, 'A new clip is due.'), { disabled: off }) : null,
    takes[`voice:${hook.id}`] ? quiet('Back to the earlier voice', () => changePlan({ undo: `voice:${hook.id}` }), { disabled: off }) : null,
    takes[`clip:${hook.id}`] ? quiet('Back to the earlier clip', () => changePlan({ undo: `clip:${hook.id}` }), { disabled: off }) : null,
  ].filter(Boolean);
  return links.length ? h('div', { class: 'ver-react ver-retake' }, links) : null;
}

/** The most a look at a version can cost, as the server works it out for its video (watch.mjs watchBound). */
const watchMost = (hook) => state.data.watch?.most?.[hook] ?? state.data.watch?.usd ?? WATCH_USD;

/** The question before a version is sent to the watcher: what it does, where the video goes, and its price. */
function watchQuestion(plan) {
  const hook = state.forms.watch_ask;
  if (!hook || !currentVideos().some((video) => video.hook === hook)) return null;
  // What is approved is the most a look at this video can cost: the server refuses less (watch.mjs watchBound).
  const amount = watchMost(hook);
  return ask({
    title: `Have ${versionName(plan, hook).toLowerCase()} watched and heard?`,
    line: `The finished video is sent to a model of Google through fal. It says what it heard first and last, and what looks wrong and when. Up to ${usd(amount)} from your fal account.`,
    yes: `Watch it · up to ${usd(amount)}`,
    busy: state.busy.has(`watch:${hook}`),
    onYes: async () => {
      await watchVideo(hook, amount);
      state.forms.watch_ask = null;
      render();
    },
    onNo: () => {
      state.forms.watch_ask = null;
      render();
    },
  });
}

// ------------------------------------------------------------ the chat

/** A change the agent was asked for and has not begun, as the message it is. The words that start it are in the box at the top (askedBox). */
const waiting = (request) =>
  h(
    'li',
    { class: 'chat-msg owner is-waiting' },
    h('p', null, String(request.words ?? '').trim() && !asksOf([request.words])[0].hook ? request.words : 'Make the changes you suggest.'),
    h('p', { class: 'fine' }, `Waits for ${agentName()}. `, quiet('Take it back', () => takeBack(request), { disabled: state.busy.has(`request:${request.id}`) }))
  );

/** The chat beside the videos: what the owner said, what Claude answered and what that change costs when made. */
function chatPanel(plan, { busy, canChat }) {
  const chat = state.data.chat ?? { messages: [] };
  const filmed = isFilms(plan);
  const answering = state.data.active_run?.task === 'revise-creatives';
  // On the web, what was written and the agent has not taken yet: the last word of the chat until it does.
  const waits = requested()?.task === 'revise-creatives' ? requested() : null;
  const said = (message) => (message.reaction === 'like' ? 'I like it.' : message.reaction === 'not' ? 'Not this one.' : message.opinion ? 'Make the changes you suggest.' : message.text);
  const messages = chat.messages.slice(-40).map((message) =>
    h(
      'li',
      { class: `chat-msg ${message.from}` },
      message.hook ? h('span', { class: 'chat-about' }, versionName(plan, message.hook)) : null,
      h('p', null, message.from === 'claude' ? plainNames(plan, message.text) : said(message)),
      message.from === 'claude' && message.due_usd > 0 ? h('p', { class: 'chat-due' }, `This change adds about ${usd(message.due_usd)} to what making it costs${message.due_why ? `: ${message.due_why}` : ''}.`) : null,
      // A filmed scene is only changed when they ask for that: said, or the reply would tell of a change nobody sees.
      message.from === 'claude' && message.stayed?.length ? h('p', { class: 'fine' }, `${message.stayed.map((id) => `“${versionName(plan, id)}”`).join(' and ')} ${message.stayed.length === 1 ? 'is filmed, so its scene' : 'are filmed, so their scenes'} stayed as ${message.stayed.length === 1 ? 'it was' : 'they were'}. To film ${message.stayed.length === 1 ? 'it' : 'them'} again, say so here.`) : null,
      // Why no answer came, when the server knows (notes I10 9).
      message.answered === false ? h('p', { class: 'fine bad-text' }, `No answer came.${message.why ? ` ${message.why}` : ''}${/send it again/i.test(message.why ?? '') ? '' : ' Send it again.'}`) : null
    )
  );
  const send = async () => {
    const text = String(state.forms.chat ?? '').trim();
    if (!text) return;
    if (await sendChat({ message: text })) state.forms.chat = '';
    render();
  };
  const box = h('textarea', {
    class: 'chat-input',
    'data-key': 'chat',
    rows: 3,
    maxlength: 2000,
    'aria-label': 'Change something or ask',
    placeholder: filmed ? 'Make it funnier… or: why did you choose this place?' : 'Make it shorter… or: why did you choose this voice?',
    disabled: !canChat || busy,
    value: state.forms.chat ?? '',
    oninput: (event) => {
      state.forms.chat = event.target.value;
    },
    onkeydown: (event) => {
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        send();
      }
    },
  });
  return h(
    'aside',
    { class: 'chat', id: 'create-chat', 'aria-label': `Chat with ${writer()}` },
    h('h2', { class: 'chat-title' }, `Tell ${writer()} what to change`),
    messages.length > 2 ? h('p', { class: 'fine chat-earlier' }, quiet(state.open.has('create-chat-all') ? 'Hide the earlier messages' : `Earlier messages (${messages.length - 2})`, flip('create-chat-all'), { 'aria-expanded': String(state.open.has('create-chat-all')) })) : null,
    messages.length || waits ? h('ol', { class: 'chat-log' }, state.open.has('create-chat-all') ? messages : messages.slice(waits ? -1 : -2), waits ? waiting(waits) : null) : h('p', { class: 'fine chat-empty' }, filmed ? 'Say it as you would to a person: “Shorter”, “Put them in a café”, “Which one would you film first?”' : 'Say it as you would to a person: “Shorter”, “Open version 3 on the result”, “What would you launch first?”'),
    answering ? h('p', { class: 'chat-wait' }, h('span', { class: 'spin' }), `${writer()} is changing the plan. About ${plural(aboutMinutes('revise-creatives'), 'minute')}.`) : null,
    // One change at a time waits for the agent: another one would take its place, and its words would be lost.
    waits
      ? null
      : canChat
      ? [
          box,
          h('div', { class: 'actions chat-actions' }, button('Send', send, { tone: 'primary sm', disabled: busy, busy: state.busy.has('run:revise-creatives') }), h('span', { class: 'fine' }, busy && !answering ? BUSY : filmed ? 'Free. The sketches are drawn again after each change.' : 'Free. The drafts are cut again after each change.')),
        ]
      : h('p', { class: 'fine' }, 'Claude Code is not set up on this computer, so the chat is off. The drafts and the videos still work.')
  );
}

// ------------------------------------------------------------ the folds

/**
 * The presenter: the photograph everything is filmed from, or the owner's clip. It can be looked at before a single
 * clip is paid for, made again with another face, described in other words, or replaced by a photo of the owner's.
 */
function presenterBody(creative, fixed) {
  const { plan, pieces, estimate, presenter_models: models = [], presenter_model: modelId = null } = creative;
  const still = pieces?.still ?? null;
  const clip = plan.presenter.clip ? (pieces?.clip ?? {}) : null;
  const own = Boolean(plan.presenter.photo);
  const source = clip ? 'clip' : own ? 'photo' : 'generated';
  const takes = plan.takes ?? {};
  const fal = state.data.connections.fal.connected;
  const one = estimate?.image_usd ?? 0.07;
  const src = clip ? `/creative/piece/clip-still?v=${clip.stamp ?? 0}` : still ? `/creative/piece/still?v=${still.stamp}` : null;
  const look = clip ? () => openPlayer('/creative/piece/clip', 'Your clip') : () => openOver(h('img', { class: 'player-pic', src, alt: 'The presenter' }), 'The presenter');
  const face = src ? h('button', { class: 'create-face', type: 'button', 'aria-label': clip ? 'Play your clip' : 'See the presenter larger', onclick: look }, h('img', { src, alt: '' })) : h('div', { class: 'create-face empty' }, 'Not made yet');
  const lockedNow = fixed || state.busy.has('plan') || state.busy.has('plan:photo');
  const pickPhoto = () => chooseFiles({ accept: PHOTO, multiple: false, then: ([file]) => usePhoto(file) });
  const pickClip = () => chooseFiles({ accept: CLIP, multiple: false, then: ([file]) => useClip(file) });
  // Recording a clip takes a moment of the owner's: choosing it first says how, and only then asks for the file.
  const asking = !fixed && source !== 'clip' && state.forms.presenter_how === 'clip';
  const choice = (id, title, line, run) =>
    h('button', { class: `create-choice ${asking ? (id === 'clip' ? 'on' : '') : source === id ? 'on' : ''}`, type: 'button', 'aria-pressed': String(source === id), disabled: lockedNow, onclick: run }, h('strong', null, title), h('span', null, line));
  const choices = h(
    'div',
    { class: 'create-choices', role: 'group', 'aria-label': 'Who presents it' },
    choice('generated', 'A generated presenter', 'A face made for your audience. The quickest.', () => {
      state.forms.presenter_how = null;
      if (source === 'generated') return render();
      return plan.presenter.look ? changePlan({ presenter: { generated: true } }) : ((state.forms.describe = true), render());
    }),
    choice('photo', 'Your photo', 'Your face, brought to life from one picture.', () => {
      state.forms.presenter_how = null;
      pickPhoto();
    }),
    choice('clip', 'A clip of you', 'The most believable: you, in your room, saying every line.', () => {
      state.forms.presenter_how = asking ? null : 'clip';
      render();
    })
  );
  const how = asking
    ? h(
        'div',
        { class: 'create-how' },
        h('p', null, 'Record yourself once. Every line of the ad is then filmed by moving the lips of that clip, so the face, the room and the gestures are really yours.'),
        h('ul', { class: 'points' }, CLIP_HOW.map((line) => h('li', null, line))),
        h('div', { class: 'actions create-fold-actions' }, button(state.busy.has('plan:photo') ? 'Reading your clip' : 'Add my clip', pickClip, { tone: 'primary sm', busy: state.busy.has('plan:photo') }), quiet('Not now', () => ((state.forms.presenter_how = null), render()))),
        h('p', { class: 'fine' }, 'Only your own face and voice, or someone who gave you written permission. It stays on this computer until you make the videos; then pieces of it go to fal.')
      )
    : null;
  // How they are filmed: only the models that start from what the presenter is made of, as the table lists them.
  const from = source === 'clip' ? 'clip' : 'photo';
  const usable = models.filter((model) => model.from === from);
  const model = usable.find((item) => item.id === modelId) ?? usable[0] ?? null;
  // Prices per second run to a tenth of a cent: two decimals would call Kling one cent and Pro eight.
  const rate = (item) => `$${Number(item.usd_per_second.toFixed(3))} a second${item.block_seconds ? `, in blocks of ${item.block_seconds}` : ''}`;
  const filmed = model
    ? h(
        'div',
        { class: 'create-model' },
        h(
          'label',
          { class: 'create-sound-row' },
          h('span', { class: 'field-label' }, from === 'clip' ? 'How your lips are moved' : 'How they are filmed'),
          h('select', { 'data-key': 'presenter_model', 'aria-label': from === 'clip' ? 'How your lips are moved' : 'How the presenter is filmed', disabled: lockedNow, onchange: (event) => changePlan({ presenter: { model: event.target.value } }) }, usable.map((item, index) => h('option', { value: item.id, selected: item.id === model.id }, `${item.name} · ${rate(item)}${index === 0 ? ' · usual' : ''}`)))
        ),
        h('p', { class: 'fine' }, model.about)
      )
    : null;
  const tick = (key, label, note) =>
    h(
      'label',
      { class: 'create-tick create-option' },
      // The window is ticked only when the owner chose it here (plan.chosen, review of I11): one the planner wrote is not drawn.
      h('input', { type: 'checkbox', checked: key === 'corner' ? Boolean(plan.presenter.corner && plan.chosen?.corner) : Boolean(plan.presenter[key]), disabled: lockedNow, onchange: (event) => changePlan({ presenter: { [key]: event.target.checked } }) }),
      h('span', null, h('strong', null, label), h('span', { class: 'fine' }, note))
    );
  const seen = h(
    'div',
    { class: 'create-seen' },
    tick('corner', 'Stay on screen after the opening', `In a round window beside your recording, so the ad never turns into a voice over a screen. ${estimate?.corner_usd ? `Each line said over a recording gets a clip: about ${usd(estimate.corner_usd)} for this ad, once for all versions.` : 'Its clips are made already.'}`),
    tick('close', 'Say the closing line to the camera', 'The offer comes from a person, with the address on screen, instead of a still card.')
  );
  // The casting (castRow): several photographs are made and one is kept, so the price is all of them.
  const count = estimate?.cast_count ?? 1;
  const all = estimate?.cast_usd ?? Math.round(one * count * 100) / 100;
  const pay = (label, run) => (fal ? button(`${label} · ${count > 1 ? `${count} photos · ` : ''}${price(all)}`, run, { tone: 'sm', busy: state.busy.has('run:make-creatives') || state.busy.has('plan'), pays: true }) : button('Connect fal', () => signIn('fal'), { tone: 'sm' }));
  const see = () => makeVideos(capFor(all), { piece: 'still' });
  if (state.forms.describe && !fixed) {
    if (state.forms.e_look === undefined) state.forms.e_look = plan.presenter.look ?? '';
    const close = () => {
      state.forms.describe = false;
      state.forms.e_look = undefined;
      render();
    };
    return h(
      'div',
      { class: 'create-presenter' },
      face,
      h(
        'div',
        { class: 'create-edit inline', id: 'create-edit' },
        field('Who presents it', 'e_look', { multiline: true, maxlength: 1800, rows: 4, hint: 'age, hair, clothes, room, light' }),
        h('div', { class: 'actions create-edit-actions' }, button('Save', async () => (await changePlan({ presenter: { look: state.forms.e_look } })) && close(), { tone: 'primary sm', busy: state.busy.has('plan') }), quiet('Cancel', close)),
        h('p', { class: 'fine' }, 'No real or famous people.')
      )
    );
  }
  const actions = fixed
    ? null
    : clip
      ? [quiet('Another clip', pickClip)]
      : own
        ? [quiet('Another photo', pickPhoto)]
        : [
            still ? pay(count > 1 ? 'Other faces' : 'Another face', async () => (await changePlan({ retake: 'still' })) && see()) : pay('See the presenter', see),
            quiet('Describe them', () => ((state.forms.describe = true), render())),
          ];
  const said = clip ? 'Your clip. Every line is filmed by moving its lips.' : own ? 'Your photo.' : plan.presenter.look;
  const fine = clip
    ? plan.voice.own
      ? 'The lines are said in your voice, copied from this clip.'
      : clip.voice
        ? 'Your voice can say the lines too: choose it below.'
        : 'This clip has no voice that can be heard, so the lines are said by the voice you choose.'
    : own
      ? 'Only yourself, or someone who gave you written permission.'
      : 'Every clip is filmed from this photo.';
  return [
    choices,
    how,
    h(
      'div',
      { class: 'create-presenter' },
      face,
      h('div', { class: 'create-presenter-text' }, h('p', { class: source === 'generated' ? 'clamp3' : '', title: source === 'generated' ? plan.presenter.look : null }, said), actions ? h('div', { class: 'actions create-fold-actions' }, actions) : null, h('p', { class: 'fine' }, fine))
    ),
    filmed,
    seen,
  ];
}

/**
 * The owner's voice made on this Mac: the sample it is copied from (their clip, a recording of theirs where they talk,
 * or a voice recording added here) and what to do when it is not installed. Null when this Mac cannot run it.
 */
function localVoiceBody(creative, { fixed, local, speaks }) {
  const { plan, pieces } = creative;
  const mac = creative.local_voice ?? { status: 'unsupported' };
  const picking = Boolean(state.forms.voice_pick);
  const listening = state.busy.has('plan:voice-sample');
  if (picking && mac.status === 'ready') {
    const talking = creative.footage.filter((file) => file.kind === 'video' && file.sound);
    const pick = (label, source) => button(label, () => useVoiceSample(source), { tone: 'sm', disabled: fixed || listening });
    return h(
      'div',
      { class: 'create-how create-sound-wide' },
      h('p', null, listening ? 'Listening to your sample. A few seconds.' : pieces?.clip?.voice || talking.length ? 'Your voice is copied, for free, from 5 to 9 seconds of you talking. Pick where from:' : 'Your voice is copied, for free, from 5 to 9 seconds of you talking. Add a recording of it: a voice memo is fine.'),
      listening
        ? null
        : h(
            'div',
            { class: 'actions create-fold-actions' },
            pieces?.clip?.voice ? pick('Your clip', { from: 'clip' }) : null,
            talking.map((file) => pick(file.name, { from: 'footage', name: file.name })),
            button(pieces?.clip?.voice || talking.length ? 'Another recording' : 'Add a recording', () => chooseFiles({ accept: 'audio/*,video/*,.m4a,.mp3,.wav,.mov', multiple: false, then: (files) => uploadVoiceSample(files[0]) }), { tone: 'sm', disabled: fixed }),
            quiet('Cancel', () => ((state.forms.voice_pick = false), render()))
          ),
      h('p', { class: 'fine' }, 'Talk calmly and pause between sentences. Only your own voice, or someone who gave you written permission. It never leaves this computer.')
    );
  }
  if (local) {
    const sample = pieces?.local;
    // "Your clip", "Your recording" or a file's name, in the middle of a sentence; and the start of what was heard.
    const where = sample?.source ? sample.source.replace(/^Your /, 'your ') : 'your sample';
    const heard = sample?.text ? (sample.text.length > 70 ? `${sample.text.slice(0, 70).replace(/\s+\S*$/, '')}…` : sample.text) : null;
    return h(
      'div',
      { class: 'create-sound-play create-sound-wide' },
      mac.problem ? h('p', { class: 'fine warn-text' }, mac.problem) : h('p', { class: 'fine' }, `Copied from ${where}${heard ? ` (“${heard}”)` : ''}. Every line is said in it on this Mac, for free.`),
      mac.status !== 'ready' ? h('p', { class: 'fine warn-text' }, mac.status === 'installing' ? 'Your voice is still being installed on this Mac.' : 'Your voice is not installed on this Mac. Install it under Connections, or choose another voice.') : null,
      h('div', { class: 'actions create-fold-actions' }, sample?.on_disk ? quiet('Hear the sample', () => say('/creative/piece/voice-sample')) : null, quiet('Another sample', () => ((state.forms.voice_pick = true), render()), { disabled: fixed || mac.status !== 'ready' }))
    );
  }
  if (!speaks) return null;
  if (mac.status === 'missing') return h('p', { class: 'fine create-sound-wide' }, 'Your own voice, made on this Mac for free: ', h('button', { class: 'link-btn', type: 'button', onclick: () => go('connections') }, 'install it under Connections'), '.');
  if (mac.status === 'installing') return h('p', { class: 'fine create-sound-wide' }, `Installing your voice on this Mac: ${String(mac.step ?? '').toLowerCase()}.`);
  return null;
}

/** The voice, the music bed and its model with the price, and the sound effects. */
function soundBody(creative, fixed) {
  const { plan, pieces, voices, music_styles: styles, music_models: models = [], music_model: modelId } = creative;
  const fal = state.data.connections.fal.connected;
  const off = fixed || state.busy.has('plan');
  // The owner's voice made on this Mac (free): offered once it is installed and the ad is in a language it speaks.
  const mac = creative.local_voice ?? { status: 'unsupported' };
  const local = plan.voice.engine === 'local';
  const speaks = (mac.languages ?? []).includes(plan.language);
  const offerLocal = local || (mac.status === 'ready' && speaks);
  const voice = h(
    'select',
    {
      'data-key': 'voice',
      'aria-label': 'Voice',
      disabled: off,
      onchange: (event) => {
        const value = event.target.value;
        // Their voice on this Mac is copied from a sample of their speech: it is picked first, below.
        if (value === 'local') return ((state.forms.voice_pick = true), render());
        state.forms.voice_pick = false;
        return changePlan(value === 'own' ? { own_voice: true } : { voice: value, ...(plan.voice.own ? { own_voice: false } : {}), ...(local ? { local_voice: false } : {}) });
      },
    },
    offerLocal ? h('option', { value: 'local', selected: local || Boolean(state.forms.voice_pick) }, 'Your voice · this Mac') : null,
    // The owner's own voice, copied from their clip: each line is said in the voice below it, then turned into theirs.
    pieces?.clip?.voice ? h('option', { value: 'own', selected: Boolean(plan.voice.own) && !state.forms.voice_pick }, 'Your voice · from your clip, on fal') : null,
    voices.map((item) => h('option', { value: item.name, selected: !plan.voice.own && !local && !state.forms.voice_pick && item.name === plan.voice.name }, item.about ? `${item.name} · ${item.about}` : item.name))
  );
  // The opening in this voice: played when it exists, made for under a cent when it does not (for nothing on this Mac).
  const hear = pieces?.voice
    ? button('Hear it', () => say(`/creative/piece/voice-${pieces.voice}`), { tone: 'sm' })
    : local
      ? button('Hear it · free', async () => say((await voiceSample()) ?? ''), { tone: 'sm', busy: state.busy.has('plan:sample'), disabled: fixed || mac.status !== 'ready' })
      : fal
        ? button(`Hear it · ${usd(0.01)}`, async () => say((await voiceSample()) ?? ''), { tone: 'sm', busy: state.busy.has('plan:sample'), disabled: fixed, pays: true })
        : null;
  const now = plan.music ? (styles.find((style) => style.prompt === plan.music.prompt)?.id ?? 'other') : 'none';
  const music = h(
    'select',
    {
      'data-key': 'music',
      'aria-label': 'Music',
      disabled: off,
      onchange: (event) => {
        const style = styles.find((item) => item.id === event.target.value);
        changePlan(style ? { music: { prompt: style.prompt } } : { music: { on: false } });
      },
    },
    now === 'other' ? h('option', { value: 'other', selected: true }, 'As planned') : null,
    styles.map((style) => h('option', { value: style.id, selected: style.id === now }, style.name)),
    h('option', { value: 'none', selected: now === 'none' }, 'No music')
  );
  const model = models.find((item) => item.id === modelId) ?? null;
  const made = plan.music && pieces?.music;
  const maker = plan.music
    ? models.length > 1
      ? h(
          'label',
          { class: 'create-sound-row' },
          h('span', { class: 'field-label' }, 'Made with'),
          h('select', { 'data-key': 'music_model', 'aria-label': 'What makes the music', disabled: off, onchange: (event) => changePlan({ music: { model: event.target.value } }) }, models.map((item) => h('option', { value: item.id, selected: item.id === modelId }, `${item.name} · ${usd(item.usd)}`)))
        )
      : model
        ? h('p', { class: 'fine' }, `Made with ${model.name}, ${usd(model.usd)} for the track.`)
        : null
    : null;
  const effects = plan.sound?.effects !== false;
  return h(
    'div',
    { class: 'create-sound' },
    h('label', { class: 'create-sound-row' }, h('span', { class: 'field-label' }, 'Voice'), voice),
    h('div', { class: 'create-sound-play' }, hear, plan.voice.own ? h('span', { class: 'fine' }, 'Listen before you pay: a copied voice does not always sound like you.') : null),
    localVoiceBody(creative, { fixed: off, local, speaks }),
    h('label', { class: 'create-sound-row' }, h('span', { class: 'field-label' }, 'Music'), music),
    h('div', { class: 'create-sound-play' }, made ? h('audio', { controls: true, preload: 'none', src: `/creative/piece/music?v=${pieces.music.stamp}` }) : plan.music ? h('span', { class: 'fine' }, 'Made with the videos.') : null),
    maker ? [maker, h('div', { class: 'create-sound-play' }, model && models.length > 1 ? h('span', { class: 'fine' }, model.about) : null)] : null,
    h(
      'label',
      { class: 'create-tick create-option create-sound-wide' },
      h('input', { type: 'checkbox', checked: effects, disabled: off, onchange: (event) => changePlan({ sound: { effects: event.target.checked } }) }),
      h('span', null, h('strong', null, 'Sound effects'), h('span', { class: 'fine' }, 'A soft whoosh, tick or pop where the picture moves. Free.'))
    )
  );
}

/** One score of the second opinion: its name and its mark, dimmed when it is not a worry. */
const mark = (name, value) => h('span', { class: `judge-mark ${value <= 4 ? 'low' : ''}` }, `${name} `, h('strong', null, String(value)));

/**
 * The second opinion: the finished videos, looked at as a stranger would. Free, and worth asking for before money is
 * spent showing them. What it says goes to Claude in the chat whole.
 */
export function judgeBody({ busy, canChat }) {
  const { judge, runs, active_run: active, creative } = state.data;
  const running = active?.task === 'judge-creatives';
  const last = runs.find((run) => run.task === 'judge-creatives');
  const askIt = (label) => button(label, () => startTask('judge-creatives'), { tone: 'sm', busy: state.busy.has('run:judge-creatives'), disabled: busy });
  const filmed = isFilms(creative.plan);
  const about = filmed ? 'It sees the videos frame by frame and reads what is said. Listen to the voices yourself.' : 'It sees the videos frame by frame and reads what is said. It cannot hear the voice: “Have it watched and heard” does.';
  if (running) return h('p', { class: 'fine' }, 'Looking at the videos. You can leave this page.');
  if (!judge.versions.length) {
    return [
      h('p', null, 'Before you spend on showing them, have the videos looked at by someone who knows nothing about your business: would they stop, understand it, believe it and click?'),
      h('div', { class: 'actions create-fold-actions' }, askIt('Get a second opinion · free'), h('span', { class: 'fine' }, `About ${plural(aboutMinutes('judge-creatives'), 'minute')}.`)),
      last && ['failed', 'cancelled'].includes(last.status) ? h('p', { class: 'fine bad-text' }, 'The last one did not finish. Nothing was changed.') : h('p', { class: 'fine' }, about),
    ];
  }
  const plain = (text) => plainNames(creative.plan, text);
  const tell = (asks) => () => sendChat({ message: asks.join(' '), opinion: true });
  // Of filmed scenes: what is wrong first, then what is free to polish, sent in one click; what needs filming again is
  // asked one at a time, because each is paid.
  const wishes = filmed ? [['To put right before it is shown', asksOf(judge.must_fix)], ['What would make it better', asksOf(judge.for_the_planner)]].filter(([, asks]) => asks.length) : [];
  const several = judge.versions.length > 1;
  const free = wishes.flatMap(([, asks]) => asks).filter((wish) => !wish.paid);
  const paid = wishes.flatMap(([, asks]) => asks).filter((wish) => wish.paid && creative.plan.hooks.some((hook) => hook.id === wish.hook));
  const send = (label, asks) => button(label, tell(asks), { tone: 'sm', disabled: busy, busy: state.busy.has('run:revise-creatives') });
  return [
    judge.versions.map((version) =>
      h(
        'div',
        { class: 'judge-version' },
        h('p', { class: 'judge-head' }, h('strong', null, versionName(creative.plan, version.hook)), ` · ${version.scores.overall} of 10 · `, version.keeps_watching ? 'would keep watching' : 'would scroll past', judge.best === version.hook && judge.versions.length > 1 ? h('span', { class: 'judge-best' }, 'The one to bet on') : null),
        h('p', { class: 'judge-marks' }, judge.scores.filter((score) => score.key !== 'overall' && Number.isFinite(version.scores[score.key])).map((score) => mark(score.name, version.scores[score.key]))),
        version.understands ? h('p', { class: 'fine' }, 'A stranger understands: ', version.understands) : null,
        version.problems.length ? h('ul', { class: 'points' }, version.problems.map((problem) => h('li', null, plain(problem)))) : null,
        version.fix ? h('p', null, h('strong', null, 'What would help most: '), plain(version.fix)) : null,
        version.gives_it_away ? h('p', { class: 'fine' }, filmed ? 'What looks generated: ' : 'On the presenter: ', version.gives_it_away) : null
      )
    ),
    judge.ran ? ranBeside(judge) : null,
    judge.waiting ? h('p', { class: 'fine' }, `${plural(judge.waiting, 'video')} made since ${judge.waiting === 1 ? 'has' : 'have'} not been looked at.`) : null,
    wishes.map(([title, asks]) => [h('p', { class: 'judge-wishes' }, h('strong', null, title)), h('ul', { class: 'points' }, asks.map((wish) => h('li', null, wishText(creative.plan, wish, several), h('span', { class: 'fine' }, wish.paid ? ' Needs filming again.' : ' Free.'))))]),
    h(
      'div',
      { class: 'actions create-fold-actions' },
      filmed && canChat && free.length ? send(`Make the free changes`, free.map((wish) => wish.raw)) : null,
      filmed && canChat ? paid.slice(0, 2).map((wish) => send(several ? `Rewrite ${called(creative.plan, wish.hook)}` : 'Rewrite the scene', [wish.raw])) : null,
      judge.for_the_planner.length && canChat && !filmed ? button('Ask Claude to change it', tell(judge.for_the_planner), { tone: 'sm', disabled: busy, busy: state.busy.has('run:revise-creatives') }) : null,
      askIt(judge.waiting ? 'Look at them again' : 'Ask again')
    ),
    judge.for_the_planner.length && canChat && !filmed ? h('ul', { class: 'points fine' }, judge.for_the_planner.map((wish) => h('li', null, plain(wish)))) : null,
    h('p', { class: 'fine' }, `${about} Only the numbers from TikTok say which ${filmed ? 'one' : 'version'} wins.`),
  ];
}

const SHOWN = { presenter: 'Presenter on camera', image: 'Generated photograph', card: 'Closing card', proof: 'Proof on a card' };

function shotPicture(visual) {
  if (!visual) return 'Nothing on screen';
  if (visual.kind !== 'footage') return SHOWN[visual.kind] ?? visual.kind;
  const range = visual.to > visual.from ? `, ${clock(visual.from)} to ${clock(visual.to)}` : '';
  return `${visual.file}${range}`;
}

/** The words of one opening as they are said and shown, to read: never to type (notes I4b 12). */
function openingWords(hook) {
  const lines = [h('p', { class: 'shot-say' }, `“${hook.say}”`)];
  if (hook.ask) lines.push(h('p', { class: 'shot-show' }, `Typed: “${hook.ask}”`));
  if (hook.answer) lines.push(h('p', { class: 'shot-show' }, `Answer: “${hook.answer}”`));
  if (hook.before?.length) lines.push(h('p', { class: 'shot-show' }, `The old way: ${hook.before.join(' / ')}`));
  if (hook.show) lines.push(h('p', { class: 'shot-show' }, `On screen: “${hook.show}”`));
  if (hook.kicker) lines.push(h('p', { class: 'shot-show' }, `Small line: “${hook.kicker}”`));
  return lines;
}

/** The shots every version shares, after its opening. */
function sharedShots(plan) {
  return plan.beats.map((beat, index) =>
    h(
      'div',
      { class: 'create-shot' },
      h('span', { class: 'shot-n' }, `Shot ${index + 1}`),
      h(
        'div',
        null,
        h('p', { class: 'shot-say' }, beat.say ? `“${beat.say}”` : (beat.visual?.title ?? 'No words')),
        h('p', { class: 'shot-show' }, shotPicture(beat.visual), beat.show ? ['  ·  “', beat.show, '”'] : null, beat.visual?.kind === 'card' ? ['  ·  ', [beat.visual.title, beat.visual.line, beat.visual.url].filter(Boolean).join(' / ')] : null, beat.visual?.kind === 'proof' ? ['  ·  “', beat.visual.quote, '”', beat.visual.by ? `, ${beat.visual.by}` : ''] : null)
      )
    )
  );
}

/**
 * A version in full, right: the whole script of the version on screen, to read. First its opening, the only part that is its
 * own; then the shots every version shares; then the facts of the ad.
 */
function reviewScript(plan, hook, index, followed) {
  const model = followed?.model;
  const fact = (term, ...value) => [h('dt', null, term), h('dd', null, ...value)];
  const said = model?.source === 'plan' ? [model.keep ? ['Kept', model.keep] : null, model.change ? ['Changed', model.change] : null].filter(Boolean) : [];
  const several = plan.hooks.length > 1;
  return h(
    'div',
    { class: 'review-script' },
    h('div', { class: 'review-title' }, h('h3', null, `Version ${index + 1}`), h('span', { class: 'ver-opens' }, opensWith(plan, hook))),
    h('section', { class: 'script-part is-own' }, h('p', { class: 'lbl' }, several ? 'The opening · only in this version' : 'The opening'), openingWords(hook)),
    h('section', { class: 'script-part' }, h('p', { class: 'lbl' }, several ? 'Then · the same in every version' : 'Then'), h('div', { class: 'create-cols alone' }, h('div', { class: 'create-ours' }, sharedShots(plan)))),
    h(
      'dl',
      { class: 'kv tight create-facts' },
      fact('Length', `About ${plan.seconds} seconds, ${plan.words} words`),
      plan.caption ? fact('Caption', plan.caption, ' ', quiet('Copy', () => copyText(plan.caption, 'Caption copied.'))) : null,
      plan.landing_url ? fact('Sends to', link(plan.landing_url, hostOf(plan.landing_url))) : null
    ),
    followed?.ad ? h('p', { class: 'fine' }, `Built like ${competitorName(followed.ad)}'s ad. `, followed.ad.source_url ? link(followed.ad.source_url, 'See their ad ↗', 'link-btn') : null) : null,
    said.length ? h('dl', { class: 'kv tight create-kept' }, said.map(([term, text]) => fact(term, text))) : null,
    plan.needs?.length ? foldRow('create-needs', 'Record this next', plan.needs.length, () => h('ul', { class: 'points' }, plan.needs.map((need) => h('li', null, rich(need))))) : null,
    h('p', { class: 'fine' }, 'Claude writes the words. To change them, tell it in the chat.')
  );
}

export function earlierBody(old) {
  return h(
    'div',
    { class: 'create-earlier' },
    old.map((video) => {
      const stamp = Date.parse(video.made_at) || 0;
      // Named by when it was made: the version it came from may have changed since, or be gone.
      const when = stamp ? `${fmtDay(video.made_at)}, ${fmtTime(video.made_at)}` : 'Earlier';
      return h(
        'figure',
        { class: 'earlier-one' },
        h('button', { class: 'ver-media is-video', type: 'button', 'aria-label': `Play the video made ${when}`, onclick: () => openPlayer(`/creative/${video.hook}.mp4?v=${stamp}`, `Made ${when}`) }, h('img', { src: `/creative/${video.hook}.jpg?v=${stamp}`, alt: '', decoding: 'async' }), h('span', { class: 'cut-go', 'aria-hidden': 'true' }, 'Play')),
        h('figcaption', { class: 'fine' }, `Made ${when}`)
      );
    })
  );
}

// ------------------------------------------------------------------ page

/**
 * When the page asks again by itself: the work a run stopped halfway is asked for once more (a stop names when it
 * happened), never one that failed (the server does not retry it, and asking again would loop).
 */
const stoppedAt = (kind) => {
  const last = state.data.panel?.last;
  return last?.kind === kind && last.status === 'stopped' ? last.finished_at : null;
};

/** The drafts the page asks for by itself, once per plan as it stands: the server never retries one that failed. */
function draftsByThemselves(plan, creative, busy) {
  if (!plan || busy || !creative.tools?.ok || creative.problems?.length || state.data.panel?.job) return;
  const made = currentVideos();
  const due = plan.hooks.filter((hook) => !made.some((video) => video.hook === hook.id) && !creative.drafts?.[hook.id]?.current).map((hook) => hook.id);
  const key = JSON.stringify([due, plan, stoppedAt('drafts')]);
  if (!due.length || state.forms.drafts_asked === key) return;
  state.forms.drafts_asked = key;
  queueMicrotask(() => cutDrafts(null, { auto: true }));
}

/**
 * The free finish after a round the second opinion asked for, asked by the page itself: the owner said yes to that round,
 * and one press more for nothing is being asked for the same ad again. Only of scenes that had a video and are filmed as
 * they are now, once for each change and never after a make that failed. What they ask for in their own words waits for
 * them. True while it is asked, so nothing else is asked for beside it.
 */
function finishByItself(plan, creative, due, busy) {
  const { chat, runs } = state.data;
  if (busy || !isFilms(plan) || !creative.tools?.ok || creative.problems?.length) return false;
  if (state.busy.has('run:make-creatives')) return true;
  const said = (chat?.messages ?? []).findLast((message) => message.from === 'owner');
  const again = changedScenes(due);
  if (!said?.opinion || state.forms.finish_asked === said.at || runs[0]?.task !== 'revise-creatives' || runs[0].status !== 'succeeded') return false;
  if (!again.length || !again.every((hook) => isFilmed(hook.id))) return false;
  state.forms.finish_asked = said.at;
  queueMicrotask(() => makeVideos(0, { hooks: again.map((hook) => hook.id) }));
  return true;
}

/**
 * The second opinion, asked by the page itself once every version in the test is made and some video has not been
 * looked at: free, and never asked twice for the same videos (one that failed is asked again only by hand). Of filmed
 * scenes one is enough: the others stay unfilmed on purpose.
 */
function judgeByItself(plan, made, due, busy) {
  const { judge, runs, connections } = state.data;
  if (!plan || busy || !connections.engine || !made.length || (due.length && !isFilms(plan)) || !judge?.waiting || state.data.panel?.job) return;
  const lastJudge = runs.findIndex((run) => run.task === 'judge-creatives');
  const lastMake = runs.findIndex((run) => run.task === 'make-creatives' && run.status === 'succeeded');
  // The list is newest first: an opinion that did not finish after the last make is not asked for again by itself.
  if (lastJudge >= 0 && runs[lastJudge].status !== 'succeeded' && (lastMake < 0 || lastJudge < lastMake)) return;
  const key = JSON.stringify(made.map((video) => [video.hook, video.version_hash ?? video.made_at ?? null]));
  if (state.forms.judge_asked === key) return;
  state.forms.judge_asked = key;
  queueMicrotask(() => judgeQuietly());
}

// ------------------------------------------------------------ the guide

/** The colour a field is drawn in: one of the built-in ones, the brand's own (made legible), or itself. */
const fieldHex = (id) => state.data.fields?.[id] ?? (id && id === state.data.brand?.color ? state.data.brand.field : id) ?? null;
const fieldNow = (plan) => plan.look?.field ?? state.data.field ?? 'yellow';

/** An answer of the brain cut to its first sentence, as the guide lists it. */
export const firstSaid = (text) => `${String(text).split(/;\s|\.\s/)[0].trim().replace(/[.;]$/, '')}.`;

/**
 * What changed in the plan since the last videos were made, in a few short lines: the first sentence of each answer
 * the brain gave after them (the newest last), and the versions with a video that are now left out.
 */
function changesSince(plan, creative) {
  const videos = creative.videos ?? [];
  const since = Math.max(0, ...videos.map((video) => Date.parse(video.made_at) || 0));
  const said = (state.data.chat?.messages ?? []).filter((message) => message.from !== 'owner' && message.text && (Date.parse(message.at) || 0) > since).map((message) => firstSaid(message.text));
  const out = plan.hooks.map((hook, at) => (hook.off && videos.some((video) => video.hook === hook.id) ? at + 1 : null)).filter(Boolean);
  const left = out.length ? [`${out.length === 1 ? `Version ${out[0]} is` : `Versions ${out.slice(0, -1).join(', ')} and ${out.at(-1)} are`} left out.`] : [];
  return [...said.slice(-3), ...left];
}

/**
 * What the guide says when the ad lacks what no round of changes can give it, a recording of the product
 * (`needsRecording`): why the score stays where it is, what has to be seen, and the one button. The brain records it
 * itself in the owner's Chrome when it can (`canRecord`, task `record-product`); the owner's own file is the other way.
 * Once a recording is on file, the one button is to put it into the ad, sent to the brain as the owner's words (they
 * keep the first three seconds of every version as they are).
 */
function recordingAsk(lacks, { busy, canChat }) {
  const name = brain();
  const asked = lacks.what.length;
  if (lacks.unused) {
    const file = lacks.unused;
    const use = () => {
      state.open.add('create-chat');
      return sendChat({ message: `I added a screen recording of the product at work: "${file.name}". From second 3 of every version, show it for a few seconds with the voice carrying on over it, in place of the diagram, the host's close-up or the recording that was there. If it plays faster than real, say so in a small line over it. Change nothing in the first three seconds.` });
    };
    // What the brain said its own recording could not show (the "Gap" line of its reply), so the owner knows before using it.
    const said = /^screen-recording/.test(file.name) ? (state.data.runs ?? []).find((run) => run.task === 'record-product' && run.status === 'succeeded')?.summary : null;
    const gap = said?.split('\n').find((line) => /^gap:/i.test(line.trim()))?.replace(/^\s*gap:\s*/i, '');
    return {
      head: 'Your recording is here.',
      lines: ['I put it into every version right after the first three seconds, with the voice over it. Then you make them again and I score them.', gap && !/^(none|nothing)\.?$/i.test(gap.trim()) ? h('span', { class: 'fine clamp3', title: gap }, `What it could not show: ${gap}`) : null],
      acts: [canChat ? button(file.ready ? 'Put it into the ad · free' : 'Reading your recording…', use, { tone: 'primary', disabled: busy || !file.ready, busy: state.busy.has('run:revise-creatives') }) : null, quiet('See it', showPanel('footage'))],
    };
  }
  const record = () => startTask('record-product', { browser: true, ...(asked ? { what: lacks.what.join('\n') } : {}) });
  const own = () => chooseFiles();
  const can = canRecord();
  const list = asked
    ? h('ul', { class: 'guide-fixes' }, lacks.what.map((item) => h('li', { title: item }, h('span', { class: 'clamp2' }, item))))
    : h('ul', { class: 'guide-fixes' }, h('li', null, 'Your product doing what the ad promises, 20 to 30 seconds, at its real speed.'));
  return {
    head: null,
    lines: [
      asked ? 'What holds the score down is what the videos show, and changing the words does not fix that. This has to be seen:' : `No video shows your product at work: "result on screen" gets ${lacks.shown} of 10, and that is what holds the score down. This has to be seen:`,
      list,
      can ? h('span', { class: 'fine' }, `${name} opens your product in your Chrome, where you are signed in, and only looks: nothing is sent, saved or changed. About five minutes, free.`) : null,
    ],
    acts: can
      ? [button('Record it for me · free', record, { tone: 'primary', disabled: busy, busy: state.busy.has('run:record-product') }), quiet('Add my own recording', own)]
      : [button(state.busy.has('footage') ? 'Adding…' : 'Add my screen recording', own, { tone: 'primary', busy: state.busy.has('footage') })],
  };
}

/** The guide's box: who speaks, what it says and, when there is one thing to do about it, its button. */
export function guideBox({ head, lines = [], actions = [], working = false, score = null, foot = null, asking = null }) {
  const name = brain();
  // The score of the videos, large, so where they stand is read before any sentence.
  const badge = score ? h('div', { class: `guide-score ${(score.good ?? score.value >= READY) ? 'is-good' : 'is-low'}`, role: 'img', 'aria-label': `${score.value} of 10, ${score.label}` }, h('span', { class: 'guide-score-n' }, h('strong', null, String(score.value)), '/10'), h('span', { class: 'guide-score-of' }, score.label)) : null;
  return h(
    'section',
    { class: `guide ${working ? 'is-working' : ''}`, 'aria-label': `${name} says` },
    h('div', { class: 'guide-who' }, h('span', { class: 'guide-dot', 'aria-hidden': 'true' }, working ? h('span', { class: 'spin' }) : name[0]), h('span', null, name)),
    h(
      'div',
      { class: 'guide-body' },
      h('div', { class: 'guide-top' }, badge, h('p', { class: 'guide-head', tabindex: '-1' }, head)),
      lines.filter(Boolean).map((line) => (['UL', 'DIV'].includes(line.tagName) ? line : h('p', { class: 'guide-line' }, line))),
      // A question about money takes the place of the buttons.
      asking ?? (actions.filter(Boolean).length ? h('div', { class: 'actions guide-actions' }, actions.filter(Boolean)) : null),
      working || asking ? null : foot
    )
  );
}

/** What was asked for on this page of the web version and no agent has begun. Null when there is none. */
export const askedHere = () => (TASKS[requested()?.task]?.view === 'create' ? requested() : null);

/**
 * The same box while what was asked for waits for the agent: what to tell it, what it will do then, and the way to take
 * it back. With no agent connected there is nobody to tell: connecting one is what the top of the page asks for.
 */
export function askedBox(request) {
  const undo = quiet('Take it back', () => takeBack(request), { disabled: state.busy.has(`request:${request.id}`) });
  if (!hasBrain()) return guideBox({ head: 'This waits for your agent.', lines: [askedFor(request, 'I')], actions: [undo] });
  // It is called by itself: nobody has to tell it anything, unless it does not come.
  if (calledFor() === 'called') {
    return guideBox({
      head: 'I was called for it, and I am on my way.',
      lines: [askedFor(request, 'I'), ...(lacksFor(request.task) ?? [])],
      actions: [h('span', { class: 'fine checking' }, h('span', { class: 'spin' }), 'I take a minute or two. This page goes on by itself.'), undo],
    });
  }
  return guideBox({
    head: `Tell me in ${agentName()}:`,
    lines: [sayBox(SENTENCE), askedFor(request, 'I'), ...(lacksFor(request.task) ?? [])],
    actions: [h('span', { class: 'fine checking' }, h('span', { class: 'spin' }), goesOn(request, 'I')), undo],
  });
}

/** The owner's ad that works best, as the same judge scored it beside the new ones without knowing which it was. */
const ranBeside = ({ ran, scores }) =>
  h(
    'div',
    { class: 'judge-version is-ran' },
    h('p', { class: 'judge-head' }, h('strong', null, ran.name), ` · ${ran.scores.overall} of 10 · your ad that brings ${counted().many} for least, looked at the same way`),
    h('p', { class: 'judge-marks' }, scores.filter((score) => score.key !== 'overall' && Number.isFinite(ran.scores[score.key])).map((score) => mark(score.name, ran.scores[score.key]))),
    ran.why.filter((pair) => pair.why).map((pair) => h('p', { class: 'fine' }, pair.why))
  );

/**
 * What the brain says at the top of the page: while it works, what it is doing; with a plan, which version it would
 * start with and why; once the videos are made and looked at, which one it would bet on and what it would still change.
 */
/**
 * What the brain says once the videos of this page are ads on TikTok: what is next here is other ads, not the launch of
 * these. One click writes them, for nothing, and takes nothing away: what runs goes on, and these stay as earlier videos.
 * `left`: a scene already written waits to be filmed, with its price in the foot; writing others is then the second thing.
 */
export function nextOnes(creative, { canPlan, made, left = false, extra = null, foot = null }) {
  // Not every one that is made may have been launched, and the page only says so of the ones that were.
  const all = made.every((video) => state.data.launch.launch.ads[video.hook]);
  const ad = adById(state.forms.plan_model);
  return guideBox({
    head: `${!all ? 'Your ads are on TikTok' : made.length > 1 ? 'These are launched' : 'This one is launched'}. Shall I write the next ones?`,
    lines: [
      left ? `Film another of the scenes below, or let me write new ones: that is free, and what is running stays as it is.${goWithNew() ? ` ${goWithNew()}` : ''}` : `Little scenes with people in them, each a free sketch first. Filming one costs ${sceneCost(creative)}, only when you approve it. What is running stays as it is.`,
      ad ? `The first one will be built like ${competitorName(ad)}’s ad.` : null,
      extra,
    ],
    actions: [
      button('Write new scenes · free', writeScenes, { tone: left ? 'sm' : 'primary', disabled: !canPlan, busy: state.busy.has('run:plan-creatives') }),
      quiet('See how they are doing', () => go('improve')),
      state.data.judge?.versions?.length ? quiet(panelIs('judge') ? 'Hide the whole opinion' : 'The whole opinion', showPanel('judge')) : null,
    ],
    foot,
  });
}

function guideNow(plan, creative, { busy, canChat, canPlan, made, due, planning, pay = null }) {
  const name = brain();
  const { judge, active_run: active, panel } = state.data;
  const versions = plan.hooks.filter((hook) => !hook.off);
  if (planning) return guideBox({ working: true, head: 'I am writing new versions.', lines: ['The ones below are the ones they replace. You can leave this page.'] });
  if (active?.task === 'revise-creatives') return guideBox({ working: true, head: 'I am changing it.', lines: ['The previews are cut again when I am done. A minute or two.'] });
  if (active?.task === 'record-product') return guideBox({ working: true, head: 'I am recording your product in your Chrome.', lines: ['I only look: nothing is sent, saved or changed. Leave the tab I opened alone. About five minutes.'] });
  if (active?.task === 'judge-creatives') return guideBox({ working: true, head: 'I am watching your videos as a stranger would.', lines: [`Free. About ${plural(aboutMinutes('judge-creatives'), 'minute')}. Then I tell you which one I would bet on.`] });
  if (active?.task === 'make-creatives') return guideBox({ working: true, head: 'Your videos are being made.', lines: ['They replace the previews below as they come. You can leave this page.'] });
  const box = (options) => guideBox({ ...options, foot: pay });
  const cutting = panel?.job?.kind === 'drafts' ? h('span', { class: 'fine' }, h('span', { class: 'spin' }), ' Cutting the free previews. They appear below as they come.') : null;
  const number = (hook) => plan.hooks.findIndex((item) => item.id === hook) + 1;
  if (!due.length && areRunning()) return nextOnes(creative, { canPlan, made, extra: cutting, foot: pay });
  // The videos are made and looked at: the bet, and what it would still change.
  if (made.length && judge?.versions?.length) {
    const best = judge.versions.find((version) => version.hook === judge.best) ?? [...judge.versions].sort((one, other) => other.scores.overall - one.scores.overall)[0];
    const tell = () => {
      state.open.add('create-chat');
      return sendChat({ message: judge.for_the_planner.join(' '), opinion: true });
    };
    const all = canChat ? judge.for_the_planner : [];
    const fixes = all.slice(0, 3);
    // Under READY the opinion is not to launch yet: the guide says so first, and its changes are the one button.
    const notYet = Boolean(fixes.length && roundFirst());
    const several = judge.versions.length > 1;
    const list = fixes.length
      ? h('ul', { class: 'guide-fixes' }, fixes.map((fix) => h('li', { title: plainNames(plan, fix) }, h('span', { class: 'clamp2' }, rich(plainNames(plan, fix))))), all.length > fixes.length ? h('li', { class: 'fine' }, `And ${all.length - fixes.length} more, in the whole opinion.`) : null)
      : null;
    const change = fixes.length ? button(notYet ? 'Make another round · free' : 'Make my changes · free', tell, { tone: notYet ? 'primary' : 'sm', disabled: busy, busy: state.busy.has('run:revise-creatives') }) : null;
    const launch = due.length || notYet ? null : button('Go to Launch', () => go('launch'), { tone: 'primary' });
    // What is wrong is not the plan's to fix: say so, and ask for the recording instead of one more round.
    const lacks = needsRecording();
    if (lacks) {
      const ask = recordingAsk(lacks, { busy, canChat });
      return box({
        busy,
        score: { value: best.scores.overall, label: several ? `best: version ${number(best.hook)}` : 'your video' },
        head: ask.head ?? 'It needs a new recording, not another round.',
        lines: [...ask.lines, cutting],
        actions: [...ask.acts, lacks.unused || !fixes.length ? null : quiet('Make the other changes · free', tell), due.length ? null : quiet('Launch them as they are', () => go('launch')), quiet(panelIs('judge') ? 'Hide the whole opinion' : 'The whole opinion', showPanel('judge'))],
      });
    }
    return box({
      busy,
      score: { value: best.scores.overall, label: several ? `best: version ${number(best.hook)}` : 'your video' },
      head: notYet ? (several ? 'I would not launch these yet.' : 'I would not launch it yet.') : several ? `I would bet on version ${number(best.hook)}.` : 'I would launch it.',
      lines: [fixes.length ? (notYet ? 'One more round first. I would change:' : 'I would still change:') : 'I would not change anything.', list, cutting],
      actions: [
        notYet ? change : launch,
        notYet ? null : change,
        !due.length && notYet ? quiet('Launch them as they are', () => go('launch')) : null,
        quiet(panelIs('judge') ? 'Hide the whole opinion' : 'The whole opinion', showPanel('judge')),
      ],
    });
  }
  if (!due.length) return box({ head: versions.length > 1 ? 'Your videos are made.' : 'Your video is made.', lines: ['Download them below, or go on to the launch.'], actions: [button('Go to Launch', () => go('launch'), { tone: 'primary' })] });
  const first = versions[0] ?? plan.hooks[0];
  // The versions start on the same picture (the plan check's finding): said first, with the one click that fixes it.
  // Otherwise the cards below look like one ad four times and nothing says why.
  if (versions.length > 1 && (creative.advice ?? []).some((item) => item.id.startsWith('check-same-first-frame'))) {
    const apart = () => {
      state.open.add('create-chat');
      return sendChat({ message: 'The versions start on the same picture. Give each one a different first picture: a face, the result, a typed question, a card.' });
    };
    return box({
      busy,
      head: `Your ${versions.length} versions look the same: they all start on the same picture.`,
      lines: ['Only the small line and the first sentence change. A test tells versions apart by that first picture, so I would give each one its own.', cutting],
      actions: [canChat ? button('Give each a different first picture · free', apart, { tone: 'primary', disabled: busy, busy: state.busy.has('run:revise-creatives') }) : null],
    });
  }
  // The plan moved on from videos that were scored: where they stood, what changed since, and what the new round costs.
  const last = judge?.last;
  if (last) {
    // The new round still has no recording of the product: said before it is made, so it is not paid for nothing.
    const lacks = needsRecording();
    if (lacks) {
      const ask = recordingAsk(lacks, { busy, canChat });
      return box({ busy, score: { value: last.score, label: 'your last videos' }, head: ask.head ?? `This round will not get past ${last.score} either: it needs a new recording.`, lines: [...ask.lines, cutting], actions: ask.acts });
    }
    const changes = changesSince(plan, creative);
    return box({
      busy,
      score: { value: last.score, label: 'your last videos' },
      head: 'A new round is ready.',
      lines: [
        changes.length ? 'What changed:' : 'The plan changed since those videos.',
        changes.length ? h('ul', { class: 'guide-fixes' }, changes.map((text) => h('li', { title: text }, h('span', { class: 'clamp2' }, rich(plainNames(plan, text)))))) : null,
        cutting ?? 'Play the previews below: they are free. Once made, I score them again.',
      ],
    });
  }
  return box({
    busy,
    head: versions.length > 1 ? `I made ${versions.length} versions of your ad. I would start with ${versionName(plan, first.id).toLowerCase()}.` : 'This is the ad I would make.',
    lines: [plan.concept ? h('span', { class: 'clamp3', title: plainNames(plan, plan.concept) }, rich(plainNames(plan, plan.concept))) : null, cutting ?? (versions.length > 1 ? 'They differ only in how they open. Play the previews: they are free and rough on purpose.' : 'Play the preview: it is free and rough on purpose.')],
  });
}

/**
 * Change it or ask: what the brain would change next, each done with one click, and the chat, closed until asked for
 * (open while it answers, so the answer is seen).
 */
export function changeBox(plan, creative, { busy, canChat }) {
  if (!canChat) return null;
  return h('section', { class: 'change', 'aria-label': `Talk to ${brain()}` }, h('h2', null, `Want it different? Tell ${brain()}.`), h('p', { class: 'fine change-free' }, 'In your own words. Free: nothing is paid by chatting.'), chatPanel(plan, { busy, canChat }));
}

/** The colour of the ad: the brand's own first, then the built-in ones. One click draws every version in it. */
export function colourBody(plan, fixed) {
  const brand = state.data.brand;
  const now = fieldNow(plan);
  const options = [brand?.color ? { id: brand.color, name: 'Your brand', hex: brand.field } : null, ...Object.entries(state.data.fields ?? {}).map(([id, hex]) => ({ id, name: id[0].toUpperCase() + id.slice(1), hex }))].filter(Boolean);
  // A colour the plan has that is none of them (the planner's own pick) is shown too, so the one in use is always there.
  if (!options.some((option) => option.id === now) && fieldHex(now)) options.unshift({ id: now, name: 'As planned', hex: fieldHex(now) });
  return [
    h(
      'div',
      { class: 'swatches', role: 'group', 'aria-label': 'Colour of the ad' },
      options.map((option) =>
        h(
          'button',
          { class: `swatch-btn ${option.id === now ? 'on' : ''}`, type: 'button', 'aria-pressed': String(option.id === now), disabled: fixed || state.busy.has('plan'), onclick: () => option.id !== now && changePlan({ look: { field: option.id } }) },
          swatch(option.hex, 'lg'),
          h('span', null, option.name)
        )
      )
    ),
    h('p', { class: 'fine' }, isFilms(plan) ? 'It is on the cards and the closing, with your logo. Both are read from your site, under Your business.' : brand?.color ? 'Your brand’s colour was read from your site. Change it under Your business.' : 'Your brand’s colour is read from your site under Your business.', cloud() ? ` With a new one ${agentName()} finishes the videos again, free.` : ' A new colour cuts the videos again, free.'),
  ];
}

const colourNow = (plan) => {
  const now = fieldNow(plan);
  return now === state.data.brand?.color ? 'Your brand’s colour' : state.data.fields?.[now] ? now[0].toUpperCase() + now.slice(1) : 'As planned';
};

// ------------------------------------------------------------ the page

/** A setting in one row: what it is now and, on "Change", everything that can be chosen. */
function setting(id, label, summary, body, pic = null) {
  const open = state.open.has(id);
  const text = h('span', { class: 'setting-text' }, h('span', { class: 'setting-label' }, label), h('strong', { class: 'clamp1' }, summary));
  if (!body) return h('div', { class: 'setting' }, h('div', { class: 'setting-head' }, pic, text));
  return h(
    'div',
    { class: `setting ${open ? 'open' : ''}` },
    h('button', { class: 'setting-head', type: 'button', 'aria-expanded': String(open), onclick: flip(id) }, pic, text, h('span', { class: 'setting-go' }, open ? 'Close' : 'Change')),
    open ? h('div', { class: 'setting-body' }, body()) : null
  );
}

/** Who presents it, in a few words. */
const presenterNow = (plan) => (!plan.presenter ? 'No one on camera' : [plan.presenter.clip ? 'A clip of you' : plan.presenter.photo ? 'Your photo' : 'A generated presenter', plan.presenter.corner && plan.chosen?.corner ? 'stays on screen' : null, plan.presenter.close ? 'says the closing line' : null].filter(Boolean).join(' · '));

/** The voice and the music, in a few words. */
function soundNow(creative) {
  const { plan, music_styles: styles = [] } = creative;
  const voice = plan.voice.engine === 'local' ? 'Your voice, made on this Mac' : plan.voice.own ? 'Your voice' : plan.voice.name;
  const music = plan.music ? (styles.find((style) => style.prompt === plan.music.prompt)?.name ?? 'Music as planned') : 'No music';
  return [voice, music].filter(Boolean).join(' · ');
}

/** What the brain chose for every version: who presents it, how it sounds, its colour. Each can be changed. */
function choseBody(plan, creative, busy) {
  const { pieces } = creative;
  const facePic = plan.presenter?.clip ? `/creative/piece/clip-still?v=${pieces?.clip?.stamp ?? 0}` : pieces?.still ? `/creative/piece/still?v=${pieces.still.stamp}` : null;
  const colour = fieldHex(fieldNow(plan));
  return [
    plan.voice?.why ? h('p', { class: 'fine' }, rich(`The voice: ${plan.voice.why}`)) : null,
    h(
      'div',
      { class: 'settings' },
      setting('create-presenter', 'Presenter', presenterNow(plan), plan.presenter ? () => presenterBody(creative, busy) : null, facePic ? h('img', { class: 'setting-pic', src: facePic, alt: '' }) : null),
      setting('create-sound', 'Voice and music', soundNow(creative), () => soundBody(creative, busy)),
      setting('create-colour', 'Colour', colourNow(plan), () => colourBody(plan, busy), colour ? swatch(colour, 'setting-pic') : null)
    ),
    plan.presenter ? null : h('p', { class: 'fine' }, `To put a person on camera, tell ${brain()} in the chat.`),
  ];
}

/** One version in full: its preview and checks, the two quick answers about it, its whole script and, once made, its takes. */
function detailBody(plan, creative, { busy, canChat }) {
  const index = Math.max(0, plan.hooks.findIndex((hook) => hook.id === state.forms.review_hook));
  const hook = plan.hooks[index];
  const made = shownOf(hook, creative).kind === 'video';
  return [
    h('div', { class: 'review no-chat' }, reviewMedia(plan, hook, index, creative, { busy, canChat }), reviewScript(plan, hook, index, followedAd())),
    made ? [h('ul', { class: 'make-rows' }, makeRow(plan, hook, index, creative, { busy, ticked: false, several: false })), watchQuestion(plan)] : null,
  ];
}

/**
 * The page with a plan: what the brain says, the previews, the price and the chat on request. Anything else shows only
 * when asked for, one at a time: a version in full, what the brain chose, and the three links at the foot.
 */
function planned(plan, creative, { busy, canChat, canPlan, made, due, planning }) {
  const skip = new Set(state.forms.make_skip ?? []);
  const chosen = due.filter((hook) => !skip.has(hook.id));
  const several = due.length > 1;
  const last = state.data.panel?.job?.kind === 'drafts' ? null : state.data.panel?.last;
  const old = (creative.videos ?? []).filter((video) => !made.includes(video));
  const index = Math.max(0, plan.hooks.findIndex((hook) => hook.id === state.forms.review_hook));
  const link = (id, label) => quiet(label, showPanel(id), { class: `link-btn ${panelIs(id) ? 'on' : ''}`, 'aria-expanded': String(panelIs(id)) });
  return [
    guideNow(plan, creative, { busy, canChat, canPlan, made, due, planning, pay: planning ? null : bill(plan, creative, { busy, due, chosen }) }),
    made.length ? panel('judge', 'The second opinion', () => judgeBody({ busy, canChat })) : null,
    // The presenter first: every version is filmed from that one photo, so it is the first thing to settle.
    // With its ads on TikTok there is nothing to settle: another face is under "What the brain chose".
    planning || areRunning() ? null : castRow(plan, creative, { busy, canChat }),
    h(
      'section',
      { class: 'previews', 'aria-label': 'The versions' },
      h('ul', { class: 'vcards' }, plan.hooks.map((hook, at) => versionCard(plan, hook, at, creative, { busy, ticked: !skip.has(hook.id), several }))),
      last?.kind === 'drafts' && last.status === 'failed' ? h('p', { class: 'fine bad-text' }, `A preview could not be cut: ${last.error}`) : null
    ),
    panel('detail', `Version ${index + 1}`, () => detailBody(plan, creative, { busy, canChat }), { heading: false }),
    planning ? null : changeBox(plan, creative, { busy, canChat }),
    h('p', { class: 'create-foot' }, link('chose', 'Voice, music and colour'), link('footage', `Your recordings (${creative.footage.length})`), creative.tools?.ok !== false ? link('again', 'Start another ad') : null, old.length ? link('earlier', `Earlier videos (${old.length})`) : null),
    panel('chose', `What ${brain()} chose`, () => choseBody(plan, creative, busy)),
    panel('footage', 'Your recordings', () => footageBody(creative, busy)),
    panel('again', 'Start another ad', () => starts(creative, { canPlan, again: true })),
    old.length ? panel('earlier', 'Earlier videos', () => earlierBody(old)) : null,
  ];
}

export function create() {
  const { creative, active_run: active, runs } = state.data;
  const head = pageHead({ eyebrow: 'Step 4 of 6', title: 'Create the ad' });
  const lock = lockFor('create');
  if (lock) return h('div', { class: 'page create' }, head, locked(lock));

  const plan = creative.plan;
  const made = plan ? videosInTest() : [];
  const due = plan ? dueVersions() : [];
  const busy = Boolean(active);
  const planning = active?.task === 'plan-creatives';
  const canChat = hasBrain() && Boolean(plan);
  const canPlan = hasBrain() && !busy;
  const latest = runs.find((run) => run.task === 'plan-creatives' || run.task === 'make-creatives');
  const halted = latest?.task === 'make-creatives' && ['failed', 'cancelled'].includes(latest.status);

  // What the panel says before anything of this page: a run to wait for, a failure, or a setup to do first.
  let top = null;
  const action = busy ? null : nextAction();
  // How the agent's last finish ended is said by the box of the filmed scenes, with what to do (films.js lastTry).
  const told = isFilms(plan) && action?.failed?.task === 'finish-creatives';
  if (busy && !isFilms(plan)) {
    const production = creative.production;
    const line = active.task === 'make-creatives' && production?.status === 'running' && Number.isFinite(production.approved_usd) ? `${usd(production.spent_usd ?? 0)} of ${usd(production.approved_usd)} spent.` : null;
    top = line ? h('p', { class: 'create-quiet' }, line) : null;
  } else if (action?.view === 'create' && !told && (action.tone === 'failed' || action.command || action.needs === 'engine' || (plan && creative.problems?.length))) {
    const stopped = halted && latest.status === 'cancelled';
    top = nextCard(action.failed?.task === 'make-creatives' ? { ...action, line: `${stopped ? 'You stopped it.' : failureText(latest)} ${keptText('make-creatives')}`, button: null } : action, { size: 'hero' });
  } else if (action?.asked && action.view === 'create' && !plan) {
    top = nextCard(action, { size: 'hero', body: lacksFor(action.asked.task) });
  } else if (action && action.view !== 'create' && (plan || cloud()) && !(isFilms(plan) && (action.view === 'launch' || action.add))) {
    // Of filmed scenes the box below already says to launch or to add it to the ads, with the button.
    top = nextCard(action, { size: 'strip' });
  }

  // The chat is open while the brain answers and stays open after, so its answer is seen.
  if (active?.task === 'revise-creatives') state.open.add('create-chat');
  // On the web nothing starts by itself: the agent does all three, when it is told.
  if (!cloud() && !finishByItself(plan, creative, due, busy)) {
    draftsByThemselves(plan, creative, busy);
    judgeByItself(plan, made, due, busy);
  }

  let body;
  const now = { busy, canChat, canPlan, made, due, planning };
  if (isFilms(plan)) body = films(plan, creative, now);
  else if (plan) body = planned(plan, creative, now);
  else if (planning) body = h('section', { class: 'create-wait' }, h('span', { class: 'spin' }), h('p', null, state.forms.plan_start ? `${brain()} is building the ad on your video. It appears here with a free preview, and what it costs. You can leave this page.` : `${brain()} is writing your scenes. Each one appears here as a free sketch, with what filming it costs. You can leave this page.`));
  else if (askedHere()) body = null;
  else body = cloud() || creative.tools?.ok !== false ? starts(creative, { canPlan, again: false }) : null;
  return h('div', { class: `page create ${plan ? 'has-plan' : 'no-plan'}` }, head, top, body);
}
