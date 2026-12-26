import { accessHeaders, isAccessErrorCode, reportAccessLocked } from './access';

// Profiles ("Rocky", "Mom", ...) belong to the access code: every TV using the code sees the
// same ones. Each profile keeps its own Continue Watching, My List and YouTube history; on
// this device they live under "<key>@<profile id>" (see profileKey) and profileSync.ts keeps
// them the same on every TV.

export interface Profile {
  id: string;
  name: string;
  color: string;
  createdAt: number;
}

export interface ProfilesResponse {
  profiles: Profile[];
  max: number;
  now: number;
  created?: string;
}

/** The code's profiles changed (any answer from the server carries the list) */
export const PROFILES_EVENT = 'marquee:profiles';

const ACTIVE_KEY = 'marquee-active-profile-v1';
const CACHE_KEY = 'marquee-profiles-cache-v1';
// Set once this device's history from before profiles was moved into a profile
const MIGRATED_KEY = 'marquee-profiles-migrated-v1';

let activeProfileId = '';

/** The profile this app is showing ('' before one is chosen, or when profiles are unavailable) */
export function getActiveProfileId(): string {
  return activeProfileId;
}

/** Where a per-profile list is kept on this device */
export function profileKey(baseKey: string, profileId = activeProfileId): string {
  return profileId ? `${baseKey}@${profileId}` : baseKey;
}

export function setActiveProfile(id: string): void {
  activeProfileId = id;
  try {
    if (id) localStorage.setItem(ACTIVE_KEY, id);
  } catch {
    // ignore
  }
}

/** The profile this device used last (picked again, or preselected on "Who's watching?") */
export function getLastProfileId(): string {
  try {
    return localStorage.getItem(ACTIVE_KEY) || '';
  } catch {
    return '';
  }
}

export function readCachedProfiles(): Profile[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(CACHE_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter((p) => p && typeof p.id === 'string') : [];
  } catch {
    return [];
  }
}

function cacheProfiles(profiles: Profile[]): void {
  try {
    const text = JSON.stringify(profiles);
    if (localStorage.getItem(CACHE_KEY) === text) return;
    localStorage.setItem(CACHE_KEY, text);
  } catch {
    // ignore
  }
  window.dispatchEvent(new CustomEvent(PROFILES_EVENT, { detail: { profiles } }));
}

export class ProfileError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

async function profileRequest<T extends { profiles?: Profile[] }>(
  path: string,
  body?: unknown,
  timeoutMs = 10000
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...accessHeaders(), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      keepalive: body !== undefined && JSON.stringify(body).length < 60000,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new ProfileError('OFFLINE', 'Could not reach the server.');
  }
  const payload = (await response.json().catch(() => ({}))) as T & { code?: string; error?: string };
  if (Array.isArray(payload.profiles)) cacheProfiles(payload.profiles);
  if (!response.ok) {
    const code = typeof payload.code === 'string' ? payload.code : 'REQUEST_FAILED';
    if (response.status === 401 && isAccessErrorCode(code)) reportAccessLocked(code);
    throw new ProfileError(code, typeof payload.error === 'string' ? payload.error : 'Something went wrong.');
  }
  return payload;
}

/** ensure: the server makes the first profile if this code has none yet */
export function fetchProfiles(ensure = false): Promise<ProfilesResponse> {
  return profileRequest<ProfilesResponse>(`/api/profiles${ensure ? '?ensure=1' : ''}`, undefined, 6000);
}

export function createProfile(name: string): Promise<ProfilesResponse> {
  return profileRequest<ProfilesResponse>('/api/profiles/create', { name });
}

export function renameProfile(id: string, name: string): Promise<ProfilesResponse> {
  return profileRequest<ProfilesResponse>('/api/profiles/rename', { id, name });
}

export function deleteProfile(id: string): Promise<ProfilesResponse> {
  return profileRequest<ProfilesResponse>('/api/profiles/delete', { id });
}

export interface SyncEntry {
  t: number;
  v?: unknown;
  d?: 1;
}
export type SyncChanges = Record<string, Record<string, SyncEntry>>;
export interface SyncResponse extends ProfilesResponse {
  data: SyncChanges;
}

export function postProfileSync(profile: string, since: number, changes: SyncChanges): Promise<SyncResponse> {
  return profileRequest<SyncResponse>('/api/profiles/sync', { profile, since, changes }, 15000);
}

/** Whether this device's lists from before profiles still need moving into a profile */
export function needsMigration(): boolean {
  try {
    return localStorage.getItem(MIGRATED_KEY) !== '1';
  } catch {
    return false;
  }
}

export function markMigrated(): void {
  try {
    localStorage.setItem(MIGRATED_KEY, '1');
  } catch {
    // ignore
  }
}

export function profileInitial(name: string): string {
  return (name.trim()[0] || '?').toUpperCase();
}
