import * as fs from 'fs';
import * as path from 'path';
import { Page } from 'playwright';
import chalk from 'chalk';
import { FlowImageGenerator } from './image-generator.js';
import { FlowGenerationTimeoutError } from './errors.js';
import { FLOW_SELECTORS } from '../browser/selectors.js';
import { FlowVideoAssets, FlowVideoTile } from './video-assets.js';

export interface VideoGenerationOptions {
  imagePath: string;
  motionPrompt: string;
  durationSeconds?: number;
  outputPath: string;
  logsDir: string;
  timeoutMs?: number;
  debug?: boolean;
  flowWorkspaceUrl?: string;
  /** Video model id (see VIDEO_MODEL_LABELS). Selected once in the agent settings. */
  model?: string;
  /** Aspect ratio id (see ASPECT_RATIO_LABELS). Selected once in the agent settings — confirmed live 2026-09-07, see CLAUDE.md. */
  aspectRatio?: string;
  /** Flow preset voices (+ optional Customize Performance text) for characters who speak in this scene — see FlowImageGenerator.attachVoiceReferences. */
  voiceReferences?: { name: string; performance?: string }[];
  /**
   * Invoked once, immediately after the animate prompt is accepted, with the
   * canvas video-tile baseline taken just before it was sent. Flow's render
   * queue can outlive any single run's wait window (observed: hours), so the
   * caller persists this as a resume point — `collectPendingVideo` can then
   * download the finished clip on a later run for free instead of paying for
   * the same render twice.
   */
  onGenerationRequested?: (baselineTileLabels: string[]) => void;
  /** Reject a downloaded tile that is byte-identical to one of these (another scene's clip). */
  rejectHashes?: string[];
}

export interface PendingVideoOptions {
  /** The canvas video-tile baseline captured when the generation was requested. */
  baselineTileLabels: string[];
  outputPath: string;
  flowWorkspaceUrl?: string;
  /** Reject a download that is byte-identical to one of these (another scene's clip). */
  rejectHashes?: string[];
}

export class FlowVideoGenerator {
  /**
   * A stalled assistant gets at most ONE nudge in the video path (images allow
   * two). A video generation costs materially more than an image, and Flow
   * treats a nudge sent against an already-queued request as a brand-new ask —
   * so an over-eager nudge doesn't rescue a slow render, it pays for a second
   * one. Only ever sent while nothing has been approved yet.
   */
  private static readonly NUDGE_MESSAGE =
    'Generate the video now from the attached image. Do not reply with text and do not ask any questions.';

  /**
   * Turns a keyframe image into a short clip via the conversational Flow
   * assistant (video model, currently "Omni"): fresh session → attach the
   * keyframe → send an imperative "animate this exact image" instruction →
   * wait for a NEW VIDEO TILE on the canvas → open it and save the file
   * through Flow's own download control.
   *
   * The download control is the only working extraction path: Flow renders a
   * finished clip as a poster `<img>` inside `<flow-video-tile>` and never
   * mounts a `<video>` element (confirmed live 2026-09-04) — see
   * `src/flow/video-assets.ts`.
   */
  public static async generateVideoFromImage(
    page: Page,
    options: VideoGenerationOptions
  ): Promise<{ videoPath: string; flowWorkspaceUrl: string }> {
    const timeout = options.timeoutMs || 600000;
    const startTime = Date.now();
    const durationSeconds = Math.max(3, Math.round(options.durationSeconds || 10));

    if (!fs.existsSync(options.imagePath)) {
      throw new Error(`Source keyframe image not found on disk: ${options.imagePath}`);
    }

    console.log(chalk.cyan('\n🎬 Starting Google Flow image-to-video generation...'));
    console.log(chalk.gray(`Source:   ${path.basename(options.imagePath)} (${(fs.statSync(options.imagePath).size / 1024).toFixed(1)} KB)`));
    console.log(chalk.gray(`Target:   ~${durationSeconds}s`));

    return await this.runGeneration(page, options, timeout, startTime, durationSeconds);
  }

