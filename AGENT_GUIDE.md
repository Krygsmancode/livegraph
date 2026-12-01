# Agent Guide — Adding to Franko's Vault

You are an LLM working alongside the user (Franko) to add, edit, or reorganise notes in his Obsidian vault at `/Users/frankoswanepoel/Documents/Obsidian Vault`. This vault is paired with **livegraph**, a weighted knowledge-graph visualisation that renders the vault's structure. Your edits directly shape how that graph looks and behaves.

This document tells you what livegraph expects, how its weighting works, and how to write notes that produce a clean, meaningful graph.

---

## The core principle

**Write notes about what they're about.** Livegraph blends explicit signals (wikilinks, tags, frontmatter) with implicit signals (semantic embeddings of content). You don't need to over-link. The embedding model — `all-MiniLM-L6-v2`, running locally — will find semantically related notes automatically. Your job is to write clear, well-tagged content; the graph will handle the rest.

If you find yourself tempted to add 15 wikilinks "just in case," stop. Over-linking flattens the graph. Add a link when the other note is genuinely referenced, not when it's vaguely thematically related — semantic similarity already catches thematic overlap.

---

## Vault layout

```
00 - Start Here         entry points, MOCs, overviews
01 - Identity           personality, values, who-am-I
02 - People             relationships (subfolders: Family, Friends, Romantic, Colleagues, …)
03 - Work & Career      jobs, roles, skills, projects
04 - Education          schools, degrees, learning history
05 - Interests & Hobbies
06 - Goals & Values
07 - Timeline & Memories    year-nodes (2020.md, 2021.md, …)
08 - Health & Habits
09 - Places             cities, venues
10 - Reflections
11 - Investments
_Attachments            ignored by livegraph
_Templates              ignored by livegraph
```

When creating a new note, **place it in the folder that matches what it is**, not what it's about. A note *about* Franko's girlfriend goes in `02 - People/Family` (she's in his life). A note *about* a goal goes in `06 - Goals & Values` even if it mentions people.

---

## Frontmatter schema

Every note should start with YAML frontmatter. Only `tags` and `type` are required; the rest are optional but contribute to edge weight when present.

```yaml
---
type: person | role | project | goal | reflection | moc | note | year | place
tags: [<array of lowercase tags>]
related: [<optional list of note titles this is explicitly related to>]
---
```

### `type` — what is this note

Pick exactly one:
- `person` — someone in Franko's life
- `role` — a job or position
- `project` — an initiative, ongoing or completed
- `goal` — something Franko is working toward
- `reflection` — a thought piece, retrospective, or meditation
- `moc` — Map of Content (hub note listing other notes in its domain)
- `note` — default, use when nothing else fits
- `year` — e.g. `2024.md`, `2025.md` — timeline anchors
- `place` — a city, venue, or location

### `tags` — the vocabulary

Tags drive one of the weight signals (TF-IDF weighted — rare tags matter more, common ones less). A few conventions:

- **Always lowercase, hyphenated, no spaces.** `brazilian-jiu-jitsu`, not `Brazilian Jiu-Jitsu` or `bjj_training`.
- **Use existing tags before inventing new ones.** Run `grep -h "^tags:" -A 2 /path/to/vault -r | sort -u` if unsure. Stay consistent with what's already there.
- **3–6 tags per note.** Fewer than 3 → graph misses thematic clustering. More than 6 → tag soup dilutes signal.
- **Mix specificity levels.** Include one broad tag (`health`, `career`) and one or two specific (`brazilian-jiu-jitsu`, `ml-engineering`). TF-IDF will handle the balance.
- **These common tags carry near-zero weight** and are filtered: `person`, `note`, `reflection`, `moc`. Include them if semantically correct, but don't expect them to create edges.

### `related:` — explicit declarations

For notes that are conceptually tied but don't need a full wikilink in prose, add them here:

```yaml
related:
  - "Another Note Title"
  - "[[A Third Note]]"
```

Each `related:` entry contributes a flat `+0.20` to the edge weight. Use sparingly — at most 3–5 entries per note. If you'd write more, you should probably wikilink them in the body instead.

---

## Wikilinks

Use `[[Title]]` when the other note is genuinely referenced. Franko's vault uses unqualified titles (Obsidian's default), so `[[Nadia Raffenberg]]` — not `[[02 - People/Family/Nadia Raffenberg]]`.

