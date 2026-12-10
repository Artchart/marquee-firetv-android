import { useCallback, useEffect, useState } from 'react';
import { BrowseCategoryPage } from './components/BrowseCategoryPage';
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
import { routeToUrl, useRouter } from './hooks/useRouter';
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

  return (
    <div className="min-h-screen flex flex-col bg-[#08080A] text-[#F4F4F5] overflow-x-hidden">
      <Navbar route={route} onNavigate={(r) => navigate(r)} scrolled={scrolled} />

      <main className="flex-1 min-w-0">
        {route.view === 'home' && (
          <HomePage
            continueWatchingItems={continueWatchingItems}
            onNavigate={(r) => navigate(r)}
            onSelectMedia={handleSelectMedia}
            onPlayMedia={handlePlayMediaSummary}
            onResumeProgressItem={handleResumeProgressItem}
            isInWatchlist={isInWatchlist}
            onToggleWatchlist={handleToggleSummaryWatchlist}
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
  );
}
