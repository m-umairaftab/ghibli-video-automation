import chalk from 'chalk';
import { ProjectStore } from '../../storage/project-store.js';
import { ProjectStateManager } from '../../pipeline/project-state.js';
import { MasterReferenceGenerator } from '../../pipeline/master-reference-generator.js';
import { ScenePipelineRunner } from '../../pipeline/scene-pipeline.js';
import { FilmComposer } from '../../compose/composer.js';
import { BrowserManager } from '../../browser/context.js';
import { ensureBrowserSession } from '../../pipeline/browser-session.js';
import { compileOrExit, resolveBrowserEngine, resolveVideoTimeoutMs } from '../shared.js';
import { DEFAULT_FLOW_URL } from '../../core/config.js';

export interface RunOptions {
  project: string;
  debug?: boolean;
  skipCompose?: boolean;
  browser?: string;
  videoTimeout?: string;
}

/**
 * Orchestrates compile -> references -> scenes -> compose end to end.
 *
 * The references + scenes phases share ONE browser session so the Flow
 * workspace is never navigated away from and back more than necessary. The
 * compose phase is pure local FFmpeg — no browser, no generation credits — and
 * runs after the browser is closed, assembling the final film from the scene
 * clips that just finished.
 *
 * Google Flow is only opened when there is real generation work to do. A
 * project whose references + scenes are all current but whose compose config
 * (or a scene clip) changed still gets its final film rebuilt here, without a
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

  const browserEngine = resolveBrowserEngine(options.browser);
  const refGenerator = new MasterReferenceGenerator({ projectId: options.project, debug: options.debug, browserEngine });
  const sceneRunner = new ScenePipelineRunner({
    projectId: options.project,
    debug: options.debug,
    browserEngine,
    videoTimeoutMs: resolveVideoTimeoutMs(options.videoTimeout),
  });
  const composer = new FilmComposer({ projectId: options.project });

  // Shared/recurring characters AND locations (see SharedCharacterLibrary /
  // SharedLocationLibrary) first — pure local file copy, no browser, no
  // credits. Must happen before the browser-need decision below, or a
  // project whose only pending reference work is shared entities would open
  // Flow for nothing.
  const sharedCharSync = refGenerator.syncSharedCharacters();
  for (const r of sharedCharSync) {
    if (r.status === 'SYNCED') console.log(chalk.cyan(`👨‍👩‍👧‍👦 Shared character "${r.name}" synced from shared-characters/.`));
    if (r.status === 'FAILED') {
      console.error(chalk.bold.red(`❌ Failed to sync shared character "${r.name}": ${r.error}`));
      process.exit(1);
    }
  }
  const sharedLocSync = refGenerator.syncSharedLocations();
  for (const r of sharedLocSync) {
    if (r.status === 'SYNCED') console.log(chalk.cyan(`🏠 Shared location "${r.name}" synced from shared-locations/.`));
    if (r.status === 'FAILED') {
      console.error(chalk.bold.red(`❌ Failed to sync shared location "${r.name}": ${r.error}`));
      process.exit(1);
    }
  }

  const refPlan = refGenerator.planReferences();
  const scenePlan = sceneRunner.planScenes();
  const browserWorkNeeded = refPlan.pending.length > 0 || scenePlan.needsBrowser;

  // When browser work is queued, scene state will change under us, so the
  // compose decision is only meaningful *after* that runs (composePhase
  // re-plans). Only pre-check compose when nothing else is pending.
  if (!browserWorkNeeded) {
    if (options.skipCompose) {
      console.log(
        chalk.bold.green('🎉 References + scenes are already up to date. Google Flow was not opened.') +
          chalk.gray('\n   Compose skipped (--skip-compose).\n')
      );
      return;
    }
    const composeMode = composer.getComposeMode();
    const anyComposeNeeded =
      composeMode === 'per-scene'
        ? composer.planComposeScenes().scenes.some((s) => s.needsCompose)
        : composer.planCompose().needsCompose;
    if (!anyComposeNeeded) {
      console.log(
        chalk.bold.green(
          '🎉 Nothing to do — every reference, scene and final video are already up to date. Google Flow was not opened.\n'
        )
      );
      return;
    }
    console.log(chalk.gray('▶ Phases: references + scenes — all up to date, Google Flow not opened.'));
  } else {
    const state = stateManager.load();
    const browserManager = new BrowserManager(undefined, browserEngine);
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
      console.log(chalk.bold.green(`\n✓ Scenes: ${sceneResult.scenesCompleted}/${sceneResult.scenesRequested.length} complete.`));
    } finally {
      await browserManager.close();
      console.log(chalk.gray('🔒 Persistent browser session closed.'));
    }
  }

  if (options.skipCompose) {
    console.log(chalk.gray('\n▶ Phase: compose — skipped (--skip-compose). Run `pnpm ghibli compose --project ' + options.project + '` when ready.\n'));
    console.log(chalk.bold.green('🎉 Run complete.\n'));
    return;
  }

  console.log(chalk.bold.cyan('\n▶ Phase: compose  (local FFmpeg — no browser, no credits)'));
  await composePhase(composer);
  console.log(chalk.bold.green('\n🎉 Run complete.\n'));
}

/**
 * Assemble the final video(s) from the just-finished scene clips. Non-fatal
 * for environmental reasons (no FFmpeg) or not-ready reasons (blockers) —
 * the expensive generation already succeeded; only a genuine FFmpeg failure
 * exits non-zero. Branches on `story.config.compose.mode`: `'joined'` (the
 * original behavior) assembles one `final/film.mp4`; `'per-scene'` composes
 * each scene independently to its own `final/scene-<NN>.mp4`.
 */
