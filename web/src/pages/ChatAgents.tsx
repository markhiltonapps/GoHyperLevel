import { useState } from 'react';
import { api } from '../api';
import { useT } from '../i18n';
import { Badge, Check, CodeBox, Empty, Field, Input, Modal, PageHead, Select, Spinner, Textarea, act, confirmAsk, navigate, useLoad } from '../ui';

/**
 * Website AI agents of a sub-account (Einstellungen → Live-Chat): as many as wanted, each with its own instructions,
 * facts, greeting, look and voice, each on its own websites. The main agent is the sub-account's KI-Assistent.
 * Server: server/modules/chat-agents.ts. Docs: docs/livechat-voice.md#several-ai-agents.
 */

interface Agent {
  id: string;
  main: boolean;
  name: string;
  enabled: boolean;
  voice: boolean;
  assistant_name?: string;
  persona?: string;
  facts?: string;
  title?: string;
  greeting?: string;
  color?: string;
  voice_lang?: string;
  use_site_pages?: boolean;
  use_faq_blocks?: boolean;
  use_project_profile?: boolean;
  source?: string;
  sites: { id: string; name: string; chat_on: boolean }[];
  embed: string;
}

const BLANK = { name: '', assistant_name: '', persona: '', facts: '', title: '', greeting: '', color: '', voice_lang: '', enabled: true, voice: true, use_site_pages: true, use_faq_blocks: true, use_project_profile: true };

