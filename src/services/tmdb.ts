import type {
  CastMember,
  EpisodeItem,
  Genre,
  MediaSummary,
  MediaType,
  MovieDetailsData,
  SeasonDetailsData,
  SeasonSummary,
  TVDetailsData,
} from '../types/media';

const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p';

export function getPosterUrl(path: string | null | undefined, size: 'w342' | 'w500' | 'w780' = 'w500'): string | null {
  if (!path) return null;
  return `${TMDB_IMAGE_BASE}/${size}${path}`;
}

export function getBackdropUrl(
  path: string | null | undefined,
  size: 'w780' | 'w1280' | 'original' = 'w1280'
): string | null {
  if (!path) return null;
  return `${TMDB_IMAGE_BASE}/${size}${path}`;
}

export function getStillUrl(path: string | null | undefined, size: 'w300' | 'w500' | 'w780' = 'w500'): string | null {
  if (!path) return null;
  return `${TMDB_IMAGE_BASE}/${size}${path}`;
}

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const inflightRequests = new Map<string, Promise<unknown>>();

async function apiGet<T>(url: string, signal?: AbortSignal): Promise<T> {
  if (!signal) {
    const existing = inflightRequests.get(url);
    if (existing) {
      return existing as Promise<T>;
    }
  }

  const run = async (): Promise<T> => {
    const response = await fetch(url, { signal });
    const payload = await response.json().catch(() => ({}));

    if (!response.ok) {
      const code = typeof payload?.code === 'string' ? payload.code : 'REQUEST_FAILED';
      const message =
        typeof payload?.error === 'string'
          ? payload.error
          : `Request failed with status ${response.status}.`;
      throw new ApiError(response.status, code, message);
    }

    return payload as T;
  };

  if (signal) {
    return run();
  }

  const promise = run().finally(() => {
    inflightRequests.delete(url);
  });
  inflightRequests.set(url, promise);
  return promise;
}

interface RawTmdbListItem {
  id: number;
  media_type?: string;
  title?: string;
  name?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  release_date?: string;
  first_air_date?: string;
  vote_average?: number;
  genre_ids?: number[];
}

interface RawTmdbPaginatedResponse {
  page: number;
  total_pages: number;
  total_results: number;
  results: RawTmdbListItem[];
}

function normalizeSummary(item: RawTmdbListItem, forcedType?: MediaType): MediaSummary | null {
  const detectedType = forcedType ?? (item.media_type === 'tv' ? 'tv' : item.media_type === 'movie' ? 'movie' : null);
  if (!detectedType) return null;

  const title = (item.title || item.name || '').trim();
  if (!title) return null;

  const releaseDate = item.release_date || item.first_air_date || '';
  const releaseYear = releaseDate ? releaseDate.slice(0, 4) : '';

  return {
    id: item.id,
    mediaType: detectedType,
    title,
    overview: item.overview || '',
    posterPath: item.poster_path ?? null,
    backdropPath: item.backdrop_path ?? null,
    releaseDate,
    releaseYear,
    voteAverage: typeof item.vote_average === 'number' ? item.vote_average : 0,
    genreIds: Array.isArray(item.genre_ids) ? item.genre_ids : undefined,
  };
}

export interface PaginatedMediaResult {
  page: number;
  totalPages: number;
  totalResults: number;
  results: MediaSummary[];
}

function normalizePaginated(raw: RawTmdbPaginatedResponse, forcedType?: MediaType): PaginatedMediaResult {
  const results = (raw.results || [])
    .map((item) => normalizeSummary(item, forcedType))
    .filter((item): item is MediaSummary => item !== null);

  return {
    page: raw.page || 1,
    totalPages: raw.total_pages || 1,
    totalResults: raw.total_results || results.length,
    results,
  };
}

export async function fetchHealth(): Promise<{ status: string; tmdbConfigured: boolean }> {
  return apiGet('/api/health');
}

export async function fetchTrending(
  mediaType: 'movie' | 'tv' | 'all' = 'movie',
  timeWindow: 'day' | 'week' = 'week',
  page = 1
): Promise<PaginatedMediaResult> {
  const raw = await apiGet<RawTmdbPaginatedResponse>(
    `/api/tmdb/trending/${mediaType}/${timeWindow}?page=${page}`
  );
  return normalizePaginated(raw, mediaType === 'all' ? undefined : mediaType);
}

