// Access code kept on this device and sent with every API request.
// The server decides whether a code is valid; this file only stores it and
// tells the app when the server says it is missing or no longer valid.
//
// Each request also says which TV (or browser) it comes from, because a code works on a limited
// number of TVs: inside the Fire TV app that is the TV's own fixed ID (the same after a
// reinstall), in a browser a random ID saved on first use.

const STORAGE_KEY = 'marquee-access-code';
const DEVICE_ID_KEY = 'marquee-device-id';
export const ACCESS_HEADER = 'x-marquee-access';
const DEVICE_HEADER = 'x-marquee-device';
const DEVICE_NAME_HEADER = 'x-marquee-device-name';
const DEVICE_PREV_HEADER = 'x-marquee-device-prev';
export const ACCESS_LOCKED_EVENT = 'marquee:access-locked';

export function getAccessCode(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function setAccessCode(code: string): void {
  try {
    if (code) localStorage.setItem(STORAGE_KEY, code);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage can be unavailable in private modes; the code then lasts this session only.
  }
}

function randomId(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

let memoryDeviceId = '';

/** This browser's own ID (made once, kept in this browser) */
function browserDeviceId(create: boolean): string {
  try {
    const saved = localStorage.getItem(DEVICE_ID_KEY);
    if (saved) return saved;
    if (!create) return '';
    const id = `w-${randomId()}`;
    localStorage.setItem(DEVICE_ID_KEY, id);
    return id;
  } catch {
    if (!memoryDeviceId && create) memoryDeviceId = `w-${randomId()}`;
    return memoryDeviceId;
  }
}

function nativeDeviceId(): string {
  try {
    const raw = window.MarqueeNative?.getDeviceId?.() ?? '';
    const clean = raw.replace(/[^A-Za-z0-9]/g, '').slice(0, 64);
    return clean.length >= 6 ? `a-${clean}` : '';
  } catch {
    return '';
  }
}

function deviceName(): string {
  try {
    const native = window.MarqueeNative?.getDeviceName?.();
    if (native) return native;
  } catch {
    // fall back to the browser's description
  }
  const ua = navigator.userAgent;
  if (/AFT\w+/.test(ua)) return `Fire TV (${ua.match(/AFT\w+/)![0]})`;
  if (window.MarqueeNative) return 'Marquee app';
  if (/iPhone/.test(ua)) return 'iPhone browser';
  if (/iPad/.test(ua)) return 'iPad browser';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Android phone browser' : 'Android tablet browser';
  if (/Windows/.test(ua)) return 'Windows computer browser';
  if (/Macintosh/.test(ua)) return 'Mac browser';
  if (/CrOS/.test(ua)) return 'Chromebook browser';
  return 'Web browser';
}

/** Which TV / browser this is, sent with every request */
export function deviceHeaders(): Record<string, string> {
  const native = nativeDeviceId();
  const headers: Record<string, string> = {
    [DEVICE_HEADER]: native || browserDeviceId(true),
    [DEVICE_NAME_HEADER]: encodeURIComponent(deviceName()),
  };
  // A TV that used the website's ID before the app update keeps its slot
  if (native) {
    const old = browserDeviceId(false);
    if (old) headers[DEVICE_PREV_HEADER] = old;
  }
  return headers;
}

export function accessHeaders(): Record<string, string> {
  const code = getAccessCode();
  return code ? { [ACCESS_HEADER]: code, ...deviceHeaders() } : deviceHeaders();
}

export function isAccessErrorCode(code: string): boolean {
  return (
    code === 'ACCESS_REQUIRED' ||
    code === 'ACCESS_DENIED' ||
    code === 'DEVICE_LIMIT' ||
    code === 'DEVICE_REMOVED'
  );
}

/** What the code screen says when the app was locked for this reason */
export function lockedMessage(reason: string): string {
  if (reason === 'DEVICE_REMOVED') return 'This TV was removed from this access code. Type the code again to use it here.';
  if (reason === 'DEVICE_LIMIT') return 'This code is already used on the most TVs it allows. Ask for a new code.';
  return getAccessCode() ? 'Your access code is no longer valid.' : '';
}

export function reportAccessLocked(reason: string): void {
  window.dispatchEvent(new CustomEvent(ACCESS_LOCKED_EVENT, { detail: { reason } }));
}

/** Fired when the code in use turns out to be (or stop being) the owner code */
export const OWNER_EVENT = 'marquee:owner';
let usingOwnerCode = false;

/** The owner code (OWNER_ACCESS_CODE) is the one in use, as the server last said */
export function isOwnerCode(): boolean {
  return usingOwnerCode;
}

function setUsingOwnerCode(owner: boolean): void {
  if (owner === usingOwnerCode) return;
  usingOwnerCode = owner;
  window.dispatchEvent(new CustomEvent(OWNER_EVENT));
}

export type AccessCheckResult =
  | { status: 'ok'; required: boolean; owner: boolean }
  | { status: 'denied'; message: string; code: string }
  | { status: 'throttled'; message: string }
  | { status: 'offline' };

/** typed: the code was just typed on the code screen (a TV removed by the owner may sign in again) */
export async function checkAccessCode(code: string, typed = false): Promise<AccessCheckResult> {
  try {
    const response = await fetch('/api/access/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...deviceHeaders() },
      body: JSON.stringify({ code, typed }),
    });
    const payload = await response.json().catch(() => ({}));
    if (response.ok && payload?.ok) {
      setUsingOwnerCode(payload.owner === true);
      return { status: 'ok', required: payload.required !== false, owner: payload.owner === true };
    }
    const message = typeof payload?.error === 'string' ? payload.error : 'This access code is not valid.';
    const errorCode = typeof payload?.code === 'string' ? payload.code : 'ACCESS_DENIED';
    if (response.status === 429) return { status: 'throttled', message };
    if (response.status === 401 || response.status === 403) {
      setUsingOwnerCode(false);
      return { status: 'denied', message, code: errorCode };
    }
    return { status: 'offline' };
  } catch {
    return { status: 'offline' };
  }
}
