import {
  discoverMedia,
  fetchMoviesCategory,
  fetchNewReleases,
  fetchPakistaniDramas,
  fetchPunjabiMedia,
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
  fixedLanguage?: 'en' | 'hi' | 'ur' | 'pa';
  fixedOriginCountry?: 'PK';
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
  'pakistani-trending': {
    id: 'pakistani-trending',
    title: 'Trending Pakistani Dramas',
    subtitle:
      'Currently active and trending Urdu-language drama series originating from Pakistan.',
    mediaType: 'tv',
    fixedLanguage: 'ur',
    fixedOriginCountry: 'PK',
    defaultSort: 'trending',
  },
  'pakistani-new': {
    id: 'pakistani-new',
    title: 'New Pakistani Dramas',
    subtitle:
      'Recently premiered Urdu-language drama series from Pakistan, newest first.',
    mediaType: 'tv',
    fixedLanguage: 'ur',
    fixedOriginCountry: 'PK',
    defaultSort: 'latest',
  },
  'pakistani-popular': {
    id: 'pakistani-popular',
    title: 'Popular Pakistani Dramas',
    subtitle:
      'Popular Urdu-language drama series from Pakistan, including timeless favorites.',
    mediaType: 'tv',
    fixedLanguage: 'ur',
    fixedOriginCountry: 'PK',
    defaultSort: 'popular',
  },
  'punjabi-trending-movies': {
    id: 'punjabi-trending-movies',
    title: 'Trending Punjabi Movies',
    subtitle:
      'Currently trending films whose original spoken language metadata on TMDB is Punjabi across India and Pakistan.',
    mediaType: 'movie',
    fixedLanguage: 'pa',
    defaultSort: 'trending',
  },
  'punjabi-popular-movies': {
    id: 'punjabi-popular-movies',
    title: 'Popular Punjabi Movies',
    subtitle:
      'Popular films whose original spoken language metadata on TMDB is Punjabi across India and Pakistan.',
    mediaType: 'movie',
    fixedLanguage: 'pa',
    defaultSort: 'popular',
  },
  'punjabi-new-movies': {
    id: 'punjabi-new-movies',
    title: 'New Punjabi Movies',
    subtitle:
      'Recently released original Punjabi-language films across India and Pakistan, newest first.',
    mediaType: 'movie',
    fixedLanguage: 'pa',
    defaultSort: 'latest',
  },
  'punjabi-trending-tv': {
    id: 'punjabi-trending-tv',
    title: 'Trending Punjabi Series',
    subtitle:
      'Trending series whose original spoken language metadata on TMDB is Punjabi across India and Pakistan.',
    mediaType: 'tv',
    fixedLanguage: 'pa',
    defaultSort: 'trending',
  },
  'punjabi-popular-tv': {
    id: 'punjabi-popular-tv',
    title: 'Popular Punjabi Series',
    subtitle:
      'Popular series whose original spoken language metadata on TMDB is Punjabi across India and Pakistan.',
    mediaType: 'tv',
    fixedLanguage: 'pa',
    defaultSort: 'popular',
  },
  'punjabi-new-tv': {
    id: 'punjabi-new-tv',
    title: 'New Punjabi Series',
    subtitle:
      'Recently premiered original Punjabi-language series across India and Pakistan, newest first.',
    mediaType: 'tv',
    fixedLanguage: 'pa',
    defaultSort: 'latest',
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

  if (meta.fixedOriginCountry === 'PK') {
    if (sort === 'trending') {
      return fetchPakistaniDramas('trending', { page, genreId });
    }
    if (sort === 'latest') {
      return fetchPakistaniDramas('new', { page, genreId });
    }
    if (sort === 'top_rated') {
      return fetchPakistaniDramas('popular', {
        page,
        genreId,
        sortBy: 'vote_average.desc',
        minVotes: 5,
      });
    }
    return fetchPakistaniDramas('popular', { page, genreId });
  }

  if (meta.fixedLanguage === 'pa') {
    if (sort === 'trending') {
      return fetchPunjabiMedia(meta.mediaType, 'trending', { page, genreId });
    }
    if (sort === 'latest') {
      return fetchPunjabiMedia(meta.mediaType, 'new', { page, genreId });
    }
    if (sort === 'top_rated') {
      return fetchPunjabiMedia(meta.mediaType, 'popular', {
        page,
        genreId,
        sortBy: 'vote_average.desc',
        minVotes: meta.mediaType === 'movie' ? 5 : 1,
      });
    }
    return fetchPunjabiMedia(meta.mediaType, 'popular', { page, genreId });
  }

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
