import { useEffect, useRef, useState } from 'react';
import { Pencil, Plus, Trash2, Users } from 'lucide-react';
import { createProfile, deleteProfile, renameProfile, type Profile } from '../services/profiles';
import { ProfileAvatar, useProfiles } from './ProfileGate';

// Settings → Profiles: add, rename and remove this code's profiles (the same on every TV).

const buttonClass =
  'min-h-[44px] px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/12 text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer';

function NameForm({
  initial,
  saveLabel,
  onSave,
  onCancel,
}: {
  initial: string;
  saveLabel: string;
  onSave: (name: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => inputRef.current?.focus(), []);

  const save = async () => {
    if (busy) return;
    if (!name.trim()) {
      setMessage('Type a name first.');
      return;
    }
    setBusy(true);
    setMessage('Saving…');
    try {
      await onSave(name.trim());
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not save.');
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-2 w-full">
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={inputRef}
          value={name}
          onChange={(e) => setName(e.target.value.slice(0, 20))}
          placeholder="Name"
          aria-label="Profile name"
          autoComplete="off"
          spellCheck={false}
          className="min-h-[44px] flex-1 min-w-[160px] rounded-xl bg-zinc-900 border border-zinc-700 px-4 text-white focus:outline-none focus:ring-2 focus:ring-[#E50914]"
        />
        <button type="button" onClick={() => void save()} className={`${buttonClass} bg-[#E50914] hover:bg-[#f6121d] border-transparent`}>
          {saveLabel}
        </button>
        <button type="button" onClick={onCancel} className={buttonClass}>
          Cancel
        </button>
      </div>
      {message && (
        <p className="text-sm text-amber-300" role="status">
          {message}
        </p>
      )}
    </div>
  );
}

function ProfileRow({ profile, isActive, canRemove }: { profile: Profile; isActive: boolean; canRemove: boolean }) {
  const { setProfiles } = useProfiles();
  const [renaming, setRenaming] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!confirm) return;
    const t = window.setTimeout(() => setConfirm(false), 4000);
    return () => window.clearTimeout(t);
  }, [confirm]);

  const remove = async () => {
    if (!confirm) {
      setConfirm(true);
      return;
    }
    try {
      const r = await deleteProfile(profile.id);
      setProfiles(r.profiles);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove it.');
      setConfirm(false);
    }
  };

  return (
    <div className="rounded-xl bg-black/25 border border-white/8 p-3 sm:p-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <ProfileAvatar profile={profile} size={44} />
        <div className="flex-1 min-w-0">
          <div className="font-semibold text-white truncate">{profile.name}</div>
          <div className="text-xs text-zinc-500">{isActive ? 'Watching now on this TV' : 'Profile'}</div>
        </div>
        {!renaming && (
          <>
            <button type="button" onClick={() => setRenaming(true)} className={buttonClass}>
              <Pencil className="w-4 h-4" />
              Rename
            </button>
            {canRemove && !isActive && (
              <button
                type="button"
                onClick={() => void remove()}
                className={`${buttonClass} ${confirm ? 'bg-[#E50914] hover:bg-[#f6121d] border-transparent' : ''}`}
              >
                <Trash2 className="w-4 h-4" />
                {confirm ? 'Press again to remove' : 'Remove'}
              </button>
            )}
          </>
        )}
      </div>
      {renaming && (
        <NameForm
          initial={profile.name}
          saveLabel="Save"
          onCancel={() => setRenaming(false)}
          onSave={async (name) => {
            const r = await renameProfile(profile.id, name);
            setProfiles(r.profiles);
            setRenaming(false);
          }}
        />
      )}
      {error && <p className="text-sm text-amber-300">{error}</p>}
    </div>
  );
}

export function ProfilesSection() {
  const { profiles, max, active, setProfiles } = useProfiles();
  const [adding, setAdding] = useState(false);
  if (!active) return null; // profiles unavailable (no server): the app works on this TV only

  return (
    <section className="rounded-2xl bg-[#111116] border border-white/8 p-5 sm:p-7 mb-6">
      <div className="flex items-start gap-3.5 mb-5">
        <div className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border bg-sky-500/12 border-sky-500/35 text-sky-300">
          <Users className="w-5 h-5" />
        </div>
        <div>
          <h2 className="font-display text-lg sm:text-xl font-bold text-white">Profiles</h2>
          <p className="mt-1 text-sm text-zinc-400 leading-relaxed">
            Each profile has its own Continue Watching, My List and YouTube, the same on every TV that uses this
            code. Up to {max} profiles. Removing a profile deletes its lists on every TV.
          </p>
        </div>
      </div>
      <div className="flex flex-col gap-3">
        {profiles.map((p) => (
          <ProfileRow key={p.id} profile={p} isActive={p.id === active.id} canRemove={profiles.length > 1} />
        ))}
        {profiles.length < max &&
          (adding ? (
            <NameForm
              initial=""
              saveLabel="Add"
              onCancel={() => setAdding(false)}
              onSave={async (name) => {
                const r = await createProfile(name);
                setProfiles(r.profiles);
                setAdding(false);
              }}
            />
          ) : (
            <div>
              <button type="button" onClick={() => setAdding(true)} className={buttonClass}>
                <Plus className="w-4 h-4" />
                Add profile
              </button>
            </div>
          ))}
      </div>
    </section>
  );
}
