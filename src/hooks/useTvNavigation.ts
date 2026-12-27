import { useEffect, useRef } from 'react';
import type { RemoteControlMode } from '../utils/remoteControlMode';
import { isTvEnvironment, syncTvDeviceAttribute } from '../utils/tvEnvironment';
import type { NavDirection } from './useRouter';

interface UseTvNavigationOptions {
  routeKey: string;
  navDirection?: NavDirection;
  controlMode?: RemoteControlMode;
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


function isElementNavigable(el: HTMLElement): boolean {
  if (el.dataset.tvSkip === 'true') return false;
  if (el.tabIndex < 0) return false;
  if (el.tagName === 'IFRAME' && el.dataset.tvFocusable !== 'true') return false;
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

// Header, bottom nav bar and page footer are never a page's starting focus: while a page is
// still loading its content they would otherwise be the only (and so the "top-most") controls.
function isInNavChrome(el: HTMLElement): boolean {
  return Boolean(
    el.closest('header') || el.closest('[data-tv-bottom-nav="true"]') || el.closest('footer')
  );
}

/**
 * Default remote focus for a page: the page's own autofocus target, else its top-most
 * content control. The bottom nav bar is never a default; the top navbar only when asked
 * (used once the page has had time to render and still has no content controls).
 */
function findDefaultFocusTarget(
  options: { requireAutofocus?: boolean; allowHeader?: boolean } = {}
): HTMLElement | null {
  const all = getAllNavigableElements();
  const content = all.filter((el) => !isInNavChrome(el));

  const autofocus = content.find((el) => el.dataset.tvAutofocus === 'true');
  if (autofocus) return autofocus;
  if (options.requireAutofocus) return null;

  let best: HTMLElement | null = null;
  let bestTop = Number.POSITIVE_INFINITY;
  let bestLeft = Number.POSITIVE_INFINITY;
  for (const el of content) {
    const rect = el.getBoundingClientRect();
    const top = Math.round(rect.top + window.scrollY);
    if (top < bestTop - 4 || (Math.abs(top - bestTop) <= 4 && rect.left < bestLeft)) {
      best = el;
      bestTop = top;
      bestLeft = rect.left;
    }
  }
  if (best) return best;

  if (!options.allowHeader) return null;
  return all.find((el) => Boolean(el.closest('header'))) ?? null;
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

/** Holding OK this long on a poster (data-tv-hold-menu) opens its quick menu */
const HOLD_MENU_MS = 550;
export const HOLD_MENU_EVENT = 'marquee:hold-menu';
const OK_KEYUP_SEEN_KEY = 'marquee-ok-keyup-seen-v1';

function readOkKeyUpSeen(): boolean {
  try {
    return localStorage.getItem(OK_KEYUP_SEEN_KEY) === '1';
  } catch {
    return false;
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

function isVolumeKey(e: KeyboardEvent): boolean {
  return (
    e.key === 'AudioVolumeUp' ||
    e.key === 'AudioVolumeDown' ||
    e.key === 'AudioVolumeMute' ||
    e.key === 'VolumeUp' ||
    e.key === 'VolumeDown' ||
    e.key === 'VolumeMute' ||
    e.keyCode === 173 ||
    e.keyCode === 174 ||
    e.keyCode === 175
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

export function openKeyboardFor(el: HTMLInputElement | HTMLTextAreaElement) {
  try {
    el.blur();
    el.focus({ preventScroll: true });
    const end = el.value.length;
    if (el.type !== 'number' && el.type !== 'email') el.setSelectionRange?.(end, end);
  } catch {
    // some input types do not support a text cursor
  }
  window.MarqueeNative?.showKeyboard?.();
}

/** Title row or poster a TV control belongs to: the block that must be fully readable on screen */
function getTvScrollAnchor(el: HTMLElement): HTMLElement | null {
  const section = el.closest<HTMLElement>('.tv-content-row');
  if (section) return section;
  return el.closest('[data-tv-card="true"]') ? el.closest<HTMLElement>('article') : null;
}

/**
 * TV browsing pages: one scroll per press to a fixed resting place, so a row always sits in the
 * same spot (its name just below the menu bar) whichever direction it was reached from.
 */
function scrollTvPage(el: HTMLElement) {
  const scroller = el.closest<HTMLElement>('[data-tv-row], .overflow-x-auto');
  if (scroller && scroller.scrollWidth > scroller.clientWidth) {
    const item = el.closest<HTMLElement>('article') ?? el;
    const itemRect = item.getBoundingClientRect();
    const box = scroller.getBoundingClientRect();
    scroller.scrollTo({
      left:
        scroller.scrollLeft + itemRect.left + itemRect.width / 2 - (box.left + box.width / 2),
      behavior: 'smooth',
    });
  }

  const headerBottom = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0;
  const topSafe = Math.max(48, headerBottom) + 8;
  const bottomSafe = window.innerHeight - 20;
  const anchor = getTvScrollAnchor(el);
  const rect = (anchor ?? el).getBoundingClientRect();
  const top = rect.top + window.scrollY;
  const bottom = rect.bottom + window.scrollY;

  let target: number;
  if (bottom <= bottomSafe) {
    target = 0; // fits on the first screen: show the top of the page
  } else if (anchor) {
    // A poster in a grid grows by 4% on each side plus its frame: leave room under the menu bar
    const growth = anchor.tagName === 'ARTICLE' ? el.offsetHeight * 0.04 + 8 : 0;
    target = top - topSafe - growth;
  } else if (rect.top < topSafe) {
    target = top - topSafe;
  } else if (rect.bottom > bottomSafe) {
    target = bottom - bottomSafe;
  } else {
    return;
  }
  window.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
}

export function scrollFocusedIntoView(el: HTMLElement) {
  if (
    document.documentElement.dataset.tvDevice === 'true' &&
    !window.location.pathname.startsWith('/watch/') &&
    !isInNavChrome(el)
  ) {
    scrollTvPage(el);
    return;
  }

  const isHeaderOrBottomNav = Boolean(
    el.closest('header') || el.closest('[data-tv-bottom-nav="true"]')
  );
  const topSafe = document.documentElement.dataset.tvDevice === 'true' ? 58 : 86;
  const bottomNavEl = document.querySelector<HTMLElement>('[data-tv-bottom-nav="true"]');
  const hasBottomNav =
    bottomNavEl && window.getComputedStyle(bottomNavEl).display !== 'none';
  const bottomSafe = window.innerHeight - (hasBottomNav ? 76 : 20);

  const scrollRow = el.closest('[data-tv-row], .overflow-x-auto') as HTMLElement | null;
  if (scrollRow && scrollRow.scrollWidth > scrollRow.clientWidth) {
    el.scrollIntoView({
      behavior: 'smooth',
      block: 'nearest',
      inline: 'center',
    });
  } else {
    const initialRect = el.getBoundingClientRect();
    const alreadyVisibleAtTop =
      window.scrollY <= 4 &&
      initialRect.top >= topSafe &&
      initialRect.bottom <= bottomSafe;
    if (alreadyVisibleAtTop) {
      return;
    }
    el.scrollIntoView({
      behavior: 'smooth',
      block: 'nearest',
      inline: 'nearest',
    });
  }

  // Keep vertical clearance below fixed top navbar and above fixed bottom mobile bar
  window.requestAnimationFrame(() => {
    if (isHeaderOrBottomNav) {
      return;
    }
    const rect = el.getBoundingClientRect();
    if (rect.top < topSafe) {
      window.scrollBy({ top: rect.top - topSafe, behavior: 'smooth' });
    } else if (rect.bottom > bottomSafe) {
      window.scrollBy({ top: rect.bottom - bottomSafe, behavior: 'smooth' });
    }
  });
}

/** Name of the poster row a control is in, used to remember the last title picked there */
function getRowMemoryKey(el: HTMLElement): { row: HTMLElement; name: string } | null {
  const row = el.closest<HTMLElement>('[data-tv-row-name]');
  const name = row?.dataset.tvRowName;
  return row && name ? { row, name } : null;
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
  dir: Direction,
  /** Left / Right: also consider items that are not level with the current one */
  relaxed = false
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
    // The relaxed Left / Right fallback stays in the page content (not the top menu / bottom bar)
    if (relaxed && isInNavChrome(cand) && !isInNavChrome(current)) continue;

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
      // Must really be to the left (an item that overlaps sideways, e.g. just below, is not)
      if (b.cx >= a.cx - 4 || b.right > a.left + 8) continue;
    } else if (dir === 'right') {
      if (b.cx <= a.cx + 4 || b.left < a.right - 8) continue;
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
      if (overlapY <= -28 && !relaxed) continue;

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

// ---------- row header stops (View All) ----------
// Up / Down between content rows stop on the row's header buttons (View All) on the way, wherever
// the highlight is in the row, instead of only when a card right below the button was highlighted.

function getRowHeaderControls(section: Element | null): HTMLElement[] {
  const header = section?.querySelector<HTMLElement>('[data-tv-row-header="true"]');
  if (!header) return [];
  return Array.from(header.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    isElementNavigable
  );
}

function getRowSection(el: Element | null): HTMLElement | null {
  return el?.closest<HTMLElement>('[data-tv-row-section="true"]') ?? null;
}

/** The row's cards (scroller items) inside a row section */
function isInSectionRow(el: Element, section: HTMLElement): boolean {
  const row = el.closest('[data-tv-row]');
  return Boolean(row && section.contains(row));
}

/**
 * Up / Down: the header stop to land on instead of `next`, or null to keep `next`.
 * - Up from a card of a row: that row's header (View All)
 * - Down into a row's cards from above it: that row's header first
 */
function findRowHeaderStop(
  current: HTMLElement,
  next: HTMLElement | null,
  dir: 'up' | 'down'
): HTMLElement | null {
  let section: HTMLElement | null = null;
  if (dir === 'up') {
    const own = getRowSection(current);
    if (own && isInSectionRow(current, own)) section = own;
  } else if (next) {
    const target = getRowSection(next);
    if (target && isInSectionRow(next, target) && !target.contains(current)) section = target;
  }
  if (!section) return null;
  const controls = getRowHeaderControls(section);
  if (controls.length === 0 || controls.includes(current)) return null;
  if (next && controls.includes(next)) return null;
  // Several header buttons: the one nearest the card, else View All (the last one)
  return findBestCandidate(current, controls, dir) ?? controls[controls.length - 1];
}

/**
 * Leaving a header stop Up / Down into a row: the card in the column the user came from (the
 * very card when it is still on screen), not the card under the View All button at the far right.
 */
function findCardInColumn(row: HTMLElement, column: { x: number; card: HTMLElement | null }) {
  if (column.card && row.contains(column.card) && isElementNavigable(column.card)) {
    const r = column.card.getBoundingClientRect();
    if (r.right > 0 && r.left < window.innerWidth) return column.card;
  }
  let best: HTMLElement | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const el of Array.from(row.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))) {
    if (!isElementNavigable(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.right <= 0 || r.left >= window.innerWidth) continue; // scrolled out of view
    const dist = Math.abs((r.left + r.right) / 2 - column.x);
    if (dist < bestDist) {
      bestDist = dist;
      best = el;
    }
  }
  return best;
}

function getElementFocusKey(el: HTMLElement): string | null {
  if (el.dataset.tvFocusKey) return el.dataset.tvFocusKey;
  if (el.id) return `#${el.id}`;
  return null;
}

function findInitialFocusElement(
  allElements: HTMLElement[],
  savedKey: string | null
): { element: HTMLElement; shouldScroll: boolean } {
  const isScrolled = window.scrollY > 120;

  if (savedKey) {
    const matched = savedKey.startsWith('#')
      ? document.getElementById(savedKey.slice(1))
      : Array.from(document.querySelectorAll<HTMLElement>('[data-tv-focus-key]')).find(
          (node) => node.dataset.tvFocusKey === savedKey
        );
    if (matched && isElementNavigable(matched)) {
      const rect = matched.getBoundingClientRect();
      const inView = rect.bottom >= 60 && rect.top <= window.innerHeight + 120;
      if (!isScrolled || inView) {
        return { element: matched, shouldScroll: !inView };
      }
    }
  }

  if (isScrolled) {
    const mainCandidates = allElements.filter(
      (el) => !el.closest('header') && !el.closest('[data-tv-bottom-nav="true"]')
    );
    const viewportMid = window.innerHeight * 0.5;
    let bestInView: HTMLElement | null = null;
    let bestDist = Number.POSITIVE_INFINITY;

    for (const el of mainCandidates) {
      const rect = el.getBoundingClientRect();
      if (rect.bottom < 72 || rect.top > window.innerHeight - 20) continue;
      const dist = Math.abs((rect.top + rect.bottom) / 2 - viewportMid);
      if (dist < bestDist) {
        bestDist = dist;
        bestInView = el;
      }
    }

    if (bestInView) {
      return { element: bestInView, shouldScroll: false };
    }
  }

  const initial = findDefaultFocusTarget({ allowHeader: true }) || allElements[0];
  return { element: initial, shouldScroll: true };
}

export function useTvNavigation({
  routeKey,
  navDirection = 'push',
  controlMode = 'button',
  onBack,
}: UseTvNavigationOptions) {
  const tvModeActiveRef = useRef(false);
  // Last arrow move: drops duplicate / too-fast repeats (TV remotes over HDMI-CEC often send
  // one press twice, which skipped a movie)
  const lastArrowMoveRef = useRef<{ dir: string; at: number }>({ dir: '', at: 0 });
  const lastPointerPosRef = useRef<{ x: number; y: number } | null>(null);
  // Stopped on a row's View All on the way between rows: where the highlight came from
  const headerStopRef = useRef<{ header: HTMLElement; x: number; card: HTMLElement | null } | null>(
    null
  );
  const routeKeyRef = useRef(routeKey);
  const focusHistoryMapRef = useRef<Map<string, string>>(new Map());
  // Per page: row name -> focus key of the title last highlighted in that row
  const rowMemoryRef = useRef<Map<string, Map<string, string>>>(new Map());
  const lastRouteKeyRef = useRef<string | null>(null);
  const userInteractedOnRouteRef = useRef(false);
  const prevControlModeRef = useRef<RemoteControlMode>(controlMode);
  // OK held on a poster: its quick menu instead of opening it (see HOLD_MENU_MS)
  const okHoldRef = useRef<{ el: HTMLElement; timer: number; startedAt: number } | null>(null);
  // The remote's OK sends a key-up here (seen once on this TV); until then OK acts on the press
  const sawOkKeyUpRef = useRef(readOkKeyUpSeen());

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

  // Handle switching between Button Mode and Mouse Mode seamlessly without interrupting playback
  useEffect(() => {
    const prev = prevControlModeRef.current;
    prevControlModeRef.current = controlMode;

    if (controlMode === 'mouse') {
      tvModeActiveRef.current = false;
      document.documentElement.removeAttribute('data-tv-nav');
      return;
    }

    if (prev === 'mouse' && controlMode === 'button') {
      if (isTvEnvironment()) {
        enableTvMode();
      }
      const active = document.activeElement as HTMLElement | null;
      if (!active || active === document.body) {
        const fallback =
          findDefaultFocusTarget({ allowHeader: true });
        if (fallback && isElementNavigable(fallback)) {
          fallback.focus({ preventScroll: true });
        }
      }
    }
  }, [controlMode]);

  // Detect Fire TV / Android TV environment on startup or native bridge event
  useEffect(() => {
    const syncTvFlag = () => {
      syncTvDeviceAttribute();
      if (controlMode === 'mouse') return;
      if (isTvEnvironment()) {
        enableTvMode();
        const active = document.activeElement as HTMLElement | null;
        if (!active || active === document.body) {
          const target =
            findDefaultFocusTarget({ allowHeader: true });
          if (target && isElementNavigable(target)) {
            target.focus({ preventScroll: true });
          }
        }
      }
    };

    syncTvFlag();
    window.addEventListener('marquee:tv-detected', syncTvFlag);
    return () => window.removeEventListener('marquee:tv-detected', syncTvFlag);
  }, [controlMode]);

  // Track last focused navigable control per route for Back-navigation focus restoration
  useEffect(() => {
    const handleFocusIn = (e: FocusEvent) => {
      const target = e.target;
      if (!(target instanceof HTMLElement)) return;
      if (!isElementNavigable(target)) return;
      const key = getElementFocusKey(target);
      if (key) {
        focusHistoryMapRef.current.set(routeKeyRef.current, key);
        const memory = getRowMemoryKey(target);
        if (memory) {
          const pageRows = rowMemoryRef.current.get(routeKeyRef.current) ?? new Map<string, string>();
          pageRows.set(memory.name, key);
          rowMemoryRef.current.set(routeKeyRef.current, pageRows);
        }
      }
    };

    document.addEventListener('focusin', handleFocusIn, true);
    return () => document.removeEventListener('focusin', handleFocusIn, true);
  }, []);

  // Focus saved item (on Back) or primary autofocus landmark when route changes in Button Mode
  useEffect(() => {
    userInteractedOnRouteRef.current = false;
    // Opening a page afresh starts every row at its beginning; Back keeps the remembered titles
    if (lastRouteKeyRef.current !== routeKey) {
      lastRouteKeyRef.current = routeKey;
      if (navDirection !== 'pop') rowMemoryRef.current.delete(routeKey);
    }
    if (controlMode === 'mouse') return;
    if (!tvModeActiveRef.current && !isTvEnvironment()) return;
    enableTvMode();

    const savedKey =
      navDirection === 'pop' ? focusHistoryMapRef.current.get(routeKey) ?? null : null;

    const routeStartedAt = performance.now();

    // allowFallback=false: only the saved focus target (Back navigation restores it).
    // Early on, wait for the page's autofocus control; later accept its top-most control;
    // only after ~2.5s with no page content, fall back to the top navbar (never bottom nav).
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

      const elapsed = performance.now() - routeStartedAt;
      const target = findDefaultFocusTarget({
        // While titles are still loading, wait for the first one rather than a filter button
        requireAutofocus:
          elapsed < 350 ||
          (elapsed < 2400 && document.querySelector('[data-tv-loading="true"]') !== null),
        allowHeader: elapsed >= 2400,
      });
      if (target) {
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
      // Back: wait longer for the title it was on (a page reloading its data), then give up
      if (tryFocusTarget(!savedKey || performance.now() - routeStartedAt >= 4000)) {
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
        if (!settled && tryFocusTarget(!savedKey)) {
          settled = true;
          observer.disconnect();
        }
      }, 360),
      window.setTimeout(() => {
        if (!settled && tryFocusTarget(!savedKey)) {
          settled = true;
          observer.disconnect();
        }
      }, 950),
      window.setTimeout(() => {
        if (!settled && tryFocusTarget(!savedKey)) {
          settled = true;
          observer.disconnect();
        }
      }, 2500),
      window.setTimeout(() => {
        if (!settled) {
          tryFocusTarget(true);
          settled = true;
          observer.disconnect();
        }
      }, savedKey ? 4000 : 2600),
    ];

    return () => {
      observer.disconnect();
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [routeKey, navDirection, controlMode]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isVolumeKey(e)) return;

      const activeEl = document.activeElement as HTMLElement | null;

      // Media Play/Pause/Seek remote keys work in both Button Mode and Mouse Mode
      const mediaAction = getMediaKeyAction(e);
      if (mediaAction) {
        if (controlMode === 'button') enableTvMode();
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
        const mediaEv = new CustomEvent('marquee:media-action', {
          detail: mediaAction,
          cancelable: true,
        });
        if (!window.dispatchEvent(mediaEv)) {
          e.preventDefault();
        }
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
          if (controlMode === 'button') enableTvMode();
          return;
        }
        if (isTextInputElement(activeEl)) {
          activeEl.blur();
        }
        e.preventDefault();
        if (controlMode === 'button') enableTvMode();
        onBack();
        return;
      }

      // In Mouse Mode, TvPointerOverlay / native Android pointer owns D-pad and OK/Enter
      if (controlMode === 'mouse') {
        return;
      }

      // Center / OK / Select remote activation
      if (isSelectKey(e)) {
        if (e.repeat) {
          e.preventDefault();
          return;
        }
        userInteractedOnRouteRef.current = true;
        enableTvMode();
        const allElements = getAllNavigableElements();
        if (allElements.length === 0) return;

        if (!activeEl || !allElements.includes(activeEl)) {
          e.preventDefault();
          const savedKey = focusHistoryMapRef.current.get(routeKeyRef.current) ?? null;
          const { element: initial, shouldScroll } = findInitialFocusElement(allElements, savedKey);
          initial.focus({ preventScroll: true });
          if (shouldScroll) {
            scrollFocusedIntoView(initial);
          }
          return;
        }

        if (activeEl.getAttribute('aria-disabled') === 'true') {
          e.preventDefault();
          return;
        }

        // A poster: a short press opens it (on release), holding OK opens its quick menu
        if (sawOkKeyUpRef.current && activeEl.hasAttribute('data-tv-hold-menu')) {
          e.preventDefault();
          // Still held: some remotes repeat the press without marking it as a repeat
          if (okHoldRef.current?.el === activeEl) return;
          if (okHoldRef.current) window.clearTimeout(okHoldRef.current.timer);
          const el = activeEl;
          okHoldRef.current = {
            el,
            startedAt: Date.now(),
            timer: window.setTimeout(() => {
              if (okHoldRef.current?.el !== el) return;
              okHoldRef.current = null;
              el.dispatchEvent(new CustomEvent(HOLD_MENU_EVENT, { bubbles: true, detail: { okStillDown: true } }));
            }, HOLD_MENU_MS),
          };
          return;
        }

        // OK on a search / text box: open the on-screen keyboard. Leave the key to the TV
        // (its default action shows the keyboard), refocus so Android sees a fresh focus from
        // the press, and ask the Fire TV app to show it as well.
        if (isTextInputElement(activeEl)) {
          openKeyboardFor(activeEl);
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
          if (isTextInputElement(activeEl) || activeEl.tagName === 'IFRAME') {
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
      cancelOkHold();

      // Inside a text input, let Left/Right move the text cursor; Up/Down exit cleanly
      if (isTextInputElement(activeEl) && (dir === 'left' || dir === 'right')) {
        return;
      }

      // One step per real press: ignore the same arrow again within 110ms (a duplicate), and
      // while held move at most every 160ms, so the highlight never jumps past a movie
      {
        const now = performance.now();
        const last = lastArrowMoveRef.current;
        const minGap = e.repeat ? 160 : 110;
        if (last.dir === dir && now - last.at < minGap) {
          e.preventDefault();
          return;
        }
        lastArrowMoveRef.current = { dir, at: now };
      }

      userInteractedOnRouteRef.current = true;
      enableTvMode();

      const allElements = getAllNavigableElements();
      if (allElements.length === 0) return;

      const currentIsNavigable = Boolean(activeEl && allElements.includes(activeEl));

      if (!currentIsNavigable || !activeEl) {
        e.preventDefault();
        const savedKey = focusHistoryMapRef.current.get(routeKeyRef.current) ?? null;
        const { element: initial, shouldScroll } = findInitialFocusElement(allElements, savedKey);
        initial.focus({ preventScroll: true });
        if (shouldScroll) {
          scrollFocusedIntoView(initial);
        }
        return;
      }

      let nextEl: HTMLElement | null = null;

      if (dir === 'left' || dir === 'right') {
        // A row's header buttons (tabs, View All): Left / Right move between them and stop at the
        // ends, never jumping down into another row
        const headerControls = getRowHeaderControls(
          activeEl.closest('[data-tv-row-header="true"]') ? getRowSection(activeEl) : null
        );
        const headerIdx = headerControls.indexOf(activeEl);
        if (headerIdx !== -1) {
          e.preventDefault();
          const target = headerControls[dir === 'right' ? headerIdx + 1 : headerIdx - 1];
          if (target) {
            target.focus({ preventScroll: true });
            scrollFocusedIntoView(target);
          }
          return;
        }
        const currentRow = activeEl.closest<HTMLElement>('[data-tv-row]');
        if (currentRow) {
          nextEl = findNextInRow(activeEl, currentRow, dir);
          // data-tv-row-exit: past the row's last item, keep going to whatever is that way
          if (nextEl || currentRow.dataset.tvRowExit !== 'true') {
            e.preventDefault();
            if (nextEl) {
              nextEl.focus({ preventScroll: true });
              scrollFocusedIntoView(nextEl);
            }
            return;
          }
        }
      }

      nextEl = findBestCandidate(activeEl, allElements, dir);
      if (dir === 'up' || dir === 'down') {
        const stop = headerStopRef.current;
        headerStopRef.current = null;
        let headerStop = findRowHeaderStop(activeEl, nextEl, dir);
        // Already heading straight for a row's View All: remember the column all the same
        if (
          !headerStop &&
          nextEl?.closest('[data-tv-row-header="true"]') &&
          !activeEl.closest('[data-tv-row-header="true"]')
        ) {
          headerStop = nextEl;
        }
        if (headerStop) {
          const r = activeEl.getBoundingClientRect();
          headerStopRef.current = {
            header: headerStop,
            x: (r.left + r.right) / 2,
            card: activeEl.closest('[data-tv-row]') ? activeEl : null,
          };
          nextEl = headerStop;
        } else if (stop && stop.header === activeEl && nextEl) {
          // From View All back into a row: the column the user was in
          const row = nextEl.closest<HTMLElement>('[data-tv-row]');
          const inColumn = row ? findCardInColumn(row, stop) : null;
          if (inColumn) nextEl = inColumn;
        }
      }
      // Nothing level with it (e.g. a side column next to a video): go to the nearest item that way
      if (!nextEl && (dir === 'left' || dir === 'right')) {
        nextEl = findBestCandidate(activeEl, allElements, dir, true);
      }
      // Entering another poster row: go back to the title last highlighted there
      if (nextEl && (dir === 'up' || dir === 'down')) {
        const memory = getRowMemoryKey(nextEl);
        if (memory && !memory.row.contains(activeEl)) {
          const savedKey = rowMemoryRef.current.get(routeKeyRef.current)?.get(memory.name);
          const remembered = savedKey
            ? Array.from(memory.row.querySelectorAll<HTMLElement>('[data-tv-focus-key]')).find(
                (node) => node.dataset.tvFocusKey === savedKey
              )
            : undefined;
          if (remembered && isElementNavigable(remembered)) nextEl = remembered;
        }
      }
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

    const handleKeyUp = (e: KeyboardEvent) => {
      if (!isSelectKey(e)) return;
      if (!sawOkKeyUpRef.current) {
        sawOkKeyUpRef.current = true;
        try {
          localStorage.setItem(OK_KEYUP_SEEN_KEY, '1');
        } catch {
          // fine: remembered until the app restarts
        }
      }
      const hold = okHoldRef.current;
      if (!hold) return;
      cancelOkHold();
      e.preventDefault();
      if (document.activeElement !== hold.el) return;
      // Held long enough (the timer may not have run yet): the menu. Otherwise a normal press.
      if (Date.now() - hold.startedAt >= HOLD_MENU_MS) {
        hold.el.dispatchEvent(new CustomEvent(HOLD_MENU_EVENT, { bubbles: true, detail: { okStillDown: false } }));
      } else {
        hold.el.click();
      }
    };

    const cancelOkHold = () => {
      if (!okHoldRef.current) return;
      window.clearTimeout(okHoldRef.current.timer);
      okHoldRef.current = null;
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
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('mousemove', handleMouseMove, { passive: true });
    window.addEventListener('touchstart', handleTouchStart, { passive: true });

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      cancelOkHold();
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('touchstart', handleTouchStart);
    };
  }, [onBack, controlMode]);
}
