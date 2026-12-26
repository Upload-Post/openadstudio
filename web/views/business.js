// Step 1: the user's own business, as an index. The page shows one sentence about the business, where
// the ads will run, and one closed row per part of the research. Everything the research wrote is one
// click away; nothing of it is on the page until asked for.

import { act, api, cloud, firstSentence, go, h, hostOf, lastGood, link, nextAction, pickBrandColour, readBrandAgain, refresh, render, rich, startTask, state, toast } from '../core.js';
import { button, capped, field, foldRow, nextCard, pageHead, swatch } from '../parts.js';

/**
 * A price list written as one paragraph ("Free: $0, ... Basic: $24/month, ...")
 * becomes one row per plan, with whatever is not a plan kept underneath.
 */
function pricing(text) {
  const sentences = String(text).split(/(?<=[.!?"”])\s+(?=[A-Z"“+])/);
  const plans = [];
  const rest = [];
  for (const sentence of sentences) {
    const match = sentence.match(/^([A-Z][A-Za-z-]{1,18}(?: [A-Za-z-]{1,12})?):\s+(.+)$/);
    if (match) plans.push([match[1], match[2].replace(/\.$/, '')]);
    else rest.push(sentence);
  }
  if (plans.length < 2) return text;
  return [h('table', { class: 'plans' }, h('tbody', null, plans.map(([name, terms]) => h('tr', null, h('th', { scope: 'row' }, name), h('td', null, terms))))), rest.length ? h('p', { class: 'plans-note' }, rest.join(' ')) : null];
}

// The server files a case study as 'case'; older files said 'case_study'.
const PROOF_LABEL = { review: 'Review', number: 'Number', case_study: 'Case study', case: 'Case study', press: 'Press', award: 'Award', logo: 'Customer', other: 'Other' };

// Where a review was published, as the research says it (notes I9 10): a stranger believes another site more.
const WHERE_LABEL = { independent: 'another site', 'business-site': 'your site', partner: 'a partner', competitor: 'a competitor' };

/** Who said a proof, when and where, when the research wrote them apart from its words. */
function byline(item) {
  const parts = [item.author, item.date, WHERE_LABEL[item.where] && `on ${WHERE_LABEL[item.where]}`].filter(Boolean);
  return parts.length ? h('span', { class: 'fine' }, ` ${parts.join(', ')}`) : null;
}

/** A page as its site and path, so ten pages of one site do not read as the same line ten times. */
function pageOf(url) {
  try {
    const { hostname, pathname } = new URL(url);
    const path = pathname.replace(/\/$/, '');
    return `${hostname.replace(/^www\./, '')}${path.length > 34 ? `${path.slice(0, 32)}…` : path}`;
  } catch {
    return url;
  }
}

const quiet = (label, run) => h('button', { class: 'link-btn', type: 'button', onclick: run }, label);
/** Short facts in a row. The dot between them is drawn by the stylesheet, so a dot is not read as a word. */
const facts = (cls, items) => h('p', { class: `${cls} biz-dots` }, items.filter(Boolean).map((item) => h('span', null, item)));
/** Label and text, one pair per line, inside an opened row. */
const pairs = (items) => {
  const shown = items.filter(([, value]) => value && (!Array.isArray(value) || value.length));
  return shown.length ? h('dl', { class: 'kv biz-kv' }, shown.map(([label, value]) => [h('dt', null, label), h('dd', null, typeof value === 'string' ? rich(value) : value)])) : null;
};

// ------------------------------------------------------------ first visit

