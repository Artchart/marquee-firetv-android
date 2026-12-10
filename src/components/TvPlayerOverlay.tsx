import {
  AlertCircle,
  Captions,
  Gauge,
  Gamepad2,
  Languages,
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { PlayerTrackOption, RemotePlayerControlState } from './PlayerSourceVariants';

type Direction = 'up' | 'down' | 'left' | 'right';

const SEEK_COMMIT_DELAY_MS = 400;
const REPEAT_THROTTLE_MS = 160;

function getDirection(e: KeyboardEvent): Direction | null {
  switch (e.key) {
    case 'ArrowUp':
    case 'Up':
    case 'DPAD_UP':
      return 'up';
    case 'ArrowDown':
    case 'Down':
    case 'DPAD_DOWN':
      return 'down';
    case 'ArrowLeft':
    case 'Left':
    case 'DPAD_LEFT':
      return 'left';
    case 'ArrowRight':
    case 'Right':
    case 'DPAD_RIGHT':
      return 'right';
    default:
      break;
  }
  switch (e.keyCode) {
    case 19:
    case 38:
      return 'up';
    case 20:
    case 40:
      return 'down';
    case 21:
    case 37:
      return 'left';
    case 22:
    case 39:
      return 'right';
    default:
      return null;
  }
}

function isOkKey(e: KeyboardEvent): boolean {
  return (
    e.key === 'Enter' ||
    e.key === 'NumpadEnter' ||
    e.key === 'Select' ||
    e.key === 'DPAD_CENTER' ||
    e.keyCode === 23 ||
    e.keyCode === 66 ||
    e.keyCode === 13
  );
}

function formatTime(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return '0:00';
  const s = Math.floor(totalSeconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

function nextOption(
  options: PlayerTrackOption[],
  active: string | number | null
): PlayerTrackOption | null {
  if (options.length === 0) return null;
  const idx = options.findIndex((o) => active !== null && String(o.value) === String(active));
  return options[(idx + 1) % options.length];
}

function activeLabel(
  options: PlayerTrackOption[],
  active: string | number | null,
  fallback: string
): string {
  const match = options.find((o) => active !== null && String(o.value) === String(active));
  return match?.label ?? fallback;
}

interface TvPlayerOverlayProps {
  controls: RemotePlayerControlState;
  audios: PlayerTrackOption[];
  activeAudioValue: string | number | null;
  /** Origin whose progress/state postMessages carry currentTime + duration. */
  progressOrigin: string;
  notice: string | null;
  inputMode: 'button' | 'mouse';
  primaryButtonRef: RefObject<HTMLButtonElement | null>;
  onPlayPause: () => void;
  onSeek: (seconds: number) => void;
  onToggleMute: () => void;
  onToggleFullscreen: () => void;
  onSelectSubtitle: (value: string | number) => void;
  onSelectQuality: (value: string | number) => void;
  onSelectAudio: (value: string | number) => void;
  onOpenPlayerFrame: () => void;
  onDismissNotice: () => void;
}

/**
 * TV remote control bar rendered BELOW the video, never on top of it (Fire TV can show a
 * black picture when page elements are layered over embedded video).
 *
 * Remote (Button Mode):
 *  - Seek bar focused: Left / Right skip 10s (hold for 30s steps), OK play / pause
 *  - Buttons: Left / Right move between buttons, Up goes to the seek bar
 *  - Fullscreen (video only on screen): OK play / pause, Left / Right skip, Back exits
 * Mouse Mode: every control is a plain clickable button.
 */
export function TvPlayerOverlay({
  controls,
  audios,
  activeAudioValue,
  progressOrigin,
  notice,
  inputMode,
  primaryButtonRef,
  onPlayPause,
  onSeek,
  onToggleMute,
  onToggleFullscreen,
  onSelectSubtitle,
  onSelectQuality,
  onSelectAudio,
  onOpenPlayerFrame,
  onDismissNotice,
}: TvPlayerOverlayProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const sliderRef = useRef<HTMLDivElement>(null);

  const pendingSeekRef = useRef(0);
  const seekTimerRef = useRef<number | null>(null);
  const lastRepeatAtRef = useRef(0);
  const [pendingSeek, setPendingSeek] = useState(0);

  // Playback clock lives here (whole seconds) so progress ticks never re-render the page.
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const msg = event.data as Record<string, unknown> | null;
      if (!msg || typeof msg !== 'object') return;
      // VidRift API messages, or the Fire TV in-frame bridge (any provider, any nested frame)
      if (event.origin !== progressOrigin && msg.__mq !== 'state') return;
      if (typeof msg.currentTime === 'number' && Number.isFinite(msg.currentTime)) {
        setCurrentTime(Math.floor(msg.currentTime));
      }
      if (typeof msg.duration === 'number' && Number.isFinite(msg.duration) && msg.duration > 0) {
        setDuration(Math.floor(msg.duration));
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [progressOrigin]);

  useEffect(
    () => () => {
      if (seekTimerRef.current !== null) window.clearTimeout(seekTimerRef.current);
    },
    []
  );

  const seekNow = useCallback(
    (seconds: number) => {
      setCurrentTime((t) => Math.max(0, t + seconds));
      onSeek(seconds);
    },
    [onSeek]
  );

  // Accumulate rapid / held seek presses into one command so the provider isn't flooded
  const queueSeek = useCallback(
    (sign: 1 | -1, isRepeat: boolean) => {
      const now = performance.now();
      if (isRepeat && now - lastRepeatAtRef.current < REPEAT_THROTTLE_MS) return;
      lastRepeatAtRef.current = now;

      pendingSeekRef.current += sign * (isRepeat ? 30 : 10);
      setPendingSeek(pendingSeekRef.current);

      if (seekTimerRef.current !== null) window.clearTimeout(seekTimerRef.current);
      seekTimerRef.current = window.setTimeout(() => {
        const total = pendingSeekRef.current;
        pendingSeekRef.current = 0;
        seekTimerRef.current = null;
        setPendingSeek(0);
        if (total !== 0) seekNow(total);
      }, SEEK_COMMIT_DELAY_MS);
    },
    [seekNow]
  );

  // Capture-phase remote handling so it runs before the global D-pad navigation hook
  useEffect(() => {
    if (inputMode !== 'button') return;

    const onKeyDown = (e: KeyboardEvent) => {
      const root = rootRef.current;
      const active = document.activeElement;
      if (!root || !active || !root.contains(active)) return;

      const dir = getDirection(e);
      const ok = isOkKey(e);
      if (!dir && !ok) return;

      const consume = () => {
        e.preventDefault();
        e.stopImmediatePropagation();
      };

      // Fullscreen shows only the video: keys act on playback directly
      if (document.fullscreenElement) {
        consume();
        if (dir === 'left' || dir === 'right') {
          queueSeek(dir === 'left' ? -1 : 1, e.repeat);
        } else if (ok && !e.repeat) {
          onPlayPause();
        }
        return;
      }

      if (active === sliderRef.current) {
        if (dir === 'left' || dir === 'right') {
          consume();
          queueSeek(dir === 'left' ? -1 : 1, e.repeat);
        } else if (ok) {
          consume();
          if (!e.repeat) onPlayPause();
        } else if (dir === 'down') {
          consume();
          primaryButtonRef.current?.focus({ preventScroll: true });
        }
        // Up leaves the bar via normal page navigation
        return;
      }

      if (dir === 'up') {
        consume();
        sliderRef.current?.focus({ preventScroll: true });
      }
      // Left/Right/Down/OK on buttons: normal page navigation and button press
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [inputMode, queueSeek, onPlayPause, primaryButtonRef]);

  const safeDuration = duration > 0 ? duration : 0;
  const previewTime = safeDuration
    ? Math.max(0, Math.min(safeDuration, currentTime + pendingSeek))
    : currentTime;
  const progressPct = safeDuration ? (previewTime / safeDuration) * 100 : 0;

  const hasSubtitles = controls.subtitles.length > 1;
  const hasQualities = controls.qualities.length > 1;
  const hasAudios = audios.length > 1;

  const btn =
    'h-12 px-4 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer';
  const icon = 'w-5 h-5 shrink-0';

  return (
    <div
      ref={rootRef}
      className="mt-3 rounded-xl bg-[#111116] border border-white/8 px-4 sm:px-5 py-3"
    >
      {notice && (
        <div className="mb-3 rounded-lg bg-amber-500/15 border border-amber-500/35 px-3 py-2 text-sm text-amber-100 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>{notice}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              onDismissNotice();
              window.requestAnimationFrame(() => {
                primaryButtonRef.current?.focus({ preventScroll: true });
              });
            }}
            className="px-2 py-1 rounded text-zinc-200 hover:text-white underline underline-offset-2 shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Seek bar: Left/Right skip while focused */}
      <div data-tv-row="player-controls-seek" className="flex items-center gap-3">
        <span className="text-sm text-zinc-200 tabular-nums w-16 text-right shrink-0">
          {formatTime(previewTime)}
        </span>
        <div
          ref={sliderRef}
          tabIndex={0}
          data-tv-focusable="true"
          role="slider"
          aria-label="Seek. Use Left and Right to skip."
          aria-valuemin={0}
          aria-valuemax={Math.round(safeDuration)}
          aria-valuenow={Math.round(previewTime)}
          aria-valuetext={`${formatTime(previewTime)} of ${formatTime(safeDuration)}`}
          onClick={(e) => {
            if (!safeDuration) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            seekNow(Math.round(ratio * safeDuration - currentTime));
          }}
          className="group flex-1 py-3 px-1 rounded-full cursor-pointer"
        >
          <div className="relative w-full h-2 rounded-full bg-white/20">
            <div
              className="absolute inset-y-0 left-0 rounded-full bg-[#E50914]"
              style={{ width: `${progressPct}%` }}
            />
            <div
              className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-4 h-4 rounded-full bg-white group-focus:w-5 group-focus:h-5"
              style={{ left: `${progressPct}%` }}
            />
          </div>
        </div>
        <span className="text-sm text-zinc-400 tabular-nums w-16 shrink-0">
          {formatTime(safeDuration)}
        </span>
        {pendingSeek !== 0 && (
          <span className="text-sm font-bold text-white bg-[#E50914] rounded-full px-3 py-1 tabular-nums shrink-0">
            {pendingSeek > 0 ? '+' : '−'}
            {formatTime(Math.abs(pendingSeek))}
          </span>
        )}
      </div>

      <div
        data-tv-row="player-controls-buttons"
        className="mt-2 flex items-center gap-2.5 overflow-x-auto no-scrollbar py-3 px-2 -mx-2"
      >
        <button type="button" onClick={() => seekNow(-30)} aria-label="Back 30 seconds" className={btn}>
          <RotateCcw className={icon} />
          <span>30</span>
        </button>
        <button type="button" onClick={() => seekNow(-10)} aria-label="Back 10 seconds" className={btn}>
          <RotateCcw className={icon} />
          <span>10</span>
        </button>
        <button
          ref={primaryButtonRef}
          type="button"
          data-tv-autofocus="true"
          onClick={onPlayPause}
          aria-label={controls.paused ? 'Play' : 'Pause'}
          className="h-14 px-6 rounded-full bg-[#E50914] hover:bg-[#F40A17] text-white text-base font-bold inline-flex items-center gap-2 shrink-0 cursor-pointer"
        >
          {controls.paused ? (
            <>
              <Play className="w-6 h-6 fill-current" />
              <span>Play</span>
            </>
          ) : (
            <>
              <Pause className="w-6 h-6 fill-current" />
              <span>Pause</span>
            </>
          )}
        </button>
        <button type="button" onClick={() => seekNow(10)} aria-label="Forward 10 seconds" className={btn}>
          <span>10</span>
          <RotateCw className={icon} />
        </button>
        <button type="button" onClick={() => seekNow(30)} aria-label="Forward 30 seconds" className={btn}>
          <span>30</span>
          <RotateCw className={icon} />
        </button>

        <span className="w-3 shrink-0" aria-hidden="true" />

        <button
          type="button"
          onClick={onToggleMute}
          aria-pressed={controls.muted}
          aria-label={controls.muted ? 'Unmute' : 'Mute'}
          className={btn}
        >
          {controls.muted ? <VolumeX className={icon} /> : <Volume2 className={icon} />}
        </button>

        {hasSubtitles && (
          <button
            type="button"
            onClick={() => {
              const next = nextOption(controls.subtitles, controls.activeSubtitleValue);
              if (next) onSelectSubtitle(next.value);
            }}
            aria-label="Change subtitles"
            className={btn}
          >
            <Captions className={icon} />
            <span className="max-w-[10rem] truncate">
              {activeLabel(controls.subtitles, controls.activeSubtitleValue, 'Off')}
            </span>
          </button>
        )}

        {hasAudios && (
          <button
            type="button"
            onClick={() => {
              const next = nextOption(audios, activeAudioValue);
              if (next) onSelectAudio(next.value);
            }}
            aria-label="Change audio track"
            className={btn}
          >
            <Languages className={icon} />
            <span className="max-w-[10rem] truncate">
              {activeLabel(audios, activeAudioValue, 'Audio')}
            </span>
          </button>
        )}

        {hasQualities && (
          <button
            type="button"
            onClick={() => {
              const next = nextOption(controls.qualities, controls.activeQualityValue);
              if (next) onSelectQuality(next.value);
            }}
            aria-label="Change quality"
            className={btn}
          >
            <Gauge className={icon} />
            <span>{activeLabel(controls.qualities, controls.activeQualityValue, 'Auto')}</span>
          </button>
        )}

        <button
          type="button"
          onClick={onToggleFullscreen}
          aria-label={controls.isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
          className={btn}
        >
          {controls.isFullscreen ? <Minimize className={icon} /> : <Maximize className={icon} />}
          <span>{controls.isFullscreen ? 'Exit Full' : 'Fullscreen'}</span>
        </button>

        <button
          type="button"
          onClick={onOpenPlayerFrame}
          aria-label="Control the player directly"
          className={btn}
        >
          <Gamepad2 className={icon} />
          <span>Player</span>
        </button>
      </div>
    </div>
  );
}
