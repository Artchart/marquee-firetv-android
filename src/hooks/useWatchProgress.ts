import { useCallback, useEffect, useRef, useState } from 'react';
import type { EpisodeProgressEntry, MediaType, ProviderId, WatchProgressItem } from '../types/media';
import {
  COMPLETION_THRESHOLD_PERCENT,
  MIN_RESUMABLE_SECONDS,
  computeProgressPercentage,
  isMovieCompleted,
} from '../utils/watchProgress';
import { profileKey } from '../services/profiles';
import { PROFILE_DATA_EVENT, noteProfileDataChanged } from '../services/profileSync';

const STORAGE_KEY = 'marquee_watch_history_v1';
const VIDLINK_ORIGIN = 'https://vidlink.pro';
const VIDUKI_ORIGIN = 'https://www.viduki.net';
const PROGRESS_SAVE_INTERVAL_MS = 12000;
const RESET_ECHO_GUARD_MS = 8000;

function normalizeStoredItem(item: WatchProgressItem): WatchProgressItem {
  const watched = Number.isFinite(item.watchedDuration) && item.watchedDuration >= 0 ? item.watchedDuration : 0;
  const total = Number.isFinite(item.totalDuration) && item.totalDuration > 0 ? item.totalDuration : 0;
  const pct =
    total > 0
      ? computeProgressPercentage(watched, total)
      : Number.isFinite(item.progressPercentage)
        ? Math.max(0, Math.min(100, item.progressPercentage))
        : 0;
  const completed = typeof item.completed === 'boolean' ? item.completed : pct >= COMPLETION_THRESHOLD_PERCENT;
  const updatedAt = Number.isFinite(item.lastUpdated) ? item.lastUpdated : Date.now();
  return {
    ...item,
    watchedDuration: watched,
    totalDuration: total,
    progressPercentage: pct,
    completed,
    lastWatchedAt: Number.isFinite(item.lastWatchedAt) ? item.lastWatchedAt : updatedAt,
    lastUpdated: updatedAt,
    episodeProgress: item.episodeProgress && typeof item.episodeProgress === 'object' ? item.episodeProgress : {},
  };
}

function readStoredHistory(): WatchProgressItem[] {
  try {
    const raw = window.localStorage.getItem(profileKey(STORAGE_KEY));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is WatchProgressItem =>
          Boolean(
            item &&
              typeof item.tmdbId === 'number' &&
              (item.type === 'movie' || item.type === 'tv') &&
              typeof item.title === 'string'
          )
      )
      .map(normalizeStoredItem);
  } catch {
    return [];
  }
}

