import {
  createContext,
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Plus } from 'lucide-react';
import {
  PROFILES_EVENT,
  ProfileError,
  createProfile,
  fetchProfiles,
  getLastProfileId,
  markMigrated,
  needsMigration,
  profileInitial,
  readCachedProfiles,
  setActiveProfile,
  type Profile,
} from '../services/profiles';
import { moveLegacyListsInto, startProfileSync } from '../services/profileSync';
import { openKeyboardFor } from '../hooks/useTvNavigation';

interface ProfileContextValue {
  profiles: Profile[];
  max: number;
  active: Profile | null;
  /** Show "Who's watching?" (Back returns to this profile) */
  openPicker: () => void;
  /** The server answered with a new list (after add / rename / remove in Settings) */
  setProfiles: (profiles: Profile[]) => void;
}

const ProfileContext = createContext<ProfileContextValue>({
  profiles: [],
  max: 3,
  active: null,
  openPicker: () => undefined,
  setProfiles: () => undefined,
});

export function useProfiles(): ProfileContextValue {
  return useContext(ProfileContext);
}

type Phase = 'loading' | 'picking' | 'ready';

/** Back in the app after this long away: ask "Who's watching?" again */
const ASK_AGAIN_AFTER_MS = 2 * 60 * 1000;

/**
 * After the access code: picks the profile (asks "Who's watching?" when the code has more
 * than one), keeps it in sync, and shows the app for it. Switching profile shows the app
 * afresh, so every list is read for the new profile.
 */
