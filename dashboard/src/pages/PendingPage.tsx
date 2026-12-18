import { Hammer } from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import { Panel } from '../components/ui/Panel';
import { EmptyState } from '../components/ui/States';
import type { NavItem } from '../layouts/nav';

/** Honest stand-in for pages scheduled in a later phase. It has no controls. */
export function PendingPage({ item }: { item: NavItem }) {
  return (
    <>
      <PageHeader title={item.label} />
      <Panel title="Not built yet">
        <EmptyState icon={Hammer} title={`Scheduled for dashboard phase ${item.phase ?? '?'}`}>
          <p>{item.summary}</p>
        </EmptyState>
      </Panel>
    </>
  );
}
