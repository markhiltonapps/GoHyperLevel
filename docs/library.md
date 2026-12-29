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
| **Brand kit** | Name, logos, colors, fonts, voice and image style – see below | – |

**Any type of file:** Upload (or drag and drop onto **Files** or **Media**) takes every file type.

- **Word (.docx), Excel (.xlsx), PowerPoint (.pptx) and PDF** up to 25 MB go to Office: edit them in the browser, with
  versions and comments. Dropping a single one opens it right away.
- **Everything else** – MP3, MP4 and other audio and video, images, HTML, ZIP, .doc/.xls/.ppt, text, CSV … – and Office
  files above 25 MB go to the library's file store: up to **100 MB per file** and **5 GB per sub-account** (change
  with `PGHL_LIBRARY_MAX_MB` and `PGHL_LIBRARY_QUOTA_MB`). Each file has its own link for websites and e-mails.
- On **Media**, website images (PNG, JPG, GIF, WebP up to 8 MB) go to the image uploads the page editors use; music and
  videos go to the file store and show up on both tabs.

**Folders and previews (Files tab):** **New folder** asks for the name in a small window (type it, press Enter or
**Create folder**) and makes the folder (one level, names unique per sub-account); the chips above the list switch between
**All files** and a folder. Drag a file onto a folder chip, or pick one in the row's
**Move to folder** menu; Word, Excel, PowerPoint and PDF from Office go into folders too. Files uploaded while a folder
is open land in it. Deleting a folder never deletes its files – they stay under **All files**.

**Merge two folders** (combine, consolidate duplicate folders): open the folder you want to get rid of, click
**Merge into …** next to *Rename* and *Delete folder*, and pick the folder its files should go to (on a phone: bottom bar →
More → Library → the folder chip → Merge into …). All its files move over, then the emptied folder is gone; no file is
deleted.

The two buttons next to *Upload* switch between the list and **previews**: pictures and the first frame of videos as tiles, an icon for the rest
(remembered in this browser). Each preview tile shows only the picture, the name and one line (type · size · date); its
actions – open, copy link, download, rename, move to folder, delete – sit behind the **⋯** next to that line.

Safety: the link of a stored file shows images, audio, video, PDF and plain text in the browser. Web pages (HTML), SVG,
scripts and every other type are only **downloaded**, never opened as a page inside NeatoOS – so a file cannot run code
in your account. Renaming a file does not change how it is served. Files are renamed or deleted by the person who
uploaded them or by someone with access to the settings.

## Brand kit

Set it once per sub-account; the AI follows it wherever it makes something:

- **The AI assistant** (chat, bots, automations) gets the brand kit as part of its instructions – texts, e-mails, posts and
  website copy use the brand's name, voice, audience, words to use and avoid, colors and fonts, unless you ask otherwise.
- **The website AI** (create a site, a page or a section with AI) receives it next to the account's forms and calendars.
- **AI Studio** images and videos: with **Use brand kit (image style and colors)** ticked (on by default once the kit has an
  image style or colors), the image style and the color palette are added to the prompt.

Fields: brand name, tagline, what you do, website, logo (light and dark background), icon, up to 10 colors (`#rrggbb`),
heading and body font, voice, audience, words to use, words never to use, image style. Logos are uploaded like any other
image (PNG, JPG, GIF, WebP – no SVG) and are public links, so they work in e-mails and on websites.

Everyone in the sub-account can see the brand kit; people with access to the settings can change it.

<a id="import"></a>

## Import a file list (move a whole library)

Moving from another system with lots of files? **Library → Files → Import file list** (on a phone: bottom bar → More →
Library → Files → Import file list) brings them all in at once, folders included. Only people with access to the
settings see the button.

1. Get a **file list**: a JSON file with one entry per file – its folder path and a download link. For a library from a
   previous platform, ask us (or your agency) to make one; the links in it usually work for 12 hours.
2. Open **Library → Files** in the sub-account the files belong to and click **Import file list**.
3. Click **Choose list** and pick the JSON file. You see how many files and how much space they need.
4. Click **Import … files**. A bar shows the progress; you can close the window and the import keeps running in the
   background. Open the window again to see where it is.
5. When it is done you see how many files were imported, how many were already here and which failed (with the reason).

**Folders:** each file goes into a folder named after the first level of its path, e.g. `Social posts`. Deeper levels go
in front of the file name (`Neddy cutouts – neddy.png`), and machine names such as long random ids are left out. A folder
that only differs in case, spaces or dashes is reused (`realtor-qr` goes into an existing `Realtor QR`), and a new
folder from a name like `new-year` reads `New year`. Files without a path stay under *All files*.

**Run it again any time:** files that were imported before are skipped, so importing the same list twice never makes
copies. If links expired halfway ("Download link expired"), get a fresh list and import it again – only the missing files
are fetched.

Limits: up to 5,000 files per list, the usual 100 MB per file and 5 GB per sub-account; links must start with `https://`.

Search words: import files, move library, migrate documents, bring over files, bulk upload, transfer library.

## API

- `GET /api/library-files` → `{ files: [{id, name, mime, kind, size, created_by_name, created_at, url}], used, quota, max_file }`
- `POST /api/library-files?name=<file name>` with the raw bytes (`content-type: application/octet-stream`), or JSON
  `{name, data}` with base64 → the file
- `PATCH /api/library-files/:id` `{name}`, `DELETE /api/library-files/:id`
- `GET /library-files/:token/:name` – the public link (supports `Range` for audio and video)
- `GET /api/library-folders` → `{ folders: [{id, name, created_at, count}], placement: {<key>: <folder id>} }`; a file's key is
  `l-<id>` (file store) or `o-<id>` (Office)
- `POST /api/library-folders` `{name}`, `PATCH /api/library-folders/:id` `{name}`, `DELETE /api/library-folders/:id` (files stay)
- `POST /api/library-folders/:id/merge` `{into: <folder id>}` → `{moved, into, folders, placement}` – moves every file of the folder into the other one, then removes the emptied folder
- `PUT /api/library-folders/place` `{keys: [...], folder: <id> | ''}` – into a folder, or `''` out of every folder; keys
  of other sub-accounts or unknown files are skipped
- `POST /api/library-files/import` `{items: [{path, url, size?}]}` (settings access) → `{job}`; runs in the background, one
  list per sub-account at a time. `GET /api/library-files/import` → `{job: {running, total, done, imported, skipped, failed,
  bytes, errors: [{path, error}]}}`. The list file the dialog reads is `{items: [...]}` or a bare array.

- `GET /api/brand-kit` → `{ kit, can_edit }`
- `PUT /api/brand-kit` with the fields above → `{ kit, can_edit }`; unknown fields are dropped, links must be `http(s)`,
  colors `#rrggbb`. Stored in the sub-account's settings as `brand_kit` with `updated_at`.
- AI Studio: `POST /api/genmedia/jobs` with `use_brand: true` adds the brand style to an image or video prompt.
