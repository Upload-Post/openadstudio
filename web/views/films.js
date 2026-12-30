// Create, for an ad made of filmed scenes (server/script.mjs): little scenes with people in them, each shown as a free
// sketch and filmed in one go when the owner approves its price.
//   1 What the brain says, with the price in one line and the one button that films (one scene is ticked at first).
//   2 The scenes, a card each: the free sketch, or the video once it is filmed.
//   3 The chat. Everything about a scene is changed there: nobody edits lines here.
// Nothing else is on the page until it is asked for, one at a time: a scene in full ("Details"), the whole second
// opinion, the colour, another start and the earlier videos. The pieces it shares with the plans made before these
// ones are in create.js, which draws this page.

import { BUSY, SENTENCE, aboutMinutes, adById, agentName, areRunning, asksOf, bestJudged, brain, changedScenes, changePlan, cloud, comingFilms, competitorName, copyText, counted, currentVideos, cutDrafts, doubtOf, drawsItself, editing, failureText, finishIt, finishStopped, go, guest, h, hostOf, isDrawn, isFilmed, keptText, link, listNames, makeVideos, openFolder, openRun, paidText, plural, polished, price, render, rich, roundFirst, saysYes, sendChat, signIn, silence, startTask, state, tickedScenes, toAdd, toFilm, toFinish, usd, versionName, whoPays } from '../core.js';
import { button, sayBox } from '../parts.js';
import { lacksFor } from './agent.js';
import { addFailed, offerAsk, offerButton } from './one-ad.js';
import { askedBox, askedHere, called, capFor, changeBox, clock, colourBody, earlierBody, firstFindings, firstSaid, guideBox, judgeBody, nextOnes, openPlayer, panel, panelIs, plainNames, quiet, showPanel, shownOf, starts, wishText } from './create.js';

// ------------------------------------------------------------ which ones are ticked

const tick = (due, id) => () => {
  const on = tickedScenes(due).map((hook) => hook.id);
  state.forms.film_ticks = on.includes(id) ? on.filter((item) => item !== id) : [...on, id];
  render();
};

/** What filming a scene costs: the line of the estimate, which is what the make is held to, else its last known price. */
const costOf = (creative, id) => (isFilmed(id) ? 0 : (creative.estimate?.adds?.[id]?.usd || creative.films?.[id]?.usd || 0));

// ------------------------------------------------------------ the price

/** Whether fal was asked for a scene before and its film never came back: it is looked for first, and paid once. */
const isHeld = (creative, id) => creative.films?.[id]?.held === true;

/** What the button does, in its own words: "Film 1 video", "Finish the video", "Film 2 videos and finish 1". */
function deed(film, finish) {
  if (!film) return finish === 1 ? 'Finish the video' : `Make ${finish} videos`;
  return `${saysYes() ? 'Film' : 'Ask to film'} ${plural(film, 'video')}${finish ? ` and finish ${finish}` : ''}`;
}

/**
 * The price in one line and the one button that approves it. fal charges what it charges, never more than the cap the
 * server is given. `about`: the scenes the box is speaking of; when the button is for another one, the line says which.
 * `quietly`: a video is made already and launching it is the thing to do, so this one is outlined.
 */
