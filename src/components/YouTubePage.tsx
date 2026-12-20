import { ListVideo, Loader2, Search as SearchIcon, Video, X, Youtube } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLoadMoreFocus } from '../hooks/useLoadMoreFocus';
import { useEndPageRestore, usePageSnapshot } from '../hooks/usePageSnapshot';
import {
  looksLikeEpisodeTitle,
  rememberYouTubeVideos,
  searchYouTube,
  searchYouTubeMore,
  type YouTubeVideo,
} from '../services/youtube';
import {
  addYouTubeInterest,
  getWatchedYouTube,
  useYouTubeHistoryVersion,
} from '../utils/youtubeHistory';
import { ContentRow } from './ContentRow';
import { EmptyState, ErrorNotice } from './FeedbackStates';
import { YouTubeEpisodes } from './YouTubeEpisodes';
import { YouTubeForYouRow } from './YouTubeRows';
import { YouTubeVideoCard } from './YouTubeVideoCard';

interface YouTubePageProps {
  query: string;
  onQueryChange: (q: string) => void;
  onOpenVideo: (video: YouTubeVideo) => void;
}

interface SearchState {
  query: string;
  videos: YouTubeVideo[];
  continuation: string | null;
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  loadMoreError: string | null;
  /** The tab picked with the remote; null: chosen from the results (a show -> Full Episodes) */
  tab: YouTubeTab | null;
}

type YouTubeTab = 'episodes' | 'videos';

const EMPTY: SearchState = {
  query: '',
  videos: [],
  continuation: null,
  loading: false,
  loadingMore: false,
  error: null,
  loadMoreError: null,
  tab: null,
};

// Shorts (under a minute) are never what the TV is for; live streams have no length
const isShort = (v: YouTubeVideo) => !v.live && v.seconds > 0 && v.seconds < 60;

const SEARCH_DELAY_MS = 600;

function VideoGridSkeleton({ count = 8 }: { count?: number }) {
  return (
    <div data-tv-loading="true" className="tv-video-grid grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-5">
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="animate-pulse">
          <div className="aspect-video w-full rounded-xl bg-[#16161C]" />
          <div className="h-4 w-5/6 bg-white/10 rounded mt-2.5" />
          <div className="h-3 w-1/2 bg-white/8 rounded mt-1.5" />
        </div>
      ))}
    </div>
  );
}

