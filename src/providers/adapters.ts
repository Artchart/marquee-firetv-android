import type { ProviderId, ProviderUrlResolution, VideoProviderAdapter } from './types';

export const DEFAULT_PROVIDER_ID: ProviderId = 'vidlink';

const DEFAULT_EMBED_CONFIG = {
  allow: 'autoplay; fullscreen; encrypted-media; picture-in-picture',
  allowFullScreen: true,
  referrerPolicy: 'strict-origin-when-cross-origin' as const,
};

function isValidPositiveInt(value: number, allowZero = false): boolean {
  return Number.isSafeInteger(value) && (allowZero ? value >= 0 : value >= 1);
}

function validateApprovedUrl(rawUrl: string, expectedOrigin: string): ProviderUrlResolution {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' || parsed.origin !== expectedOrigin) {
      return { ok: false, error: 'Resolved URL does not match the approved provider origin.' };
    }
    return { ok: true, url: parsed.toString() };
  } catch {
    return { ok: false, error: 'Invalid provider playback URL.' };
  }
}

const vidlinkAdapter: VideoProviderAdapter = {
  id: 'vidlink',
  name: 'VidLink',
  enabled: true,
  status: 'enabled',
  statusLabel: 'Active · Progress sync',
  supportedTypes: ['movie', 'tv'],
  allowedOrigin: 'https://vidlink.pro',
  supportsProgressTracking: true,
  audioCapabilities: {
    hasNativeAudioMenu: true,
    exposesAudioTracksApi: false,
    exposesSeparateSourcesApi: false,
    supportsResumeOnSwitch: false,
  },
  embedConfig: DEFAULT_EMBED_CONFIG,
  resolveMovieUrl: (tmdbId) => {
    if (!isValidPositiveInt(tmdbId)) {
      return { ok: false, error: 'Invalid TMDB movie ID.' };
    }
    return validateApprovedUrl(`https://vidlink.pro/movie/${tmdbId}`, 'https://vidlink.pro');
  },
  resolveTvUrl: (tmdbId, season, episode) => {
    if (!isValidPositiveInt(tmdbId) || !isValidPositiveInt(season, true) || !isValidPositiveInt(episode, true)) {
      return { ok: false, error: 'Invalid TMDB TV show, season, or episode number.' };
    }
    return validateApprovedUrl(
      `https://vidlink.pro/tv/${tmdbId}/${season}/${episode}`,
      'https://vidlink.pro'
    );
  },
};

const vidsrcAdapter: VideoProviderAdapter = {
  id: 'vidsrc',
  name: 'VidSrc',
  enabled: true,
  status: 'enabled',
  statusLabel: 'Active',
  supportedTypes: ['movie', 'tv'],
  allowedOrigin: 'https://vidsrc.to',
  supportsProgressTracking: false,
  audioCapabilities: {
    hasNativeAudioMenu: true,
    exposesAudioTracksApi: false,
    exposesSeparateSourcesApi: false,
    supportsResumeOnSwitch: false,
  },
  embedConfig: DEFAULT_EMBED_CONFIG,
  resolveMovieUrl: (tmdbId) => {
    if (!isValidPositiveInt(tmdbId)) {
      return { ok: false, error: 'Invalid TMDB movie ID.' };
    }
    return validateApprovedUrl(`https://vidsrc.to/embed/movie/${tmdbId}`, 'https://vidsrc.to');
  },
  resolveTvUrl: (tmdbId, season, episode) => {
    if (!isValidPositiveInt(tmdbId) || !isValidPositiveInt(season) || !isValidPositiveInt(episode)) {
      return { ok: false, error: 'VidSrc requires valid positive season and episode numbers.' };
    }
    return validateApprovedUrl(
      `https://vidsrc.to/embed/tv/${tmdbId}/${season}/${episode}`,
      'https://vidsrc.to'
    );
  },
};

