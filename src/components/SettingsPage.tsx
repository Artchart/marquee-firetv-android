import { ArrowLeft, Check, ChevronDown, Download, Gamepad2, MousePointer, RotateCcw, Shield, ShieldAlert, ShieldCheck, Youtube } from 'lucide-react';
import { useMemo, useState } from 'react';
import { getEnabledProviders } from '../providers/adapters';
import type { ProviderId } from '../providers/types';
import { useServerNames } from '../providers/displayNames';
import { getShieldEnvironmentCapabilities, isMarqueeShieldActive } from '../shield/protection';
import { countRulesetDomains } from '../shield/ruleset';
import {
  applyCustomRulesetFromJson,
  getProviderPolicy,
  resetAllProviderPolicies,
  resetShieldStats,
  restoreDefaultRuleset,
  updateProviderShieldPolicy,
  updateShieldSettings,
  useMarqueeShield,
} from '../shield/storage';
import { useRemoteControlMode } from '../utils/remoteControlMode';
import { AccessActivitySection } from './AccessActivitySection';
import { AccessDevicesSection } from './AccessDevicesSection';
import { NoticesSection } from './NoticesSection';
import { ProfilesSection } from './ProfilesSection';
import { clearYouTubeHistory, getWatchedYouTube, getYouTubeInterests } from '../utils/youtubeHistory';

// Settings → YouTube: the searches and watched videos that pick the "YouTube" row
function YouTubeHistorySection() {
  const [counts, setCounts] = useState(() => ({
    searches: getYouTubeInterests().filter((i) => i.kind === 'search').length,
    watched: getWatchedYouTube().length,
  }));
  const [cleared, setCleared] = useState(false);
  const empty = counts.searches === 0 && counts.watched === 0;
  return (
    <section className="rounded-2xl bg-[#111116] border border-white/8 p-5 sm:p-7 mb-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border bg-[#FF0033]/12 border-[#FF0033]/35 text-[#FF4D5E]">
            <Youtube className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-lg sm:text-xl font-bold text-white">YouTube Search History</h2>
            <p className="mt-1 text-sm text-zinc-400 leading-relaxed">
              The YouTube row picks videos from what this profile searched and watched (the same on every TV).
              {empty
                ? ' Nothing saved yet.'
                : ` Saved: ${counts.searches} search${counts.searches === 1 ? '' : 'es'}, ${counts.watched} watched video${counts.watched === 1 ? '' : 's'}.`}
            </p>
          </div>
        </div>
        <button
          type="button"
          aria-disabled={empty}
          onClick={() => {
            if (empty) return;
            clearYouTubeHistory();
            setCounts({ searches: 0, watched: 0 });
            setCleared(true);
          }}
          className="min-h-[44px] px-5 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/12 text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer aria-disabled:opacity-60 aria-disabled:cursor-default"
        >
          {cleared && empty ? <Check className="w-4 h-4" /> : <RotateCcw className="w-4 h-4" />}
          <span>{cleared && empty ? 'Cleared' : 'Clear Search History'}</span>
        </button>
      </div>
    </section>
  );
}

interface SettingsPageProps {
  onBack: () => void;
}

const PROVIDER_COMPATIBILITY_NOTES: Partial<Record<ProviderId, string>> = {
  vidlink: 'Default source with progress sync.',
  vidsrc: 'Requires unsandboxed iframe playback; Shield never applies iframe sandboxing.',
  bingeapi: 'Supports Season 1+ playback and progress sync.',
  vidrift: 'Uses cross-origin postMessage for audio tracks, servers, and progress.',
  ollyembed: 'Routes servers via ?server=Hindi or 1-12 inside the embed.',
  vidsrcpk: 'Multi-mirror player with Primary and Backup Dubbed streams.',
  embedwave: 'Supports Multi HD, Cinesrc, and Videasy 4K server routes.',
  '2embed': 'Standard movie and TV embed player.',
  viduki: 'Retains built-in anti-bot, anti-devtool, and VPN checks unmodified.',
  vidcore: 'Standard movie and TV embed player via VidCore.',
  smashystream: 'Standard movie and TV embed player via SmashyStream.',
};

