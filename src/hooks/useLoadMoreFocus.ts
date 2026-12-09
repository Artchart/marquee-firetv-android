import { type RefObject, useLayoutEffect, useRef } from 'react';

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
      if (hasMore && loadMoreRef.current) {
        if (document.activeElement !== loadMoreRef.current) {
          loadMoreRef.current.focus({ preventScroll: true });
        }
      } else if (!hasMore && gridRef.current) {
        const cards = Array.from(
          gridRef.current.querySelectorAll<HTMLElement>('[data-tv-card="true"] > button')
        );
        const target = cards[preLoadCountRef.current] ?? cards[cards.length - 1];
        target?.focus({ preventScroll: true });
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