const bingeapiAdapter: VideoProviderAdapter = {
  id: 'bingeapi',
  name: 'BingeAPI',
  enabled: true,
  status: 'enabled',
  statusLabel: 'Active · Progress sync',
  supportedTypes: ['movie', 'tv'],
  allowedOrigin: 'https://bingeapi.st',
  supportsProgressTracking: true,
  audioCapabilities: {
    hasNativeAudioMenu: true,
    exposesAudioTracksApi: false,
    exposesSeparateSourcesApi: false,
    supportsResumeOnSwitch: false,
  },
  embedConfig: DEFAULT_EMBED_CONFIG,
  resolveMovieUrl: (tmdbId) => {
    if (!isValidPositiveInt(tmdbId)) {
      return { ok: false, error: 'Invalid TMDB movie ID.' };
    }
    return validateApprovedUrl(`https://bingeapi.st/embed/movie/${tmdbId}`, 'https://bingeapi.st');
  },
  resolveTvUrl: (tmdbId, season, episode) => {
    if (!isValidPositiveInt(tmdbId) || !isValidPositiveInt(season) || !isValidPositiveInt(episode)) {
      return {
        ok: false,
        error: 'BingeAPI supports regular seasons starting at Season 1, Episode 1 (Specials/Season 0 are not supported).',
      };
    }
    return validateApprovedUrl(
      `https://bingeapi.st/embed/tv/${tmdbId}/${season}/${episode}`,
      'https://bingeapi.st'
    );
  },
};

const vidriftAdapter: VideoProviderAdapter = {
  id: 'vidrift',
  name: 'VidRift',
  enabled: true,
  status: 'enabled',
  statusLabel: 'Active · Audio & Sources',
  supportedTypes: ['movie', 'tv'],
  allowedOrigin: 'https://embed.vidrift.net',
  supportsProgressTracking: true,
  audioCapabilities: {
    hasNativeAudioMenu: true,
    exposesAudioTracksApi: true,
    exposesSeparateSourcesApi: true,
    supportsResumeOnSwitch: true,
  },
  embedConfig: DEFAULT_EMBED_CONFIG,
  resolveMovieUrl: (tmdbId) => {
    if (!isValidPositiveInt(tmdbId)) {
      return { ok: false, error: 'Invalid TMDB movie ID.' };
    }
    return validateApprovedUrl(
      `https://embed.vidrift.net/embed/movie/${tmdbId}`,
      'https://embed.vidrift.net'
    );
  },
  resolveTvUrl: (tmdbId, season, episode) => {
    if (!isValidPositiveInt(tmdbId) || !isValidPositiveInt(season) || !isValidPositiveInt(episode)) {
      return { ok: false, error: 'VidRift requires valid positive season and episode numbers.' };
    }
    return validateApprovedUrl(
      `https://embed.vidrift.net/embed/tv/${tmdbId}/${season}/${episode}`,
      'https://embed.vidrift.net'
    );
  },
};

const vidsceneAdapter: VideoProviderAdapter = {
  id: 'vidscene',
  name: 'VidScene',
  enabled: false,
  status: 'disabled',
  statusLabel: 'Not configured',
  supportedTypes: [],
  allowedOrigin: null,
  supportsProgressTracking: false,
  audioCapabilities: {
    hasNativeAudioMenu: false,
    exposesAudioTracksApi: false,
    exposesSeparateSourcesApi: false,
    supportsResumeOnSwitch: false,
  },
  embedConfig: DEFAULT_EMBED_CONFIG,
  resolveMovieUrl: () => ({
    ok: false,
    error: 'VidScene is not configured because no official public embed documentation or endpoint could be verified.',
  }),
  resolveTvUrl: () => ({
    ok: false,
    error: 'VidScene is not configured because no official public embed documentation or endpoint could be verified.',
  }),
};

const vidsparkAdapter: VideoProviderAdapter = {
  id: 'vidspark',
  name: 'VidSpark',
  enabled: false,
  status: 'disabled',
  statusLabel: 'Not configured',
  supportedTypes: [],
  allowedOrigin: null,
  supportsProgressTracking: false,
  audioCapabilities: {
    hasNativeAudioMenu: false,
    exposesAudioTracksApi: false,
    exposesSeparateSourcesApi: false,
    supportsResumeOnSwitch: false,
  },
  embedConfig: DEFAULT_EMBED_CONFIG,
  resolveMovieUrl: () => ({
    ok: false,
    error: 'VidSpark is not configured because its embed service domain (vidspark.to) is offline/discontinued.',
  }),
  resolveTvUrl: () => ({
    ok: false,
    error: 'VidSpark is not configured because its embed service domain (vidspark.to) is offline/discontinued.',
  }),
};

const OLLYEMBED_SERVERS = [
  { value: 'Hindi', label: 'Hindi (Dual Audio)', hint: 'Hindi', isHindiFocused: true },
  { value: '1', label: 'Server 1' },
  { value: '2', label: 'Server 2' },
  { value: '3', label: 'Server 3' },
  { value: '4', label: 'Server 4' },
  { value: '5', label: 'Server 5' },
  { value: '6', label: 'Server 6' },
  { value: '7', label: 'Server 7' },
  { value: '8', label: 'Server 8' },
  { value: '9', label: 'Server 9' },
  { value: '10', label: 'Server 10' },
  { value: '11', label: 'Server 11' },
  { value: '12', label: 'Server 12' },
] as const;

