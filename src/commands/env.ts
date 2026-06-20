import { Command } from 'commander';
import fs from 'node:fs';
import { paths, ensureBaseDirs } from '../lib/paths.js';

const FILES: { name: string; urlPath: string }[] = [
  { name: 'geoip.metadb', urlPath: 'geoip.metadb' },
  { name: 'geosite.dat', urlPath: 'geosite.dat' },
];

const SOURCES: Record<string, string> = {
  github: 'https://github.com/MetaCubeX/meta-rules-dat/releases/download/latest',
  jsdelivr: 'https://cdn.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@release',
};

export const envCmd = new Command('env')
  .description('Manage clash environment (GeoIP/GeoSite databases)');

envCmd
  .command('init')
  .description('Download GeoIP/GeoSite database files')
  .option(
    '--source <name>',
    'Download source: github (default) or jsdelivr',
    'github',
  )
  .action(async (options: { source: string }) => {
    const source = options.source.toLowerCase();
    const baseUrl = SOURCES[source];
    if (!baseUrl) {
      console.error(`❌ Unknown source "${options.source}". Available: github, jsdelivr`);
      process.exit(1);
    }

    ensureBaseDirs();

    for (const file of FILES) {
      const destPath = `${paths.configsDir}/${file.name}`;

      if (fs.existsSync(destPath)) {
        console.log(`⏭  ${file.name} already exists, skipping`);
        continue;
      }

      const url = `${baseUrl}/${file.urlPath}`;
      process.stdout.write(`⬇  Downloading ${file.name} from ${source} ... `);

      try {
        const response = await fetch(url);
        if (!response.ok) {
          console.error(`failed (HTTP ${response.status})`);
          process.exit(1);
        }

        const buffer = Buffer.from(await response.arrayBuffer());
        fs.writeFileSync(destPath, buffer);
        console.log(`done (${(buffer.length / 1024 / 1024).toFixed(1)} MB)`);
      } catch (err) {
        console.error(`failed`);
        console.error(`   ${err instanceof Error ? err.message : err}`);
        process.exit(1);
      }
    }

    console.log('✅ Environment initialized');
  });