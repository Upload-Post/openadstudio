// Home: the one page that says what to do now. One card from nextAction(), the competitor ad beside
// ours once the research has found one, the steps already done as rows, and the research as one file.
// Nothing is charged, published or spent from here: where that is decided, the button opens the step.

import { adById, adIdeas, agents, anyOn, cloud, competitorName, copyText, drawsItself, filmedLike, followedAd, h, hostOf, isFilms, isLive, lastGood, launchNow, link, money, mostOf, nextAction, pauseAds, plural, render, runNotes, saveText, spentOf, startTask, state, steps, studied, toast, useChrome, versionName, videosInTest } from '../core.js';
import { doneRows, field, frame, nextCard, openFold, pair, runNow, tag, theirAd } from '../parts.js';
import { PROGRAMS, programOf } from '../programs.js';
import { lacksFor, linking, waysIn, welcome } from './agent.js';
import { markdown } from './brief.js';
import { how, isNew } from './how.js';

// On a phone their ad and ours are two small tiles side by side. Which size to draw is decided when the
// page is drawn, so it is drawn again when the window crosses that width.
const narrow = window.matchMedia('(max-width: 860px)');
narrow.addEventListener('change', () => render());

const quiet = (label, run) => h('button', { class: 'link-btn', type: 'button', onclick: run }, label);
/** Short facts in a row. The dot between them is drawn by the stylesheet, so each fact is its own piece. */
const facts = (cls, items) => h('p', { class: `${cls} dots` }, items.filter(Boolean).map((item) => h('span', null, item)));

/** One of our videos, played over the page. It lives outside the part that is redrawn, so it keeps playing while the page updates. */
function openPlayer(src, label) {
  const back = document.activeElement;
  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', onKey);
    back?.focus?.();
  };
  const onKey = (event) => {
    if (event.key === 'Escape') close();
  };
  const overlay = h(
    'div',
    {
      class: 'player',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': label,
      onclick: (event) => {
        if (event.target === overlay) close();
      },
    },
    h('div', { class: 'player-in' }, h('video', { src, controls: true, autoplay: true, playsinline: true }), h('button', { class: 'btn sm inv', type: 'button', onclick: close }, 'Close'))
  );
  document.body.append(overlay);
  document.addEventListener('keydown', onKey);
  overlay.querySelector('button').focus();
}

// ------------------------------------------------------------ first visit

let offered = false;

/** The website: the one thing to give before anything can start. Enter starts the research, like the button. */
function websiteField(start) {
  const input = h('input', {
    type: 'text',
    class: 'big home-url',
    'data-key': 'url',
    value: state.forms.url ?? '',
    placeholder: 'yourbusiness.com',
    inputmode: 'url',
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    'aria-label': 'Your website',
    oninput: (event) => {
      state.forms.url = event.target.value;
    },
    onkeydown: (event) => {
      if (event.key === 'Enter') start();
    },
  });
  // The first time the field is on screen the cursor is already in it. Not on a phone: that would open the keyboard over the page.
  if (!offered && !narrow.matches && !state.forms.url) {
    offered = true;
    requestAnimationFrame(() => {
      if (input.isConnected && document.activeElement === document.body) input.focus();
    });
  }
  return input;
}

/** Country, language and notes have sensible answers already: they are one line, and open in place when asked. */
function otherInputs() {
  const where = state.open.has('home-where');
  const notes = state.open.has('home-notes');
  const show = (id, key) => () => {
    state.open.add(id);
    render();
    requestAnimationFrame(() => document.querySelector(`[data-key="${key}"]`)?.focus());
  };
  const said = [state.forms.market, state.forms.language].map((value) => String(value ?? '').trim()).filter(Boolean);
  const line = [
    ...(where ? [] : [...said, quiet('Change', show('home-where', 'market'))]),
    notes ? null : quiet(String(state.forms.notes ?? '').trim() ? 'Edit notes' : 'Add notes', show('home-notes', 'notes')),
  ].filter(Boolean);
  return h(
    'div',
    { class: 'home-inputs' },
    line.length ? facts('home-quiet', line) : null,
    where ? h('div', { class: 'form-row' }, field('Country', 'market', { placeholder: 'United States' }), field('Ad language', 'language', { placeholder: 'English' })) : null,
    notes ? field('Notes (optional)', 'notes', { multiline: true, spellcheck: 'true', placeholder: 'Best customers, what you want to sell more of, claims you cannot make…' }) : null
  );
}

