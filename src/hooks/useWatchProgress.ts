import { useCallback, useEffect, useRef, useState } from 'react';
import type { EpisodeProgressEntry, MediaType, ProviderId, WatchProgressItem } from '../types/media';

const STORAGE_KEY = 'marquee_watch_history_v1';
const VIDLINK_ORIGIN = 'https://vidlink.pro';
const VIDUKI_ORIGIN = 'https://www.viduki.net';

function computePercentage(watched: number, total: number): number {
  if (!Number.isFinite(watched) || !Number.isFinite(total) || total <= 0) return 0;
  const pct = (watched / total) * 100;
  return Math.max(0, Math.min(100, Math.round(pct * 10) / 10));
}

function readStoredHistory(): WatchProgressItem[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is WatchProgressItem =>
        item &&
        typeof item.tmdbId === 'number' &&
        (item.type === 'movie' || item.type === 'tv') &&
        typeof item.title === 'string'
    );
  } catch {
    return [];
  }
}

function writeStoredHistory(items: WatchProgressItem[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

interface RawVidLinkProgress {
  watched?: number;
  duration?: number;
}

interface RawVidLinkEpisode {
  season?: number;
  episode?: number;
  progress?: RawVidLinkProgress;
  last_updated?: number;
}

interface RawVidLinkMediaEntry {
  id?: number | string;
  type?: string;
  title?: string;
  name?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  progress?: RawVidLinkProgress;
  last_season_watched?: number | string;
  last_episode_watched?: number | string;
  show_progress?: Record<string, RawVidLinkEpisode>;
  last_updated?: number;
}

function normalizeEpisodeMap(
  rawShowProgress: Record<string, RawVidLinkEpisode> | undefined,
  existingMap: Record<string, EpisodeProgressEntry>,
  providerId: ProviderId
): Record<string, EpisodeProgressEntry> {
  const merged: Record<string, EpisodeProgressEntry> = { ...existingMap };
  if (!rawShowProgress || typeof rawShowProgress !== 'object') {
    return merged;
  }

  for (const [key, ep] of Object.entries(rawShowProgress)) {
    if (!ep || typeof ep !== 'object') continue;
    const season = Number(ep.season);
    const episode = Number(ep.episode);
    if (!Number.isFinite(season) || !Number.isFinite(episode)) continue;

    const watched = typeof ep.progress?.watched === 'number' ? ep.progress.watched : 0;
    const duration = typeof ep.progress?.duration === 'number' ? ep.progress.duration : 0;
    const epKey = key || `s${season}e${episode}`;
    merged[epKey] = {
      season,
      episode,
      providerId,
      watchedDuration: watched,
      totalDuration: duration,
      progressPercentage: computePercentage(watched, duration),
      lastUpdated: typeof ep.last_updated === 'number' ? ep.last_updated : Date.now(),
    };
  }
  return merged;
}

function extractEntriesFromPayload(payload: unknown): RawVidLinkMediaEntry[] {
  if (!payload || typeof payload !== 'object') return [];
  const obj = payload as Record<string, unknown>;

  // Single media item payload
  if ('id' in obj && ('type' in obj || 'progress' in obj || 'show_progress' in obj)) {
    return [obj as RawVidLinkMediaEntry];
  }

  // Dictionary keyed by TMDB ID (standard vidLinkProgress map)
  const entries: RawVidLinkMediaEntry[] = [];
  for (const value of Object.values(obj)) {
    if (value && typeof value === 'object' && ('id' in value || 'progress' in value || 'show_progress' in value)) {
      entries.push(value as RawVidLinkMediaEntry);
    }
  }
  return entries;
}

const PROGRESS_SAVE_INTERVAL_MS = 5000;

export function useWatchProgress() {
  const [items, setItems] = useState<WatchProgressItem[]>(() => readStoredHistory());
  const lastProgressWriteRef = useRef<Map<string, { at: number; watched: number }>>(new Map());

  const persist = useCallback((updater: (prev: WatchProgressItem[]) => WatchProgressItem[]) => {
    setItems((prev) => {
      const next = updater(prev).sort((a, b) => b.lastUpdated - a.lastUpdated);
      writeStoredHistory(next);
      return next;
    });
  }, []);

  const recordPlaybackStart = useCallback(
    (meta: {
      tmdbId: number;
      type: MediaType;
      providerId?: ProviderId;
      title: string;
      posterPath: string | null;
      backdropPath: string | null;
      releaseYear?: string;
      season?: number;
      episode?: number;
    }) => {
      persist((prev) => {
        const now = Date.now();
        const existingIndex = prev.findIndex(
          (item) => item.tmdbId === meta.tmdbId && item.type === meta.type
        );

        if (existingIndex === -1) {
          const newEntry: WatchProgressItem = {
            tmdbId: meta.tmdbId,
            type: meta.type,
            providerId: meta.providerId ?? 'vidlink',
            title: meta.title,
            posterPath: meta.posterPath,
            backdropPath: meta.backdropPath,
            releaseYear: meta.releaseYear,
            watchedDuration: 0,
            totalDuration: 0,
            progressPercentage: 0,
            lastWatchedSeason: meta.type === 'tv' ? meta.season : undefined,
            lastWatchedEpisode: meta.type === 'tv' ? meta.episode : undefined,
            episodeProgress: {},
            lastUpdated: now,
          };
          return [newEntry, ...prev];
        }

        const existing = prev[existingIndex];
        const episodeKey =
          meta.type === 'tv' && meta.season !== undefined && meta.episode !== undefined
            ? `s${meta.season}e${meta.episode}`
            : null;
        const epProg = episodeKey ? existing.episodeProgress[episodeKey] : undefined;

        const updated: WatchProgressItem = {
          ...existing,
          providerId: meta.providerId ?? existing.providerId ?? 'vidlink',
          title: meta.title || existing.title,
          posterPath: meta.posterPath ?? existing.posterPath,
          backdropPath: meta.backdropPath ?? existing.backdropPath,
          releaseYear: meta.releaseYear || existing.releaseYear,
          lastWatchedSeason: meta.type === 'tv' ? (meta.season ?? existing.lastWatchedSeason) : undefined,
          lastWatchedEpisode: meta.type === 'tv' ? (meta.episode ?? existing.lastWatchedEpisode) : undefined,
          watchedDuration: epProg ? epProg.watchedDuration : existing.watchedDuration,
          totalDuration: epProg ? epProg.totalDuration : existing.totalDuration,
          progressPercentage: epProg ? epProg.progressPercentage : existing.progressPercentage,
          lastUpdated: now,
        };

        const copy = [...prev];
        copy[existingIndex] = updated;
        return copy;
      });
    },
    [persist]
  );

  const recordProviderProgress = useCallback(
    (progress: {
      tmdbId: number;
      type: MediaType;
      providerId: ProviderId;
      season?: number;
      episode?: number;
      watchedDuration: number;
      totalDuration: number;
    }) => {
      if (!Number.isFinite(progress.watchedDuration) || !Number.isFinite(progress.totalDuration) || progress.totalDuration <= 0) {
        return;
      }
      // Providers post progress several times a second. Saving each tick re-renders the whole
      // app and rewrites localStorage, which stalls playback on Fire TV, so save at most every
      // few seconds per title (seeks/jumps are still saved right away).
      const throttleKey = `${progress.type}-${progress.tmdbId}-${progress.season ?? ''}-${progress.episode ?? ''}`;
      const last = lastProgressWriteRef.current.get(throttleKey);
      const now = Date.now();
      if (
        last &&
        now - last.at < PROGRESS_SAVE_INTERVAL_MS &&
        Math.abs(progress.watchedDuration - last.watched) < 20
      ) {
        return;
      }
      lastProgressWriteRef.current.set(throttleKey, { at: now, watched: progress.watchedDuration });
      persist((prev) => {
        const now = Date.now();
        const pct = computePercentage(progress.watchedDuration, progress.totalDuration);
        const existingIndex = prev.findIndex(
          (item) => item.tmdbId === progress.tmdbId && item.type === progress.type
        );
        if (existingIndex === -1) return prev;

        const existing = prev[existingIndex];
        const nextEpisodeProgress = { ...existing.episodeProgress };
        if (progress.type === 'tv' && progress.season !== undefined && progress.episode !== undefined) {
          const epKey = `s${progress.season}e${progress.episode}`;
          nextEpisodeProgress[epKey] = {
            season: progress.season,
            episode: progress.episode,
            providerId: progress.providerId,
            watchedDuration: progress.watchedDuration,
            totalDuration: progress.totalDuration,
            progressPercentage: pct,
            lastUpdated: now,
          };
        }

        const copy = [...prev];
        copy[existingIndex] = {
          ...existing,
          providerId: progress.providerId,
          watchedDuration: progress.watchedDuration,
          totalDuration: progress.totalDuration,
          progressPercentage: pct,
          lastWatchedSeason:
            progress.type === 'tv' ? (progress.season ?? existing.lastWatchedSeason) : undefined,
          lastWatchedEpisode:
            progress.type === 'tv' ? (progress.episode ?? existing.lastWatchedEpisode) : undefined,
          episodeProgress: nextEpisodeProgress,
          lastUpdated: now,
        };
        return copy;
      });
    },
    [persist]
  );

  const removeHistoryItem = useCallback(
    (tmdbId: number, type: MediaType) => {
      persist((prev) => prev.filter((item) => !(item.tmdbId === tmdbId && item.type === type)));
    },
    [persist]
  );

  const clearHistory = useCallback(() => {
    persist(() => []);
  }, [persist]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const providerId: ProviderId | null =
        event.origin === VIDLINK_ORIGIN
          ? 'vidlink'
          : event.origin === VIDUKI_ORIGIN
            ? 'viduki'
            : null;
      if (!providerId) return;
      if (!event.data || typeof event.data !== 'object') return;

      const message = event.data as { type?: string; data?: unknown };
      if (message.type !== 'MEDIA_DATA') return;

      const entries = extractEntriesFromPayload(message.data);
      if (entries.length === 0) return;

      persist((prev) => {
        const map = new Map<string, WatchProgressItem>();
        for (const item of prev) {
          map.set(`${item.type}-${item.tmdbId}`, item);
        }

        for (const entry of entries) {
          const tmdbId = Number(entry.id);
          if (!Number.isFinite(tmdbId) || tmdbId <= 0) continue;

          const type: MediaType = entry.type === 'tv' ? 'tv' : 'movie';
          const key = `${type}-${tmdbId}`;
          const existing = map.get(key);

          const watched = typeof entry.progress?.watched === 'number' ? entry.progress.watched : existing?.watchedDuration ?? 0;
          const duration = typeof entry.progress?.duration === 'number' ? entry.progress.duration : existing?.totalDuration ?? 0;
          const progressPercentage = computePercentage(watched, duration);

          const lastSeason =
            entry.last_season_watched !== undefined
              ? Number(entry.last_season_watched)
              : existing?.lastWatchedSeason;
          const lastEpisode =
            entry.last_episode_watched !== undefined
              ? Number(entry.last_episode_watched)
              : existing?.lastWatchedEpisode;

          const episodeProgress = normalizeEpisodeMap(
            entry.show_progress,
            existing?.episodeProgress ?? {},
            providerId
          );

          const nextItem: WatchProgressItem = {
            tmdbId,
            type,
            providerId,
            title: (entry.title || entry.name || existing?.title || 'Untitled').trim(),
            posterPath: entry.poster_path ?? existing?.posterPath ?? null,
            backdropPath: entry.backdrop_path ?? existing?.backdropPath ?? null,
            releaseYear: existing?.releaseYear,
            watchedDuration: watched,
            totalDuration: duration,
            progressPercentage,
            lastWatchedSeason: type === 'tv' && Number.isFinite(lastSeason) ? lastSeason : undefined,
            lastWatchedEpisode: type === 'tv' && Number.isFinite(lastEpisode) ? lastEpisode : undefined,
            episodeProgress,
            lastUpdated: typeof entry.last_updated === 'number' ? entry.last_updated : Date.now(),
          };

          map.set(key, nextItem);
        }

        return Array.from(map.values());
      });
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [persist]);

  const getItemProgress = useCallback(
    (tmdbId: number, type: MediaType): WatchProgressItem | undefined => {
      return items.find((item) => item.tmdbId === tmdbId && item.type === type);
    },
    [items]
  );

  const getEpisodeProgress = useCallback(
    (tmdbId: number, season: number, episode: number): EpisodeProgressEntry | undefined => {
      const show = items.find((item) => item.tmdbId === tmdbId && item.type === 'tv');
      if (!show) return undefined;
      return show.episodeProgress[`s${season}e${episode}`];
    },
    [items]
  );

  // Continue watching excludes completed items (>= 95%) unless it's a TV series with ongoing potential
  const continueWatchingItems = items.filter((item) => item.progressPercentage < 95);
  const recentlyWatchedItems = items;

  return {
    items,
    continueWatchingItems,
    recentlyWatchedItems,
    recordPlaybackStart,
    recordProviderProgress,
    removeHistoryItem,
    clearHistory,
    getItemProgress,
    getEpisodeProgress,
  };
}
