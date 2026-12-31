# Live chat voice mode

Visitors of a website or funnel can **talk** to the live chat instead of typing: they press the microphone button, ask their
question out loud, and the [AI assistant's chat bot](ai-assistant.md#live-chat-bot) answers with a short spoken reply – the
same bot, the same knowledge (questions & answers, free text, FAQ blocks and
[the text of the website pages](ai-assistant.md#website-pages-as-knowledge)), the same handover to the team. Every spoken
question and answer also lands in **Conversations** as normal chat messages, so the team sees the whole talk.

## Setup

1. **Settings → AI assistant:** add an AI key (Claude or OpenAI) and set **Live chat bot** to *Always* (or *Outside business
   hours*). Without the bot, voice mode has nobody to talk to.
2. **Settings → Live chat:** turn on the live chat and, under **Voice mode**, *Visitors can talk to the chat*.
3. Put the chat on the website: tick **Show live chat** in the funnel settings, or paste the embed code before `</body>` of
   any other site.
4. Optional: add a speech provider under **Settings → Voice** (OpenAI, ElevenLabs …, see [AI providers](ai-providers.md))
   with *text-to-speech* for natural voices and *speech-to-text* for recognition in browsers without their own (Firefox).

### In one step with the AI assistant

Ask the AI assistant for it – *"make a voice agent for my dentist website"* – and it uses the tool `ghl_website_voice_agent`
(after your confirmation): the chat bot on *Always* with the website pages, FAQ blocks and project profile as knowledge, an
optional name, instructions (role, flow, limits) and facts, the live chat with voice mode on, and the chat shown on the chosen
website. No phone line or Twilio is involved; that is only for [phone calls](voice.md). The same step as an API call:
`POST /api/livechat/voice-agent` with `site` (ID, path or `/p/<slug>` link), `bot_name`, `instructions`, `facts`, `title`,
`greeting`, `voice_lang` and `color`, all optional; the model, the key and the monthly limits of the AI assistant stay as they are.

| Setting | Effect |
| --- | --- |
| Read aloud with | *Own provider, otherwise the browser* (default) or *Always the browser's voice* (no provider costs) |
| Recognition language | A language tag such as `en-US` or `de-DE`; empty = the website's `<html lang>`, then the browser's language |

## Several AI agents

A sub-account can have **as many website AI agents as it likes** – say one per listing, one per clinic location or one per
client website. Each agent has its own name, instructions, facts, title, greeting, color, voice switch and recognition
language, and it knows only the pages and FAQ blocks of **its own websites**. The AI model, the key, the monthly limits, the
hand-off to the team and lead capture stay those of the sub-account's AI assistant (**Settings → AI assistant** must be on
with a key). The sub-account's own bot is the **main agent**: it answers on every website without an agent of its own.

- **AI agents** (left menu, next to Funnels & Websites) shows every agent as a card – folders, search, sort, grid or list,
  a switch per card and **Enable all / Disable all** (for the agents shown). A card opens the agent builder; its menu
  duplicates, moves to a folder or deletes. The sub-account's main agent card opens *Settings → AI assistant*.
- **Create AI agent** starts in one of three ways:
  - **Start with a website** (recommended): enter the address and, if you like, the name in the conversation. NeatoOS reads
    the home page and up to five useful pages of the same site (about, services, prices, FAQ, contact …), saves them as the
    agent's knowledge, and the AI assistant writes facts and an FAQ from them. Without a working AI assistant the pages are
    still saved and a note says so.
  - **Start from a use case**: industry (18 to choose from), use cases (receptionist, qualify leads, book appointments,
    customer service & FAQ, win back customers), identity, review. NeatoOS writes a structured prompt (*Identity, Style,
    Response guidelines, Task & goals*), the greeting and the chat title in the app's language.
  - **Start from scratch**: name and company, then write the prompt yourself.
- **The agent builder** (`/app/ai-agents/<id>`): the name, an *Active* switch, **Test** and **Save** at the top, and on the left:
  - **Prompt** – the opening greeting, the name in the conversation, the prompt (up to 20 000 characters, structure it with
    `#` headings) and short facts.
  - **Knowledge** – texts, web pages (read once when added) and documents: **PDF, Word (.docx)** and text files, up to 15 MB
    each, several at once – drop them anywhere on the page or pick them. The server reads the text (PDF content streams with
    the fonts' character maps, Word paragraphs and tables); a PDF without readable text, such as a scan, goes to the
    sub-account's AI if it can read documents (Claude or OpenAI), else a message says so. Old .doc files: save them as .docx
    or PDF. Each entry belongs to this agent or – *For all agents* – to the
    **shared knowledge** every agent uses unless you switch that off for it. A meter shows how much of the 40 000 characters
    the agent reads per answer; whatever goes beyond is not read. The agent answers only from its knowledge, facts and
    websites and makes nothing up.
  - **Tools & integrations** – what the agent reads (its websites' texts and FAQ, the company profile, the shared knowledge);
    contact capture, booking, hand-off and buying intent come from the sub-account's AI assistant.
  - **Voice & look** – visitor voice on/off, the language the agent listens and speaks in, and **the agent's voice**: filter
    *Female / Male*, tap ▶ to hear a sample, tap a voice to choose it. Two lists:
    - **Realtime voice** – the 30 voices of Gemini Live (e.g. *Kore*, *Aoede*, *Puck*, *Charon*), used for realtime
      conversations on the website and in the test. The sample is spoken by Gemini Live itself, so it is exactly the voice the
      agent uses. Needs a Google Gemini connection.
    - **The speech provider's voices** (Cartesia, ElevenLabs, OpenAI … – whatever *Settings → Voice* uses): read aloud in the
      classic voice mode. The list comes from the provider; a provider without a list takes a voice ID.

    *Default* keeps the sub-account's voice. Chat title, color and folder are here too.
  - **Website widgets** – the websites it is on, *Put on a website*, *Remove* (back to the main agent) and the embed code for
    any outside website (`widget.js?agent=<id>`). On the page the chat opens from a white *Chat with us* pill with a glowing,
    slowly turning orb (still for visitors who turn motion off); it sits in its own shadow root, so the page's styles cannot hide
    it. The label takes the chat color when that reads well on white. A color too light for white text (an imported white widget
    color, say) is replaced by the default blue, so the header and *Tap to start talking* never disappear.
    The browser keeps a visitor's conversation per website and agent (not per sub-account), so the chat on one copied site never
    shows the conversation from another; the header names the website the chat is on (falling back to the sub-account's name).
- **Test before it goes live:** the builder's test panel answers with the same knowledge, prompt and voice as on the agent's
  websites; nothing is stored, no contact is created, it works while the agent is still off, and unsaved changes are saved
  first. Three tabs:
  - **Talk** (hands-free): tap the microphone and talk. With a Google Gemini connection it is the **realtime voice** – the
    agent answers instantly and you can interrupt it mid-sentence, like on a website. Without one it is the standard voice:
    the browser listens (Chrome, Edge), the agent answers, speaks with its voice (or the browser's) and listens again, until
    you end the conversation; tap while it speaks to interrupt. If the realtime voice fails, the test carries on with the
    standard voice.
  - **Type**: a typed chat, answers read aloud on request.
  - **Website window**: the real chat window of the website with microphone and voice; that conversation is a real one and
    lands in Conversations.
- **Website settings → Show live chat → AI agent of this website** picks the agent of one website.
- An agent that is switched off does not answer; deleting one puts its websites back on the main agent.
- An agent answers on its websites even when the main bot is set to *Off* or the main live chat is off.
- The agency's SaaS plans can cap the number with the limit **Website AI agents**.
- The AI assistant does the same with the tools `ghl_list_chat_agents` and `ghl_save_chat_agent`
  (*"make an agent for Keystone Drive and put it on that website"*).
- **Settings → Import → Votel.ai** brings Votel agents over as website AI agents – tick the ones you want, or all.
- **Snapshots** (*Agency → Clients, plans & templates → Snapshots*) take every agent along, and *Copy to another client* for one website takes the agent on
  it. In the new sub-account the copied websites show the copied agents; the plan limit there counts (agents beyond it
  are left out and their websites use the main agent).
- API: `GET/POST /api/chat-agents`, `GET/PATCH/DELETE /api/chat-agents/:id`, `POST /api/chat-agents/:id/site {site}`,
  `POST /api/chat-agents/starter {method: website|use_case|scratch, url, industry, use_cases, …}`,
  `POST /api/chat-agents/:id/test {messages: [{role: user|agent, text}]}` (stores nothing), `POST /api/chat-agents/bulk {enabled, ids}`,
  `GET/POST /api/chat-agents/:id/knowledge` (`:id` = `shared` for the shared knowledge), `PATCH/DELETE /api/chat-agent-knowledge/:id`,
  `POST /api/chat-agents/:id/knowledge/upload?name=<file name>` (the raw file: PDF, .docx or text, up to 15 MB),
  `GET /api/chat-agents/:id/voice` (realtime and speech provider available, the realtime voices),
  `POST /api/chat-agents/voice-preview {kind: live|tts, voice, name?, text?}` → `{audio}`,
  `POST /api/chat-agents/:id/live-test` → `{ticket, path}` (a realtime test conversation on `/ws/chat-live`, nothing stored);
  `POST …/test` with `speak: true` also returns `audio` in the agent's voice when a speech provider is set up.
  An agent's `tts_voice` (speech provider voice ID) and `live_voice` (a Gemini Live voice name) are saved with it.

## How a conversation runs

1. The visitor presses the microphone button; the browser asks once for microphone access (the widget's iframe is allowed
   `microphone; autoplay`).
   On a page of a NeatoOS website **at the app's address** (`/p/<site>`) the page is served sandboxed
   (`content-security-policy: sandbox`, so its scripts never reach the app's cookies), and the widget's frame inherits that
   sandbox. **On the site's own connected domain** there is no sandbox (no app session lives there: the app's cookies are
   host-only and a site domain is never a login domain, `core/domains.ts`), so voice runs right in the chat window – connect
   the domain under *Funnels & Websites → the site → Domain* for the best experience. **Without a domain** (demo sites), the
   same works on the **websites-only address** (`PGHL_SITES_URL`, below). Browsers refuse the microphone in such a frame, so
   there the button opens a small **talk window** (`/chat/:loc/frame?talk=1&v=<visitor>`, a top-level window that the
   sandbox's `allow-popups-to-escape-sandbox` lets out). It continues exactly the chat it was opened from – or, before the
   first message, starts a new one; it never picks up an older chat this browser kept. A chat the talk window starts is
   reported back to the widget (`postMessage` from that window only), so the transcript shows in the widget afterwards. The
   visitor taps *Tap to start talking* once and talks there. On other websites that embed `widget.js`, voice runs right in
   the widget.
   With voice on, the widget opens with a **Talk | Type** switch: *Talk* shows one big button, *Type* the message box; the
   choice is kept per browser. While the AI bot answers, there is no name and e-mail form – the bot asks in the conversation.
2. **Listening:** the browser's own speech recognition (Chrome, Edge, Safari) turns speech into text. Where there is none and a
   speech-to-text provider is set up, the window records until the visitor pauses and sends the recording to
   `POST /api/public/chat/:loc/transcribe` instead.
3. The text is sent as a chat message marked as spoken (source *Live-Chat (Sprache)*). The bot then gets an extra rule: answer
   in one or two short spoken sentences in the visitor's language, without links, lists or emoji, and spell out numbers and
   times.
4. The window waits for the answer (`GET …/messages?wait=25`, a long poll), reads it aloud – through the sub-account's
   text-to-speech provider (`GET /api/public/chat/:loc/speech`) or the browser's voice – and listens again.
5. Voice mode ends when the visitor presses the button again, after two silent turns, or when no answer arrives in time. Typing
   works at any moment; typed messages get the normal chat rules.

While the bot writes an answer to a typed message, the chat shows three "typing" dots and fetches the answer the moment it is
saved: `POST /api/public/chat/:loc/messages` returns `bot: true` when the bot answers right now (bot on, AI key set, inside its
hours), and the window then long-polls for the reply.

If the bot hands the conversation over to the team, the team's typed replies are read aloud too while voice mode is on.

## Realtime conversation

With a **Google Gemini** connection (Settings → AI providers; the same key as Gemini speech is enough) the voice mode talks in
**realtime** by default: audio streams both ways, the bot answers within about a second, and the visitor can interrupt it
mid-sentence, like a phone call. Settings → Live chat → *Conversation type* switches between *Realtime (Gemini Live)* and
*Classic (text → AI → voice)*; without a Gemini connection, while the AI assistant's bot is off or outside its hours, or after a
handover to the team, the window uses the classic mode.

1. The window asks for a one-time ticket: `POST /api/public/chat/:loc/live` `{visitor?, name?, email?, page?}` →
   `{ticket, path, visitor}` (creates the visitor and contact like a first chat message; 409 when realtime is not available,
   503 when too many conversations run, 429 over the daily voice cap).
2. It opens the WebSocket `/ws/chat-live?t=<ticket>` and streams the microphone as 16 kHz PCM16 frames. The server relays to
   Gemini Live (`gemini-live-1`, fast default mode) with the Gemini key, which never reaches the browser, and sends the 24 kHz
   audio back as it arrives.
3. The bot knows what the chat bot knows: name, tone & persona, company facts, questions & answers, more knowledge, the
   website pages, FAQ blocks and the project profile (Settings → AI assistant). The voice is the one chosen under Settings →
   Voice when it is a Gemini voice name (e.g. *Puck*), else *Charon*.
4. Each turn is stored in the visitor's chat like a typed one – the visitor's words (source *Live-Chat (Sprache)*) and the
   answer as the AI assistant's message – so the team reads the conversation in Conversations.
5. It ends when the visitor taps *End* or says goodbye, after 10 minutes, or when the service fails (then the classic mode
   takes over). At most 5 realtime conversations run per sub-account at a time.

Gemini Live is billed by Google per token on the connection's key.

## Limits and privacy

- Speech is generated only for answers in the visitor's own chat, at most 15 minutes old; answers are named by their time, so
  message ids stay on the server. Generated audio is cached briefly in memory.
- Rate limits per IP address: 30 spoken answers and 20 transcriptions a minute; recordings up to 2 MB (about a minute). Per
  sub-account at most 1,500 spoken answers or transcriptions a day.
- Recordings are not stored – only the recognized text, as a chat message. Provider costs run through the sub-account's own
  keys, like every other voice feature.
- Links, markdown and emoji are removed before an answer is read aloud; the chat shows the full text.

## Websites-only address (`PGHL_SITES_URL`)

Sites without a domain of their own (demos for prospects, for example) can live on a second hostname of the same app, set as
`PGHL_SITES_URL` (e.g. `https://neatoos-sites-production.up.railway.app`). There:

- **nobody signs in**: the app's session cookie and API keys are ignored, a session is never set, and only website paths are
  served – `/p/…`, `/chat/…`, forms and booking pages, uploads, `/api/public/…`, `/api/site-unlock` and the realtime voice
  socket `/ws/chat-live`. Everything else (the app, `/api/…`, `/mcp`, `/hooks/…`, other WebSockets) answers 404.
- pages run **without the sandbox** – no session lives on that host, just as on a connected domain – so voice runs right in
  the chat window, no talk window.
- the app shows sites under that address, and a visitor of `/p/<site>` on the app's own address is sent there (302, path
  and query kept). **AI drafts** stay on the app's address, where only the team sees them; publish the site first.

On Railway, where a service has one `*.up.railway.app` name, the second name comes from a tiny forwarding service in the same
project: `deploy/sites-proxy` (no dependencies; root directory `deploy/sites-proxy`, variables
`TARGET_HOST=${{<app service>.RAILWAY_PRIVATE_DOMAIN}}` and `TARGET_PORT=${{<app service>.PORT}}`). Generate its domain and set
`PGHL_SITES_URL` on the app to it. Any reverse proxy that keeps the `Host` header (Caddy, Traefik, nginx) does the same.
