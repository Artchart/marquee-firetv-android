import { useEffect, useMemo, useState } from 'react';
import { OWNER_EVENT, isOwnerCode } from '../services/access';
import { VIDEO_PROVIDERS } from './adapters';
import type { ProviderServerOption, VideoProviderAdapter } from './types';

// What the app calls each video server on screen. Everyone sees "Server 3" and "Option 2 · Hindi";
// with the owner code (OWNER_ACCESS_CODE in AI Studio) the real names show too:
// "Server 3 · BingeAPI", "Option 2 · Backup (Dubbed)".

/** Fixed numbers: never renumber (people say "Server 3 works"). A new server takes the next one. */
const SERVER_NUMBERS: Record<string, number> = {
  vidlink: 1,
  vidsrc: 2,
  bingeapi: 3,
  vidrift: 4,
  ollyembed: 5,
  vidsrcpk: 6,
  embedwave: 7,
  '2embed': 8,
  viduki: 9,
  smashystream: 10,
  vidcore: 11,
  cinesrc: 12,
  videasy: 13,
  vidfast: 14,
  vidnest: 15,
  mapple: 16,
  vidzee: 17,
  'vidsrc-sh': 18,
  vidscene: 19,
  vidspark: 20,
  vidora: 21,
};

function serverNumber(provider: Pick<VideoProviderAdapter, 'id'>): number {
  const fixed = SERVER_NUMBERS[provider.id];
  if (fixed) return fixed;
  // Not in the list yet: after the numbered ones, in list order
  const extra = VIDEO_PROVIDERS.filter((p) => !SERVER_NUMBERS[p.id]).findIndex((p) => p.id === provider.id);
  return Object.keys(SERVER_NUMBERS).length + 1 + Math.max(0, extra);
}

export function serverLabel(provider: Pick<VideoProviderAdapter, 'id' | 'name'>, owner: boolean): string {
  const base = `Server ${serverNumber(provider)}`;
  return owner ? `${base} · ${provider.name}` : base;
}

export function serverOptionLabel(
  provider: Pick<VideoProviderAdapter, 'serverOptions'>,
  option: ProviderServerOption,
  owner: boolean
): string {
  const index = (provider.serverOptions ?? []).findIndex((o) => o.value === option.value);
  const base = `Option ${index >= 0 ? index + 1 : 1}`;
  if (owner) return `${base} · ${option.label}`;
  return option.hint ? `${base} · ${option.hint}` : base;
}

// Names that may appear inside messages, each with the server it means
const NAMES_IN_TEXT: { pattern: RegExp; provider: VideoProviderAdapter }[] = (() => {
  const entries: { name: string; provider: VideoProviderAdapter }[] = [];
  for (const p of VIDEO_PROVIDERS) {
    entries.push({ name: p.name, provider: p });
    if (p.id === 'vidlink') entries.push({ name: 'VidLink Pro', provider: p });
  }
  entries.sort((a, b) => b.name.length - a.name.length);
  return entries.map(({ name, provider }) => ({
    pattern: new RegExp(`(?<![A-Za-z0-9])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9])`, 'gi'),
    provider,
  }));
})();

/** A message with any server's real name replaced by its number (unchanged for the owner) */
export function hideServerNames(text: string, owner: boolean): string {
  if (owner || !text) return text;
  let out = text;
  for (const { pattern, provider } of NAMES_IN_TEXT) out = out.replace(pattern, serverLabel(provider, false));
  return out;
}

export interface ServerNames {
  owner: boolean;
  server: (provider: Pick<VideoProviderAdapter, 'id' | 'name'>) => string;
  option: (provider: Pick<VideoProviderAdapter, 'serverOptions'>, option: ProviderServerOption) => string;
  text: (text: string) => string;
}

/** Server names for the screen; follows the owner code being used (or not) */
export function useServerNames(): ServerNames {
  const [owner, setOwner] = useState(isOwnerCode);
  useEffect(() => {
    const update = () => setOwner(isOwnerCode());
    update();
    window.addEventListener(OWNER_EVENT, update);
    return () => window.removeEventListener(OWNER_EVENT, update);
  }, []);
  return useMemo(
    () => ({
      owner,
      server: (p) => serverLabel(p, owner),
      option: (p, o) => serverOptionLabel(p, o, owner),
      text: (t) => hideServerNames(t, owner),
    }),
    [owner]
  );
}
