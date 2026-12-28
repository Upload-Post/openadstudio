// Step 5: the videos become ads on TikTok. By default each version goes to the ad account only and runs
// as an ad-only post of the user's TikTok account, never seen on the profile; the user may instead publish
// each one as a public post and build the ad on it. Everything is created paused. Two things here cannot
// be taken back with a click, so each has its own question, drawn where its button was: setting up the
// ads (publishing the posts, when that was chosen), and letting the ads spend, with the most they can
// spend written on the yes button.
// Once the ads exist the page is the campaign itself, all of it in view (the owner asked for that: nothing
// folded under 'Details'): where it stands and what it may spend, each version with its video, the terms.

import { BLOCKED, BUSY, adById, adNow, anyOn, askForCode, canRunAgain, capital, checkAds, checkHeard, cloud, codeIsOn, competitorName, connectAds, copyText, counted, createAudience, createPixel, failureText, fmtDay, fmtEnd, fmtTime, go, h, hears, hostOf, isFilms, isLive, keptText, launchNow, link, loadLaunchOptions, lockFor, nextAction, openRun, pauseAds, planWords, plural, postsOf, prepareAds, refreshSoon, render, requested, resetLaunch, runAgain, saveWanted, signIn, spentOf, state, turnOnAds, mostOf, optionsAreOld, perDay, adState, isOn, isOver, lastDay, testDays, toAdd, videosInTest, wanted, yesOr } from '../core.js';
import { ask, button, foldRow, locked, money, nextCard, pageHead, playVideo, tag } from '../parts.js';
import { askedBox } from './create.js';
import { networksOnLaunch } from './networks.js';
import { addFailed, offerAsk, offerLabel, openOffer, unreadBox } from './one-ad.js';

const UPLOAD_POST_APP = 'https://app.upload-post.com';
/** What TikTok takes as the text of an ad-only post (server/launch.mjs AD_TEXT_MAX). */
const AD_TEXT_MAX = 100;

// The market of the brief is written in words; TikTok wants codes. Only the common ones: the field is the user's to correct.
const MARKETS = {
  'united states': 'US', usa: 'US', us: 'US', 'united kingdom': 'GB', uk: 'GB', canada: 'CA', australia: 'AU', ireland: 'IE', 'new zealand': 'NZ',
  spain: 'ES', españa: 'ES', mexico: 'MX', méxico: 'MX', argentina: 'AR', colombia: 'CO', chile: 'CL', peru: 'PE', perú: 'PE',
  france: 'FR', germany: 'DE', italy: 'IT', portugal: 'PT', netherlands: 'NL', belgium: 'BE', sweden: 'SE', poland: 'PL', brazil: 'BR', brasil: 'BR',
};
const marketCodes = (market) => [...new Set(String(market ?? '').toLowerCase().split(/,|;|\/| and | y /).map((part) => MARKETS[part.trim()]).filter(Boolean))];

const handleOf = (profile) => (profile?.tiktok?.handle ? `@${profile.tiktok.handle.replace(/^@/, '')}` : profile?.tiktok?.name ?? profile?.username ?? 'your TikTok account');
const plusDays = (days) => new Date(Date.now() + days * 86_400_000).toISOString();
const sentence = (text) => {
  const said = String(text ?? '').trim();
  return !said || /[.!?…]$/.test(said) ? said : `${said}.`;
};
const quietButton = (label, onclick, disabled = false) => h('button', { class: 'link-btn', type: 'button', onclick, disabled }, label);
/** Whoever goes by keyboard goes on from what a button has just opened. In a field, what they type takes the place of what it says. */
export const land = (key) =>
  requestAnimationFrame(() => {
    const el = document.querySelector(`[data-key="${key}"]`);
    el?.focus();
    el?.select?.();
  });
const flip = (id) => () => {
  if (!state.open.delete(id)) state.open.add(id);
  render();
};
const confirmAs = (value) => () => {
  state.forms.launch_confirm = value;
  state.forms.launch_asked = state.data.launch.launch?.id ?? null;
  render();
};

// Whether the last draw found something still to connect: the page asks Upload-Post again when the tab comes back into focus,
// since the connecting itself happens in another tab.
let missing = false;
window.addEventListener('focus', () => {
  if (!state.data || state.view !== 'launch' || !missing) return;
  if (!state.data.connections.upload_post.connected) refreshSoon(0);
  else if (!state.launch.loading) loadLaunchOptions(true);
});

/** What a video is called here: a filmed scene, or an ad that ran (`ran`), by its name; any other by its number among the ones made. */
const hasName = (video) => Boolean((video.kind === 'acted' || video.ran) && video.show);
const videoName = (video, all) => (hasName(video) ? video.show : `Version ${all.indexOf(video) + 1}`);

/** A text field of this page: it redraws as you type, because the total beside it depends on it. */
function input(label, key, { placeholder, mode, disabled, wide = false } = {}) {
  return h(
    'label',
    { class: wide ? 'field launch-text' : 'field' },
    h('span', { class: 'field-label' }, label),
    h('input', {
      type: 'text',
      'data-key': key,
      value: state.forms[key] ?? '',
      placeholder,
      inputmode: mode,
      disabled,
      autocomplete: 'off',
      spellcheck: 'false',
      oninput: (event) => {
        state.forms[key] = event.target.value;
        render();
      },
    })
  );
}

/** The form starts from what was chosen last time, else from the brief and the plan. */
function seed(data, options) {
  const forms = state.forms;
  const saved = data.launch && !data.stale ? data.launch.settings : null;
  // The text and the page of a plan are not those of the next one.
  const plan = planWords(data);
  if (forms.l_plan !== plan) Object.assign(forms, { l_plan: plan, l_text: null, l_url: null });
  // An ad that ran goes only when it is ticked, or was in the launch that goes on.
  const hooks = data.videos.filter((video) => !video.ran).map((video) => video.hook);
  const again = (saved && data.launch.again) || [];
  // What the business counts was said, or TikTok began to hear it, after the form was filled: what goes with it is chosen again.
  const counts = options && wanted().chosen ? `${wanted().kind} ${Boolean(options.pixels?.some(hears))}` : (forms.l_counts ?? null);
  if (counts !== (forms.l_counts ?? null)) Object.assign(forms, { l_counts: counts, l_goal: null, l_leave: null, l_pixel: null });
  if (!forms.l_hooks || hooks.some((hook) => !(hook in forms.l_hooks))) forms.l_hooks = Object.fromEntries([...hooks.map((hook) => [hook, saved ? saved.hooks.includes(hook) : true]), ...again.map((hook) => [hook, true])]);
  forms.l_countries ??= (saved?.countries ?? marketCodes(state.data.workspace.inputs?.market)).join(', ');
  forms.l_days ??= String(saved?.days ?? data.limits.days);
  forms.l_url ??= saved?.landing_url ?? data.plan?.landing_url ?? '';
  forms.l_mode ??= saved?.mode ?? 'ad';
  forms.l_text ??= saved?.ad_text ?? data.plan?.ad_text ?? '';
  // Who sees the ads: every adult unless an audience was chosen; no interest ticked; and only people who use TikTok in
  // the language of the ad, which a launch saved without it leaves off.
  forms.l_audience ??= saved?.audience_ids?.[0] ?? '';
  forms.l_interests ??= Object.fromEntries((saved?.interest_ids ?? []).map((id) => [id, true]));
  forms.l_language ??= saved ? Boolean(saved.languages?.length) : true;
  if (saved) forms.l_goal ??= saved.goal === 'signups' ? 'signups' : 'clicks';
  // A day of a test is 20 euros or 30,000 won: the form opens with the one of the account that pays, until another is typed.
  const account = options && (options.accounts.find((item) => item.id === forms.l_account) ?? options.accounts.find((item) => item.id === saved?.advertiser_id) ?? options.accounts.find((item) => item.default) ?? options.accounts[0] ?? null);
  const usual = String((!account || account.id === saved?.advertiser_id ? saved?.daily_budget : null) ?? limitsOf(data, account).daily ?? '');
  if ((forms.l_budget ?? forms.l_usual) === forms.l_usual) Object.assign(forms, { l_budget: usual, l_usual: usual });
  // One that goes again, alone, is not shown to who it was not shown to, whatever it looks for now. Else what was chosen for
  // ads that looked for another thing says nothing of these.
  const own = data.videos.find((video) => video.hook === forms.l_own);
  const left = (own?.ran ? own.left_out : own && saved?.excluded_ids) || [];
  if (saved?.excluded_ids && !own?.ran && counted().kind === wanted().kind) forms.l_leave ??= Object.fromEntries(saved.excluded_ids.map((id) => [id, true]));
  if (!options) return;
  // What TikTok looks for: what the business counts once TikTok hears it through a pixel of the account, else clicks.
  forms.l_goal ??= options.pixels?.some(hears) ? 'signups' : 'clicks';
  // Left out: who already did it or pays, as the audiences OpenAdStudio names them ("Signed up · …", "Paid · …").
  if (options.audiences && !forms.l_leave) forms.l_leave = Object.fromEntries(options.audiences.filter((item) => !item.alike && item.ready && (left.includes(item.id) || [didIt(), 'Paid'].some((who) => item.name.startsWith(`${who} · `)))).map((item) => [item.id, true]));
  // The pixel that counts them: the one chosen before, else one that already hears them, else one in use, else the newest.
  // '' is the owner saying "do not count".
  if (options.pixels?.length && !(forms.l_pixel === '' || options.pixels.some((item) => item.id === forms.l_pixel))) forms.l_pixel = (options.pixels.find((item) => item.id === saved?.pixel_id) ?? options.pixels.find(hears) ?? options.pixels.find((item) => item.active) ?? options.pixels[0]).id;
  forms.l_account = account?.id ?? null;
  const names = options.profiles.map((profile) => profile.username);
  // Unless chosen before: the profile the ad account is tied to, else the first whose TikTok connection is in order.
  if (!names.includes(forms.l_profile)) forms.l_profile = (saved && names.includes(saved.profile) ? saved.profile : account?.profiles.find((name) => names.includes(name))) ?? options.profiles.find((profile) => !profile.tiktok.reconnect)?.username ?? names[0] ?? null;
}