function filmBill(creative, { busy, due, ticked, about = [], quietly = false }) {
  if (!due.length) return null;
  const { fal, upload_post: up } = state.data.connections;
  // On the web: what keeps their Upload-Post from putting it on TikTok is said where they pay for it, not after.
  const barred = up.barred && ticked.some((hook) => !isFilmed(hook.id)) ? h('p', { class: 'fine film-barred' }, `${up.barred.line} `, link(up.barred.url, up.barred.label, 'link-btn')) : null;
  const box = (line, action) => h('div', { class: 'guide-pay', role: 'group', 'aria-label': 'The price' }, h('div', { class: 'film-pay' }, h('p', { class: 'fine' }, whoPays(line)), action), barred);
  const tone = quietly ? '' : 'primary';
  if (!ticked.length) return quietly ? null : box('Tick the scene you want below.', button('Film a video', () => {}, { tone, disabled: true }));
  const film = ticked.filter((hook) => !isFilmed(hook.id));
  // How the line calls them: "it" only while it is the one the box is about, "they" while they are all it is about.
  const names = (hooks, one, several) => (hooks.length === about.length && hooks.every((hook) => about.includes(hook.id)) ? (hooks.length === 1 ? one : several) : listNames(hooks.map((hook) => called(creative.plan, hook.id))));
  const total = Math.round(film.reduce((sum, hook) => sum + costOf(creative, hook.id), 0) * 100) / 100;
  const hooks = ticked.map((hook) => hook.id);
  // The program that writes down what is said, so the captions are on time: fetched by the first make, once.
  const listener = creative.listener === 'missing' && !cloud() ? ' The first time it also downloads a free program that listens (148 MB), to put the captions on time.' : '';
  const making = state.busy.has('run:make-creatives');
  if (!film.length) return box(`${names(ticked, 'It', 'They')} ${ticked.length === 1 ? 'is' : 'are'} filmed already, so this costs nothing.${listener}`, button(`${deed(0, ticked.length)} · free`, () => makeVideos(0, { hooks }), { tone, disabled: busy, busy: making }));
  // Asked for before and cut off: what is there is brought, and the price is only what it costs if it is not.
  const held = film.every((hook) => isHeld(creative, hook.id));
  if (!fal.connected && guest()) return box(`Filming needs a fal account, and only ${cloud().email} can connect theirs.`, null);
  if (!fal.connected) return box(`Filming ${names(film, 'it', `these ${film.length}`)} costs ${price(total)}, paid on your own fal account.`, button(fal.expired ? 'Sign in to fal again' : 'Connect fal to film', () => signIn('fal'), { tone, busy: state.busy.has('oauth:fal') }));
  const which = names(film, null, null);
  // Paid for once already: before it is paid again, that is said.
  const gone = cloud() ? film.filter((hook) => creative.films?.[hook.id]?.lost) : [];
  if (gone.length && !busy) return box(`fal no longer has the film of ${listNames(gone.map((hook) => called(creative.plan, hook.id)))}, which you paid for. Filming ${gone.length === 1 ? 'it' : 'them'} again is paid again, never more than ${usd(capFor(total))}.`, button(`${deed(film.length, 0)} again · ${price(total)}`, () => makeVideos(capFor(total), { hooks }), { tone, busy: making, pays: true }));
  const doubted = busy ? [] : film.filter((hook) => doubtOf(hook.id) && !isHeld(creative, hook.id));
  if (doubted.length) {
    const it = names(doubted, 'it', 'them');
    const stopped = doubted.some((hook) => doubtOf(hook.id) === 'stopped');
    return box(
      stopped ? `You stopped ${it} while fal was filming, and fal may charge for that too. Filming ${names(film, 'it', 'them')} again is paid on top, never more than ${usd(capFor(total))}.` : `fal was asked for ${it} before and never answered. If it had begun, you are told before anything more is paid. Never more than ${usd(capFor(total))}.`,
      button(`${deed(film.length, 0)}${stopped ? ' again' : ''} · ${price(total)}`, () => makeVideos(capFor(total), { hooks }), { tone, busy: making, pays: true })
    );
  }
  return box(
    busy ? BUSY : held ? `The last try${which ? ` of ${which}` : ''} was cut off while fal was filming. ${film.length === 1 ? 'If the film is there it is' : 'The films that are there are'} brought and not paid again; if not, ${film.length === 1 ? 'it costs' : 'they cost'} ${price(total)}.` : `${!which ? '' : quietly ? `${which} too, if you want. ` : `This films ${which}. `}Paid on your fal account when you press it, never more than ${usd(capFor(total))}.${listener}`,
    // What the click approves is the cap, so that is the most this one can say.
    button(held ? `${film.length === 1 ? 'Bring the film' : 'Bring the films'} · ${usd(capFor(total))} at most` : `${deed(film.length, ticked.length - film.length)} · ${price(total)}`, () => makeVideos(capFor(total), { hooks }), { tone, disabled: busy, busy: making, pays: true })
  );
}

// ------------------------------------------------------------ what the brain says

/** The box at the top while a run of this page works: what is being done, and what appears when it ends. */
function working(plan, creative, { made, ticked, planning }) {
  const run = state.data.active_run;
  const task = run?.task;
  // An agent works in a window of its own: silent for minutes, it is worth a look there.
  const silent = silence(run);
  if (planning) return guideBox({ working: true, head: 'I am writing new scenes.', lines: ['The ones below are the ones they replace. You can leave this page.', silent] });
  if (task === 'revise-creatives') return guideBox({ working: true, head: 'I am changing it.', lines: [cloud() ? 'I draw its sketch again too. A few minutes.' : 'The sketches are drawn again when I am done. A minute or two.', silent] });
  if (task === 'finish-creatives') return finishing(plan, silent);
  if (task === 'judge-creatives') return guideBox({ working: true, head: `I am watching your ${made.length === 1 ? 'video' : 'videos'} as a stranger would.`, lines: [`Free. About ${plural(aboutMinutes('judge-creatives'), 'minute')}. Then I tell you whether I would launch ${made.length === 1 ? 'it' : 'them'}.`, silent] });
  if (task !== 'make-creatives') return null;
  const { production } = creative;
  // For the first seconds the page has not read yet what is being made: it is what was ticked.
  const running = production?.status === 'running';
  const making = running ? (production.hooks ?? []) : ticked.map((hook) => hook.id);
  const free = running ? !(production.estimate_usd > 0) : making.length > 0 && making.every(isFilmed);
  const one = making.length < 2;
  const what = one && making[0] ? called(plan, making[0]) : one ? 'Your video' : `${making.length} videos`;
  // On the web a make only films: the captions, the cards and the ending come after it.
  if (cloud()) return guideBox({ working: true, head: `${what} ${one ? 'is' : 'are'} being filmed.`, lines: [`Three to six minutes, and you can leave this page. Then I ${editing().does} ${one ? 'it' : 'them'}${there()}.`] });
  if (free) return guideBox({ working: true, head: `${what} ${one ? 'is' : 'are'} being finished.`, lines: ['Captions, cards and the ending. Under a minute, and nothing is paid.'] });
  return guideBox({ working: true, head: `${what} ${one ? 'is' : 'are'} being filmed.`, lines: [`Three to six minutes. ${one ? 'The video takes' : 'The videos take'} the place of the sketch below. You can leave this page.`] });
}

