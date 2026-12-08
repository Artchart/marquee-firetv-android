import { useEffect, useRef } from 'react';
import type { NavDirection } from './useRouter';

interface UseTvNavigationOptions {
  routeKey: string;
  navDirection?: NavDirection;
  onBack: () => void;
}

type Direction = 'up' | 'down' | 'left' | 'right';

declare global {
  interface Window {
    __MARQUEE_IS_TV__?: boolean;
  }
}

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'a[href]',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[data-tv-focusable="true"]',
].join(', ');

function isTvEnvironment(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.__MARQUEE_IS_TV__ === true) return true;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  return /\b(AFT[A-Z0-9]*|FireTV|Android TV|GoogleTV|SMART-TV|SmartTV|BRAVIA|MIBOX|SHIELD|TPM\d+)\b/i.test(
    ua
  );
}

function isElementNavigable(el: HTMLElement): boolean {
  if (el.dataset.tvSkip === 'true') return false;
  if (el.tabIndex < 0) return false;
  if (el.tagName === 'IFRAME') return false;
  if (el.closest('[aria-hidden="true"]')) return false;

  const style = window.getComputedStyle(el);
  if (
    style.display === 'none' ||
    style.visibility === 'hidden' ||
    style.pointerEvents === 'none'
  ) {
    return false;
  }

  const rect = el.getBoundingClientRect();
  return rect.width >= 2 && rect.height >= 2;
}

