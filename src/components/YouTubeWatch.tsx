import { AlertTriangle, ArrowLeft, Captions, Loader2, Pause, Play, RotateCcw, RotateCw, SkipForward } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getKnownYouTubeVideo,
  getYouTubeNext,
  getYouTubeQueueItem,
  type YouTubeVideo,
} from '../services/youtube';
import { useRemoteControlMode } from '../utils/remoteControlMode';
import {
  addYouTubeInterest,
  interestFromTitle,
  recordYouTubeShowProgress,
  recordYouTubeWatched,
} from '../utils/youtubeHistory';

// Full-screen YouTube player driven by the remote. The video is YouTube's own embedded player
// (controls hidden, never focused); Marquee's big controls sit on top and drive it:
//
//   controls hidden   OK / Play-Pause: play or pause   Left / Right: back / forward 10s (hold to
//                     keep skipping)   Up / Down: show the controls   Back: leave
//   controls shown    Left / Right: move between the buttons   OK: press   Up / Down or Back:
//                     hide them. They also hide by themselves after a few seconds of playing.
//   an episode ends   the next one (Full Episodes list) starts after a short countdown; OK starts
//                     it at once, Back returns to the list.

interface YouTubeWatchProps {
  videoId: string;
  onBack: () => void;
  /** Plays the next episode (in place of this one) */
  onPlayNext?: (video: YouTubeVideo) => void;
}

// --- Minimal typing of YouTube's IFrame API ---
interface YTPlayer {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  getVideoData?(): { title?: string; author?: string };
  loadModule?(name: string): void;
  unloadModule?(name: string): void;
  setOption?(module: string, option: string, value: unknown): void;
  getIframe(): HTMLIFrameElement;
  destroy(): void;
}
interface YTNamespace {
  Player: new (el: HTMLElement, options: Record<string, unknown>) => YTPlayer;
}
declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let apiPromise: Promise<YTNamespace> | null = null;
function loadYouTubeApi(): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (apiPromise) return apiPromise;
  apiPromise = new Promise<YTNamespace>((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      if (window.YT) resolve(window.YT);
    };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    script.onerror = () => {
      apiPromise = null;
      reject(new Error('YouTube player could not load.'));
    };
    document.head.appendChild(script);
  });
  return apiPromise;
}

const STATE_ENDED = 0;
const STATE_PLAYING = 1;
const STATE_BUFFERING = 3;
const SKIP_SECONDS = 10;
const HIDE_AFTER_MS = 4500;
const FLASH_MS = 2200;
const UP_NEXT_SECONDS = 8;

type ButtonId = 'back10' | 'play' | 'fwd10' | 'captions';
const BUTTONS: ButtonId[] = ['back10', 'play', 'fwd10', 'captions'];

