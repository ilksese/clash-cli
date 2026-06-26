import { Command } from 'commander';
import {
  listConfigs,
  addConfig,
  updateConfig,
  deleteConfig,
  getConfig,
  getCurrentConfig,
  setCurrentConfig,
  getConfigFilePath,
} from '../lib/config-store.js';
import { isRunning, stopMihomo, startMihomo } from '../lib/mihomo.js';

export const configCmd = new Command('config')
  .description('Manage clash subscription configs');

configCmd
  .command('list')
  .description('List all configs')
  .action(() => {
    const configs = listConfigs();
    if (configs.length === 0) {
      console.log('No configs found. Use "clash-cli config add <url>" to add one.');
      return;
    }

    console.log('ID  Name          URL                          FileName');
    console.log('─'.repeat(70));
    for (const c of configs) {
      console.log(
        `${String(c.id).padEnd(4)}${c.name.padEnd(14)}${c.url.padEnd(30)}${c.fileName}`,
      );
    }
  });

configCmd
  .command('add <url>')
  .description('Add a new subscription config from URL')
  .action(async (url: string) => {
    try {
      const entry = await addConfig(url);
      console.log(`✅ Config added:`);
      console.log(`   ID:       ${entry.id}`);
      console.log(`   Name:     ${entry.name}`);
      console.log(`   FileName: ${entry.fileName}`);
      console.log(`   URL:      ${entry.url}`);
    } catch (err) {
      console.error(
        `❌ Failed to add config: ${err instanceof Error ? err.message : err}`,
      );
      process.exit(1);
    }
  });

configCmd
  .command('delete <id>')
  .description('Delete a config by ID')
  .action((id: string) => {
    const numId = parseInt(id, 10);
    if (isNaN(numId)) {
      console.error('❌ Invalid config ID. Must be a number.');
      process.exit(1);
    }

    const removed = deleteConfig(numId);
    if (!removed) {
      console.error(`❌ Config with ID ${numId} not found.`);
      process.exit(1);
    }

    console.log(`✅ Deleted config: ${removed.name} (${removed.fileName})`);
  });

configCmd
  .command('use <nameOrId>')
  .description('Switch to a config by name or ID')
  .action(async (nameOrId: string) => {
    const numId = parseInt(nameOrId, 10);
    const idOrName = isNaN(numId) ? nameOrId : numId;
    const config = getConfig(idOrName);

    if (!config) {
      console.error(`❌ Config "${nameOrId}" not found.`);
      process.exit(1);
    }

    setCurrentConfig(config.id, config.name);
    console.log(`✅ Switched to config: ${config.name} (ID: ${config.id})`);

    // If proxy is running, restart with new config
    if (isRunning()) {
      const configPath = getConfigFilePath(config.fileName);
      stopMihomo();
      try {
        const pid = await startMihomo(configPath);
        console.log(`🔄 Restarted proxy with new config (PID: ${pid})`);
      } catch (err) {
        console.error(`❌ Failed to restart proxy: ${err instanceof Error ? err.message : err}`);
      }
    }
  });

configCmd
  .command('update [nameOrId]')
  .description('Update config(s) — re-download from subscription URL')
  .action(async (nameOrId?: string) => {
    if (nameOrId) {
      const numId = parseInt(nameOrId, 10);
      const idOrName = isNaN(numId) ? nameOrId : numId;
      try {
        const config = await updateConfig(idOrName);
        console.log(`✅ Updated config: ${config.name} (ID: ${config.id})`);
        const current = getCurrentConfig();
        if (current && current.configId === config.id && isRunning()) {
          const configPath = getConfigFilePath(config.fileName);
          stopMihomo();
          try {
            const pid = await startMihomo(configPath);
            console.log(`🔄 Restarted proxy with updated config (PID: ${pid})`);
          } catch (err) {
            console.error(`❌ Failed to restart proxy: ${err instanceof Error ? err.message : err}`);
          }
        }
      } catch (err) {
        console.error(`❌ Failed to update config: ${err instanceof Error ? err.message : err}`);
        process.exit(1);
      }
      return;
    }

    const configs = listConfigs();
    if (configs.length === 0) {
      console.log('No configs to update. Use "clash-cli config add <url>" first.');
      return;
    }

    console.log('Updating all configs...\n');
    let updated = 0;
    let failed = 0;
    let currentUpdated = false;

    for (const c of configs) {
      process.stdout.write(`  ${c.name} (ID: ${c.id}) ... `);
      try {
        await updateConfig(c.id);
        console.log('✅');
        updated++;
        const current = getCurrentConfig();
        if (current && current.configId === c.id) {
          currentUpdated = true;
        }
      } catch (err) {
        console.log(`❌ ${err instanceof Error ? err.message : err}`);
        failed++;
      }
    }

    console.log(`\nDone: ${updated} updated, ${failed} failed`);

    if (currentUpdated && isRunning()) {
      const current = getCurrentConfig()!;
      const config = getConfig(current.configId);
      if (config) {
        const configPath = getConfigFilePath(config.fileName);
        stopMihomo();
        try {
          const pid = await startMihomo(configPath);
          console.log(`🔄 Restarted proxy with updated config (PID: ${pid})`);
        } catch (err) {
          console.error(`❌ Failed to restart proxy: ${err instanceof Error ? err.message : err}`);
        }
      }
    }
  });