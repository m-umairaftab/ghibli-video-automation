import chalk from 'chalk';
import * as path from 'path';
import { FilmComposer } from '../../compose/composer.js';

export interface ComposeCommandOptions {
  project: string;
  force?: boolean;
  dryRun?: boolean;
  only?: string;
}

/**
 * Assemble the final film from the per-scene clips. Local FFmpeg only — no
 * browser, no Google Flow, no generation credits. Every scene must already be
 * COMPLETED (run `scenes` / `run` first).
 *
 * `story.config.compose.mode: 'per-scene'` projects (e.g. a recurring "daily
 * joke" anthology) branch to `composePerScene` instead — each scene composes
 * independently to its own `final/scene-<NN>.mp4`, never joined into one film.
 */
export async function composeCommand(options: ComposeCommandOptions): Promise<void> {
  const composer = new FilmComposer({ projectId: options.project });

  if (composer.getComposeMode() === 'per-scene') {
    await composePerScene(composer, options);
    return;
  }

  console.log(chalk.bold.cyan(`\n🎞️  Compose final film: ${options.project}`));

  const { plan, needsCompose, ffmpegMissing } = composer.planCompose();

  if (ffmpegMissing) {
    console.error(
      chalk.bold.red('\n❌ ffmpeg / ffprobe not found on PATH.') +
        chalk.gray('\n   Install FFmpeg (e.g. `brew install ffmpeg`) — compose is a local join and needs it.\n')
    );
    process.exit(1);
  }

  const c = plan.resolved;
  const audioBits = [
    c.audioNormalize ? `${c.audioTargetLufs} LUFS${c.audioTwoPass ? ' (2-pass)' : ''}` : 'as-is',
    plan.dialogue.length > 0 ? `dialogue×${plan.dialogue.length}` : null,
    plan.music ? `music ${plan.music.gainDb}dB${plan.music.duck ? ' ducked' : ''}` : null,
  ].filter(Boolean);
  console.log(
    chalk.gray(
      `   ${plan.clips.length} scene(s) · ${c.width}x${c.height} @ ${c.fps}fps · ` +
        `${c.transition}${c.transition !== 'cut' ? ` ${c.transitionSeconds}s` : ''} · ` +
        `grade:${c.grade} · grain:${c.grain} · audio: ${audioBits.join(', ')}`
    )
  );
  console.log(chalk.gray(`   ~${plan.expectedDurationSeconds.toFixed(1)}s final runtime`));
  plan.warnings.forEach((w) => console.log(chalk.yellow(`   ⚠️  ${w}`)));

  if (plan.blockers.length > 0) {
    console.error(chalk.bold.red(`\n❌ Cannot compose yet — ${plan.blockers.length} blocker(s):`));
    plan.blockers.forEach((b) => console.error(chalk.red(`   - ${b}`)));
    console.log();
    process.exit(1);
  }

  if (options.dryRun) {
    const result = await composer.compose({ dryRun: true });
    console.log(chalk.bold.yellow('\n🧪 Dry run — the following would be executed, nothing was written:\n'));
    console.log(chalk.gray(`   (cwd: ${result.cwd})`));
    console.log(`   ${quoteCommand(result.command ?? [])}\n`);
    return;
  }

  if (!needsCompose && !options.force) {
    console.log(
      chalk.bold.green('\n✅ Final film is already up to date — nothing to rebuild.') +
        chalk.gray('  (use --force to rebuild anyway)\n')
    );
    return;
  }

  console.log(chalk.cyan('\n▶ Running FFmpeg…'));
  const result = await composer.compose({ force: options.force });
  (result.warnings ?? []).forEach((w) => console.log(chalk.yellow(`   ⚠️  ${w}`)));

  if (!result.success) {
    if (result.blockers?.length) {
      console.error(chalk.bold.red(`\n❌ Cannot compose yet:`));
      result.blockers.forEach((b) => console.error(chalk.red(`   - ${b}`)));
    } else {
      console.error(chalk.bold.red(`\n❌ Compose failed: ${result.error}`));
    }
    console.log();
    process.exit(1);
  }

  const rel = result.outputPath ? path.relative(process.cwd(), result.outputPath) : '(unknown)';
  const mb = result.sizeBytes ? (result.sizeBytes / 1024 / 1024).toFixed(1) : '?';
  console.log(chalk.bold.green(`\n✅ Final film written: ${rel}`));
  console.log(
    chalk.gray(
      `   ${result.durationSeconds?.toFixed(2)}s · ${result.width}x${result.height} · ${mb} MB\n`
    )
  );
}