export function SettingsPage({ onBack }: SettingsPageProps) {
  const { settings, stats, ruleset, isCustomRuleset } = useMarqueeShield();
  const { mode: remoteControlMode, setMode: setRemoteControlMode } = useRemoteControlMode();
  const enabledProviders = useMemo(() => getEnabledProviders(), []);
  const serverNames = useServerNames();
  const rulesetCounts = useMemo(() => countRulesetDomains(ruleset), [ruleset]);
  const envCapabilities = useMemo(() => getShieldEnvironmentCapabilities(), []);

  const canCheckUpdates =
    typeof window !== 'undefined' && Boolean(window.MarqueeNative?.checkForUpdates);
  const [showProviderFilters, setShowProviderFilters] = useState(false);
  const [showRulesetEditor, setShowRulesetEditor] = useState(false);
  const [rulesetDraft, setRulesetDraft] = useState('');
  const [rulesetFeedback, setRulesetFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const customExceptionCount = Object.keys(settings.providerPolicies).length;

  const handleOpenRulesetEditor = () => {
    if (!showRulesetEditor && !rulesetDraft) {
      setRulesetDraft(JSON.stringify(ruleset, null, 2));
    }
    setRulesetFeedback(null);
    setShowRulesetEditor((prev) => !prev);
  };

  const handleApplyRuleset = () => {
    const result = applyCustomRulesetFromJson(rulesetDraft);
    if (!result.ok) {
      setRulesetFeedback({ type: 'error', message: result.error });
      return;
    }
    const warnSuffix =
      result.warnings.length > 0 ? ` (${result.warnings.length} invalid entries ignored.)` : '';
    setRulesetFeedback({
      type: 'success',
      message: `Applied ruleset v${result.ruleset.version}.${warnSuffix}`,
    });
  };

  const handleRestoreDefaultRuleset = () => {
    restoreDefaultRuleset();
    setRulesetDraft('');
    setRulesetFeedback({
      type: 'success',
      message: 'Restored built-in ROCKY Shield ruleset.',
    });
  };

  const popupEffective = settings.enabled && settings.popupProtectionEnabled;
  const adEffective = settings.enabled && settings.adBlockingEnabled;

  return (
    <div className="pt-20 sm:pt-24 pb-24 max-w-[1160px] mx-auto px-4 sm:px-6 lg:px-10">
      {/* Header */}
      <div className="mb-8">
        <div data-tv-row="settings-back" className="mb-4">
          <button
            type="button"
            onClick={onBack}
            data-tv-autofocus={canCheckUpdates ? undefined : 'true'}
            className="min-h-[44px] px-4 py-2 rounded-lg bg-white/8 hover:bg-white/15 border border-white/10 text-sm font-medium text-zinc-200 inline-flex items-center gap-2 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            <span>Back</span>
          </button>
        </div>

        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
              Settings · ROCKY Shield
            </h1>
            <p className="mt-2 text-sm sm:text-base text-zinc-400 max-w-2xl leading-relaxed">
              Centralized popup, redirect, and ad-domain protection designed to keep video streams,
              manifests, subtitles, and provider audio switching uninterrupted.
            </p>
          </div>
          <div className="inline-flex items-center gap-2 text-xs sm:text-sm font-medium text-zinc-300 whitespace-nowrap shrink-0">
            <span>Status:</span>
            {isMarqueeShieldActive(settings) ? (
              <span className="inline-flex items-center gap-1.5 text-emerald-400 font-semibold">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>Shield Active</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-red-400 font-semibold">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>{settings.enabled ? 'Shield Inactive' : 'Shield Disabled'}</span>
              </span>
            )}
          </div>
        </div>
      </div>

      {/* App updates (only inside the Fire TV / Android app) */}
      {typeof window !== 'undefined' && window.MarqueeNative && (
        <section className="rounded-2xl bg-[#111116] border border-white/8 p-5 sm:p-7 mb-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border bg-[#E50914]/15 border-[#E50914]/35 text-[#E50914]">
                <Download className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-display text-lg sm:text-xl font-bold text-white">App Updates</h2>
                <p className="mt-1 text-sm text-zinc-400 leading-relaxed">
                  {window.MarqueeNative.checkForUpdates
                    ? `Installed version: v${window.MarqueeNative.getAppVersion?.() ?? '?'}. Checks for a newer version and installs it over this one (your lists and progress are kept).`
                    : 'This app version updates itself when it starts: close and reopen the app, then choose Update Now in the box that appears.'}
                </p>
              </div>
            </div>
            {window.MarqueeNative.checkForUpdates && (
              <button
                type="button"
                onClick={() => window.MarqueeNative?.checkForUpdates?.()}
                data-tv-autofocus="true"
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#E50914] hover:bg-[#F40A17] text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>Check for Updates</span>
              </button>
            )}
          </div>
        </section>
      )}

      <ProfilesSection />

      <YouTubeHistorySection />

      <AccessActivitySection />

      <NoticesSection />

      <AccessDevicesSection />

      {/* Remote Control Mode (Button Mode / Mouse Mode) */}
      <section className="rounded-2xl bg-[#111116] border border-white/8 p-5 sm:p-7 mb-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-white/8">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border bg-[#E50914]/15 border-[#E50914]/35 text-[#E50914]">
              {remoteControlMode === 'mouse' ? (
                <MousePointer className="w-5 h-5" />
              ) : (
                <Gamepad2 className="w-5 h-5" />
              )}
            </div>
            <div>
              <h2 className="font-display text-lg sm:text-xl font-bold text-white">
                Remote Control Mode
              </h2>
              <p className="mt-1 text-sm text-zinc-400 leading-relaxed">
                Switch between directional remote navigation and a remote-controlled on-screen
                pointer at any time without restarting playback.
              </p>
            </div>
          </div>

          <div className="text-xs sm:text-sm font-medium text-zinc-300 whitespace-nowrap shrink-0">
            Active:{' '}
            <span className="text-white font-semibold">
              {remoteControlMode === 'mouse' ? 'Mouse Mode' : 'Button Mode'}
            </span>
          </div>
        </div>

        <div
          role="radiogroup"
          aria-label="Remote Control Mode"
          data-tv-row="remote-control-mode"
          className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-4"
        >
          <button
            type="button"
            role="radio"
            aria-checked={remoteControlMode === 'button'}
            onClick={() => setRemoteControlMode('button')}
            className={`text-left rounded-xl p-4 border transition-colors cursor-pointer ${
              remoteControlMode === 'button'
                ? 'bg-[#E50914]/15 border-[#E50914] text-white'
                : 'bg-[#0B0B0F] hover:bg-white/6 border-white/10 text-zinc-200'
            }`}
          >
            <div className="flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-2 font-display text-base font-bold text-white">
                <Gamepad2 className="w-4 h-4 text-[#E50914]" />
                <span>Button Mode</span>
              </span>
              <span className="text-xs font-semibold text-zinc-300">
                {remoteControlMode === 'button' ? 'Selected' : 'Default'}
              </span>
            </div>
            <p className="mt-2 text-xs text-zinc-400 leading-relaxed">
              Traditional TV remote D-pad navigation. Moves cleanly between posters, buttons,
              servers, and controls with visible focus rings.
            </p>
          </button>

          <button
            type="button"
            role="radio"
            aria-checked={remoteControlMode === 'mouse'}
            onClick={() => setRemoteControlMode('mouse')}
            className={`text-left rounded-xl p-4 border transition-colors cursor-pointer ${
              remoteControlMode === 'mouse'
                ? 'bg-[#E50914]/15 border-[#E50914] text-white'
                : 'bg-[#0B0B0F] hover:bg-white/6 border-white/10 text-zinc-200'
            }`}
          >
            <div className="flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-2 font-display text-base font-bold text-white">
                <MousePointer className="w-4 h-4 text-[#E50914]" />
                <span>Mouse Mode</span>
              </span>
              <span className="text-xs font-semibold text-zinc-300">
                {remoteControlMode === 'mouse' ? 'Selected' : 'Pointer'}
              </span>
            </div>
            <p className="mt-2 text-xs text-zinc-400 leading-relaxed">
              Displays an on-screen pointer controlled by your remote D-pad (OK clicks under the
              pointer). Uses native touch dispatch on Fire TV Android to interact with player UIs.
            </p>
          </button>
        </div>
      </section>

      {/* Core Shield Toggle & Counters */}
      <section className="rounded-2xl bg-[#111116] border border-white/8 p-5 sm:p-7 mb-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-white/8">
          <div className="flex items-start gap-3.5">
            <div
              className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border ${
                settings.enabled
                  ? 'bg-[#E50914]/15 border-[#E50914]/35 text-[#E50914]'
                  : 'bg-white/6 border-white/10 text-zinc-400'
              }`}
            >
              {settings.enabled ? (
                <ShieldCheck className="w-5 h-5" />
              ) : (
                <ShieldAlert className="w-5 h-5" />
              )}
            </div>
            <div>
              <h2 className="font-display text-lg sm:text-xl font-bold text-white">
                ROCKY Shield Protection
              </h2>
              <p className="mt-1 text-sm text-zinc-400 leading-relaxed">
                Protects ROCKY from unwanted popups, unsafe redirects, and known ad or tracker
                endpoints without breaking video playback.
              </p>
            </div>
          </div>

          <div data-tv-row="shield-master" className="shrink-0">
            <button
              type="button"
              role="switch"
              aria-checked={settings.enabled}
              onClick={() => updateShieldSettings({ enabled: !settings.enabled })}
              className={`min-h-[44px] min-w-[132px] px-5 py-2.5 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] ${
                settings.enabled
                  ? 'bg-[#E50914] hover:bg-[#F40A17] text-white'
                  : 'bg-white/10 hover:bg-white/16 border border-white/12 text-zinc-200'
              }`}
            >
              {settings.enabled ? 'Enabled' : 'Disabled'}
            </button>
          </div>
        </div>

        {/* Layer Controls */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 py-6 border-b border-white/8">
          <div className="rounded-xl bg-[#0B0B0F] border border-white/8 p-4 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="text-sm font-semibold text-white">Popup &amp; Redirect Guard</div>
              <p className="mt-1 text-xs text-zinc-400 leading-relaxed">
                Status:{' '}
                <span className={popupEffective ? 'text-emerald-400 font-medium' : 'text-zinc-400'}>
                  {popupEffective
                    ? 'Active'
                    : settings.enabled
                      ? 'Paused by user'
                      : 'Inactive (Shield off)'}
                </span>{' '}
                · Blocks unsolicited popups, repeated bursts, and unsafe schemes while preserving
                normal user navigation.
              </p>
            </div>
            <div data-tv-row="shield-popup-toggle" className="shrink-0">
              <button
                type="button"
                role="switch"
                aria-checked={settings.popupProtectionEnabled}
                aria-label="Toggle popup and redirect protection"
                disabled={!settings.enabled}
                onClick={() =>
                  updateShieldSettings({
                    popupProtectionEnabled: !settings.popupProtectionEnabled,
                  })
                }
                className={`min-h-[44px] px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] ${
                  settings.popupProtectionEnabled
                    ? 'bg-white/14 hover:bg-white/20 text-white border border-white/15'
                    : 'bg-white/6 hover:bg-white/12 text-zinc-400 border border-white/8'
                }`}
              >
                {settings.popupProtectionEnabled ? 'On' : 'Off'}
              </button>
            </div>
          </div>

          <div className="rounded-xl bg-[#0B0B0F] border border-white/8 p-4 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="text-sm font-semibold text-white">Ad &amp; Tracker Domain Filter</div>
              <p className="mt-1 text-xs text-zinc-400 leading-relaxed">
                Status:{' '}
                <span className={adEffective ? 'text-emerald-400 font-medium' : 'text-zinc-400'}>
                  {adEffective
                    ? 'Active'
                    : settings.enabled
                      ? 'Paused by user'
                      : 'Inactive (Shield off)'}
                </span>{' '}
                · Blocks known ad/tracker domains in parent app context. Video manifests, audio, and
                subtitles are always allowed.
              </p>
            </div>
            <div data-tv-row="shield-ad-toggle" className="shrink-0">
              <button
                type="button"
                role="switch"
                aria-checked={settings.adBlockingEnabled}
                aria-label="Toggle ad and tracker domain blocking"
                disabled={!settings.enabled}
                onClick={() =>
                  updateShieldSettings({
                    adBlockingEnabled: !settings.adBlockingEnabled,
                  })
                }
                className={`min-h-[44px] px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] ${
                  settings.adBlockingEnabled
                    ? 'bg-white/14 hover:bg-white/20 text-white border border-white/15'
                    : 'bg-white/6 hover:bg-white/12 text-zinc-400 border border-white/8'
                }`}
              >
                {settings.adBlockingEnabled ? 'On' : 'Off'}
              </button>
            </div>
          </div>
        </div>

        {/* Blocked Counter */}
        <div className="pt-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-6 flex-1">
            <div>
              <div className="text-xs text-zinc-400">Blocked This Session</div>
              <div className="mt-1 font-display text-2xl font-bold text-white tabular-nums">
                {stats.sessionBlocked}
              </div>
            </div>
            <div>
              <div className="text-xs text-zinc-400">Total Blocked</div>
              <div className="mt-1 font-display text-2xl font-bold text-white tabular-nums">
                {stats.blockedTotal}
              </div>
            </div>
            <div>
              <div className="text-xs text-zinc-400">Popups &amp; Redirects</div>
              <div className="mt-1 font-display text-2xl font-bold text-zinc-200 tabular-nums">
                {stats.blockedPopups + stats.blockedRedirects}
              </div>
            </div>
            <div>
              <div className="text-xs text-zinc-400">Ad / Tracker Requests</div>
              <div className="mt-1 font-display text-2xl font-bold text-zinc-200 tabular-nums">
                {stats.blockedRequests}
              </div>
            </div>
          </div>

          <div data-tv-row="shield-counter-reset" className="shrink-0">
            <button
              type="button"
              onClick={resetShieldStats}
              className="min-h-[44px] px-4 py-2 rounded-lg bg-white/8 hover:bg-white/15 border border-white/10 text-xs sm:text-sm font-medium text-zinc-200 inline-flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
            >
              <RotateCcw className="w-4 h-4 shrink-0" />
              <span>Reset Counter</span>
            </button>
          </div>
        </div>
      </section>

      {/* Ruleset Information & Validated Update */}
      <section className="rounded-2xl bg-[#111116] border border-white/8 p-5 sm:p-7 mb-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-bold text-white">
              Ad &amp; Tracker Domain Ruleset
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-zinc-400">
              {ruleset.sourceName} · Version {ruleset.version} ·{' '}
              <span className="tabular-nums text-zinc-200 font-medium">
                {rulesetCounts.totalUnique}
              </span>{' '}
              domains ({rulesetCounts.adCount} ad · {rulesetCounts.trackerCount} tracker ·{' '}
              {rulesetCounts.popupCount} popup)
              {isCustomRuleset ? ' · Custom validated list active' : ''}
            </p>
          </div>

          <div data-tv-row="shield-ruleset-actions" className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleOpenRulesetEditor}
              className="min-h-[44px] px-4 py-2 rounded-lg bg-white/8 hover:bg-white/15 border border-white/10 text-xs sm:text-sm font-medium text-white transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
            >
              {showRulesetEditor ? 'Hide Ruleset Update' : 'Update Ruleset'}
            </button>
            {isCustomRuleset && (
              <button
                type="button"
                onClick={handleRestoreDefaultRuleset}
                className="min-h-[44px] px-4 py-2 rounded-lg bg-white/8 hover:bg-white/15 border border-white/10 text-xs sm:text-sm font-medium text-zinc-300 transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
              >
                Restore Built-in List
              </button>
            )}
          </div>
        </div>

        {showRulesetEditor && (
          <div className="mt-5 pt-5 border-t border-white/8">
            <p className="text-xs text-zinc-400 mb-3 leading-relaxed">
              Paste a validated JSON ruleset containing <code className="text-zinc-200">version</code>,{' '}
              <code className="text-zinc-200">sourceName</code>, and domain arrays (
              <code className="text-zinc-200">adDomains</code>,{' '}
              <code className="text-zinc-200">trackerDomains</code>,{' '}
              <code className="text-zinc-200">popupDomains</code>). Any entry targeting ROCKY
              providers, TMDB, or media CDNs is automatically rejected.
            </p>
            <textarea
              value={rulesetDraft}
              onChange={(e) => setRulesetDraft(e.target.value)}
              rows={8}
              spellCheck={false}
              aria-label="Shield ruleset JSON"
              className="w-full rounded-xl bg-[#08080A] border border-white/12 p-3 text-xs font-mono text-zinc-200 focus:outline-none focus:ring-2 focus:ring-[#E50914]"
            />
            {rulesetFeedback && (
              <p
                className={`mt-2.5 text-xs font-medium ${
                  rulesetFeedback.type === 'error' ? 'text-rose-400' : 'text-emerald-400'
                }`}
              >
                {rulesetFeedback.message}
              </p>
            )}
            <div data-tv-row="shield-ruleset-submit" className="mt-3 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleApplyRuleset}
                className="min-h-[44px] px-5 py-2 rounded-lg bg-[#E50914] hover:bg-[#F40A17] text-white text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
              >
                Validate &amp; Apply Ruleset
              </button>
              <button
                type="button"
                onClick={handleRestoreDefaultRuleset}
                className="min-h-[44px] px-4 py-2 rounded-lg bg-white/8 hover:bg-white/15 border border-white/10 text-zinc-200 text-xs sm:text-sm font-medium transition-colors cursor-pointer"
              >
                Restore Built-in List
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Per-Provider Compatibility & Exceptions */}
      <section className="rounded-2xl bg-[#111116] border border-white/8 p-5 sm:p-7 mb-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-bold text-white">
              Provider Compatibility Exceptions ({enabledProviders.length} Providers)
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-zinc-400">
              Adjust popup or ad-filter protection for a single playback provider without turning
              off ROCKY Shield globally.
            </p>
          </div>
          <div
            data-tv-row="shield-reset-exceptions"
            className="flex flex-wrap items-center gap-2.5 shrink-0"
          >
            <button
              type="button"
              aria-expanded={showProviderFilters}
              onClick={() => setShowProviderFilters((open) => !open)}
              className="min-h-[44px] px-4 py-2 rounded-lg bg-white/8 hover:bg-white/15 border border-white/10 text-xs sm:text-sm font-medium text-zinc-200 inline-flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
            >
              <span>{showProviderFilters ? 'Hide Filters' : 'Show Filters'}</span>
              <ChevronDown
                className={`w-4 h-4 shrink-0 transition-transform ${showProviderFilters ? 'rotate-180' : ''}`}
              />
            </button>
            {customExceptionCount > 0 && (
              <button
                type="button"
                onClick={resetAllProviderPolicies}
                className="min-h-[44px] px-4 py-2 rounded-lg bg-white/8 hover:bg-white/15 border border-white/10 text-xs sm:text-sm font-medium text-zinc-200 transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
              >
                Reset All Exceptions ({customExceptionCount})
              </button>
            )}
          </div>
        </div>

        {showProviderFilters && (
        <div className="mt-5 border-t border-white/8 divide-y divide-white/8">
          {enabledProviders.map((provider) => {
            const policy = getProviderPolicy(settings, provider.id);
            const isCustomized = !policy.popupGuard || !policy.adBlocking;
            const note = PROVIDER_COMPATIBILITY_NOTES[provider.id];

            return (
              <div
                key={provider.id}
                data-tv-row={`shield-provider-${provider.id}`}
                className="py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm sm:text-base font-semibold text-white">
                      {serverNames.server(provider)}
                    </span>
                    {serverNames.owner && (
                      <>
                        <span aria-hidden="true" className="text-zinc-600">
                          ·
                        </span>
                        <span className="text-xs text-zinc-400">{provider.allowedOrigin}</span>
                      </>
                    )}
                    {isCustomized && (
                      <>
                        <span aria-hidden="true" className="text-zinc-600">
                          ·
                        </span>
                        <span className="text-xs font-medium text-amber-400">
                          Custom exception active
                        </span>
                      </>
                    )}
                  </div>
                  {note && serverNames.owner && <p className="mt-1 text-xs text-zinc-400 leading-relaxed">{note}</p>}
                </div>

                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={policy.popupGuard}
                    disabled={!settings.enabled}
                    onClick={() =>
                      updateProviderShieldPolicy(provider.id, {
                        popupGuard: !policy.popupGuard,
                      })
                    }
                    className={`min-h-[44px] px-3.5 py-2 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] ${
                      policy.popupGuard
                        ? 'bg-white/10 hover:bg-white/16 border-white/15 text-zinc-100'
                        : 'bg-amber-500/12 hover:bg-amber-500/20 border-amber-500/30 text-amber-300'
                    }`}
                  >
                    Popup Guard: {policy.popupGuard ? 'On' : 'Excepted'}
                  </button>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={policy.adBlocking}
                    disabled={!settings.enabled}
                    onClick={() =>
                      updateProviderShieldPolicy(provider.id, {
                        adBlocking: !policy.adBlocking,
                      })
                    }
                    className={`min-h-[44px] px-3.5 py-2 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] ${
                      policy.adBlocking
                        ? 'bg-white/10 hover:bg-white/16 border-white/15 text-zinc-100'
                        : 'bg-amber-500/12 hover:bg-amber-500/20 border-amber-500/30 text-amber-300'
                    }`}
                  >
                    Ad Filter: {policy.adBlocking ? 'On' : 'Excepted'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        )}
      </section>

      {/* Honest Browser & Device Boundary Note */}
      <section className="rounded-2xl bg-[#111116] border border-white/8 p-5 sm:p-7">
        <div className="flex items-start gap-3">
          <Shield className="w-5 h-5 text-zinc-400 shrink-0 mt-0.5" />
          <div className="space-y-2 text-xs sm:text-sm text-zinc-400 leading-relaxed">
            <h2 className="font-display text-base font-bold text-white">
              Protection Scope ({envCapabilities.runtime === 'android-webview' ? 'Android / Fire TV WebView' : 'Web Browser'})
            </h2>
            <p>
              ROCKY Shield filters top-level popups, repeated popup bursts, unsafe redirects
              (such as <code className="text-zinc-300">intent://</code> and{' '}
              <code className="text-zinc-300">javascript:</code> links), and ad/tracker requests in
              ROCKY&apos;s application frame.
            </p>
            <p>
              Due to browser Same-Origin isolation, standard web browsers do not allow parent-page
              JavaScript to intercept network requests or <code className="text-zinc-300">window.open</code>{' '}
              calls executed inside third-party cross-origin player iframes. On the ROCKY Android
              and Fire TV app, native WebView controls additionally block iframe popups and
              off-origin top-frame navigation.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
