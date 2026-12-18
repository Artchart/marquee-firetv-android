import { VIDEO_PROVIDERS } from '../providers/adapters';
import type { RulesetValidationOutcome, ShieldRuleset } from './types';

/**
 * Curated baseline domain list derived from reputable maintained open filter lists:
 * - Peter Lowe's Ad and Tracking Server List (https://pgl.yoyo.org/adservers/)
 * - EasyList / EasyPrivacy common popunder, ad-network, and telemetry tracker hosts
 *
 * Kept completely separate from provider adapters and intentionally conservative:
 * only dedicated advertising, popunder, and tracking hosts belong here.
 * Video CDNs, HLS/DASH streams, subtitles, and provider embed hosts are never blocked.
 */
export const DEFAULT_SHIELD_RULESET: ShieldRuleset = {
  version: '2026.12.1',
  sourceName: 'Peter Lowe Adlist & EasyList Popunder Core',
  sourceUrl: 'https://pgl.yoyo.org/adservers/',
  updatedAt: '2026-12-01T00:00:00.000Z',
  adDomains: [
    'doubleclick.net',
    'googlesyndication.com',
    'googleadservices.com',
    'adservice.google.com',
    'pagead2.googlesyndication.com',
    'adnxs.com',
    'adsrvr.org',
    'advertising.com',
    'adform.net',
    'adcolony.com',
    'adroll.com',
    'amazon-adsystem.com',
    'casalemedia.com',
    'criteo.com',
    'criteo.net',
    'exoclick.com',
    'exosrv.com',
    'realsrv.com',
    'trafficjunky.net',
    'trafficfactory.biz',
    'juicyads.com',
    'mgid.com',
    'outbrain.com',
    'taboola.com',
    'revcontent.com',
    'pubmatic.com',
    'rubiconproject.com',
    'openx.net',
    'smartadserver.com',
    'sharethrough.com',
    'media.net',
    'yieldmo.com',
    'teads.tv',
    'inmobi.com',
    'tapjoy.com',
    'unityads.unity3d.com',
    'applovin.com',
    'adsterra.com',
    'highperformanceformat.com',
    'profitablegatecpm.com',
    'effectivegatecpm.com',
    'topcreativeformat.com',
    'a-ads.com',
    'coinzilla.com',
    'admaven.com',
    'yllix.com',
    'bidvertiser.com',
    'clickadu.com',
    'hilltopads.net',
    'a.magsrv.com',
    'tsyndicate.com',
  ],
  trackerDomains: [
    'google-analytics.com',
    'googletagmanager.com',
    'stats.g.doubleclick.net',
    'connect.facebook.net',
    'analytics.tiktok.com',
    'pixel.facebook.com',
    'bat.bing.com',
    'hotjar.com',
    'mouseflow.com',
    'fullstory.com',
    'clarity.ms',
    'mixpanel.com',
    'segment.io',
    'segment.com',
    'amplitude.com',
    'scorecardresearch.com',
    'quantserve.com',
    'comscore.com',
    'newrelic.com',
    'nr-data.net',
    'chartbeat.com',
    'branch.io',
    'adjust.com',
    'appsflyer.com',
    'omtrdc.net',
    'demdex.net',
    'krxd.net',
    'bluekai.com',
    'histats.com',
    'statcounter.com',
    'whos.amung.us',
    'mc.yandex.ru',
    'yandexadexchange.net',
  ],
  popupDomains: [
    'popads.net',
    'popcash.net',
    'propellerads.com',
    'propellerclick.com',
    'monetag.com',
    'alwingulla.com',
    'dolohen.com',
    'pushance.com',
    'onclickalgo.com',
    'onclickmax.com',
    'onclkds.com',
    'acscdn.com',
    'go.oclasrv.com',
    'deloplen.com',
    'llvpn.com',
    'pemsrv.com',
    'syndication.exosrv.com',
    'tsyndicate.com',
    'adcash.com',
    'popmyads.com',
    'popunder.net',
    'puhtml.com',
    'reklamstore.com',
    'galaksion.com',
    'richpush.co',
    'evadav.com',
    'rollerads.com',
    'push.house',
    'linkvertise.com',
    'ouo.io',
    'shrinkme.io',
  ],
};

const MEDIA_OR_ESSENTIAL_EXTENSIONS = [
  '.mp4',
  '.m4v',
  '.mkv',
  '.webm',
  '.mov',
  '.avi',
  '.m3u8',
  '.mpd',
  '.ts',
  '.m4s',
  '.ism',
  '.vtt',
  '.srt',
  '.ass',
  '.ssa',
  '.ttml',
  '.dfxp',
  '.mp3',
  '.aac',
  '.m4a',
  '.opus',
  '.ogg',
  '.flac',
  '.woff',
  '.woff2',
];

