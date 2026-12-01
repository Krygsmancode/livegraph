import * as d3 from 'd3';
import type { Node, GraphJSON, Section, ClusterSummary, ClusterEdge } from './types.js';
import { loadSavedLayout, snapshotLayout, type SimNode, type SimEdge, type SimClusterNode, type SimClusterEdge, type SimSection } from './layout.js';

function generatePalette(ids: string[]): Record<string, string> {
  const palette: Record<string, string> = {};
  const golden = 137.508;
  for (let i = 0; i < ids.length; i++) {
    const hue = (i * golden) % 360;
    palette[ids[i]] = `hsl(${hue}, 55%, 65%)`;
  }
  return palette;
}

let PALETTE: Record<string, string> = {};
const FALLBACK = '#6a6a6a';
const WS_PORT = 5174;
const DAY_MS = 86400_000;
const NOW = Date.now();
const CLUSTER_FADE_LO = 0.45;
const CLUSTER_FADE_HI = 0.65;
const VAULT_NAME = 'Obsidian Vault';

const LLM_GUIDE = `# Instructions for adding/editing notes in Franko's Obsidian Vault

This vault is paired with livegraph — a weighted knowledge-graph that uses explicit signals (wikilinks, tags, frontmatter) and semantic embeddings to auto-derive relationships. Your edits directly shape how the graph looks.

## Vault location
/Users/frankoswanepoel/Documents/Obsidian Vault

## Folder structure (place notes by what they ARE, not what they're about)
00 - Start Here (entry points, MOCs)
01 - Identity (personality, values)
02 - People (subfolders: Family, Friends, Colleagues…)
03 - Work & Career (jobs, roles, skills, projects)
04 - Education
05 - Interests & Hobbies
06 - Goals & Values
07 - Timeline & Memories (year-nodes: 2020.md, 2021.md…)
08 - Health & Habits
09 - Places
10 - Reflections
11 - Investments

## Frontmatter (required on every note)
\`\`\`yaml
---
type: person | role | project | goal | reflection | moc | note | year | place
tags: [lowercase, hyphenated, 3-6 tags]
related: ["Optional Title 1", "Optional Title 2"]
---
\`\`\`

## Tag rules
- Always lowercase, hyphenated: brazilian-jiu-jitsu, not BJJ
- Reuse existing tags before inventing new ones
- 3-6 per note. Mix broad (health) + specific (lean-bulk)
- These carry near-zero weight and are filtered: person, note, reflection, moc

## Wikilink rules
- Use [[Title]] on first substantive mention, not every mention
- DON'T link for topical adjacency — embeddings handle that automatically
- Mutual links (A→B and B→A) get a bonus — use when genuinely bidirectional
- Broken links are fine; create the target file in the next edit

## Writing for good embeddings
- Strong, descriptive opening sentence (the model weights early text heavily)
- Consistent vocabulary across related notes ("gym" everywhere, not "gym" then "weightlifting")
- Don't pad with filler — 200 focused words embed better than 1000 words of tangent
- The model reads title + tags + first ~4000 chars

## Weight algorithm cheat sheet
| Signal              | Contribution |
|---------------------|-------------|
| Direct wikilink     | +0.25       |
| Mutual wikilink     | +0.15 bonus |
| Shared tags (TF-IDF)| up to +0.20 |
| Shared MOC          | up to +0.16 |
| Explicit related:   | +0.20       |
| Semantic similarity | up to +0.55 |
Edges below 0.18 are dropped. A backbone filter keeps only significant edges.

## Workflow
1. Check existing notes for similar titles/topics (avoid duplicates)
2. Pick the right folder based on what the note IS
3. Draft frontmatter first: type, 3-6 tags (reuse existing), optional related
4. Write a strong opening line — it dominates the embedding
5. Wikilink deliberately on first substantive mention
6. After saving, run: cd /Users/frankoswanepoel/Desktop/2026/GraphApp && npm run build-graph
7. Reload the browser tab to see the updated graph

## Common mistakes
- Over-linking (30 wikilinks = flat graph locally)
- Inconsistent tag formats (#BJJ vs #bjj vs #brazilian-jiu-jitsu)
- Generic titles ("Thoughts.md" tells the embedding model nothing)
- Forgetting frontmatter (note becomes orphan-like)
- Editing _Attachments/ or _Templates/ (ignored by livegraph)

## When to suggest vs. silently add links
If you notice two notes that should be linked but aren't, TELL the user rather than silently editing. Explicit links should be the user's choice.
`;

function recencyClass(updatedAt: string): string {
  const age = NOW - new Date(updatedAt).getTime();
  if (age < DAY_MS) return 'recent-24h';
  if (age < 7 * DAY_MS) return 'recent-7d';
  if (age > 90 * DAY_MS) return 'stale';
  return '';
}

async function loadGraph(): Promise<GraphJSON> {
  return fetch('/graph.json').then(r => r.json()) as Promise<GraphJSON>;
}

