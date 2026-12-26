// Step 2: whose ads to study. Claude Code suggests, the user marks each one 'Study' or 'Skip'.
// One line per competitor; what the research wrote about one opens from its name.

import { addCompetitor, cannotRun, cloud, go, h, hostOf, lastGood, link, lockFor, nextAction, plural, rich, setCompetitor, startTask, state, steps, studied } from '../core.js';
import { button, field, foldRow, locked, nextCard, pageHead, sec, toggle } from '../parts.js';

const TYPE_LABEL = { direct: 'Direct rival', indirect: 'Alternative', aspirational: 'Bigger brand' };

const quiet = (label, run) => h('button', { class: 'link-btn', type: 'button', onclick: run }, label);

function decision(item) {
  const busy = state.busy.has(`competitor:${item.id}`);
  const set = (status) => setCompetitor(item.id, item.status === status ? 'proposed' : status);
  return h(
    'div',
    { class: 'seg', role: 'group', 'aria-label': `Decision for ${item.name}` },
    h('button', { type: 'button', class: item.status === 'confirmed' ? 'on' : '', 'aria-pressed': String(item.status === 'confirmed'), disabled: busy, onclick: () => set('confirmed') }, item.status === 'confirmed' ? 'Studying' : 'Study'),
    h('button', { type: 'button', class: item.status === 'discarded' ? 'off' : '', 'aria-pressed': String(item.status === 'discarded'), disabled: busy, onclick: () => set('discarded') }, item.status === 'discarded' ? 'Skipped' : 'Skip')
  );
}

/** What the research wrote about one competitor, shown when its name is clicked. */
function more(item) {
  const accounts = [item.tiktok_handle && `TikTok ${item.tiktok_handle}`, item.instagram_handle && `Instagram ${item.instagram_handle}`, item.facebook_page_url && link(item.facebook_page_url, 'Facebook')].filter(Boolean);
  const pairs = [
    ['Why', item.why && rich(item.why)],
    ['Type', TYPE_LABEL[item.type] ?? item.type],
    ['Says', item.positioning && rich(item.positioning)],
    ['Pricing', item.pricing && rich(item.pricing)],
    ['Accounts', accounts.length ? accounts.flatMap((part, index) => (index ? [' · ', part] : [part])) : null],
    ['Ads', item.runs_ads_evidence && rich(item.runs_ads_evidence)],
  ].filter(([, value]) => value);
  const source = item.source_url && item.source_url !== item.url ? h('p', null, link(item.source_url, `${hostOf(item.source_url)} ↗`, 'src')) : null;
  return h('div', { class: 'comp-more' }, h('dl', { class: 'kv tight' }, pairs.map(([label, value]) => [h('dt', null, label), h('dd', null, value)])), source);
}

/** One competitor in one line: the name (opens the rest), the site, one fact and the control. */
function row(item, adsCount) {
  const id = `comp-${item.id}`;
  const open = state.open.has(id);
  const fact =
    item.status === 'confirmed' && adsCount
      ? h('button', { class: 'link-btn comp-ads', type: 'button', onclick: () => go('ads') }, plural(adsCount, studied()))
      : item.status !== 'confirmed' && item.runs_ads === 'yes'
        ? h('span', { class: 'comp-fact' }, 'runs ads')
        : null;
  return h(
    'li',
    { class: `comp-row ${open ? 'open' : ''} is-${item.status}` },
    h(
      'div',
      { class: 'comp-line' },
      h(
        'div',
        { class: 'comp-who' },
        h('button', { class: 'comp-name', type: 'button', 'aria-expanded': String(open), onclick: () => toggle(id) }, item.name),
        item.url || fact ? h('span', { class: 'comp-meta' }, item.url ? link(item.url, hostOf(item.url), 'src comp-site') : null, fact) : null
      ),
      decision(item)
    ),
    open ? more(item) : null
  );
}

/** The form to add one by hand: a name and a website. */
function addForm() {
  return h(
    'form',
    {
      class: 'comp-add',
      onsubmit: (event) => {
        event.preventDefault();
        addCompetitor();
      },
    },
    field('Name', 'comp_name', { placeholder: 'Acme' }),
    field('Website', 'comp_url', { placeholder: 'acme.com', inputmode: 'url' }),
    h('button', { class: 'btn', type: 'submit', disabled: state.busy.has('add-competitor') }, 'Add')
  );
}

