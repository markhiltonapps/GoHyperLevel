**English** · [Español](team-chat.es.md)

# Team chat – messages, video calls and meetings with your team

Team chat is where you talk to your teammates – team messaging, internal chat, direct messages, group chats, file sharing and video meetings in one place. It is the internal messenger of a sub-account (and, if you want, of the whole agency): **channels**
(public or private), **direct messages and small groups**, **threads**, emoji reactions, @mentions, files,
pinned messages, search, typing indicators and presence. It is wired into the CRM: pasting a link to a contact or
ticket shows a **live card**, `/aufgabe` creates a task, `/kontakt` shares a contact, `/agent` asks the NeatoOS
Agent in the channel. Notifications arrive as in-app counters, **web push** and on the **Android app**.

**Contact card (live card):** a contact shared in the chat shows its email, phone, open deals (number and value), tags and last activity. The labels are in each reader's own app language (English, Spanish or German) and amounts are in the sub-account's currency (Settings → Company). The same cards appear in the Wiki and on Canvas boards.

Menu: **Team-Chat** (`/app/team-chat`, area `teamchat` in the member rights) with an unread badge. No extra
service, no npm package, nothing to install: the realtime part is one Server-Sent-Events stream per open tab
(*SSE for what the server tells you, ordinary POST requests for everything you do*).

It does not replace the customer conversations (**Konversationen** – that is the inbox for customers) and it does
not duplicate other pieces:

| Existing piece | How the chat uses it |
| --- | --- |
| Tasks | `/aufgabe` calls the task route as you (same rights, same audit log); chat cards show the task live. |
| Contacts, companies, tickets, Canvas, Wiki | Cards in messages (pasted links to `/app/contacts/…`, `/app/tickets/…` etc., or the share button); a message can be saved as an **internal note** on a contact (*… → Als Notiz an einem Kontakt speichern*). |
| Slack bridge | Optional **one-way copy** of a channel to the Slack channel set up under *Einstellungen → Weitere Kanäle → Slack* (see below). |
| Web push, Android feed | Push kind `chat`, feed event type `chat` – see notifications. |
| NeatoOS Agent | `/agent` runs the agent with *your* rights; anything it wants to change waits for *your* click. |

<a id="layout"></a>
## The chat screen: Chats, Channels and a private message (direct message) to one person

The page looks like a familiar work chat app:

- **Left, the list.** **Chats** first – your one-to-one chats and group chats, newest on top, each with the person's
  picture (a green dot = online), the last message ("You: …" when it was yours) and when it came. Bold with a number =
  unread. Below them, **Start a chat with …** lists teammates you have not written to yet – click a name and the chat
  opens. Then **Channels** (#general and the others) for topics the whole team follows. Click **Chats** or
  **Channels** to fold a group away.
- **Filter pills** above the list: **All**, **Unread** (only what you have not read), **Chats** (only people and
  groups), **Channels**. Click the pill again to show everything.
- **Right, the conversation.** At the top the person's picture and name, the tabs **Chat** and **Files** (everything
  shared in this conversation), and the **Meeting** button for a video call. Messages are bubbles: other people's on
  the left with their picture and name, **yours on the right** in your accent color. Point at a message (or tap it on
  a phone) for 😀 reactions, ↳ reply in a thread and **…** (pin, edit, copy link, delete).

**Write to one person (direct message, private chat) – step by step:**

1. Open **Team chat** (phone: bottom bar → **More** → **Team chat**).
2. Click their name under **Start a chat with …** – or the **pencil (New chat)** at the top of the list, pick one
   person (or several for a group chat, up to 8) and confirm.
3. Type in the box at the bottom and press Enter.

The chat then stays in **Chats** with their picture. Only the two of you can read it. Writing `@Name` inside a
**channel** is different: that posts in the channel for everybody there and only notifies the person.

## Using it

