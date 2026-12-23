# Library – files, media, templates and the brand kit

**Library** in the left menu puts a sub-account's assets in one place. Each tab reuses an existing area of NeatoOS, so
nothing is copied and nothing moves:

| Tab | What it shows | Where else it lives |
|---|---|---|
| **Files** | Every file of the account, any type: Word, Excel, PowerPoint and PDF (editable, from [Office](office.md)) plus music, video, images, web pages, ZIP, old Office formats … – search, upload, drag and drop, copy a link, download, rename, delete | Office for the editable ones |
| **Media** | Uploaded images, music and videos plus finished AI Studio images, videos and audio; filter, upload, copy a link | Website, e-mail and social editors pick from the same image uploads |
| **Websites** | Website and funnel template galleries, and a link to your own sites | [Funnels & websites](sites.md) |
| **Emails** | The ready-made e-mail templates | Campaigns → Templates |
| **Snapshots** | Packages (forms, automations, agents, websites …) to load into an account – agency admins only | Agency → Snapshots |
| **Brand kit** | Name, logos, colours, fonts, voice and image style – see below | – |

**Any type of file:** Upload (or drag and drop onto **Files** or **Media**) takes every file type.

- **Word (.docx), Excel (.xlsx), PowerPoint (.pptx) and PDF** up to 25 MB go to Office: edit them in the browser, with
  versions and comments. Dropping a single one opens it right away.
- **Everything else** – MP3, MP4 and other audio and video, images, HTML, ZIP, .doc/.xls/.ppt, text, CSV … – and Office
  files above 25 MB go to the library's file store: up to **100 MB per file** and **5 GB per sub-account** (change
  with `PGHL_LIBRARY_MAX_MB` and `PGHL_LIBRARY_QUOTA_MB`). Each file has its own link for websites and e-mails.
- On **Media**, website images (PNG, JPG, GIF, WebP up to 8 MB) go to the image uploads the page editors use; music and
  videos go to the file store and show up on both tabs.

**Folders and previews (Files tab):** *Neuer Ordner* makes a folder (one level, names unique per sub-account); the chips
above the list switch between *Alle Dateien* and a folder. Drag a file onto a folder chip, or pick one in the row's
*In Ordner verschieben* menu; Word, Excel, PowerPoint and PDF from Office go into folders too. Files uploaded while a folder
is open land in it. Deleting a folder never deletes its files – they stay under *Alle Dateien*. The two buttons next to
*Hochladen* switch between the list and **previews**: pictures and the first frame of videos as tiles, an icon for the rest
(remembered in this browser).

Safety: the link of a stored file shows images, audio, video, PDF and plain text in the browser. Web pages (HTML), SVG,
scripts and every other type are only **downloaded**, never opened as a page inside NeatoOS – so a file cannot run code
in your account. Renaming a file does not change how it is served. Files are renamed or deleted by the person who
uploaded them or by someone with access to the settings.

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

- `GET /api/library-files` → `{ files: [{id, name, mime, kind, size, created_by_name, created_at, url}], used, quota, max_file }`
- `POST /api/library-files?name=<file name>` with the raw bytes (`content-type: application/octet-stream`), or JSON
  `{name, data}` with base64 → the file
- `PATCH /api/library-files/:id` `{name}`, `DELETE /api/library-files/:id`
- `GET /library-files/:token/:name` – the public link (supports `Range` for audio and video)
- `GET /api/library-folders` → `{ folders: [{id, name, created_at, count}], placement: {<key>: <folder id>} }`; a file's key is
  `l-<id>` (file store) or `o-<id>` (Office)
- `POST /api/library-folders` `{name}`, `PATCH /api/library-folders/:id` `{name}`, `DELETE /api/library-folders/:id` (files stay)
- `PUT /api/library-folders/place` `{keys: [...], folder: <id> | ''}` – into a folder, or `''` out of every folder; keys
  of other sub-accounts or unknown files are skipped

- `GET /api/brand-kit` → `{ kit, can_edit }`
- `PUT /api/brand-kit` with the fields above → `{ kit, can_edit }`; unknown fields are dropped, links must be `http(s)`,
  colours `#rrggbb`. Stored in the sub-account's settings as `brand_kit` with `updated_at`.
- AI Studio: `POST /api/genmedia/jobs` with `use_brand: true` adds the brand style to an image or video prompt.
