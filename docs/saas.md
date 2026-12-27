**English** · [Deutsch](saas.de.md)

# SaaS mode: selling sub-accounts to your own customers

Like GoHighLevel's SaaS Configurator: you create **plans** (price, trial, areas, limits), customers book them themselves through a **sign-up page** in your white label and pay by **Stripe subscription** into your own Stripe account. After payment, a sub-account is created automatically from a snapshot, the customer gets their login and lands directly in their account. All under **Agency → Clients, plans & templates → SaaS**.

- **Overview:** MRR/ARR, active subscriptions, trials, open payments (of which paused), churn of the last 30 days, subscriptions and MRR per plan, upcoming renewals, latest events.
- **Plans:** name, description, monthly and yearly price, trial, snapshot, visible on the sign-up page (or hidden, only via the link `/signup?plan=<id>`), areas, usage limits, prices and prepaid balance ([see below](#building-a-plan-step-by-step-setup-profit-goal-and-prices)). `/signup` never shows or sells the plans of the hosted cloud (`cloud-solo`, `cloud-team`, `cloud-agency`, `cloud-agency-client` – [cloud.md](cloud.md)), not even by link: `/signup?plan=cloud-…` leads to `/cloud` in cloud mode, and a `POST` with it answers “Please choose a plan.”.
- **Customer subscriptions:** all sub-accounts with a plan, status, renewal and usage in the month; assign or change a plan (with or without Stripe), create a payment link, cancel. Below that, the sign-ups from the sign-up page (with “Resend invitation”).
- **Settings:** agency Stripe, sign-up page, grace period, your cost per unit (texts, emails, AI, call minutes, phone numbers).

**Where to find it:** left menu → **Agency** → the **Clients, plans & templates** button in the row of groups → tab **SaaS** (direct address `/app/agency/saas`). Its tabs: Overview, Plans, Customer subscriptions, Settings. On the phone: bottom bar → More → Agency → Clients, plans & templates → SaaS.

In the sub-account, under **Settings → Subscription & billing**, the customer sees their plan, status, next renewal, usage and limits, and gets to the **Stripe customer portal** with one click (payment method, billing address, invoices, cancellation). Areas outside their plan are hidden in the menu.

## Setting up Stripe (10 minutes)

This is **your agency Stripe account** – separate from the Stripe that a sub-account connects under *Settings → Stripe* for its own invoices and buy links.

1. **Secret key:** Stripe dashboard → *Developers* → *API keys* → secret key (`sk_live_…`, `sk_test_…` to try things out). Enter it in the app under **Agency → Clients, plans & templates → SaaS → Settings** – the app checks it right away.
2. **Webhook:** Stripe dashboard → *Developers* → *Webhooks* → “Add endpoint”
   - URL: `https://<your-domain>/hooks/stripe-agency` (shown in the settings, ready to copy)
   - Events: `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed` (optionally `checkout.session.async_payment_succeeded`, `customer.subscription.paused`, `customer.subscription.resumed`)
   - Enter the **signing secret** (`whsec_…`) in the settings.
3. **Customer portal:** Stripe dashboard → *Settings* → *Billing* → *Customer portal*, save once (this is where you decide whether customers may cancel, switch plans or download invoices). Without this step, Stripe rejects portal links.
4. **Dunning:** Stripe dashboard → *Settings* → *Billing* → *Subscriptions and emails*: turn on automatic payment retries (Smart Retries) and e-mails for failed payments. The app reacts to the result (see below).
5. **Create plans:** Agency → Clients, plans & templates → SaaS → Plans. When you save, the app creates in Stripe one **product** per plan and one **price** per interval (`metadata.saas_plan_id`). If an amount changes, a new price is created and the old one is archived – running subscriptions keep their price until you change the plan for them. With ↻ you sync a plan again.
6. **Turn on the sign-up page:** Settings → “Sign-up page active”, heading/text, optionally a terms link (the customer then has to tick it), default snapshot and which sub-account the invitation e-mails go through (its SMTP from *Settings → E-mail & SMS*).

The key and the signing secret are stored encrypted and never sent to the browser (only `sk_test_…abcd` as a hint).

**Testing:** In test mode, pay with the card `4242 4242 4242 4242`. Locally, the [Stripe CLI](https://docs.stripe.com/stripe-cli) forwards the webhooks: `stripe listen --forward-to localhost:4700/hooks/stripe-agency`.

## Sign-up: what happens

1. The customer opens `https://<your-domain>/signup` – in the look of your white label (name, logo, color, support address), on your app domain too. They choose a plan and monthly/yearly, and enter company, name, e-mail address (their login) and optionally a phone number.
2. “Create account” opens **Stripe Checkout** (subscription, with trial, coupon codes allowed). Free plans (price 0) skip Stripe.
3. Stripe reports the payment (`checkout.session.completed`) – or the customer comes back and the app asks Stripe itself. Then the following is created:
   - a **new sub-account** with the plan's snapshot (otherwise the default snapshot; workflows as drafts unless “activate right away” is on),
   - a **customer login** (a user with access to exactly this sub-account),
   - an **invitation e-mail** with a link to set the password (valid for 7 days, usable once),
   - the subscription entry (status `trialing`/`active`, Stripe customer, subscription, end of term).
4. In the same browser, it goes straight on to “Set password” and then, signed in, to `/app` – the customer lands in their account. Each event is processed only once; duplicate webhooks create nothing twice.

Protection: required fields are checked, already used e-mail addresses are rejected (“please sign in”), an invisible spam field, at most 10 attempts per hour and IP (free plans: 3 new accounts).

## Putting existing sub-accounts on a plan

Agency → Clients, plans & templates → SaaS → Customer subscriptions → **Plan**:

- **Assign without Stripe:** plan, interval and status (active, trial, payment open, paused, ended) by hand – e.g. for customers who pay by invoice. Limits and areas apply immediately.
- **Stripe payment link:** creates a Checkout link for the chosen plan that you send to the customer. After payment, the sub-account runs through Stripe.
- **Changing the plan on a running Stripe subscription:** switches the subscription at Stripe to the new price (prorated). The status then comes from Stripe.
- **Cancel:** at the end of the term (reversible) or immediately. **Remove plan** lifts all rules (for Stripe subscriptions only after they have ended).

Also via MCP: `ghl_set_location_plan` (`location_id`, `plan` as ID or name, optionally `interval`, `status`; without `plan` = remove) and `ghl_saas_overview`.

## How the restrictions work

Everything hangs on **one guard** (`server/modules/saas-gate.ts`) that runs on every request after sign-in – the feature modules themselves know nothing about it:

- **Areas:** Every API route belongs to an area (`server/core/permissions.ts`, the same mapping as for the permissions of client logins). If the area is not in the plan, the API answers **403** (“‘Courses & member area’ is not included in your plan ‘Starter’ …”), and the menu hides it. Simple lookup lists (e.g. a form or calendar list for other screens) stay readable. *Settings* is always on, so that “Subscription & billing” stays reachable.
- **Limits on creation:** contacts (`POST /api/contacts`, CSV import), funnels & websites (new and copied), courses and users (client logins with access to the sub-account; admins do not count). At the limit: **403** “Limit reached: Your plan ‘Starter’ includes 1,000 contacts. For more, please switch to a larger plan (Settings → Subscription & billing).” Saving an existing contact (same e-mail/phone) always works. Contacts from public forms, bookings or purchases are never discarded.
- **Usage per month:** e-mails, SMS and AI calls are counted per calendar month (UTC) – right before sending or the Claude call, including from workflows and campaigns (hook `app.services.usageGate`). Plan setting per kind: **block** (beyond that, the message is saved as “failed” with a note, or the AI call is rejected) or **bill on** (older plans), or **from balance** (paid per unit from the prepaid balance – see below). AI call minutes and other call minutes are counted from the call log.
- **Agency exempt:** agency admins and agency keys see all areas and can change data even in paused accounts (to help; sending and AI stay off there). Limits apply to everyone. Client logins and sub-account API keys are subject to all rules.

## Building a plan: step-by-step setup, profit goal and prices

**Where:** Agency → Clients, plans & templates → SaaS → Plans. On the phone: bottom bar → More → Agency → Clients, plans & templates → SaaS → Plans.

**Step by step (your first plan in three minutes).** With no plans yet, click **Create your first plan step by step**; later, **Guided setup** next to “+ New plan”.

1. **Who for?** Freelancers & coaches, local businesses, teams & companies, or something else – and the plan name your customers will see.
2. **What's in it?** Pick a recipe: **Essentials** (contacts, inbox, websites, appointments, reviews), **Growth** (plus campaigns, automations, invoices, social media, help desk) or **AI-powered** (plus an AI phone agent and more AI). Each card shows what a typical month costs you (your customer uses half of every allowance; costs come from Settings).
3. **What does it cost?** The price is already suggested for your 80 % profit goal – change it with − / + or type your own. Choose a yearly price (2 months free) and a free trial. The profit bar shows your profit in a typical month against your 65 % minimum and your 80 % goal.
4. **Done.** The plan is saved but nobody has it yet. Click **Fine-tune in the editor** or **Done**.

**Usage & pricing (the plan editor).** Open a plan (**Edit**) – it opens on the **Usage & pricing** tab. *Basics* holds name, prices, trial and areas; *Other limits* holds the snapshot, funnels, courses and agents.

- **Your profit goal:** “Keep 65 / 70 / 75 / 80 % of what customers pay” and “Warn me when anything drops below 50 / 60 / 65 % profit”. Every price per unit is worked out from the goal: price = your cost ÷ (1 − goal). Example: an AI call minute costs you $0.09; at 80 % the customer pays $0.45 and you keep $0.36.
- **Every tool** (AI call minutes, AI assistant & writing, texts, emails, call minutes, phone numbers, contacts, users) is **Off**, **Limited** or **Unlimited**. Limited: type the allowance per month and what happens after it – **Then from balance** (the customer pays each extra unit from their prepaid balance) or **Then pause until next month**.
- Each paid tool shows, **for each extra unit after the allowance** (“Each extra minute after the 500 included:”), **Costs you → Client pays → You keep $ (%)** – a price per minute, per request, per text or per email, not per month. Below it: “The 500 included minutes cost you at most $45.00 a month – your plan price covers that.” Every cost is your own estimate (see *Your cost per unit*). **Set my own price** lets you type any price; **Use my profit goal** goes back to the worked-out price.
- **Below your minimum:** a price under your minimum gets a yellow warning with **Raise to $X**; the box at the top lists all of them with **Raise them to my minimum**. The plan card shows “N prices below your minimum profit”.
- **Try it on a client:** three sample customers (dental office with AI front desk, solo coach, busy hair salon) show what the customer pays, what it costs you and your profit in percent.
- **Your cost per unit:** Agency → Clients, plans & templates → SaaS → Settings → *Your cost per unit* (in cents, fractions allowed, e.g. 0.83 for a text, 115 for a phone number). Each field says what one unit is and gives a rough range (AI call minute: phone line plus AI voice, roughly 3–9 cents; AI request 0.1–5 cents; text about 0.8 cents in the US; email 0.04–0.1 cents; normal call minute 0.9–1.4 cents; phone number 115 cents a month). Check your own bills and put in your real numbers. Prices come from these costs and the plan's goal.

Search words: plan builder, pricing, profit, margin, markup, price per text, sell AI minutes, guided setup, recipe.

## Prepaid balance: top-ups, monthly gift, automatic top-up

The balance is in **dollars** (your currency), not credits – the simplest thing for customers to understand. It pays for everything beyond the plan's monthly allowances.

**Turn it on for a plan:** plan editor → Usage & pricing → **Balance** → “Clients pay for use beyond the allowance from a prepaid balance”. Then set:

- **Free balance each month** – added at every monthly renewal (not while a payment is open), so a busy month doesn't slow the customer down.
- **Top-up amounts to choose from** ($10, $25, $50, $100, $250). A top-up is plain balance; your profit is in the price per unit.
- **Automatic top-up** – customers may let their card top up by itself when the balance runs low.

**What your customer sees** – sub-account → Settings → **Subscription & billing** (phone: bottom bar → More → Settings → Subscription & billing):

1. **Your balance** with “At your pace it lasts about N days” (from the last 14 days of use).
2. **Top up:** pick an amount → *Continue to payment* → pay by card on Stripe's secure page → back in the app, the balance is updated right away.
3. **Automatic top-up:** tick “Top up automatically: $50 when my balance drops below $10”. The card from the first top-up is saved for it; at most one automatic top-up per hour. A failed try is shown with the reason.
4. **Included this month:** one tile per tool with “120 of 500”, a bar, and a plain note – “Plenty for this month”, “At this pace used up around Dec 18. After that $0.0415 each from your balance”, “Used up. New ones arrive on …”, or “Available as an upgrade” for tools that are off.
5. **Phone numbers** (included or price per month), **Recent activity** (top-ups, gifts, use beyond the allowance per day) and **Invoices**.

When the balance is empty, texts, emails and AI beyond the allowance stop with a clear message (“Your prepaid balance is used up …”), and the AI phone agent stops answering new calls. Call minutes are counted every 5 minutes from the call log (every started minute); minutes already spoken can push the balance slightly below zero.

**For you (agency):** Agency → Clients, plans & templates → SaaS → Customer subscriptions shows a **Balance** column with the pace (“Lasts about 12 days”, “Balance empty”). **Plan** on a row opens the balance box with **Gift balance** (+ $10 / + $25 / + $50 – free for the customer). Top-ups are paid into your Stripe account (product “Prepaid balance”) and need the agency Stripe key and webhook from “Setting up Stripe”.

Not yet: low-balance emails, AI image/video and WhatsApp metering, and monthly card charges for extra phone numbers (the price is shown; charging comes with the phone-number pass-through).

Assistant tools: `ghl_saas_balances` and `ghl_saas_gift_balance` (agency; the assistant always asks you to confirm the amount and the sub-account before it gifts balance), `ghl_my_billing` (in the sub-account: “How much balance do I have left?”). API: `GET /api/saas/account/billing`, `POST /api/saas/account/wallet/topup`, `POST /api/saas/account/wallet/confirm`, `PUT /api/saas/account/wallet/auto`, `POST /api/saas/locations/:id/wallet/gift` (agency). Modules `server/services/saas-pricing.ts`, `server/modules/saas-wallet.ts`.

Search words: prepaid balance, credits, wallet, top up, recharge, add funds, burn rate, how long will my balance last, usage, allowance, gift credit.

<a id="pass-through"></a>
## Phone numbers, texts and email for your clients (pass-through)

Your clients can buy phone numbers, text, call and send email **through your own Twilio and Resend accounts** – without ever seeing them, and without making accounts of their own. You pay Twilio and Resend; your clients pay you.

**Where to find it:** Agency → Clients, plans & templates → SaaS → **Settings** → card *Phone numbers, texts & email for your clients*. On a phone: bottom bar → More → Agency → SaaS → Settings.

**Set it up (5 minutes):**

1. **Twilio:** copy *Account SID* and *Auth Token* from the Twilio console home page and paste them here. Tick **Clients without their own Twilio login use my account**.
2. **Resend:** create an API key at Resend and add a sending domain there (for example `mail.youragency.com`), then add the DNS records Resend shows until the domain says *verified*. Paste the key and the domain here and tick **Clients without their own email sending use my domain**.
3. Click **Save**, then **Test connection**: it checks that the Twilio account answers and that the Resend domain is verified. Nothing is bought or sent.

Paste keys only into NeatoOS – they are stored encrypted and never shown again.

**What your clients see:**

- **Phone → Numbers → Buy number:** they search for a number and see *your* price, for example “This number costs $1.99 a month, charged to your card on file”. Numbers included in their plan say “included in your plan”. Nothing is bought until they tick the confirmation box.
- **No address needed for US numbers:** the buy window shows no address list for them. Your Twilio account's addresses and documents (yours and other clients') are never shown to a client. Countries that require a verified address or documents (many in Europe) can't be bought this way yet – the window says to ask the agency.
- **Phone → Settings:** a green *Through your agency* note – no Twilio login needed. A client who enters their own Twilio login uses that instead.
- Texts go out from their own number; replies land in their **Conversations** inbox. Calls, the AI phone agent and call minutes work as with their own account.
- Email goes out as `their-name@your-domain` with their business name, and **replies go to their own address** (their sender or reply-to address in Settings → Email & SMS).

**What a number costs and how it's charged:**

- The plan decides. In the plan editor, the *Phone numbers* line sets how many numbers are **included** and the **price of each extra number per month** (for example your cost $1.15, price $1.99).
- Extra numbers are charged **when bought and then every month**: on the client's **card** (a line on their next plan invoice in your Stripe) or from their **prepaid balance**. With too little balance, buying is refused with a clear message.
- If a monthly charge fails, the number shows *Payment due* and the charge is retried every six hours. Nothing is released automatically – you decide.
- **Release** a number (Phone → Numbers → ⋯ → Release) and it stops costing money from that moment.
- Sub-accounts without a plan (your own) buy numbers on your account without a charge.
- Texts, emails and call minutes are counted and billed by the plan's allowances and prepaid balance, as before ([Prepaid balance](#prepaid-balance-top-ups-monthly-gift-automatic-top-up)).

**Privacy:** each client sees only its own numbers. The list of numbers on your Twilio account and Twilio's own prices (your cost) are never shown to clients.

API: `GET/PUT /api/agency/carrier`, `POST /api/agency/carrier/test` (agency admins), `GET /api/telephony/registry` → `offer` (price of the next number). Inbound texts: `POST /hooks/twilio/sms-in/:location` (signed by Twilio). Modules `server/services/carrier.ts`, `server/modules/carrier.ts`.

Search words: pass-through, rebilling, resell phone numbers, buy a phone number for a client, Twilio for sub-accounts, agency Twilio, Resend, white-label email, sending domain, phone number price per month, $1.99 a month, charge client for numbers.

## Late payment, pause, cancellation

| Stripe reports | In the app |
| --- | --- |
| `invoice.payment_failed` / subscription `past_due` | Status **Payment open**, banner “Payment failed – please update by …” with a button to the customer portal; the **grace period** (default 7 days) starts once and is not extended by further failed attempts |
| Grace period over (the app checks itself) / subscription `unpaid` or `paused` | **paused**: everything stays readable, changes, sending and AI are blocked; only “Subscription & billing” works |
| `invoice.paid` | **active** again (banner gone) |
| Cancellation at the end of the term (`cancel_at_period_end`) | Note “Your subscription ends on …” with “Undo cancellation” |
| `customer.subscription.deleted` | **ended**: read-only from now on; counts in churn |

A banner also appears 7 days before a trial ends. Public pages (funnels, forms, bookings) keep running in paused accounts.

## Billing overage on

For plans set to “bill on”: after the end of the month, the app calculates per sub-account `(usage − included) × your cost per unit × (1 + markup)` and adds it as an **invoice item** (`/v1/invoiceitems`) to the running Stripe subscription – it appears on the next subscription invoice (“Overage e-mails 2026-09: 1,240 over the included allowance”). You set your cost per e-mail/SMS/AI call (in cents, fractions allowed) and the default markup in the settings; each plan can have its own markup. This runs hourly in the background, each month is billed exactly once per kind (idempotency key at Stripe); `POST /api/saas/usage/report` triggers it immediately.

## System mail texts

*Agency → Branding → System mail texts*: subject and text of the e-mails the system sends to people, in your own words – **Invitation** (sign-up link), **Sign-in link by e-mail**, **SaaS: Welcome & set password** and **SaaS: another account**. Placeholders such as `{{brand.name}}`, `{{user.name}}`, `{{location.name}}`, `{{plan.name}}`, `{{days}}` and conditions (`{{#if …}}`) work; `{{link}}` has to be in the text (otherwise it is not saved, and if the link is missing at send time, the default text goes out). *Default* restores the built-in text. API (agency): `GET /api/agency/system-mails`, `PUT|DELETE /api/agency/system-mails/:key`; module `server/modules/system-mails.ts` (`app.services.systemMail(key, fallback, vars)` – the senders in `magic-link.ts` and `saas-signup.ts` call it).

## Announcements for sub-accounts

*Agency → Clients → Announcements for sub-accounts*: a short notice that appears **at the top of the app** for your customers – maintenance tonight, a new feature, an invitation to a webinar. Per announcement: title, text, kind (Info, Success, Warning) and, under *More fields*, a link (`https://…` or a path in the app), period (from/to), only certain sub-accounts (empty = all), whether it can be dismissed and whether it is active. Whoever dismisses it does not see it again (per person); at most three at a time.

API (agency): `GET|POST /api/agency/banners`, `PATCH|DELETE /api/agency/banners/:id`; in the sub-account `GET /api/agency-banners/active`, `POST /api/agency-banners/:id/dismiss`. MCP (agency connection): `ghl_agency_banners`, `ghl_agency_banner_create`. Module `server/modules/agency-banners.ts`, interface via the slots `agency.clients` and `shell.banner`.

## Managing all sub-accounts: monitor, audit, delete

Every sub-account you run or sold sits in one list: **Agency → Sub-accounts** (on a phone: bottom bar → More → Agency → Sub-accounts). Only agency admins see it; a customer's login never sees other sub-accounts.

- **Monitor:** per sub-account the list shows contacts, new leads and form entries of the last 30 days, open pipeline value, appointments, websites and funnels (with the domain status), logins, unread messages and when someone was last active. The search box above the list finds a sub-account by name.
- **Open:** *Open* switches into the sub-account. *Branding* sets its own logo, colors and login domain. *As template* saves it as a snapshot.
- **⋯ (more actions)** on each row:
  - **Export data** – a ZIP with all its data (tables as JSON and CSV, people, files), for example before a customer leaves.
  - **Activity log** – the audit log of just this sub-account: who changed what, when and how (app, API key, AI agent). The full log for all sub-accounts is under **Agency → Log**, with a filter by sub-account.
  - **Open profile** – the sub-account's project page (status, notes, stats).
  - **Delete …** – deletes the sub-account with all its data (contacts, deals, messages, websites, appointments, files, settings). You type its name to confirm; it cannot be undone, so export first. The last remaining sub-account cannot be deleted. The deletion itself stays in the audit log with the sub-account's name.
- **From inside a sub-account:** on its project page (*Projekt* in the menu) the **⋯** at the top right has the same actions: *Manage all sub-accounts*, *Export data*, *Activity log* and *Delete sub-account …*.

To pause a customer instead of deleting them, put the sub-account on a plan with status *paused* (Agency → Clients, plans & templates → SaaS → Customer subscriptions): everything stays readable, changes are blocked. API (agency): `GET /api/agency/overview`, `GET /api/locations/:id/export`, `DELETE /api/locations/:id`, `GET /api/admin/audit?location_id=…`.

## API

See [docs/api.md](api.md#saas-mode).
