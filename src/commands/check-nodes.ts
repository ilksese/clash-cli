import { Command } from 'commander';
import { getProxies, getMode, testProxyDelay, isRunning } from '../lib/mihomo.js';

const TEST_URL = 'https://www.google.com';
const CONCURRENCY = 5;

const SKIP_TYPES = new Set([
  'Direct',
  'Reject',
  'Pass',
  'Compatible',
  'GLOBAL',
  'Selector',
  'URLTest',
  'Fallback',
  'LoadBalance',
  'Relay',
]);

interface NodeResult {
  name: string;
  type: string;
  delay: number | null;
}

function isTestable(type: string): boolean {
  return !SKIP_TYPES.has(type);
}

async function testBatch(
  nodes: { name: string; type: string }[],
): Promise<NodeResult[]> {
  const results = await Promise.all(
    nodes.map(async (node) => {
      try {
        const result = await testProxyDelay(node.name, TEST_URL);
        return {
          name: node.name,
          type: node.type,
          delay: result?.delay ?? null,
        } satisfies NodeResult;
      } catch {
        return { name: node.name, type: node.type, delay: null } satisfies NodeResult;
      }
    }),
  );
  return results;
}

export const checkNodesCmd = new Command('check-nodes')
  .description('Test latency of all proxy nodes in the current config')
  .option('--sort <direction>', 'Sort by latency: ASC (ascending, default) or DESC (descending)', 'ASC')
  .action(async (options) => {
    if (!isRunning()) {
      console.error('❌ Proxy is not running. Start it with "clash-cli proxy start".');
      process.exit(1);
    }

    try {
      const data = await getProxies();
      const mode = await getMode();

    const nodes = Object.entries(data.proxies)
      .filter(([, info]) => isTestable(info.type))
      .map(([name, info]) => ({ name, type: info.type }));

    if (nodes.length === 0) {
      console.log('No testable proxy nodes found.');
      return;
    }

    console.log(`Testing ${nodes.length} nodes against ${TEST_URL} (mode: ${mode.mode})\n`);

    const allResults: NodeResult[] = [];
    for (let i = 0; i < nodes.length; i += CONCURRENCY) {
      const batch = nodes.slice(i, i + CONCURRENCY);
      const results = await testBatch(batch);
      allResults.push(...results);
    }

    const sortOrder = options.sort?.toLowerCase() === 'desc' ? -1 : 1;

    allResults.sort((a, b) => {
      if (a.delay === null && b.delay === null) return 0;
      if (a.delay === null) return 1;
      if (b.delay === null) return -1;
      return (a.delay - b.delay) * sortOrder;
    });

    const nameWidth = Math.max(...allResults.map((r) => r.name.length));
    console.log(`${'Proxy'.padEnd(nameWidth + 2)}Type            Latency`);
    console.log(`${'─'.repeat(nameWidth + 2)}${'─'.repeat(16)}${'─'.repeat(10)}`);

    let passed = 0;
    let failed = 0;

    for (const r of allResults) {
      const latency =
        r.delay !== null ? `${r.delay} ms`.padStart(9) : 'timeout'.padStart(9);
      console.log(`  ${r.name.padEnd(nameWidth + 2)}${r.type.padEnd(16)}${latency}`);
      if (r.delay !== null) passed++;
      else failed++;
    }

    console.log(`\n✅ ${passed} passed, ❌ ${failed} failed`);
    } catch (err) {
      console.error(`❌ Failed to check nodes: ${err instanceof Error ? err.message : err}`);
      process.exit(1);
    }
  });