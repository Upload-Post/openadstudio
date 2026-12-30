// The question of an agent, large (docs/web.md): in the web version nothing is paid, published or turned on before a yes
// on this page. The agent gives its address, /#yes, and here is what it is about: the video or its free sketch, what it
// may cost at most, and the two answers. The bar on top of every other page asks the same in one line.

import { adName, agentName, cloud, fmtDay, fmtTime, go, h, money, saysYes, state, whoPays } from '../core.js';
import { answersTo, button, playVideo, saidWhy } from '../parts.js';
import { shownOf } from './create.js';
import { adVideo } from './launch.js';

/** The scenes or the ads a question is about: the ids it carries, else the ones it names. */
function subjects(item) {
  const { creative, launch } = state.data;
  const ads = Object.keys(launch.launch?.ads ?? {});
  const known = [...new Set([...(creative.plan?.hooks ?? []).map((hook) => hook.id), ...ads])];
  if (Array.isArray(item.hooks)) return item.hooks.filter((id) => known.includes(id));
  const said = `${item.title}\n${item.line}`;
  const named = known.filter((id) => said.includes(`“${adName(id)}”`));
  return named.length || item.what !== 'turn_on_all' ? named : ads;
}

/** One of them as it can be seen now: what is to be filmed, as its free sketch; an ad, with the video it runs with. Null when there is nothing to see. */
function seen(item, id) {
  const { creative, launch } = state.data;
  const draft = item.what === 'film' ? creative.drafts?.[id] : null;
  if (draft) return { src: `/creative/draft/${id}.mp4?v=${draft.stamp}`, pic: `/creative/draft/${id}.jpg?v=${draft.stamp}`, note: 'Free sketch' };
  const ran = adVideo(launch.launch, id);
  if (ran) return { src: `${ran.base}.mp4?v=${ran.stamp}`, pic: `${ran.base}.jpg?v=${ran.stamp}` };
  const hook = creative.plan?.hooks.find((one) => one.id === id);
  const shown = hook ? shownOf(hook, creative) : null;
  return shown?.src ? shown : null;
}

/** What a question is about, to play before answering it. Several stand side by side, each with its name. */
function videos(item) {
  const all = subjects(item).map((id) => ({ id, ...seen(item, id) })).filter((one) => one.src);
  if (!all.length) return null;
  return h(
    'div',
    { class: `yes-videos ${all.length > 1 ? 'several' : ''}` },
    all.map(({ id, src, pic, note }) =>
      h(
        'figure',
        null,
        h(
          'button',
          { class: 'cut-play', type: 'button', 'aria-label': `Play ${adName(id)}`, onclick: () => playVideo(src, adName(id)) },
          h('img', { src: pic, alt: '', decoding: 'async' }),
          h('span', { class: 'cut-go', 'aria-hidden': 'true' }, 'Play')
        ),
        note || all.length > 1 ? h('figcaption', null, [all.length > 1 ? adName(id) : null, note].filter(Boolean).join(' · ')) : null
      )
    )
  );
}

/** One question: what it is about at the left; who asks, what, the amount and the answers at the right. */
function question(item, answers, first) {
  const media = videos(item);
  const costs = Number.isFinite(item.amount) && Boolean(item.currency);
  return h(
    'section',
    { class: `yes-ask ${media ? 'has-video' : ''}`, 'aria-label': `${item.title}?` },
    media,
    h(
      'div',
      { class: 'yes-body' },
      h('p', { class: 'kicker' }, h('span', { class: 'hl' }, `${item.by} asks`)),
      h(first ? 'h1' : 'h2', { class: 'yes-title' }, `${item.title}?`),
      // What it costs is said first, as Create says it; the most it may cost is what the yes is to.
      !costs ? null : item.about > 0 ? h('p', { class: 'yes-amount' }, h('span', null, 'About'), h('strong', null, money(item.about, item.currency)), h('span', null, `never more than ${money(item.amount, item.currency)}`)) : h('p', { class: 'yes-amount' }, h('strong', null, money(item.amount, item.currency, true)), h('span', null, 'at most')),
      h('div', { class: 'yes-line' }, [...whoPays(String(item.line ?? '')).split('\n'), item.note, item.past].filter(Boolean).map((fact) => h('p', null, fact)), saidWhy(item)),
      answers,
      item.expires_at ? h('p', { class: 'fine' }, `It waits until ${item.day ? `${fmtDay(item.expires_at)}, ` : ''}${fmtTime(item.expires_at)}. ${saysYes() ? 'Nothing happens without your yes.' : 'Nothing happens without it.'}`) : null
    )
  );
}

/** Where the button is that does what a question asks for, for whoever came after it was over. */
const PLACE = { film: ['Go to Create', 'create'], publish: ['Go to Launch', 'launch'], turn_on_all: ['Go to Launch', 'launch'] };

/**
 * Every question answered, or none asked: the agent hears the answer, unless it stopped waiting for it. The last one may
 * have waited its half hour for nobody: whoever comes after it is told what it was, and that nothing was done.
 */
function answered() {
  const running = state.data.active_run;
  const last = state.data.last_ask;
  if (last?.late) {
    const [label, view] = PLACE[last.what] ?? ['Go to Improve', 'improve'];
    return h(
      'section',
      { class: 'yes-none' },
      h('h1', { class: 'next-title' }, 'This question is over'),
      h('p', { class: 'body-lg next-line' }, `It waited ${last.day ? 'a day' : 'half an hour'} for you: ${last.title}${last.about > 0 ? `, about ${money(last.about, 'USD')}` : ''}. Nothing was done and nothing was paid. Tell ${last.by === 'Your agent' ? 'your agent' : last.by} to ask you again.`),
      h('div', { class: 'actions' }, button(label, () => go(view), { tone: 'primary' }))
    );
  }
  // Null: nobody was asked anything. The one just answered here may not be in the state yet.
  return h(
    'section',
    { class: 'yes-none' },
    h('h1', { class: 'next-title' }, 'Nothing waits for your yes'),
    h('p', { class: 'body-lg next-line' }, last !== null && cloud().agents?.length ? `Go back to ${agentName()}. If it stopped, tell it you have answered.` : 'What your agent asks for shows up here.'),
    h('div', { class: 'actions' }, button(running ? 'See what is running' : 'Go to Home', () => go('home'), { tone: 'primary' }))
  );
}

export function yes() {
  const asks = state.data.asks ?? [];
  const answers = answersTo(asks);
  return h('div', { class: 'page yes' }, asks.length ? asks.map((item, at) => question(item, answers[at], at === 0)) : answered());
}
