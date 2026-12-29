import { Lightbulb, X } from 'lucide-react';
import { useState } from 'react';
import { useT } from './i18n';

/**
 * The "Start here" line under a page title (docs/navigation.md#start-here): what the page is for and the first step,
 * keyed by the page's address (/app/<key>). PageHead (ui.tsx) shows it on a page's main view only, not on a record
 * (/app/contacts/<id>). × hides it for that page in this browser; Help Center → "Show page tips again" brings all back.
 */
const TIPS: Record<string, string> = {
  agency: 'Öffne ein Projekt mit einem Klick auf seine Karte – neue Kunden legst du unter „Kunden, Tarife & Vorlagen“ an.',
  dashboard: 'Deine Zahlen für den gewählten Zeitraum. Den Zeitraum änderst du oben rechts, eigene Übersichten unter „Eigene Dashboards“.',
  boards: 'Klicke auf „Neues Board“ und ziehe Bausteine hinein – oder beschreibe das Board und lass es die KI bauen.',
  reports: 'Wähle links ein Dashboard oder klicke auf „+ Bericht“, um eine eigene Auswertung zu bauen.',
  workspace: 'Wähle links eine Unterhaltung, um zu lesen und zu antworten. E-Mail und SMS verbindest du unter Einstellungen → Kanäle.',
  conversations: 'Wähle links eine Unterhaltung, um zu lesen und zu antworten. E-Mail und SMS verbindest du unter Einstellungen → Kanäle.',
  contacts: 'Deine Kunden und Interessenten. Klicke auf „+ Kontakt“ oder hole eine Liste mit „Import“ (CSV) herein.',
  companies: 'Die Firmen, für die deine Kontakte arbeiten. Klicke auf „+ Firma“ oder importiere eine Liste.',
  calls: 'Richte unter „Einstellungen“ eine Telefonnummer ein und klicke dann bei einem Kontakt auf „Anrufen“ – Anrufe und Aufnahmen landen hier.',
  calendars: 'Deine Termine. Lege mit „+ Kalender“ einen Buchungskalender an und teile seinen Link, damit Kunden selbst buchen.',
  opportunities: 'Deals auf dem Weg durch deine Verkaufsphasen. Klicke auf „+ Opportunity“ und ziehe die Karten von Phase zu Phase.',
  sales: 'Fang mit Sequenzen an: „+ Neue Sequenz“ fasst bei neuen Kontakten automatisch nach.',
  objects: 'Klicke auf „+ Objekt“ für einen eigenen Datensatz-Typ, z. B. Fahrzeuge, und lege dann seine Eigenschaften an.',
  tasks: 'Deine Aufgaben. Schreib eine Aufgabe ins Feld, wähle ein Datum und klicke auf „Hinzufügen“.',
  project: 'Fülle das Profil dieses Unterkontos aus – Status, Website und Ziele – und klicke auf „Speichern“.',
  pm: 'Klicke auf „+ Neues Projekt“ und lege dann Aufgaben, Termine und Zuständige an.',
  time: 'Starte den Timer bei einer Aufgabe oder trage Zeit nachträglich mit „Zeit nachtragen“ ein.',
  office: 'Klicke auf „Dokument“, „Tabelle“ oder „Präsentation“ für eine neue Datei – oder lade eine vorhandene hoch.',
  canvas: 'Klicke auf „Neues Board“ – leer, mit einer Vorlage oder lass die KI etwas zeichnen.',
  library: 'Zieh Dateien hierher oder lade sie hoch. Logo und Farben legst du einmal im Markenkit fest.',
  campaigns: 'Klicke auf „+ Kampagne“, wähle E-Mail, SMS oder WhatsApp, dann die Empfänger – und sende sofort oder geplant.',
  workflows: 'Klicke auf „+ Workflow“ oder „Mit KI erstellen“: wähle einen Auslöser (z. B. Formular gesendet) und füge die Schritte hinzu.',
  social: 'Verbinde zuerst deine Social-Media-Konten, dann planst du Beiträge im Kalender.',
  ads: 'Verbinde zuerst dein Meta- oder Google-Werbekonto. Neue Kampagnen starten pausiert, bis du sie einschaltest.',
  'comment-dm': 'Klicke auf „Neue Regel“: wähle das Stichwort, das Leute kommentieren, dann die Antwort und den Link, den sie bekommen.',
  'lead-scoring': 'Klicke auf „+ Modell“ und vergib Punkte für das, was zählt – z. B. +10 für eine geöffnete E-Mail.',
  attribution: 'Wähle einen Zeitraum und sieh, welche Quellen Leads und Umsatz bringen. UTM-Links erstellst du unter „Tracking & Werbekonten“.',
  visibility: 'Verbinde Google mit dem Button rechts – dann ersetzen deine echten Zahlen die Beispielwerte.',
  webinars: 'Klicke auf „Neues Webinar“, lade das Video hoch und wähle die Termine.',
  'video-studio': 'Verbinde einmal den Video-Dienst und lade ein langes Video hoch – die fertigen Clips erscheinen hier zur Prüfung.',
  'ki-studio': 'Verbinde zuerst einen KI-Anbieter (Einstellungen → KI-Anbieter) und beschreibe dann links, was du brauchst.',
  funnels: 'Klicke auf „Neue Website erstellen“, um mit KI oder einer Vorlage zu bauen – oder hole mit „Website kopieren“ eine bestehende Seite herein.',
  'ai-agents': 'Klicke auf „KI-Agent erstellen“, gib ihm die Fakten zu deinem Geschäft, teste ihn und setze ihn auf deine Website.',
  'ai-studio': 'Klicke auf „Neues Projekt“ und beschreibe die App in einfachen Worten – oder starte mit einer der fertigen Ideen unten.',
  forms: 'Nimm unter „Vorlagen“ ein fertiges Formular oder starte leer mit „+ Formular“ – dann teilst du den Link oder baust es in deine Website ein.',
  courses: 'Klicke auf „+ Neuer Kurs“ (oder „Mit KI erstellen“), füge Lektionen hinzu und lege fest, wer Zugang bekommt.',
  quizzes: 'Quizze gehören zu Kursen: öffne unter „Kurse“ eine Lektion und füge dort ein Quiz hinzu.',
  community: 'Klicke auf „+ Neue Gruppe“ und lade Mitglieder ein – sie schreiben Beiträge und sehen deine Events im Mitgliederbereich.',
  tickets: 'Lege mit „+ Ticket“ eine Anfrage von Hand an – E-Mails und Chats an deine Support-Adresse landen ebenfalls hier.',
  'help-center': 'Schreib mit „+ Artikel“ deinen ersten Hilfeartikel. Schalte das öffentliche Hilfe-Center ein, sobald ein paar Artikel da sind.',
  surveys: 'Schalte die Zufriedenheitsumfrage unter Einstellungen → Service → Zufriedenheit ein – die Antworten erscheinen hier.',
  reviews: 'Bitte einen Kunden mit „+ Anfrage senden“ um eine Google-Bewertung. Unter „Einstellungen“ steht dein Bewertungslink.',
  invoices: 'Klicke auf „+ Rechnung“. Damit Kunden online zahlen können, richte zuerst „Online-Zahlung einrichten“ ein.',
  contracts: 'Klicke auf „+ Vertrag“, füge den Text ein und sende ihn – der Kunde unterschreibt online.',
  products: 'Lege mit „+ Produkt“ eine Leistung mit Preis an – du nutzt sie dann in Rechnungen und Angeboten.',
  shop: 'Lege unter „Produkte“ deine Artikel an, stell unter „Einstellungen“ den Versand ein und schalte den Shop dann ein.',
  'gift-cards': 'Erstelle mit „Gutschein ausstellen“ einen Gutschein von Hand oder verkaufe Gutscheine als Produkt im Online-Shop.',
  'payment-plans': 'Klicke auf „Neuer Ratenplan“, damit Kunden ein Produkt in Raten bezahlen können.',
  dunning: 'Hier ist nichts zu tun, bis eine Zahlung fehlschlägt – dann laufen die Erinnerungen von hier aus automatisch.',
  sepa: 'Trage zuerst unter „Einstellungen“ Gläubiger-ID und IBAN ein und hol dann ein Mandat von einem Kunden ein.',
  affiliates: 'Lege zuerst ein Partnerprogramm an (Provision und Cookie-Dauer) und lade dann Partner ein.',
  calc: 'Ändere die Zahlen in der Tabelle – das Ergebnis rechnet sofort neu. Mit „Als Szenario speichern“ hebst du eine Variante auf.',
  profit: 'Erfasse Zeit oder Kosten in deinen Projekten – die Marge je Projekt und Kunde erscheint dann hier.',
  accounting: 'Wähle Kontenrahmen und Steuerart, klicke auf „Einrichten“ und lade dann Belege hoch.',
  inventory: 'Klicke auf „Artikel anlegen“ und trag Bestand und Mindestmenge ein – du wirst gewarnt, wenn es knapp wird.',
  personal: 'Lege unter „Mitarbeiter“ dein Team an – danach verwaltest du hier Abwesenheiten, Urlaub und Checklisten.',
  agents: 'Nimm eine Vorlage, z. B. einen Vertriebs-Assistenten, oder erstelle einen eigenen – er fragt immer, bevor er etwas ändert.',
  werkstatt: 'Klicke auf „Bauen lassen“ und beschreibe, was die App für dich können soll.',
  marktplatz: 'Stöbere in den Plugins, probiere eines mit Beispieldaten aus und installiere es für dieses Unterkonto.',
  apps: 'Such die App, die du nutzt (z. B. Stripe), und klicke auf „Einrichten“. Verbundene Apps zeigen „Bereit“.',
  umzug: 'Wähle das Tool, von dem du kommst, verbinde es, prüfe die Vorschau und starte dann den Umzug.',
  help: 'Tippe deine Frage ins Suchfeld oder frag den KI-Assistenten.',
  academy: 'Klicke auf eine Tour, um sie zu starten – sie führt dich Schritt für Schritt durch die echten Seiten.',
  trash: 'Klicke neben einem versehentlich gelöschten Eintrag auf „Wiederherstellen“. Nach 30 Tagen wird er endgültig gelöscht.',
  settings: 'Fang bei „Firma“ an: Name, Adresse und Zeitzone. Alles Weitere findest du im Menü links.',
};

const KEY = 'pghl.tips.hidden';
function hidden(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** How many pages have their tip hidden – Help Center offers to show them again. */
export const hiddenTipCount = () => hidden().length;
export function showAllTips() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* private mode: nothing was stored */
  }
}

/** `route`: useRoute() of the page; only a page's own address (one segment) has a tip. */
export function PageTip({ route }: { route: string[] }) {
  const t = useT('shell');
  const key = route.length === 1 ? route[0] : '';
  const [gone, setGone] = useState(() => hidden());
  const text = TIPS[key];
  if (!text || gone.includes(key)) return null;
  const hide = () => {
    const next = [...new Set([...hidden(), key])];
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      /* private mode: hidden until the page reloads */
    }
    setGone(next);
  };
  return (
    <p className="page-tip">
      <Lightbulb size={15} aria-hidden />
      <span>
        <b>{t('Hier starten:')}</b> {t(text)}
      </span>
      <button type="button" className="page-tip-x" onClick={hide} title={t('Tipp ausblenden')} aria-label={t('Tipp ausblenden')}>
        <X size={14} />
      </button>
    </p>
  );
}
