import fs from 'node:fs';
import path from 'node:path';
import * as yaml from 'js-yaml';
import { paths, ensureBaseDirs } from './paths.js';

export interface ClashConfig {
  id: number;
  name: string;
  url: string;
  fileName: string;
  createdAt: string;
  updatedAt?: string;
}

interface CurrentConfig {
  configId: number;
  configName: string;
}

function readConfigs(): ClashConfig[] {
  ensureBaseDirs();
  if (!fs.existsSync(paths.configsFile)) {
    return [];
  }
  try {
    const raw = fs.readFileSync(paths.configsFile, 'utf-8');
    return JSON.parse(raw) as ClashConfig[];
  } catch {
    return [];
  }
}

function writeConfigs(configs: ClashConfig[]): void {
  ensureBaseDirs();
  fs.writeFileSync(paths.configsFile, JSON.stringify(configs, null, 2), 'utf-8');
}

function extractNameFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const basename = path.basename(parsed.pathname) || 'config';
    const ext = path.extname(basename);
    const stem = ext ? basename.slice(0, -ext.length) : basename;
    return stem || 'config';
  } catch {
    return 'config';
  }
}

function isYamlValid(content: string): boolean {
  try {
    const parsed = yaml.load(content);
    return parsed !== null && typeof parsed === 'object';
  } catch {
    return false;
  }
}

export function listConfigs(): ClashConfig[] {
  return readConfigs();
}

export async function addConfig(url: string): Promise<ClashConfig> {
  ensureBaseDirs();

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to download config: HTTP ${response.status} ${response.statusText}`);
  }

  const content = await response.text();
  if (!isYamlValid(content)) {
    throw new Error('Downloaded content is not valid YAML');
  }

  const configs = readConfigs();
  const maxId = configs.reduce((max, c) => Math.max(max, c.id), 0);
  const id = maxId + 1;
  const name = extractNameFromUrl(url);
  const fileName = `${name}.yaml`;

  // Handle duplicate names
  const existingNames = new Set(configs.map((c) => c.fileName));
  let finalFileName = fileName;
  let counter = 1;
  while (existingNames.has(finalFileName)) {
    finalFileName = `${name}-${counter}.yaml`;
    counter++;
  }

  const destPath = path.join(paths.configsDir, finalFileName);
  fs.writeFileSync(destPath, content, 'utf-8');

  const entry: ClashConfig = {
    id,
    name,
    url,
    fileName: finalFileName,
    createdAt: new Date().toISOString(),
  };

  configs.push(entry);
  writeConfigs(configs);

  return entry;
}

export async function updateConfig(idOrName: number | string): Promise<ClashConfig> {
  ensureBaseDirs();

  const config = getConfig(idOrName);
  if (!config) {
    throw new Error(`Config "${idOrName}" not found.`);
  }

  const response = await fetch(config.url, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) {
    throw new Error(`Failed to download config: HTTP ${response.status} ${response.statusText}`);
  }

  const content = await response.text();
  if (!isYamlValid(content)) {
    throw new Error('Downloaded content is not valid YAML');
  }

  const destPath = path.join(paths.configsDir, config.fileName);
  fs.writeFileSync(destPath, content, 'utf-8');

  const configs = readConfigs();
  const idx = configs.findIndex((c) => c.id === config.id);
  if (idx !== -1) {
    configs[idx].updatedAt = new Date().toISOString();
    writeConfigs(configs);
  }

  return { ...configs[idx] };
}

export function deleteConfig(id: number): ClashConfig | null {
  const configs = readConfigs();
  const idx = configs.findIndex((c) => c.id === id);
  if (idx === -1) {
    return null;
  }

  const removed = configs.splice(idx, 1)[0];
  writeConfigs(configs);

  const filePath = path.join(paths.configsDir, removed.fileName);
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }

  // Clear current if matches
  const current = getCurrentConfig();
  if (current && current.configId === id) {
    clearCurrentConfig();
  }

  return removed;
}

export function getConfig(idOrName: number | string): ClashConfig | undefined {
  const configs = readConfigs();
  if (typeof idOrName === 'number') {
    return configs.find((c) => c.id === idOrName);
  }
  // Match by name or fileName (without extension)
  const lower = idOrName.toLowerCase();
  return configs.find(
    (c) =>
      c.name.toLowerCase() === lower ||
      c.fileName.toLowerCase() === lower ||
      c.fileName.toLowerCase() === `${lower}.yaml`,
  );
}

export function getCurrentConfig(): CurrentConfig | null {
  ensureBaseDirs();
  if (!fs.existsSync(paths.currentFile)) {
    return null;
  }
  try {
    const raw = fs.readFileSync(paths.currentFile, 'utf-8');
    return JSON.parse(raw) as CurrentConfig;
  } catch {
    return null;
  }
}

export function setCurrentConfig(configId: number, configName: string): void {
  ensureBaseDirs();
  fs.writeFileSync(
    paths.currentFile,
    JSON.stringify({ configId, configName }, null, 2),
    'utf-8',
  );
}

export function clearCurrentConfig(): void {
  if (fs.existsSync(paths.currentFile)) {
    fs.unlinkSync(paths.currentFile);
  }
}

export function getConfigFilePath(fileName: string): string {
  return path.join(paths.configsDir, fileName);
}

export const configHelpers = {
  getCurrentConfigPath(): string | null {
    const current = getCurrentConfig();
    if (!current) return null;
    const config = getConfig(current.configId);
    if (!config) return null;
    return getConfigFilePath(config.fileName);
  },
};