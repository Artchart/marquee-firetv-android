import { AlertTriangle, Loader2, MonitorSmartphone, RefreshCw, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { accessHeaders } from '../services/access';

// Settings → Who's using your codes. Only shown with the owner code: each friend's code, the
// TVs / browsers using it, and a Remove button that frees a slot (that TV must type the code again).

interface DeviceRow {
  id: string;
  name: string;
  firstAt: number;
  lastAt: number;
  thisDevice: boolean;
}

interface PersonRow {
  name: string;
  code: string;
  limit: number;
  devices: DeviceRow[];
}

interface DevicesResponse {
  people: PersonRow[];
  defaultLimit: number;
  forgetDays: number;
  limitsActive: boolean;
  saveError: string | null;
}

function ago(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 90) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} hour${h === 1 ? '' : 's'} ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

function day(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function AccessDevicesSection() {
  const [data, setData] = useState<DevicesResponse | null>(null);
  const [hidden, setHidden] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // Remove asks for a second press (an OK press on the remote is easy to make by mistake)
  const [armed, setArmed] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const armTimer = useRef<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/access/devices', { headers: accessHeaders() });
      if (res.status === 403 || res.status === 401) {
        setHidden(true); // not the owner code
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setData((await res.json()) as DevicesResponse);
    } catch {
      setError("Couldn't load the list. Try again in a moment.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    return () => {
      if (armTimer.current) window.clearTimeout(armTimer.current);
    };
  }, [load]);

  const remove = async (person: PersonRow, device: DeviceRow) => {
    const key = `${person.code}|${device.id}`;
    if (armed !== key) {
      setArmed(key);
      if (armTimer.current) window.clearTimeout(armTimer.current);
      armTimer.current = window.setTimeout(() => setArmed(null), 4000);
      return;
    }
    setArmed(null);
    setBusy(key);
    try {
      const res = await fetch('/api/access/devices/remove', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...accessHeaders() },
        body: JSON.stringify({ code: person.code, id: device.id }),
      });
      if (!res.ok) throw new Error(String(res.status));
      setData((prev) =>
        prev
          ? {
              ...prev,
              people: prev.people.map((p) =>
                p.code === person.code ? { ...p, devices: p.devices.filter((d) => d.id !== device.id) } : p
              ),
            }
          : prev
      );
    } catch {
      setError("Couldn't remove that TV. Try again.");
    } finally {
      setBusy(null);
    }
  };

  if (hidden) return null;

  const using = data?.people.filter((p) => p.devices.length > 0) ?? [];
  const unused = data?.people.filter((p) => p.devices.length === 0) ?? [];

  return (
    <section className="rounded-2xl bg-[#111116] border border-white/8 p-5 sm:p-7 mb-6">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border bg-sky-500/12 border-sky-400/35 text-sky-300">
            <MonitorSmartphone className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-lg sm:text-xl font-bold text-white">Who&apos;s Using Your Codes</h2>
            <p className="mt-1 text-sm text-zinc-400 leading-relaxed">
              {data
                ? `Each code works on ${data.defaultLimit} TV${data.defaultLimit === 1 ? '' : 's'} (phones and laptops count too) unless the gist gives it another number. A TV not used for ${data.forgetDays} days frees its slot. Only you can see this.`
                : 'Only you can see this.'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="min-h-[40px] px-4 py-2 rounded-xl bg-white/8 hover:bg-white/15 border border-white/12 text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
          <span>Refresh</span>
        </button>
      </div>

      {data && !data.limitsActive && (
        <p className="mt-4 flex items-start gap-2 rounded-xl bg-amber-500/10 border border-amber-400/30 px-4 py-3 text-sm text-amber-200">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>
            TV limits are paused, so nobody is blocked: the TV list can&apos;t be saved to the gist.
            {data.saveError ? ` (${data.saveError})` : ''}
          </span>
        </p>
      )}
      {error && <p className="mt-4 text-sm text-red-400">{error}</p>}

      {data && (
        <div className="mt-5 space-y-3">
          {using.length === 0 && <p className="text-sm text-zinc-400">No friend&apos;s code is in use yet.</p>}
          {using.map((person) => {
            const full = person.limit > 0 && person.devices.length >= person.limit;
            return (
              <div key={person.code} className="rounded-xl bg-[#0B0B0F] border border-white/8 p-4">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="text-base font-bold text-white capitalize">{person.name}</span>
                  <span className="text-xs font-mono text-zinc-500">{person.code}</span>
                  <span
                    className={`text-xs font-semibold px-2 py-0.5 rounded-full ${
                      full ? 'bg-[#E50914]/20 text-red-300' : 'bg-emerald-500/15 text-emerald-300'
                    }`}
                  >
                    {person.limit > 0
                      ? `${person.devices.length} of ${person.limit} TV${person.limit === 1 ? '' : 's'}`
                      : `${person.devices.length} TV${person.devices.length === 1 ? '' : 's'} · no limit`}
                  </span>
                </div>
                <ul className="mt-3 space-y-2">
                  {person.devices.map((device) => {
                    const key = `${person.code}|${device.id}`;
                    const isArmed = armed === key;
                    return (
                      <li key={device.id} className="flex items-center justify-between gap-3 rounded-lg bg-white/[0.03] px-3 py-2">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-zinc-100 truncate">
                            {device.name}
                            {device.thisDevice && (
                              <span className="ml-2 text-[11px] font-semibold text-sky-300">· this TV</span>
                            )}
                          </p>
                          <p className="text-xs text-zinc-500">
                            Last used {ago(device.lastAt)} · since {day(device.firstAt)}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void remove(person, device)}
                          aria-label={isArmed ? `Press again to remove ${device.name}` : `Remove ${device.name} from ${person.name}'s code`}
                          className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer border transition-colors ${
                            isArmed
                              ? 'bg-[#E50914] border-[#E50914] text-white'
                              : 'bg-white/8 hover:bg-white/15 border-white/12 text-zinc-200'
                          }`}
                        >
                          {busy === key ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                          <span>{isArmed ? 'Press again to remove' : 'Remove'}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
          {unused.length > 0 && (
            <p className="text-xs text-zinc-500">
              Not used on any TV yet: {unused.map((p) => p.name).join(', ')}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
