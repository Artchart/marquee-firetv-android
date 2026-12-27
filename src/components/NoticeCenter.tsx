import { Megaphone } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { accessHeaders } from '../services/access';

// Notices the owner sends from Settings → Send a notice. A popup shows once on each TV (never
// while a video plays); a banner sits on Home until it ends. Checked when the app opens, when it
// comes back to the screen, and every 5 minutes.

interface Notice {
  id: string;
  text: string;
  style: 'popup' | 'banner';
  createdAt: number;
}

const CHECK_EVERY_MS = 5 * 60 * 1000;
const SEEN_KEY = 'marquee-notices-seen-v1';
const MAX_SEEN = 100;

function readSeen(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(SEEN_KEY) || '[]') as unknown;
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function markSeen(id: string): void {
  try {
    const seen = readSeen().filter((x) => x !== id);
    seen.push(id);
    localStorage.setItem(SEEN_KEY, JSON.stringify(seen.slice(-MAX_SEEN)));
  } catch {
    // storage full / blocked: the popup may show again, which is fine
  }
}

/** Ask for the notices again (Settings calls this after sending one) */
export const NOTICES_REFRESH_EVENT = 'marquee:notices-refresh';

export function NoticeCenter({ view }: { view: string }) {
  const [notices, setNotices] = useState<Notice[]>([]);
  const [seen, setSeen] = useState<string[]>(readSeen);
  const okRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/notices', { headers: accessHeaders(), cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as { notices?: Notice[] };
      if (Array.isArray(data.notices)) setNotices(data.notices);
    } catch {
      // offline: keep what we have
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, CHECK_EVERY_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load();
    };
    const onRefresh = () => void load();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener(NOTICES_REFRESH_EVENT, onRefresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener(NOTICES_REFRESH_EVENT, onRefresh);
    };
  }, [load]);

  // Not during a video, and not in Settings (where the owner writes them)
  const watching = view.startsWith('watch-') || view === 'settings';
  // Oldest unseen popup first
  const popup = watching
    ? null
    : [...notices].sort((a, b) => a.createdAt - b.createdAt).find((n) => n.style === 'popup' && !seen.includes(n.id)) ?? null;
  const banner = view === 'home' && !popup ? notices.find((n) => n.style === 'banner') ?? null : null;

  const close = useCallback(() => {
    if (!popup) return;
    markSeen(popup.id);
    setSeen(readSeen());
  }, [popup]);

  // While the popup is up it takes the remote: OK or Back closes it, arrows do nothing
  useEffect(() => {
    if (!popup) return;
    const active = document.activeElement;
    if (!returnFocusRef.current && active instanceof HTMLElement && active !== document.body) returnFocusRef.current = active;
    const focusTimer = window.setTimeout(() => okRef.current?.focus({ preventScroll: true }), 30);
    const onKey = (e: KeyboardEvent) => {
      const ok = e.key === 'Enter' || e.keyCode === 23 || e.keyCode === 66;
      const arrow = e.key.startsWith('Arrow');
      if (!ok && !arrow) return; // Back goes through marquee:before-back below
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (arrow) okRef.current?.focus({ preventScroll: true });
      else if (!e.repeat) close();
    };
    const onBack = (e: Event) => {
      e.preventDefault();
      close();
    };
    // Pages move focus on their own (Home focuses its poster after loading): keep it on OK
    const onFocusIn = (e: FocusEvent) => {
      if (e.target === okRef.current) return;
      // whatever the page wanted focused gets it back when the popup closes
      if (e.target instanceof HTMLElement) returnFocusRef.current = e.target;
      window.setTimeout(() => okRef.current?.focus({ preventScroll: true }), 0);
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('focusin', onFocusIn);
    window.addEventListener('marquee:before-back', onBack);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('focusin', onFocusIn);
      window.removeEventListener('marquee:before-back', onBack);
    };
  }, [popup, close]);

  // Put focus back where it was once the last popup is closed
  useEffect(() => {
    if (popup || !returnFocusRef.current) return;
    const el = returnFocusRef.current;
    returnFocusRef.current = null;
    if (el.isConnected) el.focus({ preventScroll: true });
  }, [popup]);

  return (
    <>
      {banner && (
        <div
          data-notice-banner
          className="fixed z-40 left-1/2 -translate-x-1/2 bottom-5 sm:bottom-7 w-[min(92vw,880px)] flex items-start gap-3 rounded-2xl bg-[#16161c]/95 border border-amber-400/40 shadow-2xl shadow-black/60 px-5 py-3.5 backdrop-blur pointer-events-none"
        >
          <Megaphone className="w-5 h-5 mt-0.5 text-amber-300 shrink-0" aria-hidden="true" />
          <p className="text-[15px] sm:text-base text-white leading-snug">{banner.text}</p>
        </div>
      )}

      {popup && (
        <div
          data-notice-popup
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[300] flex items-center justify-center bg-black/75 px-6"
        >
          <div className="w-full max-w-xl rounded-3xl bg-[#121217] border border-white/12 shadow-2xl p-7 sm:p-9 text-center">
            <div className="mx-auto w-14 h-14 rounded-2xl flex items-center justify-center bg-amber-500/15 border border-amber-400/40 text-amber-300">
              <Megaphone className="w-7 h-7" aria-hidden="true" />
            </div>
            <h2 className="mt-4 font-display text-2xl font-bold text-white">Message from ROCKY</h2>
            <p className="mt-3 text-lg text-zinc-200 leading-relaxed whitespace-pre-line break-words">{popup.text}</p>
            <button
              ref={okRef}
              type="button"
              onClick={close}
              className="mt-7 min-w-[160px] min-h-[48px] px-6 rounded-xl bg-white text-black font-bold text-lg focus:outline-none focus:ring-4 focus:ring-[#E50914] cursor-pointer"
            >
              OK
            </button>
          </div>
        </div>
      )}
    </>
  );
}
