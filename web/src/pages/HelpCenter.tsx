import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { useLocale, useT } from '../i18n';
import { Icon, type IconName } from '../icons';
import { useSession } from '../session';
import { Empty, PageHead, Spinner, navigate, toast, useLoad } from '../ui';
import { hiddenTipCount, showAllTips } from '../page-tips';
import { DocViewer } from '../tour/docs';
import { slug } from '../tour/slug';
import './help-center.css';

type Guide = { name: string; title: string; summary: string; sections: string[] };
type Topic = { id: string; label: string; icon: IconName; blurb: string; guides: Guide[] };
type Hit = { guide: string; title: string; section: string | null; category: string; snippet: string };

/** The guides as one searchable knowledge base (docs/help-center.md); `help/<guide>` reads one inside the app. */
export function HelpCenter({ path = [] }: { path?: string[] }) {
  if (path[0]) return <DocViewer name={path[0]} back="help" />;
  return <Overview />;
}

const open = (guide: string, section?: string | null) => navigate(`help/${guide}${section ? `#${slug(section)}` : ''}`);
const askAssistant = (prompt: string) => window.dispatchEvent(new CustomEvent('pghl:agent', { detail: { prompt } }));

function Overview() {
  const t = useT('helpcenter');
  const locale = useLocale();
  const session = useSession();
  const [q, setQ] = useState(() => new URLSearchParams(location.search).get('q') ?? '');
  const [query, setQuery] = useState(q);
  const [tipsHidden, setTipsHidden] = useState(hiddenTipCount);
  const [openTopic, setOpenTopic] = useState<string | null>(null);
  // the topic names live here (translated), the guides come from the server in the reader's language
  const TOPICS: Record<string, [string, string]> = {
    start: [t('Erste Schritte'), t('Die App kennenlernen, installieren und dein Profil einrichten')],
    ai: [t('KI-Assistent & Agenten'), t('Der Assistent, Chat- und Telefon-Agenten, KI-Bilder und -Videos')],
    team: [t('Team-Chat & Meetings'), t('Chatten, Videoanrufe, Meetings planen, Wiki und Whiteboard')],
    conversations: [t('Nachrichten & Kanäle'), t('Posteingang, E-Mail, SMS, WhatsApp, Instagram und Telefon')],
    crm: [t('Kontakte, Verkauf & Termine'), t('Kontakte, Deals, Projekte, Kalender und Buchungen')],
    marketing: [t('Marketing & Websites'), t('E-Mail-Kampagnen, Websites, Formulare, Social Media und Anzeigen')],
    money: [t('Rechnungen & Zahlungen'), t('Rechnungen, Zahlungen, Online-Shop und Mahnungen')],
    service: [t('Kundenservice & Kurse'), t('Tickets, Hilfe-Center für deine Kunden, Kurse, Community und Berichte')],
    agency: [t('Agentur & Einrichtung'), t('Sub-Accounts verkaufen, Anmeldung, Integrationen, Aussehen und Datensicherung')],
  };
  const SUGGEST = [t('Videoanruf starten'), t('Meeting planen'), t('E-Mail-Versand einrichten'), t('Kontakte importieren'), t('Website erstellen'), t('Rechnung schreiben')];

  const topics = useLoad(() => api.get<Topic[]>(`/api/help/center?lang=${locale}`), [locale]);
  // search a moment after the last key, and keep the address shareable (?q=)
  useEffect(() => {
    const h = setTimeout(() => {
      setQuery(q.trim());
      history.replaceState(null, '', q.trim() ? `?q=${encodeURIComponent(q.trim())}` : location.pathname);
    }, 250);
    return () => clearTimeout(h);
  }, [q]);
  const hits = useLoad(() => (query ? api.get<{ results: Hit[] }>(`/api/help/search?lang=${locale}&q=${encodeURIComponent(query)}`) : Promise.resolve({ results: [] as Hit[] })), [query, locale]);
  const titleOf = useMemo(() => new Map((topics.data ?? []).map((x) => [x.id, TOPICS[x.id]?.[0] ?? x.label])), [topics.data, locale]);
  const guideCount = (topics.data ?? []).reduce((n, x) => n + x.guides.length, 0);

  return (
    <div className="hc">
      <PageHead title={t('Hilfe-Center')} sub={t('Anleitungen zu jedem Bereich der App – durchsuchen, lesen oder den KI-Assistenten fragen.')}>
        {tipsHidden > 0 && (
          <button
            className="btn secondary"
            onClick={() => {
              showAllTips();
              setTipsHidden(0);
              toast(t('Die „Hier starten“-Tipps sind auf allen Seiten wieder sichtbar.'));
            }}
          >
            {t('Seitentipps wieder anzeigen')}
          </button>
        )}
      </PageHead>

      <section className="hc-hero card" data-tour="help-center-search">
        <h2>{t('Wobei können wir helfen?')}</h2>
        <label className="hc-search">
          <Icon name="search" size={20} />
          <input autoFocus type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Frage oder Stichwort eingeben …')} aria-label={t('Hilfe durchsuchen')} />
          {q && (
            <button className="icon-btn" onClick={() => setQ('')} aria-label={t('Suche leeren')}>
              ✕
            </button>
          )}
        </label>
        <div className="hc-chips">
          <span className="small">{t('Beliebt:')}</span>
          {SUGGEST.map((s) => (
            <button key={s} className="hc-chip" onClick={() => setQ(s)}>
              {s}
            </button>
          ))}
        </div>
      </section>

      {query ? (
        <section className="hc-results" aria-live="polite">
          {hits.loading && !hits.data?.results.length ? (
            <Spinner />
          ) : hits.data?.results.length ? (
            <>
              <p className="muted small">{t('{n} passende Abschnitte für „{q}“', { n: hits.data.results.length, q: query })}</p>
              {hits.data.results.map((h) => (
                <button key={`${h.guide}#${h.section}`} className="hc-hit card" onClick={() => open(h.guide, h.section)}>
                  <span className="hc-hit-path">
                    {titleOf.get(h.category) ?? ''} › {h.title}
                  </span>
                  <strong>{h.section ?? h.title}</strong>
                  <span className="hc-hit-snip">{h.snippet}</span>
                </button>
              ))}
            </>
          ) : (
            <Empty>{t('Dazu haben wir keine Anleitung gefunden. Versuch ein anderes Wort – oder frag den Assistenten.')}</Empty>
          )}
          <AskCard q={query} />
        </section>
      ) : topics.error ? (
        <Empty>{topics.error}</Empty>
      ) : !topics.data ? (
        <Spinner />
      ) : (
        <>
          <div className="hc-ways">
            <button className="hc-way card" onClick={() => askAssistant('')}>
              <Icon name="sparkles" size={22} />
              <span>
                <strong>{t('KI-Assistent fragen')}</strong>
                <small>{t('Antwortet sofort aus diesen Anleitungen und sieht, auf welcher Seite du bist.')}</small>
              </span>
            </button>
            <button className="hc-way card" onClick={() => navigate('academy')}>
              <Icon name="play" size={22} />
              <span>
                <strong>{t('Geführte Touren')}</strong>
                <small>{t('Die App zeigt dir Schritt für Schritt, wo du klicken musst.')}</small>
              </span>
            </button>
            <button className="hc-way card" onClick={() => navigate('academy/handbuch')}>
              <Icon name="printer" size={22} />
              <span>
                <strong>{t('Handbuch')}</strong>
                <small>{t('Alles in einem Dokument – zum Lesen oder Drucken.')}</small>
              </span>
            </button>
          </div>

          <div className="hc-h">
            <h2>{t('Themen')}</h2>
            <span className="muted small">{t('{n} Anleitungen', { n: guideCount })}</span>
          </div>
          <div className="hc-topics">
            {topics.data.map((x) => {
              const [label, blurb] = TOPICS[x.id] ?? [x.label, x.blurb];
              const all = openTopic === x.id;
              const list = all ? x.guides : x.guides.slice(0, 4);
              return (
                <section key={x.id} className="hc-topic card" data-tour={`help-topic-${x.id}`}>
                  <header>
                    <span className="hc-topic-ico">
                      <Icon name={x.icon} size={20} />
                    </span>
                    <span>
                      <h3>{label}</h3>
                      <small className="muted">{blurb}</small>
                    </span>
                  </header>
                  <ul>
                    {list.map((g) => (
                      <li key={g.name}>
                        <button onClick={() => open(g.name)} title={g.summary}>
                          <Icon name="doc" size={14} />
                          <span>{g.title}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  {x.guides.length > 4 && (
                    <button className="hc-more" onClick={() => setOpenTopic(all ? null : x.id)}>
                      {all ? t('Weniger anzeigen') : t('Alle {n} anzeigen', { n: x.guides.length })}
                    </button>
                  )}
                </section>
              );
            })}
          </div>
          {session.user.role === 'admin' && <p className="muted small hc-note">{t('Deine Kunden sehen hier dieselben Anleitungen – ohne das Thema „Agentur & Einrichtung“.')}</p>}
          <AskCard q="" />
        </>
      )}
    </div>
  );
}

function AskCard({ q }: { q: string }) {
  const t = useT('helpcenter');
  return (
    <div className="hc-ask card">
      <Icon name="sparkles" size={20} />
      <span className="grow">
        <strong>{t('Nicht gefunden, was du suchst?')}</strong>
        <small className="muted">{t('Der KI-Assistent kennt alle Anleitungen und sieht, auf welcher Seite du bist.')}</small>
      </span>
      <button className="btn" onClick={() => askAssistant(q ? t('Wie mache ich das: {q}', { q }) : '')}>
        {t('Assistenten fragen')}
      </button>
    </div>
  );
}
