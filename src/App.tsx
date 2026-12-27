import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { BrowseCategoryPage } from './components/BrowseCategoryPage';
import { NoticeCenter } from './components/NoticeCenter';
import { CardMenuProvider, type CardMenuActions } from './components/CardQuickMenu';
import { CatalogPage } from './components/CatalogPage';
import { ContinueWatching } from './components/ContinueWatching';
import { Footer } from './components/FeedbackStates';
import { HomePage } from './components/HomePage';
import { MobileNavigation } from './components/MobileNavigation';
import { MovieDetails } from './components/MovieDetails';
import { Navbar } from './components/Navbar';
import { SearchBar } from './components/SearchBar';
import { SettingsPage } from './components/SettingsPage';
import { TVDetails } from './components/TVDetails';
import { TvPointerOverlay } from './components/TvPointerOverlay';
import { VideoPlayer } from './components/VideoPlayer';
import { Watchlist } from './components/Watchlist';
import { YouTubePage } from './components/YouTubePage';
import { YouTubeWatch } from './components/YouTubeWatch';
import { rememberYouTubeVideos, type YouTubeVideo } from './services/youtube';
import { getSavedScrollPosition, routeToUrl, useRouter } from './hooks/useRouter';
import { useTvNavigation } from './hooks/useTvNavigation';
import { useWatchlist } from './hooks/useWatchlist';
import { useWatchProgress } from './hooks/useWatchProgress';
import type {
  MediaSummary,
  MediaType,
  PlaybackStartMode,
  WatchProgressItem,
} from './types/media';
import { useRemoteControlMode } from './utils/remoteControlMode';
import { hasResumableMovieProgress, isMovieCompleted } from './utils/watchProgress';