/** Render an argv as a copy-pasteable shell command. */
function quoteCommand(argv: string[]): string {
  return argv
    .map((a) => (/[^\w@%+=:,./-]/.test(a) ? `'${a.replace(/'/g, `'\\''`)}'` : a))
    .join(' ');
}

/** `mode: 'per-scene'` compose — each scene assembles independently, no join between scenes. */
async function composePerScene(composer: FilmComposer, options: ComposeCommandOptions): Promise<void> {
  const only = options.only ? options.only.split(',').map((s) => parseInt(s.trim(), 10)) : undefined;

  console.log(chalk.bold.cyan(`\n🎞️  Compose (per-scene): ${options.project}`));

  const { ffmpegMissing, scenes } = composer.planComposeScenes({ only });
  if (ffmpegMissing) {
    console.error(
      chalk.bold.red('\n❌ ffmpeg / ffprobe not found on PATH.') +
        chalk.gray('\n   Install FFmpeg (e.g. `brew install ffmpeg`) — compose is a local join and needs it.\n')
    );
    process.exit(1);
  }

  if (scenes.length === 0) {
    console.log(chalk.gray('   No COMPLETED scenes to compose yet.\n'));
    return;
  }

  const toRun = scenes.filter((s) => s.needsCompose || options.force || options.dryRun);
  if (toRun.length === 0) {
    console.log(chalk.bold.green(`\n✅ All ${scenes.length} scene(s) already up to date — nothing to rebuild.\n`));
    return;
  }

  let anySucceeded = false;
  let anyAttempted = false;
  for (const { sceneNumber, plan } of toRun) {
    anyAttempted = true;
    plan.warnings.forEach((w) => console.log(chalk.yellow(`   ⚠️  Scene ${sceneNumber}: ${w}`)));
    if (plan.blockers.length > 0) {
      console.error(chalk.red(`   ❌ Scene ${sceneNumber}: blocked —`));
      plan.blockers.forEach((b) => console.error(chalk.red(`      - ${b}`)));
      continue;
    }

    if (options.dryRun) {
      const result = await composer.composeScenes({ only: [sceneNumber], dryRun: true });
      const r = result.results[0];
      console.log(chalk.bold.yellow(`\n🧪 Scene ${sceneNumber} dry run (cwd: ${r.cwd}):`));
      console.log(`   ${quoteCommand(r.command ?? [])}\n`);
      continue;
    }

    console.log(chalk.cyan(`\n▶ Scene ${sceneNumber}: running FFmpeg…`));
    const result = await composer.composeScenes({ only: [sceneNumber], force: options.force });
    const r = result.results[0];
    (r.warnings ?? []).forEach((w) => console.log(chalk.yellow(`   ⚠️  ${w}`)));
    if (!r.success) {
      console.error(chalk.bold.red(`   ❌ Scene ${sceneNumber} failed: ${r.error ?? (r.blockers ?? []).join('; ')}`));
      continue;
    }
    anySucceeded = true;
    const rel = r.outputPath ? path.relative(process.cwd(), r.outputPath) : '(unknown)';
    const mb = r.sizeBytes ? (r.sizeBytes / 1024 / 1024).toFixed(1) : '?';
    console.log(chalk.bold.green(`   ✅ ${rel}`) + chalk.gray(`  ${r.durationSeconds?.toFixed(2)}s · ${r.width}x${r.height} · ${mb} MB`));
  }

  console.log();
  if (anyAttempted && !anySucceeded && !options.dryRun) {
    process.exit(1);
  }
}
