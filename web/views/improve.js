// Step 6: which ad to keep, which to turn off, and what to put in next. One simple screen, as the owner asked for it:
// the brain's box with what it would do now and one button, a line with the totals, and a thin row per ad, the best
// first. No tabs, nothing folded. The call on each ad and every amount come from the server (server/decide.mjs,
// server/launch.mjs); this page only words them (core.js adsCall puts them in order) and does no arithmetic.
// Turning an ad off acts at once, because it only saves money. Anything that may spend asks first, with the most it
// may cost (one-ad.js).

import { BLOCKED, SENTENCE, aboutMinutes, act, adName, adNow, adsCall, adState, agentName, anyOn, api, brain, broughtBy, capital, cloud, counted, countedAs, dearOf, drawsItself, dueVersions, eachOf, failureText, finishIt, finishStopped, fmtDay, fmtEnd, fmtTime, follow, go, goWithNew, h, hasBrain, howMany, isFilms, isOn, isOver, isRun, justAsked, link, listNames, lockFor, plural, readNetwork, render, requested, runAgain, saveMost, saveSignups, silence, startTask, state, tooEarly, turnOffAds, wanted, withStop } from '../core.js';
import { button, locked, money, pageHead, playVideo, sayBox, tag } from '../parts.js';
import { agencyBox, agencyNotes, budgetBox, hasBox, runLink } from './agency.js';
import { askedBox, guideBox, writeScenes } from './create.js';
import { adVideo, land, mostField, mostTyped } from './launch.js';
import { networksThatRan } from './networks.js';
import { addFailed, offerAsk, offerButton, openOffer } from './one-ad.js';

const count = (value) => Number(value ?? 0).toLocaleString('en-US');
/** What came back for what was spent, as one says it: '5.4 times'. */
const times = (value) => `${value >= 10 ? count(Math.round(value)) : value.toFixed(1)} times`;
const share = (value) => (value === null || value === undefined ? null : `${(value * 100).toFixed(1)} % stayed`);
const quiet = (label, run, props = {}) => h('button', { class: 'link-btn', type: 'button', onclick: run, ...props }, label);

// Numbers older than this are read again when the page opens.
const STALE_MS = 15 * 60_000;

// ------------------------------------------------------------- reading

// Why the last reading failed, kept here: a toast would be too short for the reason, and it must stay in view.
let readError = null;
// The launch whose numbers were already asked for on this visit to the page: once per visit, never in a loop.
let askedFor = null;

/** Asks TikTok for the numbers again, and where each ad stands: the call on an ad goes by both. */
const read = () =>
  act('results:read', async () => {
    try {
      // Where they stand is as good as the last time when TikTok does not say; the numbers say why they failed.
      const now = await api('POST', '/api/launch/refresh').catch(() => null);
      if (now) state.data.launch = now.launch;
      Object.assign(state.data, await api('POST', '/api/results/read'));
      readError = null;
    } catch (error) {
      readError = error.message;
    }
  });

/**
 * Reads the numbers by itself when the page opens and they are missing, of another launch or older than 15 minutes. The
 * page still on screen while this one is drawn says whether the reader has just arrived: it is not Improve yet.
 */
function readOnArrival(made) {
  const arrived = document.querySelector('.shell[data-view]')?.dataset.view !== 'improve';
  if (arrived) {
    askedFor = null;
    readError = null;
  }
  if (!made?.live_since || askedFor === made.id || state.busy.has('results:read')) return;
  const { results } = state.data.results;
  const fetched = results?.launch_id === made.id ? Date.parse(results.fetched_at) || 0 : 0;
  if (Date.now() - fetched < STALE_MS) return;
  askedFor = made.id;
  // After this drawing is done: the read redraws the page itself.
  setTimeout(read, 0);
}

// ------------------------------------------------------- counted by hand

// `signups` on a row is whatever these ads count (docs/conversions.md): the name on file stays from when it was only that.