/** Whoever comes from the OpenAdStudio of their own computer has all of it done there. Their agent brings it, when it is one of that computer. */
const bringLine = () => drawsItself() && !agents().some((agent) => PROGRAMS[programOf(agent)]?.terminal) ? null : h('p', { class: 'fine next-fine' }, 'Used OpenAdStudio on your computer before? ', quiet('Bring your business here', () => startTask('bring-business')));

/** The ad search opens the ad libraries in the reader's own Chrome unless they untick it (core.js useChrome). */
const chromeBox = () =>
  h(
    'label',
    { class: 'optcheck' },
    h('input', {
      type: 'checkbox',
      'data-key': 'browser',
      checked: useChrome(),
      onchange: (event) => {
        state.forms.browser = event.target.checked;
      },
    }),
    h('span', null, 'Use my Chrome. ', h('span', { class: 'dim' }, 'Meta’s and TikTok’s ad libraries only open in a browser. Reads public pages only.'))
  );

// ------------------------------------------------------- their ad, ours

/** Before the research has found an ad: the two places where theirs and ours will stand. */
function emptyPair() {
  const el = pair(theirAd(null, { label: 'Their best ad' }), theirAd(null, { label: 'Your ad' }));
  el.classList.add('home-empty');
  return el;
}

/**
 * The competitor ad that stands beside ours. With a plan it is the ad that plan follows, even when another
 * one has been picked for the next plan: Home shows the ad in hand, and a new pick belongs to Create until it is planned.
 */
function theirs() {
  const { plan, model } = state.data.creative;
  if (isFilms(plan)) return filmedLike();
  if (!plan || model === undefined) return followedAd();
  if (!model) return null;
  if (model.gone) return { ad: null, label: 'Their ad', model };
  const ad = adById(model.ad_id);
  return ad ? { ad, label: model.source === 'derived' ? 'Their closest ad' : 'Their ad', model } : null;
}

/** Ours, as far as it has got: the first opening of the idea, the first version of the plan, then the video itself. */
function ourTile(ideas) {
  const { creative, results, workspace } = state.data;
  const plan = creative.plan;
  const videos = plan ? videosInTest() : [];
  if (videos.length) {
    // The version the numbers put ahead, once they name one; until then the first.
    const video = videos.find((item) => item.hook === results.results?.verdict?.winner) ?? videos[0];
    const version = versionName(plan, video.hook);
    const stamp = Date.parse(video.made_at) || 0;
    return h(
      'div',
      { class: 'home-video' },
      h(
        'button',
        { class: 'cut-play', type: 'button', 'aria-label': `Play your ad, ${version.toLowerCase()}`, onclick: () => openPlayer(`/creative/${video.hook}.mp4?v=${stamp}`, version) },
        h('img', { src: `/creative/${video.hook}.jpg?v=${stamp}`, alt: '', decoding: 'async' }),
        h('span', { class: 'home-yours' }, 'Yours'),
        h('span', { class: 'cut-go', 'aria-hidden': 'true' }, 'Play')
      ),
      // Whoever is seen or heard in it is generated. It is said under every video of ours.
      tag('AI-generated')
    );
  }
  if (isFilms(plan) && plan.hooks.length) {
    const scenes = plan.hooks.filter((hook) => !hook.off);
    const first = scenes[0] ?? plan.hooks[0];
    return frame(first.say, 'Yours', `${versionName(plan, first.id)}${scenes.length > 1 ? ` · 1 of ${scenes.length}` : ''}`);
  }
  if (plan?.hooks.length) return frame(plan.hooks[0].say, 'Yours', `Version 1 of ${plan.hooks.length}`);
  const idea = (state.forms.plan_test && ideas.find((item) => item.pattern_id === state.forms.plan_test)) || ideas[0];
  const openings = workspace.patterns?.patterns.find((pattern) => pattern.id === idea?.pattern_id)?.first_test?.hook_variants ?? [];
  return openings.length ? frame(openings[0], 'Yours', `Opening 1 of ${openings.length}`) : theirAd(null, { label: 'Your ad' });
}

