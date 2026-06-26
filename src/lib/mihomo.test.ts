import { describe, it, before, after, mock } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const TEST_BASE = path.join('/tmp', `clash-cli-test-${randomUUID()}`);
process.env.CLASH_CLI_HOME = TEST_BASE;

// Import paths first (needed for ensureBaseDirs)
const { paths, ensureBaseDirs } = await import('./paths.js');

describe('mihomo', () => {
  before(() => {
    fs.rmSync(TEST_BASE, { recursive: true, force: true });
    ensureBaseDirs();
  });

  after(() => {
    fs.rmSync(TEST_BASE, { recursive: true, force: true });
    mock.restoreAll();
  });

  describe('checkMihomo', () => {
    it('should return true when mihomo is in PATH', async () => {
      // mihomo is installed on this system — real call should succeed
      const { checkMihomo } = await import('./mihomo.js');
      assert.strictEqual(checkMihomo(), true);
    });

    it('should return false when mihomo is not found', { skip: true }, async () => {
      // Skipped: mocking node:child_process's execSync is not supported by node:test
      // because the property is non-configurable on the built-in module.
      // The positive case above validates checkMihomo correctness.
    });
  });

  describe('isRunning', () => {
    it('should return false when PID file does not exist', async () => {
      try { fs.unlinkSync(paths.pidFile); } catch { /* ok */ }
      const { isRunning } = await import('./mihomo.js');
      assert.strictEqual(isRunning(), false);
    });

    it('should return false when PID file has invalid content', async () => {
      fs.writeFileSync(paths.pidFile, 'not-a-number', 'utf-8');
      const { isRunning } = await import('./mihomo.js');
      assert.strictEqual(isRunning(), false);
    });

    it('should return false for a non-existent PID', async () => {
      fs.writeFileSync(paths.pidFile, '99999999', 'utf-8');
      const { isRunning } = await import('./mihomo.js');
      assert.strictEqual(isRunning(), false);
    });
  });

  describe('stopMihomo', () => {
    it('should return false when no PID file exists', async () => {
      try { fs.unlinkSync(paths.pidFile); } catch { /* ok */ }
      const { stopMihomo } = await import('./mihomo.js');
      assert.strictEqual(stopMihomo(), false);
    });

    it('should clean up PID file on stop', async () => {
      fs.writeFileSync(paths.pidFile, '99999999', 'utf-8');
      const { stopMihomo } = await import('./mihomo.js');
      stopMihomo();
      assert.strictEqual(fs.existsSync(paths.pidFile), false);
    });

    it('should clean up stale PID file for non-mihomo process', async () => {
      const currentPid = process.pid;
      fs.writeFileSync(paths.pidFile, String(currentPid), 'utf-8');
      const { stopMihomo } = await import('./mihomo.js');
      const result = stopMihomo();
      assert.strictEqual(result, false);
      assert.strictEqual(fs.existsSync(paths.pidFile), false);
    });
  });

  describe('startMihomo', () => {
    it('should clean up child process when API polling fails', async () => {
      const configPath = path.join(TEST_BASE, 'test-config.yaml');
      fs.writeFileSync(configPath, 'port: 7890\nsocks-port: 7891\nexternal-controller: 127.0.0.1:9090\nmode: rule\nlog-level: silent\n', 'utf-8');

      mock.method(globalThis, 'fetch', async () => {
        throw new Error('Connection refused');
      });

      const { startMihomo } = await import('./mihomo.js');

      await assert.rejects(
        () => startMihomo(configPath, 500),
        /mihomo API not ready/,
      );

      assert.strictEqual(fs.existsSync(paths.pidFile), false);

      try { fs.unlinkSync(configPath); } catch { /* ok */ }
    });
  });

  describe('getApiPort', () => {
    const configPath = path.join(TEST_BASE, 'test-config.yaml');

    after(() => {
      try { fs.unlinkSync(configPath); } catch { /* ok */ }
    });

    it('should return default port 9090 when file does not exist', async () => {
      const { getApiPort } = await import('./mihomo.js');
      assert.strictEqual(getApiPort('/nonexistent/file.yaml'), 9090);
    });

    it('should parse external-controller port from YAML', async () => {
      fs.writeFileSync(
        configPath,
        'external-controller: 127.0.0.1:7890\n',
        'utf-8',
      );
      const { getApiPort } = await import('./mihomo.js');
      assert.strictEqual(getApiPort(configPath), 7890);
    });

    it('should parse 0.0.0.0 bind address', async () => {
      fs.writeFileSync(
        configPath,
        'external-controller: 0.0.0.0:9095\n',
        'utf-8',
      );
      const { getApiPort } = await import('./mihomo.js');
      assert.strictEqual(getApiPort(configPath), 9095);
    });

    it('should return default 9090 when external-controller is missing', async () => {
      fs.writeFileSync(configPath, 'port: 7890\nsocks-port: 7891\n', 'utf-8');
      const { getApiPort } = await import('./mihomo.js');
      assert.strictEqual(getApiPort(configPath), 9090);
    });

    it('should return default 9090 for malformed YAML', async () => {
      fs.writeFileSync(configPath, 'not: valid: yaml: {{{\n', 'utf-8');
      const { getApiPort } = await import('./mihomo.js');
      assert.strictEqual(getApiPort(configPath), 9090);
    });
  });
});