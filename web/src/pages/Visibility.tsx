import { useEffect, useState, type ReactElement } from 'react';
import { CircleCheck, Globe, Info, MapPin, RefreshCw, Search, Star, TriangleAlert } from 'lucide-react';
import { api, dt } from '../api';
import { useT } from '../i18n';
import { Badge, Empty, Field, Input, PageHead, Select, Spinner, Tabs, Textarea, act, navigate, useLoad } from '../ui';
import './visibility.css';

/**
 * Visibility (Sichtbarkeit): one score for how easily the business is found – the Google Maps rank grid, the Google
 * rating and the website check – with the next moves. Server: server/modules/visibility.ts. Until Google is connected
 * (Settings → Reviews) the page shows a sample report, clearly labelled as made up. docs/visibility.md.
 */
type Tab = 'overview' | 'maps' | 'website' | 'searches';
const TABS: Tab[] = ['overview', 'maps', 'website', 'searches'];

type Point = { lat: number; lng: number; rank: number };
type Stats = { avg: number | null; top3: number; top10: number; found: number };
type Leader = { place_id: string; name: string; me: boolean; top3: number; avg: number | null; rating: number | null; reviews: number | null };
type Scan = { id: string; keyword: string; size: number; spacing_km: number; points: Point[]; leaders: Leader[]; stats: Stats; created_at: string; history: { date: string; top3: number; avg: number | null }[] };
type Issue = { level: 'error' | 'warning' | 'info'; message: string; hint?: string };
type Move = { id: string; impact: 'high' | 'medium'; action: string; n?: number; keyword?: string };
type Report = {
  sample: boolean;
  configured: boolean;
  business: { name: string; address: string; rating: number | null; total: number | null };
  settings: { keywords: string[]; grid_size: number; spacing_km: number; website: string };
  scans: Scan[];
  website: { url: string; score: number; errors: number; warnings: number; checked_at: string; issues: Issue[] } | null;
  parts: { maps: number | null; reviews: number | null; website: number | null };
  score: number | null;
  moves: Move[];
};
type TFn = (s: string, v?: Record<string, string | number>) => string;

export function Visibility({ tab: initial }: { tab?: string }) {
  const t = useT('visibility');
  const [tab, setTab] = useState<Tab>(TABS.includes(initial as Tab) ? (initial as Tab) : 'overview');
  const { data, loading, error, setData } = useLoad(() => api.get<Report>('/api/visibility'));
  const [busy, setBusy] = useState('');
  const go = (v: string) => {
    setTab(v as Tab);
    navigate(`visibility/${v}`);
  };
  const scan = async (keyword?: string) => {
    setBusy('scan');
    const r = await act(() => api.post<Report>('/api/visibility/scan', keyword ? { keyword } : {}), t('Raster aktualisiert'));
    setBusy('');
    if (r) setData(r);
  };
  const checkSite = async () => {
    setBusy('site');
    const r = await act(() => api.post<Report>('/api/visibility/website-check', {}), t('Website geprüft'));
    setBusy('');
    if (r) setData(r);
  };
  const run = (m: Move) => {
    if (m.action === 'scan') return void (data?.configured ? scan(m.keyword) : go('maps'));
    if (m.action === 'website-check') return void (data?.sample ? go('website') : checkSite());
    if ((TABS as string[]).includes(m.action)) return go(m.action);
    navigate(m.action);
  };

  return (
    <div className="vis-page">
      <PageHead title={t('Sichtbarkeit')} sub={t('Wie leicht dich Kunden bei Google finden – und was als Nächstes hilft.')} />
      <Tabs
        value={tab}
        onChange={go}
        tabs={[
          ['overview', t('Übersicht')],
          ['maps', t('Google Maps')],
          ['website', t('Website')],
          ['searches', t('Suchen')],
        ]}
      />
      {loading && !data ? (
        <Spinner />
      ) : error || !data ? (
        <Empty>{error || t('Konnte nicht laden')}</Empty>
      ) : (
        <div className="vis-body" data-tour={`visibility-${tab}`}>
          {data.sample && <SampleBanner />}
          {tab === 'overview' && <Overview r={data} onMove={run} />}
          {tab === 'maps' && <Maps r={data} busy={busy === 'scan'} onScan={scan} />}
          {tab === 'website' && <WebsiteTab r={data} busy={busy === 'site'} onCheck={checkSite} />}
          {tab === 'searches' && <Searches r={data} onSaved={setData} />}
        </div>
      )}
    </div>
  );
}

