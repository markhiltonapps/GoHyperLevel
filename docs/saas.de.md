[English](saas.md) · **Deutsch**

# SaaS-Modus: Sub-Accounts an eigene Kunden verkaufen

Wie der SaaS Configurator von GoHighLevel: Du legst **Tarife** an (Preis, Testphase, Bereiche, Limits), Kunden buchen sie selbst über eine **Anmeldeseite** in deinem White-Label und zahlen per **Stripe-Abo** an dein eigenes Stripe-Konto. Nach der Zahlung entsteht automatisch ein Sub-Account aus einem Snapshot, der Kunde bekommt seinen Login und landet direkt in seinem Konto. Alles unter **Agentur → Kunden, Tarife & Vorlagen → SaaS**.

- **Übersicht:** MRR/ARR, aktive Abos, Testphasen, offene Zahlungen (davon pausiert), Churn der letzten 30 Tage, Abos und MRR je Tarif, anstehende Verlängerungen, letzte Ereignisse.
- **Tarife:** Name, Beschreibung, Monats- und Jahrespreis, Testphase, Snapshot, sichtbar auf der Anmeldeseite (oder versteckt, nur per Link `/signup?plan=<id>`), Bereiche, Limits, Mehrverbrauch. Die Tarife der gehosteten Cloud (`cloud-solo`, `cloud-team`, `cloud-agency`, `cloud-agency-client` – [cloud.md](cloud.md)) zeigt und verkauft `/signup` nie, auch nicht per Link: `/signup?plan=cloud-…` führt im Cloud-Modus zu `/cloud`, ein `POST` damit antwortet „Bitte einen Tarif wählen.“.
- **Kunden-Abos:** alle Sub-Accounts mit Tarif, Status, Verlängerung und Verbrauch im Monat; Tarif vergeben oder ändern (mit oder ohne Stripe), Bezahllink erzeugen, kündigen. Darunter die Anmeldungen der Anmeldeseite (mit „Einladung neu“).
- **Einstellungen:** Agentur-Stripe, Anmeldeseite, Kulanzzeit, Kosten und Aufschlag für Mehrverbrauch.

**Wo du es findest:** linkes Menü → **Agentur** → Knopf **Kunden, Tarife & Vorlagen** in der Reihe der Gruppen → Reiter **SaaS** (direkte Adresse `/app/agency/saas`). Reiter darin: Übersicht, Tarife, Kunden-Abos, Einstellungen. Am Handy: untere Leiste → Mehr → Agentur → Kunden, Tarife & Vorlagen → SaaS.

Der Kunde sieht im Sub-Account unter **Einstellungen → Abo & Rechnung** seinen Tarif, Status, die nächste Verlängerung, Verbrauch und Limits und kommt mit einem Klick ins **Stripe-Kundenportal** (Zahlungsmethode, Rechnungsadresse, Rechnungen, Kündigung). Bereiche außerhalb seines Tarifs sind im Menü ausgeblendet.

## Einrichten in Stripe (10 Minuten)

Das ist **dein Agentur-Stripe-Konto** – getrennt vom Stripe, das ein Sub-Account unter *Einstellungen → Stripe* für seine eigenen Rechnungen und Kauf-Links verbindet.

1. **Secret Key:** Stripe-Dashboard → *Entwickler* → *API-Schlüssel* → geheimer Schlüssel (`sk_live_…`, zum Ausprobieren `sk_test_…`). In der App unter **Agentur → Kunden, Tarife & Vorlagen → SaaS → Einstellungen** eintragen – die App prüft ihn sofort.
2. **Webhook:** Stripe-Dashboard → *Entwickler* → *Webhooks* → „Endpunkt hinzufügen“
   - URL: `https://<deine-domain>/hooks/stripe-agency` (steht in den Einstellungen zum Kopieren)
   - Ereignisse: `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed` (optional `checkout.session.async_payment_succeeded`, `customer.subscription.paused`, `customer.subscription.resumed`)
   - Das **Signing Secret** (`whsec_…`) in den Einstellungen eintragen.
