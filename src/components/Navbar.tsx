import { Search, Shield } from 'lucide-react';
import type { AppRoute } from '../types/media';

interface NavbarProps {
  route: AppRoute;
  onNavigate: (route: AppRoute) => void;
  scrolled: boolean;
}

const DESKTOP_LINKS: Array<{ label: string; view: AppRoute['view']; route: AppRoute }> = [
  { label: 'Home', view: 'home', route: { view: 'home' } },
  { label: 'Movies', view: 'movies', route: { view: 'movies' } },
  { label: 'TV Shows', view: 'tv', route: { view: 'tv' } },
  { label: 'Continue Watching', view: 'continue-watching', route: { view: 'continue-watching' } },
  { label: 'My List', view: 'my-list', route: { view: 'my-list' } },
  { label: 'Settings', view: 'settings', route: { view: 'settings' } },
];

export function Navbar({ route, onNavigate, scrolled }: NavbarProps) {
  return (
    <header
      className={`fixed top-0 left-0 right-0 z-40 transition-colors duration-200 ${
        scrolled
          ? 'bg-[#08080A]/95 backdrop-blur-md border-b border-white/8'
          : 'bg-gradient-to-b from-[#08080A]/90 via-[#08080A]/50 to-transparent'
      }`}
    >
      <div
        data-tv-row="navbar"
        className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 h-12 md:h-16 flex items-center justify-between gap-4 lg:gap-8"
      >
        {/* Zone 1: Brand Wordmark */}
        <button
          type="button"
          data-tv-focus-key="nav-brand"
          onClick={() => onNavigate({ view: 'home' })}
          className="font-display text-lg md:text-xl font-extrabold tracking-tight text-white hover:text-zinc-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] rounded-sm"
        >
          MARQUEE
        </button>

        {/* Zone 2: Desktop Navigation Links */}
        <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-4 lg:gap-7">
          {DESKTOP_LINKS.map((item) => {
            const isActive = route.view === item.view;
            return (
              <button
                key={item.view}
                type="button"
                data-tv-focus-key={`nav-${item.view}`}
                onClick={() => onNavigate(item.route)}
                className={`relative py-2 px-1 text-xs lg:text-sm font-medium transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] rounded-sm ${
                  isActive ? 'text-white' : 'text-zinc-400 hover:text-white'
                }`}
              >
                {item.label}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#E50914]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Primary Search Action (+ mobile quick Settings trigger) */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            data-tv-focus-key="nav-mobile-settings"
            onClick={() => onNavigate({ view: 'settings' })}
            aria-label="Marquee Shield Settings"
            className={`md:hidden min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center transition-colors duration-150 shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] ${
              route.view === 'settings'
                ? 'bg-[#E50914] text-white'
                : 'bg-white/8 hover:bg-white/15 text-zinc-100 border border-white/10'
            }`}
          >
            <Shield className="w-4 h-4 shrink-0" />
          </button>

          <button
            type="button"
            data-tv-focus-key="nav-search"
            onClick={() => onNavigate({ view: 'search', query: '' })}
            aria-label="Search movies and TV shows"
            className={`min-h-[40px] min-w-[40px] md:min-w-0 md:px-3.5 lg:px-4 md:py-2 rounded-lg text-sm font-medium flex items-center justify-center gap-2 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] ${
              route.view === 'search'
                ? 'bg-[#E50914] text-white'
                : 'bg-white/8 hover:bg-white/15 text-zinc-100 border border-white/10'
            }`}
          >
            <Search className="w-4 h-4 shrink-0" />
            <span className="hidden md:inline">Search</span>
          </button>
        </div>
      </div>
    </header>
  );
}
