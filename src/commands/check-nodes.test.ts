import { describe, it, after, afterEach, mock } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

import * as yaml from 'js-yaml';

const TEST_BASE = path.join('/tmp', `clash-cli-test-check-nodes-${randomUUID()}`);
process.env.CLASH_CLI_HOME = TEST_BASE;

const { checkNodesCmd } = await import('./check-nodes.js');
const { configHelpers } = await import('../lib/config-store.js');
const { netHelpers } = await import('../lib/mihomo.js');

const mockProxies = [
  { name: 'HK-01', type: 'Shadowsocks', server: 'hk.example.com', port: 443 },
  { name: 'JP-01', type: 'Shadowsocks', server: 'jp.example.com', port: 443 },
  { name: 'US-01', type: 'VMess', server: 'us.example.com', port: 443 },
  { name: 'SG-01', type: 'Trojan', server: 'sg.example.com', port: 443 },
];

function mockTcpPing() {
  mock.method(netHelpers, 'tcpPing', async (host: string, _port: number) => {
    const delays: Record<string, number> = {
      'hk.example.com': 45,
      'jp.example.com': 89,
      'us.example.com': 210,
    };
    return delays[host] ?? null;
  });
}

function makeYaml(proxies: unknown[]): string {
  return yaml.dump({ proxies });
}

describe('check-nodes', () => {
  after(() => {
    mock.restoreAll();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it('should show error when no current config is selected', async () => {
    mock.method(configHelpers, 'getCurrentConfigPath', () => null);

    const errors: string[] = [];
    mock.method(console, 'error', (msg: string) => { errors.push(msg); });
    const exit = mock.method(process, 'exit', () => { throw new Error('exit'); });

    await assert.rejects(
      () => checkNodesCmd.parseAsync(['node', 'check-nodes']),
      /exit/,
    );

    assert.ok(errors.some((l) => l.includes('No current config selected')));
    exit.mock.restore();
  });

  it('should test all proxy nodes with TCP ping and show results', async () => {
    const yamlPath = path.join(TEST_BASE, `${randomUUID()}.yaml`);
    fs.mkdirSync(path.dirname(yamlPath), { recursive: true });
    fs.writeFileSync(yamlPath, makeYaml(mockProxies), 'utf-8');

    mock.method(configHelpers, 'getCurrentConfigPath', () => yamlPath);
    mockTcpPing();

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

  it('should sort results by latency descending with --sort DESC', async () => {
    const yamlPath = path.join(TEST_BASE, `${randomUUID()}.yaml`);
    fs.mkdirSync(path.dirname(yamlPath), { recursive: true });
    fs.writeFileSync(yamlPath, makeYaml(mockProxies), 'utf-8');

    mock.method(configHelpers, 'getCurrentConfigPath', () => yamlPath);
    mockTcpPing();

    const logs: string[] = [];
    mock.method(console, 'log', (msg: string) => { logs.push(msg); });

    await checkNodesCmd.parseAsync(['node', 'check-nodes', '--sort', 'DESC']);

    const usIndex = logs.findIndex((l) => l.includes('US-01'));
    const jpIndex = logs.findIndex((l) => l.includes('JP-01'));
    const hkIndex = logs.findIndex((l) => l.includes('HK-01'));

    assert.ok(usIndex < jpIndex, 'US-01 should appear before JP-01 in DESC');
    assert.ok(jpIndex < hkIndex, 'JP-01 should appear before HK-01 in DESC');
  });

  it('should skip non-testable proxy types', async () => {
    const yamlPath = path.join(TEST_BASE, `${randomUUID()}.yaml`);
    fs.mkdirSync(path.dirname(yamlPath), { recursive: true });
    fs.writeFileSync(yamlPath, makeYaml([
      { name: 'DIRECT', type: 'Direct', server: '1.2.3.4', port: 80 },
      { name: 'Selector', type: 'Selector', server: '1.2.3.5', port: 80 },
    ]), 'utf-8');

    mock.method(configHelpers, 'getCurrentConfigPath', () => yamlPath);
    mockTcpPing();

    const logs: string[] = [];
    mock.method(console, 'log', (msg: string) => { logs.push(msg); });

    await checkNodesCmd.parseAsync(['node', 'check-nodes']);

    assert.ok(logs.some((l) => l.includes('No testable proxy nodes found.')));
  });

  it('should handle empty proxies section', async () => {
    const yamlPath = path.join(TEST_BASE, `${randomUUID()}.yaml`);
    fs.mkdirSync(path.dirname(yamlPath), { recursive: true });
    fs.writeFileSync(yamlPath, 'proxies: []', 'utf-8');

    mock.method(configHelpers, 'getCurrentConfigPath', () => yamlPath);
    mockTcpPing();

    const logs: string[] = [];
    mock.method(console, 'log', (msg: string) => { logs.push(msg); });

    await checkNodesCmd.parseAsync(['node', 'check-nodes']);

    assert.ok(logs.some((l) => l.includes('No testable proxy nodes found.')));
  });
});