import type { VideoProviderAdapter } from '../providers/types';
import type { WatchProgressItem } from '../types/media';

export const COMPLETION_THRESHOLD_PERCENT = 95;
export const MIN_RESUMABLE_SECONDS = 5;

export function formatPlaybackTime(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return '0:00';
  const s = Math.floor(totalSeconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

export function computeProgressPercentage(watched: number, total: number): number {
  if (!Number.isFinite(watched) || !Number.isFinite(total) || total <= 0 || watched <= 0) {
    return 0;
  }
  const pct = (watched / total) * 100;
  return Math.max(0, Math.min(100, Math.round(pct * 10) / 10));
}

export function isMovieCompleted(
  item: Pick<WatchProgressItem, 'progressPercentage' | 'completed'> | undefined | null
): boolean {
  if (!item) return false;
  return Boolean(item.completed || item.progressPercentage >= COMPLETION_THRESHOLD_PERCENT);
}

export function hasResumableMovieProgress(
  item:
    | Pick<WatchProgressItem, 'watchedDuration' | 'totalDuration' | 'progressPercentage' | 'completed'>
    | undefined
    | null
): boolean {
  if (!item) return false;
  if (isMovieCompleted(item)) return false;
  return (
    Number.isFinite(item.watchedDuration) &&
    Number.isFinite(item.totalDuration) &&
    item.watchedDuration >= MIN_RESUMABLE_SECONDS &&
    item.totalDuration > 0 &&
    item.progressPercentage < COMPLETION_THRESHOLD_PERCENT
  );
}

export interface ProviderResumeCapabilities {
  tracksProgress: boolean;
  supportsAutoSeek: boolean;
}

export function getProviderResumeCapabilities(
  provider: VideoProviderAdapter,
  isFireTvWebViewBridge: boolean
): ProviderResumeCapabilities {
  const supportsApiResumeSeek = provider.id === 'vidrift';
  return {
    tracksProgress: provider.supportsProgressTracking || isFireTvWebViewBridge,
    supportsAutoSeek: supportsApiResumeSeek || isFireTvWebViewBridge,
  };
}