/** Where the drawing and the cutting are done, to go after what is done: on the web, their own computer unless OpenAdStudio does it itself. */
const there = () => (drawsItself() ? '' : ' on your computer');

/** The same while what is filmed is finished, or what has no sketch is drawn. */
function finishing(plan, silent) {
  const due = toFinish();
  const one = due.length < 2;
  if (due.length && drawsItself()) return guideBox({ working: true, head: `I am finishing ${one ? called(plan, due[0].id) : `${due.length} videos`}.`, lines: ['Captions, cards and the ending. A few minutes, and nothing is paid.', silent] });
  // One film at a time, in the order the server gives them.
  if (due.length) return guideBox({ working: true, head: `I am editing ${called(plan, due[0].id)}${there()}.`, lines: [`I cut the film, put the words and your product on it, and look at it frame by frame. Five to fifteen minutes, and nothing is paid.${one ? '' : ` Then ${due.length === 2 ? 'the other one' : `the other ${due.length - 1}`}.`}`, silent] });
  return guideBox({ working: true, head: `I am drawing it${there()}.`, lines: ['A few minutes, and nothing is paid.', silent] });
}

/** What is new in these scenes: the first sentence of each answer that changed one of them after its video was made. */
function newsOf(scenes, creative) {
  const madeAt = new Map((creative.videos ?? []).map((video) => [video.hook, Date.parse(video.made_at) || 0]));
  return (state.data.chat?.messages ?? [])
    .filter((message) => message.from !== 'owner' && scenes.some((hook) => message.changed?.includes(hook.id) && Date.parse(message.at) > madeAt.get(hook.id)))
    .slice(-3)
    .map((message) => firstSaid(message.text));
}

/** The lines of a list inside the box, each cut to two lines with the whole of it on hover. */
const points = (plan, items) => h('ul', { class: 'guide-fixes' }, items.map((item) => h('li', { title: plainNames(plan, item) }, h('span', { class: 'clamp2 film-note' }, rich(plainNames(plan, item))))));

/** What each part of an opinion is called in a sentence that compares two videos. */
const PART = { stop: 'stopping people', acting: 'the acting', clear: 'saying what it is', ending: 'the ending' };
/** Two marks apart, of ten, is a difference worth saying. */
const APART = 2;

/** The owner's ad that works best beside this one, in one line: what the same judge gave it, and where each is clearly ahead. */
function besideOurs(judge, best) {
  const { ran } = judge;
  if (!ran || ran.hook === best.hook) return null;
  const gap = (key) => (ran.scores[key] ?? 0) - (best.scores[key] ?? 0);
  const [behind, ahead] = [Object.keys(PART).filter((key) => gap(key) >= APART), Object.keys(PART).filter((key) => gap(key) <= -APART)].map((keys) => listNames(keys.map((key) => PART[key])));
  const where = [behind ? `is better at ${behind}` : null, ahead ? `this one is better at ${ahead}` : null].filter(Boolean).join('; ');
  return `${ran.name}, the ad that brings you ${counted().many} for least, gets ${ran.scores.overall} from me${where ? `: ${behind ? 'it ' : ''}${where}` : ''}.`;
}

/**
 * The videos are made and looked at. What is plainly wrong comes first, once, with the one button that puts it right;
 * otherwise the box says to launch, whatever the score, and what would only make it better waits in the whole opinion.
 * The owner was asked for one more round three times for the same video: a score never asks for another by itself.
 */
