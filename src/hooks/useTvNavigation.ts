import { useEffect, useRef } from 'react';

interface UseTvNavigationOptions {
  routeKey: string;
  onBack: () => void;
}

type Direction = 'up' | 'down' | 'left' | 'right';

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
  if (el.tagName === 'IFRAME') return false;
  if (el.closest('[aria-hidden="true"]')) return false;

  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none') {
    return false;
  }

  const rect = el.getBoundingClientRect();
  return rect.width >= 2 && rect.height >= 2;
}

function getAllNavigableElements(): HTMLElement[] {
  const nodes = Array.from(document.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return nodes.filter(isElementNavigable);
}

function getDirectionFromKey(key: string): Direction | null {
  switch (key) {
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
      return null;
  }
}

function isBackKey(e: KeyboardEvent): boolean {
  return (
    e.key === 'Escape' ||
    e.key === 'BrowserBack' ||
    e.key === 'GoBack' ||
    e.key === 'XF86Back' ||
    e.keyCode === 461 ||
    e.keyCode === 10009
  );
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
  // Keep horizontally overflowing strips centered on the highlighted button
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

  // Ensure vertical clearance below fixed top navbar (64px) and above bottom edge
  window.requestAnimationFrame(() => {
    const rect = el.getBoundingClientRect();
    const topSafe = 88;
    const bottomSafe = window.innerHeight - 28;
    if (rect.top < topSafe) {
      window.scrollBy({ top: rect.top - topSafe, behavior: 'smooth' });
    } else if (rect.bottom > bottomSafe) {
      window.scrollBy({ top: rect.bottom - bottomSafe, behavior: 'smooth' });
    }
  });
}

function findNextInRow(current: HTMLElement, row: HTMLElement, dir: 'left' | 'right'): HTMLElement | null {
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

function findBestCandidate(
  current: HTMLElement,
  candidates: HTMLElement[],
  dir: Direction
): HTMLElement | null {
  const aRect = current.getBoundingClientRect();
  const aCx = aRect.left + aRect.width / 2;
  const aCy = aRect.top + aRect.height / 2;
  const currentRow = current.closest('[data-tv-row]');

  let best: HTMLElement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const cand of candidates) {
    if (cand === current) continue;

    // Never jump vertically to a sibling inside the exact same single-line horizontal row
    if ((dir === 'up' || dir === 'down') && currentRow && cand.closest('[data-tv-row]') === currentRow) {
      continue;
    }

    const bRect = cand.getBoundingClientRect();
    const bCx = bRect.left + bRect.width / 2;
    const bCy = bRect.top + bRect.height / 2;

    if (dir === 'up' && bCy >= aCy - 4) continue;
    if (dir === 'down' && bCy <= aCy + 4) continue;
    if (dir === 'left' && bCx >= aCx - 4) continue;
    if (dir === 'right' && bCx <= aCx + 4) continue;

    let primary = 0;
    let crossGap = 0;

    if (dir === 'up' || dir === 'down') {
      primary = Math.abs(bCy - aCy);
      // Zero cross-penalty if horizontally overlapping, otherwise edge gap
      const overlap = Math.min(aRect.right, bRect.right) - Math.max(aRect.left, bRect.left);
      if (overlap > 0) {
        crossGap = 0;
      } else {
        crossGap = Math.min(
          Math.abs(bRect.left - aRect.right),
          Math.abs(aRect.left - bRect.right)
        );
      }
      // Prefer the closest vertical band strongly so thin rows (e.g. Server bar below Players bar) are never skipped
      const score = primary * 2.2 + crossGap * 0.75 + Math.abs(bCx - aCx) * 0.15;
      if (score < bestScore) {
        bestScore = score;
        best = cand;
      }
    } else {
      primary = Math.abs(bCx - aCx);
      const overlap = Math.min(aRect.bottom, bRect.bottom) - Math.max(aRect.top, bRect.top);
      if (overlap > 0) {
        crossGap = 0;
      } else {
        crossGap = Math.min(
          Math.abs(bRect.top - aRect.bottom),
          Math.abs(aRect.top - bRect.bottom)
        );
      }
      // Strongly prefer elements in the same horizontal band
      if (overlap <= -24) continue;
      const score = primary + crossGap * 3.0;
      if (score < bestScore) {
        bestScore = score;
        best = cand;
      }
    }
  }

  return best;
}

export function useTvNavigation({ routeKey, onBack }: UseTvNavigationOptions) {
  const tvModeActiveRef = useRef(false);
  const lastPointerPosRef = useRef<{ x: number; y: number } | null>(null);

  const enableTvMode = () => {
    if (!tvModeActiveRef.current) {
      tvModeActiveRef.current = true;
      document.documentElement.setAttribute('data-tv-nav', 'true');
    }
  };

  const disableTvMode = () => {
    if (tvModeActiveRef.current) {
      tvModeActiveRef.current = false;
      document.documentElement.removeAttribute('data-tv-nav');
    }
  };

  // Focus primary landmark on route transitions when TV remote mode is active
  useEffect(() => {
    if (!tvModeActiveRef.current) return;

    const focusPrimary = () => {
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

    const timer1 = window.setTimeout(() => {
      focusPrimary();
    }, 60);

    const timer2 = window.setTimeout(() => {
      if (!document.activeElement || document.activeElement === document.body) {
        focusPrimary();
      }
    }, 400);

    return () => {
      window.clearTimeout(timer1);
      window.clearTimeout(timer2);
    };
  }, [routeKey]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const activeEl = document.activeElement as HTMLElement | null;

      if (isBackKey(e)) {
        if (document.fullscreenElement) {
          return;
        }
        if (isTextInputElement(activeEl)) {
          if (activeEl.value.length > 0) {
            activeEl.blur();
            return;
          }
          activeEl.blur();
        }
        e.preventDefault();
        enableTvMode();
        onBack();
        return;
      }

      const dir = getDirectionFromKey(e.key);
      if (!dir) return;

      // Inside a text input, let Left/Right move the text cursor; Up/Down exit the input cleanly
      if (isTextInputElement(activeEl)) {
        if (dir === 'left' || dir === 'right') {
          return;
        }
      }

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
        // Prevent browser default page scroll jump when at top/bottom edge unless no target exists
        const rect = activeEl.getBoundingClientRect();
        if (dir === 'up' && rect.top <= 96) {
          e.preventDefault();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      }
    };

    const handleMouseMove = (e: MouseEvent) => {
      const prev = lastPointerPosRef.current;
      lastPointerPosRef.current = { x: e.clientX, y: e.clientY };
      if (!prev) return;
      const dist = Math.hypot(e.clientX - prev.x, e.clientY - prev.y);
      if (dist > 14) {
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
