import type { ProviderId } from '../providers/types';
import { isPlaybackEssentialUrl, matchBlockedDomain } from './ruleset';
import {
  getShieldSnapshot,
  recordShieldBlock,
  resolveEffectiveProviderProtection,
} from './storage';
import type {
  ShieldBlockCategory,
  ShieldEnvironmentCapabilities,
  ShieldRuleset,
  ShieldSettings,
} from './types';

const USER_GESTURE_WINDOW_MS = 1800;
const POPUP_BURST_WINDOW_MS = 2500;
const MAX_POPUPS_IN_BURST_WINDOW = 1;

const BLOCKED_NON_HTTP_SCHEMES = new Set([
  'javascript:',
  'data:',
  'vbscript:',
  'intent:',
  'market:',
  'itms-apps:',
  'itms-appss:',
  'file:',
]);

export interface PopupEvaluationContext {
  hasRecentUserGesture: boolean;
  recentPopupAttempts: number;
  appOrigin: string;
  settings: ShieldSettings;
  ruleset: ShieldRuleset;
  activeProviderId: ProviderId | null;
}

export interface ShieldDecision {
  allow: boolean;
  category?: ShieldBlockCategory;
  ruleHost?: string;
  reason?: string;
}

function getScheme(rawUrl: string): string | null {
  const trimmed = rawUrl.trim().toLowerCase();
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx <= 0) return null;
  const candidate = trimmed.slice(0, colonIdx + 1);
  if (/^[a-z][a-z0-9+.-]*:$/.test(candidate)) {
    return candidate;
  }
  return null;
}

export function evaluatePopupAttempt(
  rawUrl: string | URL | undefined,
  ctx: PopupEvaluationContext
): ShieldDecision {
  const effective = resolveEffectiveProviderProtection(ctx.settings, ctx.activeProviderId);
  if (!effective.shieldEnabled || !effective.popupGuardActive) {
    return { allow: true };
  }

  const targetStr = rawUrl ? String(rawUrl).trim() : '';
  const scheme = getScheme(targetStr);

  if (scheme && BLOCKED_NON_HTTP_SCHEMES.has(scheme)) {
    return {
      allow: false,
      category: 'redirect',
      reason: `Blocked unsafe scheme (${scheme})`,
    };
  }

  if (ctx.recentPopupAttempts > MAX_POPUPS_IN_BURST_WINDOW) {
    return {
      allow: false,
      category: 'popup',
      reason: 'Blocked repeated popup burst',
    };
  }

  if (!targetStr || targetStr.toLowerCase() === 'about:blank') {
    if (!ctx.hasRecentUserGesture) {
      return {
        allow: false,
        category: 'popup',
        reason: 'Blocked unsolicited blank popup',
      };
    }
    return { allow: true };
  }

  let parsed: URL;
  try {
    parsed = new URL(targetStr, ctx.appOrigin);
  } catch {
    return {
      allow: false,
      category: 'popup',
      reason: 'Blocked malformed popup target',
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      allow: false,
      category: 'redirect',
      reason: `Blocked non-web popup scheme (${parsed.protocol})`,
    };
  }

  if (parsed.origin === ctx.appOrigin) {
    return { allow: true };
  }

  const domainMatch = matchBlockedDomain(parsed.toString(), ctx.ruleset, {
    includeAdsAndTrackers: true,
    includePopups: true,
  });
  if (domainMatch.matched) {
    return {
      allow: false,
      category: 'popup',
      ruleHost: domainMatch.ruleDomain,
      reason: `Blocked ad/popup domain (${domainMatch.ruleDomain})`,
    };
  }

  if (!ctx.hasRecentUserGesture) {
    return {
      allow: false,
      category: 'popup',
      reason: 'Blocked unsolicited off-origin popup',
    };
  }

  return { allow: true };
}