/** The budgets a day the account that pays can have, in its own currency. Until it is known, the ones of a launch in euros. */
const limitsOf = (data, account) => ({ daily: data.limits.minDaily, ...data.limits, ...(account?.limits ?? {}) });
const accountOf = (options) => options?.accounts.find((item) => item.id === state.forms.l_account) ?? null;

/** An amount as somebody types it: "30,000" and "30.000" are thirty thousand, "25,5" is twenty-five and a half. */
const number = (text) => {
  const typed = String(text ?? '').replace(/\s/g, '');
  return Number(/^\d{1,3}([.,]\d{3})+$/.test(typed) ? typed.replace(/[.,]/g, '') : typed.replace(',', '.'));
};

/** Who does what the business counts, to be found: the other words of each kind come from the server (docs/conversions.md). */
const DOES = { signup: 'signs up', purchase: 'buys', lead: 'leaves their details', contact: 'gets in touch', subscription: 'subscribes', download: 'downloads it' };
const does = () => DOES[wanted().kind] ?? wanted().did;
/** What the audience of who did it is called in the ad account, before the name of its pixel. */
const didIt = () => wanted().audience_name ?? capital(wanted().did);
/** Whether TikTok can look for it. Signups are asked for as they always were; anything else only once it has heard one. */
const canLook = (options) => !wanted().chosen || wanted().kind === 'signup' || Boolean(options?.pixels?.some(hears));

/** What the form says, as the server takes it, and what is wrong with it. */
function readForm(data, options) {
  const forms = state.forms;
  // `signups` on file is whatever the business counts (docs/conversions.md): the word stays from when it was only that.
  const results = forms.l_goal === 'signups' && canLook(options);
  const settings = {
    hooks: data.videos.map((video) => video.hook).filter((hook) => forms.l_hooks[hook]),
    profile: forms.l_profile,
    advertiser_id: forms.l_account,
    countries: String(forms.l_countries ?? '').toUpperCase().split(/[\s,;]+/).filter(Boolean),
    daily_budget: number(forms.l_budget),
    days: number(forms.l_days),
    landing_url: String(forms.l_url ?? '').trim(),
    // An ad that looks for them is never a post (server/launch.mjs normalizeSettings).
    mode: !results && forms.l_mode === 'post' ? 'post' : 'ad',
    goal: results ? 'signups' : 'clicks',
  };
  if (settings.mode === 'ad') settings.ad_text = String(forms.l_text ?? '').replace(/\s+/g, ' ').trim();
  // Null says "without a pixel" in so many words, so a launch tried again does not keep the one of the last try.
  const pixel = options?.pixels?.find((item) => item.id === forms.l_pixel) ?? null;
  settings.pixel_id = pixel?.id ?? null;
  // The same for who sees them: each is sent even when empty, so a launch tried again does not keep the last choice.
  // Looking for what counts, TikTok finds the people itself: only who is left out is chosen.
  settings.audience_ids = !results && options?.audiences?.some((item) => item.ready && item.id === forms.l_audience) ? [forms.l_audience] : [];
  settings.interest_ids = results ? [] : (options?.interests ?? []).filter((item) => forms.l_interests?.[item.id]).map((item) => item.id);
  settings.excluded_ids = results ? (options?.audiences ?? []).filter((item) => !item.alike && item.ready && forms.l_leave?.[item.id]).map((item) => item.id) : [];
  settings.languages = forms.l_language && adLanguage(data) ? [adLanguage(data)] : [];
  const limits = limitsOf(data, accountOf(options));
  const problems = [];
  if (!settings.hooks.length) problems.push('Pick at least one video.');
  if (settings.mode === 'post' && data.videos.some((video) => video.ran && settings.hooks.includes(video.hook))) problems.push('An ad that ran before can run again only as an ad, not as a post.');
  if (results && !pixel) problems.push(`Choose the pixel that counts your ${wanted().many}: TikTok looks for them through it.`);
  else if (results && wanted().kind !== 'signup' && !hears(pixel)) problems.push(`TikTok has not heard a ${wanted().one} through “${pixel.name}”. Choose the pixel that has.`);
  if (!settings.countries.length || settings.countries.some((code) => !/^[A-Z]{2}$/.test(code))) problems.push('Use country codes: US, GB, ES.');
  else {
    const missingCodes = options?.countries.length ? settings.countries.filter((code) => !options.countries.includes(code)) : [];
    if (missingCodes.length) problems.push(`TikTok does not deliver to ${missingCodes.join(', ')} from this account.`);
  }
  if (!(settings.daily_budget >= limits.minDaily)) problems.push(limits.minDaily < 1 ? 'Say how much a day.' : `Minimum ${limits.minDaily} a day.`);
  else if (limits.maxDaily && settings.daily_budget > limits.maxDaily) problems.push(`Maximum ${limits.maxDaily.toLocaleString('en-US')} a day.`);
  if (!Number.isInteger(settings.days) || settings.days < limits.minDays || settings.days > limits.maxDays) problems.push(`Between ${limits.minDays} and ${limits.maxDays} days.`);
  if (!/^https?:\/\/\S+\.\S+/.test(settings.landing_url)) problems.push('Add the landing page address.');
  if (settings.mode === 'ad' && !settings.ad_text) problems.push('Write the text of the ad.');
  else if (settings.mode === 'ad' && [...settings.ad_text].length > AD_TEXT_MAX) problems.push(`The ad text is at most ${AD_TEXT_MAX} characters.`);
  return { settings, problems, ceiling: Math.round(settings.daily_budget * settings.days * 100) / 100 };
}

/** A choice of one among a few named things. */
function choose(label, key, items) {
  return h(
    'div',
    { class: 'pick tight', role: 'radiogroup', 'aria-label': label },
    items.map(([value, name, detail]) => {
      const on = state.forms[key] === value;
      return h(
        'button',
        {
          type: 'button',
          role: 'radio',
          class: on ? 'on' : '',
          'aria-checked': String(on),
          onclick: () => {
            state.forms[key] = value;
            render();
          },
        },
        h('strong', null, name),
        detail ? h('span', null, detail) : null
      );
    })
  );
}

/** The languages people use TikTok in, as the page names them (server/launch.mjs AD_LANGUAGES). */
const TONGUES = { en: 'English', es: 'Spanish', de: 'German', fr: 'French', pt: 'Portuguese', it: 'Italian', ko: 'Korean', ja: 'Japanese' };
/** The language of the ad, when TikTok can keep an ad group to it. */
const adLanguage = (data) => (data.limits.languages?.includes(data.plan?.language) && TONGUES[data.plan.language] ? data.plan.language : null);

/**
 * Who sees the ads. Left alone, TikTok shows them to every adult of the countries and, paid by the click, to whoever
 * taps most: a real test bought hundreds of clicks and not one signup that way. So the form offers what
 * narrows it: an audience of the ad account (the people its pixel saw, a list of customers, people like them), TikTok's
 * broad interests, and the language of the ad. The page makes the two audiences the account can have from what it
 * already knows, one button at a time: who the pixel saw do what counts, then people like them in the countries of the test.
 */