/** Whether the owner counts what an ad brings: only when TikTok's pixel does not, and then it says nothing of `signups_tiktok`. */
const byHand = (row) => !Number.isInteger(row.signups_tiktok);
const savedCount = (row) => (row.signups === null ? '' : String(row.signups));
// All of them are saved together: a count the owner gave of an ad TikTok counts goes back as it was.
const typed = (results) => Object.fromEntries(results.rows.map((row) => [row.hook, byHand(row) ? (state.forms[`su_${row.hook}`] ?? '') : row.signups_by === 'you' ? savedCount(row) : '']));
// What they brought back, of what is money, is typed beside how many: it says nothing without them.
const savedWorth = (row) => (Number.isFinite(row.value) ? String(row.value) : '');
const typedWorth = (row) => {
  const text = String(state.forms[`va_${row.hook}`] ?? '').trim().replace(',', '.');
  return text && Number.isFinite(Number(text)) ? Number(text) : null;
};
/** The ads whose count, or what it was worth, is not what is saved. */
const retyped = (results) => {
  const mine = typed(results);
  return results.rows.filter((row) => byHand(row) && (savedCount(row) !== mine[row.hook] || (counted().money && mine[row.hook] !== '' && typedWorth(row) !== (row.value ?? null))));
};
const changed = (results) => retyped(results).length > 0;
function save(results, network = null) {
  const mine = typed(results);
  const worth = counted().money ? retyped(results).filter((row) => mine[row.hook] !== '').map((row) => [row.hook, typedWorth(row)]) : [];
  // Of another network only what was changed is sent, an ad at a time.
  if (network) return saveSignups(Object.fromEntries(retyped(results).map((row) => [row.hook, mine[row.hook]])), Object.fromEntries(worth), network);
  return saveSignups(mine, Object.fromEntries(worth));
}
const saveButton = (results, tone, network = null) => {
  const words = counted();
  return button(`Save ${words.many}`, () => countedAs(words, () => save(results, network)), { tone, disabled: !changed(results), busy: state.busy.has(`results:signups${network ? `:${network}` : ''}`) });
};

/** A box of the table where the owner types a number of an ad. */
function field(key, label, { mode = 'numeric', never = /[^\d]/g } = {}) {
  return h('input', {
    type: 'text',
    class: 'cell-input',
    'data-key': key,
    inputmode: mode,
    'aria-label': label,
    placeholder: '?',
    value: state.forms[key] ?? '',
    autocomplete: 'off',
    oninput: (event) => {
      state.forms[key] = event.target.value.replace(never, '');
      render();
    },
  });
}
const signupField = (row) => field(`su_${row.hook}`, `${capital(counted().many)} of ${row.label}`);
const worthField = (row, currency) => field(`va_${row.hook}`, `What the ${counted().many} of ${row.label} brought back, in ${currency}`, { mode: 'decimal', never: /[^\d.,]/g });

// ------------------------------------------------------- what the brain says

