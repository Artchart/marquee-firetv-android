import { useSyncExternalStore } from 'react';
import { getEnabledProviders } from '../providers/adapters';
import type { ProviderId } from '../providers/types';
import { DEFAULT_SHIELD_RULESET, validateShieldRuleset } from './ruleset';
import type {
  EffectiveProviderProtection,
  ProviderShieldPolicy,
  RulesetValidationOutcome,
  ShieldBlockCategory,
  ShieldRuleset,
  ShieldSettings,
  ShieldStats,
} from './types';

export const SHIELD_SETTINGS_STORAGE_KEY = 'marquee_shield_settings_v1';
export const SHIELD_STATS_STORAGE_KEY = 'marquee_shield_stats_v1';
export const SHIELD_RULESET_STORAGE_KEY = 'marquee_shield_ruleset_v1';
const LEGACY_SHIELD_KEY = 'marquee_popup_shield';

const DEFAULT_PROVIDER_POLICY: ProviderShieldPolicy = {
  popupGuard: true,
  adBlocking: true,
};

export function createDefaultShieldSettings(): ShieldSettings {
  return {
    enabled: true,
    popupProtectionEnabled: true,
    adBlockingEnabled: true,
    providerPolicies: {},
  };
}

export function createDefaultShieldStats(): ShieldStats {
  return {
    blockedTotal: 0,
    blockedPopups: 0,
    blockedRedirects: 0,
    blockedRequests: 0,
    sessionBlocked: 0,
    lastBlockedCategory: null,
  };
}

function safeReadLocalStorage(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeWriteLocalStorage(key: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore quota / privacy mode errors
  }
}

function safeRemoveLocalStorage(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore storage errors
  }
}

function sanitizeSettings(raw: unknown): ShieldSettings {
  const defaults = createDefaultShieldSettings();
  if (!raw || typeof raw !== 'object') return defaults;
  const obj = raw as Record<string, unknown>;

  const validProviderIds = new Set(getEnabledProviders().map((p) => p.id));
  const policies: Partial<Record<ProviderId, ProviderShieldPolicy>> = {};

  if (obj.providerPolicies && typeof obj.providerPolicies === 'object') {
    for (const [id, entry] of Object.entries(obj.providerPolicies as Record<string, unknown>)) {
      if (!validProviderIds.has(id as ProviderId)) continue;
      if (!entry || typeof entry !== 'object') continue;
      const policyObj = entry as Record<string, unknown>;
      const popupGuard = typeof policyObj.popupGuard === 'boolean' ? policyObj.popupGuard : true;
      const adBlocking = typeof policyObj.adBlocking === 'boolean' ? policyObj.adBlocking : true;
      if (!popupGuard || !adBlocking) {
        policies[id as ProviderId] = { popupGuard, adBlocking };
      }
    }
  }

  return {
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : defaults.enabled,
    popupProtectionEnabled:
      typeof obj.popupProtectionEnabled === 'boolean'
        ? obj.popupProtectionEnabled
        : defaults.popupProtectionEnabled,
    adBlockingEnabled:
      typeof obj.adBlockingEnabled === 'boolean'
        ? obj.adBlockingEnabled
        : defaults.adBlockingEnabled,
    providerPolicies: policies,
  };
}

function sanitizeStats(raw: unknown): ShieldStats {
  const defaults = createDefaultShieldStats();
  if (!raw || typeof raw !== 'object') return defaults;
  const obj = raw as Record<string, unknown>;
  const safeCount = (v: unknown) =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0;

  return {
    blockedTotal: safeCount(obj.blockedTotal),
    blockedPopups: safeCount(obj.blockedPopups),
    blockedRedirects: safeCount(obj.blockedRedirects),
    blockedRequests: safeCount(obj.blockedRequests),
    sessionBlocked: 0,
    lastBlockedCategory: null,
  };
}

function parseLegacyBooleanFlag(raw: string | null): boolean | null {
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1' || normalized === 'on' || normalized === 'enabled') {
    return true;
  }
  if (normalized === 'false' || normalized === '0' || normalized === 'off' || normalized === 'disabled') {
    return false;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === 'boolean') return parsed;
    if (parsed && typeof parsed === 'object' && typeof (parsed as Record<string, unknown>).enabled === 'boolean') {
      return (parsed as Record<string, unknown>).enabled as boolean;
    }
  } catch {
    // Ignore invalid legacy JSON
  }
  return null;
}

