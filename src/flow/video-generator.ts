import * as fs from 'fs';
import * as path from 'path';
import { Page, Locator } from 'playwright';
import chalk from 'chalk';
import { FLOW_SELECTORS } from '../browser/selectors.js';
import { FlowImageGenerator } from './image-generator.js';

export interface VideoGenerationOptions {
  imagePath: string;
  motionPrompt: string;
  durationSeconds?: number;
  outputPath: string;
  logsDir: string;
  timeoutMs?: number;
  debug?: boolean;
  flowWorkspaceUrl?: string;
}

export class FlowVideoGenerator {
  /**
   * Automates the full flow of generating a 10-second image-to-video clip via Google Flow / Veo.
   */
  public static async generateVideoFromImage(
    page: Page,
    options: VideoGenerationOptions
  ): Promise<{ videoPath: string; flowWorkspaceUrl: string }> {
    const timeout = options.timeoutMs || 600000;
    const startTime = Date.now();

    console.log(chalk.cyan(`\n🎬 Starting Google Flow Image-to-Video (Veo) Generation...`));
    console.log(chalk.gray(`Source Image:    ${options.imagePath}`));
    console.log(chalk.gray(`Target Duration: ${options.durationSeconds || 10}s`));
    console.log(chalk.gray(`Motion Prompt:   "${options.motionPrompt.slice(0, 80)}..."\n`));

    // 1. Pre-Flight Navigation & Credit Check
    const flowWorkspaceUrl = await FlowImageGenerator.enterCreationWorkspace(page, options.flowWorkspaceUrl);
    await FlowImageGenerator.verifyNoBillingModals(page);

    // 2. Upload source keyframe image
    console.log(chalk.yellow('⏳ Uploading source keyframe image to Flow workspace...'));
    await this.attachSourceImage(page, options.imagePath);
    console.log(chalk.green('✓ Source keyframe image attached successfully.'));

    // 3. Switch model to Veo / Video
    console.log(chalk.yellow('⏳ Ensuring Video model (Veo) is selected...'));
    await this.switchModelToVeo(page);

    // 4. Set duration to 10s
    console.log(chalk.yellow('⏳ Selecting 10-second duration...'));
    await this.setVideoDuration10s(page);

    // 5. Fill motion prompt
    console.log(chalk.yellow('⏳ Filling motion prompt...'));
    const inputResult = await FlowImageGenerator.findInputAcrossFrames(
      page,
      FLOW_SELECTORS.input.promptTextarea,
      20000
    );

    if (!inputResult) {
      throw new Error('Could not locate Flow prompt input for Video generation.');
    }

    const { element: inputElement, frame } = inputResult;
    await inputElement.click();
    await inputElement.fill(options.motionPrompt);
    console.log(chalk.green('✓ Motion prompt filled successfully.'));

    // Record baseline failed cards count before submitting
    const initialFailCount = await page.locator('text="Failed", text="Something went wrong", text="violate our policies"').count().catch(() => 0);

    // 6. Submit Generation Request
    console.log(chalk.yellow('⏳ Submitting image-to-video generation request...'));
    await FlowImageGenerator.submitPrompt(inputElement, frame);
    console.log(chalk.green('✓ Video generation submitted successfully!'));

    // 7. Handle Assistant Approval Prompt & Monitor Veo Generation
    console.log(chalk.yellow(`⏳ Monitoring Veo generation progress (timeout: ${timeout / 1000}s)...`));

    let renderActive = false;
    const pollInterval = 3000;

    while (Date.now() - startTime < timeout) {
      await FlowImageGenerator.verifyNoBillingModals(page);

      // Check if a NEW generation failure occurred in UI
      const currentFailCount = await page.locator('text="Failed", text="Something went wrong", text="violate our policies"').count().catch(() => 0);
      if (currentFailCount > initialFailCount) {
        const failNotice = page.locator('text="Failed", text="Something went wrong", text="violate our policies"').last();
        const errorText = (await failNotice.innerText().catch(() => '')) || 'Veo generation reported failure on Flow canvas';
        throw new Error(`Veo generation failed on Flow canvas: ${errorText}`);
      }

      // Click assistant approval button whenever visible
      const approved = await this.handleAssistantApproval(page);
      if (approved) {
        renderActive = true;
        console.log(chalk.green('✓ Veo video generation approved. Rendering active...'));
      }

      // Check for active rendering indicators (Stop button or % progress)
      const isStopVisible = await page.locator('button:has-text("Stop"), button:has(i:has-text("stop"))').first().isVisible().catch(() => false);
      const progressEl = page.locator('div:has-text("%"), span:has-text("%")').first();
      const hasProgress = await progressEl.isVisible().catch(() => false);

      if (isStopVisible || hasProgress) {
        renderActive = true;
        if (hasProgress) {
          const progressText = (await progressEl.innerText().catch(() => '')).trim();
          if (progressText && progressText.includes('%')) {
            console.log(chalk.blue(`⏳ Veo render progress: ${progressText}`));
          }
        }
      }

      // When rendering was active and now Stop button is gone and % is gone after at least 45s
      if (renderActive && !isStopVisible && !hasProgress && Date.now() - startTime > 45000) {
        console.log(chalk.bold.green('✓ Veo video render completely finished (100%)!'));
        break;
      }

      await page.waitForTimeout(pollInterval);
    }

    // Close any lingering picker popup
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(1500);

    // 8. Focus and open completed Video card specifically
    console.log(chalk.yellow('⏳ Opening completed video in preview player...'));
    const videoCards = page.locator('div:has(i:has-text("play_circle")), div:has(i:has-text("play_arrow")), div[aria-label*="video" i]');
    const vCount = await videoCards.count().catch(() => 0);
    if (vCount > 0) {
      console.log(chalk.cyan(`👉 Focusing completed video card (${vCount} video cards found)...`));
      await videoCards.last().click({ force: true });
      await page.waitForTimeout(2000);
      await videoCards.last().dblclick({ force: true }).catch(() => {});
      await page.waitForTimeout(3000);
    }

    const dir = path.dirname(options.outputPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    // 9. Extract video stream from video element src across all frames
    let videoSrc = '';
    for (let attempt = 0; attempt < 20; attempt++) {
      for (const f of page.frames()) {
        try {
          const src = await f.evaluate(() => {
            const v = document.querySelector('video') as HTMLVideoElement;
            if (v && (v.currentSrc || v.src)) return v.currentSrc || v.src;
            const s = document.querySelector('video source') as HTMLSourceElement;
            if (s && s.src) return s.src;
            return '';
          });
          if (src && src.length > 0) {
            videoSrc = src;
            break;
          }
        } catch {
          // continue
        }
      }
      if (videoSrc) {
        console.log(chalk.green(`✓ Video stream source URL detected: ${videoSrc.slice(0, 60)}...`));
        break;
      }
      await page.waitForTimeout(1000);
    }

    if (videoSrc) {
      console.log(chalk.yellow(`⏳ Fetching full video stream from authenticated session...`));
      await this.saveVideoToDisk(page, videoSrc, options.outputPath);
    }

    // 10. Fallback: Download via top bar Download button -> 1080p option if size < 1MB
    if (!fs.existsSync(options.outputPath) || fs.statSync(options.outputPath).size < 1000000) {
      console.log(chalk.yellow('⏳ Triggering fallback download via top-bar Download button...'));
      try {
        const downloadBtn = page.locator('button[aria-label*="download" i], button:has(i:has-text("download"))').first();
        if (await downloadBtn.isVisible().catch(() => false)) {
          console.log(chalk.cyan('👉 Found download button. Clicking to reveal options...'));
          await downloadBtn.click({ force: true }).catch(() => {});
          await page.waitForTimeout(1500);

          const resOption = page.locator('button:has-text("1080p"), div:has-text("1080p"), [role="menuitem"]:has-text("1080p"), button:has-text("Original size")').first();
          if (await resOption.isVisible().catch(() => false)) {
            console.log(chalk.green('👉 Clicking "1080p / Original size" download option...'));
            const downloadPromise = page.waitForEvent('download', { timeout: 35000 });
            await resOption.click({ force: true });
            const download = await downloadPromise;
            await download.saveAs(options.outputPath);
            console.log(chalk.green(`✓ Video file successfully saved via 1080p download!`));
          }
        }
      } catch (dlErr: any) {
        console.log(chalk.gray(`Fallback download note: ${dlErr.message}`));
      }
    }

    // 11. File Verification
    if (!fs.existsSync(options.outputPath)) {
      throw new Error(`Output video was not saved to: ${options.outputPath}`);
    }
    const stats = fs.statSync(options.outputPath);
    if (stats.size < 500000) {
      throw new Error(`Output video file size too small (${(stats.size / 1024).toFixed(1)} KB), likely incomplete.`);
    }

    console.log(chalk.bold.green(`🎉 10-second Veo Video successfully saved: ${options.outputPath} (${(stats.size / 1024 / 1024).toFixed(2)} MB)`));
    return { videoPath: options.outputPath, flowWorkspaceUrl };
  }

  public static async attachSourceImage(page: Page, imagePath: string): Promise<void> {
    if (!fs.existsSync(imagePath)) {
      throw new Error(`Source keyframe image not found on disk: ${imagePath}`);
    }

    const absPath = path.resolve(imagePath);
    console.log(chalk.gray(`👉 Verified file on disk: ${absPath} (${(fs.statSync(absPath).size / 1024).toFixed(1)} KB)`));

    // 1. Direct input[type="file"]
    const fileInput = page.locator('input[type="file"]').first();
    if ((await fileInput.count().catch(() => 0)) > 0) {
      try {
        console.log(chalk.cyan(`👉 Setting input files on <input type="file">...`));
        await fileInput.setInputFiles(absPath);
        await page.waitForTimeout(2000);
        return;
      } catch {
        // continue
      }
    }

    // 2. Prompt Bar + / Attach button
    const promptAttachBtn = page.locator('div:has(> [role="textbox"]) button:has(i:has-text("add")), div.prompt-bar button:has(i:has-text("add")), button[aria-label*="Add media" i], button[aria-label*="Attach" i]').first();
    if (await promptAttachBtn.isVisible().catch(() => false)) {
      try {
        const [fileChooser] = await Promise.all([
          page.waitForEvent('filechooser', { timeout: 3000 }).catch(() => null),
          promptAttachBtn.click().catch(() => {}),
        ]);
        if (fileChooser) {
          await fileChooser.setFiles(absPath);
          console.log(chalk.green(`✓ File attached via prompt bar file chooser.`));
          await page.waitForTimeout(2500);
          return;
        }
      } catch {
        // continue
      }
    }

    // 3. Add Media menu
    const addMediaBtn = page.locator('button:has-text("Add Media"), [aria-label*="Add Media" i], button:has-text("+")').first();
    if (await addMediaBtn.isVisible().catch(() => false)) {
      try {
        console.log(chalk.cyan(`👉 Opening Add Media menu...`));
        await addMediaBtn.click();
        await page.waitForTimeout(1000);

        const uploadMenuItem = page.locator('button:has-text("Upload media"), div[role="menuitem"]:has-text("Upload media"), text="Upload media"').first();
        if (await uploadMenuItem.isVisible().catch(() => false)) {
          const [fileChooser] = await Promise.all([
            page.waitForEvent('filechooser', { timeout: 5000 }),
            uploadMenuItem.click().catch(() => {}),
          ]);
          if (fileChooser) {
            await fileChooser.setFiles(absPath);
            console.log(chalk.green(`✓ File attached via "Upload media" file chooser.`));
            await page.waitForTimeout(2500);
            return;
          }
        }
      } catch {
        // continue
      }
    }
  }

  public static async switchModelToVeo(page: Page): Promise<void> {
    const modelPillSelectors = [
      'button:has-text("Nano Banana")',
      'div:has-text("Nano Banana")',
      'button:has-text("Imagen")',
      'button[aria-label*="model" i]',
    ];

    for (const selector of modelPillSelectors) {
      try {
        const pill = page.locator(selector).first();
        if (await pill.isVisible().catch(() => false)) {
          console.log(chalk.cyan(`👉 Opening model selector ("${selector}")...`));
          await pill.click();
          await page.waitForTimeout(1000);

          const veoOption = page.locator('div[role="menuitem"]:has-text("Veo"), button:has-text("Veo"), [role="option"]:has-text("Veo")').first();
          if (await veoOption.isVisible().catch(() => false)) {
            console.log(chalk.green('👉 Selecting "Veo" video model...'));
            await veoOption.click();
            await page.waitForTimeout(1500);
            return;
          }
        }
      } catch {
        // continue
      }
    }
  }

  public static async setVideoDuration10s(page: Page): Promise<void> {
    const durationBtn = page.locator('button:has-text("10s"), div:has-text("10s"), [role="button"]:has-text("10s")').first();
    if (await durationBtn.isVisible().catch(() => false)) {
      await durationBtn.click().catch(() => {});
      await page.waitForTimeout(1000);
      return;
    }

    for (const selector of FLOW_SELECTORS.video.duration10sSelector) {
      try {
        const btn = page.locator(selector).first();
        if (await btn.isVisible().catch(() => false)) {
          await btn.click();
          await page.waitForTimeout(1000);
          return;
        }
      } catch {
        // continue
      }
    }
  }

  public static async handleAssistantApproval(page: Page): Promise<boolean> {
    const approveLocators = [
      page.getByText('Approve, do not ask again', { exact: false }),
      page.getByText('Approve', { exact: false }),
      page.locator('button:has-text("Approve")'),
      page.locator('[role="button"]:has-text("Approve")'),
      page.locator('div:has-text("Approve")'),
    ];

    for (const loc of approveLocators) {
      try {
        const count = await loc.count().catch(() => 0);
        for (let i = 0; i < count; i++) {
          const el = loc.nth(i);
          if (await el.isVisible().catch(() => false)) {
            console.log(chalk.bold.green('👉 Clicking "Approve" button in Flow Assistant...'));
            await el.click({ force: true }).catch(() => {});
            await page.waitForTimeout(1500);
            return true;
          }
        }
      } catch {
        // continue
      }
    }
    return false;
  }

  public static async saveVideoToDisk(page: Page, src: string, outputPath: string): Promise<void> {
    if (src.startsWith('blob:')) {
      const buffer = await page.evaluate(async (blobUrl) => {
        const response = await fetch(blobUrl);
        const blob = await response.blob();
        return new Promise<number[]>((resolve) => {
          const reader = new FileReader();
          reader.onloadend = () => {
            const arr = new Uint8Array(reader.result as ArrayBuffer);
            resolve(Array.from(arr));
          };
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
