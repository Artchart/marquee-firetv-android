import { ArrowLeft, Bookmark, Check, Play, ShieldAlert, ShieldCheck, Tv } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useEndPageRestore, usePageSnapshot } from '../hooks/usePageSnapshot';
import {
  ApiError,
  fetchSeasonDetails,
  fetchTvDetails,
  getBackdropUrl,
  getPosterUrl,
} from '../services/tmdb';
import { formatLanguageName } from '../constants/languages';
import { isMarqueeShieldActive } from '../shield/protection';
import { updateShieldSettings, useMarqueeShield } from '../shield/storage';
import type {
  EpisodeItem,
  EpisodeProgressEntry,
  MediaSummary,
  MediaType,
  SeasonDetailsData,
  TVDetailsData,
  WatchProgressItem,
} from '../types/media';
import { ContentRow } from './ContentRow';
import { EpisodeCard } from './EpisodeCard';
import { ErrorNotice, HeroSkeleton, TmdbSetupNotice } from './FeedbackStates';
import { MovieCard } from './MovieCard';
import { SeasonSelector } from './SeasonSelector';

interface TVDetailsProps {
  tvId: number;
  initialSeason?: number;
  onBack: () => void;
  onPlayEpisode: (show: TVDetailsData, seasonNumber: number, episodeNumber: number) => void;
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
  getEpisodeProgress: (tmdbId: number, season: number, episode: number) => EpisodeProgressEntry | undefined;
}

