import type { EpisodeProgressEntry } from '../types/media';
import { ProfileError, postProfileSync, profileKey, type SyncChanges, type SyncEntry } from './profiles';

// Keeps a profile's lists the same on every TV of the code.
//
// Every list is stored on this device as before (an array in localStorage, per profile). This
// module compares it with what the server is known to have (the "known" times below) and sends
// what is new or removed; the server answers with what other TVs changed. Per item, the newest
// change wins. It runs every 30 seconds while the app is open, soon after something changes,
// and when the app goes to the background.

export const PROFILE_DATA_EVENT = 'marquee:profile-data';
export type CollectionName = 'watch' | 'list' | 'ytInterests' | 'ytWatched' | 'ytShows';

interface Collection {
  name: CollectionName;
  baseKey: string;
  id(item: Record<string, unknown>): string;
  /** When the item last changed */
  time(item: Record<string, unknown>): number;
  /** Two versions of the same item: what to keep (default: the newer one) */
  merge?(mine: Record<string, unknown>, theirs: Record<string, unknown>): Record<string, unknown>;
  setTime(item: Record<string, unknown>, t: number): Record<string, unknown>;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Episodes watched on either TV both stay: per episode, the newest wins */
function mergeWatch(mine: Record<string, unknown>, theirs: Record<string, unknown>): Record<string, unknown> {
  const newer = num(theirs.lastUpdated) > num(mine.lastUpdated) ? theirs : mine;
  const older = newer === mine ? theirs : mine;
  const a = (older.episodeProgress || {}) as Record<string, EpisodeProgressEntry>;
  const b = (newer.episodeProgress || {}) as Record<string, EpisodeProgressEntry>;
  const episodes: Record<string, EpisodeProgressEntry> = { ...a };
  for (const [k, ep] of Object.entries(b)) {
    if (!episodes[k] || num(ep?.lastUpdated) >= num(episodes[k]?.lastUpdated)) episodes[k] = ep;
  }
  return { ...newer, episodeProgress: episodes };
}

export const COLLECTIONS: Collection[] = [
  {
    name: 'watch',
    baseKey: 'marquee_watch_history_v1',
    id: (i) => `${i.type}-${i.tmdbId}`,
    time: (i) => num(i.lastUpdated),
    merge: mergeWatch,
    setTime: (i, t) => ({ ...i, lastUpdated: t }),
  },
  {
    name: 'list',
    baseKey: 'marquee_watchlist_v1',
    id: (i) => `${i.type}-${i.tmdbId}`,
    time: (i) => num(i.addedAt),
    setTime: (i, t) => ({ ...i, addedAt: t }),
  },
  {
    name: 'ytInterests',
    baseKey: 'marquee-youtube-interests',
    id: (i) => String(i.text || '').toLowerCase(),
    time: (i) => num(i.at),
    setTime: (i, t) => ({ ...i, at: t }),
  },
  {
    name: 'ytWatched',
    baseKey: 'marquee-youtube-watched',
    id: (i) => String(i.id || ''),
    time: (i) => num(i.watchedAt),
    setTime: (i, t) => ({ ...i, watchedAt: t }),
  },
  {
    name: 'ytShows',
    baseKey: 'marquee-youtube-show-progress',
    id: (i) => String(i.showKey || ''),
    time: (i) => num(i.at),
    setTime: (i, t) => ({ ...i, at: t }),
  },
];

/** A list as stored on this device, newest first, every item with an id and a time */
function readList(c: Collection, key: string): Record<string, unknown>[] {
  let raw: unknown;
  try {
    raw = JSON.parse(localStorage.getItem(key) || '[]');
  } catch {
    raw = [];
  }
  if (!Array.isArray(raw)) return [];
  const items = raw
    // YouTube searches were once saved as plain text
    .map((i) => (typeof i === 'string' && c.name === 'ytInterests' ? { text: i, kind: 'search' } : i))
    .filter((i): i is Record<string, unknown> => Boolean(i) && typeof i === 'object' && Boolean(c.id(i)));
  // Items from before times were saved get small, steady ones that keep their order
  return items.map((i, index) => (c.time(i) > 0 ? i : c.setTime(i, items.length - index)));
}

function writeList(c: Collection, key: string, items: Record<string, unknown>[]): void {
  const sorted = items.slice().sort((a, b) => c.time(b) - c.time(a));
  try {
    localStorage.setItem(key, JSON.stringify(sorted));
  } catch {
    // storage full: keep what we had
  }
}

interface SyncState {
  since: number;
  known: Partial<Record<CollectionName, Record<string, number>>>;
}

const stateKey = (profileId: string) => `marquee-sync-state-v1@${profileId}`;

function readState(profileId: string): SyncState {
  try {
    const parsed = JSON.parse(localStorage.getItem(stateKey(profileId)) || 'null');
    if (parsed && typeof parsed === 'object') return { since: num(parsed.since), known: parsed.known || {} };
  } catch {
    // start over
  }
  return { since: 0, known: {} };
}

function writeState(profileId: string, state: SyncState): void {
  try {
    localStorage.setItem(stateKey(profileId), JSON.stringify(state));
  } catch {
    // ignore
  }
}

/** Ask the parts of the app that show these lists to read them again */
function announce(changed: CollectionName[]): void {
  if (changed.length) window.dispatchEvent(new CustomEvent(PROFILE_DATA_EVENT, { detail: { collections: changed } }));
}

/**
 * This device's lists from before profiles go into the profile picked first, then the old
 * copies are removed. Lists the profile already has on this device are kept and combined.
 */
export function moveLegacyListsInto(profileId: string): void {
  const changed: CollectionName[] = [];
  for (const c of COLLECTIONS) {
    const legacy = readList(c, c.baseKey);
    if (!legacy.length) continue;
    const target = new Map(readList(c, profileKey(c.baseKey, profileId)).map((i) => [c.id(i), i]));
    for (const item of legacy) {
      const have = target.get(c.id(item));
      if (!have || c.time(item) > c.time(have)) target.set(c.id(item), have && c.merge ? c.merge(have, item) : item);
    }
    writeList(c, profileKey(c.baseKey, profileId), Array.from(target.values()));
    try {
      localStorage.removeItem(c.baseKey);
    } catch {
      // ignore
    }
    changed.push(c.name);
  }
  announce(changed);
}

export type SyncResult = 'ok' | 'offline' | 'gone';

async function syncOnce(profileId: string): Promise<SyncResult> {
  const state = readState(profileId);
  const changes: SyncChanges = {};
  for (const c of COLLECTIONS) {
    const known = state.known[c.name] || {};
    const local = readList(c, profileKey(c.baseKey, profileId));
    const out: Record<string, SyncEntry> = {};
    const present = new Set<string>();
    for (const item of local) {
      const id = c.id(item);
      present.add(id);
      if (!(id in known) || c.time(item) > known[id]) out[id] = { t: c.time(item), v: item };
    }
    // Known to the server but gone here: removed on this TV
    for (const [id, t] of Object.entries(known)) {
      if (!present.has(id)) out[id] = { t: Math.max(Date.now(), t + 1), d: 1 };
    }
    if (Object.keys(out).length) changes[c.name] = out;
  }

  let response;
  try {
    response = await postProfileSync(profileId, state.since, changes);
  } catch (err) {
    if (err instanceof ProfileError && err.code === 'PROFILE_GONE') return 'gone';
    return 'offline';
  }

  // Read again: the lists may have changed while we waited
  const changed: CollectionName[] = [];
  for (const c of COLLECTIONS) {
    const news = response.data?.[c.name];
    const known = (state.known[c.name] ||= {});
    // What we sent is now on the server
    for (const [id, e] of Object.entries(changes[c.name] || {})) {
      if (e.d) delete known[id];
      else known[id] = Math.max(known[id] || 0, e.t);
    }
    if (!news) continue;
    const key = profileKey(c.baseKey, profileId);
    const local = new Map(readList(c, key).map((i) => [c.id(i), i]));
    let touched = false;
    for (const [id, e] of Object.entries(news)) {
      const mine = local.get(id);
      if (e.d) {
        delete known[id];
        if (mine && c.time(mine) <= e.t) {
          local.delete(id);
          touched = true;
        }
        continue;
      }
      known[id] = e.t;
      const theirs = e.v as Record<string, unknown>;
      if (!theirs || typeof theirs !== 'object') continue;
      if (!mine) {
        local.set(id, theirs);
        touched = true;
      } else if (c.time(mine) < e.t) {
        let next = c.merge ? c.merge(mine, theirs) : theirs;
        // Combining kept something only this TV had: send the combined item back
        if (c.merge && JSON.stringify(next) !== JSON.stringify(c.merge(theirs, theirs))) {
          next = c.setTime(next, e.t + 1);
        }
        local.set(id, next);
        touched = true;
      }
    }
    if (touched) {
      writeList(c, key, Array.from(local.values()));
      changed.push(c.name);
    }
  }
  // A little overlap, so news a different server copy learned a moment earlier isn't missed
  state.since = Math.max(0, num(response.now) - 3 * 60 * 1000);
  writeState(profileId, state);
  announce(changed);
  return 'ok';
}

const INTERVAL_MS = 30 * 1000;
const SOON_MS = 5 * 1000;
const MIN_GAP_MS = 12 * 1000;

let running: { profileId: string; stop: () => Promise<void> } | null = null;
let requestSoon: (() => void) | null = null;

/** Something on this TV changed: sync it shortly (not on every keystroke or progress tick) */
export function noteProfileDataChanged(): void {
  requestSoon?.();
}

/** Start keeping this profile in sync; onGone runs if another TV removed the profile */
export function startProfileSync(profileId: string, onGone: () => void): () => Promise<void> {
  void running?.stop();
  let stopped = false;
  let busy: Promise<SyncResult> | null = null;
  let lastRunAt = 0;
  let soonTimer: number | null = null;

  const run = (): Promise<SyncResult> => {
    if (stopped) return Promise.resolve('ok');
    if (busy) return busy;
    lastRunAt = Date.now();
    busy = syncOnce(profileId)
      .then((result) => {
        if (result === 'gone' && !stopped) onGone();
        return result;
      })
      .finally(() => {
        busy = null;
      });
    return busy;
  };

  requestSoon = () => {
    if (soonTimer !== null || stopped) return;
    const wait = Math.max(SOON_MS, MIN_GAP_MS - (Date.now() - lastRunAt));
    soonTimer = window.setTimeout(() => {
      soonTimer = null;
      void run();
    }, wait);
  };

  const timer = window.setInterval(() => {
    if (document.visibilityState === 'visible') void run();
  }, INTERVAL_MS);
  const onVisibility = () => void run(); // both ways: send when leaving, fetch when back
  const onPageHide = () => void run();
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', onPageHide);
  void run();

  const stop = async () => {
    if (stopped) return;
    // Last send before switching profile
    await (busy ?? Promise.resolve()).catch(() => undefined);
    await syncOnce(profileId).catch(() => undefined);
    stopped = true;
    window.clearInterval(timer);
    if (soonTimer !== null) window.clearTimeout(soonTimer);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', onPageHide);
    // Only if no newer sync took over (switching back to the same profile starts one at once)
    if (running?.stop === stop) {
      running = null;
      requestSoon = null;
    }
  };
  running = { profileId, stop };
  return stop;
}

