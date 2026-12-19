import { useCallback, useEffect, useState } from 'react';
import type { AppRoute, BrowseCategoryId } from '../types/media';

const VALID_BROWSE_CATEGORIES = new Set<BrowseCategoryId>([
  'trending-all',
  'new-all',
  'top-rated-all',
  'english-all',
  'hindi-all',
  'trending-movies',
  'new-movies',
  'popular-movies',
  'trending-tv',
  'new-tv',
  'popular-tv',
  'english-movies',
  'hindi-movies',
  'english-tv',
  'hindi-tv',
  'pakistani-trending',
  'pakistani-new',
  'pakistani-popular',
  'punjabi-trending',
  'punjabi-popular',
  'punjabi-new',
  'punjabi-trending-movies',
  'punjabi-popular-movies',
  'punjabi-new-movies',
  'punjabi-trending-tv',
  'punjabi-popular-tv',
  'punjabi-new-tv',
  'kids-movies',
  'hindi-trending-movies',
  'hindi-new-movies',
  'hindi-trending-tv',
  'hindi-new-tv',
]);

export function routeToUrl(route: AppRoute): string {
  switch (route.view) {
    case 'home':
      return '/';
    case 'movies':
      return '/movies';
    case 'tv':
      return '/tv';
    case 'browse':
      return `/browse/${route.category}`;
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
    case 'youtube':
      return route.query.trim() ? `/youtube?q=${encodeURIComponent(route.query.trim())}` : '/youtube';
    case 'watch-youtube':
      return `/watch/youtube/${route.videoId}`;
    case 'settings':
      return '/settings';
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
  if (cleanPath === '/settings') return { view: 'settings' };
  if (cleanPath === '/youtube') return { view: 'youtube', query: params.get('q') || '' };

  const watchYouTubeMatch = cleanPath.match(/^\/watch\/youtube\/([\w-]{11})$/);
  if (watchYouTubeMatch) {
    return { view: 'watch-youtube', videoId: watchYouTubeMatch[1] };
  }

  const browseMatch = cleanPath.match(/^\/browse\/([a-z-]+)$/);
  if (browseMatch && VALID_BROWSE_CATEGORIES.has(browseMatch[1] as BrowseCategoryId)) {
    return { view: 'browse', category: browseMatch[1] as BrowseCategoryId };
  }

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

export type NavDirection = 'push' | 'replace' | 'pop';

// How the page now showing was reached, and where each page was scrolled when it was left, so
// Back can put a page back exactly as it was (see usePageSnapshot)
let lastNavDirection: NavDirection = 'replace';
let currentUrl = typeof window === 'undefined' ? '/' : `${window.location.pathname}${window.location.search}`;
const scrollPositions = new Map<string, number>();

/** True while the page showing was reached with Back */
export function wasReachedByBack(): boolean {
  return lastNavDirection === 'pop';
}

/** Where a page was scrolled when it was last left (Back restores it) */
export function getSavedScrollPosition(url: string): number | null {
  return scrollPositions.get(url) ?? null;
}

function rememberLeavingPage(nextUrl: string, direction: NavDirection) {
  scrollPositions.set(currentUrl, window.scrollY);
  currentUrl = nextUrl;
  lastNavDirection = direction;
}

export function useRouter() {
  const [routeState, setRouteState] = useState<{ route: AppRoute; navDirection: NavDirection }>(() => ({
    route: parseUrlToRoute(window.location.pathname, window.location.search),
    navDirection: 'replace',
  }));

  useEffect(() => {
    const onPopState = () => {
      rememberLeavingPage(`${window.location.pathname}${window.location.search}`, 'pop');
      setRouteState({
        route: parseUrlToRoute(window.location.pathname, window.location.search),
        navDirection: 'pop',
      });
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((nextRoute: AppRoute, options?: { replace?: boolean; preserveScroll?: boolean }) => {
    const targetUrl = routeToUrl(nextRoute);
    const locationUrl = `${window.location.pathname}${window.location.search}`;
    rememberLeavingPage(targetUrl, options?.replace ? 'replace' : 'push');
    if (targetUrl !== locationUrl) {
      if (options?.replace) {
        window.history.replaceState(null, '', targetUrl);
      } else {
        window.history.pushState(null, '', targetUrl);
      }
    }
    setRouteState({
      route: nextRoute,
      navDirection: options?.replace ? 'replace' : 'push',
    });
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

  return {
    route: routeState.route,
    navDirection: routeState.navDirection,
    navigate,
    goBack,
  };
}
