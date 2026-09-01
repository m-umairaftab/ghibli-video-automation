import * as fs from 'fs';
import * as path from 'path';
import { Page, Frame, Locator } from 'playwright';
import chalk from 'chalk';
import { FLOW_SELECTORS } from '../browser/selectors.js';
import { HumanInteraction } from '../browser/human-interaction.js';
import { FlowClient } from './client.js';

export interface GenerationOptions {
  timeoutMs?: number;
  logsDir: string;
  outputPath: string;
  debug?: boolean;
}

export class FlowImageGenerator {
  /**
   * Diagnostic DOM inspection: logs detailed information about the current page structure.
   */
  public static async logPageDiagnostics(page: Page): Promise<void> {
    const url = page.url();
    const title = await page.title().catch(() => 'unknown');
    console.log(chalk.blue('\n--- 🔍 Flow Page DOM Diagnostics ---'));
    console.log(`🌐 Current URL:   ${chalk.white(url)}`);
    console.log(`📑 Page Title:    ${chalk.white(title)}`);

    const frames = page.frames();
    console.log(`🖼️  Frames count:  ${frames.length} (including main frame)`);

    for (let fIdx = 0; fIdx < frames.length; fIdx++) {
      const frame = frames[fIdx];
      const frameName = frame.name() || `Frame #${fIdx}`;
      try {
        const textareas = await frame.$$('textarea');
        const contenteditables = await frame.$$('[contenteditable="true"]');
        const roleTextboxes = await frame.$$('[role="textbox"]');
        const buttons = await frame.$$('button, [role="button"]');
        const images = await frame.$$('img');

        console.log(`\n  [${frameName}] elements:`);
        console.log(`    - Textareas:         ${textareas.length}`);
        console.log(`    - Contenteditable:   ${contenteditables.length}`);
        console.log(`    - Role="textbox":    ${roleTextboxes.length}`);
        console.log(`    - Buttons:           ${buttons.length}`);
        console.log(`    - Images:            ${images.length}`);

        const allCandidates = [...textareas, ...contenteditables, ...roleTextboxes];
        for (let i = 0; i < Math.min(allCandidates.length, 5); i++) {
          const el = allCandidates[i];
          const tagName = await el.evaluate((e) => e.tagName.toLowerCase());
          const placeholder = await el.getAttribute('placeholder').catch(() => null);
          const ariaLabel = await el.getAttribute('aria-label').catch(() => null);
          const role = await el.getAttribute('role').catch(() => null);
          const isVisible = await el.isVisible().catch(() => false);
          console.log(
            `      👉 Input #${i + 1}: <${tagName}> placeholder="${placeholder}" aria-label="${ariaLabel}" role="${role}" isVisible=${isVisible}`
          );
        }

        const buttonTexts: string[] = [];
        for (let i = 0; i < Math.min(buttons.length, 15); i++) {
          const btn = buttons[i];
          const text = (await btn.innerText().catch(() => '')).trim().replace(/\n/g, ' ');
          const aria = await btn.getAttribute('aria-label').catch(() => null);
          const label = text || aria;
          if (label && label.length > 0 && !buttonTexts.includes(label)) {
            buttonTexts.push(label);
          }
        }
        console.log(`    - Visible Buttons: ${buttonTexts.map((t) => `"${t}"`).join(', ')}`);
      } catch (e: any) {
        console.log(`    ⚠️ Error inspecting frame ${frameName}: ${e.message}`);
      }
    }
    console.log(chalk.blue('------------------------------------\n'));
  }

  /**
   * Navigates past landing page, onboarding modals, or project selection into the active studio workspace.
   */
  public static async enterCreationWorkspace(page: Page): Promise<void> {
    console.log(chalk.yellow('⏳ Checking if on landing page, welcome modal, or creation workspace...'));

    await page.waitForTimeout(2000);

    // 1. Dismiss any welcome / onboarding modal if present
    for (let attempt = 0; attempt < 6; attempt++) {
      let modalFound = false;
      const dismissSelectors = [
        'button:has-text("Get started with Flow")',
        'button:has-text("Get started")',
        'button:has-text("Dismiss")',
        'button[aria-label*="Dismiss" i]',
        'button:has(i:has-text("close"))',
        'button[aria-label*="Close" i]',
      ];
      for (const selector of dismissSelectors) {
        try {
          const btn = page.locator(selector).first();
          if (await btn.isVisible()) {
            console.log(chalk.cyan(`👉 Dismissing modal/banner ("${selector}")...`));
            await btn.click();
            await page.waitForTimeout(1000);
            modalFound = true;
            break;
          }
        } catch {
          // continue
        }
      }
      if (!modalFound) break;
    }

    // 2. Check if redirected to Google OAuth Sign-in
    if (await FlowClient.isAuthPage(page)) {
      console.log(chalk.yellow('⚠️ Redirected to Google Sign-in for Flow workspace.'));
      await HumanInteraction.waitForUserConfirmation(
        'Google sign-in required to access Google Flow / AI Test Kitchen.\nPlease log into your Google account in the opened Chrome window and wait until you are redirected back to the Flow workspace.'
      );
      await page.waitForLoadState('domcontentloaded').catch(() => {});
      await page.waitForTimeout(4000);
      console.log(chalk.green(`✓ Returned from authentication to URL: ${page.url()}`));
    }

    // 3. Enter project workspace
    if (!page.url().includes('/project/')) {
      console.log(chalk.yellow('⏳ Entering creation project workspace...'));

      const projectTargetSelectors = [
        'button:has-text("New project")',
        'button:has-text("add_2 New project")',
        'button[aria-label*="New project" i]',
        'button:has-text("Create new")',
        'a[href*="/project/"]',
        'div:has-text("Edit project")',
        'div[class*="project" i]',
      ];

      for (const selector of projectTargetSelectors) {
        try {
          const target = page.locator(selector).first();
          if (await target.isVisible()) {
            console.log(chalk.cyan(`👉 Clicking "${selector}" to enter project...`));
            await target.click({ force: true });
            await page.waitForURL((url) => url.pathname.includes('/project/'), { timeout: 15000 }).catch(() => {});
            await page.waitForTimeout(3000);
            if (page.url().includes('/project/')) {
              return;
            }
          }
        } catch {
          // continue
        }
      }
    }
  }

