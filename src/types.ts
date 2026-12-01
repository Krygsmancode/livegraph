export interface Section {
  id: string;
  noteId: string;
  heading: string;
  level: number;
  content: string;
  wordCount: number;
}

export interface Node {
  id: string;
  title: string;
  type: string;
  tags: string[];
  folder: string;
  wordCount: number;
  createdAt: string;
  updatedAt: string;
  frontmatter: Record<string, unknown>;
  content: string;
  isMOC: boolean;
  isGhost?: boolean;
  centrality?: number;
  community: string;
  sections: Section[];
  parentId?: string;
  childIds: string[];
  depth: number;
}

export interface ClusterSummary {
  id: string;
  label: string;
  noteCount: number;
  topTags: string[];
  noteIds: string[];
}

export interface ClusterEdge {
  source: string;
  target: string;
  weight: number;
  edgeCount: number;
}

export type EdgeReasonType =
  | 'direct_link'
  | 'mutual_link'
  | 'tag_overlap'
  | 'cooccurrence'
  | 'frontmatter_explicit'
  | 'semantic'
  | 'parent_child';

export interface EdgeReason {
  type: EdgeReasonType;
  contribution: number;
  detail?: string;
}

export interface Edge {
  source: string;
  target: string;
  weight: number;
  reasons: EdgeReason[];
  backbone?: boolean;
}

export interface GraphJSON {
  generated_at: string;
  vault_path: string;
  nodes: Node[];
  edges: Edge[];
  clusters: ClusterSummary[];
  clusterEdges: ClusterEdge[];
  stats: {
    node_count: number;
    edge_count: number;
    orphan_nodes: string[];
    densest_cluster: string | null;
    ghost_nodes: number;
  };
}
