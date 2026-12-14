import { Loader2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLoadMoreFocus } from '../hooks/useLoadMoreFocus';
import { useEndPageRestore, usePageSnapshot } from '../hooks/usePageSnapshot';
import {
  ApiError,
  discoverMedia,
  fetchGenres,
  fetchMoviesCategory,
  fetchTvCategory,
  getTodayIsoDate,
} from '../services/tmdb';
import type { Genre, MediaSummary, MediaType } from '../types/media';
import { EmptyState, ErrorNotice, GridSkeleton, TmdbSetupNotice } from './FeedbackStates';
import { MovieCard } from './MovieCard';

interface CatalogPageProps {
  mediaType: MediaType;
  onSelectMedia: (item: MediaSummary) => void;
  onPlayMedia: (item: MediaSummary) => void;
  isInWatchlist: (id: number, type: MediaType) => boolean;
  onToggleWatchlist: (item: MediaSummary) => void;
}

type SortTab = 'popular' | 'top_rated' | 'latest';
type LanguageFilter = 'all' | 'en' | 'hi';

/** What Back restores: the filters and every page of titles loaded (Load More) */
interface CatalogSnapshot {
  genres: Genre[];
  selectedGenre: number | null;
  sortTab: SortTab;
  languageFilter: LanguageFilter;
  items: MediaSummary[];
  page: number;
  totalPages: number;
}