3. **Kundenportal:** Stripe-Dashboard → *Einstellungen* → *Billing* → *Kundenportal* einmal speichern (dort legst du fest, ob Kunden kündigen, den Tarif wechseln oder Rechnungen laden dürfen). Ohne diesen Schritt lehnt Stripe Portal-Links ab.
4. **Mahnwesen:** Stripe-Dashboard → *Einstellungen* → *Billing* → *Abonnements und E-Mails*: automatische Zahlungswiederholungen (Smart Retries) und E-Mails bei fehlgeschlagener Zahlung einschalten. Die App reagiert auf das Ergebnis (siehe unten).
5. **Tarife anlegen:** Agentur → Kunden, Tarife & Vorlagen → SaaS → Tarife. Beim Speichern legt die App in Stripe je Tarif ein **Produkt** und je Intervall einen **Preis** an (`metadata.saas_plan_id`). Ändert sich ein Betrag, entsteht ein neuer Preis und der alte wird archiviert – laufende Abos behalten ihren Preis, bis du den Tarif für sie änderst. Mit ↻ gleichst du einen Tarif erneut ab.
6. **Anmeldeseite einschalten:** Einstellungen → „Anmeldeseite aktiv“, Überschrift/Text, optional AGB-Link (dann muss der Kunde sie anhaken), Standard-Snapshot und über welchen Sub-Account die Einladungs-Mails gehen (dessen SMTP aus *Einstellungen → E-Mail & SMS*).

Schlüssel und Signing Secret werden verschlüsselt gespeichert und nie an den Browser geschickt (nur `sk_test_…abcd` als Hinweis).

