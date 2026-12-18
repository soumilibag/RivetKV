import { useCallback, useState } from 'react';

/** useState backed by localStorage; falls back silently if storage is blocked. */
export function usePersistentState<T>(key: string, initial: T, isValid: (value: unknown) => value is T): [T, (value: T) => void] {
  const [state, setState] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw !== null) {
        const parsed: unknown = JSON.parse(raw);
        if (isValid(parsed)) return parsed;
      }
    } catch {
      /* storage unavailable or corrupt: use the default */
    }
    return initial;
  });
  const set = useCallback((value: T) => {
    setState(value);
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* ignore */
    }
  }, [key]);
  return [state, set];
}
