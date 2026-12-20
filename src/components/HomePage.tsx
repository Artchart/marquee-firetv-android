import { Loader2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLoadMoreFocus } from '../hooks/useLoadMoreFocus';
import { useEndPageRestore, usePageSnapshot } from '../hooks/usePageSnapshot';
import {
  ApiError,
  discoverMedia,
  fetchGenres,
  fetchKidsMovies,
  fetchMoviesCategory,
  fetchPakistaniDramas,
  fetchPunjabiMedia,
  fetchTrending,
  fetchTvCategory,
  interleaveMedia,
  mediaIdentityKey,
  takeUniqueForShelf,
  type PakistaniDramaCategory,
  type PunjabiMediaCategory,
  type HindiMediaCategory,
  fetchHindiMedia,
} from '../services/tmdb';
import type {
  AppRoute,
  Genre,
  MediaSummary,
  MediaType,
  WatchProgressItem,
} from '../types/media';
import { formatPlaybackTime, hasResumableMovieProgress } from '../utils/watchProgress';
import { ContentRow } from './ContentRow';
import {
  EmptyState,
  ErrorNotice,
  GridSkeleton,
  HeroSkeleton,
  RowSkeleton,
  TmdbSetupNotice,
} from './FeedbackStates';
import { HeroBanner } from './HeroBanner';
import { MovieCard } from './MovieCard';
import { YouTubeForYouRow } from './YouTubeRows';
import type { YouTubeVideo } from '../services/youtube';

interface HomePageProps {
  continueWatchingItems: WatchProgressItem[];
  onNavigate: (route: AppRoute) => void;
  onSelectMedia: (item: MediaSummary) => void;
  onPlayMedia: (item: MediaSummary) => void;
  onResumeProgressItem: (item: WatchProgressItem) => void;
  onOpenYouTubeVideo: (video: YouTubeVideo) => void;
  isInWatchlist: (id: number, type: MediaType) => boolean;
  onToggleWatchlist: (item: MediaSummary) => void;
}

type LanguageFilter = 'all' | 'en' | 'hi';

interface PersistedDiscoveryState {
  pakistaniDramaTab: PakistaniDramaCategory;
  punjabiTab: PunjabiMediaCategory;
  hindiMovieTab: HindiMediaCategory;
  hindiTvTab: HindiMediaCategory;
  genreMediaType: MediaType;
  movieGenreId: number | null;
  tvGenreId: number | null;
  genreLanguage: LanguageFilter;
}

const DISCOVERY_STATE_KEY = 'marquee_home_discovery_v1';

function hasAnyHindi(lists: Record<HindiMediaCategory, MediaSummary[]>): boolean {
  return lists.trending.length > 0 || lists.new.length > 0 || lists.popular.length > 0;
}

