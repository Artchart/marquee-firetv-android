import { useEffect, useRef, useState } from 'react';
import { useRemoteControlMode } from '../utils/remoteControlMode';

type Dir = 'up' | 'down' | 'left' | 'right';

function getDirectionFromKey(e: KeyboardEvent): Dir | null {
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

function isTextInputElement(el: Element | null): el is HTMLInputElement | HTMLTextAreaElement {
  if (!el) return false;
  if (el.tagName === 'TEXTAREA') return true;
  if (el.tagName === 'INPUT') {
    const type = (el as HTMLInputElement).type.toLowerCase();
    return ['text', 'search', 'email', 'url', 'tel', 'password', 'number'].includes(type);
  }
  return false;
}

function resolveActionableTarget(raw: Element | null): HTMLElement | null {
  if (!raw || !(raw instanceof HTMLElement)) return null;
  if (raw.tagName === 'IFRAME') return raw;
  return (
    raw.closest<HTMLElement>(
      'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), label, [role="button"], [role="radio"], [role="switch"], [data-tv-focusable="true"]'
    ) ?? raw
  );
}

export function TvPointerOverlay() {
  const { mode } = useRemoteControlMode();
  const [nativePointerActive, setNativePointerActive] = useState(
    () => typeof window !== 'undefined' && window.__MARQUEE_NATIVE_POINTER__ === true
  );

  const [pos, setPos] = useState<{ x: number; y: number }>(() => ({
    x: typeof window !== 'undefined' ? Math.round(window.innerWidth / 2) : 640,
    y: typeof window !== 'undefined' ? Math.round(window.innerHeight / 2) : 360,
  }));
  const [clicking, setClicking] = useState(false);
  const [hoverClickable, setHoverClickable] = useState(false);
  const [hoverIframe, setHoverIframe] = useState(false);
  const [iframeHint, setIframeHint] = useState<string | null>(null);

  const posRef = useRef(pos);
  posRef.current = pos;

  const heldDirsRef = useRef<Set<Dir>>(new Set());
  const holdStartedAtRef = useRef<number>(0);
  const hoveredElRef = useRef<HTMLElement | null>(null);
  const clickTimerRef = useRef<number | null>(null);
  const hintTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const syncNative = () => {
      setNativePointerActive(window.__MARQUEE_NATIVE_POINTER__ === true);
    };
    syncNative();
    window.addEventListener('marquee:tv-detected', syncNative);
    return () => window.removeEventListener('marquee:tv-detected', syncNative);
  }, []);

  const enabled = mode === 'mouse' && !nativePointerActive;

  useEffect(() => {
    if (!enabled) {
      document.documentElement.removeAttribute('data-tv-pointer');
      heldDirsRef.current.clear();
      setIframeHint(null);
      return;
    }

    document.documentElement.setAttribute('data-tv-pointer', 'true');
    const clampedX = Math.max(12, Math.min(window.innerWidth - 12, posRef.current.x));
    const clampedY = Math.max(12, Math.min(window.innerHeight - 12, posRef.current.y));
    posRef.current = { x: clampedX, y: clampedY };
    setPos({ x: clampedX, y: clampedY });

    const updateHoverAt = (x: number, y: number) => {
      const hit = document.elementFromPoint(x, y);
      const actionable = resolveActionableTarget(hit);
      const prev = hoveredElRef.current;

      if (prev && prev !== actionable) {
        try {
          prev.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, clientX: x, clientY: y }));
          prev.dispatchEvent(new MouseEvent('mouseleave', { bubbles: false, clientX: x, clientY: y }));
        } catch {
          // Ignore synthetic hover teardown errors
        }
      }

      if (actionable && actionable !== prev) {
        try {
          actionable.dispatchEvent(
            new MouseEvent('mouseover', { bubbles: true, clientX: x, clientY: y })
          );
          actionable.dispatchEvent(
            new MouseEvent('mouseenter', { bubbles: false, clientX: x, clientY: y })
          );
        } catch {
          // Ignore synthetic hover setup errors
        }
      }

      if (actionable) {
        try {
          actionable.dispatchEvent(
            new MouseEvent('mousemove', { bubbles: true, clientX: x, clientY: y })
          );
        } catch {
          // Ignore move errors
        }
      }

      hoveredElRef.current = actionable;
      const isIframe = actionable?.tagName === 'IFRAME';
      const isControl = Boolean(
        actionable &&
          !isIframe &&
          (actionable.matches(
            'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [role="button"], [role="radio"], [role="switch"], [data-tv-focusable="true"]'
          ) ||
            window.getComputedStyle(actionable).cursor === 'pointer')
      );
      setHoverIframe(Boolean(isIframe));
      setHoverClickable(isControl);
    };

    const moveBy = (dx: number, dy: number) => {
      const margin = 8;
      const maxX = Math.max(margin, window.innerWidth - margin);
      const maxY = Math.max(margin, window.innerHeight - margin);
      let nx = Math.max(margin, Math.min(maxX, posRef.current.x + dx));
      let ny = Math.max(margin, Math.min(maxY, posRef.current.y + dy));

      // Edge page scrolling
      if (dy < 0 && ny <= 84) {
        window.scrollBy({ top: dy * 2.2 });
      } else if (dy > 0 && ny >= window.innerHeight - 68) {
        window.scrollBy({ top: dy * 2.2 });
      }

      // Edge horizontal carousel scrolling when over a horizontal scroller
      if ((dx < 0 && nx <= 72) || (dx > 0 && nx >= window.innerWidth - 72)) {
        const hit = document.elementFromPoint(nx, ny);
        const row = hit?.closest<HTMLElement>('[data-tv-row], .overflow-x-auto');
        if (row && row.scrollWidth > row.clientWidth) {
          row.scrollBy({ left: dx * 2.4 });
        }
      }

      nx = Math.round(nx * 10) / 10;
      ny = Math.round(ny * 10) / 10;
      posRef.current = { x: nx, y: ny };
      setPos({ x: nx, y: ny });
      updateHoverAt(nx, ny);
    };

    let rafId: number | null = null;
    const stepLoop = (now: number) => {
      const dirs = heldDirsRef.current;
      if (dirs.size === 0) {
        rafId = null;
        return;
      }
      const elapsed = Math.max(0, now - holdStartedAtRef.current);
      const speed = Math.min(18, 6.5 + (elapsed / 380) * 11.5);
      let dx = 0;
      let dy = 0;
      if (dirs.has('left')) dx -= speed;
      if (dirs.has('right')) dx += speed;
      if (dirs.has('up')) dy -= speed;
      if (dirs.has('down')) dy += speed;
      if (dx !== 0 && dy !== 0) {
        const inv = 1 / Math.SQRT2;
        dx *= inv;
        dy *= inv;
      }
      moveBy(dx, dy);
      rafId = window.requestAnimationFrame(stepLoop);
    };

    const startLoopIfNeeded = () => {
      if (rafId === null) {
        rafId = window.requestAnimationFrame(stepLoop);
      }
    };

    const triggerClickAtPointer = () => {
      const { x, y } = posRef.current;
      setClicking(true);
      if (clickTimerRef.current) window.clearTimeout(clickTimerRef.current);
      clickTimerRef.current = window.setTimeout(() => setClicking(false), 170);

      const rawHit = document.elementFromPoint(x, y);
      const target = resolveActionableTarget(rawHit);
      if (!target) return;

      if (target.tagName === 'IFRAME') {
        target.focus({ preventScroll: true });
        setIframeHint(
          'Browser security blocks simulated JS clicks inside cross-origin player frames. Use the VidRift Remote bar, a physical mouse, or the Fire TV Android app for direct player taps.'
        );
        if (hintTimerRef.current) window.clearTimeout(hintTimerRef.current);
        hintTimerRef.current = window.setTimeout(() => setIframeHint(null), 4500);
        return;
      }

      if (
        (target as HTMLButtonElement).disabled ||
        target.getAttribute('aria-disabled') === 'true'
      ) {
        return;
      }

      const evInit: MouseEventInit = {
        bubbles: true,
        cancelable: true,
        view: window,
        clientX: x,
        clientY: y,
        button: 0,
      };
      try {
        if (typeof PointerEvent !== 'undefined') {
          target.dispatchEvent(new PointerEvent('pointerdown', { ...evInit, pointerType: 'mouse' }));
        }
        target.dispatchEvent(new MouseEvent('mousedown', evInit));
        if (typeof PointerEvent !== 'undefined') {
          target.dispatchEvent(new PointerEvent('pointerup', { ...evInit, pointerType: 'mouse' }));
        }
        target.dispatchEvent(new MouseEvent('mouseup', evInit));
      } catch {
        // Continue to native .click()
      }

      if (typeof target.focus === 'function') {
        target.focus({ preventScroll: true });
      }
      target.click();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const activeEl = document.activeElement;

      if (isSelectKey(e)) {
        if (isTextInputElement(activeEl) && e.key === 'Enter') {
          return;
        }
        e.preventDefault();
        triggerClickAtPointer();
        return;
      }

      const dir = getDirectionFromKey(e);
      if (!dir) return;

      if (isTextInputElement(activeEl) && (dir === 'left' || dir === 'right')) {
        return;
      }
      if (isTextInputElement(activeEl) && (dir === 'up' || dir === 'down')) {
        activeEl.blur();
      }

      e.preventDefault();
      if (!heldDirsRef.current.has(dir)) {
        if (heldDirsRef.current.size === 0) {
          holdStartedAtRef.current = performance.now();
        }
        heldDirsRef.current.add(dir);
        const step = 12;
        moveBy(
          dir === 'left' ? -step : dir === 'right' ? step : 0,
          dir === 'up' ? -step : dir === 'down' ? step : 0
        );
        startLoopIfNeeded();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const dir = getDirectionFromKey(e);
      if (dir) {
        heldDirsRef.current.delete(dir);
      }
    };

    const onWindowBlur = () => {
      heldDirsRef.current.clear();
    };

    const onPhysicalMouseMove = (e: MouseEvent) => {
      if (!e.isTrusted) return;
      posRef.current = { x: e.clientX, y: e.clientY };
      setPos({ x: e.clientX, y: e.clientY });
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('mousemove', onPhysicalMouseMove, { passive: true });

    return () => {
      document.documentElement.removeAttribute('data-tv-pointer');
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('mousemove', onPhysicalMouseMove);
    };
  }, [enabled]);

  if (!enabled) return null;

  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none z-[9999] select-none"
    >
      {iframeHint && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 max-w-md px-4 py-2.5 rounded-xl bg-[#111116]/95 border border-[#E50914]/60 text-xs text-zinc-100 text-center shadow-2xl">
          {iframeHint}
        </div>
      )}

      <div
        style={{
          transform: `translate3d(${pos.x}px, ${pos.y}px, 0)`,
        }}
        className="fixed top-0 left-0 will-change-transform"
      >
        {(clicking || hoverClickable) && (
          <span
            className={`absolute -top-3 -left-3 w-6 h-6 rounded-full border-2 transition-transform duration-150 ${
              clicking
                ? 'border-[#E50914] bg-[#E50914]/25 scale-125'
                : 'border-white/75 bg-white/10 scale-100'
            }`}
          />
        )}

        <svg
          width="28"
          height="28"
          viewBox="0 0 28 28"
          fill="none"
          className={`drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)] transition-transform duration-100 ${
            clicking ? 'scale-90' : 'scale-100'
          }`}
        >
          <path
            d="M3 2L3 22L8.8 16.5L13 25L16.2 23.5L12 15L19.5 14.5L3 2Z"
            fill={hoverIframe ? '#FCA5A5' : '#FFFFFF'}
            stroke={hoverClickable ? '#E50914' : '#08080A'}
            strokeWidth="2"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    </div>
  );
}
