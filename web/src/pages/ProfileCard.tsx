import { useRef, useState } from 'react';
import { api } from '../api';
import { refreshAvatars } from '../avatars';
import { useT } from '../i18n';
import { useSession } from '../session';
import { looksLikeSite, logoPng, squareJpeg } from '../pictures';
import { Field, Input, act, toastError } from '../ui';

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
  const [site, setSite] = useState('');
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
  // "Fill in from website": the server finds the logo on that site, the browser fits it like an uploaded one
  const logoFromSite = async () => {
    if (!looksLikeSite(site)) return toastError(t('Bitte gib eine Web-Adresse ein, z. B. muster-gmbh.de'));
    setBusy(true);
    try {
      const found = await api.post<{ data: string }>('/api/me/company-logo/from-site', { url: site.trim() }).catch((e) => (toastError((e as Error).message), null));
      if (!found) return;
      const data = await logoPng(found.data).catch(() => null);
      if (!data) return toastError(t('Das Logo dieser Website kann der Browser nicht öffnen – lade es bitte selbst hoch.'));
      const ok = await act(() => api.post('/api/me/company-logo', { data }), t('Logo von der Website übernommen'));
      if (ok) await s.reload();
    } finally {
      setBusy(false);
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
      <Field label={t('Logo von deiner Website holen')} hint={t('Gib die Adresse eurer Website ein – das Logo wird gesucht und hier eingesetzt. Passt es nicht, lade einfach ein anderes hoch.')}>
        <form
          style={{ display: 'flex', gap: 8 }}
          onSubmit={(e) => {
            e.preventDefault();
            void logoFromSite();
          }}
        >
          <Input value={site} onChange={setSite} maxLength={300} inputMode="url" autoComplete="url" placeholder={t('z. B. muster-gmbh.de')} />
          <button type="submit" className="btn" disabled={busy || !site.trim()}>
            {t('Logo holen')}
          </button>
        </form>
      </Field>
      <p className="muted small">
        {t('Anmelde-E-Mail')}: {s.user.email}
      </p>
    </div>
  );
}
