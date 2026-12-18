import type { NodeEndpoint } from '../types/api';

/** Nodes configured through RIVETKV_NODES in vite.config.ts. */
export const NODES: readonly NodeEndpoint[] = __RIVET_NODES__;

/** Same-origin prefix for the proposed lab controller. */
export const LAB_BASE_PATH = '/rivet/lab';

export const nodeLabel = (id: number): string => `Node ${id}`;