function judged(plan, creative, { busy, canChat, launch, adding, drawing, foot, asking }) {
  const { judge } = state.data;
  const best = bestJudged(judge);
  const several = judge.versions.length > 1;
  const wrong = canChat ? roundFirst() : null;
  const done = polished(best.hook);
  // What was wrong and still is after the one round: only filming it again changes it, and that is the owner's to decide.
  const left = canChat && done ? asksOf(judge.must_fix).filter((wish) => wish.paid && wish.hook === best.hook) : [];
  const free = asksOf(judge.for_the_planner).filter((wish) => !wish.paid);
  const tell = (label, wishes, tone) => button(label, () => sendChat({ message: wishes.map((wish) => wish.raw).join(' '), opinion: true }), { tone, disabled: busy, busy: state.busy.has('run:revise-creatives') });
  const list = (items) => points(plan, items.map((wish) => wishText(plan, wish, several)));
  const costs = (wishes) => {
    const amounts = [...new Set(wishes.map((wish) => creative.films?.[wish.hook]?.usd).filter(Boolean).map((usd) => price(usd)))];
    return h('span', { class: 'fine' }, `Rewriting the scene is free.${amounts.length ? ` Filming it again costs about ${amounts.join(' or ')}, and you approve it first.` : ''}`);
  };
  const whole = quiet(panelIs('judge') ? 'Hide the whole opinion' : 'The whole opinion', showPanel('judge'));
  const score = { value: best.scores.overall, label: several ? `best: ${versionName(plan, best.hook)}` : 'your video', good: !wrong };

  if (wrong) {
    const now = wrong.fixes.filter((wish) => !wish.paid);
    const again = wrong.fixes.filter((wish) => wish.paid);
    return guideBox({
      score,
      head: `${wrong.fixes.length > 1 ? `${wrong.fixes.length} things` : 'One thing'} to put right first.`,
      lines: [list(wrong.fixes), again.length ? costs(again) : null, addFailed(), drawing],
      actions: [now.length ? tell('Put it right · free', now, 'primary') : null, again.length ? tell('Rewrite the scene', again.slice(0, 1), now.length ? 'sm' : 'primary') : null, launch(several ? 'Launch them as they are' : 'Launch it as it is'), whole],
      asking,
      foot,
    });
  }
  return guideBox({
    score,
    // The best one may be an ad already: then it is about the one that waits.
    head: adding && adding !== best.hook ? `I would add ${called(plan, adding)} now.` : several ? `I would launch ${called(plan, best.hook)} first.` : left.length ? 'I would launch it as it is.' : 'I would launch it.',
    lines: [
      besideOurs(judge, best),
      left.length ? 'One thing is left that only filming it again would change:' : null,
      left.length ? list(left.slice(0, 1)) : null,
      left.length ? costs(left) : null,
      !left.length && free.length && !done && canChat ? 'I could still polish it a little for free. It can go out without that.' : null,
      addFailed(),
      drawing,
    ],
    asking,
    actions: [launch('Go to Launch', 'primary'), left.length ? tell('Rewrite the scene', left.slice(0, 1), 'sm') : null, !left.length && free.length && !done && canChat ? tell('Polish it · free', free, 'sm') : null, whole],
    foot,
  });
}

/**
 * On the web, what became of the agent's last try to finish or to draw, said in the box itself and nowhere else on this
 * page (create.js). One the reader stopped is told only while a film still waits for it.
 */
function lastTry(waits) {
  const last = state.data.runs[0];
  if (last?.task !== 'finish-creatives' || !(last.status === 'failed' || (waits && last.status === 'cancelled'))) return null;
  return h('span', { class: 'bad-text' }, `${last.status === 'cancelled' ? 'You stopped it.' : failureText(last)} ${keptText('finish-creatives')} `, quiet('See the log', () => openRun(last.id)));
}

/** What a free piece of work that begins by itself says while it does. */
const waitsHere = () => h('span', { class: 'fine checking' }, h('span', { class: 'spin' }), 'This page goes on by itself when it is done.');

/**
 * On the web, what is filmed waits for its finish: the words that make the agent do it, above anything else of the page.
 * Where OpenAdStudio does it itself there is nothing to say, and a button only once it stopped. `pay`: the price of
 * another scene, when the reader ticked one.
 */
function toBeFinished(plan, creative, hooks, { drawing, pay }) {
  const one = hooks.length === 1;
  const it = one ? 'it' : 'them';
  const news = newsOf(changedScenes(hooks), creative);
  const itself = drawsItself();
  const stopped = finishStopped();
  return guideBox({
    head: `${listNames(hooks.map((hook) => called(plan, hook.id)))} ${one ? 'is' : 'are'} ${news.length ? 'filmed, and changed since' : 'filmed'}.`,
    lines: [
      news.length ? points(plan, news) : null,
      drawing,
      ...(itself ? [`The captions, the cards and the ending ${stopped ? 'are free' : `go on ${it} now, for free`}.`] : [`I edit ${it} on your computer, for free. Tell me in ${agentName()}:`, sayBox(SENTENCE), ...(lacksFor('finish-creatives') ?? [])]),
    ],
    ...(itself ? { actions: [stopped ? button(`Finish ${it} · free`, finishIt, { tone: 'primary', busy: state.busy.has('run:finish-creatives') }) : waitsHere()] } : {}),
    foot: pay,
  });
}

/** On the web, films that fal took and never gave back: they are fetched by themselves. `pay` as above. */
function toCome(plan, hooks, { drawing, pay }) {
  const one = hooks.length === 1;
  const { fal } = state.data.connections;
  // Stopped when fal had them already, and fal has not said yet whether it did.
  const stopped = hooks.every((hook) => doubtOf(hook.id) === 'stopped');
  return guideBox({
    head: `fal ${stopped ? 'was told to stop' : 'still has'} ${listNames(hooks.map((hook) => called(plan, hook.id)))}.`,
    lines: [fal.connected ? (stopped ? `If it was too late, ${one ? 'the film comes here by itself, and you pay for it once' : 'the films come here by themselves, and you pay for them once'}.` : `${one ? 'The film comes' : 'The films come'} here by ${one ? 'itself' : 'themselves'}, and you do not pay again. Then I ${editing().does} ${one ? 'it' : 'them'}${there()}.`) : `Connect fal to bring ${one ? 'the film' : 'the films'}. You do not pay again.`, drawing],
    actions: [fal.connected ? h('span', { class: 'fine checking' }, h('span', { class: 'spin' }), 'This page goes on by itself when it is here.') : button('Connect fal', () => signIn('fal'), { tone: 'primary', busy: state.busy.has('oauth:fal') })],
    foot: pay,
  });
}

