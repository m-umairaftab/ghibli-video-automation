import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { BrowserManager, BrowserEngine } from '../browser/context.js';
import { FlowImageGenerator } from '../flow/image-generator.js';
import { FlowVideoGenerator } from '../flow/video-generator.js';
import { ProjectStore } from '../storage/project-store.js';
import { MediaValidator } from './validator.js';
import { ProjectState, ProjectStateManager } from './project-state.js';
import { StoryCompiler } from '../story/compiler.js';
import { applyCompileResult } from './apply-compile.js';
import { ensureBrowserSession, resetWorkspaceForNext } from './browser-session.js';
import { Scene, Story } from '../core/types.js';
import { FlowGenerationTimeoutError } from '../flow/errors.js';
import {
  DEFAULT_FLOW_URL,
  DEFAULT_IMAGE_TIMEOUT_MS,
  DEFAULT_VIDEO_TIMEOUT_MS,
  DEFAULT_VIDEO_DURATION_TOLERANCE_S,
} from '../core/config.js';
import {
  resolveTargetSceneNumbers,
  findUngeneratedReferences,
  sceneImageNeedsRegeneration,
  sceneVideoNeedsRegeneration,
  sceneNeedsBrowser,
  poisonedScenes,
  MAX_SCENE_ATTEMPTS,
} from './planning.js';

export interface ScenePipelineOptions {
  projectId: string;
  /** Override the `projects/` base directory (tests point this at a temp dir). */
  projectsDir?: string;
  profileDir?: string;
  browserEngine?: BrowserEngine;
  flowUrl?: string;
  headless?: boolean;
  debug?: boolean;
  /**
   * How long to keep waiting for one scene's clip before giving up on it.
   * Defaults to DEFAULT_VIDEO_TIMEOUT_MS. Raising it is safe: a run that times
   * out no longer loses the render (the queued request is recorded and the
   * next run downloads it for free), so this only trades wall-clock patience.
   */
  videoTimeoutMs?: number;
}

export interface ScenesRunOptions {
  /** Restrict to these exact scene numbers. */
  only?: number[];
  /** Run every scene numbered >= this. */
  from?: number;
  /** Regenerate even if valid media already exists. */
  force?: boolean;
}

export interface SceneSummary {
  sceneNumber: number;
  status: string;
  imageValid: boolean;
  imageSizeMb: number;
  videoValid: boolean;
  videoSizeMb: number;
  videoDurationSec: number;
  referenceImagesCount: number;
}

export interface ScenesRunResult {
  success: boolean;
  projectId: string;
  scenesRequested: number[];
  scenesCompleted: number;
  summaries: SceneSummary[];
  error?: string;
}

/**
 * Generates scene keyframe images and image-to-video clips. Hard-gates on
 * every required character/location reference being GENERATED first
 * (architecture item 4) and resolves reference paths live from
 * pipeline-state.json rather than from anything baked into story.json at
 * planning time — the exact bug that let a v1 project keep attaching a
 * previous scene's image as a reference even after that behavior was
 * supposed to be disabled.
 */
export class ScenePipelineRunner {
  private projectId: string;
  private projectStore: ProjectStore;
  private browserManager: BrowserManager;
  private flowUrl: string;
  private headless: boolean;
  private debug: boolean;
  private videoTimeoutMs: number;

  constructor(options: ScenePipelineOptions) {
    this.projectId = options.projectId;
    this.projectStore = new ProjectStore(options.projectsDir);
    this.browserManager = new BrowserManager(options.profileDir, options.browserEngine);
    this.flowUrl = options.flowUrl || DEFAULT_FLOW_URL;
    this.headless = options.headless ?? false;
    this.debug = options.debug ?? false;
    this.videoTimeoutMs = options.videoTimeoutMs ?? DEFAULT_VIDEO_TIMEOUT_MS;
  }

