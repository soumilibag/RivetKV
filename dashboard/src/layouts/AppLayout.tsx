import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { useSettings } from '../hooks/useSettings';
import { NavList, Sidebar } from './Sidebar';
import { TopBar } from './TopBar';

export function AppLayout() {
  const { sidebarCollapsed, setSidebarCollapsed } = useSettings();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const { pathname } = useLocation();

  useEffect(() => {setDrawerOpen(false);document.getElementById('main')?.scrollTo(0,0)}, [pathname]);
  useEffect(() => {
    if (!drawerOpen) return;
    const close = (e: KeyboardEvent) => e.key === 'Escape' && setDrawerOpen(false);
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [drawerOpen]);

  return (
    <div className="flex h-dvh flex-col">
      <a href="#main" onClick={e=>{e.preventDefault();document.getElementById('main')?.focus()}} className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-rivet focus:px-3 focus:py-1.5 focus:text-canvas">
        Skip to content
      </a>
      <TopBar onOpenMenu={() => setDrawerOpen(true)} />
      <div className="flex min-h-0 flex-1">
        <Sidebar collapsed={sidebarCollapsed} onToggle={() => setSidebarCollapsed(!sidebarCollapsed)} />
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 overflow-y-auto p-3 sm:p-4">
          <Outlet />
        </main>
      </div>

      {drawerOpen ? (
        <div className="fixed inset-0 z-40 md:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <button type="button" aria-label="Close navigation" className="absolute inset-0 bg-black/60" onClick={() => setDrawerOpen(false)} />
          <div className="relative flex h-full w-60 flex-col border-r border-line bg-surface">
            <button type="button" onClick={() => setDrawerOpen(false)} aria-label="Close navigation" className="absolute right-2 top-2 inline-flex size-7 items-center justify-center rounded text-fg-muted hover:bg-raised">
              <X className="size-4" aria-hidden="true" />
            </button>
            <div className="h-10" />
            <NavList collapsed={false} onNavigate={() => setDrawerOpen(false)} />
          </div>
        </div>
      ) : null}
    </div>
  );
}
