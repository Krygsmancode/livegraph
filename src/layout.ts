import type { Node, Edge, ClusterSummary, ClusterEdge, Section } from './types.js';

export interface SimNode extends Node {
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  fx?: number | null;
  fy?: number | null;
}

export interface SimEdge {
  source: string | SimNode;
  target: string | SimNode;
  weight: number;
  reasons: Edge['reasons'];
  backbone: boolean;
  pureSemantic: boolean;
  isHierarchy: boolean;
}

export interface SimClusterNode extends ClusterSummary {
  x: number;
  y: number;
  radius: number;
  color: string;
}

export interface SimClusterEdge extends ClusterEdge {
  sx: number;
  sy: number;
  tx: number;
  ty: number;
}

export interface SimSection extends Section {
  x: number;
  y: number;
  parentX: number;
  parentY: number;
}

export interface SavedLayout {
  [nodeId: string]: { x: number; y: number };
}

export async function loadSavedLayout(): Promise<SavedLayout | null> {
  try {
    const res = await fetch('/layout.json');
    if (!res.ok) return null;
    return (await res.json()) as SavedLayout;
  } catch {
    return null;
  }
}

export function snapshotLayout(nodes: SimNode[]): SavedLayout {
  const out: SavedLayout = {};
  for (const n of nodes) {
    if (typeof n.x === 'number' && typeof n.y === 'number') {
      out[n.id] = { x: n.x, y: n.y };
    }
  }
  return out;
}

export function downloadLayout(layout: SavedLayout) {
  const blob = new Blob([JSON.stringify(layout, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'layout.json';
  a.click();
  URL.revokeObjectURL(url);
}
