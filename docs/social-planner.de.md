[English](social-planner.md) · **Deutsch**

# Social Planner: Kunden-Freigabe und Evergreen-Kategorien

Der Social Planner plant Posts für die Kanäle eines Sub-Accounts. Veröffentlicht wird auf drei Wegen: **über Post for Me** (am einfachsten: eine Anmeldung pro Konto, keine Entwickler-Apps – siehe [unten](#kanäle-über-post-for-me)), **über Composio** (Facebook-Seiten, Instagram, LinkedIn, X, Threads, YouTube und TikTok, ohne eigenen Server – siehe [unten](#kanäle-über-composio)) oder über eine selbst gehostete **Postiz**-Instanz (Einrichten unter *Agentur → Integrationen*, siehe [self-hosting.md](self-hosting.md) und [api.md](api.md)). Beides geht nebeneinander. Außerdem beschreibt diese Seite die **Freigabe durch Kunden per Link** und **Evergreen-Kategorien**.

## Kanäle über Composio

Social-Media-Konten – **Facebook-Seiten, Instagram, LinkedIn (Profile und Unternehmensseiten), X (Twitter), Threads, YouTube und TikTok** – mit demselben Composio-Konto verbinden, das auch für E-Mail und Apps dient. Ohne Postiz, und **mehrere Konten derselben Plattform** sind möglich (z. B. vier LinkedIn-Anmeldungen).

**Wo:** linkes Menü → *Kunden gewinnen* → **Social Planner** → **Kanal verbinden**. Am Handy: untere Leiste → **Mehr** → **Social Planner** → **Kanal verbinden**.

1. Einmalig: Die Agentur trägt unter **Apps → Composio** ihren Composio-Schlüssel ein (siehe [connectors.md](connectors.md#composio-setup)). Bis dahin zeigt der Planner „Composio einrichten“.
2. *Social Planner* → **Kanal verbinden** → z. B. **LinkedIn (über Composio)** → **Weiter zur Anmeldung**.
3. Bei der Plattform anmelden und den Zugriff erlauben. Danach geht es zurück in den Planner, eine Meldung bestätigt die Verbindung.
4. Die neuen Kanäle stehen in der Liste, markiert mit „· Composio“: bei Facebook **alle Seiten, die du verwaltest**, bei LinkedIn dein **Profil und jede Unternehmensseite, die du verwaltest**, bei Instagram das **Business- oder Creator-Konto**, bei X, Threads und TikTok das **Konto**, bei YouTube der **Kanal** dieser Google-Anmeldung.
5. **Weiteres Konto derselben Plattform:** Schritte 2–3 wiederholen und mit dem anderen Konto anmelden (im Anmeldefenster der Plattform vom ersten abmelden oder ein privates Browserfenster nehmen). Profile und Seiten jedes Kontos erscheinen als eigene Kanäle, jeder Post geht als das Konto hinaus, zu dem der Kanal gehört.
6. **Neuer Post** → Text schreiben, Kanäle wählen, Bilder oder ein Video anhängen, dann *Planen*, *Sofort veröffentlichen* oder *Als Entwurf speichern*.

**Bilder und Videos:**

- **Bilder** (bis 4): Facebook, Instagram, LinkedIn und X; Threads nimmt eines. Instagram braucht mindestens eines.
- **Videos:** das Video zuerst unter **Bibliothek → Dateien** hochladen. In **Neuer Post** unter **Video aus der Bibliothek** wählen; dann lassen sich YouTube, TikTok und Threads auswählen (bis dahin steht dort „nur mit Video“). Videos aus dem Video-Studio oder dem KI-Studio lassen sich dort auch direkt posten. Der YouTube-Titel ist der Dateiname (ohne Endung); Hashtags im Text werden zu YouTube-Tags.
- Facebook, Instagram, LinkedIn und X nehmen über Composio noch keine Videos – für den Video-Post einen anderen Kanal wählen.

**Was jede Plattform braucht (einmalig in Composio):**

| Plattform | Fertige Anmeldung bei Composio? | Gut zu wissen |
|---|---|---|
| Facebook, Instagram, LinkedIn | ja | Geht sofort. Für Unternehmensseiten musst du Admin der Seite sein. |
| YouTube | ja | Postet als Kanal der Google-Anmeldung. Ein zweiter (Marken-)Kanal = noch einmal mit diesem Kanal verbinden. |
| TikTok | ja | Solange TikTok die App nicht freigegeben hat, erlaubt TikTok nur Videos „nur für mich“: der Post wird privat veröffentlicht und der Planner sagt das – in der TikTok-App auf *Öffentlich* stellen. |
| X (Twitter) | **nein** | Braucht eine eigene X-Entwickler-App (console.x.com) mit bezahltem API-Zugang – X verlangt Geld fürs Posten über seine API. Im Composio-Dashboard unter *Auth Configs* → *Twitter* eintragen (Client-ID, Client-Secret, Bearer-Token), dann hier verbinden. |
| Threads | **nein** | Braucht eine eigene Meta-App mit der Threads-API (developers.facebook.com, Prüfung durch Meta). Im Composio-Dashboard unter *Auth Configs* → *Threads* eintragen, dann hier verbinden. |

Ohne eigene App antwortet **Kanal verbinden** bei X oder Threads mit „Für … gibt es bei Composio keine fertige Anmeldung“ und den Schritten oben.

Gut zu wissen:

- Diese Posts veröffentlicht NeatoOS selbst (jede Minute geprüft). Die Grenzen werden schon beim Speichern geprüft: X 280 Zeichen, Threads 500, Instagram 2.200, LinkedIn 3.000, YouTube 5.000; YouTube und TikTok brauchen ein Video.
- **Threads auf X:** ein mehrteiliger Post (von der KI oder einem Workflow) geht als Thread zu X – jeder Teil antwortet auf den vorigen. Die anderen Composio-Plattformen nehmen nur einzelne Posts.
- Ein fehlgeschlagener Post steht auf **Fehler**, mit dem Grund der Plattform. Öffnen und **Jetzt veröffentlichen** klicken schickt ihn noch einmal (z. B. nachdem die App unter *Apps → Composio* neu verbunden wurde). Eine überlastete Plattform wird automatisch bis zu dreimal neu versucht.
- Geplante Posts lassen sich im Planner löschen. Schon veröffentlichte Posts löscht man auf der Plattform selbst; **Ansehen** führt dorthin.
- **Verbunden, aber der Kanal fehlt (oder zeigt „⚠ Tageslimit der Plattform erreicht“)?** Die Anmeldung hat geklappt, aber die Plattform hat noch nicht gesagt, welches Profil es ist. Bei YouTube heißt das meist: Das tägliche API-Kontingent der gemeinsamen Composio-Google-App ist aufgebraucht (YouTube antwortet *quotaExceeded*). Es geht nichts verloren: Der Kanal erscheint von selbst, sobald YouTube wieder antwortet, meist nach Mitternacht US-Westküstenzeit. Bis dahin kann man nicht darauf posten. Nicht erneut verbinden – das legt nur eine weitere Anmeldung an. Für ein eigenes Kontingent YouTube über [Post for Me](#kanäle-über-post-for-me) verbinden oder Composio eine eigene Google-App geben (Composio → Auth configs → YouTube → eigener OAuth-Client mit YouTube Data API v3).
- Statistiken gibt es für Kanäle über Composio noch nicht.
- Jeder Sub-Account verbindet seine eigenen Konten.

Suchbegriffe: Facebook verbinden, Instagram verbinden, LinkedIn verbinden, zweites LinkedIn-Konto, mehrere LinkedIn-Konten, LinkedIn-Unternehmensseite, LinkedIn Bild posten, X verbinden, Twitter verbinden, Threads verbinden, TikTok verbinden, Video auf TikTok posten, YouTube verbinden, Video auf YouTube hochladen, Social-Media-Konto, Composio Social, auf Facebook-Seite posten, Instagram-Post planen.

Für Entwickler: `server/modules/social-composio.ts` (Tabellen `social_composio_targets`, `social_composio_posts` – `images` enthält eine Liste von Bild-URLs oder `{video, title}`; Kanal-IDs `cx:<Verbindung>:<Ziel>`; Veröffentlichen über `app.onTick`; jeder Composio-Aufruf nennt seine Verbindung, `ExecuteOptions.connectionId`), Plattform-Aktionen in `server/services/social-composio.ts` (`SOCIAL_DRIVERS`: `linkedin`, `facebook`, `instagram`, `twitter`, `threads`, `youtube`, `tiktok`); Dateien gehen über Composios `POST /files/upload/request` (`composioClient().uploadFile`), das Werkzeug bekommt `{name, mimetype, s3key}`. `modules/social.ts` führt beide Arten zusammen in `GET /api/social`, `GET /api/social/posts`, `POST /api/social/posts` (auch `library_video_id` für ein Bibliotheks-Video sowie `app.services.socialPost` mit `mediaUrls` + `video`) und `DELETE /api/social/posts/:id`; `POST /api/social/composio/connect/:toolkit` (→ `{url}`; die Anmeldung kehrt zu `/app/social?composio=ok` zurück) und `POST /api/social/posts/:id/publish`. Tests: `tests/social-composio.test.ts`.

## Kanäle über Post for Me

Der einfachste Weg, Social-Konten zu verbinden: Jeder Kunde meldet sich einmal bei der Plattform an – **ohne Entwickler-Apps und ohne Composio-Einrichtung pro Plattform**. Für **Facebook-Seiten, Instagram, LinkedIn (Profil und Unternehmensseiten), X (Twitter), Threads, TikTok, YouTube und Bluesky**, mit **mehreren Konten pro Plattform**. Post for Me (postforme.dev) hält die freigegebenen Apps für alle und rechnet nach **Posts ab, nicht nach Konten** (kleinster Tarif: 1.000 Posts im Monat für 10 $, beliebig viele Konten).

**Wo:** linkes Menü → *Kunden gewinnen* → **Social Planner** → **Kanal verbinden**. Am Handy: untere Leiste → **Mehr** → **Social Planner** → **Kanal verbinden**. Der Schlüssel: **Agentur → Integrationen** → Karte **Post for Me (Social Planner)**.

**Einmal einrichten (Agentur):**

1. Bei postforme.dev ein Konto und ein **Quick-Start**-Projekt anlegen (Quick Start = deren freigegebene Apps, nichts zu bauen).
2. In NeatoOS **Agentur → Integrationen** öffnen. Die Karte **Post for Me** zeigt die **Weiterleitungs-URL** (z. B. `https://deine-domain/postforme/callback`) – **Kopieren** klicken und im Post-for-Me-Projekt als Redirect URL eintragen. Ohne sie kommt die Anmeldung nicht zu NeatoOS zurück.
3. Den **API-Schlüssel** des Projekts in die Karte einfügen und **Speichern & testen** klicken. Ein falscher Schlüssel wird abgelehnt und nicht gespeichert. Der Schlüssel wird verschlüsselt gespeichert; *Entfernen* nimmt ihn wieder heraus.

**Konto verbinden (jeder Kunde):**

1. *Social Planner* → **Kanal verbinden** → z. B. **LinkedIn (eine Anmeldung)** → **Weiter zur Anmeldung**.
2. Bei der Plattform anmelden und den Zugriff erlauben. Du kommst in den Planner zurück, eine Meldung bestätigt die Verbindung.
3. Das Konto erscheint in der Kanalliste mit „· Post for Me“. **Weiteres Konto derselben Plattform:** noch einmal verbinden und mit dem anderen Konto anmelden (im Anmeldefenster vom ersten abmelden oder ein privates Browserfenster nutzen).
4. **Neuer Post** → Text schreiben, Kanäle wählen, Bilder oder ein **Video aus der Bibliothek** anhängen, *Planen*, *Sofort veröffentlichen* oder *Als Entwurf speichern* wählen.

Gut zu wissen:

- Post for Me plant und veröffentlicht diese Posts selbst; der Planner zeigt *Geplant*, *Veröffentlicht* (mit **Ansehen**) oder **Fehler** mit dem Grund der Plattform. Bei einem Fehler oder Entwurf den Post öffnen und **Jetzt veröffentlichen** klicken.
- Grenzen werden vor dem Speichern geprüft: X 280 Zeichen, Bluesky 300, Threads 500, Instagram und TikTok 2.200, LinkedIn 3.000, YouTube 5.000; bis zu 4 Bilder. **YouTube braucht ein Video**, **Instagram und TikTok brauchen ein Bild oder Video**. Der YouTube-Titel ist der Dateiname des Videos; Hashtags im Text werden YouTube-Tags.
- Mehrteilige Posts (Threads) gehen nur über Composio; für Post-for-Me-Kanäle einen einzelnen Post schreiben.
- Ein geplanter Post oder Entwurf lässt sich im Planner löschen; ein veröffentlichter muss auf der Plattform gelöscht werden (**Ansehen** öffnet ihn).
- **Ein Social-Konto gehört zu einem Sub-Account.** Ist dasselbe Konto schon in einem anderen Sub-Account verbunden, sagt der Planner das – dort zuerst trennen.
- **Jedes Konto, an das ein Post geht, zählt bei Post for Me als ein Post** (ein Post an 3 Konten = 3 Posts). Für X gibt es bei Quick Start ein Monatskontingent (im 10-$-Tarif rund 420 X-Posts, 20 davon mit Link); mehr braucht eine eigene X-App bei Post for Me.
- Pinterest wird noch nicht angeboten (braucht für jeden Post eine Pinnwand). Statistiken gibt es für diese Kanäle noch nicht.
- Ohne Schlüssel arbeitet der Planner wie bisher mit Composio und Postiz; schon anders verbundene Kanäle bleiben unverändert.

Suchwörter: Social Media einfach verbinden, Facebook ohne Entwickler-App verbinden, Instagram verbinden, LinkedIn-Unternehmensseite verbinden, X-Konto verbinden, TikTok verbinden, YouTube-Kanal verbinden, Bluesky verbinden, Threads verbinden, mehrere Konten, Konto schon verbunden, Post for Me, postforme, Weiterleitungs-URL, Social-API-Schlüssel.

Für Entwickler: `server/modules/social-postforme.ts` – der Schlüssel liegt versiegelt in `agency_settings` (Schlüssel `postforme`, Ersatz per Umgebung `PGHL_POSTFORME_API_KEY`); jedes Konto wird bei `POST /social-accounts/auth-url` mit seinem Sub-Account markiert (`external_id` = Location-ID), hier wird also nichts Neues gespeichert. Kanal-IDs `pf:<Social-Account-ID>`, Post-IDs `pf:<Post-ID>` (ein Post-for-Me-Post pro Konto). Routen: `GET/PUT/DELETE /api/agency/postforme`, `POST /api/agency/postforme/test`, `POST /api/social/postforme/connect/:platform` → `{url}`, öffentlich `GET /postforme/callback` → `/app/social?postforme=ok|error`. `modules/social.ts` führt sie in `GET /api/social` (`postforme: {connectable}`), `GET/POST/DELETE /api/social/posts` und `POST /api/social/posts/:id/publish` zusammen. Tests: `tests/social-postforme.test.ts` (Fake-Post-for-Me über `app.services.postformeFetch`).

## Kanal entfernen

Jeder verbundene Kanal oben im *Social Planner* hat am Ende ein kleines **×**.

1. *Social Planner* (am Handy: untere Leiste → **Mehr** → **Social Planner**).
2. Beim Kanal auf **×** klicken → bestätigen.
3. Der Kanal verschwindet aus dem Planner, die Anmeldung wird getrennt. Geplante Posts und Entwürfe dafür werden gelöscht; schon veröffentlichte Posts bleiben auf der Plattform.

Gut zu wissen:
- **Eine Anmeldung, mehrere Kanäle:** Eine Composio-Anmeldung kann mehrere Kanäle bringen (bei LinkedIn dein Profil *und* deine Unternehmensseiten, bei Facebook jede Seite). Entfernen trennt die ganze Anmeldung; die Rückfrage nennt alle Kanäle, die mitgehen.
- **Dasselbe Konto zweimal verbunden?** Es erscheint jetzt nur einmal. Entfernen trennt jede Anmeldung dieses Kontos.
- **LinkedIn-Unternehmensseite:** Sie wird nicht extra verbunden. Melde dich einmal mit dem LinkedIn-Login an, der *Admin* der Seite ist – die Seite erscheint dann neben deinem Profil. Fehlt sie, prüfe auf LinkedIn die Admin-Rolle dieses Logins, entferne den Kanal und verbinde ihn neu.
- Kanäle über Postiz werden in Postiz selbst entfernt.

Suchbegriffe: Kanal löschen, Kanal entfernen, Social-Konto trennen, LinkedIn entfernen, doppelter Kanal, zweimal verbunden, Facebook-Seite entfernen.

## Freigabe durch Kunden (Magic-Link)

*Social Planner → Freigaben → Zur Freigabe schicken*: Kanäle wählen, einen oder mehrere Posts (bis 30) mit geplantem Zeitpunkt schreiben, unter *Weitere Felder* einen Titel für den Kunden – *Link erstellen* liefert **einen Link für alle Posts**. Der Kunde braucht kein Login: er sieht jeden Post mit Text, Bildern und Termin und klickt **Freigeben**, **Änderung wünschen** (mit Anmerkung) oder **Ablehnen**.

- **Freigegeben** → der Post wird sofort über den Social Planner eingeplant (liegt der Termin schon zurück, als Entwurf in Postiz). Klappt das nicht (Planner nicht verbunden, Kanal entfernt), bleibt er *Freigegeben* mit dem Grund, und *Einplanen* holt es nach.
- **Änderung gewünscht** → die Anmerkung steht in der Liste; der Kunde kann denselben Post später noch freigeben.
- Links gelten **30 Tage**; gespeichert wird nur ein Hash des Links. Jede Entscheidung löst das Ereignis `social.approval` aus (für Workflows und Webhooks).
- API: `GET|POST /api/social-approvals` (`{title?, posts: [{content, integration_ids, date?, upload_ids?}]}` → `{url, expires_at, approvals}`), `POST /api/social-approvals/:id/schedule`, `DELETE /api/social-approvals/:id`; Kundenseite `GET /social-review/:token`. MCP: `ghl_social_approval_list`, `ghl_social_approval_create` (gibt die URL zurück, verschickt nichts).

## Evergreen-Kategorien

*Social Planner → Evergreen*: eine Kategorie (z. B. „Tipps“, „Kundenstimmen“) sammelt **wiederverwendbare Posts** und hat einen **Wochenplan** (z. B. Di 09:00, Do 17:00, in der Zeitzone des Sub-Accounts) und Kanäle. Mit *Automatisch posten* erscheint zu jedem Termin der Post, der **am seltensten** verwendet wurde (bei Gleichstand der älteste). *Nächsten jetzt posten* veröffentlicht sofort.

- *Weitere Felder*: **Wiederverwenden** (Standard an) – sind alle Posts einmal erschienen, geht es von vorn los; aus: die Kategorie **pausiert**, wenn nichts Unbenutztes übrig ist. Dort stehen auch die nächsten Termine mit dem jeweiligen Post und *Kategorie löschen*.
- Jeder Lauf wird protokolliert (letzte 50); ein Fehler (z. B. Planner nicht verbunden) steht an der Kategorie, der nächste Termin läuft trotzdem.
- API: `GET|POST /api/social-queues`, `PATCH|DELETE /api/social-queues/:id` (`{name, integration_ids, slots: [{day: mon…sun, time: "HH:MM"}], recycle, active}`), `POST /api/social-queues/:id/items` (`{content}` oder `{items: [...]}`), `PATCH|DELETE /api/social-queues/:id/items/:item`, `GET /api/social-queues/:id/preview`, `POST /api/social-queues/:id/run`. MCP: `ghl_social_queues`, `ghl_social_queue_add`.

## Für Entwickler

`server/modules/social-approval.ts` (Tabellen `social_approval_links`, `social_approvals`) und `server/modules/social-queues.ts` (Tabellen `social_queues`, `social_queue_items`, `social_queue_runs`; Zeitplan rein in `cleanSlots`/`nextSlot`, Scheduler über `app.onTick`, Haken `app.services.socialQueues.run`) posten beide über `app.services.socialPost` aus `modules/social.ts` – eine Registry-Zeile `...gapsSitesModules`. Oberfläche: `web/src/pages/SocialExtras.tsx` (eigener Chunk). Tests: `tests/gaps-sites-marketing.test.ts` (mit einer Fake-Postiz).
