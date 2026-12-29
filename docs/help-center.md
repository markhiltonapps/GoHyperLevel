# Help Center – search every guide inside the app

**English** · [Español](help-center.es.md)

The **Help Center** is the app's knowledge base: every guide for every part of NeatoOS, grouped by topic and searchable, right inside the app. Use it whenever you wonder "how do I …?" or "where do I find …?" – for example *schedule a meeting*, *set up email sending*, *import contacts* or *write an invoice*.

## Open the Help Center

- **Left menu:** **Help Center** (near the bottom, above Academy).
- **From any page:** the **?** at the top right → **Help Center**.
- **On a phone:** bottom bar → **More** → **Help Center**.

## Search for an answer

1. Type a question or a few words into the big search box – *video call*, *add an agenda to a meeting*, *connect Instagram*.
2. The results show the best matching sections of all guides, with the topic, the guide and the words around the match.
3. Tap a result: the guide opens right at that section. **← Help Center** at the top takes you back.

Popular searches sit under the box – tap one to try it. The address keeps your search (`/app/help?q=…`), so you can send a colleague a link to the answers.

## Browse by topic

Without a search, the Help Center shows the topics – **Getting started**, **AI assistant & agents**, **Team chat & meetings**, **Messages & channels**, **Contacts, sales & appointments**, **Marketing & websites**, **Invoices & payments** and **Customer service & courses**. Each card lists its guides; **Show all** opens the rest. Agency admins also see **Agency & setup** (selling sub-accounts, sign-in, integrations, look and backups).

## Other ways to get help

- **Ask the AI assistant:** the glowing dot at the bottom right (or **Ask the assistant** in the Help Center). It answers from the same guides and sees which page you are on.
- **Guided tours:** the **?** on any page → a tour for that page, or **Academy** for all tours. The app highlights each button and tells you what to do.
- **Handbook:** Academy → **Handbook** – everything in one document to read or print.
- **"Start here" line on each page:** a short tip under the page title says what to do first ([details](navigation.md#start-here)). Hid some with **×**? **Show page tips again** at the top right of the Help Center brings them all back.

## For agencies: your customers get it too

Every sub-account login (a customer you sold a sub-account to) has the same Help Center, in their own language (English, Spanish or German), without the agency topics. Only guides for using the app are shown to them; setup guides for running the agency stay with you.

The Help Center is built from the guides in `docs/` – every new feature updates its guide, so the Help Center and the assistant always know about it.

API (for developers): `GET /api/help/center?lang=en` lists the topics and guides, `GET /api/help/search?q=…&lang=en` returns the best sections. Server: `server/services/help-center.ts` and `server/modules/academy.ts`; page: `web/src/pages/HelpCenter.tsx`.
