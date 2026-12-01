import { buildGraphJSON } from './build.js';

async function run() {
  const { json, elapsed } = await buildGraphJSON();
  console.log(`Parsed ${json.stats.node_count} nodes, ${json.stats.edge_count} edges (${json.stats.orphan_nodes.length} orphans) in ${elapsed}ms`);
  console.log(`Densest cluster: ${json.stats.densest_cluster ?? 'n/a'}`);
  console.log(`Clusters: ${json.clusters.length}, cluster edges: ${json.clusterEdges.length}`);
  const sectionCount = json.nodes.reduce((s, n) => s + n.sections.length, 0);
  console.log(`Sections: ${sectionCount} across ${json.nodes.filter(n => n.sections.length > 0).length} notes`);
}

run().catch(err => { console.error(err); process.exit(1); });
