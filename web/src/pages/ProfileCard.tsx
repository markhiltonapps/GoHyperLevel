import { useRef, useState } from 'react';
import { api } from '../api';
import { refreshAvatars } from '../avatars';
import { useT } from '../i18n';
import { useSession } from '../session';
import { Field, Input, act, toastError } from '../ui';

/** A square, centred crop of the chosen picture as a JPEG data URL (size × size) – small enough for the 1 MB limit. */
async function squareJpeg(file: File, size = 320): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, fail) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => fail(new Error('image'));
      i.src = url;
    });
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
    return c.toDataURL('image/jpeg', 0.88);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Settings → My account: your name and profile picture (server/modules/profile.ts). Both show to the team – Team chat,
 * meetings, tasks, the menu – and the name also on meeting invitations and your earlier chat messages.
 */
export function ProfileCard() {
  const t = useT('settings');
  const s = useSession();
  const [name, setName] = useState(s.user.name);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const pic = s.user.avatar_url;
  const initials = (s.user.name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase();

  const upload = async (f: File | undefined) => {
    if (!f) return;
    if (!/^image\/(jpeg|png|webp|gif|heic|heif)$/i.test(f.type) && !/\.(jpe?g|png|webp|gif|heic)$/i.test(f.name)) return toastError(t('Bitte ein Bild wählen (JPG, PNG oder WebP).'));
    setBusy(true);
    try {
      const data = await squareJpeg(f).catch(() => null);
      if (!data) return toastError(t('Dieses Bild kann der Browser nicht öffnen – bitte als JPG oder PNG speichern.'));
      const ok = await act(() => api.post('/api/me/avatar', { data }), t('Profilbild gespeichert'));
      if (ok) await Promise.all([s.reload(), refreshAvatars()]);
    } finally {
      setBusy(false);
      if (file.current) file.current.value = '';
    }
  };
  const remove = async () => {
    setBusy(true);
    const ok = await act(() => api.del('/api/me/avatar'), t('Profilbild entfernt'));
    if (ok) await Promise.all([s.reload(), refreshAvatars()]);
    setBusy(false);
  };
  const saveName = async () => {
    const ok = await act(() => api.put('/api/me/profile', { name }), t('Name gespeichert'));
    if (ok) await s.reload();
  };

  return (
    <div className="profile-card" data-tour="account-profile">
      <h2>{t('Profil')}</h2>
      <div className="profile-row">
        <button type="button" className="profile-pic" onClick={() => file.current?.click()} disabled={busy} aria-label={t('Profilbild ändern')}>
          {pic ? <img src={pic} alt="" /> : <span>{initials || '?'}</span>}
        </button>
        <div className="profile-actions">
          <button type="button" className="btn" onClick={() => file.current?.click()} disabled={busy}>
            {pic ? t('Anderes Bild …') : t('Profilbild hochladen …')}
          </button>
          {pic && (
            <button type="button" className="btn ghost" onClick={() => void remove()} disabled={busy}>
              {t('Bild entfernen')}
            </button>
          )}
          <p className="muted small">{t('Ein Foto von dir oder ein Logo. Es wird rund zugeschnitten und erscheint im Team-Chat, in Besprechungen und bei Aufgaben.')}</p>
        </div>
        <input ref={file} type="file" accept="image/*" hidden onChange={(e) => void upload(e.target.files?.[0])} />
      </div>
      <Field label={t('Dein Name')} hint={t('So sehen dich die anderen – im Team-Chat, in Besprechungen und bei Aufgaben.')}>
        <div style={{ display: 'flex', gap: 8 }}>
          <Input value={name} onChange={setName} maxLength={80} autoComplete="name" />
          <button type="button" className="btn" onClick={() => void saveName()} disabled={name.trim().length < 2 || name.trim() === s.user.name}>
            {t('Speichern')}
          </button>
        </div>
      </Field>
      <p className="muted small">
        {t('Anmelde-E-Mail')}: {s.user.email}
      </p>
    </div>
  );
}
