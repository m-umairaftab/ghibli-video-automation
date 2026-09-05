import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { ProjectStore } from '../../storage/project-store.js';
import { ProjectStateManager } from '../../pipeline/project-state.js';
import { MediaValidator } from '../../pipeline/validator.js';
import { FlowImageGenerator } from '../../flow/image-generator.js';
import { DEFAULT_VIDEO_DURATION_TOLERANCE_S } from '../../core/config.js';

export interface ImportVideoOptions {
  project: string;
  file?: string;
}

/**
 * Registers a scene video that was downloaded by hand from Flow's own UI
 * instead of extracted by the automation — the practical fallback when
 * Flow's server-side render queue runs far longer than any single `pnpm
 * ghibli run` invocation can block for (observed: 2+ hours during high
 * demand, vs. the 600s poll window). Never triggers a new generation; only
 * validates + registers a file that already exists, exactly the way a
 * successful automated generation would register it.
 */
export async function importVideoCommand(sceneNumberArg: string, options: ImportVideoOptions): Promise<void> {
  const sceneNumber = parseInt(sceneNumberArg, 10);
  if (!Number.isFinite(sceneNumber) || sceneNumber <= 0) {
    console.error(chalk.bold.red(`\n❌ Invalid scene number: "${sceneNumberArg}"`));
    process.exit(1);
  }

  const store = new ProjectStore();
  const story = store.getStory(options.project);
  const scene = story.scenes.find((s) => s.sceneNumber === sceneNumber);
  if (!scene) {
    console.error(chalk.bold.red(`\n❌ Scene ${sceneNumber} not found in story.json for "${options.project}".`));
    process.exit(1);
  }

  const projDir = store.getProjectDir(options.project);
  const sceneDir = store.sceneDir(options.project, sceneNumber);
  const targetPath = path.join(sceneDir, 'video.mp4');
  const sourcePath = options.file ? path.resolve(options.file) : targetPath;

  if (!fs.existsSync(sourcePath)) {
    console.error(
      chalk.bold.red(
        `\n❌ No file found at ${sourcePath}.\n` +
          `   Download the video from Flow's own UI and either save it directly to\n` +
          `   ${targetPath}, or pass --file <path> to point at wherever you saved it.`
      )
    );
    process.exit(1);
  }

  if (sourcePath !== targetPath) {
    fs.mkdirSync(sceneDir, { recursive: true });
    fs.copyFileSync(sourcePath, targetPath);
    console.log(chalk.gray(`Copied ${sourcePath} -> ${targetPath}`));
  }

  const check = MediaValidator.validateVideo(targetPath, scene.durationSeconds, DEFAULT_VIDEO_DURATION_TOLERANCE_S);
  if (!check.valid) {
    console.error(chalk.bold.red(`\n❌ ${targetPath} failed validation: ${check.error}`));
    process.exit(1);
  }

  // Same duplicate guard the automated path applies to scene images — catches
  // an accidental re-download of the wrong scene's clip.
  const newHash = FlowImageGenerator.getHash(targetPath);
  const scenesRoot = store.scenesDir(options.project);
  for (const entry of fs.readdirSync(scenesRoot)) {
    if (entry === `scene-${String(sceneNumber).padStart(2, '0')}`) continue;
    const otherVideo = path.join(scenesRoot, entry, 'video.mp4');
    if (fs.existsSync(otherVideo) && FlowImageGenerator.getHash(otherVideo) === newHash) {
      console.error(
        chalk.bold.red(
          `\n❌ ${targetPath} is byte-identical to ${otherVideo} — looks like the wrong scene's video was downloaded. Not registering it.`
        )
      );
      process.exit(1);
    }
  }

  const stateManager = new ProjectStateManager(projDir);
  stateManager.updateScene(sceneNumber, {
    status: 'COMPLETED',
    videoPath: path.relative(projDir, targetPath),
    completedAt: new Date().toISOString(),
    error: undefined,
    // The clip is in hand — drop the resume point, exactly as the automated
    // path does on success. Left behind, it would send a later re-run of this
    // scene diffing the canvas for a queued render that has already landed.
    pendingVideoBaseline: undefined,
    videoRequestedAt: undefined,
  });

  console.log(
    chalk.bold.green(
      `\n✅ Scene ${sceneNumber} video registered: ${(check.sizeBytes / 1024 / 1024).toFixed(2)} MB, ${check.durationSeconds?.toFixed(2)}s.`
    )
  );
  console.log(chalk.gray(`   pipeline-state.json: scene ${sceneNumber} -> COMPLETED.\n`));
}