const ollyembedAdapter: VideoProviderAdapter = {
  id: 'ollyembed',
  name: 'OllyEmbed',
  enabled: true,
  status: 'enabled',
  statusLabel: 'Active · Hindi server',
  supportedTypes: ['movie', 'tv'],
  allowedOrigin: 'https://ollyembed.pages.dev',
  supportsProgressTracking: false,
  audioCapabilities: {
    hasNativeAudioMenu: false,
    exposesAudioTracksApi: false,
    exposesSeparateSourcesApi: true,
    supportsResumeOnSwitch: false,
  },
  serverOptions: OLLYEMBED_SERVERS,
  defaultServerOption: 'Hindi',
  serverNote:
    'OllyEmbed strips internal settings inside iframes and routes servers via ?server=Hindi or ?server=1–12. Hindi availability depends on the title.',
  embedConfig: DEFAULT_EMBED_CONFIG,
  resolveMovieUrl: (tmdbId, options) => {
    if (!isValidPositiveInt(tmdbId)) {
      return { ok: false, error: 'Invalid TMDB movie ID.' };
    }
    const url = new URL(`https://ollyembed.pages.dev/movie/${tmdbId}`);
    const selected = options?.server;
    const validServer = OLLYEMBED_SERVERS.find((s) => s.value === selected)?.value ?? 'Hindi';
    url.searchParams.set('server', validServer);
    return validateApprovedUrl(url.toString(), 'https://ollyembed.pages.dev');
  },
  resolveTvUrl: (tmdbId, season, episode, options) => {
    if (!isValidPositiveInt(tmdbId) || !isValidPositiveInt(season) || !isValidPositiveInt(episode)) {
      return { ok: false, error: 'OllyEmbed requires valid positive season and episode numbers.' };
    }
    const url = new URL(`https://ollyembed.pages.dev/tv/${tmdbId}/${season}/${episode}`);
    const selected = options?.server;
    const validServer = OLLYEMBED_SERVERS.find((s) => s.value === selected)?.value ?? 'Hindi';
    url.searchParams.set('server', validServer);
    return validateApprovedUrl(url.toString(), 'https://ollyembed.pages.dev');
  },
};

const VIDSRCPK_SOURCES = [
  { value: 'auto', label: 'Primary (English / Auto)', hint: 'English' },
  { value: 'netmirror', label: 'Backup (Dubbed)', hint: 'Dubbed', isHindiFocused: true },
  { value: 'vidlink', label: 'Alt Mirror' },
] as const;

const vidsrcpkAdapter: VideoProviderAdapter = {
  id: 'vidsrcpk',
  name: 'VidSrc Multi',
  enabled: true,
  status: 'enabled',
  statusLabel: 'Active · Dubbed & Audio',
  supportedTypes: ['movie', 'tv'],
  allowedOrigin: 'https://embed.vidsrc.pk',
  supportsProgressTracking: false,
  audioCapabilities: {
    hasNativeAudioMenu: true,
    exposesAudioTracksApi: false,
    exposesSeparateSourcesApi: true,
    supportsResumeOnSwitch: false,
  },
  serverOptions: VIDSRCPK_SOURCES,
  defaultServerOption: 'auto',
  serverNote:
    'Switch between Primary and Backup (Dubbed) via ?p=, or open the player’s own settings menu for embedded audio tracks when available.',
  embedConfig: DEFAULT_EMBED_CONFIG,
  resolveMovieUrl: (tmdbId, options) => {
    if (!isValidPositiveInt(tmdbId)) {
      return { ok: false, error: 'Invalid TMDB movie ID.' };
    }
    const url = new URL(`https://embed.vidsrc.pk/movies/${tmdbId}`);
    const selected = options?.server;
    if (selected && selected !== 'auto' && VIDSRCPK_SOURCES.some((s) => s.value === selected)) {
      url.searchParams.set('p', selected);
    }
    return validateApprovedUrl(url.toString(), 'https://embed.vidsrc.pk');
  },
  resolveTvUrl: (tmdbId, season, episode, options) => {
    if (!isValidPositiveInt(tmdbId) || !isValidPositiveInt(season) || !isValidPositiveInt(episode)) {
      return { ok: false, error: 'VidSrc Multi requires valid positive season and episode numbers.' };
    }
    const url = new URL(`https://embed.vidsrc.pk/tv/${tmdbId}/${season}/${episode}`);
    const selected = options?.server;
    if (selected && selected !== 'auto' && VIDSRCPK_SOURCES.some((s) => s.value === selected)) {
      url.searchParams.set('p', selected);
    }
    return validateApprovedUrl(url.toString(), 'https://embed.vidsrc.pk');
  },
};

