import { Command } from 'commander';
import {
  getConfig,
  getCurrentConfig,
  setCurrentConfig,
  getConfigFilePath,
} from '../lib/config-store.js';
import { isRunning, getPid, getMode, getProxies, startMihomo, stopMihomo } from '../lib/mihomo.js';

export const proxyCmd = new Command('proxy')
  .description('Manage mihomo proxy process');

proxyCmd
  .command('start [nameOrId]')
  .alias('on')
  .description('Start the mihomo proxy with a config (or the last-used one)')
  .action(async (nameOrId?: string) => {
    let config;

    if (nameOrId) {
      const numId = parseInt(nameOrId, 10);
      const idOrName = isNaN(numId) ? nameOrId : numId;
      config = getConfig(idOrName);
      if (!config) {
        console.error(`❌ Config "${nameOrId}" not found.`);
        process.exit(1);
      }
      setCurrentConfig(config.id, config.name);
    } else {
      const current = getCurrentConfig();
      if (!current) {
        console.error(
          '❌ No previous config found. Specify a config name or ID, or use "clash-cli config use <name>" first.',
        );
        process.exit(1);
      }
      config = getConfig(current.configId);
      if (!config) {
        console.error(
          '❌ Previously used config no longer exists. Please use "clash-cli config use <name>".',
        );
        process.exit(1);
      }
    }

    if (isRunning()) {
      console.log('⚠️  Proxy is already running. Stopping first...');
      stopMihomo();
    }

    const configPath = getConfigFilePath(config.fileName);
    try {
      const pid = await startMihomo(configPath);
      const mode = await getMode();
      console.log(`✅ Proxy started with config: ${config.name}`);
      console.log(`   PID:   ${pid}`);
      console.log(`   Mode:  ${mode.mode}`);
      console.log(`   Config: ${configPath}`);
      console.log(`   💡 Run "eval "$(clash-cli env proxy)"" to enable proxy in this terminal.`);
    } catch (err) {
      console.error(`❌ Failed to start proxy: ${err instanceof Error ? err.message : err}`);
      process.exit(1);
    }
  });

proxyCmd
  .command('status')
  .description('Show proxy process status')
  .action(async () => {
    const running = isRunning();
    const current = getCurrentConfig();

    if (running) {
      const pid = getPid();
      console.log('✅ Proxy is running');
      console.log(`   PID:    ${pid}`);

      try {
        const data = await getProxies();
        const globalProxy = data.proxies['GLOBAL'];
        if (globalProxy?.now) {
          const mainGroup = data.proxies[globalProxy.now];
          if (mainGroup?.now) {
            console.log(`   Node:   ${mainGroup.now}`);
          }
        }
      } catch {
        // API unavailable, skip node info
      }
    } else {
      console.log('⚠️  Proxy is not running');
    }

    if (current) {
      console.log(`   Config: ${current.configName} (ID: ${current.configId})`);
    }
  });

proxyCmd
  .command('stop')
  .alias('off')
  .description('Stop the mihomo proxy process')
  .action(() => {
    if (!isRunning()) {
      console.log('⚠️  Proxy is not running.');
      return;
    }

    const stopped = stopMihomo();
    if (stopped) {
      console.log('✅ Proxy stopped.');
    } else {
      console.log('⚠️  Unable to stop proxy. It may have already exited.');
    }
  });