function SampleBanner() {
  const t = useT('visibility');
  return (
    <div className="vis-sample" role="note">
      <Info size={18} />
      <div className="grow">
        <strong>{t('Beispielbericht – alle Zahlen sind erfunden.')}</strong>{' '}
        {t('So sieht dein Bericht aus, sobald dein Google-Eintrag verbunden ist. Dafür reichen der Places-API-Schlüssel und die Place ID aus den Bewertungs-Einstellungen.')}
      </div>
      <button className="btn primary" onClick={() => navigate('settings/reviews')}>
        {t('Google verbinden')}
      </button>
    </div>
  );
}

// --- Overview ---------------------------------------------------------------------------------------------------

const band = (v: number | null) => (v == null ? 'none' : v >= 70 ? 'good' : v >= 40 ? 'mid' : 'low');

function ScoreRing({ value, label }: { value: number | null; label: string }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const v = value ?? 0;
  return (
    <figure className={`vis-ring ${band(value)}`} aria-label={`${label}: ${value ?? '–'} / 100`}>
      <svg viewBox="0 0 120 120" width="132" height="132" aria-hidden="true">
        <circle cx="60" cy="60" r={r} className="track" />
        <circle cx="60" cy="60" r={r} className="arc" strokeDasharray={`${(c * v) / 100} ${c}`} transform="rotate(-90 60 60)" />
      </svg>
      <div className="vis-ring-num">
        <strong>{value ?? '–'}</strong>
        <span>/ 100</span>
      </div>
      <figcaption>{label}</figcaption>
    </figure>
  );
}

function Overview({ r, onMove }: { r: Report; onMove: (m: Move) => void }) {
  const t = useT('visibility');
  const main = r.scans[0];
  const parts: { key: string; icon: ReactElement; label: string; value: number | null; line: string }[] = [
    {
      key: 'maps',
      icon: <MapPin size={16} />,
      label: t('Google Maps'),
      value: r.parts.maps,
      line: main ? t('In {n} % der Gegend unter den ersten 3', { n: main.stats.top3 }) : t('Noch kein Raster'),
    },
    {
      key: 'reviews',
      icon: <Star size={16} />,
      label: t('Bewertungen'),
      value: r.parts.reviews,
      line: r.business.rating != null ? t('{rating} Sterne aus {total} Bewertungen', { rating: r.business.rating.toFixed(1), total: r.business.total ?? 0 }) : t('Noch keine Google-Bewertungen'),
    },
    {
      key: 'website',
      icon: <Globe size={16} />,
      label: t('Website'),
      value: r.parts.website,
      line: r.website ? t('{e} Fehler, {w} Hinweise', { e: r.website.errors, w: r.website.warnings }) : t('Noch nicht geprüft'),
    },
  ];
  const verdict =
    r.score == null
      ? r.configured
        ? t('Miss dein erstes Raster bei Google Maps, dann rechnen wir deinen Wert aus.')
        : t('Verbinde Google und füge eine Suche hinzu, dann rechnen wir deinen Wert aus.')
      : r.score >= 70
        ? t('Du wirst gut gefunden. Bleib dran, damit es so bleibt.')
        : r.score >= 40
          ? t('Ordentlich, aber Mitbewerber werden in Teilen deiner Gegend öfter gesehen.')
          : t('Viele Kunden in deiner Gegend sehen dich noch nicht. Die Schritte unten helfen am meisten.');
  return (
    <>
      <section className="card vis-hero">
        <ScoreRing value={r.score} label={t('Sichtbarkeit')} />
        <div className="vis-hero-txt">
          <h2>{r.business.name || t('Dein Unternehmen')}</h2>
          {r.business.address && <p className="muted">{r.business.address}</p>}
          <p>{verdict}</p>
          <p className="muted small">{t('Google Maps zählt zur Hälfte, Bewertungen und Website je zu einem Viertel.')}</p>
        </div>
      </section>
      <div className="vis-parts">
        {parts.map((p) => (
          <section key={p.key} className={`card vis-part ${band(p.value)}`}>
            <div className="vis-part-head">
              {p.icon}
              <span>{p.label}</span>
            </div>
            <div className="vis-part-num">
              <strong>{p.value ?? '–'}</strong>
              <span className="muted">/ 100</span>
            </div>
            <div className="vis-meter" aria-hidden="true">
              <i style={{ width: `${p.value ?? 0}%` }} />
            </div>
            <p className="muted small">{p.line}</p>
          </section>
        ))}
      </div>
      <section className="card">
        <h3 className="vis-h3">{t('Hier anfangen')}</h3>
        {r.moves.length ? (
          <ol className="vis-moves">
            {r.moves.map((m, i) => (
              <li key={m.id + i}>
                <Badge tone={m.impact === 'high' ? 'red' : 'yellow'}>{m.impact === 'high' ? t('Wichtig') : t('Hilft')}</Badge>
                <div className="grow">
                  <strong>{moveTitle(t, m)}</strong>
                  <div className="muted small">{moveText(t, m)}</div>
                </div>
                <button className="btn" onClick={() => onMove(m)}>
                  {moveButton(t, m)}
                </button>
              </li>
            ))}
          </ol>
        ) : (
          <p className="muted">
            <CircleCheck size={16} /> {t('Gerade nichts zu tun – schau nach dem nächsten Raster wieder rein.')}
          </p>
        )}
      </section>
    </>
  );
}