export function evaluateAnchorNavigation(
  rawHref: string,
  ctx: {
    appOrigin: string;
    isHiddenOrZeroSize?: boolean;
    settings: ShieldSettings;
    ruleset: ShieldRuleset;
    activeProviderId: ProviderId | null;
  }
): ShieldDecision {
  const effective = resolveEffectiveProviderProtection(ctx.settings, ctx.activeProviderId);
  if (!effective.shieldEnabled) {
    return { allow: true };
  }

  const trimmed = rawHref.trim();
  if (!trimmed || trimmed.startsWith('#')) {
    return { allow: true };
  }

  const scheme = getScheme(trimmed);
  if (scheme && BLOCKED_NON_HTTP_SCHEMES.has(scheme)) {
    return {
      allow: false,
      category: 'redirect',
      reason: `Blocked unsafe link scheme (${scheme})`,
    };
  }

  if (scheme && scheme !== 'http:' && scheme !== 'https:') {
    return { allow: true };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed, ctx.appOrigin);
  } catch {
    return { allow: true };
  }

  if (parsed.origin === ctx.appOrigin) {
    return { allow: true };
  }

  if (isPlaybackEssentialUrl(parsed.toString())) {
    return { allow: true };
  }

  if (effective.popupGuardActive || effective.adBlockingActive) {
    const match = matchBlockedDomain(parsed.toString(), ctx.ruleset, {
      includeAdsAndTrackers: effective.adBlockingActive,
      includePopups: effective.popupGuardActive,
    });
    if (match.matched) {
      return {
        allow: false,
        category: 'redirect',
        ruleHost: match.ruleDomain,
        reason: `Blocked redirect to ad/tracker domain (${match.ruleDomain})`,
      };
    }

    if (effective.popupGuardActive && ctx.isHiddenOrZeroSize) {
      return {
        allow: false,
        category: 'redirect',
        reason: 'Blocked hidden off-origin hijack anchor',
      };
    }
  }

  return { allow: true };
}

export function evaluateNetworkRequestUrl(
  rawUrl: string,
  ctx: {
    appOrigin: string;
    settings: ShieldSettings;
    ruleset: ShieldRuleset;
    activeProviderId: ProviderId | null;
  }
): ShieldDecision {
  const effective = resolveEffectiveProviderProtection(ctx.settings, ctx.activeProviderId);
  if (!effective.shieldEnabled || !effective.adBlockingActive) {
    return { allow: true };
  }

  const trimmed = rawUrl.trim();
  if (!trimmed) return { allow: true };

  // Ignore non-network internal schemes quickly
  if (
    trimmed.startsWith('/') ||
    trimmed.startsWith('./') ||
    trimmed.startsWith('../') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('data:')
  ) {
    return { allow: true };
  }

  if (isPlaybackEssentialUrl(trimmed)) {
    return { allow: true };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed, ctx.appOrigin);
  } catch {
    return { allow: true };
  }

  if (parsed.origin === ctx.appOrigin) {
    return { allow: true };
  }

  const match = matchBlockedDomain(parsed.toString(), ctx.ruleset, {
    includeAdsAndTrackers: true,
    includePopups: true,
  });

  if (match.matched) {
    return {
      allow: false,
      category: match.category === 'tracker' ? 'tracker' : 'ad',
      ruleHost: match.ruleDomain,
      reason: `Blocked ${match.category} request (${match.ruleDomain})`,
    };
  }

  return { allow: true };
}

