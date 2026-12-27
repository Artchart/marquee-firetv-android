import { AlertTriangle, Loader2, Megaphone, Send, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { openKeyboardFor } from '../hooks/useTvNavigation';
import { accessHeaders } from '../services/access';
import { NOTICES_REFRESH_EVENT } from './NoticeCenter';

// Settings → Send a notice. Only shown with the owner code: write a short message and send it to
// every TV or to one code, as a popup or a banner on Home, for a day, a week or until removed.

interface NoticeRow {
  id: string;
  text: string;
  to: string;
  toName: string;
  style: 'popup' | 'banner';
  createdAt: number;
  endsAt: number | null;
}

interface ManageResponse {
  notices: NoticeRow[];
  codes: Array<{ code: string; name: string }>;
  maxLength: number;
  saveError: string | null;
}

type Style = 'popup' | 'banner';
type Days = 1 | 7 | 0;

function endsLabel(n: NoticeRow): string {
  if (n.endsAt === null) return 'until you remove it';
  const left = n.endsAt - Date.now();
  const h = Math.max(1, Math.round(left / (60 * 60 * 1000)));
  if (h < 36) return `ends in ${h} hour${h === 1 ? '' : 's'}`;
  const d = Math.round(h / 24);
  return `ends in ${d} days`;
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`min-h-[40px] px-4 py-2 rounded-xl border text-sm font-semibold cursor-pointer transition-colors ${
        active ? 'bg-white text-black border-white' : 'bg-white/6 text-zinc-200 border-white/12 hover:bg-white/12'
      }`}
    >
      {children}
    </button>
  );
}

