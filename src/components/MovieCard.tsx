import { Bookmark, Check, Film, Play, Tv } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { HOLD_MENU_EVENT } from '../hooks/useTvNavigation';
import { getPosterUrl } from '../services/tmdb';
import { useCardMenu } from './CardQuickMenu';
import type { MediaType } from '../types/media';

interface MovieCardProps {
  id: number;
  mediaType: MediaType;
  title: string;
  posterPath: string | null;
  releaseYear?: string;
  voteAverage?: number;
  progressPercentage?: number;
  subtitleOverride?: string;
  secondaryMeta?: string;
  inWatchlist?: boolean;
  onSelect: () => void;
  onToggleWatchlist?: () => void;
  onPlay?: () => void;
  fluid?: boolean;
  focusKey?: string;
  autoFocusTv?: boolean;
}

export function MovieCard({
  id,
  mediaType,
  title,
  posterPath,
  releaseYear,
  voteAverage,
  progressPercentage,
  subtitleOverride,
  secondaryMeta,
  inWatchlist,
  onSelect,
  onToggleWatchlist,
  onPlay,
  fluid = false,
  focusKey,
  autoFocusTv = false,
}: MovieCardProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const posterUrl = !imgFailed ? getPosterUrl(posterPath, 'w342') : null;
  const hasProgress = typeof progressPercentage === 'number' && progressPercentage > 0;
  const formattedRating =
    typeof voteAverage === 'number' && voteAverage > 0 ? voteAverage.toFixed(1) : null;
  const resolvedFocusKey = focusKey ?? `card-${mediaType}-${id}`;

  // Holding OK (remote), a long press or a right-click: the quick menu
  const openCardMenu = useCardMenu();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuTargetRef = useRef({ id, mediaType, title, posterPath, releaseYear, voteAverage });
  menuTargetRef.current = { id, mediaType, title, posterPath, releaseYear, voteAverage };
  useEffect(() => {
    const el = buttonRef.current;
    if (!el || !openCardMenu) return;
    const onHold = (e: Event) =>
      openCardMenu(menuTargetRef.current, el, {
        okStillDown: Boolean((e as CustomEvent<{ okStillDown?: boolean }>).detail?.okStillDown),
      });
    el.addEventListener(HOLD_MENU_EVENT, onHold);
    return () => el.removeEventListener(HOLD_MENU_EVENT, onHold);
  }, [openCardMenu]);

  return (
    <article
      className={`tv-poster-card group relative flex flex-col ${
        fluid
          ? 'tv-poster-card--fluid w-full'
          : 'w-[144px] sm:w-[168px] md:w-[188px] lg:w-[202px] shrink-0 snap-start'
      }`}
    >
      <div
        data-tv-card="true"
        className="tv-poster-card-frame relative aspect-[2/3] w-full rounded-xl overflow-hidden bg-[#141418] border border-white/8 transition-transform duration-200 ease-out group-hover:scale-[1.03] group-focus-within:scale-[1.04]"
      >
        <button
          ref={buttonRef}
          type="button"
          onClick={onSelect}
          onContextMenu={
            openCardMenu
              ? (e) => {
                  e.preventDefault();
                  openCardMenu(menuTargetRef.current, e.currentTarget);
                }
              : undefined
          }
          data-tv-hold-menu={openCardMenu ? 'true' : undefined}
          data-tv-focus-key={resolvedFocusKey}
          data-tv-autofocus={autoFocusTv ? 'true' : undefined}
          aria-label={`Open ${title}`}
          className="w-full h-full block text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
        >
          {posterUrl ? (
            <img
              src={posterUrl}
              alt={`${title} poster`}
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center bg-gradient-to-br from-[#1C1C22] via-[#121216] to-[#0A0A0D]">
              {mediaType === 'tv' ? (
                <Tv className="w-8 h-8 text-zinc-500 mb-2" />
              ) : (
                <Film className="w-8 h-8 text-zinc-500 mb-2" />
              )}
              <span className="text-xs font-medium text-zinc-300 line-clamp-3">{title}</span>
            </div>
          )}

          {/* Hover / Remote Focus Scrim */}
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-transparent opacity-0 group-hover:opacity-100 group-focus-within:opacity-80 transition-opacity duration-200 pointer-events-none"
          />
        </button>

        {/* Quick Desktop Hover Actions + Remote Play/Pause Target */}
        {(onPlay || onToggleWatchlist) && (
          <div className="tv-card-quick-actions hidden md:flex items-center gap-2 absolute bottom-3 left-3 right-3 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-200 z-10">
            {onPlay && (
              <button
                type="button"
                tabIndex={-1}
                data-tv-skip="true"
                data-tv-quick-play="true"
                onClick={(e) => {
                  e.stopPropagation();
                  onPlay();
                }}
                aria-label={`Play ${title}`}
                className="tv-card-quick-play flex-1 h-9 px-3 rounded-lg bg-[#E50914] hover:bg-[#F40A17] text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Play</span>
              </button>
            )}
            {onToggleWatchlist && (
              <button
                type="button"
                tabIndex={-1}
                data-tv-skip="true"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleWatchlist();
                }}
                aria-label={inWatchlist ? `Remove ${title} from My List` : `Add ${title} to My List`}
                className="tv-card-quick-bookmark w-9 h-9 rounded-lg bg-[#141418]/90 hover:bg-[#1F1F26] border border-white/15 text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
              >
                {inWatchlist ? <Check className="w-4 h-4 text-[#E50914]" /> : <Bookmark className="w-4 h-4" />}
              </button>
            )}
          </div>
        )}

        {/* Continue Watching Progress Bar */}
        {hasProgress && (
          <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/20 z-20" aria-label={`${Math.round(progressPercentage)}% watched`}>
            <div
              className="h-full bg-[#E50914]"
              style={{ width: `${Math.max(4, Math.min(100, progressPercentage))}%` }}
            />
          </div>
        )}
      </div>

      {/* Unboxed Clean Card Metadata */}
      <button
        type="button"
        tabIndex={-1}
        data-tv-skip="true"
        onClick={onSelect}
        className="tv-card-meta mt-2.5 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] rounded-sm"
      >
        <h3 className="tv-card-title text-sm font-semibold text-zinc-100 group-hover:text-white transition-colors truncate">
          {title}
        </h3>
        <div className="tv-card-subline mt-0.5 flex items-center gap-1.5 text-xs text-zinc-400 tabular-nums truncate">
          {subtitleOverride ? (
            <span className="truncate">{subtitleOverride}</span>
          ) : (
            <>
              <span>{releaseYear || 'TBA'}</span>
              <span aria-hidden="true">·</span>
              <span>{mediaType === 'tv' ? 'Series' : 'Film'}</span>
              {formattedRating && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{formattedRating}</span>
                </>
              )}
            </>
          )}
        </div>
        {secondaryMeta && (
          <p className="tv-card-secondary mt-0.5 text-[11px] text-zinc-500 truncate">{secondaryMeta}</p>
        )}
      </button>
    </article>
  );
}
