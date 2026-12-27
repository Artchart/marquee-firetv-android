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
import { accessHeaders, isAccessErrorCode, reportAccessLocked } from './access';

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
const clientResponseCache = new Map<string, { data: unknown; expiresAt: number }>();
const MAX_CLIENT_CACHE_ENTRIES = 250;
const DEFAULT_CLIENT_CACHE_TTL_MS = 5 * 60 * 1000;

function getClientCached<T>(key: string): T | null {
  const entry = clientResponseCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    clientResponseCache.delete(key);
    return null;
  }
  return entry.data as T;
}

function setClientCached(key: string, data: unknown, ttlMs: number): void {
  if (ttlMs <= 0) return;
  if (clientResponseCache.size >= MAX_CLIENT_CACHE_ENTRIES) {
    const firstKey = clientResponseCache.keys().next().value;
    if (firstKey) clientResponseCache.delete(firstKey);
  }
  clientResponseCache.set(key, { data, expiresAt: Date.now() + ttlMs });
}

export async function apiGet<T>(
  url: string,
  signal?: AbortSignal,
  cacheTtlMs = DEFAULT_CLIENT_CACHE_TTL_MS
): Promise<T> {
  if (cacheTtlMs > 0) {
    const cached = getClientCached<T>(url);
    if (cached !== null) {
      return cached;
    }
  }

  if (!signal) {
    const existing = inflightRequests.get(url);
    if (existing) {
      return existing as Promise<T>;
    }
  }

  const run = async (): Promise<T> => {
    const response = await fetch(url, { signal, headers: accessHeaders() });
    const payload = await response.json().catch(() => ({}));

    if (!response.ok) {
      const code = typeof payload?.code === 'string' ? payload.code : 'REQUEST_FAILED';
      if (response.status === 401 && isAccessErrorCode(code)) {
        reportAccessLocked(code);
      }
      const message =
        typeof payload?.error === 'string'
          ? payload.error
          : `Request failed with status ${response.status}.`;
      throw new ApiError(response.status, code, message);
    }

    setClientCached(url, payload, cacheTtlMs);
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
  original_language?: string;
  origin_country?: string[];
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
    originalLanguage: item.original_language?.trim().toLowerCase() || undefined,
    originCountry: Array.isArray(item.origin_country)
      ? item.origin_country.map((code) => String(code).trim().toUpperCase()).filter(Boolean)
      : undefined,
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

export function getTodayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function getDaysAgoIsoDate(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
}

export interface DiscoverMediaOptions {
  page?: number;
  genreId?: number | null;
  /** Genre ids that must all match, e.g. [16, 10751] = Animation and Family. */
  requiredGenreIds?: number[];
  sortBy?: string;
  originalLanguage?: string | null;
  originCountry?: string | null;
  dateLte?: string;
  dateGte?: string;
  airDateLte?: string;
  airDateGte?: string;
  minVotes?: number;
}

export function mediaIdentityKey(item: Pick<MediaSummary, 'mediaType' | 'id'>): string {
  return `${item.mediaType}:${item.id}`;
}

export function deduplicateMedia(items: MediaSummary[]): MediaSummary[] {
  const seen = new Set<string>();
  const unique: MediaSummary[] = [];
  for (const item of items) {
    const key = mediaIdentityKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
  }
  return unique;
}

export function interleaveMedia(
  primary: MediaSummary[],
  secondary: MediaSummary[],
  limit?: number
): MediaSummary[] {
  const seen = new Set<string>();
  const mixed: MediaSummary[] = [];
  const maxLen = Math.max(primary.length, secondary.length);

  for (let i = 0; i < maxLen; i += 1) {
    const first = primary[i];
    if (first) {
      const key = mediaIdentityKey(first);
      if (!seen.has(key)) {
        seen.add(key);
        mixed.push(first);
        if (limit !== undefined && mixed.length >= limit) return mixed;
      }
    }

    const second = secondary[i];
    if (second) {
      const key = mediaIdentityKey(second);
      if (!seen.has(key)) {
        seen.add(key);
        mixed.push(second);
        if (limit !== undefined && mixed.length >= limit) return mixed;
      }
    }
  }

  return mixed;
}

export function takeUniqueForShelf(
  candidates: MediaSummary[],
  seenKeys: Set<string>,
  limit = 20,
  commit = true
): MediaSummary[] {
  const picked: MediaSummary[] = [];
  const localSeen = new Set<string>();

  for (const item of candidates) {
    const key = mediaIdentityKey(item);
    if (seenKeys.has(key) || localSeen.has(key)) continue;
    localSeen.add(key);
    if (commit) {
      seenKeys.add(key);
    }
    picked.push(item);
    if (picked.length >= limit) break;
  }

  return picked;
}

export function isStrictPakistaniDrama(item: MediaSummary): boolean {
  if (item.mediaType !== 'tv') return false;
  if (item.originCountry && item.originCountry.length > 0) {
    if (!item.originCountry.includes('PK')) return false;
    if (item.originCountry.includes('IN')) return false;
  }
  if (item.originalLanguage && item.originalLanguage !== 'ur') {
    return false;
  }
  return true;
}

export function isStrictPunjabiMedia(item: MediaSummary, mediaType?: MediaType): boolean {
  if (mediaType && item.mediaType !== mediaType) return false;
  return item.originalLanguage === 'pa';
}

export async function discoverMedia(
  mediaType: MediaType,
  options: DiscoverMediaOptions = {}
): Promise<PaginatedMediaResult> {
  const params = new URLSearchParams();
  params.set('page', String(options.page ?? 1));
  const genreIds = [...(options.requiredGenreIds ?? [])];
  if (options.genreId && !genreIds.includes(options.genreId)) {
    genreIds.push(options.genreId);
  }
  if (genreIds.length > 0) {
    params.set('with_genres', genreIds.join(','));
  }
  if (options.sortBy) {
    params.set('sort_by', options.sortBy);
  }
  if (options.originalLanguage && options.originalLanguage !== 'all') {
    params.set('with_original_language', options.originalLanguage);
  }
  if (options.originCountry) {
    params.set('with_origin_country', options.originCountry);
  }
  if (options.dateLte) {
    params.set('date_lte', options.dateLte);
  }
  if (options.dateGte) {
    params.set('date_gte', options.dateGte);
  }
  if (mediaType === 'tv') {
    if (options.airDateLte) {
      params.set('air_date_lte', options.airDateLte);
    }
    if (options.airDateGte) {
      params.set('air_date_gte', options.airDateGte);
    }
  }
  if (typeof options.minVotes === 'number' && options.minVotes >= 0) {
    params.set('min_votes', String(options.minVotes));
  }
  const raw = await apiGet<RawTmdbPaginatedResponse>(`/api/tmdb/discover/${mediaType}?${params.toString()}`);
  const normalized = normalizePaginated(raw, mediaType);
  let filteredResults = normalized.results;
  if (options.originCountry === 'PK') {
    filteredResults = filteredResults.filter(isStrictPakistaniDrama);
  } else if (options.originalLanguage === 'pa') {
    filteredResults = filteredResults.filter((item) => isStrictPunjabiMedia(item, mediaType));
  }
  const results = deduplicateMedia(filteredResults);

  return {
    ...normalized,
    results,
  };
}

export type PunjabiMediaCategory = 'trending' | 'popular' | 'new';

export async function fetchPunjabiMedia(
  mediaType: MediaType,
  category: PunjabiMediaCategory,
  options: { page?: number; genreId?: number | null; sortBy?: string; minVotes?: number } = {}
): Promise<PaginatedMediaResult> {
  const page = options.page ?? 1;
  const today = getTodayIsoDate();

  if (category === 'trending' && !options.sortBy) {
    const [discoverRes, globalTrendingRes] = await Promise.all([
      discoverMedia(mediaType, {
        page,
        genreId: options.genreId,
        originalLanguage: 'pa',
        sortBy: 'popularity.desc',
        dateLte: today,
        ...(mediaType === 'movie'
          ? { dateGte: getDaysAgoIsoDate(365) }
          : { airDateGte: getDaysAgoIsoDate(730), airDateLte: today }),
        minVotes: options.minVotes,
      }),
      page === 1 ? fetchTrending(mediaType, 'week', 1).catch(() => null) : Promise.resolve(null),
    ]);

    const trendingPaHits = (globalTrendingRes?.results ?? []).filter(
      (item) =>
        isStrictPunjabiMedia(item, mediaType) &&
        (!options.genreId || !item.genreIds || item.genreIds.includes(options.genreId))
    );

    return {
      ...discoverRes,
      results: deduplicateMedia([...trendingPaHits, ...discoverRes.results]),
    };
  }

  if (category === 'new' && !options.sortBy) {
    return discoverMedia(mediaType, {
      page,
      genreId: options.genreId,
      originalLanguage: 'pa',
      sortBy: mediaType === 'movie' ? 'primary_release_date.desc' : 'first_air_date.desc',
      dateLte: today,
      minVotes: options.minVotes,
    });
  }

  return discoverMedia(mediaType, {
    page,
    genreId: options.genreId,
    originalLanguage: 'pa',
    sortBy: options.sortBy ?? 'popularity.desc',
    dateLte: today,
    minVotes: options.minVotes,
  });
}

export type HindiMediaCategory = 'trending' | 'new' | 'popular';

/**
 * Hindi-language films or series. Trending: Hindi titles in this week's global trending, then
 * the most popular recent ones (films of the last year, series on air in the last two years).
 */
export async function fetchHindiMedia(
  mediaType: MediaType,
  category: HindiMediaCategory,
  options: { page?: number; genreId?: number | null } = {}
): Promise<PaginatedMediaResult> {
  const page = options.page ?? 1;
  const today = getTodayIsoDate();

  if (category === 'trending') {
    const [discoverRes, globalTrendingRes] = await Promise.all([
      discoverMedia(mediaType, {
        page,
        genreId: options.genreId,
        originalLanguage: 'hi',
        sortBy: 'popularity.desc',
        dateLte: today,
        ...(mediaType === 'movie'
          ? { dateGte: getDaysAgoIsoDate(365) }
          : { airDateGte: getDaysAgoIsoDate(730), airDateLte: today }),
      }),
      page === 1 ? fetchTrending(mediaType, 'week', 1).catch(() => null) : Promise.resolve(null),
    ]);
    const trendingHindi = (globalTrendingRes?.results ?? []).filter(
      (item) =>
        item.mediaType === mediaType &&
        item.originalLanguage === 'hi' &&
        (!options.genreId || !item.genreIds || item.genreIds.includes(options.genreId))
    );
    return { ...discoverRes, results: deduplicateMedia([...trendingHindi, ...discoverRes.results]) };
  }

  if (category === 'new') {
    return fetchNewReleases(mediaType, { page, genreId: options.genreId, originalLanguage: 'hi' });
  }

  return discoverMedia(mediaType, {
    page,
    genreId: options.genreId,
    originalLanguage: 'hi',
    sortBy: 'popularity.desc',
    dateLte: today,
  });
}

export type PakistaniDramaCategory = 'trending' | 'new' | 'popular';

export async function fetchPakistaniDramas(
  category: PakistaniDramaCategory,
  options: { page?: number; genreId?: number | null; sortBy?: string; minVotes?: number } = {}
): Promise<PaginatedMediaResult> {
  const page = options.page ?? 1;
  const today = getTodayIsoDate();
  const effectiveGenreId = options.genreId ?? 18;

  if (category === 'trending' && !options.sortBy) {
    const [discoverRes, globalTrendingRes] = await Promise.all([
      discoverMedia('tv', {
        page,
        genreId: effectiveGenreId,
        originCountry: 'PK',
        originalLanguage: 'ur',
        sortBy: 'popularity.desc',
        dateLte: today,
        airDateGte: getDaysAgoIsoDate(150),
        airDateLte: today,
        minVotes: options.minVotes,
      }),
      page === 1 ? fetchTrending('tv', 'week', 1).catch(() => null) : Promise.resolve(null),
    ]);

    const trendingPkHits = (globalTrendingRes?.results ?? []).filter(
      (item) =>
        isStrictPakistaniDrama(item) &&
        (!effectiveGenreId || !item.genreIds || item.genreIds.includes(effectiveGenreId))
    );

    const merged = deduplicateMedia([...trendingPkHits, ...discoverRes.results]);
    return {
      ...discoverRes,
      results: merged,
    };
  }

  if (category === 'new' && !options.sortBy) {
    return discoverMedia('tv', {
      page,
      genreId: effectiveGenreId,
      originCountry: 'PK',
      originalLanguage: 'ur',
      sortBy: 'first_air_date.desc',
      dateLte: today,
      minVotes: options.minVotes,
    });
  }

  return discoverMedia('tv', {
    page,
    genreId: effectiveGenreId,
    originCountry: 'PK',
    originalLanguage: 'ur',
    sortBy: options.sortBy ?? 'popularity.desc',
    dateLte: today,
    minVotes: options.minVotes,
  });
}

export async function fetchNewReleases(
  mediaType: MediaType,
  options: { page?: number; genreId?: number | null; originalLanguage?: string | null } = {}
): Promise<PaginatedMediaResult> {
  const minVotes =
    options.originalLanguage === 'hi' ? 3 : mediaType === 'movie' ? 15 : 10;
  return discoverMedia(mediaType, {
    page: options.page ?? 1,
    genreId: options.genreId,
    originalLanguage: options.originalLanguage,
    sortBy: mediaType === 'movie' ? 'primary_release_date.desc' : 'first_air_date.desc',
    dateLte: getTodayIsoDate(),
    minVotes,
  });
}

/** Animated and family movies: both genres must match, which keeps the row kid-friendly. */
export const KIDS_MOVIE_GENRE_IDS = [16, 10751];

export async function fetchKidsMovies(
  sort: 'popular' | 'latest' | 'top_rated',
  options: { page?: number; genreId?: number | null } = {}
): Promise<PaginatedMediaResult> {
  const today = getTodayIsoDate();
  if (sort === 'latest') {
    return discoverMedia('movie', {
      page: options.page ?? 1,
      genreId: options.genreId,
      requiredGenreIds: KIDS_MOVIE_GENRE_IDS,
      sortBy: 'primary_release_date.desc',
      dateLte: today,
      minVotes: 15,
    });
  }
  return discoverMedia('movie', {
    page: options.page ?? 1,
    genreId: options.genreId,
    requiredGenreIds: KIDS_MOVIE_GENRE_IDS,
    sortBy: sort === 'top_rated' ? 'vote_average.desc' : 'popularity.desc',
    dateLte: today,
    minVotes: sort === 'top_rated' ? 300 : 20,
  });
}

export async function fetchGenres(mediaType: MediaType): Promise<Genre[]> {
  const raw = await apiGet<{ genres?: Genre[] }>(
    `/api/tmdb/genres/${mediaType}`,
    undefined,
    60 * 60 * 1000
  );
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

interface RawVideoList {
  videos?: { results?: { key?: string; site?: string; type?: string; official?: boolean; iso_639_1?: string }[] };
}

/** The YouTube id of a title's trailer (a teaser if there's no trailer), or null */
export async function fetchTrailerKey(id: number, type: MediaType): Promise<string | null> {
  // The same request as the title's page, so it's often answered from memory
  const raw = await apiGet<RawVideoList>(type === 'tv' ? `/api/tmdb/tv/${id}` : `/api/tmdb/movie/${id}`);
  const videos = (raw.videos?.results || []).filter(
    (v) => v.site === 'YouTube' && typeof v.key === 'string' && /^[\w-]{11}$/.test(v.key)
  );
  const score = (v: (typeof videos)[number]) =>
    (v.type === 'Trailer' ? 4 : v.type === 'Teaser' ? 2 : 0) + (v.official ? 1 : 0);
  const best = videos.filter((v) => score(v) >= 2).sort((a, b) => score(b) - score(a))[0];
  return best?.key ?? null;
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