function moveTitle(t: TFn, m: Move) {
  switch (m.id) {
    case 'connect-google':
      return t('Google-Eintrag verbinden');
    case 'add-searches':
      return t('Suchen festlegen, unter denen du gefunden werden willst');
    case 'add-website':
      return t('Website-Adresse eintragen');
    case 'run-scan':
      return t('Erstes Raster für „{k}“ starten', { k: m.keyword ?? '' });
    case 'profile-keywords':
      return t('Bei „{k}“ öfter unter die ersten 3 kommen', { k: m.keyword ?? '' });
    case 'reviews':
      return t('Mehr Google-Bewertungen sammeln');
    case 'website-check':
      return t('Website prüfen');
    case 'website-fix':
      return t('{n} Fehler auf der Website beheben', { n: m.n ?? 0 });
    case 'rescan':
      return t('Raster neu messen');
    default:
      return m.id;
  }
}
function moveText(t: TFn, m: Move) {
  switch (m.id) {
    case 'connect-google':
      return t('Ohne Google-Eintrag kann niemand messen, wo du auf der Karte stehst.');
    case 'add-searches':
      return t('Zum Beispiel „Elektriker in der Nähe“ – so wie deine Kunden suchen.');
    case 'add-website':
      return t('Dann prüfen wir Titel, Beschreibung, Bilder und Ladezeit.');
    case 'run-scan':
      return t('Zeigt, wo du in deiner Gegend auf der Karte erscheinst.');
    case 'profile-keywords':
      return t('Nur in {n} % der Gegend vorn. Nimm das Suchwort in Beschreibung, Leistungen und Beiträge deines Google-Profils auf und bitte Kunden, es in Bewertungen zu nennen.', { n: m.n ?? 0 });
    case 'reviews':
      return t('Bewertungen zählen bei Google für die Karte besonders viel. Schick zufriedenen Kunden eine Bitte um Bewertung.');
    case 'website-check':
      return t('Eine schnelle Prüfung findet, was Google auf deiner Seite stört.');
    case 'website-fix':
      return t('Jeder Fehler kostet Punkte – die Liste sagt, was genau zu tun ist.');
    case 'rescan':
      return t('Das letzte Raster ist über einen Monat alt.');
    default:
      return '';
  }
}
function moveButton(t: TFn, m: Move) {
  switch (m.action) {
    case 'scan':
      return t('Messen');
    case 'website-check':
      return t('Prüfen');
    case 'reviews':
      return t('Bewertungen öffnen');
    case 'settings/reviews':
      return t('Verbinden');
    default:
      return t('Öffnen');
  }
}

