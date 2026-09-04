import * as fs from 'fs';
import * as path from 'path';
import { Page } from 'playwright';
import chalk from 'chalk';
import { FlowImageGenerator } from './image-generator.js';
import { FlowGenerationTimeoutError } from './errors.js';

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
  /** Flow preset voices (+ optional Customize Performance text) for characters who speak in this scene — see FlowImageGenerator.attachVoiceReferences. */
  voiceReferences?: { name: string; performance?: string }[];
}

/** True if the first bytes look like an MP4 (`ftyp`) or WebM/Matroska container. */
function looksLikeVideoFile(filePath: string): boolean {
  if (!fs.existsSync(filePath) || fs.statSync(filePath).size < 100_000) return false;
  const head = fs.readFileSync(filePath).subarray(0, 32);
  if (head.includes(Buffer.from('ftyp'))) return true; // MP4 / MOV / M4V
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return true; // EBML (WebM/MKV)
  return false;
}

export class FlowVideoGenerator {
  /**
   * Turns a keyframe image into a short clip via the conversational Flow
   * assistant (video model, currently "Omni"): fresh session → attach the
   * keyframe → send an imperative "animate this exact image" instruction →
   * wait for a new video asset → download it. Duration control lives in the
   * prompt (the new Flow has no fixed 10s control like Veo did).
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

    // 0. Some of Flow's video asset URLs are single-use/protected: a direct
    //    fetch() re-request from saveVideoToDisk can fail (network error or a
    //    4xx) even though the browser's own <video> element already
    //    downloaded those exact bytes when it first loaded. Capture every
    //    video-shaped network response body as it actually arrives, so
    //    saveVideoToDisk can hand back already-received bytes instead of
    //    re-requesting the network. Registered before the prompt is even
    //    sent so nothing is missed; removed in `finally`.
    const responseCache = new Map<string, Buffer>();
    const onResponse = async (response: import('playwright').Response) => {
      try {
        const contentType = response.headers()['content-type'] || '';
        if (!contentType.startsWith('video/')) return;
        const body = await response.body();
        if (body.length > 100_000) responseCache.set(response.url(), body);
      } catch {
        // response body unavailable (redirected, aborted, too large to buffer) — ignore
      }
    };
    page.on('response', onResponse);

    try {
      return await this.runGeneration(page, options, timeout, startTime, durationSeconds, responseCache);
    } finally {
      page.off('response', onResponse);
    }
  }

  private static async runGeneration(
    page: Page,
    options: VideoGenerationOptions,
    timeout: number,
    startTime: number,
    durationSeconds: number,
    responseCache: Map<string, Buffer>
  ): Promise<{ videoPath: string; flowWorkspaceUrl: string }> {
    // 1. Workspace + fresh session (context isolation).
    const flowWorkspaceUrl = await FlowImageGenerator.enterCreationWorkspace(page, options.flowWorkspaceUrl, options.debug);
    await FlowImageGenerator.verifyNoBillingModals(page);
    await FlowImageGenerator.configureAgent(page, { videoModel: options.model });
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

    // 3. Baseline media, then send the animate instruction.
    const beforeMedia = await FlowImageGenerator.collectGeneratedMediaMap(page);
    const beforeVisible = new Set(await FlowImageGenerator.collectVisibleImageSrcs(page));
    console.log(
      chalk.gray(`Diagnostics - Video generation start: ${new Date(startTime).toISOString()}, baseline assets: ${beforeMedia.size}`)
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

    // 4-5. Wait for a genuinely-new media asset, try to download it as a
    // video, and repeat if what showed up first was only the video card's
    // poster/thumbnail image — which reliably renders well before the actual
    // video file finishes encoding (confirmed live: a lone poster candidate,
    // rejected by looksLikeVideoFile, with no video anywhere yet). A single
    // shot here would give up on a generation that's still genuinely in
    // progress, so keep re-waiting (with an updated baseline, so the same
    // poster isn't picked up as "new" again) until either a real video lands
    // or the overall timeout is spent.
    console.log(chalk.yellow(`⏳ Waiting for the generated video (timeout: ${timeout / 1000}s)...`));
    const dir = path.dirname(options.outputPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const tmp = `${options.outputPath}.tmp`;

    let saved = false;
    let curBeforeMedia = beforeMedia;
    let curBeforeVisible = beforeVisible;
    let totalCandidates = 0;

    while (!saved && Date.now() - startTime < timeout) {
      const candidateSrcs = await FlowImageGenerator.waitForNewImageAsset(page, curBeforeMedia, startTime, timeout, curBeforeVisible);
      totalCandidates += candidateSrcs.length;
      console.log(chalk.cyan(`👉 ${candidateSrcs.length} new asset(s) — checking for a playable video...`));

      for (const src of candidateSrcs) {
        try {
          await this.saveVideoToDisk(page, src, tmp, responseCache);
          if (looksLikeVideoFile(tmp)) {
            fs.renameSync(tmp, options.outputPath);
            saved = true;
            break;
          }
          console.log(chalk.gray(`  (candidate ${src.slice(0, 48)}… is not a video — trying next)`));
          if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
        } catch (e: any) {
          console.log(chalk.yellow(`  ⚠️ download failed: ${e.message}`));
          if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
        }
      }

      // Fallback: open the newest video card and pull its <video> src directly.
      if (!saved) {
        const videoSrc = await this.findPlayableVideoSrc(page);
        if (videoSrc) {
          try {
            await this.saveVideoToDisk(page, videoSrc, tmp, responseCache);
            if (looksLikeVideoFile(tmp)) {
              fs.renameSync(tmp, options.outputPath);
              saved = true;
            } else if (fs.existsSync(tmp)) {
              fs.unlinkSync(tmp);
            }
          } catch {
            if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
          }
        }
      }

      // Last resort: any video-shaped response body captured during the
      // wait, even if its exact URL never matched a candidate/found <video>
      // src above (Flow's UI and network URLs aren't always the same string).
      if (!saved && responseCache.size > 0) {
        const largest = [...responseCache.values()].sort((a, b) => b.length - a.length)[0];
        fs.writeFileSync(tmp, largest);
        if (looksLikeVideoFile(tmp)) {
          fs.renameSync(tmp, options.outputPath);
          saved = true;
        } else if (fs.existsSync(tmp)) {
          fs.unlinkSync(tmp);
        }
      }

      if (!saved) {
        console.log(chalk.gray('  Only a poster/thumbnail so far — the video itself is still rendering, waiting...'));
        curBeforeMedia = await FlowImageGenerator.collectGeneratedMediaMap(page);
        curBeforeVisible = new Set(await FlowImageGenerator.collectVisibleImageSrcs(page));
        await page.waitForTimeout(3000);
      }
    }

    if (!saved) {
      throw new FlowGenerationTimeoutError(
        `Generated a Flow asset but could not download a playable video from ${totalCandidates} candidate(s) at ${page.url()}.`
      );
    }

    const stats = fs.statSync(options.outputPath);
    console.log(chalk.bold.green(`🎉 Video saved: ${options.outputPath} (${(stats.size / 1024 / 1024).toFixed(2)} MB)`));
    return { videoPath: options.outputPath, flowWorkspaceUrl };
  }

  /** Scan every frame for a concrete `<video>` / `<source>` src to fetch. */
  public static async findPlayableVideoSrc(page: Page): Promise<string> {
    for (let attempt = 0; attempt < 15; attempt++) {
      for (const frame of page.frames()) {
        try {
          const src = await frame.evaluate(() => {
            const v = document.querySelector('video') as HTMLVideoElement | null;
            if (v && (v.currentSrc || v.src)) return v.currentSrc || v.src;
            const s = document.querySelector('video source') as HTMLSourceElement | null;
            if (s && s.src) return s.src;
            return '';
          });
          if (src) return src;
        } catch {
          // frame gone
        }
      }
      // Nudge a video card open so its <video> mounts.
      const card = page
        .locator('button:has(i:text-is("play_arrow")), button:has(i:text-is("play_circle")), [aria-label*="play" i]')
        .last();
      if (await card.isVisible().catch(() => false)) {
        await card.click({ force: true }).catch(() => {});
      }
      await page.waitForTimeout(2000);
    }
    return '';
  }

  public static async saveVideoToDisk(page: Page, src: string, outputPath: string, responseCache?: Map<string, Buffer>): Promise<void> {
    // Prefer bytes already captured from the real network response the
    // browser's own <video> element triggered — some of Flow's video URLs
    // are single-use/protected and a fresh fetch() re-request can fail even
    // though the same URL just loaded fine moments earlier.
    if (responseCache?.has(src)) {
      fs.writeFileSync(outputPath, responseCache.get(src)!);
      return;
    }
    if (src.startsWith('blob:')) {
      const buffer = await page.evaluate(async (blobUrl) => {
        const response = await fetch(blobUrl);
        const blob = await response.blob();
        return new Promise<number[]>((resolve) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(Array.from(new Uint8Array(reader.result as ArrayBuffer)));
          reader.readAsArrayBuffer(blob);
        });
      }, src);
      fs.writeFileSync(outputPath, Buffer.from(buffer));
    } else {
      const buffer = await page.evaluate(async (url) => {
        const response = await fetch(url);
        const arrayBuf = await response.arrayBuffer();
        return Array.from(new Uint8Array(arrayBuf));
      }, src);
      fs.writeFileSync(outputPath, Buffer.from(buffer));
    }
  }
}
