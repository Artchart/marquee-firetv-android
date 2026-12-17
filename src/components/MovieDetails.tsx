import { ArrowLeft, Bookmark, Check, Film, Play, RotateCcw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useEndPageRestore, usePageSnapshot } from '../hooks/usePageSnapshot';
import {
  ApiError,
  fetchMovieDetails,
  getBackdropUrl,
  getPosterUrl,
} from '../services/tmdb';
import { formatLanguageName } from '../constants/languages';
import { isMarqueeShieldActive } from '../shield/protection';
import { updateShieldSettings, useMarqueeShield } from '../shield/storage';
import type {
  MediaSummary,
  MediaType,
  MovieDetailsData,
  PlaybackStartMode,
  WatchProgressItem,
} from '../types/media';
import {
  formatPlaybackTime,
  hasResumableMovieProgress,
  isMovieCompleted,
} from '../utils/watchProgress';
import { ContentRow } from './ContentRow';
import { ErrorNotice, HeroSkeleton, TmdbSetupNotice } from './FeedbackStates';
import { MovieCard } from './MovieCard';

interface MovieDetailsProps {
  movieId: number;
  onBack: () => void;
  onPlayMovie: (movie: MovieDetailsData, startMode?: PlaybackStartMode) => void;
  onSelectMedia: (item: MediaSummary) => void;
  onPlaySummary: (item: MediaSummary) => void;
  isInWatchlist: (id: number, type: MediaType) => boolean;
  onToggleWatchlist: (item: {
    tmdbId: number;
    type: MediaType;
    title: string;
    posterPath: string | null;
    backdropPath: string | null;
    releaseYear: string;
    voteAverage: number;
  }) => void;
  watchProgress?: WatchProgressItem;
}

function formatRuntime(minutes: number | null): string | null {
  if (!minutes || minutes <= 0) return null;
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hrs === 0) return `${mins}m`;
  return `${hrs}h ${mins}m`;
}