/** Their ad and ours, side by side: the right half of the card from the moment the research has found the ads. */
function adPair(ideas, phone) {
  const followed = theirs();
  const source = /^https?:\/\//i.test(followed?.ad?.source_url ?? '') ? followed.ad.source_url : null;
  const their = followed?.ad
    ? theirAd(followed.ad, { label: followed.label, size: phone ? 'thumb' : 'full' })
    : followed?.model?.gone
      ? theirAd(null, { label: followed.label, source: followed.model.source_url })
      : null;
  // The small tile has no room for the words of the link, so on a phone the link stands under the two tiles.
  return [pair(their, ourTile(ideas)), phone && source ? h('p', { class: 'home-source' }, link(source, 'See their ad ↗', 'link-btn')) : null];
}

// ------------------------------------------------------------ done so far

/** One row per finished step, each with one fact. `action` is the card above: nothing it already says is said twice. */
function finished(action, researched) {
  const { workspace } = state.data;
  const { business, competitors, ads, patterns } = workspace;
  // On the web, until there is a business: who is signed in and the agent that is connected.
  const rows = cloud() && !business ? waysIn().filter(Boolean) : [];
  if (business) rows.push({ name: 'Your business', fact: business.angles?.length ? plural(business.angles.length, 'angle') : null, view: 'business' });
  const chosen = competitors.filter((item) => item.status === 'confirmed').length;
  if (chosen) rows.push({ name: 'Competitors', fact: `${chosen} chosen`, view: 'competitors' });
  if (researched) {
    const blocked = patterns.coverage?.filter((item) => item.status === 'blocked').length ?? 0;
    rows.push({ name: 'Winning ads', fact: plural(ads.length, studied()), view: 'ads', link: blocked ? { label: `${plural(blocked, 'source')} blocked`, run: () => openFold('sources', 'ads') } : null });
  }
  const videos = state.data.creative.plan ? videosInTest() : [];
  if (videos.length) rows.push({ name: 'Create', fact: plural(videos.length, 'video'), view: 'create' });
  // The launch, once its ads have been on.
  const made = launchNow();
  const count = Object.keys(made?.ads ?? {}).length;
  if (made && count && (made.status === 'live' || made.live_since)) {
    const spending = anyOn(made);
    const spent = spentOf(made);
    const cash = (value) => money(value, made.account?.currency, true);
    const upTo = spending || spent === null ? `up to ${cash(mostOf(made))}` : `${cash(spent)} spent`;
    rows.push({
      name: 'Launch',
      // When the card already says the ads and the amount, the row does not say them again.
      // Two facts, the dot between them drawn by the stylesheet.
      fact: String(action.line ?? '').includes(upTo) ? null : h('span', { class: 'dots' }, h('span', null, plural(count, 'ad')), h('span', null, upTo)),
      view: 'launch',
      // One 'Live' on the page and one way to pause: when the card carries them, the row does not.
      mark: spending && action.tone !== 'live' ? 'live' : null,
      link: isLive(made) && !(action.links ?? []).some((item) => item.label === 'Pause the ads') ? { label: 'Pause the ads', run: () => pauseAds(), busy: 'launch:pause' } : null,
    });
  }
  return rows;
}

