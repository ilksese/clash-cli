import { describe, it, before, after, afterEach, mock } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const TEST_BASE = path.join('/tmp', `clash-cli-test-check-nodes-${randomUUID()}`);
process.env.CLASH_CLI_HOME = TEST_BASE;

const { checkNodesCmd } = await import('./check-nodes.js');
const { ensureBaseDirs } = await import('../lib/paths.js');

function mockProxies() {
  mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.includes('/delay')) {
      const proxyName = decodeURIComponent(url.split('/proxies/')[1].split('/delay')[0]);
      const delays: Record<string, number> = {
        'HK-01': 45,
        'JP-01': 89,
        'US-01': 210,
      };
      if (delays[proxyName] !== undefined) {
        const delayData = JSON.stringify({ delay: delays[proxyName] });
        return {
          ok: true,
          status: 200,
          text: async () => delayData,
          json: async () => JSON.parse(delayData),
        } as Response;
      }
      return {
        ok: false,
        status: 504,
        statusText: 'Gateway Timeout',
        text: async () => '',
      } as Response;
    }
    if (url.includes('/proxies')) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          proxies: {
            'HK-01': { name: 'HK-01', type: 'Shadowsocks' },
            'JP-01': { name: 'JP-01', type: 'Shadowsocks' },
            'US-01': { name: 'US-01', type: 'VMess' },
            'SG-01': { name: 'SG-01', type: 'Trojan' },
            'Proxy': { name: 'Proxy', type: 'Selector', now: 'HK-01', all: ['HK-01', 'JP-01', 'US-01', 'SG-01'] },
            'GLOBAL': { name: 'GLOBAL', type: 'Selector', now: 'Proxy', all: ['Proxy', 'DIRECT'] },
            'DIRECT': { name: 'DIRECT', type: 'Direct' },
          },
        }),
      } as Response;
    }
    if (url.includes('/configs')) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ mode: 'rule' }),
      } as Response;
    }
    return { ok: false, status: 404 } as Response;
  });
}

describe('check-nodes', () => {
  before(() => {
    fs.rmSync(TEST_BASE, { recursive: true, force: true });
    ensureBaseDirs();
    // Mark proxy as running for tests that need it
    fs.writeFileSync(path.join(TEST_BASE, 'pid'), String(process.pid), 'utf-8');
  });

  after(() => {
    fs.rmSync(TEST_BASE, { recursive: true, force: true });
    mock.restoreAll();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it('should show friendly error when proxy is not running', async () => {
    fs.unlinkSync(path.join(TEST_BASE, 'pid'));

    const errors: string[] = [];
    mock.method(console, 'error', (msg: string) => { errors.push(msg); });
    const exit = mock.method(process, 'exit', () => { throw new Error('exit'); });

    await assert.rejects(
      () => checkNodesCmd.parseAsync(['node', 'check-nodes']),
      /exit/,
    );

    assert.ok(errors.some((l) => l.includes('Proxy is not running')));
    exit.mock.restore();
    // Restore PID file for other tests
    fs.writeFileSync(path.join(TEST_BASE, 'pid'), String(process.pid), 'utf-8');
  });

  it('should test all proxy nodes and show results', async () => {
    mockProxies();

    const logs: string[] = [];
    mock.method(console, 'log', (msg: string) => { logs.push(msg); });

    await checkNodesCmd.parseAsync(['node', 'check-nodes']);

    assert.ok(logs.some((l) => l.includes('Testing 4 nodes')));
    assert.ok(logs.some((l) => l.includes('HK-01')));
    assert.ok(logs.some((l) => l.includes('JP-01')));
    assert.ok(logs.some((l) => l.includes('US-01')));
    assert.ok(logs.some((l) => l.includes('SG-01')));
    assert.ok(logs.some((l) => l.includes('45 ms')));
    assert.ok(logs.some((l) => l.includes('89 ms')));
    assert.ok(logs.some((l) => l.includes('210 ms')));
    assert.ok(logs.some((l) => l.includes('timeout')));
    assert.ok(logs.some((l) => /3 passed.*1 failed/.test(l)));
  });

  it('should skip non-testable proxy types', async () => {
    mock.method(globalThis, 'fetch', async (url: string) => {
      if (url.includes('/proxies')) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({
            proxies: {
              'DIRECT': { name: 'DIRECT', type: 'Direct' },
              'REJECT': { name: 'REJECT', type: 'Reject' },
              'Proxy': { name: 'Proxy', type: 'Selector', all: ['DIRECT'] },
              'GLOBAL': { name: 'GLOBAL', type: 'Selector', all: ['Proxy', 'DIRECT'] },
            },
          }),
        } as Response;
      }
      if (url.includes('/configs')) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ mode: 'rule' }),
        } as Response;
      }
      return { ok: false, status: 404 } as Response;
    });

    const logs: string[] = [];
    mock.method(console, 'log', (msg: string) => { logs.push(msg); });

    await checkNodesCmd.parseAsync(['node', 'check-nodes']);

    assert.ok(logs.some((l) => l.includes('No testable proxy nodes found.')));
  });

  it('should sort results by latency (fastest first)', async () => {
    mockProxies();

    const logs: string[] = [];
    mock.method(console, 'log', (msg: string) => { logs.push(msg); });

    await checkNodesCmd.parseAsync(['node', 'check-nodes']);

    const hkIndex = logs.findIndex((l) => l.includes('HK-01'));
    const jpIndex = logs.findIndex((l) => l.includes('JP-01'));
    const usIndex = logs.findIndex((l) => l.includes('US-01'));
    const sgIndex = logs.findIndex((l) => l.includes('SG-01'));

    assert.ok(hkIndex < jpIndex, 'HK-01 should appear before JP-01');
    assert.ok(jpIndex < usIndex, 'JP-01 should appear before US-01');
    assert.ok(usIndex < sgIndex, 'US-01 should appear before SG-01 (timeout)');
  });

  it('should sort results by latency descending with --sort DESC', async () => {
    mockProxies();

    const logs: string[] = [];
    mock.method(console, 'log', (msg: string) => { logs.push(msg); });

    await checkNodesCmd.parseAsync(['node', 'check-nodes', '--sort', 'DESC']);

    const hkIndex = logs.findIndex((l) => l.includes('HK-01'));
    const jpIndex = logs.findIndex((l) => l.includes('JP-01'));
    const usIndex = logs.findIndex((l) => l.includes('US-01'));
    const sgIndex = logs.findIndex((l) => l.includes('SG-01'));

    assert.ok(usIndex < jpIndex, 'US-01 should appear before JP-01 in DESC');
    assert.ok(jpIndex < hkIndex, 'JP-01 should appear before HK-01 in DESC');
    assert.ok(usIndex < sgIndex, 'US-01 should appear before SG-01 (timeout)');
  });
});