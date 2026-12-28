# Texting registration (10DLC): register your business so US texts get delivered

In the United States, mobile carriers only deliver text messages (SMS) from regular local numbers (10-digit long codes, "10DLC") when the business and the purpose of its messages are registered. This is also called **A2P 10DLC registration**, **carrier registration**, **SMS registration** or **text message registration**. Without it, texts to US phones are blocked or filtered (Twilio error 30034 "unregistered number"). Numbers in other countries do not need this.

NeatoOS walks you through it per sub-account: you fill in one form, the app checks it for the mistakes that get registrations rejected most often, suggests ready-made campaign texts, and sends everything to Twilio: with the sub-account's own Twilio account, or – for a sub-account that has no Twilio login of its own and uses the agency's phone service ([pass-through](saas.md#pass-through)) – with the agency's Twilio account. **Nothing is sent and no fee is charged until you confirm it.**

- [Where to find it](#where-to-find-it)
- [Before you start](#before-you-start)
- [Fill in the form, step by step](#fill-in-the-form-step-by-step)
- [Register the brand](#register-the-brand)
- [Register the campaign](#register-the-campaign)
- [Already registered in the Twilio Console](#already-registered-in-the-twilio-console)
- [For agencies: the Twilio partner (ISV) profile](#for-agencies-the-twilio-partner-isv-profile)
- [Fees](#fees-what-the-texting-registration-costs-price)
- [When something goes wrong](#when-something-goes-wrong)
- [For developers](#for-developers)

## Where to find it

**Calls → Texting registration (10DLC)** (the last tab on the Calls page). On the phone: bottom bar → **More** → **Calls** → tab **Texting registration (10DLC)**.

You need access to the area **Settings** (agency admins always have it). Each sub-account has its own registration, because each business registers its own name, tax ID and messages.

## Before you start

1. **Twilio is connected** for the sub-account – either its own login (*Settings → Telephony*: Account SID and Auth Token) or through the agency (*Settings → Telephony* shows *Through your agency*, see [pass-through](saas.md#pass-through)) – and it has at least one **US local number** (*Calls → Numbers*). Toll-free numbers (800, 833, 844, 855, 866, 877, 888) are not 10DLC; they need Twilio's separate *toll-free verification* in the Twilio Console.
2. The business has a **US tax ID (EIN)** or a Canadian Business Number. Sole proprietors without an EIN register as a *Sole Proprietor* brand in the Twilio Console instead.
3. The business has a **working website** with a **privacy policy** and **terms** on the same domain. The privacy policy must say that mobile numbers are not shared or sold.
4. Customers **agree to receive texts** somewhere, for example a checkbox on a form ("I agree to receive text messages from …"). The registration describes exactly how.

## Fill in the form, step by step

The form has four parts. **Save and check** stores it and shows what is missing: a **red ✕** under a field means Twilio would refuse it, a **yellow !** is a common reason the carriers reject a registration. The summary in part 4 counts both.

1. **Business** – the legal name exactly as on the IRS letter for the EIN (CP 575 or 147C), the legal form, the EIN (12-3456789), the industry, the type of company (private, publicly traded, non-profit, government) and the website. For a publicly traded company also the stock exchange, ticker and an email for confirming the brand. Then the business address (street, city, two-letter state code, ZIP code).
2. **Contact person** – someone at the business who signs off (owner, management): name, email (best on the business's domain), phone in international format (+15125550199), title and position.
   - **Low volume** (ticked by default): for businesses that send fewer than 6,000 texts a day. It is cheaper and reviewed faster, and right for most small businesses.
3. **Campaign** – what the texts are for and how customers agree. Write it in English, because the reviewers are in the US.
   - Click **Suggest texts**: NeatoOS fills the empty fields with a description, the opt-in description (message flow), two sample messages, the automatic replies and the links to your privacy policy and terms, all with your business name and website. Read them and adjust them to what you really send.
   - **Purpose of the messages**: *Mixed, low volume* fits most small businesses (appointments, replies, the occasional offer). Pick *Marketing*, *Customer care*, *Account notifications* and so on when you only send one kind.
   - **Sample messages**: two to five real examples, each naming the business, at least one with "Reply STOP to opt out". Use square brackets for the parts that change, like [first name]. If your texts contain links or phone numbers, show one in an example and tick **Contains links** / **Contains phone numbers**. Avoid short links such as bit.ly; carriers often block them.
   - **Keywords and automatic replies** (folded away): START, STOP and HELP are filled in, with matching replies.
4. **Check and submit** – shows whether the business part and the campaign part are complete, how many hints there are and which numbers will join the campaign.

## Register the brand

1. Fix everything marked red in parts 1 and 2.
2. Click **Register brand**. A dialog explains the one-time brand fee; confirm with **Submit, fee applies**.
3. NeatoOS creates the business profile, the contact person, the address and the A2P profile at Twilio, has Twilio check them and submits the brand to The Campaign Registry. A progress bar shows the steps.
4. The status changes to **Brand in review**. The review usually takes 1 to 7 days. Click **Check status** now and then; NeatoOS asks Twilio and shows the result (and Twilio's reason if it was rejected).

After the brand is submitted, the business details are locked: they live at Twilio now.

## Register the campaign

1. When the status says **Brand approved**, fix anything red in part 3.
2. Click **Register campaign** and confirm the fees (a one-time vetting fee and a monthly campaign fee).
3. NeatoOS creates a Messaging Service, registers the campaign and puts the sub-account's US local numbers into it. Each number keeps its own SMS webhook, so replies still arrive in the inbox and the AI agent keeps answering.
4. The status changes to **Campaign in review**, then to **Registered** once the carriers approve it (often a few days). Use **Check status** to update it.

Bought a new US number later? Click **Link numbers** to add it to the registered campaign.

## Already registered in the Twilio Console

If the business registered itself in the Twilio Console, open **Already registered in the Twilio Console?**, enter the **Messaging Service SID** (starts with MG, *Twilio Console → Messaging → Services*) and optionally the **Brand SID** (starts with BN), and click **Link**. NeatoOS then shows the campaign status and **Link numbers** adds new numbers to that service.

Without the agency's partner profile (next section), this is also the way to go: register in the Twilio Console with the button **Register in the Twilio Console**, paste the checked details and texts from the form, then link the SIDs here.

## For agencies: the Twilio partner (ISV) profile

To register your customers' businesses directly from NeatoOS, Twilio treats your agency as an **ISV (reseller)**. You set this up once:

1. In the Twilio Console, create your agency's **Primary Customer Profile** (*Trust Hub → Customer Profiles*, type *ISV Reseller or Partner*) and wait until Twilio approves it.
2. In NeatoOS, open **Calls → Texting registration (10DLC)** in any sub-account. Agency admins see **Agency: Twilio partner profile**: enter the **Primary Customer Profile SID** (starts with BU) and an **email of the agency** for Twilio's status updates (not the customer's), and click **Save**.

The setting applies to all sub-accounts. A sub-account with its own Twilio login registers on its own Twilio account, so the fees land on its own Twilio bill. A sub-account that runs through the agency ([pass-through](saas.md#pass-through)) registers on the **agency's** Twilio account, so its brand, vetting and monthly campaign fees land on the **agency's** Twilio bill – NeatoOS does not charge them on to the client; settle that with your client yourself (for example in the plan price).

## Fees: what the texting registration costs (price)

How much does it cost? Twilio charges for 10DLC to the Twilio account the registration runs on – the sub-account's own, or the agency's for sub-accounts that run through the agency ([pass-through](saas.md#pass-through)): a one-time **brand registration** fee (more with secondary vetting), a one-time **campaign vetting** fee and a **monthly campaign** fee, plus carrier fees per message. The amounts change from time to time; Twilio lists the current ones in [What pricing and fees are associated with the A2P 10DLC service?](https://help.twilio.com/articles/1260803965530). NeatoOS asks for your confirmation before each step that costs money.

## When something goes wrong

- **Interrupted** – a step failed (for example Twilio's check found a problem with the website or the address). The red box shows Twilio's message. Fix the field if you can still edit it and click **Register brand** again: NeatoOS continues where it stopped and does not create everything twice.
- **Brand rejected** – the box shows Twilio's reason. The most common one is a business name or EIN that does not match the IRS records exactly. Click **Start over**, correct the details and register again (a new brand fee applies).
- **Campaign rejected** – usually the opt-in description, the sample messages or the privacy policy. Click **Start over** or fix the campaign in the Twilio Console.
- **A number was not linked** – the **History** lists why (for example it is in another Messaging Service, or it is not in this Twilio account).
- **Texts still blocked after approval** – check that the number shows a ✓ next to it under *Numbers* on this page.

## For developers

- Form, checks and suggested texts: `server/services/ten-dlc.ts` (`checkData` returns `{field, level, code}`; the web page words each code). Routes and the Twilio steps: `server/modules/ten-dlc.ts`. Page: `web/src/pages/TenDlc.tsx`.
- API (area *Settings*): `GET/PUT /api/ten-dlc`, `POST /api/ten-dlc/suggest`, `/submit` and `/campaign` (both need `confirm: true`), `/refresh`, `/link-numbers`, `/link-existing`, `/reset`; agency admins `GET/PUT /api/agency/ten-dlc`.
- Brand steps follow Twilio's ISV guide: Secondary Customer Profile with business information, authorized representative and address → assignment to the Primary Customer Profile → evaluation → submission; TrustProduct with the A2P messaging profile → evaluation → submission; BrandRegistration. Campaign: Messaging Service (`UseInboundWebhookOnNumber=true`) → UsAppToPerson → PhoneNumbers. Each step stores its SID, so a retry resumes.
- Tests: `tests/ten-dlc.test.ts` runs every step against a fake Twilio (`app.services.twilioFetch`); nothing reaches the real Twilio.
