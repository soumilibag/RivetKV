import { FlaskConical, Gauge, KeyRound, Layers, LayoutDashboard, Network, Route, ScrollText, Settings, type LucideIcon } from 'lucide-react';

export interface NavItem {
  path: string;
  label: string;
  icon: LucideIcon;
  /** Build phase that delivers the page; absent once it exists. */
  phase?: 2 | 3 | 4;
  /** One line shown on pages that are not built yet. */
  summary?: string;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { path: '/', label: 'Overview', icon: LayoutDashboard },
  { path: '/cluster', label: 'Cluster', icon: Network, phase: 2, summary: 'Interactive Raft topology with per-node inspection of term, commit, applied and snapshot indexes.' },
  { path: '/keys', label: 'Key Browser', icon: KeyRound, phase: 2, summary: 'Scan, search, write, edit and delete keys through the existing REST API, with text and hex views.' },
  { path: '/storage', label: 'Storage Engine', icon: Layers, phase: 4, summary: 'Memtable, WAL, SSTable, cache and compaction state from real node metrics.' },
  { path: '/requests', label: 'Request Explorer', icon: Route, phase: 3, summary: 'Per-request stage timelines. Needs the proposed trace endpoints.' },
  { path: '/failure-lab', label: 'Failure Lab', icon: FlaskConical, phase: 3, summary: 'Stop nodes, inject faults and watch recovery. Needs the proposed lab controller.' },
  { path: '/benchmarks', label: 'Benchmarks', icon: Gauge, phase: 4, summary: 'Compare imported benchmark runs. Results follow the rivetkv.benchmark/v1 schema.' },
  { path: '/events', label: 'Event Logs', icon: ScrollText, phase: 4, summary: 'Cluster event history. Needs the proposed events endpoint.' },
  { path: '/settings', label: 'Settings', icon: Settings, phase: 4, summary: 'Node endpoints, polling and display preferences.' },
];
