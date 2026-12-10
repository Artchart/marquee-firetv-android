import { Clock, Info, Play, RotateCcw, Trash2 } from 'lucide-react';
import type { MediaType, WatchProgressItem } from '../types/media';
import {
  formatPlaybackTime,
  hasResumableMovieProgress,
  isMovieCompleted,
} from '../utils/watchProgress';
import { EmptyState } from './FeedbackStates';
import { MovieCard } from './MovieCard';

interface ContinueWatchingProps {
  continueItems: WatchProgressItem[];
  allHistoryItems: WatchProgressItem[];
  onResumeItem: (item: WatchProgressItem) => void;
  onStartFromBeginning?: (item: WatchProgressItem) => void;
  onOpenDetails: (id: number, type: MediaType) => void;
  onRemoveItem: (id: number, type: MediaType) => void;
  onClearHistory: () => void;
  onBrowseHome: () => void;
}

export function ContinueWatching({
  continueItems,
  allHistoryItems,
  onResumeItem,
  onStartFromBeginning,
  onOpenDetails,
  onRemoveItem,
  onClearHistory,
  onBrowseHome,
}: ContinueWatchingProps) {
  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 pt-20 md:pt-28 pb-12">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
        <div>
          <h1 className="font-display text-2xl sm:text-4xl font-extrabold tracking-tight text-white">
            Continue Watching
          </h1>
          <p className="mt-1.5 text-sm sm:text-base text-zinc-400">
            Pick up movies and series right where you left off. Progress syncs automatically with supported players.
          </p>
        </div>

        {allHistoryItems.length > 0 && (
          <button
            type="button"
            onClick={onClearHistory}
            data-tv-autofocus={continueItems.length === 0 ? 'true' : undefined}
            className="min-h-[40px] px-4 py-2 rounded-lg bg-white/8 hover:bg-white/15 border border-white/10 text-zinc-300 hover:text-white text-xs sm:text-sm font-medium inline-flex items-center gap-2 transition-colors self-start sm:self-auto whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
            <span>Clear Watch History</span>
          </button>
        )}
      </div>

      {allHistoryItems.length === 0 ? (
        <EmptyState
          icon={<Clock className="w-6 h-6" />}
          title="Nothing in your watch history yet"
          description="Movies and episodes you stream will appear here automatically with playback progress saved in your browser."
          actionLabel="Explore Catalog"
          onAction={onBrowseHome}
        />
      ) : (
        <div className="space-y-12">
          {continueItems.length > 0 && (
            <section>
              <h2 className="font-display text-lg sm:text-xl font-bold text-white mb-4">
                In Progress
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
                {continueItems.map((item, idx) => {
                  const subtitle =
                    item.type === 'tv' && item.lastWatchedSeason && item.lastWatchedEpisode
                      ? `Season ${item.lastWatchedSeason} · Episode ${item.lastWatchedEpisode}`
                      : item.releaseYear || 'Movie';
                  const hasTimestamps = item.watchedDuration > 0 && item.totalDuration > 0;
                  const movieResumable = item.type === 'movie' && hasResumableMovieProgress(item);
                  const pctWidth =
                    item.progressPercentage > 0
                      ? Math.max(2, Math.min(100, item.progressPercentage))
                      : 0;

                  return (
                    <article
                      key={`${item.type}-${item.tmdbId}`}
                      className="rounded-xl bg-[#111116] border border-white/8 p-4 flex flex-col justify-between gap-4 hover:border-white/18 transition-colors"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-[#E50914] mb-1">
                            {item.type === 'tv' ? 'TV Series' : 'Movie'}
                          </p>
                          <h3 className="font-display text-base sm:text-lg font-bold text-white truncate">
                            {item.title}
                          </h3>
                          <p className="text-xs sm:text-sm text-zinc-400 mt-0.5 tabular-nums">
                            {subtitle}
                            {hasTimestamps
                              ? ` · ${formatPlaybackTime(item.watchedDuration)} / ${formatPlaybackTime(
                                  item.totalDuration
                                )} · ${Math.round(item.progressPercentage)}%`
                              : item.progressPercentage > 0
                                ? ` · ${Math.round(item.progressPercentage)}%`
                                : ''}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => onRemoveItem(item.tmdbId, item.type)}
                          aria-label={`Remove ${item.title} from history`}
                          className="w-9 h-9 rounded-lg hover:bg-white/10 text-zinc-400 hover:text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>

                      <div>
                        <div className="h-1.5 rounded-full bg-white/12 overflow-hidden mb-3">
                          {pctWidth > 0 && (
                            <div
                              className="h-full bg-[#E50914]"
                              style={{ width: `${pctWidth}%` }}
                            />
                          )}
                        </div>

                        <div
                          data-tv-row={`cw-actions-${item.type}-${item.tmdbId}`}
                          className="flex flex-wrap items-center gap-2"
                        >
                          <button
                            type="button"
                            data-tv-autofocus={idx === 0 ? 'true' : undefined}
                            onClick={() => onResumeItem(item)}
                            className="flex-1 min-h-[40px] px-3.5 py-2 rounded-lg bg-[#E50914] hover:bg-[#F40A17] text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
                          >
                            <Play className="w-3.5 h-3.5 fill-current" />
                            <span>
                              {item.type === 'tv' && item.lastWatchedSeason && item.lastWatchedEpisode
                                ? `Open S${item.lastWatchedSeason} E${item.lastWatchedEpisode}`
                                : movieResumable
                                  ? `Resume ${formatPlaybackTime(item.watchedDuration)}`
                                  : 'Open Movie'}
                            </span>
                          </button>

                          {item.type === 'movie' && onStartFromBeginning && (
                            <button
                              type="button"
                              onClick={() => onStartFromBeginning(item)}
                              aria-label={`Start ${item.title} from beginning`}
                              className="min-h-[40px] px-3 py-2 rounded-lg bg-white/8 hover:bg-white/15 border border-white/10 text-zinc-200 text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Start Over</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => onOpenDetails(item.tmdbId, item.type)}
                            aria-label={`View details for ${item.title}`}
                            className="min-h-[40px] px-3 py-2 rounded-lg bg-white/8 hover:bg-white/15 border border-white/10 text-zinc-200 text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
                          >
                            <Info className="w-4 h-4" />
                            <span>Details</span>
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          <section>
            <h2 className="font-display text-lg sm:text-xl font-bold text-white mb-4">
              Recently Watched
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
              {allHistoryItems.map((item) => {
                const completedMovie = item.type === 'movie' && isMovieCompleted(item);
                const resumableMovie = item.type === 'movie' && hasResumableMovieProgress(item);
                const subtitle =
                  item.type === 'tv' && item.lastWatchedSeason && item.lastWatchedEpisode
                    ? `S${item.lastWatchedSeason} E${item.lastWatchedEpisode}${
                        item.progressPercentage > 0
                          ? ` · ${Math.round(item.progressPercentage)}%`
                          : ''
                      }`
                    : completedMovie
                      ? `${item.releaseYear ? `${item.releaseYear} · ` : ''}Completed`
                      : resumableMovie
                        ? `${formatPlaybackTime(item.watchedDuration)} · ${Math.round(
                            item.progressPercentage
                          )}%`
                        : item.progressPercentage > 0
                          ? `${item.releaseYear ? `${item.releaseYear} · ` : ''}${Math.round(
                              item.progressPercentage
                            )}%`
                          : item.releaseYear || 'Watched';

                return (
                  <MovieCard
                    key={`hist-${item.type}-${item.tmdbId}`}
                    id={item.tmdbId}
                    mediaType={item.type}
                    title={item.title}
                    posterPath={item.posterPath}
                    releaseYear={item.releaseYear}
                    progressPercentage={item.progressPercentage}
                    subtitleOverride={subtitle}
                    onSelect={() => onResumeItem(item)}
                    onPlay={() =>
                      completedMovie && onStartFromBeginning
                        ? onStartFromBeginning(item)
                        : onResumeItem(item)
                    }
                    fluid
                  />
                );
              })}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
