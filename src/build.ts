import { readFileSync, writeFileSync, statSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { join, relative, dirname, basename, sep } from 'node:path';
import matter from 'gray-matter';
import { Node, Section, GraphJSON, ClusterSummary, ClusterEdge } from './types.js';
import { config, edgeWeights as W } from '../livegraph.config.js';
import { computeEdges, computeCentrality } from './weight.js';
import { embedNodes } from './embed.js';

export function walk(dir: string, vaultRoot: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.name.startsWith('.')) continue;
    const rel = relative(vaultRoot, full);
    const topFolder = rel.split(sep)[0];
    if (config.ignoreFolders.includes(topFolder) || config.ignoreFolders.includes(entry.name)) continue;
    if (entry.isDirectory()) walk(full, vaultRoot, out);
    else if (entry.isFile() && entry.name.endsWith('.md')) out.push(full);
  }
  return out;
}

export function normaliseTags(raw: unknown): string[] {
  if (!raw) return [];
  if (typeof raw === 'string') return raw.split(/[,\s]+/).filter(Boolean);
  if (Array.isArray(raw)) return raw.filter(t => typeof t === 'string');
  return [];
}

export function parseInlineTags(content: string): string[] {
  const tags = new Set<string>();
  const re = /(^|\s)#([a-zA-Z][\w\-\/]*)/g;
  let m;
  while ((m = re.exec(content))) tags.add(m[2]);
  return Array.from(tags);
}

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

export function extractSections(content: string, noteId: string): Section[] {
  const lines = content.split('\n');
  const sections: Section[] = [];
  let currentHeading = '';
  let currentLevel = 0;
  let currentLines: string[] = [];
  let hasHeadings = false;

  for (const line of lines) {
    const match = line.match(/^(#{1,6})\s+(.+)/);
    if (match) {
      hasHeadings = true;
      if (currentHeading || currentLines.length > 0) {
        const body = currentLines.join('\n').trim();
        if (body.length > 0) {
          sections.push({
            id: `${noteId}#${slugify(currentHeading || 'intro')}`,
            noteId,
            heading: currentHeading || 'Introduction',
            level: currentLevel || 1,
            content: body,
            wordCount: body.split(/\s+/).filter(Boolean).length,
          });
        }
      }
      currentHeading = match[2].trim();
      currentLevel = match[1].length;
      currentLines = [];
    } else {
      currentLines.push(line);
    }
  }

  if (hasHeadings && (currentHeading || currentLines.length > 0)) {
    const body = currentLines.join('\n').trim();
    if (body.length > 0) {
      sections.push({
        id: `${noteId}#${slugify(currentHeading || 'intro')}`,
        noteId,
        heading: currentHeading || 'Introduction',
        level: currentLevel || 1,
        content: body,
        wordCount: body.split(/\s+/).filter(Boolean).length,
      });
    }
  }

  return sections;
}

export function buildNode(filePath: string, vaultRoot: string): Node | null {
  let raw: string;
  try { raw = readFileSync(filePath, 'utf8'); } catch { return null; }
  let parsed;
  try { parsed = matter(raw); } catch { parsed = { data: {}, content: raw }; }
  const fm = (parsed.data ?? {}) as Record<string, unknown>;
  const stat = statSync(filePath);
  const relPath = relative(vaultRoot, filePath);
  const title = basename(filePath, '.md');
  const topFolder = relPath.includes(sep) ? relPath.split(sep)[0] : '_root';
  const fmTags = normaliseTags(fm['tags']);
  const inlineTags = parseInlineTags(parsed.content);
  const tags = Array.from(new Set([...fmTags, ...inlineTags]));

  const sections = extractSections(parsed.content, relPath);

  return {
    id: relPath, title,
    type: typeof fm['type'] === 'string' ? (fm['type'] as string) : 'note',
    tags, folder: topFolder,
    wordCount: parsed.content.split(/\s+/).filter(Boolean).length,
    createdAt: stat.birthtime.toISOString(),
    updatedAt: stat.mtime.toISOString(),
    frontmatter: fm,
    content: parsed.content,
    isMOC: tags.includes('moc'),
    community: '',
    sections,
    childIds: [],
    depth: 0,
  };
}

// ---------- Parent-child hierarchy ----------
function resolveParentChild(nodes: Node[]): void {
  const byTitle = new Map<string, Node>();
  const byId = new Map<string, Node>();
  for (const n of nodes) {
    byTitle.set(n.title.toLowerCase(), n);
    byId.set(n.id, n);
    n.childIds = [];
    n.parentId = undefined;
    n.depth = 0;
  }

  const wikilinkRe = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g;

  // 1. Explicit frontmatter `parent:` field
  for (const n of nodes) {
    const parentRef = n.frontmatter['parent'];
    if (typeof parentRef === 'string' && parentRef.trim()) {
      const cleaned = parentRef.replace(/\[\[|\]\]/g, '').trim().toLowerCase();
      const parent = byTitle.get(cleaned) ?? byId.get(parentRef.trim());
      if (parent && parent.id !== n.id && !n.parentId) {
        n.parentId = parent.id;
        if (!parent.childIds.includes(n.id)) parent.childIds.push(n.id);
      }
    }
  }

  // 2. MOC-based parent: MOC notes that wikilink to a note become its parent
  for (const moc of nodes.filter(n => n.isMOC)) {
    wikilinkRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = wikilinkRe.exec(moc.content))) {
      const linkTitle = m[1].trim().toLowerCase();
      const child = byTitle.get(linkTitle);
      if (child && child.id !== moc.id && !child.parentId) {
        child.parentId = moc.id;
        if (!moc.childIds.includes(child.id)) moc.childIds.push(child.id);
      }
    }
  }

  // 3. BFS from roots to compute depth
  const roots = nodes.filter(n => !n.parentId);
  let frontier = [...roots];
  const visited = new Set(roots.map(n => n.id));
  while (frontier.length > 0) {
    const next: Node[] = [];
    for (const parent of frontier) {
      for (const childId of parent.childIds) {
        const child = byId.get(childId);
        if (child && !visited.has(child.id)) {
          child.depth = parent.depth + 1;
          visited.add(child.id);
          next.push(child);
        }
      }
    }
    frontier = next;
  }
}

