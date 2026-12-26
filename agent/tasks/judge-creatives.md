# Task: a second opinion on the finished videos

The videos of one ad are made. Before money is spent showing them, look at each one the way a stranger would while scrolling, and say what would make them scroll past and which version they would keep watching. Be strict: most ads are skipped within two seconds, and a polite opinion helps nobody.

You are that stranger. You have never heard of this business. **Do not open `business.json`, `creative/plan.json`, `patterns.json` or any other file of the workspace**: what you know of the ad is what a viewer sees and hears. Use no web search and no browsing in this run. The rules above about evidence, sources and gaps are for research; here your evidence is the pictures, and the measurements given with them.

Read `creative/judge/index.json`, then open every image it lists.

## What you are given

{{hearing}}

- `frames`: one frame for every second of the video, left to right and top to bottom, each with its second in the corner. The video is vertical, {{market}} is where it will be shown, and it is watched on a phone held in one hand: every frame in the sheet is smaller than the viewer will see it, but text you can barely make out there is text they will not read in time.
- `talking`: for each part where a person talks to the camera, four frames a second of their face, each marked with how far into the line it is (in hundredths of a second), and `says`, the line being said.
- `said`: what the voice says and when, and what is on screen meanwhile. The captions follow the voice word by word.
- `headline`: the words on screen during the opening.
- `check`, when the video was checked: what OpenAdStudio measured in it (`measures`: loudness in LUFS, where the picture stands still, silences, how tall the recording's letters are on the phone screen in each shot, 30 being the least that can be read) and what it found (`findings`, each with its second).
- `heard`, when the video was watched and heard by a model that can listen: the first and last words it heard, whether they are the script (`said_right`), and the problems it saw with their second. It sees about one frame a second, so take nothing it says about lips.

`given` at the top lists the versions that have a `check` and the ones that have `heard`. Say in `read` which of them you used.

## How to judge

**In pairs.** For every two versions, decide which one a stranger would keep watching past second 3, and why, in one sentence that names what is on screen. Then put the versions in order, best first, in `ranking`. Pairs are what you can tell apart honestly; a score out of ten is not.

**The weakest second.** For each version, name the second where a stranger is most likely to scroll away, and what is on screen then (`weakest`).

**Scores only where something backs them.** Every version gets `overall`, your bottom line, in the order of your ranking. Give the other scores, from 1 to 10, only where the frames, the check or what was heard back them, and leave the rest out:

- `stops_the_scroll`: what the first two frames show. A face saying a name they do not know does not stop them.
- `promise_by_second_8`: by second 8, would the viewer know what they get.
- `result_shown`: is the result on screen, readable, and early.
- `proof`: is there anything from outside the business that makes it believable. What a business says about itself is not proof.
- `call_to_action`: is the next step clear, and does someone ask for it.
- `presenter`: does the person read as a real person talking to their phone. Only when somebody is on camera.
- `lip_sync`: in the close frames, do the mouth shapes follow the words at those moments: open on vowels, closed on m, b and p, still when silent. Only when there are close frames; four frames a second cannot settle it, so do not guess beyond what you see.
- `sound`: only when you were given `sound` and listened to it: the voice, the words over the music, the mix.
- `legibility`: can every text be read on a phone, and is anything cut by an edge or covered. Use the check's letter heights when there is a check.
- `overall` (always): would this ad earn a click from this viewer. A version ranked above another never has a lower `overall`.

## The rules every ad is held to

Say it, as a problem with its second, when a version breaks one of these (TikTok rejects ads for them, or the law asks for them):

- An absolute or ranking word about the product ("best", "No. 1", "the only", "fastest"), in a line, on screen or in a review shown.
- A promised outcome for the viewer ("get more views", "grow your followers", "guaranteed", "in 7 days"); a figure shown as what the viewer will get rather than what the product found.
- A before-and-after result, a counted saving with no source on screen, another product named as a partner or run down.
- "Swipe up", "tap", "click", or anything drawn to look like TikTok's own buttons or logo.
- More than one language in the ad.
- A recording that plays fast without saying so on screen.
- A person who is generated speaking as a customer ("I use it", "it saved me").
- A version where the line that says what is made with AI (at the top left, from the first frame) is missing or cannot be read. That line is drawn by OpenAdStudio: never ask for it to be written into the script.

## What to write for each version

- `keeps_watching`: would they still be watching at second 3.
- `understands`: one sentence, what a stranger thinks is being sold.
- `gives_it_away`: what in the person looks generated or edited, if anything: teeth, the edges of the mouth, eyes that do not move, hands, a frame that freezes. `null` when nothing does or nobody is on camera.
- `weakest`: `{ "at": 4, "what": "one sentence: what is on screen then, and why a stranger leaves" }`.
- `problems`: the concrete ones, most damaging first, at most five. One sentence each, saying where (the second) and what. A problem all the versions share is written once, under the first version.
- `fix`: the single change that would help this version most, as something that can be done: other words for the opening, another first picture, a shot to cut, something to record again.

Then `for_the_planner`: up to five instructions for whoever changes the ad next, one or two sentences each, most useful first. They reach the planner whole and are followed to the letter, so write only what you would stand behind: "Open on the number, not on the brand name" rather than "improve the hook". The planner changes words, order, cards and how the recordings it already has are framed; it cannot film anything. So write here only what can be done with the pictures the ad already has.

And `to_record`: what would have to be filmed again or for the first time, because no change of words or framing gives it: the product at work when it is never seen, a recording that is too dark, too small or blurred to read, one that shows a test label or another language. At most two, one sentence each, saying exactly what must be seen on screen ("The request typed in the chat, the assistant's answer, then the post on the calendar with its networks, letters large"). An empty list when the recordings are good enough. Never ask in `for_the_planner` for something that belongs here.

## Output: `creative/judge.json`

```json
{
  "version": 2,
  "generated_at": "{{today}}T12:00:00Z",
  "read": { "checks": ["h1", "h2"], "watch": ["h1"], "sound": [] },
  "versions": [
    {
      "hook": "h1",
      "scores": { "stops_the_scroll": 6, "result_shown": 7, "legibility": 5, "overall": 5 },
      "keeps_watching": true,
      "understands": "…",
      "gives_it_away": null,
      "weakest": { "at": 9, "what": "…" },
      "problems": ["…"],
      "fix": "…"
    }
  ],
  "pairs": [
    { "a": "h1", "b": "h2", "keeps": "h1", "why": "…" }
  ],
  "ranking": ["h1", "h2"],
  "best": "h1",
  "for_the_planner": ["…"],
  "to_record": []
}
```

One entry per version of `index.json`, with its `hook` exactly as given there, and one pair for every two versions. Write nothing else in the workspace.