const EMBEDWAVE_SERVERS = [
  { value: 'nxsha', label: 'Multi HD (Default)', hint: 'HD' },
  { value: 'cinesrc', label: 'Cinesrc' },
  { value: 'videasy', label: 'Videasy 4K', hint: '4K' },
] as const;

const embedwaveAdapter: VideoProviderAdapter = {
  id: 'embedwave',
  name: 'EmbedWave',
  enabled: true,
  status: 'enabled',
  statusLabel: 'Active · Multi-server',
  supportedTypes: ['movie', 'tv'],
  allowedOrigin: 'https://embedwave.cc',
  supportsProgressTracking: false,
  audioCapabilities: {
    hasNativeAudioMenu: true,
    exposesAudioTracksApi: false,
    exposesSeparateSourcesApi: false,
    supportsResumeOnSwitch: false,
  },
  serverOptions: EMBEDWAVE_SERVERS,
  defaultServerOption: 'nxsha',
  serverNote:
    'EmbedWave provides Multi HD (nxsha), Cinesrc, and Videasy 4K backends without a dedicated Hindi parameter; spoken audio depends on the stream.',
  embedConfig: DEFAULT_EMBED_CONFIG,
  resolveMovieUrl: (tmdbId, options) => {
    if (!isValidPositiveInt(tmdbId)) {
      return { ok: false, error: 'Invalid TMDB movie ID.' };
    }
    const url = new URL(`https://embedwave.cc/embed/movie/${tmdbId}`);
    const selected = options?.server;
    if (selected && selected !== 'nxsha' && EMBEDWAVE_SERVERS.some((s) => s.value === selected)) {
      url.searchParams.set('server', selected);
    }
    return validateApprovedUrl(url.toString(), 'https://embedwave.cc');
  },
  resolveTvUrl: (tmdbId, season, episode, options) => {
    if (!isValidPositiveInt(tmdbId) || !isValidPositiveInt(season) || !isValidPositiveInt(episode)) {
      return { ok: false, error: 'EmbedWave requires valid positive season and episode numbers.' };
    }
    const url = new URL(`https://embedwave.cc/embed/tv/${tmdbId}/${season}/${episode}`);
    const selected = options?.server;
    if (selected && selected !== 'nxsha' && EMBEDWAVE_SERVERS.some((s) => s.value === selected)) {
      url.searchParams.set('server', selected);
    }
    return validateApprovedUrl(url.toString(), 'https://embedwave.cc');
  },
};

const twoEmbedAdapter: VideoProviderAdapter = {
  id: '2embed',
  name: '2Embed',
  enabled: true,
  status: 'enabled',
  statusLabel: 'Active',
  supportedTypes: ['movie', 'tv'],
  allowedOrigin: 'https://www.2embed.cc',
  supportsProgressTracking: false,
  audioCapabilities: {
    hasNativeAudioMenu: true,
    exposesAudioTracksApi: false,
    exposesSeparateSourcesApi: false,
    supportsResumeOnSwitch: false,
  },
  embedConfig: DEFAULT_EMBED_CONFIG,
  resolveMovieUrl: (tmdbId) => {
    if (!isValidPositiveInt(tmdbId)) {
      return { ok: false, error: 'Invalid TMDB movie ID.' };
    }
    return validateApprovedUrl(`https://www.2embed.cc/embed/${tmdbId}`, 'https://www.2embed.cc');
  },
  resolveTvUrl: (tmdbId, season, episode) => {
    if (!isValidPositiveInt(tmdbId) || !isValidPositiveInt(season) || !isValidPositiveInt(episode)) {
      return { ok: false, error: '2Embed requires valid positive season and episode numbers.' };
    }
    return validateApprovedUrl(
      `https://www.2embed.cc/embedtv/${tmdbId}&s=${season}&e=${episode}`,
      'https://www.2embed.cc'
    );
  },
};

