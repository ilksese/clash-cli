import { Command } from 'commander';
import fs from 'node:fs';
import { paths, ensureBaseDirs } from '../lib/paths.js';
import { getProxies, getMode, testProxyDelay } from '../lib/mihomo.js';

const BUILTIN_URLS = [
  'https://www.google.com',
  'https://github.com',
  'https://www.apple.com',
];

function readCustomDomains(): string[] {
  ensureBaseDirs();
  if (!fs.existsSync(paths.testDomainsFile)) {
    return [];
  }
  try {
    const raw = fs.readFileSync(paths.testDomainsFile, 'utf-8');
    return JSON.parse(raw) as string[];
  } catch {
    return [];
  }
}

function writeCustomDomains(domains: string[]): void {
  ensureBaseDirs();
  fs.writeFileSync(paths.testDomainsFile, JSON.stringify(domains, null, 2), 'utf-8');
}

function normalizeUrl(input: string): string {
  input = input.trim();
  if (!/^https?:\/\//i.test(input)) {
    return `https://${input}`;
  }
  return input;
}

export const testCmd = new Command('test')
  .description('Test proxy latency')
  .action(runTest);

testCmd
  .command('add <domain>')
  .description('Add a custom test domain (e.g. www.example.com or https://example.com)')
  .action((domain: string) => {
    const domains = readCustomDomains();
    const normalized = normalizeUrl(domain);
    if (domains.includes(normalized)) {
      console.log(`⚠️  ${normalized} already in test list.`);
      return;
    }
    domains.push(normalized);
    writeCustomDomains(domains);
    console.log(`✅ Added test domain: ${normalized}`);
  });

async function runTest(): Promise<void> {
  const proxies = await getProxies();
  const globalProxy = proxies.proxies['GLOBAL'];
  if (!globalProxy || !globalProxy.now) {
    console.error('❌ No active proxy found (GLOBAL group not available).');
    process.exit(1);
  }

  const proxyName = globalProxy.now;
  const mode = await getMode();
  const customDomains = readCustomDomains();
  const customUrls = customDomains.map(normalizeUrl);
  const allUrls = [...BUILTIN_URLS, ...customUrls];

  console.log(`Proxy: ${proxyName}  Mode: ${mode.mode}\n`);

  let passed = 0;
  let failed = 0;

  for (const url of allUrls) {
    process.stdout.write(`  ${url} ... `);
    try {
      const result = await testProxyDelay(proxyName, url);
      if (result && typeof result.delay === 'number') {
        console.log(`${result.delay} ms`);
        passed++;
      } else {
        console.log('timeout');
        failed++;
      }
    } catch {
      console.log('error');
      failed++;
    }
  }

  console.log(`\n✅ ${passed} passed, ❌ ${failed} failed`);
}