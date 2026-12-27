# What counts: one record for each business

Until now OpenAdStudio looked for signups, counted signups and spoke of signups. A shop wants sales and a clinic wants people who get in touch. From here on each business says what counts, everything reads it from one record, and the person's own agent puts the code on their site and checks that TikTok hears it. The owner asked for this on 23 Dec 2026, for the web version ("el agente suyo que gestione también el tema del pixel, registros o conversiones"), and it serves the local panel as well.

**With no record a business counts signups,** with the values, names and words there were. Then nothing on file changes, no text changes, and every test that was there passes. This is the rule everything else gives way to.

This file is the contract between who changes the server and who changes the page. Change it when a name or a shape here has to change.

## `server/conversions.mjs`: pure, and the only place with TikTok's names

```js
export const KINDS = {
  //             words                                            what the site sends                     what TikTok looks for         what its report calls it                                              people who did it
  signup:       { one: 'signup',       many: 'signups',       did: 'signed up',              event: 'CompleteRegistration', also: [],                  look_for: 'ON_WEB_REGISTER',  report: { count: 'user_registration', value: 'total_user_registration_value' },  audience: 'COMPLETE REGISTRATION', audience_name: 'Signed up' },
  purchase:     { one: 'sale',         many: 'sales',         did: 'bought',                 event: 'Purchase',             also: ['CompletePayment'], look_for: 'SHOPPING',         report: { count: 'complete_payment',  value: 'total_complete_payment_rate' },    audience: 'COMPLETE PAYMENT',      audience_name: 'Bought', money: true },
  lead:         { one: 'lead',         many: 'leads',         did: 'left their details',     event: 'Lead',                 also: ['SubmitForm'],      look_for: 'FORM',             report: { count: 'form',              value: 'total_form_value' },               audience: 'PIXEL SUBMIT FORM',     audience_name: 'Left their details' },
  contact:      { one: 'contact',      many: 'contacts',      did: 'got in touch',           event: 'Contact',              also: [],                  look_for: 'CONSULT',          report: { count: 'online_consult',    value: 'total_online_consult_value' },     audience: 'CONTACT',               audience_name: 'Got in touch' },
  subscription: { one: 'subscription', many: 'subscriptions', did: 'subscribed',             event: 'Subscribe',            also: [],                  look_for: 'ON_WEB_SUBSCRIBE', report: { count: 'on_web_subscribe',  value: 'total_on_web_subscribe_value' },   audience: 'PIXEL SUBSCRIBE',       audience_name: 'Subscribed', money: true },
  download:     { one: 'download',     many: 'downloads',     did: 'downloaded it',          event: 'Download',             also: [],                  look_for: 'DOWNLOAD_START',   report: { count: 'download_start',    value: 'total_download_start_value' },     audience: 'DOWNLOAD',              audience_name: 'Downloaded' },
};
```

Every kind also has `buttons` (the words of TikTok's buttons that fit it, in the order they are preferred; signup keeps today's list) and `line` (when it counts, in a few words: "when somebody makes an account"). The names come from TikTok's own pages (ids 1739585696931842, 1739361474981889 and the ones in the facts of the pixel). Only signup has been tried against TikTok itself: the rest is marked `tried: false`, and whoever launches with one is told, once, that TikTok has the last word.

A booking is not offered yet. TikTok documents it only through a custom conversion and nobody has tried it: a business that takes bookings counts them as leads or as contacts.

```js
export function normalizeConversion(raw)      // the record, coerced: { kind, most, installed, checked, set_by, at }. Nonsense is the default.
export function kindOf(record)                // KINDS[record.kind], with its `kind`
export function proposeKind(business)         // from the site's main call to action (business.offer.main_cta): buy, shop, order → purchase; quote, book, apply → lead; call, message, contact → contact; download → download; else signup
export function heard(pixel, kind)            // whether TikTok says the pixel has that event: by its name, its old name or its look_for
export function siteCode(kind, { code, id, value, currency })   // the line a site runs, exactly. `id`, `value` and `currency`: what the site calls them
```

It also has what the rest is made with: `countedBy(launch)`, `wordsOf`, `howMany`, `chose` and `mostFor` (the record), `eventsOf`, `hears`, `pixelOf` and `countedOf` (pixels), `serverBody` and `baseCode` (the code of a site). `server/counting.mjs` is the record on the disk, and `server/conversion-guide.mjs` writes what the tool's `see` answers.

## The record: `workspaces/<business>/conversion.json`

```json
{ "v": 1, "kind": "purchase", "most": 25, "currency": "EUR", "set_by": "owner", "at": "…",
  "installed": { "where": "src/checkout/done.tsx", "how": "code", "server": false, "at": "…" },
  "checked": { "at": "…", "pixel_id": "…", "active": true, "heard": true, "browser": 41, "server": 41, "from_ads": 3 } }
```

