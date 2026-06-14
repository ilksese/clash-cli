import { describe, it, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const TEST_BASE = path.join('/tmp', `clash-cli-test-${randomUUID()}`);
process.env.CLASH_CLI_HOME = TEST_BASE;

// Dynamic import after env var is set so paths module picks it up
const { paths, ensureDir, ensureBaseDirs } = await import('./paths.js');

describe('paths', () => {
  after(() => {
    fs.rmSync(TEST_BASE, { recursive: true, force: true });
  });

  it('should use CLASH_CLI_HOME as base directory', () => {
    assert.strictEqual(paths.base, TEST_BASE);
    assert.strictEqual(paths.configsFile, path.join(TEST_BASE, 'configs.json'));
    assert.strictEqual(paths.configsDir, path.join(TEST_BASE, 'configs'));
    assert.strictEqual(paths.pidFile, path.join(TEST_BASE, 'pid'));
    assert.strictEqual(paths.currentFile, path.join(TEST_BASE, 'current.json'));
  });
});

describe('ensureDir', () => {
  const testDir = path.join(TEST_BASE, 'ensure-dir-test');

  after(() => {
    fs.rmSync(testDir, { recursive: true, force: true });
  });

  it('should create a directory that does not exist', () => {
    assert.strictEqual(fs.existsSync(testDir), false);
    ensureDir(testDir);
    assert.strictEqual(fs.existsSync(testDir), true);
  });

  it('should not throw when directory already exists', () => {
    ensureDir(testDir); // already exists from previous test
    assert.strictEqual(fs.existsSync(testDir), true);
  });

  it('should create nested directories', () => {
    const nested = path.join(testDir, 'a', 'b', 'c');
    ensureDir(nested);
    assert.strictEqual(fs.existsSync(nested), true);
  });
});

describe('ensureBaseDirs', () => {
  it('should create base and configs directories', () => {
    // Clean first
    fs.rmSync(TEST_BASE, { recursive: true, force: true });
    assert.strictEqual(fs.existsSync(TEST_BASE), false);

    ensureBaseDirs();
    assert.strictEqual(fs.existsSync(paths.base), true);
    assert.strictEqual(fs.existsSync(paths.configsDir), true);
  });
});