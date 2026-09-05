import chalk from 'chalk';
import { ScenePipelineRunner } from '../../pipeline/scene-pipeline.js';
import { resolveBrowserEngine, resolveVideoTimeoutMs } from '../shared.js';

export interface ScenesOptions {
  project: string;
  only?: string;
  from?: string;
  force?: boolean;
  debug?: boolean;
  browser?: string;
  videoTimeout?: string;
}

export async function scenesCommand(options: ScenesOptions): Promise<void> {
  const runner = new ScenePipelineRunner({
    projectId: options.project,
    debug: options.debug,
    browserEngine: resolveBrowserEngine(options.browser),
    videoTimeoutMs: resolveVideoTimeoutMs(options.videoTimeout),
  });

  let result;
  try {
    result = await runner.run({
      only: options.only ? options.only.split(',').map((s) => parseInt(s.trim(), 10)) : undefined,
      from: options.from ? parseInt(options.from, 10) : undefined,
      force: options.force,
    });
  } catch (err: any) {
    console.error(chalk.bold.red(`\n❌ ${err.message}`));
    process.exit(1);
  }

  console.log(chalk.bold.magenta('\n==============================================================='));
  console.log(chalk.bold.magenta('📊 SCENE GENERATION REPORT'));
  console.log(chalk.bold.magenta('===============================================================\n'));

  result.summaries.forEach((s) => {
    console.log(chalk.bold.cyan(`Scene ${s.sceneNumber}: [${s.status}]`));
    console.log(`  Image: ${s.imageValid ? chalk.green('VALID') : chalk.red('INVALID')} (${s.imageSizeMb.toFixed(2)} MB)`);
    console.log(`  Video: ${s.videoValid ? chalk.green('VALID') : chalk.red('INVALID')} (${s.videoDurationSec.toFixed(2)}s, ${s.videoSizeMb.toFixed(2)} MB)`);
  });

  if (!result.success) {
    console.error(chalk.bold.red(`\n❌ Scene generation failed: ${result.error}`));
    process.exit(1);
  }

  console.log(chalk.bold.green(`\n🎉 ${result.scenesCompleted}/${result.scenesRequested.length} scene(s) completed.\n`));
}