function audienceBox(data, options, settings, account) {
  const all = options.audiences;
  const ready = (all ?? []).filter((item) => item.ready);
  const early = (all ?? []).length - ready.length;
  const language = adLanguage(data);
  const interests = options.interests ?? [];
  if (!all && !interests.length && !language) return null;
  const places = settings.countries.join(', ') || 'your countries';
  // What can be made next, for nothing: the audience of who did it while the chosen pixel has none, then people like
  // the owner's own audience (that one first) in these countries. The names are the ones server/launch.mjs gives them.
  const { did } = wanted();
  const pixel = options.pixels?.find((item) => item.id === state.forms.l_pixel && hears(item)) ?? null;
  const named = (name) => (all ?? []).some((item) => item.name === name);
  const signed = pixel ? `${didIt()} · ${pixel.name}` : null;
  const own = (all ?? []).filter((item) => !item.alike).sort((a, b) => Number(b.name === signed) - Number(a.name === signed))[0] ?? null;
  const codes = settings.countries.every((code) => /^[A-Z]{2}$/.test(code)) ? settings.countries : [];
  const busy = state.busy.has('launch:audience');
  const make = !all
    ? null
    : signed && !named(signed)
      ? button(`Make an audience of who ${did}`, () => createAudience({ kind: 'signups', pixel_id: pixel.id, advertiser_id: account?.id ?? null }), { tone: 'sm', busy })
      : own?.ready && codes.length && !named(`People like ${own.name} · ${codes.join(' ')}`)
        ? button(`Make an audience of people like them in ${codes.join(', ')}`, () => createAudience({ kind: 'alike', source_id: own.id, countries: codes, advertiser_id: account?.id ?? null }), { tone: 'sm', busy })
        : null;
  const seen = wanted().kind === 'signup' ? 'your pixel saw sign up' : `who ${did}`;
  const filling = (all ?? []).filter((item) => !item.ready).slice(0, 3);
  const languageTick = language
    ? h(
        'label',
        { class: 'launch-tick' },
        h('input', {
          type: 'checkbox',
          'data-key': 'l_language',
          checked: Boolean(state.forms.l_language),
          onchange: (event) => {
            state.forms.l_language = event.target.checked;
            render();
          },
        }),
        `Only people who use TikTok in ${TONGUES[language]}`
      )
    : null;
  // Looking for what counts TikTok finds the people itself, among the adults of the countries; the owner only says who
  // never to show them to: who already did it or pays.
  if (settings.goal === 'signups') {
    const own = (all ?? []).filter((item) => !item.alike).slice(0, 8);
    return h(
      'div',
      { class: 'launch-aim' },
      h('h3', { class: 'lbl' }, 'Who sees them'),
      h('p', null, `TikTok finds them among the adults in ${places}.`),
      own.length
        ? h(
            'div',
            { class: 'filters launch-into', role: 'group', 'aria-label': 'Never shown to' },
            h('span', { class: 'lbl' }, 'Never shown to'),
            own.map((item) => {
              // One TikTok cannot use yet (new, or too small) is shown, never chosen: TikTok refuses the ad group with it.
              const on = item.ready && Boolean(state.forms.l_leave?.[item.id]);
              return h(
                'button',
                {
                  type: 'button',
                  class: on ? 'on' : '',
                  'aria-pressed': String(on),
                  disabled: !item.ready,
                  title: item.ready ? null : 'TikTok cannot use this audience yet: it is new or too small.',
                  onclick: () => {
                    state.forms.l_leave = { ...state.forms.l_leave, [item.id]: !on };
                    render();
                  },
                },
                item.ready ? item.name : `${item.name} · not ready yet`
              );
            })
          )
        : null,
      make && signed && !named(signed) ? [h('p', null, `TikTok can gather the people ${seen}, so they never see the ads again. It costs nothing.`), make] : null,
      languageTick
    );
  }
  return h(
    'div',
    { class: 'launch-aim' },
    h('h3', { class: 'lbl' }, 'Who sees them'),
    all ? choose('Who sees them', 'l_audience', [['', 'Every adult', `In ${places}`], ...ready.slice(0, 5).map((item) => [item.id, item.name, item.size ? `About ${item.size.toLocaleString('en-US')} people` : 'Your audience'])]) : null,
    early ? h('p', null, `${filling.map((item) => `“${item.name}”`).join(', ')} ${early === 1 ? 'is' : 'are'} filling up: TikTok shows ads to an audience, and finds people like it, once it holds about 1,000 people.`) : null,
    make ? h('p', null, signed && !named(signed) ? `TikTok can gather the people ${seen}, and then find people like them. It costs nothing.` : `People like the ones who ${did} are who to show the ads to. It costs nothing.`) : null,
    make,
    interests.length
      ? h(
          'div',
          { class: 'filters launch-into', role: 'group', 'aria-label': 'Only people into' },
          h('span', { class: 'lbl' }, 'Only people into'),
          interests.map((item) => {
            const on = Boolean(state.forms.l_interests?.[item.id]);
            return h(
              'button',
              {
                type: 'button',
                class: on ? 'on' : '',
                'aria-pressed': String(on),
                onclick: () => {
                  state.forms.l_interests = { ...state.forms.l_interests, [item.id]: !on };
                  render();
                },
              },
              item.name
            );
          })
        )
      : null,
    languageTick
  );
}

/** Who a launch is shown to, in one line: the countries, and what narrowed it when something did. */
function shownTo(made) {
  const { settings } = made;
  const shown = made.adgroup?.shown ?? {};
  const parts = [shown.audiences?.length ? `${shown.audiences.join(', ')}, adults in ${settings.countries.join(', ')}` : `Adults in ${settings.countries.join(', ')}`];
  if (shown.interests?.length) parts.push(`into ${shown.interests.join(', ')}`);
  if (shown.languages?.length) parts.push(`TikTok in ${shown.languages.map((code) => TONGUES[code] ?? code).join(', ')}`);
  if (shown.left_out?.length) parts.push(`never ${shown.left_out.join(', ')}`);
  if (shown.not_yet?.length) parts.push(`${shown.not_yet.join(', ')} not left out yet (TikTok cannot use it)`);
  if (settings.goal === 'signups') parts.unshift(`Looking for ${counted().many}`);
  return parts.join(' · ');
}

/** What a site has to run for TikTok to count a signup, said once the pixel's own code is in. */
const SIGNUP_CALL = "ttq.track('CompleteRegistration')";
/** The lines a site runs when somebody does what the business counts. */
const callOf = () => (wanted().chosen && wanted().code) || SIGNUP_CALL;
/** What a new pixel is called: the site it is for. */
const siteName = (url, account) => (hostOf(url) || account?.name || 'My site').slice(0, 40);
/** In the web version the person's own agent puts the code on their site: it has the site at hand, and this page does not. */
const byAgent = () => Boolean(cloud() && state.data.conversion);
const askAgent = () => button('Ask your agent to put it on your site', askForCode, { tone: 'sm', busy: state.busy.has('conversion:ask') });
/** The code was asked for here, and no agent has said that it is on the site. */
const codeAsked = () => (requested()?.task === 'count-results' ? requested() : null);
/** The ads look for clicks until TikTok hears what the business counts: the form says so at its top, and what is missing is there. */
const forClicks = (options) => wanted().chosen && (!canLook(options) || !options.pixels?.length);

/**
 * Who counts what the ads bring. With a pixel of the ad account on the owner's site, TikTok counts it for each version;
 * without one the owner counts by hand in Improve. Nothing is drawn when Upload-Post cannot read the pixels.
 */
function pixelBox(options, settings, account) {
  const pixels = options.pixels;
  if (!pixels) return null;
  const { chosen: said, one, many, installed } = wanted();
  const title = h('h3', { class: 'lbl' }, capital(many));
  // What to do about it is said once: at the top of the form while TikTok looks for clicks, or where it was asked for.
  const told = forClicks(options) || (byAgent() && (codeAsked() || installed));
  if (!pixels.length) {
    return h(
      'div',
      { class: 'launch-pixel' },
      title,
      h('p', null, `TikTok cannot tell who ${does()}: your ad account has no pixel. You would count them by hand.`),
      told ? null : byAgent() ? askAgent() : button('Create a pixel', () => createPixel(siteName(settings.landing_url, account), account?.id ?? null), { tone: 'sm', busy: state.busy.has('launch:pixel') })
    );
  }
  const chosen = pixels.find((item) => item.id === state.forms.l_pixel) ?? null;
  const heard = (item) => (hears(item) ? `TikTok hears ${said ? `your ${many}` : 'from your site'}` : item.active ? `No ${one} heard yet` : 'Not on your site yet');
  const code = () =>
    h(
      'p',
      { class: 'launch-pixel-todo' },
      'Put its code on every page of your site, and run ',
      h('code', null, callOf()),
      ` when someone ${does()}. Until then TikTok counts none. `,
      chosen.script ? quietButton('Copy the code', () => copyText(chosen.script, 'Code copied. Paste it in the head of your site.')) : chosen.code ? h('span', { class: 'fine' }, `Pixel ${chosen.code}`) : null
    );
  return h(
    'div',
    { class: 'launch-pixel' },
    title,
    choose(`Who counts the ${many}`, 'l_pixel', [...pixels.slice(0, 4).map((item) => [item.id, item.name, heard(item)]), ['', 'Nobody', 'I count them by hand']]),
    !chosen || hears(chosen) || told ? null : byAgent() ? askAgent() : code()
  );
}

// ------------------------------------------------------- what the ads are for

const openWanted = (open) => () => {
  Object.assign(state.forms, { w_open: open, w_kind: null, w_most: null });
  render();
  land(open ? `want-${wanted().kind}` : 'wants');
};

/**
 * What comes before the budget, one thing at a time: what these ads are for, asked before the first launch; the code that
 * tells TikTok of each one, on the owner's site; and TikTok hearing it. Null when nothing does. An account whose pixel
 * already counts signups is asked nothing: its page is as it was before there was anything else to count. Only an ad that
 * goes again asks it, once: a new campaign is how it can look for something else.
 */
function beforeBudget(data, options) {
  const { conversion } = state.data;
  if (!conversion) return null;
  if (state.forms.w_open) return 'ask';
  if (!conversion.chosen) return !state.forms.l_own && (data.launch || options.pixels?.some((item) => item.active && item.heard !== false)) ? null : 'ask';
  // Upload-Post may not be able to say which pixels there are: then nothing can be looked for but clicks.
  if (!options.pixels || options.pixels.some(hears) || state.forms.l_meanwhile) return null;
  return conversion.installed && !state.forms.w_code ? 'wait' : 'code';
}

/** Why one of the choices is marked: the main button of their own site. Null when nothing is known of it. */
function siteSays() {
  const button = String(state.data.workspace.business?.offer?.main_cta ?? '').trim();
  if (!button) return null;
  return button.length > 28 ? 'Your site suggests this' : `Your site says “${button}”`;
}

/** The most they would pay for one, typed, or null while it is not an amount. */
export const mostTyped = (text) => (number(text) > 0 ? number(text) : null);

