import { Command } from 'commander';
import fs from 'node:fs';
import * as yaml from 'js-yaml';
import { configHelpers } from '../lib/config-store.js';
import { netHelpers } from '../lib/mihomo.js';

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

interface ProxyEntry {
  name: string;
  type: string;
  server: string;
  port: number;
}

interface NodeResult {
  name: string;
  type: string;
  delay: number | null;
}

function isTestable(type: string): boolean {
  return !SKIP_TYPES.has(type);
}

export const checkNodesCmd = new Command('check-nodes')
  .description('Test TCP latency of all proxy nodes from the current config')
  .option('--sort <direction>', 'Sort by latency: ASC (ascending, default) or DESC (descending)', 'ASC')
  .action(async (options) => {
    const configPath = configHelpers.getCurrentConfigPath();
    if (!configPath) {
      console.error('❌ No current config selected. Use "clash-cli config use <name>" first.');
      process.exit(1);
    }

    if (!fs.existsSync(configPath)) {
      console.error(`❌ Config file not found: ${configPath}`);
      process.exit(1);
    }

    try {
      const raw = fs.readFileSync(configPath, 'utf-8');
      const parsed = yaml.load(raw) as Record<string, unknown> | null;
      const proxiesRaw = parsed?.proxies;

      if (!Array.isArray(proxiesRaw)) {
        console.error('❌ No proxies found in config.');
        process.exit(1);
      }

      const proxies = proxiesRaw.filter(
        (p): p is ProxyEntry =>
          p != null &&
          typeof p === 'object' &&
          typeof (p as Record<string, unknown>).name === 'string' &&
          typeof (p as Record<string, unknown>).type === 'string' &&
          typeof (p as Record<string, unknown>).server === 'string' &&
          typeof (p as Record<string, unknown>).port === 'number' &&
          isTestable((p as Record<string, unknown>).type as string),
      );

      if (proxies.length === 0) {
        console.log('No testable proxy nodes found.');
        return;
      }

      console.log(`Testing ${proxies.length} nodes via TCP ping\n`);

      const allResults: NodeResult[] = [];
      for (let i = 0; i < proxies.length; i += CONCURRENCY) {
        const batch = proxies.slice(i, i + CONCURRENCY);
        const results = await Promise.all(
          batch.map(async (proxy) => {
            const delay = await netHelpers.tcpPing(proxy.server, proxy.port);
            return { name: proxy.name, type: proxy.type, delay } satisfies NodeResult;
          }),
        );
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