function safePatchMethod<T extends object, K extends keyof T>(
  target: T,
  prop: K,
  buildWrapper: (original: T[K]) => T[K]
): boolean {
  try {
    const current = target[prop];
    if (typeof current !== 'function') return false;
    const wrapped = buildWrapper(current);
    const ownDesc = Object.getOwnPropertyDescriptor(target, prop);

    if (ownDesc) {
      if (ownDesc.writable && !ownDesc.get && !ownDesc.set) {
        target[prop] = wrapped;
        return true;
      }
      if (ownDesc.configurable) {
        Object.defineProperty(target, prop, {
          value: wrapped,
          configurable: true,
          writable: true,
          enumerable: ownDesc.enumerable ?? true,
        });
        return true;
      }
      return false;
    }

    let proto: object | null = Object.getPrototypeOf(target);
    let protoDesc: PropertyDescriptor | undefined;
    while (proto) {
      protoDesc = Object.getOwnPropertyDescriptor(proto, prop);
      if (protoDesc) break;
      proto = Object.getPrototypeOf(proto);
    }

    if (protoDesc && (protoDesc.get || protoDesc.set || !protoDesc.writable)) {
      Object.defineProperty(target, prop, {
        value: wrapped,
        configurable: true,
        writable: true,
        enumerable: protoDesc.enumerable ?? true,
      });
      return true;
    }

    target[prop] = wrapped;
    return true;
  } catch {
    return false;
  }
}

let shieldInstalled = false;

export function isMarqueeShieldInstalled(): boolean {
  return shieldInstalled;
}

export interface ProviderShieldStatus {
  globalActive: boolean;
  providerId: ProviderId | null;
  hasCustomException: boolean;
  popupGuardActive: boolean;
  adBlockingActive: boolean;
  level: 'off' | 'active' | 'limited' | 'paused-for-provider';
}

export function isMarqueeShieldActive(settings: ShieldSettings): boolean {
  if (!shieldInstalled) return false;
  return settings.enabled && (settings.popupProtectionEnabled || settings.adBlockingEnabled);
}

export function getProviderShieldStatus(
  settings: ShieldSettings,
  providerId: ProviderId | null
): ProviderShieldStatus {
  const globalActive = isMarqueeShieldActive(settings);
  const effective = resolveEffectiveProviderProtection(settings, providerId);

  if (!globalActive) {
    return {
      globalActive: false,
      providerId,
      hasCustomException: effective.hasCustomException,
      popupGuardActive: false,
      adBlockingActive: false,
      level: 'off',
    };
  }

  if (!effective.popupGuardActive && !effective.adBlockingActive) {
    return {
      globalActive: true,
      providerId,
      hasCustomException: effective.hasCustomException,
      popupGuardActive: false,
      adBlockingActive: false,
      level: 'paused-for-provider',
    };
  }

  if (effective.hasCustomException) {
    return {
      globalActive: true,
      providerId,
      hasCustomException: true,
      popupGuardActive: effective.popupGuardActive,
      adBlockingActive: effective.adBlockingActive,
      level: 'limited',
    };
  }

  return {
    globalActive: true,
    providerId,
    hasCustomException: false,
    popupGuardActive: effective.popupGuardActive,
    adBlockingActive: effective.adBlockingActive,
    level: 'active',
  };
}

