**English** · [Español](profile.es.md)

# Your profile – profile picture (avatar), name, company and logo

Your **profile** is how your teammates see you in NeatoOS: your **name** and your **profile picture** (a photo of you, an
avatar or your logo). Everyone changes their own; nobody needs an admin for it.

Where your picture shows: next to your messages and in direct messages in [Team chat](team-chat.md), in the list of people
and on your video tile in [meetings](team-chat.md#meetings) when your camera is off, on tasks and projects, in the "who is
here" badges at the top of a page, and next to your name at the bottom of the left menu. Without a picture, your initials
show in a coloured circle, as before.

<a id="change"></a>
## Change your profile picture (avatar, photo) or your display name

**On a computer:**

1. Click **your name** (or your picture) at the bottom of the left menu – or open **Settings → My account**.
2. In the **Profile** box at the top, click **Upload profile picture …** (or click the round picture) and choose a photo.
   JPG, PNG, WebP and most phone photos work. The picture is cut to a square from its middle, so put your face in the
   centre.
3. To change your name (your display name), edit it in **Your name** and click **Save**.
4. **Choose another picture …** replaces it; **Remove picture** goes back to your initials.

**On a phone:** bottom bar → **More** → **Settings** → **My account** → **Profile**, then the same steps. On a phone you can
take a new photo with the camera or pick one from your gallery.

**Right before a meeting:** the join screen of a team meeting shows *You join as …* with your picture and company. Click
**Change name, picture and company** to fix any of them without leaving the meeting page.

<a id="company"></a>
## Company name and company logo on your meeting name bar

In [meetings](team-chat.md#look) your name shows like a TV news caption. Add your **company name** and **company logo** and
they show there too: the logo on a small white panel at the front of the bar, and the company in the small line under your
name, e.g. **ACME INC · HOST**. Recordings show the same.

1. Open **Settings → My account** (phone: bottom bar → **More** → **Settings** → **My account**).
2. In **Company**, type your company name and click **Save**.
3. Click **Upload company logo …** (or the white logo box) and choose your logo. PNG, JPG, WebP and SVG work. Best is a PNG
   with a transparent background that is wider than it is tall; it is shrunk to fit, never cropped.
4. **Different logo …** replaces it; **Remove logo** takes it off. Empty the Company field and click **Save** to remove the
   name.

**Get the logo from your website (automatic logo):** instead of uploading a file, type your company's website in **Get the
logo from your website** (e.g. `acme.com`) and click **Get logo**. NeatoOS looks at the website, finds its logo (the one in the
page header, or the site's icon) and puts it in as your company logo. If it picked the wrong picture, just upload the right
one. Some websites block this or have no logo to find – then you see a note and can upload the file yourself.

**Guests** (people who join with the guest link) can type their company on the join screen in **Company (optional)**, add their
own picture, and add their company logo – uploaded, or found from their website with **Get logo**. See
[Guests joining a meeting](team-chat.md#guest-join).

## Good to know

- **Your name** is what others see in Team chat, in meetings, on tasks and in mentions. Your earlier Team-chat messages show
  the new name too. It does not change your **sign-in email** – an admin changes that under **Agency → Team**.
- **Who sees your picture:** the people who can sign in to your NeatoOS (your team). During a meeting, the guests in that
  meeting see it too, but only while you are in the meeting – the picture is not on the public internet.
- The picture is made small (320 × 320 pixels) in your browser before it is uploaded, so even large phone photos are quick.
  Pictures over 1 MB after that are refused.
- Meeting guests who are not on your team have no profile – they type their name (and, if they like, their company, picture
  and logo) on the join screen. Their picture and logo are only kept while the meeting runs.
- **Who sees your logo:** like your picture, your team, and the guests of a meeting while you are in it.
- A new picture can take a moment to replace the old one in a page that is already open; reload the page if it does not.

For developers: your own picture and logo are `POST|DELETE /api/me/avatar` and `POST|DELETE /api/me/company-logo` (an image up to 2 MB; `POST /api/me/company-logo/from-site` takes the logo from a website address) under `/api/me`. `GET /api/avatars` lists the people with a picture (`{items: {user_id: version}}`), `GET /api/avatars/<user id>?v=<version>` and `GET /api/company-logos/<user id>?v=<version>` return the picture itself (signed-in users only).

Search words: company logo, company name, business name, logo on name bar, brand in meetings, lower third logo,
profile picture, avatar, photo, change my name, display name, edit name, my account, upload picture, user
picture, headshot.
