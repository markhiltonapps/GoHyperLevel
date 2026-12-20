import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, Volume2, VolumeX, X } from 'lucide-react';
import { Icon } from '../icons';
import { api } from '../api';
import { useLocale, useT } from '../i18n';
import { useSession } from '../session';
import { Empty, Tabs, toast, useLoad } from '../ui';

/** Keeps the sticky panel inside the window: as tall as the room below its top edge, so the controls at its bottom stay in view. */
function useFitHeight() {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let raf = 0;
    const fit = () => {
      raf = 0;
      if (getComputedStyle(el).position !== 'sticky') return void (el.style.height = '');
      const top = Math.max(0, el.getBoundingClientRect().top);
      el.style.height = `${Math.max(360, Math.floor(window.innerHeight - top - 12))}px`;
    };
    const soon = () => void (raf ||= requestAnimationFrame(fit));
    fit();
    window.addEventListener('resize', soon);
    document.addEventListener('scroll', soon, { capture: true, passive: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', soon);
      document.removeEventListener('scroll', soon, { capture: true });
    };
  }, []);
  return ref;
}
import { startRealtime, type LiveState } from './agentLive';

/**
 * Talking to an AI agent before it goes on a website (KI-Agenten → an agent → Testen). Nothing is stored and no contact is made.
 *  - Testen: one conversation, spoken or typed. "Gespräch starten" is hands-free: with a Google Gemini key it is the realtime
 *    voice (Gemini Live: instant answers, the agent can be interrupted); otherwise listen → answer → speak in the agent's voice →
 *    listen again, in a loop. Typed messages get typed answers, read aloud on request. The controls stay at the bottom of the
 *    panel, and the panel is as tall as the window leaves room for (it never needs scrolling to reach them).
 *  - Website-Fenster: the real chat window of the agent's websites.
 * Server: modules/chat-agents.ts (…/test, …/voice, …/live-test) and modules/livechat-live.ts.
 */

interface Turn {
  role: 'user' | 'agent' | 'note';
  text: string;
}
interface VoiceInfo {
  realtime: boolean;
  tts: boolean;
  stt: boolean;
}
type Phase = 'off' | LiveState | 'thinking';
type TestAgent = { id: string; name: string; assistant_name: string; greeting: string; voice_lang: string; enabled: boolean; tts_voice: string; live_voice: string };