function readPersistedDiscoveryState(): PersistedDiscoveryState {
  const defaults: PersistedDiscoveryState = {
    pakistaniDramaTab: 'trending',
    punjabiTab: 'trending',
    hindiMovieTab: 'trending',
    hindiTvTab: 'trending',
    genreMediaType: 'movie',
    movieGenreId: null,
    tvGenreId: null,
    genreLanguage: 'all',
  };
  try {
    const raw = window.sessionStorage.getItem(DISCOVERY_STATE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<PersistedDiscoveryState>;
    return {
      pakistaniDramaTab:
        parsed.pakistaniDramaTab === 'new' || parsed.pakistaniDramaTab === 'popular'
          ? parsed.pakistaniDramaTab
          : 'trending',
      punjabiTab:
        parsed.punjabiTab === 'new' || parsed.punjabiTab === 'popular'
          ? parsed.punjabiTab
          : 'trending',
      hindiMovieTab:
        parsed.hindiMovieTab === 'new' || parsed.hindiMovieTab === 'popular'
          ? parsed.hindiMovieTab
          : 'trending',
      hindiTvTab:
        parsed.hindiTvTab === 'new' || parsed.hindiTvTab === 'popular' ? parsed.hindiTvTab : 'trending',
      genreMediaType: parsed.genreMediaType === 'tv' ? 'tv' : 'movie',
      movieGenreId:
        typeof parsed.movieGenreId === 'number' && Number.isSafeInteger(parsed.movieGenreId)
          ? parsed.movieGenreId
          : null,
      tvGenreId:
        typeof parsed.tvGenreId === 'number' && Number.isSafeInteger(parsed.tvGenreId)
          ? parsed.tvGenreId
          : null,
      genreLanguage:
        parsed.genreLanguage === 'en' || parsed.genreLanguage === 'hi'
          ? parsed.genreLanguage
          : 'all',
    };
  } catch {
    return defaults;
  }
}

function savePersistedDiscoveryState(state: PersistedDiscoveryState): void {
  try {
    window.sessionStorage.setItem(DISCOVERY_STATE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage errors
  }
}

/** What Back restores: the rows and the genre grid with every page loaded (Load More) */
interface HomeSnapshot {
  data: HomeData;
  genreKey: string;
  genreItems: MediaSummary[];
  genrePage: number;
  genreTotalPages: number;
}

interface HomeData {
  featured: MediaSummary[];
  trendingMixed: MediaSummary[];
  topRatedMixed: MediaSummary[];
  pakistaniTrending: MediaSummary[];
  pakistaniNew: MediaSummary[];
  pakistaniPopular: MediaSummary[];
  punjabiTrending: MediaSummary[];
  punjabiNew: MediaSummary[];
  punjabiPopular: MediaSummary[];
  movieGenres: Genre[];
  tvGenres: Genre[];
  kidsMovies: MediaSummary[];
  hindiMovies: Record<HindiMediaCategory, MediaSummary[]>;
  hindiTv: Record<HindiMediaCategory, MediaSummary[]>;
}

export function HomePage({
  continueWatchingItems,
  onNavigate,
  onSelectMedia,
  onPlayMedia,
  onResumeProgressItem,
  onOpenYouTubeVideo,
  isInWatchlist,
  onToggleWatchlist,
}: HomePageProps) {
  const snapshot = usePageSnapshot<HomeSnapshot>('home');
  const restored = snapshot.restored;
  const [data, setData] = useState<HomeData | null>(restored?.data ?? null);
  const [loading, setLoading] = useState(!restored);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  const [discoveryState, setDiscoveryState] = useState<PersistedDiscoveryState>(() =>
    readPersistedDiscoveryState()
  );

  const [genreItems, setGenreItems] = useState<MediaSummary[]>(restored?.genreItems ?? []);
  const [genrePage, setGenrePage] = useState(restored?.genrePage ?? 1);
  const [genreTotalPages, setGenreTotalPages] = useState(restored?.genreTotalPages ?? 1);
  // The genre / language the grid's titles are for (they lag behind while a new genre loads)
  const [genreItemsKey, setGenreItemsKey] = useState(restored?.genreKey ?? '');
  const [genreLoading, setGenreLoading] = useState(false);
  const [genreLoadingMore, setGenreLoadingMore] = useState(false);
  const [genreError, setGenreError] = useState<string | null>(null);
  const [genreLoadMoreError, setGenreLoadMoreError] = useState<string | null>(null);

  const genreLoadingMoreRef = useRef(false);
  const genreGridRef = useRef<HTMLDivElement>(null);
  const genreLoadMoreBtnRef = useRef<HTMLButtonElement>(null);

  const { captureLoadMoreFocus: captureGenreLoadMoreFocus } = useLoadMoreFocus({
    gridRef: genreGridRef,
    loadMoreRef: genreLoadMoreBtnRef,
    hasMore: genrePage < genreTotalPages,
    loadingMore: genreLoadingMore,
    itemCount: genreItems.length,
  });

  const updateDiscoveryState = (
    updater: (prev: PersistedDiscoveryState) => PersistedDiscoveryState
  ) => {
    setDiscoveryState((prev) => {
      const next = updater(prev);
      savePersistedDiscoveryState(next);
      return next;
    });
  };

  const loadHome = async () => {
    setLoading(true);
    setError(null);
    setErrorCode(null);
    try {
      const [
        trendingAllRes,
        trendingMoviesRes,
        topRatedMoviesRes,
        trendingTvRes,
        topRatedTvRes,
        pakistaniTrendingRes,
        pakistaniNewRes,
        pakistaniPopularRes,
        punjabiTrendingMoviesRes,
        punjabiPopularMoviesRes,
        punjabiNewMoviesRes,
        punjabiTrendingTvRes,
        punjabiPopularTvRes,
        punjabiNewTvRes,
        movieGenresList,
        tvGenresList,
        kidsMoviesRes,
        hindiTrendingMoviesRes,
        hindiNewMoviesRes,
        hindiPopularMoviesRes,
        hindiTrendingTvRes,
        hindiNewTvRes,
        hindiPopularTvRes,
      ] = await Promise.all([
        fetchTrending('all', 'week', 1),
        fetchTrending('movie', 'day', 1),
        fetchMoviesCategory('top_rated', 1),
        fetchTrending('tv', 'day', 1),
        fetchTvCategory('top_rated', 1),
        fetchPakistaniDramas('trending', { page: 1 }),
        fetchPakistaniDramas('new', { page: 1 }),
        fetchPakistaniDramas('popular', { page: 1 }),
        fetchPunjabiMedia('movie', 'trending', { page: 1 }),
        fetchPunjabiMedia('movie', 'popular', { page: 1 }),
        fetchPunjabiMedia('movie', 'new', { page: 1 }),
        fetchPunjabiMedia('tv', 'trending', { page: 1 }),
        fetchPunjabiMedia('tv', 'popular', { page: 1 }),
        fetchPunjabiMedia('tv', 'new', { page: 1 }),
        fetchGenres('movie').catch(() => [] as Genre[]),
        fetchGenres('tv').catch(() => [] as Genre[]),
        fetchKidsMovies('popular', { page: 1 }).catch(() => null),
        fetchHindiMedia('movie', 'trending', { page: 1 }).catch(() => null),
        fetchHindiMedia('movie', 'new', { page: 1 }).catch(() => null),
        fetchHindiMedia('movie', 'popular', { page: 1 }).catch(() => null),
        fetchHindiMedia('tv', 'trending', { page: 1 }).catch(() => null),
        fetchHindiMedia('tv', 'new', { page: 1 }).catch(() => null),
        fetchHindiMedia('tv', 'popular', { page: 1 }).catch(() => null),
      ]);

      const seenKeys = new Set<string>();
      const featuredPool = trendingAllRes.results.filter((m) => m.backdropPath).slice(0, 6);
      const featured =
        featuredPool.length > 0
          ? featuredPool
          : interleaveMedia(trendingMoviesRes.results, trendingTvRes.results, 6);
      for (const item of featured) {
        seenKeys.add(mediaIdentityKey(item));
      }

      const trendingMixed = takeUniqueForShelf(
        interleaveMedia(trendingMoviesRes.results, trendingTvRes.results),
        seenKeys,
        20,
        true
      );
      const topRatedMixed = takeUniqueForShelf(
        interleaveMedia(topRatedMoviesRes.results, topRatedTvRes.results),
        seenKeys,
        20,
        true
      );

      // Hindi tabs: not repeating the rows above them; a title may be in more than one tab
      const hindiShelf = (res: { results: MediaSummary[] } | null) =>
        res ? takeUniqueForShelf(res.results, seenKeys, 20, false) : [];
      const hindiMovies = {
        trending: hindiShelf(hindiTrendingMoviesRes),
        new: hindiShelf(hindiNewMoviesRes),
        popular: hindiShelf(hindiPopularMoviesRes),
      };
      const hindiTv = {
        trending: hindiShelf(hindiTrendingTvRes),
        new: hindiShelf(hindiNewTvRes),
        popular: hindiShelf(hindiPopularTvRes),
      };

      setData({
        featured,
        trendingMixed,
        topRatedMixed,
        hindiMovies,
        hindiTv,
        pakistaniTrending: takeUniqueForShelf(pakistaniTrendingRes.results, seenKeys, 20, false),
        pakistaniNew: takeUniqueForShelf(pakistaniNewRes.results, seenKeys, 20, false),
        pakistaniPopular: takeUniqueForShelf(pakistaniPopularRes.results, seenKeys, 20, false),
        punjabiTrending: takeUniqueForShelf(
          interleaveMedia(punjabiTrendingMoviesRes.results, punjabiTrendingTvRes.results),
          seenKeys,
          20,
          false
        ),
        punjabiNew: takeUniqueForShelf(
          interleaveMedia(punjabiNewMoviesRes.results, punjabiNewTvRes.results),
          seenKeys,
          20,
          false
        ),
        punjabiPopular: takeUniqueForShelf(
          interleaveMedia(punjabiPopularMoviesRes.results, punjabiPopularTvRes.results),
          seenKeys,
          20,
          false
        ),
        movieGenres: movieGenresList,
        tvGenres: tvGenresList,
        kidsMovies: kidsMoviesRes
          ? takeUniqueForShelf(kidsMoviesRes.results, seenKeys, 20, true)
          : [],
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load catalog.');
      setErrorCode(err instanceof ApiError ? err.code : 'LOAD_ERROR');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (snapshot.restoring.current) return; // Back: the snapshot already holds it
    loadHome();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeGenres = useMemo(() => {
    if (!data) return [];
    return discoveryState.genreMediaType === 'tv' ? data.tvGenres : data.movieGenres;
  }, [data, discoveryState.genreMediaType]);

  const activeGenreId = useMemo(() => {
    if (activeGenres.length === 0) return null;
    const savedId =
      discoveryState.genreMediaType === 'tv'
        ? discoveryState.tvGenreId
        : discoveryState.movieGenreId;
    if (savedId !== null && activeGenres.some((g) => g.id === savedId)) {
      return savedId;
    }
    return activeGenres[0].id;
  }, [activeGenres, discoveryState.genreMediaType, discoveryState.movieGenreId, discoveryState.tvGenreId]);

  const activeGenreName = useMemo(
    () => activeGenres.find((g) => g.id === activeGenreId)?.name ?? null,
    [activeGenres, activeGenreId]
  );

  const loadGenreResults = async (targetPage: number, append: boolean) => {
    if (!activeGenreId) return;
    if (append) {
      if (genreLoadingMoreRef.current) return;
      genreLoadingMoreRef.current = true;
      setGenreLoadingMore(true);
      setGenreLoadMoreError(null);
    } else {
      genreLoadingMoreRef.current = false;
      setGenreLoading(true);
      setGenreLoadingMore(false);
      setGenreError(null);
      setGenreLoadMoreError(null);
    }

    const requestKey = `${discoveryState.genreMediaType}|${activeGenreId}|${discoveryState.genreLanguage}`;
    try {
      const res = await discoverMedia(discoveryState.genreMediaType, {
        page: targetPage,
        genreId: activeGenreId,
        originalLanguage: discoveryState.genreLanguage,
        sortBy: 'popularity.desc',
      });
      setGenrePage(res.page);
      setGenreTotalPages(res.totalPages);
      setGenreItemsKey(requestKey);
      setGenreItems((prev) => {
        if (!append) return res.results;
        const seen = new Set(prev.map((m) => m.id));
        return [...prev, ...res.results.filter((m) => !seen.has(m.id))];
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to load genre titles.';
      if (append) {
        setGenreLoadMoreError(message);
      } else {
        setGenreError(message);
      }
    } finally {
      if (append) {
        genreLoadingMoreRef.current = false;
      }
      setGenreLoading(false);
      setGenreLoadingMore(false);
    }
  };

  const genreKey = `${discoveryState.genreMediaType}|${activeGenreId}|${discoveryState.genreLanguage}`;

  useEffect(() => {
    if (!data || activeGenreId === null) return;
    // Back: keep the genre grid as it was (with its Load More pages)
    if (snapshot.restoring.current && restored?.genreKey === genreKey) return;
    loadGenreResults(1, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, discoveryState.genreMediaType, activeGenreId, discoveryState.genreLanguage]);

  useEndPageRestore(snapshot.restoring);

  useEffect(() => {
    // Only a settled grid of the genre on screen (while a new genre loads, the titles are the old one's)
    if (!data) return;
    const settled = genreItemsKey === genreKey;
    snapshot.save({
      data,
      genreKey: settled ? genreKey : '',
      genreItems: settled ? genreItems : [],
      genrePage: settled ? genrePage : 1,
      genreTotalPages: settled ? genreTotalPages : 1,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, genreKey, genreItemsKey, genreItems, genrePage, genreTotalPages]);

  const genreNamesByType = useMemo(() => {
    const movie: Record<number, string> = {};
    const tv: Record<number, string> = {};
    for (const g of data?.movieGenres ?? []) movie[g.id] = g.name;
    for (const g of data?.tvGenres ?? []) tv[g.id] = g.name;
    return { movie, tv };
  }, [data?.movieGenres, data?.tvGenres]);

  if (loading) {
    return (
      <div className="tv-home-skeleton">
        <HeroSkeleton />
        <RowSkeleton count={10} />
        <RowSkeleton count={10} />
        <RowSkeleton count={10} />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="tv-home-page pt-20">
        {errorCode === 'TMDB_KEY_MISSING' || errorCode === 'TMDB_KEY_INVALID' ? (
          <TmdbSetupNotice onRetry={loadHome} />
        ) : (
          <ErrorNotice
            title="Unable to load streaming catalog"
            message={error || 'Could not retrieve data from TMDB.'}
            onRetry={loadHome}
          />
        )}

        {continueWatchingItems.length > 0 && (
          <ContentRow
            title="Continue Watching"
            actionLabel="View All"
            onAction={() => onNavigate({ view: 'continue-watching' })}
          >
            {continueWatchingItems.map((item) => {
              const subtitle =
                item.type === 'tv' && item.lastWatchedSeason && item.lastWatchedEpisode
                  ? `S${item.lastWatchedSeason} E${item.lastWatchedEpisode}${
                      item.watchedDuration > 0 && item.totalDuration > 0
                        ? ` · ${formatPlaybackTime(item.watchedDuration)}`
                        : ''
                    }`
                  : item.type === 'movie' && hasResumableMovieProgress(item)
                    ? `${formatPlaybackTime(item.watchedDuration)} · ${Math.round(
                        item.progressPercentage
                      )}%`
                    : item.releaseYear || 'Movie';

              return (
                <MovieCard
                  key={`cw-fallback-${item.type}-${item.tmdbId}`}
                  id={item.tmdbId}
                  mediaType={item.type}
                  title={item.title}
                  posterPath={item.posterPath}
                  releaseYear={item.releaseYear}
                  progressPercentage={item.progressPercentage}
                  subtitleOverride={subtitle}
                  onSelect={() => onResumeProgressItem(item)}
                  onPlay={() => onResumeProgressItem(item)}
                />
              );
            })}
          </ContentRow>
        )}
      </div>
    );
  }

  const renderMediaRow = (
    keyPrefix: string,
    title: string,
    items: MediaSummary[],
    categoryRoute: AppRoute,
    subtitle?: string,
    options?: {
      eyebrow?: string;
      accentTone?: 'default' | 'emerald' | 'amber';
      className?: string;
    }
  ) => {
    if (items.length === 0) return null;
    return (
      <ContentRow
        title={title}
        eyebrow={options?.eyebrow}
        subtitle={subtitle}
        actionLabel="View All"
        accentTone={options?.accentTone}
        className={options?.className}
        onAction={() => onNavigate(categoryRoute)}
      >
        {items.map((item) => (
          <MovieCard
            key={`${keyPrefix}-${item.mediaType}-${item.id}`}
            id={item.id}
            mediaType={item.mediaType}
            title={item.title}
            posterPath={item.posterPath}
            releaseYear={item.releaseYear}
            voteAverage={item.voteAverage}
            focusKey={`${keyPrefix}-${item.mediaType}-${item.id}`}
            inWatchlist={isInWatchlist(item.id, item.mediaType)}
            onSelect={() => onSelectMedia(item)}
            onPlay={() => onPlayMedia(item)}
            onToggleWatchlist={() => onToggleWatchlist(item)}
          />
        ))}
      </ContentRow>
    );
  };

  const pakistaniTab = discoveryState.pakistaniDramaTab;
  const punjabiTab = discoveryState.punjabiTab;

  const pakistaniTabMeta: Record<
    PakistaniDramaCategory,
    { label: string; subtitle: string; items: MediaSummary[]; route: AppRoute }
  > = {
    trending: {
      label: 'Trending Pakistani Dramas',
      subtitle: 'Currently active and trending Urdu dramas from Pakistan',
      items: data.pakistaniTrending,
      route: { view: 'browse', category: 'pakistani-trending' },
    },
    new: {
      label: 'New Pakistani Dramas',
      subtitle: 'Recently premiered Urdu dramas from Pakistan, newest first',
      items: data.pakistaniNew,
      route: { view: 'browse', category: 'pakistani-new' },
    },
    popular: {
      label: 'Popular Pakistani Dramas',
      subtitle: 'Popular Urdu drama series from Pakistan, including timeless classics',
      items: data.pakistaniPopular,
      route: { view: 'browse', category: 'pakistani-popular' },
    },
  };

  const punjabiTabMeta: Record<
    PunjabiMediaCategory,
    { label: string; subtitle: string; items: MediaSummary[]; route: AppRoute }
  > = {
    trending: {
      label: 'Trending Punjabi Cinema & Series',
      subtitle: 'Trending Punjabi-language films and series across India and Pakistan',
      items: data.punjabiTrending,
      route: { view: 'browse', category: 'punjabi-trending' },
    },
    new: {
      label: 'New Punjabi Cinema & Series',
      subtitle: 'Recently released Punjabi-language films and series, newest first',
      items: data.punjabiNew,
      route: { view: 'browse', category: 'punjabi-new' },
    },
    popular: {
      label: 'Popular Punjabi Cinema & Series',
      subtitle: 'Popular Punjabi-language cinema and series across India and Pakistan',
      items: data.punjabiPopular,
      route: { view: 'browse', category: 'punjabi-popular' },
    },
  };

  const hindiRowMeta = {
    movie: {
      title: 'Hindi Movies',
      eyebrow: 'India · Hindi Cinema',
      noun: 'Hindi Movies',
      keyPrefix: 'hi-movie',
      tabKey: 'hindiMovieTab',
      lists: data.hindiMovies,
      tabs: {
        trending: { subtitle: 'Hindi films trending right now', route: 'hindi-trending-movies' },
        new: { subtitle: 'Recently released Hindi films, newest first', route: 'hindi-new-movies' },
        popular: { subtitle: 'Popular Hindi films of all time', route: 'hindi-movies' },
      },
    },
    tv: {
      title: 'Hindi Series',
      eyebrow: 'India · Hindi Series',
      noun: 'Hindi Series',
      keyPrefix: 'hi-tv',
      tabKey: 'hindiTvTab',
      lists: data.hindiTv,
      tabs: {
        trending: { subtitle: 'Hindi series trending right now', route: 'hindi-trending-tv' },
        new: { subtitle: 'Recently premiered Hindi series, newest first', route: 'hindi-new-tv' },
        popular: { subtitle: 'Popular Hindi series of all time', route: 'hindi-tv' },
      },
    },
  } as const;

  const renderHindiRow = (kind: 'movie' | 'tv') => {
    const meta = hindiRowMeta[kind];
    if (!hasAnyHindi(meta.lists)) return null;
    const tab = discoveryState[meta.tabKey];
    const items = meta.lists[tab];
    const tabMeta = meta.tabs[tab];
    const tabLabels: Record<HindiMediaCategory, string> = {
      trending: 'Trending',
      new: 'New',
      popular: 'Popular',
    };
    return (
      <ContentRow
        eyebrow={meta.eyebrow}
        title={meta.title}
        subtitle={`${tabMeta.subtitle} · provider audio varies by stream`}
        accentTone="amber"
        className="tv-indian-row"
        actionLabel="View All"
        actionAriaLabel={`View all ${tabLabels[tab]} ${meta.noun}`}
        onAction={() => onNavigate({ view: 'browse', category: tabMeta.route })}
        headerControls={
          <div
            data-tv-row={`home-${meta.keyPrefix}-tabs`}
            className="tv-tab-group flex items-center gap-1 p-1 rounded-xl bg-[#121217] border border-white/10"
          >
            {(['trending', 'new', 'popular'] as const).map((id) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-label={`${tabLabels[id]} ${meta.noun}`}
                  aria-pressed={active}
                  data-tv-focus-key={`${meta.keyPrefix}-tab-${id}`}
                  onClick={() =>
                    updateDiscoveryState((prev) => ({ ...prev, [meta.tabKey]: id }))
                  }
                  className={`tv-tab-btn min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] ${
                    active ? 'bg-[#E50914] text-white' : 'text-zinc-300 hover:text-white'
                  }`}
                >
                  {tabLabels[id]}
                </button>
              );
            })}
          </div>
        }
      >
        {items.length > 0 ? (
          items.map((item) => (
            <MovieCard
              key={`${meta.keyPrefix}-${tab}-${item.id}`}
              id={item.id}
              mediaType={item.mediaType}
              title={item.title}
              posterPath={item.posterPath}
              releaseYear={item.releaseYear}
              voteAverage={item.voteAverage}
              focusKey={`${meta.keyPrefix}-${tab}-${item.id}`}
              inWatchlist={isInWatchlist(item.id, item.mediaType)}
              onSelect={() => onSelectMedia(item)}
              onPlay={() => onPlayMedia(item)}
              onToggleWatchlist={() => onToggleWatchlist(item)}
            />
          ))
        ) : (
          <div className="w-full py-6">
            <EmptyState
              title={`No ${tabLabels[tab].toLowerCase()} ${meta.noun.toLowerCase()} right now`}
              description="Try another tab or open View All."
              actionLabel={`Show Popular ${meta.noun}`}
              onAction={() => updateDiscoveryState((prev) => ({ ...prev, [meta.tabKey]: 'popular' }))}
            />
          </div>
        )}
      </ContentRow>
    );
  };

  const activePakistaniMeta = pakistaniTabMeta[pakistaniTab];
  const activePunjabiMeta = punjabiTabMeta[punjabiTab];
  const hasAnyPunjabi =
    data.punjabiTrending.length > 0 ||
    data.punjabiNew.length > 0 ||
    data.punjabiPopular.length > 0;

  return (
    <div className="tv-home-page pb-12">
      {/* A. Featured / Hero Section */}
      <HeroBanner
        items={data.featured}
        genreNamesByType={genreNamesByType}
        onPlay={onPlayMedia}
        onDetails={onSelectMedia}
        isInWatchlist={isInWatchlist}
        onToggleWatchlist={onToggleWatchlist}
      />

      <div className="tv-home-rows -mt-6 relative z-20 space-y-2">
        {/* Personalized Playback Resume Rows */}
        {continueWatchingItems.length > 0 && (
          <ContentRow
            title="Continue Watching"
            actionLabel="Manage History"
            onAction={() => onNavigate({ view: 'continue-watching' })}
          >
            {continueWatchingItems.map((item) => {
              const subtitle =
                item.type === 'tv' && item.lastWatchedSeason && item.lastWatchedEpisode
                  ? `S${item.lastWatchedSeason} E${item.lastWatchedEpisode}${
                      item.progressPercentage > 0 ? ` · ${Math.round(item.progressPercentage)}%` : ''
                    }`
                  : item.type === 'movie' && hasResumableMovieProgress(item)
                    ? `${formatPlaybackTime(item.watchedDuration)} · ${Math.round(
                        item.progressPercentage
                      )}%`
                    : item.progressPercentage > 0
                      ? `${item.releaseYear ? `${item.releaseYear} · ` : ''}${Math.round(
                          item.progressPercentage
                        )}%`
                      : item.releaseYear || 'Movie';

              return (
                <MovieCard
                  key={`cw-${item.type}-${item.tmdbId}`}
                  id={item.tmdbId}
                  mediaType={item.type}
                  title={item.title}
                  posterPath={item.posterPath}
                  releaseYear={item.releaseYear}
                  progressPercentage={item.progressPercentage}
                  subtitleOverride={subtitle}
                  onSelect={() => onResumeProgressItem(item)}
                  onPlay={() => onResumeProgressItem(item)}
                />
              );
            })}
          </ContentRow>
        )}

        {/* YouTube: videos picked from this TV's searches */}
        <YouTubeForYouRow
          onOpenVideo={onOpenYouTubeVideo}
          onViewAll={() => onNavigate({ view: 'youtube', query: '' })}
        />

        {/* B. Mixed Global Shelves (Movies + Series) */}
        {renderMediaRow(
          'trending-all',
          'Trending Now',
          data.trendingMixed,
          { view: 'browse', category: 'trending-all' },
          'Top movies and series trending right now'
        )}

        {renderMediaRow(
          'top-rated-all',
          'Top Rated & Acclaimed',
          data.topRatedMixed,
          { view: 'browse', category: 'top-rated-all' },
          'Highest-rated films and television series across TMDB'
        )}

        {renderMediaRow(
          'kids-movies',
          'Kids & Family',
          data.kidsMovies,
          { view: 'browse', category: 'kids-movies' },
          'Animated and family movies kids love'
        )}

        {/* H. Pakistani Dramas (Dedicated Category Separate from Hindi) */}
        <ContentRow
          eyebrow="Pakistan · Urdu Series"
          title="Pakistani Dramas"
          subtitle={activePakistaniMeta.subtitle}
          actionLabel="View All"
          actionAriaLabel={`View all ${activePakistaniMeta.label}`}
          accentTone="emerald"
          className="tv-pakistani-section bg-gradient-to-b from-emerald-950/28 via-emerald-950/10 to-transparent border-y border-emerald-500/15"
          onAction={() => onNavigate(activePakistaniMeta.route)}
          headerControls={
            <div
              data-tv-row="home-pakistani-tabs"
              className="tv-tab-group flex items-center gap-1 p-1 rounded-xl bg-[#0B1310] border border-emerald-500/20"
            >
              {(
                [
                  { id: 'trending', label: 'Trending', ariaLabel: 'Trending Pakistani Dramas' },
                  { id: 'new', label: 'New', ariaLabel: 'New Pakistani Dramas' },
                  { id: 'popular', label: 'Popular', ariaLabel: 'Popular Pakistani Dramas' },
                ] as const
              ).map((tab) => {
                const active = pakistaniTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-label={tab.ariaLabel}
                    aria-pressed={active}
                    data-tv-focus-key={`pk-tab-${tab.id}`}
                    onClick={() =>
                      updateDiscoveryState((prev) => ({
                        ...prev,
                        pakistaniDramaTab: tab.id,
                      }))
                    }
                    className={`tv-tab-btn min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                      active ? 'bg-emerald-600 text-white' : 'text-zinc-300 hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          }
        >
          {activePakistaniMeta.items.length > 0 ? (
            activePakistaniMeta.items.map((item) => (
              <MovieCard
                key={`pk-${pakistaniTab}-${item.id}`}
                id={item.id}
                mediaType="tv"
                title={item.title}
                posterPath={item.posterPath}
                releaseYear={item.releaseYear}
                voteAverage={item.voteAverage}
                focusKey={`pk-${pakistaniTab}-tv-${item.id}`}
                inWatchlist={isInWatchlist(item.id, 'tv')}
                onSelect={() => onSelectMedia(item)}
                onPlay={() => onPlayMedia(item)}
                onToggleWatchlist={() => onToggleWatchlist(item)}
              />
            ))
          ) : (
            <div className="w-full py-6">
              <EmptyState
                title={`No ${activePakistaniMeta.label.toLowerCase()} available`}
                description="Try switching to another Pakistani Drama category or view all dramas."
                actionLabel="Browse Popular Pakistani Dramas"
                onAction={() =>
                  updateDiscoveryState((prev) => ({
                    ...prev,
                    pakistaniDramaTab: 'popular',
                  }))
                }
              />
            </div>
          )}
        </ContentRow>

        {/* Hindi: movies and series in separate rows, each with Trending / New / Popular */}
        {(hasAnyHindi(data.hindiMovies) || hasAnyHindi(data.hindiTv)) && (
          <div className="tv-indian-band bg-gradient-to-b from-amber-950/26 via-amber-950/10 to-transparent border-y border-amber-500/15 mt-1">
            {renderHindiRow('movie')}
            {renderHindiRow('tv')}
          </div>
        )}

        {/* Punjabi Cinema & Series Spotlight (Single Tabbed Mixed Shelf) */}
        {hasAnyPunjabi && (
          <ContentRow
            eyebrow="India & Pakistan · Punjabi"
            title="Punjabi Cinema & Series"
            subtitle={activePunjabiMeta.subtitle}
            actionLabel="View All"
            actionAriaLabel={`View all ${activePunjabiMeta.label}`}
            onAction={() => onNavigate(activePunjabiMeta.route)}
            headerControls={
              <div
                data-tv-row="home-punjabi-tabs"
                className="tv-tab-group flex items-center gap-1 p-1 rounded-xl bg-[#121217] border border-white/10"
              >
                {(
                  [
                    { id: 'trending', label: 'Trending', ariaLabel: 'Trending Punjabi Cinema & Series' },
                    { id: 'new', label: 'New', ariaLabel: 'New Punjabi Cinema & Series' },
                    { id: 'popular', label: 'Popular', ariaLabel: 'Popular Punjabi Cinema & Series' },
                  ] as const
                ).map((tab) => {
                  const active = punjabiTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      aria-label={tab.ariaLabel}
                      aria-pressed={active}
                      data-tv-focus-key={`pa-tab-${tab.id}`}
                      onClick={() =>
                        updateDiscoveryState((prev) => ({
                          ...prev,
                          punjabiTab: tab.id,
                        }))
                      }
                      className={`tv-tab-btn min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] ${
                        active ? 'bg-[#E50914] text-white' : 'text-zinc-300 hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            }
          >
            {activePunjabiMeta.items.length > 0 ? (
              activePunjabiMeta.items.map((item) => (
                <MovieCard
                  key={`pa-${punjabiTab}-${item.mediaType}-${item.id}`}
                  id={item.id}
                  mediaType={item.mediaType}
                  title={item.title}
                  posterPath={item.posterPath}
                  releaseYear={item.releaseYear}
                  voteAverage={item.voteAverage}
                  focusKey={`pa-${punjabiTab}-${item.mediaType}-${item.id}`}
                  inWatchlist={isInWatchlist(item.id, item.mediaType)}
                  onSelect={() => onSelectMedia(item)}
                  onPlay={() => onPlayMedia(item)}
                  onToggleWatchlist={() => onToggleWatchlist(item)}
                />
              ))
            ) : (
              <div className="w-full py-6">
                <EmptyState
                  title={`No ${activePunjabiMeta.label.toLowerCase()} available`}
                  description="Try switching to another Punjabi category or view the full catalog."
                  actionLabel="Browse Popular Punjabi Titles"
                  onAction={() =>
                    updateDiscoveryState((prev) => ({
                      ...prev,
                      punjabiTab: 'popular',
                    }))
                  }
                />
              </div>
            )}
          </ContentRow>
        )}

        {/* 5. Browse by Genre */}
        {activeGenres.length > 0 && (
          <section className="tv-genre-section max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 pt-8 pb-6">
            <div className="tv-genre-header flex flex-col lg:flex-row lg:items-end justify-between gap-4 mb-5">
              <div>
                <h2 className="tv-section-title font-display text-xl sm:text-2xl font-extrabold tracking-tight text-white">
                  Browse by Genre
                  {activeGenreName ? ` · ${activeGenreName}` : ''}
                </h2>
                <p className="tv-section-subtitle mt-1 text-xs sm:text-sm text-zinc-400">
                  Switch between Movies and TV Series using official TMDB genre categories.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div
                  data-tv-row="home-genre-media"
                  className="tv-tab-group flex items-center gap-1 p-1 rounded-xl bg-[#121217] border border-white/10"
                >
                  {(
                    [
                      { id: 'movie', label: 'Movies' },
                      { id: 'tv', label: 'TV Series' },
                    ] as const
                  ).map((tab) => {
                    const active = discoveryState.genreMediaType === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() =>
                          updateDiscoveryState((prev) => ({
                            ...prev,
                            genreMediaType: tab.id,
                          }))
                        }
                        className={`tv-tab-btn min-h-[38px] px-4 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          active ? 'bg-[#E50914] text-white' : 'text-zinc-400 hover:text-white'
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>

                <div
                  data-tv-row="home-genre-lang"
                  className="tv-tab-group flex items-center gap-1 p-1 rounded-xl bg-[#121217] border border-white/10"
                >
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'en', label: 'English' },
                      { id: 'hi', label: 'Hindi' },
                    ] as const
                  ).map((lang) => {
                    const active = discoveryState.genreLanguage === lang.id;
                    return (
                      <button
                        key={lang.id}
                        type="button"
                        onClick={() =>
                          updateDiscoveryState((prev) => ({
                            ...prev,
                            genreLanguage: lang.id,
                          }))
                        }
                        className={`tv-tab-btn min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          active
                            ? 'bg-white text-black font-semibold'
                            : 'text-zinc-300 hover:text-white'
                        }`}
                      >
                        {lang.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div
              data-tv-row="home-genre-list"
              className="tv-genre-list flex items-center gap-2 overflow-x-auto no-scrollbar py-2.5 px-2 -mx-2 mb-4"
            >
              {activeGenres.map((genre) => {
                const active = genre.id === activeGenreId;
                return (
                  <button
                    key={`${discoveryState.genreMediaType}-${genre.id}`}
                    type="button"
                    onClick={() =>
                      updateDiscoveryState((prev) => ({
                        ...prev,
                        movieGenreId:
                          prev.genreMediaType === 'movie' ? genre.id : prev.movieGenreId,
                        tvGenreId: prev.genreMediaType === 'tv' ? genre.id : prev.tvGenreId,
                      }))
                    }
                    className={`tv-genre-chip min-h-[40px] px-4 py-2 rounded-lg text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] ${
                      active
                        ? 'bg-white text-black font-semibold'
                        : 'bg-[#121217] hover:bg-[#1B1B23] text-zinc-300 border border-white/10'
                    }`}
                  >
                    {genre.name}
                  </button>
                );
              })}
            </div>

            {genreLoading && <GridSkeleton count={12} />}

            {!genreLoading && genreError && (
              <ErrorNotice
                title="Unable to load genre results"
                message={genreError}
                onRetry={() => loadGenreResults(1, false)}
              />
            )}

            {!genreLoading && !genreError && genreItems.length === 0 && (
              <EmptyState
                title="No titles found for this genre"
                description="Try switching to All Languages or choosing another genre."
                actionLabel="Show All Languages"
                onAction={() =>
                  updateDiscoveryState((prev) => ({
                    ...prev,
                    genreLanguage: 'all',
                  }))
                }
              />
            )}

            {!genreLoading && !genreError && genreItems.length > 0 && (
              <>
                <div
                  ref={genreGridRef}
                  className="tv-genre-grid grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5"
                >
                  {genreItems.map((item) => (
                    <MovieCard
                      key={`genre-${item.mediaType}-${item.id}`}
                      id={item.id}
                      mediaType={item.mediaType}
                      title={item.title}
                      posterPath={item.posterPath}
                      releaseYear={item.releaseYear}
                      voteAverage={item.voteAverage}
                      focusKey={`home-genre-${item.mediaType}-${item.id}`}
                      inWatchlist={isInWatchlist(item.id, item.mediaType)}
                      onSelect={() => onSelectMedia(item)}
                      onPlay={() => onPlayMedia(item)}
                      onToggleWatchlist={() => onToggleWatchlist(item)}
                      fluid
                    />
                  ))}
                </div>

                {genrePage < genreTotalPages && (
                  <div className="tv-load-more-wrap mt-8 flex flex-col items-center gap-3 [overflow-anchor:none]">
                    {genreLoadMoreError && (
                      <p role="alert" className="text-xs sm:text-sm text-red-400 text-center">
                        {genreLoadMoreError}
                      </p>
                    )}
                    <button
                      ref={genreLoadMoreBtnRef}
                      type="button"
                      data-tv-focus-key="home-genre-load-more"
                      aria-disabled={genreLoadingMore}
                      aria-busy={genreLoadingMore}
                      onClick={() => {
                        if (genreLoadingMoreRef.current || genreLoadingMore) return;
                        captureGenreLoadMoreFocus();
                        void loadGenreResults(genrePage + 1, true);
                      }}
                      className={`tv-load-more-btn min-h-[44px] px-6 py-2.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/12 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] ${
                        genreLoadingMore ? 'opacity-50 cursor-wait' : 'cursor-pointer'
                      }`}
                    >
                      {genreLoadingMore && <Loader2 className="w-4 h-4 animate-spin" />}
                      <span>
                        {genreLoadingMore
                          ? 'Loading more...'
                          : genreLoadMoreError
                            ? 'Retry Load More'
                            : 'Load More'}
                      </span>
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
