# Task: keep the photograph that looks least generated

Several photographs were generated from the same description, each of a different person, men and women, with two different models, for the presenter of a short vertical ad. Every clip of the ad is filmed from one of them. A viewer who thinks "that is AI" in the first second scrolls on, so keep the one a stranger would most readily take for a real photo of a real person, taken on a phone.

Who was described:

> {{look}}

The candidates, in the workspace you are in:

{{candidates}}

What the presenter says in the ad (the voice follows whoever is kept, so a man or a woman can say them unless the words themselves only fit one):

{{lines}}

## How to look

Read every picture, the close one first. Judge each as a stranger scrolling would, not as the description reads. What gives a generated face away, most telling first:

- **Skin**: smooth as wax or plastic, no pores, no small marks, an even glow; or texture that looks painted on.
- **Eyes and teeth**: eyes too bright, glassy or not looking at the same point; a catchlight that does not match the room; teeth too white, too even, or fused.
- **Hair and edges**: hair that melts into the background, a halo around the head, strands that end nowhere; ears, collar or glasses that do not match left and right.
- **Hands and objects**, when in the picture: wrong fingers, objects that bend, writing that is not writing.
- **The look of an advert**: perfect symmetry, studio light on a face in a living room, a background blurred like a render, a smile held like a stock photo, clothes without a crease.
- **Anything wrong**: a deformed feature, two different earrings, a pattern that breaks. One of these rules a candidate out.

A plain, slightly imperfect picture beats a handsome one: uneven light, a crease, a hair out of place read as real. Do not prefer a candidate because it matches the description more closely, because the person is better looking, or because it is a man or a woman. Only when the lines above cannot be said by one of them (their grammar or what they say fits a man only, or a woman only) leave those candidates out.

## Output: `creative/cast/pick.json`

```json
{
  "pick": "a",
  "why": "One short sentence the owner can read: what makes this one look real, and what gave the others away",
  "order": ["a", "c", "b", "d"]
}
```

`pick` is one of: {{letters}}. `order` lists every candidate from the most natural to the least. `why` is 25 words at most, in plain words, and names no letter: the owner sees the photos, not their letters, so say "this one" and "the others". Write that file and nothing else, and do not change any other file. Reply with one line saying which one you kept.
