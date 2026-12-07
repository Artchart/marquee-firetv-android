import { useCallback, useEffect, useState } from 'react';
import type { AppRoute } from '../types/media';

export function routeToUrl(route: AppRoute): string {
  switch (route.view) {
    case 'home':
      return '/';
    case 'movies':
      return '/movies';
    case 'tv':
      return '/tv';
    case 'search':
      return route.query.trim() ? `/search?q=${encodeURIComponent(route.query.trim())}` : '/search';
    case 'continue-watching':
      return '/continue-watching';
    case 'my-list':
      return '/my-list';
    case 'movie-details':
      return `/movie/${route.id}`;
    case 'tv-details':
      return route.season !== undefined ? `/tv/${route.id}?season=${route.season}` : `/tv/${route.id}`;
    case 'watch-movie':
      return `/watch/movie/${route.id}`;
    case 'watch-tv':
      return `/watch/tv/${route.id}/${route.season}/${route.episode}`;
  }
}

export function parseUrlToRoute(pathname: string, search: string): AppRoute {
  const cleanPath = pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(search);

  if (cleanPath === '/') return { view: 'home' };
  if (cleanPath === '/movies') return { view: 'movies' };
  if (cleanPath === '/tv') return { view: 'tv' };
  if (cleanPath === '/search') return { view: 'search', query: params.get('q') || '' };
  if (cleanPath === '/continue-watching') return { view: 'continue-watching' };
  if (cleanPath === '/my-list') return { view: 'my-list' };

  const movieMatch = cleanPath.match(/^\/movie\/(\d+)$/);
  if (movieMatch) {
    return { view: 'movie-details', id: Number(movieMatch[1]) };
  }

  const tvMatch = cleanPath.match(/^\/tv\/(\d+)$/);
  if (tvMatch) {
    const seasonParam = params.get('season');
    const season = seasonParam && /^\d+$/.test(seasonParam) ? Number(seasonParam) : undefined;
    return { view: 'tv-details', id: Number(tvMatch[1]), season };
  }

  const watchMovieMatch = cleanPath.match(/^\/watch\/movie\/(\d+)$/);
  if (watchMovieMatch) {
    return { view: 'watch-movie', id: Number(watchMovieMatch[1]) };
  }

  const watchTvMatch = cleanPath.match(/^\/watch\/tv\/(\d+)\/(\d+)\/(\d+)$/);
  if (watchTvMatch) {
    return {
      view: 'watch-tv',
      id: Number(watchTvMatch[1]),
      season: Number(watchTvMatch[2]),
      episode: Number(watchTvMatch[3]),
    };
  }

  return { view: 'home' };
}

export function useRouter() {
  const [route, setRoute] = useState<AppRoute>(() =>
    parseUrlToRoute(window.location.pathname, window.location.search)
  );

  useEffect(() => {
    const onPopState = () => {
      setRoute(parseUrlToRoute(window.location.pathname, window.location.search));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((nextRoute: AppRoute, options?: { replace?: boolean; preserveScroll?: boolean }) => {
    const targetUrl = routeToUrl(nextRoute);
    const currentUrl = `${window.location.pathname}${window.location.search}`;
    if (targetUrl !== currentUrl) {
      if (options?.replace) {
        window.history.replaceState(null, '', targetUrl);
      } else {
        window.history.pushState(null, '', targetUrl);
      }
    }
    setRoute(nextRoute);
    if (!options?.preserveScroll) {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, []);

  const goBack = useCallback(() => {
    if (window.history.length > 1) {
      window.history.back();
    } else {
      navigate({ view: 'home' });
    }
  }, [navigate]);

  return { route, navigate, goBack };
}
