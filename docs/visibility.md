# Visibility – how easily customers find the business

**Visibility** (left menu, Marketing) gives each sub-account one score from 0 to 100 for how easily new customers find
it on Google, and a short list of what to do next. The score is made of three parts:

| Part | Weight | What it measures |
|---|---|---|
| **Google Maps** | 50 % | The rank grid below: how often the business is in the top 3 (and top 10) across its area |
| **Reviews** | 25 % | The Google rating and the number of reviews (a good rating counts most, volume up to 100 reviews) |
| **Website** | 25 % | A website check: title, description, headings, alt texts, amount of text, HTTPS, phone setting, speed |

A part that has no data yet is left out and the others are weighed up to 100. Every number comes with a next move under
**Start here** – connect Google, add searches, measure the grid, collect reviews, fix website errors – each with a
button that goes there.

## Tabs

- **Overview** – the score ring, the three parts and **Start here**.
- **Google Maps** – the rank grid for each tracked search, its trend over time and **who leads your area**: the
  businesses most often in the top 3 with their rating and review count.
- **Website** – the check's score and the list of issues with what to do about each.
- **Searches** – up to five searches to track (the way customers type them, e.g. “electrician near me”), the grid size
  (3×3, 5×5 or 7×7) and the distance between points, and the website address (prefilled from the company profile).

## The rank grid

**Measure now** asks Google Places Text Search the same search from every point of a square grid centred on the
business, with the point as the location bias, and records where the business appears in the first 20 results. Each
circle shows that position: green 1–3, amber 4–10, red 11–20, grey not in the top 20; the outlined circle in the middle is
the business itself. Google tailors real results to each person, so the grid is a comparison over time and against
competitors, not a promise for a single search.

A scan uses the **Places API key and Place ID saved for Google reviews** (Settings → Reviews), so there is nothing new
to sign up for. The grid searches ask for place ids only; names, ratings and review counts are read for up to five
competitors. All requests run on the sub-account's own Google key and count toward its Google quota. Scans run only when
someone presses **Measure now** – nothing runs on a schedule.

## Before setup

Until a Google key and Place ID are saved, the page shows a **sample report** for a made-up business, labelled
“Sample report – all numbers are made up”, with a **Connect Google** button. Searches and the website address can be
filled in already.

## For developers

- Server: `server/modules/visibility.ts` (routes, tables `vis_settings` and `vis_scans`), pure helpers in
  `server/services/visibility.ts` (grid points, rank stats, leaders, score, next moves, sample report).
- API: `GET /api/visibility`, `PUT /api/visibility/settings`, `POST /api/visibility/scan` (`{keyword?}`),
  `POST /api/visibility/website-check`. Access follows the **reviews** area.
- The website check fetches the page with `safeFetch` and reuses the SEO check (`services/site-seo.ts`); its texts are
  shown in the app's language.
- Web: `web/src/pages/Visibility.tsx`, tests in `tests/visibility.test.ts`.
