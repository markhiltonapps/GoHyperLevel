import { useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { api } from '../api';
import { act, Field, Input, Modal, Select, Textarea, toast } from '../ui';
import { useT } from '../i18n';

/**
 * Plan a Team-chat meeting for later (docs/team-chat.md#schedule-a-meeting): title, day, time, length and guests
 * invited by e-mail. The card with the time lands in the conversation; guests get the link and a calendar file.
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
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const at = new Date(`${day}T${time}`);
    if (Number.isNaN(at.getTime())) return;
    setBusy(true);
    const r = await act(() => api.post(`/api/team-chat/channels/${channelId}/meetings/schedule`, { title: title.trim(), at: at.toISOString(), duration_min: Number(length), invite }));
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
      title={t('Besprechung planen')}
      onClose={onClose}
      footer={
        <>
          <button className="btn secondary" onClick={onClose}>
            {t('Abbrechen')}
          </button>
          <button className="btn" disabled={busy || !day || !time} onClick={save} data-tour="meet-schedule-save">
            <CalendarClock size={15} /> {t('Planen')}
          </button>
        </>
      }
    >
      <div className="meet-schedule">
        <Field label={t('Titel')}>
          <Input value={title} onChange={setTitle} maxLength={80} placeholder={t('Besprechung')} />
        </Field>
        <div className="meet-schedule-row">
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
          <Textarea value={invite} onChange={setInvite} rows={2} placeholder="dana@example.com, sam@example.com" />
        </Field>
        <p className="muted small">{t('Alle im Chat sehen die Besprechung mit Uhrzeit und bekommen 10 Minuten vorher eine Erinnerung.')}</p>
      </div>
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