const NUMBERS = ['none', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const adsManager = (made) => `https://ads.tiktok.com/i18n/perf/campaign?aadvid=${encodeURIComponent(made.account?.id ?? '')}`;

/** What cannot wait for the agent: an account with no money, ads that waste it, and what only the owner can say or do. */
const FIRST = ['broke', 'off', 'more', 'again', 'launch', 'count', 'some', 'add'];
/**
 * On the web, what was asked for here and the agent has not begun, when it is what this page has to say: a review just
 * asked for, or that or new scenes while the ads need nothing. Null otherwise.
 */
function waitsHere(call) {
  const request = requested();
  if (!request || !['review-results', 'plan-creatives'].includes(request.task)) return null;
  return !FIRST.includes(call.is) || (request.task === 'review-results' && justAsked(request)) ? request : null;
}

/** The box at the top: what it would do now, in a few words, and the one button that does it. */
function guide(box, call, made) {
  const { results, review } = box;
  const { active_run: active } = state.data;
  const { currency } = results;
  const { best, others, off, more, add, finish, on, refused, wait, dear, past } = call;
  const cash = (value) => money(value, currency, true);
  const { one, many } = counted();
  if (active?.task === 'review-results') return guideBox({ working: true, head: 'I am reading your numbers.', lines: [`Then I say what we learned and what I would film next. About ${plural(aboutMinutes('review-results'), 'minute')}. You can leave this page.`, silence()] });
  if (active?.task === 'add-ad') return guideBox({ working: true, head: 'I am putting your new video on TikTok.', lines: ['It starts by itself when it is there. The other ads go on as they are.'] });
  if (active?.task === 'plan-creatives') return guideBox({ working: true, head: 'I am writing your next scenes.', lines: ['They appear on Create as free sketches. Your ads go on as they are.', silence()] });
  if (!active && waitsHere(call)) return askedBox(waitsHere(call));

  const asking = offerAsk('box');
  const name = best?.label;
  // A best ad that is off or over and is not offered again is told in the line, as what was.
  const stays = best && !past;
  const each = best ? `${eachOf(call, currency)}${others ? ` The ${results.rows.length > 2 ? 'others pay' : 'other pays'} ${money(others, currency)}.` : ''}` : null;
  const when = wait ? tooEarly(wait, currency) : null;
  // TikTok's own reason when it gave one, and where to see it.
  const no = refused.map((hook, at) => {
    const { note } = made.ads[hook];
    return [`TikTok did not accept ${adName(hook)}${note && !/^TikTok rejected/.test(note) ? `: ${note.replace(/[.\s]*$/, '')}` : ''}. `, at === refused.length - 1 ? link(adsManager(made), 'See it in TikTok Ads Manager ↗', 'link-btn') : null];
  });
  const old = review && box.review_stale;
  const learn = hasBrain() && !active && requested()?.task !== 'review-results' && results.totals.spend > 0 && (!review || old) ? quiet(review ? 'Review them again · free' : 'What can we learn? · free', () => startTask('review-results')) : null;
  const say = (head, lines, main, links = []) => {
    const actions = [main, ...links.filter(Boolean).slice(0, 2)].filter(Boolean);
    // Named by their place: the keyboard stays there, whatever the button says next.
    actions.forEach((action, at) => action.setAttribute('data-key', `box-${at}`));
    // Once an ad ran there is something to run: they may leave it all to their agent.
    return guideBox({ head, lines: [...lines, ...no], asking, actions: [...actions, runLink()] });
  };
  // A scene that is filmed and only lacks its finish: that is free, and done on Create.
  const filmed = finish ? `${adName(finish)} is filmed. Finishing it is free.` : null;
  const finishing = finish ? [`Finish ${adName(finish)}…`, () => go('create')] : null;

  if (call.is === 'launch') return say('Your new ads are not on yet.', ['The numbers below are of the ads before them.'], button('Go to Launch', () => go('launch'), { tone: 'primary' }));
  if (call.is === 'broke') return say('Your ad account has no money.', ['TikTok shows no ad until you add some.'], link(adsManager(made), 'Open TikTok Ads Manager ↗', 'btn primary'));
  if (call.is === 'off') {
    const hooks = off.map((row) => row.hook);
    const strong = (text, rest) => h('li', null, h('strong', null, text), rest);
    const offer = add ? state.data.launch.add[add] : null;
    return say(
      `${stays ? `${name} is your ad. ` : best ? '' : `No ${many} yet. `}${withStop(`I would turn off ${off.length === 1 ? off[0].label : (NUMBERS[off.length] ?? off.length)}`)}`,
      [
        each,
        h(
          'ul',
          { class: 'points' },
          off.map((row) => strong(withStop(`Turn off ${row.label}`), ` ${cash(row.spend)} spent, ${row.signups ? broughtBy(row.signups) : `no ${one}`}.`)),
          more ? strong(more.kind === 'on' ? `Turn ${adName(more.hook)} on again.` : `Give ${adName(more.hook)} more days.`, more.kind === 'on' ? ` It is ${adNow(more.hook)?.standing === 'over' ? 'over' : 'off'} now.` : ` It ends ${fmtEnd(adNow(more.hook).ends_at)}.`) : null,
          add
            ? strong(withStop(`Add ${adName(add)}`), ` It is ${isFilms() ? 'filmed' : 'made'} and ready. ${cash(offer.amount)} at most for ${NUMBERS[offer.days] ?? offer.days} ${offer.days === 1 ? 'day' : 'days'}.`)
            : finish
              ? strong(withStop(`Finish ${adName(finish)}`), ' It is filmed, and finishing it is free.')
              : null
        ),
        addFailed(),
      ],
      button(`Turn off ${listNames(off.map((row) => row.label))}`, () => turnOffAds(hooks), { tone: 'primary', busy: state.busy.has(`off:${hooks.join()}`) }),
      [call.saves > 0 ? h('span', { class: 'fine' }, `Saves about ${cash(Math.round(call.saves))}.`) : null, more ? offerButton(more.kind, more.hook, 'box', null) : add ? offerButton('add', add, 'box', null) : finishing && quiet(...finishing)]
    );
  }
  if (call.is === 'more') {
    const ends = fmtEnd(adNow(more.hook)?.ends_at);
    const over = adNow(more.hook)?.standing === 'over';
    const head = more.kind === 'more' ? `${name} is your ad, and it ends ${ends}.` : on.length ? `${name} is your ad, and it is ${over ? 'over' : 'off'}.` : over ? `Your ads are over. ${name} was the best.` : `Your ads are off. ${name} was the best.`;
    return say(head, [each, add ? null : filmed, addFailed()], offerButton(more.kind, more.hook, 'box'), [add ? offerButton('add', add, 'box', null) : finishing && quiet(...finishing), learn]);
  }
  if (call.is === 'again') {
    const back = adName(call.again);
    return say(
      `Your ads are ${isOver(made) ? 'over' : 'off'}. ${stays ? `${name} was the best.` : ''}`.trim(),
      [each, `These ads look for ${many}, and you want ${wanted().many} now. A new campaign looks for them with the same video. Nothing is spent until you turn it on.`],
      button(`Run ${back} again for ${wanted().many}…`, () => runAgain(call.again), { tone: 'primary', disabled: Boolean(active), busy: state.busy.has('launch:reset') }),
      [learn]
    );
  }
  if (call.is === 'count') return say(`Which ad brings ${many}?`, ['TikTok does not count them for these ads. Type yours below, and I say which to keep.'], saveButton(results, 'primary'));
  if (call.is === 'some') return say(howMany(call.uncounted), [`TikTok does not count them for ${call.uncounted.length === 1 ? 'it' : 'them'}. Type yours below, and I say whether to keep ${call.uncounted.length === 1 ? 'it' : 'them'}.`], saveButton(results, 'primary'));
  if (call.is === 'add') return say(stays ? `${name} is your ad. ${adName(add)} can join it.` : `${adName(add)} is ready to go out.`, [each, when, addFailed()], offerButton('add', add, 'box'), [learn]);
  // On the web OpenAdStudio finishes it by itself, or the agent when it is told.
  if (call.is === 'finish' && drawsItself()) return say(`${stays ? `${name} ${on.length ? 'is your ad' : 'was the best'}. ` : ''}${adName(finish)} is filmed.`, [each, when, 'The captions, the cards and the ending are free.'], finishStopped() ? button('Finish it', finishIt, { tone: 'primary', busy: state.busy.has('run:finish-creatives') }) : null, [learn]);
  if (call.is === 'finish' && cloud()) return say(`${stays ? `${name} ${on.length ? 'is your ad' : 'was the best'}. ` : ''}${adName(finish)} is filmed.`, [each, when, `I edit it on your computer, for free. Tell me in ${agentName()}:`, sayBox(SENTENCE)], null, [learn]);
  if (call.is === 'finish') return say(`${stays ? `${name} ${on.length ? 'is your ad' : 'was the best'}. ` : ''}${adName(finish)} is filmed, and finishing it is free.`, [each, when], button(...finishing, { tone: 'primary' }), [learn]);

  // Nothing to change: what is worth doing now is the next ad.
  const shown = results.totals.impressions > 0;
  // Unless it costs more than they said: whether it stays on is theirs to say.
  const asks = dear && !past ? dearOf(call, currency) : null;
  const head = asks
    ? `${asks.cost}. ${asks.said}.`
    : past
      ? on.length
        ? 'Nothing to change now.'
        : `Your ads are ${isOver(made) ? 'over' : 'off'}.`
      : best
        ? on.length
          ? `${name} is your ad. Nothing to change now.`
          : `Your ads are over. ${name} was the best.`
        : on.length
          ? shown
            ? `No ${many} yet. Give them time.`
            : 'Your ads have not been shown yet.'
          : refused.length && refused.length === Object.keys(made.ads).length
            ? `Your ${refused.length === 1 ? 'ad is' : 'ads are'} not running.`
            : `Your ads are ${isOver(made) ? 'over' : 'off'}, and none brought a ${one}.`;
  const line = on.length && !shown ? 'TikTok looks at them first, usually within a day. Nothing is spent before.' : when;
  const failed = state.data.runs[0]?.task === 'review-results' && state.data.runs[0].status === 'failed' ? h('span', { class: 'bad-text' }, `I could not review them. ${failureText(state.data.runs[0])}`) : null;
  return say(head, [asks ? asks.line : each, line, failed], nextButton(review && !old ? review : null), [asks ? turnOff(best.hook) : null, learn]);
}

/** Has the brain write new scenes, for nothing. The idea the review would follow is taken to Create as a pick of the owner's is. */
function writeNext(review) {
  const pattern = review?.next?.pattern_id ?? null;
  if (pattern) follow(null, pattern);
  else go('create');
  return writeScenes();
}
/** Whether scenes already written wait to be filmed. */
const written = () => isFilms() && dueVersions().length > 0;

/** The way to the next ad. Scenes already written come first; else the brain writes new ones, and Create shows them. */
function nextButton(review) {
  const { active_run: active } = state.data;
  if (cloud() && !hasBrain()) return button('Connect your agent', () => go('home'), { tone: 'primary' });
  if (!hasBrain()) return button(`Connect ${brain()} to write the next one`, () => go('connections'), { tone: 'primary' });
  if (written()) return button('Choose the next one to film', () => go('create'), { tone: 'primary' });
  return button('Write the next scenes · free', () => writeNext(review), { tone: 'primary', disabled: Boolean(active), busy: state.busy.has('run:plan-creatives') });
}

// ------------------------------------------------------------- the ads

/** The best first, then what still has to prove itself, what goes off, what has not started, and what is done. */
const RANK = { keep: 0, wait: 1, off: 2, new: 3, problem: 4, paused: 5, over: 6 };
/** What is said of an ad that is not in the last numbers yet, by where it stands. */
const UNREAD = { running: 'new', scheduled: 'new', review: 'new', off: 'paused', over: 'over', rejected: 'problem', broke: 'problem' };

/** Turns one ad off, at once. `label`: what the button says while it does not. */
function turnOff(hook, label = `Turn off ${adName(hook)}`, props = {}) {
  const busy = [...state.busy].some((key) => key.startsWith('off:') && key.slice(4).split(',').includes(hook));
  return quiet(busy ? 'Turning off…' : label, () => turnOffAds([hook]), { ...props, disabled: busy, 'aria-label': `Turn off ${adName(hook)}` });
}

/** The tag of one ad: what to do with it, else where it stands. One to keep that costs more than they would pay (`dear`) says that. */
function tagOf(made, { hook, say, until }, currency, dear) {
  // An agent that runs them decides by more than this arithmetic: here an ad is on, or it is not.
  if (made && isRun()) return tag(...adState(made, hook));
  if (say === 'keep' && dear) return tag(`More than ${money(dear, currency, true)}`, 'warn');
  if (say === 'keep') return tag('Keep', 'ok');
  if (say === 'off') return tag('Turn off', 'warn');
  if (say === 'wait') return tag(until ? `Wait until ${money(Math.ceil(until), currency, true)}` : 'Wait');
  // Without a launch on file any more, what ran is simply over.
  const [word, tone] = made ? adState(made, hook) : ['Ended', ''];
  return tag(word === 'Running' ? 'Just started' : word, tone === 'warn' ? 'warn' : '');
}

/** The one thing to do with an ad from its row: off when it is on, more days for one to keep, on again when it is off. One that ended had its days: only the best is given more, and none that costs more than they would pay (`dear`). */
function moveOf({ hook, say }, best, dear) {
  const now = adNow(hook);
  if (!now) return null;
  const place = { 'data-key': `row-${hook}` };
  // One with no money is on all the same: it spends again when there is some.
  if (isOn(hook) || now.standing === 'broke') {
    if (say === 'keep' && now.more && !dear && !isRun()) return quiet('More days', openOffer('more', hook, 'row'), { ...place, 'aria-label': `Give ${adName(hook)} more days` });
    return turnOff(hook, 'Turn off', place);
  }
  return now.on && (now.standing !== 'over' || (hook === best && !dear)) ? quiet('Turn on again', openOffer('on', hook, 'row'), { ...place, 'aria-label': `Turn ${adName(hook)} on again` }) : null;
}

function posterOf(made, hook, name) {
  const video = adVideo(made, hook);
  if (!video) return h('div', { class: 'imp-poster none', 'aria-hidden': 'true' });
  return h('button', { class: 'cut-play imp-poster', type: 'button', 'aria-label': `Play ${name}`, title: 'Play', onclick: () => playVideo(`${video.base}.mp4?v=${video.stamp}`, name) }, h('img', { src: `${video.base}.jpg?v=${video.stamp}`, alt: '', decoding: 'async' }));
}

/** What an ad brought back, and how many times what was spent on it: typed by the owner while TikTok does not say. */
function broughtBack(row, currency) {
  const many = row?.returned ? h('span', { class: 'imp-times' }, times(row.returned)) : null;
  return row && byHand(row) ? h('div', null, worthField(row, currency), many) : [money(row?.value, currency), many];
}

function ads(box, call, made, net = null) {
  const { results, decision } = box;
  const { currency } = results;
  const { many, money: paid } = counted();
  const mine = made?.id === results.launch_id ? made : null;
  // Of another launch, an ad may have the name of one that runs now: nothing of that one is said or done here.
  const now = (hook) => (mine ? adNow(hook) : null);
  const hand = results.rows.some(byHand);
  // Every ad of the launch: one added after the last reading has no numbers yet.
  const hooks = [...new Set([...results.rows.map((row) => row.hook), ...Object.keys(mine?.ads ?? {})])];
  const all = hooks.map((hook) => {
    const said = decision?.rows?.[hook];
    return { hook, row: results.rows.find((row) => row.hook === hook) ?? null, say: (mine ? (said?.say ?? UNREAD[now(hook)?.standing]) : null) ?? 'over', until: said?.until ?? null, brings: said?.brings ?? null, dear: said?.dear ?? (hook === decision?.best ? call.dear : null) };
  });
  all.sort((a, b) => Number(b.hook === decision?.best) - Number(a.hook === decision?.best) || RANK[a.say] - RANK[b.say] || (b.brings ?? -1) - (a.brings ?? -1));
  const top = Math.max(0, ...all.map((item) => item.brings ?? 0));
  // What a day of an ad's budget brings: said with the amount when they all spend the same.
  const budgets = new Set(hooks.map((hook) => now(hook)?.daily).filter(Boolean));
  const brings = budgets.size === 1 ? `A day’s ${money([...budgets][0], currency, true)} brings` : 'A day brings';

  const line = (item) => {
    const { hook, row, say, dear } = item;
    const name = row?.label ?? adName(hook);
    const on = Boolean(mine) && isOn(hook);
    const ends = now(hook)?.ends_at;
    const facts = [on && ends ? `until ${fmtEnd(ends, made?.account?.timezone)}` : null, row?.impressions ? plural(count(row.impressions), 'view') : null, row?.impressions && on ? share(row.hold_2s ?? null) : null];
    // The clicks have a column of their own; a narrow page has no room for it and says them here.
    const clicks = row?.impressions ? h('span', { class: 'imp-narrow' }, ` · ${plural(count(row.clicks), 'click')}`) : null;
    // The names of the columns are not read out with the numbers: each says its own (a field has it already).
    const cell = (label, value) => h('div', { class: 'imp-n', 'data-label': label }, value, value instanceof Node ? null : h('span', { class: 'unseen' }, ` ${label.toLowerCase()}`));
    return h(
      'li',
      { class: `imp-row is-${say} ${hook === decision?.best ? 'is-best' : ''}` },
      posterOf(mine, hook, name),
      h('div', { class: 'imp-text' }, h('p', { class: 'imp-name' }, h('strong', null, name), tagOf(mine, item, currency, dear)), h('p', { class: 'imp-sub' }, facts.filter(Boolean).join(' · '), clicks)),
      h('div', { class: 'imp-brings', 'data-label': brings }, h('strong', null, item.brings === null ? '·' : item.brings.toFixed(1)), h('progress', { class: 'imp-bar', max: top || 1, value: item.brings ?? 0, 'aria-label': `${name}: ${many} for each day of its budget` })),
      cell('Clicks', count(row?.clicks)),
      cell(capital(many), row && byHand(row) ? signupField(row) : (row?.signups ?? (row ? '·' : 0))),
      cell('Each', row?.cost_per_signup ? money(row.cost_per_signup, currency) : '·'),
      cell('Spent', money(row?.spend ?? 0, currency)),
      // Of what is money, what it was worth stays beside what it cost.
      paid ? cell('Brought back', broughtBack(row, currency)) : null,
      h('div', { class: 'imp-move' }, mine ? moveOf(item, decision?.best, dear) : null),
      mine ? offerAsk('row', hook) : null
    );
  };
  return h(
    'section',
    // A name longer than “Signups” takes a wider column.
    { class: `imp-ads ${paid ? 'has-back' : ''} ${many.length > 8 ? 'is-long' : ''}`, 'aria-label': net ? `Your ads on ${net.name}` : 'Your ads' },
    h('div', { class: 'imp-cols', 'aria-hidden': 'true' }, h('span'), h('span'), [brings, 'Clicks', capital(many), 'Each', 'Spent', paid && 'Brought back'].filter(Boolean).map((name) => h('span', null, name)), h('span')),
    h('ul', { class: 'imp-rows' }, all.map(line)),
    hand
      ? h(
          'p',
          { class: 'imp-hand' },
          h('span', { title: `utm_content=${hooks.join(', ')}` }, 'Count them on your site: each ad has its own link.'),
          // In the box while it asks for them; here once some are saved and one is corrected.
          !['count', 'some'].includes(call.is) && changed(results) ? saveButton(results, 'sm primary', net?.id) : null
        )
      : null
  );
}

/** The whole test in one line. Of what is money, what was spent and what it brought back come first, large and side by side. */
function totals({ totals: all, currency }) {
  const line = [all.impressions ? plural(count(all.clicks), 'click') : null, all.signups === null ? null : broughtBy(all.signups), all.cost_per_signup ? `${money(all.cost_per_signup, currency)} each` : null].filter(Boolean);
  if (!counted().money || !Number.isFinite(all.value)) return h('p', { class: 'imp-totals' }, [`${money(all.spend, currency)} spent`, ...line].join(' · '));
  const figure = (label, value, note = null) => h('p', null, h('span', { class: 'lbl' }, label), h('strong', null, money(value, currency)), note ? h('span', { class: 'imp-of' }, note) : null);
  // On a phone the line breaks between two things, never inside one.
  const whole = line.map((part) => part.replaceAll(' ', '\u00a0')).join(' · ');
  return h('div', { class: 'imp-figures' }, figure('Spent', all.spend, whole), figure('Brought back', all.value, all.returned ? `${times(all.returned)} what was spent` : null));
}

/**
 * The most they would pay for one, in a line under the ads that run, because it says how much an ad may spend before it
 * goes off. Only of what they want now: ads made for something else are judged by what was said of that.
 */
function mostLine({ currency }, made) {
  const { chosen, kind, one, most, most_now: now } = wanted();
  if (!chosen || kind !== counted().kind || !anyOn(made)) return null;
  const { forms } = state;
  const open = (yes) => () => {
    Object.assign(forms, { i_most: yes, w_most: null });
    render();
    land(yes ? 'w_most' : 'most');
  };
  if (!forms.i_most) return h('p', { class: 'imp-most' }, most ? `You would pay ${money(most, currency, true)} at most for one ${one}. ` : `You have not said what you would pay for one ${one}: OpenAdStudio counts on ${money(now, currency, true)}. `, quiet(most ? 'Change' : 'Say it', open(true), { 'data-key': 'most' }));
  const typed = forms.w_most ?? String(now);
  const amount = mostTyped(typed);
  const save = async () => {
    await saveMost(amount);
    // Not saved, it is still open, and says why.
    if (!forms.i_most) land('most');
  };
  return h('div', { class: 'imp-most is-open' }, mostField(one, currency, typed, save), h('div', { class: 'actions' }, button('Save', save, { tone: 'primary', disabled: !amount, busy: state.busy.has('conversion'), 'data-key': 'most-save' }), quiet('Leave it as it is', open(false), { 'data-key': 'most-leave' })));
}

/** Whether new scenes were written after the last review, as the agent is told it too (server/agent.mjs nextFor): what it would film next is then on Create. */
const followed = () => cloud() && state.data.runs.find((run) => ['plan-creatives', 'review-results'].includes(run.task) && run.status === 'succeeded')?.task === 'plan-creatives';

/** What the last review found, short: what was learned, and what it would film next, with the way to have it written. */
function learned({ review, review_stale: old }, call) {
  if (!review) return null;
  const { active_run: active } = state.data;
  const note = (title, items, foot = null) => (items?.length ? h('div', { class: 'imp-note' }, h('h2', { class: 'lbl' }, title), h('ul', { class: 'points' }, items.slice(0, 3).map((item) => h('li', null, item))), foot) : null);
  const { next } = review;
  const scenes = next?.scenes?.length ? next.scenes.map((scene) => `${scene.situation} “${scene.first_line}”`) : next?.openings?.length ? next.openings.map((line) => `“${line}”`) : [next?.what].filter(Boolean);
  // Not when the button at the top writes them already.
  const write = hasBrain() && requested()?.task !== 'plan-creatives' && !followed() && (call.is !== 'none' || written()) ? h('p', null, quiet('Write these · free', () => writeNext(review), { 'data-key': 'write', disabled: Boolean(active) || state.busy.has('run:plan-creatives') }), goWithNew() ? h('span', { class: 'fine' }, ` ${goWithNew()}`) : null) : null;
  const notes = [note(`What we learned${old ? `, on ${fmtDay(review.generated_at)}` : ''}`, review.learned), note('What I would film next', scenes, write)].filter(Boolean);
  return notes.length ? h('section', { class: 'imp-notes' }, notes) : null;
}

// ----------------------------------------------------- the other networks

// The networks whose numbers were asked for on this visit to the page.
const askedThere = new Set();

/** The ads of each other network, apart: its own totals, its own rows and what is best among them. Two are never added up. */
function elsewhere({ arrived }) {
  if (arrived) askedThere.clear();
  return networksThatRan().map((net) => {
    const { id, name, launch: made, results, decision, counts } = net;
    if (!askedThere.has(id) && !(Date.now() - (Date.parse(results?.fetched_at ?? '') || 0) < STALE_MS)) {
      askedThere.add(id);
      setTimeout(() => readNetwork(id), 0);
    }
    const reading = state.busy.has(`network:${id}`);
    const title = h('div', { class: 'imp-net-top' }, h('h2', null, `On ${name}`), h('p', { class: 'page-updated imp-read' }, reading ? 'Reading…' : [results ? `Read ${fmtDay(results.fetched_at)}, ${fmtTime(results.fetched_at)} ` : null, quiet('Refresh', () => readNetwork(id), { 'data-key': `refresh-${id}` })]));
    if (!results) return h('section', { class: 'imp-net' }, title, h('p', { class: 'imp-reading' }, reading ? [h('span', { class: 'spin' }), 'Reading the results…'] : `${name} has no numbers yet.`));
    for (const row of results.rows) {
      state.forms[`su_${row.hook}`] ??= savedCount(row);
      state.forms[`va_${row.hook}`] ??= savedWorth(row);
    }
    return countedAs(counts, () => h(
      'section',
      { class: 'imp-net', 'data-network': id },
      title,
      results.rows.some((row) => row.signups === null && row.spend > 0) ? h('p', { class: 'imp-net-say' }, `${name} does not count ${counts.many} for these ads. Type yours, and I say which to keep.`) : null,
      totals(results),
      ads({ results, decision }, { is: 'none', dear: decision?.dear ?? null }, made, net)
    ));
  });
}

// ------------------------------------------------------------------ page

export function improve() {
  const { results: box, launch, active_run: active } = state.data;
  const { results } = box;
  // The numbers are of the ads launched, whatever has been planned or made since: a new plan takes nothing from this page.
  const made = launch.launch;
  const reading = state.busy.has('results:read');
  const head = pageHead({ eyebrow: 'Step 6 of 6', title: 'Improve the ad' });

  // Numbers come only from ads that have been on. Without them (and with none read) there is nothing to wait for.
  const lock = results || made?.live_since ? null : (lockFor('improve') ?? { sentence: BLOCKED.live, label: 'Go to Launch', view: 'launch' });
  const others = elsewhere({ arrived: document.querySelector('.shell[data-view]')?.dataset.view !== 'improve' });
  if (lock) return h('div', { class: 'page improve' }, head, others.length ? others : locked(lock));

  readOnArrival(made);
  const failed = readError && !reading;
  // Numbers of the launch before this one say nothing about the ads that run now: they give way to the reading.
  if (!results || (made?.live_since && results.launch_id !== made.id)) {
    return h(
      'div',
      { class: 'page improve' },
      head,
      failed
        ? h('section', { class: 'imp-failed', role: 'alert' }, h('h2', null, 'Could not read the results'), h('p', null, readError), h('div', { class: 'actions' }, button('Try again', read, { tone: 'primary' })))
        : h('p', { class: 'imp-reading' }, h('span', { class: 'spin' }), 'Reading the results…'),
      others
    );
  }
  // The boxes start from what is already saved; what is being typed is kept between redraws.
  for (const row of results.rows.filter(byHand)) {
    state.forms[`su_${row.hook}`] ??= savedCount(row);
    state.forms[`va_${row.hook}`] ??= savedWorth(row);
  }

  // When the numbers were read, and the way to read them again, at the right of the title.
  const when = `Read ${fmtDay(results.fetched_at)}, ${fmtTime(results.fetched_at)}`;
  head.querySelector('.page-title-row')?.append(h('p', { class: 'page-updated imp-read' }, reading ? 'Reading…' : [when, active?.task === 'review-results' || !made?.live_since ? null : [' ', quiet('Refresh', read, { 'data-key': 'refresh' })]]));

  const call = adsCall();
  // Left to their agent, the page tells what it did and why, in place of what it would do itself.
  const own = hasBox();
  return h(
    'div',
    { class: 'page improve' },
    head,
    failed ? h('p', { class: 'imp-read-failed', role: 'alert' }, `Could not read the results. ${readError}`) : null,
    own ? agencyBox() : (budgetBox() ?? guide(box, call, made)),
    totals(results),
    ads(box, call, made),
    own ? null : mostLine(results, made),
    others,
    own ? null : learned(box, call),
    agencyNotes()
  );
}