export function YouTubePage({ query, onQueryChange, onOpenVideo }: YouTubePageProps) {
  const trimmed = query.trim();
  const inputRef = useRef<HTMLInputElement>(null);
  // Back to this page: the same results (every page loaded with Load More)
  const snapshot = usePageSnapshot<SearchState>('youtube-search');
  const restored = snapshot.restored && snapshot.restored.query === trimmed ? snapshot.restored : null;
  if (!restored) snapshot.restoring.current = false;
  const [state, setState] = useState<SearchState>(restored ?? EMPTY);
  const loadingMoreRef = useRef(false);
  const historyVersion = useYouTubeHistoryVersion();
  const [watched, setWatched] = useState(getWatchedYouTube);
  useEffect(() => setWatched(getWatchedYouTube()), [historyVersion]);

  useEffect(() => {
    if (snapshot.restoring.current) return; // Back: the remote returns to the video it was on
    inputRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (snapshot.restoring.current) return;
    loadingMoreRef.current = false;
    if (!trimmed) {
      setState(EMPTY);
      return;
    }
    const controller = new AbortController();
    setState({ ...EMPTY, query: trimmed, loading: true });
    // Waits for a pause in typing, so YouTube isn't asked for every letter
    const timer = window.setTimeout(() => {
      searchYouTube(trimmed, controller.signal)
        .then((r) => {
          rememberYouTubeVideos(r.videos);
          // A tab picked while the results were loading stays picked
          setState((prev) => ({
            ...EMPTY,
            query: trimmed,
            videos: r.videos,
            continuation: r.continuation,
            tab: prev.query === trimmed ? prev.tab : null,
          }));
        })
        .catch((err) => {
          if (controller.signal.aborted) return;
          setState({
            ...EMPTY,
            query: trimmed,
            error: err instanceof Error ? err.message : "YouTube search isn't working right now.",
          });
        });
    }, SEARCH_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trimmed]);

  useEndPageRestore(snapshot.restoring);

  useEffect(() => {
    if (state.loading || state.loadingMore || state.error || !state.query) return;
    snapshot.save(state);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const loadMore = async () => {
    const cont = state.continuation;
    if (!cont || loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    const forQuery = state.query;
    setState((prev) => ({ ...prev, loadingMore: true, loadMoreError: null }));
    try {
      const r = await searchYouTubeMore(cont);
      rememberYouTubeVideos(r.videos);
      setState((prev) => {
        if (prev.query !== forQuery) return prev;
        const seen = new Set(prev.videos.map((v) => v.id));
        return {
          ...prev,
          videos: [...prev.videos, ...r.videos.filter((v) => !seen.has(v.id))],
          // No new videos: stop offering more
          continuation: r.videos.length > 0 ? r.continuation : null,
          loadingMore: false,
        };
      });
    } catch (err) {
      setState((prev) => ({
        ...prev,
        loadingMore: false,
        loadMoreError: err instanceof Error ? err.message : 'Could not load more videos.',
      }));
    } finally {
      loadingMoreRef.current = false;
    }
  };

  const gridRef = useRef<HTMLDivElement>(null);
  const loadMoreBtnRef = useRef<HTMLButtonElement>(null);
  const { captureLoadMoreFocus } = useLoadMoreFocus({
    gridRef,
    loadMoreRef: loadMoreBtnRef,
    hasMore: Boolean(state.continuation),
    loadingMore: state.loadingMore,
    itemCount: state.videos.length,
  });

  // Results that read like episodes ("Episode 4", "Ep 12", "قسط 3"): open on Full Episodes
  const looksLikeShow =
    state.videos.slice(0, 20).filter((v) => looksLikeEpisodeTitle(v.title)).length >= 2;
  const tab: YouTubeTab = state.tab ?? (looksLikeShow ? 'episodes' : 'videos');
  const pickTab = (next: YouTubeTab) => setState((prev) => ({ ...prev, tab: next }));
  const videos = state.videos.filter((v) => !isShort(v));

  const openFromSearch = (video: YouTubeVideo) => {
    addYouTubeInterest(trimmed);
    onOpenVideo(video);
  };

  return (
    <div className="tv-youtube-page max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 pt-20 md:pt-28 pb-12">
      <div className="max-w-3xl">
        <h1 className="font-display text-2xl sm:text-4xl font-extrabold tracking-tight text-white flex items-center gap-3">
          <Youtube className="w-8 h-8 sm:w-10 sm:h-10 text-[#FF0033] shrink-0" />
          YouTube
        </h1>
        <p className="mt-1.5 text-sm sm:text-base text-zinc-400">
          Search YouTube and watch here. Safe search is on.
        </p>

        <div className="relative mt-6">
          <SearchIcon className="w-5 h-5 text-zinc-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={inputRef}
            type="search"
            data-tv-autofocus="true"
            data-tv-focus-key="youtube-search-input"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="Search YouTube, e.g. Arijit Singh songs, cricket highlights..."
            aria-label="Search YouTube"
            className="w-full h-13 pl-12 pr-12 rounded-xl bg-[#121217] border border-white/12 focus:border-[#E50914] text-base text-white placeholder:text-zinc-500 focus:outline-none transition-colors"
          />
          {state.loading ? (
            <Loader2 className="w-5 h-5 text-[#E50914] animate-spin absolute right-4 top-1/2 -translate-y-1/2" />
          ) : (
            query && (
              <button
                type="button"
                onClick={() => onQueryChange('')}
                aria-label="Clear YouTube search"
                className="w-9 h-9 rounded-lg hover:bg-white/10 text-zinc-400 hover:text-white flex items-center justify-center absolute right-2 top-1/2 -translate-y-1/2 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )
          )}
        </div>
      </div>

      {!trimmed && (
        <div className="tv-youtube-rows mt-6 -mx-4 sm:-mx-6 lg:-mx-10">
          <YouTubeForYouRow onOpenVideo={onOpenVideo} focusPrefix="ytpage-foryou" />
          {watched.length > 0 && (
            <ContentRow title="Recently watched" subtitle="YouTube videos played on this TV" className="tv-video-row">
              {watched.map((video) => (
                <YouTubeVideoCard
                  key={video.id}
                  video={video}
                  focusKey={`ytpage-watched-${video.id}`}
                  onSelect={() => onOpenVideo(video)}
                />
              ))}
            </ContentRow>
          )}
        </div>
      )}

      {trimmed && (
        <div
          data-tv-row="youtube-tabs"
          className="tv-tab-group mt-5 inline-flex items-center gap-1 p-1 rounded-xl bg-[#121217] border border-white/10"
        >
          {(
            [
              { id: 'episodes', label: 'Full Episodes', icon: ListVideo },
              { id: 'videos', label: 'All Videos', icon: Video },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              data-tv-focus-key={`youtube-tab-${id}`}
              aria-pressed={tab === id}
              onClick={() => pickTab(id)}
              className={`tv-tab-btn min-h-[40px] px-4 py-1.5 rounded-lg text-sm font-semibold transition-colors inline-flex items-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] ${
                tab === id ? 'bg-[#E50914] text-white' : 'text-zinc-300 hover:text-white hover:bg-white/10'
              }`}
            >
              <Icon className="w-4 h-4" />
              {label}
            </button>
          ))}
        </div>
      )}

      {trimmed && tab === 'episodes' && !state.loading && (
        <div className="mt-7">
          <YouTubeEpisodes
            key={trimmed}
            show={trimmed}
            onOpenVideo={(video) => {
              addYouTubeInterest(trimmed);
              onOpenVideo(video);
            }}
            onShowAllVideos={() => pickTab('videos')}
          />
        </div>
      )}

      {trimmed && (tab === 'videos' || state.loading) && (
        <div className="mt-7">
          {state.loading && <VideoGridSkeleton />}

          {!state.loading && state.error && (
            <ErrorNotice title="YouTube search isn't working right now" message={`${state.error} Movies and shows still work.`} />
          )}

          {!state.loading && !state.error && state.query && videos.length === 0 && (
            <EmptyState
              icon={<Youtube className="w-6 h-6" />}
              title={`No YouTube videos for "${state.query}"`}
              description="Try other words, or fewer words."
              actionLabel="Clear Search"
              onAction={() => onQueryChange('')}
            />
          )}

          {!state.loading && videos.length > 0 && (
            <>
              <p className="text-sm text-zinc-400 mb-5">
                YouTube videos for <span className="text-white font-medium">&ldquo;{state.query}&rdquo;</span>
              </p>
              <div
                ref={gridRef}
                className="tv-video-grid grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-x-4 sm:gap-x-5 gap-y-6"
              >
                {videos.map((video) => (
                  <YouTubeVideoCard
                    key={video.id}
                    video={video}
                    fluid
                    focusKey={`ytpage-result-${video.id}`}
                    onSelect={() => openFromSearch(video)}
                  />
                ))}
              </div>

              {state.continuation && (
                <div className="mt-10 flex flex-col items-center gap-3 [overflow-anchor:none]">
                  {state.loadMoreError && (
                    <p role="alert" className="text-xs sm:text-sm text-red-400 text-center">
                      {state.loadMoreError}
                    </p>
                  )}
                  <button
                    ref={loadMoreBtnRef}
                    type="button"
                    data-tv-focus-key="youtube-load-more"
                    aria-disabled={state.loadingMore}
                    aria-busy={state.loadingMore}
                    onClick={() => {
                      if (state.loadingMore) return;
                      captureLoadMoreFocus();
                      void loadMore();
                    }}
                    className={`min-h-[44px] px-6 py-2.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/12 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] ${
                      state.loadingMore ? 'opacity-50 cursor-wait' : 'cursor-pointer'
                    }`}
                  >
                    {state.loadingMore && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>
                      {state.loadingMore ? 'Loading more...' : state.loadMoreError ? 'Retry Load More' : 'Load More Videos'}
                    </span>
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
