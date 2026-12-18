import { AlertCircle, Film, KeyRound, RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';
import type { AppRoute } from '../types/media';

export function HeroSkeleton() {
  return (
    <div className="tv-hero-skeleton w-full min-h-[540px] sm:min-h-[580px] lg:min-h-[650px] bg-[#101014] animate-pulse flex items-end">
      <div className="tv-hero-skeleton-inner max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-10 pb-14">
        <div className="h-4 w-40 bg-white/10 rounded mb-4" />
        <div className="h-12 w-3/4 max-w-xl bg-white/10 rounded mb-4" />
        <div className="h-4 w-full max-w-lg bg-white/10 rounded mb-2" />
        <div className="h-4 w-2/3 max-w-md bg-white/10 rounded mb-6" />
        <div className="flex gap-3">
          <div className="h-11 w-32 bg-white/15 rounded-lg" />
          <div className="h-11 w-28 bg-white/10 rounded-lg" />
        </div>
      </div>
    </div>
  );
}

export function RowSkeleton({ count = 7 }: { count?: number }) {
  return (
    <div className="tv-row-skeleton py-5 max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10">
      <div className="h-6 w-48 bg-white/10 rounded mb-4 animate-pulse" />
      <div className="tv-row-skeleton-track flex gap-4 overflow-hidden">
        {Array.from({ length: count }).map((_, idx) => (
          <div key={idx} className="tv-row-skeleton-card w-[144px] sm:w-[168px] md:w-[188px] lg:w-[202px] shrink-0 animate-pulse">
            <div className="aspect-[2/3] w-full rounded-xl bg-[#16161C]" />
            <div className="h-4 w-3/4 bg-white/10 rounded mt-2.5" />
            <div className="h-3 w-1/2 bg-white/8 rounded mt-1.5" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function GridSkeleton({ count = 12 }: { count?: number }) {
  return (
    <div data-tv-loading="true" className="tv-grid-skeleton grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="animate-pulse">
          <div className="aspect-[2/3] w-full rounded-xl bg-[#16161C]" />
          <div className="h-4 w-3/4 bg-white/10 rounded mt-2.5" />
          <div className="h-3 w-1/2 bg-white/8 rounded mt-1.5" />
        </div>
      ))}
    </div>
  );
}

export function TmdbSetupNotice({ onRetry }: { onRetry?: () => void }) {
  return (
    <div className="max-w-3xl mx-auto my-12 px-4">
      <div className="rounded-2xl bg-[#121217] border border-white/10 p-6 sm:p-8">
        <div className="flex items-start gap-4">
          <div className="w-11 h-11 rounded-xl bg-[#E50914]/15 border border-[#E50914]/30 text-[#E50914] flex items-center justify-center shrink-0">
            <KeyRound className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-xl sm:text-2xl font-bold text-white">
              TMDB API Key Setup Required
            </h2>
            <p className="mt-2 text-sm sm:text-base text-zinc-300 leading-relaxed">
              This streaming platform loads live movie, series, season, and episode catalogs from The Movie Database (TMDB) through a secure server-side proxy.
            </p>
            <ol className="mt-4 space-y-2 text-sm text-zinc-300 list-decimal list-inside">
              <li>Create or copy a TMDB v3 API key (or v4 Read Access Token) from your TMDB account settings.</li>
              <li>
                Add <code className="px-1.5 py-0.5 rounded bg-white/10 text-zinc-100 font-mono text-xs">TMDB_API_KEY</code> in AI Studio Secrets or your server <code className="px-1.5 py-0.5 rounded bg-white/10 text-zinc-100 font-mono text-xs">.env</code> file.
              </li>
              <li>Restart the dev server or click Retry below once configured.</li>
            </ol>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="mt-6 min-h-[44px] px-5 py-2.5 rounded-lg bg-[#E50914] hover:bg-[#F40A17] text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Check Connection</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function ErrorNotice({
  title = 'Something went wrong',
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="max-w-2xl mx-auto my-12 px-4">
      <div className="rounded-2xl bg-[#121217] border border-white/10 p-6 sm:p-8 text-center">
        <div className="w-12 h-12 rounded-xl bg-[#E50914]/15 border border-[#E50914]/30 text-[#E50914] flex items-center justify-center mx-auto mb-4">
          <AlertCircle className="w-6 h-6" />
        </div>
        <h2 className="font-display text-xl font-bold text-white">{title}</h2>
        <p className="mt-2 text-sm text-zinc-400">{message}</p>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="mt-5 min-h-[44px] px-5 py-2.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/12 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Try Again</span>
          </button>
        )}
      </div>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  actionLabel,
  onAction,
}: {
  icon?: ReactNode;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="max-w-xl mx-auto my-12 px-4 text-center">
      <div className="rounded-2xl bg-[#111116] border border-white/8 p-8 sm:p-10">
        <div className="w-12 h-12 rounded-xl bg-white/6 border border-white/10 text-zinc-300 flex items-center justify-center mx-auto mb-4">
          {icon ?? <Film className="w-6 h-6" />}
        </div>
        <h3 className="font-display text-lg sm:text-xl font-bold text-white">{title}</h3>
        <p className="mt-2 text-sm text-zinc-400 leading-relaxed">{description}</p>
        {actionLabel && onAction && (
          <button
            type="button"
            data-tv-autofocus="true"
            onClick={onAction}
            className="mt-6 min-h-[44px] px-5 py-2.5 rounded-lg bg-[#E50914] hover:bg-[#F40A17] text-white text-sm font-semibold inline-flex items-center justify-center transition-colors cursor-pointer"
          >
            {actionLabel}
          </button>
        )}
      </div>
    </div>
  );
}

export function Footer({ onNavigate }: { onNavigate: (route: AppRoute) => void }) {
  return (
    <footer className="mt-16 border-t border-white/8 bg-[#08080A] pb-20 md:pb-10">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 py-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div>
          <span className="font-display text-base font-extrabold tracking-tight text-white">ROCKY</span>
          <p className="mt-2 text-xs text-zinc-500 max-w-md leading-relaxed">
            This product uses the TMDB API but is not endorsed or certified by TMDB. Video playback is provided via embedded VidLink Pro streams.
          </p>
        </div>
        <div data-tv-row="footer-links" className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs font-medium text-zinc-400">
          <button type="button" onClick={() => onNavigate({ view: 'home' })} className="min-h-[36px] px-2 py-1 rounded hover:text-white transition-colors cursor-pointer">
            Home
          </button>
          <button type="button" onClick={() => onNavigate({ view: 'movies' })} className="min-h-[36px] px-2 py-1 rounded hover:text-white transition-colors cursor-pointer">
            Movies
          </button>
          <button type="button" onClick={() => onNavigate({ view: 'tv' })} className="min-h-[36px] px-2 py-1 rounded hover:text-white transition-colors cursor-pointer">
            TV Shows
          </button>
          <button type="button" onClick={() => onNavigate({ view: 'search', query: '' })} className="min-h-[36px] px-2 py-1 rounded hover:text-white transition-colors cursor-pointer">
            Search
          </button>
          <button type="button" onClick={() => onNavigate({ view: 'continue-watching' })} className="min-h-[36px] px-2 py-1 rounded hover:text-white transition-colors cursor-pointer">
            Continue Watching
          </button>
          <button type="button" onClick={() => onNavigate({ view: 'my-list' })} className="min-h-[36px] px-2 py-1 rounded hover:text-white transition-colors cursor-pointer">
            My List
          </button>
          <button type="button" onClick={() => onNavigate({ view: 'settings' })} className="min-h-[36px] px-2 py-1 rounded hover:text-white transition-colors cursor-pointer">
            Settings
          </button>
        </div>
      </div>
    </footer>
  );
}
