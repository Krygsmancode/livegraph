import { watch } from 'chokidar';
import { WebSocketServer } from 'ws';
import { basename } from 'node:path';
import { config } from '../livegraph.config.js';
import { buildGraphJSON } from './build.js';

const WS_PORT = 5174;

async function rebuild(): Promise<void> {
  const { json, elapsed } = await buildGraphJSON();
  console.log(`[${new Date().toLocaleTimeString()}] Rebuilt: ${json.stats.node_count} nodes, ${json.stats.edge_count} edges in ${elapsed}ms`);
}

async function main() {
  console.log(`Watching vault at ${config.vaultPath}`);
  console.log(`WebSocket on ws://localhost:${WS_PORT}`);

  await rebuild();

  const wss = new WebSocketServer({ port: WS_PORT });
  const broadcast = (msg: string) => {
    for (const client of wss.clients) {
      if (client.readyState === 1) client.send(msg);
    }
  };

  let timer: ReturnType<typeof setTimeout> | null = null;
  const debounceMs = 1500;

  const watcher = watch(config.vaultPath, {
    ignored: /(^|[\/\\])(\.|_Attachments|_Templates|\.obsidian|\.trash)/,
    persistent: true,
    ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 500, pollInterval: 100 },
  });

  watcher.on('all', (event, path) => {
    if (!path.endsWith('.md')) return;
    console.log(`[${new Date().toLocaleTimeString()}] ${event}: ${basename(path)}`);
    if (timer) clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        await rebuild();
        broadcast('reload');
      } catch (err) {
        console.error('Rebuild failed:', err);
      }
    }, debounceMs);
  });

  console.log('Watcher ready. Edit a note and the graph will update live.\n');
}

main().catch(err => { console.error(err); process.exit(1); });