const VIDUKI_SERVERS = [
  { value: '1', label: 'API 1 · Multi Server' },
  { value: '2', label: 'API 2 · Multi-Language (Hindi)', hint: 'Hindi', isHindiFocused: true },
  { value: '3', label: 'API 3 · Multi Embeds' },
  { value: '4', label: 'API 4 · Premium Embeds' },
] as const;

const vidukiAdapter: VideoProviderAdapter = {
  id: 'viduki',
  name: 'Viduki',
  enabled: true,
  status: 'enabled',
  statusLabel: 'Active · Progress sync',
  supportedTypes: ['movie', 'tv'],
  allowedOrigin: 'https://www.viduki.net',
  supportsProgressTracking: true,
  audioCapabilities: {
    hasNativeAudioMenu: true,
    exposesAudioTracksApi: false,
    exposesSeparateSourcesApi: true,
    supportsResumeOnSwitch: false,
  },
  serverOptions: VIDUKI_SERVERS,
  defaultServerOption: '1',
  serverNote:
    'API 1 auto-cascades across Viduki servers (including Hindi-tagged Chris, Wesker, and Grace inside the player). API 2 exposes separate dubbed streams when available (subject to CDN/VPN checks). Audio tracks and in-player servers are switched inside Viduki.',
  embedConfig: DEFAULT_EMBED_CONFIG,
  resolveMovieUrl: (tmdbId, options) => {
    if (!isValidPositiveInt(tmdbId)) {
      return { ok: false, error: 'Invalid TMDB movie ID.' };
    }
    const selected = options?.server;
    const validServer = VIDUKI_SERVERS.find((s) => s.value === selected)?.value ?? '1';
    return validateApprovedUrl(
      `https://www.viduki.net/${validServer}/movie/${tmdbId}`,
      'https://www.viduki.net'
    );
  },
  resolveTvUrl: (tmdbId, season, episode, options) => {
    if (!isValidPositiveInt(tmdbId) || !isValidPositiveInt(season) || !isValidPositiveInt(episode)) {
      return { ok: false, error: 'Viduki requires valid positive season and episode numbers.' };
    }
    const selected = options?.server;
    const validServer = VIDUKI_SERVERS.find((s) => s.value === selected)?.value ?? '1';
    return validateApprovedUrl(
      `https://www.viduki.net/${validServer}/tv/${tmdbId}/${season}/${episode}`,
      'https://www.viduki.net'
    );
  },
};

const vidcoreAdapter: VideoProviderAdapter = {
  id: 'vidcore',
  name: 'VidCore',
  enabled: true,
  status: 'enabled',
  statusLabel: 'Active',
  supportedTypes: ['movie', 'tv'],
  allowedOrigin: 'https://vidcore.org',
  supportsProgressTracking: false,
  audioCapabilities: {
    hasNativeAudioMenu: true,
    exposesAudioTracksApi: false,
    exposesSeparateSourcesApi: false,
    supportsResumeOnSwitch: false,
  },
  embedConfig: DEFAULT_EMBED_CONFIG,
  resolveMovieUrl: (tmdbId) => {
    if (!isValidPositiveInt(tmdbId)) {
      return { ok: false, error: 'Invalid TMDB movie ID.' };
    }
    return validateApprovedUrl(
      `https://vidcore.org/embed/movie/${tmdbId}`,
      'https://vidcore.org'
    );
  },
  resolveTvUrl: (tmdbId, season, episode) => {
    if (!isValidPositiveInt(tmdbId) || !isValidPositiveInt(season) || !isValidPositiveInt(episode)) {
      return { ok: false, error: 'VidCore requires valid positive season and episode numbers.' };
    }
    return validateApprovedUrl(
      `https://vidcore.org/embed/tv/${tmdbId}/${season}/${episode}`,
      'https://vidcore.org'
    );
  },
};

const smashystreamAdapter: VideoProviderAdapter = {
  id: 'smashystream',
  name: 'SmashyStream',
  enabled: true,
  status: 'enabled',
  statusLabel: 'Active',
  supportedTypes: ['movie', 'tv'],
  allowedOrigin: 'https://embed.smashystream.com',
  supportsProgressTracking: false,
  audioCapabilities: {
    hasNativeAudioMenu: true,
    exposesAudioTracksApi: false,
    exposesSeparateSourcesApi: false,
    supportsResumeOnSwitch: false,
  },
  embedConfig: DEFAULT_EMBED_CONFIG,
  resolveMovieUrl: (tmdbId) => {
    if (!isValidPositiveInt(tmdbId)) {
      return { ok: false, error: 'Invalid TMDB movie ID.' };
    }
    return validateApprovedUrl(
      `https://embed.smashystream.com/playere.php?tmdb=${tmdbId}`,
      'https://embed.smashystream.com'
    );
  },
  resolveTvUrl: (tmdbId, season, episode) => {
    if (!isValidPositiveInt(tmdbId) || !isValidPositiveInt(season) || !isValidPositiveInt(episode)) {
      return { ok: false, error: 'SmashyStream requires valid positive season and episode numbers.' };
    }
    return validateApprovedUrl(
      `https://embed.smashystream.com/playere.php?tmdb=${tmdbId}&season=${season}&episode=${episode}`,
      'https://embed.smashystream.com'
    );
  },
};

