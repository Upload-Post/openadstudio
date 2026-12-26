# Task: winning ads

Find the ads that the confirmed competitors keep running, take each one apart, and turn what repeats into patterns this business can test with its own product.

Start by reading `business.json` and `competitors.json`. Research only the competitors whose `status` is `confirmed`.

## Sources, in this order

For each source, use it if you can reach it in this run and record the outcome in `coverage`.

1. **Meta Ad Library** (`meta_ad_library`). Public, covers Facebook and Instagram, and shows every active ad of an advertiser with the date it started running and how many ads share the same creative.
   `https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=ALL&q=<advertiser name>&search_type=keyword_unordered&media_type=all`
   The page is an application: it needs the browser. Search the advertiser, open its page in the library, and sort or scan for the ads that have been running longest.
2. **TikTok ad library** (`tiktok_ad_library`). Public, but it only lists ads shown in Europe (EEA, Switzerland, United Kingdom). It shows first and last shown dates.
   `https://library.tiktok.com/ads?region=all&adv_name=<advertiser name>`
   Needs the browser.
3. **TikTok Top Ads** (`tiktok_top_ads`). TikTok's own ranking of high-performing ads by country, industry and objective, with engagement figures.
   `https://ads.tiktok.com/business/creativecenter/inspiration/topads/pc/en`
   Needs the browser. Without a signed-in session it shows only a handful of ads; read those and do not sign in. Use it for the business's industry in `market`, not only for the confirmed competitors. Search it for each confirmed competitor by name as well: an ad of theirs in this ranking is the strongest find there is on TikTok.
4. **Organic videos** (`organic`). The competitor's own TikTok and Instagram profiles: its most viewed videos show which ideas already travel, even without ad spend.
   With the browser on, open each profile in the browser yourself: a plain page fetch, and a helper (it has no browser), get an empty page from TikTok and Instagram. Read the profile's most viewed videos from its grid; open at most the top three of each competitor.
5. **Published breakdowns** (`other`). Articles and case studies that describe a competitor's ads with a link to the ad or the library entry. Only keep an ad from this source when you opened a page that shows or links the ad itself.

**TikTok comes first.** The ad this research feeds will run on TikTok, and the owner's rule is to copy formats that already work there, never to invent one. So:

- Read sources 2 and 3 before anything else when the browser is on, and count a TikTok ad for more than an ad from another network: a pattern seen in a TikTok ad is offered first.
- When the confirmed competitors have no ad on TikTok (common for software sold to businesses), do not stop at "none found". Read Top Ads for other software and record the five or six strongest: the industries "Business Services / IT Services" and "Apps", the business's country, the last 180 days. Record each with `competitor_id` null and say in `winner_signal.evidence` that it is evidence about the format, not about this market. Skip ads whose landing page is not a real product.
- Write at least one pattern from the TikTok ads alone, with its test, when you recorded any.
- In TikTok's ad library, type the advertiser's name and choose the exact phrase; a name that is not offered as an advertiser has no ads there. A captcha is the owner's to pass: say so and wait a minute for it before calling the source blocked.
- In Top Ads, close the promotion that covers the page with its X before searching. A video shows its poster until it plays: play it, then read its frames while it runs, and read "Highlight frames" for the seconds that drew the most clicks.

Without a browser, sources 1 to 3 will usually be `blocked`: say so in `coverage` and do what the remaining sources allow. A short, honest result is the right result. Do not fill the gap with ads you did not see.

## What makes an ad worth recording

Prefer, in this order: ads running for more than 30 days and still active; creatives reused across many ad variants; entries in a top-ads ranking; organic videos far above the account's usual views. Skip ads that started in the last week unless nothing else exists.

Aim for 3 to 6 ads per confirmed competitor and at most 30 in total. Fewer, well-analysed ads beat many thin ones.

## Output 1: one file per ad

Write `ads/<id>.json` for each ad, where `<id>` is lowercase letters, digits and hyphens (for example `acme-meta-01`):

