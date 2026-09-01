import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { BrowserManager } from '../browser/context.js';
import { FlowClient } from '../flow/client.js';
import { FlowImageGenerator } from '../flow/image-generator.js';
import { FlowVideoGenerator } from '../flow/video-generator.js';
import { ProjectStore } from '../storage/project-store.js';
import { MediaValidator } from './validator.js';
import { PipelineStateManager, PipelineRunState } from './state.js';
import { Scene } from '../core/types.js';

export interface PipelineRunnerOptions {
  projectId: string;
  scenesCount?: number;
  profileDir?: string;
  flowUrl?: string;
  headless?: boolean;
  debug?: boolean;
}

export interface SceneSummary {
  sceneNumber: number;
  status: string;
  imageValid: boolean;
  imageSizeMb: number;
  videoValid: boolean;
  videoSizeMb: number;
  videoDurationSec: number;
  imagePrompt: string;
  motionPrompt: string;
  referenceImagesCount?: number;
}

export interface PipelineRunResult {
  success: boolean;
  projectId: string;
  scenesCompleted: number;
  scenesRequested: number;
  summaries: SceneSummary[];
  state: PipelineRunState;
  error?: string;
}

export class ScenePipelineRunner {
  private projectId: string;
  private projectStore: ProjectStore;
  private stateManager: PipelineStateManager;
  private browserManager: BrowserManager;
  private flowUrl: string;
  private headless: boolean;
  private debug: boolean;

  constructor(options: PipelineRunnerOptions) {
    this.projectId = options.projectId;
    this.projectStore = new ProjectStore();
    const projDir = this.projectStore.getProjectDir(options.projectId);
    this.stateManager = new PipelineStateManager(projDir);
    this.browserManager = new BrowserManager(options.profileDir || './.browser-profile');
    this.flowUrl = options.flowUrl || 'https://labs.google/fx/tools/image-fx';
    this.headless = options.headless ?? false;
    this.debug = options.debug ?? false;
  }

