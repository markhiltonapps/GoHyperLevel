import type { IncomingMessage } from 'node:http';
import type { App } from '../core/app.js';
import { dataLang } from './data.js';

/**
 * The language of content NeatoOS writes for a sub-account and shows to its visitors: defaults (live chat title and greeting,
 * voice languages and sample text), the pages a website template creates, the chat window's labels. The web app's own texts follow
 * each person's language (web/src/i18n) and error answers the request's (core/app.ts) – this is about what gets *stored* or shown
 * to people who never pick a language.
 *
 * Order: the sub-account's setting (`settings.content_language`, Settings → Company) → `PGHL_CONTENT_LANGUAGE` for the whole
 * installation → the web app's language when the request comes from it in English (header x-pghl-lang) → German (the language
 * the code is written in). Docs: docs/self-hosting.md.
 */
export type ContentLang = 'de' | 'en';
export const CONTENT_LANGS: readonly ContentLang[] = ['de', 'en'];

export const isContentLang = (v: unknown): v is ContentLang => v === 'de' || v === 'en';

/** The installation's default (PGHL_CONTENT_LANGUAGE): "en", "en-US" … → en; "de", "de-DE" … → de; unset or other → null. */
export function installContentLang(env: Record<string, string | undefined> = process.env): ContentLang | null {
  const v = String(env.PGHL_CONTENT_LANGUAGE ?? '').trim().toLowerCase();
  return v.startsWith('en') ? 'en' : v.startsWith('de') ? 'de' : null;
}

export function contentLang(app: App, locationId?: string | null, req?: IncomingMessage): ContentLang {
  if (locationId) {
    const row = app.db.get<{ settings: string }>('SELECT settings FROM locations WHERE id = ?', locationId);
    try {
      const own = row ? JSON.parse(row.settings || '{}')?.content_language : undefined;
      if (isContentLang(own)) return own;
    } catch {
      /* unreadable settings: fall through to the installation's default */
    }
  }
  return installContentLang() ?? (dataLang(req) === 'en' ? 'en' : 'de');
}

/** A text in the content language: the German original, or its English version. */
export const inLang = (lang: ContentLang, de: string, en: string) => (lang === 'en' ? en : de);

/**
 * A stored text that is still the German default nobody changed reads in English when the content language is English (calendar
 * confirmation texts saved before the install was switched, for example). A text someone wrote stays exactly as written.
 */
export const storedDefault = (lang: ContentLang, text: string, de: string, en: string) => (lang === 'en' && text === de ? en : text);

/**
 * Swaps the fixed German parts of a page the code built (labels, buttons, messages – each with the quotes or tags around it, so
 * people's own texts are never touched) for their English versions. Used for the pages and scripts visitors see.
 */
export function swapParts(html: string, parts: readonly (readonly [string | RegExp, string])[]): string {
  let out = html;
  for (const [from, to] of parts) out = typeof from === 'string' ? out.split(from).join(to) : out.replace(from, to);
  return out;
}

/** The messages of the form scripts (server/assets/forms/*.js) in English. */
const FORM_SCRIPT_EN: readonly (readonly [string, string])[] = [
  ['Bitte ausfüllen.', 'Please fill this in.'],
  ['Bitte eine gültige E-Mail-Adresse angeben.', 'Please enter a valid email address.'],
  ['Bitte eine Zahl angeben.', 'Please enter a number.'],
  ['Mindestens ', 'At least '],
  ['Höchstens ', 'At most '],
  ['Fehler', 'Error'],
  [' ist größer als 5 MB', ' is larger than 5 MB'],
  ['Frage ', 'Question '],
  ['Schritt ', 'Step '],
  [' von ', ' of '],
  ['Absenden', 'Submit'],
  ['Weiter', 'Next'],
  ['Dein Ergebnis', 'Your result'],
  ['Bitte kurz die Sicherheitsprüfung abwarten.', 'Please wait a moment for the security check.'],
  ['Die Sicherheitsprüfung konnte nicht geladen werden. Bitte die Seite neu laden.', 'The security check could not be loaded. Please reload the page.'],
];

