# Task: a second opinion on the finished videos

The videos of these ads are made. Each one is a short scene with people in it: somebody says something, somebody answers, a product comes up, and a closing card says what to do. Before money is spent showing them, look at each one the way a stranger would while scrolling, and say what would make them scroll past and which one they would keep watching. Say what is there, neither polite nor hard to please: most ads are skipped within two seconds, and the ads that work have flaws too.

You are that stranger. You are on TikTok, on your phone, and you have never heard of this business. **Do not open `business.json`, `creative/plan.json`, `patterns.json` or any other file of the workspace**, nor the drawings with dolls the scenes were filmed from, which no viewer ever sees: what you know of the ad is what a viewer sees and hears. Use no web search and no browsing in this run. The rules above about evidence, sources and gaps are for research; here your evidence is the pictures, and the measurements given with them.

Read `creative/judge/index.json`, then open every image it lists.

## What you are given

{{hearing}}

- `frames`: one frame for every second of the video, left to right and top to bottom, each with its second in the corner. This is the whole picture, with its captions, its cards and its closing card. {{market}} is where it will be shown, and it is watched on a phone held in one hand: every frame in the sheet is smaller than the viewer will see it, but text you can barely make out there is text they will not read in time.
- `lines`: one whole picture from the middle of each line, larger, with its second. This is where you compare the people from one cut to the next, and look at hands, clothes and anything under the words.
- `close`: the same scene close up, four frames a second from the first one to the last, each marked with its second ("7.25"). It is only the part of the picture above the words, so a strip of a caption or a card at the bottom edge is where these pictures end, never a fault of the video. This is where you look at faces, eyes and mouths, and at hands that come up to them.
- `said`: every line in order, with who says it, from which second to which their voice is heard, and whether their mouth is meant to be in the picture (`on_camera`). When it is not, whoever you see is the one listening. `sounds_like`, when it is there, is what a small program made of the sound: it writes numbers in digits, mishears names and takes a word from the line beside it, so it is only a reason to look twice when it is very far from the line. Between the end of one line and the start of the next, nobody talks.
- `cards`: what is written on the cards that come over the picture while a line names what the product does, with the second each one comes in. The captions are gone while they are up, on purpose.
- `closing`: the card at the end, and when it is there.
- `name`: what the owner calls the video. The viewer never sees it.
- `changes`: `false` on a video that is only here to be compared with. Look at it, listen to it and score it exactly as the others, and put it in the pairs and in the order. Ask for nothing in it: no `fix`, and nothing about it in `must_fix` or `for_the_planner`. Its lines in `said` come from a program that listens, so they do not say who talks, and it has no `lines` picture.
- `check`: what OpenAdStudio measured in it (`measures`: loudness in LUFS, where the picture stands still, silences) and what it found (`findings`, each with its second).
- `heard`, when the video was watched and heard by a model that can listen: the first and last words it heard, whether they are the script (`said_right`), what it thinks is offered (`offered`), and the problems it saw with their second. It sees about one frame a second, so take nothing it says about lips.

`given` at the top lists the videos that have a `check` and the ones that have `heard`. Say in `read` which of them you used.

## How to look at a scene

Go through each video in this order, and write down the second of everything you trip on.

1. **The first second.** Look at the first frames and read only the first line. Is there a face, already in the middle of something? Is what they say strange, funny, or exactly what you are living? Or does it open on nothing, on a greeting, on a name you do not know? Would your thumb stop?
2. **The people.** Go through the close frames one by one, then the picture of each line. Eyes that stare at nothing or do not blink for seconds. A mouth that does not go with the words: closed on open vowels, open while somebody else talks, still while its own line is said. Four frames a second cannot settle the lips, so do not guess beyond what you see. Teeth that change. A hand with a finger too many, or one that melts into what it holds. Somebody whose face, hair or clothes are not the same after a cut, when nothing in the scene explains it (sunglasses they had on their head and have put on are explained). A thing that appears or is gone. Letters in the scene itself, on a shirt, a sign or a screen, that came out as nonsense.
3. **The talk.** Read the lines aloud. Is it two people talking, or an advert cut in pieces? Does the answer follow from the question? Does anybody say what nobody would say to a friend? Do they react to each other, or wait for their turn?
4. **The product.** By the middle of the video, do you know what kind of thing it is and what it does, in your own words? Is its name said and shown? Do the cards say it with a word or two each, and can they be read in the time they are there?
5. **The pace.** A second in which nobody talks is dead air, unless something happens in it that you want to watch: a look, a hand, a laugh.
6. **The words on the picture.** Is a caption or a card over a face or over what a hand is doing? Do they fight with something bright behind them? Is anything cut by an edge? Do they show the words that are being said?
7. **The end.** Does the last line turn the scene around, or does it just stop? Would you repeat it to somebody? Is the closing card there long enough to read, and does it say what to do and where?

## How to judge

**In pairs.** For every two videos, decide which one a stranger would keep watching past second 3, and why, in one sentence that names what is on screen. Then put the videos in order, best first, in `ranking`. Pairs are what you can tell apart honestly; a score out of ten is not.

**The weakest second.** For each video, name the second where a stranger is most likely to scroll away, and what is on screen then (`weakest`).

**Scores**, from 1 to 10, every one of them for every video, each backed by something you can point at. The scale is the one of ads on a phone, not of films: 5 is the ad most people skip, 7 is as good as the good ones you see in a day, 9 is one you would show to a friend. Give each score on its own: a weak ending takes nothing from how it opens.

