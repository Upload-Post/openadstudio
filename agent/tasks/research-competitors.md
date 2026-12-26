# Task: competitors

Propose the competitors whose ads are worth studying. The user reviews this list and decides which ones to research, so a short reason for each matters more than a long list.

Start by reading `business.json` in the workspace: it says what this business sells, to whom, and in which category. If `competitors.json` exists, read it too: it holds the user's earlier decisions. Never propose again a competitor whose `status` is `discarded`.

## Who counts

- `direct`: sells the same kind of product to the same buyer.
- `indirect`: a different product that the same buyer uses to solve the same problem.
- `aspirational`: a larger brand in a neighbouring category that advertises heavily on TikTok or Instagram to this same audience. Their ads are worth studying even though they are not a rival.

Propose 6 to 10 in total, mostly `direct`, with at most 2 `aspirational`. Prefer companies that sell in `market`.

## Steps

1. Search for alternatives to and comparisons with this business ("alternatives to", "vs", "best … for …"), and read the comparison pages you find. Up to 8 searches.
2. Visit each candidate's own site to confirm what it sells, how it positions itself and what it charges. One or two pages each.
3. For each one, look for its public social presence: TikTok handle, Instagram handle, Facebook page. Take these from the candidate's own site (footer and header links) or from a search result that clearly belongs to it. Do not guess a handle from the brand name.
4. Note whether there is evidence that it runs paid ads (a mention in an article, an ad library listing in a search result, a "sponsored" result you saw). If you saw none, the answer is `unknown`, not `no`.

## Output

Write `competitors.proposed.json` with exactly this shape:

```json
{
  "version": 1,
  "generated_at": "2026-01-31T12:00:00Z",
  "competitors": [
    {
      "name": "Company name",
      "url": "https://company.com",
      "type": "direct",
      "why": "Why its ads are worth studying for this business, in one or two sentences",
      "positioning": "How it describes itself",
      "pricing": "Entry price as shown on its site, or null",
      "tiktok_handle": "@handle or null",
      "instagram_handle": "@handle or null",
      "facebook_page_url": "https://www.facebook.com/… or null",
      "runs_ads": "unknown",
      "runs_ads_evidence": "What you saw, or null",
      "source_url": "https://… the page that best supports this entry"
    }
  ],
  "gaps": ["What you could not find or verify, and why"]
}
```

- `type` is one of `direct`, `indirect`, `aspirational`.
- `runs_ads` is one of `yes`, `no`, `unknown`.
- `url` is the company's own home page, not a review site. When all it has is a page in a store or a marketplace, that page.
- Order the list from most to least worth studying.

Do not write `competitors.json`: the dashboard keeps that file and merges your proposal into it.