export function TVDetails({
  tvId,
  initialSeason,
  onBack,
  onPlayEpisode,
  onSelectMedia,
  onPlaySummary,
  isInWatchlist,
  onToggleWatchlist,
  watchProgress,
  getEpisodeProgress,
}: TVDetailsProps) {
  // Back to this page (e.g. from the player): show it straight away, on the same season
  const snapshot = usePageSnapshot<{
    show: TVDetailsData;
    selectedSeason: number;
    seasonData: SeasonDetailsData | null;
  }>(`tv-${tvId}`);
  const restored = snapshot.restored;
  const [show, setShow] = useState<TVDetailsData | null>(restored?.show ?? null);
  const [loading, setLoading] = useState(!restored);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  const [selectedSeason, setSelectedSeason] = useState<number>(
    restored?.selectedSeason ?? initialSeason ?? 1
  );
  const [seasonData, setSeasonData] = useState<SeasonDetailsData | null>(
    restored?.seasonData ?? null
  );
  const [seasonLoading, setSeasonLoading] = useState(false);
  const [seasonError, setSeasonError] = useState<string | null>(null);
  const [seasonRetryTick, setSeasonRetryTick] = useState(0);
  const seasonCacheRef = useRef<Map<string, SeasonDetailsData>>(new Map());

  const [posterFailed, setPosterFailed] = useState(false);
  const [backdropFailed, setBackdropFailed] = useState(false);
  const { settings: shieldSettings } = useMarqueeShield();
  const shieldActive = isMarqueeShieldActive(shieldSettings);

  const loadShow = async () => {
    setLoading(true);
    setError(null);
    setErrorCode(null);
    setPosterFailed(false);
    setBackdropFailed(false);
    try {
      const data = await fetchTvDetails(tvId);
      setShow(data);

      const availableNums = data.seasons.map((s) => s.seasonNumber);
      const preferred =
        initialSeason !== undefined && availableNums.includes(initialSeason)
          ? initialSeason
          : watchProgress?.lastWatchedSeason !== undefined &&
              availableNums.includes(watchProgress.lastWatchedSeason)
            ? watchProgress.lastWatchedSeason
            : data.seasons.find((s) => s.seasonNumber >= 1)?.seasonNumber ??
              data.seasons[0]?.seasonNumber ??
              1;
      setSelectedSeason(preferred);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load TV show details.');
      setErrorCode(err instanceof ApiError ? err.code : 'LOAD_ERROR');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (snapshot.restoring.current) {
      if (restored?.seasonData) {
        seasonCacheRef.current.set(`${restored.show.id}-${restored.selectedSeason}`, restored.seasonData);
      }
      return;
    }
    seasonCacheRef.current.clear();
    setSeasonData(null);
    loadShow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tvId]);

  useEffect(() => {
    if (!show) return;
    let active = true;

    const cacheKey = `${show.id}-${selectedSeason}`;
    const cached = seasonCacheRef.current.get(cacheKey);
    if (cached) {
      setSeasonData(cached);
      setSeasonError(null);
      setSeasonLoading(false);
      return;
    }

    setSeasonLoading(true);
    setSeasonError(null);
    fetchSeasonDetails(show.id, selectedSeason)
      .then((data) => {
        if (!active) return;
        seasonCacheRef.current.set(cacheKey, data);
        setSeasonData(data);
      })
      .catch((err) => {
        if (!active) return;
        setSeasonError(err instanceof Error ? err.message : 'Unable to load episodes for this season.');
      })
      .finally(() => {
        if (active) setSeasonLoading(false);
      });

    return () => {
      active = false;
    };
  }, [show, selectedSeason, seasonRetryTick]);

  useEndPageRestore(snapshot.restoring);

  useEffect(() => {
    if (!show) return;
    const forSeason = seasonData && seasonCacheRef.current.get(`${show.id}-${selectedSeason}`) === seasonData;
    snapshot.save({ show, selectedSeason, seasonData: forSeason ? seasonData : null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show, selectedSeason, seasonData]);

  const primaryPlayTarget = useMemo(() => {
    if (!show) return { season: 1, episode: 1 };
    if (
      watchProgress?.lastWatchedSeason !== undefined &&
      watchProgress?.lastWatchedEpisode !== undefined
    ) {
      return {
        season: watchProgress.lastWatchedSeason,
        episode: watchProgress.lastWatchedEpisode,
      };
    }
    const firstEp = seasonData?.episodes[0]?.episodeNumber ?? 1;
    return { season: selectedSeason, episode: firstEp };
  }, [show, watchProgress, seasonData, selectedSeason]);

  if (loading) {
    return (
      <div className="pt-14">
        <HeroSkeleton />
      </div>
    );
  }

  if (error || !show) {
    if (errorCode === 'TMDB_KEY_MISSING' || errorCode === 'TMDB_KEY_INVALID') {
      return (
        <div className="pt-20">
          <TmdbSetupNotice onRetry={loadShow} />
        </div>
      );
    }
    return (
      <div className="pt-20">
        <ErrorNotice
          title={errorCode === 'NOT_FOUND' ? 'TV show not found' : 'Unable to load TV show'}
          message={error || 'The requested TV show could not be loaded.'}
          onRetry={loadShow}
        />
      </div>
    );
  }

  const backdropUrl = !backdropFailed ? getBackdropUrl(show.backdropPath, 'w1280') : null;
  const posterUrl = !posterFailed ? getPosterUrl(show.posterPath, 'w500') : null;
  const originalLanguageName = formatLanguageName(show.originalLanguage);
  const saved = isInWatchlist(show.id, 'tv');
  const hasResume =
    watchProgress?.lastWatchedSeason !== undefined &&
    watchProgress?.lastWatchedEpisode !== undefined;

  return (
    <div className="pb-12">
      {/* Backdrop Hero */}
      <section className="relative w-full min-h-[520px] lg:min-h-[600px] flex items-end overflow-hidden bg-[#0A0A0D]">
        {backdropUrl ? (
          <img
            src={backdropUrl}
            alt={`${show.title} backdrop`}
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
            <div className="w-40 sm:w-48 lg:w-56 aspect-[2/3] rounded-xl overflow-hidden bg-[#141418] border border-white/12 shadow-2xl shrink-0">
              {posterUrl ? (
                <img
                  src={posterUrl}
                  alt={`${show.title} poster`}
                  referrerPolicy="no-referrer"
                  onError={() => setPosterFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center text-zinc-500">
                  <Tv className="w-8 h-8 mb-2" />
                  <span className="text-xs">{show.title}</span>
                </div>
              )}
            </div>

            <div className="flex-1 min-w-0 max-w-3xl">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs sm:text-sm text-zinc-300 tabular-nums mb-2.5">
                <span className="text-[#E50914] font-semibold">TV Series</span>
                {(show.firstAirDate || show.releaseYear) && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>First aired {show.firstAirDate || show.releaseYear}</span>
                  </>
                )}
                {show.numberOfSeasons > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      {show.numberOfSeasons} {show.numberOfSeasons === 1 ? 'Season' : 'Seasons'}
                    </span>
                  </>
                )}
                {show.voteAverage > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{show.voteAverage.toFixed(1)} / 10</span>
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
                {show.title}
              </h1>

              {show.genres.length > 0 && (
                <p className="mt-3 text-xs sm:text-sm font-medium text-zinc-300">
                  {show.genres.map((g) => g.name).join(' · ')}
                </p>
              )}

              <p className="mt-4 text-sm sm:text-base text-zinc-300 leading-relaxed max-w-2xl">
                {show.overview || 'No series synopsis available.'}
              </p>

              <div data-tv-row="details-actions" className="mt-6 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  data-tv-autofocus="true"
                  data-tv-play-action="true"
                  onClick={() =>
                    onPlayEpisode(show, primaryPlayTarget.season, primaryPlayTarget.episode)
                  }
                  className="min-h-[44px] px-6 py-2.5 rounded-lg bg-[#E50914] hover:bg-[#F40A17] text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>
                    {hasResume
                      ? `Watch S${primaryPlayTarget.season} E${primaryPlayTarget.episode}`
                      : `Play S${primaryPlayTarget.season} E${primaryPlayTarget.episode}`}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    onToggleWatchlist({
                      tmdbId: show.id,
                      type: 'tv',
                      title: show.title,
                      posterPath: show.posterPath,
                      backdropPath: show.backdropPath,
                      releaseYear: show.releaseYear,
                      voteAverage: show.voteAverage,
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

      {/* Seasons & Episodes Section */}
      <section className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 py-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
          <div>
            <h2 className="font-display text-xl sm:text-2xl font-bold text-white">Episodes</h2>
            {seasonData && (
              <p className="text-xs sm:text-sm text-zinc-400 mt-0.5 tabular-nums">
                {seasonData.name} · {seasonData.episodes.length}{' '}
                {seasonData.episodes.length === 1 ? 'Episode' : 'Episodes'}
              </p>
            )}
          </div>
          <SeasonSelector
            seasons={show.seasons}
            selectedSeason={selectedSeason}
            onSelectSeason={(s) => setSelectedSeason(s)}
          />
        </div>

        {seasonLoading && (
          <div className="space-y-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                className="h-40 rounded-xl bg-[#111116] border border-white/8 animate-pulse"
              />
            ))}
          </div>
        )}

        {!seasonLoading && seasonError && (
          <ErrorNotice
            title="Could not load season episodes"
            message={seasonError}
            onRetry={() => {
              seasonCacheRef.current.delete(`${show.id}-${selectedSeason}`);
              setSeasonRetryTick((t) => t + 1);
            }}
          />
        )}

        {!seasonLoading && !seasonError && seasonData && (
          <>
            {seasonData.episodes.length === 0 ? (
              <p className="text-sm text-zinc-400 py-8">
                No episodes are listed for this season yet on TMDB.
              </p>
            ) : (
              <div className="space-y-4">
                {seasonData.episodes.map((ep: EpisodeItem) => {
                  const epProg = getEpisodeProgress(show.id, selectedSeason, ep.episodeNumber);
                  return (
                    <EpisodeCard
                      key={ep.id || `${selectedSeason}-${ep.episodeNumber}`}
                      episode={ep}
                      progressPercentage={epProg?.progressPercentage}
                      onPlay={(episode) => onPlayEpisode(show, selectedSeason, episode.episodeNumber)}
                    />
                  );
                })}
              </div>
            )}
          </>
        )}
      </section>

      {/* Recommendations */}
      {show.recommendations.length > 0 && (
        <ContentRow title="Similar Series">
          {show.recommendations.map((rec) => (
            <MovieCard
              key={rec.id}
              id={rec.id}
              mediaType="tv"
              title={rec.title}
              posterPath={rec.posterPath}
              releaseYear={rec.releaseYear}
              voteAverage={rec.voteAverage}
              inWatchlist={isInWatchlist(rec.id, 'tv')}
              onSelect={() => onSelectMedia(rec)}
              onPlay={() => onPlaySummary(rec)}
              onToggleWatchlist={() =>
                onToggleWatchlist({
                  tmdbId: rec.id,
                  type: 'tv',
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
