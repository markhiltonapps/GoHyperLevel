# Library – files, media, templates and the brand kit

**Library** in the left menu puts a sub-account's assets in one place. Each tab reuses an existing area of NeatoOS, so
nothing is copied and nothing moves:

| Tab | What it shows | Where else it lives |
|---|---|---|
| **Files** | Documents, spreadsheets, presentations and PDFs – new, upload, open in the editor | [Office](office.md) |
| **Media** | Uploaded images and PDFs plus finished AI Studio images, videos and audio; filter, upload, copy a link | Website, e-mail and social editors pick from the same uploads |
| **Websites** | Website and funnel template galleries, and a link to your own sites | [Funnels & websites](sites.md) |
| **Emails** | The ready-made e-mail templates | Campaigns → Templates |
| **Snapshots** | Packages (forms, automations, agents, websites …) to load into an account – agency admins only | Agency → Snapshots |
| **Brand kit** | Name, logos, colours, fonts, voice and image style – see below | – |

**Drag and drop:** on **Files** and **Media** you can drag files from your computer onto the page and let go – they are
uploaded like with the Upload button. Files takes Word (.docx), Excel (.xlsx), PowerPoint (.pptx) and PDF up to 25 MB;
Media takes PNG, JPG, GIF, WebP and PDF up to 8 MB. Dropping a single document on Files opens it right away. The Office
page accepts dropped files the same way.

## Brand kit

Set it once per sub-account; the AI follows it wherever it makes something:

- **The AI assistant** (chat, bots, automations) gets the brand kit as part of its instructions – texts, e-mails, posts and
  website copy use the brand's name, voice, audience, words to use and avoid, colours and fonts, unless you ask otherwise.
- **The website AI** (create a site, a page or a section with AI) receives it next to the account's forms and calendars.
- **AI Studio** images and videos: with **Use brand kit (image style and colours)** ticked (on by default once the kit has an
  image style or colours), the image style and the colour palette are added to the prompt.

Fields: brand name, tagline, what you do, website, logo (light and dark background), icon, up to 10 colours (`#rrggbb`),
heading and body font, voice, audience, words to use, words never to use, image style. Logos are uploaded like any other
image (PNG, JPG, GIF, WebP – no SVG) and are public links, so they work in e-mails and on websites.

Everyone in the sub-account can see the brand kit; people with access to the settings can change it.

## API

- `GET /api/brand-kit` → `{ kit, can_edit }`
- `PUT /api/brand-kit` with the fields above → `{ kit, can_edit }`; unknown fields are dropped, links must be `http(s)`,
  colours `#rrggbb`. Stored in the sub-account's settings as `brand_kit` with `updated_at`.
- AI Studio: `POST /api/genmedia/jobs` with `use_brand: true` adds the brand style to an image or video prompt.