// --- Google Maps: the rank grid ------------------------------------------------------------------------------------

const rankClass = (rank: number) => (rank >= 1 && rank <= 3 ? 'r-top' : rank >= 4 && rank <= 10 ? 'r-mid' : rank >= 11 && rank <= 20 ? 'r-low' : 'r-none');

function RankGrid({ scan }: { scan: Scan }) {
  const t = useT('visibility');
  const n = scan.size;
  const cell = 56;
  const pad = 10;
  const size = n * cell + pad * 2;
  const mid = Math.floor((n * n) / 2);
  return (
    <svg className="vis-grid" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={t('Platz bei Google Maps an {n} Punkten rund um dein Geschäft', { n: n * n })}>
      <defs>
        <pattern id="vis-streets" width="28" height="28" patternUnits="userSpaceOnUse">
          <path d="M0 14h28M14 0v28" className="street" />
        </pattern>
      </defs>
      <rect x="0" y="0" width={size} height={size} rx="14" className="map" />
      <rect x="0" y="0" width={size} height={size} rx="14" fill="url(#vis-streets)" />
      {scan.points.map((p, i) => {
        const x = pad + (i % n) * cell + cell / 2;
        const y = pad + Math.floor(i / n) * cell + cell / 2;
        const found = p.rank >= 1 && p.rank <= 20;
        return (
          <g key={i} className={`pt ${rankClass(p.rank)}${i === mid ? ' me' : ''}`}>
            <title>{found ? t('Platz {r} an diesem Punkt', { r: p.rank }) : t('An diesem Punkt nicht unter den ersten 20')}</title>
            <circle cx={x} cy={y} r={cell / 2 - 6} />
            <text x={x} y={y} dy="0.35em" textAnchor="middle">
              {found ? p.rank : '20+'}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function Trend({ history }: { history: Scan['history'] }) {
  const t = useT('visibility');
  if (history.length < 2) return <p className="muted small">{t('Der Verlauf erscheint ab dem zweiten Raster.')}</p>;
  const w = 520;
  const h = 110;
  const x = (i: number) => 8 + (i * (w - 16)) / (history.length - 1);
  const y = (v: number) => h - 10 - (v / 100) * (h - 20);
  const d = history.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.top3).toFixed(1)}`).join(' ');
  const last = history[history.length - 1];
  return (
    <svg className="vis-trend" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={t('Anteil unter den ersten 3 über die Zeit')}>
      <line x1="8" x2={w - 8} y1={y(0)} y2={y(0)} className="base" />
      <line x1="8" x2={w - 8} y1={y(50)} y2={y(50)} className="grid" />
      <path d={d} className="line" />
      {history.map((p, i) => (
        <g key={i}>
          <title>{`${dt(p.date)}: ${p.top3} %`}</title>
          <circle cx={x(i)} cy={y(p.top3)} r="9" className="hit" />
          <circle cx={x(i)} cy={y(p.top3)} r="4" className="dot" />
        </g>
      ))}
      <text x={w - 8} y={y(last.top3) - 10} textAnchor="end" className="lbl">
        {last.top3} %
      </text>
    </svg>
  );
}

function Maps({ r, busy, onScan }: { r: Report; busy: boolean; onScan: (k?: string) => void }) {
  const t = useT('visibility');
  const keywords = r.sample ? r.scans.map((s) => s.keyword) : r.settings.keywords;
  const [kw, setKw] = useState(r.scans[0]?.keyword ?? keywords[0] ?? '');
  useEffect(() => {
    if (!keywords.includes(kw)) setKw(r.scans[0]?.keyword ?? keywords[0] ?? '');
  }, [r]);
  const scan = r.scans.find((s) => s.keyword === kw);
  if (!keywords.length)
    return (
      <Empty
        action={
          <button className="btn primary" onClick={() => navigate('visibility/searches')}>
            {t('Suche hinzufügen')}
          </button>
        }
      >
        {t('Noch keine Suche. Lege fest, unter welchen Wörtern du gefunden werden willst.')}
      </Empty>
    );
  const points = r.settings.grid_size ** 2;
  return (
    <>
      <div className="vis-bar">
        <div className="vis-chips" role="tablist" aria-label={t('Suche')}>
          {keywords.map((k) => (
            <button key={k} role="tab" aria-selected={k === kw} className={`vis-chip${k === kw ? ' on' : ''}`} onClick={() => setKw(k)}>
              <Search size={13} /> {k}
            </button>
          ))}
        </div>
        {!r.sample && (
          <button className="btn primary" disabled={busy || !kw} onClick={() => onScan(kw)} title={t('Fragt Google an {n} Punkten rund um dein Geschäft', { n: points })}>
            <RefreshCw size={15} className={busy ? 'spin' : undefined} /> {busy ? t('Misst …') : scan ? t('Neu messen') : t('Jetzt messen')}
          </button>
        )}
      </div>
      {!scan ? (
        <Empty>{t('Für „{k}“ gibt es noch kein Raster. Mit „Jetzt messen“ fragt NeatoOS Google an {n} Punkten rund um dein Geschäft.', { k: kw, n: points })}</Empty>
      ) : (
        <div className="vis-maps">
          <section className="card vis-map-card">
            <div className="vis-map-head">
              <h3 className="vis-h3">
                <Search size={15} /> {scan.keyword}
              </h3>
              <span className="muted small">
                {t('{n}×{n} Punkte, {km} km Abstand', { n: scan.size, km: scan.spacing_km })} · {dt(scan.created_at)}
              </span>
            </div>
            <RankGrid scan={scan} />
            <ul className="vis-legend">
              <li>
                <i className="r-top" /> {t('Platz 1–3')}
              </li>
              <li>
                <i className="r-mid" /> {t('Platz 4–10')}
              </li>
              <li>
                <i className="r-low" /> {t('Platz 11–20')}
              </li>
              <li>
                <i className="r-none" /> {t('Nicht unter den ersten 20')}
              </li>
            </ul>
            <p className="muted small">{t('Die Mitte ist dein Geschäft. Jeder Kreis zeigt deinen Platz, wenn jemand an dieser Stelle sucht.')}</p>
          </section>
          <div className="vis-side">
            <section className="card vis-stats">
              <div>
                <strong>{scan.stats.top3} %</strong>
                <span className="muted small">{t('unter den ersten 3')}</span>
              </div>
              <div>
                <strong>{scan.stats.top10} %</strong>
                <span className="muted small">{t('unter den ersten 10')}</span>
              </div>
              <div>
                <strong>{scan.stats.avg ?? '–'}</strong>
                <span className="muted small">{t('Ø Platz')}</span>
              </div>
            </section>
            <section className="card">
              <h3 className="vis-h3">{t('Verlauf')}</h3>
              <Trend history={scan.history} />
            </section>
            <section className="card">
              <h3 className="vis-h3">{t('Wer in deiner Gegend vorn liegt')}</h3>
              <table className="t vis-leaders">
                <thead>
                  <tr>
                    <th>{t('Unternehmen')}</th>
                    <th className="num">{t('Top 3')}</th>
                    <th className="num">{t('Ø Platz')}</th>
                    <th className="num">{t('Bewertung')}</th>
                  </tr>
                </thead>
                <tbody>
                  {scan.leaders.map((l) => (
                    <tr key={l.place_id} className={l.me ? 'me' : undefined}>
                      <td>
                        {l.name} {l.me && <Badge tone="blue">{t('Du')}</Badge>}
                      </td>
                      <td className="num">{l.top3} %</td>
                      <td className="num">{l.avg ?? '–'}</td>
                      <td className="num">{l.rating != null ? `${l.rating.toFixed(1)} ★ (${l.reviews ?? 0})` : '–'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>
        </div>
      )}
      <p className="muted small vis-note">{t('Google passt echte Ergebnisse an jede Person an. Das Raster ist darum ein guter Vergleich über die Zeit und mit Mitbewerbern, keine Garantie für einzelne Suchen.')}</p>
    </>
  );
}

// --- Website ---------------------------------------------------------------------------------------------------

function WebsiteTab({ r, busy, onCheck }: { r: Report; busy: boolean; onCheck: () => void }) {
  const t = useT('visibility');
  const w = r.website;
  const url = r.sample ? w?.url : r.settings.website;
  if (!url)
    return (
      <Empty
        action={
          <button className="btn primary" onClick={() => navigate('visibility/searches')}>
            {t('Website eintragen')}
          </button>
        }
      >
        {t('Trag deine Website-Adresse ein, dann prüfen wir sie.')}
      </Empty>
    );
  return (
    <>
      <div className="vis-bar">
        <div className="muted">
          <Globe size={15} /> {url}
          {w && ` · ${t('geprüft')} ${dt(w.checked_at)}`}
        </div>
        {!r.sample && (
          <button className="btn primary" disabled={busy} onClick={onCheck}>
            <RefreshCw size={15} className={busy ? 'spin' : undefined} /> {busy ? t('Prüft …') : w ? t('Neu prüfen') : t('Jetzt prüfen')}
          </button>
        )}
      </div>
      {!w ? (
        <Empty>{t('Noch nicht geprüft.')}</Empty>
      ) : (
        <div className="vis-site">
          <section className="card vis-site-score">
            <ScoreRing value={w.score} label={t('Website')} />
            <p className="muted small">{t('{e} Fehler, {w} Hinweise', { e: w.errors, w: w.warnings })}</p>
          </section>
          <section className="card grow">
            <h3 className="vis-h3">{t('Was zu tun ist')}</h3>
            {w.issues.length ? (
              <ul className="vis-issues">
                {w.issues.map((i, n) => (
                  <li key={n} className={i.level}>
                    {i.level === 'error' ? <TriangleAlert size={16} /> : <Info size={16} />}
                    <div>
                      <strong>{i.message}</strong>
                      {i.hint && <div className="muted small">{i.hint}</div>}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">
                <CircleCheck size={16} /> {t('Nichts gefunden – gut gemacht.')}
              </p>
            )}
          </section>
        </div>
      )}
    </>
  );
}

// --- Searches: what to track ----------------------------------------------------------------------------------

function Searches({ r, onSaved }: { r: Report; onSaved: (r: Report) => void }) {
  const t = useT('visibility');
  const [keywords, setKeywords] = useState(r.settings.keywords.join('\n'));
  const [size, setSize] = useState(String(r.settings.grid_size));
  const [km, setKm] = useState(String(r.settings.spacing_km));
  const [site, setSite] = useState(r.settings.website);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    const out = await act(() => api.put<Report>('/api/visibility/settings', { keywords, grid_size: Number(size), spacing_km: Number(km), website: site }), t('Gespeichert'));
    setSaving(false);
    if (out) onSaved(out);
  };
  const n = Number(size) || 5;
  return (
    <section className="card vis-form">
      <Field label={t('Suchen (bis zu 5, eine pro Zeile)')} hint={t('So wie deine Kunden bei Google suchen, z. B. „Elektriker in der Nähe“ oder „Notdienst Elektriker Denver“.')}>
        <Textarea rows={5} value={keywords} onChange={setKeywords} placeholder={t('Elektriker in der Nähe')} />
      </Field>
      <div className="vis-form-row">
        <Field label={t('Raster')}>
          <Select
            value={size}
            onChange={setSize}
            options={[
              ['3', t('3×3 – klein')],
              ['5', t('5×5 – empfohlen')],
              ['7', t('7×7 – groß')],
            ]}
          />
        </Field>
        <Field label={t('Abstand der Punkte (km)')} hint={t('1,6 km sind etwa eine Meile.')}>
          <Input type="number" min={0.3} max={10} step={0.1} value={km} onChange={setKm} />
        </Field>
      </div>
      <Field label={t('Website')}>
        <Input value={site} onChange={setSite} placeholder="https://" />
      </Field>
      <p className="muted small">{t('Jede Messung fragt Google an {n} Punkten (nur die Reihenfolge, ohne Details) und liest Name und Bewertung von bis zu 5 Mitbewerbern. Das läuft über deinen eigenen Google-Schlüssel.', { n: n * n })}</p>
      <div>
        <button className="btn primary" disabled={saving} onClick={save}>
          {t('Speichern')}
        </button>
      </div>
    </section>
  );
}