  /**
   * Download-only pass for a generation that was already requested (and paid
   * for) on an earlier run but whose render was still queued when that run's
   * wait window ran out. Sends NO prompt and clicks no Approve — it only
   * diffs the canvas against the stored baseline and saves a finished clip.
   * Costs nothing; returns false when the render still isn't ready.
   */
  public static async collectPendingVideo(page: Page, options: PendingVideoOptions): Promise<boolean> {
    const workspaceUrl = await FlowImageGenerator.enterCreationWorkspace(page, options.flowWorkspaceUrl);
    await FlowImageGenerator.verifyNoBillingModals(page);
    await page.waitForTimeout(3000);

    const tiles = await FlowVideoAssets.collectVideoTiles(page);
    const fresh = FlowVideoAssets.newVideoTiles(tiles, options.baselineTileLabels);
    if (fresh.length === 0) {
      console.log(chalk.gray(`No new video on Flow's canvas yet (${tiles.length} clip tile(s), same as when the render was requested).`));
      return false;
    }

    console.log(chalk.cyan(`👉 ${fresh.length} clip(s) on Flow's canvas that post-date the queued request — trying the oldest one first.`));
    // Oldest-first: the canvas is newest-first, so the LAST of the new tiles is
    // the earliest render to have landed since the baseline — i.e. the one this
    // scene asked for, even if later scenes were queued behind it.
    for (const tile of [...fresh].reverse()) {
      const ok = await FlowVideoAssets.downloadVideoTile(page, tile, options.outputPath, { workspaceUrl });
      if (!ok) continue;
      if (this.isDuplicateOfAnotherScene(options.outputPath, options.rejectHashes)) {
        console.log(chalk.yellow(`  ⚠️ "${tile.label}" is byte-identical to another scene's clip — not this scene's video, trying the next.`));
        fs.unlinkSync(options.outputPath);
        continue;
      }
      console.log(chalk.bold.green(`🎉 Recovered the queued video from Flow: ${options.outputPath}`));
      return true;
    }
    return false;
  }

  private static isDuplicateOfAnotherScene(filePath: string, rejectHashes?: string[]): boolean {
    if (!rejectHashes || rejectHashes.length === 0) return false;
    return rejectHashes.includes(FlowImageGenerator.getHash(filePath));
  }