function buildHierarchyEdges(nodes: Node[]): import('./types.js').Edge[] {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const hEdges: import('./types.js').Edge[] = [];
  for (const n of nodes) {
    if (!n.parentId || !byId.has(n.parentId)) continue;
    const parentNode = byId.get(n.parentId)!;
    const [src, tgt] = n.parentId < n.id ? [n.parentId, n.id] : [n.id, n.parentId];
    hEdges.push({
      source: src,
      target: tgt,
      weight: 0.85,
      reasons: [{ type: 'parent_child', contribution: 0.85, detail: `${parentNode.title} → ${n.title}` }],
      backbone: true,
    });
  }
  return hEdges;
}

// ---------- Louvain community detection ----------
function louvainCommunities(nodes: Node[], edges: import('./types.js').Edge[]): Map<string, string> {
  const ids = nodes.map(n => n.id);
  const community = new Map<string, string>();
  for (const id of ids) community.set(id, id);

  const adj = new Map<string, Map<string, number>>();
  for (const id of ids) adj.set(id, new Map());
  let totalWeight = 0;
  for (const e of edges) {
    if (e.backbone === false) continue;
    const w = e.weight;
    adj.get(e.source)!.set(e.target, (adj.get(e.source)!.get(e.target) ?? 0) + w);
    adj.get(e.target)!.set(e.source, (adj.get(e.target)!.get(e.source) ?? 0) + w);
    totalWeight += w;
  }
  if (totalWeight === 0) return community;
  const m2 = totalWeight * 2;

  const kDeg = new Map<string, number>();
  for (const id of ids) {
    let k = 0;
    for (const w of adj.get(id)!.values()) k += w;
    kDeg.set(id, k);
  }

  const communityTotalWeight = new Map<string, number>();
  for (const id of ids) communityTotalWeight.set(id, kDeg.get(id)!);

  function modularity(): number {
    let q = 0;
    for (const e of edges) {
      if (e.backbone === false) continue;
      if (community.get(e.source) !== community.get(e.target)) continue;
      const ki = kDeg.get(e.source)!, kj = kDeg.get(e.target)!;
      q += e.weight - (ki * kj) / m2;
    }
    return q / totalWeight;
  }

  for (let pass = 0; pass < 20; pass++) {
    let moved = false;
    const shuffled = [...ids].sort(() => Math.random() - 0.5);

    for (const nodeId of shuffled) {
      const currentComm = community.get(nodeId)!;
      const ki = kDeg.get(nodeId)!;

      const neighborComms = new Map<string, number>();
      for (const [nbr, w] of adj.get(nodeId)!) {
        const nc = community.get(nbr)!;
        neighborComms.set(nc, (neighborComms.get(nc) ?? 0) + w);
      }

      communityTotalWeight.set(currentComm, communityTotalWeight.get(currentComm)! - ki);
      const sumIn = neighborComms.get(currentComm) ?? 0;
      let bestDelta = 0;
      let bestComm = currentComm;

      for (const [candComm, sumTo] of neighborComms) {
        if (candComm === currentComm) continue;
        const sigmaTot = communityTotalWeight.get(candComm) ?? 0;
        const currentSigmaTot = communityTotalWeight.get(currentComm) ?? 0;
        const deltaQ = (sumTo - sumIn) / totalWeight - ki * (sigmaTot - currentSigmaTot) / (m2 * totalWeight);
        if (deltaQ > bestDelta) { bestDelta = deltaQ; bestComm = candComm; }
      }

      community.set(nodeId, bestComm);
      communityTotalWeight.set(bestComm, (communityTotalWeight.get(bestComm) ?? 0) + ki);
      if (bestComm !== currentComm) {
        communityTotalWeight.set(currentComm, communityTotalWeight.get(currentComm) ?? 0);
        moved = true;
      }
    }

    if (!moved) break;
  }

  // Renumber communities to clean labels
  const commIds = new Map<string, number>();
  let nextId = 0;
  for (const [, c] of community) {
    if (!commIds.has(c)) commIds.set(c, nextId++);
  }
  const result = new Map<string, string>();
  for (const [nodeId, c] of community) {
    result.set(nodeId, String(commIds.get(c)!));
  }
  return result;
}

