import chalk from 'chalk';
import { ProjectStore } from '../../storage/project-store.js';

export interface InitOptions {
  theme?: string;
}

export async function initCommand(projectId: string, options: InitOptions = {}): Promise<void> {
  const store = new ProjectStore();
  const projDir = store.scaffoldProject(projectId);

  console.log(chalk.bold.cyan('\n🎬 Ghibli Video Production — Project Scaffold'));
  console.log(chalk.gray(`Project ID: ${projectId}`));
  console.log(chalk.gray(`Directory:  ${projDir}`));
  if (options.theme) {
    console.log(chalk.gray(`Theme brief: "${options.theme}"`));
  }

  if (store.hasStory(projectId)) {
    console.log(chalk.yellow('\n⚠️  story.json already exists — scaffold left untouched, nothing overwritten.\n'));
    return;
  }

  console.log(chalk.green('\n✓ Directory structure created:'));
  console.log(chalk.gray(`  ${projDir}/characters/`));
  console.log(chalk.gray(`  ${projDir}/locations/`));
  console.log(chalk.gray(`  ${projDir}/scenes/`));
  console.log(chalk.gray(`  ${projDir}/logs/`));
  console.log(chalk.gray(`  ${projDir}/audio/    (reserved for a future phase)`));
  console.log(chalk.gray(`  ${projDir}/final/    (reserved for a future phase)`));

  console.log(chalk.bold.yellow(`\n📝 Next step: author ${projDir}/story.json`));
  console.log(chalk.white('It must validate against StorySchema in src/core/types.ts — characters[] and'));
  console.log(chalk.white('locations[] with full canonical descriptions, scenes[] (sequential sceneNumbers'));
  console.log(chalk.white('from 1) each with a camera block and a full transition chain (previousSceneEnding /'));
  console.log(chalk.white('currentSceneOpening / currentSceneAction / currentSceneEnding / nextSceneTransition).'));
  console.log(chalk.white('No baked imagePrompt/videoPrompt/reference paths — those are compiled fresh.'));
  console.log(chalk.cyan(`\n  pnpm ghibli validate ${projectId}`));
  console.log(chalk.cyan(`  pnpm ghibli compile ${projectId}\n`));
}
