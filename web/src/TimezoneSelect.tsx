import { useMemo } from 'react';
import { intlLocale, useT } from './i18n';

/**
 * A time zone dropdown: the usual zones first, with their everyday name and the current UTC offset ("Central Time –
 * Chicago (GMT-6)"), then every zone the browser knows (IANA names). Typing in the closed list jumps to a match, as in
 * any native select. A stored zone that is not in the list (an old or unusual value) is kept as the first option.
 */
const COMMON_EN = ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles', 'America/Anchorage', 'Pacific/Honolulu', 'America/Puerto_Rico', 'America/Toronto', 'America/Vancouver', 'America/Mexico_City', 'Europe/London', 'Europe/Berlin', 'Australia/Sydney', 'UTC'];
const COMMON_DE = ['Europe/Berlin', 'Europe/Vienna', 'Europe/Zurich', 'Europe/London', 'Europe/Paris', 'Europe/Madrid', 'Europe/Rome', 'Europe/Amsterdam', 'Europe/Warsaw', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'UTC'];

function allZones(): string[] {
  try {
    const all = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone');
    if (all?.length) return all;
  } catch {
    /* older browsers: the common zones only */
  }
  return [...new Set([...COMMON_EN, ...COMMON_DE])];
}

function part(tz: string, locale: string, style: 'longGeneric' | 'shortOffset'): string {
  try {
    return new Intl.DateTimeFormat(locale, { timeZone: tz, timeZoneName: style }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value ?? '';
  } catch {
    return '';
  }
}

const city = (tz: string) => (tz.split('/').pop() || tz).replace(/_/g, ' ');

/** The browser's own zone (a sensible default for a new sub-account). */
export function browserZone(fallback = 'UTC'): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || fallback;
  } catch {
    return fallback;
  }
}

export function TimezoneSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const t = useT('shell');
  const locale = intlLocale();
  const { common, rest } = useMemo(() => {
    const zones = allZones();
    const known = new Set(zones);
    const pick = (locale.startsWith('de') ? COMMON_DE : COMMON_EN).filter((z) => z === 'UTC' || known.has(z));
    const label = (tz: string, friendly: boolean) => {
      if (tz === 'UTC') return 'UTC'; // i18n-ignore (zone name)
      const off = part(tz, locale, 'shortOffset');
      const name = friendly ? part(tz, locale, 'longGeneric') : '';
      const place = friendly ? city(tz) : tz.replace(/_/g, ' ');
      return `${name && !/^GMT|^UTC/.test(name) ? `${name} – ` : ''}${place}${off ? ` (${off})` : ''}`;
    };
    const commonSet = new Set(pick);
    return {
      common: pick.map((z) => [z, label(z, true)] as const),
      rest: zones.filter((z) => !commonSet.has(z)).map((z) => [z, label(z, false)] as const),
    };
  }, [locale]);
  const inList = !value || common.some(([z]) => z === value) || rest.some(([z]) => z === value);
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {!inList && <option value={value}>{value}</option>}
      <optgroup label={t('Häufig')}>
        {common.map(([z, l]) => (
          <option key={z} value={z}>
            {l}
          </option>
        ))}
      </optgroup>
      <optgroup label={t('Alle Zeitzonen')}>
        {rest.map(([z, l]) => (
          <option key={z} value={z}>
            {l}
          </option>
        ))}
      </optgroup>
    </select>
  );
}
