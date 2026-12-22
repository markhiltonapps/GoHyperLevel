# Neato_OS marketing website

The public website for Neato_OS, in the Neato Ventures brand (cream paper, deep brown ink, teal, one burnt-orange action per view, Space Mono and Outfit). Plain HTML, CSS and a little JavaScript: no build step.

- `www/` – the site itself (`index.html`, `assets/`)
- `wrangler.jsonc` – Cloudflare deployment: a Worker that only serves the files in `www/` (static assets, no Worker code)

Live at https://neatoos-site.neatoventures.workers.dev

## Change and redeploy

Edit the files in `www/`, open `www/index.html` in a browser to check, then from this folder:

```bash
npx wrangler deploy
```

Wrangler signs in with the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` environment variables.

## Rules for the copy

- Product visuals are drawn HTML/CSS mock-ups, labelled as examples. Replace them with real screenshots when there are some.
- No invented customers, quotes or numbers, no prices, and no names of other products.
- If the site moves to its own domain, update the `og:image` and `og:url` addresses in `www/index.html`.

This folder is not part of the app's Docker image (see `.dockerignore`).
