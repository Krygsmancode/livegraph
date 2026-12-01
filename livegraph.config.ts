import { existsSync, readFileSync } from 'node:fs';

// Per-machine settings: VAULT_PATH env var, or a gitignored livegraph.local.json
// ({ "vaultPath": "C:/Users/you/Documents/Obsidian Vault" }). Falls back to the Mac path.
const local: { vaultPath?: string } = existsSync('livegraph.local.json')
  ? JSON.parse(readFileSync('livegraph.local.json', 'utf8'))
  : {};

export const config = {
  vaultPath: process.env.VAULT_PATH ?? local.vaultPath ?? '/Users/frankoswanepoel/Documents/Obsidian Vault',
  outputPath: 'public/graph.json',
  layoutPath: 'public/layout.json',
  ignoreFolders: ['_Attachments', '_Templates', '.obsidian', '.trash'],
};

export const edgeWeights = {
  directLink: 0.25,
  mutualBonus: 0.15,
  sharedTagMax: 0.20,
  sharedTagIdfScale: 0.15,
  commonTagIgnore: ['person', 'note', 'reflection', 'moc'],
  sharedMOC: 0.08,
  sharedMOCCap: 0.16,
  explicitRelated: 0.20,
  semanticMax: 0.55,
  semanticThreshold: 0.45,
  cooccurrence: 0.15,
  cooccurrenceMinCount: 3,
  minEdgeWeight: 0.18,
  disparityAlpha: 0.2,
  backboneTopKPerNode: 3,
};

export const embeddings = {
  model: 'Xenova/all-MiniLM-L6-v2',
  cachePath: 'public/embeddings.json',
  maxChars: 4000,
};

export const clusterPalette: Record<string, string> = {
  '00 - Start Here':          '#8a8a8a',
  '01 - Identity':            '#c18b6b',
  '02 - People':              '#7a9eb1',
  '03 - Work & Career':       '#9b8bb4',
  '04 - Education':           '#5f7a8a',
  '05 - Interests & Hobbies': '#b8a269',
  '06 - Goals & Values':      '#b08060',
  '07 - Timeline & Memories': '#7ea57a',
  '08 - Health & Habits':     '#6f9b96',
  '09 - Places':              '#a77b64',
  '10 - Reflections':         '#9c8aa4',
  '11 - Investments':         '#8da37a',
  '_root':                    '#6a6a6a',
};
