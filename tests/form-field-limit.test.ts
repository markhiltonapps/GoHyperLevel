import { describe, expect, it } from 'vitest';
import { cleanFields, MAX_FIELDS } from '../server/services/form-fields.js';

/** Long intake forms keep every question; past the limit the form is refused, never cut short. */
const many = (n: number) => Array.from({ length: n }, (_, i) => ({ type: 'text', label: `Question ${i + 1}`, key: `q${i + 1}` }));

describe('form field limit', () => {
  it('keeps all 146 questions of a long patient form', () => {
    const out = cleanFields(many(146));
    expect(out).toHaveLength(146);
    expect(out.at(-1)!.label).toBe('Question 146');
  });

  it('accepts exactly the limit and refuses one more with a clear message', () => {
    expect(cleanFields(many(MAX_FIELDS))).toHaveLength(MAX_FIELDS);
    expect(() => cleanFields(many(MAX_FIELDS + 1))).toThrow(/höchstens 250 Felder/);
  });
});
