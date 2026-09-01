import * as path from 'path';
import * as fs from 'fs';
import { chromium, BrowserContext, Page } from 'playwright';
import chalk from 'chalk';

export interface BrowserContextOptions {
  headless?: boolean;
  profileDir?: string;
  viewport?: { width: number; height: number };
}

export class BrowserManager {
  private context: BrowserContext | null = null;
  private profileDir: string;

  constructor(profileDir = './.browser-profile') {
    this.profileDir = path.resolve(process.cwd(), profileDir);
  }

  public getProfileDir(): string {
    return this.profileDir;
  }

  public async launch(options: BrowserContextOptions = {}): Promise<BrowserContext> {
    if (!fs.existsSync(this.profileDir)) {
      fs.mkdirSync(this.profileDir, { recursive: true });
    }

    const isHeadless = options.headless ?? false; // Default to headed for user visibility

    console.log(chalk.gray(`Launching persistent Chrome context from: ${this.profileDir}`));

    this.context = await chromium.launchPersistentContext(this.profileDir, {
      headless: isHeadless,
      channel: 'chrome',
      viewport: options.viewport || { width: 1440, height: 900 },
      args: [
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-blink-features=AutomationControlled',
      ],
      acceptDownloads: true,
    });

    return this.context;
  }

  public async getPage(): Promise<Page> {
    if (!this.context) {
      throw new Error('Browser context is not launched yet. Call launch() first.');
    }
    const pages = this.context.pages();
    return pages.length > 0 ? pages[0] : await this.context.newPage();
  }

  public async captureErrorScreenshot(page: Page, logsDir: string, tag = 'error'): Promise<string> {
    if (!fs.existsSync(logsDir)) {
      fs.mkdirSync(logsDir, { recursive: true });
    }
    const filename = `error-screenshot-${tag}-${Date.now()}.png`;
    const filepath = path.join(logsDir, filename);
    try {
      await page.screenshot({ path: filepath, fullPage: true });
      console.log(chalk.red(`📸 Error snapshot saved to: ${filepath}`));
      return filepath;
    } catch (e: any) {
      console.warn(`Failed to capture screenshot: ${e.message}`);
      return '';
    }
  }

  public async close(): Promise<void> {
    if (this.context) {
      await this.context.close();
      this.context = null;
    }
  }
}