function loadInitialSettings(): ShieldSettings {
  const raw = safeReadLocalStorage(SHIELD_SETTINGS_STORAGE_KEY);
  if (raw) {
    safeRemoveLocalStorage(LEGACY_SHIELD_KEY);
    try {
      return sanitizeSettings(JSON.parse(raw));
    } catch {
      return createDefaultShieldSettings();
    }
  }

  const legacyRaw = safeReadLocalStorage(LEGACY_SHIELD_KEY);
  const legacyEnabled = parseLegacyBooleanFlag(legacyRaw);
  safeRemoveLocalStorage(LEGACY_SHIELD_KEY);

  if (legacyEnabled !== null) {
    const migrated: ShieldSettings = {
      ...createDefaultShieldSettings(),
      enabled: legacyEnabled,
    };
    safeWriteLocalStorage(SHIELD_SETTINGS_STORAGE_KEY, JSON.stringify(migrated));
    return migrated;
  }

  return createDefaultShieldSettings();
}

function loadInitialStats(): ShieldStats {
  const raw = safeReadLocalStorage(SHIELD_STATS_STORAGE_KEY);
  if (!raw) return createDefaultShieldStats();
  try {
    return sanitizeStats(JSON.parse(raw));
  } catch {
    return createDefaultShieldStats();
  }
}

function loadInitialRuleset(): { ruleset: ShieldRuleset; isCustom: boolean } {
  const raw = safeReadLocalStorage(SHIELD_RULESET_STORAGE_KEY);
  if (!raw) return { ruleset: DEFAULT_SHIELD_RULESET, isCustom: false };
  try {
    const validated = validateShieldRuleset(JSON.parse(raw));
    if (validated.ok) {
      return { ruleset: validated.ruleset, isCustom: true };
    }
  } catch {
    // Fall back safely to default ruleset
  }
  return { ruleset: DEFAULT_SHIELD_RULESET, isCustom: false };
}

export interface ShieldStoreSnapshot {
  settings: ShieldSettings;
  stats: ShieldStats;
  ruleset: ShieldRuleset;
  isCustomRuleset: boolean;
  activeProviderId: ProviderId | null;
}

const initialRulesetState = loadInitialRuleset();

let storeSnapshot: ShieldStoreSnapshot = {
  settings: loadInitialSettings(),
  stats: loadInitialStats(),
  ruleset: initialRulesetState.ruleset,
  isCustomRuleset: initialRulesetState.isCustom,
  activeProviderId: null,
};

const listeners = new Set<() => void>();

function emitChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function getShieldSnapshot(): ShieldStoreSnapshot {
  return storeSnapshot;
}

