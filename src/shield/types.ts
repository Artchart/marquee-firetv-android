import type { ProviderId } from '../providers/types';

export type ShieldBlockCategory = 'popup' | 'redirect' | 'ad' | 'tracker';

export interface ProviderShieldPolicy {
  popupGuard: boolean;
  adBlocking: boolean;
}

export interface ShieldSettings {
  enabled: boolean;
  popupProtectionEnabled: boolean;
  adBlockingEnabled: boolean;
  providerPolicies: Partial<Record<ProviderId, ProviderShieldPolicy>>;
}

export interface ShieldRuleset {
  version: string;
  sourceName: string;
  sourceUrl: string;
  updatedAt: string;
  adDomains: readonly string[];
  trackerDomains: readonly string[];
  popupDomains: readonly string[];
}

export interface RulesetValidationResult {
  ok: true;
  ruleset: ShieldRuleset;
  warnings: string[];
}

export interface RulesetValidationError {
  ok: false;
  error: string;
}

export type RulesetValidationOutcome = RulesetValidationResult | RulesetValidationError;

export interface ShieldStats {
  blockedTotal: number;
  blockedPopups: number;
  blockedRedirects: number;
  blockedRequests: number;
  sessionBlocked: number;
  lastBlockedCategory: ShieldBlockCategory | null;
}

export interface ShieldBlockEvent {
  category: ShieldBlockCategory;
  ruleHost?: string;
  timestamp: number;
}

export interface EffectiveProviderProtection {
  shieldEnabled: boolean;
  popupGuardActive: boolean;
  adBlockingActive: boolean;
  hasCustomException: boolean;
}

export interface ShieldEnvironmentCapabilities {
  runtime: 'android-webview' | 'standard-browser';
  topFramePopupGuard: boolean;
  topFrameRedirectGuard: boolean;
  parentNetworkFilter: boolean;
  crossOriginIframeNetworkBlockedInJs: boolean;
  nativeWebViewPopupBlocked: boolean;
}
