import chalk from 'chalk';
import * as path from 'path';
import { FilmComposer } from '../../compose/composer.js';

export interface ComposeCommandOptions {
  project: string;
  force?: boolean;
  dryRun?: boolean;
}

/**
 * Assemble the final film from the per-scene clips. Local FFmpeg only — no
 * browser, no Google Flow, no generation credits. Every scene must already be
 * COMPLETED (run `scenes` / `run` first).
 */
export async function composeCommand(options: ComposeCommandOptions): Promise<void> {
  const composer = new FilmComposer({ projectId: options.project });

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
