import { ListVideo, Play, Youtube } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  getYouTubeEpisodes,
  setYouTubeQueue,
  youTubeShowKey,
  type YouTubeEpisode,
  type YouTubeEpisodesResult,
  type YouTubeQueueItem,
  type YouTubeVideo,
} from '../services/youtube';
import {
  getWatchedYouTube,
  getYouTubeShowProgress,
  useYouTubeHistoryVersion,
} from '../utils/youtubeHistory';
import { EmptyState, ErrorNotice } from './FeedbackStates';
import { YouTubeVideoCard } from './YouTubeVideoCard';

// "Full Episodes" of a show found on YouTube, in order: Episode 1 first. Opening an episode lines
// up the rest of the season, so the next one plays by itself (see YouTubeWatch).

interface YouTubeEpisodesProps {
  show: string;
  onOpenVideo: (video: YouTubeVideo) => void;
  onShowAllVideos: () => void;
}

// The season picked per show, kept while the app is open (Back from an episode keeps it)
const pickedSeasons = new Map<string, number>();

function partLabel(episode: YouTubeEpisode, index: number): string {
  return episode.parts.length > 1 ? `${episode.label} · Part ${index + 1} of ${episode.parts.length}` : episode.label;
}

function queueFor(episodes: YouTubeEpisode[], showKey: string, showName: string): YouTubeQueueItem[] {
  return episodes.flatMap((ep) =>
    ep.parts.map((video, i) => ({ video, label: partLabel(ep, i), showKey, showName }))
  );
}

function EpisodeGridSkeleton() {
  return (
    <div data-tv-loading="true" className="tv-video-grid grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-5">
      {Array.from({ length: 8 }).map((_, idx) => (
        <div key={idx} className="animate-pulse">
          <div className="aspect-video w-full rounded-xl bg-[#16161C]" />
          <div className="h-4 w-1/3 bg-white/10 rounded mt-2.5" />
          <div className="h-3 w-1/2 bg-white/8 rounded mt-1.5" />
        </div>
      ))}
    </div>
  );
}

