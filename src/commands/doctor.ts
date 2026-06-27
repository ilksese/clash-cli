import { Command } from 'commander';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import * as yaml from 'js-yaml';
import { paths } from '../lib/paths.js';
import { checkMihomo, isRunning, getPid } from '../lib/mihomo.js';
import { listConfigs, getCurrentConfig, getConfig, getConfigFilePath } from '../lib/config-store.js';

interface Check {
  name: string;
  run: () => Promise<{ status: 'pass' | 'warn' | 'fail'; message: string; tip?: string }>;
}

function checkMihomoPath(): { status: 'pass' | 'warn' | 'fail'; message: string } {
  const found = checkMihomo();
  if (found) {
    const output = execSync('command -v mihomo', { encoding: 'utf-8' }).trim();
    return { status: 'pass', message: `found — ${output}` };
  }
  return { status: 'fail', message: 'not found in PATH' };
}

function checkConfigDir(): { status: 'pass' | 'warn' | 'fail'; message: string; tip?: string } {
  if (fs.existsSync(paths.base)) {
    return { status: 'pass', message: paths.base };
  }
  return {
    status: 'fail',
    message: `${paths.base} does not exist`,
    tip: 'Run "clash-cli config add <url>" or "clash-cli env init" to create it.',
  };
}

function checkGeoIp(): { status: 'pass' | 'warn' | 'fail'; message: string; tip?: string } {
  const required = ['geoip.metadb', 'geosite.dat'];
  const missing = required.filter((f) => !fs.existsSync(`${paths.configsDir}/${f}`));
  if (missing.length === 0) {
    return { status: 'pass', message: 'all files present' };
  }
  const msg = `missing: ${missing.join(', ')}`;
  return {
    status: missing.length === required.length ? 'fail' : 'warn',
    message: msg,
    tip: 'Run "clash-cli env init" to download missing files.',
  };
}

function checkConfigs(): { status: 'pass' | 'warn' | 'fail'; message: string; tip?: string } {
  if (!fs.existsSync(paths.configsFile)) {
    return {
      status: 'fail',
      message: 'configs.json not found',
      tip: 'Add a config with "clash-cli config add <url>".',
    };
  }
  try {
    const raw = fs.readFileSync(paths.configsFile, 'utf-8');
    JSON.parse(raw);
  } catch {
    return {
      status: 'fail',
      message: 'configs.json is corrupted',
      tip: 'Check ~/.config/ryucode/clash-cli/configs.json',
    };
  }
  const configs = listConfigs();
  if (configs.length === 0) {
    return {
      status: 'warn',
      message: 'no configs stored',
      tip: 'Add a config with "clash-cli config add <url>".',
    };
  }
  return { status: 'pass', message: `${configs.length} config${configs.length > 1 ? 's' : ''} stored` };
}

function checkCurrentConfig(): { status: 'pass' | 'warn' | 'fail'; message: string; tip?: string } {
  const current = getCurrentConfig();
  if (!current) {
    return {
      status: 'warn',
      message: 'no current config selected',
      tip: 'Run "clash-cli config use <name>" to select one.',
    };
  }

  const config = getConfig(current.configId);
  if (!config) {
    return {
      status: 'fail',
      message: `"${current.configName}" (ID: ${current.configId}) — not found in config index`,
      tip: 'The config was deleted. Run "clash-cli config list" to see available configs.',
    };
  }

  const configPath = getConfigFilePath(config.fileName);
  if (!fs.existsSync(configPath)) {
    return {
      status: 'fail',
      message: `"${config.name}" — file not found: ${configPath}`,
      tip: 'The config file may have been deleted. Try re-adding it with "clash-cli config add <url>".',
    };
  }

  try {
    const content = fs.readFileSync(configPath, 'utf-8');
    const parsed = yaml.load(content);
    if (parsed === null || typeof parsed !== 'object') {
      return {
        status: 'fail',
        message: `"${config.name}" — invalid YAML`,
        tip: 'The config file may be corrupted. Re-add it with "clash-cli config add <url>".',
      };
    }
  } catch {
    return {
      status: 'fail',
      message: `"${config.name}" — failed to parse YAML`,
      tip: 'The config file may be corrupted. Re-add it with "clash-cli config add <url>".',
    };
  }

  return { status: 'pass', message: `"${config.name}" — ${configPath}` };
}

