import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { cn } from '../utils/cn';
import { NAV_ITEMS } from './nav';

export function NavList({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  return (
    <nav aria-label="Primary" className="flex-1 overflow-y-auto py-2">
      <ul className="flex flex-col gap-0.5 px-2">
        {NAV_ITEMS.map(({ path, label, icon: Icon }) => (
          <li key={path}>
            <NavLink
              to={path}
              end={path === '/'}
              onClick={onNavigate}
              title={collapsed ? label : undefined}
              className={({ isActive }) =>
                cn(
                  'flex h-8 items-center gap-2.5 rounded border-l-2 px-2.5 text-[13px] transition-colors',
                  isActive ? 'border-l-rivet bg-raised text-fg' : 'border-l-transparent text-fg-muted hover:bg-raised/60 hover:text-fg',
                  collapsed && 'justify-center px-0',
                )
              }
            >
              <Icon className="size-4 shrink-0" aria-hidden="true" />
              <span className={cn(collapsed && 'sr-only')}>{label}</span>
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function Sidebar({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  return (
    <aside id="sidebar" className={cn('hidden shrink-0 flex-col border-r border-line bg-surface transition-[width] duration-150 md:flex', collapsed ? 'w-14' : 'w-52')}>
      <NavList collapsed={collapsed} />
      {!collapsed ? <p className="px-4 pb-2 text-xs leading-snug text-fg-dim">Distributed storage you can inspect, break and recover.</p> : null}
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={!collapsed}
        aria-controls="sidebar"
        aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        className="flex h-9 items-center gap-2 border-t border-line px-4 text-xs text-fg-muted hover:bg-raised hover:text-fg"
      >
        {collapsed ? <PanelLeftOpen className="mx-auto size-4" aria-hidden="true" /> : <><PanelLeftClose className="size-4" aria-hidden="true" />Collapse</>}
      </button>
    </aside>
  );
}
