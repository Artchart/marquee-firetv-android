import { useEffect, useRef } from 'react';
import { wasReachedByBack } from './useRouter';

// Pages that load lists (home genre grid, Movies / TV, View All) keep a snapshot of what they
// showed: filters, titles and every page loaded with Load More. Coming back to them with the
// remote's Back button puts them back exactly as they were, instead of reloading from the top.
// Kept in memory for this visit only (a reload starts fresh).
const snapshots = new Map<string, unknown>();

/**
 * The page's snapshot when it was reached with Back, else null. Read once, when the page mounts.
 * `restoring` is true during the page's first effects, so they can skip their initial reset and
 * load (the snapshot already holds the result); add the hook before those effects.
 */
export function usePageSnapshot<T>(key: string): {
  restored: T | null;
  restoring: React.MutableRefObject<boolean>;
  save: (value: T) => void;
} {
  const restoredRef = useRef<{ value: T | null } | null>(null);
  if (restoredRef.current === null) {
    restoredRef.current = {
      value: wasReachedByBack() ? ((snapshots.get(key) as T | undefined) ?? null) : null,
    };
  }
  const restoring = useRef(restoredRef.current.value !== null);
  return {
    restored: restoredRef.current.value,
    restoring,
    save: (value: T) => {
      snapshots.set(key, value);
    },
  };
}

/** Call after the page's other effects: ends the restore once they have all run */
export function useEndPageRestore(restoring: React.MutableRefObject<boolean>) {
  useEffect(() => {
    restoring.current = false;
  }, [restoring]);
}
