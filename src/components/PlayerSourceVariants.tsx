import {
  AlertCircle,
  Captions,
  Check,
  Disc,
  Gauge,
  Layers,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Server,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { ProviderServerOption } from '../providers/types';

export interface PlayerTrackOption {
  value: string | number;
  label: string;
  state?: string;
}

export interface RemotePlayerControlState {
  ready: boolean;
  paused: boolean;
  muted: boolean;
  volume: number;
  isFullscreen: boolean;
  qualities: PlayerTrackOption[];
  activeQualityValue: string | number | null;
  subtitles: PlayerTrackOption[];
  activeSubtitleValue: string | number | null;
}

interface PlayerSourceVariantsProps {
  providerName: string;
  discovering: boolean;
  audios: PlayerTrackOption[];
  activeAudioValue: string | number | null;
  sources: PlayerTrackOption[];
  activeSourceValue: string | number | null;
  servers: PlayerTrackOption[];
  activeServerValue: string | number | null;
  providerServerOptions?: readonly ProviderServerOption[];
  activeProviderServer?: string;
  providerServerNote?: string;
  remoteControls?: RemotePlayerControlState | null;
  notice: string | null;
  onSelectAudio: (value: string | number) => void;
  onSelectSource: (value: string | number) => void;
  onSelectServer: (value: string | number) => void;
  onSelectProviderServer?: (value: string) => void;
  onRemotePlayPause?: () => void;
  onRemoteSeek?: (seconds: number) => void;
  onRemoteToggleMute?: () => void;
  onRemoteVolumeStep?: (delta: number) => void;
  onRemoteToggleFullscreen?: () => void;
  onSelectQuality?: (value: string | number) => void;
  onSelectSubtitle?: (value: string | number) => void;
  onDismissNotice: () => void;
}

function isMatchingValue(
  current: string | number | null,
  candidate: string | number
): boolean {
  if (current === null || current === undefined) return false;
  return String(current) === String(candidate);
}

export function PlayerSourceVariants({
  providerName,
  discovering,
  audios,
  activeAudioValue,
  sources,
  activeSourceValue,
  servers,
  activeServerValue,
  providerServerOptions,
  activeProviderServer,
  providerServerNote,
  remoteControls,
  notice,
  onSelectAudio,
  onSelectSource,
  onSelectServer,
  onSelectProviderServer,
  onRemotePlayPause,
  onRemoteSeek,
  onRemoteToggleMute,
  onRemoteVolumeStep,
  onRemoteToggleFullscreen,
  onSelectQuality,
  onSelectSubtitle,
  onDismissNotice,
}: PlayerSourceVariantsProps) {
  const usableServers = servers.filter((s) => s.state !== 'failed');
  const hasMultipleAudios = audios.length > 1;
  const hasMultipleSources = sources.length > 1;
  const hasMultipleServers = usableServers.length > 1;
  const hasProviderServers = Boolean(providerServerOptions && providerServerOptions.length > 1);
  const hasRemoteTransport = Boolean(remoteControls?.ready);
  const hasQualities = Boolean(remoteControls?.ready && remoteControls.qualities.length > 1);
  const hasSubtitles = Boolean(remoteControls?.ready && remoteControls.subtitles.length > 1);

  if (
    !discovering &&
    !hasMultipleAudios &&
    !hasMultipleSources &&
    !hasMultipleServers &&
    !hasProviderServers &&
    !hasRemoteTransport &&
    !hasQualities &&
    !hasSubtitles &&
    !notice
  ) {
    return null;
  }

  const volumePercent = remoteControls
    ? remoteControls.muted
      ? 0
      : Math.round(Math.max(0, Math.min(1, remoteControls.volume)) * 100)
    : 100;

  return (
    <div className="mb-3 rounded-xl bg-[#111116] border border-white/8 p-3.5 sm:p-4 space-y-3">
      {discovering && !hasMultipleAudios && !hasMultipleSources && !hasMultipleServers && !hasRemoteTransport && (
        <div className="flex items-center gap-2 text-xs text-zinc-400">
          <Loader2 className="w-3.5 h-3.5 text-[#E50914] animate-spin shrink-0" />
          <span>Checking {providerName} for remote controls, audio tracks, and dubbed source variants...</span>
        </div>
      )}

      {notice && (
        <div className="rounded-lg bg-amber-500/10 border border-amber-500/25 px-3 py-2 text-xs text-amber-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>{notice}</span>
          </div>
          <button
            type="button"
            onClick={onDismissNotice}
            className="text-zinc-300 hover:text-white underline underline-offset-2 shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Real, API-backed remote transport & volume controls (only rendered for providers exposing a documented control API, e.g. VidRift) */}
      {hasRemoteTransport && remoteControls && (
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200 whitespace-nowrap shrink-0 sm:min-w-[140px]">
            <Play className="w-3.5 h-3.5 text-[#E50914] fill-current" />
            <span>{providerName} Remote</span>
          </div>
          <div
            data-tv-row="remote-playback-controls"
            className="flex items-center gap-2 overflow-x-auto no-scrollbar py-2.5 px-2 -mx-2"
          >
            {onRemotePlayPause && (
              <button
                type="button"
                onClick={onRemotePlayPause}
                className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-[#E50914] hover:bg-[#F40A17] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {remoteControls.paused ? (
                  <>
                    <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                    <span>Play</span>
                  </>
                ) : (
                  <>
                    <Pause className="w-3.5 h-3.5 shrink-0" />
                    <span>Pause</span>
                  </>
                )}
              </button>
            )}

            {onRemoteSeek && (
              <>
                <button
                  type="button"
                  onClick={() => onRemoteSeek(-10)}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg bg-white/6 hover:bg-white/12 border border-white/10 text-zinc-200 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  <span>-10s</span>
                </button>
                <button
                  type="button"
                  onClick={() => onRemoteSeek(10)}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg bg-white/6 hover:bg-white/12 border border-white/10 text-zinc-200 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RotateCw className="w-3.5 h-3.5 shrink-0" />
                  <span>+10s</span>
                </button>
              </>
            )}

            {onRemoteToggleMute && (
              <button
                type="button"
                onClick={onRemoteToggleMute}
                aria-pressed={remoteControls.muted}
                className={`min-h-[38px] px-3 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                  remoteControls.muted
                    ? 'bg-amber-500/20 border-amber-500/40 text-amber-200'
                    : 'bg-white/6 hover:bg-white/12 border-white/10 text-zinc-200'
                }`}
              >
                {remoteControls.muted ? (
                  <VolumeX className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{remoteControls.muted ? 'Unmute' : `Mute (${volumePercent}%)`}</span>
              </button>
            )}

            {onRemoteVolumeStep && (
              <>
                <button
                  type="button"
                  onClick={() => onRemoteVolumeStep(-0.15)}
                  aria-label="Decrease player volume"
                  className="min-h-[38px] px-3 py-1.5 rounded-lg bg-white/6 hover:bg-white/12 border border-white/10 text-zinc-200 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Vol -
                </button>
                <button
                  type="button"
                  onClick={() => onRemoteVolumeStep(0.15)}
                  aria-label="Increase player volume"
                  className="min-h-[38px] px-3 py-1.5 rounded-lg bg-white/6 hover:bg-white/12 border border-white/10 text-zinc-200 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Vol +
                </button>
              </>
            )}

            {onRemoteToggleFullscreen && (
              <button
                type="button"
                onClick={onRemoteToggleFullscreen}
                className="min-h-[38px] px-3 py-1.5 rounded-lg bg-white/6 hover:bg-white/12 border border-white/10 text-zinc-200 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {remoteControls.isFullscreen ? (
                  <>
                    <Minimize className="w-3.5 h-3.5 shrink-0" />
                    <span>Exit Full</span>
                  </>
                ) : (
                  <>
                    <Maximize className="w-3.5 h-3.5 shrink-0" />
                    <span>Fullscreen</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Documented URL-param server/source variants */}
      {hasProviderServers && providerServerOptions && onSelectProviderServer && (
        <div className="space-y-2">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200 whitespace-nowrap shrink-0 sm:min-w-[140px]">
              <Server className="w-3.5 h-3.5 text-[#E50914]" />
              <span>{providerName} Server</span>
            </div>
            <div
              role="radiogroup"
              aria-label={`${providerName} server selection`}
              data-tv-row="provider-servers"
              className="flex items-center gap-2 overflow-x-auto no-scrollbar py-2.5 px-2 -mx-2"
            >
              {providerServerOptions.map((opt) => {
                const active = activeProviderServer === opt.value;
                return (
                  <button
                    key={`provider-srv-${opt.value}`}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => onSelectProviderServer(opt.value)}
                    className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-[#E50914] text-white'
                        : opt.isHindiFocused
                          ? 'bg-[#E50914]/15 hover:bg-[#E50914]/25 text-red-200 border border-[#E50914]/35'
                          : 'bg-white/6 hover:bg-white/12 text-zinc-200 border border-white/10'
                    }`}
                  >
                    {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
          {providerServerNote && (
            <p className="text-[11px] text-zinc-400 leading-relaxed">{providerServerNote}</p>
          )}
        </div>
      )}

      {/* Multi-audio tracks inside the active stream */}
      {hasMultipleAudios && (
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200 whitespace-nowrap shrink-0 sm:min-w-[140px]">
            <Volume2 className="w-3.5 h-3.5 text-[#E50914]" />
            <span>Audio Tracks</span>
          </div>
          <div
            data-tv-row="audio-tracks"
            className="flex items-center gap-2 overflow-x-auto no-scrollbar py-2.5 px-2 -mx-2"
          >
            {audios.map((track) => {
              const active = isMatchingValue(activeAudioValue, track.value);
              return (
                <button
                  key={`audio-${String(track.value)}-${track.label}`}
                  type="button"
                  onClick={() => onSelectAudio(track.value)}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-[#E50914] text-white'
                      : 'bg-white/6 hover:bg-white/12 text-zinc-200 border border-white/10'
                  }`}
                >
                  {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                  <span>{track.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Subtitles / CC options when exposed by documented provider API */}
      {hasSubtitles && remoteControls && onSelectSubtitle && (
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200 whitespace-nowrap shrink-0 sm:min-w-[140px]">
            <Captions className="w-3.5 h-3.5 text-[#E50914]" />
            <span>Subtitles (CC)</span>
          </div>
          <div
            data-tv-row="subtitle-tracks"
            className="flex items-center gap-2 overflow-x-auto no-scrollbar py-2.5 px-2 -mx-2"
          >
            {remoteControls.subtitles.map((sub) => {
              const active = isMatchingValue(remoteControls.activeSubtitleValue, sub.value);
              return (
                <button
                  key={`sub-${String(sub.value)}-${sub.label}`}
                  type="button"
                  onClick={() => onSelectSubtitle(sub.value)}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-[#E50914] text-white'
                      : 'bg-white/6 hover:bg-white/12 text-zinc-200 border border-white/10'
                  }`}
                >
                  {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                  <span>{sub.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Video Quality options when exposed by documented provider API */}
      {hasQualities && remoteControls && onSelectQuality && (
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200 whitespace-nowrap shrink-0 sm:min-w-[140px]">
            <Gauge className="w-3.5 h-3.5 text-[#E50914]" />
            <span>Quality</span>
          </div>
          <div
            data-tv-row="quality-options"
            className="flex items-center gap-2 overflow-x-auto no-scrollbar py-2.5 px-2 -mx-2"
          >
            {remoteControls.qualities.map((q) => {
              const active = isMatchingValue(remoteControls.activeQualityValue, q.value);
              return (
                <button
                  key={`quality-${String(q.value)}-${q.label}`}
                  type="button"
                  onClick={() => onSelectQuality(q.value)}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-[#E50914] text-white'
                      : 'bg-white/6 hover:bg-white/12 text-zinc-200 border border-white/10'
                  }`}
                >
                  {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                  <span>{q.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Separate dubbed / language video sources exposed by the provider */}
      {hasMultipleSources && (
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200 whitespace-nowrap shrink-0 sm:min-w-[140px]">
            <Layers className="w-3.5 h-3.5 text-[#E50914]" />
            <span>Language / Versions</span>
          </div>
          <div
            data-tv-row="source-versions"
            className="flex items-center gap-2 overflow-x-auto no-scrollbar py-2.5 px-2 -mx-2"
          >
            {sources.map((src) => {
              const active = isMatchingValue(activeSourceValue, src.value);
              return (
                <button
                  key={`source-${String(src.value)}-${src.label}`}
                  type="button"
                  onClick={() => onSelectSource(src.value)}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-[#E50914] text-white'
                      : 'bg-white/6 hover:bg-white/12 text-zinc-200 border border-white/10'
                  }`}
                >
                  {active ? (
                    <Check className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <Disc className="w-3 h-3 text-zinc-400 shrink-0" />
                  )}
                  <span>{src.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Mirror Servers exposed by VidRift */}
      {hasMultipleServers && (
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-300 whitespace-nowrap shrink-0 sm:min-w-[140px]">
            <Server className="w-3.5 h-3.5 text-zinc-400" />
            <span>{providerName} Mirrors</span>
          </div>
          <div
            data-tv-row="mirror-servers"
            className="flex items-center gap-2 overflow-x-auto no-scrollbar py-2.5 px-2 -mx-2"
          >
            {usableServers.map((srv) => {
              const active = isMatchingValue(activeServerValue, srv.value);
              return (
                <button
                  key={`server-${String(srv.value)}-${srv.label}`}
                  type="button"
                  onClick={() => onSelectServer(srv.value)}
                  className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-white/18 text-white border border-white/30'
                      : 'bg-white/5 hover:bg-white/10 text-zinc-300 border border-white/8'
                  }`}
                >
                  {active && <Check className="w-3 h-3 text-[#E50914] shrink-0" />}
                  <span>{srv.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