export function MovieDetails({
  movieId,
  onBack,
  onPlayMovie,
  onSelectMedia,
  onPlaySummary,
  isInWatchlist,
  onToggleWatchlist,
  watchProgress,
}: MovieDetailsProps) {
  // Back to this page (e.g. from the player): show it straight away, as it was
  const snapshot = usePageSnapshot<MovieDetailsData>(`movie-${movieId}`);
  const [movie, setMovie] = useState<MovieDetailsData | null>(snapshot.restored);
  const [loading, setLoading] = useState(!snapshot.restored);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [posterFailed, setPosterFailed] = useState(false);
  const [backdropFailed, setBackdropFailed] = useState(false);
  const { settings: shieldSettings } = useMarqueeShield();
  const shieldActive = isMarqueeShieldActive(shieldSettings);

  const loadMovie = async () => {
    setLoading(true);
    setError(null);
    setErrorCode(null);
    setPosterFailed(false);
    setBackdropFailed(false);
    try {
      const data = await fetchMovieDetails(movieId);
      setMovie(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load movie details.');
      setErrorCode(err instanceof ApiError ? err.code : 'LOAD_ERROR');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (snapshot.restoring.current) return;
    loadMovie();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [movieId]);

  useEndPageRestore(snapshot.restoring);

  useEffect(() => {
    if (movie) snapshot.save(movie);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [movie]);

  if (loading) {
    return (
      <div className="pt-14">
        <HeroSkeleton />
      </div>
    );
  }

  if (error || !movie) {
    if (errorCode === 'TMDB_KEY_MISSING' || errorCode === 'TMDB_KEY_INVALID') {
      return (
        <div className="pt-20">
          <TmdbSetupNotice onRetry={loadMovie} />
        </div>
      );
    }
    return (
      <div className="pt-20">
        <ErrorNotice
          title={errorCode === 'NOT_FOUND' ? 'Movie not found' : 'Unable to load movie'}
          message={error || 'The requested movie could not be loaded.'}
          onRetry={loadMovie}
        />
      </div>
    );
  }

  const backdropUrl = !backdropFailed ? getBackdropUrl(movie.backdropPath, 'w1280') : null;
  const posterUrl = !posterFailed ? getPosterUrl(movie.posterPath, 'w500') : null;
  const runtimeLabel = formatRuntime(movie.runtime);
  const originalLanguageName = formatLanguageName(movie.originalLanguage);
  const saved = isInWatchlist(movie.id, 'movie');
  const resumable = hasResumableMovieProgress(watchProgress);
  const completed = isMovieCompleted(watchProgress);

  return (
    <div className="pb-12">
      {/* Cinematic Backdrop Header */}
      <section className="relative w-full min-h-[520px] lg:min-h-[600px] flex items-end overflow-hidden bg-[#0A0A0D]">
        {backdropUrl ? (
          <img
            src={backdropUrl}
            alt={`${movie.title} backdrop`}
            referrerPolicy="no-referrer"
            onError={() => setBackdropFailed(true)}
            className="absolute inset-0 w-full h-full object-cover object-center"
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-[#1B1114] via-[#0E0E12] to-[#08080A]" />
        )}

        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-[#08080A] via-[#08080A]/75 to-[#08080A]/35"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-[#08080A]/95 via-[#08080A]/65 to-transparent"
        />

        <div className="relative z-10 max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-10 pt-24 pb-10">
          <button
            type="button"
            onClick={onBack}
            className="mb-6 min-h-[40px] px-3.5 py-2 rounded-lg bg-white/10 hover:bg-white/18 border border-white/12 text-zinc-200 text-xs sm:text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back</span>
          </button>

          <div className="flex flex-col md:flex-row gap-7 lg:gap-10 items-start md:items-end">
            {/* Poster */}
            <div className="w-40 sm:w-48 lg:w-56 aspect-[2/3] rounded-xl overflow-hidden bg-[#141418] border border-white/12 shadow-2xl shrink-0">
              {posterUrl ? (
                <img
                  src={posterUrl}
                  alt={`${movie.title} poster`}
                  referrerPolicy="no-referrer"
                  onError={() => setPosterFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center text-zinc-500">
                  <Film className="w-8 h-8 mb-2" />
                  <span className="text-xs">{movie.title}</span>
                </div>
              )}
            </div>

            {/* Metadata & Actions */}
            <div className="flex-1 min-w-0 max-w-3xl">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs sm:text-sm text-zinc-300 tabular-nums mb-2.5">
                <span className="text-[#E50914] font-semibold">Movie</span>
                {(movie.releaseDate || movie.releaseYear) && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{movie.releaseDate || movie.releaseYear}</span>
                  </>
                )}
                {runtimeLabel && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{runtimeLabel}</span>
                  </>
                )}
                {movie.voteAverage > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{movie.voteAverage.toFixed(1)} / 10</span>
                  </>
                )}
                {originalLanguageName && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>Original Language: {originalLanguageName}</span>
                  </>
                )}
              </div>

              <h1 className="font-display text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight text-white [text-wrap:balance] leading-[1.08]">
                {movie.title}
              </h1>

              {movie.tagline && (
                <p className="mt-2 text-sm sm:text-base italic text-zinc-400">
                  {movie.tagline}
                </p>
              )}

              {movie.genres.length > 0 && (
                <p className="mt-3 text-xs sm:text-sm font-medium text-zinc-300">
                  {movie.genres.map((g) => g.name).join(' · ')}
                </p>
              )}

              <p className="mt-4 text-sm sm:text-base text-zinc-300 leading-relaxed max-w-2xl">
                {movie.overview || 'No synopsis available for this movie.'}
              </p>

              {watchProgress && (resumable || completed || watchProgress.progressPercentage > 0) && (
                <div className="mt-4 max-w-sm">
                  <div className="flex items-center justify-between text-xs text-zinc-300 tabular-nums mb-1.5 gap-3">
                    <span>
                      {completed
                        ? 'Completed'
                        : resumable
                          ? `Paused at ${formatPlaybackTime(watchProgress.watchedDuration)}`
                          : 'Watched'}
                    </span>
                    <span>
                      {!completed && watchProgress.totalDuration > 0
                        ? `${formatPlaybackTime(watchProgress.watchedDuration)} / ${formatPlaybackTime(
                            watchProgress.totalDuration
                          )} · ${Math.round(watchProgress.progressPercentage)}%`
                        : `${Math.round(watchProgress.progressPercentage)}%`}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-white/15 overflow-hidden">
                    <div
                      className="h-full bg-[#E50914]"
                      style={{ width: `${Math.min(100, watchProgress.progressPercentage)}%` }}
                    />
                  </div>
                </div>
              )}

              <div data-tv-row="details-actions" className="mt-6 flex flex-wrap items-center gap-3">
                {resumable && watchProgress ? (
                  <>
                    <button
                      type="button"
                      data-tv-autofocus="true"
                      data-tv-play-action="true"
                      onClick={() => onPlayMovie(movie, 'resume')}
                      className="min-h-[44px] px-6 py-2.5 rounded-lg bg-[#E50914] hover:bg-[#F40A17] text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                    >
                      <Play className="w-4 h-4 fill-current" />
                      <span>Resume · {formatPlaybackTime(watchProgress.watchedDuration)}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onPlayMovie(movie, 'beginning')}
                      className="min-h-[44px] px-5 py-2.5 rounded-lg bg-white/10 hover:bg-white/18 border border-white/15 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                    >
                      <RotateCcw className="w-4 h-4" />
                      <span>Start from Beginning</span>
                    </button>
                  </>
                ) : completed ? (
                  <button
                    type="button"
                    data-tv-autofocus="true"
                    data-tv-play-action="true"
                    onClick={() => onPlayMovie(movie, 'beginning')}
                    className="min-h-[44px] px-6 py-2.5 rounded-lg bg-[#E50914] hover:bg-[#F40A17] text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>Replay</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    data-tv-autofocus="true"
                    data-tv-play-action="true"
                    onClick={() => onPlayMovie(movie, 'beginning')}
                    className="min-h-[44px] px-6 py-2.5 rounded-lg bg-[#E50914] hover:bg-[#F40A17] text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    <span>Play Movie</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() =>
                    onToggleWatchlist({
                      tmdbId: movie.id,
                      type: 'movie',
                      title: movie.title,
                      posterPath: movie.posterPath,
                      backdropPath: movie.backdropPath,
                      releaseYear: movie.releaseYear,
                      voteAverage: movie.voteAverage,
                    })
                  }
                  className="min-h-[44px] px-5 py-2.5 rounded-lg bg-white/10 hover:bg-white/18 border border-white/15 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                >
                  {saved ? (
                    <>
                      <Check className="w-4 h-4 text-[#E50914]" />
                      <span>In My List</span>
                    </>
                  ) : (
                    <>
                      <Bookmark className="w-4 h-4" />
                      <span>Add to My List</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  role="switch"
                  aria-checked={shieldSettings.enabled}
                  aria-label={`ROCKY Shield ad blocker (${shieldActive ? 'On' : 'Off'}). Activate to switch.`}
                  onClick={() => updateShieldSettings({ enabled: !shieldSettings.enabled })}
                  className={`min-h-[44px] px-4 py-2.5 rounded-lg border text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white ${
                    shieldActive
                      ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/40 text-emerald-200'
                      : 'bg-red-500/12 hover:bg-red-500/20 border-red-500/35 text-red-200'
                  }`}
                >
                  {shieldActive ? (
                    <ShieldCheck className="w-4 h-4 shrink-0 text-emerald-400" />
                  ) : (
                    <ShieldAlert className="w-4 h-4 shrink-0 text-red-400" />
                  )}
                  <span>{shieldActive ? 'Shield: On' : 'Shield: Off'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Cast Section */}
      {movie.cast.length > 0 && (
        <section className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 py-8">
          <h2 className="font-display text-lg sm:text-xl font-bold text-white mb-4">Top Cast</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3.5">
            {movie.cast.slice(0, 6).map((person) => (
              <div
                key={person.id}
                className="rounded-xl bg-[#111116] border border-white/8 p-3.5"
              >
                <p className="text-sm font-semibold text-white truncate">{person.name}</p>
                <p className="text-xs text-zinc-400 truncate mt-0.5">{person.character || 'Cast'}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Recommendations */}
      {movie.recommendations.length > 0 && (
        <ContentRow title="More Like This">
          {movie.recommendations.map((rec) => (
            <MovieCard
              key={rec.id}
              id={rec.id}
              mediaType="movie"
              title={rec.title}
              posterPath={rec.posterPath}
              releaseYear={rec.releaseYear}
              voteAverage={rec.voteAverage}
              inWatchlist={isInWatchlist(rec.id, 'movie')}
              onSelect={() => onSelectMedia(rec)}
              onPlay={() => onPlaySummary(rec)}
              onToggleWatchlist={() =>
                onToggleWatchlist({
                  tmdbId: rec.id,
                  type: 'movie',
                  title: rec.title,
                  posterPath: rec.posterPath,
                  backdropPath: rec.backdropPath,
                  releaseYear: rec.releaseYear,
                  voteAverage: rec.voteAverage,
                })
              }
            />
          ))}
        </ContentRow>
      )}
    </div>
  );
}