export function YouTubeEpisodes({ show, onOpenVideo, onShowAllVideos }: YouTubeEpisodesProps) {
  const showKey = youTubeShowKey(show);
  const [result, setResult] = useState<YouTubeEpisodesResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [season, setSeason] = useState<number | null>(pickedSeasons.get(showKey) ?? null);
  const historyVersion = useYouTubeHistoryVersion();
  const watchedIds = useMemo(
    () => new Set(getWatchedYouTube().map((v) => v.id)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [historyVersion]
  );
  const progress = useMemo(
    () => getYouTubeShowProgress(showKey),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [showKey, historyVersion]
  );

  useEffect(() => {
    const controller = new AbortController();
    setResult(null);
    setError(null);
    getYouTubeEpisodes(show, controller.signal)
      .then(setResult)
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "YouTube search isn't working right now.");
      });
    return () => controller.abort();
  }, [show]);

  const seasons = result?.seasons ?? [];
  const current = seasons.find((s) => s.season === season) ?? seasons[0] ?? null;
  const showName = result?.show || show;

  const openEpisode = (episodes: YouTubeEpisode[], video: YouTubeVideo) => {
    setYouTubeQueue(queueFor(episodes, showKey, showName));
    onOpenVideo(video);
  };

  // "Continue": the episode last played, wherever it is in the list
  const resume = useMemo(() => {
    if (!progress) return null;
    for (const s of seasons) {
      for (const ep of s.episodes) {
        if (ep.parts.some((p) => p.id === progress.videoId)) {
          return { season: s, video: ep.parts.find((p) => p.id === progress.videoId)!, label: progress.label };
        }
      }
    }
    return null;
  }, [progress, seasons]);

  if (error) {
    return <ErrorNotice title="Couldn't look for full episodes" message={`${error} Try All Videos.`} />;
  }

  if (!result) {
    return (
      <div>
        <p className="text-sm text-zinc-400 mb-5">
          Finding full episodes of <span className="text-white font-medium">&ldquo;{show}&rdquo;</span>… this takes a few
          seconds the first time.
        </p>
        <EpisodeGridSkeleton />
      </div>
    );
  }

  if (!current && result.others.length === 0) {
    return (
      <EmptyState
        icon={<Youtube className="w-6 h-6" />}
        title={`No full episodes of "${showName}" found on YouTube`}
        description="Check the spelling of the show's name, or look through All Videos."
        actionLabel="See All Videos"
        onAction={onShowAllVideos}
      />
    );
  }

  const source = result.playlist
    ? `From the playlist “${result.playlist.title}”${result.playlist.channel ? ` by ${result.playlist.channel}` : ''}`
    : result.channel
      ? `Found on YouTube, mostly from ${result.channel}`
      : 'Found on YouTube';

  return (
    <div className="tv-yt-episodes">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 mb-5">
        <p className="text-sm text-zinc-400 flex items-center gap-2 min-w-0">
          <ListVideo className="w-4 h-4 shrink-0 text-zinc-500" />
          <span className="truncate">{source}</span>
        </p>
        {resume && (
          <button
            type="button"
            data-tv-focus-key="yt-ep-continue"
            onClick={() => {
              pickedSeasons.set(showKey, resume.season.season);
              setSeason(resume.season.season);
              openEpisode(resume.season.episodes, resume.video);
            }}
            className="min-h-[40px] px-4 py-2 rounded-lg bg-[#E50914] hover:bg-[#F6121D] text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <Play className="w-4 h-4 fill-current" />
            Continue · {resume.label}
          </button>
        )}
      </div>

      {seasons.length > 1 && (
        <div
          data-tv-row="yt-ep-seasons"
          className="tv-tab-group inline-flex flex-wrap items-center gap-1 p-1 mb-5 rounded-xl bg-[#121217] border border-white/10"
        >
          {seasons.map((s) => (
            <button
              key={s.season}
              type="button"
              data-tv-focus-key={`yt-ep-season-${s.season}`}
              aria-pressed={current?.season === s.season}
              onClick={() => {
                pickedSeasons.set(showKey, s.season);
                setSeason(s.season);
              }}
              className={`tv-tab-btn min-h-[38px] px-3.5 py-1.5 rounded-lg text-sm font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] ${
                current?.season === s.season ? 'bg-[#E50914] text-white' : 'text-zinc-300 hover:text-white hover:bg-white/10'
              }`}
            >
              Season {s.season}
            </button>
          ))}
        </div>
      )}

      {current && (
        <>
          <div className="tv-video-grid grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-x-4 sm:gap-x-5 gap-y-6">
            {current.episodes.map((ep) => {
              const first = ep.parts[0];
              const watched = ep.parts.some((p) => watchedIds.has(p.id));
              const details = [
                ep.parts.length > 1 ? `${ep.parts.length} parts` : first.duration,
                first.views,
              ].filter(Boolean);
              return (
                <YouTubeVideoCard
                  key={`${ep.season}-${ep.number}`}
                  video={first}
                  fluid
                  titleOverride={ep.label}
                  tag={watched ? 'Watched' : undefined}
                  subtitleOverride={details.join(' · ')}
                  focusKey={`yt-ep-s${ep.season}-e${ep.number}`}
                  onSelect={() => openEpisode(current.episodes, first)}
                />
              );
            })}
          </div>
          {current.missing.length > 0 && (
            <p className="mt-6 text-xs sm:text-sm text-zinc-500">
              Not found on YouTube:{' '}
              {current.missing.length > 12
                ? `${current.missing.length} episodes`
                : current.missing.map((n) => `Episode ${n}`).join(', ')}
            </p>
          )}
        </>
      )}

      {result.others.length > 0 && (
        <div className="mt-10">
          <h2 className="font-display text-lg sm:text-xl font-bold text-white mb-1">Other full-length videos</h2>
          <p className="text-xs sm:text-sm text-zinc-400 mb-4">Long videos of this show without an episode number</p>
          <div className="tv-video-grid grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-x-4 sm:gap-x-5 gap-y-6">
            {result.others.map((video) => (
              <YouTubeVideoCard
                key={video.id}
                video={video}
                fluid
                tag={watchedIds.has(video.id) ? 'Watched' : undefined}
                focusKey={`yt-ep-other-${video.id}`}
                onSelect={() => {
                  setYouTubeQueue([]);
                  onOpenVideo(video);
                }}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
