import { Page } from 'playwright';
import chalk from 'chalk';
import { BrowserManager } from '../browser/context.js';
import { FlowClient } from '../flow/client.js';
import { FlowImageGenerator } from '../flow/image-generator.js';

export interface BrowserSessionOptions {
  flowUrl: string;
  workspaceUrl?: string;
  headless: boolean;
  debug: boolean;
}

/**
 * Shared "launch browser, navigate to the persisted Flow workspace (or the
 * landing page on a brand-new project), ensure authenticated" sequence.
 * Previously hand-copied across MasterReferenceGenerator, ScenePipelineRunner,
 * and the `run` CLI command, with details already drifting between copies.
 */
export async function ensureBrowserSession(browserManager: BrowserManager, options: BrowserSessionOptions): Promise<Page> {
  await browserManager.launch({ headless: options.headless });
  const page = await browserManager.getPage();

  console.log(chalk.yellow(`⏳ Navigating to Flow: ${options.workspaceUrl || options.flowUrl}`));
  await page.goto(options.workspaceUrl || options.flowUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });

  const flowClient = new FlowClient({
    profileDir: browserManager.getProfileDir(),
    browserEngine: browserManager.getEngine(),
    flowUrl: options.flowUrl,
    headless: options.headless,
    debug: options.debug,
  });
  await flowClient.ensureAuthenticated(page);

  return page;
}

/**
 * Best-effort workspace reset between generation items (a scene, or a
 * character/location reference). Deliberately swallows its own failure —
 * this is only a proactive nicety; the next item's own generateImage() call
 * re-navigates to the workspace as its first step regardless — so a nav
 * hiccup here must never be attributed to the item that just succeeded.
 */
export async function resetWorkspaceForNext(page: Page, workspaceUrl: string | undefined, justCompletedLabel: string): Promise<void> {
  try {
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(1000);
    await FlowImageGenerator.enterCreationWorkspace(page, workspaceUrl);
  } catch (navErr: any) {
    console.log(
      chalk.yellow(`⚠️  Could not proactively reset the workspace after ${justCompletedLabel} (will retry automatically when the next item starts generating): ${navErr.message}`)
    );
  }
}
