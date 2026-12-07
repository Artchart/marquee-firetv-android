import { useEffect, useState } from 'react';
import {
  ApiError,
  fetchMoviesCategory,
  fetchTrending,
  fetchTvCategory,
} from '../services/tmdb';
import type { AppRoute, MediaSummary, MediaType, WatchProgressItem } from '../types/media';
import { ContentRow } from './ContentRow';
import { ErrorNotice, HeroSkeleton, RowSkeleton, TmdbSetupNotice } from './FeedbackStates';
import { HeroBanner } from './HeroBanner';
import { MovieCard } from './MovieCard';

interface HomePageProps {
  continueWatchingItems: WatchProgressItem[];
  recentlyWatchedItems: WatchProgressItem[];
  onNavigate: (route: AppRoute) => void;
  onSelectMedia: (item: MediaSummary) => void;
  onPlayMedia: (item: MediaSummary) => void;
  onResumeProgressItem: (item: WatchProgressItem) => void;
  isInWatchlist: (id: number, type: MediaType) => boolean;
  onToggleWatchlist: (item: MediaSummary) => void;
}

interface HomeData {
  featured: MediaSummary[];
  trendingMovies: MediaSummary[];
  popularMovies: MediaSummary[];
  popularTv: MediaSummary[];
  topRatedMovies: MediaSummary[];
  topRatedTv: MediaSummary[];
}