function getAllNavigableElements(): HTMLElement[] {
  const nodes = Array.from(document.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return nodes.filter(isElementNavigable);
}

function getDirectionFromKey(e: KeyboardEvent): Direction | null {
  switch (e.key) {
    case 'ArrowUp':
    case 'Up':
    case 'DPAD_UP':
      return 'up';
    case 'ArrowDown':
    case 'Down':
    case 'DPAD_DOWN':
      return 'down';
    case 'ArrowLeft':
    case 'Left':
    case 'DPAD_LEFT':
      return 'left';
    case 'ArrowRight':
    case 'Right':
    case 'DPAD_RIGHT':
      return 'right';
    default:
      break;
  }

  // Legacy Android WebView keyCode fallbacks when e.key is 'Unidentified'
  switch (e.keyCode) {
    case 19:
    case 38:
      return 'up';
    case 20:
    case 40:
      return 'down';
    case 21:
    case 37:
      return 'left';
    case 22:
    case 39:
      return 'right';
    default:
      return null;
  }
}

function isSelectKey(e: KeyboardEvent): boolean {
  return (
    e.key === 'Enter' ||
    e.key === 'NumpadEnter' ||
    e.key === 'Select' ||
    e.key === 'DPAD_CENTER' ||
    e.keyCode === 23 ||
    e.keyCode === 66 ||
    e.keyCode === 96
  );
}

function isNativeClickOnEnterElement(el: HTMLElement): boolean {
  return (
    el.tagName === 'BUTTON' ||
    el.tagName === 'A' ||
    el.tagName === 'SELECT' ||
    el.tagName === 'INPUT' ||
    el.tagName === 'TEXTAREA'
  );
}

function isBackKey(e: KeyboardEvent): boolean {
  return (
    e.key === 'Escape' ||
    e.key === 'BrowserBack' ||
    e.key === 'GoBack' ||
    e.key === 'XF86Back' ||
    e.keyCode === 4 ||
    e.keyCode === 461 ||
    e.keyCode === 10009
  );
}

function getMediaKeyAction(e: KeyboardEvent): 'toggle' | 'forward' | 'rewind' | null {
  if (
    e.key === 'MediaPlayPause' ||
    e.key === 'MediaPlay' ||
    e.key === 'MediaPause' ||
    e.keyCode === 85 ||
    e.keyCode === 126 ||
    e.keyCode === 127 ||
    e.keyCode === 179
  ) {
    return 'toggle';
  }
  if (e.key === 'MediaFastForward' || e.keyCode === 90) {
    return 'forward';
  }
  if (e.key === 'MediaRewind' || e.keyCode === 89) {
    return 'rewind';
  }
  return null;
}

function isTextInputElement(el: Element | null): el is HTMLInputElement | HTMLTextAreaElement {
  if (!el) return false;
  if (el.tagName === 'TEXTAREA') return true;
  if (el.tagName === 'INPUT') {
    const type = (el as HTMLInputElement).type.toLowerCase();
    return ['text', 'search', 'email', 'url', 'tel', 'password', 'number'].includes(type);
  }
  return false;
}

function scrollFocusedIntoView(el: HTMLElement) {
  const scrollRow = el.closest('[data-tv-row], .overflow-x-auto') as HTMLElement | null;
  if (scrollRow && scrollRow.scrollWidth > scrollRow.clientWidth) {
    el.scrollIntoView({
      behavior: 'smooth',
      block: 'nearest',
      inline: 'center',
    });
  } else {
    el.scrollIntoView({
      behavior: 'smooth',
      block: 'nearest',
      inline: 'nearest',
    });
  }

  // Keep vertical clearance below fixed top navbar and above fixed bottom mobile bar
  window.requestAnimationFrame(() => {
    if (el.closest('header') || el.closest('[data-tv-bottom-nav="true"]')) {
      return;
    }
    const rect = el.getBoundingClientRect();
    const topSafe = 86;
    const bottomNavEl = document.querySelector<HTMLElement>('[data-tv-bottom-nav="true"]');
    const hasBottomNav =
      bottomNavEl && window.getComputedStyle(bottomNavEl).display !== 'none';
    const bottomSafe = window.innerHeight - (hasBottomNav ? 76 : 28);
    if (rect.top < topSafe) {
      window.scrollBy({ top: rect.top - topSafe, behavior: 'smooth' });
    } else if (rect.bottom > bottomSafe) {
      window.scrollBy({ top: rect.bottom - bottomSafe, behavior: 'smooth' });
    }
  });
}

function findNextInRow(
  current: HTMLElement,
  row: HTMLElement,
  dir: 'left' | 'right'
): HTMLElement | null {
  const rowItems = Array.from(row.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    isElementNavigable
  );
  if (rowItems.length === 0) return null;

  const idx = rowItems.indexOf(current);
  if (idx === -1) return rowItems[0];

  const nextIdx = dir === 'right' ? idx + 1 : idx - 1;
  if (nextIdx >= 0 && nextIdx < rowItems.length) {
    return rowItems[nextIdx];
  }
  return null;
}

interface BoxCoords {
  left: number;
  right: number;
  top: number;
  bottom: number;
  cx: number;
  cy: number;
}

function getDocumentBox(el: HTMLElement, scrollHeight: number): BoxCoords {
  const rect = el.getBoundingClientRect();
  const inHeader = Boolean(el.closest('header'));
  const inBottomNav = Boolean(el.closest('[data-tv-bottom-nav="true"]'));

  let top = rect.top + window.scrollY;
  let bottom = rect.bottom + window.scrollY;

  // Anchor fixed top navbar to document top (y=0) so it never steals Up from scrolled rows
  if (inHeader) {
    top = rect.top;
    bottom = rect.bottom;
  } else if (inBottomNav) {
    top = scrollHeight + rect.top;
    bottom = scrollHeight + rect.bottom;
  }

  const left = rect.left + window.scrollX;
  const right = rect.right + window.scrollX;

  return {
    left,
    right,
    top,
    bottom,
    cx: (left + right) / 2,
    cy: (top + bottom) / 2,
  };
}

function findBestCandidate(
  current: HTMLElement,
  candidates: HTMLElement[],
  dir: Direction
): HTMLElement | null {
  const scrollHeight = Math.max(
    document.documentElement.scrollHeight,
    document.body.scrollHeight,
    window.innerHeight
  );
  const a = getDocumentBox(current, scrollHeight);
  const currentRow = current.closest('[data-tv-row]');

  let best: HTMLElement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const cand of candidates) {
    if (cand === current) continue;

    // Never jump vertically to a sibling inside the exact same single-line horizontal row
    if ((dir === 'up' || dir === 'down') && currentRow && cand.closest('[data-tv-row]') === currentRow) {
      continue;
    }

    const b = getDocumentBox(cand, scrollHeight);

    if (dir === 'up') {
      if (b.cy >= a.cy - 6 || b.bottom > a.bottom - 4) continue;
    } else if (dir === 'down') {
      if (b.cy <= a.cy + 6 || b.top < a.top + 4) continue;
    } else if (dir === 'left') {
      if (b.cx >= a.cx - 4) continue;
    } else if (dir === 'right') {
      if (b.cx <= a.cx + 4) continue;
    }

    if (dir === 'up' || dir === 'down') {
      // Edge-to-edge gap handles tall poster cards vs thin buttons fairly
      const edgeGap =
        dir === 'down' ? Math.max(0, b.top - a.bottom) : Math.max(0, a.top - b.bottom);
      const centerDeltaY = Math.abs(b.cy - a.cy);
      const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const crossGap =
        overlapX > 0
          ? 0
          : Math.min(Math.abs(b.left - a.right), Math.abs(a.left - b.right));

      const score =
        edgeGap * 2.5 + centerDeltaY * 0.12 + crossGap * 1.15 + Math.abs(b.cx - a.cx) * 0.08;
      if (score < bestScore) {
        bestScore = score;
        best = cand;
      }
    } else {
      const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (overlapY <= -28) continue;

      const edgeGap =
        dir === 'right' ? Math.max(0, b.left - a.right) : Math.max(0, a.left - b.right);
      const crossGap =
        overlapY > 0
          ? 0
          : Math.min(Math.abs(b.top - a.bottom), Math.abs(a.top - b.bottom));

      const score = edgeGap + Math.abs(b.cx - a.cx) * 0.1 + crossGap * 3.0;
      if (score < bestScore) {
        bestScore = score;
        best = cand;
      }
    }
  }

  return best;
}