  /**
   * Pre-flight with no browser and no generation: which scenes this run
   * targets, whether any of them needs a browser session, and which required
   * references are still missing. The `run` orchestrator uses this to skip
   * opening Google Flow entirely when there is nothing to do; `run()` below
   * uses it so its browser-vs-no-browser decision can never drift from the
   * per-scene regeneration decisions.
   */
  public planScenes(options: ScenesRunOptions = {}): { targets: number[]; needsBrowser: boolean; missingReferences: string[] } {
    const story = this.projectStore.getStory(this.projectId);
    const projDir = this.projectStore.getProjectDir(this.projectId);
    const state = new ProjectStateManager(projDir).initOrLoad(this.projectId);

    const targets = resolveTargetSceneNumbers(story, options);
    const missingReferences = findUngeneratedReferences(story, state, new Set(targets));

    let needsBrowser = false;
    for (const n of targets) {
      const sceneDir = this.projectStore.sceneDir(this.projectId, n);
      const scene = story.scenes.find((s) => s.sceneNumber === n)!;
      const imageValid = MediaValidator.validateImage(path.join(sceneDir, 'image.png')).valid;
      const videoValid = MediaValidator.validateVideo(path.join(sceneDir, 'video.mp4'), scene.durationSeconds, DEFAULT_VIDEO_DURATION_TOLERANCE_S).valid;
      if (sceneNeedsBrowser(state.scenes[String(n)]?.status, imageValid, videoValid, options.force)) {
        needsBrowser = true;
        break;
      }
    }
    return { targets, needsBrowser, missingReferences };
  }

  /**
   * Resolves each required character/location to its current, live
   * reference image path from pipeline-state.json. Never a previous scene's
   * image (architecture item 9) and never a path baked in at planning time.
   */
  private resolveReferencePaths(scene: Scene, state: ProjectState, projDir: string): string[] {
    const paths: string[] = [];
    for (const charId of scene.characterIds) {
      const rel = state.characters[charId]?.referenceImagePath;
      if (rel) paths.push(path.resolve(projDir, rel));
    }
    const locRel = state.locations[scene.locationId]?.referenceImagePath;
    if (locRel) paths.push(path.resolve(projDir, locRel));
    return paths;
  }

