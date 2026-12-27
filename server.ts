import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import { createHash, randomBytes } from 'node:crypto';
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

interface AccessEntry {
  name: string;
  limit: number | null; // TVs allowed (null: the default; 0: no limit)
  owner?: boolean;
}

interface AccessListState {
  codes: Map<string, AccessEntry>;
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

// "name code" or "name code 3" (3 = how many TVs; codes are 4+ characters, so a 1-2 digit
// number at the end is always the limit). "5 tvs", "5tv", "tvs 5", "tvs=5", "x5", "(5)" work too.
const LIMIT_TOKEN = /^\(?(?:x|tvs?[:=]?)?(\d{1,2})(?:tvs?|x)?\)?$/i;
function parseAccessList(text: string, into: Map<string, AccessEntry>): void {
  for (const rawLine of text.split(/[\r\n,]+/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    let limit: number | null = null;
    const last = () => parts[parts.length - 1];
    if (parts.length >= 3 && /^\(?tvs?\)?$/i.test(last()) && /^\d{1,2}$/.test(parts[parts.length - 2])) {
      parts.pop(); // "5 tvs"
      limit = Number(parts.pop());
    } else if (parts.length >= 3 && /^\d{1,2}$/.test(last()) && /^tvs?[:=]?$/i.test(parts[parts.length - 2])) {
      limit = Number(parts.pop()); // "tvs 5"
      parts.pop();
    } else if (parts.length >= 2 && LIMIT_TOKEN.test(last())) {
      limit = Number(last().match(LIMIT_TOKEN)![1]);
      parts.pop();
    }
    const code = normalizeAccessCode(parts[parts.length - 1]);
    if (code.length < 4) continue;
    const name = parts.slice(0, -1).join(' ') || 'friend';
    into.set(code, { name, limit });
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
      const devicesFile = gist.files?.[DEVICES_FILE];
      lastFetchedDevicesText = devicesFile ? devicesFile.content ?? '' : null;
      const files = Object.entries(gist.files || {})
        .filter(([fileName]) => fileName !== DEVICES_FILE && fileName !== NOTICES_FILE && !fileName.startsWith(PROFILE_FILE_PREFIX))
        .map(([, f]) => f);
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
    const codes = new Map<string, AccessEntry>();
    parseAccessList(await fetchRemoteAccessListText(), codes);
    accessList.codes = codes;
    if (lastFetchedDevicesText !== undefined) {
      deviceStore = mergeDeviceStores(deviceStore, parseDeviceStore(lastFetchedDevicesText));
      deviceStatus.loadedFromGist = true;
    }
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

async function lookupAccessCode(rawCode: unknown): Promise<AccessEntry | null> {
  const code = normalizeAccessCode(rawCode);
  if (!code) return null;

  const owner = normalizeAccessCode(envValue('OWNER_ACCESS_CODE'));
  if (owner && code === owner) return { name: 'owner', limit: 0, owner: true };

  const fixed = envValue('ACCESS_CODES');
  if (fixed) {
    const fixedCodes = new Map<string, AccessEntry>();
    parseAccessList(fixed, fixedCodes);
    const fixedEntry = fixedCodes.get(code);
    if (fixedEntry) return fixedEntry;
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
  | { ok: true; name: string; owner?: boolean }
  | { ok: false; status: number; code: string; error: string };

// ---------------------------------------------------------------------------
// How many TVs each access code may be used on.
//
// Each TV (or phone / laptop browser) sends an ID in "x-marquee-device": the Fire TV's own fixed
// ID inside the app (it stays the same after a reinstall), else a random ID saved in the browser.
// A code works on its first N devices (N: a number after the code in the gist, e.g.
// "rahul 771204 3", else ACCESS_DEVICE_LIMIT, else 2; 0 = no limit). The owner code has no limit.
// A device not seen for 30 days gives its slot back. The owner can remove a device in Settings;
// that device is then asked for the code again.
//
// The list is kept in the same gist, as the file "marquee-devices.json", so it survives restarts
// and Deploys. Writing it needs ACCESS_LIST_TOKEN with gist permission. If saving fails, limits
// pause (nobody is locked out) until it works again; /api/health shows the state.
// ---------------------------------------------------------------------------

const DEVICES_FILE = 'marquee-devices.json';
const DEVICE_HEADER = 'x-marquee-device';
const DEVICE_NAME_HEADER = 'x-marquee-device-name';
const DEVICE_PREV_HEADER = 'x-marquee-device-prev';
const DEVICE_FORGET_MS = 30 * 24 * 60 * 60 * 1000;
const DEVICE_SEEN_SAVE_MS = 12 * 60 * 60 * 1000;
const DEVICE_REMOVED_KEEP_MS = 60 * 24 * 60 * 60 * 1000;
const DEVICE_SAVE_DELAY_MS = 2000;

interface DeviceRecord {
  id: string;
  name: string;
  firstAt: number;
  lastAt: number;
}

interface DeviceStore {
  codes: Record<string, DeviceRecord[]>;
  // "CODE|deviceId" -> when it was removed (that device must type the code again)
  removed: Record<string, number>;
}

let deviceStore: DeviceStore = { codes: {}, removed: {} };
const deviceStatus = {
  loadedFromGist: false,
  lastSaveOk: null as boolean | null,
  lastSaveError: '',
  lastSavedAt: 0,
  lastFailedAt: 0,
  saveTimer: null as ReturnType<typeof setTimeout> | null,
  saving: null as Promise<void> | null,
};
// The devices file as last read with the access list (undefined: not read yet, null: no file)
let lastFetchedDevicesText: string | null | undefined;

function defaultDeviceLimit(): number {
  const raw = envValue('ACCESS_DEVICE_LIMIT');
  const n = Number(raw);
  return raw && Number.isInteger(n) && n >= 0 ? n : 2;
}

function cleanDeviceId(raw: unknown): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(value) ? value : '';
}

function cleanDeviceName(raw: unknown): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string' || !value) return '';
  let text = value;
  try {
    text = decodeURIComponent(value);
  } catch {
    // keep as sent
  }
  return text.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 60);
}

function parseDeviceStore(text: string | null | undefined): DeviceStore {
  const out: DeviceStore = { codes: {}, removed: {} };
  if (!text) return out;
  try {
    const data = JSON.parse(text) as Partial<DeviceStore>;
    for (const [code, list] of Object.entries(data.codes || {})) {
      if (!Array.isArray(list)) continue;
      const clean = list.filter(
        (d): d is DeviceRecord =>
          Boolean(d) && typeof d.id === 'string' && typeof d.lastAt === 'number' && typeof d.firstAt === 'number'
      );
      if (clean.length) out.codes[code] = clean.map((d) => ({ ...d, name: String(d.name || '') }));
    }
    for (const [key, at] of Object.entries(data.removed || {})) {
      if (typeof at === 'number') out.removed[key] = at;
    }
  } catch {
    // A broken file counts as empty; the next save writes a good one
  }
  return out;
}

/** Both lists together: newest details win; removed and long-unused devices drop out */
function mergeDeviceStores(a: DeviceStore, b: DeviceStore): DeviceStore {
  const now = Date.now();
  const removed: Record<string, number> = {};
  for (const src of [a.removed, b.removed]) {
    for (const [key, at] of Object.entries(src)) {
      if (now - at < DEVICE_REMOVED_KEEP_MS) removed[key] = Math.max(removed[key] ?? 0, at);
    }
  }
  const codes: Record<string, DeviceRecord[]> = {};
  for (const code of new Set([...Object.keys(a.codes), ...Object.keys(b.codes)])) {
    const byId = new Map<string, DeviceRecord>();
    for (const d of [...(a.codes[code] ?? []), ...(b.codes[code] ?? [])]) {
      const prev = byId.get(d.id);
      if (!prev) {
        byId.set(d.id, { ...d });
      } else {
        byId.set(d.id, {
          id: d.id,
          name: d.lastAt >= prev.lastAt ? d.name || prev.name : prev.name || d.name,
          firstAt: Math.min(prev.firstAt, d.firstAt),
          lastAt: Math.max(prev.lastAt, d.lastAt),
        });
      }
    }
    const list = Array.from(byId.values()).filter((d) => {
      if (now - d.lastAt > DEVICE_FORGET_MS) return false;
      const removedAt = removed[`${code}|${d.id}`];
      return !removedAt || d.lastAt > removedAt; // signed in again after being removed
    });
    if (list.length) codes[code] = list.sort((x, y) => x.firstAt - y.firstAt);
  }
  return { codes, removed };
}

/** Limits apply while the list can be saved (else they pause, so nobody is locked out) */
function deviceLimitsActive(): boolean {
  return Boolean(getAccessGistId()) && deviceStatus.lastSaveOk !== false;
}

function activeDevices(code: string): DeviceRecord[] {
  const now = Date.now();
  const list = (deviceStore.codes[code] ?? []).filter((d) => now - d.lastAt <= DEVICE_FORGET_MS);
  deviceStore.codes[code] = list;
  return list;
}

function scheduleDeviceSave(): void {
  if (!getAccessGistId()) return;
  if (deviceStatus.saveTimer) return;
  deviceStatus.saveTimer = setTimeout(() => {
    deviceStatus.saveTimer = null;
    const run = () => saveDevicesToGist();
    deviceStatus.saving = (deviceStatus.saving ? deviceStatus.saving.then(run, run) : run()).finally(() => {
      deviceStatus.saving = null;
    });
  }, DEVICE_SAVE_DELAY_MS);
}

async function saveDevicesToGist(): Promise<void> {
  const gistId = getAccessGistId();
  const token = envValue('ACCESS_LIST_TOKEN');
  if (!gistId) return;
  if (!token) {
    deviceStatus.lastSaveOk = false;
    deviceStatus.lastSaveError = 'ACCESS_LIST_TOKEN is not set, so the TV list cannot be saved';
    deviceStatus.lastFailedAt = Date.now();
    return;
  }
  const headers = {
    'User-Agent': 'marquee-access-check',
    'X-GitHub-Api-Version': '2022-11-28',
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
  };
  try {
    // Read the latest saved list first (another server copy may have added TVs), then merge
    const current = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
      headers,
      signal: AbortSignal.timeout(8000),
    });
    if (current.ok) {
      const gist = (await current.json()) as { files?: Record<string, { content?: string }> };
      deviceStore = mergeDeviceStores(deviceStore, parseDeviceStore(gist.files?.[DEVICES_FILE]?.content));
    }
    const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
      method: 'PATCH',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        files: { [DEVICES_FILE]: { content: JSON.stringify(deviceStore, null, 1) } },
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      throw new Error(
        res.status === 403 || res.status === 404
          ? `GitHub refused to save the TV list (HTTP ${res.status}): the token needs gist permission`
          : `GitHub refused to save the TV list (HTTP ${res.status})`
      );
    }
    deviceStatus.lastSaveOk = true;
    deviceStatus.lastSaveError = '';
    deviceStatus.lastSavedAt = Date.now();
  } catch (err) {
    deviceStatus.lastSaveOk = false;
    deviceStatus.lastFailedAt = Date.now();
    deviceStatus.lastSaveError = err instanceof Error ? err.message : String(err);
    console.warn('Saving the TV list failed:', deviceStatus.lastSaveError);
  }
}