export function TestPane({ a, dirty, save, onClose }: { a: TestAgent; dirty: boolean; save: () => Promise<boolean>; onClose: () => void }) {
  const t = useT('settings');
  const locale = useLocale();
  const session = useSession();
  const info = useLoad(() => api.get<VoiceInfo>(`/api/chat-agents/${a.id}/voice`).catch(() => ({ realtime: false, tts: false, stt: false })), [a.id]);
  const [mode, setMode] = useState('talk');
  const [turns, setTurnsState] = useState<Turn[]>(() => (a.greeting ? [{ role: 'agent', text: a.greeting }] : []));
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [speak, setSpeak] = useState(false);
  const [phase, setPhase] = useState<Phase>('off');
  const [heard, setHeard] = useState('');
  const [engine, setEngine] = useState<'realtime' | 'classic' | ''>('');
  const [frameKey, setFrameKey] = useState(0);
  const turnsRef = useRef(turns);
  const speakRef = useRef(speak);
  speakRef.current = speak;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  // The running conversation: on, how to stop it, the recognizer and the answer being played.
  const talk = useRef<{ on: boolean; stop?: () => void; rec?: any; audio?: HTMLAudioElement; open?: 'user' | 'agent' | null; errors: number }>({ on: false, errors: 0 });
  const end = useRef<HTMLDivElement>(null);
  const box = useFitHeight();
  const lang = a.voice_lang || (locale === 'en' ? 'en-US' : locale === 'es' ? 'es-ES' : 'de-DE');
  const SR = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;

  const setTurns = (v: Turn[]) => {
    turnsRef.current = v;
    setTurnsState(v);
  };
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [turns, busy, heard]);
  useEffect(() => () => stopTalk(), []);

  /** One answer of the agent (and its voice when asked for). */
  const ask = async (text: string, voice: boolean): Promise<{ text: string; audio?: string } | null> => {
    if (dirtyRef.current && !(await save())) return null;
    const next: Turn[] = [...turnsRef.current, { role: 'user', text }];
    setTurns(next);
    setBusy(true);
    try {
      const r = await api.post<{ reply: string; handoff: boolean; handoff_reason: string; handoff_message?: string; audio?: string }>(`/api/chat-agents/${a.id}/test`, {
        messages: next.filter((x) => x.role !== 'note'),
        voice,
        speak: voice,
      });
      const out: Turn[] = [];
      if (r.reply) out.push({ role: 'agent', text: r.reply });
      if (r.handoff) {
        if (r.handoff_message) out.push({ role: 'agent', text: r.handoff_message });
        out.push({ role: 'note', text: t('Übergabe an das Team: {why}', { why: r.handoff_reason }) });
      }
      setTurns([...turnsRef.current, ...out]);
      return { text: out.filter((x) => x.role === 'agent').map((x) => x.text).join(' '), audio: r.audio };
    } catch (e) {
      setTurns([...turnsRef.current, { role: 'note', text: (e as Error).message }]);
      return null;
    } finally {
      setBusy(false);
    }
  };
  /** Plays an answer: the agent's own voice from the server, else the browser's. Resolves when it is over. */
  const play = (r: { text: string; audio?: string }) =>
    new Promise<void>((done) => {
      if (r.audio) {
        const el = new Audio(r.audio);
        talk.current.audio = el;
        el.onended = el.onerror = () => done();
        el.play().catch(() => done());
        return;
      }
      if (!window.speechSynthesis || !r.text) return done();
      const u = new SpeechSynthesisUtterance(r.text);
      u.lang = lang;
      u.onend = u.onerror = () => done();
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(u);
    });
  const hush = () => {
    talk.current.audio?.pause();
    talk.current.audio = undefined;
    window.speechSynthesis?.cancel();
  };

  // --- the standard voice: listen → answer → speak → listen again ---------------------------------------------------------
  const listenOnce = () => {
    if (!talk.current.on) return;
    setPhase('listening');
    const r = new SR();
    r.lang = lang;
    r.interimResults = true;
    r.continuous = false;
    let final = '';
    r.onresult = (e: any) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) final += res[0].transcript;
        else interim += res[0].transcript;
      }
      setHeard((final + interim).trim());
      talk.current.errors = 0;
    };
    r.onerror = (e: any) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        stopTalk();
        toast(t('Kein Zugriff auf das Mikrofon – bitte im Browser erlauben.'));
      } else if (e.error !== 'no-speech' && e.error !== 'aborted') talk.current.errors++;
    };
    r.onend = async () => {
      if (!talk.current.on || talk.current.rec !== r) return;
      const said = final.trim();
      setHeard('');
      if (!said) {
        if (talk.current.errors >= 3) {
          stopTalk();
          return void toast(t('Die Spracherkennung des Browsers antwortet nicht. Bitte Seite neu laden oder Chrome/Edge nutzen.'));
        }
        return listenOnce();
      }
      setPhase('thinking');
      const reply = await ask(said, true);
      if (!talk.current.on) return;
      if (reply?.text) {
        setPhase('speaking');
        await play(reply);
      }
      if (talk.current.on && talk.current.rec === r) listenOnce();
    };
    talk.current.rec = r;
    try {
      r.start();
    } catch {
      setTimeout(listenOnce, 300);
    }
  };
  const startClassic = () => {
    if (!SR) {
      stopTalk();
      return void setTurns([...turnsRef.current, { role: 'note', text: t('Dieser Browser kann nicht zuhören – bitte Chrome oder Edge nutzen, oder den Live-Test.') }]);
    }
    talk.current = { on: true, errors: 0 };
    setEngine('classic');
    listenOnce();
  };

  // --- the realtime voice (Gemini Live) -------------------------------------------------------------------------------------
  const addLive = (who: 'user' | 'model', text: string) => {
    const role = who === 'user' ? 'user' : 'agent';
    const cur = turnsRef.current;
    const last = cur[cur.length - 1];
    if (last && last.role === role && talk.current.open === role) setTurns([...cur.slice(0, -1), { role, text: last.text + text }]);
    else {
      talk.current.open = role;
      setTurns([...cur, { role, text: text.trimStart() }]);
    }
  };
  const startLive = () => {
    talk.current = { on: true, errors: 0, open: null };
    setEngine('realtime');
    talk.current.stop = startRealtime(
      a.id,
      {
        state: (s) => talk.current.on && setPhase(s),
        transcript: addLive,
        turnDone: () => {
          talk.current.open = null;
        },
        error: (message, fallback) => {
          if (!talk.current.on) return;
          if (message === 'mic') {
            stopTalk();
            return void toast(t('Kein Zugriff auf das Mikrofon – bitte im Browser erlauben.'));
          }
          if (!fallback) {
            stopTalk();
            if (message) setTurns([...turnsRef.current, { role: 'note', text: message }]);
            return;
          }
          setTurns([...turnsRef.current, { role: 'note', text: message ? t('Echtzeit-Stimme nicht verfügbar ({why}) – weiter mit der Standard-Stimme.', { why: message }) : t('Echtzeit-Stimme nicht verfügbar – weiter mit der Standard-Stimme.') }]);
          startClassic();
        },
        ended: () => stopTalk(),
      },
      async () => !dirtyRef.current || save(),
    );
  };

  function stopTalk() {
    const c = talk.current;
    c.on = false;
    c.stop?.();
    try {
      c.rec?.abort();
    } catch {
      /* not running */
    }
    talk.current = { on: false, errors: 0 };
    hush();
    setPhase('off');
    setHeard('');
  }
  const orb = () => {
    if (phase === 'off') return info.data?.realtime ? startLive() : startClassic();
    // Standard voice: a tap while the agent speaks interrupts it and listens. Otherwise the tap ends the conversation.
    if (engine === 'classic' && phase === 'speaking') {
      hush();
      return listenOnce();
    }
    stopTalk();
  };
  const reset = () => {
    stopTalk();
    setTurns(a.greeting ? [{ role: 'agent', text: a.greeting }] : []);
  };
  const sendTyped = async () => {
    const msg = input.trim();
    if (!msg || busy) return;
    setInput('');
    const r = await ask(msg, speakRef.current);
    if (r && speakRef.current) await play(r);
  };

  const status: Record<Phase, string> = {
    off: t('Bereit zum Testen'),
    connecting: t('Verbinde …'),
    listening: t('Ich höre zu …'),
    thinking: t('Denkt nach …'),
    speaking: engine === 'classic' ? t('Spricht … (tippen zum Unterbrechen)') : t('Spricht … (einfach dazwischenreden)'),
  };
  const frame = `/chat/${encodeURIComponent(session.locationId ?? '')}/frame?ag=${encodeURIComponent(a.id)}&l=${encodeURIComponent(locale)}&page=${encodeURIComponent('NeatoOS test')}`;
  const bubbles = (
    <div className="ab-chat">
      {!turns.length && <p className="muted">{t('Schreib oder sprich eine Frage, wie ein Besucher sie stellen würde.')}</p>}
      {turns.map((x, i) => (
        <div key={i} className={`ab-msg ${x.role}`}>
          {x.text}
        </div>
      ))}
      {heard && <div className="ab-msg user interim">{heard}</div>}
      {busy && (
        <div className="ab-msg agent typing">
          <LoaderCircle size={14} className="ab-spin" /> {t('schreibt …')}
        </div>
      )}
      <div ref={end} />
    </div>
  );

  return (
    <aside className="ab-test" ref={box} aria-label={t('Agent testen')}>
      <div className="ab-test-head">
        <strong>{t('Agent testen')}</strong>
        <span className="ab-top-gap" />
        <button className="icon-btn" onClick={reset} aria-label={t('Neu beginnen')} title={t('Neu beginnen')}>
          <Icon name="reset" size={15} />
        </button>
        <button className="icon-btn" onClick={onClose} aria-label={t('Schließen')}>
          <X size={16} />
        </button>
      </div>
      <Tabs
        tabs={[
          ['talk', t('Testen')],
          ['site', t('Website-Fenster')],
        ]}
        value={mode}
        onChange={(m) => {
          if (m !== 'talk') stopTalk();
          setMode(m);
        }}
      />
      {mode === 'talk' && (
        <>
          <div className={`ab-talk${turns.length > 1 ? ' small' : ''}`}>
            <button className={`ab-orb ${phase}`} onClick={orb} aria-label={phase === 'off' ? t('Gespräch starten') : t('Gespräch beenden')} title={phase === 'off' ? t('Gespräch starten') : t('Gespräch beenden')}>
              {phase === 'connecting' || phase === 'thinking' ? <LoaderCircle size={28} className="ab-spin" /> : <Icon name="mic" size={28} />}
            </button>
            <div className="ab-talk-status" role="status">
              {status[phase]}
            </div>
          </div>
          {bubbles}
          <div className="ab-test-bar">
            {phase === 'off' ? (
              <button className="btn ab-call" onClick={orb}>
                <Icon name="mic" size={16} /> {t('Gespräch starten')}
              </button>
            ) : (
              <button className="btn danger ab-call" onClick={stopTalk}>
                <X size={16} /> {t('Gespräch beenden')}
              </button>
            )}
            <form
              className="ab-test-input"
              onSubmit={(e) => {
                e.preventDefault();
                void sendTyped();
              }}
            >
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={phase !== 'off'}
                placeholder={phase !== 'off' ? t('Während des Gesprächs einfach sprechen') : t('Oder schreib: Nachricht an {name} …', { name: a.assistant_name || a.name })}
                aria-label={t('Testnachricht')}
              />
              <button type="submit" className="icon-btn" disabled={busy || !input.trim() || phase !== 'off'} aria-label={t('Senden')} title={t('Senden')}>
                <Icon name="send" size={17} />
              </button>
            </form>
            <div className="ab-test-tools">
              <button className="btn small ghost" onClick={() => setSpeak(!speak)} aria-pressed={speak}>
                {speak ? <Volume2 size={14} /> : <VolumeX size={14} />} {t('Geschriebene Antworten vorlesen')}
              </button>
              <span className="muted ab-talk-engine">{info.data?.realtime ? t('Echtzeit-Stimme') : t('Standard-Stimme')}</span>
            </div>
            {!info.data?.realtime && info.data && <p className="muted ab-test-hint">{t('Für sofortige Antworten, die sich unterbrechen lassen, eine Verbindung „Google Gemini“ anlegen (Einstellungen → KI-Anbieter).')}</p>}
          </div>
        </>
      )}
      {mode === 'site' && (
        <>
          <p className="muted ab-test-hint">{t('Das echte Chatfenster deiner Website – mit Mikrofon und Stimme. Dieses Gespräch landet wie jedes andere in Konversationen.')}</p>
          {a.enabled ? (
            <>
              <iframe key={frameKey} className="ab-live" src={frame} title={t('Website-Fenster')} allow="microphone; autoplay" />
              <button className="btn small ghost" onClick={() => setFrameKey(frameKey + 1)}>
                <Icon name="reset" size={14} /> {t('Neu laden')}
              </button>
            </>
          ) : (
            <Empty>{t('Der Agent ist aus. Schalte ihn oben auf „Aktiv“ und speichere, um ihn live zu testen.')}</Empty>
          )}
        </>
      )}
    </aside>
  );
}