  /**
   * @param sharedPage When provided (by the `run` orchestrator), reuses this
   *   already-open page instead of launching/closing its own browser.
   */
  public async run(options: ScenesRunOptions = {}, sharedPage?: any): Promise<ScenesRunResult> {
    const story = this.projectStore.getStory(this.projectId);
    const projDir = this.projectStore.getProjectDir(this.projectId);
    const logsDir = this.projectStore.logsDir(this.projectId);
    this.projectStore.scaffoldProject(this.projectId);

    const stateManager = new ProjectStateManager(projDir);
    let state = stateManager.initOrLoad(this.projectId);

    // Always recompile fresh so prompts and staleness reflect the current
    // story.json rather than a stale precomputed snapshot (fixes the v1 bug
    // where a project's baked referenceImagePaths never updated after a
    // config default changed).
    const compileResult = StoryCompiler.compile(story, state);
    if (compileResult.lint.errors.length > 0) {
      throw new Error(`story.json has unresolved lint errors — run \`pnpm ghibli validate ${this.projectId}\` for details:\n- ${compileResult.lint.errors.join('\n- ')}`);
    }
    applyCompileResult(this.projectStore, stateManager, story, compileResult);
    state = stateManager.load();

    const { targets: targetSceneNumbers, needsBrowser, missingReferences } = this.planScenes(options);
    if (targetSceneNumbers.length === 0) {
      throw new Error('No scenes matched the given --only/--from filter.');
    }

    // HARD PREFLIGHT GATE — architecture item 4: never start scene generation
    // until every required character/location reference is GENERATED.
    if (missingReferences.length > 0) {
      throw new Error(
        `Cannot generate scene(s) ${targetSceneNumbers.join(', ')}: the following references are not yet GENERATED:\n` +
          missingReferences.map((m) => `  - ${m}`).join('\n') +
          `\nRun \`pnpm ghibli references --project ${this.projectId}\` first.`
      );
    }

    // RETRY CAP — don't silently re-attempt (and re-bill) a scene that has
    // already failed MAX_SCENE_ATTEMPTS times in a broad sweep. An explicit
    // `--only <n>` or `--force` overrides this (the user deliberately retrying).
    if (!options.force && (!options.only || options.only.length === 0)) {
      const poisoned = poisonedScenes(state, targetSceneNumbers);
      if (poisoned.length > 0) {
        throw new Error(
          `Scene(s) ${poisoned.join(', ')} have already failed ${MAX_SCENE_ATTEMPTS}+ times. ` +
            `Refusing to auto-retry them in a full run.\n` +
            `Inspect ${logsDir}/ and their story content, then retry explicitly:\n` +
            `  pnpm ghibli scenes --project ${this.projectId} --only ${poisoned.join(',')} --force`
        );
      }
    }

    const compiledByNumber = new Map(compileResult.compiledScenes.map((cs) => [cs.sceneNumber, cs]));

    console.log(chalk.bold.magenta('\n==============================================================='));
    console.log(chalk.bold.magenta(`🚀 SCENE GENERATION (scenes: ${targetSceneNumbers.join(', ')})`));
    console.log(chalk.bold.magenta(`Project: ${this.projectId}`));
    console.log(chalk.bold.magenta('===============================================================\n'));

    const ownsBrowser = !sharedPage && needsBrowser;
    const page: any =
      sharedPage ||
      (needsBrowser
        ? await ensureBrowserSession(this.browserManager, {
            flowUrl: this.flowUrl,
            workspaceUrl: state.flowWorkspaceUrl,
            headless: this.headless,
            debug: this.debug,
          })
        : null);

    const summaries: SceneSummary[] = [];
    let hasFailure = false;
    let failureError = '';

    // Precompute every scene's image path once, then track which are
    // confirmed to exist on disk incrementally, so the cross-scene
    // duplicate-hash guard below is O(n) total across the run instead of
    // O(n^2) (re-deriving paths and re-stat'ing every other scene on every
    // single scene that regenerates).
    const sceneImagePathByNumber = new Map<number, string>(
      story.scenes.map((s) => [s.sceneNumber, path.join(this.projectStore.sceneDir(this.projectId, s.sceneNumber), 'image.png')])
    );
    const knownExistingSceneImages = new Set<string>();
    for (const p of sceneImagePathByNumber.values()) {
      if (fs.existsSync(p)) knownExistingSceneImages.add(p);
    }
    const sceneVideoPathByNumber = new Map<number, string>(
      story.scenes.map((s) => [s.sceneNumber, path.join(this.projectStore.sceneDir(this.projectId, s.sceneNumber), 'video.mp4')])
    );

    try {
      for (let idx = 0; idx < targetSceneNumbers.length; idx++) {
        const n = targetSceneNumbers[idx];
        const scene = story.scenes.find((s) => s.sceneNumber === n)!;
        const compiled = compiledByNumber.get(n)!;
        const sceneDir = this.projectStore.sceneDir(this.projectId, n);
        if (!fs.existsSync(sceneDir)) fs.mkdirSync(sceneDir, { recursive: true });

        const imagePath = path.join(sceneDir, 'image.png');
        const videoPath = path.join(sceneDir, 'video.mp4');

        const referencePaths = this.resolveReferencePaths(scene, state, projDir);
        console.log(chalk.bold.cyan(`\n---------------------------------------------------------------`));
        console.log(chalk.bold.cyan(`🎬 SCENE ${n} [Phase: ${scene.phase}]`));
        console.log(chalk.bold.cyan(`---------------------------------------------------------------`));
        console.log(chalk.gray(`Narrative: "${scene.narrativePurpose}"`));
        console.log(chalk.cyan(`🖼️  Reference images (${referencePaths.length}): ${referencePaths.map((p) => path.basename(p)).join(', ') || 'none'}`));

        const summary: SceneSummary = {
          sceneNumber: n,
          status: 'PENDING',
          imageValid: false,
          imageSizeMb: 0,
          videoValid: false,
          videoSizeMb: 0,
          videoDurationSec: 0,
          referenceImagesCount: referencePaths.length,
        };

        const sceneState = state.scenes[String(n)];
        let imageWasRegenerated = false;

        try {
          // --- IMAGE ---
          // A scene marked STALE (its own authored content changed) must
          // regenerate even though the old file on disk is still a perfectly
          // valid PNG — file validity alone is not "up to date".
          const imgCheck = MediaValidator.validateImage(imagePath);
          if (!sceneImageNeedsRegeneration(sceneState?.status, imgCheck.valid, options.force)) {
            console.log(chalk.green(`✓ Valid keyframe image already exists (${(imgCheck.sizeBytes / 1024).toFixed(1)} KB). Skipping.`));
            summary.imageValid = true;
            summary.imageSizeMb = imgCheck.sizeBytes / 1024 / 1024;
            stateManager.updateScene(n, { status: 'IMAGE_DONE', imagePath: path.relative(projDir, imagePath), imageHash: FlowImageGenerator.getHash(imagePath) });
          } else {
            imageWasRegenerated = true;
            stateManager.updateScene(n, { status: 'IMAGE_GENERATING', attempts: (state.scenes[String(n)]?.attempts || 0) + 1, startedAt: new Date().toISOString() });
            await FlowImageGenerator.verifyNoBillingModals(page);

            const result = await FlowImageGenerator.generateImage(page, compiled.imagePrompt, {
              outputPath: imagePath,
              referenceImagePaths: referencePaths,
              logsDir,
              timeoutMs: DEFAULT_IMAGE_TIMEOUT_MS,
              debug: this.debug,
              flowWorkspaceUrl: state.flowWorkspaceUrl,
              agentVideoModel: story.config.videoModel,
              aspectRatio: story.config.aspectRatio,
            });

            if (result.flowWorkspaceUrl && result.flowWorkspaceUrl !== state.flowWorkspaceUrl) {
              state = stateManager.setFlowWorkspaceUrl(result.flowWorkspaceUrl);
            }

            const postImgCheck = MediaValidator.validateImage(imagePath);
            if (!postImgCheck.valid) throw new Error(`Generated image validation failed: ${postImgCheck.error}`);

            const otherSceneImages = [...sceneImagePathByNumber.entries()]
              .filter(([num, p]) => num !== n && knownExistingSceneImages.has(p))
              .map(([, p]) => p);
            const dupCheck = MediaValidator.validateNonDuplicate(imagePath, [...referencePaths, ...otherSceneImages]);
            if (!dupCheck.valid) throw new Error(`Generated image validation failed: ${dupCheck.error}`);

            console.log(chalk.green(`✓ Scene ${n} keyframe image created & validated (${(postImgCheck.sizeBytes / 1024).toFixed(1)} KB)`));
            summary.imageValid = true;
            summary.imageSizeMb = postImgCheck.sizeBytes / 1024 / 1024;
            stateManager.updateScene(n, { status: 'IMAGE_DONE', imagePath: path.relative(projDir, imagePath), imageHash: FlowImageGenerator.getHash(imagePath) });
            knownExistingSceneImages.add(imagePath);
          }

          // --- VIDEO ---
          // A video generated from the OLD keyframe is stale the moment the
          // image was regenerated, even if the scene itself wasn't the one
          // flagged STALE (e.g. it was simply never generated before).
          const vidCheck = MediaValidator.validateVideo(videoPath, scene.durationSeconds, DEFAULT_VIDEO_DURATION_TOLERANCE_S);
          if (!sceneVideoNeedsRegeneration(sceneState?.status, vidCheck.valid, imageWasRegenerated, options.force)) {
            console.log(chalk.green(`✓ Valid video already exists (${vidCheck.durationSeconds?.toFixed(2)}s). Skipping.`));
            summary.videoValid = true;
            summary.videoSizeMb = vidCheck.sizeBytes / 1024 / 1024;
            summary.videoDurationSec = vidCheck.durationSeconds || scene.durationSeconds;
            summary.status = 'COMPLETED';
            stateManager.updateScene(n, { status: 'COMPLETED', videoPath: path.relative(projDir, videoPath), completedAt: new Date().toISOString(), error: undefined });
          } else {
            stateManager.updateScene(n, { status: 'VIDEO_GENERATING' });
            await FlowImageGenerator.verifyNoBillingModals(page);

            // A render this project already requested (and was charged for) on
            // an earlier run may simply have still been in Flow's queue when
            // that run's wait window expired. Collect it for free before even
            // considering paying for the same clip a second time.
            const pendingBaseline = state.scenes[String(n)]?.pendingVideoBaseline;
            let recovered = false;
            // Other scenes' already-produced clips, hashed fresh every time a
            // download is about to be accepted — Flow's canvas tile-diffing can
            // mis-identify an already-used tile as "new" (confirmed live,
            // lantern-lake scene 4: byte-identical to scene 3's clip), so any
            // download — resumed OR freshly generated — must be rejected if it
            // matches another scene's file, not just the resume path.
            const otherSceneVideoHashes = (): string[] =>
              [...sceneVideoPathByNumber.entries()]
                .filter(([num, p]) => num !== n && fs.existsSync(p))
                .map(([, p]) => FlowImageGenerator.getHash(p));
            if (pendingBaseline && !options.force && !imageWasRegenerated) {
              console.log(chalk.cyan(`↻ Scene ${n} already has a render queued in Flow — trying to download it before generating again...`));
              recovered = await FlowVideoGenerator.collectPendingVideo(page, {
                baselineTileLabels: pendingBaseline,
                outputPath: videoPath,
                flowWorkspaceUrl: state.flowWorkspaceUrl,
                rejectHashes: otherSceneVideoHashes(),
              });
            }

            if (!recovered) {
              const vidResult = await FlowVideoGenerator.generateVideoFromImage(page, {
                imagePath,
                motionPrompt: compiled.videoPrompt,
                durationSeconds: scene.durationSeconds,
                outputPath: videoPath,
                logsDir,
                timeoutMs: this.videoTimeoutMs,
                debug: this.debug,
                flowWorkspaceUrl: state.flowWorkspaceUrl,
                model: story.config.videoModel,
                aspectRatio: story.config.aspectRatio,
                voiceReferences: compiled.requiredVoiceReferences,
                onGenerationRequested: (baselineTileLabels) =>
                  stateManager.updateScene(n, { pendingVideoBaseline: baselineTileLabels, videoRequestedAt: new Date().toISOString() }),
                rejectHashes: otherSceneVideoHashes(),
              });

              if (vidResult.flowWorkspaceUrl && vidResult.flowWorkspaceUrl !== state.flowWorkspaceUrl) {
                state = stateManager.setFlowWorkspaceUrl(vidResult.flowWorkspaceUrl);
              }
            }

            const postVidCheck = MediaValidator.validateVideo(videoPath, scene.durationSeconds, DEFAULT_VIDEO_DURATION_TOLERANCE_S);
            if (!postVidCheck.valid) throw new Error(`Generated video validation failed: ${postVidCheck.error}`);

            console.log(chalk.bold.green(`✓ Scene ${n} video created & validated (${postVidCheck.durationSeconds?.toFixed(2)}s)`));
            summary.videoValid = true;
            summary.videoSizeMb = postVidCheck.sizeBytes / 1024 / 1024;
            summary.videoDurationSec = postVidCheck.durationSeconds || scene.durationSeconds;
            summary.status = 'COMPLETED';
            stateManager.updateScene(n, {
              status: 'COMPLETED',
              videoPath: path.relative(projDir, videoPath),
              completedAt: new Date().toISOString(),
              error: undefined,
              // The queued render has been collected — nothing left to resume.
              pendingVideoBaseline: undefined,
              videoRequestedAt: undefined,
            });
          }

          summaries.push(summary);
          console.log(chalk.bold.green(`\n✅ Scene ${n} COMPLETED\n`));
        } catch (sceneErr: any) {
          console.error(chalk.bold.red(`\n❌ Scene ${n} failed: ${sceneErr.message}`));
          summary.status = 'FAILED';
          summaries.push(summary);
          stateManager.updateScene(n, { status: 'FAILED', error: sceneErr.message });
          if (page) await this.browserManager.captureErrorScreenshot(page, logsDir, `scene-${n}-failure`);
          hasFailure = true;
          failureError = `Scene ${n} failed: ${sceneErr.message}`;
          // A plain generation timeout (Flow accepted the request and may
          // still be rendering/queued server-side, but nothing playable
          // showed up in our wait window) is transient and scene-local — the
          // NEXT scene's generation doesn't depend on this one's asset
          // existing, so keep going rather than losing an entire multi-scene
          // run to one slow render. Any other failure (content-policy block,
          // billing modal, post-generation validation failure) needs the
          // author's attention before more credits are spent chasing the
          // same root cause, so those still stop the run.
          if (!(sceneErr instanceof FlowGenerationTimeoutError)) {
            break; // Sequential — do not run subsequent scenes past a non-timeout failure.
          }
          console.log(
            chalk.yellow(
              `⏭️  Scene ${n} timed out waiting for Flow — continuing to the next scene. The render is queued, not lost: ` +
                `re-run \`--only ${n}\` later and the finished clip is downloaded for free (do NOT add --force, that pays for it twice).`
            )
          );
        }

        // Deliberately OUTSIDE the try/catch above: this used to sit inside
        // it, so a nav hiccup preparing for scene N+1 would land in the catch
        // block and overwrite scene N's just-recorded COMPLETED status with
        // FAILED (and push a second, mutated copy of its summary).
        if (idx < targetSceneNumbers.length - 1 && page) {
          await resetWorkspaceForNext(page, state.flowWorkspaceUrl, `Scene ${n}`);
        }
      }

      return {
        success: !hasFailure,
        projectId: this.projectId,
        scenesRequested: targetSceneNumbers,
        scenesCompleted: summaries.filter((s) => s.status === 'COMPLETED').length,
        summaries,
        error: hasFailure ? failureError : undefined,
      };
    } finally {
      if (ownsBrowser) {
        await this.browserManager.close();
        console.log(chalk.gray('🔒 Persistent browser session closed.'));
      }
    }
  }
}
