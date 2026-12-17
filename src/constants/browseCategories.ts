import {
  discoverMedia,
  fetchKidsMovies,
  fetchMoviesCategory,
  fetchHindiMedia,
  fetchNewReleases,
  fetchPakistaniDramas,
  fetchPunjabiMedia,
  fetchTrending,
  fetchTvCategory,
  searchMulti,
  deduplicateMedia,
  isStrictPakistaniDrama,
  KIDS_MOVIE_GENRE_IDS,
  getTodayIsoDate,
  interleaveMedia,
  type PaginatedMediaResult,
} from '../services/tmdb';
import type { BrowseCategoryId, MediaSummary, MediaType } from '../types/media';

export type BrowseSortOption = 'trending' | 'popular' | 'latest' | 'top_rated';

export interface BrowseCategoryMeta {
  id: BrowseCategoryId;
  title: string;
  subtitle: string;
  mediaType: MediaType | 'all';
  fixedLanguage?: 'en' | 'hi' | 'ur' | 'pa';
  fixedOriginCountry?: 'PK';
  kidsOnly?: boolean;
  defaultSort: BrowseSortOption;
}

export const BROWSE_CATEGORIES: Record<BrowseCategoryId, BrowseCategoryMeta> = {
  'kids-movies': {
    id: 'kids-movies',
    title: 'Kids & Family',
    subtitle: 'Animated and family movies for kids, popular right now.',
    mediaType: 'movie',
    kidsOnly: true,
    defaultSort: 'popular',
  },
  'trending-all': {
    id: 'trending-all',
    title: 'Trending Now',
    subtitle: 'Currently trending movies and TV series combined across TMDB.',
    mediaType: 'all',
    defaultSort: 'trending',
  },
  'new-all': {
    id: 'new-all',
    title: 'New & Notable Releases',
    subtitle: 'Recently released films and newly premiered series, newest first.',
    mediaType: 'all',
    defaultSort: 'latest',
  },
  'top-rated-all': {
    id: 'top-rated-all',
    title: 'Top Rated & Acclaimed',
    subtitle: 'Highest-rated films and television series across TMDB.',
    mediaType: 'all',
    defaultSort: 'top_rated',
  },
  'english-all': {
    id: 'english-all',
    title: 'English Movies & Series',
    subtitle: 'Original English-language films and series blended in one catalog.',
    mediaType: 'all',
    fixedLanguage: 'en',
    defaultSort: 'popular',
  },
  'hindi-all': {
    id: 'hindi-all',
    title: 'Hindi Cinema & Series',
    subtitle:
      'Original Hindi-language movies and series. Provider audio depends on the active player.',
    mediaType: 'all',
    fixedLanguage: 'hi',
    defaultSort: 'popular',
  },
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
  'hindi-trending-movies': {
    id: 'hindi-trending-movies',
    title: 'Trending Hindi Movies',
    subtitle:
      'Hindi-language films trending right now. Provider audio depends on the active player.',
    mediaType: 'movie',
    fixedLanguage: 'hi',
    defaultSort: 'trending',
  },
  'hindi-new-movies': {
    id: 'hindi-new-movies',
    title: 'New Hindi Movies',
    subtitle: 'Recently released Hindi-language films, newest first.',
    mediaType: 'movie',
    fixedLanguage: 'hi',
    defaultSort: 'latest',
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
  'hindi-trending-tv': {
    id: 'hindi-trending-tv',
    title: 'Trending Hindi Series',
    subtitle:
      'Hindi-language series trending right now. Provider audio depends on the active player.',
    mediaType: 'tv',
    fixedLanguage: 'hi',
    defaultSort: 'trending',
  },
  'hindi-new-tv': {
    id: 'hindi-new-tv',
    title: 'New Hindi Series',
    subtitle: 'Recently premiered Hindi-language series, newest first.',
    mediaType: 'tv',
    fixedLanguage: 'hi',
    defaultSort: 'latest',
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
  'punjabi-trending': {
    id: 'punjabi-trending',
    title: 'Trending Punjabi Cinema & Series',
    subtitle:
      'Trending original Punjabi-language films and series across India and Pakistan.',
    mediaType: 'all',
    fixedLanguage: 'pa',
    defaultSort: 'trending',
  },
  'punjabi-popular': {
    id: 'punjabi-popular',
    title: 'Popular Punjabi Cinema & Series',
    subtitle:
      'Popular original Punjabi-language films and series across India and Pakistan.',
    mediaType: 'all',
    fixedLanguage: 'pa',
    defaultSort: 'popular',
  },
  'punjabi-new': {
    id: 'punjabi-new',
    title: 'New Punjabi Cinema & Series',
    subtitle:
      'Recently released original Punjabi-language films and series across India and Pakistan.',
    mediaType: 'all',
    fixedLanguage: 'pa',
    defaultSort: 'latest',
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

async function fetchSingleMediaPage(
  meta: BrowseCategoryMeta,
  mediaType: MediaType,
  options: {
    page: number;
    sort: BrowseSortOption;
    genreId: number | null;
    language?: 'all' | 'en' | 'hi';
  }
): Promise<PaginatedMediaResult> {
  const { page, sort, genreId } = options;

  if (meta.kidsOnly) {
    return fetchKidsMovies(sort === 'latest' ? 'latest' : sort === 'top_rated' ? 'top_rated' : 'popular', {
      page,
      genreId,
    });
  }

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
      return fetchPunjabiMedia(mediaType, 'trending', { page, genreId });
    }
    if (sort === 'latest') {
      return fetchPunjabiMedia(mediaType, 'new', { page, genreId });
    }
    if (sort === 'top_rated') {
      return fetchPunjabiMedia(mediaType, 'popular', {
        page,
        genreId,
        sortBy: 'vote_average.desc',
        minVotes: mediaType === 'movie' ? 5 : 1,
      });
    }
    return fetchPunjabiMedia(mediaType, 'popular', { page, genreId });
  }

  const effectiveLang =
    meta.fixedLanguage ?? (options.language && options.language !== 'all' ? options.language : null);

  if (effectiveLang === 'hi' && sort === 'trending') {
    return fetchHindiMedia(mediaType, 'trending', { page, genreId });
  }

  if (sort === 'trending' && !genreId && !effectiveLang) {
    return fetchTrending(mediaType, 'day', page);
  }

  if (sort === 'latest') {
    return fetchNewReleases(mediaType, {
      page,
      genreId,
      originalLanguage: effectiveLang,
    });
  }

  if (sort === 'popular' && !genreId && !effectiveLang) {
    return mediaType === 'movie'
      ? fetchMoviesCategory('popular', page)
      : fetchTvCategory('popular', page);
  }

  if (sort === 'top_rated' && !genreId && !effectiveLang) {
    return mediaType === 'movie'
      ? fetchMoviesCategory('top_rated', page)
      : fetchTvCategory('top_rated', page);
  }

  const tmdbSort = sort === 'top_rated' ? 'vote_average.desc' : 'popularity.desc';

  return discoverMedia(mediaType, {
    page,
    genreId,
    originalLanguage: effectiveLang,
    sortBy: tmdbSort,
    dateLte: effectiveLang ? getTodayIsoDate() : undefined,
    minVotes: sort === 'top_rated' ? (effectiveLang === 'hi' ? 35 : 150) : undefined,
  });
}

export async function fetchBrowseCategoryPage(
  categoryId: BrowseCategoryId,
  options: {
    page?: number;
    sortBy?: BrowseSortOption;
    genreId?: number | null;
    language?: 'all' | 'en' | 'hi';
    mediaType?: MediaType | 'all';
  } = {}
): Promise<PaginatedMediaResult> {
  const meta = BROWSE_CATEGORIES[categoryId];
  const page = options.page ?? 1;
  const sort = options.sortBy ?? meta.defaultSort;
  const genreId = options.genreId ?? null;
  const targetMedia =
    meta.mediaType === 'all' ? (options.mediaType ?? 'all') : meta.mediaType;

  if (targetMedia === 'all') {
    const [movieRes, tvRes] = await Promise.all([
      fetchSingleMediaPage(meta, 'movie', {
        page,
        sort,
        genreId: null,
        language: options.language,
      }),
      fetchSingleMediaPage(meta, 'tv', {
        page,
        sort,
        genreId: null,
        language: options.language,
      }),
    ]);

    return {
      page,
      totalPages: Math.max(movieRes.totalPages, tvRes.totalPages),
      totalResults: movieRes.totalResults + tvRes.totalResults,
      results: interleaveMedia(movieRes.results, tvRes.results),
    };
  }

  return fetchSingleMediaPage(meta, targetMedia, {
    page,
    sort,
    genreId,
    language: options.language,
  });
}

/**
 * Search the whole TMDB catalog, keeping only titles that belong on this View All page: its
 * kind (movies / series), its language (Hindi, Punjabi...), Pakistani dramas, kids titles, and the
 * genre picked on the page. Reads the first few pages of results, most relevant first.
 */
export async function searchBrowseCategory(
  categoryId: BrowseCategoryId,
  query: string,
  options: {
    mediaType?: MediaType | 'all';
    language?: 'all' | 'en' | 'hi';
    genreId?: number | null;
  } = {},
  signal?: AbortSignal
): Promise<MediaSummary[]> {
  const meta = BROWSE_CATEGORIES[categoryId];
  const targetMedia = meta.mediaType === 'all' ? (options.mediaType ?? 'all') : meta.mediaType;
  const language =
    meta.fixedLanguage ?? (options.language && options.language !== 'all' ? options.language : null);
  const genreId = options.genreId ?? null;

  const pages = await Promise.all(
    [1, 2, 3].map((page) => searchMulti(query, page, signal).catch(() => null))
  );
  if (signal?.aborted) return [];
  if (!pages[0]) throw new Error('Unable to search titles.');

  const all = deduplicateMedia(pages.flatMap((res) => res?.results ?? []));
  return all.filter((item) => {
    if (targetMedia !== 'all' && item.mediaType !== targetMedia) return false;
    if (meta.fixedOriginCountry === 'PK') return isStrictPakistaniDrama(item);
    if (language && item.originalLanguage !== language) return false;
    if (meta.kidsOnly) {
      if (item.mediaType !== 'movie') return false;
      if (!KIDS_MOVIE_GENRE_IDS.every((id) => item.genreIds?.includes(id))) return false;
    }
    if (genreId !== null && !item.genreIds?.includes(genreId)) return false;
    return true;
  });
}