  private static async runGeneration(
    page: Page,
    options: VideoGenerationOptions,
    timeout: number,
    startTime: number,
    durationSeconds: number
  ): Promise<{ videoPath: string; flowWorkspaceUrl: string }> {
    // 1. Workspace + fresh session (context isolation).
    const flowWorkspaceUrl = await FlowImageGenerator.enterCreationWorkspace(page, options.flowWorkspaceUrl, options.debug);
    await FlowImageGenerator.verifyNoBillingModals(page);
    await FlowImageGenerator.configureAgent(page, { videoModel: options.model, aspectRatio: options.aspectRatio });
    await FlowImageGenerator.openAssistantPanel(page);
    await FlowImageGenerator.startFreshSession(page);
    await FlowImageGenerator.verifyNoBillingModals(page);

    // 2. Attach the source keyframe, then any voice references for
    //    characters who speak in this scene (pins the Omni model's dialogue
    //    voicing to the same preset every time that character speaks).
    await FlowImageGenerator.attachReferenceImages(page, [options.imagePath]);
    if (options.voiceReferences && options.voiceReferences.length > 0) {
      await FlowImageGenerator.attachVoiceReferences(page, options.voiceReferences);
    }

    // 3. Baseline the canvas's video tiles, then send the animate instruction.
    const beforeTiles = await FlowVideoAssets.collectVideoTiles(page);
    const beforeLabels = FlowVideoAssets.tileKeys(beforeTiles);
    console.log(
      chalk.gray(`Diagnostics - Video generation start: ${new Date(startTime).toISOString()}, baseline clip tiles: ${beforeTiles.length}`)
    );

    const directive =
      `[TASK] Turn the attached image into ONE short video, about ${durationSeconds} seconds long. ` +
      `Animate strictly within the attached image — keep its exact composition, framing, camera position, ` +
      `colours, characters, background and every object identical; only add gentle natural motion. ` +
      `Do NOT add or remove anything, do NOT add text, captions or watermarks, do NOT change the art style. ` +
      `Do NOT ask any clarifying questions and do NOT reply with a text explanation — produce the video now.`;
    const wrapped = `${directive}\n\n[MOTION]\n${options.motionPrompt}`;

    await FlowImageGenerator.sendChatPrompt(page, wrapped);
    console.log(chalk.green('✓ Animation prompt sent to the Flow assistant.'));
    // Persist the resume point BEFORE the long wait: if this process dies or
    // the queue outlasts the timeout, the caller can still collect the clip
    // later for free instead of paying for the same render again.
    options.onGenerationRequested?.(beforeLabels);

    // 4. Wait for a genuinely-new clip tile and save it through Flow's own
    //    download control.
    console.log(chalk.yellow(`⏳ Waiting for the generated video (timeout: ${timeout / 1000}s)...`));
    const dir = path.dirname(options.outputPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    const saved = await this.waitForAndDownloadNewVideo(page, {
      baselineLabels: beforeLabels,
      outputPath: options.outputPath,
      startTime,
      timeout,
      workspaceUrl: flowWorkspaceUrl,
      rejectHashes: options.rejectHashes,
    });

    if (!saved) {
      throw new FlowGenerationTimeoutError(
        `Flow accepted the animation request but no downloadable clip appeared within ${timeout / 1000}s at ${page.url()}. ` +
          `Flow's render queue can run far longer than that — the request is NOT lost: re-run this scene and the pipeline ` +
          `will download the finished clip from the canvas without paying for a second render.`
      );
    }

    const stats = fs.statSync(options.outputPath);
    console.log(chalk.bold.green(`🎉 Video saved: ${options.outputPath} (${(stats.size / 1024 / 1024).toFixed(2)} MB)`));
    return { videoPath: options.outputPath, flowWorkspaceUrl };
  }

  /**
   * Polls the canvas until a clip tile that post-dates `baselineLabels` can be
   * downloaded as a real video file. Handles the same billing / content-policy
   * / approval concerns as the image wait, minus the nudge spam: a queued video
   * render must never be re-asked (see NUDGE_MESSAGE).
   */
  private static async waitForAndDownloadNewVideo(
    page: Page,
    ctx: {
      baselineLabels: string[];
      outputPath: string;
      startTime: number;
      timeout: number;
      workspaceUrl?: string;
      rejectHashes?: string[];
    }
  ): Promise<boolean> {
    const baselineMsgs = await FlowImageGenerator.countAssistantMessages(page);
    let approved = false;
    let nudged = false;
    let idleSinceMs = Date.now();
    let sawTile = false;
    let lastDiagnosticLogMs = Date.now();

    while (Date.now() - ctx.startTime < ctx.timeout) {
      await FlowImageGenerator.verifyNoBillingModals(page);
      if (!approved) approved = await FlowImageGenerator.handleAssistantApproval(page);
      await this.throwIfDeclined(page);

      const tiles = await FlowVideoAssets.collectVideoTiles(page);
      const fresh = FlowVideoAssets.newVideoTiles(tiles, ctx.baselineLabels);

      // Periodic visibility log (not just at final timeout): this is the only
      // way to catch, WHILE the run is still live, a tile-scanning gap like
      // the one that let lantern-lake scene 4's canvas show only 2 clip tiles
      // to this scanner while Flow's own UI displayed a finished, downloadable
      // clip for the scene — if the count printed here doesn't match what's
      // visible in Flow's own "Videos" view, that's the same class of bug,
      // and re-running is pointless; use `pnpm ghibli import-video` instead of
      // waiting out the full timeout.
      if (Date.now() - lastDiagnosticLogMs > 60000) {
        console.log(
          chalk.gray(
            `  …still waiting (${Math.round((Date.now() - ctx.startTime) / 1000)}s elapsed) — ${tiles.length} clip tile(s) visible to this scanner, ` +
              `${fresh.length} new: ${tiles.slice(0, 4).map((t) => t.label).join(' | ') || '(none)'}`
          )
        );
        lastDiagnosticLogMs = Date.now();
      }

      if (fresh.length > 0) {
        sawTile = true;
        idleSinceMs = Date.now();
        // Oldest-first: this scene's own render is the earliest one to land.
        // A tile that exists but won't download yet is simply still rendering,
        // so it is retried on the next poll rather than blacklisted.
        for (const tile of [...fresh].reverse()) {
          const ok = await FlowVideoAssets.downloadVideoTile(page, tile, ctx.outputPath, { workspaceUrl: ctx.workspaceUrl });
          if (!ok) continue;
          if (this.isDuplicateOfAnotherScene(ctx.outputPath, ctx.rejectHashes)) {
            console.log(
              chalk.yellow(`  ⚠️ "${tile.label}" is byte-identical to another scene's clip — not this scene's video, trying the next.`)
            );
            fs.unlinkSync(ctx.outputPath);
            continue;
          }
          return true;
        }
      }

      const busy = await this.isBusy(page);
      if (busy) idleSinceMs = Date.now();

      // The assistant answered with text and produced nothing, and we never
      // approved anything — a single nudge is safe because no render is queued.
      const msgs = await FlowImageGenerator.countAssistantMessages(page);
      if (!approved && !busy && !nudged && !sawTile && msgs > baselineMsgs && Date.now() - idleSinceMs > 30000) {
        nudged = true;
        console.log(chalk.yellow('⚠️  Assistant stalled without starting a render — nudging once...'));
        await FlowImageGenerator.sendChatPrompt(page, this.NUDGE_MESSAGE);
        idleSinceMs = Date.now();
      }

      await page.waitForTimeout(5000);
    }

    const tiles = await FlowVideoAssets.collectVideoTiles(page);
    console.log(
      chalk.gray(
        `Diagnostics - ${tiles.length} clip tile(s) on the canvas at timeout, ` +
          `${FlowVideoAssets.newVideoTiles(tiles, ctx.baselineLabels).length} of them newer than the baseline: ` +
          `${tiles.slice(0, 6).map((t) => t.label).join(' | ')}`
      )
    );
    return false;
  }

  private static async isBusy(page: Page): Promise<boolean> {
    for (const selector of FLOW_SELECTORS.chat.busyIndicator) {
      if (await page.locator(selector).first().isVisible().catch(() => false)) return true;
    }
    return false;
  }

  /** Mirrors the image path's content-policy / technical-refusal detection. */
  private static async throwIfDeclined(page: Page): Promise<void> {
    for (const selector of FLOW_SELECTORS.chat.declineText) {
      const el = page.locator(selector).first();
      if (!(await el.isVisible().catch(() => false))) continue;
      const shown = (await el.innerText().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 160);
      if (/aspect ratio|resolution|format|not supported|isn't supported/i.test(shown)) {
        throw new Error(
          `Google Flow refused this animation for a technical/format reason (not content policy): "${shown || selector}". ` +
            `A single occurrence can be transient — retry as-is once before investigating the keyframe's dimensions/aspect ratio.`
        );
      }
      throw new Error(
        `Google Flow refused this animation on content-safety grounds: "${shown || selector}". ` +
          `This is a policy block, not a bug — adjust the scene's motion prompt/story and retry.`
      );
    }
  }
}

export type { FlowVideoTile };
