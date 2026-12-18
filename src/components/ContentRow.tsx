import { ChevronLeft, ChevronRight } from 'lucide-react';
import { type ReactNode, useRef } from 'react';

interface ContentRowProps {
  title: string;
  eyebrow?: string;
  subtitle?: string;
  actionLabel?: string;
  actionAriaLabel?: string;
  onAction?: () => void;
  headerControls?: ReactNode;
  accentTone?: 'default' | 'emerald' | 'amber';
  className?: string;
  children: ReactNode;
}

export function ContentRow({
  title,
  eyebrow,
  subtitle,
  actionLabel,
  actionAriaLabel,
  onAction,
  headerControls,
  accentTone = 'default',
  className = '',
  children,
}: ContentRowProps) {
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

  const eyebrowColorClass =
    accentTone === 'emerald'
      ? 'text-emerald-300/90'
      : accentTone === 'amber'
        ? 'text-amber-300/90'
        : 'text-zinc-400';

  const actionToneClass =
    accentTone === 'emerald'
      ? 'bg-emerald-500/12 hover:bg-emerald-500/22 border-emerald-400/25 text-emerald-100 hover:text-white focus-visible:ring-emerald-400'
      : accentTone === 'amber'
        ? 'bg-amber-500/12 hover:bg-amber-500/22 border-amber-400/25 text-amber-100 hover:text-white focus-visible:ring-amber-400'
        : 'bg-white/8 hover:bg-white/15 border-white/10 text-zinc-200 hover:text-white focus-visible:ring-[#E50914]';

  return (
    // data-tv-row-section / data-tv-row-header: the TV remote stops on the header's buttons
    // (View All) when moving Up / Down between rows
    <section data-tv-row-section="true" className={`tv-content-row relative group/row py-4 sm:py-5 ${className}`.trim()}>
      <div className="tv-row-container max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10">
        <div
          className={`tv-row-header flex justify-between gap-3 mb-3.5 ${
            headerControls ? 'flex-col md:flex-row md:items-end' : 'flex-row items-end'
          }`}
        >
          <div className="min-w-0">
            {eyebrow && (
              <p className={`tv-row-eyebrow text-[11px] sm:text-xs font-semibold tracking-wide mb-0.5 truncate ${eyebrowColorClass}`}>
                {eyebrow}
              </p>
            )}
            <h2 className="tv-row-title font-display text-lg sm:text-xl lg:text-2xl font-bold tracking-tight text-white truncate">
              {title}
            </h2>
            {subtitle && <p className="tv-row-subtitle text-xs sm:text-sm text-zinc-400 mt-0.5 truncate">{subtitle}</p>}
          </div>
          {(headerControls || (actionLabel && onAction)) && (
            <div
              data-tv-row-header="true"
              className="flex flex-wrap items-center justify-between md:justify-end gap-2 shrink-0"
            >
              {headerControls}
              {actionLabel && onAction && (
                <button
                  type="button"
                  onClick={onAction}
                  aria-label={actionAriaLabel ?? `${actionLabel} ${title}`}
                  data-tv-focus-key={`view-all-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                  className={`tv-row-action group/action inline-flex min-h-[38px] px-3.5 py-1.5 rounded-lg border text-xs sm:text-sm font-semibold transition-colors items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 ${actionToneClass}`}
                >
                  <span>{actionLabel}</span>
                  <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-75 transition-transform duration-150 group-hover/action:translate-x-0.5" />
                </button>
              )}
            </div>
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
            data-tv-row-name={title}
            className="tv-row-scroller flex gap-3.5 sm:gap-4 overflow-x-auto no-scrollbar scroll-smooth snap-x py-3 px-2 -mx-2"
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
