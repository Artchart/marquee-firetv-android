import { Loader2, Search as SearchIcon, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useSearch } from '../hooks/useSearch';
import type { MediaSummary, MediaType } from '../types/media';
import { EmptyState, ErrorNotice, GridSkeleton, TmdbSetupNotice } from './FeedbackStates';
import { MovieCard } from './MovieCard';

interface SearchBarProps {
  query: string;
  onQueryChange: (q: string) => void;
  onSelectMedia: (item: MediaSummary) => void;
  onPlayMedia: (item: MediaSummary) => void;
  isInWatchlist: (id: number, type: MediaType) => boolean;
  onToggleWatchlist: (item: MediaSummary) => void;
}

export function SearchBar({
  query,
  onQueryChange,
  onSelectMedia,
  onPlayMedia,
  isInWatchlist,
  onToggleWatchlist,
}: SearchBarProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const {
    results,
    loading,
    loadingMore,
    error,
    errorCode,
    totalResults,
    hasSearched,
    loadMore,
    canLoadMore,
  } = useSearch(query, 350);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 pt-20 md:pt-28 pb-12">
      <div className="max-w-3xl">
        <h1 className="font-display text-2xl sm:text-4xl font-extrabold tracking-tight text-white">
          Search Movies &amp; TV Shows
        </h1>
        <p className="mt-1.5 text-sm sm:text-base text-zinc-400">
          Find films, limited series, and documentaries across the TMDB catalog.
        </p>

        <div className="relative mt-6">
          <SearchIcon className="w-5 h-5 text-zinc-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={inputRef}
            type="search"
            data-tv-autofocus="true"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="Search by title, e.g. Dune, Severance, Interstellar..."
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

      <div className="mt-8">
        {!query.trim() && (
          <EmptyState
            icon={<SearchIcon className="w-6 h-6" />}
            title="Start typing to search"
            description="Results appear automatically as you type. Click any movie or series to view details, seasons, and stream."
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

        {query.trim() && !loading && !error && results.length > 0 && (
          <>
            <div className="flex items-center justify-between mb-5">
              <p className="text-sm text-zinc-400 tabular-nums">
                Showing {results.length} of {totalResults.toLocaleString()} results for{' '}
                <span className="text-white font-medium">&ldquo;{query.trim()}&rdquo;</span>
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
              {results.map((item) => (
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

            {canLoadMore && (
              <div className="mt-10 flex justify-center">
                <button
                  type="button"
                  onClick={loadMore}
                  disabled={loadingMore}
                  className="min-h-[44px] px-6 py-2.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/12 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {loadingMore && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{loadingMore ? 'Loading more...' : 'Load More Results'}</span>
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
