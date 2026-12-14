import { Film, Play } from 'lucide-react';
import { useState } from 'react';
import { getStillUrl } from '../services/tmdb';
import type { EpisodeItem } from '../types/media';

interface EpisodeCardProps {
  episode: EpisodeItem;
  progressPercentage?: number;
  isCurrent?: boolean;
  onPlay: (episode: EpisodeItem) => void;
}

export function EpisodeCard({
  episode,
  progressPercentage,
  isCurrent = false,
  onPlay,
}: EpisodeCardProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const stillUrl = !imgFailed ? getStillUrl(episode.stillPath, 'w500') : null;
  const hasProgress = typeof progressPercentage === 'number' && progressPercentage > 0;

  return (
    <article
      className={`group rounded-xl overflow-hidden border transition-colors duration-150 flex flex-col sm:flex-row gap-0 sm:gap-5 ${
        isCurrent
          ? 'bg-[#181214] border-[#E50914]/60'
          : 'bg-[#111116] hover:bg-[#16161D] border-white/8'
      }`}
    >
      {/* Episode Still Image */}
      <button
        type="button"
        tabIndex={-1}
        data-tv-skip="true"
        onClick={() => onPlay(episode)}
        aria-label={`Play Episode ${episode.episodeNumber}: ${episode.name}`}
        className="relative w-full sm:w-56 md:w-64 aspect-video shrink-0 bg-[#181820] overflow-hidden cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
      >
        {stillUrl ? (
          <img
            src={stillUrl}
            alt={`Episode ${episode.episodeNumber}: ${episode.name}`}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-[#1C1C24] to-[#0D0D12] text-zinc-500">
            <Film className="w-7 h-7 mb-1" />
            <span className="text-xs font-medium tabular-nums">Episode {episode.episodeNumber}</span>
          </div>
        )}

        <div
          aria-hidden="true"
          className="absolute inset-0 bg-black/35 group-hover:bg-black/20 transition-colors flex items-center justify-center"
        >
          <span className="w-11 h-11 rounded-full bg-[#E50914]/95 text-white flex items-center justify-center shadow-lg transition-transform duration-150 group-hover:scale-105">
            <Play className="w-4 h-4 fill-current ml-0.5" />
          </span>
        </div>

        {hasProgress && (
          <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/20">
            <div
              className="h-full bg-[#E50914]"
              style={{ width: `${Math.max(4, Math.min(100, progressPercentage))}%` }}
            />
          </div>
        )}
      </button>

      {/* Episode Metadata & Play Trigger */}
      <div className="flex-1 min-w-0 p-4 sm:py-4 sm:pr-5 sm:pl-0 flex flex-col justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-zinc-400 tabular-nums">
              <span className="font-semibold text-zinc-200">
                Episode {episode.episodeNumber}
              </span>
              {episode.runtime && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{episode.runtime}m</span>
                </>
              )}
              {episode.airDate && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{episode.airDate}</span>
                </>
              )}
              {isCurrent && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#E50914] font-semibold">Now Playing</span>
                </>
              )}
            </div>
          </div>

          <h3 className="mt-1 font-display text-base sm:text-lg font-bold text-white leading-snug">
            {episode.name}
          </h3>

          <p className="mt-1.5 text-sm text-zinc-400 leading-relaxed line-clamp-2 sm:line-clamp-3">
            {episode.overview || 'No episode synopsis available.'}
          </p>
        </div>

        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => onPlay(episode)}
            data-tv-focus-key={`episode-${episode.id || episode.episodeNumber}`}
            className="min-h-[40px] px-4 py-2 rounded-lg bg-white/10 hover:bg-[#E50914] text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>{isCurrent ? 'Reload Episode' : 'Play Episode'}</span>
          </button>
          {hasProgress && (
            <span className="text-xs text-zinc-400 tabular-nums">
              {Math.round(progressPercentage)}% watched
            </span>
          )}
        </div>
      </div>
    </article>
  );
}
