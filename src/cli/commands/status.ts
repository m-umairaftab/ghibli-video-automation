import chalk from 'chalk';
import { ProjectStore } from '../../storage/project-store.js';
import { ProjectStateManager } from '../../pipeline/project-state.js';

function statusColor(status: string) {
  if (status === 'GENERATED' || status === 'COMPLETED') return chalk.bold.green(status);
  if (status === 'STALE' || status === 'FAILED') return chalk.bold.red(status);
  if (status.includes('GENERATING')) return chalk.yellow(status);
  return chalk.gray(status);
}

export async function statusCommand(projectId: string): Promise<void> {
  const store = new ProjectStore();
  const projDir = store.getProjectDir(projectId);
  const stateManager = new ProjectStateManager(projDir);

  if (!stateManager.exists()) {
    console.log(chalk.yellow(`\nNo pipeline-state.json yet for "${projectId}" — run \`pnpm ghibli compile ${projectId}\` first.\n`));
    return;
  }

  const state = stateManager.load();

  console.log(chalk.bold.cyan(`\n📋 STATUS: ${projectId}`));
  console.log(chalk.gray(`Flow workspace: ${state.flowWorkspaceUrl || '(none yet — created on first references/scenes run)'}`));
  console.log(chalk.gray(`Updated: ${state.updatedAt}\n`));

  console.log(chalk.bold('Characters:'));
  for (const [id, s] of Object.entries(state.characters)) {
    console.log(`  ${id.padEnd(24)} ${statusColor(s.status)}${s.error ? chalk.red(`  (${s.error})`) : ''}`);
  }

  console.log(chalk.bold('\nLocations:'));
  for (const [id, s] of Object.entries(state.locations)) {
    console.log(`  ${id.padEnd(24)} ${statusColor(s.status)}${s.error ? chalk.red(`  (${s.error})`) : ''}`);
  }

  console.log(chalk.bold('\nScenes:'));
  const sceneNumbers = Object.keys(state.scenes).map(Number).sort((a, b) => a - b);
  for (const n of sceneNumbers) {
    const s = state.scenes[String(n)];
    console.log(`  Scene ${String(n).padStart(2, '0')}                  ${statusColor(s.status)}${s.error ? chalk.red(`  (${s.error})`) : ''}`);
  }

  console.log(chalk.bold('\nFinal film:'));
  if (state.final) {
    const f = state.final;
    const dims = f.width && f.height ? ` ${f.width}x${f.height}` : '';
    const dur = f.durationSeconds ? ` ${f.durationSeconds.toFixed(1)}s` : '';
    console.log(`  film.mp4                 ${statusColor(f.status)}${chalk.gray(dims + dur)}${f.error ? chalk.red(`  (${f.error})`) : ''}`);
  } else {
    console.log(chalk.gray('  (not composed yet — run `pnpm ghibli compose <id>` once every scene is COMPLETED)'));
  }
  console.log();
}
