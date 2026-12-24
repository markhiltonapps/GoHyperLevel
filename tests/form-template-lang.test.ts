import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers';
import { TEMPLATES } from '../server/services/form-templates';
import { localTemplate } from '../server/services/form-template-lang';
import { FORM_FIELD_NAMES, FORM_FIELD_TEXTS } from '../server/i18n/data/templates-form-fields';
import { isChoice } from '../server/services/form-fields';

const EN = { 'x-pghl-lang': 'en' };
const ES = { 'x-pghl-lang': 'es' };
/** Words and letters that give German away (the templates' own texts are checked against the dictionary below). */
const GERMAN = /[äöüÄÖÜß€]|\b(und|oder|nicht|bitte|deine?|dich|wir|uns|Danke|Anfrage|Vorname|Nachname|Telefon|Nachricht|Absenden)\b/;

/** Every text a template shows: labels, choices, hints, buttons, welcome screen, results, thank-you text, tags. */
function texts(t: ReturnType<typeof localTemplate>): string[] {
  const out: string[] = [];
  for (const f of t.fields) {
    out.push(f.label, f.placeholder ?? '', f.hint ?? '', ...(f.options ?? []), ...(f.labels ?? []), ...Object.keys(f.points ?? {}), ...(f.jumps ?? []).map((j) => j.value ?? ''));
  }
  const s = t.settings as Record<string, any>;
  out.push(s.title ?? '', s.description ?? '', s.thank_you ?? '', s.submit_text ?? '', ...(s.tags ?? []));
  if (s.welcome) out.push(s.welcome.title, s.welcome.text, s.welcome.button);
  for (const e of s.endings ?? []) out.push(e.title, e.text, e.tag);
  return out.filter((x) => x && !/^[\d:.\s]+$/.test(x));
}

describe('form templates in English and Spanish (docs/forms.md#templates)', () => {
  it('every German text and field name has an English and a Spanish version', () => {
    for (const t of TEMPLATES) {
      for (const x of texts(t)) {
        expect(FORM_FIELD_TEXTS.en[x], `${t.id}: ${x}`).toBeTruthy();
        expect(FORM_FIELD_TEXTS.es[x], `${t.id}: ${x}`).toBeTruthy();
      }
    }
    expect(Object.keys(FORM_FIELD_TEXTS.es).sort()).toEqual(Object.keys(FORM_FIELD_TEXTS.en).sort());
  });

  it.each(['en', 'es'] as const)('%s: no German left, names unique and in English, choices, points, jumps and formulas fit together', (lang) => {
    for (const de of TEMPLATES) {
      const t = localTemplate(de, lang);
      for (const x of texts(t)) expect(x, `${t.id}: ${x}`).not.toMatch(GERMAN);
      const names = t.fields.map((f) => f.name);
      expect(new Set(names).size, t.id).toBe(names.length);
      for (const n of names) expect(Object.keys(FORM_FIELD_NAMES), `${t.id}: ${n}`).not.toContain(n);
      for (const f of t.fields) {
        if (f.points && isChoice(f.type)) for (const k of Object.keys(f.points)) expect(f.options, `${t.id}.${f.name}: ${k}`).toContain(k);
        for (const j of f.jumps ?? []) if (j.value) expect(f.options, `${t.id}.${f.name}: ${j.value}`).toContain(j.value);
        if (f.show_if) expect(names, `${t.id}.${f.name}`).toContain(f.show_if.field);
        if (f.formula) for (const w of f.formula.match(/[A-Za-z_]\w*/g) ?? []) expect(names, `${t.id}.${f.name}: ${w}`).toContain(w);
      }
      expect(t.name, t.id).not.toBe(de.name);
    }
  });

  it('German stays as written', () => {
    for (const t of TEMPLATES) expect(localTemplate(t, null)).toBe(t);
  });
});

