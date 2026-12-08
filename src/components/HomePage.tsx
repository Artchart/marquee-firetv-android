import { Loader2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  ApiError,
  discoverMedia,
  fetchGenres,
  fetchMoviesCategory,
  fetchNewReleases,
  fetchTrending,
  fetchTvCategory,
  getTodayIsoDate,
} from '../services/tmdb';
import type {
  AppRoute,
  Genre,
  MediaSummary,
  MediaType,
  WatchProgressItem,
} from '../types/media';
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

interface HomePageProps {
  continueWatchingItems: WatchProgressItem[];
  recentlyWatchedItems: WatchProgressItem[];
  onNavigate: (route: AppRoute) => void;
  onSelectMedia: (item: MediaSummary) => void;
  onPlayMedia: (item: MediaSummary) => void;
  onResumeProgressItem: (item: WatchProgressItem) => void;
  isInWatchlist: (id: number, type: MediaType) => boolean;
  onToggleWatchlist: (item: MediaSummary) => void;
}

type LanguageFilter = 'all' | 'en' | 'hi';

interface PersistedDiscoveryState {
  languageSectionFilter: LanguageFilter;
  genreMediaType: MediaType;
  movieGenreId: number | null;
  tvGenreId: number | null;
  genreLanguage: LanguageFilter;
}

const DISCOVERY_STATE_KEY = 'marquee_home_discovery_v1';