/** What one is worth to them, in the currency of their ad account: asked with what the ads are for, and by itself once they run. */
export const mostField = (one, currency, typed, save) =>
  h(
    'label',
    { class: 'wants-most' },
    h('span', null, `How much would you pay for one ${one}, at most?`),
    h(
      'span',
      { class: 'wants-money' },
      h('input', {
        type: 'text',
        class: 'big',
        'data-key': 'w_most',
        value: typed,
        inputmode: 'decimal',
        autocomplete: 'off',
        oninput: (event) => {
          state.forms.w_most = event.target.value;
          render();
        },
        onkeydown: (event) => event.key === 'Enter' && mostTyped(typed) && save(),
      }),
      currency ?? null
    )
  );

/** The question: each thing an ad can bring as a large button, the one their site suggests marked, and the most they would pay for one. */
function wantedCard(account, base) {
  const { chosen, kind, kinds, proposed, most: told, most_now } = state.data.conversion;
  const now = told ?? account?.limits?.most ?? most_now;
  const { forms } = state;
  forms.w_kind ??= chosen ? kind : (proposed ?? kind);
  const picked = kinds.find((item) => item.kind === forms.w_kind) ?? kinds[0];
  // Until an amount is typed the field has the one that goes now, unless it was said of something else: 60 for a sale says
  // nothing of a signup.
  const typed = forms.w_most ?? String(picked.kind === kind || !told ? now : '');
  const most = mostTyped(typed);
  const title = 'What do you want from these ads?';
  // The one their site suggests comes first, whatever is picked: the buttons do not move under the pointer.
  const all = [...kinds].sort((one, other) => Number(other.kind === proposed) - Number(one.kind === proposed));
  const save = () => saveWanted(picked.kind, most);
  return card(base, {
    title,
    body: [
      h(
        'div',
        { class: 'wants', role: 'radiogroup', 'aria-label': title },
        all.map((item) =>
          h(
            'button',
            {
              type: 'button',
              role: 'radio',
              class: item === picked ? 'on' : '',
              'aria-checked': String(item === picked),
              'data-key': `want-${item.kind}`,
              onclick: () => {
                forms.w_kind = item.kind;
                render();
              },
            },
            h('strong', null, capital(item.many)),
            h('span', null, capital(item.line)),
            item.kind === proposed && siteSays() ? tag(siteSays()) : null
          )
        )
      ),
      mostField(picked.one, account?.currency, typed, save),
    ],
    button: { label: `I want ${picked.many}`, run: save, disabled: !most, busy: 'conversion', key: 'want-save' },
    links: chosen ? [{ label: 'Leave it as it is', run: openWanted(false), key: 'want-leave' }] : [],
  });
}

/** The answer, in one line above what comes next. Said in a terminal, it may have come without what one is worth. */
function wantedLine(account) {
  const { chosen, many, most } = wanted();
  if (!chosen) return null;
  return h('p', { class: 'wants-line' }, 'You want ', h('strong', null, many), most ? `, for ${money(most, account?.currency ?? '', true)} each at most. ` : '. You have not said what you would pay for one. ', h('button', { class: 'link-btn', type: 'button', onclick: openWanted(true), 'data-key': 'wants' }, most ? 'Change' : 'Say it'));
}

/** What there is to do instead of waiting: ads that look for clicks need nobody to be heard. */
const meanwhile = () => ({
  label: 'Launch for clicks meanwhile',
  key: 'meanwhile',
  run: () => {
    state.forms.l_meanwhile = true;
    render();
    window.scrollTo(0, 0);
  },
});

/** The code is not on the site. In the web version their agent puts it there; here there are two things to copy, and a button that says it is done. */
function codeCard(data, options, account, base) {
  const { many, line, money: paid } = wanted();
  const title = `TikTok cannot hear your ${many} yet`;
  const why = `Your site has to tell it ${line}. Then TikTok looks for whoever ${does()}.`;
  if (byAgent()) return card(base, { title, line: why, button: { label: 'Ask your agent to put it on your site', run: askForCode, busy: 'conversion:ask', key: 'code-ask' }, links: [meanwhile()] });
  const url = data.plan?.landing_url ?? '';
  const pixel = options.pixels.find((item) => item.id === state.forms.l_pixel) ?? options.pixels[0];
  if (!pixel) return card(base, { title, line: 'It hears a site through a pixel, and your ad account has none. One is free.', button: { label: 'Create a pixel', run: () => createPixel(siteName(url, account), account?.id ?? null), busy: 'launch:pixel', key: 'code-pixel' }, links: [meanwhile()] });
  // The line speaks of what their own site has just written down: an order, a lead. Pasted as it is, it would say nothing.
  const own = /\b(\w+)\.id\b/.exec(callOf())?.[1];
  const yours = own ? h('span', null, `Here “${own}” is yours: ${paid ? 'what was paid, in which currency, and its number' : 'its number'}, so that it counts once.`) : null;
  const bit = (name, code, copy) => h('div', { class: 'code-bit' }, h('div', null, h('strong', null, name), code), copy);
  return card(base, {
    title,
    line: why,
    body: [
      options.pixels.length > 1 ? choose('Which pixel', 'l_pixel', options.pixels.slice(0, 4).map((item) => [item.id, item.name, item.active ? 'On your site' : 'Not on your site yet'])) : null,
      bit('On every page, in its head', h('span', null, pixel.script ? `The code of “${pixel.name}”` : `The code of the pixel ${pixel.code ?? pixel.name}, from TikTok Ads Manager`), pixel.script ? button('Copy', () => copyText(pixel.script, 'Copied. Paste it in the head of every page.'), { tone: 'sm', 'aria-label': 'Copy the code of the pixel', 'data-key': 'code-copy' }) : null),
      bit(capital(line), [h('code', null, callOf()), yours], button('Copy', () => copyText(callOf(), 'Copied.'), { tone: 'sm', 'aria-label': `Copy the code for ${line}`, 'data-key': 'code-copy-line' })),
    ],
    button: {
      label: 'It is on my site',
      run: () => {
        state.forms.w_code = false;
        return codeIsOn(url || state.data.workspace.inputs?.url || 'your site', pixel.code ?? null);
      },
      busy: 'conversion:installed',
      key: 'code-on',
    },
    links: [meanwhile()],
  });
}

/** The code is on the site, and TikTok has not heard one of them yet. */
function waitCard(options, base) {
  const { one, installed, checked } = wanted();
  const using = checked?.active || options.pixels.some((item) => item.active);
  const see = {
    label: 'See the code again',
    key: 'code-see',
    run: () => {
      state.forms.w_code = true;
      render();
    },
  };
  // What was asked of the agent is said above, with the way to take it back.
  const again = !byAgent() ? see : codeAsked() ? null : { label: 'Ask your agent to look at it', run: askForCode, busy: 'conversion:ask', key: 'code-look' };
  return card(base, {
    title: `Waiting for TikTok to hear a ${one}`,
    line: `${using ? `It hears your site, but no ${one} yet. ` : ''}The first one on your site is enough, and one of your own counts. TikTok can take some hours to say so.`,
    button: { label: 'Check now', run: checkHeard, busy: 'conversion:check', key: 'code-check' },
    links: [meanwhile(), again].filter(Boolean),
    fine: [`On your site since ${fmtDay(installed.at)}`, installed.where ? `: ${installed.where}` : '', checked ? `. Checked ${fmtDay(checked.at)}, ${fmtTime(checked.at)}.` : '.'].join(''),
  });
}

/** What TikTok looks for. Of anything but signups it has to have heard one first: until then the ads look for clicks, and the page says why. */
function goalBox(options) {
  const { one, many } = wanted();
  if (forClicks(options)) {
    const back = () => {
      state.forms.l_meanwhile = false;
      render();
      window.scrollTo(0, 0);
    };
    return h('p', { class: 'launch-until' }, `TikTok looks for clicks until it hears a ${one} from your site. `, options.pixels ? quietButton('See what is missing', back) : null);
  }
  if (!options.pixels?.length) return null;
  return choose('What TikTok looks for', 'l_goal', [
    ['signups', capital(many), `Who ${does()} on your site`],
    ['clicks', 'Clicks', 'Whoever taps the most'],
  ]);
}

/**
 * What has to be in place before anything can be launched, in order. Only the first thing missing is
 * drawn, as a card with the one button that gets it; the ones in order are a count.
 */
function needs(options, base) {
  const forms = state.forms;
  const profile = options.profiles.find((item) => item.username === forms.l_profile) ?? null;
  const account = options.accounts.find((item) => item.id === forms.l_account) ?? null;
  const again = { label: 'Check again', run: () => loadLaunchOptions(true) };
  const adsCard = () => {
    const title = account?.reconnect ? `Reconnect ${account.name}` : 'Connect a TikTok ad account';
    // Upload-Post's own words about the ad accounts say more than ours, and connecting again would not help.
    if (options.problem) return { title, line: options.problem, button: { ...again, busy: null } };
    if (forms.ads_connect_url) return { title, line: 'TikTok bills the ads there.', href: { url: forms.ads_connect_url, label: 'Continue on TikTok ↗' }, links: [again] };
    return { title, line: 'TikTok bills the ads there.', button: { label: 'Connect TikTok Ads', run: () => connectAds(forms.l_profile), busy: 'launch:connect' } };
  };
  const rows = [
    { ok: options.tiktok_allowed, done: `Upload-Post ${options.plan}`, card: () => ({ title: 'TikTok needs the Basic plan', href: { url: `${UPLOAD_POST_APP}/pricing`, label: 'See the plans ↗' } }) },
    { ok: Boolean(profile) && !profile.tiktok.reconnect, done: handleOf(profile), card: () => ({ title: profile ? `Reconnect ${handleOf(profile)}` : 'Connect your TikTok account', href: { url: UPLOAD_POST_APP, label: 'Open Upload-Post ↗' } }) },
    { ok: Boolean(account) && !account.reconnect, done: account ? [account.name, account.currency].filter(Boolean).join(' · ') : '', card: adsCard },
  ];
  const first = rows.find((row) => !row.ok);
  const done = rows.filter((row) => row.ok);
  return {
    ready: !first,
    profile,
    account,
    card: first
      ? () => {
          const spec = first.card();
          const links = [...(spec.links ?? []), done.length ? { label: `${done.length} of 3 connected`, run: flip('launch-connected') } : null].filter(Boolean);
          return [
            card(base, { ...spec, links }),
            state.open.has('launch-connected') && done.length ? h('ul', { class: 'launch-done' }, done.map((row) => h('li', null, h('span', { 'aria-hidden': 'true' }, '✓ '), row.done))) : null,
          ];
        }
      : null,
  };
}

