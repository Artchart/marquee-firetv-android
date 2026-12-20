import { Play, Youtube } from 'lucide-react';
import { useState } from 'react';
import { getYouTubeThumbnail, type YouTubeVideo } from '../services/youtube';

interface YouTubeVideoCardProps {
  video: YouTubeVideo;
  onSelect: () => void;
  fluid?: boolean;
  focusKey?: string;
  autoFocusTv?: boolean;
  subtitleOverride?: string;
  /** Shown instead of the video's own title (e.g. "Episode 7") */
  titleOverride?: string;
  /** A small tag on the picture (e.g. "Watched") */
  tag?: string;
}

// A YouTube video: wide picture (16:9), title, channel and views. Same structure as MovieCard
// (article > [data-tv-card] > button) so the remote highlight and scrolling treat it the same.
export function YouTubeVideoCard({
  video,
  onSelect,
  fluid = false,
  focusKey,
  autoFocusTv = false,
  subtitleOverride,
  titleOverride,
  tag,
}: YouTubeVideoCardProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const subline = subtitleOverride ?? [video.views, video.published].filter(Boolean).join(' · ');

  return (
    <article
      className={`tv-poster-card tv-video-card group relative flex flex-col ${
        fluid ? 'tv-poster-card--fluid w-full' : 'w-[240px] sm:w-[272px] md:w-[300px] shrink-0 snap-start'
      }`}
    >
      <div
        data-tv-card="true"
        className="tv-poster-card-frame relative aspect-video w-full rounded-xl overflow-hidden bg-[#141418] border border-white/8 transition-transform duration-200 ease-out group-hover:scale-[1.03] group-focus-within:scale-[1.04]"
      >
        <button
          type="button"
          onClick={onSelect}
          data-tv-focus-key={focusKey ?? `yt-${video.id}`}
          data-tv-autofocus={autoFocusTv ? 'true' : undefined}
          aria-label={`Play ${titleOverride ? `${titleOverride}: ` : ''}${video.title}`}
          className="w-full h-full block text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
        >
          {!imgFailed ? (
            <img
              src={getYouTubeThumbnail(video.id, 'mq')}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#1C1C22] to-[#0A0A0D]">
              <Youtube className="w-9 h-9 text-zinc-500" />
            </div>
          )}

          <div
            aria-hidden="true"
            className="absolute inset-0 bg-black/0 group-hover:bg-black/30 group-focus-within:bg-black/25 transition-colors duration-200 flex items-center justify-center"
          >
            <span className="tv-video-card-play w-11 h-11 rounded-full bg-[#E50914] text-white items-center justify-center hidden group-hover:flex group-focus-within:flex shadow-lg">
              <Play className="w-5 h-5 fill-current ml-0.5" />
            </span>
          </div>

          {tag && (
            <span className="tv-video-card-tag absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/80 text-[11px] font-semibold text-zinc-200 leading-none">
              {tag}
            </span>
          )}

          {(video.duration || video.live) && (
            <span
              className={`tv-video-card-badge absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded text-[11px] font-semibold tabular-nums leading-none ${
                video.live ? 'bg-[#E50914] text-white' : 'bg-black/80 text-white'
              }`}
            >
              {video.live ? 'LIVE' : video.duration}
            </span>
          )}
        </button>
      </div>

      <button
        type="button"
        tabIndex={-1}
        data-tv-skip="true"
        onClick={onSelect}
        className="tv-card-meta mt-2.5 text-left cursor-pointer focus-visible:outline-none rounded-sm min-w-0"
      >
        <h3 className="tv-card-title tv-video-card-title text-sm font-semibold text-zinc-100 group-hover:text-white transition-colors line-clamp-2 leading-snug">
          {titleOverride ?? video.title}
        </h3>
        <p className="tv-card-subline mt-0.5 text-xs text-zinc-400 truncate">{video.channel}</p>
        {subline && <p className="tv-card-secondary mt-0.5 text-[11px] text-zinc-500 truncate">{subline}</p>}
      </button>
    </article>
  );
}
