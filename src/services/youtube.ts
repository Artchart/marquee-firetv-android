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

// ---------- Full episodes of a show (see server.ts "YouTube Full Episodes") ----------

export interface YouTubeEpisode {
  season: number;
  number: number;
  label: string; // "Episode 12", "Episodes 12–13", "Last Episode"
  parts: YouTubeVideo[]; // one video, or Part 1, Part 2... in order
}

export interface YouTubeEpisodesResult {
  show: string;
  playlist: { id: string; title: string; channel: string; count: number } | null;
  channel: string;
  seasons: Array<{ season: number; episodes: YouTubeEpisode[]; missing: number[] }>;
  others: YouTubeVideo[];
}

export function getYouTubeEpisodes(show: string, signal?: AbortSignal): Promise<YouTubeEpisodesResult> {
  return apiGet<YouTubeEpisodesResult>(
    `/api/youtube/episodes?q=${encodeURIComponent(show.trim())}`,
    signal,
    SEARCH_CACHE_MS
  );
}

/** A title that reads like an episode ("Episode 4", "Ep 12", "قسط 3", "S01E02") */
export function looksLikeEpisodeTitle(title: string): boolean {
  return /\b(?:episode|episod|epi|ep)\s*(?:no\.?|#)?\s*[-:.#]?\s*\d|\bs\d{1,2}\s*e\d|قسط|एपिसोड|\b(?:last|final)\s+episode\b/i.test(title);
}

// ---------- what plays next (an episode list opened from the Full Episodes tab) ----------

export interface YouTubeQueueItem {
  video: YouTubeVideo;
  /** "Episode 7", "Episode 7 · Part 2 of 2" */
  label: string;
  showKey: string;
  showName: string;
}

let queue: YouTubeQueueItem[] = [];

export function setYouTubeQueue(items: YouTubeQueueItem[]): void {
  queue = items;
  rememberYouTubeVideos(items.map((i) => i.video));
}

export function getYouTubeQueueItem(videoId: string): YouTubeQueueItem | null {
  return queue.find((i) => i.video.id === videoId) ?? null;
}

export function getYouTubeNext(videoId: string): YouTubeQueueItem | null {
  const idx = queue.findIndex((i) => i.video.id === videoId);
  return idx >= 0 ? queue[idx + 1] ?? null : null;
}

export function youTubeShowKey(show: string): string {
  return show.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}