**Testen:** Im Testmodus mit der Karte `4242 4242 4242 4242` bezahlen. Lokal leitet die [Stripe CLI](https://docs.stripe.com/stripe-cli) die Webhooks weiter: `stripe listen --forward-to localhost:4700/hooks/stripe-agency`.

## Anmeldung: was passiert

1. Der Kunde öffnet `https://<deine-domain>/signup` – im Look deines White-Labels (Name, Logo, Farbe, Support-Adresse), auch auf deiner App-Domain. Er wählt Tarif und monatlich/jährlich, gibt Firma, Name, E-Mail (sein Login) und optional Telefon an.
2. „Konto anlegen“ öffnet **Stripe Checkout** (Abo, mit Testphase, Gutscheincodes erlaubt). Gratis-Tarife (Preis 0) überspringen Stripe.
3. Stripe meldet die Zahlung (`checkout.session.completed`) – oder der Kunde kommt zurück und die App fragt selbst bei Stripe nach. Dann entsteht:
   - ein **neuer Sub-Account** mit dem Snapshot des Tarifs (sonst dem Standard-Snapshot; Workflows als Entwurf, außer „gleich aktivieren“ ist an),
   - ein **Kunden-Login** (Nutzer mit Zugriff auf genau diesen Sub-Account),
   - eine **Einladungs-Mail** mit Link zum Passwort-Festlegen (7 Tage gültig, einmal nutzbar),
   - der Abo-Eintrag (Status `trialing`/`active`, Stripe-Kunde, Abo, Laufzeitende).
4. Im selben Browser geht es direkt weiter zu „Passwort festlegen“ und danach angemeldet nach `/app` – der Kunde landet in seinem Konto. Jedes Ereignis wird nur einmal verarbeitet; doppelte Webhooks legen nichts doppelt an.

Schutz: Pflichtfelder werden geprüft, bereits vergebene E-Mails abgelehnt („bitte anmelden“), unsichtbares Spam-Feld, höchstens 10 Versuche pro Stunde und IP (Gratis-Tarife: 3 neue Konten).

## Bestehende Sub-Accounts auf einen Tarif setzen

Agentur → Kunden, Tarife & Vorlagen → SaaS → Kunden-Abos → **Tarif**:

- **Ohne Stripe vergeben:** Tarif, Intervall und Status (aktiv, Testphase, Zahlung offen, pausiert, beendet) von Hand – z. B. für Kunden, die per Rechnung zahlen. Limits und Bereiche gelten sofort.
- **Stripe-Bezahllink:** erzeugt einen Checkout-Link für den gewählten Tarif, den du dem Kunden schickst. Nach der Zahlung läuft der Sub-Account über Stripe.
- **Tarif ändern bei laufendem Stripe-Abo:** stellt das Abo bei Stripe auf den neuen Preis um (anteilige Verrechnung). Der Status kommt dann von Stripe.
- **Kündigen:** zum Laufzeitende (rücknehmbar) oder sofort. **Tarif entfernen** hebt alle Regeln auf (bei Stripe-Abos erst nach dem Beenden).

Auch per MCP: `ghl_set_location_plan` (`location_id`, `plan` als ID oder Name, optional `interval`, `status`; ohne `plan` = entfernen) und `ghl_saas_overview`.

## Wie die Sperren funktionieren

Alles hängt an **einem Guard** (`server/modules/saas-gate.ts`), der nach der Anmeldung bei jeder Anfrage läuft – die Funktions-Module selbst wissen nichts davon:

- **Bereiche:** Jede API-Route gehört zu einem Bereich (`server/core/permissions.ts`, dieselbe Zuordnung wie bei den Rechten für Kunden-Logins). Ist der Bereich nicht im Tarif, antwortet die API mit **403** („„Kurse & Mitgliederbereich“ ist in deinem Tarif „Starter“ nicht enthalten …“), und das Menü blendet ihn aus. Einfache Nachschlage-Listen (z. B. Formular- oder Kalenderliste für andere Bildschirme) bleiben lesbar. *Einstellungen* ist immer an, damit „Abo & Rechnung“ erreichbar bleibt.
- **Limits beim Anlegen:** Kontakte (`POST /api/contacts`, CSV-Import), Funnels & Websites (neu und kopiert), Kurse und Nutzer (Kunden-Logins mit Zugriff auf den Sub-Account; Admins zählen nicht). Am Limit: **403** „Limit erreicht: Dein Tarif „Starter“ enthält 1.000 Kontakte. Für mehr bitte auf einen größeren Tarif wechseln (Einstellungen → Abo & Rechnung).“ Einen vorhandenen Kontakt (gleiche E-Mail/Telefon) zu speichern geht immer. Kontakte aus öffentlichen Formularen, Buchungen oder Käufen werden nie verworfen.
- **Verbrauch pro Monat:** E-Mails, SMS und KI-Aufrufe werden je Kalendermonat (UTC) gezählt – direkt vor dem Versand bzw. Claude-Aufruf, auch aus Workflows und Kampagnen (Haken `app.services.usageGate`). Tarif-Einstellung je Art: **sperren** (darüber hinaus wird die Nachricht als „fehlgeschlagen“ mit Hinweis gespeichert bzw. der KI-Aufruf abgelehnt) oder **weiterberechnen** (ältere Tarife) oder **aus dem Guthaben** (je Einheit aus dem Guthaben bezahlt – siehe oben). KI-Anrufminuten und andere Anrufminuten werden aus dem Anrufprotokoll gezählt.
- **Agentur ausgenommen:** Agentur-Admins und Agentur-Schlüssel sehen alle Bereiche und können auch in pausierten Konten Daten ändern (um zu helfen; Versand und KI bleiben dort aus). Limits gelten für alle. Kunden-Logins und Sub-Account-API-Schlüssel unterliegen allen Regeln.

## Tarif bauen: Schritt für Schritt, Gewinnziel und Preise

**Wo:** Agentur → Kunden, Tarife & Vorlagen → SaaS → Tarife. Am Handy: untere Leiste → Mehr → Agentur → Kunden, Tarife & Vorlagen → SaaS → Tarife.

**Schritt für Schritt (dein erster Tarif in drei Minuten).** Ohne Tarife klickst du **Ersten Tarif geführt anlegen**, später **Geführt anlegen** neben „+ Neuer Tarif“.

1. **Für wen?** Selbstständige & Coaches, lokale Betriebe, Teams & Firmen oder etwas anderes – dazu der Name, den deine Kunden sehen.
2. **Was ist drin?** Wähle ein Rezept: **Basis** (Kontakte, Postfach, Websites, Termine, Bewertungen), **Wachstum** (dazu Kampagnen, Automationen, Rechnungen, Social Media, Service) oder **Mit KI** (dazu ein KI-Telefonagent und mehr KI). Jede Karte zeigt, was dich ein typischer Monat kostet (dein Kunde nutzt die Hälfte jedes Kontingents; Kosten aus den Einstellungen).
3. **Was kostet es?** Der Preis ist schon für dein Gewinnziel von 80 % vorgeschlagen – mit − / + ändern oder selbst eintippen. Jahrespreis (2 Monate geschenkt) und kostenlose Testphase wählen. Der Gewinnbalken zeigt deinen Gewinn in einem typischen Monat gegen dein Minimum von 65 % und dein Ziel von 80 %.
4. **Fertig.** Der Tarif ist gespeichert, aber noch niemandem zugewiesen. **Feinschliff im Editor** oder **Fertig**.

**Nutzung & Preise (der Tarif-Editor).** Öffne einen Tarif (**Bearbeiten**) – er startet auf dem Reiter **Nutzung & Preise**. *Grundlagen* enthält Name, Preise, Testphase und Bereiche; *Weitere Limits* Snapshot, Funnels, Kurse und Agenten.

- **Dein Gewinnziel:** „Behalte 65 / 70 / 75 / 80 % von dem, was Kunden zahlen“ und „Warne mich, wenn etwas unter 50 / 60 / 65 % Gewinn fällt“. Jeder Preis je Einheit wird daraus berechnet: Preis = deine Kosten ÷ (1 − Ziel). Beispiel: Eine KI-Anrufminute kostet dich 0,09 $; bei 80 % zahlt der Kunde 0,45 $ und du behältst 0,36 $.
- **Jedes Werkzeug** (KI-Anrufminuten, KI-Assistent & Texte, SMS, E-Mails, Anrufminuten, Telefonnummern, Kontakte, Nutzer) ist **Aus**, **Begrenzt** oder **Unbegrenzt**. Begrenzt: Kontingent pro Monat eintippen und was danach passiert – **Danach aus dem Guthaben** (jede weitere Einheit zahlt der Kunde aus seinem Guthaben) oder **Danach pausieren bis nächsten Monat**.
- Jedes bezahlte Werkzeug zeigt **je weitere Einheit nach dem Kontingent** („Jede weitere Minute nach den 500 inklusive:“) **Kostet dich → Kunde zahlt → Du behältst $ (%)** – ein Preis pro Minute, Anfrage, SMS oder E-Mail, nicht pro Monat. Darunter: „Die 500 inklusiven Minuten kosten dich höchstens 45,00 $ im Monat – das deckt dein Tarifpreis.“ Alle Kosten sind deine Schätzwerte (siehe *Deine Kosten je Einheit*). Mit **Eigenen Preis festlegen** tippst du jeden Preis ein; **Gewinnziel nutzen** geht zurück zum berechneten Preis.
- **Unter deinem Minimum:** Ein Preis unter dem Minimum bekommt eine gelbe Warnung mit **Auf $X anheben**; der Kasten oben listet alle mit **Auf meinen Mindestgewinn anheben**. Die Tarifkarte zeigt „N Preise unter deinem Mindestgewinn“.
- **Probier es an einem Kunden aus:** Drei Beispielkunden (Zahnarztpraxis mit KI-Empfang, Coach allein, volles Friseurstudio) zeigen, was der Kunde zahlt, was es dich kostet und deinen Gewinn in Prozent.
- **Deine Kosten je Einheit:** Agentur → Kunden, Tarife & Vorlagen → SaaS → Einstellungen → *Deine Kosten je Einheit* (in Cent, Bruchteile erlaubt, z. B. 0.83 für eine SMS, 115 für eine Telefonnummer). Jedes Feld nennt, was eine Einheit ist, und eine grobe Spanne (KI-Anrufminute: Telefonleitung plus KI-Stimme, grob 3–9 Cent; KI-Anfrage 0,1–5 Cent; SMS in den USA rund 0,8 Cent; E-Mail 0,04–0,1 Cent; normale Anrufminute 0,9–1,4 Cent; Telefonnummer 115 Cent im Monat). Prüfe deine Rechnungen und trage deine echten Werte ein. Die Preise entstehen aus diesen Kosten und dem Ziel des Tarifs.

Suchwörter: Tarif-Baukasten, Preise, Gewinn, Marge, Aufschlag, Preis pro SMS, KI-Minuten verkaufen, geführt anlegen, Rezept.

## Guthaben: aufladen, monatliches Geschenk, automatisch aufladen

Das Guthaben ist in **Geld** (deine Währung), nicht in Credits – das verstehen Kunden am einfachsten. Es zahlt alles, was über die Monatskontingente des Tarifs hinausgeht.

**Für einen Tarif einschalten:** Tarif-Editor → Nutzung & Preise → **Guthaben** → „Kunden zahlen Nutzung über dem Kontingent aus einem Guthaben“. Dann:

- **Geschenktes Guthaben pro Monat** – kommt bei jeder monatlichen Verlängerung dazu (nicht bei offener Zahlung), damit ein voller Monat den Kunden nicht ausbremst.
- **Aufladebeträge zur Auswahl** (10, 25, 50, 100, 250). Aufladen ist reines Guthaben; dein Gewinn steckt im Preis je Einheit.
- **Automatisch aufladen** – Kunden dürfen ihre Karte selbst nachladen lassen, wenn das Guthaben knapp wird.

**Was dein Kunde sieht** – Sub-Account → Einstellungen → **Abo & Rechnung** (Handy: untere Leiste → Mehr → Einstellungen → Abo & Rechnung):

1. **Dein Guthaben** mit „Bei deinem Tempo reicht es etwa N Tage“ (aus dem Verbrauch der letzten 14 Tage).
2. **Aufladen:** Betrag wählen → *Weiter zur Zahlung* → auf der sicheren Stripe-Seite per Karte zahlen → zurück in der App ist das Guthaben sofort aktualisiert.
3. **Automatisch aufladen:** „Automatisch aufladen: 50 $, sobald mein Guthaben unter 10 $ fällt“ ankreuzen. Die Karte der ersten Aufladung wird dafür gemerkt; höchstens einmal pro Stunde. Ein Fehlschlag wird mit Grund angezeigt.
4. **In diesem Monat enthalten:** eine Kachel je Werkzeug mit „120 von 500“, Balken und klarem Hinweis – „Reicht gut für diesen Monat“, „Bei diesem Tempo aufgebraucht um den 18.12. Danach 0,0415 $ pro Stück aus deinem Guthaben“, „Aufgebraucht. Ab … gibt es wieder neue“ oder „Als Upgrade verfügbar“ für ausgeschaltete Werkzeuge.
5. **Telefonnummern** (enthalten oder Preis pro Monat), **Letzte Buchungen** (Aufladungen, Geschenke, Nutzung über dem Kontingent je Tag) und **Rechnungen**.

Ist das Guthaben leer, stoppen SMS, E-Mails und KI über dem Kontingent mit einer klaren Meldung („Dein Guthaben ist aufgebraucht …“), und der KI-Telefonagent nimmt keine neuen Anrufe mehr an. Anrufminuten werden alle 5 Minuten aus dem Anrufprotokoll gezählt (jede angefangene Minute); schon gesprochene Minuten können das Guthaben leicht unter null bringen.

**Für dich (Agentur):** Agentur → Kunden, Tarife & Vorlagen → SaaS → Kunden-Abos zeigt eine Spalte **Guthaben** mit dem Tempo („Reicht etwa 12 Tage“, „Guthaben leer“). **Tarif** in einer Zeile öffnet den Guthaben-Kasten mit **Guthaben schenken** (+ 10 / + 25 / + 50 – kostenlos für den Kunden). Aufladungen gehen auf dein Stripe-Konto (Produkt „Guthaben“) und brauchen den Agentur-Stripe-Schlüssel und Webhook aus „Einrichten in Stripe“.

Noch nicht: E-Mails bei knappem Guthaben, Abrechnung von KI-Bildern/-Videos und WhatsApp sowie monatliche Kartenbelastung für zusätzliche Telefonnummern (der Preis wird angezeigt; die Abbuchung kommt mit der Weiterberechnung der Telefonnummern).

Assistent-Werkzeuge: `ghl_saas_balances` und `ghl_saas_gift_balance` (Agentur; der Assistent fragt vor dem Gutschreiben immer nach, ob Betrag und Sub-Account stimmen), `ghl_my_billing` (im Sub-Account: „Wie viel Guthaben habe ich noch?“). API: `GET /api/saas/account/billing`, `POST /api/saas/account/wallet/topup`, `POST /api/saas/account/wallet/confirm`, `PUT /api/saas/account/wallet/auto`, `POST /api/saas/locations/:id/wallet/gift` (Agentur). Module `server/services/saas-pricing.ts`, `server/modules/saas-wallet.ts`.

Suchwörter: Guthaben, Prepaid, Credits, Wallet, aufladen, nachladen, Verbrauch, wie lange reicht mein Guthaben, Kontingent, Guthaben schenken.

<a id="pass-through"></a>
## Telefonnummern, SMS und E-Mail für deine Kunden (Durchreichen)

Deine Kunden kaufen Telefonnummern, schreiben SMS, telefonieren und senden E-Mails **über deine eigenen Twilio- und Resend-Konten** – ohne sie je zu sehen und ohne eigene Konten anzulegen. Du bezahlst Twilio und Resend, deine Kunden bezahlen dich.

**Wo du es findest:** Agentur → Kunden, Tarife & Vorlagen → SaaS → **Einstellungen** → Karte *Telefonnummern, SMS & E-Mail für deine Kunden*. Am Handy: untere Leiste → Mehr → Agentur → SaaS → Einstellungen.

**Einrichten (5 Minuten):**

1. **Twilio:** *Account SID* und *Auth Token* von der Startseite der Twilio-Konsole hier eintragen und **Kunden ohne eigenen Twilio-Zugang nutzen mein Konto** anhaken.
2. **Resend:** bei Resend einen API-Schlüssel anlegen und eine Absender-Domain hinzufügen (z. B. `mail.deine-agentur.de`), die DNS-Einträge setzen, bis die Domain *verified* zeigt. Schlüssel und Domain hier eintragen und **Kunden ohne eigenen E-Mail-Versand senden über meine Domain** anhaken.
3. **Speichern**, dann **Verbindung testen**: prüft, ob das Twilio-Konto antwortet und die Resend-Domain bestätigt ist. Es wird nichts gekauft oder gesendet.

Schlüssel nur in NeatoOS eintragen – sie werden verschlüsselt gespeichert und nie wieder angezeigt.

**Was deine Kunden sehen:**

- **Telefon → Nummern → Nummer kaufen:** sie suchen eine Nummer und sehen *deinen* Preis, z. B. „Diese Nummer kostet 1,99 € im Monat, auf deine hinterlegte Karte“. Inklusive Nummern zeigen „in deinem Tarif enthalten“. Gekauft wird erst nach dem Bestätigungshaken.
- **Telefon → Einstellungen:** ein grüner Hinweis *Über deine Agentur* – kein Twilio-Zugang nötig. Wer eigene Twilio-Daten einträgt, nutzt diese.
- SMS gehen von der eigenen Nummer raus, Antworten landen im Posteingang (**Konversationen**). Anrufe, KI-Telefonagent und Anrufminuten laufen wie mit eigenem Konto.
- E-Mails gehen als `kundenname@deine-domain` mit dem Firmennamen raus, **Antworten gehen an die eigene Adresse** des Kunden (Absender oder Antwortadresse unter Einstellungen → E-Mail & SMS).

**Was eine Nummer kostet und wie abgerechnet wird:**

- Der Tarif entscheidet: Die Zeile *Telefonnummern* im Tarif-Editor legt fest, wie viele Nummern **inklusive** sind und was **jede weitere Nummer im Monat** kostet (z. B. deine Kosten 1,15, Preis 1,99).
- Weitere Nummern werden **beim Kauf und dann jeden Monat** abgerechnet: auf die **Karte** des Kunden (eine Zeile auf der nächsten Tarif-Rechnung in deinem Stripe) oder aus seinem **Guthaben**. Reicht das Guthaben nicht, wird der Kauf mit klarer Meldung abgelehnt.
- Klappt eine Monatsabbuchung nicht, zeigt die Nummer *Zahlung offen*; alle sechs Stunden wird es erneut versucht. Nichts wird automatisch freigegeben – du entscheidest.
- **Freigeben** (Telefon → Nummern → ⋯ → Freigeben) beendet die Kosten sofort.
- Sub-Accounts ohne Tarif (deine eigenen) kaufen Nummern auf deinem Konto ohne Abrechnung.
- SMS, E-Mails und Anrufminuten zählen wie bisher gegen Kontingente und Guthaben des Tarifs.

**Datenschutz:** Jeder Kunde sieht nur seine eigenen Nummern. Die Nummernliste deines Twilio-Kontos und Twilios eigene Preise (deine Kosten) sehen Kunden nie.

API: `GET/PUT /api/agency/carrier`, `POST /api/agency/carrier/test` (Agentur-Admins), `GET /api/telephony/registry` → `offer`. Eingehende SMS: `POST /hooks/twilio/sms-in/:location` (von Twilio signiert). Module `server/services/carrier.ts`, `server/modules/carrier.ts`.

Suchbegriffe: Durchreichen, weiterberechnen, Telefonnummer für Kunden kaufen, Twilio für Sub-Accounts, Resend, Absender-Domain, Nummernpreis pro Monat.

## Zahlungsverzug, Pause, Kündigung

| Stripe meldet | In der App |
| --- | --- |
| `invoice.payment_failed` / Abo `past_due` | Status **Zahlung offen**, Banner „Zahlung fehlgeschlagen – bitte bis … aktualisieren“ mit Knopf zum Kundenportal; die **Kulanzzeit** (Standard 7 Tage) startet einmal und verlängert sich bei weiteren Fehlversuchen nicht |
| Kulanzzeit vorbei (prüft die App selbst) / Abo `unpaid` oder `paused` | **pausiert**: alles bleibt lesbar, Änderungen, Versand und KI sind gesperrt; nur „Abo & Rechnung“ funktioniert |
| `invoice.paid` | wieder **aktiv** (Banner weg) |
| Kündigung zum Laufzeitende (`cancel_at_period_end`) | Hinweis „Dein Abo endet am …“ mit „Kündigung zurücknehmen“ |
| `customer.subscription.deleted` | **beendet**: nur noch lesbar; zählt in den Churn |

Ein Banner erscheint außerdem 7 Tage vor Ende einer Testphase. Öffentliche Seiten (Funnels, Formulare, Buchungen) laufen in pausierten Konten weiter.

## Mehrverbrauch weiterberechnen

Für Tarife mit „weiterberechnen“: Nach Monatsende rechnet die App je Sub-Account `(Verbrauch − Inklusiv) × deine Kosten je Stück × (1 + Aufschlag)` und legt das als **Rechnungsposten** (`/v1/invoiceitems`) an das laufende Stripe-Abo – er erscheint auf der nächsten Abo-Rechnung („Mehrverbrauch E-Mails 2026-09: 1.240 über Inklusiv-Kontingent“). Deine Kosten je E-Mail/SMS/KI-Aufruf (in Cent, Bruchteile erlaubt) und den Standard-Aufschlag stellst du in den Einstellungen ein; je Tarif lässt sich ein eigener Aufschlag setzen. Das läuft stündlich im Hintergrund, jeder Monat wird je Art genau einmal berechnet (Idempotenz-Schlüssel bei Stripe); `POST /api/saas/usage/report` stößt es sofort an.

## Texte der System-Mails

*Agentur → Branding → Texte der System-Mails*: Betreff und Text der Mails, die das System an Personen schickt, in deinen eigenen Worten – **Einladung** (Anmelde-Link), **Anmelde-Link per E-Mail**, **SaaS: Willkommen & Passwort festlegen** und **SaaS: weiteres Konto**. Platzhalter wie `{{brand.name}}`, `{{user.name}}`, `{{location.name}}`, `{{plan.name}}`, `{{days}}` und Bedingungen (`{{#if …}}`) gehen; `{{link}}` muss im Text stehen (sonst wird nicht gespeichert, und fehlt der Link beim Versand, geht der Standardtext raus). *Standard* stellt den eingebauten Text wieder her. API (Agentur): `GET /api/agency/system-mails`, `PUT|DELETE /api/agency/system-mails/:key`; Modul `server/modules/system-mails.ts` (`app.services.systemMail(key, fallback, vars)` – die Absender in `magic-link.ts` und `saas-signup.ts` fragen es).

## Ankündigungen für Sub-Accounts

*Agentur → Kunden → Ankündigungen für Sub-Accounts*: ein kurzer Hinweis, der **oben in der App** deiner Kunden erscheint – Wartung heute Abend, neue Funktion, Einladung zum Webinar. Je Ankündigung: Titel, Text, Art (Info, Erfolg, Warnung) und unter *Weitere Felder* ein Link (`https://…` oder ein Pfad der App), Zeitraum (ab/bis), nur bestimmte Sub-Accounts (leer = alle), ob man sie wegklicken darf und ob sie aktiv ist. Wer sie wegklickt, sieht sie nicht wieder (je Person); höchstens drei gleichzeitig.

API (Agentur): `GET|POST /api/agency/banners`, `PATCH|DELETE /api/agency/banners/:id`; im Sub-Account `GET /api/agency-banners/active`, `POST /api/agency-banners/:id/dismiss`. MCP (Agentur-Verbindung): `ghl_agency_banners`, `ghl_agency_banner_create`. Modul `server/modules/agency-banners.ts`, Oberfläche über die Slots `agency.clients` und `shell.banner`.

## Alle Sub-Accounts verwalten: überwachen, prüfen, löschen

Jeder Sub-Account, den du betreibst oder verkauft hast, steht in einer Liste: **Agentur → Sub-Accounts** (am Handy: untere Leiste → Mehr → Agentur → Sub-Accounts). Nur Agentur-Admins sehen sie; das Login eines Kunden sieht nie andere Sub-Accounts.

- **Überwachen:** je Sub-Account Kontakte, neue Leads und Formulare der letzten 30 Tage, offener Pipeline-Wert, Termine, Websites und Funnels (mit Domain-Status), Logins, ungelesene Nachrichten und wann zuletzt jemand aktiv war. Das Suchfeld über der Liste findet einen Sub-Account nach Namen.
- **Öffnen:** *Öffnen* wechselt in den Sub-Account. *Branding* setzt eigenes Logo, Farben und Login-Domain. *Als Vorlage* speichert ihn als Snapshot.
- **⋯ (weitere Aktionen)** in jeder Zeile:
  - **Daten exportieren** – ein ZIP mit allen Daten (Tabellen als JSON und CSV, Personen, Dateien), etwa bevor ein Kunde geht.
  - **Aktivitätsprotokoll** – das Protokoll nur dieses Sub-Accounts: wer wann was wie geändert hat (App, API-Schlüssel, KI-Agent). Das ganze Protokoll aller Sub-Accounts steht unter **Agentur → Protokoll**, mit Filter nach Sub-Account.
  - **Steckbrief öffnen** – die Projektseite des Sub-Accounts (Status, Notizen, Zahlen).
  - **Löschen …** – löscht den Sub-Account mit allen Daten (Kontakte, Deals, Nachrichten, Websites, Termine, Dateien, Einstellungen). Zur Bestätigung tippst du seinen Namen; das lässt sich nicht rückgängig machen, also vorher exportieren. Der letzte Sub-Account kann nicht gelöscht werden. Das Löschen selbst bleibt mit dem Namen im Protokoll.
- **Aus dem Sub-Account heraus:** auf seiner Projektseite (*Projekt* im Menü) hat das **⋯** oben rechts dieselben Aktionen: *Alle Sub-Accounts verwalten*, *Daten exportieren*, *Aktivitätsprotokoll* und *Sub-Account löschen …*.

Statt zu löschen kannst du einen Kunden pausieren: Sub-Account auf einen Tarif mit Status *pausiert* setzen (Agentur → Kunden, Tarife & Vorlagen → SaaS → Kunden-Abos) – alles bleibt lesbar, Änderungen sind gesperrt. API (Agentur): `GET /api/agency/overview`, `GET /api/locations/:id/export`, `DELETE /api/locations/:id`, `GET /api/admin/audit?location_id=…`.

## API

Siehe [docs/api.md](api.md#saas-mode).
