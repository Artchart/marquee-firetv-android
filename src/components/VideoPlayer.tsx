import {
  AlertTriangle,
  ArrowLeft,
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  Gamepad2,
  Info,
  Loader2,
  Maximize,
  Minimize,
  MousePointer,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { formatLanguageName } from '../constants/languages';
import {
  DEFAULT_PROVIDER_ID,
  getDisabledProviders,
  getEnabledProviders,
  getProviderById,
  isApprovedProviderUrl,
} from '../providers/adapters';
import type { ProviderId } from '../providers/types';
import { useServerNames } from '../providers/displayNames';
import {
  ApiError,
  fetchMovieDetails,
  fetchSeasonDetails,
  fetchTvDetails,
} from '../services/tmdb';
import { getProviderShieldStatus } from '../shield/protection';
import {
  setActiveShieldProvider,
  updateShieldSettings,
  useMarqueeShield,
} from '../shield/storage';
import { useRemoteControlMode } from '../utils/remoteControlMode';
import {
  formatPlaybackTime,
  getProviderResumeCapabilities,
  hasResumableMovieProgress,
  isMovieCompleted,
} from '../utils/watchProgress';
import type {
  EpisodeItem,
  EpisodeProgressEntry,
  MediaType,
  MovieDetailsData,
  PlaybackStartMode,
  SeasonDetailsData,
  TVDetailsData,
  WatchProgressItem,
} from '../types/media';
import { EpisodeCard } from './EpisodeCard';
import { ErrorNotice, TmdbSetupNotice } from './FeedbackStates';
import {
  PlayerSourceVariants,
  type PlayerTrackOption,
  type RemotePlayerControlState,
} from './PlayerSourceVariants';
import { ProviderSelector } from './ProviderSelector';
import { SeasonSelector } from './SeasonSelector';
import { TvPlayerOverlay } from './TvPlayerOverlay';
import { TvWatchMenu, type TvMenuApi, type TvMenuItem } from './TvWatchMenu';

import { isTvEnvironment } from '../utils/tvEnvironment';

const PREFERRED_PROVIDER_STORAGE_KEY = 'marquee_preferred_provider_v1';
/** Auto-play next episode: the card shows this many seconds before the end, then counts down */
const AUTO_NEXT_SHOW_AT_S = 30;
const AUTO_NEXT_COUNTDOWN_S = 10;

function readPreferredProvider(): ProviderId {
  try {
    const saved = window.localStorage.getItem(PREFERRED_PROVIDER_STORAGE_KEY);
    return getProviderById(saved).id;
  } catch {
    return DEFAULT_PROVIDER_ID;
  }
}

interface VideoPlayerProps {
  mode: 'movie' | 'tv';
  tmdbId: number;
  season?: number;
  episode?: number;
  launchMode?: PlaybackStartMode;
  savedProgress?: WatchProgressItem;
  onResetProgress?: (tmdbId: number, type: MediaType) => void;
  onBack: () => void;
  onOpenDetails: (id: number, type: MediaType) => void;
  onSwitchEpisode: (tvId: number, season: number, episode: number) => void;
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
  onRecordPlaybackStart: (meta: {
    tmdbId: number;
    type: MediaType;
    providerId?: ProviderId;
    title: string;
    posterPath: string | null;
    backdropPath: string | null;
    releaseYear?: string;
    season?: number;
    episode?: number;
  }) => void;
  onRecordProviderProgress: (progress: {
    tmdbId: number;
    type: MediaType;
    providerId: ProviderId;
    season?: number;
    episode?: number;
    watchedDuration: number;
    totalDuration: number;
    immediate?: boolean;
    title?: string;
    posterPath?: string | null;
    backdropPath?: string | null;
    releaseYear?: string;
  }) => void;
  getEpisodeProgress: (tmdbId: number, season: number, episode: number) => EpisodeProgressEntry | undefined;
}

export function VideoPlayer({
  mode,
  tmdbId,
  season = 1,
  episode = 1,
  launchMode = 'prompt',
  savedProgress,
  onResetProgress,
  onBack,
  onOpenDetails,
  onSwitchEpisode,
  isInWatchlist,
  onToggleWatchlist,
  onRecordPlaybackStart,
  onRecordProviderProgress,
  getEpisodeProgress,
}: VideoPlayerProps) {
  const [movieData, setMovieData] = useState<MovieDetailsData | null>(null);
  const [tvData, setTvData] = useState<TVDetailsData | null>(null);
  const [seasonData, setSeasonData] = useState<SeasonDetailsData | null>(null);
  const [metaLoading, setMetaLoading] = useState(true);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [metaErrorCode, setMetaErrorCode] = useState<string | null>(null);

  const [browseSeason, setBrowseSeason] = useState<number>(season);
  const [browseSeasonData, setBrowseSeasonData] = useState<SeasonDetailsData | null>(null);
  const [browseSeasonLoading, setBrowseSeasonLoading] = useState(false);

  const enabledProviders = useMemo(() => getEnabledProviders(), []);
  const disabledProviders = useMemo(() => getDisabledProviders(), []);
  const [selectedProviderId, setSelectedProviderId] = useState<ProviderId>(() =>
    readPreferredProvider()
  );
  const selectedProvider = useMemo(
    () => getProviderById(selectedProviderId),
    [selectedProviderId]
  );
  // "Server 3" on screen; the real name too only with the owner code
  const names = useServerNames();
  const selectedProviderLabel = names.server(selectedProvider);

  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [playerReloadKey, setPlayerReloadKey] = useState(0);

  const [vidriftDiscovering, setVidriftDiscovering] = useState(false);
  const [vidriftStateReady, setVidriftStateReady] = useState(false);
  const [vidriftPaused, setVidriftPaused] = useState(false);
  const [vidriftMuted, setVidriftMuted] = useState(false);
  const [vidriftVolume, setVidriftVolume] = useState(1);
  const [vidriftAudios, setVidriftAudios] = useState<PlayerTrackOption[]>([]);
  const [vidriftActiveAudio, setVidriftActiveAudio] = useState<string | number | null>(null);
  const [vidriftSources, setVidriftSources] = useState<PlayerTrackOption[]>([]);
  const [vidriftActiveSource, setVidriftActiveSource] = useState<string | number | null>(null);
  const [vidriftServers, setVidriftServers] = useState<PlayerTrackOption[]>([]);
  const [vidriftActiveServer, setVidriftActiveServer] = useState<string | number | null>(null);
  const [vidriftQualities, setVidriftQualities] = useState<PlayerTrackOption[]>([]);
  const [vidriftActiveQuality, setVidriftActiveQuality] = useState<string | number | null>(null);
  const [vidriftSubtitles, setVidriftSubtitles] = useState<PlayerTrackOption[]>([]);
  const [vidriftActiveSubtitle, setVidriftActiveSubtitle] = useState<string | number | null>(null);
  const [vidriftNotice, setVidriftNotice] = useState<string | null>(null);
  // Flips once when VidRift reports real playback; VidRift only starts after a genuine
  // press inside its own player, so the TV overlay waits for this before taking focus.
  const [vidriftHasStarted, setVidriftHasStarted] = useState(false);

  const [serverByProvider, setServerByProvider] = useState<Partial<Record<ProviderId, string>>>(
    {}
  );

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const playerContainerRef = useRef<HTMLDivElement>(null);
  const controlPlayerBtnRef = useRef<HTMLButtonElement>(null);
  const backBtnRef = useRef<HTMLButtonElement>(null);
  const errorActionsRef = useRef<HTMLDivElement>(null);
  const overlayPrimaryRef = useRef<HTMLButtonElement>(null);
  const hasAutoFocusedPlayerRef = useRef<string | null>(null);
  const iframeMenuOpenRef = useRef(false);
  // A player control is highlighted inside the iframe (Back clears it before opening the side menu)
  const iframeControlsActiveRef = useRef(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [playerFrameActive, setPlayerFrameActive] = useState(false);
  const { mode: remoteControlMode, toggleMode: toggleRemoteControlMode } = useRemoteControlMode();
  const { settings: shieldSettings } = useMarqueeShield();
  const shieldStatus = useMemo(
    () => getProviderShieldStatus(shieldSettings, selectedProvider.id),
    [shieldSettings, selectedProvider.id]
  );
  const shieldActive = shieldStatus.globalActive;
  const [playbackGate, setPlaybackGate] = useState<'active' | 'prompt'>(() => {
    if (mode !== 'movie') return 'active';
    if (launchMode === 'beginning' || launchMode === 'resume') return 'active';
    return hasResumableMovieProgress(savedProgress) || isMovieCompleted(savedProgress)
      ? 'prompt'
      : 'active';
  });
  const [promptSnapshot, setPromptSnapshot] = useState<WatchProgressItem | undefined>(
    () => savedProgress
  );
  const [activeResumeTarget, setActiveResumeTarget] = useState<number>(() => {
    if (mode === 'movie' && launchMode === 'resume' && hasResumableMovieProgress(savedProgress)) {
      return savedProgress!.watchedDuration;
    }
    return 0;
  });

  const lastPlaybackTimeRef = useRef<number>(
    mode === 'movie' && launchMode === 'resume' && hasResumableMovieProgress(savedProgress)
      ? savedProgress!.watchedDuration
      : 0
  );
  const pendingSavedSeekRef = useRef<{ time: number; attempts: number } | null>(
    mode === 'movie' && launchMode === 'resume' && hasResumableMovieProgress(savedProgress)
      ? { time: savedProgress!.watchedDuration, attempts: 0 }
      : null
  );
  const pendingStartZeroRef = useRef<boolean>(mode === 'movie' && launchMode === 'beginning');
  const pendingResumeRef = useRef<{
    time: number;
    expectedField: 'source' | 'server' | 'provider';
    expectedValue?: string;
  } | null>(null);
  const seasonCacheRef = useRef<Map<string, SeasonDetailsData>>(new Map());
  const latestProgressRef = useRef<{
    tmdbId: number;
    type: MediaType;
    providerId: ProviderId;
    season?: number;
    episode?: number;
    watchedDuration: number;
    totalDuration: number;
  } | null>(null);
  const hasRealPlaybackRef = useRef(false);
  const prevBridgePausedRef = useRef<boolean | null>(null);
  const prevVidriftPausedRef = useRef<boolean | null>(null);
  const latestMetaRef = useRef<{
    title?: string;
    posterPath?: string | null;
    backdropPath?: string | null;
    releaseYear?: string;
  }>({});
  const savedProgressRef = useRef(savedProgress);
  savedProgressRef.current = savedProgress;

  const activeProviderServer =
    serverByProvider[selectedProvider.id] ?? selectedProvider.defaultServerOption;

  const urlResolution = useMemo(() => {
    const resolveOpts = activeProviderServer ? { server: activeProviderServer } : undefined;
    const resolved =
      mode === 'movie'
        ? selectedProvider.resolveMovieUrl(tmdbId, resolveOpts)
        : selectedProvider.resolveTvUrl(tmdbId, season, episode, resolveOpts);
    if (!resolved.ok) return resolved;
    if (!isApprovedProviderUrl(resolved.url, selectedProvider)) {
      return { ok: false as const, error: 'Blocked unapproved provider URL.' };
    }
    return resolved;
  }, [mode, tmdbId, season, episode, selectedProvider, activeProviderServer]);

  const playerUrl = urlResolution.ok ? urlResolution.url : null;
  const fallbackProviders = useMemo(
    () => enabledProviders.filter((p) => p.id !== selectedProvider.id),
    [enabledProviders, selectedProvider.id]
  );

  const handleSelectProviderServer = (nextServer: string) => {
    setServerByProvider((prev) => ({
      ...prev,
      [selectedProvider.id]: nextServer,
    }));
    setPlaybackError(null);
    setIframeLoaded(false);
    setPlayerReloadKey((k) => k + 1);
  };

  const originalLanguageCode =
    mode === 'movie' ? movieData?.originalLanguage : tvData?.originalLanguage;
  const originalLanguageName = formatLanguageName(originalLanguageCode);

  const sendVidriftCommand = useCallback((payload: Record<string, unknown>) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage(payload, 'https://embed.vidrift.net');
  }, []);

  const flushLatestProgress = useCallback(() => {
    const latest = latestProgressRef.current;
    if (!latest || !hasRealPlaybackRef.current || latest.totalDuration <= 0) return;
    onRecordProviderProgress({
      ...latest,
      immediate: true,
      title: latestMetaRef.current.title,
      posterPath: latestMetaRef.current.posterPath,
      backdropPath: latestMetaRef.current.backdropPath,
      releaseYear: latestMetaRef.current.releaseYear,
    });
  }, [onRecordProviderProgress]);

  const handleSelectProvider = (nextId: ProviderId) => {
    flushLatestProgress();
    const resolvedProvider = getProviderById(nextId);
    const resumeSeconds =
      lastPlaybackTimeRef.current > 2 ? lastPlaybackTimeRef.current : activeResumeTarget;
    if (resumeSeconds > 2) {
      pendingSavedSeekRef.current = { time: resumeSeconds, attempts: 0 };
      if (resolvedProvider.audioCapabilities.supportsResumeOnSwitch) {
        pendingResumeRef.current = {
          time: resumeSeconds,
          expectedField: 'provider',
        };
      } else {
        pendingResumeRef.current = null;
      }
    } else {
      pendingResumeRef.current = null;
    }

    setSelectedProviderId(resolvedProvider.id);
    try {
      window.localStorage.setItem(PREFERRED_PROVIDER_STORAGE_KEY, resolvedProvider.id);
    } catch {
      // Ignore storage errors
    }
    setPlaybackError(null);
    setIframeLoaded(false);
    setPlayerReloadKey((k) => k + 1);
  };

  const handleStartFromBeginning = useCallback(() => {
    if (mode === 'movie') {
      onResetProgress?.(tmdbId, 'movie');
    }
    latestProgressRef.current = null;
    hasRealPlaybackRef.current = false;
    lastPlaybackTimeRef.current = 0;
    pendingSavedSeekRef.current = null;
    pendingResumeRef.current = null;
    pendingStartZeroRef.current = true;
    hasAutoFocusedPlayerRef.current = null;
    setActiveResumeTarget(0);
    setPlaybackGate('active');
    setPlaybackError(null);
    setIframeLoaded(false);
    setPlayerReloadKey((k) => k + 1);
  }, [mode, tmdbId, onResetProgress]);

  const handleConfirmResume = useCallback(() => {
    const snap = promptSnapshot ?? savedProgressRef.current;
    const resumeAt = hasResumableMovieProgress(snap) ? snap!.watchedDuration : 0;
    lastPlaybackTimeRef.current = resumeAt;
    pendingStartZeroRef.current = false;
    pendingSavedSeekRef.current = resumeAt > 2 ? { time: resumeAt, attempts: 0 } : null;
    hasAutoFocusedPlayerRef.current = null;
    setActiveResumeTarget(resumeAt);
    setPlaybackGate('active');
  }, [promptSnapshot]);

  useEffect(() => {
    setActiveShieldProvider(selectedProvider.id);
    return () => {
      setActiveShieldProvider(null);
    };
  }, [selectedProvider.id]);

  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  const playbackFocusKey = `${mode}-${tmdbId}-${season}-${episode}`;

  const exitPlayerFrameControl = useCallback(() => {
    iframeRef.current?.blur();
    iframeMenuOpenRef.current = false;
    setPlayerFrameActive(false);
    window.MarqueeNative?.setIframeMenuOpen?.(false);
    window.MarqueeNative?.setIframeFocused?.(false);
    window.requestAnimationFrame(() => {
      // Back from the video lands on the remote bar just below it (when shown)
      const target = overlayPrimaryRef.current ?? controlPlayerBtnRef.current ?? backBtnRef.current;
      target?.focus({ preventScroll: true });
      // Bring it on screen, so the highlight is visible and Up / Down move from where you can see
      target?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }, []);

  const enterPlayerFrameControl = useCallback(() => {
    if (!playerUrl || playbackError) return;
    setPlayerFrameActive(true);
    window.MarqueeNative?.setIframeFocused?.(true);
    window.requestAnimationFrame(() => {
      iframeRef.current?.focus({ preventScroll: true });
      if (!isTvEnvironment()) {
        playerContainerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
  }, [playerUrl, playbackError]);

  const tryInitialPlayerFocus = useCallback(() => {
    if (!playerUrl || playbackError) return;
    if (remoteControlMode === 'mouse') return;
    if (hasAutoFocusedPlayerRef.current === playbackFocusKey) return;
    const isTvNav =
      document.documentElement.getAttribute('data-tv-nav') === 'true' ||
      window.__MARQUEE_IS_TV__ === true;
    if (!isTvNav) return;

    const active = document.activeElement;
    if (active && active !== document.body && active !== iframeRef.current) {
      return;
    }

    hasAutoFocusedPlayerRef.current = playbackFocusKey;
    setPlayerFrameActive(true);
    window.MarqueeNative?.setIframeFocused?.(true);
    window.requestAnimationFrame(() => {
      iframeRef.current?.focus({ preventScroll: true });
    });
  }, [playerUrl, playbackError, playbackFocusKey, remoteControlMode]);

  // Fire TV / Android TV: the video starts in its window on the regular page (sources and servers
  // stay reachable with the remote). The Fullscreen button switches to "TV Watch Mode" (video fills
  // the screen, remote lives in the video, Menu opens a side menu, Back returns to the window).
  // Fullscreen only restyles the same player element, so the video never reloads.
  const isTvDevice = useMemo(() => isTvEnvironment(), []);
  const [tvFullscreen, setTvFullscreen] = useState(false);
  const tvWatchMode = isTvDevice && tvFullscreen;
  const [tvMenuOpen, setTvMenuOpen] = useState(false);

  const sendBridgeCommand = useCallback((action: string, value?: number | boolean) => {
    iframeRef.current?.contentWindow?.postMessage({ __mq: 'cmd', action, value }, '*');
  }, []);

  // TV: back to the small (windowed) player on the page; the remote lands on the bar below it
  const exitTvFullscreen = useCallback(() => {
    if (iframeMenuOpenRef.current) sendBridgeCommand('close-menu');
    setTvMenuOpen(false);
    setTvFullscreen(false);
    exitPlayerFrameControl();
    window.requestAnimationFrame(() => {
      playerContainerRef.current?.scrollIntoView({ block: 'center' });
    });
  }, [sendBridgeCommand, exitPlayerFrameControl]);

  const openTvMenu = useCallback(() => {
    flushLatestProgress();
    if (iframeMenuOpenRef.current) {
      sendBridgeCommand('close-menu');
    }
    iframeRef.current?.blur();
    iframeMenuOpenRef.current = false;
    setPlayerFrameActive(false);
    window.MarqueeNative?.setIframeMenuOpen?.(false);
    window.MarqueeNative?.setIframeFocused?.(false);
    setTvMenuOpen(true);
  }, [sendBridgeCommand, flushLatestProgress]);

  const closeTvMenu = useCallback(
    (resume: boolean) => {
      setTvMenuOpen(false);
      if (resume) {
        window.requestAnimationFrame(() => enterPlayerFrameControl());
      }
    },
    [enterPlayerFrameControl]
  );

  useEffect(() => {
    window.MarqueeNative?.setIframeFocused?.(playerFrameActive);
    return () => {
      window.MarqueeNative?.setIframeMenuOpen?.(false);
      window.MarqueeNative?.setIframeFocused?.(false);
    };
  }, [playerFrameActive]);

  // Track whether an in-player settings/CC/quality menu is currently open inside the iframe
  useEffect(() => {
    iframeMenuOpenRef.current = false;
    window.MarqueeNative?.setIframeMenuOpen?.(false);
    const onUiState = (event: MessageEvent) => {
      const msg = event.data as Record<string, unknown> | null;
      if (!msg || typeof msg !== 'object' || msg.__mq !== 'ui-state') return;
      const menuOpen = Boolean(msg.menuOpen);
      const controlsActive = Boolean(msg.controlsActive);
      iframeControlsActiveRef.current = controlsActive;
      iframeMenuOpenRef.current = menuOpen;
      window.MarqueeNative?.setIframeMenuOpen?.(menuOpen);
      window.MarqueeNative?.setIframeControlsActive?.(controlsActive);
    };
    window.addEventListener('message', onUiState);
    return () => {
      window.removeEventListener('message', onUiState);
      iframeMenuOpenRef.current = false;
      iframeControlsActiveRef.current = false;
      window.MarqueeNative?.setIframeMenuOpen?.(false);
      window.MarqueeNative?.setIframeControlsActive?.(false);
    };
  }, [selectedProvider.id, playerUrl, playerReloadKey]);

  // Fire TV app: while the TV player is playing, it hands Back and the Menu key to this page
  useEffect(() => {
    if (!tvWatchMode || playbackGate !== 'active') return;
    window.MarqueeNative?.setWatchMode?.(true);
    return () => window.MarqueeNative?.setWatchMode?.(false);
  }, [tvWatchMode, playbackGate]);

  /** Back inside the video: close the player's menu, else clear the highlight. False if neither. */
  const stepBackInsidePlayer = useCallback(() => {
    const menuOpen = iframeMenuOpenRef.current;
    if (!menuOpen && !iframeControlsActiveRef.current) return false;
    sendBridgeCommand('back');
    // Assume it worked; the bridge reports the real state right after
    if (menuOpen) iframeMenuOpenRef.current = false;
    else iframeControlsActiveRef.current = false;
    return true;
  }, [sendBridgeCommand]);

  const [bridgeState, setBridgeState] = useState<{
    paused: boolean;
    muted: boolean;
    volume: number;
  } | null>(null);
  // Some servers start their video muted: turn the sound on once it plays (Fire TV app), unless
  // someone has already set the sound for this video
  const autoUnmuteRef = useRef({ done: false, tries: 0, lastAt: 0 });

  useEffect(() => {
    const handleClosePlayerMenu = () => {
      sendBridgeCommand('close-menu');
    };
    // Fire TV app, player's own fullscreen: Back closes the player's menu / clears its highlight
    const handlePlayerBack = () => {
      sendBridgeCommand('back');
      iframeMenuOpenRef.current = false;
      iframeControlsActiveRef.current = false;
    };
    const handleSyncPlayerFocus = () => {
      if (playbackGate !== 'active') return;
      if (tvWatchMode && !tvMenuOpen && !playbackError && playerUrl && remoteControlMode === 'button') {
        enterPlayerFrameControl();
      }
    };
    const handleBeforeBack = (e: Event) => {
      if (playbackGate !== 'active') return;
      if (iframeMenuOpenRef.current) {
        e.preventDefault();
        sendBridgeCommand('close-menu');
        return;
      }
      if (tvWatchMode) {
        // Side menu open: it handles Back itself
        if (tvMenuOpen || e.defaultPrevented) return;
        if (
          playerFrameActive ||
          document.activeElement === iframeRef.current ||
          (!playbackError && Boolean(playerUrl))
        ) {
          e.preventDefault();
          if (stepBackInsidePlayer()) enterPlayerFrameControl();
          else exitTvFullscreen();
        }
        return;
      }
      if (playerFrameActive || document.activeElement === iframeRef.current) {
        e.preventDefault();
        exitPlayerFrameControl();
      }
    };
    const handleNativeExit = () => {
      if (playbackGate !== 'active') return;
      if (tvWatchMode) {
        // Native Back while playing: player menu -> highlighted control -> small screen
        if (tvMenuOpen) return; // the side menu handles it
        if (stepBackInsidePlayer()) enterPlayerFrameControl();
        else exitTvFullscreen();
        return;
      }
      if (playerFrameActive || document.activeElement === iframeRef.current) {
        exitPlayerFrameControl();
      }
    };
    const handleMediaAction = (e: Event) => {
      if (playbackGate !== 'active') return;
      const action = (e as CustomEvent<string>).detail ?? 'toggle';
      if (selectedProvider.id === 'vidrift' && vidriftStateReady) {
        e.preventDefault();
        if (action === 'forward') {
          sendVidriftCommand({ type: 'vidrift:skip', seconds: 10 });
          return;
        }
        if (action === 'rewind') {
          sendVidriftCommand({ type: 'vidrift:skip', seconds: -10 });
          return;
        }
        const nextPaused = !vidriftPaused;
        setVidriftPaused(nextPaused);
        sendVidriftCommand({ type: vidriftPaused ? 'vidrift:play' : 'vidrift:pause' });
        return;
      }

      if (selectedProvider.id !== 'vidrift' && bridgeState) {
        e.preventDefault();
        if (action === 'forward') {
          sendBridgeCommand('seek', 10);
          return;
        }
        if (action === 'rewind') {
          sendBridgeCommand('seek', -10);
          return;
        }
        setBridgeState((prev) => (prev ? { ...prev, paused: !prev.paused } : prev));
        sendBridgeCommand('toggle');
        return;
      }

      if (!playerFrameActive && playerUrl && !playbackError) {
        const video = playerContainerRef.current?.querySelector('video');
        if (!video) {
          enterPlayerFrameControl();
        }
      }
    };
    // Remote Menu key (Fire TV app, while playing): open / close the side menu
    const handleMenuKey = () => {
      if (!tvWatchMode || playbackGate !== 'active') return;
      if (tvMenuOpen) {
        setTvMenuOpen(false);
        window.requestAnimationFrame(() => enterPlayerFrameControl());
      } else {
        openTvMenu();
      }
    };
    window.addEventListener('marquee:menu-key', handleMenuKey);
    window.addEventListener('marquee:close-player-menu', handleClosePlayerMenu);
    window.addEventListener('marquee:player-back', handlePlayerBack);
    window.addEventListener('marquee:sync-player-focus', handleSyncPlayerFocus);
    window.addEventListener('marquee:before-back', handleBeforeBack);
    window.addEventListener('marquee:exit-player-focus', handleNativeExit);
    window.addEventListener('marquee:media-action', handleMediaAction);
    return () => {
      window.removeEventListener('marquee:menu-key', handleMenuKey);
      window.removeEventListener('marquee:close-player-menu', handleClosePlayerMenu);
      window.removeEventListener('marquee:player-back', handlePlayerBack);
      window.removeEventListener('marquee:sync-player-focus', handleSyncPlayerFocus);
      window.removeEventListener('marquee:before-back', handleBeforeBack);
      window.removeEventListener('marquee:exit-player-focus', handleNativeExit);
      window.removeEventListener('marquee:media-action', handleMediaAction);
    };
  }, [
    playbackGate,
    tvWatchMode,
    tvMenuOpen,
    openTvMenu,
    exitTvFullscreen,
    stepBackInsidePlayer,
    playerFrameActive,
    playerUrl,
    playbackError,
    remoteControlMode,
    selectedProvider.id,
    vidriftStateReady,
    vidriftPaused,
    bridgeState,
    sendVidriftCommand,
    sendBridgeCommand,
    exitPlayerFrameControl,
    enterPlayerFrameControl,
  ]);

  useEffect(() => {
    if (!playbackError && urlResolution.ok) return;
    setPlayerFrameActive(false);
    window.MarqueeNative?.setIframeFocused?.(false);
    if (document.documentElement.getAttribute('data-tv-nav') !== 'true') return;
    window.requestAnimationFrame(() => {
      const firstAction = errorActionsRef.current?.querySelector<HTMLButtonElement>(
        'button:not([disabled])'
      );
      firstAction?.focus({ preventScroll: true });
    });
  }, [playbackError, urlResolution.ok]);

  const handleToggleFullscreen = () => {
    if (isTvDevice) {
      // TV: the player fills the screen inside the app (no reload); Back returns to the window
      if (tvFullscreen) {
        exitTvFullscreen();
      } else {
        setTvMenuOpen(false);
        setTvFullscreen(true);
        window.requestAnimationFrame(() => enterPlayerFrameControl());
      }
      return;
    }
    const container = playerContainerRef.current;
    if (!container) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else if (typeof container.requestFullscreen === 'function') {
      void container.requestFullscreen().catch(() => {});
    }
  };

  // Reset playback timestamp & evaluate movie resume prompt when switching title/episode
  const prevRouteIdentityRef = useRef<string>(`${mode}-${tmdbId}-${season}-${episode}-${launchMode}`);
  useEffect(() => {
    const nextIdentity = `${mode}-${tmdbId}-${season}-${episode}-${launchMode}`;
    if (prevRouteIdentityRef.current === nextIdentity) return;
    prevRouteIdentityRef.current = nextIdentity;

    latestProgressRef.current = null;
    hasRealPlaybackRef.current = false;
    prevBridgePausedRef.current = null;
    prevVidriftPausedRef.current = null;
    pendingResumeRef.current = null;
    hasAutoFocusedPlayerRef.current = null;

    const currentSaved = savedProgressRef.current;
    setPromptSnapshot(currentSaved);

    if (mode !== 'movie') {
      lastPlaybackTimeRef.current = 0;
      pendingSavedSeekRef.current = null;
      pendingStartZeroRef.current = false;
      setActiveResumeTarget(0);
      setPlaybackGate('active');
      return;
    }

    if (launchMode === 'beginning') {
      lastPlaybackTimeRef.current = 0;
      pendingSavedSeekRef.current = null;
      pendingStartZeroRef.current = true;
      setActiveResumeTarget(0);
      setPlaybackGate('active');
    } else if (launchMode === 'resume' && hasResumableMovieProgress(currentSaved)) {
      const resumeAt = currentSaved!.watchedDuration;
      lastPlaybackTimeRef.current = resumeAt;
      pendingSavedSeekRef.current = resumeAt > 2 ? { time: resumeAt, attempts: 0 } : null;
      pendingStartZeroRef.current = false;
      setActiveResumeTarget(resumeAt);
      setPlaybackGate('active');
    } else if (hasResumableMovieProgress(currentSaved) || isMovieCompleted(currentSaved)) {
      lastPlaybackTimeRef.current = 0;
      pendingSavedSeekRef.current = null;
      pendingStartZeroRef.current = false;
      setActiveResumeTarget(0);
      setPlaybackGate('prompt');
    } else {
      lastPlaybackTimeRef.current = 0;
      pendingSavedSeekRef.current = null;
      pendingStartZeroRef.current = false;
      setActiveResumeTarget(0);
      setPlaybackGate('active');
    }
  }, [mode, tmdbId, season, episode, launchMode]);

  // Save latest progress when tab/app goes to background, unloads, or player unmounts
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushLatestProgress();
      }
    };
    const onUnload = () => flushLatestProgress();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onUnload);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onUnload);
      window.removeEventListener('beforeunload', onUnload);
      flushLatestProgress();
    };
  }, [flushLatestProgress]);

  // Reset iframe loading & VidRift variant discovery state when stream URL or provider changes
  useEffect(() => {
    setIframeLoaded(false);
    setPlaybackError(null);
    setVidriftStateReady(false);
    setVidriftPaused(false);
    setVidriftMuted(false);
    setVidriftVolume(1);
    setVidriftAudios([]);
    setVidriftActiveAudio(null);
    setVidriftSources([]);
    setVidriftActiveSource(null);
    setVidriftServers([]);
    setVidriftActiveServer(null);
    setVidriftQualities([]);
    setVidriftActiveQuality(null);
    setVidriftSubtitles([]);
    setVidriftActiveSubtitle(null);
    setVidriftNotice(null);
    setVidriftHasStarted(false);
    setVidriftDiscovering(selectedProvider.id === 'vidrift');
  }, [playerUrl, playerReloadKey, selectedProvider.id]);

  // Timeout check if provider iframe does not finish loading
  useEffect(() => {
    if (playbackGate !== 'active' || !playerUrl || iframeLoaded || playbackError) return;
    const timer = window.setTimeout(() => {
      setPlaybackError(
        `${selectedProviderLabel} is taking longer than expected to respond. You can retry or switch to another playback source.`
      );
    }, 15000);
    return () => window.clearTimeout(timer);
  }, [playbackGate, playerUrl, iframeLoaded, playbackError, selectedProviderLabel]);

  // Focus Resume/Replay prompt primary action on TV / D-pad environments
  useEffect(() => {
    if (playbackGate !== 'prompt' || remoteControlMode === 'mouse') return;
    const isTvNav =
      document.documentElement.getAttribute('data-tv-nav') === 'true' ||
      window.__MARQUEE_IS_TV__ === true;
    if (!isTvNav) return;
    const id = window.requestAnimationFrame(() => {
      const target = playerContainerRef.current?.querySelector<HTMLButtonElement>(
        '[data-tv-row="resume-prompt-actions"] [data-tv-autofocus="true"]'
      );
      target?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(id);
  }, [playbackGate, remoteControlMode]);

  // Documented BingeAPI postMessage listener with strict origin check
  useEffect(() => {
    if (selectedProvider.id !== 'bingeapi') return;

    const handleProviderMessage = (event: MessageEvent) => {
      if (event.origin !== 'https://bingeapi.st') return;
      if (!event.data || typeof event.data !== 'object') return;
      const payload = event.data as {
        source?: string;
        event?: string;
        info?: Record<string, unknown>;
      };
      if (payload.source !== 'bingeapi_player') return;

      if (payload.event === 'error') {
        setPlaybackError(
          'This server reported a playback error for this title. Choose another server below or retry.'
        );
        return;
      }

      if (payload.event === 'time' || payload.event === 'play' || payload.event === 'pause') {
        const info = payload.info;
        if (!info || typeof info !== 'object') return;
        const rawTime =
          typeof info.currentTime === 'number'
            ? info.currentTime
            : typeof info.time === 'number'
              ? info.time
              : null;
        const rawDuration = typeof info.duration === 'number' ? info.duration : null;
        if (rawTime !== null && rawTime >= 0) {
          lastPlaybackTimeRef.current = rawTime;
          if (rawTime > 0 || payload.event === 'play' || payload.event === 'pause') {
            hasRealPlaybackRef.current = true;
          }
        }
        if (rawTime !== null && rawDuration !== null && rawDuration > 0 && hasRealPlaybackRef.current) {
          const snapshot = {
            tmdbId,
            type: mode,
            providerId: 'bingeapi' as const,
            season: mode === 'tv' ? season : undefined,
            episode: mode === 'tv' ? episode : undefined,
            watchedDuration: rawTime,
            totalDuration: rawDuration,
          };
          latestProgressRef.current = snapshot;
          onRecordProviderProgress({
            ...snapshot,
            immediate: payload.event === 'pause',
            title: latestMetaRef.current.title,
            posterPath: latestMetaRef.current.posterPath,
            backdropPath: latestMetaRef.current.backdropPath,
            releaseYear: latestMetaRef.current.releaseYear,
          });
        }
      }
    };

    window.addEventListener('message', handleProviderMessage);
    return () => window.removeEventListener('message', handleProviderMessage);
  }, [selectedProvider.id, tmdbId, mode, season, episode, onRecordProviderProgress]);

  // Documented Viduki all-servers-failed postMessage listener with strict origin check
  useEffect(() => {
    if (selectedProvider.id !== 'viduki') return;

    const handleVidukiMessage = (event: MessageEvent) => {
      if (event.origin !== 'https://www.viduki.net') return;
      if (!event.data || typeof event.data !== 'object') return;
      const payload = event.data as { type?: unknown };
      if (payload.type === 'viduki:all-servers-failed') {
        setPlaybackError(
          'Every option of this server failed for this title. Try another option or switch to another server below.'
        );
      }
    };

    window.addEventListener('message', handleVidukiMessage);
    return () => window.removeEventListener('message', handleVidukiMessage);
  }, [selectedProvider.id]);

  // Documented VidRift postMessage listener (audios, sources, servers, resume & progress)
  useEffect(() => {
    if (selectedProvider.id !== 'vidrift') return;

    const parseTrackArray = (input: unknown): PlayerTrackOption[] => {
      if (!Array.isArray(input)) return [];
      const items: PlayerTrackOption[] = [];
      for (const entry of input) {
        if (typeof entry === 'string' || typeof entry === 'number') {
          const label = String(entry).trim();
          if (label) items.push({ value: entry, label });
        } else if (entry && typeof entry === 'object') {
          const obj = entry as Record<string, unknown>;
          const rawVal = obj.value ?? obj.id ?? obj.label;
          const rawLabel = obj.label ?? obj.name ?? obj.language ?? obj.value;
          if (
            (typeof rawVal === 'string' || typeof rawVal === 'number') &&
            (typeof rawLabel === 'string' || typeof rawLabel === 'number')
          ) {
            const label = String(rawLabel).trim();
            if (label) {
              items.push({
                value: rawVal,
                label,
                state: typeof obj.state === 'string' ? obj.state : undefined,
              });
            }
          }
        }
      }
      return items;
    };

    const handleVidriftMessage = (event: MessageEvent) => {
      if (event.origin !== 'https://embed.vidrift.net') return;
      if (!event.data || typeof event.data !== 'object') return;

      const msg = event.data as Record<string, unknown>;
      const type = msg.type;

      if (type === 'vidrift:progress') {
        const currentTime = typeof msg.currentTime === 'number' ? msg.currentTime : null;
        const duration = typeof msg.duration === 'number' ? msg.duration : null;
        const pendingInitial = pendingSavedSeekRef.current;

        if (pendingInitial && duration !== null && duration > 0) {
          if (currentTime !== null && Math.abs(currentTime - pendingInitial.time) <= 12) {
            pendingSavedSeekRef.current = null;
          } else if (pendingInitial.attempts < 3) {
            pendingInitial.attempts += 1;
            sendVidriftCommand({ type: 'vidrift:resume', currentTime: pendingInitial.time });
            return;
          } else {
            pendingSavedSeekRef.current = null;
          }
        }

        if (pendingStartZeroRef.current && currentTime !== null && duration !== null && duration > 0) {
          if (currentTime > 8) {
            sendVidriftCommand({ type: 'vidrift:resume', currentTime: 0 });
          }
          pendingStartZeroRef.current = false;
        }

        if (currentTime !== null) {
          lastPlaybackTimeRef.current = currentTime;
          if (currentTime > 0.5) {
            setVidriftHasStarted(true);
            hasRealPlaybackRef.current = true;
          }
        }
        if (currentTime !== null && duration !== null && duration > 0 && hasRealPlaybackRef.current) {
          const snapshot = {
            tmdbId,
            type: mode,
            providerId: 'vidrift' as const,
            season: mode === 'tv' ? season : undefined,
            episode: mode === 'tv' ? episode : undefined,
            watchedDuration: currentTime,
            totalDuration: duration,
          };
          latestProgressRef.current = snapshot;
          onRecordProviderProgress({
            ...snapshot,
            title: latestMetaRef.current.title,
            posterPath: latestMetaRef.current.posterPath,
            backdropPath: latestMetaRef.current.backdropPath,
            releaseYear: latestMetaRef.current.releaseYear,
          });
        }
        return;
      }

      if (type === 'vidrift:command-error') {
        const reason = typeof msg.reason === 'string' ? msg.reason : 'unknown';
        const field = typeof msg.field === 'string' ? msg.field : 'option';
        if (reason === 'click-required') {
          setVidriftNotice(
            'Click play inside the player first, then select your audio track or dubbed version.'
          );
        } else if (reason === 'invalid') {
          setVidriftNotice(
            `That ${field} is not available for this stream. Try another mirror or source.`
          );
        } else {
          setVidriftNotice(`Could not switch ${field} (${reason}). Playback continues normally.`);
        }
        return;
      }

      if (type === 'vidrift:state') {
        setVidriftDiscovering(false);
        setVidriftStateReady(true);

        const nextPaused = typeof msg.paused === 'boolean' ? msg.paused : null;
        const justPaused = nextPaused === true && prevVidriftPausedRef.current === false;
        if (nextPaused !== null) {
          prevVidriftPausedRef.current = nextPaused;
          setVidriftPaused(nextPaused);
        }
        if (typeof msg.muted === 'boolean') {
          setVidriftMuted(msg.muted);
        }
        if (typeof msg.volume === 'number' && Number.isFinite(msg.volume)) {
          setVidriftVolume(Math.max(0, Math.min(1, msg.volume)));
        }

        const currentTime = typeof msg.currentTime === 'number' ? msg.currentTime : null;
        const duration = typeof msg.duration === 'number' ? msg.duration : null;

        const pendingInitial = pendingSavedSeekRef.current;
        if (pendingInitial && duration !== null && duration > 0) {
          if (currentTime !== null && Math.abs(currentTime - pendingInitial.time) <= 12) {
            pendingSavedSeekRef.current = null;
          } else if (pendingInitial.attempts < 3) {
            pendingInitial.attempts += 1;
            sendVidriftCommand({ type: 'vidrift:resume', currentTime: pendingInitial.time });
          } else {
            pendingSavedSeekRef.current = null;
          }
        }

        if (pendingStartZeroRef.current && currentTime !== null && duration !== null && duration > 0) {
          if (currentTime > 8) {
            sendVidriftCommand({ type: 'vidrift:resume', currentTime: 0 });
          }
          pendingStartZeroRef.current = false;
        }

        if (currentTime !== null && currentTime > 0 && !pendingSavedSeekRef.current) {
          lastPlaybackTimeRef.current = currentTime;
        }
        if (currentTime !== null && currentTime > 0.5) {
          setVidriftHasStarted(true);
          hasRealPlaybackRef.current = true;
        }
        if (
          currentTime !== null &&
          duration !== null &&
          duration > 0 &&
          hasRealPlaybackRef.current &&
          !pendingSavedSeekRef.current
        ) {
          const snapshot = {
            tmdbId,
            type: mode,
            providerId: 'vidrift' as const,
            season: mode === 'tv' ? season : undefined,
            episode: mode === 'tv' ? episode : undefined,
            watchedDuration: currentTime,
            totalDuration: duration,
          };
          latestProgressRef.current = snapshot;
          onRecordProviderProgress({
            ...snapshot,
            immediate: justPaused,
            title: latestMetaRef.current.title,
            posterPath: latestMetaRef.current.posterPath,
            backdropPath: latestMetaRef.current.backdropPath,
            releaseYear: latestMetaRef.current.releaseYear,
          });
        }

        if (Array.isArray(msg.audios)) {
          setVidriftAudios(parseTrackArray(msg.audios));
        }
        if (Array.isArray(msg.sources)) {
          setVidriftSources(parseTrackArray(msg.sources));
        }
        if (Array.isArray(msg.servers)) {
          setVidriftServers(parseTrackArray(msg.servers));
        }
        if (Array.isArray(msg.qualities)) {
          setVidriftQualities(parseTrackArray(msg.qualities));
        }
        if (Array.isArray(msg.subtitles)) {
          setVidriftSubtitles(parseTrackArray(msg.subtitles));
        }

        if (typeof msg.audio === 'string' || typeof msg.audio === 'number') {
          setVidriftActiveAudio(msg.audio);
        }
        if (typeof msg.source === 'string' || typeof msg.source === 'number') {
          setVidriftActiveSource(msg.source);
        }
        if (typeof msg.server === 'string' || typeof msg.server === 'number') {
          setVidriftActiveServer(msg.server);
        }
        if (typeof msg.quality === 'string' || typeof msg.quality === 'number') {
          setVidriftActiveQuality(msg.quality);
        }
        if (typeof msg.subtitle === 'string' || typeof msg.subtitle === 'number') {
          setVidriftActiveSubtitle(msg.subtitle);
        }

        const pending = pendingResumeRef.current;
        if (pending && pending.time > 2) {
          const matchesTarget =
            pending.expectedField === 'provider' ||
            (pending.expectedField === 'source' &&
              pending.expectedValue !== undefined &&
              String(msg.source) === pending.expectedValue) ||
            (pending.expectedField === 'server' &&
              pending.expectedValue !== undefined &&
              String(msg.server) === pending.expectedValue);

          if (matchesTarget && duration && duration > 0) {
            sendVidriftCommand({ type: 'vidrift:resume', currentTime: pending.time });
            pendingResumeRef.current = null;
          }
        }
      }
    };

    window.addEventListener('message', handleVidriftMessage);
    return () => window.removeEventListener('message', handleVidriftMessage);
  }, [
    selectedProvider.id,
    tmdbId,
    mode,
    season,
    episode,
    onRecordProviderProgress,
    sendVidriftCommand,
  ]);

  // Ask VidRift for vidrift:state once iframe loads
  useEffect(() => {
    if (selectedProvider.id !== 'vidrift' || !iframeLoaded) return;

    sendVidriftCommand({ type: 'vidrift:get-state' });
    const retryTimer = window.setTimeout(() => {
      sendVidriftCommand({ type: 'vidrift:get-state' });
    }, 1200);
    const stopSpinnerTimer = window.setTimeout(() => {
      setVidriftDiscovering(false);
    }, 4500);

    return () => {
      window.clearTimeout(retryTimer);
      window.clearTimeout(stopSpinnerTimer);
    };
  }, [selectedProvider.id, iframeLoaded, sendVidriftCommand]);

  const handleSelectVidriftAudio = (value: string | number) => {
    setVidriftNotice(null);
    setVidriftActiveAudio(value);
    sendVidriftCommand({ type: 'vidrift:set', audio: value });
  };

  const handleSelectVidriftSource = (value: string | number) => {
    setVidriftNotice(null);
    const resumeAt = lastPlaybackTimeRef.current;
    setVidriftActiveSource(value);
    sendVidriftCommand({ type: 'vidrift:set', source: value });
    if (resumeAt > 2) {
      pendingResumeRef.current = {
        time: resumeAt,
        expectedField: 'source',
        expectedValue: String(value),
      };
      sendVidriftCommand({ type: 'vidrift:resume', currentTime: resumeAt });
    }
  };

  const handleSelectVidriftServer = (value: string | number) => {
    setVidriftNotice(null);
    const resumeAt = lastPlaybackTimeRef.current;
    setVidriftActiveServer(value);
    sendVidriftCommand({ type: 'vidrift:set', server: value });
    if (resumeAt > 2) {
      pendingResumeRef.current = {
        time: resumeAt,
        expectedField: 'server',
        expectedValue: String(value),
      };
      sendVidriftCommand({ type: 'vidrift:resume', currentTime: resumeAt });
    }
  };

  const handleVidriftPlayPause = () => {
    setVidriftNotice(null);
    const nextPaused = !vidriftPaused;
    setVidriftPaused(nextPaused);
    sendVidriftCommand({ type: vidriftPaused ? 'vidrift:play' : 'vidrift:pause' });
  };

  const handleVidriftSeek = useCallback(
    (seconds: number) => {
      setVidriftNotice(null);
      sendVidriftCommand({ type: 'vidrift:skip', seconds });
    },
    [sendVidriftCommand]
  );

  const handleVidriftToggleMute = () => {
    setVidriftNotice(null);
    const nextMuted = !vidriftMuted;
    setVidriftMuted(nextMuted);
    sendVidriftCommand({ type: 'vidrift:set', muted: nextMuted });
  };

  const handleVidriftVolumeStep = (delta: number) => {
    setVidriftNotice(null);
    const base = vidriftMuted && delta > 0 ? 0 : vidriftVolume;
    const nextVol = Math.round(Math.max(0, Math.min(1, base + delta)) * 100) / 100;
    setVidriftVolume(nextVol);
    setVidriftMuted(nextVol === 0);
    sendVidriftCommand({ type: 'vidrift:set', volume: nextVol, muted: nextVol === 0 });
  };

  const handleSelectVidriftQuality = (value: string | number) => {
    setVidriftNotice(null);
    setVidriftActiveQuality(value);
    sendVidriftCommand({ type: 'vidrift:set', quality: value });
  };

  const handleSelectVidriftSubtitle = (value: string | number) => {
    setVidriftNotice(null);
    setVidriftActiveSubtitle(value);
    sendVidriftCommand({ type: 'vidrift:set', subtitle: value });
  };

  const vidriftRemoteControls: RemotePlayerControlState | null =
    selectedProvider.id === 'vidrift'
      ? {
          ready: vidriftStateReady,
          paused: vidriftPaused,
          muted: vidriftMuted,
          volume: vidriftVolume,
          isFullscreen,
          qualities: vidriftQualities,
          activeQualityValue: vidriftActiveQuality,
          subtitles: vidriftSubtitles,
          activeSubtitleValue: vidriftActiveSubtitle,
        }
      : null;

  // Fire TV app bridge (assets/marquee_frame.js runs inside every player frame): reports
  // playback state, duration/currentTime, and accepts play/pause/seek/seek-to/mute commands.
  useEffect(() => {
    setBridgeState(null);
    prevBridgePausedRef.current = null;
    autoUnmuteRef.current = { done: false, tries: 0, lastAt: 0 };
    if (playbackGate !== 'active') return;
    const onMessage = (event: MessageEvent) => {
      const msg = event.data as Record<string, unknown> | null;
      if (!msg || typeof msg !== 'object' || msg.__mq !== 'state') return;
      const paused = Boolean(msg.paused);
      const muted = Boolean(msg.muted);

      const unmute = autoUnmuteRef.current;
      if (!unmute.done && !paused && selectedProvider.id !== 'vidrift') {
        if (!muted) {
          unmute.done = true; // playing with sound
        } else if (unmute.tries < 4 && Date.now() - unmute.lastAt > 1500) {
          unmute.tries += 1;
          unmute.lastAt = Date.now();
          sendBridgeCommand('mute', false);
        }
      }
      const volume =
        typeof msg.volume === 'number' && Number.isFinite(msg.volume)
          ? Math.max(0, Math.min(1, msg.volume))
          : 1;
      const rawTime =
        typeof msg.currentTime === 'number' && Number.isFinite(msg.currentTime)
          ? msg.currentTime
          : null;
      const rawDuration =
        typeof msg.duration === 'number' && Number.isFinite(msg.duration) && msg.duration > 0
          ? msg.duration
          : null;

      if (selectedProvider.id !== 'vidrift') {
        setBridgeState((prev) =>
          prev && prev.paused === paused && prev.muted === muted && prev.volume === volume
            ? prev
            : { paused, muted, volume }
        );
      }

      if (rawDuration !== null && rawDuration > 0) {
        const pendingInitial = pendingSavedSeekRef.current;
        if (pendingInitial && pendingInitial.time > 2) {
          if (rawTime !== null && Math.abs(rawTime - pendingInitial.time) <= 12) {
            pendingSavedSeekRef.current = null;
          } else if (pendingInitial.attempts < 4) {
            pendingInitial.attempts += 1;
            sendBridgeCommand('seek-to', pendingInitial.time);
            prevBridgePausedRef.current = paused;
            return;
          } else {
            pendingSavedSeekRef.current = null;
          }
        }

        if (pendingStartZeroRef.current && rawTime !== null) {
          if (rawTime > 8) {
            sendBridgeCommand('seek-to', 0);
          }
          pendingStartZeroRef.current = false;
        }
      }

      const justPaused = prevBridgePausedRef.current === false && paused === true;
      prevBridgePausedRef.current = paused;

      if (rawTime !== null && rawTime >= 0) {
        if ((!paused && rawTime > 0) || rawTime >= 2) {
          hasRealPlaybackRef.current = true;
        }
        if (hasRealPlaybackRef.current) {
          lastPlaybackTimeRef.current = rawTime;
        }
      }

      if (
        rawTime !== null &&
        rawDuration !== null &&
        rawDuration > 0 &&
        hasRealPlaybackRef.current &&
        !pendingSavedSeekRef.current
      ) {
        const snapshot = {
          tmdbId,
          type: mode,
          providerId: selectedProvider.id,
          season: mode === 'tv' ? season : undefined,
          episode: mode === 'tv' ? episode : undefined,
          watchedDuration: rawTime,
          totalDuration: rawDuration,
        };
        latestProgressRef.current = snapshot;
        onRecordProviderProgress({
          ...snapshot,
          immediate: justPaused,
          title: latestMetaRef.current.title,
          posterPath: latestMetaRef.current.posterPath,
          backdropPath: latestMetaRef.current.backdropPath,
          releaseYear: latestMetaRef.current.releaseYear,
        });
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [
    selectedProvider.id,
    playerUrl,
    playerReloadKey,
    playbackGate,
    tmdbId,
    mode,
    season,
    episode,
    sendBridgeCommand,
    onRecordProviderProgress,
  ]);

  const bridgeRemoteControls: RemotePlayerControlState | null =
    selectedProvider.id !== 'vidrift' && bridgeState
      ? {
          ready: true,
          paused: bridgeState.paused,
          muted: bridgeState.muted,
          volume: bridgeState.volume,
          isFullscreen,
          qualities: [],
          activeQualityValue: null,
          subtitles: [],
          activeSubtitleValue: null,
        }
      : null;

  const handleBridgePlayPause = useCallback(() => {
    setBridgeState((prev) => {
      const nextPaused = prev ? !prev.paused : true;
      if (nextPaused) flushLatestProgress();
      return prev ? { ...prev, paused: nextPaused } : prev;
    });
    sendBridgeCommand('toggle');
  }, [sendBridgeCommand, flushLatestProgress]);
  const handleBridgeSeek = useCallback(
    (seconds: number) => sendBridgeCommand('seek', seconds),
    [sendBridgeCommand]
  );
  const handleBridgeToggleMute = useCallback(() => {
    autoUnmuteRef.current.done = true;
    setBridgeState((prev) => (prev ? { ...prev, muted: !prev.muted } : prev));
    sendBridgeCommand('mute');
  }, [sendBridgeCommand]);

  const vidriftBarActive = Boolean(
    selectedProvider.id === 'vidrift' &&
      vidriftStateReady &&
      vidriftHasStarted &&
      vidriftRemoteControls
  );
  const tvBarControls = vidriftBarActive ? vidriftRemoteControls : bridgeRemoteControls;
  const tvOverlayActive = Boolean(tvBarControls && playerUrl && !playbackError);

  // TV Watch Mode: hide the app page behind the full-screen player (also from D-pad navigation)
  useEffect(() => {
    if (!tvWatchMode) return;
    const root = document.getElementById('root');
    const html = document.documentElement;
    const prevOverflow = html.style.overflow;
    root?.setAttribute('aria-hidden', 'true');
    html.style.overflow = 'hidden';
    return () => {
      root?.removeAttribute('aria-hidden');
      html.style.overflow = prevOverflow;
    };
  }, [tvWatchMode]);

  // Close the menu when the title / episode changes
  useEffect(() => {
    setTvMenuOpen(false);
  }, [mode, tmdbId, season, episode]);

  // TV Watch Mode, menu closed, remote not in the video yet: any D-pad / OK press puts it there
  useEffect(() => {
    if (!tvWatchMode || tvMenuOpen || remoteControlMode !== 'button' || playbackGate !== 'active') {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (!playerUrl || playbackError) return;
      if (document.activeElement === iframeRef.current) return;
      const k = e.keyCode;
      const isNavOrOk =
        /^(Arrow(Up|Down|Left|Right)|Enter|NumpadEnter|Select)$/.test(e.key) ||
        [13, 19, 20, 21, 22, 23, 37, 38, 39, 40, 66].includes(k);
      if (!isNavOrOk) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      enterPlayerFrameControl();
      // Don't lose this press: hand it to the player bridge as well
      const name =
        k === 19 || k === 38 || e.key === 'ArrowUp'
          ? 'up'
          : k === 20 || k === 40 || e.key === 'ArrowDown'
            ? 'down'
            : k === 21 || k === 37 || e.key === 'ArrowLeft'
              ? 'left'
              : k === 22 || k === 39 || e.key === 'ArrowRight'
                ? 'right'
                : 'ok';
      if (!e.repeat) iframeRef.current?.contentWindow?.postMessage({ __mq: 'key', name, repeat: false }, '*');
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    tvWatchMode,
    tvMenuOpen,
    remoteControlMode,
    playbackGate,
    playerUrl,
    playbackError,
    enterPlayerFrameControl,
  ]);

  // Entering/leaving fullscreen: keep remote focus on the overlay's Play/Pause button
  const prevFullscreenRef = useRef(isFullscreen);
  useEffect(() => {
    if (prevFullscreenRef.current === isFullscreen) return;
    prevFullscreenRef.current = isFullscreen;
    if (!tvOverlayActive || remoteControlMode !== 'button') return;
    window.requestAnimationFrame(() => {
      overlayPrimaryRef.current?.focus({ preventScroll: true });
    });
  }, [isFullscreen, tvOverlayActive, remoteControlMode]);

  // Keep browseSeason synced to active playback season when switching episodes
  useEffect(() => {
    if (mode === 'tv') {
      setBrowseSeason(season);
    }
  }, [mode, season]);

  // Load Movie or TV Show metadata
  useEffect(() => {
    let active = true;
    setMetaLoading(true);
    setMetaError(null);
    setMetaErrorCode(null);

    if (mode === 'movie') {
      setTvData(null);
      setSeasonData(null);
      fetchMovieDetails(tmdbId)
        .then((data) => {
          if (!active) return;
          setMovieData(data);
          latestMetaRef.current = {
            title: data.title,
            posterPath: data.posterPath,
            backdropPath: data.backdropPath,
            releaseYear: data.releaseYear,
          };
        })
        .catch((err) => {
          if (!active) return;
          setMetaError(err instanceof Error ? err.message : 'Unable to load movie metadata.');
          setMetaErrorCode(err instanceof ApiError ? err.code : 'LOAD_ERROR');
        })
        .finally(() => {
          if (active) setMetaLoading(false);
        });
    } else {
      setMovieData(null);
      fetchTvDetails(tmdbId)
        .then((data) => {
          if (!active) return;
          setTvData(data);
          latestMetaRef.current = {
            title: data.title,
            posterPath: data.posterPath,
            backdropPath: data.backdropPath,
            releaseYear: data.releaseYear,
          };
        })
        .catch((err) => {
          if (!active) return;
          setMetaError(err instanceof Error ? err.message : 'Unable to load TV show metadata.');
          setMetaErrorCode(err instanceof ApiError ? err.code : 'LOAD_ERROR');
        })
        .finally(() => {
          if (active) setMetaLoading(false);
        });
    }

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, tmdbId]);

  // Record playback session entry once active playback begins (not while Resume prompt is pending)
  useEffect(() => {
    if (playbackGate !== 'active') return;
    if (mode === 'tv' && tvData) {
      onRecordPlaybackStart({
        tmdbId: tvData.id,
        type: 'tv',
        providerId: selectedProvider.id,
        title: tvData.title,
        posterPath: tvData.posterPath,
        backdropPath: tvData.backdropPath,
        releaseYear: tvData.releaseYear,
        season,
        episode,
      });
    } else if (mode === 'movie' && movieData) {
      onRecordPlaybackStart({
        tmdbId: movieData.id,
        type: 'movie',
        providerId: selectedProvider.id,
        title: movieData.title,
        posterPath: movieData.posterPath,
        backdropPath: movieData.backdropPath,
        releaseYear: movieData.releaseYear,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playbackGate, mode, tvData?.id, movieData?.id, season, episode, selectedProvider.id]);

  // Load active playback season episodes (used for Prev/Next episode navigation & episode metadata)
  useEffect(() => {
    if (mode !== 'tv') return;
    let active = true;
    const key = `${tmdbId}-${season}`;
    const cached = seasonCacheRef.current.get(key);
    if (cached) {
      setSeasonData(cached);
      return;
    }

    fetchSeasonDetails(tmdbId, season)
      .then((data) => {
        if (!active) return;
        seasonCacheRef.current.set(key, data);
        setSeasonData(data);
      })
      .catch(() => {
        if (active) setSeasonData(null);
      });

    return () => {
      active = false;
    };
  }, [mode, tmdbId, season]);

  // Load browsed season episodes in the list below the player
  useEffect(() => {
    if (mode !== 'tv') return;
    let active = true;
    const key = `${tmdbId}-${browseSeason}`;
    const cached = seasonCacheRef.current.get(key);
    if (cached) {
      setBrowseSeasonData(cached);
      setBrowseSeasonLoading(false);
      return;
    }

    setBrowseSeasonLoading(true);
    fetchSeasonDetails(tmdbId, browseSeason)
      .then((data) => {
        if (!active) return;
        seasonCacheRef.current.set(key, data);
        setBrowseSeasonData(data);
      })
      .catch(() => {
        if (active) setBrowseSeasonData(null);
      })
      .finally(() => {
        if (active) setBrowseSeasonLoading(false);
      });

    return () => {
      active = false;
    };
  }, [mode, tmdbId, browseSeason]);

  const currentEpisodeInfo = useMemo<EpisodeItem | null>(() => {
    if (mode !== 'tv' || !seasonData) return null;
    return seasonData.episodes.find((ep) => ep.episodeNumber === episode) ?? null;
  }, [mode, seasonData, episode]);

  const orderedRegularSeasons = useMemo(() => {
    if (!tvData) return [];
    return [...tvData.seasons]
      .filter((s) => s.seasonNumber >= 1)
      .sort((a, b) => a.seasonNumber - b.seasonNumber);
  }, [tvData]);

  const episodeNavState = useMemo(() => {
    if (mode !== 'tv' || !seasonData || seasonData.episodes.length === 0) {
      return {
        hasPrev: false,
        hasNext: false,
        prevLabel: 'Previous Episode',
        nextLabel: 'Next Episode',
      };
    }

    const eps = seasonData.episodes;
    const idx = eps.findIndex((ep) => ep.episodeNumber === episode);
    const seasonIdx = orderedRegularSeasons.findIndex((s) => s.seasonNumber === season);

    const hasPrevInSeason = idx > 0;
    const hasPrevSeason = seasonIdx > 0;
    const hasNextInSeason = idx !== -1 && idx < eps.length - 1;
    const hasNextSeason = seasonIdx !== -1 && seasonIdx < orderedRegularSeasons.length - 1;

    return {
      hasPrev: hasPrevInSeason || hasPrevSeason,
      hasNext: hasNextInSeason || hasNextSeason,
      prevLabel: hasPrevInSeason
        ? `Previous (E${eps[idx - 1].episodeNumber})`
        : hasPrevSeason
          ? `Previous Season`
          : 'Previous Episode',
      nextLabel: hasNextInSeason
        ? `Next (E${eps[idx + 1].episodeNumber})`
        : hasNextSeason
          ? `Next Season`
          : 'Next Episode',
    };
  }, [mode, seasonData, episode, orderedRegularSeasons, season]);

  const handlePrevEpisode = async () => {
    if (!seasonData) return;
    const eps = seasonData.episodes;
    const idx = eps.findIndex((ep) => ep.episodeNumber === episode);
    if (idx > 0) {
      onSwitchEpisode(tmdbId, season, eps[idx - 1].episodeNumber);
      return;
    }

    const seasonIdx = orderedRegularSeasons.findIndex((s) => s.seasonNumber === season);
    if (seasonIdx > 0) {
      const prevSeasonNum = orderedRegularSeasons[seasonIdx - 1].seasonNumber;
      const cacheKey = `${tmdbId}-${prevSeasonNum}`;
      try {
        const prevSeasonDetails =
          seasonCacheRef.current.get(cacheKey) ??
          (await fetchSeasonDetails(tmdbId, prevSeasonNum));
        seasonCacheRef.current.set(cacheKey, prevSeasonDetails);
        const lastEp = prevSeasonDetails.episodes[prevSeasonDetails.episodes.length - 1];
        if (lastEp) {
          onSwitchEpisode(tmdbId, prevSeasonNum, lastEp.episodeNumber);
        }
      } catch {
        onSwitchEpisode(tmdbId, prevSeasonNum, 1);
      }
    }
  };

  const handleNextEpisode = async () => {
    if (!seasonData) return;
    const eps = seasonData.episodes;
    const idx = eps.findIndex((ep) => ep.episodeNumber === episode);
    if (idx !== -1 && idx < eps.length - 1) {
      onSwitchEpisode(tmdbId, season, eps[idx + 1].episodeNumber);
      return;
    }

    const seasonIdx = orderedRegularSeasons.findIndex((s) => s.seasonNumber === season);
    if (seasonIdx !== -1 && seasonIdx < orderedRegularSeasons.length - 1) {
      const nextSeasonNum = orderedRegularSeasons[seasonIdx + 1].seasonNumber;
      const cacheKey = `${tmdbId}-${nextSeasonNum}`;
      try {
        const nextSeasonDetails =
          seasonCacheRef.current.get(cacheKey) ??
          (await fetchSeasonDetails(tmdbId, nextSeasonNum));
        seasonCacheRef.current.set(cacheKey, nextSeasonDetails);
        const firstEp = nextSeasonDetails.episodes[0];
        if (firstEp) {
          onSwitchEpisode(tmdbId, nextSeasonNum, firstEp.episodeNumber);
        }
      } catch {
        onSwitchEpisode(tmdbId, nextSeasonNum, 1);
      }
    }
  };

  // ---- Auto-play the next episode: near the end of an episode a card counts down, then the next
  // one plays (the next season after a season's last). Back on the remote, or Cancel, stops it.
  const nextEpisodeLabel = useMemo(() => {
    if (mode !== 'tv' || !seasonData) return null;
    const eps = seasonData.episodes;
    const idx = eps.findIndex((ep) => ep.episodeNumber === episode);
    if (idx !== -1 && idx < eps.length - 1) {
      const next = eps[idx + 1];
      return `S${season} · E${next.episodeNumber}${next.name ? ` — ${next.name}` : ''}`;
    }
    const seasonIdx = orderedRegularSeasons.findIndex((s) => s.seasonNumber === season);
    if (seasonIdx !== -1 && seasonIdx < orderedRegularSeasons.length - 1) {
      return `Season ${orderedRegularSeasons[seasonIdx + 1].seasonNumber} · Episode 1`;
    }
    return null;
  }, [mode, seasonData, episode, season, orderedRegularSeasons]);

  const [autoNext, setAutoNext] = useState<{ key: string; seconds: number } | null>(null);
  const autoNextDoneRef = useRef<string | null>(null); // cancelled or played: not again for it
  const handleNextEpisodeRef = useRef(handleNextEpisode);
  handleNextEpisodeRef.current = handleNextEpisode;
  const flushProgressRef = useRef(flushLatestProgress);
  flushProgressRef.current = flushLatestProgress;
  const episodeKey = `${tmdbId}-${season}-${episode}`;
  const autoNextAllowed =
    mode === 'tv' && playbackGate === 'active' && Boolean(nextEpisodeLabel) && !playbackError && Boolean(playerUrl);

  // Watch the position the server reports
  useEffect(() => {
    setAutoNext(null);
    if (!autoNextAllowed) return;
    const timer = window.setInterval(() => {
      const p = latestProgressRef.current;
      const matches =
        p !== null && p.tmdbId === tmdbId && p.season === season && p.episode === episode && p.totalDuration >= 300;
      const remaining = matches ? p.totalDuration - p.watchedDuration : Infinity;
      setAutoNext((current) => {
        if (current) return remaining > AUTO_NEXT_SHOW_AT_S + 15 ? null : current; // rewound: hide
        if (autoNextDoneRef.current === episodeKey) return null;
        if (matches && p.watchedDuration > 60 && remaining <= AUTO_NEXT_SHOW_AT_S) {
          return { key: episodeKey, seconds: AUTO_NEXT_COUNTDOWN_S };
        }
        return null;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [autoNextAllowed, episodeKey, tmdbId, season, episode]);

  const playNextNow = useCallback(() => {
    autoNextDoneRef.current = episodeKey;
    setAutoNext(null);
    flushProgressRef.current();
    void handleNextEpisodeRef.current();
  }, [episodeKey]);

  const cancelAutoNext = useCallback(() => {
    autoNextDoneRef.current = episodeKey;
    setAutoNext(null);
  }, [episodeKey]);

  // The countdown
  useEffect(() => {
    if (!autoNext) return;
    if (autoNext.seconds <= 0) {
      playNextNow();
      return;
    }
    const t = window.setTimeout(
      () => setAutoNext((c) => (c && c.key === autoNext.key ? { ...c, seconds: c.seconds - 1 } : c)),
      1000
    );
    return () => window.clearTimeout(t);
  }, [autoNext, playNextNow]);

  // Back while it counts: cancel (first, before the player's own Back handling)
  const autoNextShown = Boolean(autoNext);
  useEffect(() => {
    if (!autoNextShown) return;
    const onBack = (e: Event) => {
      if (tvMenuOpen) return; // the side menu handles Back
      e.preventDefault();
      e.stopImmediatePropagation();
      cancelAutoNext();
    };
    const names = ['marquee:before-back', 'marquee:exit-player-focus', 'marquee:player-back'];
    for (const n of names) window.addEventListener(n, onBack, true);
    return () => {
      for (const n of names) window.removeEventListener(n, onBack, true);
    };
  }, [autoNextShown, tvMenuOpen, cancelAutoNext]);

  if (metaErrorCode === 'NOT_FOUND') {
    return (
      <div className="pt-20">
        <ErrorNotice
          title="Title not found"
          message="This TMDB ID could not be found. Check the URL or browse available titles."
          onRetry={onBack}
        />
      </div>
    );
  }

  const title = mode === 'movie' ? movieData?.title : tvData?.title;
  const posterPath = mode === 'movie' ? movieData?.posterPath ?? null : tvData?.posterPath ?? null;
  const backdropPath =
    mode === 'movie' ? movieData?.backdropPath ?? null : tvData?.backdropPath ?? null;
  const releaseYear = mode === 'movie' ? movieData?.releaseYear ?? '' : tvData?.releaseYear ?? '';
  const voteAverage = mode === 'movie' ? movieData?.voteAverage ?? 0 : tvData?.voteAverage ?? 0;
  const saved = isInWatchlist(tmdbId, mode);

  const isFireTvNativeBridge = Boolean(
    (typeof window !== 'undefined' && window.__MARQUEE_IS_TV__) || bridgeState !== null
  );
  const resumeCapabilities = getProviderResumeCapabilities(selectedProvider, isFireTvNativeBridge);
  const promptItem = promptSnapshot ?? savedProgress;
  const promptCompleted = isMovieCompleted(promptItem);
  const promptHasResume = hasResumableMovieProgress(promptItem);

  const playerSurface =
    playbackGate === 'prompt' && mode === 'movie' && promptItem ? (
      <div
        role="dialog"
        aria-modal="false"
        aria-label={promptCompleted ? 'Replay Movie' : 'Resume Playback'}
        className="absolute inset-0 flex flex-col items-center justify-center p-6 sm:p-10 bg-gradient-to-b from-[#141419] via-[#0D0D12] to-[#08080A] z-20 text-center"
      >
        <div className="max-w-lg w-full">
          <p className="text-xs sm:text-sm font-semibold text-[#E50914] mb-2">
            {promptCompleted ? 'Finished Watching' : 'Resume Playback'}
          </p>
          <h2 className="font-display text-2xl sm:text-3xl font-extrabold text-white tracking-tight [text-wrap:balance]">
            {title || promptItem.title}
          </h2>

          {promptCompleted ? (
            <p className="mt-2.5 text-sm sm:text-base text-zinc-300 tabular-nums">
              Completed · {Math.round(promptItem.progressPercentage)}% watched
              {promptItem.totalDuration > 0
                ? ` (${formatPlaybackTime(promptItem.totalDuration)})`
                : ''}
            </p>
          ) : (
            <>
              <p className="mt-2.5 text-sm sm:text-base text-zinc-300 tabular-nums">
                Saved position: <span className="text-white font-semibold">{formatPlaybackTime(promptItem.watchedDuration)}</span>
                {promptItem.totalDuration > 0
                  ? ` of ${formatPlaybackTime(promptItem.totalDuration)} · ${Math.round(promptItem.progressPercentage)}%`
                  : ''}
              </p>
              <div className="mt-4 max-w-sm mx-auto h-1.5 rounded-full bg-white/15 overflow-hidden">
                <div
                  className="h-full bg-[#E50914]"
                  style={{ width: `${Math.max(2, Math.min(100, promptItem.progressPercentage))}%` }}
                />
              </div>
            </>
          )}

          {promptHasResume && !resumeCapabilities.supportsAutoSeek && (
            <p className="mt-3 text-xs text-amber-300/90 leading-relaxed">
              {selectedProviderLabel} starts at 0:00 in standard web browsers. Select Resume to open with your saved timestamp reference ({formatPlaybackTime(promptItem.watchedDuration)}), or switch to {names.server({ id: 'vidrift', name: 'VidRift' })} for automatic timestamp seek.
            </p>
          )}

          <div
            data-tv-row="resume-prompt-actions"
            className="mt-6 flex flex-wrap items-center justify-center gap-3"
          >
            {promptHasResume && (
              <button
                type="button"
                data-tv-autofocus="true"
                onClick={handleConfirmResume}
                className="min-h-[44px] px-6 py-2.5 rounded-lg bg-[#E50914] hover:bg-[#F40A17] text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                <Play className="w-4 h-4 fill-current" />
                <span>Resume from {formatPlaybackTime(promptItem.watchedDuration)}</span>
              </button>
            )}

            <button
              type="button"
              data-tv-autofocus={promptCompleted ? 'true' : undefined}
              onClick={handleStartFromBeginning}
              className={`min-h-[44px] px-5 py-2.5 rounded-lg text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white ${
                promptCompleted
                  ? 'bg-[#E50914] hover:bg-[#F40A17] text-white'
                  : 'bg-white/12 hover:bg-white/20 border border-white/15 text-white'
              }`}
            >
              <RotateCcw className="w-4 h-4" />
              <span>{promptCompleted ? 'Replay from Beginning' : 'Start from Beginning'}</span>
            </button>

            <button
              type="button"
              onClick={onBack}
              className="min-h-[44px] px-4 py-2.5 rounded-lg bg-white/6 hover:bg-white/14 border border-white/10 text-zinc-300 text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back</span>
            </button>
          </div>
        </div>
      </div>
    ) : (
      <>
        {playerUrl && !iframeLoaded && !playbackError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0B0B0F] text-zinc-300 z-10 pointer-events-none">
            <Loader2 className="w-8 h-8 text-[#E50914] animate-spin mb-3" />
            <p className="text-sm font-medium">
              {activeResumeTarget > 2
                ? `Loading ${selectedProviderLabel} at ${formatPlaybackTime(activeResumeTarget)}...`
                : `Loading ${selectedProviderLabel} player...`}
            </p>
          </div>
        )}

        {!urlResolution.ok || playbackError ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-[#0D0D12] z-20">
            <AlertTriangle className="w-9 h-9 text-[#E50914] mb-3" />
            <h2 className="font-display text-lg font-bold text-white">
              {selectedProviderLabel} could not load this stream
            </h2>
            <p className="mt-1.5 text-sm text-zinc-400 max-w-lg">
              {names.text((!urlResolution.ok ? urlResolution.error : playbackError) ?? '')}
            </p>
            <div
              ref={errorActionsRef}
              data-tv-row="player-error-actions"
              className="mt-5 flex flex-wrap items-center justify-center gap-2.5"
            >
              {urlResolution.ok && (
                <button
                  type="button"
                  data-tv-autofocus="true"
                  onClick={() => {
                    setPlaybackError(null);
                    setPlayerReloadKey((k) => k + 1);
                  }}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-[#E50914] hover:bg-[#F40A17] text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>Retry {selectedProviderLabel}</span>
                </button>
              )}
              {selectedProvider.serverOptions &&
                selectedProvider.serverOptions
                  .filter((opt) => opt.value !== activeProviderServer)
                  .slice(0, 3)
                  .map((opt) => (
                    <button
                      key={`err-srv-${opt.value}`}
                      type="button"
                      onClick={() => handleSelectProviderServer(opt.value)}
                      className="min-h-[40px] px-4 py-2 rounded-lg bg-white/12 hover:bg-white/20 border border-white/15 text-white text-xs sm:text-sm font-medium transition-colors cursor-pointer"
                    >
                      Try {names.option(selectedProvider, opt)}
                    </button>
                  ))}
              {fallbackProviders.slice(0, 4).map((provider, idx) => (
                <button
                  key={provider.id}
                  type="button"
                  data-tv-autofocus={!urlResolution.ok && idx === 0 ? 'true' : undefined}
                  onClick={() => handleSelectProvider(provider.id)}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-white/10 hover:bg-white/18 border border-white/12 text-white text-xs sm:text-sm font-medium transition-colors cursor-pointer"
                >
                  Switch to {names.server(provider)}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <iframe
            ref={iframeRef}
            key={`${selectedProvider.id}-${playerUrl}-${playerReloadKey}`}
            tabIndex={0}
            // TV small screen: the D-pad moves past the video (it would keep every Up / Down press,
            // so the sources above could never be reached). The bar's "Player" button enters it.
            data-tv-focusable={isTvDevice && !tvWatchMode ? 'false' : 'true'}
            data-tv-autofocus={isTvDevice && !tvWatchMode ? undefined : 'true'}
            src={playerUrl ?? undefined}
            title={
              title
                ? mode === 'tv'
                  ? `${title} Season ${season} Episode ${episode} (${selectedProviderLabel})`
                  : `${title} (${selectedProviderLabel})`
                : `${selectedProviderLabel} Video Player`
            }
            allow={selectedProvider.embedConfig.allow}
            allowFullScreen={selectedProvider.embedConfig.allowFullScreen}
            referrerPolicy={selectedProvider.embedConfig.referrerPolicy}
            onFocus={() => {
              setPlayerFrameActive(true);
              window.MarqueeNative?.setIframeFocused?.(true);
            }}
            onBlur={() => {
              window.requestAnimationFrame(() => {
                if (document.activeElement !== iframeRef.current) {
                  setPlayerFrameActive(false);
                  window.MarqueeNative?.setIframeFocused?.(false);
                }
              });
            }}
            onLoad={() => {
              setIframeLoaded(true);
              if (tvWatchMode && playbackGate === 'active') {
                // New source / episode / reload: put the remote straight into the video
                const active = document.activeElement;
                const menuHasFocus = Boolean(active && active.closest?.('[data-tv-watch-menu]'));
                if (!tvMenuOpen && !menuHasFocus && remoteControlMode === 'button') enterPlayerFrameControl();
                return;
              }
              tryInitialPlayerFocus();
            }}
            onError={() =>
              setPlaybackError(
                `${selectedProviderLabel} failed to load in the player frame. Choose another source below.`
              )
            }
            className="w-full h-full border-0"
          />
        )}
      </>
    );

  let tvWatchOverlay: ReactNode = null;
  if (tvWatchMode) {
    const usableVidriftServers = vidriftServers.filter((srv) => srv.state !== 'failed');
    const trackItems = (
      prefix: string,
      options: PlayerTrackOption[],
      active: string | number | null,
      onPick: (value: string | number) => void
    ): TvMenuItem[] =>
      options.map((opt) => ({
        id: `${prefix}-${String(opt.value)}`,
        label: names.text(opt.label),
        checked: active !== null && String(active) === String(opt.value),
        onSelect: (menu) => {
          onPick(opt.value);
          menu.close(true);
        },
      }));
    const labelOf = (options: PlayerTrackOption[], active: string | number | null) =>
      options.find((o) => active !== null && String(o.value) === String(active))?.label;

    const menuItems: TvMenuItem[] = [
      { id: 'resume', label: 'Resume', onSelect: (menu) => menu.close(true) },
      {
        id: 'small-screen',
        label: 'Small Screen',
        detail: 'Sources & servers',
        onSelect: () => exitTvFullscreen(),
      },
      ...(mode === 'movie'
        ? [
            {
              id: 'restart',
              label: 'Start from Beginning',
              onSelect: (menu: TvMenuApi) => {
                menu.close(false);
                handleStartFromBeginning();
              },
            },
          ]
        : []),
    ];

    if (mode === 'tv') {
      if (episodeNavState.hasNext) {
        menuItems.push({
          id: 'next',
          label: episodeNavState.nextLabel,
          onSelect: (menu) => {
            menu.close(false);
            void handleNextEpisode();
          },
        });
      }
      if (episodeNavState.hasPrev) {
        menuItems.push({
          id: 'prev',
          label: episodeNavState.prevLabel,
          onSelect: (menu) => {
            menu.close(false);
            void handlePrevEpisode();
          },
        });
      }
      menuItems.push({
        id: 'episodes',
        label: 'Episodes',
        detail: `Season ${browseSeason}`,
        loading: browseSeasonLoading,
        children: (browseSeasonData?.episodes ?? []).map((ep) => ({
          id: `ep-${ep.episodeNumber}`,
          label: `${ep.episodeNumber}. ${ep.name}`,
          checked: browseSeason === season && ep.episodeNumber === episode,
          onSelect: (menu) => {
            menu.close(false);
            onSwitchEpisode(tmdbId, browseSeason, ep.episodeNumber);
          },
        })),
      });
      if (orderedRegularSeasons.length > 1) {
        menuItems.push({
          id: 'seasons',
          label: 'Seasons',
          detail: `Season ${browseSeason}`,
          children: orderedRegularSeasons.map((s) => ({
            id: `season-${s.seasonNumber}`,
            label: s.name || `Season ${s.seasonNumber}`,
            checked: s.seasonNumber === browseSeason,
            onSelect: (menu) => {
              setBrowseSeason(s.seasonNumber);
              menu.goTo(['episodes']);
            },
          })),
        });
      }
    }

    // Volume: only expose in-player Volume when a real player API or native bridge reports state
    const isVidriftVolumeReady = selectedProvider.id === 'vidrift' && vidriftStateReady;
    const hasBridgeVolume = selectedProvider.id !== 'vidrift' && bridgeState !== null;
    if (isVidriftVolumeReady || hasBridgeVolume) {
      const isVidrift = isVidriftVolumeReady;
      const muted = isVidrift ? vidriftMuted : bridgeState!.muted;
      const level = isVidrift ? vidriftVolume : bridgeState!.volume;
      const pct = Math.round(level * 100);
      const setLevel = (next: number) => {
        if (isVidrift) {
          setVidriftVolume(next);
          setVidriftMuted(next === 0);
          sendVidriftCommand({ type: 'vidrift:set', volume: next, muted: next === 0 });
        } else {
          autoUnmuteRef.current.done = true;
          setBridgeState((prev) => (prev ? { ...prev, volume: next, muted: next === 0 } : prev));
          sendBridgeCommand('volume', next);
        }
      };
      const stepLevel = (delta: number) => {
        const base = muted ? 0 : level;
        setLevel(Math.max(0, Math.min(1, Math.round((base + delta) * 10) / 10)));
      };
      // The menu stays open, so you can press OK several times and hear the change
      menuItems.push({
        id: 'volume',
        label: 'Volume',
        detail: muted ? 'Muted' : `${pct}%`,
        children: [
          {
            id: 'vol-up',
            label: 'Volume +',
            detail: muted ? 'Muted' : `${pct}%`,
            disabled: !muted && pct >= 100,
            onSelect: () => stepLevel(0.1),
          },
          {
            id: 'vol-down',
            label: 'Volume −',
            detail: muted ? 'Muted' : `${pct}%`,
            disabled: muted || pct <= 0,
            onSelect: () => stepLevel(-0.1),
          },
          {
            id: 'vol-mute',
            label: muted ? 'Unmute' : 'Mute',
            onSelect: () => {
              if (isVidrift) handleVidriftToggleMute();
              else handleBridgeToggleMute();
            },
          },
          ...[100, 75, 50, 25].map((value) => ({
            id: `vol-${value}`,
            label: `${value}%`,
            checked: !muted && Math.abs(pct - value) < 5,
            onSelect: () => setLevel(value / 100),
          })),
        ],
      });
    }

    menuItems.push({
      id: 'source',
      label: 'Source',
      detail: selectedProviderLabel,
      children: enabledProviders.map((provider) => ({
        id: `provider-${provider.id}`,
        label: names.server(provider),
        checked: provider.id === selectedProvider.id,
        onSelect: (menu) => {
          menu.close(false);
          hasAutoFocusedPlayerRef.current = null;
          handleSelectProvider(provider.id);
        },
      })),
    });

    if (selectedProvider.serverOptions && selectedProvider.serverOptions.length > 1) {
      menuItems.push({
        id: 'server',
        label: 'Option',
        detail: (() => {
          const current = selectedProvider.serverOptions.find((o) => o.value === activeProviderServer);
          return current ? names.option(selectedProvider, current) : undefined;
        })(),
        children: selectedProvider.serverOptions.map((opt) => ({
          id: `server-${opt.value}`,
          label: names.option(selectedProvider, opt),
          checked: opt.value === activeProviderServer,
          onSelect: (menu) => {
            menu.close(false);
            hasAutoFocusedPlayerRef.current = null;
            handleSelectProviderServer(opt.value);
          },
        })),
      });
    }

    if (selectedProvider.id === 'vidrift') {
      if (vidriftSubtitles.length > 1) {
        menuItems.push({
          id: 'subtitles',
          label: 'Subtitles',
          detail: labelOf(vidriftSubtitles, vidriftActiveSubtitle) ?? 'Off',
          children: trackItems('sub', vidriftSubtitles, vidriftActiveSubtitle, handleSelectVidriftSubtitle),
        });
      }
      if (vidriftAudios.length > 1) {
        menuItems.push({
          id: 'audio',
          label: 'Audio',
          detail: labelOf(vidriftAudios, vidriftActiveAudio),
          children: trackItems('audio', vidriftAudios, vidriftActiveAudio, handleSelectVidriftAudio),
        });
      }
      if (vidriftSources.length > 1) {
        menuItems.push({
          id: 'versions',
          label: 'Language / Version',
          detail: labelOf(vidriftSources, vidriftActiveSource),
          children: trackItems('version', vidriftSources, vidriftActiveSource, handleSelectVidriftSource),
        });
      }
      if (vidriftQualities.length > 1) {
        menuItems.push({
          id: 'quality',
          label: 'Quality',
          detail: labelOf(vidriftQualities, vidriftActiveQuality) ?? 'Auto',
          children: trackItems('quality', vidriftQualities, vidriftActiveQuality, handleSelectVidriftQuality),
        });
      }
      if (usableVidriftServers.length > 1) {
        menuItems.push({
          id: 'mirrors',
          label: 'Mirror',
          detail: labelOf(usableVidriftServers, vidriftActiveServer),
          children: trackItems('mirror', usableVidriftServers, vidriftActiveServer, handleSelectVidriftServer),
        });
      }
    }

    menuItems.push(
      {
        id: 'reload',
        label: 'Reload Player',
        onSelect: (menu) => {
          menu.close(false);
          hasAutoFocusedPlayerRef.current = null;
          setPlaybackError(null);
          setPlayerReloadKey((k) => k + 1);
        },
      },
      {
        id: 'shield',
        label: 'Ad Shield',
        detail: shieldActive ? 'On' : 'Off',
        onSelect: () => updateShieldSettings({ enabled: !shieldSettings.enabled }),
      },
      {
        id: 'mouse',
        label: remoteControlMode === 'mouse' ? 'Switch to Button Mode' : 'Switch to Mouse Mode',
        onSelect: (menu) => {
          menu.close(false);
          toggleRemoteControlMode();
        },
      },
      ...(window.MarqueeNative?.openAppMenu
        ? [
            {
              id: 'app-menu',
              label: 'App Menu',
              detail: 'Updates, reload',
              onSelect: (menu: TvMenuApi) => {
                menu.close(false);
                window.MarqueeNative?.openAppMenu?.();
              },
            },
          ]
        : []),
      {
        id: 'details',
        label: 'Details',
        onSelect: () => {
          flushLatestProgress();
          onOpenDetails(tmdbId, mode);
        },
      },
      {
        id: 'exit',
        label: 'Exit Player',
        onSelect: () => {
          flushLatestProgress();
          onBack();
        },
      }
    );

    const menuTitle = title ?? selectedProviderLabel;
    const menuSubtitle =
      mode === 'tv'
        ? `S${season} · E${episode}${currentEpisodeInfo?.name ? ` — ${currentEpisodeInfo.name}` : ''}`
        : selectedProviderLabel;

    // The player itself stays in the page (restyled to fill the screen); only the menu is portaled
    tvWatchOverlay = createPortal(
      <>
        {tvMenuOpen && (
          <div className="fixed inset-0 z-[210]" data-tv-watch="true">
            <TvWatchMenu
              title={menuTitle}
              subtitle={menuSubtitle}
              items={menuItems}
              inputMode={remoteControlMode}
              onClose={closeTvMenu}
            />
          </div>
        )}

        {!tvMenuOpen && remoteControlMode === 'mouse' && (
          <div className="fixed top-4 right-4 z-[210] flex gap-2" data-tv-watch="true">
            <button
              type="button"
              onClick={exitTvFullscreen}
              className="h-11 px-4 rounded-full bg-black/70 border border-white/20 text-white text-sm font-semibold cursor-pointer"
            >
              Small Screen
            </button>
            <button
              type="button"
              onClick={openTvMenu}
              className="h-11 px-4 rounded-full bg-black/70 border border-white/20 text-white text-sm font-semibold cursor-pointer"
            >
              Menu
            </button>
          </div>
        )}
      </>,
      document.body
    );
  }

  const sourceVariants = (
    !playbackError &&
        urlResolution.ok &&
        (selectedProvider.id === 'vidrift' ||
          Boolean(selectedProvider.serverOptions && selectedProvider.serverOptions.length > 1)) && (
          <PlayerSourceVariants
            providerName={selectedProviderLabel}
            discovering={selectedProvider.id === 'vidrift' ? vidriftDiscovering : false}
            audios={vidriftAudios}
            activeAudioValue={vidriftActiveAudio}
            sources={vidriftSources}
            activeSourceValue={vidriftActiveSource}
            servers={vidriftServers}
            activeServerValue={vidriftActiveServer}
            providerServerOptions={selectedProvider.serverOptions?.map((o) => ({ ...o, label: names.option(selectedProvider, o) }))}
            activeProviderServer={activeProviderServer}
            providerServerNote={names.owner ? selectedProvider.serverNote : undefined}
            remoteControls={vidriftRemoteControls}
            notice={vidriftNotice}
            onSelectAudio={handleSelectVidriftAudio}
            onSelectSource={handleSelectVidriftSource}
            onSelectServer={handleSelectVidriftServer}
            onSelectProviderServer={handleSelectProviderServer}
            onRemotePlayPause={handleVidriftPlayPause}
            onRemoteSeek={handleVidriftSeek}
            onRemoteToggleMute={handleVidriftToggleMute}
            onRemoteVolumeStep={handleVidriftVolumeStep}
            onRemoteToggleFullscreen={handleToggleFullscreen}
            onSelectQuality={handleSelectVidriftQuality}
            onSelectSubtitle={handleSelectVidriftSubtitle}
            onDismissNotice={() => setVidriftNotice(null)}
          />
        )
  );

  const playerBox = (
      <div
        ref={playerContainerRef}
        data-tv-watch={tvWatchMode ? 'true' : undefined}
        className={
          tvWatchMode
            ? 'tv-video-frame fixed inset-0 z-[200] bg-black overflow-hidden'
            : `tv-video-frame relative w-full aspect-video ${isTvDevice ? 'rounded-xl' : 'rounded-2xl'} overflow-hidden bg-black border shadow-2xl transition-colors ${
                playerFrameActive ? 'border-[#E50914] ring-2 ring-[#E50914]/70' : 'border-white/10'
              }`
        }
      >
        {playerSurface}
        {autoNext && nextEpisodeLabel && (
          <div
            role="status"
            aria-live="polite"
            data-auto-next="true"
            className="absolute right-3 bottom-16 sm:right-6 sm:bottom-20 z-30 w-[min(92%,380px)] rounded-xl bg-black/85 border border-white/15 p-4 shadow-2xl"
          >
            <p className="text-xs font-semibold uppercase tracking-wide text-zinc-400">
              Next episode in {autoNext.seconds}
            </p>
            <p className="mt-1 text-base font-semibold text-white truncate">{nextEpisodeLabel}</p>
            <div className="mt-2 h-1 rounded-full bg-white/15 overflow-hidden">
              <div
                className="h-full bg-[#E50914] transition-[width] duration-1000 ease-linear"
                style={{ width: `${(autoNext.seconds / AUTO_NEXT_COUNTDOWN_S) * 100}%` }}
              />
            </div>
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                onClick={playNextNow}
                className="min-h-[40px] px-4 rounded-lg bg-[#E50914] hover:bg-[#F40A17] text-white text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                <Play className="w-4 h-4 fill-current" />
                Play now
              </button>
              <button
                type="button"
                onClick={cancelAutoNext}
                className="min-h-[40px] px-4 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-white text-sm font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                Cancel
              </button>
            </div>
            <p className="mt-2 text-xs text-zinc-500">Back on the remote cancels</p>
          </div>
        )}
      </div>
  );

  // ---- TV small screen: video + remote row on the left, sources on the right, all on one screen ----
  const tvPlayerReady = Boolean(playerUrl && !playbackError && playbackGate === 'active');
  const tvPaused = tvBarControls ? tvBarControls.paused : true;
  const tvPlayPause = () => {
    if (selectedProvider.id === 'vidrift' && vidriftStateReady) {
      // VidRift starts from its own Play button: put the remote in the video (press OK there)
      if (vidriftHasStarted) handleVidriftPlayPause();
      else enterPlayerFrameControl();
      return;
    }
    if (bridgeState) handleBridgePlayPause();
    else sendBridgeCommand('toggle');
  };
  const tvSeek = (seconds: number) => {
    if (vidriftBarActive) handleVidriftSeek(seconds);
    else handleBridgeSeek(seconds);
  };
  // Volume: VidRift through its own API, every other source through the in-player bridge
  const tvVolumeIsVidrift = selectedProvider.id === 'vidrift' && vidriftStateReady;
  const tvVolumeLevel = tvVolumeIsVidrift ? vidriftVolume : bridgeState?.volume ?? null;
  const tvMuted = tvVolumeIsVidrift ? vidriftMuted : bridgeState?.muted ?? false;
  const tvVolumeLabel =
    tvVolumeLevel === null ? 'Volume' : tvMuted || tvVolumeLevel === 0 ? 'Muted' : `${Math.round(tvVolumeLevel * 100)}%`;
  const tvVolumeStep = (delta: number) => {
    if (tvVolumeIsVidrift) {
      handleVidriftVolumeStep(delta);
      return;
    }
    const current = bridgeState?.volume ?? 1;
    const base = tvMuted && delta > 0 ? 0 : current;
    const next = Math.round(Math.max(0, Math.min(1, base + delta)) * 10) / 10;
    autoUnmuteRef.current.done = true;
    setBridgeState((prev) => (prev ? { ...prev, volume: next, muted: next === 0 } : prev));
    sendBridgeCommand('volume', next);
  };
  const tvToggleMute = () => {
    autoUnmuteRef.current.done = true;
    if (tvVolumeIsVidrift) handleVidriftToggleMute();
    else if (bridgeState) handleBridgeToggleMute();
    else sendBridgeCommand('mute');
  };
  const tvBtn =
    'h-10 px-3.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/12 text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:pointer-events-none';
  const tvChip = (selected: boolean) =>
    `min-h-[36px] px-2.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 min-w-0 cursor-pointer border transition-colors ${
      selected
        ? 'bg-[#E50914] border-[#E50914] text-white'
        : 'bg-white/8 hover:bg-white/15 border-white/10 text-zinc-200'
    }`;
  const tvServerOptions =
    selectedProvider.id !== 'vidrift' && selectedProvider.serverOptions && selectedProvider.serverOptions.length > 1
      ? selectedProvider.serverOptions
      : null;

  const tvTopSection = (
    <>
      <div className="flex items-start gap-4">
        <div className="w-[62%] shrink-0 min-w-0">
          {playerBox}
          {tvWatchOverlay}

          {/* Remote row right under the video (never over it) */}
          <div data-tv-row="tv-player-controls" data-tv-row-exit="true" className="mt-2 flex items-center gap-2">
            <button
              ref={overlayPrimaryRef}
              type="button"
              data-tv-autofocus="true"
              disabled={!tvPlayerReady}
              onClick={tvPlayPause}
              className="h-10 min-w-[104px] px-4 rounded-lg bg-white hover:bg-zinc-200 text-black text-sm font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:pointer-events-none"
            >
              {tvPaused ? <Play className="w-4 h-4 fill-current" /> : <span className="w-4 h-4 inline-flex gap-[3px] justify-center"><span className="w-[4px] h-4 bg-current rounded-sm" /><span className="w-[4px] h-4 bg-current rounded-sm" /></span>}
              <span>{tvPaused ? 'Play' : 'Pause'}</span>
            </button>
            <button type="button" disabled={!tvPlayerReady || !tvBarControls} onClick={() => tvSeek(-10)} className={tvBtn} aria-label="Back 10 seconds">
              <ChevronLeft className="w-4 h-4" />
              <span>10s</span>
            </button>
            <button type="button" disabled={!tvPlayerReady || !tvBarControls} onClick={() => tvSeek(10)} className={tvBtn} aria-label="Forward 10 seconds">
              <span>10s</span>
              <ChevronRight className="w-4 h-4" />
            </button>
            {remoteControlMode === 'button' && (
              <button
                ref={controlPlayerBtnRef}
                type="button"
                disabled={!tvPlayerReady}
                onClick={enterPlayerFrameControl}
                className={tvBtn}
              >
                <Gamepad2 className="w-4 h-4" />
                <span>Player</span>
              </button>
            )}
            <button type="button" disabled={!playerUrl || Boolean(playbackError)} onClick={handleToggleFullscreen} className={tvBtn}>
              <Maximize className="w-4 h-4" />
              <span>Full Screen</span>
            </button>
          </div>
          {/* Volume row */}
          <div data-tv-row="tv-volume-controls" data-tv-row-exit="true" className="mt-2 flex items-center gap-2">
            <button
              type="button"
              disabled={!tvPlayerReady}
              onClick={() => tvVolumeStep(-0.1)}
              className={tvBtn}
              aria-label="Volume down"
            >
              <Volume1 className="w-4 h-4" />
              <span>Volume −</span>
            </button>
            <span
              aria-live="polite"
              className="min-w-[64px] text-center text-sm font-semibold text-zinc-200 tabular-nums"
            >
              {tvVolumeLabel}
            </span>
            <button
              type="button"
              disabled={!tvPlayerReady}
              onClick={() => tvVolumeStep(0.1)}
              className={tvBtn}
              aria-label="Volume up"
            >
              <Volume2 className="w-4 h-4" />
              <span>Volume +</span>
            </button>
            <button type="button" disabled={!tvPlayerReady} onClick={tvToggleMute} className={tvBtn}>
              <VolumeX className="w-4 h-4" />
              <span>{tvMuted ? 'Unmute' : 'Mute'}</span>
            </button>
          </div>
          <p className="mt-1.5 text-[11px] text-zinc-500">
            Player: remote inside the video (OK play/pause, ◀ ▶ skip, ▼ its CC / settings) · Back returns here
          </p>
        </div>

        <aside className="flex-1 min-w-0 flex flex-col gap-3 max-h-[calc(100vh-84px)] overflow-y-auto no-scrollbar pb-2">
          <div data-tv-row="tv-watch-header" data-tv-row-exit="true" className="flex items-center gap-2 min-w-0">
            <button ref={backBtnRef} type="button" onClick={onBack} className={tvChip(false)}>
              <ArrowLeft className="w-4 h-4" />
              <span>Back</span>
            </button>
            <div className="min-w-0">
              {title && <p className="text-sm font-bold text-white truncate">{title}</p>}
              {mode === 'tv' && (
                <p className="text-xs text-zinc-400 tabular-nums truncate">
                  S{season} · E{episode}
                  {currentEpisodeInfo?.name ? ` — ${currentEpisodeInfo.name}` : ''}
                </p>
              )}
            </div>
          </div>

          {/* A grid, not a data-tv-row: the remote moves by position in every direction */}
          <div data-tv-grid="tv-sources">
            <p className="mb-1.5 text-xs font-semibold text-zinc-400 inline-flex items-center gap-1.5">
              Source
              {playerUrl && !iframeLoaded && !playbackError && (
                <Loader2 className="w-3.5 h-3.5 text-[#E50914] animate-spin" />
              )}
            </p>
            <div className="grid grid-cols-3 gap-1.5">
              {enabledProviders.map((provider) => {
                const selected = provider.id === selectedProvider.id;
                return (
                  <button
                    key={provider.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => handleSelectProvider(provider.id)}
                    className={tvChip(selected)}
                  >
                    {selected && <Check className="w-3.5 h-3.5 shrink-0" />}
                    <span className="truncate">{names.server(provider)}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {tvServerOptions && (
            <div data-tv-grid="tv-servers">
              <p className="mb-1.5 text-xs font-semibold text-zinc-400">Option</p>
              <div className="grid grid-cols-3 gap-1.5">
                {tvServerOptions.map((opt) => {
                  const selected = opt.value === activeProviderServer;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => handleSelectProviderServer(opt.value)}
                      className={`${tvChip(selected)} !min-h-[32px] !py-1`}
                    >
                      <span className="truncate">{names.option(selectedProvider, opt)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div data-tv-row="tv-watch-tools" data-tv-row-exit="true" className="flex flex-wrap gap-1.5">
            <button type="button" onClick={() => setPlayerReloadKey((k) => k + 1)} className={tvChip(false)}>
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reload</span>
            </button>
            <button
              type="button"
              onClick={() => updateShieldSettings({ enabled: !shieldSettings.enabled })}
              className={tvChip(false)}
            >
              {shieldActive ? <ShieldCheck className="w-3.5 h-3.5" /> : <ShieldAlert className="w-3.5 h-3.5" />}
              <span>{shieldActive ? 'Shield On' : 'Shield Off'}</span>
            </button>
            <button type="button" onClick={() => onOpenDetails(tmdbId, mode)} className={tvChip(false)}>
              <Info className="w-3.5 h-3.5" />
              <span>Details</span>
            </button>
          </div>
        </aside>
      </div>

      {/* VidRift audio / sources / servers: below, the page scrolls to them */}
      {selectedProvider.id === 'vidrift' && <div className="mt-4">{sourceVariants}</div>}
    </>
  );

  return (
    <div
      className={
        isTvDevice
          ? 'max-w-[1440px] mx-auto px-5 pt-[72px] pb-14'
          : 'max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 pt-16 md:pt-24 pb-14'
      }
    >
      {isTvDevice ? tvTopSection : (
      <>
      {/* Top Action Bar */}
      <div data-tv-row="watch-actions" className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            ref={backBtnRef}
            type="button"
            onClick={onBack}
            className="min-h-[40px] px-3.5 py-2 rounded-lg bg-white/8 hover:bg-white/15 border border-white/10 text-zinc-200 text-xs sm:text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back</span>
          </button>

          {title && (
            <div className="min-w-0">
              <p className="text-sm sm:text-base font-semibold text-white truncate">
                {title}
                {mode === 'tv' && (
                  <span className="text-zinc-400 font-normal ml-2 tabular-nums">
                    S{season} · E{episode}
                  </span>
                )}
              </p>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              const next = toggleRemoteControlMode();
              if (next === 'mouse' && document.activeElement === iframeRef.current) {
                iframeRef.current?.blur();
                setPlayerFrameActive(false);
                window.MarqueeNative?.setIframeFocused?.(false);
              }
            }}
            aria-pressed={remoteControlMode === 'mouse'}
            aria-label={`Switch Remote Control Mode (currently ${remoteControlMode === 'mouse' ? 'Mouse Mode' : 'Button Mode'})`}
            className={`min-h-[40px] px-3.5 py-2 rounded-lg border text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              remoteControlMode === 'mouse'
                ? 'bg-[#E50914] border-[#E50914] text-white'
                : 'bg-white/8 hover:bg-white/15 border-white/10 text-zinc-200'
            }`}
          >
            {remoteControlMode === 'mouse' ? (
              <MousePointer className="w-3.5 h-3.5" />
            ) : (
              <Gamepad2 className="w-3.5 h-3.5" />
            )}
            <span>{remoteControlMode === 'mouse' ? 'Mouse Mode' : 'Button Mode'}</span>
          </button>

          {playerUrl && !playbackError && remoteControlMode === 'button' && (
            <button
              ref={controlPlayerBtnRef}
              type="button"
              onClick={() =>
                playerFrameActive ? exitPlayerFrameControl() : enterPlayerFrameControl()
              }
              aria-pressed={playerFrameActive}
              className={`min-h-[40px] px-3.5 py-2 rounded-lg border text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                playerFrameActive
                  ? 'bg-[#E50914] border-[#E50914] text-white'
                  : 'bg-white/8 hover:bg-white/15 border-white/10 text-zinc-200'
              }`}
            >
              <Gamepad2 className="w-3.5 h-3.5" />
              <span>{playerFrameActive ? 'Exit Player Focus' : 'Control Player'}</span>
            </button>
          )}

          <button
            type="button"
            role="switch"
            aria-checked={shieldSettings.enabled}
            aria-label={`ROCKY Shield ad blocker (${shieldActive ? 'On' : 'Off'}${
              shieldActive && shieldStatus.hasCustomException
                ? `, protection limited for ${selectedProviderLabel}`
                : ''
            }). Activate to switch.`}
            onClick={() => updateShieldSettings({ enabled: !shieldSettings.enabled })}
            className={`min-h-[40px] px-3.5 py-2 rounded-lg border text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] ${
              shieldActive
                ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/35 text-emerald-200'
                : 'bg-red-500/12 hover:bg-red-500/20 border-red-500/35 text-red-200'
            }`}
          >
            {shieldActive ? (
              <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
            ) : (
              <ShieldAlert className="w-3.5 h-3.5 shrink-0 text-red-400" />
            )}
            <span>{shieldActive ? 'Shield: On' : 'Shield: Off'}</span>
          </button>

          <button
            type="button"
            onClick={() => setPlayerReloadKey((k) => k + 1)}
            className="min-h-[40px] px-3.5 py-2 rounded-lg bg-white/8 hover:bg-white/15 border border-white/10 text-zinc-200 text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Reload Player</span>
          </button>

          <button
            type="button"
            onClick={handleToggleFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            className="min-h-[40px] px-3.5 py-2 rounded-lg bg-white/8 hover:bg-white/15 border border-white/10 text-zinc-200 text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isFullscreen ? <Minimize className="w-3.5 h-3.5" /> : <Maximize className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{isFullscreen ? 'Exit Full' : 'Fullscreen'}</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenDetails(tmdbId, mode)}
            className="min-h-[40px] px-3.5 py-2 rounded-lg bg-white/8 hover:bg-white/15 border border-white/10 text-zinc-200 text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Info className="w-3.5 h-3.5" />
            <span>Details</span>
          </button>
        </div>
      </div>

      {/* Multi-Provider Selector */}
      <ProviderSelector
        enabledProviders={enabledProviders}
        disabledProviders={disabledProviders}
        selectedProviderId={selectedProvider.id}
        switching={Boolean(playerUrl && !iframeLoaded && !playbackError)}
        onSelectProvider={handleSelectProvider}
      />

      {sourceVariants}

      {shieldStatus.globalActive && shieldStatus.hasCustomException && (
        <div
          role="status"
          className="mb-3 rounded-lg bg-amber-500/10 border border-amber-500/30 px-3.5 py-2 text-xs text-amber-200 flex items-center gap-2"
        >
          <ShieldAlert className="w-4 h-4 shrink-0 text-amber-400" />
          <span>
            {shieldStatus.level === 'paused-for-provider'
              ? `Protection limited for this server: Popup Guard and Ad Filter are excepted for ${selectedProviderLabel} in Settings.`
              : `Protection limited for this server: ${
                  !shieldStatus.popupGuardActive ? 'Popup Guard' : 'Ad Filter'
                } is excepted for ${selectedProviderLabel} in Settings.`}
          </span>
        </div>
      )}

      {!resumeCapabilities.tracksProgress && (
        <p className="mb-2 text-xs text-zinc-400">
          {names.text(`Playback position auto-sync is unavailable for ${selectedProviderLabel} in standard web browsers. Switch to VidLink, BingeAPI, VidRift, or Viduki (or use the ROCKY Fire TV app) for automatic Continue Watching progress.`)}
        </p>
      )}

      {playbackGate === 'active' &&
        mode === 'movie' &&
        activeResumeTarget > 2 &&
        !resumeCapabilities.supportsAutoSeek && (
          <div
            role="status"
            className="mb-3 rounded-lg bg-amber-500/10 border border-amber-500/30 px-3.5 py-2 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2.5"
          >
            <span>
              Saved resume point: <strong className="text-white tabular-nums">{formatPlaybackTime(activeResumeTarget)}</strong> — {selectedProviderLabel} cannot seek externally in standard web browsers.
            </span>
            {selectedProvider.id !== 'vidrift' && (
              <button
                type="button"
                onClick={() => handleSelectProvider('vidrift')}
                className="min-h-[32px] px-3 py-1 rounded-md bg-[#E50914] hover:bg-[#F40A17] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                Auto-Resume with {names.server({ id: 'vidrift', name: 'VidRift' })}
              </button>
            )}
          </div>
        )}

      <p className="mb-3 text-xs text-zinc-400">
        Remote in the video: OK = Play/Pause, Left/Right = skip 10s (hold to skip faster), Up/Down = show
        the player's controls. Press Back to reach the buttons below the video (subtitles, audio, fullscreen,
        sources); select the video again to return to it.
        {isTvDevice &&
          ' Fullscreen (below the video) fills the TV: there, Back returns to this small screen and Menu opens the player menu.'}
      </p>

      {playerFrameActive && playerUrl && !playbackError && (
        <div className="mb-3 rounded-xl bg-[#E50914]/15 border border-[#E50914]/45 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs sm:text-sm text-zinc-100">
            Remote focus is inside the {selectedProviderLabel} player frame. Press Back on your Fire TV remote to return to ROCKY controls.
          </p>
          <button
            type="button"
            onClick={exitPlayerFrameControl}
            className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-[#E50914] hover:bg-[#F40A17] text-white text-xs font-semibold cursor-pointer shrink-0"
          >
            Return to Controls
          </button>
        </div>
      )}

      {/* Responsive 16:9 Multi-Provider Player */}
      {playerBox}
      {tvWatchOverlay}

      {/* Remote control bar sits BELOW the video, never over it (Fire TV black-picture issue) */}
      {tvOverlayActive && tvBarControls && (
        <TvPlayerOverlay
          controls={tvBarControls}
          audios={vidriftBarActive ? vidriftAudios : []}
          activeAudioValue={vidriftBarActive ? vidriftActiveAudio : null}
          progressOrigin="https://embed.vidrift.net"
          notice={vidriftBarActive ? vidriftNotice : null}
          inputMode={remoteControlMode}
          primaryButtonRef={overlayPrimaryRef}
          onPlayPause={vidriftBarActive ? handleVidriftPlayPause : handleBridgePlayPause}
          onSeek={vidriftBarActive ? handleVidriftSeek : handleBridgeSeek}
          onToggleMute={vidriftBarActive ? handleVidriftToggleMute : handleBridgeToggleMute}
          onToggleFullscreen={handleToggleFullscreen}
          onSelectSubtitle={handleSelectVidriftSubtitle}
          onSelectQuality={handleSelectVidriftQuality}
          onSelectAudio={handleSelectVidriftAudio}
          onOpenPlayerFrame={enterPlayerFrameControl}
          onDismissNotice={() => setVidriftNotice(null)}
        />
      )}

      </>
      )}

      {/* TV Episode Prev / Next Controls */}
      {mode === 'tv' && (
        <div
          data-tv-row="episode-nav"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#111116] border border-white/8 p-3 sm:p-4"
        >
          <button
            type="button"
            disabled={!episodeNavState.hasPrev}
            onClick={handlePrevEpisode}
            className="min-h-[44px] px-4 py-2 rounded-lg bg-white/8 hover:bg-white/15 disabled:opacity-35 disabled:pointer-events-none text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>{episodeNavState.prevLabel}</span>
          </button>

          <div className="text-xs sm:text-sm text-zinc-300 font-medium tabular-nums text-center">
            Season {season} · Episode {episode}
            {currentEpisodeInfo?.name ? ` — ${currentEpisodeInfo.name}` : ''}
          </div>

          <button
            type="button"
            disabled={!episodeNavState.hasNext}
            onClick={handleNextEpisode}
            className="min-h-[44px] px-4 py-2 rounded-lg bg-[#E50914] hover:bg-[#F40A17] disabled:bg-white/8 disabled:opacity-35 disabled:pointer-events-none text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>{episodeNavState.nextLabel}</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Title & Episode Information Underneath */}
      <div className="mt-6">
        {metaLoading ? (
          <div className="rounded-xl bg-[#111116] border border-white/8 p-6 animate-pulse">
            <div className="h-7 w-64 bg-white/10 rounded mb-3" />
            <div className="h-4 w-full max-w-2xl bg-white/8 rounded mb-2" />
            <div className="h-4 w-2/3 max-w-xl bg-white/8 rounded" />
          </div>
        ) : metaError ? (
          metaErrorCode === 'TMDB_KEY_MISSING' || metaErrorCode === 'TMDB_KEY_INVALID' ? (
            <TmdbSetupNotice />
          ) : (
            <ErrorNotice title="Metadata unavailable" message={metaError} />
          )
        ) : (
          <div className="rounded-2xl bg-[#111116] border border-white/8 p-5 sm:p-7 flex flex-col lg:flex-row lg:items-start justify-between gap-6">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm text-zinc-400 tabular-nums">
                <span className="text-[#E50914] font-semibold">
                  {mode === 'movie' ? 'Movie' : `Season ${season} · Episode ${episode}`}
                </span>
                {releaseYear && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{releaseYear}</span>
                  </>
                )}
                {mode === 'movie' && movieData?.runtime && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{movieData.runtime}m</span>
                  </>
                )}
                {mode === 'tv' && currentEpisodeInfo?.runtime && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{currentEpisodeInfo.runtime}m</span>
                  </>
                )}
                {voteAverage > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{voteAverage.toFixed(1)} / 10</span>
                  </>
                )}
                {originalLanguageName && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>Original: {originalLanguageName}</span>
                  </>
                )}
              </div>

              <h1 className="mt-2 font-display text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
                {mode === 'tv' && currentEpisodeInfo
                  ? `${title} — ${currentEpisodeInfo.name}`
                  : title}
              </h1>

              {mode === 'movie' && movieData?.genres && movieData.genres.length > 0 && (
                <p className="mt-2 text-xs sm:text-sm text-zinc-400">
                  {movieData.genres.map((g) => g.name).join(' · ')}
                </p>
              )}

              {mode === 'tv' && tvData?.genres && tvData.genres.length > 0 && (
                <p className="mt-2 text-xs sm:text-sm text-zinc-400">
                  {tvData.genres.map((g) => g.name).join(' · ')}
                </p>
              )}

              <p className="mt-3 text-sm sm:text-base text-zinc-300 leading-relaxed max-w-3xl">
                {mode === 'tv'
                  ? currentEpisodeInfo?.overview || tvData?.overview || 'No episode description available.'
                  : movieData?.overview || 'No movie overview available.'}
              </p>
            </div>

            {title && (
              <div data-tv-row="player-watchlist-actions" className="flex flex-wrap items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    onToggleWatchlist({
                      tmdbId,
                      type: mode,
                      title,
                      posterPath,
                      backdropPath,
                      releaseYear,
                      voteAverage,
                    })
                  }
                  className="min-h-[44px] px-5 py-2.5 rounded-lg bg-white/8 hover:bg-white/15 border border-white/12 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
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
              </div>
            )}
          </div>
        )}
      </div>

      {/* Season & Episode Switcher for TV */}
      {mode === 'tv' && tvData && tvData.seasons.length > 0 && (
        <section className="mt-10">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
            <h2 className="font-display text-xl sm:text-2xl font-bold text-white">
              Seasons &amp; Episodes
            </h2>
            <SeasonSelector
              seasons={tvData.seasons}
              selectedSeason={browseSeason}
              onSelectSeason={(s) => setBrowseSeason(s)}
            />
          </div>

          {browseSeasonLoading ? (
            <div className="space-y-4">
              {Array.from({ length: 3 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-36 rounded-xl bg-[#111116] border border-white/8 animate-pulse"
                />
              ))}
            </div>
          ) : browseSeasonData ? (
            <div className="space-y-4">
              {browseSeasonData.episodes.map((ep) => {
                const epProg = getEpisodeProgress(tmdbId, browseSeason, ep.episodeNumber);
                return (
                  <EpisodeCard
                    key={ep.id || `${browseSeason}-${ep.episodeNumber}`}
                    episode={ep}
                    progressPercentage={epProg?.progressPercentage}
                    isCurrent={browseSeason === season && ep.episodeNumber === episode}
                    onPlay={(selectedEp) =>
                      onSwitchEpisode(tmdbId, browseSeason, selectedEp.episodeNumber)
                    }
                  />
                );
              })}
            </div>
          ) : null}
        </section>
      )}
    </div>
  );
}
