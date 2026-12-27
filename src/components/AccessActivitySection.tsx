import { Activity, ChevronDown, ChevronUp, Film, Loader2, RefreshCw, Tv, Youtube } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { accessHeaders } from '../services/access';
import { getYouTubeThumbnail } from '../services/youtube';

// Settings → Viewing activity. Only shown with the owner code: what each code's profiles are
// watching now and watched lately (movies, episodes, YouTube), from their synced profile lists.

interface ActivityItem {
  kind: 'movie' | 'tv' | 'youtube';
  id: string;
  title: string;
  detail: string;
  poster: string | null;
  progress: number | null;
  finished: boolean;
  at: number;
}

interface ProfileActivity {
  id: string;
  name: string;
  color: string;
  items: ActivityItem[];
}

interface PersonActivity {
  name: string;
  code: string;
  owner: boolean;
  lastAt: number;
  profiles: ProfileActivity[];
}

interface ActivityResponse {
  people: PersonActivity[];
  now: number;
  nowWindowMs: number;
}

const REFRESH_MS = 60 * 1000;
const SHOWN_ITEMS = 5;

function ago(ms: number, now: number): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 90) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} hour${h === 1 ? '' : 's'} ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

function Picture({ item }: { item: ActivityItem }) {
  const [failed, setFailed] = useState(false);
  const src =
    item.kind === 'youtube'
      ? getYouTubeThumbnail(item.id, 'mq')
      : item.poster
        ? `https://image.tmdb.org/t/p/w92${item.poster}`
        : null;
  const Icon = item.kind === 'youtube' ? Youtube : item.kind === 'tv' ? Tv : Film;
  return (
    <div
      className={`shrink-0 rounded-md overflow-hidden bg-[#1A1A20] flex items-center justify-center ${
        item.kind === 'youtube' ? 'w-16 h-9' : 'w-9 h-[54px]'
      }`}
    >
      {src && !failed ? (
        <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} className="w-full h-full object-cover" />
      ) : (
        <Icon className="w-4 h-4 text-zinc-500" />
      )}
    </div>
  );
}

export function AccessActivitySection() {
  const [data, setData] = useState<ActivityResponse | null>(null);
  const [hidden, setHidden] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<Record<string, boolean>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/access/activity', { headers: accessHeaders() });
      if (res.status === 403 || res.status === 401 || res.status === 404) {
        setHidden(true); // not the owner code
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setData((await res.json()) as ActivityResponse);
    } catch {
      setError("Couldn't load the activity. Try again in a moment.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const id = window.setInterval(() => void load(), REFRESH_MS);
    return () => window.clearInterval(id);
  }, [load]);

  if (hidden) return null;

  const now = data?.now ?? Date.now();
  const isNow = (item: ActivityItem) => now - item.at < (data?.nowWindowMs ?? 0) && item.kind !== 'youtube';
  const active = data?.people.filter((p) => p.profiles.some((pr) => pr.items.length > 0)) ?? [];
  const quiet = data?.people.filter((p) => !p.profiles.some((pr) => pr.items.length > 0)) ?? [];

  return (
    <section className="rounded-2xl bg-[#111116] border border-white/8 p-5 sm:p-7 mb-6">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border bg-violet-500/12 border-violet-400/35 text-violet-300">
            <Activity className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-lg sm:text-xl font-bold text-white">Viewing Activity</h2>
            <p className="mt-1 text-sm text-zinc-400 leading-relaxed">
              What each code&apos;s profiles are watching now and lately. Updates every minute. Only you can see this.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="min-h-[40px] px-4 py-2 rounded-xl bg-white/8 hover:bg-white/15 border border-white/12 text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
          <span>Refresh</span>
        </button>
      </div>

      {error && <p className="mt-4 text-sm text-red-400">{error}</p>}

      {data && (
        <div className="mt-5 space-y-3">
          {active.length === 0 && <p className="text-sm text-zinc-400">Nothing watched yet.</p>}
          {active.map((person) => (
            <div key={person.code} className="rounded-xl bg-[#0B0B0F] border border-white/8 p-4">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="text-base font-bold text-white capitalize">{person.name}</span>
                {!person.owner && <span className="text-xs font-mono text-zinc-500">{person.code}</span>}
                <span className="text-xs text-zinc-500">Last active {ago(person.lastAt, now)}</span>
              </div>

              <div className="mt-3 space-y-4">
                {person.profiles
                  .filter((pr) => pr.items.length > 0)
                  .map((profile) => {
                    const key = `${person.code}|${profile.id}`;
                    const expanded = Boolean(open[key]);
                    const playing = profile.items.find(isNow);
                    const shown = expanded ? profile.items : profile.items.slice(0, SHOWN_ITEMS);
                    return (
                      <div key={profile.id}>
                        <div className="flex items-center gap-2.5">
                          <span
                            className="w-6 h-6 rounded-md flex items-center justify-center text-[11px] font-bold text-white shrink-0"
                            style={{ background: profile.color }}
                          >
                            {profile.name.charAt(0).toUpperCase()}
                          </span>
                          <span className="text-sm font-semibold text-zinc-100">{profile.name}</span>
                          {playing && (
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#E50914]/20 text-red-300">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#E50914] animate-pulse" />
                              Watching now
                            </span>
                          )}
                        </div>
                        <ul className="mt-2 space-y-1.5">
                          {shown.map((item) => (
                            <li
                              key={`${item.kind}-${item.id}`}
                              tabIndex={0}
                              data-tv-focusable="true"
                              className="flex items-center gap-3 rounded-lg bg-white/[0.03] px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
                            >
                              <Picture item={item} />
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-semibold text-zinc-100 truncate">
                                  {item.title}
                                  {item.detail && <span className="font-normal text-zinc-400"> · {item.detail}</span>}
                                </p>
                                <p className="text-xs text-zinc-500">
                                  {isNow(item) ? (
                                    <span className="text-red-300 font-semibold">Playing now</span>
                                  ) : item.kind === 'youtube' ? (
                                    `YouTube · opened ${ago(item.at, now)}`
                                  ) : (
                                    `${item.finished ? 'Finished' : `${item.progress ?? 0}% watched`} · ${ago(item.at, now)}`
                                  )}
                                </p>
                                {item.progress !== null && !item.finished && (
                                  <div className="mt-1 h-1 w-full max-w-[220px] rounded-full bg-white/10">
                                    <div className="h-full rounded-full bg-[#E50914]" style={{ width: `${item.progress}%` }} />
                                  </div>
                                )}
                              </div>
                            </li>
                          ))}
                        </ul>
                        {profile.items.length > SHOWN_ITEMS && (
                          <button
                            type="button"
                            onClick={() => setOpen((prev) => ({ ...prev, [key]: !expanded }))}
                            className="mt-2 min-h-[34px] px-3 py-1 rounded-lg bg-white/6 hover:bg-white/12 text-xs font-semibold text-zinc-300 inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                            {expanded ? 'Show less' : `Show all ${profile.items.length}`}
                          </button>
                        )}
                      </div>
                    );
                  })}
              </div>
            </div>
          ))}
          {quiet.length > 0 && (
            <p className="text-xs text-zinc-500">Nothing watched yet: {quiet.map((p) => p.name).join(', ')}</p>
          )}
        </div>
      )}
    </section>
  );
}
