**English** · [Deutsch](social-planner.de.md)

# Social Planner: client approval and evergreen categories

The Social Planner schedules posts for the channels of a sub-account. There are two ways to publish: **through Composio** (Facebook pages, Instagram, LinkedIn, X, Threads, YouTube and TikTok, no server of your own – see [below](#channels-through-composio)) or through a self-hosted **Postiz** instance (set it up under *Agency → Integrations*, see [self-hosting.md](self-hosting.md) and [api.md](api.md)). Both can be used side by side. This page also describes **client approval by link** and **evergreen categories**.

## Channels through Composio

Connect your social media accounts – **Facebook pages, Instagram, LinkedIn (profiles and company pages), X (Twitter), Threads, YouTube and TikTok** – with the same Composio account you use for email and apps. No Postiz needed, and you can connect **several accounts of the same platform** (for example four LinkedIn logins).

**Where:** left menu → *Get customers* → **Social Planner** → **Connect channel**. On the phone: bottom bar → **More** → **Social Planner** → **Connect channel**.

1. Once: the agency adds its Composio key under **Apps → Composio** (see [connectors.md](connectors.md#composio-setup)). Until then the planner shows “Set up Composio”.
2. *Social Planner* → **Connect channel** → pick e.g. **LinkedIn (through Composio)** → **Continue to sign-in**.
3. Sign in at the platform and allow access. You come back to the planner, and a message says the channel is connected.
4. The new channels appear in the list, marked “· Composio”: for Facebook **every page you manage**, for LinkedIn your **profile and every company page you administer**, for Instagram the **Business or Creator account**, for X, Threads and TikTok the **account**, for YouTube the **channel** of that Google login.
5. **Another account of the same platform:** do steps 2–3 again and sign in with the other account (log out of the first one in the platform's sign-in window, or use a private browser window). Each account's profiles and pages show up as their own channels, and every post goes out as the account that channel belongs to.
6. **New post** → write the text, pick the channels, add images or a video, choose *Schedule*, *Publish now* or *Save as draft*.

**Images and videos:**

- **Images** (up to 4): Facebook, Instagram, LinkedIn and X; Threads takes one. Instagram needs at least one.
- **Videos:** upload the video under **Library → Files** first. In **New post**, pick it under **Video from the Library**; YouTube, TikTok and Threads then become selectable (they show “video only” until a video is chosen). Videos made in the Video Studio or the AI Studio can be posted there directly, too. The YouTube title is the file name (without extension); hashtags in the text become YouTube tags.
- Facebook, Instagram, LinkedIn and X do not take videos through Composio yet – pick a different channel for the video post.

**What each platform needs (set up once in Composio):**

| Platform | Ready-made sign-in in Composio? | What to know |
|---|---|---|
| Facebook, Instagram, LinkedIn | yes | Works right away. Company pages need you to be an admin of the page. |
| YouTube | yes | Posts as the channel of the Google login. A second (brand) channel = connect again with that channel. |
| TikTok | yes | Until TikTok has approved the app, TikTok only allows **“only me”** videos: the post is published as private and the planner says so – switch it to *Public* in the TikTok app. |
| X (Twitter) | **no** | Needs your own X developer app (console.x.com) with paid API access – X charges for posting through its API. Add it in the Composio dashboard under *Auth Configs* → *Twitter* (client id, client secret, bearer token), then connect here. |
| Threads | **no** | Needs your own Meta app with the Threads API (developers.facebook.com, app review by Meta). Add it in the Composio dashboard under *Auth Configs* → *Threads*, then connect here. |

Without the own app, **Connect channel** for X or Threads answers “there is no ready-made sign-in at Composio for …” with the steps above.

What to know:

- NeatoOS publishes these posts itself (checked every minute). The limits are checked before saving: X 280 characters, Threads 500, Instagram 2,200, LinkedIn 3,000, YouTube 5,000; YouTube and TikTok need a video.
- **Threads on X:** a multi-part post (made by the AI or a workflow) goes to X as a thread – each part answers the one before. Other Composio platforms take single posts only.
- A post that fails shows **Error** with the platform's reason. Open it and click **Publish now** to send it again (for example after reconnecting the app under *Apps → Composio*). A busy platform is retried automatically up to three times.
- A scheduled post can be deleted in the planner. An already published post must be deleted on the platform itself; **View** opens it there.
- Statistics are not available yet for channels through Composio.
- Each sub-account connects its own accounts.

Search words: connect Facebook, connect Instagram, connect LinkedIn, second LinkedIn account, several LinkedIn accounts, LinkedIn company page, LinkedIn image post, connect X, connect Twitter, post to X, connect Threads, connect TikTok, post video to TikTok, connect YouTube, upload video to YouTube, social media account, Composio social, post to Facebook page, schedule Instagram post.

For developers: `server/modules/social-composio.ts` (tables `social_composio_targets`, `social_composio_posts` – `images` holds a list of image URLs or `{video, title}`; channel ids `cx:<connection>:<target>`; publisher via `app.onTick`; every Composio call names its connection, `ExecuteOptions.connectionId`), platform actions in `server/services/social-composio.ts` (`SOCIAL_DRIVERS`: `linkedin`, `facebook`, `instagram`, `twitter`, `threads`, `youtube`, `tiktok`); files go through Composio's `POST /files/upload/request` (`composioClient().uploadFile`) and the tool gets `{name, mimetype, s3key}`. `modules/social.ts` merges both kinds in `GET /api/social`, `GET /api/social/posts`, `POST /api/social/posts` (also `library_video_id` for a Library video, and `app.services.socialPost` with `mediaUrls` + `video`) and `DELETE /api/social/posts/:id`; `POST /api/social/composio/connect/:toolkit` (→ `{url}`; the sign-in returns to `/app/social?composio=ok`) and `POST /api/social/posts/:id/publish`. Tests: `tests/social-composio.test.ts`.

## Client approval (magic link)

*Social Planner → Approvals → Send for approval*: pick the channels, write one or more posts (up to 30) with a scheduled time, and add a title for the client under *More fields* – *Create link* gives you **one link for all posts**. The client needs no login: they see each post with its text, images and date, and click **Approve**, **Request changes** (with a note) or **Reject**.

- **Approved** → the post is scheduled through the Social Planner right away (if the date is already in the past, it goes to Postiz as a draft). If that fails (planner not connected, channel removed), the post stays *Approved* with the reason, and *Schedule* retries it.
- **Changes requested** → the note appears in the list; the client can still approve the same post later.
- Links are valid for **30 days**; only a hash of the link is stored. Every decision fires the `social.approval` event (for workflows and webhooks).
- API: `GET|POST /api/social-approvals` (`{title?, posts: [{content, integration_ids, date?, upload_ids?}]}` → `{url, expires_at, approvals}`), `POST /api/social-approvals/:id/schedule`, `DELETE /api/social-approvals/:id`; client page `GET /social-review/:token`. MCP: `ghl_social_approval_list`, `ghl_social_approval_create` (returns the URL, sends nothing).

## Evergreen categories

*Social Planner → Evergreen*: a category (e.g. “Tips”, “Customer quotes”) collects **reusable posts** and has a **weekly plan** (e.g. Tue 09:00, Thu 17:00, in the sub-account's time zone) and channels. With *Post automatically*, each slot publishes the post that has been used **least often** (the oldest one on a tie). *Post the next one now* publishes right away.

- *More fields*: **Reuse** (on by default) – once every post has gone out, it starts over; off: the category **pauses** when nothing unused is left. This is also where the next slots are listed with their posts, and *Delete category*.
- Every run is logged (last 50); an error (e.g. planner not connected) is shown on the category, and the next slot still runs.
- API: `GET|POST /api/social-queues`, `PATCH|DELETE /api/social-queues/:id` (`{name, integration_ids, slots: [{day: mon…sun, time: "HH:MM"}], recycle, active}`), `POST /api/social-queues/:id/items` (`{content}` or `{items: [...]}`), `PATCH|DELETE /api/social-queues/:id/items/:item`, `GET /api/social-queues/:id/preview`, `POST /api/social-queues/:id/run`. MCP: `ghl_social_queues`, `ghl_social_queue_add`.

## For developers

`server/modules/social-approval.ts` (tables `social_approval_links`, `social_approvals`) and `server/modules/social-queues.ts` (tables `social_queues`, `social_queue_items`, `social_queue_runs`; schedule purely in `cleanSlots`/`nextSlot`, scheduler via `app.onTick`, hook `app.services.socialQueues.run`) both post through `app.services.socialPost` from `modules/social.ts` – one registry line `...gapsSitesModules`. Interface: `web/src/pages/SocialExtras.tsx` (its own chunk). Tests: `tests/gaps-sites-marketing.test.ts` (with a fake Postiz).
