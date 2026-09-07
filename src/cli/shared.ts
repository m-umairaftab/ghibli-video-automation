import chalk from 'chalk';
import { ProjectStore } from '../storage/project-store.js';
import { ProjectStateManager } from '../pipeline/project-state.js';
import { StoryCompiler, CompileResult } from '../story/compiler.js';
import { applyCompileResult } from '../pipeline/apply-compile.js';
import { MasterReferenceGenerator } from '../pipeline/master-reference-generator.js';
import { SharedCharacterLibrary } from '../storage/shared-character-library.js';
import { SharedLocationLibrary } from '../storage/shared-location-library.js';
import { Character, Location, Story } from '../core/types.js';
import { BrowserEngine } from '../browser/context.js';

/**
 * Validates the `-b, --browser <engine>` CLI flag shared by every
 * browser-touching command. 'chrome' drives the real, system-installed
 * Chrome; 'safari' drives Playwright's bundled WebKit build (Safari's
 * rendering engine — not the actual Safari.app; see src/browser/context.ts).
 */
export function resolveBrowserEngine(value: string | undefined): BrowserEngine {
  if (!value || value === 'chrome') return 'chrome';
  if (value === 'safari') return 'safari';
  console.error(chalk.bold.red(`\n❌ Invalid --browser value "${value}". Must be "chrome" or "safari".`));
  process.exit(1);
}

/**
 * Reads shared-characters/shared-locations from disk and returns the
 * subset relevant to this story (only ids the story actually uses), for
 * `StoryCompiler.lintSharedEntityDrift` — kept out of compiler.ts so that
 * file stays filesystem-free and unit-testable without mocks, per this
 * project's testing conventions (see CLAUDE.md "Testing conventions").
 */
export function resolveSharedEntityDrift(story: Story): string[] {
  const sharedCharacters = new SharedCharacterLibrary();
  const sharedLocations = new SharedLocationLibrary();

  const charDefs = new Map<string, Character>();
  for (const c of story.characters) {
    if (sharedCharacters.has(c.id)) charDefs.set(c.id, sharedCharacters.getDefinition(c.id));
  }
  const locDefs = new Map<string, Location>();
  for (const l of story.locations) {
    if (sharedLocations.has(l.id)) locDefs.set(l.id, sharedLocations.getDefinition(l.id));
  }

  return StoryCompiler.lintSharedEntityDrift(story, charDefs, locDefs);
}

/**
 * Shared "compile story.json, print+exit(1) on lint errors, else apply the
 * result" sequence used by every CLI command that needs an up-to-date
 * compiled state before doing anything else (`compile`, `run`, `character`,
 * `location`). Previously hand-copied four times with already-diverging
 * error-message wording. `ScenePipelineRunner.run()` has its own equivalent
 * check but deliberately throws instead of exiting (it's a library method
 * used by tests too, not a CLI entry point), so it doesn't use this helper.
 */
export function compileOrExit(store: ProjectStore, stateManager: ProjectStateManager, story: Story, projectId: string): CompileResult {
  const state = stateManager.initOrLoad(projectId);
  const result = StoryCompiler.compile(story, state);
  result.lint.warnings.push(...resolveSharedEntityDrift(story));

  if (result.lint.errors.length > 0) {
    console.error(chalk.bold.red(`\n❌ story.json has lint errors — run \`pnpm ghibli validate ${projectId}\` for details:`));
    result.lint.errors.forEach((e) => console.error(chalk.red(`   - ${e}`)));
    process.exit(1);
  }

  applyCompileResult(store, stateManager, story, result);
  return result;
}

export type EntityKind = 'character' | 'location';

export interface EntitySyncOptions {
  project: string;
  force?: boolean;
  debug?: boolean;
  browser?: string;
}

/**
 * Shared implementation behind both `character <id>` and `location <id>`:
 * after editing story.json to add/change one entity, recompile and
 * regenerate just that entity's reference. characterSyncCommand/
 * locationSyncCommand are thin one-line wrappers around this.
 */
export async function entitySyncCommand(kind: EntityKind, id: string, options: EntitySyncOptions): Promise<void> {
  const label = kind === 'character' ? 'Character' : 'Location';
  const store = new ProjectStore();
  const story = store.getStory(options.project);
  const exists = kind === 'character' ? story.characters.some((c) => c.id === id) : story.locations.some((l) => l.id === id);
  if (!exists) {
    console.error(chalk.bold.red(`\n❌ ${label} "${id}" not found in story.json for "${options.project}".`));
    process.exit(1);
  }

  const projDir = store.getProjectDir(options.project);
  const stateManager = new ProjectStateManager(projDir);
  compileOrExit(store, stateManager, story, options.project);

  const generator = new MasterReferenceGenerator({
    projectId: options.project,
    debug: options.debug,
    browserEngine: resolveBrowserEngine(options.browser),
  });
  const result = await generator.generate({ only: [id], force: options.force });

  if (!result.success) {
    console.error(chalk.bold.red(`\n❌ Failed to sync ${kind} "${id}": ${result.error}`));
    process.exit(1);
  }

  const staled = result.scenesMarkedStale ?? [];
  console.log(chalk.bold.green(`\n✅ ${label} "${id}" reference is up to date.`));
  if (staled.length > 0) {
    console.log(
      chalk.yellow(
        `   Scene(s) ${staled.join(', ')} depend on it and are now marked STALE.\n` +
          `   Run \`pnpm ghibli scenes --project ${options.project}\` to regenerate just those (no --force needed).`
      )
    );
  } else {
    console.log(chalk.gray('   No already-generated scenes depend on it.'));
  }
  console.log();
}

/**
 * `--video-timeout <seconds>` → milliseconds. Flow's render queue routinely
 * outlasts the default wait, so this is the knob for "let one scene wait
 * longer before the run moves on". A timed-out scene is no longer a lost
 * render — the request is recorded and collected for free on the next run —
 * so the only cost of a bigger number is wall-clock patience.
 */
export function resolveVideoTimeoutMs(value?: string): number | undefined {
  if (value === undefined) return undefined;
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new Error(`--video-timeout must be a positive number of seconds (got "${value}").`);
  }
  return Math.round(seconds * 1000);
}