function formatTime(total: number): string {
  if (!Number.isFinite(total) || total < 0) return '0:00';
  const s = Math.floor(total % 60);
  const m = Math.floor((total / 60) % 60);
  const h = Math.floor(total / 3600);
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

function errorMessage(code: number | null): string {
  if (code === 101 || code === 150 || code === 153) {
    return "This video can't play here: its owner only allows it on YouTube, or it was removed.";
  }
  if (code === 100) return 'This video was removed or made private.';
  if (code === 2) return 'This video link is not valid.';
  return "This video can't play right now.";
}

function isSelect(e: KeyboardEvent) {
  return e.key === 'Enter' || e.key === 'NumpadEnter' || e.key === 'Select' || e.keyCode === 23 || e.keyCode === 66;
}

export function YouTubeWatch({ videoId, onBack, onPlayNext }: YouTubeWatchProps) {
  const { mode: controlMode } = useRemoteControlMode();
  const hostRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YTPlayer | null>(null);
  const [ready, setReady] = useState(false);
  const [playerState, setPlayerState] = useState(-1);
  const [error, setError] = useState<number | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [time, setTime] = useState({ current: 0, duration: 0 });
  const [captionsOn, setCaptionsOn] = useState(false);
  // 'hidden' | 'flash' (shown briefly, nothing highlighted) | 'focus' (a button highlighted)
  const [bar, setBar] = useState<'hidden' | 'flash' | 'focus'>('flash');
  const [focusIndex, setFocusIndex] = useState(1);
  const [pendingSeek, setPendingSeek] = useState<number | null>(null);
  const known = getKnownYouTubeVideo(videoId);
  const queueItem = getYouTubeQueueItem(videoId);
  const next = onPlayNext ? getYouTubeNext(videoId) : null;
  const [upNextIn, setUpNextIn] = useState<number | null>(null);
  const playNextRef = useRef<() => boolean>(() => false);
  playNextRef.current = () => {
    if (!next || !onPlayNext) return false;
    onPlayNext(next.video);
    return true;
  };
  const [meta, setMeta] = useState<{ title: string; channel: string }>({
    title: known?.title ?? '',
    channel: known?.channel ?? '',
  });

  const hideTimerRef = useRef<number | null>(null);
  const seekTimerRef = useRef<number | null>(null);
  const pendingSeekRef = useRef<number | null>(null);
  const recordedRef = useRef(false);
  const stateRef = useRef({ bar, focusIndex, playerState, ready, error });
  stateRef.current = { bar, focusIndex, playerState, ready, error };

  const playing = playerState === STATE_PLAYING;
  const ended = playerState === STATE_ENDED;

  // ---- the player ----
  useEffect(() => {
    let cancelled = false;
    setReady(false);
    setError(null);
    setLoadFailed(false);
    recordedRef.current = false;
    loadYouTubeApi()
      .then((YT) => {
        if (cancelled || !hostRef.current) return;
        const mount = document.createElement('div');
        hostRef.current.innerHTML = '';
        hostRef.current.appendChild(mount);
        playerRef.current = new YT.Player(mount, {
          videoId,
          width: '100%',
          height: '100%',
          playerVars: {
            autoplay: 1,
            controls: 0,
            disablekb: 1,
            fs: 0,
            rel: 0,
            playsinline: 1,
            iv_load_policy: 3,
            modestbranding: 1,
            origin: window.location.origin,
          },
          events: {
            onReady: (e: { target: YTPlayer }) => {
              if (cancelled) return;
              const iframe = e.target.getIframe();
              // The remote stays on Marquee's controls; the player is never focused
              iframe.setAttribute('tabindex', '-1');
              iframe.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture');
              setReady(true);
              e.target.playVideo();
              const data = e.target.getVideoData?.();
              if (data?.title) {
                setMeta((prev) => ({ title: prev.title || data.title || '', channel: prev.channel || data.author || '' }));
              }
            },
            onStateChange: (e: { data: number }) => {
              if (cancelled) return;
              setPlayerState(e.data);
              if (e.data === STATE_PLAYING) setError(null);
            },
            onError: (e: { data: number }) => {
              if (!cancelled) setError(e.data);
            },
          },
        });
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });
    return () => {
      cancelled = true;
      try {
        playerRef.current?.destroy();
      } catch {
        // already gone
      }
      playerRef.current = null;
    };
  }, [videoId]);

  // Time and progress, a few times a second
  useEffect(() => {
    if (!ready) return;
    const id = window.setInterval(() => {
      const p = playerRef.current;
      if (!p) return;
      try {
        setTime({ current: p.getCurrentTime() || 0, duration: p.getDuration() || 0 });
      } catch {
        // player being replaced
      }
    }, 400);
    return () => window.clearInterval(id);
  }, [ready]);

  // Once it really plays: remember it (Recently watched, and the YouTube row's picks)
  useEffect(() => {
    if (!playing || recordedRef.current) return;
    recordedRef.current = true;
    const data = playerRef.current?.getVideoData?.();
    const title = meta.title || data?.title || '';
    const channel = meta.channel || data?.author || '';
    if (!meta.title && title) setMeta({ title, channel });
    const base: YouTubeVideo = known ?? {
      id: videoId,
      title,
      channel,
      duration: formatTime(time.duration),
      seconds: Math.round(time.duration),
      views: '',
      published: '',
      live: false,
    };
    if (queueItem) {
      recordYouTubeShowProgress({
        showKey: queueItem.showKey,
        showName: queueItem.showName,
        videoId,
        label: queueItem.label,
      });
    }
    if (base.title) {
      recordYouTubeWatched({ ...base, title: base.title || title, channel: base.channel || channel });
      const interest = interestFromTitle(base.title);
      if (interest) addYouTubeInterest(interest, 'video');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  // ---- an episode ended: the next one after a countdown ----
  const hasNext = Boolean(next);
  useEffect(() => {
    if (!ended || !hasNext) {
      setUpNextIn(null);
      return;
    }
    let left = UP_NEXT_SECONDS;
    setUpNextIn(left);
    const id = window.setInterval(() => {
      left -= 1;
      if (left <= 0) {
        window.clearInterval(id);
        playNextRef.current();
      } else {
        setUpNextIn(left);
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [ended, hasNext]);

  // ---- controls bar ----
  const clearHideTimer = () => {
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = null;
  };

  const showBar = useCallback((mode: 'flash' | 'focus') => {
    setBar(mode);
    clearHideTimer();
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null;
      // Paused or finished: the controls stay up so it's clear what's going on
      const s = stateRef.current;
      if (s.playerState === STATE_PLAYING || s.playerState === STATE_BUFFERING) setBar('hidden');
    }, mode === 'flash' ? FLASH_MS : HIDE_AFTER_MS);
  }, []);

  // While playing, an idle bar goes away; while paused / ended, it stays
  useEffect(() => {
    if (playing && bar !== 'hidden' && !hideTimerRef.current) showBar(bar === 'focus' ? 'focus' : 'flash');
    if (!playing && ready && bar === 'hidden' && playerState !== -1 && playerState !== STATE_BUFFERING) {
      setBar('flash');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, playerState]);

  useEffect(() => () => {
    clearHideTimer();
    if (seekTimerRef.current) window.clearTimeout(seekTimerRef.current);
  }, []);

  const togglePlay = useCallback(() => {
    const p = playerRef.current;
    if (!p) return;
    const s = p.getPlayerState();
    if (s === STATE_ENDED) {
      p.seekTo(0, true);
      p.playVideo();
    } else if (s === STATE_PLAYING || s === STATE_BUFFERING) {
      p.pauseVideo();
    } else {
      p.playVideo();
    }
  }, []);

  // Skips add up while a button is held, then jump once
  const skip = useCallback((seconds: number) => {
    const p = playerRef.current;
    if (!p) return;
    const duration = p.getDuration() || 0;
    const from = pendingSeekRef.current ?? p.getCurrentTime() ?? 0;
    let target = Math.max(0, from + seconds);
    if (duration > 0) target = Math.min(target, Math.max(0, duration - 1));
    pendingSeekRef.current = target;
    setPendingSeek(target);
    if (seekTimerRef.current) window.clearTimeout(seekTimerRef.current);
    seekTimerRef.current = window.setTimeout(() => {
      const to = pendingSeekRef.current;
      pendingSeekRef.current = null;
      setPendingSeek(null);
      if (to !== null && playerRef.current) {
        playerRef.current.seekTo(to, true);
        setTime((t) => ({ ...t, current: to }));
      }
    }, 350);
  }, []);

  const toggleCaptions = useCallback(() => {
    const p = playerRef.current;
    if (!p) return;
    setCaptionsOn((on) => {
      try {
        if (on) {
          p.unloadModule?.('captions');
        } else {
          p.loadModule?.('captions');
          p.setOption?.('captions', 'track', { languageCode: 'en' });
        }
      } catch {
        // not every video has captions
      }
      return !on;
    });
  }, []);

  const press = useCallback(
    (id: ButtonId) => {
      if (id === 'play') togglePlay();
      else if (id === 'back10') skip(-SKIP_SECONDS);
      else if (id === 'fwd10') skip(SKIP_SECONDS);
      else if (id === 'captions') toggleCaptions();
    },
    [togglePlay, skip, toggleCaptions]
  );

  // ---- the remote (Button Mode). Runs before the app's own remote handling. ----
  useEffect(() => {
    if (controlMode !== 'button') return;
    const onKey = (e: KeyboardEvent) => {
      const key = e.key;
      const isArrow = key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown';
      if (!isArrow && !isSelect(e)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const s = stateRef.current;
      if (s.error !== null || !s.ready) return;

      if (s.bar !== 'focus') {
        if (isSelect(e)) {
          if (e.repeat) return;
          // Finished, with an episode after it: OK plays that one now
          if (s.playerState === STATE_ENDED && playNextRef.current()) return;
          togglePlay();
          showBar('flash');
        } else if (key === 'ArrowLeft' || key === 'ArrowRight') {
          skip(key === 'ArrowLeft' ? -SKIP_SECONDS : SKIP_SECONDS);
          showBar('flash');
        } else {
          setFocusIndex(1);
          showBar('focus');
        }
        return;
      }

      // A button is highlighted
      if (key === 'ArrowLeft' || key === 'ArrowRight') {
        setFocusIndex((i) => Math.max(0, Math.min(BUTTONS.length - 1, i + (key === 'ArrowLeft' ? -1 : 1))));
        showBar('focus');
      } else if (key === 'ArrowUp' || key === 'ArrowDown') {
        clearHideTimer();
        setBar('hidden');
      } else if (isSelect(e)) {
        if (e.repeat && BUTTONS[s.focusIndex] === 'play') return;
        press(BUTTONS[s.focusIndex]);
        showBar('focus');
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [controlMode, togglePlay, skip, press, showBar]);

  // Back: first hides highlighted controls, then leaves (handled by the app)
  useEffect(() => {
    const onBeforeBack = (e: Event) => {
      if (stateRef.current.bar === 'focus' && stateRef.current.error === null) {
        e.preventDefault();
        clearHideTimer();
        setBar('hidden');
      }
    };
    window.addEventListener('marquee:before-back', onBeforeBack);
    return () => window.removeEventListener('marquee:before-back', onBeforeBack);
  }, []);

  // Remote's media keys (Play/Pause, Rewind, Fast-forward)
  useEffect(() => {
    const onMedia = (e: Event) => {
      const action = (e as CustomEvent<string>).detail;
      e.preventDefault();
      if (action === 'toggle') togglePlay();
      else if (action === 'forward') skip(SKIP_SECONDS);
      else if (action === 'rewind') skip(-SKIP_SECONDS);
      showBar('flash');
    };
    window.addEventListener('marquee:media-action', onMedia);
    return () => window.removeEventListener('marquee:media-action', onMedia);
  }, [togglePlay, skip, showBar]);

  // Nothing behind the player may keep the remote's highlight
  const sinkRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (controlMode === 'button') sinkRef.current?.focus({ preventScroll: true });
  }, [controlMode]);

  const shownTime = pendingSeek ?? time.current;
  const progress = time.duration > 0 ? Math.min(100, (shownTime / time.duration) * 100) : 0;
  const barVisible = bar !== 'hidden' || !ready || ended;
  const failed = loadFailed || error !== null;

  const buttonClass = (id: ButtonId) => {
    const highlighted = bar === 'focus' && BUTTONS[focusIndex] === id;
    return `tv-yt-btn inline-flex items-center justify-center gap-2 rounded-full transition-colors cursor-pointer ${
      id === 'play' ? 'w-16 h-16' : 'w-12 h-12'
    } ${
      highlighted
        ? 'bg-white text-black ring-4 ring-[#E50914] scale-110'
        : id === 'play'
          ? 'bg-white/90 text-black hover:bg-white'
          : 'bg-white/12 text-white hover:bg-white/25'
    }`;
  };

  return (
    <div
      ref={sinkRef}
      tabIndex={-1}
      data-tv-watch="true"
      data-tv-youtube-watch="true"
      className="tv-yt-watch fixed inset-0 z-[200] bg-black outline-none select-none"
      onClick={() => {
        // Mouse / touch: a click shows the controls, a second one plays / pauses
        if (bar === 'hidden') showBar('flash');
        else togglePlay();
      }}
    >
      <div ref={hostRef} className="tv-yt-frame absolute inset-0 [&_iframe]:w-full [&_iframe]:h-full [&_iframe]:pointer-events-none" />

      {!ready && !failed && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <Loader2 className="w-12 h-12 text-white/80 animate-spin" />
        </div>
      )}
      {ready && playerState === STATE_BUFFERING && !failed && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <Loader2 className="w-12 h-12 text-white/70 animate-spin" />
        </div>
      )}

      {failed && (
        <div className="absolute inset-0 flex items-center justify-center bg-black p-6 text-center">
          <div className="max-w-md">
            <AlertTriangle className="w-10 h-10 text-amber-400 mx-auto" />
            {meta.title && <p className="mt-4 text-lg font-semibold text-white line-clamp-2">{meta.title}</p>}
            <p className="mt-2 text-zinc-300">
              {loadFailed ? "The YouTube player couldn't load. Check the internet connection." : errorMessage(error)}
            </p>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onBack();
              }}
              className="mt-6 inline-flex items-center gap-2 min-h-[44px] px-5 rounded-lg bg-white text-black font-semibold cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              Back
            </button>
            <p className="mt-3 text-xs text-zinc-500">Press Back on the remote to return.</p>
          </div>
        </div>
      )}

      {!failed && (
        <>
          {/* Paused / finished: dim the picture (also covers YouTube's own pause boxes) */}
          <div
            aria-hidden="true"
            className={`absolute inset-0 bg-black/55 transition-opacity duration-300 pointer-events-none ${
              ready && !playing && playerState !== STATE_BUFFERING && playerState !== -1 ? 'opacity-100' : 'opacity-0'
            }`}
          />

          {/* Title */}
          <div
            className={`absolute top-0 left-0 right-0 px-8 pt-6 pb-24 bg-gradient-to-b from-black from-45% via-black/85 to-transparent transition-opacity duration-300 pointer-events-none ${
              barVisible ? 'opacity-100' : 'opacity-0'
            }`}
          >
            <p className="text-xs font-semibold tracking-wide text-[#FF4D5E] uppercase">
              {queueItem ? `${queueItem.showName} · ${queueItem.label}` : 'YouTube'}
            </p>
            <h1 className="tv-yt-title mt-1 text-lg sm:text-2xl font-bold text-white line-clamp-2 max-w-4xl">{meta.title}</h1>
            {meta.channel && <p className="mt-0.5 text-sm text-zinc-300">{meta.channel}</p>}
          </div>

          {/* Up next */}
          {ended && next && upNextIn !== null && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="tv-yt-upnext absolute right-8 bottom-44 max-w-sm rounded-xl bg-black/85 border border-white/15 p-4 shadow-2xl"
            >
              <p className="text-xs font-semibold tracking-wide text-zinc-400 uppercase">Up next</p>
              <p className="mt-1 text-lg font-bold text-white">{next.label}</p>
              <p className="mt-1 text-sm text-zinc-300">Starts in {upNextIn}s · OK to play now · Back to the list</p>
              <button
                type="button"
                tabIndex={-1}
                onClick={() => playNextRef.current()}
                className="mt-3 inline-flex items-center gap-2 min-h-[40px] px-4 rounded-lg bg-white text-black text-sm font-semibold cursor-pointer"
              >
                <SkipForward className="w-4 h-4" />
                Play now
              </button>
            </div>
          )}

          {/* Controls */}
          <div
            onClick={(e) => e.stopPropagation()}
            className={`tv-yt-controls absolute bottom-0 left-0 right-0 px-8 pb-6 pt-24 bg-gradient-to-t from-black/95 via-black/75 to-transparent transition-opacity duration-300 ${
              barVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
            }`}
          >
            <div className="flex items-center gap-3 text-sm text-white tabular-nums">
              <span className="w-16 text-right">{formatTime(shownTime)}</span>
              <div className="relative flex-1 h-1.5 rounded-full bg-white/25">
                <div className="absolute inset-y-0 left-0 rounded-full bg-[#E50914]" style={{ width: `${progress}%` }} />
                <div
                  className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-white shadow"
                  style={{ left: `${progress}%` }}
                />
              </div>
              <span className="w-16">{time.duration > 0 ? formatTime(time.duration) : '--:--'}</span>
            </div>

            <div className="mt-4 flex items-center justify-center gap-5">
              <button type="button" tabIndex={-1} aria-label="Back 10 seconds" onClick={() => press('back10')} className={buttonClass('back10')}>
                <RotateCcw className="w-5 h-5" />
              </button>
              <button type="button" tabIndex={-1} aria-label={playing ? 'Pause' : ended ? 'Replay' : 'Play'} onClick={() => press('play')} className={buttonClass('play')}>
                {playing || playerState === STATE_BUFFERING ? (
                  <Pause className="w-7 h-7 fill-current" />
                ) : (
                  <Play className="w-7 h-7 fill-current ml-1" />
                )}
              </button>
              <button type="button" tabIndex={-1} aria-label="Forward 10 seconds" onClick={() => press('fwd10')} className={buttonClass('fwd10')}>
                <RotateCw className="w-5 h-5" />
              </button>
              <button
                type="button"
                tabIndex={-1}
                aria-label={captionsOn ? 'Captions off' : 'Captions on'}
                aria-pressed={captionsOn}
                onClick={() => press('captions')}
                className={`${buttonClass('captions')} ${captionsOn && !(bar === 'focus' && BUTTONS[focusIndex] === 'captions') ? '!bg-[#E50914]' : ''}`}
              >
                <Captions className="w-5 h-5" />
              </button>
            </div>

            <p className="tv-yt-hint mt-3 text-center text-xs text-zinc-400">
              {bar === 'focus'
                ? '◀ ▶ choose · OK press · Back hide'
                : 'OK play / pause · ◀ ▶ skip 10s · ▲ ▼ controls · Back return'}
            </p>
          </div>
        </>
      )}
    </div>
  );
}
