import type { SeasonSummary } from '../types/media';

interface SeasonSelectorProps {
  seasons: SeasonSummary[];
  selectedSeason: number;
  onSelectSeason: (seasonNumber: number) => void;
}

export function SeasonSelector({
  seasons,
  selectedSeason,
  onSelectSeason,
}: SeasonSelectorProps) {
  if (seasons.length === 0) return null;

  // Put regular seasons (1..N) first, then Specials (0) at the end
  const sortedSeasons = [...seasons].sort((a, b) => {
    if (a.seasonNumber === 0 && b.seasonNumber !== 0) return 1;
    if (b.seasonNumber === 0 && a.seasonNumber !== 0) return -1;
    return a.seasonNumber - b.seasonNumber;
  });

  return (
    <div
      role="tablist"
      aria-label="Available seasons"
      data-tv-row="seasons"
      className="flex items-center gap-2 overflow-x-auto no-scrollbar py-2.5 px-2 -mx-2"
    >
      {sortedSeasons.map((season) => {
        const isActive = season.seasonNumber === selectedSeason;
        const label =
          season.seasonNumber === 0 ? 'Specials' : `Season ${season.seasonNumber}`;
        return (
          <button
            key={season.id || season.seasonNumber}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onSelectSeason(season.seasonNumber)}
            className={`min-h-[40px] px-4 py-2 rounded-lg text-sm font-semibold transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] ${
              isActive
                ? 'bg-[#E50914] text-white'
                : 'bg-[#141419] hover:bg-[#1E1E26] text-zinc-300 border border-white/10'
            }`}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}
