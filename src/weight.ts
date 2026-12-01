import { Node, Edge, EdgeReason } from './types.js';
import { edgeWeights as W } from '../livegraph.config.js';
import { cosine } from './embed.js';

interface LinkGraph {
  outgoing: Map<string, Set<string>>;
  mocMembership: Map<string, Set<string>>;
  explicitRelated: Map<string, Set<string>>;
  tagIdf: Map<string, number>;
}

export function buildLinkGraph(nodes: Node[]): LinkGraph {
  const outgoing = new Map<string, Set<string>>();
  const explicitRelated = new Map<string, Set<string>>();
  const mocMembership = new Map<string, Set<string>>();

  const titleToId = new Map<string, string>();
  for (const n of nodes) titleToId.set(n.title.toLowerCase(), n.id);

  const wikilinkRe = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g;

  for (const node of nodes) {
    const outs = new Set<string>();
    let m: RegExpExecArray | null;
    while ((m = wikilinkRe.exec(node.content))) {
      const targetTitle = m[1].trim().toLowerCase();
      const targetId = titleToId.get(targetTitle);
      if (targetId && targetId !== node.id) outs.add(targetId);
    }
    outgoing.set(node.id, outs);

    const rel = node.frontmatter['related'];
    if (Array.isArray(rel)) {
      const relSet = new Set<string>();
      for (const r of rel) {
        if (typeof r !== 'string') continue;
        const cleaned = r.replace(/\[\[|\]\]/g, '').trim().toLowerCase();
        const id = titleToId.get(cleaned);
        if (id && id !== node.id) relSet.add(id);
      }
      explicitRelated.set(node.id, relSet);
    }

    if (node.isMOC) {
      for (const target of outs) {
        if (!mocMembership.has(target)) mocMembership.set(target, new Set());
        mocMembership.get(target)!.add(node.id);
      }
    }
  }

  // IDF(tag) = log(N / df(tag)). Rare tags carry more weight.
  const df = new Map<string, number>();
  for (const n of nodes) for (const t of new Set(n.tags)) df.set(t, (df.get(t) ?? 0) + 1);
  const tagIdf = new Map<string, number>();
  const N = nodes.length;
  for (const [t, d] of df) tagIdf.set(t, Math.log((N + 1) / (d + 1)));

  return { outgoing, mocMembership, explicitRelated, tagIdf };
}

function computeRawEdges(nodes: Node[], embeds?: Map<string, Float32Array>): Edge[] {
  const link = buildLinkGraph(nodes);
  const byId = new Map(nodes.map(n => [n.id, n]));
  const edges = new Map<string, Edge>();

  const pairKey = (a: string, b: string) => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);

  const addReason = (a: string, b: string, reason: EdgeReason) => {
    const key = pairKey(a, b);
    const [source, target] = a < b ? [a, b] : [b, a];
    let edge = edges.get(key);
    if (!edge) {
      edge = { source, target, weight: 0, reasons: [] };
      edges.set(key, edge);
    }
    edge.reasons.push(reason);
    edge.weight = Math.min(1, edge.weight + reason.contribution);
  };

  const ignoreTags = new Set(W.commonTagIgnore);
  const maxIdf = Math.max(1, ...Array.from(link.tagIdf.values()));

  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i];
      const b = nodes[j];
      const aOuts = link.outgoing.get(a.id) ?? new Set();
      const bOuts = link.outgoing.get(b.id) ?? new Set();
      const aToB = aOuts.has(b.id);
      const bToA = bOuts.has(a.id);

      if (aToB || bToA) {
        addReason(a.id, b.id, {
          type: 'direct_link',
          contribution: W.directLink,
          detail: aToB && bToA ? 'Both directions' : aToB ? `${a.title} → ${b.title}` : `${b.title} → ${a.title}`,
        });
        if (aToB && bToA) {
          addReason(a.id, b.id, {
            type: 'mutual_link',
            contribution: W.mutualBonus,
            detail: 'Mutual wikilink',
          });
        }
      }

      // TF-IDF tag overlap: rare shared tags matter, common ones don't
      const shared = a.tags.filter(t => b.tags.includes(t) && !ignoreTags.has(t));
      if (shared.length > 0) {
        let idfSum = 0;
        const strongest: string[] = [];
        for (const t of shared) {
          const idf = link.tagIdf.get(t) ?? 0;
          idfSum += idf;
          if (idf / maxIdf > 0.4) strongest.push(t);
        }
        const contrib = Math.min(W.sharedTagMax, (idfSum / maxIdf) * W.sharedTagIdfScale);
        if (contrib > 0.02) {
          addReason(a.id, b.id, {
            type: 'tag_overlap',
            contribution: contrib,
            detail: `Shared tags: ${(strongest.length ? strongest : shared).slice(0, 4).join(', ')}`,
          });
        }
      }

      const aMocs = link.mocMembership.get(a.id) ?? new Set();
      const bMocs = link.mocMembership.get(b.id) ?? new Set();
      const sharedMocs: string[] = [];
      for (const m of aMocs) if (bMocs.has(m)) sharedMocs.push(m);
      if (sharedMocs.length > 0) {
        const contrib = Math.min(W.sharedMOCCap, sharedMocs.length * W.sharedMOC);
        const names = sharedMocs.map(id => byId.get(id)?.title ?? id).join(', ');
        addReason(a.id, b.id, {
          type: 'frontmatter_explicit',
          contribution: contrib,
          detail: `Shared MOC: ${names}`,
        });
      }

      const aRel = link.explicitRelated.get(a.id) ?? new Set();
      const bRel = link.explicitRelated.get(b.id) ?? new Set();
      if (aRel.has(b.id) || bRel.has(a.id)) {
        addReason(a.id, b.id, {
          type: 'frontmatter_explicit',
          contribution: W.explicitRelated,
          detail: 'Explicit `related:` frontmatter',
        });
      }

      if (embeds) {
        const va = embeds.get(a.id);
        const vb = embeds.get(b.id);
        if (va && vb) {
          const sim = cosine(va, vb);
          if (sim >= W.semanticThreshold) {
            // Scale contribution above threshold: (sim - threshold) / (1 - threshold) → 0..1
            const scaled = Math.min(1, (sim - W.semanticThreshold) / (1 - W.semanticThreshold));
            const contrib = scaled * W.semanticMax;
            if (contrib > 0.02) {
              addReason(a.id, b.id, {
                type: 'semantic',
                contribution: contrib,
                detail: `Cosine ${sim.toFixed(2)}`,
              });
            }
          }
        }
      }
    }
  }

  return Array.from(edges.values()).filter(e => e.weight >= W.minEdgeWeight);
}