// AI Studio can run several copies of this server, each with its own memory. Before letting a
// NEW device in, read the saved list from the gist (another copy may have added devices), and if
// an earlier save failed, try saving again now instead of staying paused.
let deviceRefresh: Promise<void> | null = null;
let deviceRefreshedAt = 0;
const DEVICE_REFRESH_FRESH_MS = 3000;

async function refreshDevicesFromGist(): Promise<void> {
  const gistId = getAccessGistId();
  if (!gistId) return;
  if (Date.now() - deviceRefreshedAt < DEVICE_REFRESH_FRESH_MS) return;
  if (deviceRefresh) return deviceRefresh;
  deviceRefresh = (async () => {
    try {
      if (deviceStatus.lastSaveOk === false) {
        // saveDevicesToGist reads and merges the saved list first, then writes
        await saveDevicesToGist();
        return;
      }
      const token = envValue('ACCESS_LIST_TOKEN');
      const headers: Record<string, string> = {
        'User-Agent': 'marquee-access-check',
        'X-GitHub-Api-Version': '2022-11-28',
        Accept: 'application/vnd.github+json',
      };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
        headers,
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return;
      const gist = (await res.json()) as { files?: Record<string, { content?: string }> };
      const text = gist.files?.[DEVICES_FILE]?.content;
      if (text) deviceStore = mergeDeviceStores(deviceStore, parseDeviceStore(text));
    } catch {
      // GitHub slow or down: decide with what this copy knows
    } finally {
      deviceRefreshedAt = Date.now();
      deviceRefresh = null;
    }
  })();
  return deviceRefresh;
}

/** null: this device may use the code. Otherwise why not. */
async function checkDeviceForCode(
  req: Request,
  code: string,
  entry: AccessEntry,
  typed: boolean
): Promise<AccessResult | null> {
  // Saving failed earlier (e.g. the token lacked gist permission): try again every 5 minutes,
  // so fixing the token turns the limits back on without a new Deploy
  if (deviceStatus.lastSaveOk === false && Date.now() - deviceStatus.lastFailedAt > 5 * 60 * 1000) {
    deviceStatus.lastFailedAt = Date.now();
    scheduleDeviceSave();
  }
  if (entry.owner) return null;
  let limit = entry.limit ?? defaultDeviceLimit();
  if (limit === 0) return null;
  const id = cleanDeviceId(req.headers[DEVICE_HEADER]);
  if (!id) return null; // very old pages don't send one: not counted
  const now = Date.now();
  const name = cleanDeviceName(req.headers[DEVICE_NAME_HEADER]);
  let list = activeDevices(code);
  let record = list.find((d) => d.id === id);

  // After the app update a TV changes from its browser ID to its fixed app ID: same slot
  if (!record) {
    const prev = cleanDeviceId(req.headers[DEVICE_PREV_HEADER]);
    const old = prev ? list.find((d) => d.id === prev) : undefined;
    if (old) {
      old.id = id;
      record = old;
      scheduleDeviceSave();
    }
  }

  if (record) {
    if (name && record.name !== name) {
      record.name = name;
      scheduleDeviceSave();
    }
    if (now - record.lastAt > DEVICE_SEEN_SAVE_MS) scheduleDeviceSave();
    record.lastAt = now;
    return null;
  }

  // A device this copy hasn't seen: get the latest saved list first
  await refreshDevicesFromGist();
  list = activeDevices(code);
  const known = list.find((d) => d.id === id);
  if (known) {
    known.lastAt = now;
    if (name) known.name = name;
    return null;
  }

  const removedKey = `${code}|${id}`;
  if (deviceStore.removed[removedKey] && !typed) {
    return {
      ok: false,
      status: 401,
      code: 'DEVICE_REMOVED',
      error: 'This TV was removed from this access code. Type the code again to use it here.',
    };
  }
  // Full: the gist may have just been edited (a higher number for this code), so read it again
  // now (at most every 20 seconds) instead of waiting for the hourly refresh
  if (list.length >= limit && deviceLimitsActive() && hasRemoteAccessList()) {
    if (Date.now() - accessList.lastAttemptAt > ACCESS_RECHECK_MIN_MS && !accessList.loading) {
      accessList.loading = reloadAccessList().finally(() => {
        accessList.loading = null;
      });
    }
    if (accessList.loading) await accessList.loading;
    const fresh = accessList.codes.get(code);
    if (fresh) limit = fresh.limit ?? defaultDeviceLimit();
    if (limit === 0) limit = Number.POSITIVE_INFINITY;
  }
  if (list.length >= limit && deviceLimitsActive()) {
    return {
      ok: false,
      status: 401,
      code: 'DEVICE_LIMIT',
      error: `This code is already used on ${limit} TV${limit === 1 ? '' : 's'}. Ask for a new code.`,
    };
  }
  delete deviceStore.removed[removedKey];
  list.push({ id, name: name || 'Unknown device', firstAt: now, lastAt: now });
  deviceStore.codes[code] = list;
  scheduleDeviceSave();
  return null;
}

// typed: the code was just typed on the code screen (not the one saved on the device)
async function checkAccess(req: Request, rawCode: unknown, typed = false): Promise<AccessResult> {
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
  const entry = await lookupAccessCode(code);
  if (entry) {
    accessFailures.delete(ip);
    const refused = await checkDeviceForCode(req, code, entry, typed);
    if (refused) return refused;
    return { ok: true, name: entry.name, owner: entry.owner };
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
        const token = continuationToken(value);
        if (token) continuation = token;
        continue;
      }
      walk(value, depth + 1);
    }
  };
  walk(data, 0);
  return { videos, continuation };
}

// YouTube sometimes refuses requests from shared cloud servers (HTTP 429/403) for a moment.
// So: ask at most 2 at a time, retry with a pause, reuse YouTube's visitor ID like a browser
// does, and if it still refuses, show the last results we got for that search (kept 3 days).
const YOUTUBE_STALE_TTL_MS = 3 * 24 * 60 * 60 * 1000;
const YOUTUBE_RETRY_DELAYS_MS = [700, 1800];
const YOUTUBE_MAX_PARALLEL = 2;
let youTubeVisitorId = '';
let youTubeActive = 0;
const youTubeWaiting: Array<() => void> = [];
const youTubeInFlight = new Map<string, Promise<{ videos: YouTubeVideo[]; continuation: string | null }>>();

async function withYouTubeSlot<T>(run: () => Promise<T>): Promise<T> {
  if (youTubeActive >= YOUTUBE_MAX_PARALLEL) {
    await new Promise<void>((resolve) => youTubeWaiting.push(resolve));
  }
  youTubeActive += 1;
  try {
    return await run();
  } finally {
    youTubeActive -= 1;
    youTubeWaiting.shift()?.();
  }
}

async function askYouTubeOnce(body: Record<string, unknown>, url: string): Promise<unknown> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': YOUTUBE_USER_AGENT,
    'Accept-Language': 'en-US,en;q=0.9',
    'X-YouTube-Client-Name': '1',
    'X-YouTube-Client-Version': YOUTUBE_CLIENT_VERSION,
    Origin: 'https://www.youtube.com',
    Referer: 'https://www.youtube.com/',
  };
  if (youTubeVisitorId) headers['X-Goog-Visitor-Id'] = youTubeVisitorId;
  let response: globalThis.Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(YOUTUBE_TIMEOUT_MS),
    });
  } catch {
    youTubeStatus.lastHttpStatus = 0;
    throw new YouTubeError(502, 'YOUTUBE_UNAVAILABLE', "YouTube search isn't answering right now.");
  }
  youTubeStatus.lastHttpStatus = response.status;
  if (!response.ok) {
    console.warn(`[youtube] search failed: HTTP ${response.status}`);
    // A refused visitor ID can be the reason; start fresh next time.
    if (response.status === 403 || response.status === 429) youTubeVisitorId = '';
    throw new YouTubeError(502, 'YOUTUBE_UNAVAILABLE', "YouTube search isn't working right now.");
  }
  const data = (await response.json().catch(() => null)) as {
    responseContext?: { visitorData?: string };
  } | null;
  if (!data) {
    throw new YouTubeError(502, 'YOUTUBE_UNAVAILABLE', "YouTube search isn't working right now.");
  }
  const visitor = data.responseContext?.visitorData;
  if (typeof visitor === 'string' && visitor.length < 200) youTubeVisitorId = visitor;
  return data;
}

async function askYouTube(body: Record<string, unknown>, url = YOUTUBE_SEARCH_URL): Promise<unknown> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= YOUTUBE_RETRY_DELAYS_MS.length; attempt += 1) {
    if (attempt > 0) {
      await new Promise((resolve) => setTimeout(resolve, YOUTUBE_RETRY_DELAYS_MS[attempt - 1]));
    }
    try {
      if (youTubeVisitorId) {
        const context = body.context as { client: Record<string, unknown> };
        context.client.visitorData = youTubeVisitorId;
      }
      return await withYouTubeSlot(() => askYouTubeOnce(body, url));
    } catch (err) {
      lastError = err;
      // 400 means our request is wrong; asking again won't help
      if (youTubeStatus.lastHttpStatus === 400) break;
    }
  }
  throw lastError;
}

async function searchYouTube(
  query: string,
  continuation: string | null,
  params: string = YOUTUBE_VIDEOS_ONLY
): Promise<{ videos: YouTubeVideo[]; continuation: string | null }> {
  const filter = params === YOUTUBE_VIDEOS_ONLY ? '' : `${params}:`;
  const cacheKey = `yt:${continuation ? `c:${continuation}` : `q:${filter}${query.toLowerCase()}`}`;
  const cached = getCached(cacheKey);
  if (cached !== null) return cached as { videos: YouTubeVideo[]; continuation: string | null };
  const pending = youTubeInFlight.get(cacheKey);
  if (pending) return pending;

  const run = (async () => {
    const body: Record<string, unknown> = {
      context: {
        client: { clientName: 'WEB', clientVersion: YOUTUBE_CLIENT_VERSION, hl: 'en', gl: 'IN' },
        user: { enableSafetyMode: true },
      },
    };
    if (continuation) body.continuation = continuation;
    else {
      body.query = query;
      body.params = params;
    }
    try {
      const result = collectYouTubeResults(await askYouTube(body));
      setCached(cacheKey, result, YOUTUBE_SEARCH_TTL_MS);
      setCached(`stale:${cacheKey}`, result, YOUTUBE_STALE_TTL_MS);
      return result;
    } catch (err) {
      const stale = getCached(`stale:${cacheKey}`);
      if (stale !== null) {
        youTubeStatus.staleServedAt = Date.now();
        return stale as { videos: YouTubeVideo[]; continuation: string | null };
      }
      throw err;
    }
  })();
  youTubeInFlight.set(cacheKey, run);
  try {
    return await run;
  } finally {
    youTubeInFlight.delete(cacheKey);
  }
}