/**
 * One card of this page, in the shape of the panel's card. `base` is its kicker and tone: the panel's
 * 'Next' when the next action is on this page, a plain card otherwise (the strip above then holds the ink).
 */
function card(base, { title, line = null, button: press = null, href = null, links = [], body = null, lead = null, fine = null, tone = null, kicker = null }) {
  const outline = !base.ink;
  const action = { ...base, ...(tone ? { tone } : {}), ...(kicker !== null ? { kicker } : {}), title, line, fine, links, button: press ? { ...press, outline: press.outline ?? outline } : null };
  const out = href ? link(href.url, href.label, `btn ${outline ? '' : 'primary'}`) : null;
  return nextCard(action, { body, lead: [lead, out].filter(Boolean) });
}

/**
 * Our videos as they will be posted: small posters, numbered by version among `all` (without it, not numbered: beside
 * the ads, which are numbered in their launch). Only ours are pictured on this page.
 */
function posters(videos, all = null) {
  const numbered = (video) => all && !hasName(video);
  return h(
    'div',
    { class: 'launch-posters' },
    videos.map((video) => h('span', { class: 'launch-poster' }, h('img', { src: `${video.ran ? '/launch/video' : '/creative'}/${video.hook}.jpg${video.cover ? `?v=${video.cover.slice(0, 12)}` : ''}`, alt: numbered(video) ? videoName(video, all) : (video.show ?? video.say), decoding: 'async' }), numbered(video) ? h('span', { class: 'launch-num', 'aria-hidden': 'true' }, String(all.indexOf(video) + 1)) : null))
  );
}

/** An ad that ran goes with the words, the page and whoever was left out it had when it goes alone; with any other, as the plan. */
function wordsOfOwn(videos) {
  const { forms } = state;
  const [one, ...more] = videos.filter((video) => forms.l_hooks[video.hook]);
  const own = one?.ran && !more.length ? one : null;
  if (own) Object.assign(forms, { l_own: own.hook, l_text: own.text ?? forms.l_text, l_url: own.page ?? forms.l_url, l_leave: null });
  else if (forms.l_own) Object.assign(forms, { l_own: null, l_text: null, l_url: null, l_leave: null });
}

const nameAndLine = (video, all) => [h('strong', null, videoName(video, all)), video.say ? h('span', { class: 'launch-say' }, `“${video.say}”`) : null];
const ranList = (ran, row) => [h('h3', { class: 'lbl' }, 'They ran before, and can run again'), h('ul', { class: 'launch-versions' }, ran.map(row))];

/** The tick boxes behind 'Choose videos': each version with its opening, and then the ads that ran and can run again. */
function versions(videos, lockedNow) {
  const row = (video) =>
    h(
      'li',
      null,
      h(
        'label',
        null,
        h('input', {
          type: 'checkbox',
          'data-key': `l_hook_${video.hook}`,
          checked: Boolean(state.forms.l_hooks[video.hook]),
          disabled: lockedNow,
          onchange: (event) => {
            state.forms.l_hooks[video.hook] = event.target.checked;
            wordsOfOwn(videos);
            render();
          },
        }),
        nameAndLine(video, videos)
      )
    );
  const [made, ran] = [videos.filter((video) => !video.ran), videos.filter((video) => video.ran)];
  return [
    made.length ? h('ul', { class: 'launch-versions' }, made.map(row)) : null,
    ran.length ? ranList(ran, row) : null,
  ];
}

/** The form, or the question before the posts go out, which takes its place. */
function formCard(data, options, ready, made, base) {
  const { settings, problems, ceiling } = readForm(data, options);
  const { profile, account } = ready;
  const currency = account?.currency ?? '';
  const count = settings.hooks.length;
  const active = state.data.active_run;
  // Videos of an attempt that stopped halfway are already on TikTok: they are not posted twice.
  const posting = settings.mode === 'post';
  // Of the same TikTok account only: another one has none of them.
  const posted = made?.settings?.profile === settings.profile ? settings.hooks.filter((hook) => made?.posts?.[hook]?.state === 'published').length : 0;
  const toPost = posting ? count - posted : 0;
  // What is on that profile from before, or may be: one on its way is not posted twice, and a video made again goes up beside the old one.
  const before = toPost && data.launch?.settings?.profile === settings.profile ? postsOf(data.launch) : { there: [], maybe: [] };
  const beside = before.maybe.length
    ? made
      ? 'It may be public already. If it is, it is not posted again.'
      : 'The video of the last try may be public already: look at your TikTok profile first.'
    : before.there.length && !made
      ? 'The video you published before stays on your profile. If you do not want both, delete it in the TikTok app.'
      : null;
  // While the footage is read the server does not count the videos as made yet and would refuse: wait for it.
  const wait = active ? BUSY : data.reading ? 'Reading the videos…' : null;
  const stop = wait ?? problems[0] ?? null;
  const back = () => {
    state.forms.launch_confirm = null;
    render();
  };

  // TikTok is told when it launches a filmed scene (server/launch.mjs labelledAd); with a pixel on a plain campaign it cannot be.
  const films = data.videos.some((video) => video.kind === 'acted' && settings.hooks.includes(video.hook));
  const label = !films ? '' : settings.goal === 'signups' || !settings.pixel_id ? ' TikTok is told they are made with AI.' : ' TikTok’s AI label is yours to switch on afterwards.';
  // Only signups have been asked of TikTok from here: of anything else it is said once, before it is asked.
  const untried = settings.goal === 'signups' && wanted().tried === false ? ` OpenAdStudio has not launched for ${wanted().many} before: if TikTok says no, you read why, and nothing is spent.` : '';

  if (state.forms.launch_confirm === 'prepare' && !stop) {
    const summary = `${plural(count, 'video')} · ${settings.countries.join(', ')} · ${money(settings.daily_budget, currency, true)} a day · ${plural(settings.days, 'day')}`;
    const caption = String(data.plan?.caption ?? '').trim();
    return h(
      'section',
      { class: 'launch-asking' },
      h('p', { class: 'launch-sum' }, h('span', null, summary), quietButton('Edit', () => {
        state.forms.l_form = true;
        back();
      })),
      toPost
        ? ask({
            title: `Publish ${plural(toPost, 'video')} on ${handleOf(profile)}?`,
            line: 'Public posts, labelled AI-generated. The ads are set up paused: nothing is spent yet.',
            note: beside,
            yes: yesOr(`Yes, publish ${plural(toPost, 'video')}`),
            onYes: () => prepareAds(settings),
            onNo: back,
            busy: state.busy.has('run:launch-ads'),
            // In sight, and whole: anybody can read it from then on.
            fold: [caption ? h('p', { class: 'launch-caption' }, caption) : null, h('p', { class: 'fine' }, 'To take a post down, delete it in the TikTok app. Its ad ends too.')],
          })
        : ask({
            title: `Set up the ${count === 1 ? 'ad' : 'ads'}, paused?`,
            line: posting
              ? 'The videos are already on TikTok. Nothing is published again, nothing is spent.'
              : `The ${count === 1 ? 'video goes to your ad account only and runs as an ad' : 'videos go to your ad account only and run as ads'} of ${handleOf(profile)}. Nothing appears on your profile, nothing is spent yet.${count === 1 ? label.replace('they are', 'it is') : label}${untried}`,
            yes: yesOr(count === 1 ? 'Yes, set it up' : 'Yes, set them up'),
            onYes: () => prepareAds(settings),
            onNo: back,
            busy: state.busy.has('run:launch-ads'),
            fold: posting ? null : foldRow('launch-text', 'What the ad says', null, () => [h('p', { class: 'launch-caption' }, settings.ad_text)]),
          })
    );
  }

  const choice = options.profiles.length > 1 || options.accounts.length > 1;
  const chosen = data.videos.filter((video) => state.forms.l_hooks[video.hook]);
  const fresh = data.videos.filter((video) => !video.ran);
  const some = chosen.length < fresh.length && !chosen.some((video) => video.ran);
  const total = problems.length
    ? h('p', { class: 'bad-text launch-problem' }, problems[0])
    : h('div', { class: 'launch-total' }, h('strong', null, `Up to ${money(ceiling, currency, true)}`), h('span', null, `${money(settings.daily_budget, currency, true)} a day · ${plural(settings.days, 'day')} · ends ${fmtDay(plusDays(settings.days - 1))}`));
  return card(base, {
    title: 'Set the budget',
    line: [`${handleOf(profile)} · billed to ${account?.name ?? 'your ad account'}${currency ? ` (${currency})` : ''}`, choice ? [' ', quietButton('Change', flip('launch-accounts'))] : null],
    body: [
      choice && state.open.has('launch-accounts')
        ? h(
            'div',
            { class: 'launch-pickers' },
            options.profiles.length > 1 ? [h('h3', { class: 'lbl' }, posting ? 'Post from' : 'Runs as'), choose(posting ? 'Post from' : 'Runs as', 'l_profile', options.profiles.map((item) => [item.username, handleOf(item), item.tiktok.reconnect ? 'Reconnect it in Upload-Post' : `Profile “${item.username}”`]))] : null,
            options.accounts.length > 1 ? [h('h3', { class: 'lbl' }, 'Paid by'), choose('Paid by', 'l_account', options.accounts.map((item) => [item.id, item.name, item.currency]))] : null
          )
        : null,
      goalBox(options),
      settings.goal === 'signups'
        ? null
        : choose('How the ads run', 'l_mode', [
            ['ad', 'Ad only', 'Not on your profile'],
            ['post', 'Also a post', 'Public on your profile first'],
          ]),
      h('div', { class: 'launch-row' }, posters(chosen, data.videos), posting ? tag('AI-generated') : null, data.videos.length > 1 ? quietButton(some ? `${chosen.length} of ${plural(fresh.length, 'video')}` : 'Choose videos', flip('launch-videos')) : null),
      state.open.has('launch-videos') && data.videos.length > 1 ? versions(data.videos, Boolean(active)) : null,
      h(
        'div',
        { class: 'launch-fields' },
        input('Countries', 'l_countries', { placeholder: 'US, GB' }),
        input(`Budget a day${currency ? `, ${currency}` : ''}`, 'l_budget', { mode: 'decimal' }),
        input('Days', 'l_days', { mode: 'numeric' }),
        input('Landing page', 'l_url', { placeholder: 'https://' }),
        posting ? null : input(`Ad text · ${[...String(state.forms.l_text ?? '')].length} of ${AD_TEXT_MAX}`, 'l_text', { placeholder: 'What the ad says', wide: true })
      ),
      audienceBox(data, options, settings, account),
      pixelBox(options, settings, account),
      h('p', { class: 'fine launch-brands' }, BRANDS),
    ],
    lead: total,
    button: { label: toPost ? `Publish ${plural(toPost, 'video')}…` : 'Set up the ads…', run: confirmAs('prepare'), disabled: Boolean(stop), busy: 'run:launch-ads' },
    fine: wait,
  });
}