  /**
   * Switches model selector to Image mode (Nano Banana Pro / Imagen) if currently on Veo.
   */
  public static async switchModelToImage(page: Page): Promise<void> {
    const modelPillSelectors = [
      'button:has-text("Veo")',
      'div:has-text("Veo")',
      'button[aria-label*="model" i]',
    ];

    for (const selector of modelPillSelectors) {
      try {
        const pill = page.locator(selector).first();
        if (await pill.isVisible().catch(() => false)) {
          console.log(chalk.cyan(`👉 Found model selector pill ("${selector}"). Switching to Image model...`));
          await pill.click();
          await page.waitForTimeout(1000);

          const imgOption = page
            .locator('div[role="menuitem"]:has-text("Nano Banana"), button:has-text("Nano Banana"), div[role="menuitem"]:has-text("Imagen"), button:has-text("Imagen")')
            .first();

          if (await imgOption.isVisible().catch(() => false)) {
            console.log(chalk.green('👉 Selecting Image generation model from menu...'));
            await imgOption.click();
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
   * Confirms assistant generation approval buttons if present.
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
   * Automates the generation of a single keyframe image using Google Flow / Image workspace.
   */
  public static async generateImage(
    page: Page,
    prompt: string,
    options: GenerationOptions
  ): Promise<string> {
    const timeout = options.timeoutMs || 180000;
    const startTime = Date.now();

    console.log(chalk.cyan(`\n🎨 Starting Google Flow Image Generation...`));

    // 1. Diagnostic Dump of initial page
    await this.logPageDiagnostics(page);

    // 2. Navigation step into workspace
    await this.enterCreationWorkspace(page);

    // 3. Post-navigation Diagnostic Dump
    await this.logPageDiagnostics(page);

    // 4. Credit & Paywall Pre-Flight Check
    await this.verifyNoBillingModals(page);

    // 5. Ensure model is set for Image generation
    await this.switchModelToImage(page);

    // 6. Locate prompt input across all frames
    console.log(chalk.yellow('⏳ Locating prompt input field...'));
    const inputResult = await this.findInputAcrossFrames(page, FLOW_SELECTORS.input.promptTextarea, 15000);

    if (!inputResult) {
      console.error(chalk.red('❌ Could not locate Flow prompt input textarea.'));
      await this.logPageDiagnostics(page);
      throw new Error(
        `Could not locate Flow prompt input. Inspected ${page.frames().length} frames at URL: ${page.url()}`
      );
    }

    const { element: inputElement, frame } = inputResult;
    console.log(chalk.green('✓ Prompt input element located. Filling prompt...'));

    await inputElement.click();
    await inputElement.fill(prompt);
    console.log(chalk.green('✓ Prompt filled successfully.'));

    // Count existing images before submit to detect new asset
    const initialImageSrcs = await this.collectVisibleImageSrcs(page);
    console.log(chalk.gray(`Initial image count in workspace: ${initialImageSrcs.length}`));

    // 7. Submit the prompt via generate button or keyboard shortcut
    console.log(chalk.yellow('⏳ Submitting generation request via prompt bar submit button...'));
    await this.submitPrompt(inputElement, frame);
    console.log(chalk.green('✓ Generation submitted successfully!'));

    // 8. Poll for Generation Completion with timeout & approval handler
    console.log(chalk.yellow(`⏳ Waiting for image generation to complete (timeout: ${timeout / 1000}s)...`));

    let generatedImageSrc = '';
    const pollInterval = 2500;

    while (Date.now() - startTime < timeout) {
      await this.verifyNoBillingModals(page);

      // Handle assistant spend approval if shown
      await this.handleAssistantApproval(page);

      // Check for any newly appeared image in workspace that wasn't in initialImageSrcs
      const currentImages = await this.collectVisibleImageSrcs(page);
      const newImages = currentImages.filter(
        (src) =>
          !initialImageSrcs.includes(src) &&
          !src.includes('avatar') &&
          !src.includes('profile') &&
          !src.includes('icon') &&
          !src.includes('data:image/svg')
      );

      if (newImages.length > 0) {
        generatedImageSrc = newImages[newImages.length - 1];
        console.log(chalk.green(`✓ New generated keyframe image detected in Flow workspace!`));
        break;
      }

      // Also check standard image selectors across all frames
      for (const f of page.frames()) {
        for (const selector of FLOW_SELECTORS.output.mediaGridImage) {
          try {
            const img = f.locator(selector).first();
            if (await img.isVisible().catch(() => false)) {
              const src = await img.getAttribute('src').catch(() => null);
              if (
                src &&
                (src.startsWith('data:image') ||
                  src.startsWith('blob:') ||
                  src.includes('googleusercontent.com') ||
                  src.includes('/fx/api/trpc/media')) &&
                !src.includes('avatar') &&
                !src.includes('profile') &&
                !initialImageSrcs.includes(src)
              ) {
                generatedImageSrc = src;
                console.log(chalk.green('✓ Generated keyframe image detected in Flow workspace!'));
                break;
              }
            }
          } catch {
            // continue
          }
        }
        if (generatedImageSrc) break;
      }

      if (generatedImageSrc) break;
      await page.waitForTimeout(pollInterval);
    }

    if (!generatedImageSrc) {
      throw new Error(`Generation timed out after ${timeout / 1000}s without detecting a completed image output.`);
    }

    // 9. Download and save asset to destination
    console.log(chalk.yellow(`⏳ Saving generated image asset to: ${options.outputPath}`));
    await this.saveImageToDisk(page, generatedImageSrc, options.outputPath);

    console.log(chalk.green(`✅ Image successfully saved to: ${options.outputPath}`));
    return options.outputPath;
  }

  /**
   * Submits prompt by targeting the circular submit arrow button in the prompt bar container or pressing Enter.
   */
  public static async submitPrompt(inputElement: Locator, frame: Frame): Promise<void> {
    for (const selector of FLOW_SELECTORS.input.generateButton) {
      try {
        const btn = frame.locator(selector).first();
        if (await btn.isVisible().catch(() => false)) {
          console.log(chalk.cyan(`👉 Clicking generate button ("${selector}")...`));
          await btn.click();
          return;
        }
      } catch {
        // continue
      }
    }

    // Fallback: Keyboard submit
    console.log(chalk.gray('Attempting keyboard submission (Enter / Meta+Enter)...'));
    await inputElement.press('Enter');
    await frame.page().waitForTimeout(300);
    await inputElement.press('Meta+Enter');
  }

  /**
   * Collects all currently rendered image sources on the page.
   */
  public static async collectVisibleImageSrcs(page: Page): Promise<string[]> {
    const srcs: string[] = [];
    for (const frame of page.frames()) {
      try {
        const frameImages = await frame.$$eval('img', (imgs) =>
          imgs
            .map((img) => img.src)
            .filter((src) => src && src.length > 0 && !src.includes('data:image/svg'))
        );
        srcs.push(...frameImages);
      } catch {
        // ignore
      }
    }
    return Array.from(new Set(srcs));
  }

  /**
   * Strict safety check: If any upgrade/billing modal appears, immediately stop.
   */
  public static async verifyNoBillingModals(page: Page): Promise<void> {
    for (const frame of page.frames()) {
      for (const selector of FLOW_SELECTORS.billingProtection.paywallIndicators) {
        const isVisible = await frame.locator(selector).first().isVisible().catch(() => false);
        if (isVisible) {
          throw new Error(
            `[CRITICAL COST SAFETY] Billing/Paywall prompt detected on screen ("${selector}"). Halting execution immediately. Zero financial cost rule preserved.`
          );
        }
      }
    }
  }

  public static async findInputAcrossFrames(page: Page, selectors: string[], timeoutMs: number) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      for (const frame of page.frames()) {
        for (const selector of selectors) {
          try {
            const el = frame.locator(selector).first();
            if (await el.isVisible().catch(() => false)) {
              return { element: el, frame };
            }
          } catch {
            // ignore
          }
        }
      }
      await page.waitForTimeout(500);
    }
    return null;
  }

  public static async saveImageToDisk(page: Page, src: string, outputPath: string): Promise<void> {
    const dir = path.dirname(outputPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    if (src.startsWith('data:image')) {
      const base64Data = src.replace(/^data:image\/\w+;base64,/, '');
      fs.writeFileSync(outputPath, Buffer.from(base64Data, 'base64'));
    } else if (src.startsWith('blob:')) {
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
