import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { useSession } from '../session';
import { act, Badge, confirmDialog, Empty, Field, Modal, navigate, PageHead, pressable, Select, Spinner, Stat, Tabs, Textarea, toast, toastError, useLoad } from '../ui';
import { SignupLink } from '../referrals';
import { GenImageButton } from './GenMediaKit';
import { getLocale, intlLocale, useT } from '../i18n';
import { SOURCE_LOCALE } from '../i18n/registry';
import { SortableGrid } from '../sortable/Sortable';

// Client approval by magic link and evergreen categories load as their own chunk (docs/social-planner.md).
const SocialExtras = lazy(() => import('./SocialExtras').then((m) => ({ default: m.SocialExtras })));

const ICONS: Record<string, string> = { x: '𝕏', linkedin: 'in', 'linkedin-page': 'in', facebook: 'f', instagram: '📷', 'instagram-standalone': '📷', youtube: '▶', tiktok: '♪', threads: '@', bluesky: '🦋', mastodon: '🐘', telegram: '✈', gmb: 'G', listmonk: '✉', pinterest: 'P' };
// German labels (message ids of the social catalog), shown through t()
const STATE: Record<string, [string, any]> = { QUEUE: ['geplant', 'blue'], PUBLISHED: ['veröffentlicht', 'green'], ERROR: ['Fehler', 'red'], DRAFT: ['Entwurf', 'gray'] };
// German labels (message ids of the social catalog), shown through t()
const CONNECT_LABELS: Record<string, string> = { x: 'X (Twitter)', linkedin: 'LinkedIn (Profil)', 'linkedin-page': 'LinkedIn-Seite', facebook: 'Facebook-Seite', instagram: 'Instagram (über Facebook)', 'instagram-standalone': 'Instagram', threads: 'Threads', youtube: 'YouTube', tiktok: 'TikTok', pinterest: 'Pinterest', gmb: 'Google Unternehmensprofil' };

const VIA_COMPOSIO = ' · Composio'; // i18n-ignore (product name)
/** Channels and posts NeatoOS (Composio) or Post for Me publish – not Postiz. */
const OWN_VIA = new Set(['composio', 'postforme']);
const VIA_POSTFORME = ' · Post for Me'; // i18n-ignore (product name)

export function ChannelAvatar({ c, size = 26 }: { c: any; size?: number }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className="social-avatar" style={{ width: size, height: size }} title={c.name}>
      {c.picture && !broken ? <img src={c.picture} alt="" onError={() => setBroken(true)} /> : null}
      <span className="social-badge">{ICONS[c.identifier ?? c.providerIdentifier] ?? '•'}</span>
    </span>
  );
}

