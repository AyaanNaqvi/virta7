import { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Send, Volume2, VolumeX, Mic, Flag } from 'lucide-react';
import type { ChatMessage } from '../types';
import type { AuthUser } from '../types/backend';
import { loadJSON, saveJSON, removeKey, STORAGE_KEYS } from '../lib/storage';
import { getVirtaReply } from '../lib/virtaChat';
import { apiFetch, ApiError } from '../lib/api';
import { speak, stopSpeaking, isVoiceMuted, setVoiceMuted } from '../lib/speech';
import { isSpeechToTextSupported, listenOnce, stopListening } from '../lib/speechToText';
import { useAuth } from '../contexts/AuthContext';
import { useReduceMotion } from '../contexts/AccessibilityContext';
import { useLanguage } from '../contexts/LanguageContext';
import virtinha from '../assets/virtinha.jpg';
import virtinho from '../assets/virtinho.jpg';

type Character = 'virtinha' | 'virtinho';

const CHARACTERS: { id: Character; name: string; image: string }[] = [
  { id: 'virtinha', name: 'Virtinha', image: virtinha },
  { id: 'virtinho', name: 'Virtinho', image: virtinho },
];

function makeMessage(sender: ChatMessage['sender'], text: string): ChatMessage {
  return {
    id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    sender,
    text,
    createdAt: new Date().toISOString(),
  };
}

// Replies are plain text now, but chats saved earlier may still contain "**bold**" markers.
function plain(text: string): string {
  return text.replace(/\*\*/g, '');
}

function CharacterAvatar({ image, name, size = 36 }: { image: string; name: string; size?: number }) {
  return (
    <span
      className="flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/10"
      style={{ height: size, width: size }}
    >
      <img src={image} alt={name} className="h-full w-full object-cover object-top" />
    </span>
  );
}

function CharacterPicker({ onPick }: { onPick: (character: Character) => void }) {
  const reduceMotion = useReduceMotion();
  const { t } = useLanguage();
  return (
    <div className="flex h-full flex-col items-center justify-center px-6 py-6 text-center">
      <h1 className="mb-1 text-2xl font-bold text-text">{t('virtago_whoChat')}</h1>
      <p className="mb-2 text-text-muted">{t('virtago_pickFriend')}</p>
      <p className="mb-8 font-semibold text-text">{t('virtago_aiNotice')}</p>
      <div className="grid w-full max-w-sm grid-cols-2 gap-4">
        {CHARACTERS.map((c) => (
          <motion.button
            key={c.id}
            type="button"
            onClick={() => onPick(c.id)}
            whileTap={reduceMotion ? undefined : { scale: 0.96 }}
            className="flex flex-col items-center gap-3 rounded-3xl border-2 border-border bg-surface p-4 active:bg-surface-alt"
          >
            <span className="flex h-28 w-28 items-center justify-center overflow-hidden rounded-full bg-primary/10">
              <img src={c.image} alt="" aria-hidden="true" className="h-full w-full object-cover object-top" />
            </span>
            <span className="text-lg font-bold text-text">{c.name}</span>
          </motion.button>
        ))}
      </div>
    </div>
  );
}

