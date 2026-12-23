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
 * A logo, scaled to fit 600 × 200 with its proportions kept, as PNG (a transparent background stays transparent);
 * a large photo-like logo falls back to WebP so it stays under the 1 MB limit.
 */
async function logoPng(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, fail) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => fail(new Error('image'));
      i.src = url;
    });
    const k = Math.min(1, 600 / img.naturalWidth, 200 / img.naturalHeight);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k));
    c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const g = c.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, c.width, c.height);
    const png = c.toDataURL('image/png');
    return png.length < 1.3e6 ? png : c.toDataURL('image/webp', 0.9);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Settings → My account: your name and profile picture (server/modules/profile.ts). Both show to the team – Team chat,
 * meetings, tasks, the menu – and the name also on meeting invitations and your earlier chat messages. Company name and logo
 * show on your name bar in meetings and recordings.
 */
export function ProfileCard() {
  const t = useT('settings');
  const s = useSession();
  const [name, setName] = useState(s.user.name);
  const [company, setCompany] = useState(s.user.company ?? '');
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const logoFile = useRef<HTMLInputElement>(null);
  const logo = s.user.company_logo_url;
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
  const uploadLogo = async (f: File | undefined) => {
    if (!f) return;
    if (!/^image\/(jpeg|png|webp|gif|svg\+xml)$/i.test(f.type) && !/\.(jpe?g|png|webp|gif|svg)$/i.test(f.name)) return toastError(t('Bitte ein Bild wählen (PNG, JPG, WebP oder SVG).'));
    setBusy(true);
    try {
      const data = await logoPng(f).catch(() => null);
      if (!data) return toastError(t('Dieses Bild kann der Browser nicht öffnen – bitte als JPG oder PNG speichern.'));
      const ok = await act(() => api.post('/api/me/company-logo', { data }), t('Logo gespeichert'));
      if (ok) await s.reload();
    } finally {
      setBusy(false);
      if (logoFile.current) logoFile.current.value = '';
    }
  };
  const removeLogo = async () => {
    setBusy(true);
    const ok = await act(() => api.del('/api/me/company-logo'), t('Logo entfernt'));
    if (ok) await s.reload();
    setBusy(false);
  };
  const saveCompany = async () => {
    const ok = await act(() => api.put('/api/me/profile', { company: company.trim() }), t('Firma gespeichert'));
    if (ok) await s.reload();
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
      <Field label={t('Firma')} hint={t('Steht in Besprechungen unter deinem Namen, z. B. „MUSTER GMBH · GASTGEBER“.')}>
        <div style={{ display: 'flex', gap: 8 }}>
          <Input value={company} onChange={setCompany} maxLength={60} autoComplete="organization" placeholder={t('z. B. Muster GmbH')} />
          <button type="button" className="btn" onClick={() => void saveCompany()} disabled={company.trim() === (s.user.company ?? '')}>
            {t('Speichern')}
          </button>
        </div>
      </Field>
      <div className="profile-row profile-logo-row">
        <button type="button" className="profile-logo" onClick={() => logoFile.current?.click()} disabled={busy} aria-label={t('Firmenlogo ändern')}>
          {logo ? <img src={logo} alt="" /> : <span>{t('Logo')}</span>}
        </button>
        <div className="profile-actions">
          <button type="button" className="btn" onClick={() => logoFile.current?.click()} disabled={busy}>
            {logo ? t('Anderes Logo …') : t('Firmenlogo hochladen …')}
          </button>
          {logo && (
            <button type="button" className="btn ghost" onClick={() => void removeLogo()} disabled={busy}>
              {t('Logo entfernen')}
            </button>
          )}
          <p className="muted small">{t('Erscheint in Besprechungen auf einem hellen Feld vorn in deiner Namensleiste. Am besten ein PNG mit durchsichtigem Hintergrund, eher breit als hoch.')}</p>
        </div>
        <input ref={logoFile} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml" hidden onChange={(e) => void uploadLogo(e.target.files?.[0])} />
      </div>
      <p className="muted small">
        {t('Anmelde-E-Mail')}: {s.user.email}
      </p>
    </div>
  );
}
