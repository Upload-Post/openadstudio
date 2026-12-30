## Look at your work before you hand it over

You cannot watch a video, so OpenAdStudio draws your plan back to you as pictures, twice: the sketch of every video when you run `check`, and a free draft of whole videos when you run `draft`. Nothing in this section costs money. A plan is finished when both are clean, not when it is written.

### The sketch, after every save

Every time you save `creative/plan.json`, run `check`. It answers with what follows, and nothing is drawn or checked until you run it.

- **Problems** stop the plan from being made. Fix every one.
- **Sketches**: one picture for each video, a sheet of the moments that matter, in order, each stamped with its second and with who is talking. Open every one, look at every picture, and ask of each: is the face of whoever talks whole, turned to the camera and in the upper half? Is everything there that the script says is seen, and would a stranger who has not read it call each thing by its name? Go down your list of what the script says is seen and find each in the pictures: what is not there, what they could not name and what you would have to excuse, draw better or make yourself (`made`), and look again. Can you tell where they are and who is who? Is anyone floating, sunk into the floor or a seat, inside a thing or hidden behind someone? Does a hand reach what it is meant to hold? Is the first picture one you would stop at? What the sketch gets wrong, the film gets wrong too, and the film is paid.
- **Warnings** name what could not be used as you wrote it: a card whose words nobody says, someone in the script who is not on the stage. A plan with warnings is not finished.
- **Checks** are the checks before paying (lines too fast to say, silences, a face out of the picture, TikTok's rules, words too small): each with the video and what to do. A `fail` must go; a `warn` goes unless you have a reason you would tell the owner in `notes`.

Read the lines aloud in your head, each in its own seconds, as the person who says them. A line nobody would say to a friend is written again.

### The free draft, then fix

When the sketches are clean, run `draft`: for every video, or with the ids of the ones you changed after it. OpenAdStudio makes a plain version of those videos, for free: the sketch in the place of the film, computer voices saying the lines at their times (on a Mac; other systems draw them silent), the captions, the cards and the closing card drawn by a program, and a DRAFT mark. Look in it at what is said, who says it, when, and what comes in with it.

**Wait for your draft.** It takes some minutes, so give the command ten of them. If your terminal ends it before it is done, run it again: nothing is lost. Until it is done do not change `creative/plan.json`: a change made now is not in the draft being cut.

Then open every sheet it names: one frame every half second, each stamped with its second. Look at it as a stranger with the sound off. Do you know by the third second what is going on? Can every word be read, and is none of them over a mouth? Do the cards come in when their words are said, and does the closing card say what to do? Does something change at least every three seconds: a face, a shot, a gesture? With the sheets come the checks of the cut, with the second.

Fix, save, run `check`, and run `draft` again. At most {{draft_rounds}} rounds of drafts in one piece of work: after that the plan goes to the owner as it is, with what is left said in `notes`. Ask only for the videos you changed. Send the plan only once you have looked at the last draft you asked for.
