import type { DataLang } from '../i18n/data.js';
import { dataText } from '../i18n/data.js';
import { FORM_TEMPLATE_TEXTS } from '../i18n/data/templates-forms.js';
import { FORM_FIELD_NAMES, FORM_FIELD_TEXTS, FORM_TEMPLATE_FIXES } from '../i18n/data/templates-form-fields.js';
import type { FormField } from './form-fields.js';
import type { Template } from './form-templates.js';

/**
 * A form template in the reader's language (docs/forms.md#templates): the templates in form-templates.ts are written in
 * German, and opening or using one in English or Spanish gives a form with no German in it – questions, answer choices,
 * points and jumps (they follow the choices), hints, buttons, the welcome screen, results, thank-you text and tags. The
 * field names (what a submission and the export show as columns) become English words, and formulas and conditions
 * follow them. A few templates also get numbers that fit the reader (square feet and dollars instead of m² and €).
 * German (lang null) keeps the template as written.
 */
export function localTemplate(t: Template, lang: DataLang | null): Template {
  if (!lang) return t;
  const tx = (s: string | undefined) => (s ? dataText(s, lang, FORM_FIELD_TEXTS) : s);
  const nm = (s: string) => FORM_FIELD_NAMES[s] ?? s;
  const formula = (f: string) => f.replace(/[A-Za-z_][A-Za-z0-9_]*/g, (w) => FORM_FIELD_NAMES[w] ?? w);
  const fields = t.fields.map((f): FormField => {
    const out: FormField = { ...f, label: tx(f.label) ?? '', name: nm(f.name) };
    if (f.placeholder) out.placeholder = tx(f.placeholder);
    if (f.hint) out.hint = tx(f.hint);
    if (f.options) out.options = f.options.map((o) => tx(o) ?? o);
    if (f.labels) out.labels = [tx(f.labels[0]) ?? '', tx(f.labels[1]) ?? ''];
    if (f.points) out.points = Object.fromEntries(Object.entries(f.points).map(([k, v]) => [tx(k) ?? k, v]));
    if (f.jumps) out.jumps = f.jumps.map((j) => ({ ...j, value: tx(j.value) ?? '' }));
    if (f.show_if) out.show_if = { ...f.show_if, field: nm(f.show_if.field), value: tx(f.show_if.value) ?? '' };
    if (f.formula) out.formula = formula(f.formula);
    return { ...out, ...FORM_TEMPLATE_FIXES[`${t.id}.${f.name}`] };
  });
  const s = t.settings;
  const settings = { ...s };
  for (const k of ['title', 'description', 'thank_you', 'submit_text'] as const) if (typeof s[k] === 'string') settings[k] = tx(s[k]);
  if (s.welcome) settings.welcome = { title: tx(s.welcome.title) ?? '', text: tx(s.welcome.text) ?? '', button: tx(s.welcome.button) ?? '' };
  if (Array.isArray(s.endings)) settings.endings = s.endings.map((e) => ({ ...e, title: tx(e.title) ?? '', text: tx(e.text) ?? '', tag: tx(e.tag) ?? '' }));
  if (Array.isArray(s.tags)) settings.tags = s.tags.map((x: string) => tx(x));
  return { ...t, name: dataText(t.name, lang, FORM_TEMPLATE_TEXTS), description: dataText(t.description, lang, FORM_TEMPLATE_TEXTS), fields, settings };
}

/** The defaults a used template falls back to, in the reader's language. */
export const templateDefaults = (lang: DataLang | null) => ({
  submit_text: dataText('Absenden', lang, FORM_FIELD_TEXTS),
  thank_you: dataText('Danke! Wir melden uns in Kürze.', lang, FORM_FIELD_TEXTS),
});
