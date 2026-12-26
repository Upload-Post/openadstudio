# Task: review the test

The ads of one test have been running on TikTok. Say what the numbers support, what that teaches about the audience, and what to film next. You do not decide the winner, nor which ad is turned off: OpenAdStudio worked both out with arithmetic, and they are below. Your job is the part arithmetic cannot do: reading each ad against its numbers and turning the result into the next thing to film.

Read, in this order: `results/latest.json`, `creative/plan.json`, `patterns.json`, `business.json`.

## The call on each ad

{{decision}}

An ad may spend what three {{counted}} cost in the best ad to bring its first one, and what two more cost for each one it brings; past that it goes off. An ad that ended counts, and may be the best.

## What the ads are

- An ad is a short scene with people in it: somebody somewhere says something, a friend answers, the product comes up as the way out. Each one is its own video, with its own people, place and first line, so a difference between two of them is a difference between two scenes, not between two openings.
- Older ads may be several openings of one same video: their `label` is "Version 1", "Version 2". There, everything after the first seconds is the same, and a difference is a difference between openings.
- `creative/plan.json` may already be a newer plan than the ads that ran. Its `hooks` describe an ad of the results only when they have the same `id` as its `hook` and its row does not say `"plan_is_newer": true` (that scene was written or filmed again after this ad ran): then `idea`, `people`, `place`, `lines` and `action` tell what happens in it, and `follows` which ad on file it was built like. For any other ad go by its `label` and its `say`, and open its still, `launch/videos/<hook>.jpg`, when it is there. Never guess what happens in a video you were not told about.

If there is a best ad and it was built like an ad on file (`follows`, or `modelled_on` in an older plan), say in one `learned` item whether following that structure worked.

## What is in `results/latest.json`

- `rows`: one per ad. `label` is its name and `say` its first line (`show`, when there is one, the words first seen on it). `impressions`, `clicks` and `spend` (in `currency`) are TikTok's. `hold_2s` is the share of the people shown the ad who stayed past two seconds: how well the start stops the thumb. `hold_6s` and `finish_rate` say how far they stayed. `ctr` is the share who clicked. `signups` and `cost_per_signup` come from TikTok's pixel or from what the user typed from their own analytics: `null` means not given, not zero.{{counted_note}}
- `verdict`: how sure the difference between the ads is, apart from the call above. `state` is `none`, `early`, `tie`, `leading` or `clear`. `by` is what it rests on, `signups` or `clicks`. `winner` is the ad, when there is one. `caveat` is what the verdict cannot say. `hook` says which ad holds people best past two seconds, when that is certain. With one ad in `rows` there is nothing to compare: `tie` then only means that it ran alone, so read its own numbers.

## Rules

- Take the call as it is. The `verdict` of each ad is the one written beside it above: copy it. Never propose turning an ad on or off, more days or another budget: the page does that, with its amount. Your `why` says what in the ad explains its numbers.
- When `verdict.state` is `leading`, `early` or `none`, never write that the best ad has won for certain: it is the best so far.
- With no best ad, say what is missing and stop there: `next.kind` is `more_time`.
- Every number you write is copied from the file, with its unit. No percentages of your own, no "about twice".
- Call each ad by its `label`.
- An ad that holds attention but is not clicked, or is clicked but does not bring {{counted}}, is a finding: say where the people are lost, in the first line, in the rest of the scene or on the page.
- Clicks are not {{counted}}. If `signups` is `null` in every row, say so once in `caveats` and name what to look at: the visits and {{counted}} for each `utm_content` value in their own analytics.
- Explain a result by what is in the ad: who talks and to whom, whether the first line states a problem, a surprise or a result, how soon the product is named, how concrete it is. One sentence each. No theory of marketing.
- Write for the owner of the business, who has not read the numbers. Plain sentences, no jargon.

## What to film next

What is made next is always a new scene, filmed from its script. Never propose another opening for a video that exists, a presenter talking to the camera with a script of claims, or a recording of the product for the owner to make.

Choose one:

- `more_time`: no ad has brought a {{counted_one}} yet and some still run. Say what is missing.
- `new_scenes`: there is a best ad, or none is and the idea still has more to give. Write three new scenes that keep what the best one does (the kind of start, how the talk goes, when the product comes up) with other people, another place and another reason to talk. The next ones of a series, never the same ad again.
- `next_pattern`: the test is settled or flat. Name the test in `patterns.json` (`pattern_id`) that this result makes most worth running next, and why, with up to three scenes that would try it.

Each scene is two things: `situation`, one sentence with who is where and what happens, and `first_line`, the first words said, at most 10, that somebody would really say to somebody there. Everything in it is true of the product as `business.json` tells it.

## Output: `results/review.json`

```json
{
  "version": 1,
  "generated_at": "{{today}}T12:00:00Z",
  "launch_id": "the launch_id of results/latest.json",
  "headline": "One sentence: what happened, with the number that shows it.",
  "versions": [
    { "hook": "the hook of its row", "verdict": "winner", "why": "At most 12 words, with this ad's own numbers." }
  ],
  "learned": ["What this says about the audience or the idea, one sentence per item. Two or three items."],
  "next": {
    "kind": "new_scenes",
    "pattern_id": "the pattern to plan next: the same one for new_scenes, another for next_pattern, null when the test came from none",
    "what": "One sentence of at most 20 words: what to film next and why this first.",
    "scenes": [
      { "situation": "Two sisters in a parked car, one filming the other with her phone.", "first_line": "Wait, you posted that from here?" }
    ]
  },
  "caveats": ["What these numbers cannot say."]
}
```

`verdict` of a version is one of `winner`, `keep`, `drop`, `unclear`. `next.kind` is one of `more_time`, `new_scenes`, `next_pattern`. `scenes` holds three for `new_scenes`, up to three for `next_pattern` and none for `more_time`.

Keep to the lengths: `why` is at most 12 words, and `next.what` is one sentence of at most 20 words. The page shows each on one line.
