import { ChevronLeft, ChevronRight } from 'lucide-react';
import { type ReactNode, useRef } from 'react';

interface ContentRowProps {
  title: string;
  subtitle?: string;
  actionLabel?: string;
  onAction?: () => void;
  children: ReactNode;
}

export function ContentRow({ title, subtitle, actionLabel, onAction, children }: ContentRowProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);

  const scrollByAmount = (direction: 'left' | 'right') => {
    const el = scrollerRef.current;
    if (!el) return;
    const distance = Math.max(320, el.clientWidth * 0.78);
    el.scrollBy({
      left: direction === 'left' ? -distance : distance,
      behavior: 'smooth',
    });
  };

  return (
    <section className="relative group/row py-4 sm:py-5">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10">
        <div className="flex items-baseline justify-between gap-4 mb-3.5">
          <div className="min-w-0">
            <h2 className="font-display text-lg sm:text-xl lg:text-2xl font-bold tracking-tight text-white truncate">
              {title}
            </h2>
            {subtitle && <p className="text-xs sm:text-sm text-zinc-400 mt-0.5 truncate">{subtitle}</p>}
          </div>
          {actionLabel && onAction && (
            <button
              type="button"
              onClick={onAction}
              data-tv-focus-key={`view-all-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
              className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-white/8 hover:bg-white/15 border border-white/10 text-xs sm:text-sm font-semibold text-zinc-200 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
            >
              {actionLabel}
            </button>
          )}
        </div>

        <div className="relative">
          <button
            type="button"
            tabIndex={-1}
            data-tv-skip="true"
            onClick={() => scrollByAmount('left')}
            aria-label={`Scroll ${title} left`}
            className="hidden md:flex absolute left-2 top-[38%] -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-[#08080A]/85 hover:bg-[#E50914] border border-white/15 text-white items-center justify-center opacity-0 group-hover/row:opacity-100 transition-all duration-150 cursor-pointer shadow-lg"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>

          <div
            ref={scrollerRef}
            data-tv-row="content-row"
            className="flex gap-3.5 sm:gap-4 overflow-x-auto no-scrollbar scroll-smooth snap-x py-3 px-2 -mx-2"
          >
            {children}
          </div>

          <button
            type="button"
            tabIndex={-1}
            data-tv-skip="true"
            onClick={() => scrollByAmount('right')}
            aria-label={`Scroll ${title} right`}
            className="hidden md:flex absolute right-2 top-[38%] -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-[#08080A]/85 hover:bg-[#E50914] border border-white/15 text-white items-center justify-center opacity-0 group-hover/row:opacity-100 transition-all duration-150 cursor-pointer shadow-lg"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>
      </div>
    </section>
  );
}
