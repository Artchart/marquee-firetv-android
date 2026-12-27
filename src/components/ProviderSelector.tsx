import { Check, Loader2 } from 'lucide-react';
import type { ProviderId, VideoProviderAdapter } from '../providers/types';
import { useServerNames } from '../providers/displayNames';

interface ProviderSelectorProps {
  enabledProviders: VideoProviderAdapter[];
  disabledProviders: VideoProviderAdapter[];
  selectedProviderId: ProviderId;
  switching: boolean;
  onSelectProvider: (id: ProviderId) => void;
}

export function ProviderSelector({
  enabledProviders,
  disabledProviders,
  selectedProviderId,
  switching,
  onSelectProvider,
}: ProviderSelectorProps) {
  const names = useServerNames();
  return (
    <div className="rounded-xl bg-[#111116] border border-white/8 p-3.5 sm:p-4 mb-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 shrink-0">
          <span className="text-xs sm:text-sm font-semibold text-zinc-200 whitespace-nowrap">
            Playback Source
          </span>
          {switching && (
            <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400 whitespace-nowrap">
              <Loader2 className="w-3.5 h-3.5 text-[#E50914] animate-spin" />
              <span>Switching...</span>
            </span>
          )}
        </div>

        <div
          role="radiogroup"
          aria-label="Video playback providers"
          data-tv-row="providers"
          className="flex items-center gap-2 overflow-x-auto no-scrollbar py-2.5 px-2 -mx-2"
        >
          {enabledProviders.map((provider) => {
            const isSelected = provider.id === selectedProviderId;
            return (
              <button
                key={provider.id}
                type="button"
                role="radio"
                aria-checked={isSelected}
                onClick={() => onSelectProvider(provider.id)}
                className={`min-h-[40px] px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] ${
                  isSelected
                    ? 'bg-[#E50914] text-white'
                    : 'bg-white/6 hover:bg-white/12 text-zinc-300 border border-white/10'
                }`}
              >
                {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                <span>{names.server(provider)}</span>
              </button>
            );
          })}
        </div>
      </div>

      {disabledProviders.length > 0 && (
        <div className="mt-2.5 pt-2.5 border-t border-white/6 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-500">
          <span>Unavailable sources:</span>
          {disabledProviders.map((provider) => (
            <span key={provider.id} className="whitespace-nowrap">
              {names.server(provider)} — {provider.statusLabel}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
