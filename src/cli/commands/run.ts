import chalk from 'chalk';
import { ProjectStore } from '../../storage/project-store.js';
import { ProjectStateManager } from '../../pipeline/project-state.js';
import { MasterReferenceGenerator } from '../../pipeline/master-reference-generator.js';
import { ScenePipelineRunner } from '../../pipeline/scene-pipeline.js';
import { BrowserManager } from '../../browser/context.js';
import { ensureBrowserSession } from '../../pipeline/browser-session.js';
import { compileOrExit } from '../shared.js';
import { DEFAULT_FLOW_URL } from '../../core/config.js';

export interface RunOptions {
  project: string;
  debug?: boolean;
}

/**
 * Orchestrates compile -> references -> scenes end to end, sharing ONE
 * browser session across the references and scenes phases so the Flow
 * workspace never gets navigated away from and back to more than necessary.
 *
 * Google Flow is only opened if there is actual generation work to do —
 * a fully up-to-date project reports "nothing to do" and never launches a
 * browser.
 */
export async function runCommand(options: RunOptions): Promise<void> {
  const store = new ProjectStore();
  const story = store.getStory(options.project);
  const projDir = store.getProjectDir(options.project);
  const stateManager = new ProjectStateManager(projDir);

  console.log(chalk.bold.magenta('\n==============================================================='));
  console.log(chalk.bold.magenta(`🚀 FULL PRODUCTION RUN: ${options.project}`));
  console.log(chalk.bold.magenta('===============================================================\n'));

  console.log(chalk.bold.cyan('▶ Phase: compile'));
  const compileResult = compileOrExit(store, stateManager, story, options.project);
  console.log(chalk.green(`✓ Compiled ${compileResult.compiledScenes.length} scene(s).\n`));

  const refGenerator = new MasterReferenceGenerator({ projectId: options.project, debug: options.debug });
  const sceneRunner = new ScenePipelineRunner({ projectId: options.project, debug: options.debug });

  const refPlan = refGenerator.planReferences();
  const scenePlan = sceneRunner.planScenes();

  if (refPlan.pending.length === 0 && !scenePlan.needsBrowser) {
    console.log(chalk.bold.green('🎉 Nothing to do — every reference and scene is already up to date. Google Flow was not opened.\n'));
    return;
  }

  const state = stateManager.load();
  const browserManager = new BrowserManager();
  const page = await ensureBrowserSession(browserManager, {
    flowUrl: DEFAULT_FLOW_URL,
    workspaceUrl: state.flowWorkspaceUrl,
    headless: false,
    debug: options.debug ?? false,
  });

  try {
    if (refPlan.pending.length > 0) {
      console.log(chalk.bold.cyan('\n▶ Phase: references'));
      const refResult = await refGenerator.generate({}, page);
      if (!refResult.success) {
        console.error(chalk.bold.red(`\n❌ Reference generation failed: ${refResult.error}`));
        process.exit(1);
      }
    } else {
      console.log(chalk.gray('\n▶ Phase: references — all up to date, skipped'));
    }

    console.log(chalk.bold.cyan('\n▶ Phase: scenes'));
    const sceneResult = await sceneRunner.run({}, page);
    if (!sceneResult.success) {
      console.error(chalk.bold.red(`\n❌ Scene generation failed: ${sceneResult.error}`));
      process.exit(1);
    }

    console.log(chalk.bold.green(`\n🎉 Run complete: ${sceneResult.scenesCompleted}/${sceneResult.scenesRequested.length} scene(s).\n`));
  } finally {
    await browserManager.close();
    console.log(chalk.gray('🔒 Persistent browser session closed.'));
  }
}
