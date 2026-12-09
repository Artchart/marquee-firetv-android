import { useEffect, useRef, useState } from 'react';
import { ApiError, searchMulti } from '../services/tmdb';
import type { MediaSummary } from '../types/media';

interface UseSearchState {
  results: MediaSummary[];
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  loadMoreError: string | null;
  errorCode: string | null;
  page: number;
  totalPages: number;
  totalResults: number;
  hasSearched: boolean;
}

export function useSearch(query: string, debounceMs = 350) {
  const [state, setState] = useState<UseSearchState>({
    results: [],
    loading: false,
    loadingMore: false,
    error: null,
    loadMoreError: null,
    errorCode: null,
    page: 1,
    totalPages: 0,
    totalResults: 0,
    hasSearched: false,
  });

  const loadingMoreRef = useRef(false);
  const activeQueryRef = useRef(query.trim());
  activeQueryRef.current = query.trim();

  useEffect(() => {
    const trimmed = query.trim();
    loadingMoreRef.current = false;
    if (!trimmed) {
      setState({
        results: [],
        loading: false,
        loadingMore: false,
        error: null,
        loadMoreError: null,
        errorCode: null,
        page: 1,
        totalPages: 0,
        totalResults: 0,
        hasSearched: false,
      });
      return;
    }

    const controller = new AbortController();
    setState((prev) => ({
      ...prev,
      loading: true,
      error: null,
      loadMoreError: null,
      errorCode: null,
    }));

    const timer = window.setTimeout(async () => {
      try {
        const data = await searchMulti(trimmed, 1, controller.signal);
        if (controller.signal.aborted) return;
        setState({
          results: data.results,
          loading: false,
          loadingMore: false,
          error: null,
          loadMoreError: null,
          errorCode: null,
          page: data.page,
          totalPages: data.totalPages,
          totalResults: data.totalResults,
          hasSearched: true,
        });
      } catch (err) {
        if (controller.signal.aborted) return;
        const message = err instanceof Error ? err.message : 'Unable to search titles.';
        const code = err instanceof ApiError ? err.code : 'SEARCH_ERROR';
        setState((prev) => ({
          ...prev,
          loading: false,
          loadingMore: false,
          error: message,
          loadMoreError: null,
          errorCode: code,
          hasSearched: true,
        }));
      }
    }, debounceMs);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, debounceMs]);

  const loadMore = async () => {
    const trimmed = query.trim();
    if (!trimmed || loadingMoreRef.current || state.loadingMore || state.page >= state.totalPages) {
      return;
    }

    loadingMoreRef.current = true;
    const nextPage = state.page + 1;
    setState((prev) => ({ ...prev, loadingMore: true, loadMoreError: null }));
    try {
      const data = await searchMulti(trimmed, nextPage);
      if (trimmed !== activeQueryRef.current) return;
      setState((prev) => {
        const seen = new Set(prev.results.map((item) => `${item.mediaType}-${item.id}`));
        const appended = data.results.filter((item) => !seen.has(`${item.mediaType}-${item.id}`));
        return {
          ...prev,
          results: [...prev.results, ...appended],
          loadingMore: false,
          loadMoreError: null,
          page: data.page,
          totalPages: data.totalPages,
          totalResults: data.totalResults,
        };
      });
    } catch (err) {
      if (trimmed !== activeQueryRef.current) return;
      const message = err instanceof Error ? err.message : 'Unable to load more results.';
      setState((prev) => ({ ...prev, loadingMore: false, loadMoreError: message }));
    } finally {
      loadingMoreRef.current = false;
    }
  };

  return {
    ...state,
    loadMore,
    canLoadMore: state.page < state.totalPages,
  };
}