const PROTECTED_INFRASTRUCTURE_DOMAINS = new Set<string>([
  'themoviedb.org',
  'api.themoviedb.org',
  'image.tmdb.org',
  'tmdb.org',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'googleapis.com',
  'gstatic.com',
  'cloudflare.com',
  'jsdelivr.net',
  'unpkg.com',
  'vidlink.pro',
  'vidsrc.to',
  'vidsrc.sh',
  'bingeapi.st',
  'vidrift.net',
  'embed.vidrift.net',
  'ollyembed.pages.dev',
  'pages.dev',
  'vidsrc.pk',
  'embed.vidsrc.pk',
  'embedwave.cc',
  '2embed.cc',
  'www.2embed.cc',
  'viduki.net',
  'www.viduki.net',
  'api.viduki.net',
  'multilang-api.viduki.net',
  'vidcore.org',
  'vidcore.io',
  'smashystream.com',
  'embed.smashystream.com',
]);

for (const provider of VIDEO_PROVIDERS) {
  if (provider.allowedOrigin) {
    try {
      const host = new URL(provider.allowedOrigin).hostname.toLowerCase();
      PROTECTED_INFRASTRUCTURE_DOMAINS.add(host);
    } catch {
      // Ignore malformed origin
    }
  }
}

const VALID_DOMAIN_REGEX =
  /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;

export function normalizeRuleDomain(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let cleaned = raw.trim().toLowerCase();
  if (!cleaned) return null;

  // Strip common Adblock-style anchors if pasted cleanly (e.g. ||example.com^)
  if (cleaned.startsWith('||')) cleaned = cleaned.slice(2);
  if (cleaned.endsWith('^')) cleaned = cleaned.slice(0, -1);
  if (cleaned.startsWith('*.')) cleaned = cleaned.slice(2);
  if (cleaned.includes('/') || cleaned.includes('*') || cleaned.includes(' ')) {
    return null;
  }

  if (!VALID_DOMAIN_REGEX.test(cleaned)) {
    return null;
  }
  return cleaned;
}

export function isProtectedInfrastructureHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  for (const protectedHost of PROTECTED_INFRASTRUCTURE_DOMAINS) {
    if (host === protectedHost || host.endsWith(`.${protectedHost}`)) {
      // Allow specific Google ad/analytics hosts even though googleapis/gstatic are protected
      if (
        protectedHost === 'googleapis.com' ||
        protectedHost === 'gstatic.com'
      ) {
        continue;
      }
      return true;
    }
  }
  return host === 'googleapis.com' || host === 'gstatic.com' || host === 'fonts.googleapis.com' || host === 'fonts.gstatic.com';
}

export function validateShieldRuleset(input: unknown): RulesetValidationOutcome {
  if (!input || typeof input !== 'object') {
    return { ok: false, error: 'Ruleset must be a valid JSON object.' };
  }

  const candidate = input as Record<string, unknown>;
  const version = typeof candidate.version === 'string' ? candidate.version.trim() : '';
  const sourceName = typeof candidate.sourceName === 'string' ? candidate.sourceName.trim() : '';
  const sourceUrlRaw = typeof candidate.sourceUrl === 'string' ? candidate.sourceUrl.trim() : '';
  const updatedAtRaw = typeof candidate.updatedAt === 'string' ? candidate.updatedAt.trim() : '';

  if (!version || version.length > 40) {
    return { ok: false, error: 'Ruleset requires a non-empty version string (max 40 chars).' };
  }
  if (!sourceName || sourceName.length > 120) {
    return { ok: false, error: 'Ruleset requires a non-empty sourceName (max 120 chars).' };
  }

  let safeSourceUrl = 'https://pgl.yoyo.org/adservers/';
  if (sourceUrlRaw) {
    try {
      const parsed = new URL(sourceUrlRaw);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return { ok: false, error: 'Ruleset sourceUrl must use http or https.' };
      }
      safeSourceUrl = parsed.toString();
    } catch {
      return { ok: false, error: 'Ruleset sourceUrl is not a valid URL.' };
    }
  }

  const sanitizeList = (
    rawList: unknown,
    label: string,
    warnings: string[]
  ): { ok: true; domains: string[] } | { ok: false; error: string } => {
    if (rawList === undefined) return { ok: true, domains: [] };
    if (!Array.isArray(rawList)) {
      return { ok: false, error: `${label} must be an array of domain names.` };
    }
    if (rawList.length > 5000) {
      return { ok: false, error: `${label} exceeds the 5,000-domain safety cap.` };
    }

    const seen = new Set<string>();
    for (const entry of rawList) {
      const domain = normalizeRuleDomain(entry);
      if (!domain) {
        warnings.push(`Ignored invalid domain entry in ${label}: ${String(entry).slice(0, 64)}`);
        continue;
      }
      if (isProtectedInfrastructureHost(domain)) {
        return {
          ok: false,
          error: `Rejected unsafe rule "${domain}": protected provider, TMDB, or media domain cannot be blocked.`,
        };
      }
      seen.add(domain);
    }
    return { ok: true, domains: Array.from(seen) };
  };

  const warnings: string[] = [];
  const ads = sanitizeList(candidate.adDomains, 'adDomains', warnings);
  if (!ads.ok) return ads;
  const trackers = sanitizeList(candidate.trackerDomains, 'trackerDomains', warnings);
  if (!trackers.ok) return trackers;
  const popups = sanitizeList(candidate.popupDomains, 'popupDomains', warnings);
  if (!popups.ok) return popups;

  const totalCount = ads.domains.length + trackers.domains.length + popups.domains.length;
  if (totalCount === 0) {
    return { ok: false, error: 'Ruleset must contain at least one valid domain rule.' };
  }

  return {
    ok: true,
    warnings,
    ruleset: {
      version,
      sourceName,
      sourceUrl: safeSourceUrl,
      updatedAt: updatedAtRaw || new Date().toISOString(),
      adDomains: ads.domains,
      trackerDomains: trackers.domains,
      popupDomains: popups.domains,
    },
  };
}