/** "12,5 %" in German (as before), "12.5%" in English. */
const dec = (n: string) => (getLocale() === SOURCE_LOCALE ? n.replace('.', ',') : n);
const percent = (n: string) => (getLocale() === SOURCE_LOCALE ? `${n} %` : `${n}%`);
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const localInput = (d: Date) => `${ymd(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const time = (s: string) => new Date(s).toLocaleTimeString(intlLocale(), { hour: '2-digit', minute: '2-digit' });

export function Social({ tab = 'calendar' }: { tab?: string }) {
  const t = useT('social');
  const session = useSession();
  const info = useLoad(() => api.get<any>('/api/social'), []);
  const [month, setMonth] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const range = useMemo(() => {
    const start = new Date(month);
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    const end = new Date(start);
    end.setDate(end.getDate() + 42);
    return { start, end };
  }, [month]);
  const [refresh, setRefresh] = useState(0);
  const posts = useLoad(
    () => (info.data?.configured && info.data.channels.length ? api.get<any[]>(`/api/social/posts?from=${range.start.toISOString()}&to=${range.end.toISOString()}${refresh ? '&refresh=1' : ''}`) : Promise.resolve([])),
    [range.start.getTime(), info.data, refresh],
  );
  const [compose, setCompose] = useState<null | { date?: Date }>(null);
  const [open, setOpen] = useState<any>(null);
  const [connect, setConnect] = useState(false);
  // Back from signing in through Composio (?composio=ok|pending|error&app=…): say so once, load the new channel.
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    // Post for Me comes back with ?postforme=ok|error&msg=… (msg "taken": the account belongs to another sub-account).
    const st = q.get('composio') ?? q.get('postforme');
    if (!st) return;
    if (st === 'ok') toast(t('Verbunden – der Kanal erscheint jetzt in der Liste'));
    else if (st === 'pending') toast(t('Die Verbindung wird noch geprüft – gleich noch einmal laden'));
    else if (q.get('msg') === 'taken') toastError(t('Dieses Konto ist schon mit einem anderen Sub-Account verbunden – dort zuerst trennen.'));
    else toastError(q.get('msg') || t('Verbinden fehlgeschlagen'));
    history.replaceState(null, '', location.pathname);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!info.data) return <Spinner />;
  const s = info.data;
  const admin = session.user.role === 'admin';
  if (!s.configured)
    return (
      <>
        <PageHead title="Social Planner" />
        <Empty
          action={
            admin ? (
              <>
                <button className="btn" onClick={() => navigate('agency/integrations')}>{t('Post for Me einrichten')}</button>{' '}
                <button className="btn secondary" onClick={() => navigate('apps/composio')}>{t('Composio einrichten')}</button>{' '}
                <button className="btn secondary" onClick={() => navigate('agency/integrations')}>{t('Postiz verbinden')}</button>
              </>
            ) : undefined
          }
        >
          {admin ? t('Am einfachsten: Trag unter Agentur → Integrationen einen Post-for-Me-Schlüssel ein – dann verbindet jeder Kunde Facebook, Instagram, LinkedIn, X, Threads, TikTok, YouTube und Bluesky mit einer Anmeldung. Alternativ Composio (Apps → Composio) oder eine eigene Postiz-Instanz.') : t('Der Social Planner ist noch nicht eingerichtet – deine Agentur schaltet ihn frei.')} {admin && <SignupLink id="postiz" />}
        </Empty>
      </>
    );
  const reload = () => (setRefresh((n) => n + 1), info.reload());
  /** Removes a channel (its sign-in): a Composio sign-in takes all its pages and profiles with it, so the dialog names them. */
  const removeChannel = async (c: any) => {
    const prefix = c.via === 'composio' ? String(c.id).split(':').slice(0, 2).join(':') + ':' : null;
    const together = prefix ? (s.channels as any[]).filter((x) => String(x.id).startsWith(prefix)).map((x) => x.name) : [c.name];
    const msg =
      together.length > 1
        ? t('{names} entfernen? Diese Kanäle hängen an derselben Anmeldung und werden zusammen getrennt. Geplante Posts und Entwürfe dafür werden gelöscht, veröffentlichte bleiben auf der Plattform.', { names: together.join(', ') })
        : t('{name} entfernen? Geplante Posts und Entwürfe dafür werden gelöscht, veröffentlichte bleiben auf der Plattform.', { name: c.name });
    if (!(await confirmDialog(msg))) return;
    if (await act(() => api.del(`/api/social/channels/${encodeURIComponent(c.id)}`), t('Kanal entfernt'))) reload();
  };
  return (
    <>
      <PageHead title="Social Planner" sub={t('Posts für alle Kanäle planen – an einem Ort')}>
        <button className="btn secondary" data-tour="social-connect" onClick={() => setConnect(true)}>
          {t('+ Kanal verbinden')}
        </button>
        {s.postiz_url && (
          <a className="btn secondary" href={s.postiz_url} target="_blank" rel="noreferrer">
            {t('Postiz öffnen')}
          </a>
        )}
        <button className="btn" data-tour="social-new" disabled={!s.channels.length} onClick={() => setCompose({})}>
          {t('+ Neuer Post')}
        </button>
      </PageHead>
      {s.error && <p className="muted small">{t('Postiz antwortet gerade nicht – die Kanäle über Composio funktionieren trotzdem.')}</p>}
      {!s.channels.length ? (
        <Empty action={<button className="btn" onClick={() => setConnect(true)}>{t('Kanal verbinden')}</button>}>{t('Noch keine Kanäle für diesen Sub-Account.')}</Empty>
      ) : (
        <>
          <div className="social-channels" data-tour="social-channels">
            {s.channels.map((c: any) => (
              <span key={c.id} className="social-chip">
                <ChannelAvatar c={c} /> {c.name} <span className="muted small">{t(c.label)}{c.via === 'composio' ? VIA_COMPOSIO : c.via === 'postforme' ? VIA_POSTFORME : ''}</span>
                {c.problem && (
                  <span className="small" style={{ color: 'var(--yellow)' }} title={c.problem === 'quota' ? t('Die Plattform hat ihr Tageskontingent für Anfragen erreicht. Der Kanal erscheint von selbst, sobald sie wieder antwortet (meist nach Mitternacht US-Westküstenzeit).') : t('Angemeldet, aber die Plattform hat noch nicht gesagt, welches Profil es ist. Später neu laden oder den Kanal entfernen und neu verbinden.')}>
                    ⚠ {c.problem === 'quota' ? t('Tageslimit der Plattform erreicht – erscheint später') : t('noch nicht bereit')}
                  </span>
                )}
                {OWN_VIA.has(c.via) && (
                  <button type="button" className="social-chip-x" onClick={() => void removeChannel(c)} title={t('Kanal entfernen')} aria-label={t('{name} entfernen', { name: c.name })}>
                    ×
                  </button>
                )}
              </span>
            ))}
          </div>
          <Tabs tabs={[['calendar', t('Kalender')], ['list', t('Liste')], ['stats', t('Statistik')], ['approvals', t('Freigaben')], ['evergreen', t('Evergreen')]]} value={tab} onChange={(tab2) => navigate(`social/${tab2}`)} />
          {tab === 'stats' ? (
            <SocialStats channels={s.channels} />
          ) : tab === 'approvals' || tab === 'evergreen' ? (
            <Suspense fallback={<Spinner />}>
              <SocialExtras tab={tab} channels={s.channels} />
            </Suspense>
          ) : !posts.data ? (
            <Spinner />
          ) : tab === 'list' ? (
            <PostList posts={posts.data} onOpen={setOpen} />
          ) : (
            <MonthGrid month={month} setMonth={setMonth} start={range.start} posts={posts.data} onOpen={setOpen} onDay={(d) => setCompose({ date: d })} />
          )}
        </>
      )}
      {compose && (
        <Composer
          channels={s.channels}
          date={compose.date}
          onClose={() => setCompose(null)}
          onDone={() => {
            setCompose(null);
            reload();
          }}
        />
      )}
      {open && (
        <PostModal
          post={open}
          onClose={() => setOpen(null)}
          onDeleted={() => {
            setOpen(null);
            reload();
          }}
        />
      )}
      {connect && <ConnectModal connectable={s.connectable} composio={s.composio?.connectable ?? []} postforme={s.postforme?.connectable ?? []} onClose={() => (setConnect(false), info.reload())} />}
    </>
  );
}

function MonthGrid({ month, setMonth, start, posts, onOpen, onDay }: { month: Date; setMonth: (d: Date) => void; start: Date; posts: any[]; onOpen: (p: any) => void; onDay: (d: Date) => void }) {
  const t = useT('social');
  const byDay = new Map<string, any[]>();
  for (const p of posts) {
    const k = ymd(new Date(p.publishDate));
    byDay.set(k, [...(byDay.get(k) ?? []), p]);
  }
  const days = Array.from({ length: 42 }, (_, i) => {
    const d = new Date(start);
    d.setDate(d.getDate() + i);
    return d;
  });
  const today = ymd(new Date());
  const shift = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));
  return (
    <div className="card">
      <div className="row" style={{ alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
        <button className="btn small secondary" onClick={() => shift(-1)} aria-label={t('Vorheriger Monat')}>
          ‹
        </button>
        <strong>{month.toLocaleDateString(intlLocale(), { month: 'long', year: 'numeric' })}</strong>
        <button className="btn small secondary" onClick={() => shift(1)} aria-label={t('Nächster Monat')}>
          ›
        </button>
      </div>
      <div className="social-month">
        {[t('Mo'), t('Di'), t('Mi'), t('Do'), t('Fr'), t('Sa'), t('So')].map((w) => (
          <div key={w} className="social-wd">
            {w}
          </div>
        ))}
        {days.map((d) => {
          const k = ymd(d);
          const list = byDay.get(k) ?? [];
          const past = k < today;
          return (
            <div
              key={k}
              className={`social-day${d.getMonth() !== month.getMonth() ? ' other' : ''}${k === today ? ' today' : ''}`}
              {...pressable(() => {
                if (past) return;
                const at = new Date(d);
                at.setHours(10, 0, 0, 0);
                if (at.getTime() < Date.now()) at.setTime(Date.now() + 3600_000);
                onDay(at);
              })}
              title={past ? undefined : t('Klicken für neuen Post')}
            >
              <span className="social-date">{d.getDate()}</span>
              {list.slice(0, 4).map((p) => (
                <button
                  key={p.id}
                  className={`social-post s-${p.state}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpen(p);
                  }}
                >
                  <ChannelAvatar c={p.integration} size={16} /> {time(p.publishDate)} {p.content.slice(0, 40)}
                </button>
              ))}
              {list.length > 4 && <span className="muted small">+{list.length - 4} {t('weitere')}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function PostList({ posts, onOpen }: { posts: any[]; onOpen: (p: any) => void }) {
  const t = useT('social');
  if (!posts.length) return <Empty>{t('In diesem Zeitraum sind keine Posts geplant.')}</Empty>;
  return (
    <div className="table-wrap">
      <table className="t">
        <thead>
          <tr>
            <th>{t('Wann')}</th>
            <th>{t('Kanal')}</th>
            <th>{t('Text')}</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {posts.map((p) => (
            <tr key={p.id} className="click" {...pressable(() => onOpen(p))}>
              <td className="muted">{new Date(p.publishDate).toLocaleString(intlLocale(), { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</td>
              <td>
                <ChannelAvatar c={p.integration} /> {p.integration?.name}
              </td>
              <td>{p.content.slice(0, 120)}</td>
              <td>
                <Badge tone={STATE[p.state]?.[1]}>{STATE[p.state] ? t(STATE[p.state][0]) : p.state}</Badge>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PostModal({ post, onClose, onDeleted }: { post: any; onClose: () => void; onDeleted: () => void }) {
  const t = useT('social');
  return (
    <Modal
      title={`${post.integration?.name ?? t('Post')} · ${new Date(post.publishDate).toLocaleString(intlLocale(), { dateStyle: 'medium', timeStyle: 'short' })}`}
      onClose={onClose}
      footer={
        <>
          {post.releaseURL && (
            <a className="btn secondary" href={post.releaseURL} target="_blank" rel="noreferrer">
              {t('Ansehen')}
            </a>
          )}
          {OWN_VIA.has(post.via) && (post.state === 'ERROR' || post.state === 'DRAFT') && (
            <button
              className="btn"
              onClick={async () => {
                if (!(await confirmDialog(t('Jetzt auf {channels} veröffentlichen?', { channels: post.integration?.name ?? '' })))) return;
                const r = await act(() => api.post(`/api/social/posts/${post.id}/publish`), t('Wird veröffentlicht'));
                if (r) onDeleted();
              }}
            >
              {t('Jetzt veröffentlichen')}
            </button>
          )}
          {post.state !== 'PUBLISHED' && (
            <button
              className="btn danger"
              onClick={async () => {
                if (!(await confirmDialog(t('Post löschen?')))) return;
                const r = await act(() => api.del(`/api/social/posts/${post.id}?date=${encodeURIComponent(post.publishDate)}`), t('Gelöscht'));
                if (r) onDeleted();
              }}
            >
              {t('Löschen')}
            </button>
          )}
        </>
      }
    >
      <p>
        <Badge tone={STATE[post.state]?.[1]}>{STATE[post.state] ? t(STATE[post.state][0]) : post.state}</Badge>
      </p>
      {post.error && post.state !== 'PUBLISHED' && <p style={{ color: 'var(--red)' }}>{post.error}</p>}
      {post.error && post.state === 'PUBLISHED' && <p className="muted">{t(post.error)}</p>}
      <p style={{ whiteSpace: 'pre-wrap' }}>{post.content}</p>
    </Modal>
  );
}

function Composer({ channels, date, onClose, onDone }: { channels: any[]; date?: Date; onClose: () => void; onDone: () => void }) {
  const t = useT('social');
  // A video from Library → Files: then the video platforms (YouTube, TikTok …) can be picked and images are not used.
  const [video, setVideo] = useState('');
  const [videos, setVideos] = useState<{ id: string; name: string }[] | null>(null);
  useEffect(() => {
    void api
      .get<{ files: any[] }>('/api/library-files')
      .then((r) => setVideos(r.files.filter((f) => String(f.mime).startsWith('video/')).map((f) => ({ id: f.id, name: f.name }))))
      .catch(() => setVideos([]));
  }, []);
  const canUse = (c: any) => !c.disabled && (video ? c.video : c.supported);
  const usable = channels.filter(canUse);
  const [sel, setSel] = useState<string[]>(usable.map((c) => c.id).slice(0, 1));
  const [text, setText] = useState('');
  const [mode, setMode] = useState<'schedule' | 'now' | 'draft'>('schedule');
  const [when, setWhen] = useState(() => {
    if (date) return localInput(date);
    const d = new Date(Date.now() + 864e5);
    d.setHours(10, 0, 0, 0);
    return localInput(d);
  });
  const [images, setImages] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const chosen = usable.filter((c) => sel.includes(c.id));
  const pickVideo = (v: string) => {
    setVideo(v);
    // Channels that cannot take the new choice are dropped from the selection.
    setSel((l) => l.filter((cid) => channels.some((c) => c.id === cid && !c.disabled && (v ? c.video : c.supported))));
  };
  const limit = chosen.reduce((m, c) => (c.limit && c.limit < m.limit ? { limit: c.limit, label: c.label } : m), { limit: Infinity, label: '' });
  const tooLong = text.length > limit.limit;
  const upload = async (files: FileList) => {
    for (const file of [...files].slice(0, 4 - images.length)) {
      const data = await new Promise<string>((r) => {
        const fr = new FileReader();
        fr.onload = () => r(String(fr.result));
        fr.readAsDataURL(file);
      });
      const res = await act(() => api.post('/api/uploads', { name: file.name, data }));
      if (res) setImages((l) => [...l, res]);
    }
  };
  const submit = async () => {
    if (mode === 'now' && !(await confirmDialog(t('Jetzt auf {channels} veröffentlichen?', { channels: chosen.map((c) => c.name).join(', ') })))) return;
    setBusy(true);
    const r = await act(() =>
      api.post('/api/social/posts', { integration_ids: chosen.map((c) => c.id), content: text, type: mode, date: new Date(when).toISOString(), ...(video ? { library_video_id: video } : { upload_ids: images.map((i) => i.id) }) }),
    );
    setBusy(false);
    if (r) {
      toast(mode === 'now' ? t('Wird veröffentlicht') : mode === 'draft' ? t('Entwurf gespeichert') : t('Geplant'));
      onDone();
    }
  };
  return (
    <Modal
      title={t('Neuer Post')}
      wide
      onClose={onClose}
      footer={
        <button className="btn" disabled={busy || !chosen.length || !text.trim() || tooLong} onClick={submit}>
          {mode === 'now' ? t('Jetzt veröffentlichen') : mode === 'draft' ? t('Als Entwurf speichern') : t('Planen')}
        </button>
      }
    >
      <Field label={t('Kanäle')}>
        <div className="social-pick">
          {channels.filter((c) => !c.problem).map((c) => {
            const ok = canUse(c);
            const on = ok && sel.includes(c.id);
            const needsVideo = !ok && !c.disabled && c.video && !video;
            return (
              <button key={c.id} type="button" disabled={!ok} className={`social-chip pick${on ? ' on' : ''}`} onClick={() => setSel(on ? sel.filter((x) => x !== c.id) : [...sel, c.id])} title={ok ? t(c.label) : needsVideo ? t('Diese Plattform braucht ein Video – unten eines aus der Bibliothek wählen') : video ? t('Diese Plattform nimmt kein Video') : t('Diese Plattform bitte direkt in Postiz planen')}>
                <ChannelAvatar c={c} /> {c.name}
                {!ok && <span className="muted small"> {needsVideo ? t('(nur mit Video)') : video ? t('(kein Video)') : t('(nur in Postiz)')}</span>}
              </button>
            );
          })}
        </div>
      </Field>
      <Field label={t('Text')} hint={<span style={{ color: tooLong ? 'var(--red)' : undefined }}>{text.length}{Number.isFinite(limit.limit) ? t(' / {limit} Zeichen ({channel})', { limit: limit.limit, channel: limit.label }) : t(' Zeichen')}</span>}>
        <Textarea value={text} onChange={setText} rows={6} placeholder={t('Was gibt\'s Neues?')} autoFocus />
      </Field>
      {!!videos?.length && (
        <Field label={t('Video aus der Bibliothek')} hint={t('Für YouTube, TikTok und Threads. Videos lädst du unter Bibliothek → Dateien hoch.')}>
          <Select value={video} onChange={pickVideo} options={[['', t('Kein Video')], ...videos.map((v): [string, string] => [v.id, v.name])]} />
        </Field>
      )}
      {!video && <Field label={t('Bilder (max. 4)')}>
        <div className="row" style={{ alignItems: 'center' }}>
          {images.map((img) => (
            <span key={img.id} className="social-thumb">
              <img src={img.url} alt="" />
              <button type="button" aria-label={t('Bild entfernen')} onClick={() => setImages(images.filter((i) => i.id !== img.id))}>
                ✕
              </button>
            </span>
          ))}
          {images.length < 4 && <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple onChange={(e) => e.target.files && upload(e.target.files)} />}
          {images.length < 4 && <GenImageButton aspect="1:1" onPick={(u) => setImages((l) => [...l, u])} />}
        </div>
      </Field>}
      <div className="grid2">
        <Field label={t('Wann')}>
          <Select value={mode} onChange={(v) => setMode(v as any)} options={[['schedule', t('Planen')], ['now', t('Sofort veröffentlichen')], ['draft', chosen.some((c) => !OWN_VIA.has(c.via)) ? t('Als Entwurf (in Postiz freigeben)') : t('Als Entwurf speichern')]]} />
        </Field>
        {mode === 'schedule' && (
          <Field label={t('Zeitpunkt')}>
            <input type="datetime-local" value={when} min={localInput(new Date())} onChange={(e) => setWhen(e.target.value)} />
          </Field>
        )}
      </div>
    </Modal>
  );
}

function SocialStats({ channels }: { channels: any[] }) {
  const t = useT('social');
  const [ch, setCh] = useState(channels[0]?.id ?? '');
  const [days, setDays] = useState('30');
  const stats = useLoad(() => (ch ? api.get<any[]>(`/api/social/analytics/${ch}?days=${days}`) : Promise.resolve([])), [ch, days]);
  return (
    <>
      <div className="row" style={{ maxWidth: 520, marginBottom: 12 }}>
        <Select value={ch} onChange={setCh} options={channels.map((c) => [c.id, `${c.name} (${c.label})`])} />
        <Select value={days} onChange={setDays} options={[['7', t('Letzte 7 Tage')], ['30', t('Letzte 30 Tage')], ['90', t('Letzte 90 Tage')]]} />
      </div>
      {stats.loading && !stats.data ? (
        <Spinner />
      ) : stats.error ? (
        <Empty>{String(stats.error)}</Empty>
      ) : !stats.data?.length ? (
        <Empty>{t('Für diesen Kanal liefert die Plattform keine Statistik.')}</Empty>
      ) : (
        <SortableGrid id="social.stats" className="stats">
          {stats.data.map((m: any) => {
            const last = m.data?.[m.data.length - 1]?.total ?? '–';
            const ch = Number(m.percentageChange);
            return <Stat key={m.label} label={m.label} value={Number.isFinite(Number(last)) ? Number(last).toLocaleString(intlLocale()) : last} sub={Number.isFinite(ch) ? t('{change} im Zeitraum', { change: `${ch > 0 ? '+' : ''}${percent(dec(ch.toFixed(1)))}` }) : undefined} />;
          })}
        </SortableGrid>
      )}
    </>
  );
}

function ConnectModal({ connectable, composio, postforme, onClose }: { connectable: string[]; composio: { toolkit: string; label: string }[]; postforme: { platform: string; label: string }[]; onClose: () => void }) {
  const t = useT('social');
  // Post for Me first (one sign-in, no developer apps), then Composio, then Postiz; `pf:` / `cx:` tell them apart.
  const several = !!postforme.length && (!!composio.length || !!connectable.length);
  const options: [string, string][] = [
    ...postforme.map((c): [string, string] => [`pf:${c.platform}`, several ? t('{platform} (eine Anmeldung)', { platform: t(c.label) }) : t(c.label)]),
    ...composio.map((c): [string, string] => [`cx:${c.toolkit}`, t('{platform} (über Composio)', { platform: t(c.label) })]),
    ...connectable.map((c): [string, string] => [c, `${CONNECT_LABELS[c] ? t(CONNECT_LABELS[c]) : c}${composio.length ? ' (Postiz)' : ''}`]),
  ];
  const [p, setP] = useState(options[0]?.[0] ?? '');
  const viaComposio = p.startsWith('cx:');
  const viaPostForMe = p.startsWith('pf:');
  return (
    <Modal
      title={t('Kanal verbinden')}
      onClose={onClose}
      footer={
        <button
          className="btn"
          disabled={!p}
          onClick={async () => {
            if (viaPostForMe) {
              // Post for Me brings the browser back to the planner after the sign-in.
              const r = await act(() => api.post<{ url: string }>(`/api/social/postforme/connect/${p.slice(3)}`));
              if (r?.url) location.href = r.url;
              return;
            }
            if (viaComposio) {
              // Composio brings the browser back to the planner after the sign-in.
              const r = await act(() => api.post<{ url: string }>(`/api/social/composio/connect/${p.slice(3)}`));
              if (r?.url) location.href = r.url;
              return;
            }
            const r = await act(() => api.post(`/api/social/connect/${p}`));
            if (r?.url) {
              window.open(r.url, '_blank', 'noopener');
              toast(t('Im neuen Tab anmelden – danach erscheint der Kanal hier'));
            }
          }}
        >
          {t('Weiter zur Anmeldung')}
        </button>
      }
    >
      <Field label={t('Plattform')} hint={viaPostForMe ? t('Du meldest dich bei der Plattform an und kommst danach hierher zurück – ohne Entwickler-App. Mehrere Konten derselben Plattform: einfach noch einmal verbinden.') : viaComposio ? t('Du meldest dich bei der Plattform an und kommst danach hierher zurück. Bei Facebook erscheinen alle Seiten, die du verwaltest; Instagram braucht ein Business- oder Creator-Konto.') : t('Du meldest dich direkt bei der Plattform an. Der neue Kanal gehört danach automatisch zu diesem Sub-Account.')}>
        <Select value={p} onChange={setP} options={options} />
      </Field>
    </Modal>
  );
}