export function competitors() {
  const { workspace, active_run: active, runs } = state.data;
  const { competitors: list, competitors_gaps: gaps = [], ads } = workspace;
  const step = steps()[1];
  const searching = active?.task === 'research-competitors';
  const adding = state.open.has('add-competitor');
  const head = (updated) => pageHead({ eyebrow: 'Step 2 of 6', title: 'Your competitors', updated });

  // Nothing to choose from and nothing to search with: the one way on.
  const lock = lockFor('competitors');
  if (lock && !list.length) return h('div', { class: 'page comps-page' }, head(null), locked(lock));

  const adsOf = (id) => ads.filter((ad) => ad.competitor_id === id).length;
  const chosen = list.filter((item) => item.status === 'confirmed');
  // Those with ads on file first, then those seen running ads, then the rest, each in the research's order.
  const rank = (item) => (adsOf(item.id) ? 0 : item.runs_ads === 'yes' ? 1 : 2);
  const suggested = list.filter((item) => item.status === 'proposed').sort((a, b) => rank(a) - rank(b));
  const skipped = list.filter((item) => item.status === 'discarded');

  // The card: large when the next thing is chosen here, a strip otherwise, none while a run works (the bar says it).
  const next = nextAction();
  let card = null;
  if (next.tone !== 'live') {
    const mine = next.view === 'competitors';
    let action = next;
    // What waits for the agent (on the web) is said as it is.
    if (next.asked) action = next;
    else if (mine && next.tone === 'next' && !chosen.length && list.length) action = { ...next, button: null, links: [] };
    else if (mine && next.tone === 'next' && !list.length) action = { ...next, links: [{ label: 'Add a competitor', run: () => toggle('add-competitor') }] };
    card = nextCard(action, { size: mine ? 'hero' : 'strip' });
  }

  // A competitor chosen after the last ad search has nothing studied yet: that search did not look at it.
  const searched = Boolean(workspace.patterns?.patterns?.length);
  const fresh = searched && !searching ? chosen.filter((item) => !adsOf(item.id)) : [];
  const lastAds = runs.find((run) => run.task === 'research-ads');
  const canSearch = !cannotRun(steps()[2]);

  const canFind = !searching && !cannotRun(step);
  const links = list.length
    ? h('p', { class: 'comp-links' }, quiet('Add a competitor', () => toggle('add-competitor')), canFind ? quiet('Find more', () => startTask('research-competitors')) : null)
    : null;

  const sources = [...new Set(list.map((item) => item.source_url || item.url).filter(Boolean))];
  const updated = list.length && !searching ? (workspace.competitors_generated_at ?? lastGood('research-competitors')?.started_at) : null;

  return h(
    'div',
    { class: 'page comps-page' },
    head(updated),
    card,
    searching ? h('p', { class: 'comp-note' }, list.length ? 'Your choices are kept.' : 'You can leave this page.') : null,
    chosen.length ? sec(null, 'Studying', chosen.length, h('ul', { class: 'comp-rows' }, chosen.map((item) => row(item, adsOf(item.id))))) : null,
    fresh.length
      ? h(
          'div',
          { class: 'comp-fresh' },
          h('p', null, `${new Intl.ListFormat('en', { type: 'conjunction' }).format(fresh.map((item) => item.name))} not studied yet.`),
          canSearch ? button('Study their ads', () => startTask('research-ads', cloud() ? {} : { browser: Boolean(lastAds?.browser) }), { tone: 'sm', busy: state.busy.has('run:research-ads') }) : null
        )
      : null,
    suggested.length ? sec(null, 'Suggested', suggested.length, h('ul', { class: 'comp-rows' }, suggested.map((item) => row(item, adsOf(item.id))))) : null,
    links,
    adding ? addForm() : null,
    list.length
      ? h(
          'div',
          { class: 'folds comp-folds' },
          skipped.length ? foldRow('comp-skipped', 'Skipped', skipped.length, () => h('ul', { class: 'comp-rows' }, skipped.map((item) => row(item, adsOf(item.id))))) : null,
          // Every page the research read stays a link.
          foldRow('comp-sources', 'Sources', sources.length, () => (sources.length ? h('ul', { class: 'rows' }, sources.map((url) => h('li', null, link(url, hostOf(url), 'src lead')))) : h('p', { class: 'dim' }, 'None noted.'))),
          foldRow('comp-gaps', 'Not verified', gaps.length, () => (gaps.length ? h('ul', { class: 'gaps' }, gaps.map((item) => h('li', null, rich(item)))) : h('p', { class: 'dim' }, 'Nothing.')))
        )
      : null
  );
}
