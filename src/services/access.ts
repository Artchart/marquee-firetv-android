// Access code kept on this device and sent with every API request.
// The server decides whether a code is valid; this file only stores it and
// tells the app when the server says it is missing or no longer valid.

const STORAGE_KEY = 'marquee-access-code';
export const ACCESS_HEADER = 'x-marquee-access';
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

export function accessHeaders(): Record<string, string> {
  const code = getAccessCode();
  return code ? { [ACCESS_HEADER]: code } : {};
}

export function isAccessErrorCode(code: string): boolean {
  return code === 'ACCESS_REQUIRED' || code === 'ACCESS_DENIED';
}

export function reportAccessLocked(reason: string): void {
  window.dispatchEvent(new CustomEvent(ACCESS_LOCKED_EVENT, { detail: { reason } }));
}

export type AccessCheckResult =
  | { status: 'ok'; required: boolean }
  | { status: 'denied'; message: string }
  | { status: 'throttled'; message: string }
  | { status: 'offline' };

export async function checkAccessCode(code: string): Promise<AccessCheckResult> {
  try {
    const response = await fetch('/api/access/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    const payload = await response.json().catch(() => ({}));
    if (response.ok && payload?.ok) {
      return { status: 'ok', required: payload.required !== false };
    }
    const message = typeof payload?.error === 'string' ? payload.error : 'This access code is not valid.';
    if (response.status === 429) return { status: 'throttled', message };
    if (response.status === 401 || response.status === 403) return { status: 'denied', message };
    return { status: 'offline' };
  } catch {
    return { status: 'offline' };
  }
}
