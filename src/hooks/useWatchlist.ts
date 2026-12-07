import { useCallback, useState } from 'react';
import type { MediaType, WatchlistItem } from '../types/media';

const STORAGE_KEY = 'marquee_watchlist_v1';

function readWatchlist(): WatchlistItem[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is WatchlistItem =>
        item &&
        typeof item.tmdbId === 'number' &&
        (item.type === 'movie' || item.type === 'tv') &&
        typeof item.title === 'string'
    );
  } catch {
    return [];
  }
}

function writeWatchlist(items: WatchlistItem[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

export function useWatchlist() {
  const [watchlist, setWatchlist] = useState<WatchlistItem[]>(() => readWatchlist());

  const isInWatchlist = useCallback(
    (tmdbId: number, type: MediaType): boolean => {
      return watchlist.some((item) => item.tmdbId === tmdbId && item.type === type);
    },
    [watchlist]
  );

  const toggleWatchlist = useCallback(
    (item: Omit<WatchlistItem, 'addedAt'>) => {
      setWatchlist((prev) => {
        const exists = prev.some((entry) => entry.tmdbId === item.tmdbId && entry.type === item.type);
        const next = exists
          ? prev.filter((entry) => !(entry.tmdbId === item.tmdbId && entry.type === item.type))
          : [{ ...item, addedAt: Date.now() }, ...prev];
        writeWatchlist(next);
        return next;
      });
    },
    []
  );

  const removeFromWatchlist = useCallback((tmdbId: number, type: MediaType) => {
    setWatchlist((prev) => {
      const next = prev.filter((entry) => !(entry.tmdbId === tmdbId && entry.type === itemTypeGuard(type)));
      writeWatchlist(next);
      return next;
    });
  }, []);

  return {
    watchlist,
    isInWatchlist,
    toggleWatchlist,
    removeFromWatchlist,
  };
}

function itemTypeGuard(type: MediaType): MediaType {
  return type === 'tv' ? 'tv' : 'movie';
}
