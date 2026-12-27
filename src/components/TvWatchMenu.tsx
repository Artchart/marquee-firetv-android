import { Check, ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export interface TvMenuApi {
  /** Close the menu; resume=true puts the remote back inside the video. */
  close: (resume: boolean) => void;
  /** Show a submenu by its path of item ids from the top level, e.g. ['episodes']. */
  goTo: (path: string[]) => void;
  back: () => void;
}

export interface TvMenuItem {
  id: string;
  label: string;
  /** Short value shown on the right, e.g. the current source. */
  detail?: string;
  checked?: boolean;
  disabled?: boolean;
  loading?: boolean;
  children?: TvMenuItem[];
  onSelect?: (api: TvMenuApi) => void;
}

interface TvWatchMenuProps {
  title: string;
  subtitle?: string;
  items: TvMenuItem[];
  inputMode: 'button' | 'mouse';
  onClose: (resume: boolean) => void;
  /** What Left / Back does on the top level, for the hint at the bottom */
  closeHint?: string;
  /** Opened while OK is held: ignore OK until it is let go */
  waitForOkRelease?: boolean;
}

const IDLE_CLOSE_MS = 12000;

type Dir = 'up' | 'down' | 'left' | 'right';

function keyDir(e: KeyboardEvent): Dir | null {
  switch (e.key) {
    case 'ArrowUp':
    case 'Up':
      return 'up';
    case 'ArrowDown':
    case 'Down':
      return 'down';
    case 'ArrowLeft':
    case 'Left':
      return 'left';
    case 'ArrowRight':
    case 'Right':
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

function isOk(e: KeyboardEvent): boolean {
  return (
    e.key === 'Enter' ||
    e.key === 'NumpadEnter' ||
    e.key === 'Select' ||
    e.key === 'DPAD_CENTER' ||
    e.keyCode === 13 ||
    e.keyCode === 23 ||
    e.keyCode === 66
  );
}

/**
 * Fire TV player side menu. The video keeps playing on the left; the remote drives a single
 * list: Up/Down move (wrapping around), OK or Right opens/selects, Left or Back goes up a level.
 * Back on the top level closes the menu and returns to the video; "Exit Player" leaves.
 */
export function TvWatchMenu({
  title,
  subtitle,
  items,
  inputMode,
  onClose,
  closeHint = 'back to video',
  waitForOkRelease = false,
}: TvWatchMenuProps) {
  const okLockedRef = useRef(waitForOkRelease);
  useEffect(() => {
    if (!okLockedRef.current) return;
    const onKeyUp = (e: KeyboardEvent) => {
      if (isOk(e)) okLockedRef.current = false;
    };
    // A remote that never sends the release: give OK back after a moment anyway
    const t = window.setTimeout(() => (okLockedRef.current = false), 2500);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, []);
  const [path, setPath] = useState<string[]>([]);
  const [index, setIndex] = useState(0);
  const indexByLevelRef = useRef<number[]>([]);
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const listRef = useRef<HTMLDivElement>(null);
  const idleTimerRef = useRef<number | null>(null);

  // Resolve the visible list from the path (drops levels whose item disappeared)
  const { list, parents } = useMemo(() => {
    let current = items;
    const trail: TvMenuItem[] = [];
    for (const id of path) {
      const next = current.find((it) => it.id === id);
      if (!next || !next.children) break;
      trail.push(next);
      current = next.children;
    }
    return { list: current, parents: trail };
  }, [items, path]);

  const depth = parents.length;
  const safeIndex = Math.min(index, Math.max(0, list.length - 1));

  const api = useMemo<TvMenuApi>(
    () => ({
      close: (resume) => onClose(resume),
      goTo: (next) => {
        indexByLevelRef.current = [];
        setPath(next);
        setIndex(0);
      },
      back: () => {
        if (path.length === 0) return;
        setIndex(indexByLevelRef.current[path.length - 1] ?? 0);
        setPath(path.slice(0, -1));
      },
    }),
    [onClose, path]
  );

  const open = useCallback(
    (item: TvMenuItem) => {
      if (item.disabled) return;
      if (item.children) {
        indexByLevelRef.current[path.length] = safeIndex;
        const checkedIdx = item.children.findIndex((c) => c.checked);
        setPath([...path, item.id]);
        setIndex(checkedIdx >= 0 ? checkedIdx : 0);
        return;
      }
      item.onSelect?.(api);
    },
    [api, path, safeIndex]
  );

  // Keep the highlighted row focused and in view
  useEffect(() => {
    const btn = buttonRefs.current[safeIndex];
    btn?.focus({ preventScroll: true });
    btn?.scrollIntoView({ block: 'nearest' });
  }, [safeIndex, list, depth]);

  // Native Back intercept: the Fire TV app routes Back to the page while the menu is open
  // (older app versions only while they believe the player has focus)
  useEffect(() => {
    window.MarqueeNative?.setIframeFocused?.(true);
    return () => window.MarqueeNative?.setIframeFocused?.(false);
  }, [depth]);

  useEffect(() => {
    const onNativeBack = () => {
      window.MarqueeNative?.setIframeFocused?.(true);
      if (depth > 0) api.back();
      else onClose(true);
    };
    const onBeforeBack = (e: Event) => {
      e.preventDefault();
      if (depth > 0) api.back();
      else onClose(true);
    };
    window.addEventListener('marquee:exit-player-focus', onNativeBack);
    window.addEventListener('marquee:before-back', onBeforeBack);
    return () => {
      window.removeEventListener('marquee:exit-player-focus', onNativeBack);
      window.removeEventListener('marquee:before-back', onBeforeBack);
    };
  }, [api, depth, onClose]);

  const restartIdle = useCallback(() => {
    if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current);
    if (inputMode !== 'button') return;
    idleTimerRef.current = window.setTimeout(() => onClose(true), IDLE_CLOSE_MS);
  }, [inputMode, onClose]);

  useEffect(() => {
    restartIdle();
    return () => {
      if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current);
    };
  }, [restartIdle]);

  // Remote keys: capture phase so the page's own D-pad navigation never runs while the menu is open
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const dir = keyDir(e);
      const ok = isOk(e);
      if (!dir && !ok) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      restartIdle();

      const count = list.length;
      if (dir === 'up') {
        if (count) setIndex((i) => (Math.min(i, count - 1) - 1 + count) % count);
      } else if (dir === 'down') {
        if (count) setIndex((i) => (Math.min(i, count - 1) + 1) % count);
      } else if (dir === 'left') {
        if (depth > 0) api.back();
        else onClose(true);
      } else if (dir === 'right') {
        const item = list[safeIndex];
        if (item?.children) open(item);
      } else if (ok && !e.repeat && !okLockedRef.current) {
        const item = list[safeIndex];
        if (item) open(item);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [api, depth, list, onClose, open, restartIdle, safeIndex]);

  const heading = depth > 0 ? parents[depth - 1].label : title;

  return (
    <div
      data-tv-watch-menu="true"
      className="absolute inset-y-0 right-0 z-40 w-[40%] min-w-[340px] max-w-[460px] bg-[#0D0D12] border-l border-white/10 flex flex-col"
      onPointerMove={restartIdle}
      onPointerDown={restartIdle}
    >
      <div className="px-6 pt-6 pb-4 border-b border-white/10">
        {depth > 0 ? (
          <button
            type="button"
            tabIndex={-1}
            onClick={() => api.back()}
            className="mb-2 inline-flex items-center gap-1 text-sm text-zinc-400 hover:text-white cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>Back</span>
          </button>
        ) : (
          subtitle && <p className="text-sm text-zinc-400 truncate">{subtitle}</p>
        )}
        <h2 className="text-xl font-bold text-white truncate">{heading}</h2>
      </div>

      <div ref={listRef} className="flex-1 overflow-y-auto no-scrollbar px-3 py-3">
        {list.length === 0 && (
          <p className="px-3 py-4 text-sm text-zinc-400">Nothing to show here yet.</p>
        )}
        {list.map((item, i) => {
          const focused = i === safeIndex;
          return (
            <button
              key={item.id}
              ref={(el) => {
                buttonRefs.current[i] = el;
              }}
              type="button"
              data-tv-skip="true"
              disabled={item.disabled}
              onClick={() => {
                setIndex(i);
                open(item);
              }}
              onMouseEnter={() => setIndex(i)}
              className={`tv-menu-item w-full min-h-[52px] px-4 py-3 mb-1 rounded-xl flex items-center gap-3 text-left cursor-pointer outline-none ${
                focused
                  ? 'bg-white text-black ring-2 ring-[#E50914]'
                  : 'text-zinc-100 hover:bg-white/10'
              } ${item.disabled ? 'opacity-40' : ''}`}
            >
              <span className="w-5 shrink-0 flex items-center justify-center">
                {item.loading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : item.checked ? (
                  <Check className={`w-5 h-5 ${focused ? 'text-[#E50914]' : 'text-[#E50914]'}`} />
                ) : null}
              </span>
              <span className="flex-1 min-w-0 text-base font-semibold truncate">{item.label}</span>
              {item.detail && (
                <span
                  className={`max-w-[45%] truncate text-sm ${focused ? 'text-zinc-600' : 'text-zinc-400'}`}
                >
                  {item.detail}
                </span>
              )}
              {item.children && (
                <ChevronRight className={`w-5 h-5 shrink-0 ${focused ? 'text-zinc-700' : 'text-zinc-500'}`} />
              )}
            </button>
          );
        })}
      </div>

      <p className="px-6 py-3 border-t border-white/10 text-xs text-zinc-500">
        {inputMode === 'button'
          ? depth > 0
            ? 'OK select · Left or Back: previous'
            : `OK select · Left or Back: ${closeHint}`
          : 'Click an option'}
      </p>
    </div>
  );
}
