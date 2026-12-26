// Step 3: the ads competitors keep running, as tiles to follow. One click on 'Make mine like this'
// leads to Create; the long research (steps, patterns, sources, what was not verified) stays behind
// closed rows and the second tab.

import { BUSY, adById, adIdeas, adNetwork, addTheirVideo, agentName, cannotRun, cloud, fetchTheirVideo, filmedLike, removeTheirVideo, follow, h, ideaFor, isFilms, lastGood, likeThis, lockFor, nextAction, plural, render, rich, startTask, state, steps, useChrome, versionName, words } from '../core.js';
import { button, capped, evidence, foldRow, frame, locked, nextCard, openFold, pageHead, pair, tabBar, tag, theirAd } from '../parts.js';

const SOURCE_LABEL = {
  meta_ad_library: 'Meta Ad Library',
  tiktok_ad_library: 'TikTok ad library',
  tiktok_top_ads: 'TikTok Top Ads',
  google_ads_transparency: 'Google Ads Transparency',
  organic: 'Organic videos',
  other: 'Published breakdowns',
};
const LIBRARIES = ['meta_ad_library', 'tiktok_ad_library', 'tiktok_top_ads', 'google_ads_transparency'];
const STATUS_WORD = { ok: 'Read', partial: 'Partly read', blocked: 'Blocked', skipped: 'Skipped' };

// One row of tiles before 'Show all': four fit the page's word budget with everything a tile must say.
const FIRST_ROW = 4;

/**
 * The research records an opening line with where it came from, as in
 * "Title: 'Ten commands' (spoken opening not seen)". The line itself is the
 * headline of the ad; what it is and the caveat are shown next to it, never dropped.
 */