/**
 * TikTok's brand check (notes I4b 11): OpenAdStudio cannot see a logo in a video or on a page, so the setup says what
 * happens when one is there and what to answer.
 */
const BRANDS = 'If your video or your landing page shows TikTok’s logo or another brand’s, TikTok may pause the ad for a brand check. Answer it within 7 days: “I am not selling this brand.”';

/** A launch that stopped before the ads existed: what happened, what is kept, and the one way on. */
function stoppedCard(made, run, base) {
  const cancelled = run?.status === 'cancelled';
  const reason = cancelled ? '' : sentence(made.error && made.error !== 'Stopped.' ? made.error : run ? failureText(run) : '');
  // Once the campaign exists every post is out: going on only builds what is left, with the settings approved before.
  // Before that, going on may publish more videos, so it asks first like the form does.
  const built = Boolean(made.campaign?.id);
  return card(cancelled ? base : { ...base, tone: 'failed', kicker: 'Failed' }, {
    title: cancelled ? 'You stopped the launch' : 'Launch stopped halfway',
    line: [reason, keptText('launch-ads')].filter(Boolean).join(' '),
    button: {
      label: built ? 'Continue the launch' : 'Continue the launch…',
      run: built ? () => prepareAds(made.settings) : confirmAs('prepare'),
      pays: built,
      busy: 'run:launch-ads',
      disabled: Boolean(state.data.active_run),
      outline: !base.ink,
    },
    links: [
      // What TikTok refused is refused again with the same words: the form opens with them, and the next one is a new campaign.
      built ? { label: 'Change the settings', run: () => resetLaunch() } : null,
      run ? { label: 'See the log', run: () => openRun(run.id) } : null,
    ].filter(Boolean),
  });
}

// ------------------------------------------------------- the campaign

/**
 * The video a launched version runs with, as { base, stamp, say }: the copy kept with the launch, else the made one
 * while it is still the one launched. Null when it is nowhere: a later video of the same name is never shown for it.
 */
export function adVideo(made, hook) {
  const ad = made?.ads?.[hook];
  const ran = made?.videos ? made.videos[hook] : made?.plan_hash;
  const video = (state.data.creative.videos ?? []).find((item) => item.hook === hook && ran && [item.version_hash, item.plan_hash].includes(ran));
  // A launch that is tried again may take another cover, and its copy with it.
  const { cover } = made?.creatives?.[hook] ?? {};
  if (ad?.kept || ad?.own_video) return { base: `/launch/video/${hook}`, stamp: cover ? `${made.id}-${cover.slice(0, 12)}` : made.id, say: video?.say };
  return video ? { base: `/creative/${hook}`, stamp: Date.parse(video.made_at) || 0, say: video.say } : null;
}

/**
 * The competitor ad a launch was built like, as { ad, label, model }, read from the plan it came from. Null once the
 * plan on file is another: whose ad that one follows says nothing about these.
 */
export function launchModel(made) {
  const { plan, model } = state.data.creative;
  const ran = plan?.hooks.filter((hook) => made?.ads?.[hook.id]) ?? [];
  if (!ran.length) return null;
  if (isFilms(plan)) {
    const ad = ran.map((hook) => adById(hook.follows)).find(Boolean);
    return ad ? { ad, label: 'Their ad', model: null } : null;
  }
  if (!model) return null;
  if (model.gone) return { ad: null, label: 'Their ad', model };
  const ad = adById(model.ad_id);
  return ad ? { ad, label: model.source === 'derived' ? 'Their closest ad' : 'Their ad', model } : null;
}

/** What an ad is called here: a filmed scene, or a version made outside OpenAdStudio, by its own name; any other by its place. */
const nameOf = (ad, index) => ad?.label || `Version ${index + 1}`;

/** One version as TikTok has it: its video (a click plays it), what it opens with, and where it stands. */
function adCard(data, made, hook, index) {
  const ad = made.ads[hook];
  const post = made.posts?.[hook];
  const label = nameOf(ad, index);
  const video = adVideo(made, hook);
  const read = state.data.results?.results;
  // What the ad was launched with; for one launched before that was kept, its video's line or the last numbers'.
  const said = ad?.say ?? video?.say ?? (read?.launch_id === made.id ? read.rows.find((row) => row.hook === hook)?.say : null);
  const [word, tone] = adState(made, hook);
  const now = adNow(hook);
  return h(
    'li',
    { class: `lc-ad ${tone ? `is-${tone}` : ''}` },
    video
      ? h(
          'button',
          { class: 'cut-play lc-poster', type: 'button', 'aria-label': `Play ${label.toLowerCase()}`, onclick: () => playVideo(`${video.base}.mp4?v=${video.stamp}`, label) },
          h('img', { src: `${video.base}.jpg?v=${video.stamp}`, alt: '', decoding: 'async' }),
          h('span', { class: 'lc-play', 'aria-hidden': 'true' })
        )
      : h('div', { class: 'lc-poster none', 'aria-hidden': 'true' }),
    h('p', { class: 'lc-ad-name' }, h('strong', null, label), h('span', { class: `lc-state ${tone}` }, word)),
    // Of a version in a campaign of its own, what it spends and until when: each has its own.
    ad?.campaign_id && isOn(hook) ? h('p', { class: 'lc-of' }, `${money(now.daily, made.account?.currency ?? '', true)} a day · ${now.ends_at ? `ends ${fmtEnd(now.ends_at)}` : 'until you turn it off'}`) : null,
    said ? h('p', { class: 'lc-ad-say clamp3', title: said }, `“${said}”`) : null,
    ad?.note ? h('p', { class: 'lc-ad-note' }, ad.note) : null,
    post?.url && made.settings.mode === 'post' ? link(post.url, 'See the post ↗', 'link-btn') : null
  );
}

/** The days of the test as a bar, or the money once TikTok's numbers have been read for this launch. No bar once nothing more is spent. */
function meter(made, currency) {
  const spent = spentOf(made);
  const most = mostOf(made);
  const daily = perDay(made);
  const { day, days } = testDays(made);
  const ends = lastDay(made);
  return h(
    'div',
    { class: 'lc-meter' },
    h(
      'div',
      { class: 'lc-figures' },
      h('p', null, h('span', { class: 'lbl' }, spent === null ? 'At most' : 'Spent'), h('strong', null, money(spent ?? most, currency, true)), most > (spent ?? most) ? h('span', { class: 'lc-of' }, `of ${money(most, currency, true)}`) : null),
      daily ? h('p', null, h('span', { class: 'lbl' }, 'A day'), h('strong', null, money(daily, currency, true))) : null,
      h('p', null, h('span', { class: 'lbl' }, day ? 'Day' : 'Days'), h('strong', null, day ? `${day} of ${days}` : String(days)), ends ? h('span', { class: 'lc-of' }, `${isOver(made) ? 'ended' : 'ends'} ${ends}`) : null)
    ),
    most === spent ? null : h('progress', { class: 'lc-bar', max: spent === null ? days : most, value: spent ?? day, 'aria-label': spent === null ? `Day ${day} of ${days}` : `${money(spent, currency, true)} spent of ${money(most, currency, true)}` })
  );
}

