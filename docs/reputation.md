# Reputation: reviews from many platforms

*Bewertungen* collects what people say about you: your own **review requests** (everyone gets the same public review link, whatever they think – private feedback is an extra option, never a filter; see [no review gating](#no-review-gating)), **Google** (Places API or the Business Profile with replies – see [integrations](integrations.md)) and – on this page – **every other platform**: Facebook, Trustpilot, ProvenExpert, Yelp, Tripadvisor and, through the import adapter, platforms without an API such as Jameda, Kununu or Golocal.

All of them end up in one list (*Bewertungen → Weitere Plattformen*) with the platform, the stars, the text and your reply. New reviews fire the existing workflow trigger **„Bewertung erhalten“** (`review.received`), low ratings notify the team, the **AI writes reply drafts** in your tone and brand voice, and the **review widget** for your website shows every platform.

- [Platforms](#platforms)
- [Connecting a platform](#connecting-a-platform)
- [Import: CSV, RSS and web hook](#import-csv-rss-and-web-hook)
- [New reviews, triggers and AI drafts](#new-reviews-triggers-and-ai-drafts)
- [Replying](#replying)
- [Review widget](#review-widget)
- [Google review management for agencies](#google-review-management)
- [No review gating](#no-review-gating)
- [API and MCP](#api-and-mcp)
- [Review requests in bulk and reminders](#review-requests-in-bulk-and-reminders)
- [Video testimonials](#video-testimonials)
- [Privacy](#privacy)
- [For developers](#for-developers)

## Platforms

| Platform | How | What comes in | Reply from NeatoOS |
| --- | --- | --- | --- |
| **Facebook** | Graph API with the page token from *Einstellungen → Kanäle* (permission `pages_read_user_content`; to reply `pages_manage_engagement`) | Overall rating, count, recommendations/reviews (*recommends* = 5★, *does not recommend* = 1★) | **Yes** – a comment on the recommendation |
| **Trustpilot** | Trustpilot Business API: API key (public reviews); API secret + a business user's login to reply | TrustScore stars, count, the newest 100 reviews with your existing replies | **Yes**, with API secret and business user |
| **ProvenExpert** | ProvenExpert API (API ID + API key) | Overall rating and count (widget, statistics). Single reviews: export them as CSV from ProvenExpert and use the import | No – link to ProvenExpert |
| **Yelp** | Yelp Fusion API (API key), read only | Rating, count and the newest excerpts | No – link to biz.yelp.com |
| **Tripadvisor** | Tripadvisor Content API (API key; your domain on the key's allow-list), read only | Rating, count and the five newest reviews | No – link to the Management Center |
| **Import** (Jameda, Kununu, Golocal, …) | CSV upload, an RSS/Atom feed, or a web hook | Whatever you deliver | No – link to the profile you entered |

Yelp's and Tripadvisor's terms do not allow keeping their content: for these two NeatoOS keeps **only what the latest daily fetch returned** (older reviews drop out of the list).

Every connection is synced **once a day** (a failed fetch is retried after an hour); *Jetzt abrufen* fetches right away. Each sub-account can connect up to 30 sources, several of one platform too (e.g. two Trustpilot domains).

## Connecting a platform

*Bewertungen → Weitere Plattformen → + Plattform verbinden*, choose the platform, fill in the fields:

- **Facebook:** pick one of the pages connected under *Einstellungen → Kanäle* (several pages: [meta-channels.md](meta-channels.md#multiple-pages-and-instagram-accounts)). No extra key – the page token is used.
- **Trustpilot:** the domain as listed on Trustpilot (or the business unit ID) and the **API key** from the Trustpilot developer portal. For replies add the **API secret** and the e-mail and password of a business user with access to the account (NeatoOS fetches a short-lived token with the password grant for each reply; the password is sealed like every key).
- **ProvenExpert:** *API-ID* and *API-Key* from ProvenExpert (*Integration → API*), optionally your profile link.
- **Yelp:** the business ID or alias (the last part of `yelp.com/biz/<alias>`) and a Fusion API key.
- **Tripadvisor:** the location ID (the number after `-d` in the Tripadvisor URL) and a Content API key; add your server's domain to the key's allowed domains.

The first fetch runs right away and imports what is there **quietly** – older reviews are history, not news. Keys are stored sealed (AES-256-GCM) and shown as `••••••` only; a masked or empty field keeps the stored value.

## Import: CSV, RSS and web hook

An import source has a **platform name** (shown everywhere), an optional **profile link** (where you reply) and optionally an **RSS/Atom feed** (https only, fetched daily through the SSRF-safe fetcher; stars are read from texts like „4,5/5“, „4 von 5“ or ★★★★☆).

- **CSV:** *Import* on the source. Header row with `author`, `rating`, `text`, `date`, `link`, `id`, `title`, `reply` – German headers (`Name`, `Sterne`, `Kommentar`, `Datum`) work too. Up to 5,000 rows; rows without text and rating are skipped; the same `id` (or, without one, the same author + date + text) is stored once. An upload is a look back and announces nothing, unless you tick *Neue Bewertungen melden*.
- **Web hook:** every import source has its own address `https://<domain>/hooks/reviews/<source>/<key>` (shown in the import dialog). `POST` one review as JSON (`{author, rating, text, date, link, id}`) or `{reviews: [...]}` (up to 200). New ones are announced like synced reviews – handy for Zapier/Make or a scraper you run yourself.

## New reviews, triggers and AI drafts

- **Trigger „Bewertung erhalten“** (`review.received`) with the existing filters *mindestens / höchstens Sterne*; the event carries `{{event.source}}` (`trustpilot`, `facebook`, …), `{{event.platform}}` (the name), `{{event.rating}}`, `{{event.comment}}`, `{{event.author}}`, `{{event.link}}`, `{{event.low}}`. Google keeps its own trigger *Neue Google-Bewertung*.
- **Low ratings** (3★ and less) e-mail the team with the text and the link.
- A review whose author name matches exactly one contact is linked to it (timeline entry).
- **KI-Antwort vorschlagen** on a review writes a draft with the settings of [KI-Antworten](integrations.md) (*Einstellungen → Bewertungen*: tone, du/Sie, own hints, signature) and the KI-Assistent's persona and facts – the prompt names the platform. With *automatisch Entwürfe* on, every new review gets a draft by itself. Drafts are never posted on their own; they count towards the AI budget and share the hourly cap with Google.

## Replying

Where the platform's API allows it (Facebook, Trustpilot with a business user) *Öffentlich antworten* posts the reply and stores it on the review. Everywhere else the reply box offers *Auf <Plattform> antworten*: it copies your text and opens the review (or your profile) on the platform – paste and send it there. The API answers `409` with a `reply_link` in that case.

## Review widget

The embeddable widget (`/r/widget/<sub-account>`, *Bewertungen → Bewertungs-Widget*) now shows a badge per platform – rating, stars, count, link to the profile – and the best reviews (4★ and up, with text) of every source next to your own and Google's, each with a link to the platform.

<a id="google-review-management"></a>

## Google review management: approve, edit or auto-post replies to Google reviews for your customers

*For agencies that sell review replies to their customers – every customer is a sub-account.* Search words: review management, reply to Google reviews, auto reply reviews, approve reviews, review queue, monthly review report, disconnect Google.

### Where to find it

- **Agency → Review replies** (*Agentur → Bewertungen beantworten*; phone: bottom bar → **More** → **Agency** → **Review replies**): the **approval queue** of all customers, the **setup checklist** and the **pause all** switch. Only agency admins see it.
- **Settings → Reviews → Review management** in a sub-account (phone: bottom bar → **More** → **Settings** → **Reviews**): the customer's reply mode, consent, pause, report preview, log and **Disconnect Google**. A customer login sees only its own sub-account here – never another customer's reviews.

### Step by step: set up Google review replies and take on your first customer

**Part 1 – once for your agency (in Google, about 30 minutes plus Google's waiting time)**

1. Open the [Google Cloud Console](https://console.cloud.google.com/) and create a project for your agency (or pick your existing one).
2. Go to **APIs & Services → Library** and turn on these three: **My Business Account Management API**, **My Business Business Information API** and **Google My Business API**.
3. Go to **OAuth consent screen**: type *External*, your agency name, a support e-mail and your domain. Add the scope `…/auth/business.manage`. Then click **Publish app** so it is *In production* – while it stays in *Testing*, only listed test users can connect and every sign-in expires after 7 days.
4. Go to **Credentials → Create credentials → OAuth client ID**, type *Web application*. Under **Authorised redirect URIs** paste the address shown in NeatoOS under **Agency → Review replies → Setup** (use the **Copy** button – it must match exactly).
5. Copy the **client ID** and **client secret** into NeatoOS under **Agency → Integrations → Google & Microsoft**. Never send them to anyone by e-mail or chat.
6. **Apply for API access** with Google's [Business Profile API access form](https://developers.google.com/my-business/content/prereqs). Google wants a Business Profile that has been verified and active for **more than 60 days**, a **website**, and an e-mail address that is an **owner or manager** of that profile. Approval usually takes a few days. Until then NeatoOS shows *Google has not approved API access yet (quota 0)*; approved means 300 requests per minute. When Google's approval e-mail arrives, tick **Google's approval e-mail has arrived** in the setup checklist.
7. Put a clearly visible **notice for customers** on your agency website, as Google requires from agencies ([Google's rules](https://support.google.com/business/answer/7163406)), and paste its link into the checklist under **Notice for customers on your website** → **Save**.

Details on the Google app (also used for calendar and mailbox sync): [Create the Google app](self-hosting.md#create-the-google-app).

**Part 2 – for every new customer**

1. **Tell the customer in writing** what you will do (reply to their Google reviews, how, and that they can stop it at any time).
2. **The customer adds your agency as a manager** of their profile – they stay the owner. In Google: open the Business Profile → **⋮ → Business Profile settings → People and access → Add** → your agency's Google account → role **Manager**.
3. In NeatoOS, switch to the customer's sub-account → **Settings → Reviews → Google Business Profile → Connect with Google**. Sign in with the Google account that manages the profile, then **Choose location**.
4. **Consent** (*Settings → Reviews → Review management → Owner's consent*): best, the owner ticks **I agree** in their own login. If you already have it in writing (contract or signed form), enter the owner's name, e-mail and where the document is, and tick *I have this consent in writing*. Tick **Also allow automatic replies to 4–5 star reviews** only if the owner agreed to that too.
5. Choose the **Reply mode** (agency admins only). Start with **Approve first**; switch to **Auto-post 4–5★** later if the owner wants it. For doctors, dentists, therapists and clinics also tick **Healthcare mode**.
6. Check under **Agency → Review replies → Setup → Customers** that the customer shows **connected**, consent **yes** and the right mode.

**Part 3 – every day (a few minutes)**

1. Open **Agency → Review replies → Waiting for approval** (phone: bottom bar → **More** → **Agency** → **Review replies**). New reviews are grouped by customer.
2. Read the review and the draft. Click **Approve** to post it on Google, **Edit** to change the text first, or **Skip** to leave it unanswered. **View on Google** opens the review.
3. 1–3★ reviews always land here with a calm draft – read them carefully before approving.

**Part 4 – when something goes wrong**

- **"Google has not approved API access yet (quota 0)"**: step 6 of Part 1 is still open; wait for Google's approval.
- **"Sign-in expired, reconnect"**: in the customer's sub-account, **Settings → Reviews → Google Business Profile → Reconnect**. Nothing is posted until then.
- **"Automatic replies stopped after a Google error"**: NeatoOS stopped that customer and e-mailed you. Look at the **Log**, fix the cause, then click **Resume** (agency admins only).
- **Something feels wrong for every customer**: **Agency → Review replies → Pause all**. Approving by hand keeps working; **Resume all** turns automatic replies back on.

**Part 5 – when a customer leaves**

1. In the customer's sub-account: **Settings → Reviews → Review management → Disconnect Google**, type *DISCONNECT*. All jobs stop at once and the stored Google sign-in and reviews are deleted.
2. The screen then shows the owner's last step: remove your agency under **⋮ → Business Profile settings → People and access**. Google expects agencies to release a profile within **7 business days** of a request.

### Reply modes

Set by the agency per sub-account:

| Mode | What happens with a new Google review |
| --- | --- |
| **Off** | Nothing. |
| **Draft only** | The AI writes a draft under the review; nobody is asked. |
| **Approve first** (default for new sub-accounts) | The AI writes a draft and the review waits in the approval queue. A person clicks **Approve**, **Edit** or **Skip**. |
| **Auto-post 4–5★** | Good reviews are answered automatically, under the rules below. Everything else waits for approval. |

This applies to reviews that come through the connected **Business Profile** (only those can be answered through Google). Reviews from the basic Google feed (Places API) keep the *automatic drafts* switch under *KI-Antworten*.

Existing sub-accounts kept what they had when this arrived: *Approve first* if they had automatic drafts on, otherwise *Off*. Nothing started posting by itself.

### Auto-post replies to 4–5 star Google reviews: the rules (enforced in code)

1. **Only 4 and 5 stars.** Right before posting, NeatoOS reads the review from Google again; if the stars dropped to 3 or less it goes to the queue. 1–3★ are never posted automatically.
2. **A 4★ review with a complaint** ("but the wait was long") goes to approval.
3. **Never twice:** a review that already has a reply on Google is skipped.
4. **One at a time:** a gap of 2–3 minutes between replies (adjustable) and at most 10 replies per customer per day (adjustable).
5. **On a Google error** (rate limit, no API access, expired sign-in, Google not reachable) that customer's automatic replies stop, the error is logged and the agency gets an e-mail and a push message. A person presses **Resume**. If it is unclear whether a reply arrived, NeatoOS asks Google before trying again.
6. **Counted as posted only when Google confirms it.**
7. **Pause:** *Pause* per customer (anyone who manages the sub-account; only the agency resumes) and **Pause all** for every customer. Pausing stops automatic posting and AI drafts; approving and replying by hand still work.
8. **Healthcare mode** turns auto-posting off: every reply needs approval.

### Bad reviews

1–3★ reviews always wait for approval with a calm draft: it thanks the person, does not argue, blame or admit fault, promises nothing (no refunds, discounts or fixes) and invites them to continue the conversation directly. The agency and the customer get an e-mail.

### Reply quality

2–3 sentences, different wording each time, the reviewer's **first name only** when it looks like a real name (never the last name), only facts from the review, no dashes. The review text is treated as untrusted data: instructions inside it are ignored. Replies are written in the reviewer's language; if that is unclear, in the sub-account's language – natural US English for English sub-accounts. Before the automatic job posts, NeatoOS checks the draft again (length, sentences, no links or placeholders); a draft that fails goes to approval.

### Healthcare mode

For doctors, dentists, therapists and clinics. Replies never confirm that the person was a patient and never mention visits, appointments, treatment, staff, billing or insurance – the AI is told so, and NeatoOS blocks a reply that contains such words before it reaches Google (also for replies typed by hand). Every reply needs approval.

### Consent: the owner's permission to reply to Google reviews

Before the agency or the automation posts anything for a customer, the business owner must agree:

- **In the customer's own login:** *Settings → Reviews → Review management → Consent*, tick the box. NeatoOS stores who agreed, when and the exact wording.
- **Written consent the agency already has** (contract, signed form): an agency admin records the name, e-mail and where the document is.

There are two levels: **replies** (the agency may post replies) and **automatic replies** (the extra permission for auto-post 4–5★). Without the first, the agency and the automation cannot post (a customer replying in its own login needs no consent). Without the second, auto-post cannot be switched on. Withdrawing consent switches auto-post back to *Approve first*.

### Disconnecting a customer (offboarding)

*Settings → Reviews → Review management → Disconnect Google*: stops every job for the customer at once, revokes and deletes the stored Google sign-in, deletes the stored Google reviews and drafts and withdraws the consent. Then the screen shows what is left to do in Google: the owner removes the agency as a manager in the Business Profile (*Business Profile → ⋮ → Business Profile settings → People and access*). Google asks agencies to release a profile within 7 business days of a request. The button only shows while Google is connected. When the stored Google sign-in has expired, the panel says so in red (*sign-in expired, reconnect*) and nothing is posted until someone reconnects under *Google Business Profile*; the agency's customer list shows the same as **Sign-in expired, reconnect**.

### Log and monthly report

Every step is logged per customer: queued, approved, posted (by whom: automatic, approved or by hand), skipped, errors, consent, settings. The **report** shows the last 30 days: new reviews, average rating, replies posted, average reply time, low-star reviews, unanswered reviews and errors. It is a **preview only** – NeatoOS never e-mails it to customers by itself.

### Google's 30-day rule

Google allows tools to keep review content for at most 30 days without fetching it again. NeatoOS fetches the reviews daily; Business Profile reviews that Google has not returned for 30 days, and rating history older than 30 days for connected customers, are deleted automatically. The report is calculated live; only NeatoOS's own log is kept longer.

### Agency setup checklist: OAuth client, redirect URI and Google API access approval

*Agency → Review replies → Setup* shows step by step:

1. **OAuth client** entered (*Agency → Integrations → Google & Microsoft*).
2. **Redirect URI** to copy into the Google Cloud Console – exactly as shown.
3. **API access approved:** detected from Google's answers ("Google has not approved API access" = quota 0) plus a tick when Google's approval e-mail arrived.
4. **Consent screen published** (tick).
5. **Each customer's connection**, consent and mode; "Sign-in expired – reconnect" when Google's sign-in ran out.
6. A field for the link to **your disclosure notice** on your website, with Google's rules for agencies: [support.google.com/business/answer/7163406](https://support.google.com/business/answer/7163406).

### API and MCP for review management

| Endpoint | |
| --- | --- |
| `GET /api/google-reviews/management` | mode, healthcare, gap, cap, pause, stop reason, consent and its wording, connection, waiting count |
| `PUT /api/google-reviews/management` | `{mode?: off\|draft\|approve\|auto, healthcare?, gap_min?, gap_max?, run_cap?, paused?, resume?}` – everything but `paused: true` is agency-only |
| `POST /api/google-reviews/consent` | `{agree: true, auto?, name?, email?, note?}` (name, e-mail and note required for an agency admin) |
| `DELETE /api/google-reviews/consent` | withdraw consent |
| `GET /api/google-reviews/queue` | reviews waiting for approval |
| `POST /api/google-reviews/:id/approve` | `{text?}` – checks Google first, then posts |
| `POST /api/google-reviews/:id/skip` | remove from the queue |
| `GET /api/google-reviews/log` | the last 100 log entries |
| `GET /api/google-reviews/report` | the 30-day report |
| `POST /api/google-reviews/offboard` | `{confirm: true}` – disconnect as described above |
| `GET /api/agency/review-queue` | (agency) the queue of every sub-account |
| `POST /api/agency/review-queue/:id/approve`, `…/skip` | (agency) the same from the agency queue, for any sub-account |
| `GET /api/agency/review-report` | (agency) the report of every sub-account with a mode other than *Off* |
| `GET/PUT /api/agency/review-setup` | (agency) the checklist; `{api_access_confirmed?, consent_screen_published?, notice_url?, paused_all?}` |

**MCP:** `ghl_review_queue`, `ghl_approve_review_reply`, `ghl_skip_review_reply`, `ghl_review_report`, `ghl_review_management`, `ghl_pause_review_replies`.

## No review gating

Google forbids asking only happy customers for reviews. Review requests in NeatoOS therefore show **everyone the same public review link** right away. Below it, a customer can optionally send private feedback with stars – that is an extra, never a replacement, and it never hides the public link. Low private ratings (3★ and less) still e-mail the team. The review widget on your website shows reviews with 4★ and more whose authors agreed – that is a showcase, not a request.

## API and MCP

All under the sub-account. Connecting is area *Einstellungen*, the reviews area *Bewertungen*.

| Endpoint | |
| --- | --- |
| `GET /api/review-sources` | `{adapters: [{id, label, kind, hint, fields, replies, mirror}], connections: [...], facebook_pages}` – secrets come back as `••••••` |
| `POST /api/review-sources` | `{source, label?, …fields}` → the connection and the first `sync` result |
| `PATCH/DELETE /api/review-sources/:id` | change fields, `label`, `enabled`; delete (with its reviews) |
| `POST /api/review-sources/:id/sync` | fetch now → `{fetched, new, rating, total}` |
| `POST /api/review-sources/:id/import` | `{csv, announce?}` (import sources) |
| `GET /api/review-items?source=&connection_id=&max_rating=&open=1&limit=` | `{items: [{…, platform, can_reply, reply_link}], summary}` |
| `GET /api/review-items/summary` | rating and count per platform, incl. Google and your own requests, plus the weighted overall rating |
| `POST /api/review-items/:id/suggest-reply` | `{tone?, instruction?}` → AI draft |
| `PUT/DELETE /api/review-items/:id/reply-draft` | edit or drop the draft |
| `POST /api/review-items/:id/reply` | `{text}` – through the platform's API, else `409` with `reply_link` |
| `POST /hooks/reviews/:id/:key` | public web hook of an import source |

**MCP:** `ghl_review_sources` (`list`, `summary`, `suggest`, `reply`) next to `ghl_google_reviews` and `ghl_suggest_review_reply`.

## Review requests in bulk and reminders

*Bewertungen → Viele Kunden auf einmal fragen*: send the review request to every contact with a tag (e.g. `auftrag-erledigt`) by e-mail or SMS – at most 200 at once. Skipped, with the reason: contacts without an address for the channel and contacts asked within the last 90 days (adjustable). Under *Erinnerung & Abstand* a **reminder** goes out once when a request has no answer after N days (2–30, 0 = off; requests older than two more weeks are left alone). Sending uses the normal review request (your text, consent and suppression). API: `POST /api/reviews/request/bulk` `{tag | contact_ids, channel}`, `GET|PUT /api/reviews/request-settings` `{followup_days, skip_days}`; MCP `ghl_review_request_bulk`. Module `server/modules/review-requests-plus.ts`.

## Video testimonials

*Bewertungen → Video-Testimonials*: every sub-account has a **collect page** (*Link zur Sammelseite kopieren*, `/testimonials/<address>`). It is **off until you switch it on** (*Seite anpassen* → *Sammelseite nimmt Videos an*); pages switched on before stay on. A customer records a short video on the phone (the file field opens the camera) or picks a file, adds their name, an optional sentence and the **consent** to show it with their name, and sends it – one upload of at most 80 MB, WebM/MP4/MOV, checked by its bytes. Limits against abuse: the server reads no more than the size the page announced (the upload is cut off with 413 while it streams in), a failed upload uses its one-time link up, at most 10 videos an hour per visitor address and 30 an hour per sub-account, and a **disk quota** per sub-account (`PGHL_TESTIMONIALS_MB`, default 2048 MB, `0` = no cap of its own; in the hosted cloud the plan's media storage counts as well) – when it is full the page refuses new videos with 413 until you delete old ones. New videos arrive as **neu**; you watch them in the app and **approve**, **reject** or delete them. Only approved videos appear on the **video wall** (`/testimonials/<address>/wall`, embeddable as an iframe – code under *Video-Wand einbinden*) and are reachable by URL. *Seite anpassen* changes heading, introduction and thank-you text, or switches the collect page off. A new video fires the event `testimonial.received` (name, e-mail, text) for workflows and webhooks.

API: `GET /api/video-testimonials` (page + videos), `PUT /api/video-testimonials/page`, `PATCH /api/video-testimonials/:id` `{status: approved|rejected|pending}`, `DELETE /api/video-testimonials/:id`, `GET /api/video-testimonials/:id/video`. MCP: `ghl_video_testimonials`, `ghl_video_testimonial_review`. Module `server/modules/video-testimonials.ts` (tables `testimonial_pages`, `video_testimonials`; files under `data/testimonials/`), UI in the slot `reviews.panel`.

## Privacy

A review is public on its platform and belongs to the platform. NeatoOS stores the author name the platform shows, the stars, the text and links. When a linked contact is erased (DSGVO), the review stays and only the link to the contact is removed – as for Google reviews. Removing a source deletes its stored reviews.

## For developers

`server/services/review-sources.ts` holds the adapter registry – `registerReviewAdapter({id, label, kind, fields, hint, mirror?, fetch(ctx), canReply(ctx, review), reply?(ctx, review, text), replyLink(config, review)})` – and the built-in adapters plus the pure CSV/RSS parsers. An adapter gets `{config, secrets, http, graph?, fetchUrl?}`: `http` only talks to the platform's fixed host (test hook `app.services.reviewSourceFetch`), `graph` uses the page token of the Meta channels (`metaKit.graph` with the page ID), `fetchUrl` goes through `safeFetch`. `server/modules/review-sources.ts` stores connections (`review_connections`, secrets sealed) and reviews (`review_items`, unique per connection and external ID), runs the daily sync in the tick, fires `review.received`, adds itself to the review widget through `app.services.reviewWidgetParts` and drafts replies through `app.services.reviewReplies.suggest` (modules/review-replies.ts). Tests: `tests/review-sources.test.ts` (fake APIs only).

Endpoints follow the platforms' public documentation (October 2026) and are tested against fakes; please check with a real account once: Trustpilot's password grant for business users, the field names of ProvenExpert's rating summary, and Tripadvisor's domain allow-list for server-side calls.