- `most`: what the owner would pay for one at most, in the ad account's currency. It takes the place of the usual price in `decide()`, at once, also for ads that run. Null: 10 euros or dollars, or about that in the currency of the account (`server/currency.mjs mostIn`). An ad that costs more than what they said may still be the best, or one to keep, and stays on, but no more days are proposed for it: `dear` is then that amount, on its row of `results.decision.rows` and, for the best, on `results.decision`, and is not there otherwise.
- `currency`: the one `most` was said in, once the ad account has said its own. Of an account in another one `most` says nothing, and the usual price is taken. A record from before has none, and is taken as it was. The most it can be is by currency too (`dearestIn`): 100,000 euros, or about that.
- Changing `kind` empties `installed` and `checked`. Ads that exist go on counting what they were made to look for.
- `pixel`, only once it is known: the code of the pixel that is on this business's site. An ad account may have the pixels of several sites. It comes with `installed`, or from `create_pixel`, and stays when `kind` changes.
- `set_by` is who said what counts, `owner` or `agent` (what the owner told it). What is learnt before anybody says so (where the code is, what TikTok answered, which pixel) is written down with `set_by` null: it does not answer for the owner.
- `most` is of the kind it was said for: 60 for a sale says nothing of what a signup may cost. When the kind changes, what was said for the one before stays in `was` (`{ "signup": 12 }`, only when there is any), and ads that still count that kind are judged by it.
- A launch keeps what it was made with in `launch.counts` (the kind), written only when it is not signup, and also when it looks for clicks: its ads are told by what they bring all the same. Everything about ads that exist reads that one, never the business's record. A launch without it counts signups.

## What keeps its name

