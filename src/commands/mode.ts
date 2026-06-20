import { Command } from 'commander';
import readline from 'node:readline';
import { getMode, setMode } from '../lib/mihomo.js';

const MODES = ['rule', 'global', 'direct'] as const;
const MODE_LABELS: Record<string, string> = {
  rule: '规则模式',
  global: '全局模式',
  direct: '直连模式',
};

async function runModeInteractive(): Promise<void> {
  let current: string;
  try {
    const config = await getMode();
    current = config.mode;
  } catch {
    console.error('❌ Failed to get current mode. Is the proxy running?');
    process.exit(1);
  }

  console.log(`Current mode: ${current}`);
  console.log('');
  console.log('Select outbound mode:');
  MODES.forEach((m, i) => {
    const mark = m === current ? ' *' : '  ';
    console.log(`  ${i + 1}) ${m} (${MODE_LABELS[m]})${mark}`);
  });
  console.log('');

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  // Prevent readline from exiting on Ctrl+C
  rl.on('SIGINT', () => {
    console.log('\n⚠️  Cancelled.');
    rl.close();
    process.exit(0);
  });

  const answer = await new Promise<string>((resolve) => {
    rl.question(
      'Enter number (1-3, or press Ctrl+C to cancel): ',
      (input) => {
        resolve(input.trim());
      },
    );
  });

  rl.close();

  if (!answer) {
    console.log('⚠️  Cancelled.');
    process.exit(0);
  }

  const num = parseInt(answer, 10);
  if (isNaN(num) || num < 1 || num > MODES.length) {
    console.log(`❌ Invalid input. Enter a number between 1 and ${MODES.length}.`);
    process.exit(1);
  }

  const mode = MODES[num - 1];
  if (mode === current) {
    console.log(`⚠️  Already in ${mode} mode.`);
    process.exit(0);
  }

  await setMode(mode);
  console.log(`✅ Mode switched to: ${mode} (${MODE_LABELS[mode]})`);
  process.exit(0);
}

export const modeCmd = new Command('mode')
  .description('Switch outbound mode (rule / global / direct)')
  .argument('[mode]', 'rule, global, or direct')
  .action(async (modeArg?: string) => {
    if (modeArg) {
      const mode = modeArg.toLowerCase();
      if (!(MODES as readonly string[]).includes(mode)) {
        console.error(`❌ Unknown mode "${modeArg}". Available: ${MODES.join(', ')}`);
        process.exit(1);
      }

      try {
        const config = await getMode();
        if (config.mode === mode) {
          console.log(`⚠️  Already in ${mode} mode.`);
          process.exit(0);
        }
        await setMode(mode);
        console.log(`✅ Mode switched to: ${mode} (${MODE_LABELS[mode]})`);
      } catch (err) {
        console.error(`❌ Failed to switch mode: ${err instanceof Error ? err.message : String(err)}`);
        process.exit(1);
      }
      return;
    }

    // No argument → interactive
    await runModeInteractive();
  });