| Do | How |
| --- | --- |
| Send | Enter sends, Shift + Enter starts a new line. A message is Markdown-light: `**bold**`, `*italic*`, `` `code` ``, code blocks, lists, quotes, links. A web address becomes a clickable link by itself (hyperlink) – with `https://`, with `www.` or just `example.com/page`. |
| Mention | `@` and a name (or the picker); `@alle` (also `@channel`, `@here`) addresses everybody in the channel. |
| Reply in a thread | Hover a message → ↳. Replies stay together; the channel shows "3 replies". Threads are one level deep. |
| React | Hover → 😀＋, or click an existing reaction. One reaction per person and emoji. |
| Pin | *… → Pin* (up to 100 per channel); the pin button in the header lists them. |
| Edit / delete | *…* → *Edit* (own messages) / *Delete* (own; channel owners and – in public channels – agency admins for others). A deleted message leaves a "deleted" line, its text, files and reactions are gone. |
| Share files | Paperclip, paste or drop (up to 10 per message; documents and pictures up to 8 MB each – PNG, JPEG, GIF, WebP, PDF, text/CSV, Office, ZIP; **videos and sound up to 100 MB** – MP4, MOV, WebM, MP3, M4A, WAV, OGG; SVG/HTML refused). Images show inline, videos and sound play right in the chat. All files of a conversation: the **Files** tab in its header – see [Files](#files). |
| Search | The field above the channel list: finds messages in every channel and conversation you may read; a hit jumps to the message. |
| Unread | Bold names and counters (red = you were mentioned); a "New" line marks where you stopped reading. The menu entry shows the total of channels that are not muted. |
| Mute / loudness | Bell in the header per channel: *All messages*, *Mentions only*, *Muted*. |

### Channels, direct messages and who can read what

| Kind | Who can read and join |
| --- | --- |
| **Public channel** | Everyone with the `teamchat` right in that sub-account can read it and joins by writing (or the *Join channel* button). |
| **Private channel** | Invited members only. **Agency admins cannot read it** either – it is invisible to everybody else (a request answers "not found"). |
| **Agency-wide channel** (admins create it, *Applies to: The whole agency*) | Shows up in every sub-account for agency admins (public ones readable, join by writing) and for members who were invited; nobody else sees it. |
| **Direct message / group** (up to 8 people) | The participants only – not even agency admins. They belong to the person, not to a sub-account. |

Rules worth knowing: a channel owner (the creator) renames, sets the topic, archives, invites to private channels and
deletes; archived channels stay readable. Mentioning someone who is not in a private channel does nothing (the
chat never reveals who is outside). People who lose the `teamchat` right or access to the sub-account lose the
channel at once, including their open stream. A stream also ends with the login it was opened with: signing out,
"sign out other devices", a revoked session or a new password end it at once, an expired session within 20 seconds
(the browser is told `bye` and tries again only when the tab is looked at again).

### Commands

| Command | What happens |
| --- | --- |
| `/aufgabe Angebot senden morgen @Anna` | Creates a task. The due day understands *heute, morgen, übermorgen, Montag … Sonntag, 15.10., 15.10.2026, 2026-10-15*; the first `@mention` becomes the assignee. The channel gets "📌 Aufgabe angelegt" with a live card. Needs the `contacts` right (tasks live there). |
| `/task Send quote tomorrow @Anna`, `/contact Miller` | The English names of `/aufgabe` and `/kontakt`. `/task` understands *today, tomorrow, day after tomorrow, Monday … Sunday (also with next/this), 10/15, 2026-10-15*; on an English install (`PGHL_CONTENT_LANGUAGE=en`) a short date is month/day, replies are in English and the first channel is `#general`. |
| `/kontakt Müller` | Searches contacts; one hit is posted as a card, several offer a small chooser. |
| `/agent Wie viele Aufgaben sind überfällig?` | Posts your question and the agent's answer **in the channel – everybody there reads it**. The agent sees the last ten messages of that channel as context (as data, not as instructions) and has your rights. It reads freely; if it wants to **change** something (create a deal, send a message …) the message shows "Der Agent möchte etwas ändern" with **Ausführen / Ablehnen** buttons – **only the person who asked can confirm**, once, for exactly those arguments. The mode "automatic" of the agent settings is never used here: the most it can do is "ask". |

Commands run with the caller's own rights through the normal routes, so they appear in the audit log like
everything else. The agent needs the NeatoOS Agent to be switched on for the sub-account and a text model
(*Einstellungen → KI-Agent*, *KI-Anbieter*); otherwise the command answers with that reason immediately.

<a id="files"></a>
## Files shared in the chat

Share documents, photos, videos, voice or sound files, PDFs and spreadsheets with your team right in the conversation, and find a file someone sent you again later in one list – like a shared folder for each channel or direct message.

**Share a file:**

1. Open the conversation in **Team chat** (on a phone: **More** → **Team chat** → the channel or person).
2. Tap the **paperclip** under the message box and pick the file – or drag it into the chat, or paste a screenshot.
3. Add a few words if you like and send. Up to 10 files per message.

**Which files, how big:** pictures (PNG, JPG, GIF, WebP), PDF, Word, Excel, PowerPoint, text/CSV and ZIP up to **8 MB** each; **videos** (MP4, MOV, WebM) and **sound** (MP3, M4A, WAV, OGG) up to **100 MB** each. A video or sound file plays right in the chat (with a download link under it); you can skip ahead without downloading the whole file. Web pages and SVG drawings are refused because they could carry code. For a longer video, share a link to it instead (or trim it first).

**Find shared files:**

1. In the conversation, tap the **Files** button (the stacked-pages icon) at the top, next to the pin.
2. Every file shared there is listed, newest first, with who shared it and when. Type in the search box to find one by name.
3. Tap a file to open it, **Download** to save it, or **Jump to message** to see it in the chat.

Only people who can read the conversation see its files. Deleting a message also deletes its files.

<a id="meetings"></a>
## Meetings: video calls and meeting rooms

Video meetings (a video call or video conference, like Zoom or Teams, built in) happen inside Team chat. Everyone's picture is shown in the classic 4:3 shape, side by side, sized to fill the screen; while someone shares their screen, the pictures switch to widescreen so text stays readable.

**Show me in the app (guided tour):** open Team chat, click **?** at the top right and choose **Team chat: video calls and meetings**. The tour points at the **Meeting** button, opens **Schedule for later** with you and walks through title, time, guests, agenda and the email preview (you can stop with **Cancel**, nothing is sent). It is also in the Academy. The tour **Team chat: quick coordination** shows channels, messages, files and commands.

**Start one, step by step:**

1. Open **Team chat** (on a phone: **More** in the bottom bar → **Team chat**).
2. Tap the channel or the person you want to meet with.
3. Tap **Meeting** (the camera button) at the top of the conversation, then **Start now**.
4. Tap **Join** and allow the camera and microphone when the browser asks.

**Join one:** tap **Join** on the meeting card in the conversation. **Invite a customer or anyone without a login:** in the meeting, tap **⋯ (More)** in the bottom bar → **Invite guests …**, create the guest link and send it to them (text, email, WhatsApp …).

Start a video meeting from any channel or direct message with the **Meeting** button at the top of the conversation. The meeting appears in the conversation as a card with a **Join** button, and members get the usual notification. Everyone who can read the conversation can join; the card shows how many people are in, and how long the meeting lasted once it is over.

- **In the room:** camera, microphone and screen sharing (on computers), a blurred or picture background, raise hand, reactions, a chat on the side where you can also share files, the people list, and *Leave*. Your browser asks for the camera and microphone the first time; without them you can still watch and type. See [In the meeting](#in-the-meeting) and [Run the meeting as host](#host-controls).
- **Your picture and name:** with your camera off, the others see your [profile picture](profile.md) (or your initials). The join screen shows *You join as …* – **Change name and picture** fixes either one before you join.
- **Guests:** whoever started the meeting (or the channel's owner) can create a **guest link** under **⋯ (More) → Invite guests …**. Customers or partners open it, type their name and join, with no login – they can also add their company, their own picture and their company logo (see [Guests joining a meeting](#guest-join)). Switching the link off removes guests from the room, and a link that was switched off stops working; switching it on again makes a new one.
- **Ending:** *End for everyone* closes the room for all. A room nobody is in ends by itself after 10 minutes, and any room after 8 hours.
- **Size and network:** up to 8 people. Video goes directly between the browsers (WebRTC) and is never recorded or stored; the server only introduces the browsers to each other. That works on most networks; some strict company networks need a TURN relay server (see below).

<a id="guest-join"></a>
### Guests joining a meeting: a guest's own picture, company and logo

When a guest opens your meeting link, the join screen asks for:

1. **Your name** (required) – shown on their name bar.
2. **Company (optional)** – shown under their name, e.g. **ACME INC · GUEST**.
3. **Your picture (optional)** – tap **Upload picture …**; it shows on their tile while their camera is off.
4. **Company logo (optional)** – type the company's website (e.g. `acme.com`) and tap **Get logo**: the logo is found on the
   website and shown in a preview. If it isn't right, tap **Upload logo …** and pick the file instead. The logo shows at the
   front of their name bar.

Picture and logo are made small on the guest's device, kept only while the meeting runs, and remembered on that device for
their next meeting. **Remove** takes either one away again.

<a id="look"></a>
## How the meeting room looks: name bars, frames and studio background

The meeting room has a TV studio look (*Broadcast studio*), so meetings with customers look polished:

- **Name bar:** each picture shows the person's name like a TV news caption (a *lower third*): a colored bar, the name in capitals and a small line underneath with **Host**, **Guest**, **You**, *Camera off* or *connecting …*. A crossed-out microphone in front of the name means that person is muted.
- **Company name and logo:** add them under **Settings → My account** and your name bar shows your logo on a small white panel and your company in the small line, e.g. **ACME INC · HOST** – step by step in [Company name and company logo](profile.md#company). Guests can type their company on the join screen.
- **Frames:** every picture sits in a thin frame that shines blue at two corners. Whoever is talking gets a soft blue glow around their picture.
- **Camera off:** the person's [profile picture](profile.md) (or their first letter) shows in a glowing ring, with their name bar underneath.
- **Background:** behind the pictures is a deep blue studio with soft light that drifts slowly. If your device is set to *reduce motion* (an accessibility setting), the background stays still.
- **Controls:** the buttons sit together in one floating bar at the bottom.
- **Recordings** use the same look: frames, name bars and the studio background (it stays still in the video). See [Record a meeting](#recording).

There is nothing to switch on: every meeting, on computers and phones, and the guest link look like this.

<a id="in-the-meeting"></a>
## In the meeting: raise hand, reactions, chat, send and share files

The buttons along the bottom of the meeting (on a phone they wrap into two rows):

| Button | What it does |
| --- | --- |
| Microphone | Mute or unmute yourself. The small **^** (arrow) next to it opens a quick list: pick your **microphone** and **speaker** (headset, AirPods, external mic) or open **Audio settings …**. |
| Camera | Turn your camera off or on. The small **^** next to it opens a quick list: pick your **camera**, **Background …**, the **video quality**, or **Camera settings …**. |
| Screen (computers only) | Share your screen, a window or a browser tab. **Your camera stays on while you share:** your video sits in a round bubble in the bottom-right corner of what you share, so everyone sees your face and your screen at the same time (video and screen share together, picture-in-picture). Turn your camera off and only the screen shows. You can **move the bubble and change its size** – see [Your camera bubble](#camera-bubble). |
| Hand | **Raise hand** – a yellow hand shows on your picture and you move to the top of the people list, so the host sees you want to speak. Tap it again to lower it. |
| Smiley | **Reactions** – 👍 👏 😂 ❤️ 🎉 😮 🙌 🤔 float up over your picture for everyone for a few seconds. |
| Speech bubble | **Chat** – messages to everyone in the meeting. A red number shows unread messages. A web address you type (`https://…`, `www.example.com` or just `example.com`) becomes a clickable link. |
| People | **People** – everyone in the room, who is muted, whose camera is off, raised hands, host and guests. |
| ⋯ (More) | Background (blur or a picture behind you), camera, microphone and speaker choice, full screen, share a file, invite guests, record the meeting (hosts), end for everyone. |
| Leave | Leave the meeting (it keeps running for the others). |

**Send or share a file or document during the meeting (video call), step by step:**

1. Tap the speech bubble (**Chat**) in the bottom bar.
2. Tap the paper clip next to the message box (or drag files onto the chat on a computer; or **⋯ (More) → Share a file …**).
3. Pick the file – pictures, PDF, Word, Excel, PowerPoint, text/CSV or ZIP up to 8 MB each, or a **video (MP4, MOV, WebM) or sound file (MP3, M4A, WAV, OGG) up to 100 MB**.

Everyone in the meeting – guests included – sees it in the chat right away and can open or download it; a video or sound file plays right in the meeting chat. (To show a video to everyone at the same moment, play it on your computer and use **Share screen** instead.) The file is also saved in the conversation the meeting belongs to, so after the meeting your team finds it under **Files** at the top of the chat ([Files shared in the chat](#files)). Chat messages in the meeting are not saved; shared files are.

**Show one person large (pin, spotlight):** double-click their picture or tap the pin in its corner. The others move to a row of small pictures below. Tap the pin again, or **⋯ → Show everyone the same size**, to go back. While someone shares their screen, the screen is shown large automatically.

**Speaking:** a soft blue glow lights up around whoever is talking.

**Choose a camera, microphone or speaker (headset, external webcam), step by step:** tap the small **^** (arrow) right next to the **microphone** button (microphone and speaker) or next to the **camera** button (camera, background, video quality) and pick the device from the list – the one in use has a tick. Or use **⋯ (More) → Camera, microphone, video quality …**. It switches right away, without leaving the meeting. (Choosing the speaker works in Chrome and Edge.)

**Full screen:** **⋯ (More) → Full screen**; press Esc or **⋯ → Exit full screen** to go back.

<a id="reconnect"></a>
**Dropped out of the meeting, "connection lost", kicked out:** if the line to the server breaks (a phone that went to sleep,
a switch between Wi-Fi and mobile data, a short outage), the meeting comes back by itself: **Reconnecting …** shows at the
top, camera, microphone and background stay as they were, and after a few seconds you are back in. The meeting stays
connected even when nobody says or does anything for a long time. Only if it cannot get back in for about a minute does it
show **The connection was lost** with **Join again**. You can be in the same meeting on two devices at once (say a computer
and a phone) – each shows up as its own picture; mute one of them to avoid echo.

<a id="camera-bubble"></a>
### Your camera bubble while sharing your screen: move it, make it bigger or smaller

While you share your screen with your camera on, your video sits in a round bubble on what you share (picture-in-picture). If
it covers something, move it:

1. Look at **your own picture** in the meeting (the big one showing your shared screen).
2. **Move:** point at the bubble and drag it anywhere – a dashed outline shows while you hold it.
3. **Bigger or smaller:** drag the white dot on the bubble's edge, or scroll the mouse wheel over the bubble.
4. **Back to the corner:** double-click the bubble.

With the keyboard: click the bubble (or Tab to it), then the arrow keys move it and **+** / **−** change its size. What you see
on your picture is exactly what the others (and a recording) see. The place and size are remembered on this device for the
next time you share.

**Where are the others' cameras while someone shares?** The shared screen is shown large, and everyone else's camera picture
sits in a row of small pictures underneath it. Double-click one of them (or tap the pin in its corner) to show that person
large instead; tap the pin again to go back to the screen.

<a id="video-quality"></a>
### Change the video quality in a meeting: sharper (HD, Full HD) or smoother video

**⋯ (More) → Camera, microphone, video quality …** → **Video quality**. Choose *Data saver (360p)*, *Standard (480p)*,
*Automatic* (recommended – the browser adapts to your internet), *HD (720p)* or *Full HD (1080p)*. Higher looks sharper but
needs faster internet and more battery; if your picture stutters or freezes, pick one step lower. The choice is remembered on
this device for all meetings. A shared screen always gets enough room to keep text readable.

<a id="chat-width"></a>
### Make the meeting chat wider or narrower

Drag the left edge of the chat (or People) panel to the left or right; double-click the edge to go back to the normal width.
With the keyboard: Tab to the edge and use the left and right arrow keys. The width is remembered on this device.

<a id="backgrounds"></a>
## Background: blur or replace your background (virtual background) in a video call

Hide a messy room or show your company's picture behind you. The app finds you in the camera picture and blurs or swaps
everything behind you. That happens **on your own device**: the others only ever receive the finished picture, never your
real room, and nothing extra is uploaded.

**Blur your background or pick a background picture, step by step:**

1. Before joining: on the join screen, tap **Background: None** (under *With camera*). In a running meeting: **⋯ (More)** in
   the bottom bar → **Background …**. On a phone the ⋯ is in the bottom bar too.
2. You see your own camera with the background applied. Choose:
   - **No background** – your normal camera picture.
   - **Light blur** or **Strong blur** – your room is blurred, you stay sharp.
   - A **photo**: realistic rooms and views built in – *Home office*, *Living room*, *Library*, *Open office*,
     *Boardroom*, *Café*, *City at dusk* and *Beach veranda*.
   - A background **with motion** (its own group, every tile labelled **Moving**): *Fireplace* (a crackling fire),
     *Rainy window*, *Ocean waves* and *City lights*. They move gently behind you and loop without a jump.
   - A **simple** one (*Soft light*, *Ocean*, *Evening lights*, *Bookshelf*, *Slate*), **your own** pictures, or your
     **team's pictures**.
3. Close the window. The choice is remembered on this device and used again in your next meeting – it is switched on
   *before* anyone sees you. If it cannot be switched on, your camera starts off and a note says so.

**Upload your own background picture (a logo wall, your office), step by step:**

1. Open **Background …** as above and tap **Upload your own picture or video**. Pick a photo or image (JPG, PNG or WebP;
   large photos are shrunk automatically) – or a [moving background](#moving-backgrounds) (a short MP4 video or an animated GIF).
2. Team members: with **Save for the whole team** ticked (the default), the picture goes into **Team pictures** and everyone
   in your sub-account can use it in their meetings – handy for a branded background. Untick it to keep the picture only
   on this device. Guests' pictures always stay on their device.
3. To remove a picture, hover over it (on a phone it is always visible) and tap the bin. A team picture can be deleted by
   whoever uploaded it, or an admin. Up to 60 team pictures, and 6 of your own per device.

**Good to know**

- It works best with light in front of you and a calm background; hair and fast movement can look a little soft at the
  edges.
- It needs a current Chrome, Edge, Firefox or Safari, also on phones. The first time it loads a small helper (a few MB),
  which takes a moment on a slow connection. On an older computer the video may get a little choppier with a background on;
  then choose *No background*.
- Switching to another camera under **⋯ → Camera, microphone, video quality** keeps your background.

<a id="moving-backgrounds"></a>
### Moving background: a video (MP4) or animated GIF behind you

A background can move: a short video loop – an office with trees swaying outside the window, a city view, a slow brand
animation – or an animated GIF plays on a repeat behind you, just like a still picture.

**Ready-made moving backgrounds:** open **Background …** and look under **With motion** – *Fireplace*, *Rainy window*, *Ocean waves* and *City lights*. Every moving background shows a **Moving** label on its tile (your own and team
videos too), so you always know before you pick it.

**Add a moving background (video background), step by step:**

1. In a meeting: **⋯ (More)** → **Background …** (or **Background: None** on the join screen).
2. Tap **Upload your own picture or video** and pick a short video (**MP4**, also WebM or MOV) or an **animated GIF**, up to
   **15 MB**. 5–10 seconds that loop smoothly work best; it plays without sound.
3. Team members: leave **Save for the whole team** ticked – the video goes into **Team pictures** (labelled **Moving**) and everyone in your sub-account can pick it, also in later meetings. Without the tick (and for guests) it is
   used **for this meeting only**, because a video is too big to keep on the device.
4. It is switched on right away; pick it again any time from **Team pictures**. Delete it with the bin like a picture.

Good to know: a video background needs a little more computer power than a still picture – if your video gets choppy, pick
a still picture. Animated GIFs move in Chrome, Edge and Firefox; Safari shows their first frame.

<a id="host-controls"></a>
## Run the meeting as host: mute people, waiting room, lock, remove

Whoever started the meeting is its **host** (marked *Host*); the channel's owner and admins are hosts too. Hosts control the other people in the room.

**Mute someone or ask them to unmute, step by step:**

1. Tap **People** in the bottom bar (or the people count at the top right).
2. Tap **⋯** next to the person.
3. Choose **Mute**, **Ask to unmute**, **Turn camera off**, **Lower hand** or **Remove from meeting**.

- **Mute everyone:** the button at the top of the People list mutes all others at once (handy for a presentation).
- **Unmuting someone:** for privacy no app can switch another person's microphone on. **Ask to unmute** shows them a message with a **Turn microphone on** button – they decide. The same goes for cameras: the host can switch a camera off, never on.
- **Remove from meeting:** the person leaves the room right away and cannot join this meeting again (team members by their login, guests by their name). To be sure nobody else comes in, also lock the meeting or switch the guest link off.
- **Waiting room for guests** (switch in the People list): guests who open the link wait until a host lets them in. You hear a short sound and see *"Anna wants to join"* above the videos with **Let in** and **Decline**; the People list shows everyone waiting. Switching the waiting room off lets everyone waiting in. Team members never wait.
- **Lock meeting** (switch in the People list): nobody new can join – not even with the link – until you unlock it. Hosts can still come in.

People who were muted, had their camera switched off or their hand lowered see a short note saying who did it.

<a id="recording"></a>
## Record a meeting: video recording, transcript and AI meeting notes (summary, action items)

A host can **record** a video call. Afterwards the team gets the **video**, a **transcript** (what was said, with time marks) and **AI meeting notes**: a short **summary**, the **decisions** and the **action items** (who does what). They are posted in the conversation the meeting belongs to, so everyone who can read the chat finds them – also with the Team chat search.

**Start recording, step by step:**

1. Join the meeting (you need to be its host: whoever started it, the channel's owner or an admin).
2. Tap **⋯ (More)** in the bottom bar → **Record**.
3. Pick the **Meeting type** (sales call, job interview, internal team meeting … – see [Meeting types](#meeting-types)) and tap **Record**. The type you picked last is already selected. A red **REC** sign with the running time appears at the top for everyone, and everyone sees *"… is now recording the meeting"*.
4. To stop: **⋯ (More)** → **Stop recording**. Leaving the meeting or **End for everyone** stops it too.

**Afterwards:** a message *"Recording: …"* appears in the chat right away; after a few minutes it turns into the **meeting notes** (summary, decisions, action items). Whoever recorded is taken straight to the recording page when the meeting ends ([After the meeting](#after-the-meeting)); everyone else can tap **Recording & transcript** under the message – or open it later from the [Recordings tab](#recordings-tab). The recording page:

- **Watch** the video in the browser, or **Download video**.
- Read the **transcript**; tap a time mark (e.g. *12:30*) to jump there in the video.
- **Download transcript** (a text file with the notes and the transcript) or **Copy notes** to paste them into an email or a task.
- **Change the meeting type and rewrite the summary** (see below).
- **Delete** removes the video, transcript and notes for good (whoever recorded it, the channel's owner or an admin).

**Good to know:**

- **Everyone is told.** Everyone in the room sees the red REC sign. People who join later see *"This meeting is being recorded"* on the join screen – guests too – before they join.
- **What is recorded:** everyone's camera picture (or a name and profile picture when the camera is off), a shared screen large with the people beside it, and everyone's sound. The recording is made in the host's browser – keep that tab open while recording (the browser asks before you close it).
- **Transcript and summary need AI:** the transcript uses an AI connection that has **Transcription** ticked (**Settings → AI providers (BYOK)**, or **Agency → AI providers** for every sub-account). Google Gemini is a good, low-cost choice: a Gemini connection has Transcription ticked by default, so if you already use Gemini there is nothing to set up. To check, open the connection and look for the **Transcription** tick. The summary uses the AI assistant. Without such a connection the video is still saved and the page says what is missing; after adding one, tap **Try again** on the recording page.
- **Limits:** a recording stops by itself after 3 hours. It cannot start when the server's storage is nearly full. Videos are kept 90 days (the server owner can change that); the transcript and notes stay.
- Recording works in Chrome, Edge, Firefox and Safari on a computer. On a phone you can join recorded meetings and read the notes; starting a recording works best from a computer.
- Ask before you record: in many places everyone in a call has to agree to being recorded.

<a id="after-the-meeting"></a>
## After the meeting ends: the recording opens for you, a thank-you for everyone else

What happens after a meeting ends (or after you leave it) depends on whether you recorded it:

- **You recorded the meeting:** when the meeting ends (or you leave it), you land on the **recording page** right away. It shows *"The recording is still running or being saved …"* and then *processing*: the transcript and the AI summary are written there while you wait – a few minutes for a long meeting. You do not have to go back to the chat. **Back** takes you to the conversation.
- **Everyone else** (team members and guests) sees **"Thanks for joining!"** with the meeting's title. If the meeting was recorded, it says so and offers **Open recording** – the video, transcript and summary are ready there (and in the chat) a few minutes later. Guests can simply close the window.
- **You left early, the meeting goes on:** the same thank-you screen, with **Rejoin** to go back in.

<a id="recordings-tab"></a>
<a id="meetings-tab"></a>
## Recordings tab: watch past recorded meetings again, read the transcript and the summary

All your **recorded meetings** are in one list – like a library of your recorded calls. Open one to **watch the recording again**, **read the transcript** and **read the summary**. Only meetings that were recorded are listed (one card per recording); ordinary chats and calls that were not recorded stay in Chats.

**Where:** **Team chat** → **Recordings** at the very top of the list on the left (above Chats and Channels). On a phone: bottom bar → **More** → **Team chat** → **Recordings**. Direct link: `/app/team-chat/recordings`. (It used to be called *Meetings*; the old link still works.)

**Step by step:**

1. Open **Team chat** and tap **Recordings** (top left).
2. You see your recordings, newest first: title, date and time, length, the conversation it belongs to and who recorded it, the meeting **type** (e.g. *Sales call*) and the first lines of the summary. A recording that is still being processed says so.
3. Tap one to open its recording page: video, summary (with the type's own sections), decisions, action items and the transcript with time marks. **Back to recordings** takes you back to the list.

**Find a recording:**

- **Search** finds words in titles **and inside transcripts and summaries** – e.g. type *pricing* to find every call where pricing came up.
- **All types** filters by meeting type, e.g. only **Sales call** or **Job interview**.

No recordings yet? Record a meeting: in the meeting **⋯ (More) → Record** ([Record a meeting](#recording)).

You see the recordings of every conversation you can read: public and private channels you are in, and your direct messages. A meeting in a private channel or a direct message stays private to its members.

<a id="ask-the-assistant"></a>
## Ask the AI assistant about your meetings (search all recordings)

The **AI assistant** can answer questions about what was said in your recorded meetings – across all of them, even hundreds. It searches the transcripts and summaries, reads the meetings that matter and answers with links to the recordings it used, so you can check.

**How:**

1. Open the assistant (the glowing ball at the bottom right, or **Assistant** in the menu; on a phone: bottom bar → **More** → **Assistant**).
2. Ask your question in plain words, for example:
   - *"What did Acme say about pricing in our calls?"*
   - *"List the objections from every sales call since October."*
   - *"What did I promise Dana in our last three meetings?"*
   - *"Which action items came out of this month's team meetings?"*
   - *"Summarize the job interview with the marketing candidate."*
3. The answer names each meeting (title and date) with a link – tap it to open the recording, watch the moment and read the full transcript.

**Good to know:**

- **Only meetings you may see:** the assistant searches the recordings of the conversations you can read – public channels, private channels you are in and your own direct messages – exactly like the [Recordings tab](#recordings-tab). Nobody finds a private meeting through the assistant.
- **Tips for better answers:** mention a name, a company, a topic or a time ("since October", "last week"), or the meeting type ("sales calls", "interviews"). The assistant finds words that were actually said, so naming the customer or topic helps more than a vague question.
- Only finished recordings with a transcript count; a meeting that was not recorded has nothing to search.
- It uses your AI connection like any assistant question; questions across many meetings take a bit longer and use more AI tokens.

<a id="meeting-types"></a>
## Meeting types: the right summary for a sales call, job interview or team meeting

The AI summary can be written for the **kind of meeting** it was. Besides the summary, decisions and action items, each type adds its own sections:

| Type | The summary also lists |
| --- | --- |
| General | – (summary, decisions and action items only) |
| Internal team meeting | Updates · Blockers and risks |
| One-on-one | Wins · Challenges · Feedback given · Goals and development |
| Stand-up | Done since last time · Planned next · Blockers |
| Sales call | Needs and pain points · Objections and concerns · Budget and timeline · Decision makers · Next steps · Deal outlook |
| Client check-in | Client feedback · Requests and changes · Risks to the relationship · Next steps |
| Job interview | Background and experience · Strengths · Concerns · Questions the candidate asked · Recommendation |
| Project kickoff | Goals · Scope · Roles and owners · Timeline and milestones · Risks and open questions |
| Brainstorm | Ideas · Favorites · Open questions |
| Training or workshop | Key lessons · Examples and tips · Questions asked · Materials and follow-up |
| Support call | The problem · Steps tried · Resolution · Follow-up |
| Board or investor update | Highlights · Key numbers · Challenges · Asks · Board feedback |

**Choose the type when you start recording:** **⋯ (More)** → **Record** → **Meeting type** → **Record**. The next recording starts with the same type selected.

**Change it afterwards (rewrite the summary):**

1. Open the recording (Team chat → **Recordings** → the recording, or **Recording & transcript** under the notes in the chat).
2. Under **Meeting type**, pick another type – the line next to it says what that summary looks at.
3. Tap **Rewrite summary**. The transcript stays as it is; only the summary is written again (it takes a few seconds to a minute). The notes message in the chat is updated too.

Rewriting can be done by whoever recorded the meeting, the channel's owner or an admin, and needs the AI assistant (**Settings → AI providers**). If a recording has a transcript but no summary yet, the same place offers **Write summary**. Sections the conversation said nothing about are left out, and nothing is made up: everything comes from the transcript. A very short meeting gets a short summary.

<a id="summary-failed"></a>
**"The summary could not be written: …"** – the transcript is saved, only the AI summary failed. The message names the reason the AI service gave (for example a timeout, a used-up quota or a wrong key). Tap **Write summary** to try again; the app already tries twice by itself. If it keeps failing, check the AI assistant's connection in **Settings → AI providers** – the AI usage log there shows each attempt. *"The AI assistant is not set up"* means there is no AI connection for summaries at all.

## Schedule a meeting

Plan a video meeting or video call for later – tomorrow, next week, any day and time – with your team or with a customer who has no login, and everyone gets the time, the agenda, a reminder and the link (a designed meeting invite email with a picture, a big **Join the meeting** button and a calendar file).

1. Open the conversation in **Team chat** (on a phone: **More** → **Team chat** → the channel or person).
2. Tap **Meeting** → **Schedule for later**.
3. Fill in the title, day, time and length. To invite customers or partners, type their email addresses (separated by commas).
4. **Agenda (optional):** type the meeting agenda, one point per line (for example *Welcome and goals*, *Project status*, *Next steps*). It appears as a numbered list in the invitation email, on the card in the chat and in the calendar entry.
5. **Preview email:** tap it to see exactly the invitation your guests will get – who it goes to, the subject line and the email itself (your company logo or name, the header picture, the time, the agenda and the join button). **Back to editing** takes you back to change anything.
6. Tap **Schedule and invite** (just **Schedule** when nobody is invited by email).

**What happens then:**

- A card with the date, time and agenda appears in the conversation, with **Calendar** (adds it to Google, Outlook or Apple calendar), **Join** and, for you, **Cancel meeting**.
- Invited guests get the designed invitation email with the join link (it opens in their browser, no account or app needed), the agenda and a calendar file. The email shows your company logo (from **Settings → My account**) or, without one, your company name.
- Everyone in the conversation gets a reminder in the bell and on their phone 10 minutes before.
- You can join early: the meeting opens when the first person comes in. Tapping **Meeting → Start now** within 10 minutes of the planned time joins the planned meeting instead of starting another one.
- **Cancel meeting** on the card calls it off; invited guests get a cancellation email. A planned meeting nobody joins ends by itself half an hour after its planned end and shows *Did not take place*.

Times are entered in your device's time zone; the emails show them in the sub-account's time zone. Up to 20 guests by email, up to one year ahead.

The invitation emails only go out once **email sending is set up** for the sub-account ([set up email sending, step by step](channels.md#email-setup)). A meeting planned in a direct message or an agency-wide channel uses the email sending of the sub-account you are working in (shown at the top of the left menu). If it is not, scheduling still works, but the app says *the invitations were not sent* – then send the guest link yourself (**⋯ → Invite guests …** in the meeting).

## Notifications

| Where | When |
| --- | --- |
| In the app | live over the stream: new messages, unread counters, typing ("Anna tippt …"), who is online |
| Web push (kind `chat`, switch under *Einstellungen → Mein Konto*) | direct messages and groups: every message; channels: when you are **@mentioned** or someone replies in a thread you took part in – or every message if you chose *Alle Nachrichten* for that channel. Never for muted channels, never for your own messages, **never while you are looking at the chat** (a tab in the foreground counts for 45 seconds after its last signal) |
| Android app (feed event type `chat`, category *Team-Chat*) | the same people and rules; tapping opens the channel |

Push messages carry a short text preview (160 characters); people who lost access in between are skipped.

## Slack copy (optional)

*Kanal-Einstellungen → "Neue Nachrichten in Slack spiegeln"* (visible when the Slack bridge of the sub-account is
set up and enabled; works with the bot token and with an incoming webhook). Every new message of that channel
is posted to the **one Slack channel the bridge uses**, as "*Name* in #channel: text" – plain text, 160 characters
of preview, no files. It is **one way**: Slack replies do not come back, and agency-wide channels cannot be mirrored.
Private channels can be mirrored by their owner – think before you do, Slack's members then read them.

## Retention

*Team-Chat → + → Chat-Einstellungen* (needs the right *Einstellungen*): keep messages **unlimited** (default), or
delete everything older than **30, 90, 180 or 365 days**, with their files; pinned messages stay; a thread is removed
together with its first message. Agency admins set the value for agency-wide channels separately. The cleanup runs
every 30 minutes in the background tick and writes no per-message audit lines (the setting itself is audited).
Deleting a channel removes its messages and files for good.

## Realtime and self-hosting

* One NeatoOS process serves the streams (an in-memory hub); a restart makes the browsers reconnect by themselves
  (`EventSource` retry 3 s) and the chat reloads what it missed. Capacity: 600 open streams, 8 per person; a full
  server answers 503 (the tab tries again when it is looked at again – no reconnect every 3 s); a heartbeat every 20 s
  keeps proxies from closing idle streams and drops dead ones.
* **Reverse proxy:** the stream must not be buffered. NeatoOS sends `X-Accel-Buffering: no` and
  `Cache-Control: no-transform`; with nginx also set `proxy_read_timeout` generously (the heartbeat is 20 s) and
  never enable response buffering for `/api/team-chat/stream`. If the
  stream is blocked, the chat still works – messages appear after you send or reload – but not live.
* Files are stored under `data/teamchat-files` (random names, served only through the authenticated route with
  `nosniff` and a locked-down content-security-policy); the backup covers the folder. The demo mode empties it on reset.
* **Meetings:** the browsers connect to each other with WebRTC; `/ws/meet` (WebSocket) only carries the connection offers and the side chat, so the reverse proxy must pass WebSocket upgrades for it. They use a public STUN server by default. For networks that block direct connections, set `PGHL_MEET_ICE_SERVERS` to a JSON list of your own STUN/TURN servers, e.g. `[{"urls":"turn:turn.example.com:3478","username":"…","credential":"…"}]` (a TURN service relays the video and has its own costs).
* **Rate limit:** 20 messages per person per 10 seconds; messages up to 8,000 characters.
* **Search** is SQLite FTS5 with a `LIKE` fallback, joined against the message table so that sub-account and
  access rules always apply.
* Privacy: messages are not sent anywhere except the optional Slack copy, push previews (through the browser push
  services, text only) and the agent if somebody types `/agent`. They are part of your own backups (database and `data/teamchat-files`);
  direct messages and private channels are not visible to agency admins in the app.

## MCP, API and mobile

* MCP: `ghl_chat_post` and `ghl_chat_history` – **public channels of one sub-account only**; keys and MCP
  connections never see private channels or direct messages. Posts show up as a bot ("KI-App").
* MCP for recorded meetings: `ghl_meeting_search` (`q` words – any word counts, best matches first –, `kind`, `from`, `to`,
  `limit`, `offset`; returns the notes and the transcript passages with time marks) and `ghl_meeting_get` (`id`,
  `transcript_offset`: the whole transcript in parts of 30 000 characters). REST: `GET /api/team-chat/recording-search`.
  In the app the assistant acts as the person asking ([Ask the assistant](#ask-the-assistant)); a key sees public channels only.
* Mobile (device token): `/api/mobile/chat/…` for the channel list, messages, posting and reading.
* Full list: [api.md → Wiki & Team-Chat](api.md#wiki--team-chat).
