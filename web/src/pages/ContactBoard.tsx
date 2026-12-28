import { useState } from 'react';
import { api, name } from '../api';
import { useT } from '../i18n';
import { TagChips } from '../tag-chip';
import { useTags } from '../tags';
import { act, navigate, pressable, Select, Spinner, useLoad } from '../ui';

/**
 * Contacts as a board (Kontakte → Board, docs/sales.md#contacts-board-view): columns by the person responsible, by a choice field
 * (Einstellungen → Eigene Felder, type "Auswahl") or by tags you pick. Dragging a card – or the "verschieben nach" menu on the
 * card, which also works on a phone and with the keyboard – changes that value through PATCH /api/contacts/:id. It shows the
 * contacts of the current search and filters, at most LIMIT; the choice of grouping is kept in this browser.
 */

const LIMIT = 500;
const KEY = 'pghl_contacts_board';

type Group = { by: 'owner' } | { by: 'field'; field: string } | { by: 'tags'; tags: string[] };
type Column = { key: string; label: string };

function savedGroup(): Group | null {
  try {
    const g = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (g?.by === 'owner') return { by: 'owner' };
    if (g?.by === 'field' && typeof g.field === 'string') return { by: 'field', field: g.field };
    if (g?.by === 'tags' && Array.isArray(g.tags)) return { by: 'tags', tags: g.tags.map(String).slice(0, 12) };
  } catch {}
  return null;
}