/** A public form (form-render.ts and its scripts in server/assets/forms) in English. */
export const FORM_PARTS_EN: readonly (readonly [string | RegExp, string])[] = [
  ['>Zurück<', '>Back<'],
  ['>Weiter<', '>Next<'],
  ['>Absenden<', '>Submit<'],
  ['>Bitte wählen…<', '>Please choose…<'],
  ['>Los geht’s<', '>Let’s go<'],
  ['Drücke <kbd>', 'Press <kbd>'],
  ['aria-label="Fortschritt"', 'aria-label="Progress"'],
  ['>Danke! Wir melden uns in Kürze.<', '>Thank you! We will get back to you shortly.<'],
  ['>Bitte JavaScript einschalten, um das Formular abzusenden.<', '>Please turn on JavaScript to submit the form.<'],
  ['>Sehr unwahrscheinlich<', '>Very unlikely<'],
  ['>Sehr wahrscheinlich<', '>Very likely<'],
  [/aria-label="(\d+) von (\d+) Sternen"/g, 'aria-label="$1 of $2 stars"'],
  [/ nach oben"/g, ' up"'],
  [/ nach unten"/g, ' down"'],
  ['aria-label="Unterschrift – mit Finger oder Maus zeichnen"', 'aria-label="Signature – draw with your finger or mouse"'],
  ['>Löschen<', '>Clear<'],
  ['<label>Von<', '<label>From<'],
  ['<label>Bis<', '<label>To<'],
  ['aria-label="Von"', 'aria-label="From"'],
  ['aria-label="Bis"', 'aria-label="To"'],
  ['>Bringe die Punkte mit den Pfeilen in deine Reihenfolge (oben = am wichtigsten).<', '>Use the arrows to put the items in your order (top = most important).<'],
  ['>Nach dem Absenden geht es weiter zur sicheren Zahlung über Stripe.<', '>After you submit, you will continue to secure payment with Stripe.<'],
  ['>Die Zahlung ist gerade nicht eingerichtet.<', '>Payment is not set up right now.<'],
  // the scripts' messages, in single quotes (source) and double quotes (the minified build)
  ...FORM_SCRIPT_EN.flatMap(([de, en]) => [[`'${de}'`, `'${en}'`] as const, [`"${de}"`, `"${en}"`] as const]),
];

/** A website page (site-render.ts, the blocks in site-blocks.ts and the modules that add blocks) in English. */
export const SITE_PARTS_EN: readonly (readonly [string | RegExp, string])[] = [
  ['>Zum Inhalt springen<', '>Skip to content<'],
  ['aria-label="Menü"', 'aria-label="Menu"'],
  ['aria-label="Hauptnavigation"', 'aria-label="Main navigation"'],
  ['aria-label="Website durchsuchen" placeholder="Suchen …"', 'aria-label="Search the website" placeholder="Search …"'],
  ['aria-label="Suchbegriff"', 'aria-label="Search term"'],
  ['>Suchen<', '>Search<'],
  ['>Suche<', '>Search<'],
  ['aria-label="Sprache"', 'aria-label="Language"'],
  ['aria-label="Rechtliches"', 'aria-label="Legal"'],
  ['>Cookie-Einstellungen<', '>Cookie settings<'],
  ['>Impressum<', '>Legal notice<'],
  ['>Datenschutz<', '>Privacy policy<'],
  ['>Widerruf<', '>Cancellation policy<'],
  ['>AGB<', '>Terms<'],
  ['>Barrierefreiheit<', '>Accessibility<'],
  ['>Jetzt starten<', '>Get started<'],
  ['aria-label="Zur Website"', 'aria-label="Visit website"'],
  ['title="Terminbuchung"', 'title="Appointment booking"'],
  ['aria-label="Beispiel-Formular"', 'aria-label="Example form"'],
  ['n">Vorname<', 'n">First name<'],
  ['e">E-Mail<', 'e">Email<'],
  ['>Vorschau – hier erscheint dein Formular.<', '>Preview – your form appears here.<'],
  ['<button type="button">Absenden</button></p></form>', '<button type="button">Submit</button></p></form>'],
  ['>Vorschau – hier erscheint dein Terminkalender.<', '>Preview – your booking calendar appears here.<'],
  ['>Vorschau – wähle im Block ein Produkt.<', '>Preview – choose a product in the block.<'],
  ['>Name, Beschreibung und Preis kommen aus deinem Produkt.<', '>Name, description and price come from your product.<'],
  ['>Informationen zum Widerrufsrecht<', '>Cancellation policy<'],
  ['>Formular wählen<', '>Choose a form<'],
  ['>Sammlung wählen<', '>Choose a collection<'],
  ['>Bild fehlt<', '>Image missing<'],
  ['>Video-URL fehlt<', '>Video URL missing<'],
  ['>Enddatum fehlt<', '>End date missing<'],
  ["[d,'Tage'],[h,'Std'],[m,'Min'],[s,'Sek']", "[d,'Days'],[h,'Hrs'],[m,'Min'],[s,'Sec']"],
];


export { fmtLocale } from './fmt-locale.js';
