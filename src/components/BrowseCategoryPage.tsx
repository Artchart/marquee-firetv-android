import { ArrowLeft, Loader2, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BROWSE_CATEGORIES,
  fetchBrowseCategoryPage,
  searchBrowseCategory,
  type BrowseSortOption,
} from '../constants/browseCategories';
import { useLoadMoreFocus } from '../hooks/useLoadMoreFocus';
import { ApiError, fetchGenres, mediaIdentityKey } from '../services/tmdb';
import type { BrowseCategoryId, Genre, MediaSummary, MediaType } from '../types/media';
import { EmptyState, ErrorNotice, GridSkeleton, TmdbSetupNotice } from './FeedbackStates';
import { MovieCard } from './MovieCard';
import { useEndPageRestore, usePageSnapshot } from '../hooks/usePageSnapshot';

interface BrowseCategoryPageProps {
  category: BrowseCategoryId;
  onBack: () => void;
  onOpenSearch: (query: string) => void;
  onSelectMedia: (item: MediaSummary) => void;
  onPlayMedia: (item: MediaSummary) => void;
  isInWatchlist: (id: number, type: MediaType) => boolean;
  onToggleWatchlist: (item: MediaSummary) => void;
}

/** What Back restores: the filters and every page of titles loaded (Load More) */
interface BrowseSnapshot {
  mediaFilter: MediaType | 'all';
  sortBy: BrowseSortOption;
  language: 'all' | 'en' | 'hi';
  genres: Genre[];
  selectedGenre: number | null;
  filterText: string;
  items: MediaSummary[];
  page: number;
  totalPages: number;
  totalResults: number;
}