function readPersistedDiscoveryState(): PersistedDiscoveryState {
  const defaults: PersistedDiscoveryState = {
    languageSectionFilter: 'all',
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
      languageSectionFilter:
        parsed.languageSectionFilter === 'en' || parsed.languageSectionFilter === 'hi'
          ? parsed.languageSectionFilter
          : 'all',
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

interface HomeData {
  featured: MediaSummary[];
  trendingMovies: MediaSummary[];
  newMovies: MediaSummary[];
  popularMovies: MediaSummary[];
  trendingTv: MediaSummary[];
  newTv: MediaSummary[];
  popularTv: MediaSummary[];
  englishMovies: MediaSummary[];
  hindiMovies: MediaSummary[];
  englishTv: MediaSummary[];
  hindiTv: MediaSummary[];
  movieGenres: Genre[];
  tvGenres: Genre[];
}

export function HomePage({
  continueWatchingItems,
  recentlyWatchedItems,
  onNavigate,
  onSelectMedia,
  onPlayMedia,
  onResumeProgressItem,
  isInWatchlist,
  onToggleWatchlist,
}: HomePageProps) {
  const [data, setData] = useState<HomeData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  const [discoveryState, setDiscoveryState] = useState<PersistedDiscoveryState>(() =>
    readPersistedDiscoveryState()
  );

  const [genreItems, setGenreItems] = useState<MediaSummary[]>([]);
  const [genrePage, setGenrePage] = useState(1);
  const [genreTotalPages, setGenreTotalPages] = useState(1);
  const [genreLoading, setGenreLoading] = useState(false);
  const [genreLoadingMore, setGenreLoadingMore] = useState(false);
  const [genreError, setGenreError] = useState<string | null>(null);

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
      const today = getTodayIsoDate();
      const [
        trendingAllRes,
        trendingMoviesRes,
        newMoviesRes,
        popularMoviesRes,
        trendingTvRes,
        newTvRes,
        popularTvRes,
        englishMoviesRes,
        hindiMoviesRes,
        englishTvRes,
        hindiTvRes,
        movieGenresList,
        tvGenresList,
      ] = await Promise.all([
        fetchTrending('all', 'week', 1),
        fetchTrending('movie', 'day', 1),
        fetchNewReleases('movie', { page: 1 }),
        fetchMoviesCategory('popular', 1),
        fetchTrending('tv', 'day', 1),
        fetchNewReleases('tv', { page: 1 }),
        fetchTvCategory('popular', 1),
        discoverMedia('movie', {
          originalLanguage: 'en',
          sortBy: 'popularity.desc',
          dateLte: today,
          page: 1,
        }),
        discoverMedia('movie', {
          originalLanguage: 'hi',
          sortBy: 'popularity.desc',
          dateLte: today,
          page: 1,
        }),
        discoverMedia('tv', {
          originalLanguage: 'en',
          sortBy: 'popularity.desc',
          dateLte: today,
          page: 1,
        }),
        discoverMedia('tv', {
          originalLanguage: 'hi',
          sortBy: 'popularity.desc',
          dateLte: today,
          page: 1,
        }),
        fetchGenres('movie').catch(() => [] as Genre[]),
        fetchGenres('tv').catch(() => [] as Genre[]),
      ]);

      const featuredPool = trendingAllRes.results.filter((m) => m.backdropPath).slice(0, 6);

      setData({
        featured: featuredPool.length > 0 ? featuredPool : trendingMoviesRes.results.slice(0, 6),
        trendingMovies: trendingMoviesRes.results,
        newMovies: newMoviesRes.results,
        popularMovies: popularMoviesRes.results,
        trendingTv: trendingTvRes.results,
        newTv: newTvRes.results,
        popularTv: popularTvRes.results,
        englishMovies: englishMoviesRes.results,
        hindiMovies: hindiMoviesRes.results,
        englishTv: englishTvRes.results,
        hindiTv: hindiTvRes.results,
        movieGenres: movieGenresList,
        tvGenres: tvGenresList,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load catalog.');
      setErrorCode(err instanceof ApiError ? err.code : 'LOAD_ERROR');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadHome();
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
      setGenreLoadingMore(true);
    } else {
      setGenreLoading(true);
      setGenreError(null);
    }

    try {
      const res = await discoverMedia(discoveryState.genreMediaType, {
        page: targetPage,
        genreId: activeGenreId,
        originalLanguage: discoveryState.genreLanguage,
        sortBy: 'popularity.desc',
      });
      setGenrePage(res.page);
      setGenreTotalPages(res.totalPages);
      setGenreItems((prev) => {
        if (!append) return res.results;
        const seen = new Set(prev.map((m) => m.id));
        return [...prev, ...res.results.filter((m) => !seen.has(m.id))];
      });
    } catch (err) {
      setGenreError(err instanceof Error ? err.message : 'Unable to load genre titles.');
    } finally {
      setGenreLoading(false);
      setGenreLoadingMore(false);
    }
  };

  useEffect(() => {
    if (!data || activeGenreId === null) return;
    loadGenreResults(1, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, discoveryState.genreMediaType, activeGenreId, discoveryState.genreLanguage]);

  const genreNamesByType = useMemo(() => {
    const movie: Record<number, string> = {};
    const tv: Record<number, string> = {};
    for (const g of data?.movieGenres ?? []) movie[g.id] = g.name;
    for (const g of data?.tvGenres ?? []) tv[g.id] = g.name;
    return { movie, tv };
  }, [data?.movieGenres, data?.tvGenres]);

  if (loading) {
    return (
      <div>
        <HeroSkeleton />
        <RowSkeleton />
        <RowSkeleton />
        <RowSkeleton />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="pt-20">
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
            {continueWatchingItems.map((item) => (
              <MovieCard
                key={`cw-fallback-${item.type}-${item.tmdbId}`}
                id={item.tmdbId}
                mediaType={item.type}
                title={item.title}
                posterPath={item.posterPath}
                releaseYear={item.releaseYear}
                progressPercentage={item.progressPercentage}
                subtitleOverride={
                  item.type === 'tv' && item.lastWatchedSeason && item.lastWatchedEpisode
                    ? `S${item.lastWatchedSeason} E${item.lastWatchedEpisode}`
                    : item.releaseYear || 'Movie'
                }
                onSelect={() => onResumeProgressItem(item)}
                onPlay={() => onResumeProgressItem(item)}
              />
            ))}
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
    subtitle?: string
  ) => {
    if (items.length === 0) return null;
    return (
      <ContentRow
        title={title}
        subtitle={subtitle}
        actionLabel="View All"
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

  const langFilter = discoveryState.languageSectionFilter;

  return (
    <div className="pb-12">
      {/* A. Featured / Hero Section */}
      <HeroBanner
        items={data.featured}
        genreNamesByType={genreNamesByType}
        onPlay={onPlayMedia}
        onDetails={onSelectMedia}
        isInWatchlist={isInWatchlist}
        onToggleWatchlist={onToggleWatchlist}
      />

      <div className="-mt-6 relative z-20 space-y-2">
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

        {recentlyWatchedItems.length > 0 && (
          <ContentRow
            title="Recently Watched"
            actionLabel="View All"
            onAction={() => onNavigate({ view: 'continue-watching' })}
          >
            {recentlyWatchedItems.slice(0, 12).map((item) => (
              <MovieCard
                key={`rw-${item.type}-${item.tmdbId}`}
                id={item.tmdbId}
                mediaType={item.type}
                title={item.title}
                posterPath={item.posterPath}
                releaseYear={item.releaseYear}
                progressPercentage={item.progressPercentage}
                onSelect={() =>
                  onNavigate(
                    item.type === 'tv'
                      ? { view: 'tv-details', id: item.tmdbId }
                      : { view: 'movie-details', id: item.tmdbId }
                  )
                }
                onPlay={() => onResumeProgressItem(item)}
              />
            ))}
          </ContentRow>
        )}

        {/* B. Trending Movies */}
        {renderMediaRow(
          'trending-movies',
          'Trending Movies',
          data.trendingMovies,
          { view: 'browse', category: 'trending-movies' }
        )}

        {/* C. New Movies */}
        {renderMediaRow(
          'new-movies',
          'New Movies',
          data.newMovies,
          { view: 'browse', category: 'new-movies' },
          'Recently released films, newest first'
        )}

        {/* D. Popular Movies */}
        {renderMediaRow(
          'popular-movies',
          'Popular Movies',
          data.popularMovies,
          { view: 'browse', category: 'popular-movies' }
        )}

        {/* E. Trending TV Series */}
        {renderMediaRow(
          'trending-tv',
          'Trending TV Series',
          data.trendingTv,
          { view: 'browse', category: 'trending-tv' }
        )}

        {/* F. New TV Series */}
        {renderMediaRow(
          'new-tv',
          'New TV Series',
          data.newTv,
          { view: 'browse', category: 'new-tv' },
          'Recently premiered shows, newest first'
        )}

        {/* G. Popular TV Series */}
        {renderMediaRow(
          'popular-tv',
          'Popular TV Series',
          data.popularTv,
          { view: 'browse', category: 'popular-tv' }
        )}

        {/* 4. Language Categories */}
        <section className="pt-6 pb-2">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 mb-2 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <h2 className="font-display text-xl sm:text-2xl font-extrabold tracking-tight text-white">
                Browse by Language
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-zinc-400">
                Filtered by TMDB original spoken-language metadata. Dubbed audio depends on the
                active playback provider.
              </p>
            </div>

            <div
              data-tv-row="home-language-filter"
              className="flex items-center gap-1 p-1 rounded-xl bg-[#121217] border border-white/10 self-start sm:self-auto"
            >
              {(
                [
                  { id: 'all', label: 'All Languages' },
                  { id: 'en', label: 'English' },
                  { id: 'hi', label: 'Hindi-Language' },
                ] as const
              ).map((tab) => {
                const active = langFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() =>
                      updateDiscoveryState((prev) => ({
                        ...prev,
                        languageSectionFilter: tab.id,
                      }))
                    }
                    className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active ? 'bg-[#E50914] text-white' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {(langFilter === 'all' || langFilter === 'en') &&
            renderMediaRow(
              'lang-en-movies',
              'English Movies',
              data.englishMovies,
              { view: 'browse', category: 'english-movies' },
              'Original English-language films'
            )}

          {(langFilter === 'all' || langFilter === 'hi') &&
            renderMediaRow(
              'lang-hi-movies',
              'Hindi-Language Movies',
              data.hindiMovies,
              { view: 'browse', category: 'hindi-movies' },
              'Original Hindi-language films · provider audio varies by stream'
            )}

          {(langFilter === 'all' || langFilter === 'en') &&
            renderMediaRow(
              'lang-en-tv',
              'English TV Series',
              data.englishTv,
              { view: 'browse', category: 'english-tv' },
              'Original English-language series'
            )}

          {(langFilter === 'all' || langFilter === 'hi') &&
            renderMediaRow(
              'lang-hi-tv',
              'Hindi-Language TV Series',
              data.hindiTv,
              { view: 'browse', category: 'hindi-tv' },
              'Original Hindi-language series · provider audio varies by stream'
            )}
        </section>

        {/* 5. Browse by Genre */}
        {activeGenres.length > 0 && (
          <section className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 pt-8 pb-6">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 mb-5">
              <div>
                <h2 className="font-display text-xl sm:text-2xl font-extrabold tracking-tight text-white">
                  Browse by Genre
                  {activeGenreName ? ` · ${activeGenreName}` : ''}
                </h2>
                <p className="mt-1 text-xs sm:text-sm text-zinc-400">
                  Switch between Movies and TV Series using official TMDB genre categories.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div
                  data-tv-row="home-genre-media"
                  className="flex items-center gap-1 p-1 rounded-xl bg-[#121217] border border-white/10"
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
                        className={`min-h-[38px] px-4 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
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
                  className="flex items-center gap-1 p-1 rounded-xl bg-[#121217] border border-white/10"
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
                        className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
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
              className="flex items-center gap-2 overflow-x-auto no-scrollbar py-2.5 px-2 -mx-2 mb-4"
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
                    className={`min-h-[40px] px-4 py-2 rounded-lg text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] ${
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
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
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
                  <div className="mt-8 flex justify-center">
                    <button
                      type="button"
                      onClick={() => loadGenreResults(genrePage + 1, true)}
                      disabled={genreLoadingMore}
                      className="min-h-[44px] px-6 py-2.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/12 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {genreLoadingMore && <Loader2 className="w-4 h-4 animate-spin" />}
                      <span>{genreLoadingMore ? 'Loading more...' : 'Load More'}</span>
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
