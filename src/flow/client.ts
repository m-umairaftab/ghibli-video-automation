import * as readline from 'readline';
import { Page } from 'playwright';
import chalk from 'chalk';
import { BrowserManager, BrowserEngine } from '../browser/context.js';
import { FLOW_SELECTORS } from '../browser/selectors.js';
import { HumanInteraction } from '../browser/human-interaction.js';
import { FlowImageGenerator } from './image-generator.js';
import { FlowVideoGenerator } from './video-generator.js';

export interface FlowClientConfig {
  profileDir?: string;
  browserEngine?: BrowserEngine;
  flowUrl?: string;
  headless?: boolean;
  debug?: boolean;
}

export class FlowClient {
  private browserManager: BrowserManager;
  private flowUrl: string;
  private headless: boolean;
  private debug: boolean;

  constructor(config: FlowClientConfig = {}) {
    this.browserManager = new BrowserManager(config.profileDir, config.browserEngine);
    this.flowUrl = config.flowUrl || 'https://labs.google/fx/tools/flow';
    this.headless = config.headless ?? false;
    this.debug = config.debug ?? false;
  }

  /**
   * Executes a single image generation POC safely.
   */
  public async generateSingleImagePOC(
    prompt: string,
    outputPath: string,
    logsDir: string
  ): Promise<string> {
    console.log(chalk.cyan('🚀 Launching Google Flow Single-Image POC Driver...'));
    await this.browserManager.launch({ headless: this.headless });
    const page = await this.browserManager.getPage();

    try {
      console.log(chalk.yellow(`⏳ Navigating to Google Flow portal: ${this.flowUrl}`));
      await page.goto(this.flowUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });

      // 1. Initial Authentication Check
      await this.ensureAuthenticated(page);

      // 2. Run Image Generation
      const resultPath = await FlowImageGenerator.generateImage(page, prompt, {
        outputPath,
        logsDir,
        timeoutMs: 180000,
        debug: this.debug,
      });

      return resultPath.imagePath;
    } catch (err: any) {
      console.error(chalk.red(`\n❌ Flow Generation Error: ${err.message}`));
      await this.browserManager.captureErrorScreenshot(page, logsDir, 'flow-poc-failure');

      if (this.debug) {
        console.log(chalk.magenta.bold('\n🔍 DEBUG MODE ACTIVE: Browser remains open for manual inspection.'));
        console.log(chalk.bold('Press [ENTER] in this terminal when you are ready to close the browser...'));
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
        await new Promise((resolve) => rl.question('', () => { rl.close(); resolve(null); }));
      }

      throw err;
    } finally {
      await this.browserManager.close();
      console.log(chalk.gray('🔒 Browser session safely closed.'));
    }
  }

  /**
   * Executes a single 10-second image-to-video (Veo) generation POC safely.
   */
  public async generateSingleVideoPOC(
    imagePath: string,
    motionPrompt: string,
    outputPath: string,
    logsDir: string,
    durationSeconds = 10
  ): Promise<string> {
    console.log(chalk.cyan('🚀 Launching Google Flow Single-Video (Veo) POC Driver...'));
    await this.browserManager.launch({ headless: this.headless });
    const page = await this.browserManager.getPage();

    try {
      console.log(chalk.yellow(`⏳ Navigating to Google Flow portal: ${this.flowUrl}`));
      await page.goto(this.flowUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });

      // 1. Authentication Check
      await this.ensureAuthenticated(page);

      // 2. Run Image-to-Video Generation with 10-minute timeout
      const resultPath = await FlowVideoGenerator.generateVideoFromImage(page, {
        imagePath,
        motionPrompt,
        durationSeconds,
        outputPath,
        logsDir,
        timeoutMs: 600000, // 10 minutes for full Veo rendering & download
        debug: this.debug,
      });

      return resultPath.videoPath;
    } catch (err: any) {
      console.error(chalk.red(`\n❌ Flow Video Generation Error: ${err.message}`));
      await this.browserManager.captureErrorScreenshot(page, logsDir, 'flow-video-poc-failure');

      if (this.debug) {
        console.log(chalk.magenta.bold('\n🔍 DEBUG MODE ACTIVE: Browser remains open for manual inspection.'));
        console.log(chalk.bold('Press [ENTER] in this terminal when you are ready to close the browser...'));
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
        await new Promise((resolve) => rl.question('', () => { rl.close(); resolve(null); }));
      }

      throw err;
    } finally {
      await this.browserManager.close();
      console.log(chalk.gray('🔒 Browser session safely closed.'));
    }
  }

  /**
   * Checks whether the current page is an authentication / sign-in screen.
   */
  public static async isAuthPage(page: Page): Promise<boolean> {
    const url = page.url();
    if (url.includes('accounts.google.com') || url.includes('signin') || url.includes('ServiceLogin')) {
      return true;
    }
    const title = await page.title().catch(() => '');
    if (title.toLowerCase().includes('sign in')) {
      return true;
    }
    for (const selector of FLOW_SELECTORS.auth.signInButton) {
      if (await page.locator(selector).first().isVisible().catch(() => false)) {
        return true;
      }
    }
    return false;
  }

  /**
   * Validates if the user is authenticated in the persistent session.
   */
  public async ensureAuthenticated(page: Page): Promise<void> {
    console.log(chalk.yellow('⏳ Checking Google account authentication status...'));

    if (await FlowClient.isAuthPage(page)) {
      const windowLabel = this.browserManager.getEngine() === 'safari' ? 'Safari-engine (WebKit)' : 'Chrome';
      await HumanInteraction.waitForUserConfirmation(
        `Google sign-in required to continue.\nPlease log into your Google account in the opened ${windowLabel} window, complete 2FA if prompted, and wait for the Flow workspace to load.`
      );
      await page.waitForLoadState('domcontentloaded').catch(() => {});
      await page.waitForTimeout(3000);
      console.log(chalk.green(`✓ Authenticated session active at URL: ${page.url()}`));
    } else {
      console.log(chalk.green('✓ Authenticated session active.'));
    }
  }
}