/** On the web, scenes that have no sketch: fal films from it, so it has to be drawn before there is a price to approve. */
function toBeDrawn(plan, hooks, { drawing, busy }) {
  const one = hooks.length === 1;
  const all = !one && hooks.length === plan.hooks.filter((hook) => !hook.off).length;
  // Where OpenAdStudio draws it itself it is at it already, unless it stopped.
  const waits = drawsItself() && !finishStopped();
  return guideBox({
    head: `${all ? 'Your scenes' : listNames(hooks.map((hook) => called(plan, hook.id)))} ${one ? 'has' : 'have'} no sketch yet.`,
    lines: [drawing, `I draw ${one ? 'it' : 'them'}${there()}, for free, and then ${one ? 'it' : 'they'} can be filmed.`, ...(lacksFor('finish-creatives') ?? [])],
    actions: [waits ? waitsHere() : button(`Draw ${one ? 'it' : 'them'} · free`, () => startTask('finish-creatives', { hooks: hooks.map((hook) => hook.id) }), { tone: 'primary', disabled: busy, busy: state.busy.has('run:finish-creatives') })],
  });
}

/**
 * What the brain says at the top of the page. Before anything is filmed, which scene it would film first; after, what
 * the videos scored and whether it would launch them. Scenes not filmed never hold the owner back from launching.
 */
function guide(plan, creative, { busy, canChat, canPlan, made, due, ticked, planning }) {
  const now = working(plan, creative, { made, ticked, planning });
  if (now) return now;
  if (askedHere()) return askedBox(askedHere());
  const { judge, panel: work } = state.data;
  const pay = (about, quietly = false) => filmBill(creative, { busy, due, ticked, about: about.map((hook) => hook.id), quietly });
  const left = toFinish(due);
  const drawing = cloud() ? lastTry(left.length > 0) : work?.job?.kind === 'drafts' ? h('span', { class: 'fine film-drawing' }, h('span', { class: 'spin' }), 'Drawing the free sketches. They appear below as they come.') : null;
  // With ads that run, or ran, a video goes beside them from here: the one the opinion would bet on, else the first that waits.
  const best = bestJudged(judge)?.hook;
  const adding = toAdd(best ? [best] : []) ?? toAdd();
  const launch = (label, tone) => (adding ? offerButton('add', adding, 'create', tone ?? null) : tone ? button(label, () => go('launch'), { tone }) : quiet(label, () => go('launch')));
  const asking = adding ? offerAsk('create') : null;

  // The price of another scene stays quiet beside it, and only when they ticked one (tickedScenes).
  const beside = pay([], true);
  if (left.length) return toBeFinished(plan, creative, left, { drawing, pay: beside });
  const coming = comingFilms(due);
  if (coming.length) return toCome(plan, coming, { drawing, pay: beside });
  const bare = due.filter((hook) => !hook.off && !isDrawn(hook.id));
  if (bare.length && !ticked.length && !toFilm(due).length) return toBeDrawn(plan, bare, { drawing, busy });

  // A video that was made and whose scene or finish changed since: the new one first, with what changed and its price.
  const again = changedScenes(toFilm(due));
  if (again.length) {
    const news = newsOf(again, creative);
    const one = again.length === 1;
    const free = again.every((hook) => isFilmed(hook.id));
    const why = free ? `${one ? 'Its scene is' : 'Their scenes are'} filmed already: only what is drawn over ${one ? 'it' : 'them'} changed.` : `${one ? 'It is' : 'What changed in a scene is'} filmed from the start, so the people and the voices come out a little different.`;
    // No mark here: the last one was given to the video as it was before this change.
    return guideBox({
      head: one ? `${called(plan, again[0].id)} is ready to ${free ? 'finish' : 'film'} again.` : 'A new round is ready.',
      lines: [news.length ? points(plan, news) : why, drawing],
      actions: made.length ? [launch(made.length === 1 ? 'Launch the one that is made' : 'Launch the ones that are made')] : [],
      asking,
      // The owner may have ticked another scene altogether: this is then not what the box is about.
      foot: pay(again, ticked.length > 0 && !ticked.some((hook) => again.includes(hook))),
    });
  }

  // What is filmed is running: the next one is a scene already written, or new ones.
  if (areRunning()) {
    const more = ticked.length > 0;
    return nextOnes(creative, { canPlan, made, left: more, extra: drawing, foot: more ? pay([]) : null });
  }

  if (made.length && judge?.versions?.length) return judged(plan, creative, { busy, canChat, launch, drawing, foot: pay([], true), adding, asking });
  if (made.length) return guideBox({ head: made.length > 1 ? 'Your videos are made.' : 'Your video is made.', lines: [`Watch it below with the sound on, then ${adding ? 'add it to your ads' : 'go on to the launch'}.`, addFailed(), drawing], asking, actions: [launch('Go to Launch', 'primary'), opinion({ busy })], foot: pay([], true) });

  const on = plan.hooks.filter((hook) => !hook.off);
  if (!on.length) return guideBox({ head: 'Every scene is left out.', lines: ['Put one back below, or tell me what you want instead.', drawing] });
  // One cut off while fal filmed it comes before any other: its film may be there, and paid.
  const held = ticked.find((hook) => isHeld(creative, hook.id));
  if (held) return guideBox({ head: `I would bring ${called(plan, held.id)} first.`, lines: [drawing], foot: pay([held]) });
  const first = toFilm(due)[0] ?? due[0] ?? on[0];
  return guideBox({
    head: on.length > 1 ? `I wrote ${on.length} little scenes. I would film ${called(plan, first.id)} first.` : `I wrote a little scene: ${called(plan, first.id)}.`,
    lines: [plan.concept ? h('span', { class: 'clamp3 film-note', title: plan.concept }, rich(plainNames(plan, plan.concept))) : null, drawing],
    foot: pay([first]),
  });
}