export function BrowseCategoryPage({
  category,
  onBack,
  onOpenSearch,
  onSelectMedia,
  onPlayMedia,
  isInWatchlist,
  onToggleWatchlist,
}: BrowseCategoryPageProps) {
  const meta = BROWSE_CATEGORIES[category];

  const snapshot = usePageSnapshot<BrowseSnapshot>(`browse-${category}`);
  const restored = snapshot.restored;

  const [mediaFilter, setMediaFilter] = useState<MediaType | 'all'>(
    restored?.mediaFilter ?? meta.mediaType
  );
  const [sortBy, setSortBy] = useState<BrowseSortOption>(restored?.sortBy ?? meta.defaultSort);
  const [language, setLanguage] = useState<'all' | 'en' | 'hi'>(
    restored?.language ??
      (meta.fixedLanguage === 'en' || meta.fixedLanguage === 'hi' ? meta.fixedLanguage : 'all')
  );
  const [genres, setGenres] = useState<Genre[]>(restored?.genres ?? []);
  const [selectedGenre, setSelectedGenre] = useState<number | null>(restored?.selectedGenre ?? null);
  const [filterText, setFilterText] = useState(restored?.filterText ?? '');

  const [items, setItems] = useState<MediaSummary[]>(restored?.items ?? []);
  const [page, setPage] = useState(restored?.page ?? 1);
  const [totalPages, setTotalPages] = useState(restored?.totalPages ?? 1);
  const [totalResults, setTotalResults] = useState(restored?.totalResults ?? 0);
  const filterKey = `${category}|${mediaFilter}|${sortBy}|${language}|${selectedGenre}`;
  // The filters the titles on screen are for (they lag behind while new filters load)
  const [itemsKey, setItemsKey] = useState(restored ? filterKey : '');
  const [loading, setLoading] = useState(!restored);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  const loadingMoreRef = useRef(false);
  const gridRef = useRef<HTMLDivElement>(null);
  const loadMoreBtnRef = useRef<HTMLButtonElement>(null);

  const { captureLoadMoreFocus } = useLoadMoreFocus({
    gridRef,
    loadMoreRef: loadMoreBtnRef,
    hasMore: page < totalPages && !filterText.trim(),
    loadingMore,
    itemCount: items.length,
  });

  useEffect(() => {
    if (snapshot.restoring.current) return; // Back: keep the filters as they were
    setMediaFilter(meta.mediaType);
    setSortBy(meta.defaultSort);
    setLanguage(
      meta.fixedLanguage === 'en' || meta.fixedLanguage === 'hi' ? meta.fixedLanguage : 'all'
    );
    setSelectedGenre(null);
    setFilterText('');
  }, [category, meta.defaultSort, meta.fixedLanguage, meta.mediaType]);

  useEffect(() => {
    if (snapshot.restoring.current) return; // Back: the snapshot holds the genres
    if (mediaFilter === 'all') {
      setGenres([]);
      setSelectedGenre(null);
      return;
    }
    let active = true;
    fetchGenres(mediaFilter)
      .then((list) => {
        if (active) setGenres(list);
      })
      .catch(() => {
        if (active) setGenres([]);
      });
    return () => {
      active = false;
    };
  }, [mediaFilter]);

  const loadPage = async (targetPage: number, append: boolean) => {
    if (append) {
      if (loadingMoreRef.current) return;
      loadingMoreRef.current = true;
      setLoadingMore(true);
      setLoadMoreError(null);
    } else {
      loadingMoreRef.current = false;
      setLoading(true);
      setLoadingMore(false);
      setError(null);
      setLoadMoreError(null);
      setErrorCode(null);
    }

    const requestKey = filterKey;
    try {
      const data = await fetchBrowseCategoryPage(category, {
        page: targetPage,
        sortBy,
        genreId: mediaFilter === 'all' ? null : selectedGenre,
        language,
        mediaType: mediaFilter,
      });

      setPage(data.page);
      setTotalPages(data.totalPages);
      setTotalResults(data.totalResults);
      setItemsKey(requestKey);
      setItems((prev) => {
        if (!append) return data.results;
        const seen = new Set(prev.map(mediaIdentityKey));
        return [...prev, ...data.results.filter((m) => !seen.has(mediaIdentityKey(m)))];
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to load category.';
      if (append) {
        setLoadMoreError(message);
      } else {
        setError(message);
        setErrorCode(err instanceof ApiError ? err.code : 'LOAD_ERROR');
      }
    } finally {
      if (append) {
        loadingMoreRef.current = false;
      }
      setLoading(false);
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    if (snapshot.restoring.current) return; // Back: the snapshot already holds the titles
    loadPage(1, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category, mediaFilter, sortBy, language, selectedGenre]);

  useEndPageRestore(snapshot.restoring);

  useEffect(() => {
    if (itemsKey !== filterKey) return; // new filters still loading
    snapshot.save({
      mediaFilter,
      sortBy,
      language,
      genres,
      selectedGenre,
      filterText,
      items,
      page,
      totalPages,
      totalResults,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemsKey, filterKey, genres, filterText, items, page, totalPages, totalResults]);

  // Search box: titles already loaded that match, then the rest of TMDB's catalog for this page
  // (same kind, language and genre), so a title shows up even if it was never loaded here
  const [catalogMatches, setCatalogMatches] = useState<MediaSummary[]>([]);
  const [catalogSearching, setCatalogSearching] = useState(false);
  const [catalogSearchError, setCatalogSearchError] = useState<string | null>(null);
  const searchQuery = filterText.trim();

  useEffect(() => {
    setCatalogMatches([]);
    setCatalogSearchError(null);
    if (searchQuery.length < 2) {
      setCatalogSearching(false);
      return;
    }
    setCatalogSearching(true);
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      searchBrowseCategory(
        category,
        searchQuery,
        {
          mediaType: mediaFilter,
          language,
          genreId: mediaFilter === 'all' ? null : selectedGenre,
        },
        controller.signal
      )
        .then((results) => {
          if (controller.signal.aborted) return;
          setCatalogMatches(results);
        })
        .catch((err) => {
          if (controller.signal.aborted) return;
          setCatalogSearchError(err instanceof Error ? err.message : 'Unable to search titles.');
        })
        .finally(() => {
          if (!controller.signal.aborted) setCatalogSearching(false);
        });
    }, 400);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [category, searchQuery, mediaFilter, language, selectedGenre]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.toLowerCase();
    if (!q) return items;
    const loaded = items.filter(
      (item) => item.title.toLowerCase().includes(q) || item.releaseYear.includes(q)
    );
    const seen = new Set(loaded.map(mediaIdentityKey));
    return [...loaded, ...catalogMatches.filter((item) => !seen.has(mediaIdentityKey(item)))];
  }, [items, searchQuery, catalogMatches]);

  const showTrendingSort =
    meta.fixedOriginCountry === 'PK' ||
    meta.fixedLanguage === 'pa' ||
    meta.fixedLanguage === 'hi' ||
    (meta.defaultSort === 'trending' && !meta.fixedLanguage && selectedGenre === null && language === 'all');

  const sortOptions: Array<{ id: BrowseSortOption; label: string }> = [
    ...(showTrendingSort ? [{ id: 'trending' as const, label: 'Trending' }] : []),
    { id: 'popular', label: 'Popular' },
    { id: 'latest', label: 'Newest First' },
    { id: 'top_rated', label: 'Top Rated' },
  ];

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 pt-20 md:pt-28 pb-16">
      <div data-tv-row="browse-back" className="mb-5">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] px-4 py-2 rounded-lg bg-white/8 hover:bg-white/15 border border-white/10 text-sm font-medium text-zinc-200 inline-flex items-center gap-2 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
        >
          <ArrowLeft className="w-4 h-4 shrink-0" />
          <span>Back</span>
        </button>
      </div>

      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 mb-6">
        <div>
          <h1 className="font-display text-2xl sm:text-4xl font-extrabold tracking-tight text-white">
            {meta.title}
          </h1>
          <p className="mt-1.5 text-sm sm:text-base text-zinc-400 max-w-3xl">{meta.subtitle}</p>
        </div>

        <div
          data-tv-row="browse-sort"
          className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#121217] border border-white/10 self-start lg:self-auto"
        >
          {sortOptions.map((tab) => {
            const active = sortBy === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSortBy(tab.id)}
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

      {/* Filter Toolbar: Media Type (mixed categories), Language (when not locked) + Quick Title Filter */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-5">
        <div className="flex flex-wrap items-center gap-2.5">
          {meta.mediaType === 'all' && (
            <div
              data-tv-row="browse-media-type"
              className="flex items-center gap-1 p-1 rounded-xl bg-[#121217] border border-white/10"
            >
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'movie', label: 'Movies' },
                  { id: 'tv', label: 'TV Series' },
                ] as const
              ).map((opt) => {
                const active = mediaFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setMediaFilter(opt.id);
                      setSelectedGenre(null);
                    }}
                    className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active ? 'bg-[#E50914] text-white' : 'text-zinc-300 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          )}

          {!meta.fixedLanguage && !meta.fixedOriginCountry ? (
            <div
              data-tv-row="browse-language"
              className="flex items-center gap-1.5 p-1 rounded-xl bg-[#121217] border border-white/10"
            >
              {(
                [
                  { id: 'all', label: 'All Languages' },
                  { id: 'en', label: 'English' },
                  { id: 'hi', label: 'Hindi-Language' },
                ] as const
              ).map((opt) => {
                const active = language === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setLanguage(opt.id)}
                    className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active ? 'bg-white text-black font-semibold' : 'text-zinc-300 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-xs sm:text-sm text-zinc-400 tabular-nums">
              {meta.fixedOriginCountry === 'PK' ? (
                <>
                  Origin:{' '}
                  <span className="text-zinc-200 font-medium">Pakistan (PK)</span> · Original language:{' '}
                  <span className="text-zinc-200 font-medium">Urdu (ur)</span>
                </>
              ) : (
                <>
                  Filtered by original language:{' '}
                  <span className="text-zinc-200 font-medium">
                    {meta.fixedLanguage === 'hi'
                      ? 'Hindi (hi)'
                      : meta.fixedLanguage === 'pa'
                        ? 'Punjabi (pa) · India & Pakistan'
                        : 'English (en)'}
                  </span>
                </>
              )}
            </p>
          )}
        </div>

        <div className="relative w-full md:w-80">
          <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder={`Search ${meta.title}…`}
            aria-label={`Search ${meta.title}`}
            className="w-full h-11 pl-10 pr-10 rounded-xl bg-[#121217] border border-white/12 focus:border-[#E50914] text-sm text-white placeholder:text-zinc-500 focus:outline-none transition-colors"
          />
          {filterText && (
            <button
              type="button"
              onClick={() => setFilterText('')}
              aria-label="Clear filter"
              className="w-8 h-8 rounded-lg hover:bg-white/10 text-zinc-400 hover:text-white flex items-center justify-center absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Genre Chips */}
      {genres.length > 0 && (
        <div
          data-tv-row="browse-genres"
          className="flex items-center gap-2 overflow-x-auto no-scrollbar py-2.5 px-2 -mx-2 mb-4"
        >
          <button
            type="button"
            onClick={() => setSelectedGenre(null)}
            className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              selectedGenre === null
                ? 'bg-white text-black font-semibold'
                : 'bg-[#121217] hover:bg-[#1B1B23] text-zinc-300 border border-white/10'
            }`}
          >
            {meta.fixedOriginCountry === 'PK' ? 'All Dramas' : 'All Genres'}
          </button>
          {genres.map((genre) => {
            const active = selectedGenre === genre.id;
            return (
              <button
                key={genre.id}
                type="button"
                onClick={() => setSelectedGenre(genre.id)}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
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
      )}

      {loading && <GridSkeleton count={18} />}

      {!loading && error && (
        errorCode === 'TMDB_KEY_MISSING' || errorCode === 'TMDB_KEY_INVALID' ? (
          <TmdbSetupNotice onRetry={() => loadPage(1, false)} />
        ) : (
          <ErrorNotice
            title={`Unable to load ${meta.title}`}
            message={error}
            onRetry={() => loadPage(1, false)}
          />
        )
      )}

      {!loading && !error && filteredItems.length === 0 && searchQuery && catalogSearching && (
        <p className="py-10 text-center text-sm text-zinc-400" role="status">
          Searching {meta.title} for &ldquo;{searchQuery}&rdquo;…
        </p>
      )}

      {!loading && !error && filteredItems.length === 0 && !(searchQuery && catalogSearching) && (
        <EmptyState
          title="No matching titles found"
          description={
            filterText.trim()
              ? catalogSearchError
                ? `Could not search right now (${catalogSearchError}). Try again, or search everything instead.`
                : `Nothing in ${meta.title} matched "${filterText.trim()}". Search everything to include other languages.`
              : 'No titles matched these filters. Try clearing your genre or language filter.'
          }
          actionLabel={filterText.trim() ? 'Search Full Catalog' : 'Reset Filters'}
          onAction={() => {
            if (filterText.trim()) {
              onOpenSearch(filterText.trim());
            } else {
              setSelectedGenre(null);
              if (!meta.fixedLanguage && !meta.fixedOriginCountry) setLanguage('all');
              setSortBy(meta.defaultSort);
            }
          }}
        />
      )}

      {!loading && !error && filteredItems.length > 0 && (
        <>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm text-zinc-400 tabular-nums">
            {searchQuery ? (
              <span role="status">
                {filteredItems.length} {filteredItems.length === 1 ? 'title' : 'titles'} in {meta.title}{' '}
                matching &ldquo;{searchQuery}&rdquo;
                {catalogSearching ? ' · searching…' : ''}
              </span>
            ) : (
              <span>
                Showing {filteredItems.length}
                {totalResults > 0 ? ` of ${totalResults.toLocaleString()}` : ''} titles · Page{' '}
                {page} of {Math.max(1, totalPages)}
              </span>
            )}
            {filterText.trim() && (
              <button
                type="button"
                onClick={() => onOpenSearch(filterText.trim())}
                className="text-xs sm:text-sm font-medium text-[#E50914] hover:underline cursor-pointer"
              >
                Search &ldquo;{filterText.trim()}&rdquo; in all languages
              </button>
            )}
          </div>

          <div
            ref={gridRef}
            className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5"
          >
            {filteredItems.map((item, index) => (
              <MovieCard
                key={`${item.mediaType}-${item.id}`}
                id={item.id}
                mediaType={item.mediaType}
                title={item.title}
                posterPath={item.posterPath}
                releaseYear={item.releaseYear}
                voteAverage={item.voteAverage}
                inWatchlist={isInWatchlist(item.id, item.mediaType)}
                onSelect={() => onSelectMedia(item)}
                onPlay={() => onPlayMedia(item)}
                onToggleWatchlist={() => onToggleWatchlist(item)}
                fluid
                autoFocusTv={index === 0}
              />
            ))}
          </div>

          {page < totalPages && !filterText.trim() && (
            <div className="mt-10 flex flex-col items-center gap-3 [overflow-anchor:none]">
              {loadMoreError && (
                <p role="alert" className="text-xs sm:text-sm text-red-400 text-center">
                  {loadMoreError}
                </p>
              )}
              <button
                ref={loadMoreBtnRef}
                type="button"
                data-tv-focus-key="browse-load-more"
                aria-disabled={loadingMore}
                aria-busy={loadingMore}
                onClick={() => {
                  if (loadingMoreRef.current || loadingMore) return;
                  captureLoadMoreFocus();
                  void loadPage(page + 1, true);
                }}
                className={`min-h-[44px] px-6 py-2.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/12 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] ${
                  loadingMore ? 'opacity-50 cursor-wait' : 'cursor-pointer'
                }`}
              >
                {loadingMore && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>
                  {loadingMore ? 'Loading more...' : loadMoreError ? 'Retry Load More' : 'Load More'}
                </span>
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
