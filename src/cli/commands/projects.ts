import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { ProjectStore } from '../../storage/project-store.js';
import { ProjectStateManager } from '../../pipeline/project-state.js';

/**
 * Cross-project overview — `pnpm ghibli status <id>` only ever covered one
 * project at a time, which stopped scaling once the shared character/location
 * library made "many small projects reusing one cast" the normal way to work
 * (a daily-short habit can easily produce dozens of project directories).
 * Pure local directory + pipeline-state.json reads, no browser, no credits.
 */
export async function projectsCommand(): Promise<void> {
  const store = new ProjectStore();
  const baseDir = path.resolve(process.cwd(), 'projects');

  if (!fs.existsSync(baseDir)) {
    console.log(chalk.yellow('\nNo projects/ directory yet — run `pnpm ghibli init <id>` to create your first project.\n'));
    return;
  }

  const ids = fs
    .readdirSync(baseDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .filter((id) => store.hasStory(id))
    .sort();

  if (ids.length === 0) {
    console.log(chalk.yellow('\nNo projects with a story.json yet — run `pnpm ghibli init <id>` to create one.\n'));
    return;
  }

  console.log(chalk.bold.cyan(`\n📁 PROJECTS (${ids.length})\n`));

  for (const id of ids) {
    let title = '(no story.json?)';
    let sceneCount = 0;
    try {
      const story = store.getStory(id);
      title = story.title;
      sceneCount = story.scenes.length;
    } catch {
      // leave defaults — an unparseable story.json is still worth listing
    }

    const projDir = store.getProjectDir(id);
    const stateManager = new ProjectStateManager(projDir);
    let sceneSummary = chalk.gray('not compiled yet');
    let filmSummary = '';

    // A stale v1 pipeline-state.json (pre-dating PROJECT_STATE_SCHEMA_VERSION 2
    // — see memory: ghibli-mtiaexfd-90c25b, test-pipeline-*) fails Zod parsing;
    // one unreadable project must not crash the whole listing.
    let state: ReturnType<ProjectStateManager['load']> | undefined;
    if (stateManager.exists()) {
      try {
        state = stateManager.load();
      } catch {
        sceneSummary = chalk.red('unreadable pipeline-state.json (stale schema?)');
      }
    }

    if (state) {
      const completed = Object.values(state.scenes).filter((s) => s.status === 'COMPLETED').length;
      const failed = Object.values(state.scenes).filter((s) => s.status === 'FAILED').length;
      const color = completed === sceneCount && sceneCount > 0 ? chalk.green : failed > 0 ? chalk.red : chalk.yellow;
      sceneSummary = color(`${completed}/${sceneCount} scenes complete`) + (failed > 0 ? chalk.red(`, ${failed} failed`) : '');
      if (state.final?.status === 'COMPOSED') {
        filmSummary = chalk.green('  🎬 film composed');
      }
    }

    console.log(`  ${chalk.bold(id.padEnd(24))} ${chalk.gray(title.padEnd(30))} ${sceneSummary}${filmSummary}`);
  }
  console.log(chalk.gray(`\n  Run \`pnpm ghibli status <id>\` for one project's full detail.\n`));
}
