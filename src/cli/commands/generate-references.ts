import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { ProjectStore } from '../../storage/project-store.js';
import { StoryPlanner } from '../../story/planner.js';
import { MasterReferenceGenerator } from '../../pipeline/master-reference-generator.js';

export interface GenerateReferencesOptions {
  project?: string;
  debug?: boolean;
}

export async function generateReferencesCommand(options: GenerateReferencesOptions = {}): Promise<void> {
  const projectId = options.project || 'test-pipeline-3-scenes';
  const debug = options.debug ?? false;

  console.log(chalk.bold.cyan('\n🎨 GHIBLI MASTER REFERENCE GENERATION'));
  console.log(chalk.gray(`Project ID:       ${projectId}`));
  console.log(chalk.gray(`Debug Mode:       ${debug ? 'Enabled' : 'Disabled'}\n`));

  const projectStore = new ProjectStore();
  const projDir = projectStore.getProjectDir(projectId);

  // 1. Ensure project and Phase 3 story metadata exist
  if (!fs.existsSync(path.join(projDir, 'story.json'))) {
    console.log(chalk.yellow(`⏳ Initializing project "${projectId}" with 10-scene story plan...`));
    const testTheme = 'Hand-drawn Japanese countryside cottage in gentle summer rain, warm amber window light, soft watercolor textures, cinematic environmental composition.';
    const story = StoryPlanner.planStory(testTheme, { projectId });
    projectStore.saveProjectStory(story);
    console.log(chalk.green(`✓ Project "${projectId}" initialized.`));
  }

  // 2. Instantiate and run MasterReferenceGenerator
  const generator = new MasterReferenceGenerator({
    projectId,
    debug,
  });

  const result = await generator.generateAll();

  // 3. Report
  console.log(chalk.bold.magenta('\n==============================================================='));
  console.log(chalk.bold.magenta('📊 MASTER REFERENCE GENERATION REPORT'));
  console.log(chalk.bold.magenta('==============================================================='));
  console.log(`Status:            ${result.success ? chalk.bold.green('SUCCESS') : chalk.bold.red('FAILED')}`);
  console.log(`Total References:  ${result.totalReferences}`);
  console.log(`Newly Generated:   ${result.generatedCount}`);
  console.log(`Skipped (Valid):   ${result.skippedCount}`);
  console.log(`Project Directory: ${projDir}\n`);

  result.items.forEach((item) => {
    const statusColor = item.status === 'GENERATED' ? chalk.bold.green : item.status === 'SKIPPED' ? chalk.cyan : chalk.red;
    console.log(`${statusColor(`[${item.status}]`)} ${item.type.toUpperCase()}: ${item.name} (${item.id})`);
    console.log(`  - File:       ${item.path}`);
    console.log(`  - Valid:      ${item.valid ? chalk.green('YES') : chalk.red('NO')}`);
    console.log(`  - Size:       ${(item.sizeBytes / 1024).toFixed(1)} KB`);
    if (item.width && item.height) {
      console.log(`  - Resolution: ${item.width}x${item.height}`);
    }
    if (item.error) {
      console.log(`  - Error:      ${chalk.red(item.error)}`);
    }
    console.log('');
  });

  if (!result.success) {
    console.error(chalk.bold.red(`❌ Reference generation failed: ${result.error}`));
    process.exit(1);
  }

  console.log(chalk.bold.green(`🎉 All ${result.totalReferences} master reference images validated successfully!\n`));
}
