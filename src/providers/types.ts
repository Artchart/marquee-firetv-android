import type { MediaType } from '../types/media';

export type ProviderId =
  | 'vidlink'
  | 'vidsrc'
  | 'vidscene'
  | 'vidspark'
  | 'bingeapi'
  | 'vidrift'
  | 'ollyembed'
  | 'vidsrcpk'
  | 'embedwave'
  | '2embed'
  | 'viduki'
  | 'vidcore'
  | 'smashystream'
  | 'cinesrc'
  | 'videasy'
  | 'vidfast'
  | 'vidnest'
  | 'mapple'
  | 'vidzee'
  | 'vidsrc-sh'
  | 'vidora';

export type ProviderAvailabilityStatus = 'enabled' | 'disabled';

export interface ProviderAudioCapabilities {
  hasNativeAudioMenu: boolean;
  exposesAudioTracksApi: boolean;
  exposesSeparateSourcesApi: boolean;
  supportsResumeOnSwitch: boolean;
}

export interface ProviderServerOption {
  value: string;
  label: string;
  /** Shown to everyone after "Option 2 · ", e.g. Hindi, 4K (the label is only shown to the owner) */
  hint?: string;
  isHindiFocused?: boolean;
}

export interface ProviderResolveOptions {
  server?: string;
}

export interface ProviderEmbedConfig {
  allow: string;
  allowFullScreen: boolean;
  referrerPolicy: 'origin' | 'no-referrer' | 'strict-origin-when-cross-origin';
}

export interface ProviderResolveResult {
  ok: true;
  url: string;
}

export interface ProviderResolveError {
  ok: false;
  error: string;
}

export type ProviderUrlResolution = ProviderResolveResult | ProviderResolveError;

export interface VideoProviderAdapter {
  id: ProviderId;
  name: string;
  enabled: boolean;
  status: ProviderAvailabilityStatus;
  statusLabel: string;
  supportedTypes: readonly MediaType[];
  allowedOrigin: string | null;
  supportsProgressTracking: boolean;
  audioCapabilities: ProviderAudioCapabilities;
  serverOptions?: readonly ProviderServerOption[];
  defaultServerOption?: string;
  serverNote?: string;
  embedConfig: ProviderEmbedConfig;
  resolveMovieUrl: (tmdbId: number, options?: ProviderResolveOptions) => ProviderUrlResolution;
  resolveTvUrl: (
    tmdbId: number,
    season: number,
    episode: number,
    options?: ProviderResolveOptions
  ) => ProviderUrlResolution;
}
