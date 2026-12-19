import { apiGet } from './tmdb';

// YouTube videos found by the server (no key: see server.ts "YouTube search")
export interface YouTubeVideo {
  id: string;
  title: string;
  channel: string;
  duration: string; // "12:34"; empty for live
  seconds: number;
  views: string; // "1.2M views"
  published: string; // "3 years ago"
  live: boolean;
}

export interface YouTubeSearchPage {
  videos: YouTubeVideo[];
  continuation: string | null;
}

const SEARCH_CACHE_MS = 30 * 60 * 1000;

export function searchYouTube(query: string, signal?: AbortSignal): Promise<YouTubeSearchPage> {
  return apiGet<YouTubeSearchPage>(
    `/api/youtube/search?q=${encodeURIComponent(query.trim())}`,
    signal,
    SEARCH_CACHE_MS
  );
}

export function searchYouTubeMore(continuation: string): Promise<YouTubeSearchPage> {
  return apiGet<YouTubeSearchPage>(
    `/api/youtube/search?cont=${encodeURIComponent(continuation)}`,
    undefined,
    SEARCH_CACHE_MS
  );
}

export function getYouTubeThumbnail(id: string, size: 'mq' | 'hq' | 'maxres' = 'mq'): string {
  const file = size === 'maxres' ? 'maxresdefault' : `${size}default`;
  return `https://i.ytimg.com/vi/${id}/${file}.jpg`;
}

// Videos opened from a card keep their details here, so the watch page can show the title at once
const knownVideos = new Map<string, YouTubeVideo>();

export function rememberYouTubeVideos(videos: YouTubeVideo[]): void {
  for (const v of videos) knownVideos.set(v.id, v);
}

export function getKnownYouTubeVideo(id: string): YouTubeVideo | null {
  return knownVideos.get(id) ?? null;
}