function writeStoredHistory(items: WatchProgressItem[]): void {
  try {
    window.localStorage.setItem(profileKey(STORAGE_KEY), JSON.stringify(items));
  } catch {
    // Ignore storage quota errors cleanly
  }
  noteProfileDataChanged();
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
      progressPercentage: computeProgressPercentage(watched, duration),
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

export interface PlaybackProgressUpdate {
  tmdbId: number;
  type: MediaType;
  providerId: ProviderId;
  season?: number;
  episode?: number;
  watchedDuration: number;
  totalDuration: number;
  immediate?: boolean;
  title?: string;
  posterPath?: string | null;
  backdropPath?: string | null;
  releaseYear?: string;
}

export function useWatchProgress() {
  const [items, setItems] = useState<WatchProgressItem[]>(() => readStoredHistory());
  const itemsRef = useRef<WatchProgressItem[]>(items);
  const lastProgressWriteRef = useRef<Map<string, { at: number; watched: number; completed: boolean }>>(
    new Map()
  );
  const recentResetRef = useRef<Map<string, { at: number; prevWatched: number }>>(new Map());
  const pendingMediaDataRef = useRef<Map<string, { entry: RawVidLinkMediaEntry; providerId: ProviderId }>>(
    new Map()
  );

  // Another TV changed this profile's history (profile sync): show it, and keep writing from it
  useEffect(() => {
    const onProfileData = (e: Event) => {
      const collections = (e as CustomEvent<{ collections?: string[] }>).detail?.collections ?? [];
      if (!collections.includes('watch')) return;
      const next = readStoredHistory().sort((a, b) => b.lastUpdated - a.lastUpdated);
      itemsRef.current = next;
      setItems(next);
    };
    window.addEventListener(PROFILE_DATA_EVENT, onProfileData);
    return () => window.removeEventListener(PROFILE_DATA_EVENT, onProfileData);
  }, []);

  // Sync ref immediately and write synchronously to localStorage so backgrounding/unload never loses progress
  const persist = useCallback((updater: (prev: WatchProgressItem[]) => WatchProgressItem[]) => {
    const next = updater(itemsRef.current).sort((a, b) => b.lastUpdated - a.lastUpdated);
    itemsRef.current = next;
    writeStoredHistory(next);
    setItems(next);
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
            completed: false,
            lastWatchedAt: now,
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

        const watched = epProg ? epProg.watchedDuration : existing.watchedDuration;
        const duration = epProg ? epProg.totalDuration : existing.totalDuration;
        const pct = epProg ? epProg.progressPercentage : existing.progressPercentage;

        const updated: WatchProgressItem = {
          ...existing,
          providerId: meta.providerId ?? existing.providerId ?? 'vidlink',
          title: meta.title || existing.title,
          posterPath: meta.posterPath ?? existing.posterPath,
          backdropPath: meta.backdropPath ?? existing.backdropPath,
          releaseYear: meta.releaseYear || existing.releaseYear,
          lastWatchedSeason: meta.type === 'tv' ? (meta.season ?? existing.lastWatchedSeason) : undefined,
          lastWatchedEpisode: meta.type === 'tv' ? (meta.episode ?? existing.lastWatchedEpisode) : undefined,
          watchedDuration: watched,
          totalDuration: duration,
          progressPercentage: pct,
          completed: meta.type === 'movie' ? (existing.completed ?? pct >= COMPLETION_THRESHOLD_PERCENT) : false,
          lastWatchedAt: now,
          lastUpdated: now,
        };

        const copy = [...prev];
        copy[existingIndex] = updated;
        return copy;
      });
    },
    [persist]
  );

  const resetItemProgress = useCallback(
    (tmdbId: number, type: MediaType) => {
      const itemKey = `${type}-${tmdbId}`;
      const existing = itemsRef.current.find((item) => item.tmdbId === tmdbId && item.type === type);
      recentResetRef.current.set(itemKey, {
        at: Date.now(),
        prevWatched: existing?.watchedDuration ?? 0,
      });
      pendingMediaDataRef.current.delete(itemKey);

      for (const throttleKey of lastProgressWriteRef.current.keys()) {
        if (throttleKey.startsWith(`${itemKey}-`)) {
          lastProgressWriteRef.current.delete(throttleKey);
        }
      }

      if (!existing) return;

      persist((prev) => {
        const now = Date.now();
        return prev.map((item) => {
          if (item.tmdbId !== tmdbId || item.type !== type) return item;
          return {
            ...item,
            watchedDuration: 0,
            progressPercentage: 0,
            completed: false,
            lastWatchedAt: now,
            lastUpdated: now,
          };
        });
      });
    },
    [persist]
  );

  const recordProviderProgress = useCallback(
    (progress: PlaybackProgressUpdate) => {
      if (
        !Number.isFinite(progress.watchedDuration) ||
        !Number.isFinite(progress.totalDuration) ||
        progress.totalDuration <= 0 ||
        progress.watchedDuration < 0
      ) {
        return;
      }

      const safeWatched = Math.min(progress.watchedDuration, progress.totalDuration);
      const pct = computeProgressPercentage(safeWatched, progress.totalDuration);
      const isCompleted = pct >= COMPLETION_THRESHOLD_PERCENT;

      const itemKey = `${progress.type}-${progress.tmdbId}`;
      const recentReset = recentResetRef.current.get(itemKey);
      const now = Date.now();
      if (
        recentReset &&
        now - recentReset.at < RESET_ECHO_GUARD_MS &&
        recentReset.prevWatched >= 10 &&
        Math.abs(safeWatched - recentReset.prevWatched) <= 5
      ) {
        // Ignore stale pre-reset echo right after Start from Beginning / Replay
        return;
      }

      const throttleKey = `${progress.type}-${progress.tmdbId}-${progress.season ?? ''}-${progress.episode ?? ''}`;
      const last = lastProgressWriteRef.current.get(throttleKey);

      const largeJump = last ? Math.abs(safeWatched - last.watched) >= 20 : false;
      const completionFlipped = last ? last.completed !== isCompleted : isCompleted;

      if (
        !progress.immediate &&
        last &&
        now - last.at < PROGRESS_SAVE_INTERVAL_MS &&
        !largeJump &&
        !completionFlipped
      ) {
        return;
      }

      lastProgressWriteRef.current.set(throttleKey, {
        at: now,
        watched: safeWatched,
        completed: isCompleted,
      });

      persist((prev) => {
        const writeTime = Date.now();
        const existingIndex = prev.findIndex(
          (item) => item.tmdbId === progress.tmdbId && item.type === progress.type
        );

        if (existingIndex === -1) {
          if (!progress.title) return prev;
          const nextEpProgress: Record<string, EpisodeProgressEntry> = {};
          if (progress.type === 'tv' && progress.season !== undefined && progress.episode !== undefined) {
            nextEpProgress[`s${progress.season}e${progress.episode}`] = {
              season: progress.season,
              episode: progress.episode,
              providerId: progress.providerId,
              watchedDuration: safeWatched,
              totalDuration: progress.totalDuration,
              progressPercentage: pct,
              lastUpdated: writeTime,
            };
          }
          return [
            {
              tmdbId: progress.tmdbId,
              type: progress.type,
              providerId: progress.providerId,
              title: progress.title,
              posterPath: progress.posterPath ?? null,
              backdropPath: progress.backdropPath ?? null,
              releaseYear: progress.releaseYear,
              watchedDuration: safeWatched,
              totalDuration: progress.totalDuration,
              progressPercentage: pct,
              completed: progress.type === 'movie' ? isCompleted : false,
              lastWatchedAt: writeTime,
              lastWatchedSeason: progress.type === 'tv' ? progress.season : undefined,
              lastWatchedEpisode: progress.type === 'tv' ? progress.episode : undefined,
              episodeProgress: nextEpProgress,
              lastUpdated: writeTime,
            },
            ...prev,
          ];
        }

        const existing = prev[existingIndex];
        const nextEpisodeProgress = { ...existing.episodeProgress };
        if (progress.type === 'tv' && progress.season !== undefined && progress.episode !== undefined) {
          const epKey = `s${progress.season}e${progress.episode}`;
          nextEpisodeProgress[epKey] = {
            season: progress.season,
            episode: progress.episode,
            providerId: progress.providerId,
            watchedDuration: safeWatched,
            totalDuration: progress.totalDuration,
            progressPercentage: pct,
            lastUpdated: writeTime,
          };
        }

        const copy = [...prev];
        copy[existingIndex] = {
          ...existing,
          providerId: progress.providerId,
          title: progress.title || existing.title,
          posterPath: progress.posterPath ?? existing.posterPath,
          backdropPath: progress.backdropPath ?? existing.backdropPath,
          releaseYear: progress.releaseYear || existing.releaseYear,
          watchedDuration: safeWatched,
          totalDuration: progress.totalDuration,
          progressPercentage: pct,
          completed: progress.type === 'movie' ? isCompleted : false,
          lastWatchedAt: writeTime,
          lastWatchedSeason:
            progress.type === 'tv' ? (progress.season ?? existing.lastWatchedSeason) : undefined,
          lastWatchedEpisode:
            progress.type === 'tv' ? (progress.episode ?? existing.lastWatchedEpisode) : undefined,
          episodeProgress: nextEpisodeProgress,
          lastUpdated: writeTime,
        };
        return copy;
      });
    },
    [persist]
  );

  const removeHistoryItem = useCallback(
    (tmdbId: number, type: MediaType) => {
      const itemKey = `${type}-${tmdbId}`;
      pendingMediaDataRef.current.delete(itemKey);
      for (const throttleKey of lastProgressWriteRef.current.keys()) {
        if (throttleKey.startsWith(`${itemKey}-`)) {
          lastProgressWriteRef.current.delete(throttleKey);
        }
      }
      persist((prev) => prev.filter((item) => !(item.tmdbId === tmdbId && item.type === type)));
    },
    [persist]
  );

  const clearHistory = useCallback(() => {
    pendingMediaDataRef.current.clear();
    lastProgressWriteRef.current.clear();
    recentResetRef.current.clear();
    persist(() => []);
  }, [persist]);

  const applyMediaDataEntries = useCallback(
    (entries: Array<{ entry: RawVidLinkMediaEntry; providerId: ProviderId }>) => {
      if (entries.length === 0) return;

      persist((prev) => {
        const map = new Map<string, WatchProgressItem>();
        for (const item of prev) {
          map.set(`${item.type}-${item.tmdbId}`, item);
        }

        const now = Date.now();
        for (const { entry, providerId } of entries) {
          const tmdbId = Number(entry.id);
          if (!Number.isFinite(tmdbId) || tmdbId <= 0) continue;

          const type: MediaType = entry.type === 'tv' ? 'tv' : 'movie';
          const key = `${type}-${tmdbId}`;
          const existing = map.get(key);

          const rawWatched =
            typeof entry.progress?.watched === 'number' && Number.isFinite(entry.progress.watched)
              ? entry.progress.watched
              : null;
          const rawDuration =
            typeof entry.progress?.duration === 'number' && Number.isFinite(entry.progress.duration)
              ? entry.progress.duration
              : null;

          // Do not overwrite saved progress with 0 if provider didn't supply valid duration
          const duration =
            rawDuration !== null && rawDuration > 0 ? rawDuration : existing?.totalDuration ?? 0;
          let watched =
            rawWatched !== null && duration > 0 ? Math.max(0, Math.min(rawWatched, duration)) : existing?.watchedDuration ?? 0;

          if (
            rawWatched !== null &&
            rawWatched < 2 &&
            existing &&
            existing.watchedDuration >= MIN_RESUMABLE_SECONDS &&
            !isMovieCompleted(existing)
          ) {
            // Do not overwrite an existing saved resume point with an initial 0s iframe-load ping
            watched = existing.watchedDuration;
          }

          const recentReset = recentResetRef.current.get(key);
          if (
            recentReset &&
            now - recentReset.at < RESET_ECHO_GUARD_MS &&
            recentReset.prevWatched >= 10 &&
            Math.abs(watched - recentReset.prevWatched) <= 5
          ) {
            watched = existing?.watchedDuration ?? 0;
          }

          const progressPercentage = computeProgressPercentage(watched, duration);
          const completed = type === 'movie' ? progressPercentage >= COMPLETION_THRESHOLD_PERCENT : false;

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

          const updatedAt = typeof entry.last_updated === 'number' ? entry.last_updated : now;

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
            completed,
            lastWatchedAt: now,
            lastWatchedSeason: type === 'tv' && Number.isFinite(lastSeason) ? lastSeason : undefined,
            lastWatchedEpisode: type === 'tv' && Number.isFinite(lastEpisode) ? lastEpisode : undefined,
            episodeProgress,
            lastUpdated: updatedAt,
          };

          map.set(key, nextItem);
        }

        return Array.from(map.values());
      });
    },
    [persist]
  );

  useEffect(() => {
    const flushPendingMediaData = () => {
      if (pendingMediaDataRef.current.size === 0) return;
      const batch = Array.from(pendingMediaDataRef.current.values());
      pendingMediaDataRef.current.clear();
      applyMediaDataEntries(batch);
    };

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

      const now = Date.now();
      const immediateBatch: Array<{ entry: RawVidLinkMediaEntry; providerId: ProviderId }> = [];

      for (const entry of entries) {
        const tmdbId = Number(entry.id);
        if (!Number.isFinite(tmdbId) || tmdbId <= 0) continue;
        const type: MediaType = entry.type === 'tv' ? 'tv' : 'movie';
        const key = `${type}-${tmdbId}`;
        const rawWatched = typeof entry.progress?.watched === 'number' ? entry.progress.watched : 0;
        const rawDuration = typeof entry.progress?.duration === 'number' ? entry.progress.duration : 0;
        const pct = computeProgressPercentage(rawWatched, rawDuration);
        const completed = pct >= COMPLETION_THRESHOLD_PERCENT;

        const throttleKey = `${key}-mediadata`;
        const last = lastProgressWriteRef.current.get(throttleKey);
        const largeJump = last ? Math.abs(rawWatched - last.watched) >= 20 : false;
        const completionFlipped = last ? last.completed !== completed : completed;

        if (!last || now - last.at >= PROGRESS_SAVE_INTERVAL_MS || largeJump || completionFlipped) {
          lastProgressWriteRef.current.set(throttleKey, {
            at: now,
            watched: rawWatched,
            completed,
          });
          pendingMediaDataRef.current.delete(key);
          immediateBatch.push({ entry, providerId });
        } else {
          pendingMediaDataRef.current.set(key, { entry, providerId });
        }
      }

      if (immediateBatch.length > 0) {
        applyMediaDataEntries(immediateBatch);
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingMediaData();
      }
    };

    window.addEventListener('message', handleMessage);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', flushPendingMediaData);
    window.addEventListener('beforeunload', flushPendingMediaData);

    return () => {
      window.removeEventListener('message', handleMessage);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', flushPendingMediaData);
      window.removeEventListener('beforeunload', flushPendingMediaData);
      flushPendingMediaData();
    };
  }, [applyMediaDataEntries]);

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

  // Continue Watching includes unfinished movies with genuine saved playback progress and active TV shows
  const continueWatchingItems = items.filter((item) => {
    if (isMovieCompleted(item)) return false;
    if (item.type === 'movie') {
      return (
        item.watchedDuration >= MIN_RESUMABLE_SECONDS &&
        item.totalDuration > 0 &&
        item.progressPercentage < COMPLETION_THRESHOLD_PERCENT
      );
    }
    return item.progressPercentage < COMPLETION_THRESHOLD_PERCENT;
  });
  const recentlyWatchedItems = items;

  return {
    items,
    continueWatchingItems,
    recentlyWatchedItems,
    recordPlaybackStart,
    recordProviderProgress,
    resetItemProgress,
    removeHistoryItem,
    clearHistory,
    getItemProgress,
    getEpisodeProgress,
  };
}
