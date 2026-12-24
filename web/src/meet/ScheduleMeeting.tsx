import { useState } from 'react';
import { ArrowLeft, CalendarClock, Eye } from 'lucide-react';
import { api } from '../api';
import { act, Field, Input, Modal, Select, Textarea, toast } from '../ui';
import { useT } from '../i18n';

/**
 * Plan a Team-chat meeting for later (docs/team-chat.md#schedule-a-meeting): title, day, time, length, agenda and guests
 * invited by e-mail. The card with the time lands in the conversation; guests get a designed invitation with the link, the
 * agenda and a calendar file – "Preview e-mail" shows exactly that e-mail before anything is sent.
 */
const pad = (n: number) => String(n).padStart(2, '0');
const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function ScheduleMeeting({ channelId, onClose, onDone }: { channelId: string; onClose: () => void; onDone?: () => void }) {
  const t = useT('meet');
  // the next full hour (tomorrow morning when that is late at night)
  const next = new Date();
  next.setMinutes(0, 0, 0);
  next.setHours(next.getHours() + 1);
  if (next.getHours() >= 20 || next.getHours() < 7) {
    if (next.getHours() >= 20) next.setDate(next.getDate() + 1);
    next.setHours(9);
  }
  const [title, setTitle] = useState('');
  const [day, setDay] = useState(localDay(next));
  const [time, setTime] = useState(`${pad(next.getHours())}:00`);
  const [length, setLength] = useState('30');
  const [invite, setInvite] = useState('');
  const [agenda, setAgenda] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ subject: string; html: string; to: string[] } | null>(null);
  const body = () => {
    const at = new Date(`${day}T${time}`);
    return Number.isNaN(at.getTime()) ? null : { title: title.trim(), at: at.toISOString(), duration_min: Number(length), invite, agenda };
  };
  const showPreview = async () => {
    const b = body();
    if (!b) return;
    setBusy(true);
    const r = await act(() => api.post<{ subject: string; html: string; to: string[] }>(`/api/team-chat/channels/${channelId}/meetings/preview`, b));
    setBusy(false);
    if (r) setPreview(r);
  };
  const save = async () => {
    const b = body();
    if (!b) return;
    setBusy(true);
    const r = await act(() => api.post(`/api/team-chat/channels/${channelId}/meetings/schedule`, b));
    setBusy(false);
    if (!r) return;
    const mail = (r as { mail?: { sent: number; logged: number; failed: number } }).mail;
    if (mail?.logged) toast(t('Geplant – aber die Einladungen gingen nicht raus: Für dieses Unterkonto ist noch kein E-Mail-Versand eingerichtet (Einstellungen → E-Mail & SMS). Schick den Gäste-Link so lange selbst.'));
    else if (mail?.failed) toast(t('Geplant – aber {n} Einladung(en) konnte der E-Mail-Anbieter nicht senden. Prüfe Einstellungen → E-Mail & SMS → Verbindung testen.', { n: mail.failed }));
    else toast(invite.trim() ? t('Geplant – die Gäste haben eine Einladung per E-Mail.') : t('Geplant – die Besprechung steht im Chat.'));
    onDone?.();
    onClose();
  };
  return (
    <Modal
      title={preview ? t('So sieht die Einladung aus') : t('Besprechung planen')}
      onClose={onClose}
      wide={!!preview}
      footer={
        <>
          {preview ? (
            <button className="btn secondary" onClick={() => setPreview(null)}>
              <ArrowLeft size={15} /> {t('Zurück zum Bearbeiten')}
            </button>
          ) : (
            <>
              <button className="btn secondary" onClick={onClose}>
                {t('Abbrechen')}
              </button>
              <button className="btn secondary" disabled={busy || !day || !time} onClick={showPreview} data-tour="meet-schedule-preview">
                <Eye size={15} /> {t('E-Mail-Vorschau')}
              </button>
            </>
          )}
          <button className="btn" disabled={busy || !day || !time} onClick={save} data-tour="meet-schedule-save">
            <CalendarClock size={15} /> {invite.trim() ? t('Planen und einladen') : t('Planen')}
          </button>
        </>
      }
    >
      {preview ? (
        <div className="meet-mail-preview">
          <div className="meet-mail-head">
            <div>
              <span className="muted">{t('An')}</span> {preview.to.length ? preview.to.join(', ') : <i className="muted">{t('noch keine Gäste eingetragen')}</i>}
            </div>
            <div>
              <span className="muted">{t('Betreff')}</span> <b>{preview.subject}</b>
            </div>
          </div>
          {/* the e-mail itself, isolated: no scripts, no access to the app */}
          <iframe className="meet-mail-frame" title={t('E-Mail-Vorschau')} sandbox="" srcDoc={preview.html} />
          <p className="muted small">{t('Dazu kommt eine Kalenderdatei (.ics) für Google, Outlook und Apple. Der Link zum Beitreten wird beim Planen erzeugt.')}</p>
        </div>
      ) : (
      <div className="meet-schedule">
        <Field label={t('Titel')}>
          <Input value={title} onChange={setTitle} maxLength={80} placeholder={t('Besprechung')} data-tour="meet-schedule-title" />
        </Field>
        <div className="meet-schedule-row" data-tour="meet-schedule-when">
          <Field label={t('Tag')}>
            <Input type="date" value={day} min={localDay(new Date())} onChange={setDay} />
          </Field>
          <Field label={t('Uhrzeit')}>
            <Input type="time" value={time} onChange={setTime} />
          </Field>
          <Field label={t('Dauer')}>
            <Select
              value={length}
              onChange={setLength}
              options={[
                ['15', t('15 Minuten')],
                ['30', t('30 Minuten')],
                ['45', t('45 Minuten')],
                ['60', t('1 Stunde')],
                ['90', t('1,5 Stunden')],
                ['120', t('2 Stunden')],
              ]}
            />
          </Field>
        </div>
        <Field label={t('Gäste per E-Mail einladen (optional)')} hint={t('Kunden oder Partner ohne Login: Sie bekommen den Link zum Beitreten und eine Kalenderdatei. Mehrere Adressen mit Komma trennen.')}>
          {/* i18n-ignore – sample addresses */}
          <Textarea value={invite} onChange={setInvite} rows={2} placeholder="dana@example.com, sam@example.com" data-tour="meet-schedule-guests" />
        </Field>
        <Field label={t('Agenda (optional)')} hint={t('Ein Punkt pro Zeile – steht in der Einladung, im Chat und im Kalendereintrag.')}>
          <Textarea value={agenda} onChange={setAgenda} rows={4} placeholder={t('Begrüßung und Ziele\nStand des Projekts\nNächste Schritte')} data-tour="meet-schedule-agenda" />
        </Field>
        <p className="muted small">{t('Alle im Chat sehen die Besprechung mit Uhrzeit und bekommen 10 Minuten vorher eine Erinnerung.')}</p>
      </div>
      )}
    </Modal>
  );
}

/** The meeting as a calendar file (.ics) for Google, Outlook or Apple. */
export async function downloadMeetingIcs(id: string) {
  const body = await api.text('GET', `/api/team-chat/meetings/${id}/ics`);
  const url = URL.createObjectURL(new Blob([body], { type: 'text/calendar' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'meeting.ics';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
