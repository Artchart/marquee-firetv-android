import { Bookmark, Clock, Film, Home, Tv, Youtube } from 'lucide-react';
import type { AppRoute } from '../types/media';

interface MobileNavigationProps {
  route: AppRoute;
  onNavigate: (route: AppRoute) => void;
}

const MOBILE_TABS: Array<{
  label: string;
  view: AppRoute['view'];
  route: AppRoute;
  icon: typeof Home;
}> = [
  { label: 'Home', view: 'home', route: { view: 'home' }, icon: Home },
  { label: 'Movies', view: 'movies', route: { view: 'movies' }, icon: Film },
  { label: 'TV Shows', view: 'tv', route: { view: 'tv' }, icon: Tv },
  { label: 'YouTube', view: 'youtube', route: { view: 'youtube', query: '' }, icon: Youtube },
  { label: 'Continue', view: 'continue-watching', route: { view: 'continue-watching' }, icon: Clock },
  { label: 'My List', view: 'my-list', route: { view: 'my-list' }, icon: Bookmark },
];

export function MobileNavigation({ route, onNavigate }: MobileNavigationProps) {
  return (
    <nav
      aria-label="Mobile navigation"
      data-tv-bottom-nav="true"
      className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#0D0D11]/95 backdrop-blur-md border-t border-white/10"
    >
      <div data-tv-row="mobile-nav" className="grid grid-cols-6 h-14 items-center">
        {MOBILE_TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = route.view === tab.view;
          return (
            <button
              key={tab.view}
              type="button"
              onClick={() => onNavigate(tab.route)}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 px-1 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#E50914] ${
                isActive ? 'text-[#E50914]' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Icon className="w-[18px] h-[18px] shrink-0" strokeWidth={isActive ? 2.4 : 1.8} />
              <span className="text-[10px] font-medium leading-none tracking-tight whitespace-nowrap truncate max-w-full">
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