function labelCommunity(nodes: Node[], communityId: string): string {
  const ignoreTags = new Set(W.commonTagIgnore);
  const tagCounts = new Map<string, number>();
  const typeCounts = new Map<string, number>();
  for (const n of nodes) {
    for (const t of n.tags) {
      if (!ignoreTags.has(t)) tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
    }
    typeCounts.set(n.type, (typeCounts.get(n.type) ?? 0) + 1);
  }
  const topTags = Array.from(tagCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([t]) => t);

  if (topTags.length > 0) return topTags.join(' & ');

  const topType = Array.from(typeCounts.entries()).sort((a, b) => b[1] - a[1])[0];
  if (topType) return topType[0];

  return `Community ${communityId}`;
}

function computeClusterSummaries(nodes: Node[]): ClusterSummary[] {
  const byComm = new Map<string, Node[]>();
  for (const n of nodes) {
    if (!byComm.has(n.community)) byComm.set(n.community, []);
    byComm.get(n.community)!.push(n);
  }

  const ignoreTags = new Set(W.commonTagIgnore);
  const summaries: ClusterSummary[] = [];

  for (const [comm, clusterNodes] of byComm) {
    const tagCounts = new Map<string, number>();
    for (const n of clusterNodes) {
      for (const t of n.tags) {
        if (!ignoreTags.has(t)) tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
      }
    }
    const topTags = Array.from(tagCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([t]) => t);

    summaries.push({
      id: comm,
      label: labelCommunity(clusterNodes, comm),
      noteCount: clusterNodes.length,
      topTags,
      noteIds: clusterNodes.map(n => n.id),
    });
  }
  return summaries;
}

