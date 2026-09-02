import chalk from 'chalk';
import { ProjectStore } from '../../storage/project-store.js';
import { ProjectStateManager } from '../../pipeline/project-state.js';
import { compileOrExit } from '../shared.js';

export async function compileCommand(projectId: string): Promise<void> {
  const store = new ProjectStore();
  const story = store.getStory(projectId);
  const projDir = store.getProjectDir(projectId);
  const stateManager = new ProjectStateManager(projDir);

  console.log(chalk.bold.cyan(`\n⚙️  Compiling "${projectId}"`));

  const result = compileOrExit(store, stateManager, story, projectId);
  if (result.lint.warnings.length > 0) {
    console.log(chalk.yellow(`\n⚠️  ${result.lint.warnings.length} warning(s):`));
    result.lint.warnings.forEach((w) => console.log(chalk.yellow(`   - ${w}`)));
  }

  const { characters, locations, scenes, scenesAffectedByReferenceChange } = result.statePlan;
  const newChars = characters.filter((c) => c.nextStatus === 'PENDING');
  const staleChars = characters.filter((c) => c.nextStatus === 'STALE');
  const newLocs = locations.filter((l) => l.nextStatus === 'PENDING');
  const staleLocs = locations.filter((l) => l.nextStatus === 'STALE');
  const newScenes = scenes.filter((s) => s.nextStatus === 'PLANNED');
  const staleScenes = scenes.filter((s) => s.nextStatus === 'STALE');

  console.log(chalk.bold.green(`\n✅ Compiled ${result.compiledScenes.length} scene prompt(s).`));
  if (newChars.length) console.log(chalk.cyan(`  New characters pending reference generation: ${newChars.map((c) => c.id).join(', ')}`));
  if (staleChars.length) console.log(chalk.yellow(`  Characters whose definition changed (reference now STALE): ${staleChars.map((c) => c.id).join(', ')}`));
  if (newLocs.length) console.log(chalk.cyan(`  New locations pending reference generation: ${newLocs.map((l) => l.id).join(', ')}`));
  if (staleLocs.length) console.log(chalk.yellow(`  Locations whose definition changed (reference now STALE): ${staleLocs.map((l) => l.id).join(', ')}`));
  if (newScenes.length) console.log(chalk.cyan(`  New scenes planned: ${newScenes.map((s) => s.sceneNumber).join(', ')}`));
  if (staleScenes.length) console.log(chalk.yellow(`  Scenes whose own content changed (now STALE): ${staleScenes.map((s) => s.sceneNumber).join(', ')}`));
  if (scenesAffectedByReferenceChange.length) {
    console.log(chalk.yellow(`  Scenes depending on a changed/new reference: ${scenesAffectedByReferenceChange.join(', ')} — regenerate that reference before generating them.`));
  }
  if (!newChars.length && !staleChars.length && !newLocs.length && !staleLocs.length && !newScenes.length && !staleScenes.length) {
    console.log(chalk.gray('  Nothing changed since the last compile.'));
  }
  console.log();
}