export function NoticesSection() {
  const [data, setData] = useState<ManageResponse | null>(null);
  const [hidden, setHidden] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [text, setText] = useState('');
  const [to, setTo] = useState('all');
  const [style, setStyle] = useState<Style>('popup');
  const [days, setDays] = useState<Days>(7);
  const [sending, setSending] = useState(false);
  const [armed, setArmed] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const armTimer = useRef<number | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/notices/manage', { headers: accessHeaders(), cache: 'no-store' });
      if (res.status === 403 || res.status === 401) {
        setHidden(true); // not the owner code
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setData((await res.json()) as ManageResponse);
    } catch {
      setError("Couldn't load your notices. Try again in a moment.");
    }
  }, []);

  useEffect(() => {
    void load();
    return () => {
      if (armTimer.current) window.clearTimeout(armTimer.current);
    };
  }, [load]);

  const maxLength = data?.maxLength ?? 200;

  const send = async () => {
    const message = text.trim();
    if (!message || sending) return;
    setSending(true);
    setError('');
    setDone('');
    try {
      const res = await fetch('/api/notices/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...accessHeaders() },
        body: JSON.stringify({ text: message, to, style, days }),
      });
      const body = (await res.json().catch(() => ({}))) as Partial<ManageResponse> & { error?: string };
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      setData((prev) => (prev ? { ...prev, notices: body.notices ?? prev.notices, saveError: body.saveError ?? null } : prev));
      setText('');
      const who = to === 'all' ? 'every TV' : data?.codes.find((c) => c.code === to)?.name ?? 'that code';
      setDone(`Sent to ${who}. TVs pick it up within 5 minutes (or when they're opened).`);
      window.dispatchEvent(new Event(NOTICES_REFRESH_EVENT));
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "Couldn't send it. Try again.");
    } finally {
      setSending(false);
    }
  };

  const remove = async (n: NoticeRow) => {
    if (armed !== n.id) {
      setArmed(n.id);
      if (armTimer.current) window.clearTimeout(armTimer.current);
      armTimer.current = window.setTimeout(() => setArmed(null), 4000);
      return;
    }
    setArmed(null);
    setBusy(n.id);
    setError('');
    try {
      const res = await fetch('/api/notices/remove', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...accessHeaders() },
        body: JSON.stringify({ id: n.id }),
      });
      const body = (await res.json().catch(() => ({}))) as Partial<ManageResponse>;
      if (!res.ok && res.status !== 404) throw new Error(String(res.status));
      setData((prev) =>
        prev
          ? { ...prev, notices: body.notices ?? prev.notices.filter((x) => x.id !== n.id), saveError: body.saveError ?? null }
          : prev
      );
      window.dispatchEvent(new Event(NOTICES_REFRESH_EVENT));
    } catch {
      setError("Couldn't remove it. Try again.");
    } finally {
      setBusy(null);
    }
  };

  const onInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.keyCode === 23) {
      e.preventDefault();
      e.stopPropagation();
      openKeyboardFor(e.currentTarget);
    }
  };

  if (hidden) return null;

  return (
    <section className="rounded-2xl bg-[#111116] border border-white/8 p-5 sm:p-7 mb-6" data-notices-section>
      <div className="flex items-start gap-3.5">
        <div className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border bg-amber-500/12 border-amber-400/35 text-amber-300">
          <Megaphone className="w-5 h-5" />
        </div>
        <div>
          <h2 className="font-display text-lg sm:text-xl font-bold text-white">Send a Notice</h2>
          <p className="mt-1 text-sm text-zinc-400 leading-relaxed">
            Show a short message on your friends&apos; TVs. A popup shows once on each TV (never during a video); a
            banner stays on Home until it ends. Only you can see this.
          </p>
        </div>
      </div>

      <div className="mt-5">
        <input
          type="text"
          value={text}
          maxLength={maxLength}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onInputKeyDown}
          placeholder="Type your message…"
          data-notice-text
          className="w-full min-h-[48px] rounded-xl bg-black/40 border border-white/15 focus:border-white/60 px-4 text-white placeholder:text-zinc-500 outline-none"
        />
        <div className="mt-1 text-right text-xs text-zinc-500">
          {text.length}/{maxLength}
        </div>
      </div>

      <div className="mt-3 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-16 text-sm text-zinc-400">Send to</span>
          <Chip active={to === 'all'} onClick={() => setTo('all')}>
            Everyone
          </Chip>
          {data?.codes.map((c) => (
            <Chip key={c.code} active={to === c.code} onClick={() => setTo(c.code)}>
              {c.name}
            </Chip>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-16 text-sm text-zinc-400">Show as</span>
          <Chip active={style === 'popup'} onClick={() => setStyle('popup')}>
            Popup
          </Chip>
          <Chip active={style === 'banner'} onClick={() => setStyle('banner')}>
            Banner
          </Chip>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-16 text-sm text-zinc-400">Ends</span>
          <Chip active={days === 1} onClick={() => setDays(1)}>
            1 day
          </Chip>
          <Chip active={days === 7} onClick={() => setDays(7)}>
            1 week
          </Chip>
          <Chip active={days === 0} onClick={() => setDays(0)}>
            Until removed
          </Chip>
        </div>
      </div>

      <button
        type="button"
        onClick={() => void send()}
        disabled={!text.trim() || sending}
        data-notice-send
        className="mt-5 min-h-[44px] px-5 py-2 rounded-xl bg-[#E50914] hover:bg-[#f6121d] disabled:opacity-40 text-white font-bold inline-flex items-center gap-2 cursor-pointer"
      >
        {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
        <span>Send notice</span>
      </button>

      {done && <p className="mt-3 text-sm text-emerald-300">{done}</p>}
      {error && <p className="mt-3 text-sm text-red-300">{error}</p>}
      {data?.saveError && (
        <p className="mt-3 flex items-start gap-2 rounded-xl bg-amber-500/10 border border-amber-400/30 px-4 py-3 text-sm text-amber-200">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>Not saved to the gist, so other TVs may not get it: {data.saveError}</span>
        </p>
      )}

      {data && data.notices.length > 0 && (
        <div className="mt-6">
          <h3 className="text-sm font-semibold text-zinc-300 mb-2">Showing now</h3>
          <ul className="space-y-2">
            {data.notices.map((n) => (
              <li
                key={n.id}
                data-notice-row
                className="flex items-start justify-between gap-3 rounded-xl bg-white/4 border border-white/8 px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="text-white break-words">{n.text}</p>
                  <p className="mt-1 text-xs text-zinc-400">
                    {n.toName} · {n.style === 'popup' ? 'Popup' : 'Banner'} · {endsLabel(n)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void remove(n)}
                  className={`min-h-[40px] px-3 py-2 rounded-xl border text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                    armed === n.id
                      ? 'bg-red-600 border-red-500 text-white'
                      : 'bg-white/6 border-white/12 text-zinc-200 hover:bg-white/12'
                  }`}
                >
                  {busy === n.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                  <span>{armed === n.id ? 'Press again' : 'Remove'}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
