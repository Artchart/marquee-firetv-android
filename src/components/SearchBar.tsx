import { Loader2, Search as SearchIcon, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatLanguageName } from '../constants/languages';
import { useLoadMoreFocus } from '../hooks/useLoadMoreFocus';
import { useEndPageRestore, usePageSnapshot } from '../hooks/usePageSnapshot';
import { useSearch } from '../hooks/useSearch';
import { fetchGenres } from '../services/tmdb';
import type { Genre, MediaSummary, MediaType } from '../types/media';
import { EmptyState, ErrorNotice, GridSkeleton, TmdbSetupNotice } from './FeedbackStates';
import { MovieCard } from './MovieCard';
import { YouTubeSearchRow } from './YouTubeRows';
import type { YouTubeVideo } from '../services/youtube';
import { addYouTubeInterest } from '../utils/youtubeHistory';

interface SearchBarProps {
  query: string;
  onQueryChange: (q: string) => void;
  onSelectMedia: (item: MediaSummary) => void;
  onPlayMedia: (item: MediaSummary) => void;
  isInWatchlist: (id: number, type: MediaType) => boolean;
  onToggleWatchlist: (item: MediaSummary) => void;
  onOpenYouTubeVideo: (video: YouTubeVideo) => void;
  onOpenYouTubeSearch: (query: string) => void;
}

type SearchTypeFilter = 'all' | 'movie' | 'tv';
type SearchLangFilter = 'all' | 'en' | 'hi';