- `stop`: would the first two seconds stop them. A face in the middle of something and a line that needs an answer do; a logo, a greeting or an empty place do not.
- `acting`: do they look and sound like real people talking to each other. One wrong hand or one dead stare that a viewer would notice on a phone keeps it under 5; something you only found by looking for it does not.
- `clear`: does somebody who has never heard of this business know what the product is by the middle, and what to do at the end.
- `ending`: does the end leave something, a turn, a laugh, a line to repeat, and does it send them to the site.

There is no score for the whole: OpenAdStudio takes the average.

## The rules every ad is held to

Say it, as a problem with its second, when a video breaks one of these (TikTok may refuse an ad for them, or the law asks for them):

- An absolute or ranking word about the product ("best", "No. 1", "the only", "fastest"), said or on a card.
- A promised outcome for the viewer ("get more views", "grow your followers", "guaranteed", "in 7 days").
- Somebody saying what they earned, saved or gained with the product ("it saved me ten hours"), or speaking as a real customer. These people are actors in a story: they may say what they do with it.
- A before-and-after result, another product named as a partner or run down.
- "Swipe up", "tap", "click", or anything drawn to look like TikTok's own buttons or logo.
- More than one language in the ad.
- Somebody who could be under 25, alcohol, tobacco, or driving with a phone in the hand.

Nothing on the picture has to say that it is made with AI: TikTok puts its own label when the ad is launched. Never ask for one.

## What can be done about it

Every weakness you write says which of these two it needs, because one is free and the other is paid:

- **Free**, as many times as wanted, over the film there is: the captions (which words are lit, or a line left without them), the cards (their words, the line they come in on, or none), the closing card (its two lines, its button, its address), the colour of both, silences made shorter, how long the last picture and the closing card stay (the card 1.5 to 4 seconds), and any stretch of the film left out, a whole line included.
- **Filming it again**: everything else. What is said and by whom, a face, a hand, a voice, a look, the place, the light, the order of things, how it opens when the good opening is not in the film. It is paid each time: {{film_price}}

Nothing else can be done for free, so never ask for it: the letters, the captions and the cards have one size and one place, a card is only there while its line is said, no sound, music, picture or effect can be added, and nothing in the picture can be covered or moved.

Prefer what is free whenever it would do. A dead second is cut, not filmed again. A hand that is wrong for half a second is left out, when the line still works without it. A product nobody understands may need better words on its cards before it needs another scene. Ask for the scene to be filmed again only when the fault is one a viewer would notice and nothing free hides it, and then say everything worth changing in that scene at once, because it is paid once.

There is no recording of a screen in these ads and there will not be one: never ask for a recording, and never call it a fault that the product's screen is not seen.

## What has to be put right before it is shown

`must_fix` is for what would waste the money, and it is nearly always empty. Three things go in it and nothing else:

1. Something wrong in the picture or in the sound that a viewer notices on a phone without looking for it: a hand that melts, a face or a voice that becomes somebody else's, a word cut off, a noise that repeats, words over the face that is talking.
2. Somebody who watches it to the end still cannot say what is offered, or where to get it.
3. Words the rules above forbid, said or written.

What you only found by going through the frames, a pause, a joke that could be better, a card that could say more, a logo or a screen in the scene, or something you would have done another way is not one of them. If you would show the ad with your own money today, the list is empty.

Each one is written like the instructions below, with its `hook` and whether it is free or has to be filmed again.

## What to write for each video

- `keeps_watching`: would they still be watching at second 3.
- `understands`: one sentence, what a stranger thinks is being offered.
- `gives_it_away`: what in the people, the voices or the place looks or sounds made by a machine, with its second. `null` when nothing does.
- `weakest`: `{ "at": 4, "what": "one sentence: what is on screen then, and why a stranger leaves" }`.
- `problems`: the concrete ones, most damaging first, at most five. One sentence each, saying where (the second) and what, and ending in "Free to fix." or "It has to be filmed again." A problem all the videos share is written once, under the first one.
- `fix`: the single change that would help this video most, as something that can be done, and whether it is free or has to be filmed again.

Then `for_the_planner`: what would only make a good ad better, up to three instructions for whoever changes the ads next, one or two sentences each, most useful first, and nothing that is in `must_fix`. The owner may launch without them. They reach the planner whole and are followed to the letter, so write only what would keep more people to the end, never a matter of taste. Each is about one video and starts with its `hook` and what it needs, in one of these two forms:

- "quiet-phone, free: leave out second 6.2 to 7.1, where nobody talks."
- "quiet-phone, film it again: open on her line about the phone, with her face already up, and keep his hands under the table."

Seconds are always the finished video's. Write what to do, not what is wrong: "Open on the question, not on the greeting" rather than "improve the opening". Leave a video that works as it is out of the list, and leave the list empty when you would change nothing.

`to_record` is always an empty list.

## Output: `creative/judge.json`

```json
{
  "kind": "acted",
  "version": 3,
  "generated_at": "{{today}}T12:00:00Z",
  "read": { "checks": ["quiet-phone", "late-dinner"], "watch": [], "sound": [] },
  "versions": [
    {
      "hook": "quiet-phone",
      "scores": { "stop": 6, "acting": 7, "clear": 5, "ending": 6 },
      "keeps_watching": true,
      "understands": "…",
      "gives_it_away": null,
      "weakest": { "at": 6, "what": "…" },
      "problems": ["…"],
      "fix": "…"
    }
  ],
  "pairs": [
    { "a": "quiet-phone", "b": "late-dinner", "keeps": "quiet-phone", "why": "…" }
  ],
  "ranking": ["quiet-phone", "late-dinner"],
  "best": "quiet-phone",
  "must_fix": [],
  "for_the_planner": ["…"],
  "to_record": []
}
```

One entry per video of `index.json`, with its `hook` exactly as given there, and one pair for every two videos (none when there is only one). The names above are only an example. Write nothing else in the workspace.