export function hookParts(text) {
  const match = String(text ?? '').trim().match(/^(?:([A-Za-z][A-Za-z ]{2,24}):\s*)?['"‘“]([\s\S]+)['"’”]\s*(?:\(([^()]+)\))?$/);
  if (!match) return { kind: null, line: String(text ?? '').trim(), note: null };
  return { kind: match[1] ?? null, line: match[2].trim(), note: match[3] ?? null };
}

/** Where the opening line came from, when it is not what the ad says out loud. */
function hookSource(text) {
  const hook = hookParts(text);
  if (!hook.kind && !hook.note) return null;
  const from = hook.kind ? `From the ${hook.kind.split(' ')[0].toLowerCase()}` : null;
  const note = hook.note ? `${hook.note[0].toUpperCase()}${hook.note.slice(1)}` : null;
  return `${[from, note].filter(Boolean).join('. ')}.`;
}

const BEAT = { hook: 'Hook', problem: 'Problem', agitation: 'Agitation', solution: 'Solution', demo: 'Demo', proof: 'Proof', offer: 'Offer', cta: 'Call to action' };
const beatName = (beat) => BEAT[beat] ?? `${words(beat)[0]?.toUpperCase() ?? ''}${words(beat).slice(1)}`;

// ------------------------------------------------------------ which ad where

/** The ad the plan on file follows, whatever is being picked for the next one. Null with no plan, or when that ad is gone. */
function planAd() {
  const { plan, model } = state.data.creative;
  if (!plan) return null;
  if (isFilms(plan)) return filmedLike()?.ad ?? null;
  // A server that does not say it yet: the strongest ad behind the plan's idea, which is what it will say.
  if (model === undefined) return adById(adIdeas().find((idea) => idea.pattern_id === plan.test?.pattern_id)?.ad_id);
  return model && !model.gone ? adById(model.ad_id) : null;
}

/** The ad behind each idea, in the order the server offers the ideas. */
const picks = () => adIdeas().map((idea) => idea.ad_id).filter(Boolean);

/**
 * The ads in the order they are shown: the one ours follows, then the ad behind each idea in the
 * server's order, then the rest as the server lists them. Nothing is sorted here.
 */
function inOrder(list) {
  const lead = [...new Set([planAd()?.id, ...picks()].filter(Boolean))].map((id) => list.find((ad) => ad.id === id)).filter(Boolean);
  return [...lead, ...list.filter((ad) => !lead.includes(ad))];
}

/** Nothing shows how it did, and no idea is built on it: such an ad waits in its own closed row. */
const unproven = (ad) => ad.winner_signal.level === 'unknown' && ad.id !== planAd()?.id && !likeThis(ad.id).length && !picks().includes(ad.id);

/** Opens the ads page on one pattern. */
export function openPattern(id) {
  state.adsTab = 'patterns';
  openFold(`pattern-${id}`, 'ads');
}

/** Opens one ad in place of its tile. One at a time: the page stays a grid with one thing to read. */
function openAd(id) {
  for (const key of [...state.open]) if (key.startsWith('ad-')) state.open.delete(key);
  state.open.add(`ad-${id}`);
  render();
  const panel = document.getElementById(`ad-${id}`);
  panel?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  panel?.querySelector('.adlib-close')?.focus({ preventScroll: true });
}

function closeAd(id) {
  state.open.delete(`ad-${id}`);
  render();
  document.querySelector(`#ad-${CSS.escape(id)} button.their-box`)?.focus({ preventScroll: true });
}

/** Opens one ad on the Ads tab, wherever the reader is and wherever the ad sits. */
function showAd(id) {
  const ad = adById(id);
  if (!ad) return;
  state.adsTab = 'library';
  state.adsFilter = 'all';
  if (unproven(ad)) state.open.add('ads-unproven');
  else if (inOrder(state.data.workspace.ads).filter((item) => !unproven(item)).indexOf(ad) >= FIRST_ROW) state.open.add('ads-all');
  openAd(id);
}

/** Whether it opens the reader's Chrome is theirs to say only where it is this computer's: on the web the agent has a browser of its own, or none. */
const search = (browser) => startTask('research-ads', cloud() ? {} : { browser });

/** The Chrome choice: ticked unless the owner unticks it (core.js useChrome), and it says what it is for. */
function chromeBox() {
  return h(
    'label',
    { class: 'optcheck' },
    h('input', {
      type: 'checkbox',
      'data-key': 'browser',
      checked: useChrome(),
      onchange: (event) => {
        state.forms.browser = event.target.checked;
        render();
      },
    }),
    h('span', null, 'Use my Chrome. ', h('span', { class: 'dim' }, 'Meta’s and TikTok’s ad libraries only open in a browser. Reads public pages only.'))
  );
}

// ------------------------------------------------------------------ warning

/**
 * What stands behind the ads, in one line and only when it matters: ad libraries that could not be
 * read, ads that no library confirms, or tiles with no picture. `canSearch` says whether the way to
 * fix it can be offered right now.
 */
function warning(patterns, list, canBrowse, canSearch) {
  const libraries = patterns.coverage.filter((item) => LIBRARIES.includes(item.source));
  const blocked = libraries.filter((item) => item.status === 'blocked').length;
  const read = libraries.some((item) => item.status === 'ok' || item.status === 'partial');
  const paid = list.some((ad) => LIBRARIES.includes(ad.source));
  const busy = state.busy.has('run:research-ads');
  const retry = blocked && canSearch && (canBrowse || cloud()) ? button(cloud() ? 'Search again' : 'Retry with my Chrome', () => search(true), { tone: 'sm', busy }) : null;
  const sources = h('button', { class: 'link-btn', type: 'button', onclick: () => openFold('ads-sources') }, 'Sources');
  const line = (text, ...more) => h('div', { class: 'adlib-warn' }, h('p', { class: 'warn-text' }, text), ...more);

  if (list.length && !paid) return line(read ? 'None is confirmed as a paid ad.' : 'No ad library could be read. None is confirmed as a paid ad.', retry, sources);
  if (blocked) return line(`${blocked} of ${libraries.length} ad libraries blocked.${cloud() ? ` They only open in a browser: with one connected, ${agentName()} can read them.` : ''}`, retry, sources);
  // Nothing is blocked, the tiles just have their words: a search with the browser on notes the pictures.
  if (list.length && !list.some((ad) => ad.poster) && canBrowse && canSearch) return line('No pictures of their ads yet.', button('Get pictures with my Chrome', () => search(true), { tone: 'sm', busy }));
  return null;
}

// ---------------------------------------------------------------------- ads

/** Which tile says something about itself: the one ours follows, or the first pick while nothing is planned. */
function marks() {
  return { mine: planAd()?.id ?? null, first: state.data.creative.plan ? null : (picks()[0] ?? null) };
}

const markOf = (ad, mark) => (mark.mine === ad.id || likeThis(ad.id).length ? tag('Your ad follows this') : mark.first === ad.id ? tag('First pick') : null);

/** 'Make mine like this', or nothing for an ad that belongs to no idea: there is nothing to plan from. */
function makeMine(ad, tone = 'sm') {
  const idea = ideaFor(ad.id);
  return idea ? button('Make mine like this', () => follow(ad.id, idea.pattern_id), { tone }) : null;
}

/** One ad in the grid: their tile, and the way to make ours like it. Opened, the panel takes its place. */
function adCell(ad, mark) {
  if (state.open.has(`ad-${ad.id}`)) return adOpen(ad, mark);
  // The page is about their ads, so a tile is labelled only when there is something to say about it.
  const tile = theirAd(ad, { label: markOf(ad, mark) ?? '', size: 'small', onclick: () => openAd(ad.id) });
  // The button sits in the tile's own foot, first, so the eye goes from their ad straight to it.
  const mine = makeMine(ad);
  if (mine) tile.querySelector('.their-links')?.prepend(mine);
  return h('div', { class: 'adlib-cell', id: `ad-${ad.id}` }, tile);
}

/** The computer's file picker for one video. The input lives outside the redrawn page, so a redraw cannot lose the choice. */
let chooser = null;
function chooseVideo(then) {
  chooser?.remove();
  chooser = h('input', {
    type: 'file',
    accept: 'video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm',
    hidden: true,
    onchange: (event) => {
      const [file] = event.target.files;
      event.target.remove();
      if (file) then(file);
    },
  });
  document.body.append(chooser);
  chooser.click();
}

/**
 * Their video itself, in an opened ad: whether it is on this computer for the brain to take in before it writes an
 * ad that follows this one, and the one way to have it. OpenAdStudio gets an ad of Meta's library by itself; TikTok does
 * not hand its videos to OpenAdStudio, so there the owner adds the file.
 */
function theirVideoBox(ad) {
  // On the web there is no such thing: the agent takes in what the research noted.
  if (ad.media_type === 'image' || !ad.video || cloud()) return null;
  const busy = state.busy.has(`their:${ad.id}`);
  const add = () => chooseVideo((file) => addTheirVideo(ad.id, file));
  if (ad.video.on_file) {
    return h('div', null, h('h4', null, 'Their video'), h('p', null, 'On this computer. The brain takes the ad itself in before it writes or changes yours.'), h('div', { class: 'actions' }, button('Remove it', () => removeTheirVideo(ad.id), { tone: 'sm', busy })));
  }
  const why = ad.video.fetch ? 'Not on this computer yet. With it the brain takes in the ad itself, not only notes about it.' : `${adNetwork(ad)?.name === 'TikTok' ? 'TikTok does not hand this video to OpenAdStudio.' : 'OpenAdStudio cannot get this video by itself.'} Add the file and the brain takes in the ad itself, not only notes about it.`;
  return h('div', null, h('h4', null, 'Their video'), h('p', null, why), h('div', { class: 'actions' }, ad.video.fetch ? button('Get their video', () => fetchTheirVideo(ad.id), { tone: 'sm', busy }) : null, button('Add the file', add, { tone: 'sm', disabled: busy })));
}

const noted = (label, text) => (text ? h('p', null, h('b', { class: 'lbl' }, label), rich(text)) : null);

/** One ad opened, across the whole grid: their tile (with ours beside it when ours follows it), how it goes and why it counts. */
function adOpen(ad, mark) {
  const { plan, model } = state.data.creative;
  // Of filmed scenes each may follow an ad of its own: ours beside theirs is the one built like it.
  const film = likeThis(ad.id)[0] ?? null;
  const mine = mark.mine === ad.id || Boolean(film);
  // 'Their closest ad' when the plan was not written from it: it was worked out afterwards.
  const tile = theirAd(ad, { label: mine && model?.source === 'derived' ? 'Their closest ad' : 'Their ad', size: 'full' });
  const ours = film ? frame(film.say, 'Yours', versionName(plan, film.id)) : mine && plan?.hooks?.[0]?.say ? frame(plan.hooks[0].say, 'Yours', `Version 1 of ${plan.hooks.length}`) : null;
  const timed = ad.structure.some((beat) => beat.seconds);
  const from = hookSource(ad.hook.text);
  // A call to action that is already one of the steps is not said twice.
  const cta = ad.structure.some((beat) => beat.beat === 'cta') ? null : ad.cta;
  const notes = [ad.why_it_works, ad.script_summary, ad.hook.visual, from, cta].some(Boolean);
  return h(
    'article',
    { class: 'adlib-open', id: `ad-${ad.id}` },
    h('div', { class: 'adlib-open-top' }, markOf(ad, mark), button('Close', () => closeAd(ad.id), { tone: 'sm adlib-close' })),
    h('div', { class: 'adlib-open-left' }, ours ? pair(tile, ours) : tile),
    h(
      'div',
      { class: 'adlib-open-right' },
      ad.structure.length
        ? h(
            'div',
            null,
            h('h4', null, 'Step by step'),
            h('ol', { class: `beats ${timed ? 'timed' : 'counted'}` }, ad.structure.map((beat) => h('li', null, timed ? h('span', { class: 'beat-n' }, beat.seconds ? `${beat.seconds}s` : '') : null, h('span', null, h('b', null, beatName(beat.beat)), ' ', rich(beat.description)))))
          )
        : null,
      ad.reusable_skeleton ? h('div', null, h('h4', null, 'What to reuse'), h('p', null, rich(ad.reusable_skeleton))) : null,
      h('div', null, h('h4', null, 'Why it counts'), h('p', null, evidence(ad.winner_signal.level, null, { word: true })), ad.winner_signal.evidence ? h('p', null, rich(ad.winner_signal.evidence)) : null),
      theirVideoBox(ad),
      ideaFor(ad.id) ? h('div', { class: 'actions' }, makeMine(ad, '')) : null
    ),
    notes
      ? foldRow(`notes-ad-${ad.id}`, 'Full notes', null, () => [
          noted('Why it works', ad.why_it_works),
          noted('Script', ad.script_summary),
          ad.hook.visual || from ? h('p', null, h('b', { class: 'lbl' }, 'Opening shot'), ad.hook.visual ? rich(ad.hook.visual) : null, from ? h('span', { class: 'dim' }, ad.hook.visual ? ` ${from}` : from) : null) : null,
          noted('Call to action', cta),
        ])
      : null
  );
}

const grid = (items, mark) => h('div', { class: 'adlib' }, items.map((ad) => adCell(ad, mark)));

const NETWORK = 'net:';

/** Whether an ad passes the chip that is on: a network's chip ('net:TikTok') or a competitor's. */
const passes = (ad, filter) => filter === 'all' || (filter.startsWith(NETWORK) ? adNetwork(ad)?.name === filter.slice(NETWORK.length) : ad.competitor_id === filter);

/**
 * The chips over the ads: where they ran first (TikTok before the others, only when they ran in more than
 * one place), then every competitor with ads on file, in the order the server lists the competitors. An ad
 * of nobody on that list (another company's, read from TikTok's ranking) is found by its network's chip.
 */
function chips(list, competitors) {
  const ids = [...new Set(list.map((ad) => ad.competitor_id).filter(Boolean))];
  const known = competitors.filter((item) => ids.includes(item.id));
  const theirs = [...known.map((item) => [item.id, item.name]), ...ids.filter((id) => !known.some((item) => item.id === id)).map((id) => [id, id])];
  const names = [...new Set(list.map((ad) => adNetwork(ad)?.name).filter(Boolean))].sort((a, b) => Number(b === 'TikTok') - Number(a === 'TikTok'));
  const groups = [...(names.length > 1 ? names.map((name) => [`${NETWORK}${name}`, name]) : []), ...theirs];
  if (groups.length < 2) return { filter: 'all', bar: null };
  const filter = groups.some(([id]) => id === state.adsFilter) ? state.adsFilter : 'all';
  const pick = (id) => {
    state.adsFilter = id;
    render();
  };
  return {
    filter,
    bar: h(
      'div',
      { class: 'filters', role: 'group', 'aria-label': 'Filter the ads' },
      h('button', { type: 'button', class: filter === 'all' ? 'on' : '', 'aria-pressed': String(filter === 'all'), onclick: () => pick('all') }, 'All'),
      groups.map(([id, name]) => h('button', { type: 'button', class: filter === id ? 'on' : '', 'aria-pressed': String(filter === id), onclick: () => pick(id) }, `${name} ${list.filter((ad) => passes(ad, id)).length}`))
    ),
  };
}

// ----------------------------------------------------------------- patterns

/** The patterns in the order the server offers the ideas built on them; one with no idea comes after. */
function patternsInOrder(patterns) {
  const lead = [...new Set(adIdeas().map((idea) => idea.pattern_id))].map((id) => patterns.find((pattern) => pattern.id === id)).filter(Boolean);
  return [...lead, ...patterns.filter((pattern) => !lead.includes(pattern))];
}

function patternRow(pattern) {
  const idea = adIdeas().find((item) => item.pattern_id === pattern.id) ?? null;
  // The strongest ad first, as the server names it; the others as the research listed them.
  const seen = [...new Set([idea?.ad_id, ...pattern.seen_in].filter(Boolean))].map((id) => adById(id)).filter(Boolean);
  const hooks = pattern.first_test.hook_variants;
  return foldRow(`pattern-${pattern.id}`, [h('span', { class: 'pat-name', title: pattern.name }, pattern.name), evidence(pattern.strength)], plural(seen.length, 'ad'), () => [
    pattern.skeleton.length ? h('div', null, h('h4', null, 'How it goes'), h('ol', { class: 'beats counted' }, pattern.skeleton.map((beat) => h('li', null, rich(beat))))) : null,
    seen.length ? h('div', null, h('h4', null, 'Seen in'), h('div', { class: 'adlib-seen' }, seen.map((ad) => theirAd(ad, { label: '', size: 'thumb', onclick: () => showAd(ad.id) })))) : null,
    // Also on the pattern ours already follows: another ad like these is still worth making.
    idea ? h('div', { class: 'actions' }, button('Make an ad like these', () => follow(idea.ad_id, pattern.id))) : null,
    foldRow(`notes-pattern-${pattern.id}`, 'Full notes', null, () => [
      pattern.description ? h('p', null, rich(pattern.description)) : null,
      noted('For your business', pattern.how_to_adapt),
      hooks.length
        ? h(
            'div',
            { class: 'adlib-openings' },
            h('h4', null, 'Openings to try'),
            // The one place where a click copies a line: these are ours to use.
            h('div', { class: 'frames wrap' }, hooks.map((hook, at) => frame(hook, `Opening ${at + 1}`, 'First 3 seconds', { copy: true })))
          )
        : null,
      idea ? h('div', null, h('h4', null, 'The test'), h('p', null, rich(idea.statement)), idea.metric ? h('p', { class: 'measure' }, h('b', null, 'Measure'), rich(idea.metric)) : null) : null,
      pattern.first_test.notes ? h('p', { class: 'dim' }, rich(pattern.first_test.notes)) : null,
    ]),
  ]);
}

// --------------------------------------------------------- sources and gaps

/** Running the search again, from inside 'Sources': with the browser when the engine has one, or without. */
function searchAgain(step, canBrowse, blocked) {
  if (step.running) return null;
  // A control that cannot be used is not drawn: the sentence that says why stands in its place.
  const why = cannotRun(step);
  if (why) return h('p', { class: 'fine' }, why);
  const busy = state.busy.has('run:research-ads');
  if (cloud()) return h('div', { class: 'adlib-runs' }, button('Search again', () => search(), { tone: 'sm', busy }), blocked ? h('span', { class: 'fine' }, `Some of these only open in a browser. With one connected, ${agentName()} reads them too.`) : null);
  return h(
    'div',
    { class: 'adlib-runs' },
    canBrowse ? button('Retry with my Chrome', () => search(true), { tone: 'sm', busy }) : blocked ? h('span', { class: 'fine' }, 'Connect Claude in Chrome to read these.') : null,
    h('button', { class: 'link-btn', type: 'button', disabled: busy, onclick: () => search(false) }, 'Search again without Chrome'),
    canBrowse ? h('span', { class: 'fine' }, 'Reads public pages only.') : null
  );
}

function sourcesBody(patterns, step, canBrowse) {
  const blocked = patterns.coverage.some((item) => item.status === 'blocked');
  return [
    h(
      'ul',
      { class: 'rows coverage' },
      patterns.coverage.map((item) => h('li', null, h('span', { class: `cov ${item.status}` }, STATUS_WORD[item.status] ?? item.status), h('span', { class: 'lead' }, SOURCE_LABEL[item.source] ?? words(item.source)), h('span', { class: 'grow dim' }, rich(item.detail))))
    ),
    h('p', { class: 'fine' }, '“Winning” means long-running, reused or top-ranked. Ad libraries show no sales.'),
    searchAgain(step, canBrowse, blocked),
  ];
}

// --------------------------------------------------------------------- view

const quiet = (text) => h('p', { class: 'fine adlib-quiet' }, text);

export function ads() {
  const { workspace, connections } = state.data;
  const { competitors, ads: list, patterns } = workspace;
  const step = steps()[2];
  const canBrowse = Boolean(connections.engines.find((item) => item.id === connections.engine)?.browser);
  const page = (...children) => h('div', { class: 'page ads-page' }, ...children);
  const head = (updated = null) => pageHead({ eyebrow: 'Step 3 of 6', title: 'Winning ads', updated });

  if (!patterns) {
    if (step.running) return page(head(), quiet('You can leave this page.'));
    const lock = lockFor('ads');
    if (lock) return page(head(), locked(lock));
    const action = nextAction();
    // Another step is at work: the bar above says which. This one waits its turn.
    if (action.run) return page(head(), quiet(BUSY));
    if (action.view === 'ads') return page(head(), nextCard(action, { body: action.chrome ? chromeBox() : null }));
    // What the panel asks for next is on another page (an earlier step that failed, say). It gets its
    // one line here, and the search can still be started: nothing it needs is missing.
    return page(
      head(),
      nextCard(action, { size: 'strip' }),
      h(
        'div',
        { class: 'blank locked' },
        h('h2', null, 'What ads work for them?'),
        // Outlined: the strip above carries the page's one ink button.
        h('div', { class: 'actions' }, canBrowse ? chromeBox() : null, button('Find winning ads', () => search(canBrowse && useChrome()), { busy: state.busy.has('run:research-ads') }))
      )
    );
  }

  // A link from an older page asked for the tab that 'Sources' used to be: it is a row at the foot now.
  if (state.adsTab === 'sources') state.open.add('ads-sources');
  const tab = state.adsTab === 'patterns' ? 'patterns' : 'library';
  const setTab = (id) => {
    state.adsTab = id;
    render();
  };

  const action = nextAction();
  // While any run works, the bar above is the one place that says so.
  const card = action.run ? null : action.view === 'ads' ? nextCard(action, { body: action.chrome ? chromeBox() : null }) : nextCard(action, { size: 'strip' });
  // The search can start again only when nothing is running and nothing it needs is missing.
  const canSearch = !step.running && !cannotRun(step);

  const mark = marks();
  const { filter, bar } = chips(list, competitors);
  const shown = inOrder(list).filter((ad) => passes(ad, filter));
  const main = shown.filter((ad) => !unproven(ad));
  const bare = shown.filter(unproven);
  // During a search the ads on file are set aside: the tab then has nothing to count and nothing to claim.
  const away = step.running && !list.length;
  const earlier = tab === 'patterns' ? patterns.patterns.length > 0 : list.length > 0;
  const blocked = patterns.coverage.filter((item) => item.status === 'blocked').length;
  const updated = Number.isNaN(Date.parse(patterns.generated_at ?? '')) ? (lastGood('research-ads')?.started_at ?? null) : patterns.generated_at;

  return page(
    head(updated),
    card,
    step.running ? quiet(earlier ? 'Showing the earlier result.' : 'You can leave this page.') : warning(patterns, list, canBrowse, canSearch),
    h(
      'div',
      { class: 'adlib-bar' },
      tabBar(
        [
          ['library', 'Ads', away ? null : list.length],
          ['patterns', 'Patterns', patterns.patterns.length],
        ],
        tab,
        setTab
      ),
      tab === 'library' ? bar : null
    ),
    h(
      'div',
      { class: 'tab-body', role: 'tabpanel' },
      tab === 'patterns'
        ? patterns.patterns.length
          ? h('div', { class: 'folds adlib-patterns' }, patternsInOrder(patterns.patterns).map(patternRow))
          : h('p', { class: 'empty' }, 'No patterns yet.')
        : list.length
          ? main.length
            ? capped('ads-all', main, FIRST_ROW, (items) => grid(items, mark))
            : null
          : away
            ? null
            : h('p', { class: 'empty' }, 'No ads found. See Sources.')
    ),
    h(
      'div',
      { class: 'folds adlib-foot' },
      tab === 'library' && bare.length ? foldRow('ads-unproven', 'Unproven ads', bare.length, () => grid(bare, mark)) : null,
      foldRow('ads-sources', 'Sources', `${patterns.coverage.length}${blocked ? ` · ${blocked} blocked` : ''}`, () => sourcesBody(patterns, step, canBrowse)),
      patterns.gaps.length ? foldRow('ads-gaps', 'Not verified', patterns.gaps.length, () => capped('ads-gaps-all', patterns.gaps, 3, (items) => h('ul', { class: 'gaps' }, items.map((item) => h('li', null, rich(item)))))) : null
    )
  );
}
