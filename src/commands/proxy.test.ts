import { describe, it, before, after, mock } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const TEST_BASE = path.join('/tmp', `clash-cli-test-proxy-${randomUUID()}`);
process.env.CLASH_CLI_HOME = TEST_BASE;

const { ensureBaseDirs } = await import('../lib/paths.js');
const { proxyCmd } = await import('./proxy.js');

describe('proxy', () => {
  before(() => {
    fs.rmSync(TEST_BASE, { recursive: true, force: true });
    ensureBaseDirs();
  });

  after(() => {
    fs.rmSync(TEST_BASE, { recursive: true, force: true });
    mock.restoreAll();
  });

  it('should show not-running status', async () => {
    const logs: string[] = [];
    mock.method(console, 'log', (msg: string) => { logs.push(msg); });

    await proxyCmd.parseAsync(['node', 'proxy', 'status']);

    assert.ok(logs.some((l) => l.includes('not running')));
  });

  it('should show no-config message when starting without config', async () => {
    const errors: string[] = [];
    mock.method(console, 'error', (msg: string) => { errors.push(msg); });
    const exit = mock.method(process, 'exit', () => { throw new Error('exit'); });

    await assert.rejects(
      () => proxyCmd.parseAsync(['node', 'proxy', 'start']),
      /exit/,
    );

    assert.ok(errors.some((l) => l.includes('No previous config found')));
    exit.mock.restore();
  });

  it('should stop gracefully when not running', async () => {
    const logs: string[] = [];
    mock.method(console, 'log', (msg: string) => { logs.push(msg); });

    await proxyCmd.parseAsync(['node', 'proxy', 'stop']);

    assert.ok(logs.some((l) => l.includes('not running')));
  });

  it('should have on alias for start', async () => {
    const errors: string[] = [];
    mock.method(console, 'error', (msg: string) => { errors.push(msg); });
    const exit = mock.method(process, 'exit', () => { throw new Error('exit'); });

    await assert.rejects(
      () => proxyCmd.parseAsync(['node', 'proxy', 'on']),
      /exit/,
    );

    assert.ok(errors.some((l) => l.includes('No previous config found')));
    exit.mock.restore();
  });

  it('should have off alias for stop', async () => {
    const logs: string[] = [];
    mock.method(console, 'log', (msg: string) => { logs.push(msg); });

    await proxyCmd.parseAsync(['node', 'proxy', 'off']);

    assert.ok(logs.some((l) => l.includes('not running')));
  });
});