`goal` on file stays `clicks` or `signups`, and a row of results keeps `signups`, `cost_per_signup`, `signups_tiktok` and `signups_by`. They now mean "what the business counts", of whatever kind; only the words people read change. A second set of names would be two truths. New, and only for the kinds with `money`: `value` on a row and on the totals (what TikTok says they were worth, in the ad account's currency), and `returned` (value / spend). What the owner says they were worth goes before TikTok's, and is kept in `results/values.json` as their counts are in `results/signups.json`. `results/latest.json` says `counts` (the kind) when it is not signups.

From an agent, `launch` takes `goal: "results"` as well, which is the same as `signups`.

## Where it is used

| What | Now |
| --- | --- |
| Smart+ campaign | `optimization_event` is the kind's `look_for`. The rest is as it is. |
| Reading the pixels | Each keeps its `events` (`[{ event, look_for }]`). In what `GET /api/launch/options` answers, each also says `heard`: whether it has heard what the business counts now (`heard()`), because the page has no names of TikTok to work it out with. |
| Launching for results | Signups: as today. Any other kind: the pixel has to have heard the event once (`heard`); until then the step before is installing it, and the owner may launch for clicks. |
| Numbers | Signups: as today (`web_events`). Any other kind: TikTok's report with the kind's own fields, through Upload-Post's `tiktok_ads_read` action `api_get`, endpoint `report/integrated/get`; if that is refused, `conversion` of the plain insights for ads that look for it. A refusal never erases what was counted before. And a zero is a count only once the pixel has heard one: ads that look for clicks because the code is not on the site yet have `signups: null`, so none is called bad for what nobody counts. |
| Audience of who did it | The kind's `audience` and `audience_name`: "Bought · My shop". Left out by default, as "Signed up" is. |
| An ad that ran, for another kind | It goes into a new campaign, alone and as it ran: its video from the ad account's library, its words, its page, and whoever it was left out for besides who did what counts now (`launch.mjs ranBefore`). The page asks what it is to look for when nobody ever said, and once the ads are off and TikTok hears the new kind, the next step is that instead of turning the old one on. |
| Buttons | The kind's. |
| The call on each ad | `decide()` with the record's `most`. By how many, never by what they were worth. |
| Words | "signup" and "signups" wherever a person or an agent reads them: the pages, `status`, `look`, the questions, the reviews, what the planner is told of the owner's own ads. |

## Routes and what the page reads

| Route | Body → answer |
| --- | --- |
| `PUT /api/conversion` | `{ kind, most }`, either of them alone too → `{ conversion }`. Refused while an ad is being prepared. |
| `POST /api/conversion/installed` | `{ where, how: "code" \| "app" \| "tag manager", server, pixel }` → `{ conversion }`. `pixel` is the code of the one that is there, when it is known, and then `check` looks at that one. From the page of the local panel, where nobody knows the file, `where` is the address of the site. |
| `POST /api/conversion/check` | Asks TikTok: the pixel, its events, and what it counted in 30 days (`measurement_get_pixel_stats`). At most once every 2 minutes. → `{ conversion }`. |
| `POST /api/conversion/pixel` | `{ name }` → `{ pixel }`: the one of that name when the ad account has it already, else a new one. What the tool's `create_pixel` asks; the page goes on with `POST /api/launch/pixel`. |
| `GET /api/agent/conversion` | → `{ text }`: what the tool's `see` answers. |
| `PUT /api/results/signups` | As it was, and `{ hook, count, value }` too: `value` is what the owner says they were worth, only for the kinds with `money`. Without it, or null, what was said before stays while the count is the same, and goes with another count. |
| `POST /api/requests` `{ task: "count-results" }` | Web version: leaves it for the person's agent, like any other request → 202 `{ request }`. Done when the agent says `installed`. |

`GET /api/state` brings, read from the disk and never from the network:

```json
"conversion": { "kind": "purchase", "one": "sale", "many": "sales", "did": "bought", "money": true, "line": "when a payment goes through",
  "audience_name": "Bought", "tried": false, "chosen": true, "proposed": "purchase", "most": 25, "most_now": 25, "event": "Purchase", "code": "ttq.track('Purchase', …)",
  "installed": null, "checked": null,
  "kinds": [{ "kind": "signup", "one": "signup", "many": "signups", "line": "when somebody makes an account" }] }
```

`chosen` is false while nobody has said what counts: with no record, or with one whose `set_by` is null. `launch.counts` in the state (beside `launch.launch`, whose own `counts` is only the kind) is `{ kind, one, many, did, money }` of the ads on file, always there when there is a launch.

`serves` in the state goes from 3 to 4, and with it `NEEDS` in `web/core.js` and in `server/mcp.mjs` (tests hold the three equal): a panel from before has none of this, and the page that loads over it has to say so.

## The tool `conversion`, in both servers

`conversion { action, … }`:

- `see`: what counts and the most it may cost, the pixel, what TikTok has heard, what is missing, and how to put it on this business's site: `agent/guides/conversions.md` with the pixel's own code and the exact event in their place.
- `set { kind, most }`: only what the owner said. Asks nothing: it spends nothing.
- `create_pixel { name }`: gives the one with that name when it is there already. Free.
- `installed { where, how, server, pixel }`: after the code is on the site that people see, not on a branch.
- `check`: whether TikTok hears it.
- `count { ad, count, value }`: what the owner counted by themselves. The tool `signups` stays, and does the same without `value`.

`status` sends to it when it is what comes next: before the first launch, when nobody said what counts and no pixel of the ad account counts signups already (the page asks in the same case); when it is not installed or not heard; and what the person asked for on the page.

## The guide, `agent/guides/conversions.md`

What the agent does in the owner's site, in order, for a site in code: look for a TikTok pixel that is there already; put the base code in the head of every page, on a branch; tie it to the site's own banner of cookies (`holdConsent`, `grantConsent`, `revokeConsent`), and stop and say so when there are visitors from Europe and no banner; send the event when the result is certain (account made, payment accepted, form saved), never on the click of a button, with an `event_id` of its own and with `value` and `currency` when there is money; keep `ttclid` and `utm_content` with the person or the order; try it; show the owner what changed; the owner publishes it; then `installed`, and `check` some hours later. From the server as well, only if the owner wants it: same event, same `event_id`, with a token they make in TikTok's Events Manager and keep among the secrets of their site. And how it is done in Shopify, WooCommerce, Wix, Webflow and a tag manager.

Never: ask for a token in the chat, put an Upload-Post key in a site, publish the site, touch another pixel, send customers' data without the owner's word.

## The page

- **Launch**, before the first one: one question, "What do you want from these ads?", with the kinds as choices (the one the site suggests comes first, already chosen, with what its main button says; when no button is known it is signups, and nothing says why), and "How much would you pay for one, at most?". Afterwards one line says it, with "Change".
- Where the code is given today: in the web version, one button, "Ask your agent to put it on your site"; in the local panel, the code to copy as today, with the kind's own event. While TikTok has not heard it, "Waiting for TikTok to hear it" and a way to check.
- **Improve**: the column, the boxes and the words are of what the ads count. For money, what they brought back beside what was spent, in view. Under the ads that run, what one may cost at most, with "Change": it decides about them at once. A best ad that costs more than that (`results.decision.dear`) is told as that, with the way to turn it off, and no more days are offered for it.
- With no record and an account whose pixel already counts signups, the pages look as they did and ask nothing. Whoever wants something else there says it to their agent (`conversion`, `set`).

## The stand-ins

`scripts/fake-services.mjs` knows the events of a pixel (`POST /control/pixel {"id":"ana","event":"Purchase"}`), its statistics, `api_get` with `report/integrated/get`, and gives each ad results of what its ad group looks for, and of whatever its pixel ever heard, as the hours pass, with their value (`tiktok.ads[].brought` in `GET /control`). The code of a pixel, as it gives it, runs: TikTok's own script is made up too, with its banner of cookies, and what a site sends is heard. A site's server sends its events to `POST /open_api/v1.3/event/track/` with the token `events-token-ana`.