export async function fetchMoviesCategory(
  category: 'popular' | 'top_rated' | 'now_playing' | 'upcoming',
  page = 1
): Promise<PaginatedMediaResult> {
  const raw = await apiGet<RawTmdbPaginatedResponse>(`/api/tmdb/movies/${category}?page=${page}`);
  return normalizePaginated(raw, 'movie');
}

export async function fetchTvCategory(
  category: 'popular' | 'top_rated' | 'on_the_air' | 'airing_today',
  page = 1
): Promise<PaginatedMediaResult> {
  const raw = await apiGet<RawTmdbPaginatedResponse>(`/api/tmdb/tv/${category}?page=${page}`);
  return normalizePaginated(raw, 'tv');
}

export async function discoverMedia(
  mediaType: MediaType,
  options: { page?: number; genreId?: number | null; sortBy?: string } = {}
): Promise<PaginatedMediaResult> {
  const params = new URLSearchParams();
  params.set('page', String(options.page ?? 1));
  if (options.genreId) {
    params.set('with_genres', String(options.genreId));
  }
  if (options.sortBy) {
    params.set('sort_by', options.sortBy);
  }
  const raw = await apiGet<RawTmdbPaginatedResponse>(`/api/tmdb/discover/${mediaType}?${params.toString()}`);
  return normalizePaginated(raw, mediaType);
}

export async function fetchGenres(mediaType: MediaType): Promise<Genre[]> {
  const raw = await apiGet<{ genres?: Genre[] }>(`/api/tmdb/genres/${mediaType}`);
  return Array.isArray(raw.genres) ? raw.genres : [];
}

interface RawCastItem {
  id: number;
  name: string;
  character?: string;
  profile_path?: string | null;
}

interface RawMovieDetails {
  id: number;
  title?: string;
  tagline?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  release_date?: string;
  runtime?: number | null;
  vote_average?: number;
  vote_count?: number;
  status?: string;
  original_language?: string;
  genres?: Genre[];
  credits?: { cast?: RawCastItem[] };
  recommendations?: { results?: RawTmdbListItem[] };
}

export async function fetchMovieDetails(id: number): Promise<MovieDetailsData> {
  const raw = await apiGet<RawMovieDetails>(`/api/tmdb/movie/${id}`);
  const releaseDate = raw.release_date || '';
  const cast: CastMember[] = (raw.credits?.cast || []).slice(0, 12).map((member) => ({
    id: member.id,
    name: member.name,
    character: member.character || '',
    profilePath: member.profile_path ?? null,
  }));
  const recommendations = (raw.recommendations?.results || [])
    .map((item) => normalizeSummary(item, 'movie'))
    .filter((item): item is MediaSummary => item !== null)
    .slice(0, 14);

  return {
    id: raw.id,
    mediaType: 'movie',
    title: raw.title || 'Untitled Movie',
    tagline: raw.tagline || '',
    overview: raw.overview || '',
    posterPath: raw.poster_path ?? null,
    backdropPath: raw.backdrop_path ?? null,
    releaseDate,
    releaseYear: releaseDate ? releaseDate.slice(0, 4) : '',
    runtime: typeof raw.runtime === 'number' && raw.runtime > 0 ? raw.runtime : null,
    voteAverage: typeof raw.vote_average === 'number' ? raw.vote_average : 0,
    voteCount: typeof raw.vote_count === 'number' ? raw.vote_count : 0,
    status: raw.status || '',
    originalLanguage: raw.original_language || '',
    genres: Array.isArray(raw.genres) ? raw.genres : [],
    cast,
    recommendations,
  };
}

interface RawSeasonSummary {
  id: number;
  season_number: number;
  name: string;
  overview?: string;
  poster_path?: string | null;
  air_date?: string;
  episode_count?: number;
}

interface RawTvDetails {
  id: number;
  name?: string;
  tagline?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  first_air_date?: string;
  episode_run_time?: number[];
  number_of_seasons?: number;
  number_of_episodes?: number;
  vote_average?: number;
  vote_count?: number;
  status?: string;
  original_language?: string;
  genres?: Genre[];
  seasons?: RawSeasonSummary[];
  credits?: { cast?: RawCastItem[] };
  recommendations?: { results?: RawTmdbListItem[] };
}

