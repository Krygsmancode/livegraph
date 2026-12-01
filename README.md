# livegraph

A live, weighted knowledge-graph view of my Obsidian vault. It parses the notes (wikilinks, tags, frontmatter), adds semantic links from local embeddings (`Xenova/all-MiniLM-L6-v2`, runs on-device, no API key), and renders the graph with D3. A file watcher rebuilds the graph whenever a note changes.

The notes themselves live in a separate private repo: [`Krygsmancode/franko-vault`](https://github.com/Krygsmancode/franko-vault).

## Setup on a new machine

Needs Node.js 20+ and git.

```bash
# 1. Clone the vault (keep the folder name "Obsidian Vault")
git clone https://github.com/Krygsmancode/franko-vault.git "Obsidian Vault"

# 2. Clone this repo and install
git clone https://github.com/Krygsmancode/livegraph.git
cd livegraph
npm install

# 3. Point livegraph at the vault on this machine
cp livegraph.local.example.json livegraph.local.json
#    then edit vaultPath in livegraph.local.json
#    (Windows: use forward slashes, e.g. "C:/Users/you/Documents/Obsidian Vault")

# 4. Run
npm start
```

`npm start` runs the vault watcher and the Vite dev server together (works on macOS, Windows and Linux) and opens the graph at http://localhost:5173. The first run downloads the embedding model (~25 MB) and embeds every note; after that only changed notes are re-embedded.

## Scripts

| Script | What it does |
|---|---|
| `npm start` | Watcher + dev server, cross-platform |
| `npm run build-graph` | One-off rebuild of `public/graph.json` |
| `npm run dev` / `npm run app` | Original macOS-only variants |
| `npm run build` | Production build to `dist/` |

## Notes

- `public/graph.json`, `public/layout.json` and `public/embeddings.json` are generated from the vault and are not committed.
- `livegraph.local.json` is per-machine and not committed. You can also set the `VAULT_PATH` environment variable instead.
- `AGENT_GUIDE.md` explains how an LLM should write notes so they show up well in the graph.
