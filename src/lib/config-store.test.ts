import { describe, it, before, after, afterEach, mock } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const TEST_BASE = path.join('/tmp', `clash-cli-test-${randomUUID()}`);
process.env.CLASH_CLI_HOME = TEST_BASE;

const {
  listConfigs,
  addConfig,
  updateConfig,
  deleteConfig,
  getConfig,
  getCurrentConfig,
  setCurrentConfig,
  clearCurrentConfig,
  getConfigFilePath,
} = await import('./config-store.js');
const { paths, ensureBaseDirs } = await import('./paths.js');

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
      statusText: 'Not Found',
    } as Response;
  });
}

describe('config-store', () => {
  before(() => {
    fs.rmSync(TEST_BASE, { recursive: true, force: true });
    ensureBaseDirs();
  });

  after(() => {
    fs.rmSync(TEST_BASE, { recursive: true, force: true });
    mock.restoreAll();
  });

  afterEach(() => {
    // Restore all mocks between tests
    mock.restoreAll();
    // Re-create base dirs (may have been cleaned)
    ensureBaseDirs();
  });

  describe('listConfigs', () => {
    it('should return empty array when no configs exist', () => {
      const configs = listConfigs();
      assert.deepStrictEqual(configs, []);
    });

    it('should return configs after adding', async () => {
      mockFetchOk(VALID_YAML);
      await addConfig('https://example.com/my-sub.yaml');
      const configs = listConfigs();
      assert.strictEqual(configs.length, 1);
      assert.strictEqual(configs[0].name, 'my-sub');
    });
  });

  describe('addConfig', () => {
    it('should download and save a valid YAML config', async () => {
      mockFetchOk(VALID_YAML);

      const entry = await addConfig('https://example.com/proxy-config.yaml');

      assert.strictEqual(entry.name, 'proxy-config');
      assert.strictEqual(entry.url, 'https://example.com/proxy-config.yaml');
      assert.strictEqual(entry.fileName, 'proxy-config.yaml');
      assert.strictEqual(typeof entry.id, 'number');
      assert.strictEqual(typeof entry.createdAt, 'string');

      const filePath = getConfigFilePath(entry.fileName);
      assert.strictEqual(fs.existsSync(filePath), true);
      const content = fs.readFileSync(filePath, 'utf-8');
      assert.ok(content.includes('test-proxy'));
    });

    it('should auto-increment IDs', async () => {
      mockFetchOk(VALID_YAML);

      const e1 = await addConfig('https://example.com/a.yaml');
      const e2 = await addConfig('https://example.com/b.yaml');

      assert.strictEqual(e2.id, e1.id + 1);
    });

    it('should handle duplicate file names', async () => {
      mockFetchOk(VALID_YAML);

      const e1 = await addConfig('https://example.com/dup.yaml');
      const e2 = await addConfig('https://example.com/dup.yaml');

      assert.notStrictEqual(e1.fileName, e2.fileName);
      assert.ok(e2.fileName.startsWith('dup-'));
    });

    it('should throw on non-YAML response', async () => {
      mockFetchOk('this is not yaml {{ bad');

      await assert.rejects(
        () => addConfig('https://example.com/bad.yaml'),
        /not valid YAML/,
      );
    });

    it('should throw on HTTP error', async () => {
      mockFetchFail(404);

      await assert.rejects(
        () => addConfig('https://example.com/missing.yaml'),
        /HTTP 404/,
      );
    });

    it('should extract name from URL path', async () => {
      mockFetchOk(VALID_YAML);

      const e = await addConfig(
        'https://sub.example.com/api/v1/clash?token=abc123',
      );
      assert.strictEqual(e.name, 'clash');
    });
  });

  describe('updateConfig', () => {
    it('should re-download and update file content', async () => {
      mockFetchOk(VALID_YAML);
      const entry = await addConfig('https://example.com/update-me.yaml');
      const filePath = getConfigFilePath(entry.fileName);
      const originalContent = fs.readFileSync(filePath, 'utf-8');

      const NEW_YAML = `
proxies:
  - name: "updated-proxy"
    type: ss
    server: new.example.com
    port: 8443
`;
      mockFetchOk(NEW_YAML);
      const updated = await updateConfig(entry.id);

      const newContent = fs.readFileSync(filePath, 'utf-8');
      assert.notStrictEqual(newContent, originalContent);
      assert.ok(newContent.includes('updated-proxy'));
      assert.ok(newContent.includes('new.example.com'));
      assert.strictEqual(typeof updated.updatedAt, 'string');
    });

    it('should set updatedAt timestamp on update', async () => {
      mockFetchOk(VALID_YAML);
      const entry = await addConfig('https://example.com/timestamp.yaml');

      assert.strictEqual(entry.updatedAt, undefined);

      mockFetchOk(VALID_YAML);
      const updated = await updateConfig(entry.id);

      assert.strictEqual(typeof updated.updatedAt, 'string');
      assert.ok(updated.updatedAt!.length > 0);
    });

    it('should throw for non-existent ID', async () => {
      await assert.rejects(
        () => updateConfig(99999),
        /not found/,
      );
    });

    it('should throw for non-existent name', async () => {
      await assert.rejects(
        () => updateConfig('nonexistent-config'),
        /not found/,
      );
    });

    it('should throw on HTTP error', async () => {
      mockFetchOk(VALID_YAML);
      const entry = await addConfig('https://example.com/http-fail.yaml');

      mockFetchFail(500);
      await assert.rejects(
        () => updateConfig(entry.id),
        /HTTP 500/,
      );
    });

    it('should throw on invalid YAML response', async () => {
      mockFetchOk(VALID_YAML);
      const entry = await addConfig('https://example.com/bad-yaml.yaml');

      mockFetchOk('not: valid: yaml: {{');
      await assert.rejects(
        () => updateConfig(entry.id),
        /not valid YAML/,
      );
    });
  });

  describe('deleteConfig', () => {
    it('should delete an existing config', async () => {
      mockFetchOk(VALID_YAML);
      const entry = await addConfig('https://example.com/to-delete.yaml');
      const filePath = getConfigFilePath(entry.fileName);
      assert.strictEqual(fs.existsSync(filePath), true);

      const removed = deleteConfig(entry.id);
      assert.notStrictEqual(removed, null);
      assert.strictEqual(removed!.id, entry.id);
      assert.strictEqual(fs.existsSync(filePath), false);
    });

    it('should return null for non-existent ID', () => {
      const removed = deleteConfig(99999);
      assert.strictEqual(removed, null);
    });

    it('should clear current config when deleting active config', async () => {
      mockFetchOk(VALID_YAML);
      const entry = await addConfig('https://example.com/active.yaml');
      setCurrentConfig(entry.id, entry.name);

      assert.notStrictEqual(getCurrentConfig(), null);

      deleteConfig(entry.id);
      assert.strictEqual(getCurrentConfig(), null);
    });
  });

  describe('getConfig', () => {
    it('should find config by ID', async () => {
      mockFetchOk(VALID_YAML);
      const entry = await addConfig('https://example.com/find-me.yaml');

      const found = getConfig(entry.id);
      assert.notStrictEqual(found, undefined);
      assert.strictEqual(found!.name, 'find-me');
    });

    it('should find config by name (case-insensitive)', async () => {
      mockFetchOk(VALID_YAML);
      await addConfig('https://example.com/CaseTest.yaml');

      const found = getConfig('casetest');
      assert.notStrictEqual(found, undefined);
      assert.strictEqual(found!.name, 'CaseTest');
    });

    it('should find config by fileName', async () => {
      mockFetchOk(VALID_YAML);
      const entry = await addConfig('https://example.com/foo.yaml');

      const foundById = getConfig('foo.yaml');
      assert.notStrictEqual(foundById, undefined);
      assert.strictEqual(foundById!.id, entry.id);
    });

    it('should return undefined for unknown name', () => {
      const found = getConfig('nonexistent');
      assert.strictEqual(found, undefined);
    });
  });

  describe('currentConfig', () => {
    it('should set and get current config', () => {
      clearCurrentConfig();
      assert.strictEqual(getCurrentConfig(), null);

      setCurrentConfig(42, 'my-config');
      const current = getCurrentConfig();
      assert.notStrictEqual(current, null);
      assert.strictEqual(current!.configId, 42);
      assert.strictEqual(current!.configName, 'my-config');
    });

    it('should clear current config', () => {
      setCurrentConfig(1, 'test');
      assert.notStrictEqual(getCurrentConfig(), null);

      clearCurrentConfig();
      assert.strictEqual(getCurrentConfig(), null);
    });
  });

  describe('getConfigFilePath', () => {
    it('should return full path in configs directory', () => {
      const fp = getConfigFilePath('test.yaml');
      assert.strictEqual(fp, path.join(paths.configsDir, 'test.yaml'));
    });
  });
});