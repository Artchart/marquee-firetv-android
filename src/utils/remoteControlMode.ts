import { useSyncExternalStore } from 'react';

export type RemoteControlMode = 'button' | 'mouse';

const REMOTE_CONTROL_MODE_KEY = 'marquee_remote_control_mode_v1';

declare global {
  interface Window {
    __MARQUEE_NATIVE_POINTER__?: boolean;
    MarqueeNative?: {
      setIframeFocused?: (focused: boolean) => void;
      setIframeMenuOpen?: (open: boolean) => void;
      /** A control inside the video player is highlighted (newer app builds). */
      setIframeControlsActive?: (active: boolean) => void;
      setRemoteControlMode?: (mode: RemoteControlMode) => void;
      /** Full-screen TV player open: Back and Menu are routed to the page. */
      setWatchMode?: (active: boolean) => void;
      /** Opens the Fire TV app's own menu (updates, reload, ...). */
      openAppMenu?: () => void;
      /** Checks GitHub for a newer app version and offers Update Now. */
      checkForUpdates?: () => void;
      getAppVersion?: () => string;
      /** Shows the TV's on-screen keyboard for the focused text box (app 1.0.17+). */
      showKeyboard?: () => void;
      /** This TV's fixed ID (same after a reinstall), for access-code TV limits (newer app builds). */
      getDeviceId?: () => string;
      /** e.g. "Amazon AFTKA" */
      getDeviceName?: () => string;
    };
  }
}

const listeners = new Set<() => void>();

function readStoredMode(): RemoteControlMode {
  if (typeof window === 'undefined') return 'button';
  try {
    const raw = window.localStorage.getItem(REMOTE_CONTROL_MODE_KEY);
    return raw === 'mouse' ? 'mouse' : 'button';
  } catch {
    return 'button';
  }
}

let currentMode: RemoteControlMode = readStoredMode();

function notifyListeners() {
  for (const listener of listeners) {
    listener();
  }
}

export function syncNativeRemoteControlMode(mode: RemoteControlMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.MarqueeNative?.setRemoteControlMode?.(mode);
  } catch {
    // Ignore bridge errors in browser environments
  }
}

export function getRemoteControlMode(): RemoteControlMode {
  return currentMode;
}

export function setRemoteControlMode(nextMode: RemoteControlMode): void {
  const normalized: RemoteControlMode = nextMode === 'mouse' ? 'mouse' : 'button';
  const changed = currentMode !== normalized;
  currentMode = normalized;

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(REMOTE_CONTROL_MODE_KEY, normalized);
    } catch {
      // Ignore storage write failures
    }
    syncNativeRemoteControlMode(normalized);
  }

  if (changed) {
    notifyListeners();
  }
}

export function toggleRemoteControlMode(): RemoteControlMode {
  const next: RemoteControlMode = currentMode === 'button' ? 'mouse' : 'button';
  setRemoteControlMode(next);
  return next;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useRemoteControlMode(): {
  mode: RemoteControlMode;
  setMode: (mode: RemoteControlMode) => void;
  toggleMode: () => RemoteControlMode;
} {
  const mode = useSyncExternalStore<RemoteControlMode>(
    subscribe,
    getRemoteControlMode,
    () => 'button'
  );
  return {
    mode,
    setMode: setRemoteControlMode,
    toggleMode: toggleRemoteControlMode,
  };
}

// Listen for mode changes triggered from the native Fire TV Quick Menu or other tabs
if (typeof window !== 'undefined') {
  syncNativeRemoteControlMode(currentMode);

  window.addEventListener('marquee:set-control-mode', (e: Event) => {
    const detail = (e as CustomEvent<unknown>).detail;
    if (detail === 'button' || detail === 'mouse') {
      setRemoteControlMode(detail);
    }
  });

  window.addEventListener('storage', (e) => {
    if (e.key === REMOTE_CONTROL_MODE_KEY) {
      const next: RemoteControlMode = e.newValue === 'mouse' ? 'mouse' : 'button';
      if (currentMode !== next) {
        currentMode = next;
        syncNativeRemoteControlMode(next);
        notifyListeners();
      }
    }
  });
}
