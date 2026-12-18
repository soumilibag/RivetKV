import { NODES } from '../config/nodes';
import { useTelemetry } from '../features/telemetry/TelemetryProvider';
import type { NodeEndpoint } from '../types/api';
import { useSettings } from './useSettings';

/**
 * Node that receives KV requests. Any voter accepts any key and forwards to the
 * group leader, so "All nodes" simply picks the first node that answered.
 */
export function useTargetNode(): { node: NodeEndpoint | null; auto: boolean } {
  const { scope } = useSettings();
  const { snapshot } = useTelemetry();
  if (scope !== 'all') return { node: NODES.find((n) => n.id === scope) ?? null, auto: false };
  return { node: snapshot?.nodes.find((n) => n.reachable)?.node ?? NODES[0] ?? null, auto: true };
}