const cinesrcAdapter: VideoProviderAdapter = {
  id: 'cinesrc',
  name: 'CineSrc',
  enabled: true,
  status: 'enabled',
  statusLabel: 'Active',
  supportedTypes: ['movie', 'tv'],
  allowedOrigin: 'https://cinesrc.st',
  supportsProgressTracking: false,
  audioCapabilities: {
    hasNativeAudioMenu: true,
    exposesAudioTracksApi: false,
    exposesSeparateSourcesApi: false,
    supportsResumeOnSwitch: false,
  },
  embedConfig: DEFAULT_EMBED_CONFIG,
  resolveMovieUrl: (tmdbId) => {
    if (!isValidPositiveInt(tmdbId)) {
      return { ok: false, error: 'Invalid TMDB movie ID.' };
    }
    return validateApprovedUrl(
      `https://cinesrc.st/embed/movie/${tmdbId}`,
      'https://cinesrc.st'
    );
  },
  resolveTvUrl: (tmdbId, season, episode) => {
    if (!isValidPositiveInt(tmdbId) || !isValidPositiveInt(season) || !isValidPositiveInt(episode)) {
      return { ok: false, error: 'CineSrc requires valid positive season and episode numbers.' };
    }
    return validateApprovedUrl(
      `https://cinesrc.st/embed/tv/${tmdbId}?s=${season}&e=${episode}`,
      'https://cinesrc.st'
    );
  },
};

const videasyAdapter: VideoProviderAdapter = {
  id: 'videasy',
  name: 'Videasy',
  enabled: true,
  status: 'enabled',
  statusLabel: 'Active',
  supportedTypes: ['movie', 'tv'],
  allowedOrigin: 'https://videasy.xyz',
  supportsProgressTracking: false,
  audioCapabilities: {
    hasNativeAudioMenu: true,
    exposesAudioTracksApi: false,
    exposesSeparateSourcesApi: false,
    supportsResumeOnSwitch: false,
  },
  embedConfig: DEFAULT_EMBED_CONFIG,
  resolveMovieUrl: (tmdbId) => {
    if (!isValidPositiveInt(tmdbId)) {
      return { ok: false, error: 'Invalid TMDB movie ID.' };
    }
    return validateApprovedUrl(
      `https://videasy.xyz/embed/movie/${tmdbId}`,
      'https://videasy.xyz'
    );
  },
  resolveTvUrl: (tmdbId, season, episode) => {
    if (!isValidPositiveInt(tmdbId) || !isValidPositiveInt(season) || !isValidPositiveInt(episode)) {
      return { ok: false, error: 'Videasy requires valid positive season and episode numbers.' };
    }
    return validateApprovedUrl(
      `https://videasy.xyz/embed/tv/${tmdbId}/${season}/${episode}`,
      'https://videasy.xyz'
    );
  },
};

const vidfastAdapter: VideoProviderAdapter = {
  id: 'vidfast',
  name: 'VidFast',
  enabled: true,
  status: 'enabled',
  statusLabel: 'Active',
  supportedTypes: ['movie', 'tv'],
  allowedOrigin: 'https://vidfast.vc',
  supportsProgressTracking: false,
  audioCapabilities: {
    hasNativeAudioMenu: true,
    exposesAudioTracksApi: false,
    exposesSeparateSourcesApi: false,
    supportsResumeOnSwitch: false,
  },
  embedConfig: DEFAULT_EMBED_CONFIG,
  resolveMovieUrl: (tmdbId) => {
    if (!isValidPositiveInt(tmdbId)) {
      return { ok: false, error: 'Invalid TMDB movie ID.' };
    }
    return validateApprovedUrl(
      `https://vidfast.vc/movie/${tmdbId}`,
      'https://vidfast.vc'
    );
  },
  resolveTvUrl: (tmdbId, season, episode) => {
    if (!isValidPositiveInt(tmdbId) || !isValidPositiveInt(season) || !isValidPositiveInt(episode)) {
      return { ok: false, error: 'VidFast requires valid positive season and episode numbers.' };
    }
    return validateApprovedUrl(
      `https://vidfast.vc/tv/${tmdbId}/${season}/${episode}`,
      'https://vidfast.vc'
    );
  },
};

