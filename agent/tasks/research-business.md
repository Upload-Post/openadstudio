# Task: business profile

Build the profile that every later step relies on: competitor research, ad concepts and scripts all start from this file. A vague profile produces generic ads, so prefer specific, quotable detail over summary.

The Inputs block at the end gives `url` (the business website), `notes` (what the owner told us; it may be empty, and when it conflicts with your reading of the site, the owner is right), `market` and `language`.

## Steps

1. **Read the website.** Home page, pricing, product or feature pages, about, and any reviews, testimonials or case studies. Up to 10 pages. Capture the exact words the business uses for its product and for its customers.
2. **Sweep the web for reviews.** Search for reviews and testimonials of the business by name (and its product's name), everywhere a customer may have written one. Up to 15 searches, and read the pages they lead to:
   - review sites: Trustpilot, G2, Capterra, Product Hunt;
   - app stores: Apple App Store, Google Play, Chrome Web Store, WordPress.org plugin reviews;
   - Reddit, X (what search results and pages show without logging in), Hacker News;
   - YouTube: video reviews and their comments;
   - community forums, such as the n8n, Make and Zapier communities;
   - GitHub issues and discussions that praise it;
   - blogs and comparisons written by others;
   - and the business's own reviews, testimonials and customers pages.

   You are after real customer language: what people praise, what they complain about, what they compare it to, what made them buy. Put every review you can quote in `proof`, each with the exact words as published, the author's name as published, the date, the page and where it is (below). Never paraphrase a quote, never invent or guess an author: a review whose author is not shown is kept with `author: null`. A page you could not read (login wall, captcha) goes in `gaps`.
3. **Learn from the business's own results** (only if Upload-Post tools are available). List the connected profiles, then read analytics for recent posts and any past TikTok ad campaigns. Note which of their own posts or ads did clearly better than the rest and what those have in common. If the tools are missing, or there is nothing to read, skip this step and say so in `gaps`.
4. **Choose the angles.** Pick the 3 to 6 advertising angles with the best odds for short vertical video ads in `market`. Each angle ties one audience pain to one piece of proof you actually found.

## Output

Write `business.json` with exactly this shape:

```json
{
  "version": 1,
  "generated_at": "2026-01-31T12:00:00Z",
  "name": "Business or product name",
  "one_liner": "What it is and for whom, in one sentence a stranger would understand",
  "category": "The market category a buyer would search for",
  "offer": {
    "what": "What the customer actually gets",
    "pricing": "Plans and prices as shown on the site, or null",
    "free_option": "Free plan, trial or guarantee, or null",
    "main_cta": "The main call to action on the site"
  },
  "audience": [
    {
      "segment": "A specific kind of buyer",
      "pains": ["A concrete pain, in their words where possible"],
      "desired_outcome": "What they want to be true after buying"
    }
  ],
  "value_props": ["A benefit the business can back up"],
  "proof": [
    { "type": "review", "text": "The exact words, as published", "author": "Ana Ruiz, CTO at Acme", "date": "Mar 2026", "source_url": "https://…", "where": "independent" }
  ],
  "objections": [
    { "objection": "Why someone hesitates", "answer": "What the business can honestly say back" }
  ],
  "voice": {
    "tone": "How the brand talks",
    "words_they_use": ["their own vocabulary"],
    "words_to_avoid": ["words that would sound off-brand or that customers dislike"]
  },
  "angles": [
    {
      "angle": "The idea of the ad in one sentence",
      "audience": "Which segment it speaks to",
      "why": "Why this should work for short video ads",
      "proof": "The evidence you would show or cite"
    }
  ],
  "own_content_learnings": ["What their own best posts or ads have in common"],
  "sources": [{ "url": "https://…", "used_for": "what you took from it" }],
  "gaps": ["What you could not find or verify, and why"]
}
```

Rules for the fields:

- `proof[].type` is one of `review`, `number`, `logo`, `case`, `award`.
- `proof[].text` holds only the exact words of a quote (no author, no comment of yours); for a number, the figure as its source states it. `author` is the name as the page shows it (a person or a customer company), or `null` when the page shows none. `date` as published, or `null`.
- `proof[].where` is where it was published: `independent` (a site the business does not run: a review site, an app store, a forum, someone else's blog), `business-site` (the business's own site, its reviews or customers page included), `partner` (a partner's page about the integration, such as an integration directory) or `competitor` (a competitor's site, such as their comparison page).
- A review by a named person on the business's own page is real proof: keep it, with `where: "business-site"`. List the independent ones first.
- Two to four `audience` segments. Three to six `angles`. Do not pad a list to reach a number: fewer real entries beat invented ones.
- `own_content_learnings` is an empty array when step 3 was skipped.
- Prices, numbers and quotes are copied from the page, not rounded or reworded.

Then write `business.md`: the same content as a one-page brief a copywriter could read in two minutes, in prose and short lists.
