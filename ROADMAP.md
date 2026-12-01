# livegraph — Roadmap

Phase 1 (MVP) and Phase 3 (embeddings) are shipped. The graph is weighted, clustered, and semantically aware. What follows are focused sprints to deepen the product.

---

## Sprint A — "Alive" (Phase 2 of original spec)

Make the graph respond to how you actually use the vault.

- **File watcher** — `src/watch.ts` using `chokidar`. On `.md` save/rename/delete, re-run the parser on only the affected files and stream the new `graph.json` to the browser via a small websocket (or SSE). Target: edit a note, see the graph update within 2 seconds.
- **Activity pulsing** — nodes edited in the last 24h pulse outward every 3s (CSS keyframes on a ghost circle behind the node). 7d → steady bright outline. 90+ days untouched → desaturated fill.
- **Pin on drag** — dragging a node keeps it pinned (`d.fx`, `d.fy` persist). Right-click → "Unpin" to release. Save pins to `layout.json` alongside positions.
- **Keyboard shortcuts** — `/` focus search, `Esc` clear selection, `F` toggle filters, `B` toggle backbone, `1–9` jump to cluster by index, `?` shortcut overlay.
- **Orphan highlight toggle** — dedicated button, pulses orphans + ghost links to their nearest semantic neighbour as a hint.

**Ship criterion:** feels alive without a manual rebuild. Adding a note shows up in the graph while you're still in Obsidian.

---

## Sprint B — "Discovery"

Turn the semantic layer into actionable suggestions.

- **Suggested links panel** — when a node is selected, show the top 5 pure-semantic neighbours that *aren't* wikilinked yet, with the cosine score and a "preview" of both notes. A "Copy wikilink" button generates `[[target]]` to paste into Obsidian.
- **Implicit-edges-only mode** — new sidebar toggle: hide all explicit edges, show only the semantic/implicit layer. Useful for finding notes you forgot to link.
- **Missing-from-cluster detector** — for each cluster, list nodes whose semantic centroid is actually closer to a different cluster. E.g. a note in `03 - Work & Career` whose embedding lives in `05 - Interests & Hobbies` — a tag/folder mis-placement worth reviewing.
- **Neighbourhood summary** — select a node, show a 2-sentence summary of its neighbourhood ("This node sits between {cluster A} and {cluster B}, most strongly tied to {X, Y, Z}"). Generated once per node per rebuild, cached alongside embeddings.

**Ship criterion:** you discover at least one meaningful connection per week that you hadn't linked.

---

## Sprint C — "Focus & Flow"

Make day-to-day navigation faster than Obsidian's graph.

- **Double-click to focus** — hide everything except the 2-hop neighbourhood of the clicked node, refit the viewport. `Esc` exits.
- **Breadcrumb history** — `Cmd+[` / `Cmd+]` walks backwards/forwards through selected nodes. Small breadcrumb trail shows the last 5.
- **Hover preview** — mousing over a node shows a 200ms-delayed tooltip card with title, folder, first 120 chars, and top 3 connected nodes. No click required.
- **Saveable views** — a dropdown in the sidebar: "Family", "Career", "Health" — each stores the filter state (clusters on/off, types, weight threshold, backbone/raw, orphans-only, search query). Cmd+S saves current state as a view.
- **Markdown rendering in content panel** — render `[[wikilinks]]` as clickable nodes (clicking navigates the graph), headings as actual headings, lists as lists. Use `marked` or `micromark`.
- **Open in Obsidian button** — wires to the `obsidian://open?vault=...&file=...` URL scheme.

**Ship criterion:** you reach for livegraph before Obsidian's graph every time.

---

## Sprint D — "Scale & Performance"

Prepare for a 1000+ node vault.

- **Canvas renderer fallback** — D3 + SVG strains above 2000 nodes. Add a WebGL layer (via `d3-webgl` or `sigma.js`) that kicks in when node count exceeds a threshold.
- **Incremental rebuild** — parser already caches embeddings by mtime. Extend this to cache the edge graph per-node so only edges touching changed nodes get recomputed.
- **Embedding quantisation** — store embeddings as `Int8Array` with a scale factor. 4× smaller JSON, negligible similarity loss. Matters when the cache crosses 10MB.
- **Initial scan warning** — on first run for a vault with more than 500 nodes, show "Embedding 543 notes — ~90 seconds. Continue?" Allow skipping to fall back to explicit-only mode.
- **Web worker for physics** — move the D3 force simulation into a Web Worker so the main thread stays responsive. `postMessage` node positions on each tick.

**Ship criterion:** 1000 nodes renders at 60fps, rebuild under 5s.

---

## Sprint E — "Polish & Share"

Make it a real product you can show people.

- **Timeline scrubber** — use `createdAt` from frontmatter to replay the graph growing over time. A slider at the bottom: drag left to rewind, watch nodes and edges appear. Useful for showing someone your knowledge graph's growth.
- **Share mode** — generate a static, read-only bundle (`public/graph.json` + built assets) that can be served from anywhere. Optional: anonymise titles (replace with hashes) while keeping structure.
- **Export to PNG/SVG** — capture current viewport.
- **Electron packaging** — one-click desktop app with file dialog to pick vault folder.
- **Theme presets** — Obsidian dark (current), light mode, "Moonstone" (blue-tinted), "Paper" (warm).

**Ship criterion:** can send a link to someone else and have them explore your graph.

---

## Decisions still open

- **Should `livegraph.config.ts` become a settings UI?** Currently you edit the file and rebuild. Tradeoff: a UI is friendlier but mixes runtime state with source-controlled config.
- **Semantic threshold tuning** — 0.45 is generous, surfaces 12 implicit edges on your vault. Raising to 0.55 would cut noise; lowering to 0.40 would surface weaker connections. Belongs in the eventual settings UI.
- **What happens when the vault moves?** Currently `vaultPath` is hardcoded. Phase D should switch to a folder picker, stored in a local settings JSON outside the vault.

---

## Known issues / tech debt

- `weight.ts` is O(n²) — fine at 90 nodes (4,000 pairs), will start to sting at 2,000 nodes (4M pairs). Approximate nearest-neighbour (ANN) via `hnswlib-node` would bring the semantic phase down to O(n log n).
- Layout persistence is localStorage only — doesn't survive browser data clears or sync across machines. Move to `public/layout.json` with file writes from the dev server.
- No tests. Critical for the weight algorithm — a test vault with known expected edges would catch regressions from weight changes.
