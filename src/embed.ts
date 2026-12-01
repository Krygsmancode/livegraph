import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pipeline, env } from '@xenova/transformers';
import { Node } from './types.js';
import { embeddings as E } from '../livegraph.config.js';

env.allowLocalModels = false;
env.useBrowserCache = false;

interface CacheEntry {
  mtime: string;
  hash: string;
  vec: number[];
}

type Cache = Record<string, CacheEntry>;

function hashText(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

function prepareText(n: Node): string {
  const tags = n.tags.length ? `Tags: ${n.tags.join(', ')}. ` : '';
  const head = `${n.title}. ${tags}`;
  const body = n.content.slice(0, E.maxChars - head.length);
  return (head + body).replace(/\s+/g, ' ').trim();
}

function loadCache(path: string): Cache {
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as Cache;
  } catch {
    return {};
  }
}

function saveCache(path: string, cache: Cache): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(cache));
}

export async function embedNodes(nodes: Node[], cwd: string = process.cwd()): Promise<Map<string, Float32Array>> {
  const cachePath = join(cwd, E.cachePath);
  const cache = loadCache(cachePath);

  const toEmbed: Node[] = [];
  for (const n of nodes) {
    const text = prepareText(n);
    const hash = hashText(text);
    const hit = cache[n.id];
    if (!hit || hit.mtime !== n.updatedAt || hit.hash !== hash) {
      toEmbed.push(n);
    }
  }

  const result = new Map<string, Float32Array>();

  if (toEmbed.length === 0) {
    for (const n of nodes) {
      const hit = cache[n.id];
      if (hit) result.set(n.id, Float32Array.from(hit.vec));
    }
    console.log(`Embeddings: cache hit for all ${nodes.length} nodes`);
    return result;
  }

  console.log(`Embeddings: need to compute ${toEmbed.length} / ${nodes.length} (loading ${E.model})…`);
  const extractor = await pipeline('feature-extraction', E.model, { quantized: true });

  let done = 0;
  for (const n of toEmbed) {
    const text = prepareText(n);
    const output = await extractor(text, { pooling: 'mean', normalize: true });
    const vec = Array.from(output.data as Float32Array);
    cache[n.id] = { mtime: n.updatedAt, hash: hashText(text), vec };
    done++;
    if (done % 20 === 0 || done === toEmbed.length) {
      process.stdout.write(`  ${done}/${toEmbed.length}\r`);
    }
  }
  process.stdout.write('\n');

  saveCache(cachePath, cache);

  for (const n of nodes) {
    const hit = cache[n.id];
    if (hit) result.set(n.id, Float32Array.from(hit.vec));
  }
  return result;
}

export function cosine(a: Float32Array, b: Float32Array): number {
  // vectors are pre-normalised by the pipeline → dot product = cosine
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}