  /**
   * Executes the multi-scene pipeline sequentially with full visual continuity, master references, idempotency, and state safety.
   */
  public async run(scenesToRun = 10): Promise<PipelineRunResult> {
    const story = this.projectStore.getStory(this.projectId);
    const projectId = this.projectId;
    const projDir = this.projectStore.getProjectDir(projectId);
    const logsDir = path.join(projDir, 'logs');
    const charactersDir = path.join(projDir, 'characters');
    const locationsDir = path.join(projDir, 'locations');

    if (!fs.existsSync(logsDir)) fs.mkdirSync(logsDir, { recursive: true });
    if (!fs.existsSync(charactersDir)) fs.mkdirSync(charactersDir, { recursive: true });
    if (!fs.existsSync(locationsDir)) fs.mkdirSync(locationsDir, { recursive: true });

    // Initialize or load existing run state
    let runState = this.stateManager.initOrLoad(projectId, story.scenes.length, scenesToRun);
    runState.status = 'RUNNING';
    this.stateManager.save(runState);

    console.log(chalk.bold.magenta('\n==============================================================='));
    console.log(chalk.bold.magenta(`🚀 STARTING MULTI-SCENE PIPELINE INTEGRATION RUN (Scenes: ${scenesToRun})`));
    console.log(chalk.bold.magenta(`Project: ${projectId}`));
    console.log(chalk.bold.magenta('===============================================================\n'));

    // Check how many scenes need browser generation
    let needsBrowser = false;
    for (let i = 1; i <= scenesToRun; i++) {
      const sceneDir = path.join(projDir, 'scenes', `scene-${String(i).padStart(2, '0')}`);
      const imagePath = path.join(sceneDir, 'image.png');
      const videoPath = path.join(sceneDir, 'raw-video.mp4');
      const imgCheck = MediaValidator.validateImage(imagePath);
      const vidCheck = MediaValidator.validateVideo(videoPath, 10, 2.5);
      if (!imgCheck.valid || !vidCheck.valid) {
        needsBrowser = true;
        break;
      }
    }

    let page: any = null;
    if (needsBrowser) {
      // Launch single persistent browser session
      await this.browserManager.launch({ headless: this.headless });
      page = await this.browserManager.getPage();
    }

    const summaries: SceneSummary[] = [];
    let hasFailure = false;
    let failureError = '';

    try {
      if (page) {
        // 1. Initial Flow Portal Navigation & Auth Check
        console.log(chalk.yellow(`⏳ Navigating to Google Flow portal: ${this.flowUrl}`));
        await page.goto(this.flowUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });

        const flowClient = new FlowClient({
          profileDir: this.browserManager.getProfileDir(),
          flowUrl: this.flowUrl,
          headless: this.headless,
          debug: this.debug,
        });
        await flowClient.ensureAuthenticated(page);
      }

      // 2. Sequential Scene Loop
      for (let i = 1; i <= scenesToRun; i++) {
        const scene = story.scenes.find((s) => s.sceneNumber === i);
        if (!scene) {
          throw new Error(`Scene ${i} not found in project story metadata.`);
        }

        console.log(chalk.bold.cyan(`\n---------------------------------------------------------------`));
        console.log(chalk.bold.cyan(`🎬 EXECUTING SCENE ${i} / ${scenesToRun} [Phase: ${scene.phase}]`));
        console.log(chalk.bold.cyan(`---------------------------------------------------------------`));
        console.log(chalk.gray(`Narrative: "${scene.narrativePurpose}"`));
        console.log(chalk.white(`\n📌 Scene ${i} Compiled Image Prompt:\n"${scene.imagePrompt}"`));
        console.log(chalk.white(`\n📌 Scene ${i} Compiled Motion Prompt:\n"${scene.videoPrompt}"\n`));

        const sceneDir = path.join(projDir, 'scenes', `scene-${String(i).padStart(2, '0')}`);
        if (!fs.existsSync(sceneDir)) fs.mkdirSync(sceneDir, { recursive: true });

        const imagePath = path.join(sceneDir, 'image.png');
        const videoPath = path.join(sceneDir, 'raw-video.mp4');

        // Resolve reference images for this scene
        const existingReferenceImages = (scene.referenceImagePaths || []).filter((p) => fs.existsSync(p));
        if (existingReferenceImages.length > 0) {
          console.log(chalk.cyan(`🖼️  Active visual references for Scene ${i} (${existingReferenceImages.length}):`));
          for (const ref of existingReferenceImages) {
            console.log(chalk.gray(`   - ${path.basename(ref)}`));
          }
        }

        const sceneSummary: SceneSummary = {
          sceneNumber: i,
          status: 'PENDING',
          imageValid: false,
          imageSizeMb: 0,
          videoValid: false,
          videoSizeMb: 0,
          videoDurationSec: 0,
          imagePrompt: scene.imagePrompt,
          motionPrompt: scene.videoPrompt,
          referenceImagesCount: existingReferenceImages.length,
        };

        try {
          // --- STEP A: IMAGE GENERATION & IDEMPOTENCY ---
          const imgCheck = MediaValidator.validateImage(imagePath);
          if (imgCheck.valid) {
            console.log(chalk.green(`✓ Valid keyframe image already exists on disk (${(imgCheck.sizeBytes / 1024).toFixed(1)} KB). Skipping image generation.`));
            sceneSummary.imageValid = true;
            sceneSummary.imageSizeMb = imgCheck.sizeBytes / 1024 / 1024;
            this.stateManager.updateScene(i, {
              status: 'IMAGE_COMPLETED',
              imagePath,
              imagePrompt: scene.imagePrompt,
            });
          } else {
            console.log(chalk.yellow(`⏳ Keyframe image missing or invalid. Initiating Google Flow Image Generation with visual references...`));
            this.stateManager.updateScene(i, {
              status: 'IMAGE_GENERATING',
              imagePath,
              imagePrompt: scene.imagePrompt,
              startedAt: new Date().toISOString(),
              attempt: (runState.sceneStates[String(i)]?.attempt || 0) + 1,
            });

            // Pre-flight billing check
            await FlowImageGenerator.verifyNoBillingModals(page);

            // Generate Image with reference images attached
            const result = await FlowImageGenerator.generateImage(page, scene.imagePrompt, {
              outputPath: imagePath,
              referenceImagePaths: scene.referenceImagePaths || [],
              logsDir,
              timeoutMs: 180000,
              debug: this.debug,
              flowWorkspaceUrl: runState.flowWorkspaceUrl,
            });

            if (result.flowWorkspaceUrl && result.flowWorkspaceUrl !== runState.flowWorkspaceUrl) {
              runState = this.stateManager.updateState({ flowWorkspaceUrl: result.flowWorkspaceUrl });
            }

            // Validate generated image
            const postImgCheck = MediaValidator.validateImage(imagePath);
            if (!postImgCheck.valid) {
              throw new Error(`Generated image validation failed: ${postImgCheck.error}`);
            }

            const dupCheck = MediaValidator.validateNonDuplicate(imagePath, scene.referenceImagePaths || []);
            if (!dupCheck.valid) {
              throw new Error(`Generated image validation failed: ${dupCheck.error}`);
            }

            console.log(chalk.green(`✓ Scene ${i} keyframe image successfully created & validated (${(postImgCheck.sizeBytes / 1024).toFixed(1)} KB)`));
            sceneSummary.imageValid = true;
            sceneSummary.imageSizeMb = postImgCheck.sizeBytes / 1024 / 1024;

            this.stateManager.updateScene(i, {
              status: 'IMAGE_COMPLETED',
              imagePath,
            });
          }

          // --- STEP B: VIDEO GENERATION & IDEMPOTENCY ---
          const vidCheck = MediaValidator.validateVideo(videoPath, 10, 2.5);
          if (vidCheck.valid) {
            console.log(chalk.green(`✓ Valid video already exists on disk (${vidCheck.durationSeconds?.toFixed(2)}s, ${(vidCheck.sizeBytes / 1024 / 1024).toFixed(2)} MB). Skipping video generation.`));
            sceneSummary.videoValid = true;
            sceneSummary.videoSizeMb = vidCheck.sizeBytes / 1024 / 1024;
            sceneSummary.videoDurationSec = vidCheck.durationSeconds || 10;
            sceneSummary.status = 'COMPLETED';

            this.stateManager.updateScene(i, {
              status: 'COMPLETED',
              videoPath,
              motionPrompt: scene.videoPrompt,
              completedAt: new Date().toISOString(),
            });
          } else {
            console.log(chalk.yellow(`⏳ Video clip missing or invalid. Initiating Google Flow Veo Video Generation...`));
            this.stateManager.updateScene(i, {
              status: 'VIDEO_GENERATING',
              videoPath,
              motionPrompt: scene.videoPrompt,
            });

            // Pre-flight billing check
            await FlowImageGenerator.verifyNoBillingModals(page);

            // Generate Video
            const vidResult = await FlowVideoGenerator.generateVideoFromImage(page, {
              imagePath,
              motionPrompt: scene.videoPrompt,
              durationSeconds: scene.durationSeconds || 10,
              outputPath: videoPath,
              logsDir,
              timeoutMs: 600000,
              debug: this.debug,
              flowWorkspaceUrl: runState.flowWorkspaceUrl,
            });

            if (vidResult.flowWorkspaceUrl && vidResult.flowWorkspaceUrl !== runState.flowWorkspaceUrl) {
              runState = this.stateManager.updateState({ flowWorkspaceUrl: vidResult.flowWorkspaceUrl });
            }

            // Validate generated video
            const postVidCheck = MediaValidator.validateVideo(videoPath, 10, 2.5);
            if (!postVidCheck.valid) {
              throw new Error(`Generated video validation failed: ${postVidCheck.error}`);
            }

            console.log(chalk.bold.green(`✓ Scene ${i} 10-second video successfully created & validated!`));
            console.log(chalk.gray(`Duration: ${postVidCheck.durationSeconds?.toFixed(2)}s | Codec: ${postVidCheck.codec} | Size: ${(postVidCheck.sizeBytes / 1024 / 1024).toFixed(2)} MB`));

            sceneSummary.videoValid = true;
            sceneSummary.videoSizeMb = postVidCheck.sizeBytes / 1024 / 1024;
            sceneSummary.videoDurationSec = postVidCheck.durationSeconds || 10;
            sceneSummary.status = 'COMPLETED';

            this.stateManager.updateScene(i, {
              status: 'COMPLETED',
              videoPath,
              completedAt: new Date().toISOString(),
            });
          }

          summaries.push(sceneSummary);
          console.log(chalk.bold.green(`\n✅ Scene ${i} COMPLETED successfully!\n`));

          // Reset or prepare Flow studio view between scenes if continuing
          if (i < scenesToRun && page) {
            console.log(chalk.cyan(`⏳ Preparing Google Flow studio workspace for Scene ${i + 1}...`));
            await page.keyboard.press('Escape').catch(() => {});
            await page.waitForTimeout(1000);
            await FlowImageGenerator.enterCreationWorkspace(page);
          }
        } catch (sceneErr: any) {
          console.error(chalk.bold.red(`\n❌ Error during Scene ${i} execution: ${sceneErr.message}`));
          sceneSummary.status = 'FAILED';
          summaries.push(sceneSummary);

          this.stateManager.updateScene(i, {
            status: 'FAILED',
            error: sceneErr.message,
          });

          if (page) {
            await this.browserManager.captureErrorScreenshot(page, logsDir, `pipeline-scene-${i}-failure`);
          }
          hasFailure = true;
          failureError = `Scene ${i} failed: ${sceneErr.message}`;
          break; // Strict STOP condition: Do NOT run subsequent scenes if current scene fails
        }
      }

      const finalState = this.stateManager.load();
      if (hasFailure) {
        finalState.status = 'FAILED';
        finalState.error = failureError;
        this.stateManager.save(finalState);
      } else {
        finalState.status = 'COMPLETED';
        this.stateManager.save(finalState);
      }

      return {
        success: !hasFailure,
        projectId,
        scenesCompleted: summaries.filter((s) => s.status === 'COMPLETED').length,
        scenesRequested: scenesToRun,
        summaries,
        state: finalState,
        error: hasFailure ? failureError : undefined,
      };
    } finally {
      if (page) {
        await this.browserManager.close();
        console.log(chalk.gray('🔒 Persistent browser session closed.'));
      }
    }
  }
}
