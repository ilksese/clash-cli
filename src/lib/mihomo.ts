import fs from 'node:fs';
import path from 'node:path';
import { spawn, execSync, type ChildProcess } from 'node:child_process';
import { connect } from 'node:net';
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

  // Warn about missing GeoIP database files
  const missingGeo = ['geoip.metadb', 'geosite.dat'].filter(
    (f) => !fs.existsSync(path.join(paths.configsDir, f)),
  );
  if (missingGeo.length > 0) {
    console.warn(
      `⚠️  Missing GeoIP files: ${missingGeo.join(', ')}. Run "clash-cli env init" if mihomo fails.`,
    );
  }

  // Redirect mihomo's stdout/stderr to a log file to prevent SIGPIPE when the CLI exits
  const logFile = path.join(paths.base, 'mihomo.log');
  const logFd = fs.openSync(logFile, 'w');

  const child = spawn('mihomo', ['-d', paths.configsDir, '-f', configPath], {
    detached: true,
    stdio: ['ignore', logFd, logFd],
  });

  fs.closeSync(logFd);
  const pid = child.pid!;

  // Phase 1: Quick process survival check
  const exited = new Promise<{ code: number | null; log: string }>((resolve) => {
    child.on('close', (code) => {
      let mihomoLog = '';
      try {
        mihomoLog = fs.readFileSync(logFile, 'utf-8').trim();
      } catch {
        // Log file might not exist yet
      }
      resolve({ code, log: mihomoLog });
    });
  });

  const quickCheck = await Promise.race([
    exited,
    new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), timeout)),
  ]);

  if (quickCheck !== 'timeout') {
    const lines = quickCheck.log.split('\n').filter((l) => l.trim());
    const lastLine = lines.length > 0 ? lines[lines.length - 1] : '';
    const msg = lastLine || `mihomo exited with code ${quickCheck.code}`;
    throw new Error(msg);
  }

  // Phase 2: API readiness polling
  const apiPort = getApiPort(configPath);
  const pollTimeout = 5000;
  let apiReady = false;
  const pollStart = Date.now();

  while (Date.now() - pollStart < pollTimeout) {
    try {
      const res = await fetch(`http://127.0.0.1:${apiPort}/version`, {
        method: 'GET',
        signal: AbortSignal.timeout(500),
      });
      if (res.ok) {
        apiReady = true;
        break;
      }
    } catch {
      // API not ready yet
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  if (!apiReady) {
    cleanupChild(child);
    let mihomoLog = '';
    try {
      mihomoLog = fs.readFileSync(logFile, 'utf-8').trim();
    } catch {
      // Log file might not exist yet
    }
    const msg = mihomoLog
      ? `mihomo API not ready within ${pollTimeout}ms. log: ${mihomoLog}`
      : `mihomo API not ready within ${pollTimeout}ms on port ${apiPort}. Check config.`;
    throw new Error(msg);
  }

  // Process is running and API is ready – detach and record PID
  child.unref();
  fs.writeFileSync(paths.pidFile, String(pid), 'utf-8');

  return pid;
}

function isMihomoProcess(pid: number): boolean {
  if (process.platform !== 'linux') {
    return true;
  }
  try {
    const cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf-8');
    const args = cmdline.split('\0');
    return args.some((arg) => {
      const name = arg.split('/').pop() || arg;
      return name === 'mihomo';
    });
  } catch {
    return false;
  }
}

export function stopMihomo(): boolean {
  const pid = getPid();
  if (pid === null) {
    return false;
  }

  // Verify PID belongs to mihomo
  if (!isMihomoProcess(pid)) {
    if (fs.existsSync(paths.pidFile)) {
      fs.unlinkSync(paths.pidFile);
    }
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

function cleanupChild(child: ChildProcess): void {
  try {
    child.kill('SIGTERM');
  } catch {
    return;
  }
  const start = Date.now();
  while (Date.now() - start < 2000) {
    try {
      process.kill(child.pid!, 0);
    } catch {
      return;
    }
  }
  try {
    child.kill('SIGKILL');
  } catch {
    // Already dead
  }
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

export const netHelpers = {
  tcpPing(host: string, port: number, timeout = 5000): Promise<number | null> {
    return new Promise((resolve) => {
      const start = Date.now();
      const socket = connect(port, host, () => {
        const latency = Date.now() - start;
        socket.destroy();
        resolve(latency);
      });
      socket.setTimeout(timeout);
      socket.on('timeout', () => {
        socket.destroy();
        resolve(null);
      });
      socket.on('error', () => {
        socket.destroy();
        resolve(null);
      });
    });
  },
};