export async function fetchTvDetails(id: number): Promise<TVDetailsData> {
  const raw = await apiGet<RawTvDetails>(`/api/tmdb/tv/${id}`);
  const firstAirDate = raw.first_air_date || '';
  const seasons: SeasonSummary[] = (raw.seasons || []).map((s) => ({
    id: s.id,
    seasonNumber: s.season_number,
    name: s.name || `Season ${s.season_number}`,
    overview: s.overview || '',
    posterPath: s.poster_path ?? null,
    airDate: s.air_date || '',
    episodeCount: typeof s.episode_count === 'number' ? s.episode_count : 0,
  }));

  const cast: CastMember[] = (raw.credits?.cast || []).slice(0, 12).map((member) => ({
    id: member.id,
    name: member.name,
    character: member.character || '',
    profilePath: member.profile_path ?? null,
  }));

  const recommendations = (raw.recommendations?.results || [])
    .map((item) => normalizeSummary(item, 'tv'))
    .filter((item): item is MediaSummary => item !== null)
    .slice(0, 14);

  return {
    id: raw.id,
    mediaType: 'tv',
    title: raw.name || 'Untitled Series',
    tagline: raw.tagline || '',
    overview: raw.overview || '',
    posterPath: raw.poster_path ?? null,
    backdropPath: raw.backdrop_path ?? null,
    firstAirDate,
    releaseYear: firstAirDate ? firstAirDate.slice(0, 4) : '',
    episodeRunTime: Array.isArray(raw.episode_run_time) ? raw.episode_run_time : [],
    numberOfSeasons: typeof raw.number_of_seasons === 'number' ? raw.number_of_seasons : seasons.length,
    numberOfEpisodes: typeof raw.number_of_episodes === 'number' ? raw.number_of_episodes : 0,
    voteAverage: typeof raw.vote_average === 'number' ? raw.vote_average : 0,
    voteCount: typeof raw.vote_count === 'number' ? raw.vote_count : 0,
    status: raw.status || '',
    originalLanguage: raw.original_language || '',
    genres: Array.isArray(raw.genres) ? raw.genres : [],
    seasons,
    cast,
    recommendations,
  };
}

interface RawEpisode {
  id: number;
  episode_number: number;
  season_number: number;
  name?: string;
  overview?: string;
  still_path?: string | null;
  air_date?: string;
  runtime?: number | null;
  vote_average?: number;
}

interface RawSeasonDetails {
  id: number;
  season_number: number;
  name?: string;
  overview?: string;
  poster_path?: string | null;
  air_date?: string;
  episodes?: RawEpisode[];
}

export async function fetchSeasonDetails(tvId: number, seasonNumber: number): Promise<SeasonDetailsData> {
  const raw = await apiGet<RawSeasonDetails>(`/api/tmdb/tv/${tvId}/season/${seasonNumber}`);
  const episodes: EpisodeItem[] = (raw.episodes || []).map((ep) => ({
    id: ep.id,
    episodeNumber: ep.episode_number,
    seasonNumber: ep.season_number ?? seasonNumber,
    name: ep.name || `Episode ${ep.episode_number}`,
    overview: ep.overview || '',
    stillPath: ep.still_path ?? null,
    airDate: ep.air_date || '',
    runtime: typeof ep.runtime === 'number' && ep.runtime > 0 ? ep.runtime : null,
    voteAverage: typeof ep.vote_average === 'number' ? ep.vote_average : 0,
  }));

  return {
    id: raw.id,
    seasonNumber: raw.season_number ?? seasonNumber,
    name: raw.name || `Season ${seasonNumber}`,
    overview: raw.overview || '',
    posterPath: raw.poster_path ?? null,
    airDate: raw.air_date || '',
    episodes,
  };
}

export async function searchMulti(
  query: string,
  page = 1,
  signal?: AbortSignal
): Promise<PaginatedMediaResult> {
  const trimmed = query.trim();
  if (!trimmed) {
    return { page: 1, totalPages: 0, totalResults: 0, results: [] };
  }
  const params = new URLSearchParams({
    query: trimmed,
    page: String(page),
  });
  const raw = await apiGet<RawTmdbPaginatedResponse>(`/api/tmdb/search/multi?${params.toString()}`, signal);
  return normalizePaginated(raw);
}