async function composePhase(composer: FilmComposer): Promise<void> {
  if (composer.getComposeMode() === 'per-scene') {
    await composeScenesPhase(composer);
    return;
  }

  const { plan, needsCompose, ffmpegMissing } = composer.planCompose();

  if (ffmpegMissing) {
    console.log(
      chalk.yellow('⚠️  Skipped — ffmpeg / ffprobe not on PATH.') +
        chalk.gray('\n   Scenes are done. Install FFmpeg (`brew install ffmpeg`), then run `pnpm ghibli compose --project <id>`.')
    );
    return;
  }

  if (plan.blockers.length > 0) {
    console.log(chalk.yellow(`⚠️  Skipped — ${plan.blockers.length} blocker(s):`));
    plan.blockers.forEach((b) => console.log(chalk.yellow(`   - ${b}`)));
    return;
  }

  plan.warnings.forEach((w) => console.log(chalk.yellow(`⚠️  ${w}`)));

  if (!needsCompose) {
    console.log(chalk.green('✓ Final film already up to date.'));
    return;
  }

  const result = await composer.compose();
  (result.warnings ?? []).forEach((w) => console.log(chalk.yellow(`⚠️  ${w}`)));
  if (!result.success) {
    console.error(chalk.bold.red(`\n❌ Compose failed: ${result.error ?? (result.blockers ?? []).join('; ')}`));
    process.exit(1);
  }

  const mb = result.sizeBytes ? (result.sizeBytes / 1024 / 1024).toFixed(1) : '?';
  console.log(chalk.bold.green(`✓ Final film: ${result.outputPath}`));
  console.log(chalk.gray(`   ${result.durationSeconds?.toFixed(2)}s · ${result.width}x${result.height} · ${mb} MB`));
}

async function composeScenesPhase(composer: FilmComposer): Promise<void> {
  const { ffmpegMissing, scenes } = composer.planComposeScenes();

  if (ffmpegMissing) {
    console.log(
      chalk.yellow('⚠️  Skipped — ffmpeg / ffprobe not on PATH.') +
        chalk.gray('\n   Scenes are done. Install FFmpeg (`brew install ffmpeg`), then run `pnpm ghibli compose --project <id>`.')
    );
    return;
  }

  const toRun = scenes.filter((s) => s.needsCompose);
  if (toRun.length === 0) {
    console.log(chalk.green('✓ Every scene\'s final video is already up to date.'));
    return;
  }

  const { results } = await composer.composeScenes({ only: toRun.map((s) => s.sceneNumber) });
  let anySucceeded = false;
  for (const r of results) {
    (r.warnings ?? []).forEach((w) => console.log(chalk.yellow(`⚠️  Scene ${r.sceneNumber}: ${w}`)));
    if (!r.success) {
      console.log(chalk.yellow(`⚠️  Scene ${r.sceneNumber} not composed: ${r.error ?? (r.blockers ?? []).join('; ')}`));
      continue;
    }
    anySucceeded = true;
    const mb = r.sizeBytes ? (r.sizeBytes / 1024 / 1024).toFixed(1) : '?';
    console.log(chalk.bold.green(`✓ Scene ${r.sceneNumber}: ${r.outputPath}`));
    console.log(chalk.gray(`   ${r.durationSeconds?.toFixed(2)}s · ${r.width}x${r.height} · ${mb} MB`));
  }
  if (!anySucceeded) {
    console.error(chalk.bold.red('\n❌ No scene composed successfully.'));
    process.exit(1);
  }
}