async function main() {
  let graph = await loadGraph();
  let saved = await loadSavedLayout();

  const svg = d3.select<SVGSVGElement, unknown>('#canvas');
  const wrap = document.getElementById('canvas-wrap')!;
  const canvasEl = document.getElementById('graph-canvas') as HTMLCanvasElement;
  const ctx = canvasEl.getContext('2d')!;
  const dpr = window.devicePixelRatio || 1;
  const width = () => wrap.clientWidth || window.innerWidth - 240;
  const height = () => wrap.clientHeight || window.innerHeight;

  function resizeCanvas() {
    const w = width(), h = height();
    canvasEl.width = w * dpr;
    canvasEl.height = h * dpr;
    canvasEl.style.width = w + 'px';
    canvasEl.style.height = h + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resizeCanvas();

  // SVG only used for section overlays now
  const zoomG = svg.append('g').attr('class', 'zoom');
  const sectionEdgeG = zoomG.append('g').attr('class', 'section-edges');
  const sectionNodeG = zoomG.append('g').attr('class', 'section-nodes');

  let currentZoom = 1;
  let zoomMode: 'note' | 'cluster' = 'note';
  let currentTransform = d3.zoomIdentity;
  let needsRedraw = true;

  const canvasSel = d3.select<HTMLCanvasElement, unknown>(canvasEl);
  const zoom = d3.zoom<HTMLCanvasElement, unknown>()
    .scaleExtent([0.1, 6])
    .filter((ev: any) => {
      if (ev.button) return false;
      if (ev.type === 'dblclick') return false;
      if (ev.type === 'mousedown' && nodeAtPoint(ev.clientX, ev.clientY)) return false;
      return true;
    })
    .on('zoom', (ev) => {
      currentTransform = ev.transform;
      zoomG.attr('transform', ev.transform.toString());
      currentZoom = ev.transform.k;
      needsRedraw = true;
      updateSemanticZoom();
    });
  canvasSel.call(zoom);

  // ---------- state ----------
  let nodes: SimNode[] = [];
  let edges: SimEdge[] = [];
  let nodeById = new Map<string, SimNode>();
  let orphanSet = new Set<string>();
  let clusters: string[] = [];
  let types: string[] = [];
  const clusterEnabled = new Map<string, boolean>();
  const typeEnabled = new Map<string, boolean>();
  let minWeight = 0.15;
  let orphansOnly = false;
  let backboneOnly = true;
  let forceLabels = false;
  let selectedId: string | null = null;
  let focusedId: string | null = null;
  let searchQuery = '';
  let hoverTimer: ReturnType<typeof setTimeout> | null = null;
  let sectionExpandedId: string | null = null;
  let sim: d3.Simulation<SimNode, SimEdge> = null!;
  let visibleNodeSet = new Set<string>();
  let visibleEdgeIndices: number[] = [];
  let selectionNW: Map<string, number> | null = null;
  let dragTarget: SimNode | null = null;

  // ---------- cluster centroids ----------
  const clusterCenter = new Map<string, { x: number; y: number }>();
  function setClusterCenters() {
    const w = width(), h = height();
    const n = clusters.length;
    const r = Math.min(w, h) * 0.42;
    clusters.forEach((c, i) => {
      const theta = (i / n) * Math.PI * 2 - Math.PI / 2;
      clusterCenter.set(c, { x: w / 2 + Math.cos(theta) * r, y: h / 2 + Math.sin(theta) * r });
    });
  }

  function clusterForce(alpha: number) {
    const strength = 0.12 * alpha;
    for (const n of nodes) {
      if (n.fx != null) continue;
      const c = clusterCenter.get(n.community);
      if (!c) continue;
      if (n.x === undefined) n.x = c.x + (Math.random() - 0.5) * 40;
      if (n.y === undefined) n.y = c.y + (Math.random() - 0.5) * 40;
      n.vx = (n.vx ?? 0) + (c.x - (n.x ?? 0)) * strength;
      n.vy = (n.vy ?? 0) + (c.y - (n.y ?? 0)) * strength;
    }
  }

  // ---------- build the graph ----------
  function buildGraph(animate: boolean) {
    nodes = graph.nodes.map(n => {
      const existing = nodeById.get(n.id);
      const s: SimNode = { ...n };
      if (existing && existing.x != null) { s.x = existing.x; s.y = existing.y; }
      else if (saved) { const p = saved[n.id]; if (p) { s.x = p.x; s.y = p.y; } }
      if (existing?.fx != null) { s.fx = existing.fx; s.fy = existing.fy; }
      return s;
    });
    nodeById = new Map(nodes.map(n => [n.id, n]));
    edges = graph.edges
      .filter(e => nodeById.has(e.source) && nodeById.has(e.target))
      .map(e => ({
        source: e.source, target: e.target, weight: e.weight,
        reasons: e.reasons, backbone: e.backbone !== false,
        pureSemantic: e.reasons.length === 1 && e.reasons[0].type === 'semantic',
        isHierarchy: e.reasons.some(r => r.type === 'parent_child'),
      }));

    orphanSet = new Set<string>(graph.stats.orphan_nodes);
    clusters = Array.from(new Set(nodes.map(n => n.community))).sort();
    PALETTE = generatePalette(clusters);
    types = Array.from(new Set(nodes.map(n => n.type))).sort();
    for (const c of clusters) if (!clusterEnabled.has(c)) clusterEnabled.set(c, true);
    for (const t of types) if (!typeEnabled.has(t)) typeEnabled.set(t, true);
    setClusterCenters();

    for (const n of nodes) {
      if (n.x != null && n.y != null) continue;
      const c = clusterCenter.get(n.community);
      const cx = c?.x ?? width() / 2;
      const cy = c?.y ?? height() / 2;
      n.x = cx + (Math.random() - 0.5) * 160;
      n.y = cy + (Math.random() - 0.5) * 160;
    }

    const bbCount = edges.filter(e => e.backbone).length;
    document.getElementById('stats')!.textContent =
      `${graph.stats.node_count} nodes · ${bbCount} backbone / ${graph.stats.edge_count} total · ${graph.stats.orphan_nodes.length} orphan${graph.stats.orphan_nodes.length === 1 ? '' : 's'}`;

    buildSidebar();
    renderGraph(animate);
  }

  function buildSidebar() {
    const clusterFilters = document.getElementById('cluster-filters')!;
    clusterFilters.innerHTML = '';
    const clusterCounts = new Map<string, number>();
    for (const n of nodes) clusterCounts.set(n.community, (clusterCounts.get(n.community) ?? 0) + 1);
    for (const c of clusters) {
      const row = document.createElement('div');
      row.className = 'filter-row' + (clusterEnabled.get(c) ? '' : ' off');
      row.innerHTML = `<span class="swatch" style="background:${PALETTE[c] ?? FALLBACK}"></span><span class="label">${c}</span><span class="count">${clusterCounts.get(c) ?? 0}</span>`;
      row.addEventListener('click', () => {
        clusterEnabled.set(c, !clusterEnabled.get(c));
        row.classList.toggle('off');
        applyFilters();
      });
      clusterFilters.appendChild(row);
    }
    const typeFilters = document.getElementById('type-filters')!;
    typeFilters.innerHTML = '';
    const typeCounts = new Map<string, number>();
    for (const n of nodes) typeCounts.set(n.type, (typeCounts.get(n.type) ?? 0) + 1);
    for (const t of types) {
      const row = document.createElement('div');
      row.className = 'filter-row' + (typeEnabled.get(t) ? '' : ' off');
      row.innerHTML = `<span class="swatch" style="background:${FALLBACK}"></span><span class="label">${t}</span><span class="count">${typeCounts.get(t) ?? 0}</span>`;
      row.addEventListener('click', () => {
        typeEnabled.set(t, !typeEnabled.get(t));
        row.classList.toggle('off');
        applyFilters();
      });
      typeFilters.appendChild(row);
    }
  }

  // ---------- canvas draw ----------
  function edgeColor(e: SimEdge): string {
    if (e.isHierarchy) return 'rgba(220, 175, 90, 0.9)';
    if (e.pureSemantic) return 'rgba(125, 165, 200, 0.8)';
    const s = e.source as SimNode, t = e.target as SimNode;
    if (s.community === t.community) return PALETTE[s.community] ?? FALLBACK;
    return 'rgba(200, 200, 200, 0.9)';
  }

  function drawGraph() {
    const w = width(), h = height();
    ctx.save();
    ctx.clearRect(0, 0, w, h);
    ctx.translate(currentTransform.x, currentTransform.y);
    ctx.scale(currentTransform.k, currentTransform.k);

    const noteOpacity = zoomMode === 'cluster'
      ? Math.min(1, Math.max(0, (currentZoom - CLUSTER_FADE_LO) / (CLUSTER_FADE_HI - CLUSTER_FADE_LO)))
      : 1;

    if (noteOpacity > 0.01) {
      // Draw edges
      for (const idx of visibleEdgeIndices) {
        const e = edges[idx];
        const s = e.source as SimNode, t = e.target as SimNode;
        const sx = s.x ?? 0, sy = s.y ?? 0, tx = t.x ?? 0, ty = t.y ?? 0;
        let alpha = e.isHierarchy ? 0.75 : 0.08 + e.weight * 0.45;
        let lw = e.isHierarchy ? 2 + e.weight * 0.8 : 0.5 + e.weight * 1.8;
        const color = edgeColor(e);

        if (selectionNW) {
          const sId = s.id, tId = t.id;
          if (sId === selectedId || tId === selectedId) {
            alpha = e.isHierarchy ? 0.95 : 0.2 + e.weight * 0.8;
            lw = e.isHierarchy ? lw * 1.4 : 1 + e.weight * 3.5;
          } else if (!selectionNW.has(sId) || !selectionNW.has(tId)) {
            alpha = e.isHierarchy ? 0.25 : 0.03;
          }
        }

        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(tx, ty);
        ctx.strokeStyle = color;
        ctx.globalAlpha = noteOpacity * alpha;
        ctx.lineWidth = lw;
        if (e.isHierarchy) { ctx.setLineDash([]); }
        else if (e.pureSemantic) { ctx.setLineDash([4, 3]); }
        else if (!e.backbone) { ctx.setLineDash([2, 3]); }
        else { ctx.setLineDash([]); }
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // Draw nodes
      const showLabels = forceLabels || currentZoom >= 1.4;
      for (const n of nodes) {
        if (!visibleNodeSet.has(n.id)) continue;
        const nx = n.x ?? 0, ny = n.y ?? 0;
        const r = nodeRadius(n);
        const fill = PALETTE[n.community] ?? FALLBACK;
        const isOrphan = orphanSet.has(n.id);
        const isStale = recencyClass(n.updatedAt) === 'stale';
        const isSelected = n.id === selectedId;

        let nodeAlpha = 1;
        if (selectionNW) {
          if (n.id === selectedId) nodeAlpha = 1;
          else {
            const wt = selectionNW.get(n.id);
            nodeAlpha = wt != null ? 0.4 + wt * 0.6 : 0.12;
          }
        }
        if (isOrphan) nodeAlpha *= 0.4;
        if (isStale) nodeAlpha *= 0.35;

        ctx.globalAlpha = noteOpacity * nodeAlpha;
        ctx.beginPath();
        ctx.arc(nx, ny, r, 0, Math.PI * 2);
        ctx.fillStyle = fill;
        ctx.fill();

        // Ring around parent nodes (those with children)
        if ((n.childIds?.length ?? 0) > 0) {
          ctx.globalAlpha = noteOpacity * nodeAlpha * 0.45;
          ctx.beginPath();
          ctx.arc(nx, ny, r + 5, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(220, 175, 90, 0.8)';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([]);
          ctx.stroke();
        }

        if (isSelected) {
          ctx.strokeStyle = '#d4a574';
          ctx.lineWidth = 2;
          ctx.stroke();
        } else if (isOrphan) {
          ctx.strokeStyle = 'rgba(255,255,255,0.2)';
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 2]);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        if (showLabels || isSelected) {
          ctx.globalAlpha = noteOpacity * nodeAlpha * 0.9;
          ctx.fillStyle = '#dadada';
          ctx.font = '9px -apple-system, BlinkMacSystemFont, sans-serif';
          ctx.textAlign = 'center';
          const label = n.title.length > 26 ? n.title.slice(0, 24) + '…' : n.title;
          ctx.fillText(label, nx, ny + r + 11);
        }
      }
    }

    // Draw clusters when zoomed out
    if (zoomMode === 'cluster') {
      const clusterAlpha = 1 - noteOpacity;
      if (clusterAlpha > 0.01) {
        const cNodes = computeClusterPositions();
        const cEdges = computeClusterEdgePositions(cNodes);

        for (const ce of cEdges) {
          ctx.beginPath();
          ctx.moveTo(ce.sx, ce.sy);
          ctx.lineTo(ce.tx, ce.ty);
          ctx.strokeStyle = 'rgba(200,200,200,0.4)';
          ctx.globalAlpha = clusterAlpha;
          ctx.lineWidth = 1.5 + ce.edgeCount * 0.5;
          ctx.stroke();
        }

        for (const cn of cNodes) {
          ctx.globalAlpha = clusterAlpha * 0.35;
          ctx.beginPath();
          ctx.arc(cn.x, cn.y, cn.radius, 0, Math.PI * 2);
          ctx.fillStyle = cn.color;
          ctx.fill();
          ctx.globalAlpha = clusterAlpha * 0.6;
          ctx.strokeStyle = cn.color;
          ctx.lineWidth = 1.5;
          ctx.stroke();

          ctx.globalAlpha = clusterAlpha;
          ctx.fillStyle = '#dadada';
          ctx.font = '600 16px -apple-system, BlinkMacSystemFont, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(cn.label, cn.x, cn.y - 6);

          ctx.fillStyle = '#aaa';
          ctx.font = '13px -apple-system, BlinkMacSystemFont, sans-serif';
          ctx.fillText(`${cn.noteCount} notes`, cn.x, cn.y + 14);

          if (cn.topTags.length > 0) {
            ctx.font = '11px -apple-system, BlinkMacSystemFont, sans-serif';
            ctx.globalAlpha = clusterAlpha * 0.7;
            ctx.fillText(cn.topTags.slice(0, 3).join(', '), cn.x, cn.y + 30);
          }
        }
      }
    }

    ctx.restore();
    needsRedraw = false;
  }

  function startDrawLoop() {
    function frame() {
      if (needsRedraw) drawGraph();
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  // ---------- hit testing (Canvas needs manual hit detection) ----------
  function screenToGraph(clientX: number, clientY: number): { x: number; y: number } {
    const rect = canvasEl.getBoundingClientRect();
    return {
      x: (clientX - rect.left - currentTransform.x) / currentTransform.k,
      y: (clientY - rect.top - currentTransform.y) / currentTransform.k,
    };
  }

  function nodeAtPoint(clientX: number, clientY: number): SimNode | null {
    const { x: mx, y: my } = screenToGraph(clientX, clientY);
    let closest: SimNode | null = null;
    let closestDist = Infinity;
    for (const n of nodes) {
      if (!visibleNodeSet.has(n.id)) continue;
      const dx = (n.x ?? 0) - mx, dy = (n.y ?? 0) - my;
      const dist = dx * dx + dy * dy;
      const r = nodeRadius(n) + 4;
      if (dist < r * r && dist < closestDist) { closestDist = dist; closest = n; }
    }
    return closest;
  }

  function clusterAtPoint(clientX: number, clientY: number): SimClusterNode | null {
    if (zoomMode !== 'cluster') return null;
    const { x: mx, y: my } = screenToGraph(clientX, clientY);
    const cNodes = computeClusterPositions();
    for (const cn of cNodes) {
      const dx = cn.x - mx, dy = cn.y - my;
      if (dx * dx + dy * dy < cn.radius * cn.radius) return cn;
    }
    return null;
  }

  function edgeAtPoint(clientX: number, clientY: number): SimEdge | null {
    const { x: mx, y: my } = screenToGraph(clientX, clientY);
    const threshold = 5 / currentTransform.k;
    for (const idx of visibleEdgeIndices) {
      const e = edges[idx];
      const s = e.source as SimNode, t = e.target as SimNode;
      const sx = s.x ?? 0, sy = s.y ?? 0, tx = t.x ?? 0, ty = t.y ?? 0;
      const dx = tx - sx, dy = ty - sy;
      const len2 = dx * dx + dy * dy;
      if (len2 === 0) continue;
      const proj = Math.max(0, Math.min(1, ((mx - sx) * dx + (my - sy) * dy) / len2));
      const px = sx + proj * dx, py = sy + proj * dy;
      const d2 = (mx - px) * (mx - px) + (my - py) * (my - py);
      if (d2 < threshold * threshold) return e;
    }
    return null;
  }

  // ---------- canvas mouse events ----------
  let lastClickTime = 0;
  svg.on('click', null); // clear old handler
  canvasEl.addEventListener('click', (ev) => {
    const now = Date.now();
    const isDblClick = now - lastClickTime < 350;
    lastClickTime = now;

    if (isDblClick) {
      const n = nodeAtPoint(ev.clientX, ev.clientY);
      if (n) {
        if (focusedId === n.id && !sectionExpandedId && n.sections.length >= 2) {
          expandSections(n.id);
        } else if (sectionExpandedId) {
          collapseSections();
          enterFocusMode(n.id);
        } else {
          enterFocusMode(n.id);
        }
        return;
      }
    }

    const n = nodeAtPoint(ev.clientX, ev.clientY);
    if (n) { selectNode(n.id); return; }

    const cn = clusterAtPoint(ev.clientX, ev.clientY);
    if (cn) {
      canvasSel.transition().duration(600)
        .call(zoom.transform as any, d3.zoomIdentity
          .translate(width() / 2, height() / 2)
          .scale(0.8)
          .translate(-cn.x, -cn.y));
      return;
    }

    // Click on empty space
    if (sectionExpandedId) { collapseSections(); }
    else if (focusedId) { exitFocusMode(); }
    else if (selectedId) { selectedId = null; selectionNW = null; closePanel(); needsRedraw = true; }
  });

  canvasEl.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    const n = nodeAtPoint(ev.clientX, ev.clientY);
    if (n) unpinNode(n);
  });

  canvasEl.addEventListener('mousemove', (ev) => {
    if (dragTarget) return;
    const n = nodeAtPoint(ev.clientX, ev.clientY);
    canvasEl.style.cursor = n ? 'pointer' : (zoomMode === 'cluster' && clusterAtPoint(ev.clientX, ev.clientY) ? 'pointer' : 'grab');

    if (n) {
      if (hoverTimer) clearTimeout(hoverTimer);
      hoverTimer = setTimeout(() => showNodePreview(ev, n), 200);
    } else {
      if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; }
      hideNodePreview();

      hideEdgeTooltip();
    }
  });

  canvasEl.addEventListener('mouseleave', () => {
    if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; }
    hideNodePreview();
    hideEdgeTooltip();
  });

  // Drag handling on canvas
  canvasEl.addEventListener('mousedown', (ev) => {
    if (ev.button !== 0) return;
    const n = nodeAtPoint(ev.clientX, ev.clientY);
    if (!n) return;
    ev.stopPropagation();
    ev.preventDefault();
    dragTarget = n;
    sim.alphaTarget(0.3).restart();
    n.fx = n.x;
    n.fy = n.y;

    const onMove = (me: MouseEvent) => {
      if (!dragTarget) return;
      const { x, y } = screenToGraph(me.clientX, me.clientY);
      dragTarget.fx = x;
      dragTarget.fy = y;
    };
    const onUp = () => {
      if (dragTarget) {
        sim.alphaTarget(0);
        // keep pinned
      }
      dragTarget = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  });

  // ---------- render ----------
  function renderGraph(animate: boolean) {
    if (sim) sim.stop();
    sim = d3.forceSimulation<SimNode>(nodes)
      .force('link', d3.forceLink<SimNode, SimEdge>(edges)
        .id(d => d.id)
        .distance(e => {
          if (e.isHierarchy) return 55;
          const s = nodeById.get((e.source as any).id ?? (e.source as any));
          const t = nodeById.get((e.target as any).id ?? (e.target as any));
          const same = s && t && s.community === t.community;
          return same ? 45 + (1 - e.weight) * 55 : 140 + (1 - e.weight) * 90;
        })
        .strength(e => {
          if (e.isHierarchy) return 0.9;
          const s = nodeById.get((e.source as any).id ?? (e.source as any));
          const t = nodeById.get((e.target as any).id ?? (e.target as any));
          const same = s && t && s.community === t.community;
          const base = e.backbone ? 0.7 : 0.05;
          return same ? base * (0.5 + e.weight * 0.5) : base * 0.15;
        }))
      .force('charge', d3.forceManyBody<SimNode>().strength(d => -200 - (d.centrality ?? 0) * 300).distanceMax(500))
      .force('center', d3.forceCenter(width() / 2, height() / 2).strength(0.03))
      .force('collide', d3.forceCollide<SimNode>().radius(d => nodeRadius(d) + 8).strength(0.7))
      .force('cluster', clusterForce)
      .alphaDecay(0.02)
      .alpha(animate ? 1 : 0.1);

    sim.on('tick', () => { needsRedraw = true; });
    sim.on('end', () => {
      const snap = snapshotLayout(nodes);
      try { localStorage.setItem('livegraph:layout', JSON.stringify(snap)); } catch {}
    });

    applyFilters();
  }

  function unpinNode(d: SimNode) {
    d.fx = null;
    d.fy = null;
    sim.alpha(0.3).restart();
  }

  // ---------- toolbar controls ----------
  (document.getElementById('toggle-backbone') as HTMLButtonElement).addEventListener('click', () => {
    backboneOnly = !backboneOnly;
    (document.getElementById('toggle-backbone') as HTMLButtonElement).classList.toggle('active', backboneOnly);
    applyFilters();
  });
  (document.getElementById('toggle-labels') as HTMLButtonElement).addEventListener('click', () => {
    forceLabels = !forceLabels;
    (document.getElementById('toggle-labels') as HTMLButtonElement).classList.toggle('active', forceLabels);
    needsRedraw = true;
  });
  (document.getElementById('help-btn') as HTMLButtonElement).addEventListener('click', () => {
    document.getElementById('shortcut-overlay')?.classList.toggle('hidden');
  });
  (document.getElementById('reshuffle') as HTMLButtonElement).addEventListener('click', () => {
    setClusterCenters();
    for (const n of nodes) {
      n.fx = null; n.fy = null;
      const c = clusterCenter.get(n.community);
      const cx = c?.x ?? width() / 2;
      const cy = c?.y ?? height() / 2;
      n.x = cx + (Math.random() - 0.5) * 160;
      n.y = cy + (Math.random() - 0.5) * 160;
    }
    sim.alpha(1).restart();
  });

  (document.getElementById('copy-llm-guide') as HTMLButtonElement).addEventListener('click', async () => {
    const btn = document.getElementById('copy-llm-guide')!;
    try {
      await navigator.clipboard.writeText(LLM_GUIDE);
      btn.textContent = 'Copied!';
      setTimeout(() => { btn.textContent = 'Copy LLM instructions'; }, 2000);
    } catch { btn.textContent = 'Failed — check permissions'; }
  });

  const searchBox = document.getElementById('search') as HTMLInputElement;
  searchBox.addEventListener('input', () => {
    searchQuery = searchBox.value.trim().toLowerCase();
    applyFilters();
  });

  // ---------- keyboard shortcuts ----------
  const shortcutOverlay = document.getElementById('shortcut-overlay')!;
  document.addEventListener('keydown', (ev) => {
    if (document.activeElement === searchBox) {
      if (ev.key === 'Escape') { searchBox.blur(); searchQuery = ''; searchBox.value = ''; applyFilters(); }
      return;
    }
    switch (ev.key) {
      case '/': ev.preventDefault(); searchBox.focus(); break;
      case 'Escape':
        if (shortcutOverlay && !shortcutOverlay.classList.contains('hidden')) {
          shortcutOverlay.classList.add('hidden');
        } else if (sectionExpandedId) {
          collapseSections();
        } else if (focusedId) {
          exitFocusMode();
        } else {
          selectedId = null; selectionNW = null; closePanel(); applyFilters();
        }
        break;
      case 'b': case 'B': {
        backboneOnly = !backboneOnly;
        (document.getElementById('toggle-backbone') as HTMLButtonElement).classList.toggle('active', backboneOnly);
        applyFilters();
        break;
      }
      case 'l': case 'L': {
        forceLabels = !forceLabels;
        (document.getElementById('toggle-labels') as HTMLButtonElement).classList.toggle('active', forceLabels);
        needsRedraw = true;
        break;
      }
      case '?':
        shortcutOverlay?.classList.toggle('hidden');
        break;
    }
  });

  // ---------- helpers ----------
  function nodeRadius(d: Node): number {
    return 3.5 + Math.sqrt(d.centrality ?? 0) * 14;
  }

  function passesFilters(n: SimNode): boolean {
    if (!clusterEnabled.get(n.community)) return false;
    if (!typeEnabled.get(n.type)) return false;
    if (orphansOnly && !orphanSet.has(n.id)) return false;
    if (searchQuery) {
      const hay = (n.title + ' ' + n.tags.join(' ') + ' ' + n.content).toLowerCase();
      if (hay.includes(searchQuery)) return true;
      // Searching a parent title also reveals its children
      if (n.parentId) {
        const parent = nodeById.get(n.parentId);
        if (parent) {
          const parentHay = (parent.title + ' ' + parent.tags.join(' ')).toLowerCase();
          if (parentHay.includes(searchQuery)) return true;
        }
      }
      return false;
    }
    return true;
  }

  function applyFilters() {
    visibleNodeSet = new Set<string>();
    for (const n of nodes) {
      if (passesFilters(n)) visibleNodeSet.add(n.id);
    }
    visibleEdgeIndices = [];
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      const s = ((e.source as SimNode).id ?? e.source) as string;
      const t = ((e.target as SimNode).id ?? e.target) as string;
      if (!visibleNodeSet.has(s) || !visibleNodeSet.has(t)) continue;
      if (e.weight < minWeight) continue;
      if (backboneOnly && !e.backbone && !e.pureSemantic && !e.isHierarchy) continue;
      visibleEdgeIndices.push(i);
    }
    highlightSelection();
    needsRedraw = true;
  }

  function neighbourWeights(id: string): Map<string, number> {
    const out = new Map<string, number>();
    out.set(id, 1);
    for (const e of edges) {
      if (backboneOnly && !e.backbone && !e.pureSemantic) continue;
      const s = ((e.source as SimNode).id ?? e.source) as string;
      const t = ((e.target as SimNode).id ?? e.target) as string;
      if (s === id) out.set(t, Math.max(out.get(t) ?? 0, e.weight));
      else if (t === id) out.set(s, Math.max(out.get(s) ?? 0, e.weight));
    }
    return out;
  }

  function highlightSelection() {
    if (!selectedId) { selectionNW = null; }
    else { selectionNW = neighbourWeights(selectedId); }
    needsRedraw = true;
  }

  function selectNode(id: string) {
    selectedId = id;
    highlightSelection();
    openPanel(id);
  }

  // ---------- content panel ----------
  const panel = document.getElementById('content-panel')!;
  const body = document.getElementById('content-body')!;
  document.getElementById('close-panel')!.addEventListener('click', closePanel);

  function closePanel() { panel.classList.add('hidden'); }

  function openPanel(id: string) {
    const n = nodeById.get(id);
    if (!n) return;
    const relatedEdges = graph.edges
      .filter(e => e.source === id || e.target === id)
      .sort((a, b) => b.weight - a.weight);

    const rows = relatedEdges.map(e => {
      const otherId = e.source === id ? e.target : e.source;
      const other = nodeById.get(otherId);
      const reasons = e.reasons.map(r => r.type.replace('_', ' ')).join(', ');
      const cls = e.backbone === false ? 'muted' : '';
      return `<tr class="${cls}"><td>${esc(other?.title ?? otherId)}</td><td>${e.weight.toFixed(2)}</td><td class="muted">${reasons}</td></tr>`;
    }).join('');

    const tagsHtml = n.tags.length
      ? `<div class="panel-tags">${n.tags.map(t => `<span>#${esc(t)}</span>`).join('')}</div>`
      : '';

    const parentNode = n.parentId ? nodeById.get(n.parentId) : null;
    const childNodes = (n.childIds ?? []).map(id => nodeById.get(id)).filter(Boolean) as SimNode[];
    const hierarchyHtml = (parentNode || childNodes.length > 0) ? `
      <div class="hierarchy-section">
        ${parentNode ? `<div class="hierarchy-row"><span class="hierarchy-label">Parent</span><button class="hierarchy-node-btn" data-id="${esc(parentNode.id)}">${esc(parentNode.title)}</button></div>` : ''}
        ${childNodes.length > 0 ? `<div class="hierarchy-row"><span class="hierarchy-label">Children (${childNodes.length})</span><div class="hierarchy-child-list">${childNodes.map(c => `<button class="hierarchy-node-btn" data-id="${esc(c.id)}">${esc(c.title)}</button>`).join('')}</div></div>` : ''}
      </div>` : '';

    const suggested = graph.edges
      .filter(e => (e.source === id || e.target === id) && e.reasons.length === 1 && e.reasons[0].type === 'semantic')
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 5);
    const suggestedHtml = suggested.length
      ? `<div class="suggested"><h4>Suggested links</h4>${suggested.map(e => {
          const otherId = e.source === id ? e.target : e.source;
          const other = nodeById.get(otherId);
          return `<div class="suggested-row"><span>${esc(other?.title ?? otherId)}</span><span class="muted">${e.reasons[0].detail}</span></div>`;
        }).join('')}</div>`
      : '';

    body.innerHTML = `
      <div class="panel-header">
        <div class="panel-title">${esc(n.title)}</div>
        <div class="panel-meta">
          ${esc(n.folder)} · ${esc(n.type)} · cluster ${esc(n.community)} · depth ${n.depth ?? 0} · ${n.wordCount} words · updated ${new Date(n.updatedAt).toLocaleDateString()}
        </div>
        ${tagsHtml}
        ${hierarchyHtml}
        <a class="obsidian-btn" href="${obsidianUrl(id)}" title="Open in Obsidian">Open in Obsidian</a>
        ${n.sections.length >= 2 ? `<button class="obsidian-btn" id="expand-sections-btn">Expand ${n.sections.length} sections</button>` : ''}
      </div>
      <div class="note-content">${esc(n.content)}</div>
      ${suggestedHtml}
      <div class="details-toggle" id="details-toggle">
        <span class="arrow" id="details-arrow">▶</span>
        <span>Edge details (${relatedEdges.length})</span>
      </div>
      <div class="details-section" id="details-section">
        <table class="edges-table">
          <thead><tr><th>Node</th><th>Weight</th><th>Reasons</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="3" class="muted">No connections</td></tr>'}</tbody>
        </table>
      </div>
    `;

    document.getElementById('details-toggle')!.addEventListener('click', () => {
      document.getElementById('details-section')!.classList.toggle('open');
      document.getElementById('details-arrow')!.classList.toggle('open');
    });

    body.querySelectorAll<HTMLButtonElement>('.hierarchy-node-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const targetId = btn.dataset.id;
        if (targetId) selectNode(targetId);
      });
    });

    const expandBtn = document.getElementById('expand-sections-btn');
    if (expandBtn) {
      expandBtn.addEventListener('click', () => {
        if (!focusedId) enterFocusMode(id);
        setTimeout(() => expandSections(id), focusedId ? 0 : 600);
      });
    }

    panel.classList.remove('hidden');
  }

  function esc(s: string): string {
    return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
  }

  // ---------- focus mode (double-click) ----------
  function hopsFrom(id: string, depth: number): Set<string> {
    const visited = new Set<string>([id]);
    let frontier = [id];
    for (let d = 0; d < depth; d++) {
      const next: string[] = [];
      for (const nid of frontier) {
        for (const e of edges) {
          if (backboneOnly && !e.backbone && !e.pureSemantic) continue;
          const s = ((e.source as SimNode).id ?? e.source) as string;
          const t = ((e.target as SimNode).id ?? e.target) as string;
          if (s === nid && !visited.has(t)) { visited.add(t); next.push(t); }
          else if (t === nid && !visited.has(s)) { visited.add(s); next.push(s); }
        }
      }
      frontier = next;
    }
    return visited;
  }

  function enterFocusMode(id: string) {
    focusedId = id;
    const visible = hopsFrom(id, 2);
    visibleNodeSet = visible;
    visibleEdgeIndices = [];
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      const s = ((e.source as SimNode).id ?? e.source) as string;
      const t = ((e.target as SimNode).id ?? e.target) as string;
      if (visible.has(s) && visible.has(t)) visibleEdgeIndices.push(i);
    }
    selectedId = id;
    highlightSelection();
    openPanel(id);

    const visNodes = nodes.filter(n => visible.has(n.id));
    if (visNodes.length > 0) {
      const xs = visNodes.map(n => n.x ?? 0);
      const ys = visNodes.map(n => n.y ?? 0);
      const x0 = Math.min(...xs) - 60, x1 = Math.max(...xs) + 60;
      const y0 = Math.min(...ys) - 60, y1 = Math.max(...ys) + 60;
      const w = width(), h = height();
      const scale = Math.min(2, 0.9 * Math.min(w / (x1 - x0), h / (y1 - y0)));
      const tx = w / 2 - scale * (x0 + x1) / 2;
      const ty = h / 2 - scale * (y0 + y1) / 2;
      canvasSel.transition().duration(500)
        .call(zoom.transform as any, d3.zoomIdentity.translate(tx, ty).scale(scale));
    }
  }

  function exitFocusMode() {
    focusedId = null;
    selectedId = null;
    selectionNW = null;
    closePanel();
    applyFilters();
    canvasSel.transition().duration(400)
      .call(zoom.transform as any, d3.zoomIdentity);
  }

  // ---------- hover node preview ----------
  const nodePreview = document.getElementById('node-preview')!;

  function showNodePreview(ev: MouseEvent, d: SimNode) {
    const nodeEdges = graph.edges
      .filter(e => (e.source === d.id || e.target === d.id) && e.backbone !== false)
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 3);
    const connections = nodeEdges.map(e => {
      const otherId = e.source === d.id ? e.target : e.source;
      return nodeById.get(otherId)?.title ?? otherId;
    });
    const snippet = d.content.replace(/^#.*\n?/, '').replace(/>\s*\[!.*\n?/g, '').trim().slice(0, 120);
    const connHtml = connections.length
      ? `<div class="preview-connections">${connections.map(c => `<span>${esc(c)}</span>`).join(' · ')}</div>`
      : '';
    nodePreview.innerHTML = `
      <div class="preview-title">${esc(d.title)}</div>
      <div class="preview-meta">${esc(d.folder)} · ${esc(d.type)}</div>
      <div class="preview-snippet">${esc(snippet)}${snippet.length >= 120 ? '…' : ''}</div>
      ${connHtml}
    `;
    nodePreview.classList.remove('hidden');
    const x = Math.min(ev.clientX + 14, window.innerWidth - 260);
    const y = Math.min(ev.clientY + 14, window.innerHeight - 120);
    nodePreview.style.left = x + 'px';
    nodePreview.style.top = y + 'px';
  }

  function hideNodePreview() {
    nodePreview.classList.add('hidden');
  }

  // ---------- Open in Obsidian ----------
  function obsidianUrl(nodeId: string): string {
    const file = nodeId.replace(/\.md$/, '');
    return `obsidian://open?vault=${encodeURIComponent(VAULT_NAME)}&file=${encodeURIComponent(file)}`;
  }

  // ---------- edge tooltip ----------
  const tooltip = document.getElementById('edge-tooltip')!;
  function showEdgeTooltip(ev: MouseEvent, d: SimEdge) {
    const s = d.source as SimNode, t = d.target as SimNode;
    const reasons = d.reasons.map(r => `<div class="reason">${r.type.replace('_', ' ')} (+${r.contribution.toFixed(2)})${r.detail ? ' — ' + esc(r.detail) : ''}</div>`).join('');
    const tag = d.backbone ? '' : d.pureSemantic ? ' <span class="reason">(implicit)</span>' : ' <span class="reason">(raw)</span>';
    tooltip.innerHTML = `<strong>${esc(s.title)} ↔ ${esc(t.title)}</strong>${tag}<br>weight ${d.weight.toFixed(2)}${reasons}`;
    tooltip.classList.remove('hidden');
    moveEdgeTooltip(ev);
  }
  function moveEdgeTooltip(ev: MouseEvent) {
    tooltip.style.left = (ev.clientX + 12) + 'px';
    tooltip.style.top = (ev.clientY + 12) + 'px';
  }
  function hideEdgeTooltip() { tooltip.classList.add('hidden'); }

  // ---------- semantic zoom: cluster view ----------
  function computeClusterPositions(): SimClusterNode[] {
    const clusterData = graph.clusters ?? [];
    return clusterData.map(c => {
      const memberNodes = c.noteIds.map(id => nodeById.get(id)).filter(Boolean) as SimNode[];
      let cx = 0, cy = 0, count = 0;
      for (const n of memberNodes) {
        if (n.x != null && n.y != null) { cx += n.x; cy += n.y; count++; }
      }
      if (count > 0) { cx /= count; cy /= count; }
      else { const cc = clusterCenter.get(c.id); cx = cc?.x ?? width() / 2; cy = cc?.y ?? height() / 2; }
      return {
        ...c,
        x: cx, y: cy,
        radius: 30 + Math.sqrt(c.noteCount) * 16,
        color: PALETTE[c.id] ?? FALLBACK,
      };
    });
  }

  function computeClusterEdgePositions(clusterNodes: SimClusterNode[]): SimClusterEdge[] {
    const posMap = new Map(clusterNodes.map(c => [c.id, c]));
    return (graph.clusterEdges ?? []).map(e => {
      const s = posMap.get(e.source);
      const t = posMap.get(e.target);
      return {
        ...e,
        sx: s?.x ?? 0, sy: s?.y ?? 0,
        tx: t?.x ?? 0, ty: t?.y ?? 0,
      };
    });
  }

  function updateSemanticZoom() {
    if (focusedId || sectionExpandedId) return;
    const noteOpacity = Math.min(1, Math.max(0, (currentZoom - CLUSTER_FADE_LO) / (CLUSTER_FADE_HI - CLUSTER_FADE_LO)));
    const clusterOpacity = 1 - noteOpacity;
    if (clusterOpacity > 0.01) { zoomMode = 'cluster'; }
    else { zoomMode = 'note'; }
    needsRedraw = true;
  }

  // ---------- semantic zoom: section expansion ----------
  const wikilinkRe = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g;

  function expandSections(nodeId: string) {
    const n = nodeById.get(nodeId);
    if (!n || n.sections.length < 2) return;
    sectionExpandedId = nodeId;

    const parentX = n.x ?? 0;
    const parentY = n.y ?? 0;
    const sectionCount = n.sections.length;
    const ringRadius = 60 + sectionCount * 8;

    const sectionNodes: SimSection[] = n.sections.map((s, i) => {
      const angle = (i / sectionCount) * Math.PI * 2 - Math.PI / 2;
      return {
        ...s,
        x: parentX + Math.cos(angle) * ringRadius,
        y: parentY + Math.sin(angle) * ringRadius,
        parentX, parentY,
      };
    });

    const parentColor = PALETTE[n.community] ?? FALLBACK;

    sectionEdgeG.selectAll('line').remove();
    sectionEdgeG.selectAll<SVGLineElement, SimSection>('line.section-spoke')
      .data(sectionNodes)
      .join('line')
      .attr('class', 'section-spoke')
      .attr('x1', parentX).attr('y1', parentY)
      .attr('x2', d => d.x).attr('y2', d => d.y)
      .attr('stroke', parentColor)
      .attr('stroke-opacity', 0.2)
      .attr('stroke-width', 1)
      .attr('stroke-dasharray', '3 3');

    const sectionLinks: { sx: number; sy: number; tx: number; ty: number }[] = [];
    for (const sec of sectionNodes) {
      let m: RegExpExecArray | null;
      wikilinkRe.lastIndex = 0;
      while ((m = wikilinkRe.exec(sec.content))) {
        const linkTitle = m[1].trim().toLowerCase();
        for (const [, other] of nodeById) {
          if (other.id === nodeId) continue;
          if (other.title.toLowerCase() === linkTitle && other.x != null && other.y != null) {
            sectionLinks.push({ sx: sec.x, sy: sec.y, tx: other.x, ty: other.y });
            break;
          }
        }
      }
    }

    sectionEdgeG.selectAll<SVGLineElement, typeof sectionLinks[0]>('line.section-link')
      .data(sectionLinks)
      .join('line')
      .attr('class', 'section-link')
      .attr('x1', d => d.sx).attr('y1', d => d.sy)
      .attr('x2', d => d.tx).attr('y2', d => d.ty)
      .attr('stroke', 'rgba(125, 165, 200, 0.5)')
      .attr('stroke-width', 1)
      .attr('stroke-dasharray', '4 3');

    sectionNodeG.selectAll('g').remove();
    const secSel = sectionNodeG.selectAll<SVGGElement, SimSection>('g')
      .data(sectionNodes)
      .join('g')
      .attr('class', 'section-node')
      .attr('transform', d => `translate(${d.x},${d.y})`)
      .style('cursor', 'pointer')
      .on('click', (_, d) => openSectionPanel(d));

    secSel.each(function(d) {
      const g = d3.select(this);
      const r = 4 + Math.sqrt(d.wordCount) * 0.4;
      g.append('circle')
        .attr('r', r)
        .attr('fill', parentColor)
        .attr('opacity', 0.7)
        .attr('stroke', parentColor)
        .attr('stroke-width', 1)
        .attr('stroke-opacity', 0.9);
      g.append('text')
        .attr('dy', r + 10)
        .attr('text-anchor', 'middle')
        .attr('class', 'section-label')
        .text(d.heading.length > 30 ? d.heading.slice(0, 28) + '…' : d.heading);
    });

    const allX = sectionNodes.map(s => s.x).concat([parentX]);
    const allY = sectionNodes.map(s => s.y).concat([parentY]);
    const x0 = Math.min(...allX) - 80, x1 = Math.max(...allX) + 80;
    const y0 = Math.min(...allY) - 80, y1 = Math.max(...allY) + 80;
    const w = width(), h = height();
    const scale = Math.min(3, 0.85 * Math.min(w / (x1 - x0), h / (y1 - y0)));
    const tx = w / 2 - scale * (x0 + x1) / 2;
    const ty = h / 2 - scale * (y0 + y1) / 2;
    svg.transition().duration(500)
      .call(zoom.transform as any, d3.zoomIdentity.translate(tx, ty).scale(scale));
  }

  function collapseSections() {
    if (!sectionExpandedId) return;
    sectionExpandedId = null;
    sectionNodeG.selectAll('*').remove();
    sectionEdgeG.selectAll('*').remove();
    needsRedraw = true;
  }

  function openSectionPanel(sec: SimSection) {
    const n = nodeById.get(sec.noteId);
    if (!n) return;

    const tagsHtml = n.tags.length
      ? `<div class="panel-tags">${n.tags.map(t => `<span>#${esc(t)}</span>`).join('')}</div>`
      : '';

    body.innerHTML = `
      <div class="panel-header">
        <div class="panel-title">${esc(sec.heading)}</div>
        <div class="panel-meta">
          Section of ${esc(n.title)} · ${sec.wordCount} words
        </div>
        ${tagsHtml}
        <a class="obsidian-btn" href="${obsidianUrl(sec.noteId)}" title="Open in Obsidian">Open in Obsidian</a>
      </div>
      <div class="note-content">${esc(sec.content)}</div>
    `;
    panel.classList.remove('hidden');
  }

  // ---------- live reload ----------
  function connectWS() {
    try {
      const ws = new WebSocket(`ws://localhost:${WS_PORT}`);
      ws.onmessage = async (ev) => {
        if (ev.data === 'reload') {
          console.log('[livegraph] Graph updated — reloading');
          graph = await loadGraph();
          saved = null;
          buildGraph(false);
          if (selectedId) openPanel(selectedId);
        }
      };
      ws.onclose = () => setTimeout(connectWS, 3000);
      ws.onerror = () => ws.close();
    } catch { setTimeout(connectWS, 3000); }
  }
  connectWS();

  // ---------- init ----------
  if (!saved) {
    try {
      const raw = localStorage.getItem('livegraph:layout');
      if (raw) saved = JSON.parse(raw) as Record<string, { x: number; y: number }>;
    } catch {}
  }
  buildGraph(true);
  startDrawLoop();

  window.addEventListener('resize', () => {
    resizeCanvas();
    setClusterCenters();
    (sim.force('center') as d3.ForceCenter<SimNode>).x(width() / 2).y(height() / 2);
    sim.alpha(0.3).restart();
  });
}

main().catch(err => {
  console.error(err);
  document.body.innerHTML = `<pre style="color:#dadada;padding:20px">Failed to load: ${err.message}\n\nDid you run \`npm run build-graph\` first?</pre>`;
});
