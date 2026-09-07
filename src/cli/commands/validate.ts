import chalk from 'chalk';
import { ProjectStore } from '../../storage/project-store.js';
import { StoryCompiler } from '../../story/compiler.js';
import { resolveSharedEntityDrift } from '../shared.js';
import { Story } from '../../core/types.js';

export async function validateCommand(projectId: string): Promise<void> {
  const store = new ProjectStore();

  let story: Story;
  try {
    story = store.getStory(projectId);
  } catch (err: any) {
    console.error(chalk.bold.red(`\n❌ story.json for "${projectId}" failed to load/validate:`));
    console.error(chalk.red(err.message));
    process.exit(1);
  }

  console.log(chalk.bold.cyan(`\n🔍 Validating "${projectId}"`));
  console.log(chalk.gray(`Characters: ${story.characters.length}  Locations: ${story.locations.length}  Scenes: ${story.scenes.length}\n`));

  const { errors, warnings: lintWarnings } = StoryCompiler.lint(story);
  const warnings = [...lintWarnings, ...resolveSharedEntityDrift(story)];

  if (warnings.length > 0) {
    console.log(chalk.yellow(`⚠️  ${warnings.length} warning(s):`));
    warnings.forEach((w) => console.log(chalk.yellow(`   - ${w}`)));
  }

  if (errors.length > 0) {
    console.log(chalk.bold.red(`\n❌ ${errors.length} error(s):`));
    errors.forEach((e) => console.log(chalk.red(`   - ${e}`)));
    process.exit(1);
  }

  console.log(chalk.bold.green('\n✅ story.json is structurally valid.\n'));
}