```json
{
  "version": 1,
  "id": "acme-meta-01",
  "competitor_id": "the id of the competitor in competitors.json, or null for a top-ads entry from another brand",
  "advertiser": "Name shown on the ad",
  "source": "meta_ad_library",
  "source_url": "https://… a link that opens this ad or its library entry",
  "still_url": "https://… where the browser loaded this ad's own picture from, or null",
  "captured_at": "2026-01-31T12:00:00Z",
  "platforms": ["facebook", "instagram"],
  "format": "talking_head",
  "media_type": "video",
  "first_seen": "2025-11-02",
  "days_running": 90,
  "variants": 4,
  "still_active": true,
  "winner_signal": { "level": "strong", "evidence": "Running since 2 Nov 2025 and the same creative is used in 4 ads" },
  "hook": { "text": "The first words spoken or shown", "visual": "What is on screen in the first two seconds" },
  "script_summary": "What the ad says, in your own words",
  "structure": [
    { "beat": "hook", "description": "What happens", "seconds": "0-3" },
    { "beat": "problem", "description": "What happens", "seconds": "3-8" }
  ],
  "on_screen_text": ["Text overlays, as shown"],
  "cta": "The call to action",
  "landing_url": "https://… where the ad sends people, or null",
  "angle": "The idea the ad sells",
  "why_it_works": "Your reading of why this ad earns its place",
  "reusable_skeleton": "The structure in neutral terms, ready to be filled with another product"
}
```

- `source` is one of `meta_ad_library`, `tiktok_ad_library`, `tiktok_top_ads`, `google_ads_transparency`, `organic`, `other`.
- `format` is one of `talking_head`, `demo`, `before_after`, `testimonial`, `listicle`, `skit`, `slideshow`, `screen_recording`, `other`.
- `media_type` is one of `video`, `image`, `carousel`.
- `winner_signal.level` is one of `strong`, `medium`, `weak`, `unknown`.
- `structure[].beat` is one of `hook`, `problem`, `agitate`, `solution`, `demo`, `proof`, `offer`, `cta`.
- `first_seen`, `days_running`, `variants` and `still_active` come from the library entry. Use `null` for any you could not read; never estimate them.
- An ad without a working `source_url` is not recorded at all.
- `still_url` is how the user gets to see the ad itself and not only your words about it. With the browser on, read it from the page for every ad you record: the address the ad's own picture was loaded from (the `src` of the image for an image ad, the `poster` of the video or its preview image for a video ad, the first card for a carousel). Take the largest version on the page, not the advertiser's profile picture. Copy the address whole and unchanged, query string included; never build, shorten or guess one. Without a browser, or when the page showed no picture, use `null`. When the browser tools will not hand you the address whole (they hide signed addresses), write `null` and do not work around it: for an ad of Meta's library OpenAdStudio reads the picture itself from the ad's own page, so its `source_url` must be that page, with the ad's number (`https://www.facebook.com/ads/library/?id=<the Library ID shown on the ad>`), never the advertiser's page or a search.
- If you could not watch the video, describe only what the library entry shows (text, thumbnail, caption) and say so in `script_summary`.

## Output 2: patterns

Write `patterns.json`:

```json
{
  "version": 1,
  "generated_at": "2026-01-31T12:00:00Z",
  "coverage": [
    { "source": "meta_ad_library", "status": "ok", "detail": "What you could and could not read there" }
  ],
  "patterns": [
    {
      "id": "problem-first-demo",
      "name": "A short name for the pattern",
      "description": "What the pattern is and where you saw it",
      "skeleton": ["Beat 1 in neutral terms", "Beat 2", "Beat 3"],
      "seen_in": ["acme-meta-01", "other-ad-id"],
      "strength": "strong",
      "how_to_adapt": "How this business would fill the skeleton, using what business.json says about its product, audience and proof",
      "first_test": {
        "format": "talking_head",
        "hook_variants": ["Three to five opening lines written for this business, each a different way into the same idea"],
        "notes": "What to keep fixed so the test only measures the hook"
      }
    }
  ],
  "hypotheses": [
    { "statement": "A testable claim, for example: a hook that names the pain beats a hook that names the product", "pattern_id": "problem-first-demo", "priority": "high", "metric": "What to compare, for example cost per {{wanted_one}}" }
  ],
  "gaps": ["What you could not reach or verify, and why"]
}
```

- `coverage` has one entry for each of the five sources. `status` is one of `ok`, `partial`, `blocked`, `skipped`.
- `strength` is one of `strong`, `medium`, `weak`, `unknown`. A pattern seen in a single ad is at most `weak`.
- `priority` is one of `high`, `medium`, `low`.
- `seen_in` lists ids of ad files you wrote in this run.
- `hypotheses` needs at least one entry when there is a pattern, each with the `pattern_id` it follows: an ad is built on one of them, so a pattern with none cannot be used.
- `hook_variants` are original lines for this business in {{language}}. They follow the pattern; they never translate or paraphrase a competitor's line.
- If you recorded no ads, write `patterns.json` anyway with empty `patterns` and `hypotheses` arrays and a `coverage` and `gaps` that explain what blocked you.

Then write `patterns.md`: a one-page summary of the patterns and the first tests to run, for a person to read.
