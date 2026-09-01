import chalk from 'chalk';
import { StoryPlanner } from '../../story/planner.js';
import { ProjectStore } from '../../storage/project-store.js';

export async function createProjectCommand(promptText: string, options: { id?: string } = {}) {
  if (!promptText || promptText.trim().length === 0) {
    console.error(chalk.red('Error: Please provide a story theme or prompt.'));
    process.exit(1);
  }

  console.log(chalk.cyan('\n🎬 Ghibli Video Production System — Phase 3 Story Generator'));
  console.log(chalk.gray(`Input Theme: "${promptText}"\n`));

  console.log(chalk.yellow('⏳ 1/4 Planning 10-scene narrative arc & pacing...'));
  const story = StoryPlanner.planStory(promptText, { projectId: options.id });

  console.log(chalk.yellow(`⏳ 2/4 Registered ${story.characters.length} characters and ${story.locations.length} locations.`));
  console.log(chalk.yellow('⏳ 3/4 Compiling deterministic Flow image and video prompts for all 10 scenes...'));

  const store = new ProjectStore();
  const projDir = store.saveProjectStory(story);

  console.log(chalk.green('\n✅ Project Storyboard & Prompts Generated Successfully!'));
  console.log(chalk.bold(`📁 Project Directory: ${chalk.white(projDir)}`));
  console.log(chalk.bold(`🆔 Project ID:        ${chalk.magenta(story.id)}`));
  console.log(chalk.bold(`📖 Title:             ${chalk.white(story.title)}`));
  console.log(chalk.bold(`⏱️  Target Duration:   ${chalk.white(`${story.totalDurationSeconds}s (${story.scenes.length} scenes × ${story.config.targetSceneDurationSeconds}s)`)}`));

  console.log('\n' + chalk.blue('--- Generated Scene Outline ---'));
  story.scenes.forEach((s) => {
    const aerialBadge = s.isAerial ? chalk.bgBlue.black(' AERIAL ') : '';
    const dialogueBadge = s.dialogue ? chalk.bgMagenta.black(' DIALOGUE ') : '';
    console.log(
      ` ${chalk.bold(`[Scene ${String(s.sceneNumber).padStart(2, '0')}]`)} ${chalk.cyan(s.phase.padEnd(30))} ${aerialBadge} ${dialogueBadge}`
    );
    if (s.dialogue) {
      console.log(`    💬 ${chalk.italic(`"${s.dialogue.text}"`)}`);
    }
  });

  console.log(chalk.gray('\n[Phase 3 Complete: Metadata & prompts saved. Google Flow automation paused as intended.]\n'));
}
