import { recorded } from '../api/recording';
import {
  FlaskConical,
  Gauge,
  KeyRound,
  Layers,
  LayoutDashboard,
  Network,
  Route,
  ScrollText,
  Settings,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  path: string;
  label: string;
  icon: LucideIcon;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { path: recorded ? '/overview' : '/', label: 'Overview', icon: LayoutDashboard },
  { path: '/cluster', label: 'Cluster', icon: Network },
  { path: '/keys', label: 'Key Browser', icon: KeyRound },
  { path: '/storage', label: 'Storage Engine', icon: Layers },
  { path: '/requests', label: 'Request Explorer', icon: Route },
  { path: '/failure-lab', label: 'Failure Lab', icon: FlaskConical },
  { path: '/benchmarks', label: 'Benchmarks', icon: Gauge },
  { path: '/events', label: 'Event Logs', icon: ScrollText },
  { path: '/settings', label: 'Settings', icon: Settings },
];