describe('opening and using a template in English and Spanish', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  beforeAll(async () => {
    t = await startTestApp();
    await t.setup();
  });
  afterAll(() => t.close());

  it('every template makes a working form with no German in it', async () => {
    const product = (await t.api.post('/api/products', { name: 'Online course', price_cents: 4900 })).data;
    for (const [lang, headers] of [['en', EN], ['es', ES]] as const) {
      for (const tpl of TEMPLATES) {
        const r = await t.api.post(`/api/forms/templates/${tpl.id}/use`, tpl.needs_product ? { product_id: product.id } : {}, headers);
        expect(r.status, `${lang} ${tpl.id}`).toBe(200);
        const form = (await t.api.get(`/api/forms/${r.data.id}`, headers)).data;
        expect(form.name, `${lang} ${tpl.id}`).not.toMatch(GERMAN);
        expect(texts({ ...tpl, fields: form.fields, settings: form.settings }).filter((x) => GERMAN.test(x)), `${lang} ${tpl.id}`).toEqual([]);
        const page = await t.api.raw(`/f/${r.data.id}`);
        expect(page.status, `${lang} ${tpl.id}`).toBe(200);
      }
    }
  });

  it('the detail view shows what using the template creates', async () => {
    const detail = (await t.api.get('/api/forms/templates/lead-qualifizierung', EN)).data;
    expect(detail.name).toBe('Lead qualification');
    expect(detail.settings.welcome.button).toBe("Let's go");
    expect(detail.settings.endings.map((e: any) => e.tag)).toEqual(['lead:hot', 'lead:warm', 'lead:cold']);
    const budget = detail.fields.find((f: any) => f.name === 'budget');
    expect(budget.options).toEqual(['No budget', 'Up to $1,000', '$1,000 to $5,000', 'More than $5,000']);
    expect(budget.points['No budget']).toBe(0);
    expect(budget.jumps[0].value).toBe('No budget');
    const es = (await t.api.get('/api/forms/templates/nps-umfrage', ES)).data;
    expect(es.fields[0].label).toBe('¿Qué probabilidad hay de que nos recomiendes?');
    expect(es.fields[1].show_if.field).toBe('nps');
    expect(es.fields.map((f: any) => f.name)).toEqual(['nps', 'liked_most', 'improve', 'anything_else', 'email']);
  });

  it('the painting calculator counts in square feet and shows the sub-account currency', async () => {
    t.app.db.run("UPDATE locations SET settings = json_set(COALESCE(NULLIF(settings, ''), '{}'), '$.currency', 'USD')");
    const made = (await t.api.post('/api/forms/templates/preisrechner-maler/use', {}, EN)).data;
    const form = (await t.api.get(`/api/forms/${made.id}`, EN)).data;
    const calc = form.fields.find((f: any) => f.type === 'calculator');
    expect(calc.formula).toBe('area * 1.2 + ceilings * area * 0.1 + windows * 25');
    const res = await t.api.post(`/api/public/forms/${made.id}/submit`, { area: '1000', windows: '2', ceilings: 'Yes', first_name: 'Dana', email: 'dana.ruiz@example.com', consent: 'yes' });
    expect(res.status).toBe(200);
    const sub = t.app.db.get<{ data: string }>('SELECT data FROM form_submissions WHERE form_id = ? ORDER BY created_at DESC', made.id);
    // 1000 sq ft × $1.20 + ceilings 5 × 1000 × 0.1 + 2 windows × $25
    expect(JSON.parse(sub!.data)['Your estimate (before tax, not binding)']).toMatch(/^\$1,750\.00$|^1\.750,00 \$$/);
    const page = await (await t.api.raw(`/f/${made.id}`)).text();
    expect(page).toContain('data-cur="USD"');
    t.app.db.run("UPDATE locations SET settings = json_remove(settings, '$.currency')");
  });

  it('a template used without the language header follows the sub-account (German here)', async () => {
    const made = (await t.api.post('/api/forms/templates/kontakt/use', {})).data;
    expect(made.name).toBe('Kontaktformular');
    const form = (await t.api.get(`/api/forms/${made.id}`)).data;
    expect(form.fields[0].label).toBe('Vorname');
  });
});
