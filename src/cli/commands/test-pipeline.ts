import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { ProjectStore } from '../../storage/project-store.js';
import { StoryPlanner } from '../../story/planner.js';
import { ScenePipelineRunner } from '../../pipeline/scene-pipeline.js';

export interface TestPipelineOptions {
  scenes?: number | string;
  project?: string;
  debug?: boolean;
}

export async function testPipelineCommand(options: TestPipelineOptions = {}): Promise<void> {
  const scenesCount = typeof options.scenes === 'string' ? parseInt(options.scenes, 10) : options.scenes || 2;
  const defaultProjectId = scenesCount === 10 ? 'test-pipeline-10-scenes' : `test-pipeline-${scenesCount}-scenes`;
  const projectId = options.project || defaultProjectId;
  const debug = options.debug ?? false;

  console.log(chalk.bold.cyan('\n🚀 GHIBLI PIPELINE INTEGRATION TEST'));
  console.log(chalk.gray(`Project ID:       ${projectId}`));
  console.log(chalk.gray(`Scenes Target:    ${scenesCount}`));
  console.log(chalk.gray(`Debug Mode:       ${debug ? 'Enabled' : 'Disabled'}\n`));

  const projectStore = new ProjectStore();
  const projDir = projectStore.getProjectDir(projectId);

  // 1. Ensure project and Phase 3 story metadata exist
  if (!fs.existsSync(path.join(projDir, 'story.json'))) {
    console.log(chalk.yellow(`⏳ Seeding test project "${projectId}" with Phase 3 story plan (10 scenes)...`));
    const testTheme = 'Hand-drawn Japanese countryside cottage in gentle summer rain, warm amber window light, soft watercolor textures, cinematic environmental composition.';
    const story = StoryPlanner.planStory(testTheme, { projectId });
    projectStore.saveProjectStory(story);
    console.log(chalk.green(`✓ Test project "${projectId}" initialized with complete 10-scene story plan.`));
  } else {
    console.log(chalk.green(`✓ Existing project and story metadata found at: ${projDir}`));
  }

  // 2. Instantiate and Run Multi-Scene Pipeline Runner
  const runner = new ScenePipelineRunner({
    projectId,
    scenesCount,
    debug,
  });

  const result = await runner.run(scenesCount);

  // 3. Print Final Report
  console.log(chalk.bold.magenta('\n==============================================================='));
  console.log(chalk.bold.magenta('📊 PIPELINE INTEGRATION RUN SUMMARY'));
  console.log(chalk.bold.magenta('==============================================================='));
  console.log(`Status:            ${result.success ? chalk.bold.green('SUCCESS') : chalk.bold.red('FAILED')}`);
  console.log(`Scenes Completed:  ${result.scenesCompleted} / ${result.scenesRequested}`);
  console.log(`Project Directory: ${projDir}\n`);

  result.summaries.forEach((s) => {
    console.log(chalk.bold.cyan(`Scene ${s.sceneNumber}: [${s.status}]`));
    console.log(`  - Image:  ${s.imageValid ? chalk.green('VALID') : chalk.red('INVALID')} (${s.imageSizeMb.toFixed(2)} MB)`);
    console.log(`  - Video:  ${s.videoValid ? chalk.green('VALID') : chalk.red('INVALID')} (${s.videoDurationSec.toFixed(2)}s, ${s.videoSizeMb.toFixed(2)} MB)`);
    console.log(`  - Image Prompt:  "${s.imagePrompt.slice(0, 70)}..."`);
    console.log(`  - Motion Prompt: "${s.motionPrompt.slice(0, 70)}..."\n`);
  });

  if (!result.success) {
    console.error(chalk.bold.red(`❌ Pipeline Run Terminated with Error: ${result.error}`));
    process.exit(1);
  }

  console.log(chalk.bold.green(`🎉 All ${result.scenesCompleted} targeted scenes generated and validated successfully!\n`));
}
