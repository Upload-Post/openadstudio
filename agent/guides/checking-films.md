## Look at your work before you hand it over

You cannot watch a video, so OpenAdStudio draws your plan back to you as pictures, twice: the sketch of every video each time you save the plan, and a free draft of whole videos whenever you ask for one. Nothing in this section costs money. A plan is finished when both are clean, not when it is written.

### The sketch, after every save

Every time you save `creative/plan.json`, OpenAdStudio draws the sketches within a few seconds and writes `creative/preview/ready.json`. Read it after every save. Its `status` says where it is: `"idle"` before your first save, `"drawing"` while the pictures of a save are made (read it again), `"done"` with the pictures.

- `problems` stop the plan from being made. Fix every one.
- `films` has one entry for each video, with its `image`: a sheet of the moments that matter, in order, each stamped with its second and with who is talking. Open every one, look at every picture, and ask of each: is the face of whoever talks whole, turned to the camera and in the upper half? Is everything there that the script says is seen, and would a stranger who has not read it call each thing by its name? Go down your list of what the script says is seen and find each in the pictures: what is not there, what they could not name and what you would have to excuse, draw better or make yourself (`made`), and look again. Can you tell where they are and who is who? Is anyone floating, sunk into the floor or a seat, inside a thing or hidden behind someone? Does a hand reach what it is meant to hold? Is the first picture one you would stop at? What the sketch gets wrong, the film gets wrong too, and the film is paid.
- `warnings` names what could not be used as you wrote it: a card whose words nobody says, someone in the script who is not on the stage. A plan with warnings is not finished.
- `checks` are the checks before paying (lines too fast to say, silences, a face out of the picture, TikTok's rules, words too small): each with the video and what to do. A `fail` must go; a `warn` goes unless you have a reason you would tell the owner in `notes`.

Read the lines aloud in your head, each in its own seconds, as the person who says them. A line nobody would say to a friend is written again.

### The free draft, then fix

When the sketches are clean, ask for a free draft: write `creative/draft/ask.json` as `{ "round": 1, "hooks": ["quiet-phone", "second-id"] }` (leave `hooks` out for every video). OpenAdStudio makes those videos as they would be finished, for free: the sketch in the place of the film, plain computer voices saying the lines at their times, the captions, the cards and the closing card as they will be, and a DRAFT mark.

**Wait for your draft.** Before you ask, `creative/draft/ready.json` says `"status": "idle"`. OpenAdStudio takes the ask at once (`ask.json` disappears) and `ready.json` says `"status": "cutting"` with your `round` and `seconds_left`, how long it expects still to take. You cannot tell the time, so do not try: OpenAdStudio writes the file again every few seconds with a fresh `seconds_left`. While it says `cutting`:

- Read `ready.json` again, and again, until it says `"status": "done"` with your `round`. Keep reading while `seconds_left` is above -60, however long that feels. Only a file still saying `cutting` with `seconds_left` below -60 is a cut that failed; `"stopped"` means the run ended it.
- Do not change `creative/plan.json`, do not write `ask.json` again and do not finish.

Then open every sheet in `look_at`: one frame every half second, each stamped with its second. Look at it as a stranger with the sound off. Do you know by the third second what is going on? Can every word be read, and is none of them over a mouth? Do the cards come in when their words are said, and does the closing card say what to do? Does something change at least every three seconds: a face, a shot, a gesture? `checks` are the checks of the cut, with the second.

Fix, save, and ask again with the next `round`. At most {{draft_rounds}} drafts in one run: after that `ready.json` refuses, and the plan goes to the owner as it is, with what is left said in `notes`. Ask only for the videos you changed. Finish only once the last draft you asked for says `done` and you have looked at it.