/** The second opinion, offered beside the launch: on one's own computer the page asks for it by itself (create.js judgeByItself). */
const opinion = ({ busy }) => (cloud() ? button('Get a second opinion · free', () => startTask('judge-creatives'), { tone: 'sm', disabled: busy, busy: state.busy.has('run:judge-creatives') }) : null);

// ------------------------------------------------------------ the scenes

/** The picture of a scene, to press and play: its video, else its free sketch, else a note that it is being drawn. */
function filmMedia(name, shown, { drawing, filming }) {
  if (shown.kind === 'none') return h('div', { class: 'ver-media is-none' }, h('span', null, drawing ? 'Drawing the sketch…' : 'No sketch yet'));
  // A draft cut from the film itself (its captions or cards changed) is no sketch any more.
  const sketch = shown.draft?.sketch !== false;
  const word = shown.kind === 'video' ? 'Filmed' : filming ? filming : drawing ? 'Drawing again…' : shown.kind === 'old' ? 'Changed since' : sketch ? 'Free sketch' : 'Free preview';
  return h(
    'button',
    { class: `ver-media is-${shown.kind}`, type: 'button', 'aria-label': `Play ${name}${shown.kind === 'video' ? '' : ', free sketch'}`, onclick: () => openPlayer(shown.src, name) },
    h('img', { src: shown.pic, alt: '', decoding: 'async' }),
    h('span', { class: `ver-tag is-${shown.kind}` }, word),
    h('span', { class: 'cut-go', 'aria-hidden': 'true' }, 'Play')
  );
}

/** Whether a scene is being sketched right now, and what a make at work is doing with it, in a word. */
const workOn = (creative, hook) => (cloud() ? workOnline(creative, hook) : {
  drawing: state.data.panel?.job?.kind === 'drafts' && state.data.panel.job.hooks.includes(hook.id),
  filming: state.data.active_run?.task === 'make-creatives' && creative.production?.status === 'running' && (creative.production.hooks ?? []).includes(hook.id) ? (isFilmed(hook.id) ? 'Finishing…' : 'Filming…') : null,
});

/** The same on the web, where a make only films: what comes before and after it is work of its own. */
function workOnline(creative, hook) {
  const task = state.data.active_run?.task;
  const waits = toFinish().includes(hook);
  // An agent edits one at a time, the first that waits.
  if (waits) return { drawing: false, filming: task === 'finish-creatives' && (drawsItself() || toFinish()[0] === hook) ? editing().doing : editing().todo };
  if (task !== 'make-creatives' && comingFilms().includes(hook)) return { drawing: false, filming: 'Still at fal' };
  return { drawing: task === 'finish-creatives' && !toFinish().length && !isDrawn(hook.id), filming: task === 'make-creatives' && creative.production?.status === 'running' && (creative.production.hooks ?? []).includes(hook.id) ? 'Filming…' : null };
}

