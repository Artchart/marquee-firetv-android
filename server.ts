import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const TMDB_BASE_URL = 'https://api.themoviedb.org/3';
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

interface CacheEntry {
  data: unknown;
  expiresAt: number;
}

const cache = new Map<string, CacheEntry>();
const MAX_CACHE_ENTRIES = 500;

function getCached(key: string): unknown | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.data;
}

function setCached(key: string, data: unknown, ttlMs: number): void {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = cache.keys().next().value;
    if (firstKey) cache.delete(firstKey);
  }
  cache.set(key, { data, expiresAt: Date.now() + ttlMs });
}

function getTmdbCredential(): string | null {
  const key = process.env.TMDB_API_KEY?.trim() || process.env.TMDB_READ_ACCESS_TOKEN?.trim();
  if (!key || key === 'MY_TMDB_API_KEY') {
    return null;
  }
  return key;
}

class TmdbHttpError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function fetchFromTmdb(
  endpoint: string,
  params: Record<string, string> = {},
  ttlMs = 5 * 60 * 1000
): Promise<unknown> {
  const credential = getTmdbCredential();
  if (!credential) {
    throw new TmdbHttpError(
      503,
      'TMDB_KEY_MISSING',
      'TMDB API key is not configured. Add TMDB_API_KEY in your server environment secrets.'
    );
  }

  const normalizedEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const url = new URL(`${TMDB_BASE_URL}${normalizedEndpoint}`);

  for (const [k, v] of Object.entries(params)) {
    if (v !== '') {
      url.searchParams.set(k, v);
    }
  }

  const cacheKey = `${normalizedEndpoint}?${url.searchParams.toString()}`;
  const cached = getCached(cacheKey);
  if (cached !== null) {
    return cached;
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  if (credential.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${credential}`;
  } else {
    url.searchParams.set('api_key', credential);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);

  try {
    const upstream = await fetch(url.toString(), {
      headers,
      signal: controller.signal,
    });

    if (!upstream.ok) {
      if (upstream.status === 401) {
        throw new TmdbHttpError(
          502,
          'TMDB_KEY_INVALID',
          'The TMDB API key was rejected by TMDB. Verify your TMDB_API_KEY secret.'
        );
      }
      if (upstream.status === 404) {
        throw new TmdbHttpError(404, 'NOT_FOUND', 'Requested title or season was not found on TMDB.');
      }
      if (upstream.status === 429) {
        throw new TmdbHttpError(429, 'RATE_LIMITED', 'TMDB rate limit reached. Please try again shortly.');
      }
      throw new TmdbHttpError(502, 'TMDB_UPSTREAM_ERROR', `TMDB request failed with status ${upstream.status}.`);
    }

    const data: unknown = await upstream.json();
    setCached(cacheKey, data, ttlMs);
    return data;
  } catch (err) {
    if (err instanceof TmdbHttpError) {
      throw err;
    }
    if (err instanceof Error && err.name === 'AbortError') {
      throw new TmdbHttpError(504, 'TMDB_TIMEOUT', 'TMDB request timed out.');
    }
    throw new TmdbHttpError(502, 'TMDB_NETWORK_ERROR', 'Unable to reach TMDB service.');
  } finally {
    clearTimeout(timeout);
  }
}

function handleApiError(res: Response, err: unknown): void {
  if (err instanceof TmdbHttpError) {
    res.status(err.status).json({ code: err.code, error: err.message });
    return;
  }
  res.status(500).json({ code: 'INTERNAL_ERROR', error: 'Unexpected server error.' });
}

// ---------------------------------------------------------------------------
// Access codes
//
// When any of these environment settings are present, every /api/tmdb request
// must carry a valid code in the "x-marquee-access" header:
//   OWNER_ACCESS_CODE   your own code; always valid, even if GitHub is down
//   ACCESS_LIST_GIST    a gist ID (or gist URL) whose file lists friend codes
//   ACCESS_LIST_REPO    or a file in a repo: "owner/repo/path/to/file.txt"
//   ACCESS_LIST_TOKEN   GitHub token; needed for a private repo, recommended
//                       for a gist (avoids GitHub's anonymous rate limit)
//   ACCESS_CODES        optional fixed list, e.g. "amit 7F3K9P, rahul Q2M8XD"
// List format: one person per line, "name code" (the last word is the code).
// Lines starting with # are ignored, so "# amit 7F3K9P" switches amit off.
// With none of them set, the site stays open (local development).
// ---------------------------------------------------------------------------

const ACCESS_HEADER = 'x-marquee-access';
const ACCESS_LIST_REFRESH_MS = 60 * 60 * 1000;
const ACCESS_RECHECK_MIN_MS = 20 * 1000;
// Guessing protection: 10 *different* wrong codes from one address means a 30-second pause
// (each further different wrong code, another 30 seconds). The same wrong code sent again (an
// old code saved on a device, sent with every request the app makes) counts only once, so it
// can't lock anyone out. A right code clears the count; so do 10 minutes without a wrong one.
const ACCESS_MAX_FAILURES = 10;
const ACCESS_PAUSE_MS = 30 * 1000;
const ACCESS_FAIL_FORGET_MS = 10 * 60 * 1000;

interface AccessListState {
  codes: Map<string, string>;
  loadedAt: number;
  lastAttemptAt: number;
  loading: Promise<void> | null;
  everLoaded: boolean;
  lastError: string;
}

const accessList: AccessListState = {
  codes: new Map(),
  loadedAt: 0,
  lastAttemptAt: 0,
  loading: null,
  everLoaded: false,
  lastError: '',
};

const accessFailures = new Map<string, { codes: Set<string>; lastAt: number }>();

function normalizeAccessCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/g, '').toUpperCase().slice(0, 64);
}

function envValue(name: string): string {
  return process.env[name]?.trim() || '';
}

function getAccessGistId(): string {
  const raw = envValue('ACCESS_LIST_GIST');
  if (!raw) return '';
  const match = raw.match(/([0-9a-f]{20,})\/?(?:#.*)?$/i);
  return match ? match[1] : raw;
}

function hasRemoteAccessList(): boolean {
  return Boolean(getAccessGistId() || envValue('ACCESS_LIST_REPO'));
}

function isAccessControlEnabled(): boolean {
  return Boolean(
    envValue('OWNER_ACCESS_CODE') || envValue('ACCESS_CODES') || hasRemoteAccessList()
  );
}

function parseAccessList(text: string, into: Map<string, string>): void {
  for (const rawLine of text.split(/[\r\n,]+/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const code = normalizeAccessCode(parts[parts.length - 1]);
    if (code.length < 4) continue;
    const name = parts.slice(0, -1).join(' ') || 'friend';
    into.set(code, name);
  }
}

async function fetchRemoteAccessListText(): Promise<string> {
  const token = envValue('ACCESS_LIST_TOKEN');
  try {
    return await fetchRemoteAccessListOnce(token);
  } catch (err) {
    // A wrong or expired token makes GitHub refuse even a gist anyone with the
    // ID could read, so try once more without it.
    if (token && err instanceof Error && err.message.endsWith('HTTP 401')) {
      try {
        return await fetchRemoteAccessListOnce('');
      } catch {
        // fall through to report the original token problem
      }
      throw new Error('GitHub rejected ACCESS_LIST_TOKEN (wrong or expired token)');
    }
    throw err;
  }
}

async function fetchRemoteAccessListOnce(token: string): Promise<string> {
  const headers: Record<string, string> = {
    'User-Agent': 'marquee-access-check',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const gistId = getAccessGistId();
    if (gistId) {
      const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
        headers: { ...headers, Accept: 'application/vnd.github+json' },
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`GitHub gist returned HTTP ${res.status}`);
      const gist = (await res.json()) as {
        files?: Record<string, { content?: string; truncated?: boolean; raw_url?: string }>;
      };
      const files = Object.values(gist.files || {});
      if (files.length === 0) throw new Error('Gist has no files');
      return files.map((f) => f.content || '').join('\n');
    }

    const repoFile = envValue('ACCESS_LIST_REPO').replace(/^\/+|\/+$/g, '');
    const [owner, repo, ...pathParts] = repoFile.split('/');
    if (!owner || !repo || pathParts.length === 0) {
      throw new Error('ACCESS_LIST_REPO must look like owner/repo/path/to/file.txt');
    }
    const filePath = pathParts.map(encodeURIComponent).join('/');
    const res = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${filePath}`,
      {
        headers: { ...headers, Accept: 'application/vnd.github.raw' },
        signal: controller.signal,
      }
    );
    if (!res.ok) throw new Error(`GitHub repo file returned HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timeout);
  }
}

async function reloadAccessList(): Promise<void> {
  accessList.lastAttemptAt = Date.now();
  try {
    const codes = new Map<string, string>();
    parseAccessList(await fetchRemoteAccessListText(), codes);
    accessList.codes = codes;
    accessList.loadedAt = Date.now();
    accessList.everLoaded = true;
    accessList.lastError = '';
  } catch (err) {
    accessList.lastError = err instanceof Error ? err.message : String(err);
    // Keep the last good list; GitHub hiccups should not lock everyone out.
    console.warn('Access list refresh failed:', err instanceof Error ? err.message : err);
  }
}

async function ensureAccessListFresh(): Promise<void> {
  if (!hasRemoteAccessList()) return;
  const stale = Date.now() - accessList.lastAttemptAt > ACCESS_LIST_REFRESH_MS;
  if (stale && !accessList.loading) {
    accessList.loading = reloadAccessList().finally(() => {
      accessList.loading = null;
    });
  }
  // Wait only for the very first load; afterwards refresh in the background.
  if (!accessList.everLoaded && accessList.loading) {
    await accessList.loading;
  }
}

async function lookupAccessCode(rawCode: unknown): Promise<string | null> {
  const code = normalizeAccessCode(rawCode);
  if (!code) return null;

  const owner = normalizeAccessCode(envValue('OWNER_ACCESS_CODE'));
  if (owner && code === owner) return 'owner';

  const fixed = envValue('ACCESS_CODES');
  if (fixed) {
    const fixedCodes = new Map<string, string>();
    parseAccessList(fixed, fixedCodes);
    const name = fixedCodes.get(code);
    if (name) return name;
  }

  await ensureAccessListFresh();
  const found = accessList.codes.get(code);
  if (found) return found;

  // Unknown code: the list may have just been edited, so re-read it now
  // (at most every 20 seconds) instead of waiting for the regular refresh.
  if (hasRemoteAccessList() && Date.now() - accessList.lastAttemptAt > ACCESS_RECHECK_MIN_MS) {
    if (!accessList.loading) {
      accessList.loading = reloadAccessList().finally(() => {
        accessList.loading = null;
      });
    }
    await accessList.loading;
    return accessList.codes.get(code) ?? null;
  }
  return null;
}

function clientAddress(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  // The site sits behind shared Google proxies, so the visitor's own address is
  // the first entry; later entries are the same for every visitor.
  const list = (Array.isArray(forwarded) ? forwarded.join(',') : forwarded || '').split(',');
  const first = list[0].trim();
  return first || req.socket.remoteAddress || 'unknown';
}

/** Seconds left of the pause after too many different wrong codes (0: no pause) */
function accessPauseSeconds(ip: string): number {
  const entry = accessFailures.get(ip);
  if (!entry) return 0;
  if (Date.now() - entry.lastAt > ACCESS_FAIL_FORGET_MS) {
    accessFailures.delete(ip);
    return 0;
  }
  if (entry.codes.size < ACCESS_MAX_FAILURES) return 0;
  const left = entry.lastAt + ACCESS_PAUSE_MS - Date.now();
  return left > 0 ? Math.ceil(left / 1000) : 0;
}

function recordAccessFailure(ip: string, code: string): void {
  const now = Date.now();
  let entry = accessFailures.get(ip);
  if (!entry || now - entry.lastAt > ACCESS_FAIL_FORGET_MS) {
    if (accessFailures.size > 5000) accessFailures.clear();
    entry = { codes: new Set(), lastAt: now };
    accessFailures.set(ip, entry);
  }
  if (entry.codes.has(code)) return; // the same wrong code again: already counted
  if (entry.codes.size >= 200) {
    // Bounded memory: keep enough to stay over the limit
    entry.codes = new Set(Array.from(entry.codes).slice(-ACCESS_MAX_FAILURES));
  }
  entry.codes.add(code);
  entry.lastAt = now;
}

type AccessResult =
  | { ok: true; name: string }
  | { ok: false; status: number; code: string; error: string };

async function checkAccess(req: Request, rawCode: unknown): Promise<AccessResult> {
  if (!isAccessControlEnabled()) return { ok: true, name: 'open' };
  const ip = clientAddress(req);
  // During the short pause codes are not looked at, so guessing gets nowhere
  const pause = accessPauseSeconds(ip);
  if (pause > 0) {
    return {
      ok: false,
      status: 429,
      code: 'ACCESS_THROTTLED',
      error: `Too many wrong codes. Try again in ${pause} seconds.`,
    };
  }
  const code = normalizeAccessCode(rawCode);
  if (!code) {
    return { ok: false, status: 401, code: 'ACCESS_REQUIRED', error: 'An access code is required.' };
  }
  const name = await lookupAccessCode(code);
  if (name) {
    accessFailures.delete(ip);
    return { ok: true, name };
  }
  recordAccessFailure(ip, code);
  return { ok: false, status: 401, code: 'ACCESS_DENIED', error: 'This access code is not valid.' };
}

function parsePositiveInt(raw: unknown, min = 1, max = 999999999): number | null {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) return null;
  const num = Number(raw);
  if (!Number.isSafeInteger(num) || num < min || num > max) return null;
  return num;
}

function parsePage(raw: unknown): string {
  const num = parsePositiveInt(raw, 1, 500);
  return num ? String(num) : '1';
}

const VALID_MOVIE_CATEGORIES = new Set(['popular', 'top_rated', 'now_playing', 'upcoming']);
const VALID_TV_CATEGORIES = new Set(['popular', 'top_rated', 'on_the_air', 'airing_today']);
const VALID_SORT_OPTIONS = new Set([
  'popularity.desc',
  'vote_average.desc',
  'primary_release_date.desc',
  'first_air_date.desc',
  'vote_count.desc',
]);

// ---------------------------------------------------------------------------
// YouTube search, without an API key.
//
// The server asks YouTube the way youtube.com itself does in a browser (its "youtubei" search
// endpoint) and returns a short list of videos. Nothing here is an official API: if YouTube
// changes its answers, search stops working until this reader is updated. Videos themselves play
// in YouTube's normal embedded player, which needs no key.
//
// Restricted Mode (YouTube's safe search) is always on. Results are cached so the same search
// from another TV doesn't ask YouTube again, and repeated identical searches are cheap.
// ---------------------------------------------------------------------------

const YOUTUBE_SEARCH_URL = 'https://www.youtube.com/youtubei/v1/search?prettyPrint=false';
// A recent web client version. YouTube accepts older ones for a long time; bump it if search
// starts failing with HTTP 400.
const YOUTUBE_CLIENT_VERSION = '2.20251201.01.00';
const YOUTUBE_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
// Videos only (not channels, playlists or Shorts shelves)
const YOUTUBE_VIDEOS_ONLY = 'EgIQAQ%3D%3D';
const YOUTUBE_SEARCH_TTL_MS = 6 * 60 * 60 * 1000;
const YOUTUBE_TIMEOUT_MS = 10 * 1000;

interface YouTubeVideo {
  id: string;
  title: string;
  channel: string;
  duration: string; // "12:34", "" for live
  seconds: number;
  views: string; // "1.2M views"
  published: string; // "3 years ago"
  live: boolean;
}

class YouTubeError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function ytText(node: unknown): string {
  if (!node || typeof node !== 'object') return '';
  const n = node as { simpleText?: string; runs?: Array<{ text?: string }> };
  if (typeof n.simpleText === 'string') return n.simpleText;
  if (Array.isArray(n.runs)) return n.runs.map((r) => r.text ?? '').join('');
  return '';
}

function ytSeconds(duration: string): number {
  if (!/^\d+(:\d+){0,2}$/.test(duration)) return 0;
  return duration.split(':').reduce((total, part) => total * 60 + Number(part), 0);
}

// "1,234,567 views" -> "1.2M views"
function ytShortViews(raw: string, short: string): string {
  if (short) return short;
  const digits = raw.replace(/[^\d]/g, '');
  if (!digits) return raw;
  const n = Number(digits);
  if (n >= 1e9) return `${(n / 1e9).toFixed(1).replace(/\.0$/, '')}B views`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M views`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1).replace(/\.0$/, '')}K views`;
  return `${n} views`;
}

function parseYouTubeVideo(v: Record<string, unknown>): YouTubeVideo | null {
  const id = typeof v.videoId === 'string' ? v.videoId : '';
  if (!/^[\w-]{11}$/.test(id)) return null;
  if (v.upcomingEventData) return null; // scheduled premieres can't play yet
  const badges = Array.isArray(v.badges) ? v.badges : [];
  const badgeLabels = badges.map((b) => String((b as { metadataBadgeRenderer?: { label?: string; style?: string } })
    .metadataBadgeRenderer?.style ?? '')).join(' ');
  const duration = ytText(v.lengthText);
  const live = !duration && /LIVE/i.test(badgeLabels + ' ' + ytText(v.viewCountText));
  if (!duration && !live) return null;
  const title = ytText(v.title).trim();
  if (!title) return null;
  return {
    id,
    title,
    channel: ytText(v.ownerText) || ytText(v.longBylineText),
    duration,
    seconds: ytSeconds(duration),
    views: ytShortViews(ytText(v.viewCountText), ytText(v.shortViewCountText)),
    published: ytText(v.publishedTimeText),
    live,
  };
}

// Walks YouTube's answer for videos and the "more results" token, skipping the filter chips
// (their tokens are for other searches).
function collectYouTubeResults(data: unknown): { videos: YouTubeVideo[]; continuation: string | null } {
  const videos: YouTubeVideo[] = [];
  const seen = new Set<string>();
  let continuation: string | null = null;
  const walk = (node: unknown, depth: number) => {
    if (!node || typeof node !== 'object' || depth > 40) return;
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      if (key === 'chipCloudRenderer' || key === 'searchFilterOptionsDialogRenderer' || key === 'topbar') continue;
      if (key === 'videoRenderer' && value && typeof value === 'object') {
        const video = parseYouTubeVideo(value as Record<string, unknown>);
        if (video && !seen.has(video.id)) {
          seen.add(video.id);
          videos.push(video);
        }
        continue;
      }
      if (key === 'continuationItemRenderer' && value && typeof value === 'object') {
        const token = (value as { continuationEndpoint?: { continuationCommand?: { token?: unknown } } })
          .continuationEndpoint?.continuationCommand?.token;
        if (typeof token === 'string') continuation = token;
        continue;
      }
      walk(value, depth + 1);
    }
  };
  walk(data, 0);
  return { videos, continuation };
}

async function searchYouTube(
  query: string,
  continuation: string | null
): Promise<{ videos: YouTubeVideo[]; continuation: string | null }> {
  const cacheKey = `yt:${continuation ? `c:${continuation}` : `q:${query.toLowerCase()}`}`;
  const cached = getCached(cacheKey);
  if (cached !== null) return cached as { videos: YouTubeVideo[]; continuation: string | null };

  const body: Record<string, unknown> = {
    context: {
      client: { clientName: 'WEB', clientVersion: YOUTUBE_CLIENT_VERSION, hl: 'en', gl: 'IN' },
      user: { enableSafetyMode: true },
    },
  };
  if (continuation) body.continuation = continuation;
  else {
    body.query = query;
    body.params = YOUTUBE_VIDEOS_ONLY;
  }

  let response: globalThis.Response;
  try {
    response = await fetch(YOUTUBE_SEARCH_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': YOUTUBE_USER_AGENT,
        'Accept-Language': 'en-US,en;q=0.9',
        'X-YouTube-Client-Name': '1',
        'X-YouTube-Client-Version': YOUTUBE_CLIENT_VERSION,
        Origin: 'https://www.youtube.com',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(YOUTUBE_TIMEOUT_MS),
    });
  } catch {
    throw new YouTubeError(502, 'YOUTUBE_UNAVAILABLE', "YouTube search isn't answering right now.");
  }
  if (!response.ok) {
    console.warn(`[youtube] search failed: HTTP ${response.status}`);
    throw new YouTubeError(502, 'YOUTUBE_UNAVAILABLE', "YouTube search isn't working right now.");
  }
  const data = await response.json().catch(() => null);
  if (!data) {
    throw new YouTubeError(502, 'YOUTUBE_UNAVAILABLE', "YouTube search isn't working right now.");
  }
  const result = collectYouTubeResults(data);
  setCached(cacheKey, result, YOUTUBE_SEARCH_TTL_MS);
  return result;
}

const youTubeStatus = { lastOkAt: 0, lastErrorAt: 0, lastError: '' };

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', async (_req: Request, res: Response) => {
    await ensureAccessListFresh().catch(() => undefined);
    res.json({
      status: 'ok',
      tmdbConfigured: getTmdbCredential() !== null,
      accessRequired: isAccessControlEnabled(),
      // Settings and list status only: never the codes or the token.
      access: {
        ownerCodeSet: Boolean(envValue('OWNER_ACCESS_CODE')),
        listSource: getAccessGistId() ? 'gist' : envValue('ACCESS_LIST_REPO') ? 'repo' : 'none',
        tokenSet: Boolean(envValue('ACCESS_LIST_TOKEN')),
        listLoaded: accessList.everLoaded,
        listEntries: accessList.codes.size,
        lastCheckedSecondsAgo: accessList.lastAttemptAt
          ? Math.round((Date.now() - accessList.lastAttemptAt) / 1000)
          : null,
        lastError: accessList.lastError || null,
      },
      youtube: {
        lastOkSecondsAgo: youTubeStatus.lastOkAt ? Math.round((Date.now() - youTubeStatus.lastOkAt) / 1000) : null,
        lastErrorSecondsAgo: youTubeStatus.lastErrorAt
          ? Math.round((Date.now() - youTubeStatus.lastErrorAt) / 1000)
          : null,
        lastError: youTubeStatus.lastError || null,
      },
    });
  });

  // Lets the app ask "is my saved code still good?" and check a newly typed one.
  app.post('/api/access/check', async (req: Request, res: Response) => {
    const body = (req.body || {}) as { code?: unknown };
    const result = await checkAccess(req, body.code ?? req.headers[ACCESS_HEADER]);
    if (result.ok) {
      res.json({ ok: true, required: isAccessControlEnabled(), name: result.name });
    } else {
      res.status(result.status).json({ ok: false, code: result.code, error: result.error });
    }
  });

  const requireAccess = async (req: Request, res: Response, next: () => void) => {
    try {
      const result = await checkAccess(req, req.headers[ACCESS_HEADER]);
      if (result.ok) {
        next();
        return;
      }
      res.status(result.status).json({ code: result.code, error: result.error });
    } catch {
      res.status(500).json({ code: 'INTERNAL_ERROR', error: 'Access check failed.' });
    }
  };
  app.use('/api/tmdb', requireAccess);
  app.use('/api/youtube', requireAccess);

  // YouTube search (no key): ?q=words for the first page, ?cont=token for the next one
  app.get('/api/youtube/search', async (req: Request, res: Response) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const cont = typeof req.query.cont === 'string' ? req.query.cont.trim() : '';
    if (!query && !cont) {
      res.json({ videos: [], continuation: null });
      return;
    }
    if (query.length > 200 || cont.length > 6000) {
      res.status(400).json({ code: 'INVALID_QUERY', error: 'Search is too long.' });
      return;
    }
    try {
      const result = await searchYouTube(query, cont || null);
      youTubeStatus.lastOkAt = Date.now();
      res.setHeader('Cache-Control', 'private, max-age=600');
      res.json(result);
    } catch (err) {
      const status = err instanceof YouTubeError ? err.status : 502;
      const code = err instanceof YouTubeError ? err.code : 'YOUTUBE_UNAVAILABLE';
      const message = err instanceof Error ? err.message : "YouTube search isn't working right now.";
      youTubeStatus.lastErrorAt = Date.now();
      youTubeStatus.lastError = message;
      res.status(status).json({ code, error: message });
    }
  });

  app.get('/api/tmdb/trending/:mediaType/:timeWindow', async (req: Request, res: Response) => {
    try {
      const { mediaType, timeWindow } = req.params;
      if (mediaType !== 'movie' && mediaType !== 'tv' && mediaType !== 'all') {
        res.status(400).json({ code: 'INVALID_PARAM', error: 'Invalid mediaType.' });
        return;
      }
      if (timeWindow !== 'day' && timeWindow !== 'week') {
        res.status(400).json({ code: 'INVALID_PARAM', error: 'Invalid timeWindow.' });
        return;
      }
      const page = parsePage(req.query.page);
      const data = await fetchFromTmdb(`/trending/${mediaType}/${timeWindow}`, {
        language: 'en-US',
        page,
      });
      res.json(data);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.get('/api/tmdb/movies/:category', async (req: Request, res: Response) => {
    try {
      const { category } = req.params;
      if (!VALID_MOVIE_CATEGORIES.has(category)) {
        res.status(400).json({ code: 'INVALID_PARAM', error: 'Invalid movie category.' });
        return;
      }
      const page = parsePage(req.query.page);
      const data = await fetchFromTmdb(`/movie/${category}`, {
        language: 'en-US',
        page,
      });
      res.json(data);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.get('/api/tmdb/tv/:param', async (req: Request, res: Response) => {
    try {
      const { param } = req.params;
      if (/^\d+$/.test(param)) {
        const id = parsePositiveInt(param);
        if (!id) {
          res.status(400).json({ code: 'INVALID_ID', error: 'Invalid TV show ID.' });
          return;
        }
        const data = await fetchFromTmdb(
          `/tv/${id}`,
          {
            language: 'en-US',
            append_to_response: 'credits,recommendations,videos',
          },
          2 * 60 * 1000
        );
        res.json(data);
        return;
      }

      if (!VALID_TV_CATEGORIES.has(param)) {
        res.status(400).json({ code: 'INVALID_PARAM', error: 'Invalid TV category.' });
        return;
      }
      const page = parsePage(req.query.page);
      const data = await fetchFromTmdb(`/tv/${param}`, {
        language: 'en-US',
        page,
      });
      res.json(data);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.get('/api/tmdb/discover/:mediaType', async (req: Request, res: Response) => {
    try {
      const { mediaType } = req.params;
      if (mediaType !== 'movie' && mediaType !== 'tv') {
        res.status(400).json({ code: 'INVALID_PARAM', error: 'Invalid mediaType.' });
        return;
      }
      const page = parsePage(req.query.page);
      const rawGenres = typeof req.query.with_genres === 'string' ? req.query.with_genres.trim() : '';
      if (rawGenres && !/^\d+(,\d+)*$/.test(rawGenres)) {
        res.status(400).json({ code: 'INVALID_PARAM', error: 'Invalid genre filter.' });
        return;
      }
      const rawLang =
        typeof req.query.with_original_language === 'string'
          ? req.query.with_original_language.trim().toLowerCase()
          : '';
      if (rawLang && !/^[a-z]{2}$/.test(rawLang)) {
        res.status(400).json({ code: 'INVALID_PARAM', error: 'Invalid original language filter.' });
        return;
      }

      const rawOriginCountry =
        typeof req.query.with_origin_country === 'string'
          ? req.query.with_origin_country.trim().toUpperCase()
          : '';
      if (rawOriginCountry && !/^[A-Z]{2}(\|[A-Z]{2})*$/.test(rawOriginCountry)) {
        res.status(400).json({ code: 'INVALID_PARAM', error: 'Invalid origin country filter.' });
        return;
      }

      const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
      const rawDateLte =
        typeof req.query.date_lte === 'string' ? req.query.date_lte.trim() : '';
      const rawDateGte =
        typeof req.query.date_gte === 'string' ? req.query.date_gte.trim() : '';
      const rawAirDateLte =
        typeof req.query.air_date_lte === 'string' ? req.query.air_date_lte.trim() : '';
      const rawAirDateGte =
        typeof req.query.air_date_gte === 'string' ? req.query.air_date_gte.trim() : '';
      if (
        (rawDateLte && !dateRegex.test(rawDateLte)) ||
        (rawDateGte && !dateRegex.test(rawDateGte)) ||
        (rawAirDateLte && !dateRegex.test(rawAirDateLte)) ||
        (rawAirDateGte && !dateRegex.test(rawAirDateGte))
      ) {
        res.status(400).json({ code: 'INVALID_PARAM', error: 'Invalid date filter format.' });
        return;
      }

      const rawMinVotes =
        typeof req.query.min_votes === 'string' ? req.query.min_votes.trim() : '';
      let minVotes: number | null = null;
      if (rawMinVotes) {
        minVotes = parsePositiveInt(rawMinVotes, 0, 10000);
        if (minVotes === null) {
          res.status(400).json({ code: 'INVALID_PARAM', error: 'Invalid min_votes filter.' });
          return;
        }
      }

      const rawSort = typeof req.query.sort_by === 'string' ? req.query.sort_by : 'popularity.desc';
      const sortBy = VALID_SORT_OPTIONS.has(rawSort) ? rawSort : 'popularity.desc';

      const params: Record<string, string> = {
        language: 'en-US',
        include_adult: 'false',
        sort_by: sortBy,
        page,
      };
      if (rawGenres) {
        params.with_genres = rawGenres;
      }
      if (rawLang) {
        params.with_original_language = rawLang;
      }
      if (rawOriginCountry) {
        params.with_origin_country = rawOriginCountry;
      }
      if (rawDateLte) {
        params[mediaType === 'movie' ? 'primary_release_date.lte' : 'first_air_date.lte'] =
          rawDateLte;
      }
      if (rawDateGte) {
        params[mediaType === 'movie' ? 'primary_release_date.gte' : 'first_air_date.gte'] =
          rawDateGte;
      }
      if (mediaType === 'tv') {
        if (rawAirDateLte) {
          params['air_date.lte'] = rawAirDateLte;
        }
        if (rawAirDateGte) {
          params['air_date.gte'] = rawAirDateGte;
        }
      }
      if (minVotes !== null) {
        params['vote_count.gte'] = String(minVotes);
      } else if (sortBy === 'vote_average.desc') {
        params['vote_count.gte'] = '150';
      }

      const data = await fetchFromTmdb(`/discover/${mediaType}`, params);
      res.json(data);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.get('/api/tmdb/genres/:mediaType', async (req: Request, res: Response) => {
    try {
      const { mediaType } = req.params;
      if (mediaType !== 'movie' && mediaType !== 'tv') {
        res.status(400).json({ code: 'INVALID_PARAM', error: 'Invalid mediaType.' });
        return;
      }
      const data = await fetchFromTmdb(
        `/genre/${mediaType}/list`,
        { language: 'en-US' },
        60 * 60 * 1000
      );
      res.json(data);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.get('/api/tmdb/movie/:id', async (req: Request, res: Response) => {
    try {
      const id = parsePositiveInt(req.params.id);
      if (!id) {
        res.status(400).json({ code: 'INVALID_ID', error: 'Invalid movie ID.' });
        return;
      }
      const data = await fetchFromTmdb(
        `/movie/${id}`,
        {
          language: 'en-US',
          append_to_response: 'credits,recommendations,videos',
        },
        2 * 60 * 1000
      );
      res.json(data);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.get('/api/tmdb/tv/:id/season/:seasonNumber', async (req: Request, res: Response) => {
    try {
      const id = parsePositiveInt(req.params.id);
      const seasonNumber = parsePositiveInt(req.params.seasonNumber, 0, 500);
      if (!id || seasonNumber === null) {
        res.status(400).json({ code: 'INVALID_PARAM', error: 'Invalid TV ID or season number.' });
        return;
      }
      const data = await fetchFromTmdb(
        `/tv/${id}/season/${seasonNumber}`,
        { language: 'en-US' },
        2 * 60 * 1000
      );
      res.json(data);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.get('/api/tmdb/search/multi', async (req: Request, res: Response) => {
    try {
      const rawQuery = typeof req.query.query === 'string' ? req.query.query.trim() : '';
      if (!rawQuery) {
        res.json({ page: 1, results: [], total_pages: 0, total_results: 0 });
        return;
      }
      if (rawQuery.length > 200) {
        res.status(400).json({ code: 'INVALID_QUERY', error: 'Search query is too long.' });
        return;
      }
      const page = parsePage(req.query.page);
      const data = await fetchFromTmdb(
        '/search/multi',
        {
          query: rawQuery,
          language: 'en-US',
          include_adult: 'false',
          page,
        },
        60 * 1000
      );
      res.json(data);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ code: 'API_NOT_FOUND', error: 'API endpoint not found.' });
  });

  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Marquee streaming server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
