import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const CLASH_DIR =
  process.env.CLASH_CLI_HOME ||
  path.join(os.homedir(), '.config', 'ryucode', 'clash-cli');

export const paths = {
  base: CLASH_DIR,
  configsFile: path.join(CLASH_DIR, 'configs.json'),
  configsDir: path.join(CLASH_DIR, 'configs'),
  pidFile: path.join(CLASH_DIR, 'pid'),
  currentFile: path.join(CLASH_DIR, 'current.json'),
  testDomainsFile: path.join(CLASH_DIR, 'test-domains.json'),
};

export function ensureDir(dir: string): void {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function ensureBaseDirs(): void {
  ensureDir(paths.base);
  ensureDir(paths.configsDir);
}