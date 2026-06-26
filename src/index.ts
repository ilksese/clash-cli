#!/usr/bin/env node
import { Command } from 'commander';
import { checkMihomo } from './lib/mihomo.js';
import { checkNodesCmd } from './commands/check-nodes.js';
import { configCmd } from './commands/config.js';
import { doctorCmd } from './commands/doctor.js';
import { envCmd } from './commands/env.js';
import { modeCmd } from './commands/mode.js';
import { proxyCmd } from './commands/proxy.js';
import { runSwitch } from './commands/switch.js';
import { testCmd } from './commands/test.js';

const program = new Command();

program
  .name('clash-cli')
  .description('Manage clash subscriptions and mihomo proxy')
  .version('1.0.0');

// Pre-action hook: verify mihomo is installed (skip for 'doctor')
program.hook('preAction', (_thisCommand, actionCommand) => {
  if (actionCommand.name() === 'doctor') return;
  if (!checkMihomo()) {
    console.error('❌ mihomo is not installed or not found in PATH.');
    console.error('   Please install mihomo first: https://github.com/MetaCubeX/mihomo');
    process.exit(1);
  }
});

// Register sub-commands
program.addCommand(configCmd);
program.addCommand(checkNodesCmd);
program.addCommand(doctorCmd);
program.addCommand(envCmd);
program.addCommand(modeCmd);
program.addCommand(proxyCmd);
program.addCommand(testCmd);

// Standalone switch command
program
  .command('switch')
  .description(
    'Select and switch to a proxy node using fzf (requires fzf installed)',
  )
  .action(() => {
    runSwitch().catch((err: unknown) => {
      console.error(
        `❌ Error: ${err instanceof Error ? err.message : String(err)}`,
      );
      process.exit(1);
    });
  });

program.parse();