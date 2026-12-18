import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { NODES } from '../config/nodes';
import type { Scope } from '../types/telemetry';
import { usePersistentState } from './usePersistentState';

export const REFRESH_OPTIONS = [
  { label: 'Off', ms: 0 },
  { label: '2 s', ms: 2000 },
  { label: '3 s', ms: 3000 },
  { label: '5 s', ms: 5000 },
  { label: '10 s', ms: 10000 },
  { label: '30 s', ms: 30000 },
] as const;

const DEFAULT_REFRESH_MS = 3000;

interface SettingsValue {
  refreshMs: number;
  setRefreshMs: (ms: number) => void;
  scope: Scope;
  setScope: (scope: Scope) => void;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (collapsed: boolean) => void;
}

const SettingsContext = createContext<SettingsValue | null>(null);

const isRefresh = (v: unknown): v is number => typeof v === 'number' && REFRESH_OPTIONS.some((o) => o.ms === v);
const isScope = (v: unknown): v is Scope => v === 'all' || (typeof v === 'number' && NODES.some((n) => n.id === v));
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [refreshMs, setRefreshMs] = usePersistentState('rivetkv.refreshMs', DEFAULT_REFRESH_MS, isRefresh);
  const [scope, setScope] = usePersistentState<Scope>('rivetkv.scope', 'all', isScope);
  const [sidebarCollapsed, setSidebarCollapsed] = usePersistentState('rivetkv.sidebarCollapsed', false, isBool);
  const value = useMemo(
    () => ({ refreshMs, setRefreshMs, scope, setScope, sidebarCollapsed, setSidebarCollapsed }),
    [refreshMs, setRefreshMs, scope, setScope, sidebarCollapsed, setSidebarCollapsed],
  );
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings(): SettingsValue {
  const value = useContext(SettingsContext);
  if (!value) throw new Error('useSettings must be used inside SettingsProvider');
  return value;
}
