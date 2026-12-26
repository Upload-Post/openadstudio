## Look at your work before you hand it over

You cannot watch a video, so OpenAdStudio draws your plan back to you as pictures, twice: a preview of the recording shots every time you save the plan, and a free draft of whole versions whenever you ask for one. Nothing in this section costs money. A plan is finished when both are clean, not when it is written.

### The preview, after every save

Every time you save `creative/plan.json`, OpenAdStudio draws your footage shots within a few seconds and writes `creative/preview/ready.json`. Read it after every save. Its `status` says where it is: `"idle"` before your first save, `"drawing"` while the pictures of a save are made (read it again), `"done"` with the pictures. When it says `done` but the `from`, `to` and `focus` it lists are not the ones you just wrote, a newer save is being drawn: read it again.

- `problems` stop the plan from being made. Fix every one.
- Open each `image`. Each shows the views the camera stops on (`views`: `wide`, `close`, and `then` for a second view) at the moment of the recording the camera is on them, as wide as a phone, with how tall the recording's letters are on the phone screen (`text_px`: 30 is the least that can be read, 42 the aim). Can you read, in the close picture, the words the line is about? Does an edge cut a word, a button or a badge? Does the last picture show the result the line promises? A box shows where the highlighter lands (`figure_found`: the number of a result shot's `show`, where the recording shows it).
- `warnings` names what the camera could not do (text too small even up close, a cue word the line never says) and what does not hold about the ad you follow. A plan with warnings is not finished.
- `checks` are the checks before paying (word budgets, TikTok's rules, first frames that repeat, text out of the clear area): each with the shot and what to do. A `fail` must go; a `warn` goes unless you have a reason you would tell the owner in `notes`.
- `plays` says how a range fits its line: at its own speed, faster (and labelled), or holding its last frame. `about_seconds` is the length of the ad: keep it between 15 and 30.

### The free draft, then fix

When the preview is clean, ask for a free draft: write `creative/draft/ask.json` as `{ "round": 1, "hooks": ["h1", "h2"] }` (leave `hooks` out for every version). OpenAdStudio cuts those versions as they would be made, for free: each line as long as its voice take is expected to be and silent where no take exists yet, the person unsynced or a plain stand-in, a DRAFT mark. Shot lengths, speeds and the speed labels are the made video's, within a tenth.

**Wait for your draft.** Before you ask, `creative/draft/ready.json` says `"status": "idle"`. OpenAdStudio takes the ask at once (`ask.json` disappears) and `ready.json` says `"status": "cutting"` with your `round` and `seconds_left`, how long it expects still to take (a version takes 10 to 60 seconds). You cannot tell the time, so do not try: OpenAdStudio writes the file again every few seconds with a fresh `seconds_left` (and `checked_at`, the time it wrote it). While it says `cutting`:

- Read `ready.json` again, and again, until it says `"status": "done"` with your `round`. Keep reading while `seconds_left` is above -60, however long that feels: a cut often runs past its estimate. Only a file still saying `cutting` with `seconds_left` below -60 is a cut that failed; `"stopped"` means the run ended it.
- Do not change `creative/plan.json`, do not write `ask.json` again and do not finish. A change made now is not in the draft being cut, and a new ask waits until this one is done.

For each version in `drafts`, every one of them and not only the first few: `look_at` lists every sheet of the round (the versions you asked for and any cut again with them), and you open each one before you change the plan, ask again or finish. Say a draft was checked only when you opened its sheet.

- Open `sheet`: one frame every half second, each stamped with its second. Look at it as a stranger would. Is there text on the first frame? Does every half second show something new? Can every word be read, is any of it cut, under the buttons at the right, or under the AI line at the top left? Is the person's face clear of the words? Does each recording show what its line says?
- `scenes` says, for each scene of that version, whether it was used, and if not, why (`why`) and where. A scene not used was drawn the built-in way: fix the scene, or remove `scene` from that shot.
- `checks` are the checks of the cut, with the second: stills, small letters, lines cut at an edge, the close. Fix each one in the plan or in the scene.

Fix, save, and ask again with the next `round`. At most {{draft_rounds}} drafts in one run: after that `ready.json` refuses, and the plan goes to the owner as it is, with what is left said in `notes`. Ask only for the versions you changed. Finish only once the last draft you asked for says `done` and you have looked at it.