export function ChatAgents() {
  const t = useT('settings');
  const list = useLoad(() => api.get<{ agents: Agent[] }>('/api/chat-agents'), []);
  const funnels = useLoad(() => api.get<any[]>('/api/funnels').catch(() => []), []);
  const [edit, setEdit] = useState<(typeof BLANK & { id?: string }) | null>(null);
  const [embed, setEmbed] = useState<Agent | null>(null);
  if (!list.data) return <Spinner />;
  const agents = list.data.agents;
  const sites = (funnels.data ?? []).map((f) => [f.id, f.name] as [string, string]);

  const open = async (a?: Agent) => {
    if (!a) return setEdit({ ...BLANK });
    const full = await act(() => api.get<Agent>(`/api/chat-agents/${a.id}`));
    if (full) setEdit({ ...BLANK, ...Object.fromEntries(Object.entries(full).map(([k, v]) => [k, v ?? ''])), id: full.id } as any);
  };
  const save = async () => {
    if (!edit) return;
    const { id, ...body } = edit;
    const ok = await act(() => (id ? api.patch(`/api/chat-agents/${id}`, body) : api.post('/api/chat-agents', body)), t('Gespeichert'));
    if (ok) {
      setEdit(null);
      list.reload();
    }
  };
  const putOn = (a: Agent, site: string) => site && act(() => api.post(`/api/chat-agents/${a.id}/site`, { site }), t('Auf der Website eingebaut')).then(list.reload);
  const remove = (a: Agent) => confirmAsk(t('KI-Agent „{name}“ löschen? Seine Websites bekommen wieder den Haupt-Agenten.', { name: a.name })) && act(() => api.del(`/api/chat-agents/${a.id}`)).then(list.reload);

  return (
    <div className="card" style={{ maxWidth: 960 }} data-tour="settings-chat-agents">
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <h2 style={{ margin: 0 }}>{t('Website-KI-Agenten')}</h2>
        <button className="btn" onClick={() => open()}>
          {t('+ KI-Agent')}
        </button>
      </div>
      <p className="muted">{t('Jeder Agent hat eigene Anweisungen, Fakten, Begrüßung und Stimme und kennt nur die Seiten seiner Websites. KI-Modell, Schlüssel und Übergabe an das Team gelten für alle (KI-Assistent).')}</p>
      {agents.length < 2 && <Empty>{t('Noch keine eigenen Agenten – alle Websites nutzen den Haupt-Agenten.')}</Empty>}
      <table className="t">
        <thead>
          <tr>
            <th>{t('Agent')}</th>
            <th>{t('Websites')}</th>
            <th>{t('Auf Website einbauen')}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {agents.map((a) => (
            <tr key={a.id}>
              <td>
                <strong>{a.name}</strong> {a.main && <Badge tone="blue">{t('Haupt-Agent')}</Badge>} {!a.enabled && <Badge>{t('aus')}</Badge>} {a.voice && <Badge tone="green">{t('Sprache')}</Badge>} {a.source === 'votel' && <Badge tone="purple">{'Votel.ai'}</Badge>}
              </td>
              <td>{a.sites.length ? a.sites.map((s) => s.name).join(', ') : <span className="muted">{a.main ? t('alle übrigen') : '—'}</span>}</td>
              <td style={{ minWidth: 180 }}>
                <Select value="" onChange={(v) => putOn(a, v)} aria={t('Auf Website einbauen')} placeholder={t('Website wählen …')} options={sites} />
              </td>
              <td style={{ whiteSpace: 'nowrap' }}>
                <button className="btn small ghost" onClick={() => setEmbed(a)}>
                  {t('Einbau-Code')}
                </button>
                {!a.main && (
                  <>
                    <button className="btn small ghost" onClick={() => open(a)}>
                      {t('Bearbeiten')}
                    </button>
                    <button className="icon-btn" onClick={() => remove(a)} aria-label={t('Löschen')}>
                      ✕
                    </button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {embed && (
        <Modal title={t('Einbau-Code: {name}', { name: embed.name })} onClose={() => setEmbed(null)}>
          <p className="muted">{t('Vor </body> jeder fremden Website einfügen. Für Websites aus NeatoOS reicht „Auf Website einbauen“.')}</p>
          <CodeBox text={embed.embed} />
        </Modal>
      )}
      {edit && (
        <Modal
          wide
          title={edit.id ? t('KI-Agent bearbeiten') : t('Neuer KI-Agent')}
          onClose={() => setEdit(null)}
          footer={
            <button className="btn" disabled={!edit.name.trim()} onClick={save}>
              {t('Speichern')}
            </button>
          }
        >
          <div className="row">
            <Field label={t('Name (nur intern)')}>
              <Input value={edit.name} onChange={(v) => setEdit({ ...edit, name: v })} placeholder={t('z. B. Keystone Drive Listing Assistant')} />
            </Field>
            <Field label={t('Name im Gespräch')}>
              <Input value={edit.assistant_name} onChange={(v) => setEdit({ ...edit, assistant_name: v })} placeholder={t('z. B. Kim')} />
            </Field>
          </div>
          <Check checked={edit.enabled} onChange={(v) => setEdit({ ...edit, enabled: v })} label={t('Agent antwortet auf seinen Websites')} />
          <Field label={t('Anweisungen (Rolle, Ton, Ziel)')}>
            <Textarea value={edit.persona} onChange={(v) => setEdit({ ...edit, persona: v })} rows={6} />
          </Field>
          <Field label={t('Fakten (Preise, Öffnungszeiten, Antworten)')}>
            <Textarea value={edit.facts} onChange={(v) => setEdit({ ...edit, facts: v })} rows={6} />
          </Field>
          <div className="row">
            <Field label={t('Titel')}>
              <Input value={edit.title} onChange={(v) => setEdit({ ...edit, title: v })} />
            </Field>
            <Field label={t('Begrüßung')}>
              <Input value={edit.greeting} onChange={(v) => setEdit({ ...edit, greeting: v })} />
            </Field>
            <Field label={t('Farbe')}>
              <input type="color" value={edit.color || '#2563eb'} onChange={(e) => setEdit({ ...edit, color: e.target.value })} aria-label={t('Farbe')} />
            </Field>
          </div>
          <div className="row">
            <Check checked={edit.voice} onChange={(v) => setEdit({ ...edit, voice: v })} label={t('Besucher können mit dem Agenten sprechen')} />
            <Field label={t('Sprache der Erkennung')} hint={t('Leer: Sprache der Website bzw. des Browsers')}>
              <Input value={edit.voice_lang} onChange={(v) => setEdit({ ...edit, voice_lang: v })} placeholder={t('z. B. de-DE')} />
            </Field>
          </div>
          <Check checked={edit.use_site_pages} onChange={(v) => setEdit({ ...edit, use_site_pages: v })} label={t('Kennt die Texte seiner Websites')} />
          <Check checked={edit.use_faq_blocks} onChange={(v) => setEdit({ ...edit, use_faq_blocks: v })} label={t('Kennt die FAQ seiner Websites')} />
          <Check checked={edit.use_project_profile} onChange={(v) => setEdit({ ...edit, use_project_profile: v })} label={t('Kennt das Firmenprofil des Unterkontos')} />
        </Modal>
      )}
    </div>
  );
}

/** The menu page "KI-Agenten" (next to Funnels & Websites): the agents, plus the ways to get more. */
export function AiAgentsPage() {
  const t = useT('settings');
  return (
    <>
      <PageHead title={t('KI-Agenten')} sub={t('Chat- und Sprach-Agenten für deine Websites – so viele du willst, jeder mit eigener Website.')}>
        <button className="btn secondary" onClick={() => navigate('settings/import')}>
          {t('Aus Votel.ai übernehmen')}
        </button>
        <button className="btn secondary" onClick={() => navigate('settings/ai')}>
          {t('KI-Modell & Schlüssel')}
        </button>
      </PageHead>
      <ChatAgents />
    </>
  );
}