**Guidelines:**
- **Link on first substantive mention** in a note, not on every mention.
- **Don't wikilink for topical adjacency** — the embedding model handles topical similarity. Link when the reader would actually want to jump there.
- **Broken wikilinks are fine** — livegraph skips unresolved ones silently. If you `[[New Note That Doesn't Exist Yet]]`, create the file in the next edit.
- **Mutual wikilinks get a bonus** — `A` linking `B` and `B` linking `A` adds +0.30 on top of the base +0.25. If two notes clearly belong linked in both directions (e.g. a person and a place they lived), do both.

---

## Writing the body

The embedding model reads **up to 4000 characters** (roughly 600 words) from each note: title, tags, then body, whitespace-compressed. This is what shapes the semantic signal.

**Implications:**
- The **title must be descriptive**. `"2024"` is less useful than `"2024 - Meeting Nadia, BMW Promotion, Health Focus"` would be — but changing titles changes the file path, which breaks wikilinks. So: don't rename titles after the fact; get it right when creating.
- **Open with a clear statement** of what the note is. The model weights earlier tokens heavily. `"Nadia is Franko's girlfriend — a physiotherapist from Dundee, KZN."` creates a strong signal. A vague opening like `"## Who she is"` does not.
- **Vocabulary consistency matters.** If you call something "gym" in one note and "weightlifting" in another, embeddings still cluster them — but cosine drops from ~0.8 to ~0.6. Use the same terminology across related notes.
- **Don't pad.** Walls of filler dilute the signal. A 200-word focused note embeds better than 1000 words of tangents.

---

## The weight algorithm (cheat sheet)

Livegraph's weight is a sum, capped at 1.0:

| Signal | Contribution | Notes |
|---|---|---|
| Direct wikilink | +0.25 | Either direction |
| Mutual wikilink | +0.15 bonus | Both directions |
| Shared tags (TF-IDF) | up to +0.20 | Rare tags dominate |
| Shared MOC membership | up to +0.16 | If both linked from same MOC |
| Explicit `related:` | +0.20 | Flat |
| Semantic similarity | up to +0.55 | Cosine ≥ 0.45 threshold |

Edges below 0.18 total are dropped. A **backbone filter** (disparity + top-3-per-node) then marks the "significant" edges for default display.

### What this means in practice

- A note with good content but no wikilinks will still connect via semantic similarity. **Don't panic if you skip wikilinks.**
- A note that links to 20 other notes without good content will look noisy — every link is equally weighted, nothing stands out. **Prefer depth over link count.**
- Adding `related:` for 2–3 genuinely-tied notes reliably promotes those edges into the backbone. Use this for the notes that *feel* related but don't get linked in prose.

---

## Your workflow for adding a new note

1. **Clarify with the user** what the note is about and what `type` it should be. Don't guess types — they shape the visual.
2. **Check existing notes** for similar titles (avoid duplicates) and similar topics (to stay consistent with vocabulary and tags). Use `grep -l "topic" -r "/Users/frankoswanepoel/Documents/Obsidian Vault"`.
3. **Find the right folder** based on what the note *is*, not what it's about.
4. **Draft the frontmatter first** — type, tags (3–6, reusing existing where possible), related (if any genuine explicit ties).
5. **Write a strong opening line** — it dominates the embedding.
6. **Wikilink deliberately** — on first substantive mention of another note, not on every mention and not for topical adjacency.
7. **Save the note.**
8. **Remind the user to run `npm run build-graph`** in the livegraph repo at `/Users/frankoswanepoel/Desktop/2026/GraphApp` to refresh the visualisation. Only the new/changed files will be re-embedded (~1 second). Then reload the browser tab.

