import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Delete, Lock } from 'lucide-react';
import {
  ACCESS_LOCKED_EVENT,
  checkAccessCode,
  getAccessCode,
  lockedMessage,
  setAccessCode,
} from '../services/access';
import { openKeyboardFor } from '../hooks/useTvNavigation';

const RECHECK_INTERVAL_MS = 5 * 60 * 1000;

type GateState = 'checking' | 'open' | 'locked';

// Keypad layout, row by row. 'back' deletes a character, 'ok' submits.
const KEYPAD: string[][] = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['back', '0', 'ok'],
];

export function AccessGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<GateState>('checking');
  const [message, setMessage] = useState('');

  const lock = useCallback((text: string) => {
    setMessage(text);
    setState('locked');
  }, []);

  // Check the saved code when the app opens.
  useEffect(() => {
    let cancelled = false;
    const saved = getAccessCode();
    checkAccessCode(saved).then((result) => {
      if (cancelled) return;
      if (result.status === 'ok' || result.status === 'offline') {
        setState('open');
      } else if (result.status === 'throttled') {
        lock(result.message);
      } else {
        lock(result.code.startsWith('DEVICE_') ? result.message : lockedMessage(result.code));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [lock]);

  // Any API call the server refuses locks the app straight away.
  useEffect(() => {
    const onLocked = (e: Event) => {
      lock(lockedMessage(String((e as CustomEvent<{ reason?: string }>).detail?.reason ?? '')));
    };
    window.addEventListener(ACCESS_LOCKED_EVENT, onLocked);
    return () => window.removeEventListener(ACCESS_LOCKED_EVENT, onLocked);
  }, [lock]);

  // Re-check now and then, so a revoked code also stops a video that is playing.
  useEffect(() => {
    if (state !== 'open') return;
    const recheck = () => {
      checkAccessCode(getAccessCode()).then((result) => {
        if (result.status === 'denied') {
          lock(result.code.startsWith('DEVICE_') ? result.message : lockedMessage(result.code));
        }
      });
    };
    const timer = window.setInterval(recheck, RECHECK_INTERVAL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') recheck();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [state, lock]);

  if (state === 'checking') {
    return <div className="min-h-screen bg-[#0a0a0a]" aria-busy="true" />;
  }

  if (state === 'locked') {
    return (
      <AccessCodeScreen
        initialMessage={message}
        onUnlocked={(code) => {
          setAccessCode(code);
          setMessage('');
          setState('open');
        }}
      />
    );
  }

  return <>{children}</>;
}

function AccessCodeScreen({
  initialMessage,
  onUnlocked,
}: {
  initialMessage: string;
  onUnlocked: (code: string) => void;
}) {
  const [code, setCode] = useState('');
  const [message, setMessage] = useState(initialMessage);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const keyRefs = useRef<(HTMLButtonElement | null)[][]>(KEYPAD.map((row) => row.map(() => null)));

  useEffect(() => {
    keyRefs.current[0][0]?.focus();
    // If the highlight is ever lost, the next arrow press brings it back.
    const onKey = (e: globalThis.KeyboardEvent) => {
      const active = document.activeElement;
      if (active && active !== document.body) return;
      if (e.key.startsWith('Arrow') || e.key === 'Enter') {
        e.preventDefault();
        keyRefs.current[0][0]?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const submit = useCallback(async () => {
    const trimmed = code.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setMessage('Checking…');
    const result = await checkAccessCode(trimmed, true);
    setBusy(false);
    if (result.status === 'ok') {
      onUnlocked(trimmed);
    } else if (result.status === 'offline') {
      setMessage('Could not reach the server. Check the internet connection and try again.');
    } else {
      setMessage(result.message);
      setCode('');
    }
  }, [code, busy, onUnlocked]);

  const pressKey = useCallback(
    (key: string) => {
      if (key === 'ok') {
        void submit();
      } else if (key === 'back') {
        setCode((c) => c.slice(0, -1));
      } else {
        setCode((c) => (c.length < 32 ? c + key : c));
      }
    },
    [submit]
  );

  const focusKey = (row: number, col: number) => {
    const r = Math.max(0, Math.min(KEYPAD.length - 1, row));
    const c = Math.max(0, Math.min(KEYPAD[r].length - 1, col));
    keyRefs.current[r][c]?.focus();
  };

  // Remote arrows move around the keypad; number keys type directly.
  const onKeypadKeyDown = (e: KeyboardEvent<HTMLButtonElement>, row: number, col: number) => {
    let handled = true;
    if (e.key === 'ArrowUp') {
      if (row === 0) inputRef.current?.focus();
      else focusKey(row - 1, col);
    } else if (e.key === 'ArrowDown') {
      focusKey(row + 1, col);
    } else if (e.key === 'ArrowLeft') {
      focusKey(row, col - 1);
    } else if (e.key === 'ArrowRight') {
      focusKey(row, col + 1);
    } else if (/^[0-9]$/.test(e.key)) {
      pressKey(e.key);
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
      pressKey('back');
    } else {
      handled = false;
    }
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const onInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      focusKey(0, 0);
    } else if (e.key === 'Enter' || e.keyCode === 23) {
      e.stopPropagation();
      // Empty box: OK opens the keyboard (codes with letters); with a code typed, OK unlocks
      if (!code.trim()) {
        openKeyboardFor(e.currentTarget);
        return;
      }
      e.preventDefault();
      void submit();
    }
  };

  return (
    <div className="min-h-screen bg-[#0a0a0a] text-white flex items-center justify-center px-4 py-6">
      <div className="w-full max-w-sm flex flex-col items-center gap-4">
        <div className="flex items-center gap-2 text-2xl font-extrabold tracking-tight">
          <Lock className="h-6 w-6 text-[#E50914]" aria-hidden="true" />
          ROCKY
        </div>
        <p className="text-sm text-zinc-300 text-center">Enter your access code to continue.</p>

        <input
          ref={inputRef}
          value={code}
          onChange={(e) => setCode(e.target.value.slice(0, 32))}
          onKeyDown={onInputKeyDown}
          placeholder="Access code"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          aria-label="Access code"
          className="w-full rounded-lg bg-zinc-900 border border-zinc-700 px-4 py-3 text-center text-2xl tracking-[0.3em] uppercase focus:outline-none focus:ring-4 focus:ring-[#E50914]"
        />

        <div className="grid grid-cols-3 gap-2 w-full" role="group" aria-label="Keypad">
          {KEYPAD.map((row, r) =>
            row.map((key, c) => (
              <button
                key={key}
                type="button"
                ref={(el) => {
                  keyRefs.current[r][c] = el;
                }}
                onClick={() => pressKey(key)}
                onKeyDown={(e) => onKeypadKeyDown(e, r, c)}
                aria-label={key === 'back' ? 'Delete' : key === 'ok' ? 'Unlock' : key}
                className={`h-12 rounded-lg text-xl font-bold flex items-center justify-center transition-colors focus:outline-none focus:ring-4 focus:ring-white ${
                  key === 'ok'
                    ? 'bg-[#E50914] hover:bg-[#f6121d] text-white text-base'
                    : 'bg-zinc-800 hover:bg-zinc-700 text-white'
                }`}
              >
                {key === 'back' ? <Delete className="h-5 w-5" aria-hidden="true" /> : key === 'ok' ? 'Unlock' : key}
              </button>
            ))
          )}
        </div>

        <p className="min-h-[1.25rem] text-sm text-center text-amber-300" role="status">
          {message}
        </p>
        <p className="text-xs text-zinc-500 text-center">
          Code has letters? Press Up to reach the box, then OK to type.
        </p>
      </div>
    </div>
  );
}