export function VirtaGo() {
  const reduceMotion = useReduceMotion();
  const { user, token, updateUser } = useAuth();
  const { t, locale } = useLanguage();
  const [character, setCharacter] = useState<Character | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [muted, setMuted] = useState<boolean>(() => isVoiceMuted());
  const [listening, setListening] = useState(false);
  const [micSupported] = useState(() => isSpeechToTextSupported());
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [reporting, setReporting] = useState<ChatMessage | null>(null);
  const [reportFailed, setReportFailed] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastSpokenId = useRef<string | null>(null);

  // The adult can turn the chat on or off at any time, so check when it opens.
  const chatAllowed = user?.consent?.chat === true;
  useEffect(() => {
    let current = true;
    apiFetch<{ user: AuthUser }>('/auth/me', { token })
      .then((data) => current && updateUser({ consent: data.user.consent }))
      .catch(() => {}); // offline: keep the last known setting
    return () => {
      current = false;
    };
  }, [token, updateUser]);

  const active = CHARACTERS.find((c) => c.id === character);
  const storageKey = character
    ? `${STORAGE_KEYS.virtaGoMessages}:${user?.id ?? 'anonymous'}:${character}`
    : null;

  useEffect(() => {
    if (!character) return;
    const key = `${STORAGE_KEYS.virtaGoMessages}:${user?.id ?? 'anonymous'}:${character}`;
    const stored = loadJSON<ChatMessage[]>(key, []);
    // A single stored "virta" message is always just the auto-greeting (never
    // a real reply, since that requires a user message first) — regenerate it
    // in the current language instead of trusting the cached text, so
    // switching languages doesn't leave a stale greeting from before the
    // switch. Real conversations (more than one message) are left as-is.
    const isJustStaleGreeting = stored.length === 1 && stored[0].sender === 'virta';
    if (stored.length > 0 && !isJustStaleGreeting) {
      setMessages(stored);
    } else {
      const name = CHARACTERS.find((c) => c.id === character)?.name ?? '';
      setMessages([makeMessage('virta', t('virtago_hiImName', { name }))]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [character]);

  useEffect(() => {
    if (!storageKey) return;
    saveJSON(storageKey, messages);
  }, [storageKey, messages]);

  useEffect(() => {
    if (muted || !character) return;
    const last = messages[messages.length - 1];
    if (!last || last.sender !== 'virta' || last.id === lastSpokenId.current) return;
    lastSpokenId.current = last.id;
    speak(plain(last.text), locale, character);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, muted, character, locale]);

  useEffect(() => {
    return () => {
      stopSpeaking();
      stopListening();
    };
  }, []);

  function toggleMuted() {
    setMuted((m) => {
      const next = !m;
      setVoiceMuted(next);
      if (next) stopSpeaking();
      return next;
    });
  }

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: reduceMotion ? 'auto' : 'smooth' });
  }, [messages, isTyping, reduceMotion]);

  async function handleSend() {
    const text = draft.trim();
    if (!text) return;
    const history = messages.filter((m) => !m.reported).slice(-10).map((m) => ({
      role: m.sender === 'user' ? ('user' as const) : ('assistant' as const),
      content: m.text,
    }));
    setMessages((prev) => [...prev, makeMessage('user', text)]);
    setDraft('');
    setIsTyping(true);

    let reply: string;
    try {
      const data = await apiFetch<{ reply: string }>('/chat', {
        method: 'POST',
        token,
        body: { message: text, history, language: locale },
      });
      reply = data.reply;
    } catch (err) {
      if (err instanceof ApiError && err.code === 'chat_off') {
        updateUser({ consent: undefined }); // turned off while the chat was open
        setIsTyping(false);
        return;
      }
      // Backend chat isn't configured or reachable — fall back to canned replies.
      reply = getVirtaReply(text);
    }

    const delay = reduceMotion ? 150 : 400;
    setTimeout(() => {
      setMessages((prev) => [...prev, makeMessage('virta', reply)]);
      setIsTyping(false);
    }, delay);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSend();
    }
  }

  async function handleMicClick() {
    if (listening) {
      await stopListening();
      setListening(false);
      return;
    }
    setListening(true);
    try {
      const transcript = await listenOnce(locale);
      if (transcript) {
        setDraft((d) => (d ? `${d} ${transcript}` : transcript));
      }
    } catch {
      // Microphone permission denied or unavailable; the child can still type.
    } finally {
      setListening(false);
    }
  }

  // Sends the reply to an administrator and hides it from the chat.
  async function handleReport() {
    if (!reporting) return;
    setReportFailed(false);
    const before = messages.slice(0, messages.findIndex((m) => m.id === reporting.id));
    const question = before.reverse().find((m) => m.sender === 'user');
    try {
      await apiFetch('/reports', { method: 'POST', token, body: { reply: reporting.text, message: question?.text } });
      stopSpeaking();
      setMessages((prev) => prev.map((m) => (m.id === reporting.id ? { ...m, reported: true } : m)));
      setReporting(null);
    } catch {
      setReportFailed(true);
    }
  }

  function resetChat() {
    if (!character || !storageKey) return;
    removeKey(storageKey);
    lastSpokenId.current = null;
    stopSpeaking();
    const name = CHARACTERS.find((c) => c.id === character)?.name ?? '';
    setMessages([makeMessage('virta', t('virtago_hiImName', { name }))]);
    setConfirmingReset(false);
  }

  if (!chatAllowed) {
    return (
      <div className="px-5 py-10 text-center">
        <p className="rounded-3xl border border-border bg-surface p-6 text-lg font-semibold text-text">
          {t('virtago_chatOff')}
        </p>
      </div>
    );
  }

  if (!character || !active) {
    return <CharacterPicker onPick={setCharacter} />;
  }

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-3 border-b border-border px-5 py-4">
        <CharacterAvatar image={active.image} name={active.name} size={40} />
        <div className="flex-1">
          <h1 className="text-lg font-bold text-text">{active.name}</h1>
          <p className="text-sm text-text-muted">{t('virtago_talkWith', { name: active.name })}</p>
        </div>
        <button
          type="button"
          onClick={() => setConfirmingReset(true)}
          className="flex min-h-11 items-center justify-center rounded-xl px-3 text-sm font-semibold text-text-muted"
        >
          {t('virtago_resetChat')}
        </button>
        <button
          type="button"
          onClick={toggleMuted}
          aria-label={muted ? 'Unmute voice' : 'Mute voice'}
          aria-pressed={muted}
          className="flex min-h-11 min-w-11 items-center justify-center rounded-xl text-text-muted"
        >
          {muted ? <VolumeX className="h-5 w-5" aria-hidden="true" /> : <Volume2 className="h-5 w-5" aria-hidden="true" />}
        </button>
      </header>

      {confirmingReset && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-3xl bg-surface p-5 text-center shadow-xl">
            <p className="mb-4 font-semibold text-text">{t('virtago_resetChatConfirm')}</p>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setConfirmingReset(false)}
                className="min-h-11 flex-1 rounded-2xl border-2 border-border font-semibold text-text"
              >
                {t('virtago_cancel')}
              </button>
              <button
                type="button"
                onClick={resetChat}
                className="min-h-11 flex-1 rounded-2xl bg-alert font-semibold text-white"
              >
                {t('virtago_reset')}
              </button>
            </div>
          </div>
        </div>
      )}

      <p className="border-b border-border bg-surface-alt px-5 py-2 text-center text-sm font-semibold text-text">
        {t('virtago_aiNotice')}
      </p>

      {reporting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div role="dialog" aria-modal="true" className="w-full max-w-sm rounded-3xl bg-surface p-5 text-center shadow-xl">
            <p className="mb-4 font-semibold text-text">{t('virtago_reportConfirm')}</p>
            {reportFailed && (
              <p role="alert" className="mb-4 text-alert">
                {t('login_error')}
              </p>
            )}
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setReporting(null)}
                className="min-h-11 flex-1 rounded-2xl border-2 border-border font-semibold text-text"
              >
                {t('virtago_cancel')}
              </button>
              <button
                type="button"
                onClick={handleReport}
                className="min-h-11 flex-1 rounded-2xl bg-alert font-semibold text-white"
              >
                {t('virtago_report')}
              </button>
            </div>
          </div>
        </div>
      )}

      <div ref={scrollRef} className="flex-1 overflow-y-auto px-5 py-4">
        <div className="flex flex-col gap-3">
          <AnimatePresence initial={false}>
            {messages.map((m) => (
              <motion.div
                key={m.id}
                initial={reduceMotion ? { opacity: 1 } : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: reduceMotion ? 0 : 0.25 }}
                className={`flex items-end gap-2 ${m.sender === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                {m.sender === 'virta' && <CharacterAvatar image={active.image} name={active.name} size={32} />}
                <div
                  className={`max-w-[75%] rounded-3xl px-4 py-3 text-base ${
                    m.sender === 'user'
                      ? 'bg-primary text-white'
                      : 'border border-border bg-surface text-text'
                  }`}
                >
                  {m.reported ? <em>{t('virtago_reported')}</em> : plain(m.text)}
                </div>
                {m.sender === 'virta' && !m.reported && (
                  <button
                    type="button"
                    onClick={() => {
                      setReportFailed(false);
                      setReporting(m);
                    }}
                    aria-label={t('virtago_report')}
                    title={t('virtago_report')}
                    className="flex min-h-11 min-w-11 items-center justify-center rounded-xl text-text-muted"
                  >
                    <Flag className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </motion.div>
            ))}
          </AnimatePresence>

          {isTyping && (
            <motion.div
              initial={reduceMotion ? { opacity: 1 } : { opacity: 0 }}
              animate={{ opacity: 1 }}
              className="flex items-end gap-2"
            >
              <CharacterAvatar image={active.image} name={active.name} size={32} />
              <div className="rounded-3xl border border-border bg-surface px-4 py-3 text-text-muted">
                {t('virtago_typing', { name: active.name })}
              </div>
            </motion.div>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 border-t border-border px-4 py-3">
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={listening ? t('virtago_listening') : t('virtago_placeholder')}
          aria-label="Message to Virta"
          className="min-h-11 flex-1 rounded-2xl border-2 border-border bg-surface px-4 text-text"
        />
        {micSupported && (
          <motion.button
            type="button"
            onClick={handleMicClick}
            aria-label={listening ? 'Stop voice input' : 'Speak your message'}
            aria-pressed={listening}
            animate={listening && !reduceMotion ? { scale: [1, 1.12, 1] } : { scale: 1 }}
            transition={listening && !reduceMotion ? { duration: 1, repeat: Infinity } : undefined}
            className={`flex min-h-11 min-w-11 items-center justify-center rounded-2xl ${
              listening ? 'bg-alert text-white' : 'bg-surface-alt text-text-muted'
            }`}
          >
            <Mic className="h-5 w-5" aria-hidden="true" />
          </motion.button>
        )}
        <button
          type="button"
          onClick={handleSend}
          disabled={!draft.trim()}
          aria-label="Send message"
          className="flex min-h-11 min-w-11 items-center justify-center rounded-2xl bg-primary text-white disabled:opacity-50"
        >
          <Send className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
