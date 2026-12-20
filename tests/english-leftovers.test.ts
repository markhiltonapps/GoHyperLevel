import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { parseTaskArgs } from '../server/modules/teamchat-commands.js';
import { say, spokenText } from '../server/services/twilio.js';
import { localizeDefaults } from '../server/i18n/default-names.js';
import { publicEn } from '../server/i18n/public-en.js';
import { fmtLocale } from '../server/i18n/fmt-locale.js';

/** German leftovers on an English install (PGHL_CONTENT_LANGUAGE=en): shared pages, team chat, calls, built-in names. */

let t: Awaited<ReturnType<typeof startTestApp>>;
const before = process.env.PGHL_CONTENT_LANGUAGE;
beforeAll(async () => {
  process.env.PGHL_CONTENT_LANGUAGE = 'en';
  t = await startTestApp();
  await t.setup();
});
afterAll(async () => {
  if (before === undefined) delete process.env.PGHL_CONTENT_LANGUAGE;
  else process.env.PGHL_CONTENT_LANGUAGE = before;
  await t.close();
});

describe('dates and numbers', () => {
  it('format in US English on an English install', () => {
    expect(fmtLocale()).toBe('en-US');
  });
});

describe('public pages', () => {
  it('translate the footer of a shared wiki page, also next to a date', () => {
    const html = publicEn('<html lang="de"><body><span>Nur ansehen</span><p>Aktualisiert am 12/20/2026</p><footer>Geteilt aus NeatoOS · <a>Als PDF laden</a></footer></body></html>');
    expect(html).toContain('lang="en"');
    expect(html).toContain('View only');
    expect(html).toContain('Download as PDF');
    expect(html).not.toMatch(/Nur ansehen|Aktualisiert am|Als PDF laden/);
  });
});

describe('team chat', () => {
  it('reads /task in English: weekday, tomorrow and a US short date', () => {
    const o = { today: '2026-12-20', mentions: [], us: true };
    expect(parseTaskArgs('call the dentist tomorrow', o)).toMatchObject({ title: 'call the dentist', due: '2026-12-21' });
    expect(parseTaskArgs('send the quote by 1/5', o).due).toBe('2027-01-05');
    expect(parseTaskArgs('order cards next friday', o).due).toMatch(/^2026-12-2\d$/);
  });

  it('starts with a #general channel instead of #allgemein', async () => {
    const list = (await t.api.get('/api/team-chat/channels')).data;
    const names = (Array.isArray(list) ? list : list.channels).map((c: any) => c.name);
    expect(names).toContain('general');
    expect(names).not.toContain('allgemein');
  });
});

describe('help desk', () => {
  it('creates the built-in ticket categories in English', async () => {
    const s = (await t.api.get('/api/helpdesk/settings')).data;
    expect(s.settings.categories).toEqual(['General', 'Technical', 'Billing', 'Complaint']);
  });
});

describe('phone calls', () => {
  it('speak the built-in sentences in English with an English voice; own texts stay as written', () => {
    expect(spokenText('Diese Eingabe kenne ich nicht.')).toBe('Sorry, that is not a valid option.');
    expect(say('Es wurde keine Taste gedrückt. Auf Wiederhören.')).toContain('language="en-US"');
    expect(spokenText('Guten Tag bei Zahnarzt Müller')).toBe('Guten Tag bei Zahnarzt Müller');
  });
});

describe('built-in names', () => {
  it('show in the viewer language without touching names people typed or ticket categories', () => {
    const out = localizeDefaults({ statuses: [{ id: 's1', name: 'In Arbeit' }, { id: 's2', name: 'Warten auf Kunde' }], category: 'Allgemein', categories: ['Technik'] }, 'en') as any;
    expect(out.statuses.map((s: any) => s.name)).toEqual(['In progress', 'Warten auf Kunde']);
    expect(out.category).toBe('Allgemein');
    expect(out.categories).toEqual(['Technik']);
  });
});