export function subscribeShieldStore(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getProviderPolicy(
  settings: ShieldSettings,
  providerId: ProviderId | null | undefined
): ProviderShieldPolicy {
  if (!providerId) return DEFAULT_PROVIDER_POLICY;
  return settings.providerPolicies[providerId] ?? DEFAULT_PROVIDER_POLICY;
}

export function resolveEffectiveProviderProtection(
  settings: ShieldSettings,
  providerId: ProviderId | null | undefined
): EffectiveProviderProtection {
  const policy = getProviderPolicy(settings, providerId);
  const hasCustomException = !policy.popupGuard || !policy.adBlocking;
  return {
    shieldEnabled: settings.enabled,
    popupGuardActive: settings.enabled && settings.popupProtectionEnabled && policy.popupGuard,
    adBlockingActive: settings.enabled && settings.adBlockingEnabled && policy.adBlocking,
    hasCustomException,
  };
}

export function updateShieldSettings(patch: Partial<Omit<ShieldSettings, 'providerPolicies'>>): void {
  const nextSettings: ShieldSettings = {
    ...storeSnapshot.settings,
    ...patch,
  };
  storeSnapshot = {
    ...storeSnapshot,
    settings: nextSettings,
  };
  safeWriteLocalStorage(SHIELD_SETTINGS_STORAGE_KEY, JSON.stringify(nextSettings));
  emitChange();
}

export function updateProviderShieldPolicy(
  providerId: ProviderId,
  patch: Partial<ProviderShieldPolicy>
): void {
  const current = getProviderPolicy(storeSnapshot.settings, providerId);
  const updated: ProviderShieldPolicy = {
    ...current,
    ...patch,
  };
  const nextPolicies = { ...storeSnapshot.settings.providerPolicies };
  if (updated.popupGuard && updated.adBlocking) {
    delete nextPolicies[providerId];
  } else {
    nextPolicies[providerId] = updated;
  }
  const nextSettings: ShieldSettings = {
    ...storeSnapshot.settings,
    providerPolicies: nextPolicies,
  };
  storeSnapshot = {
    ...storeSnapshot,
    settings: nextSettings,
  };
  safeWriteLocalStorage(SHIELD_SETTINGS_STORAGE_KEY, JSON.stringify(nextSettings));
  emitChange();
}

export function resetAllProviderPolicies(): void {
  const nextSettings: ShieldSettings = {
    ...storeSnapshot.settings,
    providerPolicies: {},
  };
  storeSnapshot = {
    ...storeSnapshot,
    settings: nextSettings,
  };
  safeWriteLocalStorage(SHIELD_SETTINGS_STORAGE_KEY, JSON.stringify(nextSettings));
  emitChange();
}

export function setActiveShieldProvider(providerId: ProviderId | null): void {
  if (storeSnapshot.activeProviderId === providerId) return;
  storeSnapshot = {
    ...storeSnapshot,
    activeProviderId: providerId,
  };
  emitChange();
}

export function recordShieldBlock(category: ShieldBlockCategory): void {
  const prev = storeSnapshot.stats;
  const nextStats: ShieldStats = {
    blockedTotal: prev.blockedTotal + 1,
    blockedPopups: prev.blockedPopups + (category === 'popup' ? 1 : 0),
    blockedRedirects: prev.blockedRedirects + (category === 'redirect' ? 1 : 0),
    blockedRequests: prev.blockedRequests + (category === 'ad' || category === 'tracker' ? 1 : 0),
    sessionBlocked: prev.sessionBlocked + 1,
    lastBlockedCategory: category,
  };
  storeSnapshot = {
    ...storeSnapshot,
    stats: nextStats,
  };
  safeWriteLocalStorage(
    SHIELD_STATS_STORAGE_KEY,
    JSON.stringify({
      blockedTotal: nextStats.blockedTotal,
      blockedPopups: nextStats.blockedPopups,
      blockedRedirects: nextStats.blockedRedirects,
      blockedRequests: nextStats.blockedRequests,
    })
  );
  emitChange();
}

export function resetShieldStats(): void {
  const fresh = createDefaultShieldStats();
  storeSnapshot = {
    ...storeSnapshot,
    stats: fresh,
  };
  safeWriteLocalStorage(
    SHIELD_STATS_STORAGE_KEY,
    JSON.stringify({
      blockedTotal: 0,
      blockedPopups: 0,
      blockedRedirects: 0,
      blockedRequests: 0,
    })
  );
  emitChange();
}

export function applyCustomRulesetFromJson(rawJson: string): RulesetValidationOutcome {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'Invalid JSON syntax. Please provide valid JSON.' };
  }
  const outcome = validateShieldRuleset(parsed);
  if (!outcome.ok) return outcome;

  storeSnapshot = {
    ...storeSnapshot,
    ruleset: outcome.ruleset,
    isCustomRuleset: true,
  };
  safeWriteLocalStorage(SHIELD_RULESET_STORAGE_KEY, JSON.stringify(outcome.ruleset));
  emitChange();
  return outcome;
}

export function restoreDefaultRuleset(): void {
  storeSnapshot = {
    ...storeSnapshot,
    ruleset: DEFAULT_SHIELD_RULESET,
    isCustomRuleset: false,
  };
  safeRemoveLocalStorage(SHIELD_RULESET_STORAGE_KEY);
  emitChange();
}

export function toggleShieldEnabled(): boolean {
  const nextEnabled = !storeSnapshot.settings.enabled;
  updateShieldSettings({ enabled: nextEnabled });
  return nextEnabled;
}

export function reloadShieldStoreFromStorage(): ShieldStoreSnapshot {
  const nextRuleset = loadInitialRuleset();
  storeSnapshot = {
    ...storeSnapshot,
    settings: loadInitialSettings(),
    stats: loadInitialStats(),
    ruleset: nextRuleset.ruleset,
    isCustomRuleset: nextRuleset.isCustom,
  };
  emitChange();
  return storeSnapshot;
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (
      event.key === null ||
      event.key === SHIELD_SETTINGS_STORAGE_KEY ||
      event.key === SHIELD_STATS_STORAGE_KEY ||
      event.key === SHIELD_RULESET_STORAGE_KEY
    ) {
      reloadShieldStoreFromStorage();
    }
  });
}

export function useMarqueeShield(): ShieldStoreSnapshot {
  return useSyncExternalStore(subscribeShieldStore, getShieldSnapshot, getShieldSnapshot);
}
