import { Bookmark } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { MediaType, WatchlistItem } from '../types/media';
import { EmptyState } from './FeedbackStates';
import { MovieCard } from './MovieCard';

interface WatchlistProps {
  items: WatchlistItem[];
  onSelect: (id: number, type: MediaType) => void;
  onPlay: (id: number, type: MediaType) => void;
  onRemove: (id: number, type: MediaType) => void;
  onBrowseHome: () => void;
}

export function Watchlist({
  items,
  onSelect,
  onPlay,
  onRemove,
  onBrowseHome,
}: WatchlistProps) {
  const [filter, setFilter] = useState<'all' | MediaType>('all');

  const filtered = useMemo(() => {
    if (filter === 'all') return items;
    return items.filter((item) => item.type === filter);
  }, [items, filter]);

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 pt-20 md:pt-28 pb-12">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
        <div>
          <h1 className="font-display text-2xl sm:text-4xl font-extrabold tracking-tight text-white">
            My List
          </h1>
          <p className="mt-1.5 text-sm sm:text-base text-zinc-400">
            Movies and series saved in this browser for quick access.
          </p>
        </div>

        {items.length > 0 && (
          <div
            data-tv-row="watchlist-filter"
            className="flex items-center gap-1 p-1 rounded-xl bg-[#121217] border border-white/10 self-start sm:self-auto"
          >
            {(['all', 'movie', 'tv'] as const).map((tab) => {
              const label = tab === 'all' ? 'All' : tab === 'movie' ? 'Movies' : 'TV Shows';
              const active = filter === tab;
              return (
                <button
                  key={tab}
                  type="button"
                  data-tv-autofocus={tab === 'all' ? 'true' : undefined}
                  onClick={() => setFilter(tab)}
                  className={`px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active ? 'bg-[#E50914] text-white' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {items.length === 0 ? (
        <EmptyState
          icon={<Bookmark className="w-6 h-6" />}
          title="Your watchlist is empty"
          description="Save movies and TV shows from anywhere in the catalog to build your personal queue."
          actionLabel="Browse Catalog"
          onAction={onBrowseHome}
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Bookmark className="w-6 h-6" />}
          title={`No ${filter === 'movie' ? 'movies' : 'TV shows'} in My List`}
          description="Try switching the filter tab or adding more titles from the catalog."
          actionLabel="Show All Saved"
          onAction={() => setFilter('all')}
        />
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
          {filtered.map((item) => (
            <MovieCard
              key={`${item.type}-${item.tmdbId}`}
              id={item.tmdbId}
              mediaType={item.type}
              title={item.title}
              posterPath={item.posterPath}
              releaseYear={item.releaseYear}
              voteAverage={item.voteAverage}
              inWatchlist={true}
              onSelect={() => onSelect(item.tmdbId, item.type)}
              onPlay={() => onPlay(item.tmdbId, item.type)}
              onToggleWatchlist={() => onRemove(item.tmdbId, item.type)}
              fluid
            />
          ))}
        </div>
      )}
    </div>
  );
}