export function isPlaybackEssentialUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl, typeof window !== 'undefined' ? window.location.origin : 'https://localhost');
  } catch {
    return false;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }

  // Always preserve same-origin app assets and /api/tmdb/* proxy routes
  if (typeof window !== 'undefined' && parsed.origin === window.location.origin) {
    return true;
  }

  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0') {
    return true;
  }

  if (isProtectedInfrastructureHost(host)) {
    return true;
  }

  // Never block direct video, HLS, DASH, audio, or subtitle assets regardless of CDN hostname
  const lowerPath = parsed.pathname.toLowerCase();
  if (MEDIA_OR_ESSENTIAL_EXTENSIONS.some((ext) => lowerPath.endsWith(ext))) {
    return true;
  }

  // Preserve manifest/segment query hints often used on token-signed CDN URLs
  const lowerSearch = parsed.search.toLowerCase();
  if (
    lowerSearch.includes('.m3u8') ||
    lowerSearch.includes('.mpd') ||
    lowerSearch.includes('.vtt') ||
    lowerSearch.includes('.srt') ||
    lowerSearch.includes('mime=video') ||
    lowerSearch.includes('mime=audio')
  ) {
    return true;
  }

  return false;
}

export interface DomainMatchResult {
  matched: boolean;
  category?: 'ad' | 'tracker' | 'popup';
  ruleDomain?: string;
}

export function matchBlockedDomain(
  rawUrl: string,
  ruleset: ShieldRuleset,
  options: { includeAdsAndTrackers?: boolean; includePopups?: boolean } = {
    includeAdsAndTrackers: true,
    includePopups: true,
  }
): DomainMatchResult {
  if (isPlaybackEssentialUrl(rawUrl)) {
    return { matched: false };
  }

  let host: string;
  try {
    const parsed = new URL(rawUrl, typeof window !== 'undefined' ? window.location.origin : 'https://localhost');
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { matched: false };
    }
    host = parsed.hostname.toLowerCase();
  } catch {
    return { matched: false };
  }

  const matchList = (domains: readonly string[]): string | null => {
    for (const domain of domains) {
      if (host === domain || host.endsWith(`.${domain}`)) {
        return domain;
      }
    }
    return null;
  };

  if (options.includePopups !== false) {
    const popupHit = matchList(ruleset.popupDomains);
    if (popupHit) return { matched: true, category: 'popup', ruleDomain: popupHit };
  }

  if (options.includeAdsAndTrackers !== false) {
    const adHit = matchList(ruleset.adDomains);
    if (adHit) return { matched: true, category: 'ad', ruleDomain: adHit };

    const trackerHit = matchList(ruleset.trackerDomains);
    if (trackerHit) return { matched: true, category: 'tracker', ruleDomain: trackerHit };
  }

  return { matched: false };
}

export function countRulesetDomains(ruleset: ShieldRuleset): {
  adCount: number;
  trackerCount: number;
  popupCount: number;
  totalUnique: number;
} {
  const unique = new Set([
    ...ruleset.adDomains,
    ...ruleset.trackerDomains,
    ...ruleset.popupDomains,
  ]);
  return {
    adCount: ruleset.adDomains.length,
    trackerCount: ruleset.trackerDomains.length,
    popupCount: ruleset.popupDomains.length,
    totalUnique: unique.size,
  };
}