function getElementFocusKey(el: HTMLElement): string | null {
  if (el.dataset.tvFocusKey) return el.dataset.tvFocusKey;
  if (el.id) return `#${el.id}`;
  return null;
}

export function useTvNavigation({
  routeKey,
  navDirection = 'push',
  onBack,
}: UseTvNavigationOptions) {
  const tvModeActiveRef = useRef(false);
  const lastPointerPosRef = useRef<{ x: number; y: number } | null>(null);
  const routeKeyRef = useRef(routeKey);
  const focusHistoryMapRef = useRef<Map<string, string>>(new Map());
  const userInteractedOnRouteRef = useRef(false);

  routeKeyRef.current = routeKey;

  const enableTvMode = () => {
    if (!tvModeActiveRef.current) {
      tvModeActiveRef.current = true;
      document.documentElement.setAttribute('data-tv-nav', 'true');
    }
  };

  const disableTvMode = () => {
    if (isTvEnvironment()) return;
    if (tvModeActiveRef.current) {
      tvModeActiveRef.current = false;
      document.documentElement.removeAttribute('data-tv-nav');
    }
  };

  // Detect Fire TV / Android TV environment on startup or native bridge event
  useEffect(() => {
    const syncTvFlag = () => {
      if (isTvEnvironment()) {
        enableTvMode();
        const active = document.activeElement as HTMLElement | null;
        if (!active || active === document.body) {
          const target =
            document.querySelector<HTMLElement>('[data-tv-autofocus="true"]') ||
            getAllNavigableElements().find((el) => !el.closest('header'));
          if (target && isElementNavigable(target)) {
            target.focus({ preventScroll: true });
          }
        }
      }
    };

    syncTvFlag();
    window.addEventListener('marquee:tv-detected', syncTvFlag);
    return () => window.removeEventListener('marquee:tv-detected', syncTvFlag);
  }, []);

  // Track last focused navigable control per route for Back-navigation focus restoration
  useEffect(() => {
    const handleFocusIn = (e: FocusEvent) => {
      const target = e.target;
      if (!(target instanceof HTMLElement)) return;
      if (!isElementNavigable(target)) return;
      const key = getElementFocusKey(target);
      if (key) {
        focusHistoryMapRef.current.set(routeKeyRef.current, key);
      }
    };

    document.addEventListener('focusin', handleFocusIn, true);
    return () => document.removeEventListener('focusin', handleFocusIn, true);
  }, []);

  // Focus saved item (on Back) or primary autofocus landmark when route changes in TV mode
  useEffect(() => {
    userInteractedOnRouteRef.current = false;
    if (!tvModeActiveRef.current && !isTvEnvironment()) return;
    enableTvMode();

    const savedKey =
      navDirection === 'pop' ? focusHistoryMapRef.current.get(routeKey) ?? null : null;

    const tryFocusTarget = (allowFallback: boolean): boolean => {
      if (userInteractedOnRouteRef.current) return true;

      if (savedKey) {
        const matched = savedKey.startsWith('#')
          ? document.getElementById(savedKey.slice(1))
          : Array.from(document.querySelectorAll<HTMLElement>('[data-tv-focus-key]')).find(
              (node) => node.dataset.tvFocusKey === savedKey
            );
        if (matched && isElementNavigable(matched)) {
          matched.focus({ preventScroll: true });
          scrollFocusedIntoView(matched);
          return true;
        }
      }

      if (!allowFallback) return false;

      const target =
        document.querySelector<HTMLElement>('[data-tv-autofocus="true"]') ||
        getAllNavigableElements().find((el) => !el.closest('header'));
      if (target && isElementNavigable(target)) {
        target.focus({ preventScroll: true });
        scrollFocusedIntoView(target);
        return true;
      }
      return false;
    };

    if (tryFocusTarget(!savedKey)) {
      return;
    }

    let settled = false;
    const observer = new MutationObserver(() => {
      if (settled) return;
      if (tryFocusTarget(false)) {
        settled = true;
        observer.disconnect();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });

    const timers = [
      window.setTimeout(() => {
        if (!settled && tryFocusTarget(!savedKey)) {
          settled = true;
          observer.disconnect();
        }
      }, 80),
      window.setTimeout(() => {
        if (!settled && tryFocusTarget(false)) {
          settled = true;
          observer.disconnect();
        }
      }, 350),
      window.setTimeout(() => {
        if (!settled) {
          tryFocusTarget(true);
          settled = true;
          observer.disconnect();
        }
      }, 950),
    ];

    return () => {
      observer.disconnect();
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [routeKey, navDirection]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const activeEl = document.activeElement as HTMLElement | null;

      // Media Play/Pause/Seek remote keys
      const mediaAction = getMediaKeyAction(e);
      if (mediaAction) {
        enableTvMode();
        if (mediaAction === 'toggle') {
          const cardQuickPlay = activeEl
            ?.closest('article')
            ?.querySelector<HTMLButtonElement>('[data-tv-quick-play="true"]');
          if (cardQuickPlay) {
            e.preventDefault();
            cardQuickPlay.click();
            return;
          }
          const detailsPlayBtn = document.querySelector<HTMLButtonElement>(
            '[data-tv-play-action="true"]'
          );
          if (
            detailsPlayBtn &&
            !window.location.pathname.startsWith('/watch/')
          ) {
            e.preventDefault();
            detailsPlayBtn.click();
            return;
          }
        }
        window.dispatchEvent(
          new CustomEvent('marquee:media-action', { detail: mediaAction })
        );
        return;
      }

      if (isBackKey(e)) {
        if (document.fullscreenElement) {
          e.preventDefault();
          void document.exitFullscreen().catch(() => {});
          return;
        }
        // Let VideoPlayer handle escaping player-frame interactive mode before navigating back
        const exitEvent = new CustomEvent('marquee:before-back', { cancelable: true });
        if (!window.dispatchEvent(exitEvent)) {
          e.preventDefault();
          enableTvMode();
          return;
        }
        if (isTextInputElement(activeEl)) {
          activeEl.blur();
        }
        e.preventDefault();
        enableTvMode();
        onBack();
        return;
      }

      // Center / OK / Select remote activation
      if (isSelectKey(e)) {
        userInteractedOnRouteRef.current = true;
        enableTvMode();
        const allElements = getAllNavigableElements();
        if (allElements.length === 0) return;

        if (!activeEl || !allElements.includes(activeEl)) {
          e.preventDefault();
          const initial =
            allElements.find((el) => el.dataset.tvAutofocus === 'true') ||
            allElements.find((el) => !el.closest('header')) ||
            allElements[0];
          initial.focus({ preventScroll: true });
          scrollFocusedIntoView(initial);
          return;
        }

        if (
          e.key === 'DPAD_CENTER' ||
          e.key === 'Select' ||
          e.keyCode === 23 ||
          e.keyCode === 96 ||
          !isNativeClickOnEnterElement(activeEl)
        ) {
          e.preventDefault();
          if (isTextInputElement(activeEl)) {
            activeEl.focus();
          } else {
            activeEl.click();
          }
        }
        return;
      }

      if (e.key === 'Tab') {
        userInteractedOnRouteRef.current = true;
        enableTvMode();
        return;
      }

      const dir = getDirectionFromKey(e);
      if (!dir) return;

      // Inside a text input, let Left/Right move the text cursor; Up/Down exit cleanly
      if (isTextInputElement(activeEl) && (dir === 'left' || dir === 'right')) {
        return;
      }

      userInteractedOnRouteRef.current = true;
      enableTvMode();

      const allElements = getAllNavigableElements();
      if (allElements.length === 0) return;

      const currentIsNavigable = Boolean(activeEl && allElements.includes(activeEl));

      if (!currentIsNavigable || !activeEl) {
        e.preventDefault();
        const initial =
          allElements.find((el) => el.dataset.tvAutofocus === 'true') ||
          allElements.find((el) => !el.closest('header')) ||
          allElements[0];
        initial.focus({ preventScroll: true });
        scrollFocusedIntoView(initial);
        return;
      }

      let nextEl: HTMLElement | null = null;

      if (dir === 'left' || dir === 'right') {
        const currentRow = activeEl.closest<HTMLElement>('[data-tv-row]');
        if (currentRow) {
          nextEl = findNextInRow(activeEl, currentRow, dir);
          e.preventDefault();
          if (nextEl) {
            nextEl.focus({ preventScroll: true });
            scrollFocusedIntoView(nextEl);
          }
          return;
        }
      }

      nextEl = findBestCandidate(activeEl, allElements, dir);
      if (nextEl) {
        e.preventDefault();
        nextEl.focus({ preventScroll: true });
        scrollFocusedIntoView(nextEl);
      } else if (dir === 'up' || dir === 'down') {
        const rect = activeEl.getBoundingClientRect();
        if (dir === 'up' && rect.top <= 110) {
          e.preventDefault();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else if (dir === 'down') {
          e.preventDefault();
        }
      } else {
        e.preventDefault();
      }
    };

    const handleMouseMove = (e: MouseEvent) => {
      const prev = lastPointerPosRef.current;
      lastPointerPosRef.current = { x: e.clientX, y: e.clientY };
      if (!prev) return;
      const dist = Math.hypot(e.clientX - prev.x, e.clientY - prev.y);
      if (dist > 18) {
        disableTvMode();
      }
    };

    const handleTouchStart = () => {
      disableTvMode();
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('mousemove', handleMouseMove, { passive: true });
    window.addEventListener('touchstart', handleTouchStart, { passive: true });

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('touchstart', handleTouchStart);
    };
  }, [onBack]);
}