// ---------------------------------------------------------------------------
// YouTube "Full Episodes": a drama's episodes in order (Episode 1, 2, 3...).
//
// 1. The channel's own "all episodes" playlist, when one matches the show (its order is the most
//    reliable), read in pages.
// 2. Plus searches for "<show> episode" (long videos, and all videos), read for episode numbers.
// 3. A few searches for "<show> episode N" for missing numbers.
// Trailers, promos, teasers, clips, songs, Shorts and short videos are left out. One video per
// episode: the show's main channel first, then the most viewed. Episodes split in parts keep their
// parts together, in order. The whole answer is cached for 6 hours.
// ---------------------------------------------------------------------------

const YOUTUBE_BROWSE_URL = 'https://www.youtube.com/youtubei/v1/browse?prettyPrint=false';
const YOUTUBE_PLAYLISTS_ONLY = 'EgIQAw%3D%3D';
const YOUTUBE_LONG_VIDEOS = 'EgQQARgC'; // videos over 20 minutes
const EPISODES_TTL_MS = 6 * 60 * 60 * 1000;
const EPISODE_MIN_SECONDS = 15 * 60;
const EPISODE_PART_MIN_SECONDS = 6 * 60;
const EPISODE_PLAYLIST_PAGES = 4;
const EPISODE_GAP_SEARCHES = 3;

interface YouTubePlaylist {
  id: string;
  title: string;
  channel: string;
  count: number;
}

interface YouTubeEpisode {
  season: number;
  number: number;
  label: string; // "Episode 12", "Episodes 12–13", "Last Episode"
  parts: YouTubeVideo[]; // one video, or Part 1, Part 2... in order
}

interface YouTubeEpisodesResult {
  show: string;
  playlist: YouTubePlaylist | null;
  channel: string;
  seasons: Array<{ season: number; episodes: YouTubeEpisode[]; missing: number[] }>;
  others: YouTubeVideo[];
}

interface EpisodeInfo {
  season: number | null;
  number: number | null;
  to: number | null;
  last: boolean;
  part: number | null;
}

interface EpisodeCandidate {
  video: YouTubeVideo;
  fromPlaylist: boolean;
  info: EpisodeInfo;
}

const youTubeEpisodesInFlight = new Map<string, Promise<YouTubeEpisodesResult>>();

function youTubeBody(): Record<string, unknown> {
  return {
    context: {
      client: { clientName: 'WEB', clientVersion: YOUTUBE_CLIENT_VERSION, hl: 'en', gl: 'IN' },
      user: { enableSafetyMode: true },
    },
  };
}

// Urdu, Arabic and Hindi digits read as 0-9
function plainDigits(text: string): string {
  return text
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u0966-\u096F]/g, (d) => String(d.charCodeAt(0) - 0x0966));
}

function compactText(text: string): string {
  return plainDigits(text.toLowerCase()).replace(/[^\p{L}\p{N}]+/gu, '');
}

// "sitting de baway full episodes" -> "sitting de baway"
function showNameFromQuery(query: string): string {
  const name = query
    .replace(/\b(full|all|complete|episodes?|eps?|epi|drama|serial|series|latest|new|hd|urdu|hindi)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return name || query.trim();
}

const SHOW_FILLER_WORDS = new Set(['the', 'a', 'an', 'of', 'and', 'drama', 'serial', 'series', 'episode', 'episodes']);

function titleMatchesShow(title: string, show: string): boolean {
  const t = compactText(title);
  const whole = compactText(show);
  if (whole && t.includes(whole)) return true;
  const words = plainDigits(show.toLowerCase())
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 2 && !SHOW_FILLER_WORDS.has(w));
  if (words.length === 0) return false;
  const found = words.filter((w) => t.includes(w)).length;
  return found === words.length || (words.length >= 3 && found >= words.length - 1);
}

// Not an episode: trailers, promos, clips, songs, reactions... (unless the word is in the show's name)
const NOT_EPISODE_WORDS =
  /#shorts|\b(promos?|teasers?|trailers?|ost|title songs?|songs?|lyrics?|clips?|best scenes?|scenes?|reviews?|reactions?|reacts?|shorts|bts|behind the scenes|making of|highlights?|previews?|coming soon|interviews?|recap|explained|status|whatsapp|tiktok|funny moments|bloopers|spoilers?|mashup|edit|fan ?made)\b/gi;

function isNotEpisode(title: string, show: string): boolean {
  const showLower = show.toLowerCase();
  for (const m of title.matchAll(NOT_EPISODE_WORDS)) {
    if (!showLower.includes(m[0].toLowerCase())) return true;
  }
  return false;
}

const WORD_NUMBERS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };

function readEpisodeInfo(rawTitle: string): EpisodeInfo {
  const t = plainDigits(rawTitle.toLowerCase());
  const info: EpisodeInfo = { season: null, number: null, to: null, last: false, part: null };
  // Daily soaps pass 1000 episodes; a year ("Episode 2024") is not an episode number
  const okNumber = (n: number) => n >= 1 && n <= 4999 && !(n >= 1990 && n <= 2035);

  const se = t.match(/\bs(\d{1,2})\s*[-:.]?\s*e(?:p(?:isode)?)?\s*[-:.]?\s*(\d{1,4})\b/);
  if (se && okNumber(Number(se[2]))) {
    info.season = Number(se[1]);
    info.number = Number(se[2]);
  }
  if (info.season === null) {
    const season = t.match(/\bseason\s*[-:#]?\s*(\d{1,2})\b/) || t.match(/\b(\d{1,2})(?:st|nd|rd|th)\s+season\b/);
    if (season) info.season = Number(season[1]);
  }

  if (info.number === null) {
    const patterns = [
      /\b(?:episode|episod|epi|eps|ep)\s*(?:no\.?|number|#)?\s*[-:.#]?\s*(\d{1,4})(?!\d)/,
      /\b(\d{1,4})(?:st|nd|rd|th)?\s+episode\b/,
      /قسط\s*(?:نمبر)?\s*[-:#]?\s*(\d{1,4})/,
      /(\d{1,4})\s*(?:ویں|واں|وی)?\s*قسط/,
      /(?:एपिसोड|एपीसोड|एपिसॉड)\s*(?:नंबर)?\s*[-:#]?\s*(\d{1,4})/,
    ];
    for (const re of patterns) {
      const m = t.match(re);
      if (m && okNumber(Number(m[1]))) {
        info.number = Number(m[1]);
        // "Episode 12 & 13" / "Ep 12-13": one video for two episodes
        const rest = t.slice((m.index ?? 0) + m[0].length);
        const range = rest.match(
          /^\s*(?:&|and|\+|to|-|–)\s*(\d{1,4})(?!\s*(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|th|st|nd|rd|\d|\/|\.\d))/
        );
        if (range && Number(range[1]) === info.number + 1) info.to = Number(range[1]);
        break;
      }
    }
  }

  const secondLast = /\b(2nd|second|3rd|third)\s+last\b/.test(t);
  info.last = !secondLast && /\b(last|final)\s+(episode|ep|epi)\b|آخری\s*قسط|अंतिम\s*एपिसोड/.test(t);

  const part =
    t.match(/\bpart\s*[-:#]?\s*(\d{1,2})\b/) ||
    t.match(/\bpt\.?\s*(\d{1,2})\b/) ||
    t.match(/\b(\d)(?:st|nd|rd|th)\s+part\b/) ||
    t.match(/حصہ\s*(\d{1,2})/);
  if (part) info.part = Number(part[1]);
  else {
    const wordPart = t.match(/\bpart\s+(one|two|three|four|five|six)\b/);
    if (wordPart) info.part = WORD_NUMBERS[wordPart[1]];
  }
  return info;
}

function viewsNumber(views: string): number {
  const m = views.replace(/,/g, '').match(/([\d.]+)\s*([KMB])?/i);
  if (!m) return 0;
  const n = Number(m[1]);
  const unit = (m[2] || '').toUpperCase();
  return n * (unit === 'B' ? 1e9 : unit === 'M' ? 1e6 : unit === 'K' ? 1e3 : 1);
}

function continuationToken(value: unknown): string | null {
  const v = value as {
    continuationEndpoint?: {
      continuationCommand?: { token?: unknown };
      commandExecutorCommand?: { commands?: Array<{ continuationCommand?: { token?: unknown } }> };
    };
  };
  const direct = v?.continuationEndpoint?.continuationCommand?.token;
  if (typeof direct === 'string') return direct;
  for (const c of v?.continuationEndpoint?.commandExecutorCommand?.commands ?? []) {
    if (typeof c?.continuationCommand?.token === 'string') return c.continuationCommand.token;
  }
  return null;
}

// Playlists in a search answer (both of YouTube's layouts: playlistRenderer and lockupViewModel)
function collectYouTubePlaylists(data: unknown): YouTubePlaylist[] {
  const out: YouTubePlaylist[] = [];
  const seen = new Set<string>();
  const add = (p: YouTubePlaylist) => {
    if (!/^[\w-]{10,64}$/.test(p.id) || !p.title || seen.has(p.id)) return;
    seen.add(p.id);
    out.push(p);
  };
  const countFrom = (text: string) => {
    const m = text.replace(/,/g, '').match(/(\d+)\s*(?:videos?|episodes?)/i);
    return m ? Number(m[1]) : 0;
  };
  const walk = (node: unknown, depth: number) => {
    if (!node || typeof node !== 'object' || depth > 40) return;
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      if (key === 'chipCloudRenderer' || key === 'searchFilterOptionsDialogRenderer' || key === 'topbar') continue;
      if (key === 'playlistRenderer' && value && typeof value === 'object') {
        const v = value as Record<string, unknown>;
        add({
          id: typeof v.playlistId === 'string' ? v.playlistId : '',
          title: ytText(v.title).trim(),
          channel: ytText(v.shortBylineText) || ytText(v.longBylineText),
          count: Number(v.videoCount) || countFrom(ytText(v.videoCountText)),
        });
        continue;
      }
      if (key === 'lockupViewModel' && value && typeof value === 'object') {
        const v = value as {
          contentId?: unknown;
          contentType?: unknown;
          metadata?: {
            lockupMetadataViewModel?: {
              title?: { content?: unknown };
              metadata?: { contentMetadataViewModel?: { metadataRows?: Array<{ metadataParts?: Array<{ text?: { content?: unknown } }> }> } };
            };
          };
        };
        if (String(v.contentType ?? '').includes('PLAYLIST')) {
          const meta = v.metadata?.lockupMetadataViewModel;
          const firstPart = meta?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts?.[0]?.text?.content;
          add({
            id: typeof v.contentId === 'string' ? v.contentId : '',
            title: typeof meta?.title?.content === 'string' ? meta.title.content.trim() : '',
            channel: typeof firstPart === 'string' ? firstPart : '',
            count: countFrom(JSON.stringify(value).slice(0, 20000)),
          });
        }
        continue;
      }
      walk(value, depth + 1);
    }
  };
  walk(data, 0);
  return out;
}

// The videos of a playlist page (playlistVideoRenderer), and the token for the next page
function collectPlaylistVideos(data: unknown): { videos: YouTubeVideo[]; continuation: string | null } {
  const videos: YouTubeVideo[] = [];
  const seen = new Set<string>();
  let continuation: string | null = null;
  const walk = (node: unknown, depth: number) => {
    if (!node || typeof node !== 'object' || depth > 40) return;
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      if (key === 'playlistVideoRenderer' && value && typeof value === 'object') {
        const v = value as Record<string, unknown>;
        const id = typeof v.videoId === 'string' ? v.videoId : '';
        const title = ytText(v.title).trim();
        if (!/^[\w-]{11}$/.test(id) || !title || v.isPlayable === false || seen.has(id)) continue;
        let duration = ytText(v.lengthText);
        const secondsRaw = Number(v.lengthSeconds);
        if (!duration && secondsRaw > 0) {
          const h = Math.floor(secondsRaw / 3600);
          const m = Math.floor((secondsRaw % 3600) / 60);
          const sec = String(secondsRaw % 60).padStart(2, '0');
          duration = h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
        }
        const infoParts = ytText(v.videoInfo).split(/\s*[•·]\s*/);
        seen.add(id);
        videos.push({
          id,
          title,
          channel: ytText(v.shortBylineText),
          duration,
          seconds: secondsRaw > 0 ? secondsRaw : ytSeconds(duration),
          views: ytShortViews(infoParts[0] || '', ''),
          published: infoParts[1] || '',
          live: false,
        });
        continue;
      }
      if (key === 'continuationItemRenderer' && value && typeof value === 'object') {
        const token = continuationToken(value);
        if (token) continuation = token;
        continue;
      }
      walk(value, depth + 1);
    }
  };
  walk(data, 0);
  return { videos, continuation };
}

// One cached YouTube request (search or playlist page), with the last good answer kept 3 days
async function cachedYouTubeCall<T>(cacheKey: string, url: string, body: Record<string, unknown>, parse: (data: unknown) => T): Promise<T> {
  const cached = getCached(cacheKey);
  if (cached !== null) return cached as T;
  try {
    const result = parse(await askYouTube(body, url));
    setCached(cacheKey, result, YOUTUBE_SEARCH_TTL_MS);
    setCached(`stale:${cacheKey}`, result, YOUTUBE_STALE_TTL_MS);
    return result;
  } catch (err) {
    const stale = getCached(`stale:${cacheKey}`);
    if (stale !== null) {
      youTubeStatus.staleServedAt = Date.now();
      return stale as T;
    }
    throw err;
  }
}

function searchYouTubePlaylists(query: string): Promise<YouTubePlaylist[]> {
  return cachedYouTubeCall(
    `ytpl-search:${query.toLowerCase()}`,
    YOUTUBE_SEARCH_URL,
    { ...youTubeBody(), query, params: YOUTUBE_PLAYLISTS_ONLY },
    collectYouTubePlaylists
  );
}

function fetchPlaylistPage(playlistId: string, continuation: string | null) {
  const body = continuation ? { ...youTubeBody(), continuation } : { ...youTubeBody(), browseId: `VL${playlistId}` };
  return cachedYouTubeCall(
    `ytpl:${continuation ? `c:${continuation}` : playlistId}`,
    YOUTUBE_BROWSE_URL,
    body,
    collectPlaylistVideos
  );
}

// How much a playlist looks like "all episodes of this show" (0: not at all)
function playlistScore(p: YouTubePlaylist, show: string): number {
  if (!titleMatchesShow(p.title, show)) return 0;
  if (isNotEpisode(p.title, show)) return 0;
  let score = 1;
  if (/\b(all\s+)?episodes?\b|\bep\b|\bfull\b|قسط|एपिसोड/i.test(p.title)) score += 2;
  if (p.count >= 5) score += 1;
  score += Math.min(p.count, 200) / 200;
  return score;
}

async function readPlaylistVideos(playlistId: string): Promise<YouTubeVideo[]> {
  const videos: YouTubeVideo[] = [];
  let continuation: string | null = null;
  for (let page = 0; page < EPISODE_PLAYLIST_PAGES; page += 1) {
    const r: { videos: YouTubeVideo[]; continuation: string | null } | null = await fetchPlaylistPage(playlistId, continuation).catch(() => null);
    if (!r) break;
    videos.push(...r.videos);
    if (!r.continuation || r.videos.length === 0) break;
    continuation = r.continuation;
  }
  return videos;
}

function episodeCandidates(videos: YouTubeVideo[], show: string, fromPlaylist: boolean): EpisodeCandidate[] {
  const out: EpisodeCandidate[] = [];
  for (const video of videos) {
    if (video.live) continue;
    if (!fromPlaylist && !titleMatchesShow(video.title, show)) continue;
    if (isNotEpisode(video.title, show)) continue;
    const info = readEpisodeInfo(video.title);
    const min = info.part !== null ? EPISODE_PART_MIN_SECONDS : EPISODE_MIN_SECONDS;
    if (video.seconds > 0 ? video.seconds < min : !fromPlaylist) continue;
    out.push({ video, fromPlaylist, info });
  }
  return out;
}

// Sorts the candidates into numbered episodes per season, one video (or one set of parts) each
function buildEpisodes(show: string, candidates: EpisodeCandidate[], playlist: YouTubePlaylist | null): YouTubeEpisodesResult {
  const numbered = candidates.filter((c) => c.info.number !== null || c.info.last);
  // The show's main channel: the one with the most numbered episodes (playlist ones count double)
  const channelCounts = new Map<string, number>();
  for (const c of numbered) {
    if (!c.video.channel) continue;
    channelCounts.set(c.video.channel, (channelCounts.get(c.video.channel) ?? 0) + (c.fromPlaylist ? 2 : 1));
  }
  let mainChannel = playlist?.channel ?? '';
  let best = 0;
  for (const [channel, n] of channelCounts) {
    if (n > best) {
      best = n;
      mainChannel = channel;
    }
  }
  const rank = (c: EpisodeCandidate) =>
    (c.video.channel === mainChannel ? 4e12 : 0) + (c.fromPlaylist ? 2e12 : 0) + viewsNumber(c.video.views);

  const seasonOf = (c: EpisodeCandidate) => c.info.season ?? 1;
  const maxBySeason = new Map<number, number>();
  for (const c of numbered) {
    if (c.info.number === null) continue;
    const top = c.info.to ?? c.info.number;
    maxBySeason.set(seasonOf(c), Math.max(maxBySeason.get(seasonOf(c)) ?? 0, top));
  }

  const groups = new Map<string, { season: number; number: number; last: boolean; to: number | null; items: EpisodeCandidate[] }>();
  for (const c of numbered) {
    const season = seasonOf(c);
    // "Last Episode" with no number: after the highest numbered one
    const number = c.info.number ?? (maxBySeason.get(season) ?? 0) + 1;
    const key = `${season}|${number}`;
    let g = groups.get(key);
    if (!g) {
      g = { season, number, last: false, to: null, items: [] };
      groups.set(key, g);
    }
    g.items.push(c);
    if (c.info.last) g.last = true;
  }

  const used = new Set<string>();
  const covered = new Map<number, Set<number>>();
  const bySeason = new Map<number, YouTubeEpisode[]>();
  for (const g of groups.values()) {
    const sorted = [...g.items].sort((a, b) => rank(b) - rank(a));
    const whole = sorted.filter((c) => c.info.part === null);
    let parts: EpisodeCandidate[];
    if (whole.length > 0) {
      parts = [whole[0]];
    } else {
      // Parts of one upload: the best part's channel, one video per part number
      const channel = sorted[0].video.channel;
      const byPart = new Map<number, EpisodeCandidate>();
      for (const c of sorted) {
        if (c.video.channel !== channel || c.info.part === null || byPart.has(c.info.part)) continue;
        byPart.set(c.info.part, c);
      }
      parts = [...byPart.entries()].sort((a, b) => a[0] - b[0]).map(([, c]) => c);
    }
    const to = parts[0].info.to;
    for (const c of parts) used.add(c.video.id);
    const set = covered.get(g.season) ?? new Set<number>();
    for (let n = g.number; n <= (to ?? g.number); n += 1) set.add(n);
    covered.set(g.season, set);
    const label =
      g.last && parts[0].info.number === null
        ? 'Last Episode'
        : to
          ? `Episodes ${g.number}–${to}`
          : g.last
            ? `Episode ${g.number} (Last)`
            : `Episode ${g.number}`;
    const list = bySeason.get(g.season) ?? [];
    list.push({ season: g.season, number: g.number, label, parts: parts.map((c) => c.video) });
    bySeason.set(g.season, list);
  }

  const seasons = [...bySeason.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([season, episodes]) => {
      episodes.sort((a, b) => a.number - b.number);
      const max = Math.max(0, ...episodes.map((e) => e.number));
      const set = covered.get(season) ?? new Set<number>();
      const missing: number[] = [];
      // Long daily soaps: too many to list
      if (max <= 400) for (let n = 1; n <= max; n += 1) if (!set.has(n)) missing.push(n);
      return { season, episodes, missing };
    });

  const others = candidates
    .filter((c) => !used.has(c.video.id) && c.info.number === null && !c.info.last && c.info.part === null)
    .filter((c, i, all) => all.findIndex((o) => o.video.id === c.video.id) === i)
    .sort((a, b) => rank(b) - rank(a))
    .slice(0, 24)
    .map((c) => c.video);

  return { show, playlist, channel: mainChannel, seasons, others };
}

async function findYouTubeEpisodes(query: string): Promise<YouTubeEpisodesResult> {
  const show = showNameFromQuery(query);
  const cacheKey = `yteps:${compactText(show)}`;
  const cached = getCached(cacheKey);
  if (cached !== null) return cached as YouTubeEpisodesResult;
  const pending = youTubeEpisodesInFlight.get(cacheKey);
  if (pending) return pending;

  const run = (async () => {
    const episodeQuery = `${show} episode`;
    const [playlists, longPage, allPage] = await Promise.all([
      searchYouTubePlaylists(`${show} all episodes`).catch(() => [] as YouTubePlaylist[]),
      searchYouTube(episodeQuery, null, YOUTUBE_LONG_VIDEOS).catch(() => null),
      searchYouTube(episodeQuery, null).catch(() => null),
    ]);
    if (!longPage && !allPage && playlists.length === 0) {
      throw new YouTubeError(502, 'YOUTUBE_UNAVAILABLE', "YouTube search isn't working right now.");
    }

    let candidates: EpisodeCandidate[] = [];
    let playlist: YouTubePlaylist | null = null;
    const ranked = playlists
      .map((p) => ({ p, score: playlistScore(p, show) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 2);
    for (const { p } of ranked) {
      const fromList = episodeCandidates(await readPlaylistVideos(p.id), show, true);
      if (fromList.filter((c) => c.info.number !== null).length >= 3) {
        playlist = p;
        candidates = fromList;
        break;
      }
    }

    const searchVideos = [...(longPage?.videos ?? []), ...(allPage?.videos ?? [])];
    if (longPage?.continuation) {
      const more = await searchYouTube(episodeQuery, longPage.continuation, YOUTUBE_LONG_VIDEOS).catch(() => null);
      if (more) searchVideos.push(...more.videos);
    }
    const known = new Set(candidates.map((c) => c.video.id));
    for (const c of episodeCandidates(searchVideos, show, false)) {
      if (!known.has(c.video.id)) {
        known.add(c.video.id);
        candidates.push(c);
      }
    }

    let result = buildEpisodes(show, candidates, playlist);
    // A few missing numbers: look for each one
    const main = [...result.seasons].sort((a, b) => b.episodes.length - a.episodes.length)[0];
    if (main && main.episodes.length >= 3 && main.missing.length > 0) {
      for (const n of main.missing.slice(0, EPISODE_GAP_SEARCHES)) {
        const r = await searchYouTube(`${show} episode ${n}`, null).catch(() => null);
        for (const c of episodeCandidates(r?.videos ?? [], show, false)) {
          if (!known.has(c.video.id)) {
            known.add(c.video.id);
            candidates.push(c);
          }
        }
      }
      result = buildEpisodes(show, candidates, playlist);
    }
    setCached(cacheKey, result, EPISODES_TTL_MS);
    return result;
  })();
  youTubeEpisodesInFlight.set(cacheKey, run);
  try {
    return await run;
  } finally {
    youTubeEpisodesInFlight.delete(cacheKey);
  }
}

const youTubeStatus = { lastOkAt: 0, lastErrorAt: 0, lastError: '', lastHttpStatus: -1, staleServedAt: 0 };

// ---------------------------------------------------------------------------
// Profiles and device sync.
//
// Each access code is a household with up to 3 profiles ("Rocky", "Mom", ...). Every profile
// has its own Continue Watching, My List and YouTube history, kept the same on every TV that
// uses the code. Everything for one code lives in one gist file, marquee-profiles-<hash>.json
// (the hash hides nothing secret; it only keeps the file name short). Without a gist (local
// development) it stays in memory.
//
// The data is stored item by item: { t: last change time, v: the item } or { t, d: 1 } for an
// item that was removed. When two TVs change the same item, the newest change wins, so
// several TVs, and several copies of this server, can all write without wiping each other.
// ---------------------------------------------------------------------------

const PROFILE_FILE_PREFIX = 'marquee-profiles-';
const MAX_PROFILES = 3;
const PROFILE_COLLECTIONS = ['watch', 'list', 'ytInterests', 'ytWatched', 'ytShows'] as const;
type ProfileCollection = (typeof PROFILE_COLLECTIONS)[number];
// Newest items kept per list (older ones drop off on every TV)
const PROFILE_COLLECTION_CAP: Record<ProfileCollection, number> = {
  watch: 300,
  list: 300,
  ytInterests: 30,
  ytWatched: 60,
  ytShows: 40,
};
const PROFILE_TOMBSTONE_KEEP_MS = 60 * 24 * 60 * 60 * 1000;
const PROFILE_COLORS = ['#E50914', '#2563EB', '#16A34A', '#D97706', '#9333EA', '#DB2777'];
const PROFILE_GIST_FRESH_MS = 15 * 1000; // re-read the gist at most this often
const PROFILE_SAVE_DELAY_MS = 20 * 1000;
const PROFILE_RETRY_DELAY_MS = 60 * 1000;

interface SyncEntry {
  t: number; // when the item last changed (the TV's clock)
  v?: unknown;
  d?: 1;
  s?: number; // when this server copy learned it: TVs ask for "what's new since s"
}
type SyncItems = Record<string, SyncEntry>;
interface ProfileInfo {
  id: string;
  name: string;
  color: string;
  createdAt: number;
  t: number;
  d?: 1;
}
interface HouseholdDoc {
  profiles: Record<string, ProfileInfo>;
  data: Record<string, Partial<Record<ProfileCollection, SyncItems>>>;
}
interface Household {
  doc: HouseholdDoc;
  dirty: boolean;
  readAt: number;
}

const households = new Map<string, Household>();
const profileStatus = { lastSavedAt: 0, lastSaveError: '', lastReadError: '' };
let profileSaveTimer: ReturnType<typeof setTimeout> | null = null;
let profileGistCache: { at: number; files: Record<string, string | null> } | null = null;
let profileGistLoading: Promise<Record<string, string | null> | null> | null = null;

function emptyHousehold(): HouseholdDoc {
  return { profiles: {}, data: {} };
}

function householdFileName(householdKey: string): string {
  return PROFILE_FILE_PREFIX + createHash('sha256').update(`marquee:${householdKey}`).digest('hex').slice(0, 16) + '.json';
}

function isProfileCollection(name: string): name is ProfileCollection {
  return (PROFILE_COLLECTIONS as readonly string[]).includes(name);
}

function cleanEntry(raw: unknown): SyncEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const e = raw as { t?: unknown; v?: unknown; d?: unknown };
  const t = Number(e.t);
  if (!Number.isFinite(t) || t < 0) return null;
  const s = Number((raw as { s?: unknown }).s) || 0;
  if (e.d === 1 || e.d === true) return { t, d: 1, s };
  if (e.v === undefined || e.v === null || typeof e.v !== 'object') return null;
  return { t, v: e.v, s };
}

function parseHousehold(text: string | null | undefined): HouseholdDoc {
  const doc = emptyHousehold();
  if (!text) return doc;
  try {
    const raw = JSON.parse(text) as Partial<HouseholdDoc>;
    for (const [id, p] of Object.entries(raw.profiles || {})) {
      if (!p || typeof p !== 'object' || typeof p.t !== 'number') continue;
      doc.profiles[id] = {
        id,
        name: String(p.name || 'Profile').slice(0, 20),
        color: String(p.color || PROFILE_COLORS[0]),
        createdAt: Number(p.createdAt) || p.t,
        t: p.t,
        ...(p.d ? { d: 1 as const } : {}),
      };
    }
    for (const [pid, cols] of Object.entries(raw.data || {})) {
      if (!cols || typeof cols !== 'object') continue;
      const out: Partial<Record<ProfileCollection, SyncItems>> = {};
      for (const [col, items] of Object.entries(cols)) {
        if (!isProfileCollection(col) || !items || typeof items !== 'object') continue;
        const clean: SyncItems = {};
        for (const [id, entry] of Object.entries(items as Record<string, unknown>)) {
          const e = cleanEntry(entry);
          if (e) clean[id] = e;
        }
        out[col] = clean;
      }
      doc.data[pid] = out;
    }
  } catch {
    // A broken file counts as empty; the next save writes a good one
  }
  return doc;
}

function newerEntry(a: SyncEntry | undefined, b: SyncEntry | undefined): SyncEntry | undefined {
  if (!a) return b;
  if (!b) return a;
  if (a.t !== b.t) return a.t > b.t ? a : b;
  return a.d ? a : b; // same moment: a removal wins
}

/** a: what this copy has; b: what came in (a TV, or the gist). Items b adds or changes are
    stamped with now, so TVs asking this copy for news get them. */
function mergeSyncItems(a: SyncItems = {}, b: SyncItems = {}, now = Date.now()): SyncItems {
  const out: SyncItems = {};
  for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const mine = a[id];
    const e = newerEntry(mine, b[id]);
    if (!e) continue;
    out[id] = e === mine || (mine && mine.t === e.t && !!mine.d === !!e.d) ? mine! : { ...e, s: now };
  }
  return out;
}

/** Old removals forgotten, each list cut to its newest items, removed profiles' data dropped */
function tidyHousehold(doc: HouseholdDoc): HouseholdDoc {
  const now = Date.now();
  for (const [id, p] of Object.entries(doc.profiles)) {
    if (p.d) {
      delete doc.data[id];
      if (now - p.t > PROFILE_TOMBSTONE_KEEP_MS) delete doc.profiles[id];
    }
  }
  for (const [pid, cols] of Object.entries(doc.data)) {
    if (!doc.profiles[pid]) {
      delete doc.data[pid];
      continue;
    }
    for (const col of PROFILE_COLLECTIONS) {
      const items = cols[col];
      if (!items) continue;
      const live = Object.entries(items)
        .filter(([, e]) => !e.d)
        .sort((x, y) => y[1].t - x[1].t);
      const keep = new Set(live.slice(0, PROFILE_COLLECTION_CAP[col]).map(([id]) => id));
      const out: SyncItems = {};
      for (const [id, e] of Object.entries(items)) {
        // a removal's age counts from when the server learned it (a TV clock can be wrong)
        if (e.d ? now - (e.s || e.t) < PROFILE_TOMBSTONE_KEEP_MS : keep.has(id)) out[id] = e;
      }
      cols[col] = out;
    }
  }
  return doc;
}

function mergeHouseholds(a: HouseholdDoc, b: HouseholdDoc): HouseholdDoc {
  const out = emptyHousehold();
  for (const id of new Set([...Object.keys(a.profiles), ...Object.keys(b.profiles)])) {
    const x = a.profiles[id];
    const y = b.profiles[id];
    out.profiles[id] = !x ? y : !y ? x : x.t !== y.t ? (x.t > y.t ? x : y) : x.d ? x : y;
  }
  for (const pid of new Set([...Object.keys(a.data), ...Object.keys(b.data)])) {
    const cols: Partial<Record<ProfileCollection, SyncItems>> = {};
    for (const col of PROFILE_COLLECTIONS) {
      const merged = mergeSyncItems(a.data[pid]?.[col], b.data[pid]?.[col]);
      if (Object.keys(merged).length) cols[col] = merged;
    }
    out.data[pid] = cols;
  }
  return tidyHousehold(out);
}

/** The gist's profile files, read at most every 15 seconds (shared by all households) */
async function readProfileGistFiles(force = false): Promise<Record<string, string | null> | null> {
  const gistId = getAccessGistId();
  if (!gistId) return null;
  if (!force && profileGistCache && Date.now() - profileGistCache.at < PROFILE_GIST_FRESH_MS) {
    return profileGistCache.files;
  }
  if (profileGistLoading) return profileGistLoading;
  profileGistLoading = (async () => {
    try {
      const token = envValue('ACCESS_LIST_TOKEN');
      const headers: Record<string, string> = {
        'User-Agent': 'marquee-access-check',
        'X-GitHub-Api-Version': '2022-11-28',
        Accept: 'application/vnd.github+json',
      };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
        headers,
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error(`GitHub gist returned HTTP ${res.status}`);
      const gist = (await res.json()) as {
        files?: Record<string, { content?: string; truncated?: boolean; raw_url?: string }>;
      };
      const files: Record<string, string | null> = {};
      for (const [name, f] of Object.entries(gist.files || {})) {
        if (!name.startsWith(PROFILE_FILE_PREFIX)) continue;
        let content = f.content ?? null;
        // Big files come cut short in the gist answer; the full text is at raw_url
        if (f.truncated && f.raw_url) {
          const raw = await fetch(f.raw_url, { headers, signal: AbortSignal.timeout(8000) });
          content = raw.ok ? await raw.text() : null;
        }
        files[name] = content;
      }
      profileGistCache = { at: Date.now(), files };
      profileStatus.lastReadError = '';
      return files;
    } catch (err) {
      profileStatus.lastReadError = err instanceof Error ? err.message : String(err);
      return profileGistCache?.files ?? null;
    } finally {
      profileGistLoading = null;
    }
  })();
  return profileGistLoading;
}

/** This code's household, with what other server copies saved to the gist merged in */
async function loadHousehold(householdKey: string): Promise<Household> {
  let h = households.get(householdKey);
  if (!h) {
    h = { doc: emptyHousehold(), dirty: false, readAt: 0 };
    households.set(householdKey, h);
  }
  if (getAccessGistId() && Date.now() - h.readAt > PROFILE_GIST_FRESH_MS) {
    const files = await readProfileGistFiles();
    if (files) {
      h.doc = mergeHouseholds(h.doc, parseHousehold(files[householdFileName(householdKey)]));
      h.readAt = Date.now();
    }
  }
  return h;
}

function scheduleProfileSave(delay = PROFILE_SAVE_DELAY_MS): void {
  if (!getAccessGistId() || profileSaveTimer) return;
  profileSaveTimer = setTimeout(() => {
    profileSaveTimer = null;
    void saveProfilesToGist();
  }, delay);
}

async function saveProfilesToGist(): Promise<void> {
  const gistId = getAccessGistId();
  const token = envValue('ACCESS_LIST_TOKEN');
  const dirty = Array.from(households.entries()).filter(([, h]) => h.dirty);
  if (!gistId || dirty.length === 0) return;
  if (!token) {
    profileStatus.lastSaveError = 'ACCESS_LIST_TOKEN is not set, so profiles cannot be saved';
    return;
  }
  // Clear the flags first: changes that arrive while saving mark them again
  for (const [, h] of dirty) h.dirty = false;
  try {
    const latest = await readProfileGistFiles(true);
    const files: Record<string, { content: string }> = {};
    for (const [key, h] of dirty) {
      const name = householdFileName(key);
      if (latest) h.doc = mergeHouseholds(h.doc, parseHousehold(latest[name]));
      files[name] = { content: JSON.stringify(h.doc) };
    }
    const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
      method: 'PATCH',
      headers: {
        'User-Agent': 'marquee-access-check',
        'X-GitHub-Api-Version': '2022-11-28',
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ files }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`GitHub refused to save profiles (HTTP ${res.status})`);
    profileStatus.lastSavedAt = Date.now();
    profileStatus.lastSaveError = '';
    if (profileGistCache) {
      for (const [name, f] of Object.entries(files)) profileGistCache.files[name] = f.content;
    }
  } catch (err) {
    for (const [, h] of dirty) h.dirty = true;
    profileStatus.lastSaveError = err instanceof Error ? err.message : String(err);
    console.warn('Saving profiles failed:', profileStatus.lastSaveError);
    scheduleProfileSave(PROFILE_RETRY_DELAY_MS);
  }
}

function markHouseholdChanged(h: Household): void {
  h.doc = tidyHousehold(h.doc);
  h.dirty = true;
  scheduleProfileSave();
}

function liveProfiles(doc: HouseholdDoc): Array<{ id: string; name: string; color: string; createdAt: number }> {
  return Object.values(doc.profiles)
    .filter((p) => !p.d)
    .sort((a, b) => a.createdAt - b.createdAt)
    .map(({ id, name, color, createdAt }) => ({ id, name, color, createdAt }));
}

function cleanProfileName(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/[\u0000-\u001f<>]/g, '').trim().replace(/\s+/g, ' ').slice(0, 20) : '';
}

/** A first profile's name: the name the code has in the access list ("Rocky"), else "Me" */
function defaultProfileName(accessName: string): string {
  const name = cleanProfileName(accessName);
  if (!name || ['owner', 'friend', 'open'].includes(name.toLowerCase())) return 'Me';
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function newProfileId(): string {
  return randomBytes(6).toString('hex');
}

// ---------------------------------------------------------------------------
// Owner's viewing activity: each profile's movies, episodes and YouTube videos, newest first,
// built from the synced lists above ("watch" is updated every few seconds while playing and
// synced every 30 seconds, so a very recent one is what's on now).
// ---------------------------------------------------------------------------

const ACTIVITY_NOW_MS = 3 * 60 * 1000;
const ACTIVITY_ITEMS = 15;

interface ActivityItem {
  kind: 'movie' | 'tv' | 'youtube';
  id: string; // TMDB id, or the YouTube video id (its picture)
  title: string;
  detail: string; // "S2 E5", "Sitting De Baway · Episode 8", "ARY Digital"
  poster: string | null; // TMDB poster path
  progress: number | null; // 0-100
  finished: boolean;
  at: number;
}

function profileActivity(data: Partial<Record<ProfileCollection, SyncItems>>): ActivityItem[] {
  const items: ActivityItem[] = [];
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  for (const e of Object.values(data.watch || {})) {
    if (e.d || !e.v) continue;
    const v = e.v as Record<string, unknown>;
    const type = v.type === 'tv' ? 'tv' : 'movie';
    const season = n(v.lastWatchedSeason);
    const episode = n(v.lastWatchedEpisode);
    items.push({
      kind: type,
      id: String(n(v.tmdbId) || ''),
      title: str(v.title) || 'Untitled',
      detail: type === 'tv' && season && episode ? `S${season} E${episode}` : str(v.releaseYear),
      poster: str(v.posterPath) || null,
      progress: Math.max(0, Math.min(100, Math.round(n(v.progressPercentage)))),
      finished: v.completed === true,
      at: n(v.lastWatchedAt) || e.t,
    });
  }
  // YouTube: an episode opened from Full Episodes shows the show and the episode
  const shows = new Map<string, string>();
  for (const e of Object.values(data.ytShows || {})) {
    if (e.d || !e.v) continue;
    const v = e.v as Record<string, unknown>;
    if (str(v.videoId)) shows.set(str(v.videoId), `${str(v.showName)} · ${str(v.label)}`);
  }
  for (const e of Object.values(data.ytWatched || {})) {
    if (e.d || !e.v) continue;
    const v = e.v as Record<string, unknown>;
    const id = str(v.id);
    if (!/^[\w-]{11}$/.test(id)) continue;
    items.push({
      kind: 'youtube',
      id,
      title: str(v.title) || 'YouTube video',
      detail: shows.get(id) || str(v.channel),
      poster: null,
      progress: null,
      finished: false,
      at: n(v.watchedAt) || e.t,
    });
  }
  return items.sort((a, b) => b.at - a.at).slice(0, ACTIVITY_ITEMS);
}

const MAX_SYNC_ITEM_BYTES = 40 * 1024;

// ---------------------------------------------------------------------------
// Notices from the owner (Settings → Send a notice, owner code only). Saved in the access-list
// gist as "marquee-notices.json", so every server copy shows the same ones. A notice goes to every
// code or to one code, as a popup (once per TV, never during a video) or a banner on Home, until
// it ends or the owner removes it.

const NOTICES_FILE = 'marquee-notices.json';
const NOTICE_READ_FRESH_MS = 30 * 1000;
const NOTICE_KEEP_OLD_MS = 14 * 24 * 60 * 60 * 1000; // removed / ended ones, so copies agree
const MAX_NOTICES = 60;
const MAX_NOTICE_LENGTH = 200;

interface Notice {
  id: string;
  text: string;
  /** 'all', or the access code it is for */
  to: string;
  style: 'popup' | 'banner';
  createdAt: number;
  /** null: until removed */
  endsAt: number | null;
  removed?: boolean;
  /** last change, newest wins between server copies */
  t: number;
}

let noticeStore: Notice[] = [];
let noticeReadAt = 0;
let noticeReading: Promise<void> | null = null;
const noticeStatus = { lastSaveError: '', lastReadError: '' };

function parseNotices(text: string | null | undefined): Notice[] {
  if (!text) return [];
  try {
    const raw = JSON.parse(text) as { notices?: unknown };
    if (!Array.isArray(raw.notices)) return [];
    const out: Notice[] = [];
    for (const n of raw.notices as Partial<Notice>[]) {
      if (!n || typeof n.id !== 'string' || typeof n.text !== 'string' || typeof n.t !== 'number') continue;
      out.push({
        id: n.id,
        text: n.text.slice(0, MAX_NOTICE_LENGTH),
        to: typeof n.to === 'string' && n.to ? n.to : 'all',
        style: n.style === 'banner' ? 'banner' : 'popup',
        createdAt: Number(n.createdAt) || n.t,
        endsAt: typeof n.endsAt === 'number' ? n.endsAt : null,
        removed: n.removed === true ? true : undefined,
        t: n.t,
      });
    }
    return out;
  } catch {
    return [];
  }
}

function mergeNotices(a: Notice[], b: Notice[]): Notice[] {
  const byId = new Map<string, Notice>();
  for (const n of [...a, ...b]) {
    const have = byId.get(n.id);
    if (!have || n.t > have.t || (n.t === have.t && n.removed)) byId.set(n.id, n);
  }
  const now = Date.now();
  return Array.from(byId.values())
    .filter((n) => {
      const over = n.removed ? n.t : n.endsAt !== null && n.endsAt <= now ? n.endsAt : null;
      return over === null || now - over < NOTICE_KEEP_OLD_MS;
    })
    .sort((x, y) => y.createdAt - x.createdAt)
    .slice(0, MAX_NOTICES);
}

function liveNotices(now = Date.now()): Notice[] {
  return noticeStore.filter((n) => !n.removed && (n.endsAt === null || n.endsAt > now));
}

function noticeGistHeaders(withToken: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': 'marquee-access-check',
    'X-GitHub-Api-Version': '2022-11-28',
    Accept: 'application/vnd.github+json',
  };
  const token = envValue('ACCESS_LIST_TOKEN');
  if (withToken && token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

/** The saved notices, read at most every 30 seconds */
async function readNoticesFromGist(force = false): Promise<void> {
  const gistId = getAccessGistId();
  if (!gistId) return;
  if (!force && Date.now() - noticeReadAt < NOTICE_READ_FRESH_MS) return;
  if (noticeReading) return noticeReading;
  noticeReading = (async () => {
    try {
      const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
        headers: noticeGistHeaders(true),
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) throw new Error(`GitHub gist returned HTTP ${res.status}`);
      const gist = (await res.json()) as { files?: Record<string, { content?: string }> };
      noticeStore = mergeNotices(noticeStore, parseNotices(gist.files?.[NOTICES_FILE]?.content));
      noticeStatus.lastReadError = '';
    } catch (err) {
      noticeStatus.lastReadError = err instanceof Error ? err.message : String(err);
    } finally {
      noticeReadAt = Date.now();
      noticeReading = null;
    }
  })();
  return noticeReading;
}

/** Save now (owner changes are rare): read + merge, then write. Returns why it failed, or null. */
async function saveNoticesToGist(): Promise<string | null> {
  const gistId = getAccessGistId();
  if (!gistId) return null; // no gist: notices live in this server's memory only
  if (!envValue('ACCESS_LIST_TOKEN')) {
    noticeStatus.lastSaveError = 'ACCESS_LIST_TOKEN is not set, so notices cannot be saved';
    return noticeStatus.lastSaveError;
  }
  try {
    const current = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
      headers: noticeGistHeaders(true),
      signal: AbortSignal.timeout(8000),
    });
    if (current.ok) {
      const gist = (await current.json()) as { files?: Record<string, { content?: string }> };
      noticeStore = mergeNotices(noticeStore, parseNotices(gist.files?.[NOTICES_FILE]?.content));
    }
    const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
      method: 'PATCH',
      headers: { ...noticeGistHeaders(true), 'Content-Type': 'application/json' },
      body: JSON.stringify({ files: { [NOTICES_FILE]: { content: JSON.stringify({ notices: noticeStore }, null, 1) } } }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      throw new Error(
        res.status === 403 || res.status === 404
          ? `GitHub refused to save the notice (HTTP ${res.status}): the token needs gist permission`
          : `GitHub refused to save the notice (HTTP ${res.status})`
      );
    }
    noticeReadAt = Date.now();
    noticeStatus.lastSaveError = '';
    return null;
  } catch (err) {
    noticeStatus.lastSaveError = err instanceof Error ? err.message : String(err);
    console.warn('Saving notices failed:', noticeStatus.lastSaveError);
    return noticeStatus.lastSaveError;
  }
}

function registerNoticeRoutes(
  app: express.Express,
  requireOwner: (req: Request, res: Response) => Promise<boolean>
): void {
  /** Friends' codes (not the owner's), for "Send to" */
  const noticeCodes = (): Array<{ code: string; name: string }> => {
    const entries = new Map<string, AccessEntry>();
    const fixed = envValue('ACCESS_CODES');
    if (fixed) parseAccessList(fixed, entries);
    for (const [code, entry] of accessList.codes) entries.set(code, entry);
    const owner = normalizeAccessCode(envValue('OWNER_ACCESS_CODE'));
    return Array.from(entries.entries())
      .filter(([code]) => code !== owner)
      .map(([code, entry]) => ({ code, name: entry.name }));
  };
  const forOwner = () => {
    const names = new Map(noticeCodes().map((c) => [c.code, c.name]));
    return liveNotices().map((n) => ({
      id: n.id,
      text: n.text,
      to: n.to,
      toName: n.to === 'all' ? 'Everyone' : names.get(n.to) ?? 'A removed code',
      style: n.style,
      createdAt: n.createdAt,
      endsAt: n.endsAt,
    }));
  };

  // The notices for the code in use
  app.get('/api/notices', async (req: Request, res: Response) => {
    const result = await checkAccess(req, req.headers[ACCESS_HEADER]);
    if (!result.ok) {
      res.status(result.status).json({ code: result.code, error: result.error });
      return;
    }
    await readNoticesFromGist();
    const code = normalizeAccessCode(req.headers[ACCESS_HEADER]);
    res.json({
      notices: liveNotices()
        .filter((n) => n.to === 'all' || (code && n.to === code))
        .map((n) => ({ id: n.id, text: n.text, style: n.style, createdAt: n.createdAt })),
    });
  });

  app.get('/api/notices/manage', async (req: Request, res: Response) => {
    if (!(await requireOwner(req, res))) return;
    await ensureAccessListFresh().catch(() => undefined);
    await readNoticesFromGist();
    res.json({ notices: forOwner(), codes: noticeCodes(), maxLength: MAX_NOTICE_LENGTH, saveError: noticeStatus.lastSaveError || null });
  });

  app.post('/api/notices/send', async (req: Request, res: Response) => {
    if (!(await requireOwner(req, res))) return;
    const body = (req.body || {}) as { text?: unknown; to?: unknown; style?: unknown; days?: unknown };
    const text = typeof body.text === 'string' ? body.text.replace(/\s+/g, ' ').trim() : '';
    if (!text) {
      res.status(400).json({ code: 'EMPTY', error: 'Type the notice first.' });
      return;
    }
    if (text.length > MAX_NOTICE_LENGTH) {
      res.status(400).json({ code: 'TOO_LONG', error: `A notice can be up to ${MAX_NOTICE_LENGTH} characters.` });
      return;
    }
    await ensureAccessListFresh().catch(() => undefined);
    const to = body.to === 'all' ? 'all' : normalizeAccessCode(body.to);
    if (to !== 'all' && !noticeCodes().some((c) => c.code === to)) {
      res.status(400).json({ code: 'UNKNOWN_CODE', error: 'That code is not in your list.' });
      return;
    }
    const days = Number(body.days);
    const now = Date.now();
    await readNoticesFromGist(true);
    const notice: Notice = {
      id: randomBytes(6).toString('hex'),
      text,
      to,
      style: body.style === 'banner' ? 'banner' : 'popup',
      createdAt: now,
      endsAt: days === 1 || days === 7 ? now + days * 24 * 60 * 60 * 1000 : null,
      t: now,
    };
    noticeStore = mergeNotices(noticeStore, [notice]);
    const saveError = await saveNoticesToGist();
    res.json({ id: notice.id, notices: forOwner(), saveError });
  });

  app.post('/api/notices/remove', async (req: Request, res: Response) => {
    if (!(await requireOwner(req, res))) return;
    const id = typeof req.body?.id === 'string' ? req.body.id : '';
    await readNoticesFromGist(true);
    const have = noticeStore.find((n) => n.id === id);
    if (!have) {
      res.status(404).json({ code: 'NOT_FOUND', error: 'That notice is already gone.' });
      return;
    }
    noticeStore = mergeNotices(noticeStore, [{ ...have, removed: true, t: Math.max(Date.now(), have.t + 1) }]);
    const saveError = await saveNoticesToGist();
    res.json({ notices: forOwner(), saveError });
  });
}

function registerProfileRoutes(app: express.Express): void {
  // Bigger bodies than the rest of the API: a TV's first sync sends its whole history
  const json = express.json({ limit: '1mb' });

  const householdFor = async (req: Request, res: Response): Promise<{ key: string; accessName: string } | null> => {
    const result = await checkAccess(req, req.headers[ACCESS_HEADER]);
    if (!result.ok) {
      res.status(result.status).json({ code: result.code, error: result.error });
      return null;
    }
    const code = normalizeAccessCode(req.headers[ACCESS_HEADER]);
    return { key: isAccessControlEnabled() && code ? code : 'open', accessName: result.name };
  };

  // Gist not readable yet: answer nothing rather than guess (a guess could undo what is saved there)
  const readyHousehold = async (key: string, res: Response): Promise<Household | null> => {
    const h = await loadHousehold(key);
    if (getAccessGistId() && h.readAt === 0) {
      res.status(503).json({ code: 'PROFILES_UNAVAILABLE', error: 'Profiles could not be loaded right now.' });
      return null;
    }
    return h;
  };

  const sendProfiles = (res: Response, h: Household, extra: Record<string, unknown> = {}) => {
    res.json({ profiles: liveProfiles(h.doc), max: MAX_PROFILES, now: Date.now(), ...extra });
  };

  // The profiles of this code. ensure=1: make the first one if there are none yet.
  app.get('/api/profiles', async (req: Request, res: Response) => {
    const who = await householdFor(req, res);
    if (!who) return;
    const h = await readyHousehold(who.key, res);
    if (!h) return;
    if (req.query.ensure === '1' && liveProfiles(h.doc).length === 0) {
      const now = Date.now();
      // The same id on every server copy: two TVs opening at once still make just one profile
      const id = createHash('sha256').update(`first-profile:${who.key}`).digest('hex').slice(0, 12);
      const old = h.doc.profiles[id];
      h.doc.profiles[id] = { id, name: defaultProfileName(who.accessName), color: PROFILE_COLORS[0], createdAt: now, t: Math.max(now, (old?.t ?? 0) + 1) };
      markHouseholdChanged(h);
    }
    sendProfiles(res, h);
  });

  app.post('/api/profiles/create', json, async (req: Request, res: Response) => {
    const who = await householdFor(req, res);
    if (!who) return;
    const name = cleanProfileName((req.body || {}).name);
    if (!name) {
      res.status(400).json({ code: 'NAME_REQUIRED', error: 'Type a name for the profile.' });
      return;
    }
    const h = await readyHousehold(who.key, res);
    if (!h) return;
    const live = liveProfiles(h.doc);
    if (live.length >= MAX_PROFILES) {
      res.status(409).json({ code: 'PROFILE_LIMIT', error: `A code can have ${MAX_PROFILES} profiles.` });
      return;
    }
    if (live.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
      res.status(409).json({ code: 'NAME_TAKEN', error: 'There is already a profile with that name.' });
      return;
    }
    const used = new Set(live.map((p) => p.color));
    const now = Date.now();
    const id = newProfileId();
    h.doc.profiles[id] = {
      id,
      name,
      color: PROFILE_COLORS.find((c) => !used.has(c)) ?? PROFILE_COLORS[live.length % PROFILE_COLORS.length],
      createdAt: now,
      t: now,
    };
    markHouseholdChanged(h);
    sendProfiles(res, h, { created: id });
  });

  app.post('/api/profiles/rename', json, async (req: Request, res: Response) => {
    const who = await householdFor(req, res);
    if (!who) return;
    const body = (req.body || {}) as { id?: unknown; name?: unknown };
    const name = cleanProfileName(body.name);
    const h = await readyHousehold(who.key, res);
    if (!h) return;
    const p = typeof body.id === 'string' ? h.doc.profiles[body.id] : undefined;
    if (!p || p.d) {
      res.status(404).json({ code: 'PROFILE_GONE', error: 'That profile was removed.' });
      return;
    }
    if (!name) {
      res.status(400).json({ code: 'NAME_REQUIRED', error: 'Type a name for the profile.' });
      return;
    }
    if (liveProfiles(h.doc).some((o) => o.id !== p.id && o.name.toLowerCase() === name.toLowerCase())) {
      res.status(409).json({ code: 'NAME_TAKEN', error: 'There is already a profile with that name.' });
      return;
    }
    h.doc.profiles[p.id] = { ...p, name, t: Math.max(Date.now(), p.t + 1) };
    markHouseholdChanged(h);
    sendProfiles(res, h);
  });

  app.post('/api/profiles/delete', json, async (req: Request, res: Response) => {
    const who = await householdFor(req, res);
    if (!who) return;
    const id = (req.body || {}).id;
    const h = await readyHousehold(who.key, res);
    if (!h) return;
    const p = typeof id === 'string' ? h.doc.profiles[id] : undefined;
    if (!p || p.d) {
      res.status(404).json({ code: 'PROFILE_GONE', error: 'That profile was removed.' });
      return;
    }
    if (liveProfiles(h.doc).length <= 1) {
      res.status(409).json({ code: 'LAST_PROFILE', error: 'The last profile cannot be removed.' });
      return;
    }
    h.doc.profiles[p.id] = { ...p, t: Math.max(Date.now(), p.t + 1), d: 1 };
    markHouseholdChanged(h);
    sendProfiles(res, h);
  });

  // A TV sends what changed on it and gets back what changed elsewhere since it last asked
  app.post('/api/profiles/sync', json, async (req: Request, res: Response) => {
    const who = await householdFor(req, res);
    if (!who) return;
    const body = (req.body || {}) as { profile?: unknown; since?: unknown; changes?: unknown };
    const h = await readyHousehold(who.key, res);
    if (!h) return;
    const pid = typeof body.profile === 'string' ? body.profile : '';
    const p = h.doc.profiles[pid];
    if (!p || p.d) {
      res.status(404).json({ code: 'PROFILE_GONE', error: 'That profile was removed.', profiles: liveProfiles(h.doc) });
      return;
    }
    const now = Date.now();
    const cols = (h.doc.data[pid] ||= {});
    let changed = false;
    if (body.changes && typeof body.changes === 'object') {
      for (const [col, items] of Object.entries(body.changes as Record<string, unknown>)) {
        if (!isProfileCollection(col) || !items || typeof items !== 'object') continue;
        const incoming: SyncItems = {};
        for (const [id, raw] of Object.entries(items as Record<string, unknown>)) {
          if (id.length > 200) continue;
          const e = cleanEntry(raw);
          if (!e || (e.v !== undefined && JSON.stringify(e.v).length > MAX_SYNC_ITEM_BYTES)) continue;
          incoming[id] = e;
        }
        if (!Object.keys(incoming).length) continue;
        const before = cols[col] || {};
        const merged = mergeSyncItems(before, incoming, now);
        if (Object.keys(merged).some((id) => merged[id] !== before[id])) changed = true;
        cols[col] = merged;
      }
    }
    if (changed) markHouseholdChanged(h);
    const since = Number(body.since) || 0;
    const news: Partial<Record<ProfileCollection, SyncItems>> = {};
    for (const col of PROFILE_COLLECTIONS) {
      const items = h.doc.data[pid]?.[col];
      if (!items) continue;
      const out: SyncItems = {};
      for (const [id, e] of Object.entries(items)) {
        if ((e.s || 0) > since) out[id] = e.d ? { t: e.t, d: 1 } : { t: e.t, v: e.v };
      }
      if (Object.keys(out).length) news[col] = out;
    }
    sendProfiles(res, h, { data: news });
  });
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  const smallJson = express.json({ limit: '64kb' });
  // Profile sync has its own, bigger limit (see registerProfileRoutes)
  app.use((req, res, next) => (req.path.startsWith('/api/profiles') ? next() : smallJson(req, res, next)));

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
        tvLimits: {
          defaultLimit: defaultDeviceLimit(),
          active: deviceLimitsActive(),
          listReadFromGist: deviceStatus.loadedFromGist,
          canSave: deviceStatus.lastSaveOk,
          lastSavedSecondsAgo: deviceStatus.lastSavedAt
            ? Math.round((Date.now() - deviceStatus.lastSavedAt) / 1000)
            : null,
          saveError: deviceStatus.lastSaveError || null,
        },
      },
      profiles: {
        households: households.size,
        lastSavedSecondsAgo: profileStatus.lastSavedAt ? Math.round((Date.now() - profileStatus.lastSavedAt) / 1000) : null,
        saveError: profileStatus.lastSaveError || null,
        readError: profileStatus.lastReadError || null,
        waitingToSave: Array.from(households.values()).some((h) => h.dirty),
      },
      youtube: {
        lastOkSecondsAgo: youTubeStatus.lastOkAt ? Math.round((Date.now() - youTubeStatus.lastOkAt) / 1000) : null,
        lastErrorSecondsAgo: youTubeStatus.lastErrorAt
          ? Math.round((Date.now() - youTubeStatus.lastErrorAt) / 1000)
          : null,
        lastError: youTubeStatus.lastError || null,
        lastYouTubeHttpStatus: youTubeStatus.lastHttpStatus,
        oldResultsShownSecondsAgo: youTubeStatus.staleServedAt
          ? Math.round((Date.now() - youTubeStatus.staleServedAt) / 1000)
          : null,
      },
    });
  });

  // Lets the app ask "is my saved code still good?" and check a newly typed one.
  app.post('/api/access/check', async (req: Request, res: Response) => {
    const body = (req.body || {}) as { code?: unknown; typed?: unknown };
    const result = await checkAccess(req, body.code ?? req.headers[ACCESS_HEADER], body.typed === true);
    if (result.ok) {
      res.json({ ok: true, required: isAccessControlEnabled(), name: result.name, owner: Boolean(result.owner) });
    } else {
      res.status(result.status).json({ ok: false, code: result.code, error: result.error });
    }
  });

  const requireOwner = async (req: Request, res: Response): Promise<boolean> => {
    const result = await checkAccess(req, req.headers[ACCESS_HEADER]);
    if (result.ok && result.owner) return true;
    res.status(403).json({ code: 'OWNER_ONLY', error: 'Only the owner code can see this.' });
    return false;
  };

  app.get('/api/access/devices', async (req: Request, res: Response) => {
    if (!(await requireOwner(req, res))) return;
    await ensureAccessListFresh().catch(() => undefined);
    const thisDevice = cleanDeviceId(req.headers[DEVICE_HEADER]);
    const entries = new Map<string, AccessEntry>();
    const fixed = envValue('ACCESS_CODES');
    if (fixed) parseAccessList(fixed, entries);
    for (const [code, entry] of accessList.codes) entries.set(code, entry);
    const people = Array.from(entries.entries()).map(([code, entry]) => ({
      name: entry.name,
      code,
      limit: entry.limit ?? defaultDeviceLimit(),
      devices: activeDevices(code).map((d) => ({
        id: d.id,
        name: d.name,
        firstAt: d.firstAt,
        lastAt: d.lastAt,
        thisDevice: d.id === thisDevice,
      })),
    }));
    res.json({
      people,
      defaultLimit: defaultDeviceLimit(),
      forgetDays: Math.round(DEVICE_FORGET_MS / (24 * 60 * 60 * 1000)),
      limitsActive: deviceLimitsActive(),
      saveError: deviceStatus.lastSaveError || null,
    });
  });

  // Owner only: what each code's profiles watch (from the synced profile lists)
  app.get('/api/access/activity', async (req: Request, res: Response) => {
    if (!(await requireOwner(req, res))) return;
    await ensureAccessListFresh().catch(() => undefined);
    const entries = new Map<string, AccessEntry>();
    const fixed = envValue('ACCESS_CODES');
    if (fixed) parseAccessList(fixed, entries);
    for (const [code, entry] of accessList.codes) entries.set(code, entry);
    const owner = normalizeAccessCode(envValue('OWNER_ACCESS_CODE'));
    const people: Array<{ name: string; code: string; owner: boolean }> = [];
    if (owner) people.push({ name: 'You', code: owner, owner: true });
    for (const [code, entry] of entries) if (code !== owner) people.push({ name: entry.name, code, owner: false });

    const out = [];
    for (const person of people) {
      const h = await loadHousehold(person.code);
      const profiles = liveProfiles(h.doc).map((p) => {
        const data = h.doc.data[p.id] || {};
        return { ...p, items: profileActivity(data) };
      });
      const lastAt = Math.max(0, ...profiles.flatMap((p) => p.items.map((i) => i.at)));
      out.push({ ...person, lastAt, profiles });
    }
    out.sort((a, b) => Number(b.owner) - Number(a.owner) || b.lastAt - a.lastAt);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ people: out, now: Date.now(), nowWindowMs: ACTIVITY_NOW_MS });
  });

  app.post('/api/access/devices/remove', async (req: Request, res: Response) => {
    if (!(await requireOwner(req, res))) return;
    const body = (req.body || {}) as { code?: unknown; id?: unknown };
    const code = normalizeAccessCode(body.code);
    const id = cleanDeviceId(body.id);
    const list = code ? deviceStore.codes[code] ?? [] : [];
    if (!code || !id || !list.some((d) => d.id === id)) {
      res.status(404).json({ code: 'NOT_FOUND', error: 'That TV is not on this code.' });
      return;
    }
    deviceStore.codes[code] = list.filter((d) => d.id !== id);
    deviceStore.removed[`${code}|${id}`] = Date.now();
    scheduleDeviceSave();
    res.json({ ok: true });
  });

  registerProfileRoutes(app);
  registerNoticeRoutes(app, requireOwner);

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

  // A show's full episodes in order: ?q=show name (see findYouTubeEpisodes)
  app.get('/api/youtube/episodes', async (req: Request, res: Response) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!query) {
      res.json({ show: '', playlist: null, channel: '', seasons: [], others: [] });
      return;
    }
    if (query.length > 120) {
      res.status(400).json({ code: 'INVALID_QUERY', error: 'Search is too long.' });
      return;
    }
    try {
      const result = await findYouTubeEpisodes(query);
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