export function installMarqueeShield(): void {
  if (shieldInstalled || typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }

  try {
    let lastTrustedGestureAt = 0;
  const popupAttemptTimestamps: number[] = [];

  const markGesture = (event: Event) => {
    if (event.isTrusted) {
      lastTrustedGestureAt = Date.now();
    }
  };

  window.addEventListener('pointerdown', markGesture, { capture: true, passive: true });
  window.addEventListener('touchstart', markGesture, { capture: true, passive: true });
  window.addEventListener('keydown', markGesture, { capture: true, passive: true });
  window.addEventListener('click', markGesture, { capture: true, passive: true });

  const hasRecentGesture = () => Date.now() - lastTrustedGestureAt <= USER_GESTURE_WINDOW_MS;

  const trackPopupAttempt = (): number => {
    const now = Date.now();
    while (
      popupAttemptTimestamps.length > 0 &&
      now - popupAttemptTimestamps[0] > POPUP_BURST_WINDOW_MS
    ) {
      popupAttemptTimestamps.shift();
    }
    popupAttemptTimestamps.push(now);
    return popupAttemptTimestamps.length;
  };

  // 1. Guard window.open against unwanted popups, ad redirects, and repeated bursts
  safePatchMethod(window, 'open', (original) => {
    const boundOpen = original.bind(window);
    return function marqueeShieldWindowOpen(
      url?: string | URL,
      target?: string,
      features?: string
    ): Window | null {
      const snapshot = getShieldSnapshot();
      const attemptCount = trackPopupAttempt();
      const decision = evaluatePopupAttempt(url, {
        hasRecentUserGesture: hasRecentGesture(),
        recentPopupAttempts: attemptCount,
        appOrigin: window.location.origin,
        settings: snapshot.settings,
        ruleset: snapshot.ruleset,
        activeProviderId: snapshot.activeProviderId,
      });

      if (!decision.allow) {
        recordShieldBlock(decision.category ?? 'popup');
        return null;
      }

      return boundOpen(url, target, features);
    };
  });

  // 2. Guard top-document anchor clicks against unsafe schemes and ad/redirect hijack links
  document.addEventListener(
    'click',
    (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest('a[href]');
      if (!(anchor instanceof HTMLAnchorElement)) return;

      const rawHref = anchor.getAttribute('href') || '';
      const rect = anchor.getBoundingClientRect();
      const style = window.getComputedStyle(anchor);
      const isHiddenOrZeroSize =
        rect.width < 2 ||
        rect.height < 2 ||
        style.opacity === '0' ||
        style.visibility === 'hidden';

      const snapshot = getShieldSnapshot();
      const decision = evaluateAnchorNavigation(rawHref, {
        appOrigin: window.location.origin,
        isHiddenOrZeroSize,
        settings: snapshot.settings,
        ruleset: snapshot.ruleset,
        activeProviderId: snapshot.activeProviderId,
      });

      if (!decision.allow) {
        event.preventDefault();
        event.stopImmediatePropagation();
        recordShieldBlock(decision.category ?? 'redirect');
      }
    },
    { capture: true }
  );

  // 3. Guard parent-context fetch against known ad/tracker domains (never touches media/TMDB/providers)
  safePatchMethod(window, 'fetch', (original) => {
    const boundFetch = original.bind(window);
    return function marqueeShieldFetch(
      input: RequestInfo | URL,
      init?: RequestInit
    ): Promise<Response> {
      const rawUrl =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;

      const snapshot = getShieldSnapshot();
      const decision = evaluateNetworkRequestUrl(rawUrl, {
        appOrigin: window.location.origin,
        settings: snapshot.settings,
        ruleset: snapshot.ruleset,
        activeProviderId: snapshot.activeProviderId,
      });

      if (!decision.allow) {
        recordShieldBlock(decision.category ?? 'ad');
        return Promise.reject(new DOMException('Blocked by Marquee Shield', 'AbortError'));
      }

      return boundFetch(input, init);
    };
  });

  // 4. Guard navigator.sendBeacon against ad/tracker beacons
  if (typeof navigator !== 'undefined') {
    safePatchMethod(navigator, 'sendBeacon', (original) => {
      const boundBeacon = original.bind(navigator);
      return function marqueeShieldSendBeacon(
        url: string | URL,
        data?: BodyInit | null
      ): boolean {
        const snapshot = getShieldSnapshot();
        const decision = evaluateNetworkRequestUrl(String(url), {
          appOrigin: window.location.origin,
          settings: snapshot.settings,
          ruleset: snapshot.ruleset,
          activeProviderId: snapshot.activeProviderId,
        });

        if (!decision.allow) {
          recordShieldBlock(decision.category ?? 'tracker');
          return false;
        }
        return boundBeacon(url, data);
      };
    });
  }

  // 5. Guard parent-context XMLHttpRequest against known ad/tracker endpoints
  if (typeof XMLHttpRequest !== 'undefined') {
    const blockedXhrUrls = new WeakMap<XMLHttpRequest, string>();

    safePatchMethod(XMLHttpRequest.prototype, 'open', (originalXhrOpen) => {
      return function marqueeShieldXhrOpen(
        this: XMLHttpRequest,
        method: string,
        url: string | URL,
        async: boolean = true,
        username?: string | null,
        password?: string | null
      ): void {
        const targetUrl = String(url);
        const snapshot = getShieldSnapshot();
        const decision = evaluateNetworkRequestUrl(targetUrl, {
          appOrigin: window.location.origin,
          settings: snapshot.settings,
          ruleset: snapshot.ruleset,
          activeProviderId: snapshot.activeProviderId,
        });

        if (!decision.allow) {
          blockedXhrUrls.set(this, decision.category ?? 'ad');
        } else {
          blockedXhrUrls.delete(this);
        }

        return originalXhrOpen.call(this, method, url, async, username ?? null, password ?? null);
      };
    });

    safePatchMethod(XMLHttpRequest.prototype, 'send', (originalXhrSend) => {
      return function marqueeShieldXhrSend(
        this: XMLHttpRequest,
        body?: Document | XMLHttpRequestBodyInit | null
      ): void {
        const blockedCategory = blockedXhrUrls.get(this);
        if (blockedCategory) {
          recordShieldBlock(blockedCategory as ShieldBlockCategory);
          queueMicrotask(() => {
            this.dispatchEvent(new ProgressEvent('error'));
            this.dispatchEvent(new ProgressEvent('loadend'));
          });
          return;
        }
        return originalXhrSend.call(this, body);
      };
    });
  }

  // 6. Guard parent-DOM dynamic script/iframe/pixel insertions against ad/tracker URLs
  const shouldBlockInjectedNode = (node: Node): boolean => {
    if (!(node instanceof Element)) return false;
    const tag = node.tagName;
    if (tag !== 'SCRIPT' && tag !== 'IFRAME' && tag !== 'IMG') return false;
    const src = node.getAttribute('src');
    if (!src || (!src.startsWith('http://') && !src.startsWith('https://'))) {
      return false;
    }

    const snapshot = getShieldSnapshot();
    const decision = evaluateNetworkRequestUrl(src, {
      appOrigin: window.location.origin,
      settings: snapshot.settings,
      ruleset: snapshot.ruleset,
      activeProviderId: snapshot.activeProviderId,
    });

    if (!decision.allow) {
      recordShieldBlock(decision.category ?? 'ad');
      return true;
    }
    return false;
  };

  safePatchMethod(Node.prototype, 'appendChild', (originalAppendChild) => {
    return function marqueeShieldAppendChild<T extends Node>(this: Node, node: T): T {
      if (shouldBlockInjectedNode(node)) {
        return node;
      }
      return originalAppendChild.call(this, node) as T;
    };
  });

  safePatchMethod(Node.prototype, 'insertBefore', (originalInsertBefore) => {
    return function marqueeShieldInsertBefore<T extends Node>(
      this: Node,
      node: T,
      child: Node | null
    ): T {
      if (shouldBlockInjectedNode(node)) {
        return node;
      }
      return originalInsertBefore.call(this, node, child) as T;
    };
  });

    shieldInstalled = true;
  } catch {
    shieldInstalled = false;
  }
}

export function getShieldEnvironmentCapabilities(): ShieldEnvironmentCapabilities {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isAndroid = /Android/i.test(ua);
  const isExplicitWebView = /; wv\)/i.test(ua);
  const isAndroidShell = isAndroid && (isExplicitWebView || !/Chrome\//i.test(ua));

  return {
    runtime: isAndroidShell ? 'android-webview' : 'standard-browser',
    topFramePopupGuard: true,
    topFrameRedirectGuard: true,
    parentNetworkFilter: true,
    crossOriginIframeNetworkBlockedInJs: false,
    nativeWebViewPopupBlocked: isAndroidShell,
  };
}