/**
 * Whether TikTok marks the ads as made with AI, for the filmed scenes: it was told at launch, or the owner has to
 * switch it on. Null for the ads from before: they carry the notice in the picture.
 */
function aiLabel(made) {
  const films = made.settings.hooks.map((hook, index) => [made.ads[hook], made.ads[hook]?.label || `Version ${index + 1}`]).filter(([ad]) => ad && 'ai_label' in ad);
  const without = films.filter(([ad]) => !ad.ai_label).map(([, name]) => name);
  if (!films.length) return null;
  if (!without.length) return films.length === 1 ? 'TikTok was told, and marks the ad.' : 'TikTok was told, and marks the ads.';
  const which = without.length === films.length ? (films.length === 1 ? 'the ad' : 'each ad') : without.map((name) => `“${name}”`).join(' and ');
  return `TikTok was not told. In TikTok Ads Manager, open ${which} and switch on “This ad contains AI-generated content”.`;
}

/** The terms of the campaign, each in a box of its own: nothing here is folded away. */
function facts(made) {
  const { settings, account, identity } = made;
  const box = (label, value, wide = false) => (value ? h('div', { class: wide ? 'lc-fact wide' : 'lc-fact' }, h('span', { class: 'lbl' }, label), h('span', { class: 'lc-fact-value' }, value)) : null);
  return h(
    'div',
    { class: 'lc-facts' },
    box('Runs as', identity?.name ?? (settings.profile ? `@${settings.profile}` : null)),
    box('Paid by', account?.name),
    box('Shown to', shownTo(made)),
    box('Sends to', link(settings.landing_url, hostOf(settings.landing_url))),
    box(capital(counted().many), settings.pixel_id || Object.values(made.ads ?? {}).some((ad) => ad.tracked) ? `Counted by TikTok, with ${state.launch.options?.pixels?.find((item) => item.id === settings.pixel_id)?.name ?? 'your pixel'}` : 'Not counted by TikTok: these ads have no pixel. Add them by hand in Improve.', true),
    box('Made with AI', aiLabel(made), true),
    box(settings.mode === 'post' ? 'How' : 'The ad says', settings.mode === 'post' ? 'Each video is a public post, and the ad runs on it.' : settings.ad_text, true)
  );
}

/**
 * The videos made after these ads were launched and not among them. One goes beside the ads that run (or ran) in a
 * campaign of its own, with its price on the button; where that cannot be done (ads that look for clicks), one campaign
 * runs from here at a time, and the owner reads what to do first. Running ads have their own button to pause them, right below.
 */
function waitingCard(data, made, base) {
  const fresh = data.videos.filter((video) => data.waiting?.includes(video.hook));
  // While one is being added the bar at the top says it.
  if (!fresh.length || state.data.active_run?.task === 'add-ad') return null;
  const adding = toAdd();
  const asking = adding ? offerAsk('launch') : null;
  if (asking) return asking;
  const one = fresh.length === 1;
  const [first] = fresh;
  // One that is among the ads is called as its ad is, right below; any other by its own name, when it has one.
  const ad = made.ads[first.hook];
  const name = ad ? nameOf(ad, made.settings.hooks.indexOf(first.hook)) : first.kind === 'acted' ? first.show : null;
  const live = isLive(made);
  const busy = Boolean(state.data.active_run);
  const apart = {
    label: 'Set up a new campaign',
    run: () => {
      state.forms.l_hooks = Object.fromEntries(data.videos.map((video) => [video.hook, fresh.includes(video)]));
      return resetLaunch();
    },
    busy: 'launch:reset',
    disabled: busy,
    outline: true,
  };
  // The 'Next' is on Improve, in the menu: here it would be a second one.
  return card({ ...base, ink: Boolean(adding) && base.ink, tone: 'setup', kicker: '' }, {
    // Of a version that is among the ads, what is new is its video.
    title: one ? (ad ? `“${name}” has a newer video` : adding ? `${name ? `“${name}”` : 'A new video'} is ready` : `${name ? `“${name}”` : 'A new video'} is not launched yet`) : adding ? `${fresh.length} new videos are ready` : `${fresh.length} new videos are not launched yet`,
    line: adding
      ? (addFailed() ?? (live ? 'It can run beside your other ads.' : 'It can run now. Your other ads stay off.'))
      : live
        ? `One campaign runs from here at a time. To launch ${one ? 'it' : 'them'}, pause these ads first.`
        : `Launch ${one ? 'it' : 'them'} in a new campaign. These ads stay paused on TikTok.`,
    body: h('div', { class: 'launch-row' }, posters(fresh)),
    button: adding ? { label: offerLabel('add', adding), run: openOffer('add', adding, 'launch'), disabled: busy } : live ? null : apart,
    links: adding ? [...fresh.filter((video) => video.hook !== adding && data.add?.[video.hook]).map((video) => ({ label: offerLabel('add', video.hook), run: openOffer('add', video.hook, 'launch') })), ...(live || busy ? [] : [apart])] : [],
  });
}

/**
 * The ads exist on TikTok: where they stand, each version with its video, the terms, and the one thing to do.
 * `earlier`: paused ads of a plan before the one on the page, under the form that launches the new videos.
 */
function adsBody(data, made, base, { earlier = false } = {}) {
  const { settings, account } = made;
  const currency = account?.currency ?? '';
  const ends = lastDay(made);
  const live = isLive(made);
  // What turning every ad on would cost at most: the server's, and what the yes approves. Null with none to turn on.
  const { all } = data;
  const ended = isOver(made);
  const busy = Boolean(state.data.active_run);
  const asking = !live && !ended && all && state.forms.launch_confirm === 'start';
  const count = Object.keys(made.ads).length;
  const waiting = live && settings.hooks.every((hook) => adNow(hook)?.standing === 'review');
  const refused = settings.hooks.filter((hook) => !made.ads[hook] || ['rejected', 'broke'].includes(adNow(hook)?.standing) || (made.ads[hook].note && isOn(hook))).length;

  const [mark, title, line] = live
    ? waiting
      ? [h('span', { class: 'live' }, 'Live'), 'TikTok is reviewing your ads', 'They start by themselves once approved, usually within a day. Nothing is spent before.']
      : [...(anyOn(made) ? [h('span', { class: 'live' }, 'Live'), `Running since ${fmtDay(made.live_since)}`] : [null, `Your ${count === 1 ? 'ad is' : 'ads are'} not running`]), refused ? `${plural(refused, 'ad')} ${refused === 1 ? 'needs' : 'need'} a look.` : null]
    : ended
      ? [h('span', { class: 'lc-mark' }, 'Ended'), `This test ended ${ends}`, 'Nothing is published twice.']
      : [h('span', { class: base.ink ? 'lc-mark next' : 'lc-mark' }, made.live_since ? 'Paused' : base.ink ? 'Next' : 'Paused'), all || !made.live_since ? `${plural(count, 'ad')} ready, paused` : 'Your ads are off', made.brought ? 'They came from a computer. Turn them on in TikTok Ads Manager, or run them again from here.' : made.live_since ? 'Nothing is being spent.' : `Nothing is spent until you turn ${made.settings.hooks.length === 1 ? 'it' : 'them'} on.`];
  // Ads that end on different days have no amount a day until the last one: only what they come to is true.
  const apart = new Set((all?.hooks ?? []).map((hook) => fmtEnd(adNow(hook)?.ends_at))).size > 1;
  // They can be turned on again until something else is launched: said, so nobody looks for them here afterwards.
  const said = earlier ? 'Nothing is being spent. A new launch takes their place on this page; on TikTok they stay as they are.' : line;

  // The one worth running again: the only one, or the best by the numbers of these ads. With neither, they choose in the form.
  const { results, decision } = state.data.results;
  const best = [count === 1 ? Object.keys(made.ads)[0] : results?.launch_id === made.id ? decision?.best : null].find(canRunAgain);
  // Ones that came from a computer are not turned on from here (server/launch.mjs notFromHere): their videos run again in a new campaign.
  const anew = ended || made.brought;
  const refresh = quietButton('Refresh', () => checkAds(), state.busy.has('launch:refresh'));
  const actions = live
    ? [button('Pause the ads', () => pauseAds(), { busy: state.busy.has('launch:pause') }), refresh]
    : anew && earlier
      ? []
      : anew
      ? [button(best && count > 1 ? `Run ${nameOf(made.ads[best], settings.hooks.indexOf(best))} again` : 'Run it again', () => (best ? runAgain(best) : resetLaunch()), { tone: base.ink ? 'primary' : '', busy: state.busy.has('launch:reset'), disabled: busy }), ended ? null : refresh]
      : !all
      ? // Each was turned off by itself, so turning them all on wakes none: they are turned on one by one.
        [button('Choose which to turn on…', () => go('improve')), refresh]
      : [button(made.live_since ? 'Turn on again…' : 'Turn the ads on…', confirmAs('start'), { tone: earlier ? '' : 'primary', disabled: busy }), refresh];

  const theirs = launchModel(made);
  const follows = theirs?.ad ? link(theirs.ad.source_url, `Follows ${competitorName(theirs.ad)}'s ad ↗`, 'link-btn') : theirs ? link(theirs.model.source_url, 'Follows their ad ↗', 'link-btn') : null;

  const there = `https://ads.tiktok.com/i18n/perf/campaign?aadvid=${encodeURIComponent(account?.id ?? '')}`;
  return [
    unreadBox(made, { name: 'TikTok', manager: 'TikTok Ads Manager', url: there, onYes: () => resetLaunch(true), busy: state.busy.has('launch:reset') }),
    h(
      'section',
      { class: `lc-hero ${live ? 'is-live' : ended ? 'is-ended' : 'is-paused'}` },
      h('div', { class: 'lc-hero-top' }, h('div', { class: 'lc-hero-text' }, mark, h('h2', null, title), said ? h('p', null, said) : null), asking ? null : h('div', { class: 'actions lc-actions' }, actions)),
      // The question takes the place of the buttons; the amount on its yes is the one sent.
      asking
        ? ask({
            title: 'Turn the ads on?',
            line: `TikTok can spend up to ${money(all.amount, currency, true)} from ${account?.name ?? 'your ad account'}${apart ? ` in all; the last one ends ${fmtEnd(all.ends_at)}` : `: ${money(all.daily ?? perDay(made), currency, true)} a day${all.ends_at || ends ? ` until ${all.ends_at ? fmtEnd(all.ends_at) : ends}` : ''}`}. Pause any time.`,
            yes: yesOr(`Yes, spend up to ${money(all.amount, currency, true)}`),
            onYes: () => turnOnAds(all.amount),
            onNo: () => {
              state.forms.launch_confirm = null;
              render();
            },
            busy: state.busy.has('launch:start'),
          })
        : null,
      meter(made, currency),
      busy && !live && !asking ? h('p', { class: 'fine' }, BUSY) : null
    ),
    h('ul', { class: `lc-ads n-${Math.min(settings.hooks.length, 6)}` }, settings.hooks.map((hook, index) => adCard(data, made, hook, index))),
    facts(made),
    h(
      'p',
      { class: 'lc-foot' },
      account?.id ? link(there, 'Open TikTok Ads Manager ↗', 'link-btn') : null,
      follows,
      // A running campaign cannot be set aside: it has to be paused first.
      live || anew || earlier ? null : h('button', { class: 'link-btn', type: 'button', title: 'Starts a new campaign. The posts are kept.', disabled: busy || state.busy.has('launch:reset'), onclick: () => resetLaunch() }, 'Change the settings'),
      made.checked_at ? h('span', { class: 'lc-checked' }, `Checked ${fmtTime(made.checked_at)}`) : null
    ),
  ];
}