const vidnestAdapter: VideoProviderAdapter = {
  id: 'vidnest',
  name: 'VidNest',
  enabled: true,
  status: 'enabled',
  statusLabel: 'Active',
  supportedTypes: ['movie', 'tv'],
  allowedOrigin: 'https://vidnest.fun',
  supportsProgressTracking: false,
  audioCapabilities: {
    hasNativeAudioMenu: true,
    exposesAudioTracksApi: false,
    exposesSeparateSourcesApi: false,
    supportsResumeOnSwitch: false,
  },
  embedConfig: DEFAULT_EMBED_CONFIG,
  resolveMovieUrl: (tmdbId) => {
    if (!isValidPositiveInt(tmdbId)) {
      return { ok: false, error: 'Invalid TMDB movie ID.' };
    }
    return validateApprovedUrl(
      `https://vidnest.fun/movie/${tmdbId}`,
      'https://vidnest.fun'
    );
  },
  resolveTvUrl: (tmdbId, season, episode) => {
    if (!isValidPositiveInt(tmdbId) || !isValidPositiveInt(season) || !isValidPositiveInt(episode)) {
      return { ok: false, error: 'VidNest requires valid positive season and episode numbers.' };
    }
    return validateApprovedUrl(
      `https://vidnest.fun/tv/${tmdbId}/${season}/${episode}`,
      'https://vidnest.fun'
    );
  },
};

const mappleAdapter: VideoProviderAdapter = {
  id: 'mapple',
  name: 'Mapple',
  enabled: true,
  status: 'enabled',
  statusLabel: 'Active',
  supportedTypes: ['movie', 'tv'],
  allowedOrigin: 'https://mapple.fun',
  supportsProgressTracking: false,
  audioCapabilities: {
    hasNativeAudioMenu: true,
    exposesAudioTracksApi: false,
    exposesSeparateSourcesApi: false,
    supportsResumeOnSwitch: false,
  },
  embedConfig: DEFAULT_EMBED_CONFIG,
  resolveMovieUrl: (tmdbId) => {
    if (!isValidPositiveInt(tmdbId)) {
      return { ok: false, error: 'Invalid TMDB movie ID.' };
    }
    return validateApprovedUrl(
      `https://mapple.fun/watch/movie/${tmdbId}`,
      'https://mapple.fun'
    );
  },
  resolveTvUrl: (tmdbId, season, episode) => {
    if (!isValidPositiveInt(tmdbId) || !isValidPositiveInt(season) || !isValidPositiveInt(episode)) {
      return { ok: false, error: 'Mapple requires valid positive season and episode numbers.' };
    }
    return validateApprovedUrl(
      `https://mapple.fun/watch/tv/${tmdbId}-${season}-${episode}`,
      'https://mapple.fun'
    );
  },
};

const vidzeeAdapter: VideoProviderAdapter = {
  id: 'vidzee',
  name: 'Vidzee',
  enabled: true,
  status: 'enabled',
  statusLabel: 'Active',
  supportedTypes: ['movie', 'tv'],
  allowedOrigin: 'https://vidzee.site',
  supportsProgressTracking: false,
  audioCapabilities: {
    hasNativeAudioMenu: true,
    exposesAudioTracksApi: false,
    exposesSeparateSourcesApi: false,
    supportsResumeOnSwitch: false,
  },
  embedConfig: DEFAULT_EMBED_CONFIG,
  resolveMovieUrl: (tmdbId) => {
    if (!isValidPositiveInt(tmdbId)) {
      return { ok: false, error: 'Invalid TMDB movie ID.' };
    }
    return validateApprovedUrl(
      `https://vidzee.site/embed/movie/${tmdbId}`,
      'https://vidzee.site'
    );
  },
  resolveTvUrl: (tmdbId, season, episode) => {
    if (!isValidPositiveInt(tmdbId) || !isValidPositiveInt(season) || !isValidPositiveInt(episode)) {
      return { ok: false, error: 'Vidzee requires valid positive season and episode numbers.' };
    }
    return validateApprovedUrl(
      `https://vidzee.site/embed/tv/${tmdbId}/${season}/${episode}`,
      'https://vidzee.site'
    );
  },
};