export function SearchBar({
  query,
  onQueryChange,
  onSelectMedia,
  onPlayMedia,
  isInWatchlist,
  onToggleWatchlist,
  onOpenYouTubeVideo,
  onOpenYouTubeSearch,
}: SearchBarProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  // Back to the search page: the same filters (the results come back in useSearch)
  const snapshot = usePageSnapshot<{
    query: string;
    typeFilter: SearchTypeFilter;
    langFilter: SearchLangFilter;
    genreFilter: number | null;
    movieGenres: Genre[];
    tvGenres: Genre[];
  }>('search-filters');
  const restored = snapshot.restored?.query === query.trim() ? snapshot.restored : null;
  if (!restored) snapshot.restoring.current = false;
  const [typeFilter, setTypeFilter] = useState<SearchTypeFilter>(restored?.typeFilter ?? 'all');
  const [langFilter, setLangFilter] = useState<SearchLangFilter>(restored?.langFilter ?? 'all');
  const [genreFilter, setGenreFilter] = useState<number | null>(restored?.genreFilter ?? null);
  const [movieGenres, setMovieGenres] = useState<Genre[]>(restored?.movieGenres ?? []);
  const [tvGenres, setTvGenres] = useState<Genre[]>(restored?.tvGenres ?? []);

  const {
    results,
    loading,
    loadingMore,
    error,
    loadMoreError,
    errorCode,
    totalResults,
    hasSearched,
    loadMore,
    canLoadMore,
  } = useSearch(query, 350);

  const gridRef = useRef<HTMLDivElement>(null);
  const loadMoreBtnRef = useRef<HTMLButtonElement>(null);
  const { captureLoadMoreFocus } = useLoadMoreFocus({
    gridRef,
    loadMoreRef: loadMoreBtnRef,
    hasMore: canLoadMore,
    loadingMore,
    itemCount: results.length,
  });

  useEffect(() => {
    // Back: the remote goes back to the title it was on, not the search box
    if (snapshot.restoring.current) return;
    inputRef.current?.focus();
    Promise.all([
      fetchGenres('movie').catch(() => [] as Genre[]),
      fetchGenres('tv').catch(() => [] as Genre[]),
    ]).then(([mGenres, tGenres]) => {
      setMovieGenres(mGenres);
      setTvGenres(tGenres);
    });
  }, []);

  const genreLookup = useMemo(() => {
    const movieMap = new Map<number, string>();
    const tvMap = new Map<number, string>();
    for (const g of movieGenres) movieMap.set(g.id, g.name);
    for (const g of tvGenres) tvMap.set(g.id, g.name);
    return { movieMap, tvMap };
  }, [movieGenres, tvGenres]);

  const availableGenres = useMemo(() => {
    const counts = new Map<number, string>();
    for (const item of results) {
      if (typeFilter !== 'all' && item.mediaType !== typeFilter) continue;
      if (langFilter !== 'all' && item.originalLanguage !== langFilter) continue;
      const map = item.mediaType === 'tv' ? genreLookup.tvMap : genreLookup.movieMap;
      for (const gid of item.genreIds || []) {
        const name = map.get(gid);
        if (name) counts.set(gid, name);
      }
    }
    return Array.from(counts.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [results, typeFilter, langFilter, genreLookup]);

  useEffect(() => {
    if (genreFilter !== null && !availableGenres.some((g) => g.id === genreFilter)) {
      setGenreFilter(null);
    }
  }, [availableGenres, genreFilter]);

  useEndPageRestore(snapshot.restoring);

  useEffect(() => {
    snapshot.save({ query: query.trim(), typeFilter, langFilter, genreFilter, movieGenres, tvGenres });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, typeFilter, langFilter, genreFilter, movieGenres, tvGenres]);

  const filteredResults = useMemo(() => {
    return results.filter((item) => {
      if (typeFilter !== 'all' && item.mediaType !== typeFilter) return false;
      if (langFilter !== 'all' && item.originalLanguage !== langFilter) return false;
      if (genreFilter !== null && !(item.genreIds || []).includes(genreFilter)) return false;
      return true;
    });
  }, [results, typeFilter, langFilter, genreFilter]);

  const formatCardSecondaryMeta = (item: MediaSummary): string | undefined => {
    const map = item.mediaType === 'tv' ? genreLookup.tvMap : genreLookup.movieMap;
    const genreNames = (item.genreIds || [])
      .map((gid) => map.get(gid))
      .filter((name): name is string => Boolean(name))
      .slice(0, 2);
    const langName = formatLanguageName(item.originalLanguage);
    const parts = [
      langName ? `Orig: ${langName}` : null,
      genreNames.length > 0 ? genreNames.join(', ') : null,
    ].filter((p): p is string => Boolean(p));
    return parts.length > 0 ? parts.join(' · ') : undefined;
  };

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 pt-20 md:pt-28 pb-12">
      <div className="max-w-3xl">
        <h1 className="font-display text-2xl sm:text-4xl font-extrabold tracking-tight text-white">
          Search Movies &amp; TV Shows
        </h1>
        <p className="mt-1.5 text-sm sm:text-base text-zinc-400">
          Search across movies and TV series, and refine by original language or genre.
        </p>

        <div className="relative mt-6">
          <SearchIcon className="w-5 h-5 text-zinc-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={inputRef}
            type="search"
            data-tv-autofocus="true"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="Search by title, e.g. Dune, 3 Idiots, Severance..."
            aria-label="Search movies and TV shows"
            className="w-full h-13 pl-12 pr-12 rounded-xl bg-[#121217] border border-white/12 focus:border-[#E50914] text-base text-white placeholder:text-zinc-500 focus:outline-none transition-colors"
          />
          {loading ? (
            <Loader2 className="w-5 h-5 text-[#E50914] animate-spin absolute right-4 top-1/2 -translate-y-1/2" />
          ) : (
            query && (
              <button
                type="button"
                onClick={() => onQueryChange('')}
                aria-label="Clear search query"
                className="w-9 h-9 rounded-lg hover:bg-white/10 text-zinc-400 hover:text-white flex items-center justify-center absolute right-2 top-1/2 -translate-y-1/2 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )
          )}
        </div>
      </div>

      {/* Filters when query has results */}
      {query.trim() && !loading && !error && results.length > 0 && (
        <div className="mt-6 space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <div
              data-tv-row="search-type"
              className="flex items-center gap-1 p-1 rounded-xl bg-[#121217] border border-white/10"
            >
              {(
                [
                  { id: 'all', label: 'All Types' },
                  { id: 'movie', label: 'Movies' },
                  { id: 'tv', label: 'TV Series' },
                ] as const
              ).map((tab) => {
                const active = typeFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setTypeFilter(tab.id)}
                    className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active ? 'bg-[#E50914] text-white' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div
              data-tv-row="search-lang"
              className="flex items-center gap-1 p-1 rounded-xl bg-[#121217] border border-white/10"
            >
              {(
                [
                  { id: 'all', label: 'All Languages' },
                  { id: 'en', label: 'English' },
                  { id: 'hi', label: 'Hindi-Language' },
                ] as const
              ).map((lang) => {
                const active = langFilter === lang.id;
                return (
                  <button
                    key={lang.id}
                    type="button"
                    onClick={() => setLangFilter(lang.id)}
                    className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active ? 'bg-white text-black font-semibold' : 'text-zinc-300 hover:text-white'
                    }`}
                  >
                    {lang.label}
                  </button>
                );
              })}
            </div>
          </div>

          {availableGenres.length > 0 && (
            <div
              data-tv-row="search-genres"
              className="flex items-center gap-2 overflow-x-auto no-scrollbar py-2.5 px-2 -mx-2"
            >
              <button
                type="button"
                onClick={() => setGenreFilter(null)}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  genreFilter === null
                    ? 'bg-white text-black font-semibold'
                    : 'bg-[#121217] hover:bg-[#1B1B23] text-zinc-300 border border-white/10'
                }`}
              >
                All Genres
              </button>
              {availableGenres.map((g) => {
                const active = genreFilter === g.id;
                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setGenreFilter(g.id)}
                    className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-white text-black font-semibold'
                        : 'bg-[#121217] hover:bg-[#1B1B23] text-zinc-300 border border-white/10'
                    }`}
                  >
                    {g.name}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div className="mt-7">
        {!query.trim() && (
          <EmptyState
            icon={<SearchIcon className="w-6 h-6" />}
            title="Start typing to search"
            description="Results appear automatically as you type. Filter by Movies, TV Series, English or Hindi language, and genres."
          />
        )}

        {query.trim() && loading && <GridSkeleton count={12} />}

        {query.trim() && !loading && error && (
          errorCode === 'TMDB_KEY_MISSING' || errorCode === 'TMDB_KEY_INVALID' ? (
            <TmdbSetupNotice />
          ) : (
            <ErrorNotice title="Search unavailable" message={error} />
          )
        )}

        {query.trim() && !loading && !error && hasSearched && results.length === 0 && (
          <EmptyState
            icon={<SearchIcon className="w-6 h-6" />}
            title={`No results for "${query.trim()}"`}
            description="Try checking the spelling or searching with fewer words."
            actionLabel="Clear Search"
            onAction={() => onQueryChange('')}
          />
        )}

        {query.trim() && !loading && !error && results.length > 0 && filteredResults.length === 0 && (
          <EmptyState
            icon={<SearchIcon className="w-6 h-6" />}
            title="No loaded results match active filters"
            description="Try resetting your type, language, or genre filters—or load more search results."
            actionLabel="Reset Search Filters"
            onAction={() => {
              setTypeFilter('all');
              setLangFilter('all');
              setGenreFilter(null);
            }}
          />
        )}

        {query.trim() && !loading && !error && filteredResults.length > 0 && (
          <>
            <div className="flex items-center justify-between mb-5">
              <p className="text-sm text-zinc-400 tabular-nums">
                Showing {filteredResults.length} of {totalResults.toLocaleString()} results for{' '}
                <span className="text-white font-medium">&ldquo;{query.trim()}&rdquo;</span>
              </p>
            </div>

            <div
              ref={gridRef}
              className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5"
            >
              {filteredResults.map((item) => (
                <MovieCard
                  key={`${item.mediaType}-${item.id}`}
                  id={item.id}
                  mediaType={item.mediaType}
                  title={item.title}
                  posterPath={item.posterPath}
                  releaseYear={item.releaseYear}
                  voteAverage={item.voteAverage}
                  secondaryMeta={formatCardSecondaryMeta(item)}
                  inWatchlist={isInWatchlist(item.id, item.mediaType)}
                  onSelect={() => {
                    addYouTubeInterest(query);
                    onSelectMedia(item);
                  }}
                  onPlay={() => {
                    addYouTubeInterest(query);
                    onPlayMedia(item);
                  }}
                  onToggleWatchlist={() => onToggleWatchlist(item)}
                  fluid
                />
              ))}
            </div>

            {canLoadMore && (
              <div className="mt-10 flex flex-col items-center gap-3 [overflow-anchor:none]">
                {loadMoreError && (
                  <p role="alert" className="text-xs sm:text-sm text-red-400 text-center">
                    {loadMoreError}
                  </p>
                )}
                <button
                  ref={loadMoreBtnRef}
                  type="button"
                  data-tv-focus-key="search-load-more"
                  aria-disabled={loadingMore}
                  aria-busy={loadingMore}
                  onClick={() => {
                    if (loadingMore) return;
                    captureLoadMoreFocus();
                    void loadMore();
                  }}
                  className={`min-h-[44px] px-6 py-2.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/12 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] ${
                    loadingMore ? 'opacity-50 cursor-wait' : 'cursor-pointer'
                  }`}
                >
                  {loadingMore && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>
                    {loadingMore
                      ? 'Loading more...'
                      : loadMoreError
                        ? 'Retry Load More Results'
                        : 'Load More Results'}
                  </span>
                </button>
              </div>
            )}
          </>
        )}

        {query.trim() && !loading && (
          <div className="tv-search-youtube mt-10 -mx-4 sm:-mx-6 lg:-mx-10">
            <YouTubeSearchRow query={query} onOpenVideo={onOpenYouTubeVideo} onViewAll={onOpenYouTubeSearch} />
          </div>
        )}
      </div>
    </div>
  );
}