/** 'Connect · Publish · Turn on' under the title, the stage the launch is at in ink and the others dim. */
function path(stage) {
  if (!stage) return null;
  return h('span', { class: 'launch-path' }, [['connect', 'Connect'], ['publish', 'Set up'], ['turn', 'Turn on']].map(([key, word]) => h('span', { class: key === stage ? 'on' : null, 'aria-current': key === stage ? 'step' : null }, word)));
}

/** The panel's next action in one line, when it belongs to another page. */
function strip(action) {
  // A run is already said by the bar at the top of the page.
  if (action.run) return null;
  // Here the ads' own 'Live' mark is the one Live on the page: an action from Improve that is live reads as the next step.
  const shown = action.tone === 'live' ? { ...action, strip: { tone: 'next', ...(action.strip ?? {}), button: action.strip?.button ?? (action.button ? { ...action.button, outline: false } : null) } } : action;
  return nextCard(shown, { size: 'strip' });
}

export function launch() {
  const { launch: data, connections, active_run: active, runs } = state.data;
  const box = state.launch;
  const action = nextAction();
  const running = active?.task === 'launch-ads';
  // The question about TikTok's ads is read alone, and work on them too.
  const others = running ? null : networksOnLaunch();
  const made = launchNow();
  // Of an earlier plan, and paused (ads that run are never history, server/launch.mjs launchState).
  const earlier = made ? null : data.launch;
  const earlierAds = Boolean(earlier && Object.keys(earlier.ads).length && earlier.status === 'paused');
  const hasAds = Boolean(made && Object.keys(made.ads).length && ['paused', 'live'].includes(made.status));
  const stopped = !running && made && ['failed', 'preparing'].includes(made.status) ? made : null;
  const lastRun = runs.find((run) => run.task === 'launch-ads') ?? null;
  const connected = connections.upload_post.connected;
  // While the footage is read the server counts no video as made yet; the ones the last production made are the ones to launch,
  // as the card on every page already says.
  const videos = data.videos.length ? data.videos : videosInTest().map((video) => ({ hook: video.hook, say: video.say, show: video.show, seconds: video.seconds, kind: video.kind }));
  const ran = (data.ran ?? []).filter((video) => !videos.some((one) => one.hook === video.hook));
  const form = { ...data, videos: [...videos, ...ran], reading: !data.videos.length && videos.length > 0 };
  // With no video made there is nothing to launch, unless an ad that ran was chosen to run again, or was on its way.
  const something = videos.length > 0 || ran.some((video) => state.forms.l_hooks?.[video.hook] || made?.again?.includes(video.hook));
  const wantsOptions = connected && something && !hasAds;
  // Asked after this page is drawn, not while: the answer redraws it.
  const old = optionsAreOld();
  if (wantsOptions && (!box.options || old) && !box.loading && !box.error) setTimeout(() => loadLaunchOptions(old), 0);
  // Footage still being read can make the videos look older than the plan for a moment: look again.
  if (state.data.creative.reading) refreshSoon(1500);
  // Not while the ads are what the page shows: the form is filled for the videos it is going to launch.
  if (!hasAds) seed(form, old ? null : box.options);

  // The next action is this page's own (or a run is on, which the bar says): its cards carry the 'Next' and the ink.
  // Otherwise the strip above holds both and this page's controls are outlined.
  const mine = Boolean(action.run) || (action.view === 'launch' && action.tone !== 'setup' && !action.asked) || Boolean(action.add);
  const base = { view: 'launch', n: 5, short: 'Launch', links: [], needs: null, ink: mine, ...(mine ? { tone: 'next', kicker: 'Next · step 5 of 6' } : { tone: 'setup', kicker: '' }) };
  // A question is about the ads there were when it was opened: with others prepared since, it closes and they are seen first.
  if (![undefined, data.launch?.id ?? null].includes(state.forms.launch_asked)) Object.assign(state.forms, { launch_confirm: null, launch_asked: undefined });
  const asking = Boolean(state.forms.launch_confirm);
  missing = false;

  // What was asked of the agent here is told to it from here: no other card of the page says it.
  const waits = codeAsked();
  let said = null;
  const page = (stage, ...content) =>
    h(
      'div',
      { class: 'page launch-page' },
      pageHead({ eyebrow: 'Step 5 of 6', title: 'Launch the ads', line: path(stage) }),
      earlier && !earlierAds ? h('p', { class: 'fine launch-earlier' }, 'Launching these videos starts a new campaign.') : null,
      said,
      waits && !running && !asking ? askedBox(waits) : null,
      mine || asking || (waits && action.asked) ? null : strip(action),
      content,
      earlierAds ? h('section', { class: 'sec' }, h('h2', { class: 'lbl' }, 'Your earlier ads'), adsBody(form, earlier, { ...base, ink: false }, { earlier: true })) : null,
      others
    );

  // An edit asked for from the question belongs to that one launch.
  if (running || hasAds) state.forms.l_form = false;
  if (running) return page('publish', h('p', { class: 'fine launch-leave' }, 'You can leave this page.'));
  if (hasAds) return page(made.status === 'live' || isOver(made) ? null : 'turn', waitingCard(form, made, base), adsBody(form, made, base));
  if (!something) return h('div', { class: 'page launch-page' }, pageHead({ eyebrow: 'Step 5 of 6', title: 'Launch the ads' }), locked(lockFor('launch') ?? { sentence: BLOCKED.videos, label: 'Go to Create', view: 'create' }), ran.length ? ranList(ran, (video) => h('li', { class: 'launch-past' }, nameAndLine(video, ran), quietButton('Run it again…', () => runAgain(video.hook), state.busy.size > 0))) : null);

  const resumeAsked = state.forms.launch_confirm === 'prepare' || state.forms.l_form;
  if (stopped && (stopped.campaign?.id || !resumeAsked)) return page('publish', stoppedCard(stopped, lastRun && ['failed', 'cancelled'].includes(lastRun.status) ? lastRun : null, base));

  if (!connected) {
    missing = true;
    return page('connect', card(base, { title: 'Connect Upload-Post', line: 'It publishes the videos and runs the ads.', button: { label: 'Connect Upload-Post', run: () => signIn('upload-post'), busy: 'oauth:upload-post' } }));
  }
  if (box.error) {
    missing = true;
    return page('connect', card(base, { tone: 'failed', kicker: 'Failed', title: 'Upload-Post did not answer', line: sentence(box.error), button: { label: 'Try again', run: () => loadLaunchOptions(true), disabled: box.loading } }));
  }
  if (!box.options || old) return page('connect', h('p', { class: 'empty checking launch-checking' }, h('span', { class: 'spin' }), 'Checking your accounts…'));

  const ready = needs(box.options, base);
  if (!ready.ready) {
    missing = true;
    return page('connect', ready.card());
  }
  // A launch that stopped halfway goes on with what it was made for.
  const before = stopped ? null : beforeBudget(data, box.options);
  if (before === 'ask') return page('publish', wantedCard(ready.account, base));
  if (!asking) said = wantedLine(ready.account);
  if (before === 'wait') return page('publish', waitCard(box.options, base));
  // While the agent has it there is nothing to do here but launch for clicks.
  if (before === 'code') return page('publish', waits ? h('p', { class: 'launch-until' }, 'You can go on without it. ', quietButton(meanwhile().label, meanwhile().run)) : codeCard(data, box.options, ready.account, base));
  return page('publish', formCard(form, box.options, ready, made, base));
}
