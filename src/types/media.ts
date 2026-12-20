import type { ProviderId } from '../providers/types';

export type { ProviderId };
export type MediaType = 'movie' | 'tv';

export interface Genre {
  id: number;
  name: string;
}

export interface MediaSummary {
  id: number;
  mediaType: MediaType;
  title: string;
  overview: string;
  posterPath: string | null;
  backdropPath: string | null;
  releaseDate: string;
  releaseYear: string;
  voteAverage: number;
  originalLanguage?: string;
  originCountry?: string[];
  genreIds?: number[];
}

export interface CastMember {
  id: number;
  name: string;
  character: string;
  profilePath: string | null;
}

export interface MovieDetailsData {
  id: number;
  mediaType: 'movie';
  title: string;
  tagline: string;
  overview: string;
  posterPath: string | null;
  backdropPath: string | null;
  releaseDate: string;
  releaseYear: string;
  runtime: number | null;
  voteAverage: number;
  voteCount: number;
  status: string;
  genres: Genre[];
  originalLanguage: string;
  cast: CastMember[];
  recommendations: MediaSummary[];
}

export interface SeasonSummary {
  id: number;
  seasonNumber: number;
  name: string;
  overview: string;
  posterPath: string | null;
  airDate: string;
  episodeCount: number;
}

export interface EpisodeItem {
  id: number;
  episodeNumber: number;
  seasonNumber: number;
  name: string;
  overview: string;
  stillPath: string | null;
  airDate: string;
  runtime: number | null;
  voteAverage: number;
}

export interface SeasonDetailsData {
  id: number;
  seasonNumber: number;
  name: string;
  overview: string;
  posterPath: string | null;
  airDate: string;
  episodes: EpisodeItem[];
}

export interface TVDetailsData {
  id: number;
  mediaType: 'tv';
  title: string;
  tagline: string;
  overview: string;
  posterPath: string | null;
  backdropPath: string | null;
  firstAirDate: string;
  releaseYear: string;
  episodeRunTime: number[];
  numberOfSeasons: number;
  numberOfEpisodes: number;
  voteAverage: number;
  voteCount: number;
  status: string;
  genres: Genre[];
  originalLanguage: string;
  seasons: SeasonSummary[];
  cast: CastMember[];
  recommendations: MediaSummary[];
}

export interface EpisodeProgressEntry {
  season: number;
  episode: number;
  providerId?: ProviderId;
  watchedDuration: number;
  totalDuration: number;
  progressPercentage: number;
  lastUpdated: number;
}

export type PlaybackStartMode = 'prompt' | 'resume' | 'beginning';

export interface WatchProgressItem {
  tmdbId: number;
  type: MediaType;
  providerId?: ProviderId;
  title: string;
  posterPath: string | null;
  backdropPath: string | null;
  releaseYear?: string;
  watchedDuration: number;
  totalDuration: number;
  progressPercentage: number;
  completed?: boolean;
  lastWatchedAt?: number;
  lastWatchedSeason?: number;
  lastWatchedEpisode?: number;
  episodeProgress: Record<string, EpisodeProgressEntry>;
  lastUpdated: number;
}

export interface WatchlistItem {
  tmdbId: number;
  type: MediaType;
  title: string;
  posterPath: string | null;
  backdropPath: string | null;
  releaseYear: string;
  voteAverage: number;
  addedAt: number;
}

export type BrowseCategoryId =
  | 'trending-all'
  | 'new-all'
  | 'top-rated-all'
  | 'english-all'
  | 'hindi-all'
  | 'trending-movies'
  | 'new-movies'
  | 'popular-movies'
  | 'trending-tv'
  | 'new-tv'
  | 'popular-tv'
  | 'english-movies'
  | 'hindi-movies'
  | 'english-tv'
  | 'hindi-tv'
  | 'hindi-trending-movies'
  | 'hindi-new-movies'
  | 'hindi-trending-tv'
  | 'hindi-new-tv'
  | 'pakistani-trending'
  | 'pakistani-new'
  | 'pakistani-popular'
  | 'punjabi-trending'
  | 'punjabi-popular'
  | 'punjabi-new'
  | 'punjabi-trending-movies'
  | 'punjabi-popular-movies'
  | 'punjabi-new-movies'
  | 'punjabi-trending-tv'
  | 'punjabi-popular-tv'
  | 'punjabi-new-tv'
  | 'kids-movies';

export type AppRoute =
  | { view: 'home' }
  | { view: 'movies' }
  | { view: 'tv' }
  | { view: 'browse'; category: BrowseCategoryId }
  | { view: 'search'; query: string }
  | { view: 'continue-watching' }
  | { view: 'my-list' }
  | { view: 'movie-details'; id: number }
  | { view: 'tv-details'; id: number; season?: number }
  | { view: 'watch-movie'; id: number }
  | { view: 'watch-tv'; id: number; season: number; episode: number }
  | { view: 'youtube'; query: string }
  | { view: 'watch-youtube'; videoId: string }
  | { view: 'settings' };
