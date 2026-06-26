import { describe, it, before, after, afterEach, mock } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const TEST_BASE = path.join('/tmp', `clash-cli-test-config-${randomUUID()}`);
process.env.CLASH_CLI_HOME = TEST_BASE;

const VALID_YAML = `
proxies:
  - name: "test-proxy"
    type: ss
    server: example.com
    port: 8388
proxy-groups:
  - name: "Proxy"
    type: select
    proxies:
      - test-proxy
`;

function mockFetchOk(body: string) {
  mock.method(globalThis, 'fetch', async () => {
    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      text: async () => body,
    } as Response;
  });
}

function mockFetchFail(status: number) {
  mock.method(globalThis, 'fetch', async () => {
    return {
      ok: false,
      status,
      statusText: 'Error',
    } as Response;
  });
}

const { configCmd } = await import('./config.js');
const { addConfig, listConfigs, getCurrentConfig, setCurrentConfig, clearCurrentConfig, getConfigFilePath } = await import('../lib/config-store.js');
const { paths, ensureBaseDirs } = await import('../lib/paths.js');
const { isRunning } = await import('../lib/mihomo.js');

describe('config update', () => {
  before(() => {
    fs.rmSync(TEST_BASE, { recursive: true, force: true });
    ensureBaseDirs();
  });

  after(() => {
    fs.rmSync(TEST_BASE, { recursive: true, force: true });
    mock.restoreAll();
  });

afterEach(() => {
  mock.restoreAll();
  // Clean all config state between tests
  const configsJson = path.join(TEST_BASE, 'configs.json');
  if (fs.existsSync(configsJson)) fs.unlinkSync(configsJson);
  const currentFile = path.join(TEST_BASE, 'current.json');
  if (fs.existsSync(currentFile)) fs.unlinkSync(currentFile);
  const configsDir = path.join(TEST_BASE, 'configs');
  if (fs.existsSync(configsDir)) {
    for (const f of fs.readdirSync(configsDir)) {
      fs.unlinkSync(path.join(configsDir, f));
    }
  }
  ensureBaseDirs();
});

  it('should show no-configs message when no configs exist', async () => {
    const logs: string[] = [];
    mock.method(console, 'log', (msg: string) => { logs.push(msg); });

    await configCmd.parseAsync(['node', 'config', 'update']);

    assert.ok(logs.some((l) => l.includes('No configs to update')));
  });

  it('should update a single config by name', async () => {
    mockFetchOk(VALID_YAML);
    const entry = await addConfig('https://example.com/test-config.yaml');
    setCurrentConfig(entry.id, entry.name);

    const NEW_YAML = `
proxies:
  - name: "updated"
    type: ss
    server: new.example.com
    port: 8443
`;
    mockFetchOk(NEW_YAML);

    const logs: string[] = [];
    mock.method(console, 'log', (msg: string) => { logs.push(msg); });

    await configCmd.parseAsync(['node', 'config', 'update', 'test-config']);

    assert.ok(logs.some((l) => l.includes('Updated config')));
    assert.ok(logs.some((l) => l.includes('test-config')));
    const filePath = getConfigFilePath(entry.fileName);
    const content = fs.readFileSync(filePath, 'utf-8');
    assert.ok(content.includes('updated'));
  });

  it('should update a single config by numeric ID', async () => {
    mockFetchOk(VALID_YAML);
    const entry = await addConfig('https://example.com/id-test.yaml');

    const NEW_YAML = `
proxies:
  - name: "id-updated"
    type: ss
`;
    mockFetchOk(NEW_YAML);

    const logs: string[] = [];
    mock.method(console, 'log', (msg: string) => { logs.push(msg); });

    await configCmd.parseAsync(['node', 'config', 'update', String(entry.id)]);

    assert.ok(logs.some((l) => l.includes('Updated config')));
    const filePath = getConfigFilePath(entry.fileName);
    const content = fs.readFileSync(filePath, 'utf-8');
    assert.ok(content.includes('id-updated'));
  });

  it('should fail gracefully for non-existent name', async () => {
    const logs: string[] = [];
    mock.method(console, 'error', (msg: string) => { logs.push(msg); });
    const exit = mock.method(process, 'exit', () => { throw new Error('exit'); });

    await assert.rejects(
      () => configCmd.parseAsync(['node', 'config', 'update', 'nonexistent']),
      /exit/,
    );

    assert.ok(logs.some((l) => l.includes('Failed to update config')));
    assert.ok(logs.some((l) => l.includes('not found')));
    exit.mock.restore();
  });

  it('should update all configs', async () => {
    mockFetchOk(VALID_YAML);
    const e1 = await addConfig('https://example.com/all-a.yaml');
    const e2 = await addConfig('https://example.com/all-b.yaml');

    mockFetchOk(VALID_YAML);
    const logs: string[] = [];
    mock.method(console, 'log', (msg: string) => { logs.push(msg); });

    await configCmd.parseAsync(['node', 'config', 'update']);

    assert.ok(logs.some((l) => l.includes('Done:')));
    assert.ok(logs.some((l) => l.includes('2 updated')));
  });

  it('should continue on failure when updating all', async () => {
    mockFetchOk(VALID_YAML);
    const good = await addConfig('https://example.com/good.yaml');
    const bad = await addConfig('https://example.com/bad.yaml');

    // First call: succeeds. Second call: fails.
    let callCount = 0;
    mock.method(globalThis, 'fetch', async () => {
      callCount++;
      if (callCount === 2) {
        return { ok: false, status: 500, statusText: 'Error' } as Response;
      }
      return { ok: true, status: 200, statusText: 'OK', text: async () => VALID_YAML } as Response;
    });

    const logs: string[] = [];
    mock.method(console, 'log', (msg: string) => { logs.push(msg); });

    await configCmd.parseAsync(['node', 'config', 'update']);

    assert.ok(logs.some((l) => l.includes('1 updated, 1 failed')));
  });
});