const vidsrcShAdapter: VideoProviderAdapter = {
  id: 'vidsrc-sh',
  name: 'VidSrc.sh',
  enabled: true,
  status: 'enabled',
  statusLabel: 'Active',
  supportedTypes: ['movie', 'tv'],
  allowedOrigin: 'https://vidsrc.sh',
  supportsProgressTracking: false,
  audioCapabilities: {
    hasNativeAudioMenu: true,
    exposesAudioTracksApi: false,
    exposesSeparateSourcesApi: false,
    supportsResumeOnSwitch: false,
  },
  embedConfig: DEFAULT_EMBED_CONFIG,
  resolveMovieUrl: (tmdbId) => {
    if (!isValidPositiveInt(tmdbId)) {
      return { ok: false, error: 'Invalid TMDB movie ID.' };
    }
    return validateApprovedUrl(
      `https://vidsrc.sh/embed/movie?tmdb=${tmdbId}`,
      'https://vidsrc.sh'
    );
  },
  resolveTvUrl: (tmdbId, season, episode) => {
    if (!isValidPositiveInt(tmdbId) || !isValidPositiveInt(season) || !isValidPositiveInt(episode)) {
      return { ok: false, error: 'VidSrc.sh requires valid positive season and episode numbers.' };
    }
    return validateApprovedUrl(
      `https://vidsrc.sh/embed/tv?tmdb=${tmdbId}&season=${season}&episode=${episode}`,
      'https://vidsrc.sh'
    );
  },
};

const vidoraAdapter: VideoProviderAdapter = {
  id: 'vidora',
  name: 'Vidora',
  enabled: true,
  status: 'enabled',
  statusLabel: 'Active',
  supportedTypes: ['movie', 'tv'],
  allowedOrigin: 'https://vidora.ac',
  supportsProgressTracking: false,
  audioCapabilities: {
    hasNativeAudioMenu: true,
    exposesAudioTracksApi: false,
    exposesSeparateSourcesApi: false,
    supportsResumeOnSwitch: false,
  },
  embedConfig: DEFAULT_EMBED_CONFIG,
  resolveMovieUrl: (tmdbId) => {
    if (!isValidPositiveInt(tmdbId)) {
      return { ok: false, error: 'Invalid TMDB movie ID.' };
    }
    return validateApprovedUrl(
      `https://vidora.ac/movie/${tmdbId}`,
      'https://vidora.ac'
    );
  },
  resolveTvUrl: (tmdbId, season, episode) => {
    if (!isValidPositiveInt(tmdbId) || !isValidPositiveInt(season) || !isValidPositiveInt(episode)) {
      return { ok: false, error: 'Vidora requires valid positive season and episode numbers.' };
    }
    return validateApprovedUrl(
      `https://vidora.ac/tv/${tmdbId}/${season}/${episode}`,
      'https://vidora.ac'
    );
  },
};

export const VIDEO_PROVIDERS: readonly VideoProviderAdapter[] = [
  vidlinkAdapter,
  vidsrcAdapter,
  vidsceneAdapter,
  vidsparkAdapter,
  bingeapiAdapter,
  vidriftAdapter,
  ollyembedAdapter,
  vidsrcpkAdapter,
  embedwaveAdapter,
  twoEmbedAdapter,
  vidukiAdapter,
  smashystreamAdapter,
  vidcoreAdapter,
  cinesrcAdapter,
  videasyAdapter,
  vidfastAdapter,
  vidnestAdapter,
  mappleAdapter,
  vidzeeAdapter,
  vidsrcShAdapter,
  vidoraAdapter,
];

export function getEnabledProviders(): VideoProviderAdapter[] {
  return VIDEO_PROVIDERS.filter((provider) => provider.enabled);
}

export function getDisabledProviders(): VideoProviderAdapter[] {
  return VIDEO_PROVIDERS.filter((provider) => !provider.enabled);
}

export function getProviderById(id: string | null | undefined): VideoProviderAdapter {
  const match = VIDEO_PROVIDERS.find((p) => p.id === id && p.enabled);
  if (match) return match;
  return vidlinkAdapter;
}

export function isApprovedProviderUrl(url: string, provider: VideoProviderAdapter): boolean {
  if (!provider.enabled || !provider.allowedOrigin) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.origin === provider.allowedOrigin;
  } catch {
    return false;
  }
}
