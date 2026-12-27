import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { fetchTrailerKey } from '../services/tmdb';
import type { MediaType, WatchProgressItem } from '../types/media';
import { TvWatchMenu, type TvMenuItem } from './TvWatchMenu';

// Holding OK on a poster (or a long press / right-click) opens this menu: play, trailer,
// My List and Continue Watching without opening the title's page first.

export interface CardMenuTarget {
  id: number;
  mediaType: MediaType;
  title: string;
  posterPath: string | null;
  releaseYear?: string;
  voteAverage?: number;
}

/** okStillDown: opened by holding OK, which is still held (its repeats must not pick an item) */
type OpenCardMenu = (target: CardMenuTarget, from: HTMLElement | null, opts?: { okStillDown?: boolean }) => void;

const CardMenuContext = createContext<OpenCardMenu | null>(null);

/** Opens a poster's quick menu; null where there is none (the poster then just opens) */
export function useCardMenu(): OpenCardMenu | null {
  return useContext(CardMenuContext);
}

export interface CardMenuActions {
  inputMode: 'button' | 'mouse';
  getProgress: (id: number, type: MediaType) => WatchProgressItem | undefined;
  isInWatchlist: (id: number, type: MediaType) => boolean;
  onPlay: (id: number, type: MediaType) => void;
  onResume: (item: WatchProgressItem) => void;
  onRestart: (item: WatchProgressItem) => void;
  onToggleWatchlist: (target: CardMenuTarget) => void;
  onRemoveFromHistory: (id: number, type: MediaType) => void;
  onOpenDetails: (id: number, type: MediaType) => void;
  onPlayTrailer: (videoId: string, title: string) => void;
}

type TrailerState = 'idle' | 'loading' | 'none';

export function CardMenuProvider({ actions, children }: { actions: CardMenuActions; children: React.ReactNode }) {
  const [target, setTarget] = useState<CardMenuTarget | null>(null);
  const [trailer, setTrailer] = useState<TrailerState>('idle');
  const [okStillDown, setOkStillDown] = useState(false);
  const fromRef = useRef<HTMLElement | null>(null);
  const openIdRef = useRef(0);

  const open = useCallback<OpenCardMenu>((t, from, opts) => {
    fromRef.current = from;
    setOkStillDown(Boolean(opts?.okStillDown));
    openIdRef.current += 1;
    setTrailer('idle');
    setTarget(t);
  }, []);

  /** Close; back on the poster unless the action went to another page */
  const close = useCallback((restoreFocus: boolean) => {
    openIdRef.current += 1;
    setTarget(null);
    const from = fromRef.current;
    fromRef.current = null;
    if (restoreFocus && from?.isConnected) {
      window.requestAnimationFrame(() => from.focus({ preventScroll: true }));
    }
  }, []);

  // Another page (Back, a link) closes it
  useEffect(() => {
    if (!target) return;
    const onPop = () => close(false);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [target, close]);

  let items: TvMenuItem[] = [];
  if (target) {
    const { id, mediaType: type } = target;
    const progress = actions.getProgress(id, type);
    const started = Boolean(progress && (progress.progressPercentage > 0 || progress.lastWatchedEpisode));
    const episodeLabel =
      type === 'tv' && progress?.lastWatchedEpisode
        ? `S${progress.lastWatchedSeason ?? 1} · E${progress.lastWatchedEpisode}`
        : undefined;
    const inList = actions.isInWatchlist(id, type);

    items = [
      started && progress
        ? {
            id: 'resume',
            label: 'Resume',
            detail: episodeLabel ?? (progress.progressPercentage > 0 ? `${Math.round(progress.progressPercentage)}% watched` : undefined),
            onSelect: () => {
              close(false);
              actions.onResume(progress);
            },
          }
        : {
            id: 'play',
            label: 'Play',
            onSelect: () => {
              close(false);
              actions.onPlay(id, type);
            },
          },
      ...(type === 'movie' && started && progress
        ? [
            {
              id: 'restart',
              label: 'Play from the beginning',
              onSelect: () => {
                close(false);
                actions.onRestart(progress);
              },
            },
          ]
        : []),
      {
        id: 'trailer',
        label: 'Trailer',
        detail: trailer === 'none' ? 'None found' : undefined,
        loading: trailer === 'loading',
        disabled: trailer === 'none',
        onSelect: () => {
          if (trailer === 'loading') return;
          const openId = openIdRef.current;
          setTrailer('loading');
          void fetchTrailerKey(id, type)
            .then((key) => {
              if (openIdRef.current !== openId) return; // closed meanwhile
              if (!key) {
                setTrailer('none');
                return;
              }
              close(false);
              actions.onPlayTrailer(key, target.title);
            })
            .catch(() => {
              if (openIdRef.current === openId) setTrailer('none');
            });
        },
      },
      {
        id: 'list',
        label: inList ? 'Remove from My List' : 'Add to My List',
        onSelect: () => {
          actions.onToggleWatchlist(target);
          close(true);
        },
      },
      ...(progress
        ? [
            {
              id: 'forget',
              label: 'Remove from Continue Watching',
              onSelect: () => {
                actions.onRemoveFromHistory(id, type);
                close(true);
              },
            },
          ]
        : []),
      {
        id: 'info',
        label: 'More info',
        onSelect: () => {
          close(false);
          actions.onOpenDetails(id, type);
        },
      },
    ];
  }

  const subtitle = target
    ? [target.mediaType === 'tv' ? 'TV show' : 'Movie', target.releaseYear].filter(Boolean).join(' · ')
    : '';

  return (
    <CardMenuContext.Provider value={open}>
      {children}
      {target && (
        <div className="fixed inset-0 z-[90]" data-card-quick-menu="true">
          <div className="absolute inset-0 bg-black/55" aria-hidden="true" onClick={() => close(true)} />
          <TvWatchMenu
            title={target.title}
            subtitle={subtitle}
            items={items}
            inputMode={actions.inputMode}
            closeHint="close"
            waitForOkRelease={okStillDown}
            onClose={() => close(true)}
          />
        </div>
      )}
    </CardMenuContext.Provider>
  );
}
