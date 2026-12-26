import { useCallback, useEffect, useState } from 'react';
import type { MediaType, WatchlistItem } from '../types/media';
import { profileKey } from '../services/profiles';
import { PROFILE_DATA_EVENT, noteProfileDataChanged } from '../services/profileSync';

const STORAGE_KEY = 'marquee_watchlist_v1';

function readWatchlist(): WatchlistItem[] {
  try {
    const raw = window.localStorage.getItem(profileKey(STORAGE_KEY));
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
    window.localStorage.setItem(profileKey(STORAGE_KEY), JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
  noteProfileDataChanged();
}

export function useWatchlist() {
  const [watchlist, setWatchlist] = useState<WatchlistItem[]>(() => readWatchlist());

  // Another TV changed this profile's list (profile sync)
  useEffect(() => {
    const onProfileData = (e: Event) => {
      const collections = (e as CustomEvent<{ collections?: string[] }>).detail?.collections ?? [];
      if (collections.includes('list')) setWatchlist(readWatchlist());
    };
    window.addEventListener(PROFILE_DATA_EVENT, onProfileData);
    return () => window.removeEventListener(PROFILE_DATA_EVENT, onProfileData);
  }, []);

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
