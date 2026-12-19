import { useEffect, useState } from 'react';
import { useYouTubeForYou } from '../hooks/useYouTubeForYou';
import { rememberYouTubeVideos, searchYouTube, type YouTubeVideo } from '../services/youtube';
import { addYouTubeInterest } from '../utils/youtubeHistory';
import { ContentRow } from './ContentRow';
import { YouTubeVideoCard } from './YouTubeVideoCard';

export function VideoRowSkeleton({ title, count = 6 }: { title?: string; count?: number }) {
  return (
    <div className="tv-row-skeleton py-5 max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10" aria-busy="true">
      {title ? (
        <h2 className="tv-row-title font-display text-lg sm:text-xl lg:text-2xl font-bold tracking-tight text-white mb-4">
          {title}
        </h2>
      ) : (
        <div className="h-6 w-48 bg-white/10 rounded mb-4 animate-pulse" />
      )}
      <div className="tv-row-skeleton-track flex gap-4 overflow-hidden">
        {Array.from({ length: count }).map((_, idx) => (
          <div key={idx} className="tv-video-skeleton-card w-[240px] sm:w-[272px] md:w-[300px] shrink-0 animate-pulse">
            <div className="aspect-video w-full rounded-xl bg-[#16161C]" />
            <div className="h-4 w-5/6 bg-white/10 rounded mt-2.5" />
            <div className="h-3 w-1/2 bg-white/8 rounded mt-1.5" />
          </div>
        ))}
      </div>
    </div>
  );
}

interface ForYouRowProps {
  title?: string;
  subtitle?: string;
  onOpenVideo: (video: YouTubeVideo) => void;
  onViewAll?: () => void;
  focusPrefix?: string;
}

/** The "YouTube" row: videos for this TV's searches and watched videos */
export function YouTubeForYouRow({
  title = 'YouTube',
  subtitle = 'Videos picked from your searches',
  onOpenVideo,
  onViewAll,
  focusPrefix = 'yt-foryou',
}: ForYouRowProps) {
  const { videos, loading } = useYouTubeForYou();
  if (loading) return <VideoRowSkeleton title={title} />;
  if (videos.length === 0) return null;
  return (
    <ContentRow
      title={title}
      subtitle={subtitle}
      actionLabel={onViewAll ? 'Open YouTube' : undefined}
      actionAriaLabel="Open the YouTube page"
      onAction={onViewAll}
      className="tv-video-row"
    >
      {videos.map((video) => (
        <YouTubeVideoCard
          key={video.id}
          video={video}
          focusKey={`${focusPrefix}-${video.id}`}
          onSelect={() => onOpenVideo(video)}
        />
      ))}
    </ContentRow>
  );
}

interface SearchRowProps {
  query: string;
  onOpenVideo: (video: YouTubeVideo) => void;
  onViewAll: (query: string) => void;
}

const SEARCH_ROW_DELAY_MS = 700;

/** "From YouTube" under the main search's movies and shows */
export function YouTubeSearchRow({ query, onOpenVideo, onViewAll }: SearchRowProps) {
  const trimmed = query.trim();
  const [state, setState] = useState<{ query: string; videos: YouTubeVideo[]; loading: boolean }>({
    query: '',
    videos: [],
    loading: false,
  });

  useEffect(() => {
    if (trimmed.length < 2) {
      setState({ query: trimmed, videos: [], loading: false });
      return;
    }
    const controller = new AbortController();
    setState((prev) => ({ ...prev, loading: true }));
    // Waits for a pause in typing, so YouTube isn't asked for every letter
    const timer = window.setTimeout(() => {
      searchYouTube(trimmed, controller.signal)
        .then((r) => {
          rememberYouTubeVideos(r.videos);
          setState({ query: trimmed, videos: r.videos.slice(0, 16), loading: false });
        })
        .catch(() => {
          if (!controller.signal.aborted) setState({ query: trimmed, videos: [], loading: false });
        });
    }, SEARCH_ROW_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [trimmed]);

  if (trimmed.length < 2) return null;
  if (state.loading && state.videos.length === 0) return <VideoRowSkeleton title="From YouTube" count={5} />;
  if (state.videos.length === 0) return null;
  return (
    <ContentRow
      title="From YouTube"
      subtitle={`Videos for “${state.query}”`}
      actionLabel="View All"
      actionAriaLabel={`View all YouTube videos for ${state.query}`}
      onAction={() => onViewAll(state.query)}
      className="tv-video-row tv-search-youtube-row"
    >
      {state.videos.map((video) => (
        <YouTubeVideoCard
          key={video.id}
          video={video}
          focusKey={`yt-search-${video.id}`}
          onSelect={() => {
            addYouTubeInterest(state.query);
            onOpenVideo(video);
          }}
        />
      ))}
    </ContentRow>
  );
}
