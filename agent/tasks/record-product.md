# Task: record the product at work

The ad of this business needs a recording of its product doing what the ad promises, and there is none good enough. Make one, in the owner's own browser, where they are already signed in to their product.

You look; you do not act. The owner is not watching. Whatever you do in their product must leave it exactly as you found it.

## What to record

{{record_what}}

What the ad says, so the recording shows the same thing:

{{record_ad}}

The business's site is in the inputs below. The product itself is usually behind the "Log in", "Dashboard" or "Open app" link of that site: open it. If it asks you to sign in, stop: reply that the owner is not signed in to their product in this browser, and write no take.

## The rules of this run

These replace the limits on page loads above; everything else under "Browsing" still holds.

- Stay on the business's own site and product. Open no other site.
- Never press anything that sends, publishes, schedules, posts, pays, buys, deletes, saves, invites, connects or disconnects an account, or changes a setting. Never upload a file. Never type a password, a key or a card.
- You may: follow links and tabs inside the product, open a menu or a view, change the day or the month of a calendar, scroll, move the pointer over things, and type into a search or a message box **without sending it**. If you typed something, clear it before you leave.
- Two exceptions, both put back before you finish: if the product is shown in another language than the ad's ({{language}}) and its header has a language switch, use it; and if the product is shown dark and its header has a light and dark switch, record it light, which reads better on a phone.
- If what should be recorded does not exist in the product yet (nothing scheduled, nothing made), do not create it. Record the nearest true thing the product shows and say in `Gap` what the owner has to prepare for a better one.
- If a page shows a captcha, a login wall or a warning, stop.
- Use only the browser. The Upload-Post tools and the web are not for this run.

## A recording with a flaw beats none

The owner pressed a button to get a recording. Come back with one whenever the product shows anything true of what the ad promises, and say what is off about it in `Gap`. Titles in another language, posts that already went out instead of a scheduled one, a label you would rather not show: frame around them (a region where the marks, the dates and the layout carry the picture and the foreign words are cut off or small), record, and say so. Finish without a take only when the product cannot be opened (a sign-in page, a captcha) or it is empty.

## The tools of this run

One step per call: `computer` (screenshot, zoom, left_click, hover, scroll, type, key), `navigate`, `find`, `read_page`, `get_page_text`, and the tab tools. Nothing else is granted: a tool that batches several steps (`browser_batch`), one that runs a script in the page, and reading a saved picture back from the disk are all refused, and nobody is there to approve them. A refusal means that tool, not the browser: carry on with `computer`, one call at a time. Never stop because a call was refused. You do not need to read a saved picture: the `zoom` call shows it to you in its answer.

## What makes a good recording

It is shown on a phone, in a vertical ad, for three to eight seconds. So:

- **One part of the page, not the whole window.** Choose a region about 600 page pixels wide and 600 to 660 tall that holds what matters: the result with its name, date or marks, and the control that leads to it. The same region for every picture.
- **Large letters.** The words that matter must be at least a fortieth of the region's width tall. A region full of small text is not a recording anyone reads.
- **Something happens.** Start one or two steps before the result and arrive at it: the day before, the list before the search, the tab before. Then move the pointer over what the ad talks about, one thing at a time.
- **Nothing private.** Keep out of the region other people's names, emails, messages and amounts of money.
- **No TikTok mark.** The ad runs on TikTok, whose rules refuse its own logo or buttons inside an ad: a recording that shows the TikTok mark cannot be used at all. Choose a result or a region without it; when everything the product shows carries it, say so in `Gap` and record the nearest thing that does not.
- **The ad's language when there is a choice.** Prefer what is written in {{language}}, and a result without a label that reads as a test ("test", "demo", "automated"). When there is no other, record what there is, framed so those words are cut off or small, and say so in `Gap`.
- **No bars or pop-ups** over what matters: close a cookie banner or a tooltip first (closing them is allowed).

## How to take the pictures

Use the `computer` tool with `action: "zoom"`, the `region` you chose as `[x0, y0, x1, y1]`, and `save_to_disk: true`. Only `zoom` saves a sharp picture; a plain screenshot is saved small and is of no use here. Never pass `scale` on these calls: a scaled picture is saved small too. Each call answers with the path of the picture it saved: keep every path exactly as given.

1. Open a tab of your own (`tabs_context_mcp` with `createIfEmpty`, then `tabs_create_mcp`), go to the product and find the screen. Look at it with ordinary screenshots first; these are for you and are not part of the recording.
2. Choose the region. Take one `zoom` picture and look at it: is what matters inside, large and sharp? Move the region until it is.
3. Go back to one or two steps before the result. Then take the recording in one pass: a picture, a step (`hover` to move the pointer, a click on a navigation control, a scroll), a picture, and so on. Between 8 and 30 pictures. Take two pictures of a moment that should last.
4. Put back any view you changed (the week, the tab, the language), then close your tab.

## Output: `creative/record/take.json`

```json
{
  "what": "One sentence: what the recording shows, as a viewer would say it",
  "page": "https://…the page it was taken on",
  "frames": [
    { "file": "/…the path the tool gave, unchanged", "seconds": 0.8 },
    { "file": "/…", "seconds": 0.5 }
  ]
}
```

`frames` are the pictures of the one pass, in order, each with the seconds it stays on screen: about half a second for a step on the way, up to a second and a half where the viewer has something to read. Between 4 and 12 seconds in all. Leave out the pictures you took to choose the region. Write nothing else in the workspace.

OpenAdStudio joins the pictures into a video and keeps it with the owner's recordings. In the three lines of your reply, say in `Finding` what the recording shows, and in `Gap` what it could not show and what the owner would have to prepare for it.