function checkProxy(): { status: 'pass' | 'warn' | 'fail'; message: string } {
  const running = isRunning();
  if (running) {
    const pid = getPid();
    return { status: 'pass', message: `running (PID: ${pid})` };
  }
  return { status: 'pass', message: 'not running' };
}

function checkFzf(): { status: 'pass' | 'warn' | 'fail'; message: string; tip?: string } {
  try {
    const output = execSync('command -v fzf', { encoding: 'utf-8' }).trim();
    return { status: 'pass', message: `found — ${output}` };
  } catch {
    return {
      status: 'warn',
      message: 'not found',
      tip: 'Install fzf for the "clash-cli switch" command (https://github.com/junegunn/fzf).',
    };
  }
}

function checkProxyEnv(): { status: 'pass' | 'warn' | 'fail'; message: string; tip?: string } {
  const httpProxy = process.env.HTTP_PROXY || process.env.http_proxy;
  const httpsProxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  const allProxy = process.env.ALL_PROXY || process.env.all_proxy;

  if (httpProxy && httpsProxy && allProxy) {
    return { status: 'pass', message: `${httpProxy}` };
  }
  if (!httpProxy && !httpsProxy && !allProxy) {
    return { status: 'fail', message: 'not set', tip: 'Set HTTP_PROXY / HTTPS_PROXY for system proxy. Run "clash-cli env proxy" to generate export commands.' };
  }
  const parts: string[] = [];
  if (!httpProxy) parts.push('HTTP_PROXY');
  if (!httpsProxy) parts.push('HTTPS_PROXY');
  if (!allProxy) parts.push('ALL_PROXY');
  return { status: 'warn', message: `missing: ${parts.join(', ')}`, tip: 'Run "clash-cli env proxy" to generate export commands.' };
}

async function checkApi(): Promise<{ status: 'pass' | 'warn' | 'fail'; message: string; tip?: string }> {
  if (!isRunning()) {
    return { status: 'pass', message: 'skipped (proxy not running)' };
  }
  try {
    const res = await fetch('http://127.0.0.1:9090/version', {
      method: 'GET',
      signal: AbortSignal.timeout(3000),
    });
    if (res.ok) {
      return { status: 'pass', message: 'reachable on port 9090' };
    }
    return { status: 'fail', message: `API returned HTTP ${res.status}` };
  } catch {
    return {
      status: 'fail',
      message: 'unreachable on port 9090',
      tip: 'The proxy PID exists but the API is not responding. Try "clash-cli proxy stop" then "clash-cli proxy start".',
    };
  }
}

export const doctorCmd = new Command('doctor')
  .description('Diagnose and check the clash-cli environment')
  .action(async () => {
    const checks: Check[] = [
      { name: 'mihomo', run: async () => checkMihomoPath() },
      { name: 'Config directory', run: async () => checkConfigDir() },
      { name: 'GeoIP database', run: async () => checkGeoIp() },
      { name: 'Configs', run: async () => checkConfigs() },
      { name: 'Current config', run: async () => checkCurrentConfig() },
      { name: 'Proxy process', run: async () => checkProxy() },
      { name: 'fzf', run: async () => checkFzf() },
      { name: 'Proxy env vars', run: async () => checkProxyEnv() },
      { name: 'API', run: async () => checkApi() },
    ];

    const nameWidth = Math.max(...checks.map((c) => c.name.length));

    console.log(`\n[环境检查] clash-cli Doctor`);
    console.log(`${'═'.repeat(36)}\n`);

    let passed = 0;
    let failed = 0;
    let warned = 0;

    for (const check of checks) {
      const result = await check.run();
      const icon = result.status === 'pass' ? '✅' : result.status === 'warn' ? '⚠️' : '❌';
      const label = `${check.name}:`.padEnd(nameWidth + 2);
      console.log(`  ${icon}  ${label}${result.message}`);
      if (result.tip) {
        console.log(`       💡 ${result.tip}`);
      }
      if (result.status === 'pass') passed++;
      else if (result.status === 'fail') failed++;
      else warned++;
    }

    console.log(`\n  ${passed} passed, ${failed} failed, ${warned} warnings\n`);
  });