/** The website, as on Home: the one thing to give. Enter starts the research, like the button. */
function websiteField(start) {
  return h('input', {
    type: 'text',
    class: 'big biz-url',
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
}

/** Country, language and notes already have answers: one line, opened in place when asked. */
function otherInputs() {
  const where = state.open.has('biz-where');
  const notes = state.open.has('biz-notes');
  const show = (id, key) => () => {
    state.open.add(id);
    render();
    requestAnimationFrame(() => document.querySelector(`[data-key="${key}"]`)?.focus());
  };
  const said = [state.forms.market, state.forms.language].map((value) => String(value ?? '').trim()).filter(Boolean);
  const line = [...(where ? [] : [...said, quiet('Change', show('biz-where', 'market'))]), notes ? null : quiet(String(state.forms.notes ?? '').trim() ? 'Edit notes' : 'Add notes', show('biz-notes', 'notes'))].filter(Boolean);
  return h(
    'div',
    { class: 'biz-inputs' },
    line.length ? facts('biz-quiet', line) : null,
    where ? h('div', { class: 'form-row' }, field('Country', 'market', { placeholder: 'United States' }), field('Ad language', 'language', { placeholder: 'English' })) : null,
    notes ? field('Notes (optional)', 'notes', { multiline: true, spellcheck: 'true', placeholder: 'Best customers, what you want to sell more of, claims you cannot make…' }) : null
  );
}

// ---------------------------------------------------------------- editing

/** Put the fields back to what is on file, so a cancelled edit leaves nothing behind. */
function resetInputs() {
  const inputs = state.data.workspace.inputs ?? {};
  for (const key of ['url', 'market', 'language', 'notes']) state.forms[key] = inputs[key] ?? '';
}

/** The four fields, in place of the quiet line. The strip keeps the only ink button, so this one is outlined. */
function editForm() {
  const start = () => {
    if (!String(state.forms.url ?? '').trim()) return toast('Add your website first.', true);
    return startTask('research-business');
  };
  return h(
    'form',
    {
      class: 'biz-edit',
      onsubmit: (event) => {
        event.preventDefault();
        start();
      },
    },
    h('div', { class: 'form-row three' }, field('Website', 'url', { placeholder: 'yourbusiness.com', inputmode: 'url' }), field('Country', 'market', { placeholder: 'United States' }), field('Ad language', 'language', { placeholder: 'English' })),
    field('Notes (optional)', 'notes', { multiline: true, spellcheck: 'true', placeholder: 'Best customers, what you want to sell more of, claims you cannot make…' }),
    h(
      'div',
      { class: 'actions' },
      button('Research again', start, { busy: state.busy.has('run:research-business') }),
      quiet('Cancel', () => {
        resetInputs();
        state.open.delete('inputs');
        render();
      })
    )
  );
}

// ------------------------------------------------------------------ quotes

/** The owner's quotes as the box shows them: one a line, the quote in quotation marks, who said it, the link. */
const quoteLines = (quotes) => (quotes ?? []).map((item) => [`"${item.text}"`, item.author, item.source_url].filter(Boolean).join(' ')).join('\n');

/**
 * What customers said about the business that the research did not find (notes I9 4): a named review, best on a site
 * the business does not run, which a stranger believes most. Saved apart from the research.
 */
function quotesRow() {
  const quotes = state.data.workspace.inputs?.quotes ?? [];
  if (state.forms.quotes === undefined) state.forms.quotes = quoteLines(quotes);
  const save = () =>
    act('quotes', async () => {
      await api('PUT', '/api/workspace/inputs', { quotes: state.forms.quotes ?? '' });
      state.forms.quotes = undefined;
      await refresh();
      toast('Saved. The next plan can quote them.');
    });
  return foldRow('biz-quotes', 'Quotes from customers', quotes.length || null, () => [
    h('p', { class: 'dim' }, 'A real review on a site you do not run makes every ad more believable. One a line: the quote in quotation marks, who said it, and the link.'),
    field('Quotes', 'quotes', { multiline: true, spellcheck: 'true', placeholder: '"It was working within 5 minutes." Ana Ruiz, CTO, https://www.g2.com/...' }),
    h('div', { class: 'actions' }, button('Save', save, { busy: state.busy.has('quotes') })),
  ]);
}

// ------------------------------------------------------------------- rows

/** One closed row per part of the research; 'Sources' and 'Not verified' always last. */
function rows(b) {
  const offer = b.offer ?? {};
  const voice = b.voice ?? {};
  const says = voice.words_they_use ?? [];
  const avoids = voice.words_to_avoid ?? [];
  const list = [
    b.angles.length &&
      foldRow('biz-angles', 'Ad angles', b.angles.length, () =>
        b.angles.map((angle) =>
          h(
            'article',
            { class: 'biz-item' },
            h('h3', null, rich(angle.angle)),
            pairs([
              ['For', angle.audience],
              ['Why it works', angle.why],
              ['Proof', angle.proof],
            ])
          )
        )
      ),
    b.audience.length &&
      foldRow('biz-audience', 'Who buys', b.audience.length, () =>
        b.audience.map((segment) =>
          h(
            'article',
            { class: 'biz-item' },
            h('h3', null, rich(segment.segment)),
            pairs([['Wants', segment.desired_outcome]]),
            segment.pains.length ? h('ul', { class: 'pains' }, segment.pains.map((pain) => h('li', null, rich(pain)))) : null
          )
        )
      ),
    b.objections.length && foldRow('biz-objections', 'Objections', b.objections.length, () => b.objections.map((item) => h('article', { class: 'biz-item' }, h('h3', null, rich(item.objection)), item.answer ? h('p', null, rich(item.answer)) : null))),
    b.own_content_learnings.length && foldRow('biz-own', 'Your own posts', b.own_content_learnings.length, () => h('ul', { class: 'pains wide' }, b.own_content_learnings.map((item) => h('li', null, rich(item))))),
    (offer.what || offer.pricing || offer.free_option || offer.main_cta || b.value_props.length) &&
      foldRow('biz-offer', 'Offer and pricing', null, () =>
        pairs([
          ['What it is', offer.what],
          ['Pricing', offer.pricing && pricing(offer.pricing)],
          ['Free option', offer.free_option],
          ['Call to action', offer.main_cta],
          ['Claims', b.value_props.length ? h('ul', { class: 'pains' }, b.value_props.map((item) => h('li', null, rich(item)))) : null],
        ])
      ),
    b.proof.length &&
      foldRow('biz-proof', 'Proof', b.proof.length, () =>
        capped('biz-proof-all', b.proof, 3, (items) => h('ul', { class: 'rows' }, items.map((item) => h('li', null, h('span', { class: 'row-kind' }, PROOF_LABEL[item.type] ?? item.type), h('span', { class: 'grow' }, rich(item.text), byline(item)), item.source_url && link(item.source_url, hostOf(item.source_url), 'src')))))
      ),
    quotesRow(),
    (voice.tone || says.length || avoids.length) &&
      foldRow('biz-voice', 'Voice', null, () => [
        voice.tone ? h('p', null, voice.tone) : null,
        pairs([
          ['Says', says.length ? h('ul', { class: 'phrases' }, says.map((entry) => h('li', null, entry))) : null],
          ['Never says', avoids.length ? h('ul', { class: 'phrases never' }, avoids.map((entry) => h('li', null, String(entry).replace(/\s*\([^()]*\)\s*$/, '')))) : null],
        ]),
      ]),
    // Every page read stays a link: the sources are never cut.
    foldRow('biz-sources', 'Sources', b.sources.length, () => (b.sources.length ? h('ul', { class: 'rows' }, b.sources.map((item) => h('li', null, link(item.url, pageOf(item.url), 'src lead'), h('span', { class: 'grow dim' }, item.used_for)))) : h('p', { class: 'dim' }, 'None noted.'))),
    foldRow('biz-gaps', 'Not verified', b.gaps.length, () => (b.gaps.length ? h('ul', { class: 'gaps' }, b.gaps.map((item) => h('li', null, rich(item)))) : h('p', { class: 'dim' }, 'Nothing.'))),
  ];
  return h('div', { class: 'folds biz-rows' }, list.filter(Boolean));
}

/**
 * The business in its own words, written by Claude Code: two lines at most (the stylesheet cuts it there
 * too). A longer one ends in '…' and the sentence itself opens to the whole text, and closes again.
 */
function about(text) {
  if (!text) return null;
  const all = String(text).trim().split(/\s+/);
  const LIMIT = 20;
  if (all.length <= LIMIT) return h('p', { class: 'biz-about' }, rich(text));
  const open = state.open.has('biz-about');
  const flip = () => {
    if (!state.open.delete('biz-about')) state.open.add('biz-about');
    render();
  };
  return h(
    'p',
    {
      class: `biz-about cut ${open ? 'all' : ''}`,
      role: 'button',
      tabindex: '0',
      'aria-expanded': String(open),
      title: open ? null : text,
      onclick: flip,
      onkeydown: (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          flip();
        }
      },
    },
    open ? rich(text) : `${all.slice(0, LIMIT).join(' ').replace(/[,;:.]$/, '')}…`
  );
}

// ----------------------------------------------------------------- brand

const FONT_ROLE = { headings: 'headings', body: 'text', all: null };

/**
 * The brand's look as read from the site by code: its colours (the one the ads are drawn in ringed, another one
 * click away, or the owner's own), the letters its site is set in and its logo. Read with the research, and again on
 * request: it costs nothing.
 */
function brandBlock(running) {
  const brand = state.data.brand;
  const busy = state.busy.has('brand');
  // On the web the agent reads it with the research, from the person's computer.
  const again = cloud() ? null : h('button', { class: 'link-btn', type: 'button', disabled: busy || running, onclick: readBrandAgain }, busy ? 'Reading…' : brand ? 'Read again' : 'Read it from your site');
  const head = h('div', { class: 'brand-head' }, h('h2', { class: 'lbl' }, 'Your brand'), again);
  if (!brand || (!brand.colors.length && !brand.fonts.length && !brand.logo)) {
    return h('section', { class: 'brandbox', 'aria-label': 'Your brand' }, head, h('p', { class: 'dim' }, brand?.problem ?? (brand ? 'Your site names no colour of its own. Pick one: your ads are drawn in it.' : cloud() ? 'Its colours, letters and logo are read with the research. Your ads are drawn in them.' : 'Its colours, letters and logo are read from your site. Your ads are drawn in them.')), brand ? ownColour(brand, busy) : null);
  }
  const use = (hex) => () => hex !== brand.color && pickBrandColour(hex === brand.colors[0]?.hex ? null : hex);
  return h(
    'section',
    { class: 'brandbox', 'aria-label': 'Your brand' },
    head,
    h(
      'div',
      { class: 'brand-row' },
      brand.logo ? h('img', { class: 'brand-logo', src: `/brand/logo?v=${encodeURIComponent(brand.read_at ?? '')}`, alt: 'Your logo' }) : null,
      h(
        'div',
        { class: 'brand-main' },
        brand.colors.length
          ? h(
              'div',
              { class: 'swatches', role: 'group', 'aria-label': 'Your brand’s colours' },
              brand.colors.map((item) =>
                h(
                  'button',
                  { class: `swatch-btn ${item.hex === brand.color ? 'on' : ''}`, type: 'button', 'aria-pressed': String(item.hex === brand.color), disabled: busy, title: item.where ? `From ${item.where}` : null, onclick: use(item.hex) },
                  swatch(item.hex, 'lg'),
                  h('span', { class: 'mono' }, item.hex)
                )
              ),
              brand.chosen && !brand.colors.some((item) => item.hex === brand.color) ? h('span', { class: 'swatch-btn on' }, swatch(brand.color, 'lg'), h('span', { class: 'mono' }, brand.color)) : null
            )
          : null,
        brand.fonts.length ? h('p', { class: 'brand-fonts' }, h('span', { class: 'dim' }, 'Letters: '), brand.fonts.map((font) => `${font.family}${FONT_ROLE[font.role] ? ` (${FONT_ROLE[font.role]})` : ''}`).join(' · ')) : null,
        brand.field
          ? h('p', { class: 'brand-use' }, swatch(brand.field), brand.field === brand.color ? 'New ads are drawn in this colour.' : 'New ads are drawn in this lighter shade of it, so dark letters read on it.')
          : h('p', { class: 'brand-use dim' }, 'None of these can carry an ad. Pick your own colour.'),
        ownColour(brand, busy)
      )
    )
  );
}

/** The owner's own colour, when the site's is not it; and the way back to the one read. */
function ownColour(brand, busy) {
  return h(
    'p',
    { class: 'brand-own' },
    h('label', { class: 'link-btn brand-pick' }, 'Pick another colour', h('input', { type: 'color', value: (brand.color ?? '#FFD60A').toLowerCase(), disabled: busy, onchange: (event) => pickBrandColour(event.target.value) })),
    brand.chosen ? h('button', { class: 'link-btn', type: 'button', disabled: busy, onclick: () => pickBrandColour(null) }, 'Back to the one read') : null
  );
}

// ------------------------------------------------------------------ page

export function business() {
  const { workspace, active_run: active } = state.data;
  const { business: b, inputs } = workspace;
  const running = active?.task === 'research-business';
  const editing = b && !running && state.open.has('inputs');
  const next = nextAction();
  const form = next.form === 'website';

  // An empty field starts nothing: the cursor goes to it instead of asking the server to say so.
  const start = () => {
    if (String(state.forms.url ?? '').trim()) return next.button.run();
    toast('Add your website first.', true);
    requestAnimationFrame(() => document.querySelector('[data-key="url"]')?.focus());
  };
  let action = form ? { ...next, button: { ...next.button, run: start } } : next;
  // Finding competitors is started from here and watched on their page.
  if (action.view === 'competitors' && action.button?.busy === 'run:research-competitors') {
    const run = action.button.run;
    action = {
      ...action,
      button: {
        ...action.button,
        run: () => {
          run();
          go('competitors');
        },
      },
    };
  }

  // A run is said once, by the bar above the page: no card while one works.
  let card = null;
  if (action.tone !== 'live') {
    const mine = action.view === 'business';
    card = nextCard(action, { size: mine ? 'hero' : 'strip', lead: mine && form ? websiteField(start) : null });
    if (mine && form) card.querySelector('.next-actions')?.after(otherInputs());
  }

  const where = inputs?.url || inputs?.market || inputs?.language;
  return h(
    'div',
    { class: 'page biz' },
    pageHead({ eyebrow: 'Step 1 of 6', title: 'Your business', updated: b && !running ? (b.generated_at ?? lastGood('research-business')?.started_at) : null }),
    card,
    running && !b ? h('p', { class: 'biz-note' }, 'You can leave this page.') : null,
    b
      ? h(
          'div',
          { class: `biz-body ${running ? 'stale' : ''}` },
          about(b.one_liner || firstSentence(b.offer?.what ?? '')),
          running
            ? h('p', { class: 'biz-note' }, 'Showing the earlier result.')
            : editing
              ? editForm()
              : facts('biz-where', [where && inputs?.url ? link(inputs.url, hostOf(inputs.url)) : null, inputs?.market, inputs?.language, quiet('Edit', () => {
                  resetInputs();
                  state.open.add('inputs');
                  render();
                })]),
          brandBlock(running),
          rows(b)
        )
      : null
  );
}
