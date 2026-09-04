import chalk from 'chalk';
import { MasterReferenceGenerator } from '../../pipeline/master-reference-generator.js';
import { resolveBrowserEngine } from '../shared.js';

export interface ReferencesOptions {
  project: string;
  only?: string;
  force?: boolean;
  debug?: boolean;
  browser?: string;
}

export async function referencesCommand(options: ReferencesOptions): Promise<void> {
  const generator = new MasterReferenceGenerator({
    projectId: options.project,
    debug: options.debug,
    browserEngine: resolveBrowserEngine(options.browser),
  });
  const result = await generator.generate({
    only: options.only ? options.only.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
    force: options.force,
  });

  console.log(chalk.bold.magenta('\n==============================================================='));
  console.log(chalk.bold.magenta('📊 MASTER REFERENCE REPORT'));
  console.log(chalk.bold.magenta('===============================================================\n'));

  result.items.forEach((item) => {
    const color = item.status === 'GENERATED' ? chalk.bold.green : item.status === 'SKIPPED' ? chalk.cyan : chalk.red;
    console.log(`${color(`[${item.status}]`)} ${item.type.toUpperCase()}: ${item.name} (${item.id})`);
    if (item.error) console.log(`  Error: ${chalk.red(item.error)}`);
  });

  if (!result.success) {
    console.error(chalk.bold.red(`\n❌ Reference generation failed: ${result.error}`));
    process.exit(1);
  }

  if (result.scenesMarkedStale && result.scenesMarkedStale.length > 0) {
    console.log(
      chalk.yellow(
        `\n⚠️  Scene(s) ${result.scenesMarkedStale.join(', ')} were marked STALE (a reference they depend on changed).\n` +
          `   Run \`pnpm ghibli scenes --project ${options.project}\` to update just those.`
      )
    );
  }

  console.log(chalk.bold.green('\n🎉 References up to date.\n'));
}