/** One scene as a card: its picture to play, its name, its first line, and its tick with the price, or its download. */
function filmCard(plan, hook, creative, { busy, due, ticked, several }) {
  // On the web a tick only films: a scene that is filmed, or has no sketch yet, is the agent's.
  const mine = !cloud() || due.includes(hook);
  const name = versionName(plan, hook.id);
  const shown = shownOf(hook, creative);
  const made = shown.kind === 'video';
  const on = panelIs('detail') && state.forms.review_hook === hook.id;
  const detail = () => {
    state.forms.create_panel = on ? null : 'detail';
    state.forms.review_hook = hook.id;
    render();
    if (!on) requestAnimationFrame(() => document.getElementById('create-panel')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  };
  const cost = costOf(creative, hook.id);
  const foot = [
    made ? h('a', { class: 'link-btn', href: `/creative/${hook.id}.mp4?download=1`, download: `ad-${hook.id}.mp4` }, 'Download') : null,
    hook.off ? quiet('Put it back', () => changePlan({ hook: { id: hook.id, off: false } }), { disabled: busy || state.busy.has('plan') }) : null,
    !made && !hook.off && several && mine ? h('label', { class: 'vcard-tick' }, h('input', { type: 'checkbox', 'data-key': `film_${hook.id}`, checked: ticked.includes(hook), disabled: busy, onchange: tick(due, hook.id) }), h('span', null, cost ? `Film it · ${price(cost)}` : 'Finish it · free')) : null,
  ];
  return h(
    'li',
    { class: `vcard ${hook.off ? 'is-off' : ''} ${made ? 'is-made' : ''} ${on ? 'on' : ''}` },
    filmMedia(name, shown, workOn(creative, hook)),
    h(
      'div',
      { class: 'vcard-text' },
      h('p', { class: 'vcard-name' }, h('strong', null, name), hook.off ? h('span', { class: 'tag' }, 'Left out') : null),
      h('p', { class: 'vcard-say clamp3', title: hook.say }, `“${hook.say}”`),
      h('p', { class: 'vcard-foot' }, foot, quiet(on ? 'Hide details' : 'Details', detail, { 'aria-expanded': String(on) }))
    )
  );
}

/**
 * Why a scene still has no sketch of it as it is now, once nothing is drawing one: the way to ask for it again. It goes
 * by the scenes and not by how the last drawing ended, which may have been of another one.
 */
function undrawn(plan, creative, busy) {
  const { job, last } = state.data.panel ?? {};
  if (cloud() || busy || job || ['drafts', 'drafts:auto'].some((key) => state.busy.has(key)) || last?.kind !== 'drafts' || last.status === 'stopped') return null;
  if (creative.problems?.length || !plan.hooks.some((hook) => ['none', 'old'].includes(shownOf(hook, creative).kind))) return null;
  return h('p', { class: 'fine bad-text' }, `A sketch could not be drawn${last.status === 'failed' ? `: ${last.error}` : '.'} `, quiet('Try again', () => cutDrafts()));
}

/** What the dolls are, said once over the cards while any of them shows a sketch; under them, what TikTok says of a made one. */
function scenes(plan, creative, { busy, due, ticked, planning }) {
  const made = currentVideos();
  const several = plan.hooks.filter((hook) => !hook.off).length > 1;
  // On the web a filmed one shows its sketch until the agent has finished it, and one that was not drawn yet shows none.
  const waits = cloud() ? toFinish() : [];
  const sketched = plan.hooks.some((hook) => {
    const { kind, draft } = shownOf(hook, creative);
    return kind !== 'video' && draft?.sketch !== false && (!cloud() || (Boolean(draft) && !waits.includes(hook)));
  });
  return h(
    'section',
    { class: 'previews', 'aria-label': 'The scenes' },
    sketched ? h('p', { class: 'film-what' }, made.length || waits.length ? 'The others are free sketches. When one is filmed, its dolls become real people.' : 'These are free sketches. When a scene is filmed, the dolls become real people.') : null,
    h('ul', { class: 'vcards films' }, plan.hooks.map((hook) => filmCard(plan, hook, creative, { busy: busy || planning, due, ticked, several }))),
    undrawn(plan, creative, busy || planning),
    made.length ? h('p', { class: 'fine film-ai' }, `TikTok marks ${made.length === 1 ? 'it' : 'them'} as made with AI when you launch from here. If you post ${made.length === 1 ? 'it' : 'one'} yourself, turn on TikTok’s AI label.${plan.disclose ? ' The picture says so too.' : ''}`) : null
  );
}

// ------------------------------------------------------------ one scene in full

/** The script as the conversation it is: each turn under the name of who talks, "off camera" for a voice nobody sees. */
function conversation(hook) {
  const turns = [];
  for (const line of hook.lines ?? []) {
    if (turns.at(-1)?.who === line.who) turns.at(-1).said.push(line.say);
    else turns.push({ who: line.who, said: [line.say] });
  }
  const person = (id) => (hook.people ?? []).find((one) => one.id === id);
  const named = (id) => person(id)?.name ?? `${id[0].toUpperCase()}${id.slice(1)}`.replace(/-/g, ' ');
  return h(
    'ol',
    { class: 'talk' },
    turns.map((turn) => h('li', null, h('span', { class: 'talk-who' }, named(turn.who), person(turn.who)?.unseen ? h('span', { class: 'talk-off' }, 'off camera') : null), h('div', { class: 'talk-said' }, turn.said.map((text) => h('p', null, text)))))
  );
}

/** Which ad a scene is built like: one of theirs, with the way to it, or one of the owner's own that ran. */
function builtLike(hook) {
  const theirs = adById(hook.follows);
  if (theirs) return h('p', { class: 'fine' }, `Built like ${competitorName(theirs)}’s ad. `, theirs.source_url ? link(theirs.source_url, 'See their ad ↗', 'link-btn') : null);
  const ours = hook.follows ? state.data.launch.launch?.ads?.[hook.follows] : null;
  if (!ours) return null;
  const name = state.data.results.results?.rows?.find((row) => row.hook === hook.follows)?.label ?? ours.label ?? ours.name ?? hook.follows;
  return h('p', { class: 'fine' }, `Built like your ad “${name}”. `, quiet('See how it did', () => go('improve')));
}

/**
 * Filming a scene again, or going back to the one there is. Neither pays: the scene is then due, ticked in the box at
 * the top with its price, and the way back stays until it is filmed. Not of a scene left out, which nothing films.
 */
function retake(hook, creative, { made, busy }) {
  if (hook.off) return null;
  const off = busy || state.busy.has('plan');
  if (made) {
    const again = async () => {
      if (await changePlan({ retake: `take:${hook.id}` }, 'Ready to film again. Approve its price at the top.')) {
        state.forms.film_ticks = [hook.id];
        render();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    };
    return h('p', { class: 'film-again' }, quiet(`Film it again · ${price(creative.films?.[hook.id]?.usd ?? 0)}`, again, { disabled: off }), h('span', { class: 'fine' }, 'The same scene, another take. You approve it at the top.'));
  }
  return creative.films?.[hook.id]?.earlier ? h('p', { class: 'film-again' }, quiet('Keep the one that is filmed', () => changePlan({ undo: `take:${hook.id}` }), { disabled: off })) : null;
}

function detail(plan, hook, creative, { busy }) {
  const name = versionName(plan, hook.id);
  const shown = shownOf(hook, creative);
  const made = shown.kind === 'video';
  // Of a finished video, the moments worth a second look before it is launched. A sketch is rough on purpose.
  const checks = made ? firstFindings(shown.check, 2).filter((finding) => ['fail', 'warn'].includes(finding.level)) : [];
  return h(
    'div',
    { class: 'review no-chat film-review' },
    h(
      'div',
      { class: 'review-media' },
      filmMedia(name, shown, workOn(creative, hook)),
      checks.length ? h('div', { class: 'ver-checks', 'aria-label': 'Worth a second look' }, checks.map((finding) => h('button', { class: `ver-check ${finding.level}`, type: 'button', title: finding.fix ?? null, onclick: () => openPlayer(shown.src, name, finding.at) }, Number.isFinite(finding.at) ? h('span', { class: 'timecode' }, clock(finding.at)) : null, h('span', null, finding.what)))) : null
    ),
    h(
      'div',
      { class: 'review-script' },
      h('div', { class: 'film-title' }, h('h3', null, name), hook.idea ? h('p', null, hook.idea) : null),
      conversation(hook),
      h(
        'dl',
        { class: 'kv tight create-facts' },
        plan.caption ? [h('dt', null, 'Caption'), h('dd', null, plan.caption, ' ', quiet('Copy', () => copyText(plan.caption, 'Caption copied.')))] : null,
        plan.landing_url ? [h('dt', null, 'Sends to'), h('dd', null, link(plan.landing_url, hostOf(plan.landing_url)))] : null
      ),
      builtLike(hook),
      retake(hook, creative, { made, busy })
    )
  );
}

// ------------------------------------------------------------ the page

export function films(plan, creative, { busy, canChat, canPlan, made, due, planning }) {
  // On the web, while something asked for here waits, there is no price to approve and so nothing to tick.
  const open = askedHere() ? [] : toFilm(due);
  const ticked = tickedScenes(open);
  const hook = plan.hooks.find((item) => item.id === state.forms.review_hook) ?? plan.hooks[0];
  // `made` is what can be launched; a scene left out still has its video, on its own card.
  const finished = currentVideos();
  const old = (creative.videos ?? []).filter((video) => !finished.includes(video));
  const paid = finished.length ? paidText(creative.production, creative.paid) : null;
  const more = (id, label) => quiet(label, showPanel(id), { class: `link-btn ${panelIs(id) ? 'on' : ''}`, 'aria-expanded': String(panelIs(id)) });
  return [
    guide(plan, creative, { busy, canChat, canPlan, made, due, ticked, planning }),
    made.length ? panel('judge', 'The second opinion', () => judgeBody({ busy, canChat })) : null,
    scenes(plan, creative, { busy, due: open, ticked, planning }),
    panel('detail', versionName(plan, hook.id), () => detail(plan, hook, creative, { busy }), { heading: false }),
    planning ? null : changeBox(plan, creative, { busy, canChat }),
    h('p', { class: 'create-foot' }, more('colour', 'Colour'), cloud() || creative.tools?.ok !== false ? more('again', 'Start again') : null, old.length ? more('earlier', `Earlier videos (${old.length})`) : null, finished.length && !cloud() ? quiet('Open the folder', () => openFolder('videos')) : null, paid ? h('span', { class: 'fine' }, paid) : null),
    panel('colour', 'The colour of the cards and the closing', () => colourBody(plan, busy)),
    panel('again', 'Start again', () => starts(creative, { canPlan, again: true })),
    old.length ? panel('earlier', 'Earlier videos', () => earlierBody(old)) : null,
  ];
}
