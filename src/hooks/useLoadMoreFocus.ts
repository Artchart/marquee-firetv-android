import { type RefObject, useLayoutEffect, useRef } from 'react';
import { scrollFocusedIntoView } from './useTvNavigation';

interface UseLoadMoreFocusOptions {
  gridRef: RefObject<HTMLDivElement | null>;
  loadMoreRef: RefObject<HTMLButtonElement | null>;
  hasMore: boolean;
  loadingMore: boolean;
  itemCount: number;
}

export function useLoadMoreFocus({
  gridRef,
  loadMoreRef,
  hasMore,
  loadingMore,
  itemCount,
}: UseLoadMoreFocusOptions) {
  const wasFocusedDuringLoadRef = useRef(false);
  const preLoadCountRef = useRef(itemCount);
  const prevHasMoreRef = useRef(hasMore);
  const prevLoadingMoreRef = useRef(loadingMore);

  const captureLoadMoreFocus = () => {
    wasFocusedDuringLoadRef.current =
      Boolean(loadMoreRef.current) && document.activeElement === loadMoreRef.current;
    preLoadCountRef.current = itemCount;
  };

  useLayoutEffect(() => {
    const justFinishedLoadingMore = prevLoadingMoreRef.current && !loadingMore;
    const loadMoreJustUnmounted = prevHasMoreRef.current && !hasMore;

    if (wasFocusedDuringLoadRef.current && (justFinishedLoadingMore || loadMoreJustUnmounted)) {
      const cards = gridRef.current
        ? Array.from(gridRef.current.querySelectorAll<HTMLElement>('[data-tv-card="true"] > button'))
        : [];
      // Highlight the first newly loaded title and bring the new rows into view (instead of
      // staying on Load More, which is now at the very bottom of the page)
      const firstNew = cards.length > preLoadCountRef.current ? cards[preLoadCountRef.current] : null;
      const target =
        firstNew ?? (hasMore && loadMoreRef.current ? loadMoreRef.current : cards[cards.length - 1]);
      if (target && document.activeElement !== target) {
        target.focus({ preventScroll: true });
      }
      if (firstNew && document.documentElement.dataset.tvDevice === 'true') {
        scrollFocusedIntoView(firstNew);
      } else if (firstNew) {
        const top = firstNew.getBoundingClientRect().top + window.scrollY;
        // New row about a third of the way down, with a bit of the previous row still showing
        window.scrollTo({ top: Math.max(0, top - window.innerHeight * 0.3), behavior: 'smooth' });
      }
      wasFocusedDuringLoadRef.current = false;
    }

    if (!loadingMore) {
      preLoadCountRef.current = itemCount;
    }
    prevHasMoreRef.current = hasMore;
    prevLoadingMoreRef.current = loadingMore;
  }, [gridRef, loadMoreRef, hasMore, loadingMore, itemCount]);

  return { captureLoadMoreFocus };
}
