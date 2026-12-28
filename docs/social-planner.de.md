[English](social-planner.md) · **Deutsch**

# Social Planner: Kunden-Freigabe und Evergreen-Kategorien

Der Social Planner plant Posts für die Kanäle eines Sub-Accounts. Veröffentlicht wird auf zwei Wegen: **über Composio** (Facebook-Seiten, Instagram, LinkedIn, X, Threads, YouTube und TikTok, ohne eigenen Server – siehe [unten](#kanäle-über-composio)) oder über eine selbst gehostete **Postiz**-Instanz (Einrichten unter *Agentur → Integrationen*, siehe [self-hosting.md](self-hosting.md) und [api.md](api.md)). Beides geht nebeneinander. Außerdem beschreibt diese Seite die **Freigabe durch Kunden per Link** und **Evergreen-Kategorien**.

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
- Statistiken gibt es für Kanäle über Composio noch nicht.
- Jeder Sub-Account verbindet seine eigenen Konten.

Suchbegriffe: Facebook verbinden, Instagram verbinden, LinkedIn verbinden, zweites LinkedIn-Konto, mehrere LinkedIn-Konten, LinkedIn-Unternehmensseite, LinkedIn Bild posten, X verbinden, Twitter verbinden, Threads verbinden, TikTok verbinden, Video auf TikTok posten, YouTube verbinden, Video auf YouTube hochladen, Social-Media-Konto, Composio Social, auf Facebook-Seite posten, Instagram-Post planen.

Für Entwickler: `server/modules/social-composio.ts` (Tabellen `social_composio_targets`, `social_composio_posts` – `images` enthält eine Liste von Bild-URLs oder `{video, title}`; Kanal-IDs `cx:<Verbindung>:<Ziel>`; Veröffentlichen über `app.onTick`; jeder Composio-Aufruf nennt seine Verbindung, `ExecuteOptions.connectionId`), Plattform-Aktionen in `server/services/social-composio.ts` (`SOCIAL_DRIVERS`: `linkedin`, `facebook`, `instagram`, `twitter`, `threads`, `youtube`, `tiktok`); Dateien gehen über Composios `POST /files/upload/request` (`composioClient().uploadFile`), das Werkzeug bekommt `{name, mimetype, s3key}`. `modules/social.ts` führt beide Arten zusammen in `GET /api/social`, `GET /api/social/posts`, `POST /api/social/posts` (auch `library_video_id` für ein Bibliotheks-Video sowie `app.services.socialPost` mit `mediaUrls` + `video`) und `DELETE /api/social/posts/:id`; `POST /api/social/composio/connect/:toolkit` (→ `{url}`; die Anmeldung kehrt zu `/app/social?composio=ok` zurück) und `POST /api/social/posts/:id/publish`. Tests: `tests/social-composio.test.ts`.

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