/** The whole research as one document, to keep or to hand to someone. */
function briefLinks(ideas, action) {
  const { workspace } = state.data;
  if (!workspace.business) return null;
  const name = workspace.business.name ?? hostOf(workspace.inputs?.url ?? '');
  const file = `ad-brief-${String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'openadstudio'}.md`;
  const text = () => {
    // Newest step first, as the document opens with the latest finding.
    const notes = [...steps()].reverse().map((step) => runNotes(lastGood(step.task)?.summary));
    const first = adById(ideas[0]?.ad_id);
    const url = /^https?:\/\//i.test(first?.source_url ?? '') ? first.source_url : null;
    return markdown(workspace, ideas, notes, first ? { name: competitorName(first), url } : null);
  };
  return facts('home-foot', [
    quiet('Download the brief', () => saveText(file, text())),
    // A card with a command, or with what to tell the agent, has a 'Copy' of its own: two on one page would not say which is which.
    action.command || action.say ? null : quiet('Copy', () => copyText(text(), 'Brief copied.')),
  ]);
}

// ------------------------------------------------------------------ page

export function home() {
  const { workspace } = state.data;
  // Whoever is new is told what this is before anything is asked of them.
  if (isNew()) return how();
  const next = nextAction();
  if (linking(next)) return welcome(next);
  const ideas = adIdeas();
  const researched = ideas.length > 0 && Boolean(workspace.patterns?.patterns.length);
  const phone = narrow.matches;
  const form = next.form === 'website';

  // An empty field starts nothing: the cursor goes to it instead of asking the server to say so.
  const start = () => {
    if (String(state.forms.url ?? '').trim()) return next.button.run();
    toast('Add your website first.', true);
    render();
    requestAnimationFrame(() => document.querySelector('[data-key="url"]')?.focus());
  };
  let action = form ? { ...next, button: { ...next.button, run: start } } : next;
  // A line Claude Code wrote (the review) can run long: the card keeps its first twelve words, the rest is
  // the hover title here and the whole review on Improve.
  const said = action.clamp ? String(action.line ?? '').split(/\s+/).filter(Boolean) : [];
  if (said.length > 12) action = { ...action, line: `${said.slice(0, 12).join(' ').replace(/[,;:.]$/, '')}…` };

  const card = nextCard(action, {
    size: 'hero',
    // Their ad beside ours once there is one; before that, on a desktop, the two places where they will stand.
    // On the web ours may be written with none of theirs on file.
    aside: researched || (cloud() && state.data.creative.plan) ? adPair(ideas, phone) : phone ? null : emptyPair(),
    lead: form ? websiteField(start) : null,
    // While a run works, the card shows it working: the step it is on and its last few, so the wait never looks stopped.
    // What the agent is asked to draw or finish says there what its computer lacks for it.
    body: action.chrome ? chromeBox() : action.tone === 'live' && action.run ? runNow(action.run) : action.say ? lacksFor(action.asked?.task ?? 'finish-creatives') : null,
  });
  // Home has no title of its own: the title of the card is the title of the page.
  const title = card.querySelector('.next-title');
  if (title) title.replaceWith(h('h1', { class: title.className }, ...title.childNodes));
  if (said.length > 12) card.querySelector('.next-line')?.setAttribute('title', next.line);
  if (form) card.querySelector('.next-actions')?.after(otherInputs());
  // Only for whoever the ads are of: a business that comes brings its ads and films with it.
  const bring = form && cloud() && !cloud().guest ? bringLine() : null;
  if (bring) card.querySelector('.next-main')?.append(bring);

  const { business, inputs } = workspace;
  const rows = finished(action, researched);
  return h(
    'div',
    { class: 'page home' },
    // Whose ads these are. On the first visit the field says it.
    // The name is in the rail on a desktop; it is said here only where the rail leaves it out. Country and
    // language are said while the first research runs on them; after that they live on Your business.
    !form && (business || inputs?.url) ? facts('home-where', [business?.name ? h('strong', { class: 'home-name' }, business.name) : null, inputs?.url ? link(inputs.url, hostOf(inputs.url)) : null, business ? null : inputs?.market, business ? null : inputs?.language]) : null,
    card,
    rows.length ? h('section', { class: 'home-done', 'aria-labelledby': 'home-done' }, h('h2', { class: 'home-done-label', id: 'home-done' }, 'Done so far'), doneRows(rows)) : null,
    researched ? briefLinks(ideas, action) : null
  );
}
