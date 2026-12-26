import { useEffect, useState } from 'react';
import type { YouTubeVideo } from '../services/youtube';
import { profileKey } from '../services/profiles';
import { PROFILE_DATA_EVENT, noteProfileDataChanged } from '../services/profileSync';

// What this profile searched for and which YouTube videos it opened; it feeds the "YouTube"
// rows. Kept per profile and the same on every TV of the code (profileSync.ts).
// Settings → Clear search history wipes both.

const INTERESTS_KEY = 'marquee-youtube-interests';
const WATCHED_KEY = 'marquee-youtube-watched';
const MAX_INTERESTS = 12;
const MAX_WATCHED = 40;
const SHOW_PROGRESS_KEY = 'marquee-youtube-show-progress';
const MAX_SHOWS = 30;
export const YOUTUBE_HISTORY_EVENT = 'marquee:youtube-history';

if (typeof window !== 'undefined') {
  // History another TV added (profile sync) refreshes the YouTube rows like a change here
  window.addEventListener(PROFILE_DATA_EVENT, (e) => {
    const collections = (e as CustomEvent<{ collections?: string[] }>).detail?.collections ?? [];
    if (collections.some((c) => c.startsWith('yt'))) window.dispatchEvent(new CustomEvent(YOUTUBE_HISTORY_EVENT));
  });
}

export interface WatchedYouTubeVideo extends YouTubeVideo {
  watchedAt: number;
}

function read<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(profileKey(key));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function write(key: string, value: unknown[]): void {
  try {
    localStorage.setItem(profileKey(key), JSON.stringify(value));
  } catch {
    // Storage full or unavailable: history is a convenience, never an error
  }
  window.dispatchEvent(new CustomEvent(YOUTUBE_HISTORY_EVENT));
  noteProfileDataChanged();
}

function normalize(text: string): string {
  return text.trim().replace(/\s+/g, ' ').slice(0, 80);
}

/** A search the user meant (they opened a result), or the name of a video they watched */
export interface YouTubeInterest {
  text: string;
  kind: 'search' | 'video';
  at?: number; // when it was added (profile sync keeps the newest)
}

/** Newest first */
export function getYouTubeInterests(): YouTubeInterest[] {
  return read<YouTubeInterest | string>(INTERESTS_KEY)
    .map((i): YouTubeInterest | null =>
      typeof i === 'string'
        ? { text: i, kind: 'search' }
        : i && typeof i.text === 'string'
          ? { text: i.text, kind: i.kind === 'video' ? 'video' : 'search', at: typeof i.at === 'number' ? i.at : undefined }
          : null
    )
    .filter((i): i is YouTubeInterest => Boolean(i && i.text.trim()));
}

export function addYouTubeInterest(text: string, kind: YouTubeInterest['kind'] = 'search'): void {
  const value = normalize(text);
  if (value.length < 2) return;
  const lower = value.toLowerCase();
  const all = getYouTubeInterests();
  if (all[0]?.text.toLowerCase() === lower) return; // already the newest: nothing changes
  // A search beats a watched video with the same words
  const same = all.find((i) => i.text.toLowerCase() === lower);
  const entry: YouTubeInterest = { text: value, kind: same?.kind === 'search' ? 'search' : kind, at: Date.now() };
  write(
    INTERESTS_KEY,
    [entry, ...all.filter((i) => i.text.toLowerCase() !== lower)].slice(0, MAX_INTERESTS)
  );
}

/** What the YouTube row is built from: the 5 newest, at most 2 of them watched videos */
export function pickYouTubeInterests(max = 5, maxVideos = 2): YouTubeInterest[] {
  const out: YouTubeInterest[] = [];
  let videos = 0;
  for (const i of getYouTubeInterests()) {
    if (out.length >= max) break;
    if (i.kind === 'video') {
      if (videos >= maxVideos) continue;
      videos += 1;
    }
    out.push(i);
  }
  return out;
}

/** A short search phrase from a video title: "Shayad - Love Aaj Kal | Kartik | ..." -> "Shayad - Love Aaj Kal" */
export function interestFromTitle(title: string): string {
  const first = title.split(/\s[|•｜]\s|\s\|\s?|\(|\[|#/)[0] ?? title;
  return normalize(first.replace(/official (music )?video|full (video )?song|lyrical|4k|8k|hd/gi, ''));
}

export function getWatchedYouTube(): WatchedYouTubeVideo[] {
  return read<WatchedYouTubeVideo>(WATCHED_KEY).filter((v) => v && typeof v.id === 'string');
}

export function recordYouTubeWatched(video: YouTubeVideo): void {
  const rest = getWatchedYouTube().filter((v) => v.id !== video.id);
  write(WATCHED_KEY, [{ ...video, watchedAt: Date.now() }, ...rest].slice(0, MAX_WATCHED));
}

/** The episode last played of a show (Full Episodes tab: "Continue · Episode 7") */
export interface YouTubeShowProgress {
  showKey: string;
  showName: string;
  videoId: string;
  label: string;
  at: number;
}

export function getYouTubeShowProgress(showKey: string): YouTubeShowProgress | null {
  return read<YouTubeShowProgress>(SHOW_PROGRESS_KEY).find((p) => p && p.showKey === showKey) ?? null;
}

export function recordYouTubeShowProgress(progress: Omit<YouTubeShowProgress, 'at'>): void {
  const rest = read<YouTubeShowProgress>(SHOW_PROGRESS_KEY).filter((p) => p && p.showKey !== progress.showKey);
  write(SHOW_PROGRESS_KEY, [{ ...progress, at: Date.now() }, ...rest].slice(0, MAX_SHOWS));
}

export function clearYouTubeHistory(): void {
  try {
    localStorage.removeItem(profileKey(INTERESTS_KEY));
    localStorage.removeItem(profileKey(WATCHED_KEY));
    localStorage.removeItem(profileKey(SHOW_PROGRESS_KEY));
  } catch {
    // ignore
  }
  window.dispatchEvent(new CustomEvent(YOUTUBE_HISTORY_EVENT));
  noteProfileDataChanged();
}

/** Re-renders when the history changes (this tab or another) */
export function useYouTubeHistoryVersion(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const bump = () => setVersion((v) => v + 1);
    const onStorage = (e: StorageEvent) => {
      if (e.key === profileKey(INTERESTS_KEY) || e.key === profileKey(WATCHED_KEY) || e.key === profileKey(SHOW_PROGRESS_KEY)) bump();
    };
    window.addEventListener(YOUTUBE_HISTORY_EVENT, bump);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(YOUTUBE_HISTORY_EVENT, bump);
      window.removeEventListener('storage', onStorage);
    };
  }, []);
  return version;
}
