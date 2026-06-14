import { execSync } from 'node:child_process';
import { getProxies, switchProxy } from '../lib/mihomo.js';

interface FzfEntry {
  group: string;
  proxy: string;
  current: string | undefined;
}

async function getSelectorProxies(): Promise<FzfEntry[]> {
  const data = await getProxies();
  const entries: FzfEntry[] = [];

  for (const [name, info] of Object.entries(data.proxies)) {
    if (info.type === 'Selector' && info.all && info.all.length > 0) {
      for (const proxy of info.all) {
        entries.push({
          group: name,
          proxy,
          current: info.now,
        });
      }
    }
  }

  return entries;
}

function launchFzf(entries: FzfEntry[]): string | null {
  // Build lines: "group → proxy" — mark current with a star
  const lines = entries.map((e) => {
    const prefix = e.proxy === e.current ? '★ ' : '  ';
    return `${prefix}${e.group} → ${e.proxy}`;
  });

  const uniqueLines = [...new Set(lines)];

  try {
    const result = execSync('fzf --height=40% --layout=reverse --prompt="Select proxy > "', {
      input: uniqueLines.join('\n'),
      stdio: ['pipe', 'pipe', 'ignore'],
      encoding: 'utf-8',
    });
    return result.trim();
  } catch {
    return null;
  }
}

function parseSelection(
  selected: string,
): { group: string; proxy: string } | null {
  // Format: "  group → proxy" or "★ group → proxy"
  const cleaned = selected.replace(/^[ ★]+/, '');
  const parts = cleaned.split(' → ');
  if (parts.length === 2) {
    return { group: parts[0].trim(), proxy: parts[1].trim() };
  }
  return null;
}

export async function runSwitch(): Promise<void> {
  // Check fzf availability
  try {
    execSync('command -v fzf', { stdio: 'ignore' });
  } catch {
    console.error(
      '❌ fzf is required for the switch command but was not found.',
    );
    console.error('   Install fzf: https://github.com/junegunn/fzf');
    process.exit(1);
  }

  console.log('Fetching proxy nodes...');
  const entries = await getSelectorProxies();

  if (entries.length === 0) {
    console.log('No selector proxies found in the current config.');
    return;
  }

  const selected = launchFzf(entries);
  if (!selected) {
    console.log('No proxy selected.');
    return;
  }

  const parsed = parseSelection(selected);
  if (!parsed) {
    console.error('❌ Failed to parse selection.');
    return;
  }

  console.log(`Switching [${parsed.group}] → ${parsed.proxy} ...`);
  await switchProxy(parsed.group, parsed.proxy);
  console.log(`✅ Switched to: ${parsed.proxy}`);
}