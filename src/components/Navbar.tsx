import { Gamepad2, MousePointer, Search, ShieldAlert, ShieldCheck } from 'lucide-react';
import { getProviderShieldStatus } from '../shield/protection';
import { useMarqueeShield } from '../shield/storage';
import type { AppRoute } from '../types/media';
import { useRemoteControlMode } from '../utils/remoteControlMode';
import { ProfileAvatar, useProfiles } from './ProfileGate';

interface NavbarProps {
  route: AppRoute;
  onNavigate: (route: AppRoute) => void;
  scrolled: boolean;
}

const DESKTOP_LINKS: Array<{ label: string; view: AppRoute['view']; route: AppRoute }> = [
  { label: 'Home', view: 'home', route: { view: 'home' } },
  { label: 'Movies', view: 'movies', route: { view: 'movies' } },
  { label: 'TV Shows', view: 'tv', route: { view: 'tv' } },
  { label: 'YouTube', view: 'youtube', route: { view: 'youtube', query: '' } },
  { label: 'Continue Watching', view: 'continue-watching', route: { view: 'continue-watching' } },
  { label: 'My List', view: 'my-list', route: { view: 'my-list' } },
  { label: 'Settings', view: 'settings', route: { view: 'settings' } },
];

export function Navbar({ route, onNavigate, scrolled }: NavbarProps) {
  const { mode: remoteMode, toggleMode } = useRemoteControlMode();
  const { settings: shieldSettings, activeProviderId } = useMarqueeShield();
  const shieldStatus = getProviderShieldStatus(shieldSettings, activeProviderId);
  const shieldActive = shieldStatus.globalActive;
  const hasLimitedServer = Boolean(shieldActive && activeProviderId && shieldStatus.hasCustomException);
  const { active: activeProfile, openPicker } = useProfiles();
  return (
    <header
      className={`tv-navbar fixed top-0 left-0 right-0 z-40 transition-colors duration-200 ${
        scrolled
          ? 'bg-[#08080A]/95 backdrop-blur-md border-b border-white/8'
          : 'bg-gradient-to-b from-[#08080A]/90 via-[#08080A]/50 to-transparent'
      }`}
    >
      <div
        data-tv-row="navbar"
        className="tv-navbar-inner max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 h-12 md:h-16 flex items-center justify-between gap-4 lg:gap-8"
      >
        {/* Zone 1: Brand Wordmark */}
        <button
          type="button"
          data-tv-focus-key="nav-brand"
          onClick={() => onNavigate({ view: 'home' })}
          className="tv-navbar-brand font-display text-lg md:text-xl font-extrabold tracking-tight text-white hover:text-zinc-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] rounded-sm"
        >
          ROCKY
        </button>

        {/* Zone 2: Desktop Navigation Links */}
        <nav aria-label="Primary navigation" className="tv-navbar-links hidden md:flex items-center gap-4 lg:gap-7">
          {DESKTOP_LINKS.map((item) => {
            const isActive = route.view === item.view;
            return (
              <button
                key={item.view}
                type="button"
                data-tv-focus-key={`nav-${item.view}`}
                onClick={() => onNavigate(item.route)}
                className={`tv-navbar-link relative py-2 px-1 text-xs lg:text-sm font-medium transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] rounded-sm ${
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

        {/* Zone 3: Quick Remote Mode Toggle & Search Action */}
        <div className="flex items-center gap-2 shrink-0">
          {activeProfile && (
            <button
              type="button"
              data-tv-focus-key="nav-profile"
              onClick={openPicker}
              title={`Profile: ${activeProfile.name}. Switch profile`}
              aria-label={`Profile: ${activeProfile.name}. Switch profile`}
              className="tv-navbar-action group min-h-[40px] min-w-[40px] rounded-lg inline-flex items-center justify-center gap-2 px-1 lg:pr-3 shrink-0 cursor-pointer hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
            >
              <ProfileAvatar profile={activeProfile} size={32} className="rounded-md" />
              <span className="hidden lg:inline text-sm font-medium text-zinc-100 max-w-[110px] truncate">{activeProfile.name}</span>
            </button>
          )}

          <button
            type="button"
            data-tv-focus-key="nav-remote-mode"
            onClick={toggleMode}
            aria-pressed={remoteMode === 'mouse'}
            aria-label={`Remote Control Mode: ${remoteMode === 'mouse' ? 'Mouse Mode' : 'Button Mode'}. Activate to switch.`}
            className={`tv-navbar-action hidden md:inline-flex min-h-[40px] px-3 py-2 rounded-lg text-xs font-medium items-center gap-1.5 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] ${
              remoteMode === 'mouse'
                ? 'bg-[#E50914] text-white'
                : 'bg-white/8 hover:bg-white/15 text-zinc-200 border border-white/10'
            }`}
          >
            {remoteMode === 'mouse' ? (
              <MousePointer className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <Gamepad2 className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="hidden lg:inline">
              {remoteMode === 'mouse' ? 'Mouse Mode' : 'Button Mode'}
            </span>
          </button>

          <button
            type="button"
            data-tv-focus-key="nav-mobile-settings"
            onClick={() => onNavigate({ view: 'settings' })}
            title={
              shieldActive
                ? hasLimitedServer
                  ? 'ROCKY Shield: ON (Protection limited for this server)'
                  : 'ROCKY Shield: ON'
                : 'ROCKY Shield: OFF'
            }
            aria-label={
              shieldActive
                ? hasLimitedServer
                  ? 'ROCKY Shield is ON. Protection is limited for this server. Open Shield Settings.'
                  : 'ROCKY Shield is ON. Open Shield Settings.'
                : 'ROCKY Shield is OFF. Open Shield Settings.'
            }
            className={`tv-navbar-action min-h-[40px] min-w-[40px] px-2.5 rounded-lg inline-flex items-center justify-center transition-colors duration-150 shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] ${
              shieldActive
                ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-400'
                : 'bg-red-500/12 hover:bg-red-500/20 border border-red-500/35 text-red-400'
            } ${route.view === 'settings' ? 'ring-1 ring-white/40' : ''}`}
          >
            {shieldActive ? (
              <ShieldCheck className="w-4 h-4 shrink-0" />
            ) : (
              <ShieldAlert className="w-4 h-4 shrink-0" />
            )}
          </button>

          <button
            type="button"
            data-tv-focus-key="nav-search"
            onClick={() => onNavigate({ view: 'search', query: '' })}
            aria-label="Search movies and TV shows"
            className={`tv-navbar-action min-h-[40px] min-w-[40px] md:min-w-0 md:px-3.5 lg:px-4 md:py-2 rounded-lg text-sm font-medium flex items-center justify-center gap-2 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] ${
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
