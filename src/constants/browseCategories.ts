import {
  discoverMedia,
  fetchMoviesCategory,
  fetchNewReleases,
  fetchTrending,
  fetchTvCategory,
  getTodayIsoDate,
  type PaginatedMediaResult,
} from '../services/tmdb';
import type { BrowseCategoryId, MediaType } from '../types/media';

export type BrowseSortOption = 'trending' | 'popular' | 'latest' | 'top_rated';

export interface BrowseCategoryMeta {
  id: BrowseCategoryId;
  title: string;
  subtitle: string;
  mediaType: MediaType;
  fixedLanguage?: 'en' | 'hi';
  defaultSort: BrowseSortOption;
}

export const BROWSE_CATEGORIES: Record<BrowseCategoryId, BrowseCategoryMeta> = {
  'trending-movies': {
    id: 'trending-movies',
    title: 'Trending Movies',
    subtitle: 'Currently trending films across TMDB.',
    mediaType: 'movie',
    defaultSort: 'trending',
  },
  'new-movies': {
    id: 'new-movies',
    title: 'New Movies',
    subtitle: 'Recently released films sorted newest first by release date.',
    mediaType: 'movie',
    defaultSort: 'latest',
  },
  'popular-movies': {
    id: 'popular-movies',
    title: 'Popular Movies',
    subtitle: 'Ranked by current popularity across TMDB.',
    mediaType: 'movie',
    defaultSort: 'popular',
  },
  'trending-tv': {
    id: 'trending-tv',
    title: 'Trending TV Series',
    subtitle: 'Currently trending television series across TMDB.',
    mediaType: 'tv',
    defaultSort: 'trending',
  },
  'new-tv': {
    id: 'new-tv',
    title: 'New TV Series',
    subtitle: 'Recently premiered series sorted newest first by first air date.',
    mediaType: 'tv',
    defaultSort: 'latest',
  },
  'popular-tv': {
    id: 'popular-tv',
    title: 'Popular TV Series',
    subtitle: 'Ranked by current popularity across TMDB.',
    mediaType: 'tv',
    defaultSort: 'popular',
  },
  'english-movies': {
    id: 'english-movies',
    title: 'English Movies',
    subtitle: 'Movies whose original spoken language metadata on TMDB is English.',
    mediaType: 'movie',
    fixedLanguage: 'en',
    defaultSort: 'popular',
  },
  'hindi-movies': {
    id: 'hindi-movies',
    title: 'Hindi-Language Movies',
    subtitle:
      'Movies whose original language metadata on TMDB is Hindi. Provider audio depends on the active player.',
    mediaType: 'movie',
    fixedLanguage: 'hi',
    defaultSort: 'popular',
  },
  'english-tv': {
    id: 'english-tv',
    title: 'English TV Series',
    subtitle: 'Series whose original spoken language metadata on TMDB is English.',
    mediaType: 'tv',
    fixedLanguage: 'en',
    defaultSort: 'popular',
  },
  'hindi-tv': {
    id: 'hindi-tv',
    title: 'Hindi-Language TV Series',
    subtitle:
      'Series whose original language metadata on TMDB is Hindi. Provider audio depends on the active player.',
    mediaType: 'tv',
    fixedLanguage: 'hi',
    defaultSort: 'popular',
  },
};

export async function fetchBrowseCategoryPage(
  categoryId: BrowseCategoryId,
  options: {
    page?: number;
    sortBy?: BrowseSortOption;
    genreId?: number | null;
    language?: 'all' | 'en' | 'hi';
  } = {}
): Promise<PaginatedMediaResult> {
  const meta = BROWSE_CATEGORIES[categoryId];
  const page = options.page ?? 1;
  const sort = options.sortBy ?? meta.defaultSort;
  const genreId = options.genreId ?? null;
  const effectiveLang = meta.fixedLanguage ?? (options.language && options.language !== 'all' ? options.language : null);

  if (sort === 'trending' && !genreId && !effectiveLang) {
    return fetchTrending(meta.mediaType, 'day', page);
  }

  if (sort === 'latest') {
    return fetchNewReleases(meta.mediaType, {
      page,
      genreId,
      originalLanguage: effectiveLang,
    });
  }

  if (sort === 'popular' && !genreId && !effectiveLang) {
    return meta.mediaType === 'movie'
      ? fetchMoviesCategory('popular', page)
      : fetchTvCategory('popular', page);
  }

  if (sort === 'top_rated' && !genreId && !effectiveLang) {
    return meta.mediaType === 'movie'
      ? fetchMoviesCategory('top_rated', page)
      : fetchTvCategory('top_rated', page);
  }

  const tmdbSort =
    sort === 'top_rated'
      ? 'vote_average.desc'
      : 'popularity.desc';

  return discoverMedia(meta.mediaType, {
    page,
    genreId,
    originalLanguage: effectiveLang,
    sortBy: tmdbSort,
    dateLte: effectiveLang ? getTodayIsoDate() : undefined,
    minVotes: sort === 'top_rated' ? (effectiveLang === 'hi' ? 35 : 150) : undefined,
  });
}