export function CatalogPage({
  mediaType,
  onSelectMedia,
  onPlayMedia,
  isInWatchlist,
  onToggleWatchlist,
}: CatalogPageProps) {
  const snapshot = usePageSnapshot<CatalogSnapshot>(`catalog-${mediaType}`);
  const restored = snapshot.restored;
  const [genres, setGenres] = useState<Genre[]>(restored?.genres ?? []);
  const [selectedGenre, setSelectedGenre] = useState<number | null>(restored?.selectedGenre ?? null);
  const [sortTab, setSortTab] = useState<SortTab>(restored?.sortTab ?? 'popular');
  const [languageFilter, setLanguageFilter] = useState<LanguageFilter>(
    restored?.languageFilter ?? 'all'
  );

  const [items, setItems] = useState<MediaSummary[]>(restored?.items ?? []);
  const [page, setPage] = useState(restored?.page ?? 1);
  const [totalPages, setTotalPages] = useState(restored?.totalPages ?? 1);
  const filterKey = `${mediaType}|${selectedGenre}|${sortTab}|${languageFilter}`;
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
    hasMore: page < totalPages,
    loadingMore,
    itemCount: items.length,
  });

  useEffect(() => {
    if (snapshot.restoring.current) return; // Back: keep the filters as they were
    setSelectedGenre(null);
    setSortTab('popular');
    setLanguageFilter('all');
    fetchGenres(mediaType)
      .then((list) => setGenres(list))
      .catch(() => setGenres([]));
  }, [mediaType]);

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
      let data;
      if (selectedGenre !== null || languageFilter !== 'all') {
        const sortBy =
          sortTab === 'top_rated'
            ? 'vote_average.desc'
            : sortTab === 'latest'
              ? mediaType === 'movie'
                ? 'primary_release_date.desc'
                : 'first_air_date.desc'
              : 'popularity.desc';
        data = await discoverMedia(mediaType, {
          page: targetPage,
          genreId: selectedGenre,
          originalLanguage: languageFilter,
          sortBy,
          dateLte: sortTab === 'latest' || languageFilter !== 'all' ? getTodayIsoDate() : undefined,
          minVotes:
            sortTab === 'top_rated'
              ? languageFilter === 'hi'
                ? 35
                : 150
              : sortTab === 'latest'
                ? languageFilter === 'hi'
                  ? 3
                  : 10
                : undefined,
        });
      } else if (mediaType === 'movie') {
        const category =
          sortTab === 'top_rated'
            ? 'top_rated'
            : sortTab === 'latest'
              ? 'now_playing'
              : 'popular';
        data = await fetchMoviesCategory(category, targetPage);
      } else {
        const category =
          sortTab === 'top_rated'
            ? 'top_rated'
            : sortTab === 'latest'
              ? 'on_the_air'
              : 'popular';
        data = await fetchTvCategory(category, targetPage);
      }

      setPage(data.page);
      setTotalPages(data.totalPages);
      setItemsKey(requestKey);
      setItems((prev) => {
        if (!append) return data.results;
        const seen = new Set(prev.map((m) => m.id));
        return [...prev, ...data.results.filter((m) => !seen.has(m.id))];
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to load catalog.';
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
  }, [mediaType, selectedGenre, sortTab, languageFilter]);

  useEndPageRestore(snapshot.restoring);

  useEffect(() => {
    if (itemsKey !== filterKey) return; // new filters still loading
    snapshot.save({ genres, selectedGenre, sortTab, languageFilter, items, page, totalPages });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemsKey, filterKey, genres, items, page, totalPages]);

  const title = mediaType === 'movie' ? 'Movies' : 'TV Shows';
  const subtitle =
    mediaType === 'movie'
      ? 'Explore popular, critically acclaimed, and original-language films.'
      : 'Browse trending series, acclaimed dramas, and currently airing shows.';

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 pt-20 md:pt-28 pb-12">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-5">
        <div>
          <h1 className="font-display text-2xl sm:text-4xl font-extrabold tracking-tight text-white">
            {title}
          </h1>
          <p className="mt-1.5 text-sm sm:text-base text-zinc-400">{subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-3 self-start md:self-auto">
          <div
            data-tv-row="catalog-language"
            className="flex items-center gap-1 p-1 rounded-xl bg-[#121217] border border-white/10"
          >
            {(
              [
                { id: 'all', label: 'All Languages' },
                { id: 'en', label: 'English' },
                { id: 'hi', label: 'Hindi-Language' },
              ] as const
            ).map((lang) => {
              const active = languageFilter === lang.id;
              return (
                <button
                  key={lang.id}
                  type="button"
                  onClick={() => setLanguageFilter(lang.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active ? 'bg-white text-black font-semibold' : 'text-zinc-300 hover:text-white'
                  }`}
                >
                  {lang.label}
                </button>
              );
            })}
          </div>

          <div
            data-tv-row="catalog-sort"
            className="flex items-center gap-1 p-1 rounded-xl bg-[#121217] border border-white/10"
          >
            {(
              [
                { id: 'popular', label: 'Popular' },
                { id: 'top_rated', label: 'Top Rated' },
                { id: 'latest', label: mediaType === 'movie' ? 'Newest' : 'On The Air' },
              ] as const
            ).map((tab) => {
              const active = sortTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-tv-autofocus={tab.id === 'popular' ? 'true' : undefined}
                  onClick={() => setSortTab(tab.id)}
                  className={`px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active ? 'bg-[#E50914] text-white' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Genre Filter Bar */}
      {genres.length > 0 && (
        <div
          data-tv-row="catalog-genres"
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
            All Genres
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
            title={`Unable to load ${title.toLowerCase()}`}
            message={error}
            onRetry={() => loadPage(1, false)}
          />
        )
      )}

      {!loading && !error && items.length === 0 && (
        <EmptyState
          title="No matching titles found"
          description="Try clearing your genre filter or switching to Popular."
          actionLabel="Reset Filters"
          onAction={() => {
            setSelectedGenre(null);
            setSortTab('popular');
          }}
        />
      )}

      {!loading && !error && items.length > 0 && (
        <>
          <div
            ref={gridRef}
            className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5"
          >
            {items.map((item) => (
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
              />
            ))}
          </div>

          {page < totalPages && (
            <div className="mt-10 flex flex-col items-center gap-3 [overflow-anchor:none]">
              {loadMoreError && (
                <p role="alert" className="text-xs sm:text-sm text-red-400 text-center">
                  {loadMoreError}
                </p>
              )}
              <button
                ref={loadMoreBtnRef}
                type="button"
                data-tv-focus-key="catalog-load-more"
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