---

## Your workflow for editing an existing note

1. **Read the whole note first** — don't edit frontmatter without understanding the body.
2. **Preserve existing tags** unless you have a reason to remove one. The user has built up a vocabulary; disrupting it degrades the graph.
3. **Updating the body** — if you significantly rewrite a note, the embedding will change when the parser re-runs. That's intentional; it will re-cluster appropriately. You don't need to do anything special.
4. **Renaming a note** — avoid if at all possible. It breaks every incoming wikilink. If you must, `grep -rl "\[\[Old Title\]\]" "/Users/frankoswanepoel/Documents/Obsidian Vault"` and update each file, then rebuild.
5. **Deleting a note** — first `grep` for incoming wikilinks and fix or remove them. Broken links don't break livegraph but they're dead weight.

---

## When to suggest links rather than add them

If you notice two notes that are conceptually related but not linked, and you're not being asked to edit them, **tell the user** rather than silently editing. Example:

> "While writing this, I noticed `[[Machine Learning]]` and `[[QSPACE]]` probably deserve explicit cross-references — they score 0.77 semantic similarity but have no wikilinks. Want me to add them?"

Explicit links should be the user's choice. Don't sprinkle them unprompted.

---

## Common mistakes to avoid

- **Inventing new tag formats.** `#BJJ` vs `#bjj` vs `#brazilian-jiu-jitsu` — pick the form already in the vault. Inconsistency fragments the graph.
- **Over-linking.** 30 wikilinks in one note = flat graph locally.
- **Generic titles.** `"Thoughts.md"` tells neither the user nor the embedding model anything.
- **Forgetting frontmatter.** The parser degrades gracefully, but the note becomes `type: note` with no tags — it'll look orphaned or over-reliant on semantic similarity.
- **Rebuilding without reason.** `npm run build-graph` is cheap, but don't run it on every tiny edit. Batch a session's worth of changes.
- **Editing `_Attachments/` or `_Templates/`.** Those folders are ignored — changes there won't show up in the graph.
- **Breaking `type: year` notes** (`2020.md`–`2026.md`). These are timeline anchors; many other notes link them. Preserve them.

---

## Running the system

From `/Users/frankoswanepoel/Desktop/2026/GraphApp`:

- `npm run build-graph` — parses vault, embeds changed files, writes `public/graph.json`
- `npm run dev` — starts Vite dev server at `http://127.0.0.1:5173`
- `npm run serve` — both, in sequence

On first run ever for a new vault, the model downloads (~30MB, one time) and embeds all notes (~15s for 90 notes, scales linearly). Subsequent runs use the mtime-keyed cache in `public/embeddings.json`.

---

## Acceptance test for your work

After you've added or edited notes, the user should be able to:

1. Run `npm run build-graph` without errors.
2. Reload the browser tab and see their new note as a circle in the correct cluster (coloured to match the folder).
3. Click the node and see a meaningful set of edges — both explicit (wikilinks) and implicit (semantic dashed-blue edges to thematically-similar notes).
4. Not see the new note as an orphan (unless it's genuinely unconnected, which is rare).

If the note comes out as an orphan or lands in the wrong cluster, diagnose:
- **Wrong cluster?** → Check folder placement and tag consistency.
- **Orphan?** → The body may be too thin or too generic. Add content or `related:` entries.
- **Unexpected edges?** → Inspect the tooltip on each edge to see the contributing signals. If a tag is firing against your intent, consider replacing it with something more specific.

---

## TL;DR for a new LLM

1. Folder matches what the note **is**, not what it's about.
2. Frontmatter: `type`, 3–6 lowercase hyphenated tags (reuse existing), optional `related:`.
3. Wikilink on genuine reference, not on topical adjacency.
4. Descriptive title, strong opening sentence, consistent vocabulary.
5. Don't over-link. Embeddings find what you miss.
6. Remind the user to run `npm run build-graph` when you're done.
7. When unsure, suggest rather than silently write.