export default function App() {
  const { route, navDirection, navigate, goBack } = useRouter();
  const { mode: remoteControlMode } = useRemoteControlMode();
  useTvNavigation({
    routeKey: routeToUrl(route),
    navDirection,
    controlMode: remoteControlMode,
    onBack: goBack,
  });
  const {
    continueWatchingItems,
    recentlyWatchedItems,
    recordPlaybackStart,
    recordProviderProgress,
    resetItemProgress,
    removeHistoryItem,
    clearHistory,
    getItemProgress,
    getEpisodeProgress,
  } = useWatchProgress();
  const { watchlist, isInWatchlist, toggleWatchlist, removeFromWatchlist } = useWatchlist();
  const [scrolled, setScrolled] = useState(false);
  const [movieLaunchIntent, setMovieLaunchIntent] = useState<{
    tmdbId: number;
    mode: PlaybackStartMode;
  } | null>(null);

  // Back: every page comes back scrolled where it was (before the remote's highlight is put back
  // on the title it was on). Pages still loading are scrolled as soon as they are tall enough.
  const routeUrl = routeToUrl(route);
  useLayoutEffect(() => {
    if (navDirection !== 'pop') return;
    const target = getSavedScrollPosition(routeUrl);
    if (target === null) return;
    let cancelled = false;
    let frame = 0;
    const startedAt = performance.now();
    const stop = () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
    };
    const attempt = () => {
      if (cancelled) return;
      const root = document.documentElement;
      const maxScroll = root.scrollHeight - window.innerHeight;
      // A jump, not the page's smooth scrolling (which the highlight's own scroll would cut short)
      const prevBehavior = root.style.scrollBehavior;
      root.style.scrollBehavior = 'auto';
      window.scrollTo({ top: Math.min(target, Math.max(0, maxScroll)), behavior: 'instant' });
      root.style.scrollBehavior = prevBehavior;
      if (maxScroll >= target - 2 || performance.now() - startedAt > 3000) return;
      frame = window.requestAnimationFrame(attempt);
    };
    attempt();
    // The user taking over (a key, a wheel, a touch) ends it
    window.addEventListener('keydown', stop, true);
    window.addEventListener('wheel', stop, { passive: true });
    window.addEventListener('touchstart', stop, { passive: true });
    return () => {
      stop();
      window.removeEventListener('keydown', stop, true);
      window.removeEventListener('wheel', stop);
      window.removeEventListener('touchstart', stop);
    };
  }, [routeUrl, navDirection]);

  useEffect(() => {
    if (route.view !== 'watch-movie') {
      setMovieLaunchIntent(null);
    }
  }, [route.view]);

  useEffect(() => {
    const onScroll = () => {
      setScrolled(window.scrollY > 24);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const handleSelectMedia = useCallback(
    (item: MediaSummary) => {
      navigate(
        item.mediaType === 'tv'
          ? { view: 'tv-details', id: item.id }
          : { view: 'movie-details', id: item.id }
      );
    },
    [navigate]
  );

  const handlePlayMediaSummary = useCallback(
    (item: MediaSummary) => {
      if (item.mediaType === 'movie') {
        setMovieLaunchIntent(null);
        navigate({ view: 'watch-movie', id: item.id });
        return;
      }
      const existing = getItemProgress(item.id, 'tv');
      const season = existing?.lastWatchedSeason ?? 1;
      const episode = existing?.lastWatchedEpisode ?? 1;
      navigate({ view: 'watch-tv', id: item.id, season, episode });
    },
    [navigate, getItemProgress]
  );

  const handleResumeProgressItem = useCallback(
    (item: WatchProgressItem) => {
      if (item.type === 'movie') {
        const mode: PlaybackStartMode = isMovieCompleted(item)
          ? 'prompt'
          : hasResumableMovieProgress(item)
            ? 'resume'
            : 'prompt';
        setMovieLaunchIntent({ tmdbId: item.tmdbId, mode });
        navigate({ view: 'watch-movie', id: item.tmdbId });
      } else {
        navigate({
          view: 'watch-tv',
          id: item.tmdbId,
          season: item.lastWatchedSeason ?? 1,
          episode: item.lastWatchedEpisode ?? 1,
        });
      }
    },
    [navigate]
  );

  const handleRestartProgressItem = useCallback(
    (item: WatchProgressItem) => {
      resetItemProgress(item.tmdbId, item.type);
      if (item.type === 'movie') {
        setMovieLaunchIntent({ tmdbId: item.tmdbId, mode: 'beginning' });
        navigate({ view: 'watch-movie', id: item.tmdbId });
      } else {
        navigate({
          view: 'watch-tv',
          id: item.tmdbId,
          season: item.lastWatchedSeason ?? 1,
          episode: item.lastWatchedEpisode ?? 1,
        });
      }
    },
    [resetItemProgress, navigate]
  );

  const handleToggleSummaryWatchlist = useCallback(
    (item: MediaSummary) => {
      toggleWatchlist({
        tmdbId: item.id,
        type: item.mediaType,
        title: item.title,
        posterPath: item.posterPath,
        backdropPath: item.backdropPath,
        releaseYear: item.releaseYear,
        voteAverage: item.voteAverage,
      });
    },
    [toggleWatchlist]
  );

  const handleOpenYouTubeVideo = useCallback(
    (video: YouTubeVideo) => {
      rememberYouTubeVideos([video]);
      navigate({ view: 'watch-youtube', videoId: video.id });
    },
    [navigate]
  );

  const handleOpenDetailsById = useCallback(
    (id: number, type: MediaType) => {
      navigate(type === 'tv' ? { view: 'tv-details', id } : { view: 'movie-details', id });
    },
    [navigate]
  );

  const handlePlayById = useCallback(
    (id: number, type: MediaType) => {
      if (type === 'movie') {
        setMovieLaunchIntent(null);
        navigate({ view: 'watch-movie', id });
      } else {
        const existing = getItemProgress(id, 'tv');
        navigate({
          view: 'watch-tv',
          id,
          season: existing?.lastWatchedSeason ?? 1,
          episode: existing?.lastWatchedEpisode ?? 1,
        });
      }
    },
    [navigate, getItemProgress]
  );

  const cardMenuActions: CardMenuActions = {
    inputMode: remoteControlMode,
    getProgress: getItemProgress,
    isInWatchlist,
    onPlay: handlePlayById,
    onResume: handleResumeProgressItem,
    onRestart: handleRestartProgressItem,
    onToggleWatchlist: (t) =>
      toggleWatchlist({
        tmdbId: t.id,
        type: t.mediaType,
        title: t.title,
        posterPath: t.posterPath,
        backdropPath: null,
        releaseYear: t.releaseYear ?? '',
        voteAverage: t.voteAverage ?? 0,
      }),
    onRemoveFromHistory: removeHistoryItem,
    onOpenDetails: handleOpenDetailsById,
    onPlayTrailer: (videoId, title) =>
      handleOpenYouTubeVideo({
        id: videoId,
        title: `${title} · Trailer`,
        channel: '',
        duration: '',
        seconds: 0,
        views: '',
        published: '',
        live: false,
      }),
  };

  return (
    <CardMenuProvider actions={cardMenuActions}>
    <div className="min-h-screen flex flex-col bg-[#08080A] text-[#F4F4F5] overflow-x-hidden">
      <Navbar route={route} onNavigate={(r) => navigate(r)} scrolled={scrolled} />
      <NoticeCenter view={route.view} />

      <main className="flex-1 min-w-0">
        {route.view === 'home' && (
          <HomePage
            continueWatchingItems={continueWatchingItems}
            onNavigate={(r) => navigate(r)}
            onSelectMedia={handleSelectMedia}
            onPlayMedia={handlePlayMediaSummary}
            onResumeProgressItem={handleResumeProgressItem}
            onOpenYouTubeVideo={handleOpenYouTubeVideo}
            isInWatchlist={isInWatchlist}
            onToggleWatchlist={handleToggleSummaryWatchlist}
          />
        )}

        {route.view === 'youtube' && (
          <YouTubePage
            query={route.query}
            onQueryChange={(q) =>
              navigate({ view: 'youtube', query: q }, { replace: true, preserveScroll: true })
            }
            onOpenVideo={handleOpenYouTubeVideo}
          />
        )}

        {route.view === 'watch-youtube' && (
          <YouTubeWatch
            key={route.videoId}
            videoId={route.videoId}
            onBack={goBack}
            onPlayNext={(video) => {
              rememberYouTubeVideos([video]);
              // In place of the finished one, so Back still returns to the episode list
              navigate({ view: 'watch-youtube', videoId: video.id }, { replace: true });
            }}
          />
        )}

        {route.view === 'movies' && (
          <CatalogPage
            mediaType="movie"
            onSelectMedia={handleSelectMedia}
            onPlayMedia={handlePlayMediaSummary}
            isInWatchlist={isInWatchlist}
            onToggleWatchlist={handleToggleSummaryWatchlist}
          />
        )}

        {route.view === 'tv' && (
          <CatalogPage
            mediaType="tv"
            onSelectMedia={handleSelectMedia}
            onPlayMedia={handlePlayMediaSummary}
            isInWatchlist={isInWatchlist}
            onToggleWatchlist={handleToggleSummaryWatchlist}
          />
        )}

        {route.view === 'browse' && (
          <BrowseCategoryPage
            key={route.category}
            category={route.category}
            onBack={goBack}
            onOpenSearch={(q) => navigate({ view: 'search', query: q })}
            onSelectMedia={handleSelectMedia}
            onPlayMedia={handlePlayMediaSummary}
            isInWatchlist={isInWatchlist}
            onToggleWatchlist={handleToggleSummaryWatchlist}
          />
        )}

        {route.view === 'search' && (
          <SearchBar
            query={route.query}
            onQueryChange={(q) =>
              navigate({ view: 'search', query: q }, { replace: true, preserveScroll: true })
            }
            onSelectMedia={handleSelectMedia}
            onPlayMedia={handlePlayMediaSummary}
            isInWatchlist={isInWatchlist}
            onToggleWatchlist={handleToggleSummaryWatchlist}
            onOpenYouTubeVideo={handleOpenYouTubeVideo}
            onOpenYouTubeSearch={(q) => navigate({ view: 'youtube', query: q })}
          />
        )}

        {route.view === 'continue-watching' && (
          <ContinueWatching
            continueItems={continueWatchingItems}
            allHistoryItems={recentlyWatchedItems}
            onResumeItem={handleResumeProgressItem}
            onStartFromBeginning={handleRestartProgressItem}
            onOpenDetails={handleOpenDetailsById}
            onRemoveItem={removeHistoryItem}
            onClearHistory={clearHistory}
            onBrowseHome={() => navigate({ view: 'home' })}
          />
        )}

        {route.view === 'my-list' && (
          <Watchlist
            items={watchlist}
            onSelect={handleOpenDetailsById}
            onPlay={handlePlayById}
            onRemove={removeFromWatchlist}
            onBrowseHome={() => navigate({ view: 'home' })}
          />
        )}

        {route.view === 'movie-details' && (
          <MovieDetails
            key={route.id}
            movieId={route.id}
            onBack={goBack}
            onPlayMovie={(movie, startMode) => {
              if (startMode === 'beginning') {
                resetItemProgress(movie.id, 'movie');
              }
              setMovieLaunchIntent({ tmdbId: movie.id, mode: startMode ?? 'prompt' });
              navigate({ view: 'watch-movie', id: movie.id });
            }}
            onSelectMedia={handleSelectMedia}
            onPlaySummary={handlePlayMediaSummary}
            isInWatchlist={isInWatchlist}
            onToggleWatchlist={toggleWatchlist}
            watchProgress={getItemProgress(route.id, 'movie')}
          />
        )}

        {route.view === 'tv-details' && (
          <TVDetails
            key={route.id}
            tvId={route.id}
            initialSeason={route.season}
            onBack={goBack}
            onPlayEpisode={(show, s, ep) =>
              navigate({ view: 'watch-tv', id: show.id, season: s, episode: ep })
            }
            onSelectMedia={handleSelectMedia}
            onPlaySummary={handlePlayMediaSummary}
            isInWatchlist={isInWatchlist}
            onToggleWatchlist={toggleWatchlist}
            watchProgress={getItemProgress(route.id, 'tv')}
            getEpisodeProgress={getEpisodeProgress}
          />
        )}

        {route.view === 'watch-movie' && (
          <VideoPlayer
            mode="movie"
            tmdbId={route.id}
            launchMode={
              movieLaunchIntent && movieLaunchIntent.tmdbId === route.id
                ? movieLaunchIntent.mode
                : 'prompt'
            }
            savedProgress={getItemProgress(route.id, 'movie')}
            onBack={goBack}
            onOpenDetails={handleOpenDetailsById}
            onSwitchEpisode={(id, s, ep) =>
              navigate({ view: 'watch-tv', id, season: s, episode: ep })
            }
            isInWatchlist={isInWatchlist}
            onToggleWatchlist={toggleWatchlist}
            onRecordPlaybackStart={recordPlaybackStart}
            onRecordProviderProgress={recordProviderProgress}
            onResetProgress={resetItemProgress}
            getEpisodeProgress={getEpisodeProgress}
          />
        )}

        {route.view === 'watch-tv' && (
          <VideoPlayer
            mode="tv"
            tmdbId={route.id}
            season={route.season}
            episode={route.episode}
            onBack={goBack}
            onOpenDetails={handleOpenDetailsById}
            onSwitchEpisode={(id, s, ep) =>
              navigate({ view: 'watch-tv', id, season: s, episode: ep })
            }
            isInWatchlist={isInWatchlist}
            onToggleWatchlist={toggleWatchlist}
            onRecordPlaybackStart={recordPlaybackStart}
            onRecordProviderProgress={recordProviderProgress}
            getEpisodeProgress={getEpisodeProgress}
          />
        )}

        {route.view === 'settings' && <SettingsPage onBack={goBack} />}
      </main>

      <Footer onNavigate={(r) => navigate(r)} />
      <MobileNavigation route={route} onNavigate={(r) => navigate(r)} />
      <TvPointerOverlay />
    </div>
    </CardMenuProvider>
  );
}
