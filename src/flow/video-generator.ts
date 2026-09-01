import * as fs from 'fs';
import * as path from 'path';
import { Page, Frame, Locator } from 'playwright';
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
}

export class FlowVideoGenerator {
  /**
   * Automates the generation of a 10-second image-to-video clip using Google Flow (Veo).
   */
  public static async generateVideoFromImage(
    page: Page,
    options: VideoGenerationOptions
  ): Promise<string> {
    const duration = options.durationSeconds ?? 10;
    const timeout = options.timeoutMs || 600000; // 10 minutes for full Veo rendering
    const startTime = Date.now();

    console.log(chalk.cyan('\n🎬 Starting Google Flow Image-to-Video (Veo) Generation...'));
    console.log(chalk.gray(`Source Image:    ${options.imagePath}`));
    console.log(chalk.gray(`Target Duration: ${duration}s`));
    console.log(chalk.gray(`Motion Prompt:   "${options.motionPrompt.slice(0, 80)}..."\n`));

    // Remove any previously failed partial file
    if (fs.existsSync(options.outputPath)) {
      try {
        fs.unlinkSync(options.outputPath);
      } catch {}
    }

    // 1. Diagnostics & workspace entry
    await FlowImageGenerator.enterCreationWorkspace(page);
    await FlowImageGenerator.verifyNoBillingModals(page);

    // Close any lingering popovers
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(1000);

    // 2. Upload Source Keyframe Image
    console.log(chalk.yellow('⏳ Uploading source keyframe image to Flow workspace...'));
    await this.uploadSourceMedia(page, options.imagePath);

    // Dismiss any dropdown menu opened during media addition
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(1000);

    // 3. Select / focus the uploaded image on the canvas
    await this.selectLatestImageOnCanvas(page);

    // 4. Switch Model to Veo (Video Generation)
    console.log(chalk.yellow('⏳ Switching active studio model to Veo (Video)...'));
    await this.switchModelToVeo(page);

    // Wait for prompt bar to be idle if thinking
    for (let i = 0; i < 15; i++) {
      const isBusy = await page.locator('div[class*="prompt" i]:has-text("Thinking"), button:has(i:has-text("stop"))').first().isVisible().catch(() => false);
      if (!isBusy) break;
      await page.waitForTimeout(1000);
    }

    // 5. Enter Motion Prompt
    console.log(chalk.yellow('⏳ Locating prompt input for motion prompt...'));
    const inputResult = await FlowImageGenerator.findInputAcrossFrames(page, FLOW_SELECTORS.input.promptTextarea, 25000);

    if (!inputResult) {
      throw new Error(`Could not locate prompt input for motion prompt at URL: ${page.url()}`);
    }

    const { element: inputElement, frame } = inputResult;
    await inputElement.click();
    await inputElement.fill(options.motionPrompt);
    console.log(chalk.green('✓ Motion prompt filled successfully.'));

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

      // Check if generation explicitly failed in UI
      const failedMsg = page.locator('text="Failed", text="Something went wrong", text="couldn\'t find the keyframe"').first();
      if (await failedMsg.isVisible().catch(() => false)) {
        const errorText = await page.evaluate(() => {
          const el = document.querySelector('div:has(> i:has-text("warning")), div:has-text("Failed")');
          return el ? el.textContent : 'Veo generation reported failure on canvas';
        });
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

    // 8. Open Completed Video in Player
    console.log(chalk.yellow('⏳ Opening completed video in preview player...'));
    const chatVideoThumb = page.locator('div:has(i:has-text("play_circle")) img, div:has(i:has-text("play_arrow")) img').last();
    if (await chatVideoThumb.isVisible().catch(() => false)) {
      console.log(chalk.cyan('👉 Clicking video thumbnail in chat / canvas...'));
      await chatVideoThumb.click({ force: true });
      await page.waitForTimeout(3000);
    } else {
      const canvasCard = page.locator('div:has(i:has-text("play_circle")), div:has(i:has-text("play_arrow"))').last();
      if (await canvasCard.isVisible().catch(() => false)) {
        console.log(chalk.cyan('👉 Double-clicking video card on canvas...'));
        await canvasCard.dblclick({ force: true });
        await page.waitForTimeout(3000);
      }
    }

    const dir = path.dirname(options.outputPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    // 9. Extract video from video element src first via evaluation across frames
    let videoSrc = '';
    for (let attempt = 0; attempt < 15; attempt++) {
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

    // 10. Fallback: Download via top bar Download button -> 1080p option with safe wait
    if (!fs.existsSync(options.outputPath) || fs.statSync(options.outputPath).size < 100000) {
      console.log(chalk.yellow('⏳ Triggering download via top-bar Download button...'));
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
    if (stats.size === 0) {
      throw new Error(`Downloaded video file is 0 bytes at: ${options.outputPath}`);
    }

    console.log(chalk.bold.green(`\n✅ Raw video successfully saved! (${(stats.size / 1024 / 1024).toFixed(2)} MB)`));
    console.log(chalk.white(`Output: ${options.outputPath}\n`));

    return options.outputPath;
  }

  /**
   * Selects the most recently uploaded/added image on the canvas.
   */
  public static async selectLatestImageOnCanvas(page: Page): Promise<void> {
    try {
      await page.waitForTimeout(2000);
      const canvasImages = page.locator('div[class*="canvas" i] img, div[class*="media" i] img, div[class*="card" i] img');
      const count = await canvasImages.count().catch(() => 0);
      if (count > 0) {
        console.log(chalk.cyan(`👉 Selecting latest uploaded image on canvas (${count} images present)...`));
        await canvasImages.last().click({ force: true }).catch(() => {});
        await page.waitForTimeout(1000);
      }
    } catch {
      // continue
    }
  }

  /**
   * Switches the model selector pill to Veo / Video mode.
   */
  public static async switchModelToVeo(page: Page): Promise<void> {
    const modelPillSelectors = [
      'button:has-text("Nano Banana")',
      'div:has-text("Nano Banana")',
      'button[aria-label*="model" i]',
      'button:has-text("Imagen")',
      'div:has-text("Imagen")',
    ];

    for (const selector of modelPillSelectors) {
      try {
        const pill = page.locator(selector).first();
        if (await pill.isVisible().catch(() => false)) {
          console.log(chalk.cyan(`👉 Found model selector pill ("${selector}"). Clicking to open model menu...`));
          await pill.click();
          await page.waitForTimeout(1000);

          const veoOption = page
            .locator('div[role="menuitem"]:has-text("Veo"), button:has-text("Veo"), li:has-text("Veo"), [role="option"]:has-text("Veo")')
            .first();

          if (await veoOption.isVisible().catch(() => false)) {
            console.log(chalk.green('👉 Selecting "Veo" video generation model from menu...'));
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

  /**
   * Confirms assistant generation approval buttons (e.g. "Approve, do not ask again" / "Approve").
   */
  public static async handleAssistantApproval(page: Page): Promise<boolean> {
    const approveLocators = [
      page.getByText('Approve, do not ask again', { exact: false }),
      page.getByText('Approve', { exact: false }),
      page.locator('button:has-text("Approve")'),
      page.locator('[role="button"]:has-text("Approve")'),
      page.locator('div:has-text("Approve")'),
      page.locator('text=Approve'),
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

  /**
   * Uploads the source keyframe image via top "Add Media" button or prompt bar "+" button.
   */
  public static async uploadSourceMedia(page: Page, imagePath: string): Promise<void> {
    const resolvedPath = path.resolve(process.cwd(), imagePath);
    if (!fs.existsSync(resolvedPath)) {
      throw new Error(`Source keyframe image file does not exist on disk: ${resolvedPath}`);
    }

    console.log(chalk.cyan(`👉 Verified file on disk: ${resolvedPath} (${(fs.statSync(resolvedPath).size / 1024).toFixed(1)} KB)`));

    // Try Top Bar "Add Media" button
    const addMediaBtn = page.locator('button:has-text("Add Media"), [aria-label*="Add Media" i]').first();
    if (await addMediaBtn.isVisible().catch(() => false)) {
      console.log(chalk.cyan('👉 Found top-bar "Add Media" button. Clicking and listening for file chooser...'));
      const [fileChooser] = await Promise.all([
        page.waitForEvent('filechooser', { timeout: 4000 }).catch(() => null),
        addMediaBtn.click().catch(() => {}),
      ]);

      if (fileChooser) {
        await fileChooser.setFiles(resolvedPath);
        console.log(chalk.green('✓ File uploaded via "Add Media" file chooser.'));
        await page.waitForTimeout(3000);
        return;
      }
    }

    // Try Prompt Bar "+" button
    const promptPlusBtn = page.locator('div[class*="prompt" i] button:has(i:has-text("add")), button[aria-label*="Add" i]').first();
    if (await promptPlusBtn.isVisible().catch(() => false)) {
      console.log(chalk.cyan('👉 Found prompt bar "+" button. Clicking and listening for file chooser...'));
      const [fileChooser] = await Promise.all([
        page.waitForEvent('filechooser', { timeout: 4000 }).catch(() => null),
        promptPlusBtn.click().catch(() => {}),
      ]);

      if (fileChooser) {
        await fileChooser.setFiles(resolvedPath);
        console.log(chalk.green('✓ File uploaded via prompt bar file chooser.'));
        await page.waitForTimeout(3000);
        return;
      }
    }

    // Fallback: direct input[type="file"]
    const fileInput = page.locator('input[type="file"]').first();
    if ((await fileInput.count().catch(() => 0)) > 0) {
      console.log(chalk.cyan('👉 Setting input files on <input type="file">...'));
      await fileInput.setInputFiles(resolvedPath);
      await page.waitForTimeout(3000);
    }
  }

  private static async saveVideoToDisk(page: Page, src: string, outputPath: string): Promise<void> {
    const dir = path.dirname(outputPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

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