export function ProfileGate({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [profiles, setProfilesState] = useState<Profile[]>([]);
  const [max, setMax] = useState(3);
  const [activeId, setActiveId] = useState('');
  const [cancellable, setCancellable] = useState(false);
  const stopSyncRef = useRef<(() => Promise<void>) | null>(null);
  const pushedHistoryRef = useRef(false);
  const pendingPickRef = useRef<string | null>(null);

  const choose = useCallback((id: string) => {
    setActiveProfile(id);
    if (needsMigration()) {
      moveLegacyListsInto(id);
      markMigrated();
    }
    void stopSyncRef.current?.();
    stopSyncRef.current = startProfileSync(id, () => {
      // Another TV removed this profile: choose again
      void fetchProfiles(true)
        .then((r) => {
          setProfilesState(r.profiles);
          setCancellable(false);
          if (r.profiles.length === 1) choose(r.profiles[0].id);
          else setPhase('picking');
        })
        .catch(() => setPhase('picking'));
    });
    setActiveId(id);
    setPhase('ready');
  }, []);

  // Which profiles this code has (the first is made on the server if there are none yet)
  useEffect(() => {
    let cancelled = false;
    fetchProfiles(true)
      .then((r) => ({ list: r.profiles, max: r.max }))
      .catch((err) => {
        if (err instanceof ProfileError && err.code !== 'OFFLINE') console.warn('Profiles:', err.message);
        return { list: readCachedProfiles(), max: 3 };
      })
      .then(({ list, max: limit }) => {
        if (cancelled) return;
        setProfilesState(list);
        setMax(limit);
        if (list.length === 0) {
          // No server and nothing saved: the app works as before, on this TV only
          setPhase('ready');
        } else if (list.length === 1) {
          choose(list[0].id);
        } else {
          setPhase('picking');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [choose]);

  // Names and profiles changed on another TV show up here too
  useEffect(() => {
    const onProfiles = (e: Event) => {
      const list = (e as CustomEvent<{ profiles?: Profile[] }>).detail?.profiles;
      if (Array.isArray(list)) setProfilesState(list);
    };
    window.addEventListener(PROFILES_EVENT, onProfiles);
    return () => window.removeEventListener(PROFILES_EVENT, onProfiles);
  }, []);

  // On a Fire TV, Home doesn't close the app: opening it again shows the same page. After being
  // away a while, treat coming back as opening the app and ask who's watching.
  const profileCountRef = useRef(0);
  profileCountRef.current = profiles.length;
  const phaseRef = useRef<Phase>(phase);
  phaseRef.current = phase;
  useEffect(() => {
    let hiddenAt = document.visibilityState === 'hidden' ? Date.now() : 0;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
        return;
      }
      const away = hiddenAt ? Date.now() - hiddenAt : 0;
      hiddenAt = 0;
      if (away < ASK_AGAIN_AFTER_MS || phaseRef.current !== 'ready' || profileCountRef.current < 2) return;
      void stopSyncRef.current?.();
      stopSyncRef.current = null;
      setCancellable(false);
      setPhase('picking');
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  const openPicker = useCallback(() => {
    void stopSyncRef.current?.();
    stopSyncRef.current = null;
    // The TV's Back button goes back in history: give it one step that just closes the picker
    window.history.pushState({ marqueeProfilePicker: true }, '', window.location.href);
    pushedHistoryRef.current = true;
    setCancellable(true);
    setPhase('picking');
  }, []);

  // Back while picking: return to the profile in use; after a pick, the extra step is gone
  useEffect(() => {
    if (phase !== 'picking') return;
    const onPop = () => {
      if (!pushedHistoryRef.current) return;
      pushedHistoryRef.current = false;
      const picked = pendingPickRef.current;
      pendingPickRef.current = null;
      choose(picked ?? activeId);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [phase, activeId, choose]);

  const pick = useCallback(
    (id: string) => {
      if (pushedHistoryRef.current) {
        pendingPickRef.current = id;
        window.history.back(); // onPop finishes the pick
        return;
      }
      choose(id);
    },
    [choose]
  );

  const cancel = useCallback(() => {
    if (!cancellable) return;
    if (pushedHistoryRef.current) window.history.back();
    else choose(activeId);
  }, [cancellable, activeId, choose]);

  if (phase === 'loading') return <div className="min-h-screen bg-[#0a0a0a]" aria-busy="true" />;

  if (phase === 'picking') {
    return (
      <WhoIsWatching
        profiles={profiles}
        max={max}
        preselect={activeId || getLastProfileId()}
        onPick={pick}
        onCancel={cancellable ? cancel : undefined}
        onAdded={(list) => setProfilesState(list)}
      />
    );
  }

  const active = profiles.find((p) => p.id === activeId) ?? null;
  return (
    <ProfileContext.Provider value={{ profiles, max, active, openPicker, setProfiles: setProfilesState }}>
      <Fragment key={activeId || 'device'}>{children}</Fragment>
    </ProfileContext.Provider>
  );
}

export function ProfileAvatar({ profile, size = 40, className = '' }: { profile: Pick<Profile, 'name' | 'color'>; size?: number; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex items-center justify-center rounded-lg font-display font-extrabold text-white shrink-0 select-none ${className}`}
      style={{ width: size, height: size, background: profile.color, fontSize: Math.round(size * 0.46) }}
    >
      {profileInitial(profile.name)}
    </span>
  );
}

function isBackKey(e: KeyboardEvent): boolean {
  return e.key === 'Escape' || e.key === 'GoBack' || e.key === 'BrowserBack' || e.keyCode === 4;
}

function WhoIsWatching({
  profiles,
  max,
  preselect,
  onPick,
  onCancel,
  onAdded,
}: {
  profiles: Profile[];
  max: number;
  preselect: string;
  onPick: (id: string) => void;
  onCancel?: () => void;
  onAdded: (profiles: Profile[]) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const tileRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const canAdd = profiles.length < max;
  const tileCount = profiles.length + (canAdd ? 1 : 0);

  useEffect(() => {
    if (adding) {
      inputRef.current?.focus();
      return;
    }
    const start = Math.max(0, profiles.findIndex((p) => p.id === preselect));
    tileRefs.current[start]?.focus();
  }, [adding, profiles, preselect]);

  // If the highlight is ever lost, the next arrow press brings it back
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const el = document.activeElement;
      if (el && el !== document.body) return;
      if (e.key.startsWith('Arrow') || e.key === 'Enter') {
        e.preventDefault();
        (adding ? inputRef.current : tileRefs.current[0])?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [adding]);

  const onTileKey = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const next = index + (e.key === 'ArrowRight' ? 1 : -1);
      tileRefs.current[Math.max(0, Math.min(tileCount - 1, next))]?.focus();
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
    } else if (isBackKey(e) && onCancel) {
      e.preventDefault();
      onCancel();
    }
  };

  const save = async () => {
    const clean = name.trim();
    if (!clean || busy) {
      setMessage('Type a name first.');
      inputRef.current?.focus();
      return;
    }
    setBusy(true);
    setMessage('Saving…');
    try {
      const r = await createProfile(clean);
      onAdded(r.profiles);
      setName('');
      setMessage('');
      setAdding(false);
      if (r.created) onPick(r.created);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not add the profile.');
    } finally {
      setBusy(false);
    }
  };

  const onFormKey = (e: KeyboardEvent<HTMLElement>, where: 'input' | 'save' | 'cancel') => {
    if (isBackKey(e) && where !== 'input') {
      e.preventDefault();
      setAdding(false);
      return;
    }
    if (e.key === 'ArrowDown' && where === 'input') {
      e.preventDefault();
      saveRef.current?.focus();
    } else if (e.key === 'ArrowUp' && where !== 'input') {
      e.preventDefault();
      inputRef.current?.focus();
    } else if (e.key === 'ArrowRight' && where === 'save') {
      e.preventDefault();
      cancelRef.current?.focus();
    } else if (e.key === 'ArrowLeft' && where === 'cancel') {
      e.preventDefault();
      saveRef.current?.focus();
    } else if (where === 'input' && (e.key === 'Enter' || e.keyCode === 23)) {
      e.preventDefault();
      if (name.trim()) void save();
      else openKeyboardFor(e.currentTarget as HTMLInputElement);
    }
  };

  return (
    <div className="min-h-screen bg-[#0a0a0a] text-white flex flex-col items-center justify-center px-6 py-10">
      <div className="font-display text-xl font-extrabold tracking-tight text-zinc-300 mb-2">ROCKY</div>
      <h1 className="font-display text-3xl sm:text-5xl font-bold mb-10">{adding ? 'Add a profile' : "Who's watching?"}</h1>

      {adding ? (
        <div className="w-full max-w-sm flex flex-col items-center gap-4">
          <input
            ref={inputRef}
            value={name}
            onChange={(e) => setName(e.target.value.slice(0, 20))}
            onKeyDown={(e) => onFormKey(e, 'input')}
            placeholder="Name"
            autoComplete="off"
            spellCheck={false}
            aria-label="Profile name"
            className="w-full rounded-lg bg-zinc-900 border border-zinc-700 px-4 py-3 text-center text-2xl focus:outline-none focus:ring-4 focus:ring-[#E50914]"
          />
          <div className="flex gap-3">
            <button
              ref={saveRef}
              type="button"
              onClick={() => void save()}
              onKeyDown={(e) => onFormKey(e, 'save')}
              className="min-h-[48px] px-8 rounded-lg bg-[#E50914] hover:bg-[#f6121d] font-bold focus:outline-none focus:ring-4 focus:ring-white"
            >
              Save
            </button>
            <button
              ref={cancelRef}
              type="button"
              onClick={() => setAdding(false)}
              onKeyDown={(e) => onFormKey(e, 'cancel')}
              className="min-h-[48px] px-8 rounded-lg bg-zinc-800 hover:bg-zinc-700 font-bold focus:outline-none focus:ring-4 focus:ring-white"
            >
              Cancel
            </button>
          </div>
          <p className="min-h-[1.25rem] text-sm text-amber-300 text-center" role="status">
            {message}
          </p>
          <p className="text-xs text-zinc-500 text-center">Press OK on the box to type the name.</p>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap justify-center gap-6 sm:gap-10" role="list">
            {profiles.map((p, i) => (
              <button
                key={p.id}
                ref={(el) => {
                  tileRefs.current[i] = el;
                }}
                type="button"
                role="listitem"
                onClick={() => onPick(p.id)}
                onKeyDown={(e) => onTileKey(e, i)}
                className="group flex flex-col items-center gap-3 rounded-xl p-2 focus:outline-none"
              >
                <span className="rounded-xl ring-4 ring-transparent group-focus:ring-white group-hover:ring-white/60 transition-shadow">
                  <ProfileAvatar profile={p} size={128} className="rounded-xl" />
                </span>
                <span className="text-lg text-zinc-400 group-focus:text-white group-hover:text-white font-semibold max-w-[150px] truncate">
                  {p.name}
                </span>
              </button>
            ))}
            {canAdd && (
              <button
                ref={(el) => {
                  tileRefs.current[profiles.length] = el;
                }}
                type="button"
                onClick={() => {
                  setMessage('');
                  setAdding(true);
                }}
                onKeyDown={(e) => onTileKey(e, profiles.length)}
                className="group flex flex-col items-center gap-3 rounded-xl p-2 focus:outline-none"
              >
                <span className="w-32 h-32 rounded-xl border-2 border-dashed border-zinc-600 flex items-center justify-center text-zinc-400 ring-4 ring-transparent group-focus:ring-white group-focus:text-white group-hover:text-white transition-shadow">
                  <Plus className="w-12 h-12" aria-hidden="true" />
                </span>
                <span className="text-lg text-zinc-400 group-focus:text-white group-hover:text-white font-semibold">Add profile</span>
              </button>
            )}
          </div>
          <p className="mt-10 text-sm text-zinc-500 text-center">
            {canAdd ? `Up to ${max} profiles. ` : ''}Each profile has its own Continue Watching, My List and YouTube.
          </p>
        </>
      )}
    </div>
  );
}