// Serrano et al. (2009) disparity filter — keeps statistically significant edges
// per node. Each edge is kept if its normalised weight is unlikely to occur
// under a uniform-random distribution at either endpoint.
function markBackbone(nodes: Node[], edges: Edge[], alpha: number, topK: number): void {
  const strength = new Map<string, number>();
  const degree = new Map<string, number>();
  const perNode = new Map<string, Edge[]>();
  for (const n of nodes) { strength.set(n.id, 0); degree.set(n.id, 0); perNode.set(n.id, []); }
  for (const e of edges) {
    strength.set(e.source, (strength.get(e.source) ?? 0) + e.weight);
    strength.set(e.target, (strength.get(e.target) ?? 0) + e.weight);
    degree.set(e.source, (degree.get(e.source) ?? 0) + 1);
    degree.set(e.target, (degree.get(e.target) ?? 0) + 1);
    perNode.get(e.source)!.push(e);
    perNode.get(e.target)!.push(e);
  }

  const keep = new Set<Edge>();

  // Top-K per node: every node keeps its strongest K ties
  for (const [, list] of perNode) {
    list.sort((a, b) => b.weight - a.weight);
    for (let i = 0; i < Math.min(topK, list.length); i++) keep.add(list[i]);
  }

  // Disparity filter: add statistically significant edges at either endpoint
  for (const e of edges) {
    const kS = degree.get(e.source) ?? 0;
    const kT = degree.get(e.target) ?? 0;
    const pS = e.weight / (strength.get(e.source) || 1);
    const pT = e.weight / (strength.get(e.target) || 1);
    const alphaS = kS > 1 ? Math.pow(1 - pS, kS - 1) : 1;
    const alphaT = kT > 1 ? Math.pow(1 - pT, kT - 1) : 1;
    if (alphaS < alpha || alphaT < alpha) keep.add(e);
  }

  for (const e of edges) e.backbone = keep.has(e);
}

export function computeEdges(nodes: Node[], embeds?: Map<string, Float32Array>): Edge[] {
  const edges = computeRawEdges(nodes, embeds);
  markBackbone(nodes, edges, W.disparityAlpha, W.backboneTopKPerNode);
  return edges;
}

export function computeCentrality(nodes: Node[], edges: Edge[]): void {
  const degree = new Map<string, number>();
  for (const n of nodes) degree.set(n.id, 0);
  for (const e of edges) {
    const eb = e as Edge & { backbone?: boolean };
    if (eb.backbone === false) continue; // centrality reflects the backbone graph
    degree.set(e.source, (degree.get(e.source) ?? 0) + e.weight);
    degree.set(e.target, (degree.get(e.target) ?? 0) + e.weight);
  }
  const max = Math.max(1, ...Array.from(degree.values()));
  for (const n of nodes) {
    n.centrality = (degree.get(n.id) ?? 0) / max;
  }
}