export function HomePage({
  continueWatchingItems,
  recentlyWatchedItems,
  onNavigate,
  onSelectMedia,
  onPlayMedia,
  onResumeProgressItem,
  isInWatchlist,
  onToggleWatchlist,
}: HomePageProps) {
  const [data, setData] = useState<HomeData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  const loadHome = async () => {
    setLoading(true);
    setError(null);
    setErrorCode(null);
    try {
      const [
        trendingAllRes,
        trendingMoviesRes,
        popularMoviesRes,
        popularTvRes,
        topMoviesRes,
        topTvRes,
      ] = await Promise.all([
        fetchTrending('all', 'week', 1),
        fetchTrending('movie', 'day', 1),
        fetchMoviesCategory('popular', 1),
        fetchTvCategory('popular', 1),
        fetchMoviesCategory('top_rated', 1),
        fetchTvCategory('top_rated', 1),
      ]);

      const featuredPool = trendingAllRes.results.filter((m) => m.backdropPath).slice(0, 5);
      setData({
        featured: featuredPool.length > 0 ? featuredPool : trendingMoviesRes.results.slice(0, 5),
        trendingMovies: trendingMoviesRes.results,
        popularMovies: popularMoviesRes.results,
        popularTv: popularTvRes.results,
        topRatedMovies: topMoviesRes.results,
        topRatedTv: topTvRes.results,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load catalog.');
      setErrorCode(err instanceof ApiError ? err.code : 'LOAD_ERROR');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadHome();
  }, []);

  if (loading) {
    return (
      <div>
        <HeroSkeleton />
        <RowSkeleton />
        <RowSkeleton />
        <RowSkeleton />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="pt-20">
        {errorCode === 'TMDB_KEY_MISSING' || errorCode === 'TMDB_KEY_INVALID' ? (
          <TmdbSetupNotice onRetry={loadHome} />
        ) : (
          <ErrorNotice
            title="Unable to load streaming catalog"
            message={error || 'Could not retrieve data from TMDB.'}
            onRetry={loadHome}
          />
        )}

        {continueWatchingItems.length > 0 && (
          <ContentRow
            title="Continue Watching"
            actionLabel="View All"
            onAction={() => onNavigate({ view: 'continue-watching' })}
          >
            {continueWatchingItems.map((item) => (
              <MovieCard
                key={`cw-fallback-${item.type}-${item.tmdbId}`}
                id={item.tmdbId}
                mediaType={item.type}
                title={item.title}
                posterPath={item.posterPath}
                releaseYear={item.releaseYear}
                progressPercentage={item.progressPercentage}
                subtitleOverride={
                  item.type === 'tv' && item.lastWatchedSeason && item.lastWatchedEpisode
                    ? `S${item.lastWatchedSeason} E${item.lastWatchedEpisode}`
                    : item.releaseYear || 'Movie'
                }
                onSelect={() => onResumeProgressItem(item)}
                onPlay={() => onResumeProgressItem(item)}
              />
            ))}
          </ContentRow>
        )}
      </div>
    );
  }

  return (
    <div className="pb-6">
      <HeroBanner
        items={data.featured}
        onPlay={onPlayMedia}
        onDetails={onSelectMedia}
        isInWatchlist={isInWatchlist}
        onToggleWatchlist={onToggleWatchlist}
      />

      <div className="-mt-6 relative z-20 space-y-2">
        {continueWatchingItems.length > 0 && (
          <ContentRow
            title="Continue Watching"
            actionLabel="Manage History"
            onAction={() => onNavigate({ view: 'continue-watching' })}
          >
            {continueWatchingItems.map((item) => {
              const subtitle =
                item.type === 'tv' && item.lastWatchedSeason && item.lastWatchedEpisode
                  ? `S${item.lastWatchedSeason} E${item.lastWatchedEpisode}${
                      item.progressPercentage > 0 ? ` · ${Math.round(item.progressPercentage)}%` : ''
                    }`
                  : item.progressPercentage > 0
                    ? `${item.releaseYear ? `${item.releaseYear} · ` : ''}${Math.round(
                        item.progressPercentage
                      )}%`
                    : item.releaseYear || 'Movie';

              return (
                <MovieCard
                  key={`cw-${item.type}-${item.tmdbId}`}
                  id={item.tmdbId}
                  mediaType={item.type}
                  title={item.title}
                  posterPath={item.posterPath}
                  releaseYear={item.releaseYear}
                  progressPercentage={item.progressPercentage}
                  subtitleOverride={subtitle}
                  onSelect={() => onResumeProgressItem(item)}
                  onPlay={() => onResumeProgressItem(item)}
                />
              );
            })}
          </ContentRow>
        )}

        {recentlyWatchedItems.length > 0 && (
          <ContentRow
            title="Recently Watched"
            actionLabel="View All"
            onAction={() => onNavigate({ view: 'continue-watching' })}
          >
            {recentlyWatchedItems.slice(0, 12).map((item) => (
              <MovieCard
                key={`rw-${item.type}-${item.tmdbId}`}
                id={item.tmdbId}
                mediaType={item.type}
                title={item.title}
                posterPath={item.posterPath}
                releaseYear={item.releaseYear}
                progressPercentage={item.progressPercentage}
                onSelect={() =>
                  onNavigate(
                    item.type === 'tv'
                      ? { view: 'tv-details', id: item.tmdbId }
                      : { view: 'movie-details', id: item.tmdbId }
                  )
                }
                onPlay={() => onResumeProgressItem(item)}
              />
            ))}
          </ContentRow>
        )}

        <ContentRow
          title="Trending Movies"
          actionLabel="Explore Movies"
          onAction={() => onNavigate({ view: 'movies' })}
        >
          {data.trendingMovies.map((item) => (
            <MovieCard
              key={`trending-${item.id}`}
              id={item.id}
              mediaType="movie"
              title={item.title}
              posterPath={item.posterPath}
              releaseYear={item.releaseYear}
              voteAverage={item.voteAverage}
              inWatchlist={isInWatchlist(item.id, 'movie')}
              onSelect={() => onSelectMedia(item)}
              onPlay={() => onPlayMedia(item)}
              onToggleWatchlist={() => onToggleWatchlist(item)}
            />
          ))}
        </ContentRow>

        <ContentRow
          title="Popular Movies"
          actionLabel="View Movies"
          onAction={() => onNavigate({ view: 'movies' })}
        >
          {data.popularMovies.map((item) => (
            <MovieCard
              key={`pop-movie-${item.id}`}
              id={item.id}
              mediaType="movie"
              title={item.title}
              posterPath={item.posterPath}
              releaseYear={item.releaseYear}
              voteAverage={item.voteAverage}
              inWatchlist={isInWatchlist(item.id, 'movie')}
              onSelect={() => onSelectMedia(item)}
              onPlay={() => onPlayMedia(item)}
              onToggleWatchlist={() => onToggleWatchlist(item)}
            />
          ))}
        </ContentRow>

        <ContentRow
          title="Popular TV Shows"
          actionLabel="Explore TV Shows"
          onAction={() => onNavigate({ view: 'tv' })}
        >
          {data.popularTv.map((item) => (
            <MovieCard
              key={`pop-tv-${item.id}`}
              id={item.id}
              mediaType="tv"
              title={item.title}
              posterPath={item.posterPath}
              releaseYear={item.releaseYear}
              voteAverage={item.voteAverage}
              inWatchlist={isInWatchlist(item.id, 'tv')}
              onSelect={() => onSelectMedia(item)}
              onPlay={() => onPlayMedia(item)}
              onToggleWatchlist={() => onToggleWatchlist(item)}
            />
          ))}
        </ContentRow>

        <ContentRow title="Top-Rated Movies">
          {data.topRatedMovies.map((item) => (
            <MovieCard
              key={`top-movie-${item.id}`}
              id={item.id}
              mediaType="movie"
              title={item.title}
              posterPath={item.posterPath}
              releaseYear={item.releaseYear}
              voteAverage={item.voteAverage}
              inWatchlist={isInWatchlist(item.id, 'movie')}
              onSelect={() => onSelectMedia(item)}
              onPlay={() => onPlayMedia(item)}
              onToggleWatchlist={() => onToggleWatchlist(item)}
            />
          ))}
        </ContentRow>

        <ContentRow title="Top-Rated TV Shows">
          {data.topRatedTv.map((item) => (
            <MovieCard
              key={`top-tv-${item.id}`}
              id={item.id}
              mediaType="tv"
              title={item.title}
              posterPath={item.posterPath}
              releaseYear={item.releaseYear}
              voteAverage={item.voteAverage}
              inWatchlist={isInWatchlist(item.id, 'tv')}
              onSelect={() => onSelectMedia(item)}
              onPlay={() => onPlayMedia(item)}
              onToggleWatchlist={() => onToggleWatchlist(item)}
            />
          ))}
        </ContentRow>
      </div>
    </div>
  );
}
