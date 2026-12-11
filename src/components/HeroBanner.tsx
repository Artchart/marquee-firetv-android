import { Bookmark, Check, ChevronLeft, ChevronRight, Info, Play } from 'lucide-react';
import { useState } from 'react';
import { getBackdropUrl } from '../services/tmdb';
import type { MediaSummary } from '../types/media';

interface HeroBannerProps {
  items: MediaSummary[];
  genreNamesByType?: {
    movie: Record<number, string>;
    tv: Record<number, string>;
  };
  onPlay: (item: MediaSummary) => void;
  onDetails: (item: MediaSummary) => void;
  isInWatchlist: (id: number, type: MediaSummary['mediaType']) => boolean;
  onToggleWatchlist: (item: MediaSummary) => void;
}

export function HeroBanner({
  items,
  genreNamesByType,
  onPlay,
  onDetails,
  isInWatchlist,
  onToggleWatchlist,
}: HeroBannerProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [backdropFailed, setBackdropFailed] = useState<Record<number, boolean>>({});

  if (items.length === 0) return null;

  const safeIndex = activeIndex % items.length;
  const current = items[safeIndex];
  const backdropUrl = !backdropFailed[current.id]
    ? getBackdropUrl(current.backdropPath, 'w1280')
    : null;
  const saved = isInWatchlist(current.id, current.mediaType);

  const genreMap =
    current.mediaType === 'tv' ? genreNamesByType?.tv : genreNamesByType?.movie;
  const resolvedGenres = (current.genreIds || [])
    .map((gid) => genreMap?.[gid])
    .filter((name): name is string => Boolean(name))
    .slice(0, 3);

  const handlePrev = () => {
    setActiveIndex((prev) => (prev - 1 + items.length) % items.length);
  };

  const handleNext = () => {
    setActiveIndex((prev) => (prev + 1) % items.length);
  };

  return (
    <section
      aria-label="Featured title"
      className="tv-hero relative w-full min-h-[540px] sm:min-h-[580px] lg:min-h-[650px] flex items-end overflow-hidden bg-[#0A0A0D]"
    >
      {/* Backdrop Photography */}
      {backdropUrl ? (
        <img
          key={current.id}
          src={backdropUrl}
          alt={`${current.title} backdrop`}
          referrerPolicy="no-referrer"
          onError={() => setBackdropFailed((prev) => ({ ...prev, [current.id]: true }))}
          className="tv-hero-backdrop absolute inset-0 w-full h-full object-cover object-center transition-opacity duration-300"
        />
      ) : (
        <div className="absolute inset-0 bg-gradient-to-br from-[#1C1214] via-[#0E0E12] to-[#08080A]" />
      )}

      {/* Measured Contrast Scrims */}
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-t from-[#08080A] via-[#08080A]/65 to-[#08080A]/30"
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-r from-[#08080A]/95 via-[#08080A]/55 to-transparent"
      />

      {/* Hero Content */}
      <div className="tv-hero-inner relative z-10 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 pt-24 pb-10 sm:pb-14 lg:pb-16 flex flex-col lg:flex-row lg:items-end justify-between gap-8">
        <div className="tv-hero-content max-w-2xl">
          <div className="tv-hero-meta flex flex-wrap items-center gap-x-2 gap-y-1 text-xs sm:text-sm font-medium text-zinc-300 tabular-nums mb-3">
            <span className="text-[#E50914] font-semibold">Featured</span>
            <span aria-hidden="true">·</span>
            <span>{current.mediaType === 'tv' ? 'TV Series' : 'Movie'}</span>
            {current.releaseYear && (
              <>
                <span aria-hidden="true">·</span>
                <span>{current.releaseYear}</span>
              </>
            )}
            {current.voteAverage > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span>{current.voteAverage.toFixed(1)} / 10</span>
              </>
            )}
            {resolvedGenres.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-zinc-200">{resolvedGenres.join(' / ')}</span>
              </>
            )}
          </div>

          <h1 className="tv-hero-title font-display text-3xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight text-white [text-wrap:balance] leading-[1.06]">
            {current.title}
          </h1>

          {current.overview && (
            <p className="tv-hero-overview mt-4 text-sm sm:text-base text-zinc-300 leading-relaxed line-clamp-3 max-w-xl">
              {current.overview}
            </p>
          )}

          <div data-tv-row="hero-actions" className="tv-hero-actions mt-6 flex flex-wrap items-center gap-3">
            <button
              type="button"
              data-tv-autofocus="true"
              data-tv-play-action="true"
              data-tv-focus-key="hero-play"
              onClick={() => onPlay(current)}
              className="tv-hero-btn min-h-[44px] px-6 py-2.5 rounded-lg bg-[#E50914] hover:bg-[#F40A17] text-white text-sm font-semibold flex items-center gap-2 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>Play Now</span>
            </button>

            <button
              type="button"
              data-tv-focus-key="hero-more-info"
              onClick={() => onDetails(current)}
              className="tv-hero-btn min-h-[44px] px-5 py-2.5 rounded-lg bg-white/10 hover:bg-white/18 border border-white/15 text-white text-sm font-semibold flex items-center gap-2 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <Info className="w-4 h-4" />
              <span>More Info</span>
            </button>

            <button
              type="button"
              data-tv-focus-key="hero-watchlist"
              onClick={() => onToggleWatchlist(current)}
              aria-label={saved ? `Remove ${current.title} from My List` : `Add ${current.title} to My List`}
              className="tv-hero-btn min-h-[44px] px-4 py-2.5 rounded-lg bg-[#141418]/80 hover:bg-[#1E1E24] border border-white/12 text-zinc-100 text-sm font-medium flex items-center gap-2 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              {saved ? (
                <>
                  <Check className="w-4 h-4 text-[#E50914]" />
                  <span>In My List</span>
                </>
              ) : (
                <>
                  <Bookmark className="w-4 h-4" />
                  <span>My List</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Featured Switcher */}
        {items.length > 1 && (
          <div
            data-tv-row="hero-featured-switcher"
            className="tv-hero-switcher flex items-center gap-3 self-start lg:self-end shrink-0"
          >
            <span className="text-xs text-zinc-400 tabular-nums mr-1">
              {safeIndex + 1} / {items.length}
            </span>
            <button
              type="button"
              data-tv-focus-key="hero-prev"
              onClick={handlePrev}
              aria-label="Previous featured title"
              className="tv-hero-switch-btn w-10 h-10 rounded-lg bg-white/10 hover:bg-white/20 border border-white/12 text-white flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <button
              type="button"
              data-tv-focus-key="hero-next"
              onClick={handleNext}
              aria-label="Next featured title"
              className="tv-hero-switch-btn w-10 h-10 rounded-lg bg-white/10 hover:bg-white/20 border border-white/12 text-white flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