export function ContactBoard({ qs }: { qs: string }) {
  const t = useT('contacts');
  const [stored, setStored] = useState<Group | null>(savedGroup);
  const [over, setOver] = useState<string | null>(null);
  const fields = useLoad(() => api.get<any[]>('/api/custom-fields'), []);
  const users = useLoad(() => api.get<any[]>('/api/users').catch(() => []), []);
  const allTags = useTags();
  const contacts = useLoad(() => api.get<any>(`/api/contacts?${qs}&limit=${LIMIT}`), [qs]);
  if (!fields.data || !users.data || !contacts.data) return <Spinner />;

  const choice = fields.data.filter((f) => f.type === 'select' && Array.isArray(f.options) && f.options.length);
  // Without a saved choice: the first choice field (that is what boards are usually for), else the person responsible.
  const group: Group = stored && (stored.by !== 'field' || choice.some((f) => f.key === stored.field)) ? stored : choice[0] ? { by: 'field', field: choice[0].key } : { by: 'owner' };
  const setGroup = (g: Group) => {
    setStored(g);
    try {
      localStorage.setItem(KEY, JSON.stringify(g));
    } catch {}
  };
  const list: any[] = contacts.data.contacts ?? [];

  // --- columns and where a contact belongs ---
  let columns: Column[];
  let place: (c: any) => string;
  if (group.by === 'owner') {
    columns = [{ key: '', label: t('Nicht zugewiesen') }, ...users.data.map((u) => ({ key: String(u.id), label: String(u.name || u.email || u.id) }))];
    place = (c) => (c.assigned_to && columns.some((x) => x.key === c.assigned_to) ? c.assigned_to : '');
  } else if (group.by === 'field') {
    const f = choice.find((x) => x.key === group.field)!;
    const opts: string[] = f.options.map(String);
    // values that are not (or no longer) an option get a column of their own, so no contact disappears
    const extra = [...new Set(list.map((c) => String(c.custom?.[f.key] ?? '')).filter((v) => v && !opts.includes(v)))];
    columns = [...opts, ...extra].map((o) => ({ key: o, label: o })).concat({ key: '', label: t('Ohne Wert') });
    place = (c) => String(c.custom?.[f.key] ?? '');
  } else {
    columns = group.tags.map((g) => ({ key: g, label: g })).concat({ key: '', label: t('Ohne diese Tags') });
    place = (c) => group.tags.find((g) => (c.tags ?? []).includes(g)) ?? '';
  }

  const move = async (contactId: string, to: string) => {
    const c = list.find((x) => x.id === contactId);
    if (!c || place(c) === to) return;
    let body: Record<string, unknown>;
    let next: any;
    if (group.by === 'owner') {
      body = { assigned_to: to || null };
      next = { ...c, assigned_to: to || null };
    } else if (group.by === 'field') {
      body = { custom: { [group.field]: to } };
      next = { ...c, custom: { ...c.custom, [group.field]: to } };
    } else {
      // a contact sits in one tag column: the board's other tags come off, the new one goes on
      const tags = [...(c.tags ?? []).filter((x: string) => !group.tags.includes(x)), ...(to ? [to] : [])];
      body = { tags };
      next = { ...c, tags };
    }
    contacts.setData({ ...contacts.data, contacts: list.map((x) => (x.id === contactId ? next : x)) });
    const ok = await act(() => api.patch(`/api/contacts/${contactId}`, body));
    if (ok === undefined) contacts.reload();
  };

  const groupValue = group.by === 'field' ? `field:${group.field}` : group.by;
  const groupOptions: [string, string][] = [...choice.map((f): [string, string] => [`field:${f.key}`, f.label]), ['owner', t('Zuständige Person')], ['tags', t('Tags')]];
  const onGroup = (v: string) => setGroup(v === 'owner' ? { by: 'owner' } : v === 'tags' ? { by: 'tags', tags: group.by === 'tags' ? group.tags : allTags.slice(0, 4) } : { by: 'field', field: v.slice(6) });
  const total = Number(contacts.data.total ?? list.length);

  return (
    <div data-tour="contacts-board">
      <div className="row" style={{ gap: 10, flexWrap: 'wrap', marginBottom: 10, alignItems: 'center' }}>
        <span className="muted small">{t('Spalten nach')}</span>
        <div style={{ width: 220 }}>
          <Select value={groupValue} onChange={onGroup} aria={t('Spalten nach')} options={groupOptions} />
        </div>
        {group.by === 'tags' && (
          <>
            {group.tags.map((g) => (
              <span key={g} className="chip">
                {g}{' '}
                <button type="button" className="icon-btn" aria-label={t('Spalte {name} entfernen', { name: g })} onClick={() => setGroup({ by: 'tags', tags: group.tags.filter((x) => x !== g) })}>
                  ×
                </button>
              </span>
            ))}
            {group.tags.length < 12 && (
              <div style={{ width: 180 }}>
                <Select value="" onChange={(v) => v && setGroup({ by: 'tags', tags: [...group.tags, v] })} placeholder={t('+ Tag-Spalte')} aria={t('Tag als Spalte hinzufügen')} options={allTags.filter((x) => !group.tags.includes(x))} />
              </div>
            )}
          </>
        )}
        {!choice.length && group.by !== 'field' && <span className="muted small">{t('Tipp: Ein eigenes Feld vom Typ „Auswahl“ (z. B. Status) ergibt eigene Spalten.')}</span>}
      </div>
      {total > list.length && <p className="muted small">{t('Das Board zeigt die ersten {shown} von {total} Kontakten – grenze mit Suche oder Filtern ein.', { shown: list.length, total })}</p>}
      <div className="kanban contact-board">
        {columns.map((col) => {
          const items = list.filter((c) => place(c) === col.key);
          return (
            <section
              key={col.key || '∅'}
              className={`kcol${over === col.key ? ' over' : ''}`}
              aria-label={col.label}
              onDragOver={(e) => (e.preventDefault(), setOver(col.key))}
              onDragLeave={() => setOver(null)}
              onDrop={(e) => (e.preventDefault(), setOver(null), move(e.dataTransfer.getData('text/plain'), col.key))}
            >
              <div className="kcol-head">
                <strong className="pii">{col.label}</strong>
                <div className="muted">{t.plural(items.length, { one: '{n} Kontakt', other: '{n} Kontakte' })}</div>
              </div>
              <div className="kcol-body">
                {items.map((c) => (
                  <div key={c.id} className="kcard" draggable onDragStart={(e) => e.dataTransfer.setData('text/plain', c.id)} {...pressable(() => navigate(`contacts/${c.id}`))}>
                    <strong className="pii">{name(c)}</strong>
                    {(c.company || c.email || c.phone) && <div className="muted small pii">{c.company || c.email || c.phone}</div>}
                    {c.tags?.length ? <TagChips tags={c.tags} max={3} /> : null}
                    <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} style={{ marginTop: 6 }}>
                      <select className="small" value={col.key} aria-label={t('{name} verschieben nach', { name: name(c) })} onChange={(e) => move(c.id, e.target.value)}>
                        {columns.map((x) => (
                          <option key={x.key || '∅'} value={x.key}>
                            {x.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