function computeClusterEdges(nodes: Node[], edges: import('./types.js').Edge[]): ClusterEdge[] {
  const nodeComm = new Map<string, string>();
  for (const n of nodes) nodeComm.set(n.id, n.community);

  const agg = new Map<string, { totalWeight: number; count: number }>();

  for (const e of edges) {
    if (e.backbone === false) continue;
    const sc = nodeComm.get(e.source);
    const tc = nodeComm.get(e.target);
    if (!sc || !tc || sc === tc) continue;

    const key = sc < tc ? `${sc}\0${tc}` : `${tc}\0${sc}`;
    const existing = agg.get(key) ?? { totalWeight: 0, count: 0 };
    existing.totalWeight += e.weight;
    existing.count++;
    agg.set(key, existing);
  }

  return Array.from(agg.entries()).map(([key, v]) => {
    const [source, target] = key.split('\0');
    return { source, target, weight: v.totalWeight / v.count, edgeCount: v.count };
  });
}

export async function buildGraphJSON(cwd: string = process.cwd()): Promise<{ json: GraphJSON; elapsed: number }> {
  const vault = config.vaultPath;
  if (!existsSync(vault)) throw new Error(`Vault not found at ${vault}`);

  const start = Date.now();
  const files = walk(vault, vault);
  const nodes: Node[] = [];
  for (const f of files) {
    const n = buildNode(f, vault);
    if (n) nodes.push(n);
  }

  resolveParentChild(nodes);

  const embeds = await embedNodes(nodes, cwd);
  const edges = computeEdges(nodes, embeds);

  // Merge hierarchy edges — always backbone, always visible
  const hEdges = buildHierarchyEdges(nodes);
  const edgeKey = (s: string, t: string) => s < t ? `${s}\0${t}` : `${t}\0${s}`;
  const edgeMap = new Map(edges.map(e => [edgeKey(e.source, e.target), e]));
  for (const he of hEdges) {
    const key = edgeKey(he.source, he.target);
    const existing = edgeMap.get(key);
    if (existing) {
      existing.reasons.push(he.reasons[0]);
      existing.weight = Math.min(1, existing.weight + 0.15);
      existing.backbone = true;
    } else {
      edges.push(he);
      edgeMap.set(key, he);
    }
  }

  computeCentrality(nodes, edges);

  const communityMap = louvainCommunities(nodes, edges);
  for (const n of nodes) n.community = communityMap.get(n.id) ?? '0';

  const linked = new Set<string>();
  for (const e of edges) { linked.add(e.source); linked.add(e.target); }
  const orphans = nodes.filter(n => !linked.has(n.id)).map(n => n.id);

  const clusterCount = new Map<string, number>();
  for (const e of edges) {
    const s = nodes.find(n => n.id === e.source);
    const t = nodes.find(n => n.id === e.target);
    if (s && t && s.community === t.community) {
      clusterCount.set(s.community, (clusterCount.get(s.community) ?? 0) + 1);
    }
  }
  let densest: string | null = null;
  let max = 0;
  for (const [k, v] of clusterCount) if (v > max) { max = v; densest = k; }

  const clusters = computeClusterSummaries(nodes);
  const clusterEdges = computeClusterEdges(nodes, edges);

  const json: GraphJSON = {
    generated_at: new Date().toISOString(),
    vault_path: vault,
    nodes,
    edges,
    clusters,
    clusterEdges,
    stats: {
      node_count: nodes.length,
      edge_count: edges.length,
      orphan_nodes: orphans,
      densest_cluster: densest,
      ghost_nodes: 0,
    },
  };

  const outPath = join(cwd, config.outputPath);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(json, null, 2));

  return { json, elapsed: Date.now() - start };
}
