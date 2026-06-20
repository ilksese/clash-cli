import fs from 'node:fs';
import { spawn, execSync } from 'node:child_process';
import * as yaml from 'js-yaml';
import { paths, ensureBaseDirs } from './paths.js';

export function checkMihomo(): boolean {
  try {
    execSync('command -v mihomo', { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

export async function startMihomo(configPath: string, timeout = 2000): Promise<number> {
  ensureBaseDirs();
  stopMihomoIfRunning();

  const stdoutChunks: Buffer[] = [];
  const child = spawn('mihomo', ['-d', paths.configsDir, '-f', configPath], {
    detached: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  });

  const pid = child.pid!;

  // Wait briefly to confirm the process is still alive
  const exited = new Promise<{ code: number | null; log: string }>((resolve) => {
    child.stdout?.on('data', (chunk: Buffer) => {
      stdoutChunks.push(chunk);
    });
    child.on('close', (code) => {
      const log = Buffer.concat(stdoutChunks).toString('utf-8');
      resolve({ code, log });
    });
  });

  const race = Promise.race([
    exited,
    new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), timeout)),
  ]);

  const result = await race;

  if (result !== 'timeout') {
    const lines = result.log.split('\n').filter((l) => l.trim());
    const msg = lines.length > 0 ? lines[lines.length - 1] : `mihomo exited with code ${result.code}`;
    throw new Error(msg);
  }

  // Process is still running – detach and record PID
  child.unref();
  child.stdout?.removeAllListeners('data');
  child.stdout?.destroy();
  fs.writeFileSync(paths.pidFile, String(pid), 'utf-8');

  return pid;
}

export function stopMihomo(): boolean {
  const pid = getPid();
  if (pid === null) {
    return false;
  }

  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    // Process might have already exited
  }

  // Give it a moment to shut down gracefully
  const start = Date.now();
  while (Date.now() - start < 3000) {
    try {
      process.kill(pid, 0);
    } catch {
      // PID no longer exists
      break;
    }
  }

  // Force kill if still alive
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // Already dead
  }

  if (fs.existsSync(paths.pidFile)) {
    fs.unlinkSync(paths.pidFile);
  }

  return true;
}

export function isRunning(): boolean {
  const pid = getPid();
  if (pid === null) {
    return false;
  }

  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function getPid(): number | null {
  if (!fs.existsSync(paths.pidFile)) {
    return null;
  }
  try {
    const raw = fs.readFileSync(paths.pidFile, 'utf-8').trim();
    return parseInt(raw, 10);
  } catch {
    return null;
  }
}

function stopMihomoIfRunning(): void {
  if (isRunning()) {
    stopMihomo();
  }
}

export function getApiPort(configPath: string): number {
  try {
    const content = fs.readFileSync(configPath, 'utf-8');
    const parsed = yaml.load(content) as Record<string, unknown> | null;
    if (parsed && typeof parsed['external-controller'] === 'string') {
      const controller = parsed['external-controller'] as string;
      // Format: "0.0.0.0:9090" or "127.0.0.1:9090"
      const portMatch = controller.match(/:(\d+)$/);
      if (portMatch) {
        return parseInt(portMatch[1], 10);
      }
    }
  } catch {
    // Ignore parse errors
  }
  return 9090; // default mihomo API port
}

export interface ProxyPorts {
  httpPort: number;
  socksPort: number;
}

export function getProxyPorts(configPath: string): ProxyPorts {
  try {
    const content = fs.readFileSync(configPath, 'utf-8');
    const parsed = yaml.load(content) as Record<string, unknown> | null;
    if (parsed) {
      const httpPort =
        (typeof parsed['mixed-port'] === 'number' ? parsed['mixed-port'] : undefined) ??
        (typeof parsed.port === 'number' ? parsed.port : 7890);
      const socksPort =
        typeof parsed['socks-port'] === 'number' ? parsed['socks-port'] : 7891;
      return { httpPort, socksPort };
    }
  } catch {
    // Ignore parse errors
  }
  return { httpPort: 7890, socksPort: 7891 };
}

async function apiCall<T>(
  method: string,
  apiPath: string,
  port: number,
  body?: unknown,
): Promise<T> {
  const url = `http://127.0.0.1:${port}${apiPath}`;
  const options: RequestInit = {
    method,
    headers: { 'Content-Type': 'application/json' },
  };

  if (body !== undefined) {
    options.body = JSON.stringify(body);
  }

  const response = await fetch(url, options);
  if (!response.ok) {
    throw new Error(
      `Mihomo API error: ${response.status} ${response.statusText}`,
    );
  }

  const text = await response.text();
  if (!text) {
    return undefined as T;
  }
  return JSON.parse(text) as T;
}

export interface ProxyInfo {
  name: string;
  type: string;
  now?: string;
  all?: string[];
}

export interface ProxiesResponse {
  proxies: Record<string, ProxyInfo>;
}

export async function getProxies(port?: number): Promise<ProxiesResponse> {
  const apiPort = port ?? (await detectRunningPort());
  return apiCall<ProxiesResponse>('GET', '/proxies', apiPort);
}

export async function switchProxy(
  group: string,
  proxy: string,
  port?: number,
): Promise<void> {
  const apiPort = port ?? (await detectRunningPort());
  await apiCall('PUT', `/proxies/${encodeURIComponent(group)}`, apiPort, {
    name: proxy,
  });
}

async function detectRunningPort(): Promise<number> {
  // Try to find a running mihomo's API port
  // First, try reading from a known config
  // If nothing is running, use default
  return 9090;
}

export interface DelayResult {
  delay: number;
}

export async function testProxyDelay(
  proxyName: string,
  url: string,
  port?: number,
): Promise<DelayResult | null> {
  const apiPort = port ?? (await detectRunningPort());
  const encodedUrl = encodeURIComponent(url);
  const response = await fetch(
    `http://127.0.0.1:${apiPort}/proxies/${encodeURIComponent(proxyName)}/delay?url=${encodedUrl}&timeout=5000`,
  );
  if (!response.ok) {
    return null;
  }
  return response.json() as Promise<DelayResult>;
}

export interface ModeConfig {
  mode: string;
}

export async function getMode(port?: number): Promise<ModeConfig> {
  const apiPort = port ?? (await detectRunningPort());
  return apiCall<ModeConfig>('GET', '/configs', apiPort);
}

export async function setMode(mode: string, port?: number): Promise<void> {
  const apiPort = port ?? (await detectRunningPort());
  await apiCall<ModeConfig>('PUT', '/configs', apiPort, { mode });
}