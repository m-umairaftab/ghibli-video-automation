import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { Page, Locator, Frame } from 'playwright';
import chalk from 'chalk';
import { FLOW_SELECTORS } from '../browser/selectors.js';
import { HumanInteraction } from '../browser/human-interaction.js';
import { videoModelLabel, aspectRatioLabel } from '../core/config.js';
import { FlowClient } from './client.js';
import { FlowGenerationTimeoutError } from './errors.js';

export interface GenerationOptions {
  outputPath: string;
  referenceImagePaths?: string[];
  logsDir: string;
  timeoutMs?: number;
  debug?: boolean;
  flowWorkspaceUrl?: string;
  /** Video model id to set in Flow's agent settings (settings visit is shared with video gen). */
  agentVideoModel?: string;
  /** Aspect ratio id (see ASPECT_RATIO_LABELS) to set in Flow's agent settings — confirmed live 2026-09-07, see CLAUDE.md. */
  aspectRatio?: string;
}

export class FlowImageGenerator {
  /**
   * Helper to compute SHA-256 of a file buffer or disk path.
   */
  public static getHash(filePath: string): string {
    if (!fs.existsSync(filePath)) return '';
    const buf = fs.readFileSync(filePath);
    return crypto.createHash('sha256').update(buf).digest('hex');
  }

  /**
   * Navigates past landing page, onboarding modals, or project selection into the active studio workspace.
   */
  public static async enterCreationWorkspace(page: Page, flowWorkspaceUrl?: string, debug?: boolean): Promise<string> {
    if (flowWorkspaceUrl) {
      console.log(chalk.yellow(`⏳ Navigating to existing Flow workspace: ${flowWorkspaceUrl}`));
      await page.goto(flowWorkspaceUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await page.waitForTimeout(2000);

      // Dismiss any welcome modal if it somehow appears
      await this.dismissWelcomeModals(page);

      // Verify it's a valid workspace (e.g., prompt input exists)
      const isWorkspace = await this.findInputAcrossFrames(page, FLOW_SELECTORS.input.promptTextarea, 5000);
      if (!isWorkspace) {
        if (page.url().includes('/project/')) {
          await this.findInputAcrossFrames(page, FLOW_SELECTORS.input.promptTextarea, 10000).catch(() => null);
        }
        const doubleCheck = await this.findInputAcrossFrames(page, FLOW_SELECTORS.input.promptTextarea, 2000);
        if (!doubleCheck) {
          throw new Error(`Failed to resume Flow workspace. URL ${flowWorkspaceUrl} did not load a valid project interface. Aborting to prevent silent fallback.`);
        }
      }
      return page.url();
    }

    console.log(chalk.yellow('⏳ Checking if on landing page, welcome modal, or creation workspace...'));
    await page.waitForTimeout(2500);

    // 1. Dismiss any welcome / onboarding modal if present
    await this.dismissWelcomeModals(page);

    // 2. Check if redirected to Google OAuth Sign-in. isAuthPage() alone has
    //    previously false-positived on a genuinely logged-in dashboard
    //    (confirmed again live 2026-09-08 — see FlowClient.isGenuinelyOnAuthPage),
    //    so give it a moment to settle and prefer real dashboard evidence.
    if (await FlowClient.isGenuinelyOnAuthPage(page)) {
      console.log(chalk.yellow('⚠️ Redirected to Google Sign-in for Flow workspace.'));
      await HumanInteraction.waitForUserConfirmation(
        'Google sign-in required to access Google Flow.\nPlease log into your Google account in the opened browser window and wait until you are redirected back to the Flow landing page.'
      );
      await page.waitForLoadState('domcontentloaded').catch(() => {});
      await page.waitForTimeout(4000);
      console.log(chalk.green(`✓ Returned from authentication to URL: ${page.url()}`));
    }

    // 3. If Flow dropped us straight into a project workspace, and its prompt
    //    input is present, we're already done.
    if (page.url().includes('/project/')) {
      const alreadyInWorkspace = await this.findInputAcrossFrames(page, FLOW_SELECTORS.input.promptTextarea, 8000);
      if (alreadyInWorkspace) {
        console.log(chalk.green(`✓ Already in a Flow workspace: ${page.url()}`));
        return page.url();
      }
    }

    // 3.5. A Google account that has never used Flow before lands on the public
    //    marketing/overview page (labs.google/fx/tools/flow) instead of the
    //    authenticated app dashboard — confirmed live 2026-09-08 on a brand-new
    //    account via an error screenshot: the page shows a "Create with Google
    //    Flow" CTA, not "New project", and the dashboard only appears after
    //    that CTA is clicked. FLOW_SELECTORS.landing.createWithFlowButton
    //    already existed for exactly this but was never actually wired up
    //    anywhere, so this branch silently fell through to the "New project"
    //    poll below and timed out. An account that has used Flow before
    //    apparently skips straight to the dashboard, which is why this wasn't
    //    caught earlier.
    let onCreateFlowLanding = false;
    for (const selector of FLOW_SELECTORS.landing.createWithFlowButton) {
      if (await page.locator(selector).first().isVisible().catch(() => false)) {
        onCreateFlowLanding = true;
        break;
      }
    }
    if (onCreateFlowLanding) {
      console.log(chalk.cyan('👉 On the Flow marketing page — clicking "Create with Google Flow" to enter the app...'));
      for (const selector of FLOW_SELECTORS.landing.createWithFlowButton) {
        const btn = page.locator(selector).first();
        if (await btn.isVisible().catch(() => false)) {
          await btn.click().catch(() => {});
          break;
        }
      }
      await page.waitForLoadState('domcontentloaded').catch(() => {});
      await page.waitForTimeout(2500);
      await this.dismissWelcomeModals(page);
    }

    // 4. On the Flow landing/projects page, open a fresh project. The app is a
    //    heavy SPA — a single early visibility check misses the button while it
    //    is still hydrating, so poll for it (this was the "Could not locate Flow
    //    prompt input" failure: the check ran before "New project" rendered, the
    //    code fell through, and generateImage then looked for a prompt box that
    //    only exists *inside* a project). Confirmed live 2026-09-08 on a brand-new
    //    Google account: the real button (a <button class="new-project-button">
    //    with a "add" icon-ligature text node ahead of "New project") matches
    //    this selector fine and WAS visible on screen the instant the old 30s
    //    deadline fired (caught via error screenshot) — a cold first-time
    //    account's projects-page hydration, plus the extra "Create with Google
    //    Flow" hop above, can genuinely take longer than 30s, so this was a
    //    timing race rather than a stale selector. Widened to 60s.
    const newProjectSelector =
      'button:has-text("New project"), button:has-text("New Project"), button:has-text("Create new"), button:has-text("New flow"), [role="button"]:has-text("New project")';
    let newProjectBtn: Locator | null = null;
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) {
      await this.dismissWelcomeModals(page);
      const candidate = page.locator(newProjectSelector).first();
      if (await candidate.isVisible().catch(() => false)) {
        newProjectBtn = candidate;
        break;
      }
      await page.waitForTimeout(1000);
    }

    if (!newProjectBtn) {
      if (debug) {
        await HumanInteraction.waitForUserConfirmation(
          `Automation could not find a "New project" control on the Flow landing page (URL: ${page.url()}).\n` +
            `The Flow UI may have changed. Please manually open or create a project workspace yourself in the ` +
            `browser window (so its prompt box is visible), then press ENTER here to let automation continue from there.`
        );
        const manuallyReady = await this.findInputAcrossFrames(page, FLOW_SELECTORS.input.promptTextarea, 15000);
        if (manuallyReady) {
          console.log(chalk.green(`✓ Manual navigation succeeded — continuing from: ${page.url()}`));
          return page.url();
        }
        console.log(chalk.yellow('⚠️  Still no usable prompt input after manual navigation — failing as before.'));
      }
      throw new Error(
        `Could not find a "New project" control on the Flow landing page after 30s (URL: ${page.url()}). ` +
          `The Flow UI has likely changed again — re-run a selector inspection before retrying.`
      );
    }

    console.log(chalk.cyan('👉 Clicking "New project" to open a fresh Flow workspace...'));
    await newProjectBtn.click();
    await page.waitForLoadState('domcontentloaded').catch(() => {});
    try {
      await page.waitForURL('**/project/*', { timeout: 20000 });
    } catch {
      console.log(chalk.yellow('Warning: URL did not change to /project/* in time, continuing...'));
    }

    // 5. Confirm the workspace actually loaded a usable prompt input before
    //    handing back — fail loudly rather than let a later step guess.
    const workspaceReady = await this.findInputAcrossFrames(page, FLOW_SELECTORS.input.promptTextarea, 20000);
    if (!workspaceReady) {
      throw new Error(
        `Opened a Flow project (${page.url()}) but no prompt input appeared within 20s — the in-workspace selectors (FLOW_SELECTORS.input.promptTextarea) may be stale.`
      );
    }
    console.log(chalk.green(`✓ Flow workspace ready: ${page.url()}`));
    return page.url();
  }

  private static async dismissWelcomeModals(page: Page): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      let modalFound = false;
      // Scoped to actual dialogs/banners — must NOT match the assistant panel's
      // own "Close" button (that hides the chat we need).
      const dismissSelectors = [
        'button:has-text("Get started with Flow")',
        '[role="dialog"] button:has-text("Get started")',
        '[role="dialog"] button:has-text("Dismiss")',
        '[role="dialog"] button[aria-label*="Dismiss" i]',
        '[role="dialog"] button[aria-label*="Close" i]',
        '[role="alertdialog"] button[aria-label*="Close" i]',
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
  }

  // ---------------------------------------------------------------------
  // Conversational-Flow primitives — the current Flow drives every generation
  // through an AI assistant chat that reasons, may ask a follow-up, then drops
  // results on the canvas.
  // ---------------------------------------------------------------------

  /**
   * Prepended to every image prompt so the assistant produces an image directly
   * instead of a clarifying question, a plan, or an annotated model sheet.
   */
  public static readonly IMAGE_GENERATION_DIRECTIVE =
    '[TASK] Generate exactly one image from the description below and place it on the canvas. ' +
    'Do NOT ask any clarifying questions. Do NOT reply with a text explanation or a plan. ' +
    'Do NOT create a document or a model sheet. Do NOT render any text, letters, labels, ' +
    'captions or watermarks inside the image. Produce the image directly, now.';

  private static readonly NUDGE_MESSAGE =
    'Generate the image now. Output only the image on the canvas — no questions, no text reply.';

  /**
   * Ensure the assistant chat panel is open AND hydrated — the composer being
   * present is the reliable "panel ready" signal, and once it is there the
   * panel-header controls ("New session") are deterministically present too.
   * Not optional: throws if the panel never comes up.
   */
  public static async openAssistantPanel(page: Page): Promise<void> {
    if (await this.findInputAcrossFrames(page, FLOW_SELECTORS.input.promptTextarea, 10000)) return;

    for (const selector of FLOW_SELECTORS.chat.panelToggle) {
      const btn = page.locator(selector).first();
      if (await btn.isVisible().catch(() => false)) {
        await btn.click().catch(() => {});
        await page.waitForTimeout(1500);
        if (await this.findInputAcrossFrames(page, FLOW_SELECTORS.input.promptTextarea, 8000)) return;
      }
    }

    // Reliable last resort: a reload brings the panel + composer back.
    await page.goto(page.url(), { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
    await page.waitForTimeout(6000);
    if (await this.findInputAcrossFrames(page, FLOW_SELECTORS.input.promptTextarea, 12000)) return;

    throw new Error(
      `The Flow assistant chat panel never opened at ${page.url()} — FLOW_SELECTORS.chat.panelToggle / input.promptTextarea may be stale.`
    );
  }

  // Keyed by `never|<video model label>` — a `run` that does references (no
  // model) then scenes (with model) re-enters once for the model.
  private static agentConfigured = new Set<string>();

  /**
   * ONCE per (process, video model, aspect ratio): open Flow's agent settings and
   *  1. set "Confirm before generating" → Never so generations proceed without a
   *     manual click. This is an explicit, supported automation assumption — it
   *     spends the PRO plan's included allowance and is NOT a credit purchase.
   *     `verifyNoBillingModals()` remains the hard guard against a real paywall.
   *  2. select the requested video model.
   *  3. select the requested aspect ratio (confirmed live 2026-09-07 — see
   *     CLAUDE.md "Aspect ratio (vertical/horizontal output)"; still
   *     best-effort/never throws if the control isn't found on a future
   *     Flow UI change).
   * Then reload the page: the settings sub-panel has no reliable close control
   * and left open it hides the composer. `handleAssistantApproval` covers a
   * stray confirm that still slips through.
   */
  public static async configureAgent(page: Page, opts: { videoModel?: string; aspectRatio?: string } = {}): Promise<void> {
    const wantLabel = opts.videoModel ? videoModelLabel(opts.videoModel) : null;
    const wantRatioLabel = opts.aspectRatio ? aspectRatioLabel(opts.aspectRatio) : null;
    const key = `never|${wantLabel ?? ''}|${wantRatioLabel ?? ''}`;
    if (this.agentConfigured.has(key)) return;

    try {
      let tune: Locator | null = null;
      for (const selector of FLOW_SELECTORS.settings.openButton) {
        const candidate = page.locator(selector).last();
        if (await candidate.isVisible().catch(() => false)) {
          tune = candidate;
          break;
        }
      }
      if (!tune) {
        console.log(chalk.gray('⚙️  Agent-settings button not found — relying on handleAssistantApproval for confirms.'));
        return;
      }
      await tune.click().catch(() => {});
      await page.waitForTimeout(1800);

      let changed = false;

      // 1. Confirm before generating → Never
      const never = page.locator('[role="radio"]:has-text("Never"), label:has-text("Never")').first();
      if (await never.isVisible().catch(() => false)) {
        if ((await never.getAttribute('aria-checked').catch(() => null)) !== 'true') {
          await never.click().catch(() => {});
          changed = true;
          console.log(chalk.yellow('⚙️  Flow agent "Confirm before generating" → Never.'));
        }
      }

      // 2. Video model — the video model button shows an Omni/Veo label (the
      //    image model button shows "Nano Banana"), so target by that.
      if (wantLabel) {
        const modelBtn = page.locator('button:has-text("Omni"), button:has-text("Veo")').last();
        const current = (await modelBtn.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
        if ((await modelBtn.isVisible().catch(() => false)) && !current.includes(wantLabel)) {
          await modelBtn.click().catch(() => {});
          await page.waitForTimeout(900);
          const opt = page
            .locator(
              `[role="option"]:has-text("${wantLabel}"), [role="menuitem"]:has-text("${wantLabel}"), li:has-text("${wantLabel}")`
            )
            .first();
          if (await opt.isVisible().catch(() => false)) {
            await opt.click().catch(() => {});
            changed = true;
            console.log(chalk.yellow(`⚙️  Flow video model → ${wantLabel}.`));
          } else {
            await page.keyboard.press('Escape').catch(() => {});
          }
        }
      }

      // 3. Aspect ratio — CONFIRMED live 2026-09-07 (lantern-lake, read-only
      //    DOM inspection, no credits spent; see FLOW_SELECTORS.settings and
      //    CLAUDE.md "Aspect ratio (vertical/horizontal output)"). Two
      //    independent role="radio" groups (image generation: 5 options;
      //    video generation: 2 options, 16:9/9:16 only) are both already
      //    visible once the panel is open — no dropdown to click open first.
      //    A text substring match on the label alone matches whichever
      //    group(s) actually contain that ratio, which is exactly the wanted
      //    behavior (set image AND video generation together in one pass).
      if (wantRatioLabel) {
        const radios = page.locator(`[role="radio"]:has-text("${wantRatioLabel}")`);
        const count = await radios.count().catch(() => 0);
        let radiosChanged = 0;
        for (let i = 0; i < count; i++) {
          const radio = radios.nth(i);
          if (!(await radio.isVisible().catch(() => false))) continue;
          if ((await radio.getAttribute('aria-checked').catch(() => null)) === 'true') continue;
          await radio.click().catch(() => {});
          radiosChanged++;
        }
        if (radiosChanged > 0) {
          changed = true;
          console.log(chalk.yellow(`⚙️  Flow aspect ratio → ${wantRatioLabel} (${radiosChanged} generation mode(s)).`));
        } else if (count === 0) {
          console.log(chalk.gray(`⚙️  Aspect-ratio control ("${wantRatioLabel}") not found in Flow's settings panel — leaving as-is.`));
        }
      }

      if (changed) {
        const save = page.locator('button:has-text("Save")').last();
        if (await save.isVisible().catch(() => false)) await save.click().catch(() => {});
        await page.waitForTimeout(1500);
      } else {
        console.log(chalk.gray('⚙️  Flow agent already configured for unattended runs.'));
      }
      this.agentConfigured.add(key);

      // Reload to dismiss the settings sub-panel.
      await page.goto(page.url(), { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
      await page.waitForTimeout(6000);
    } catch {
      // best effort — handleAssistantApproval covers the confirm prompt otherwise
    }
  }

  /**
   * Click "New session" so this generation starts with no prior conversation
   * context. `openAssistantPanel()` must have run first, so this is a single
   * deterministic check, not a polling loop.
   *
   * A missing "New session" control is a SUPPORTED degraded mode, not an error:
   * every prompt is wrapped in a self-contained imperative directive and output
   * is selected by before/after asset-id diff, so leftover conversation context
   * cannot corrupt a result — at worst it makes the assistant chattier. Returns
   * whether a fresh session was actually started.
   */
  public static async startFreshSession(page: Page): Promise<boolean> {
    for (const selector of FLOW_SELECTORS.chat.newSession) {
      const btn = page.locator(selector).first();
      if (await btn.isVisible().catch(() => false)) {
        console.log(chalk.cyan('👉 Starting a fresh assistant session.'));
        await btn.click().catch(() => {});
        await page.waitForTimeout(2500);
        return true;
      }
    }
    console.log(
      chalk.gray('ℹ️  No "New session" control — continuing in the current session (supported: prompts are self-contained).')
    );
    return false;
  }

  /** Count assistant response blocks currently rendered (for nudge detection). */
  public static async countAssistantMessages(page: Page): Promise<number> {
    let max = 0;
    for (const selector of FLOW_SELECTORS.chat.assistantMessage) {
      const n = await page.locator(selector).count().catch(() => 0);
      if (n > max) max = n;
    }
    return max;
  }

  /** Types the prompt into the chat composer and clicks the send button. */
  public static async sendChatPrompt(page: Page, text: string): Promise<void> {
    const inputResult = await this.findInputAcrossFrames(page, FLOW_SELECTORS.input.promptTextarea, 25000);
    if (!inputResult) {
      throw new Error(`Could not locate the Flow chat composer. Inspected ${page.frames().length} frames at ${page.url()}`);
    }
    const { element, frame } = inputResult;
    await element.click();
    await element.fill(text);
    await page.waitForTimeout(600);

    for (const selector of FLOW_SELECTORS.input.generateButton) {
      try {
        const btn = frame.locator(selector).first();
        if ((await btn.isVisible().catch(() => false)) && !(await btn.isDisabled().catch(() => false))) {
          await btn.click();
          return;
        }
      } catch {
        // continue
      }
    }
    // Fallback: Enter (chat composers usually submit on Enter, newline on Shift+Enter)
    await element.press('Enter');
  }

  /**
   * Polls until a genuinely-new generated asset appears (id not in `beforeMedia`)
   * and its count is stable. If the assistant answers with text and produces no
   * image, sends up to two nudges. Throws on decline or timeout.
   */
  public static async waitForNewImageAsset(
    page: Page,
    beforeMedia: Map<string, string>,
    startTime: number,
    timeout: number,
    beforeVisible: Set<string> = new Set()
  ): Promise<string[]> {
    const baselineMsgs = await this.countAssistantMessages(page);
    let nudges = 0;
    let lastNewCount = 0;
    let stableChecks = 0;
    let sawBusy = false;
    let idleSinceMs = Date.now();
    // Flow doesn't remove/disable the "Approve this generation, costing N
    // credits?" prompt from the DOM once it's been actioned — left
    // unguarded, handleAssistantApproval matched and re-clicked the SAME
    // already-resolved button on every ~2.5s poll for the rest of the
    // (up to 600s) wait. One generation request needs at most one approval;
    // stop looking for one after the first successful click.
    let approved = false;

    while (Date.now() - startTime < timeout) {
      await this.verifyNoBillingModals(page);
      if (!approved) {
        approved = await this.handleAssistantApproval(page);
      }

      for (const selector of FLOW_SELECTORS.chat.declineText) {
        const el = page.locator(selector).first();
        if (await el.isVisible().catch(() => false)) {
          const shown = (await el.innerText().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 160);
          // "I couldn't generate..." also fires for purely technical/format
          // refusals (e.g. an aspect ratio the video model doesn't support)
          // that have nothing to do with content policy — mislabeling those
          // as a policy block sends the author chasing story-content changes
          // that can't possibly fix it. Distinguish by wording.
          if (/aspect ratio|resolution|format|not supported|isn't supported/i.test(shown)) {
            throw new Error(
              `Google Flow refused this prompt for a technical/format reason (not content policy): "${shown || selector}". ` +
                `A single occurrence can be transient — retry as-is once before investigating the source image's dimensions/aspect ratio.`
            );
          }
          throw new Error(
            `Google Flow refused this prompt on content-safety grounds: "${shown || selector}". ` +
              `This is a policy block, not a bug — adjust the prompt/story (e.g. a character that reads as a minor, ` +
              `or realistic sensitive content) and retry.`
          );
        }
      }

      const nowMedia = await this.collectGeneratedMediaMap(page);
      let newIds = [...nowMedia.keys()].filter((id) => !beforeMedia.has(id));
      let newSrcs = newIds.map((id) => nowMedia.get(id)!).filter(Boolean);

      // Fallback: Flow's served asset URL may not match the known
      // name=<uuid>/googleusercontent patterns (the UI/CDN changed again) —
      // also treat any <img>/<video> src that's newly visible since the
      // prompt was sent as a candidate, so a real generation isn't missed
      // just because collectGeneratedMediaMap's pattern is stale.
      if (newSrcs.length === 0) {
        const nowVisible = await this.collectVisibleImageSrcs(page);
        const newVisible = nowVisible.filter((src) => !beforeVisible.has(src));
        if (newVisible.length > 0) newSrcs = newVisible;
      }

      let busy = false;
      for (const selector of FLOW_SELECTORS.chat.busyIndicator) {
        if (await page.locator(selector).first().isVisible().catch(() => false)) {
          busy = true;
          break;
        }
      }
      if (busy) {
        sawBusy = true;
        idleSinceMs = Date.now();
      }

      if (newSrcs.length > 0 && !busy) {
        stableChecks = newSrcs.length === lastNewCount ? stableChecks + 1 : 0;
        lastNewCount = newSrcs.length;
        if (stableChecks >= 2) {
          return newSrcs;
        }
      }

      // Stalled: no image, not busy, and the assistant has posted a new message
      // (a question / refusal-to-just-do-it). Nudge it — UNLESS a generation
      // has already been approved (`approved` above). Once Flow accepts a
      // real request it can sit in its own server-side queue for a long time
      // ("...currently waiting in the queue due to high demand...") — and
      // that acknowledgment text stays in the DOM indefinitely, even hours
      // after the asset is actually ready, so checking *what it says* is not
      // a reliable signal (confirmed live: identical wording, 2+ hours
      // apart, one of those times with the asset long since finished).
      // `approved` is reliable because it reflects OUR OWN action, not
      // Flow's UI text. Nudging an already-approved, already-queued request
      // doesn't speed anything up — Flow can read it as a brand-new ask and
      // spawn extra, unwanted generations while the original one is still
      // pending. Once approved, just keep polling for the real asset.
      const msgs = await this.countAssistantMessages(page);
      const stalledMs = Date.now() - idleSinceMs;
      if (newSrcs.length === 0 && !busy && !approved && msgs > baselineMsgs + nudges && stalledMs > 20000) {
        if (nudges >= 2) {
          throw new Error(
            `The Flow assistant answered with text but produced no image after ${nudges} nudges (${page.url()}).`
          );
        }
        nudges++;
        console.log(chalk.yellow(`⚠️  Assistant stalled without generating — nudge ${nudges}/2...`));
        await this.sendChatPrompt(page, FlowImageGenerator.NUDGE_MESSAGE);
        idleSinceMs = Date.now();
      }

      await page.waitForTimeout(2500);
    }

    // Timed out — last look before failing.
    const finalMedia = await this.collectGeneratedMediaMap(page);
    const finalNew = [...finalMedia.keys()].filter((id) => !beforeMedia.has(id));
    if (finalNew.length > 0) return finalNew.map((id) => finalMedia.get(id)!).filter(Boolean);

    const finalVisible = await this.collectVisibleImageSrcs(page);
    const finalNewVisible = finalVisible.filter((src) => !beforeVisible.has(src));
    if (finalNewVisible.length > 0) {
      console.log(
        chalk.yellow(
          `⚠️  Primary asset-id pattern found nothing, but ${finalNewVisible.length} new image(s) appeared on the page since the prompt was sent — using those (Flow's asset URL scheme may have changed).`
        )
      );
      return finalNewVisible;
    }

    // Diagnostics: dump what images ARE on the page so a real "changed URL
    // scheme" case (as opposed to a genuine no-generation failure) can be
    // root-caused from the log instead of guessed at.
    console.log(chalk.gray(`Diagnostics - ${finalVisible.length} visible image src(s) on page at timeout: ${finalVisible.slice(0, 10).join(' | ')}`));

    throw new FlowGenerationTimeoutError(
      `No new generated image asset appeared after ${timeout / 1000}s at ${page.url()}` +
        `${sawBusy ? ' (generation started but never surfaced an asset)' : ' (assistant may have only replied with text)'}.`
    );
  }

  /**
   * Attaches reference/source images into the chat composer via the "+" media
   * picker: open it, upload the files, then "Add to Prompt". Used for scene
   * keyframe master references and for the image-to-video source frame.
   */
  public static async attachReferenceImages(page: Page, referenceImagePaths: string[]): Promise<void> {
    const validPaths = referenceImagePaths.filter((p) => fs.existsSync(p)).map((p) => path.resolve(p));
    if (validPaths.length === 0) return;

    console.log(chalk.cyan(`\n🖼️  Attaching ${validPaths.length} image(s) to the prompt...`));
    for (const p of validPaths) {
      console.log(chalk.gray(`  - ${path.basename(p)} (${(fs.statSync(p).size / 1024).toFixed(1)} KB)`));
    }

    // 1. Open the "+" media picker next to the composer.
    const addSelectors = [
      'button[aria-label*="add ingredients" i]', // current Flow UI (2026-09): "Add ingredients to the prompt box"
      'button.add-menu-trigger',
      'button:has(i:text-is("add_2"))',
      'button:has(i:text-is("add"))',
      'button[aria-label*="add media" i]',
      'button[aria-label*="attach" i]',
    ];
    let opened = false;
    for (const selector of addSelectors) {
      const btn = page.locator(selector).first();
      if (await btn.isVisible().catch(() => false)) {
        await btn.click().catch(() => {});
        await page.waitForTimeout(1500);
        opened = true;
        break;
      }
    }

    // 2. Feed the files. The picker exposes a hidden <input type=file accept=image/*>;
    //    a "Upload media" affordance opens a native chooser as a fallback.
    let filesSet = false;
    const fileInput = page.locator('input[type="file"]').first();
    if ((await fileInput.count().catch(() => 0)) > 0) {
      try {
        await fileInput.setInputFiles(validPaths);
        filesSet = true;
      } catch {
        // fall through to the chooser
      }
    }
    if (!filesSet) {
      // Deliberately separate locators, tried in order — NOT one comma-joined
      // selector with .first(). Flow's "Upload media" label is nested
      // (<button><span class="mdc-button__label"><span class="upload-container">
      // <mat-icon>...<span class="upload-text">Upload media</span></span></span></button>),
      // and combining `button:has-text(...)` with a bare `text="Upload media"`
      // alternative let `.first()` resolve to that innermost <span> instead of
      // the actual clickable <button> — clicking the span didn't reliably
      // trigger the file chooser, so this silently no-op'd.
      const uploadSelectors = [
        'button:has-text("Upload media")',
        '[role="menuitem"]:has-text("Upload media")',
      ];
      for (const selector of uploadSelectors) {
        const uploadBtn = page.locator(selector).first();
        if (!(await uploadBtn.isVisible().catch(() => false))) continue;
        try {
          const [chooser] = await Promise.all([
            page.waitForEvent('filechooser', { timeout: 6000 }),
            uploadBtn.click(),
          ]);
          if (chooser) {
            await chooser.setFiles(validPaths);
            filesSet = true;
            break;
          }
        } catch {
          // try the next selector
        }
      }
    }

    if (!filesSet) {
      console.log(chalk.yellow('⚠️  Could not attach reference images (no file input / upload control found).'));
      await page.keyboard.press('Escape').catch(() => {});
      return;
    }

    // 3. A first-upload-ever "Rights to use this image" consent dialog can
    //    block the picker underneath it — dismiss it before looking for
    //    "Add to Prompt", or that click silently no-ops behind the overlay.
    await page.waitForTimeout(2000);
    const agreeBtn = page.locator('button:has-text("I agree")').first();
    if (await agreeBtn.isVisible().catch(() => false)) {
      await agreeBtn.click().catch(() => {});
      await page.waitForTimeout(1000);
    }

    // 4. Let the upload settle, then confirm with "Add to Prompt".
    await page.waitForTimeout(2000);
    const addToPrompt = page
      .locator('button:has-text("Add to Prompt"), button:has-text("Add to prompt"), button:has-text("Insert")')
      .first();
    let confirmed = false;
    if (await addToPrompt.isVisible().catch(() => false)) {
      await addToPrompt.click().catch(() => {});
      await page.waitForTimeout(2000);
      confirmed = true;
    } else {
      await page.keyboard.press('Escape').catch(() => {});
    }

    if (confirmed) {
      console.log(chalk.green(`✓ ${validPaths.length} image(s) attached to the prompt.`));
    } else {
      console.log(chalk.yellow('⚠️  Uploaded the file but never found an "Add to Prompt" control to confirm — the reference may not actually be attached.'));
    }
    await page.waitForTimeout(1500);
  }

  /**
   * Attaches Flow's own named preset voices (e.g. "Kore", "Gacrux" — browsed
   * via the "+" asset picker's Voices tab) to the current prompt, one per
   * speaking character, so the Omni video model's dialogue voicing is pinned
   * to the same voice every time that character speaks — the audio
   * equivalent of attaching a character's master reference image. When a
   * `performance` string is given, it's typed into that voice's "Customize
   * Performance (optional)" field before confirming — this is how an "18-
   * year-old"-sounding preset gets steered toward e.g. an actual 72-year-old
   * grandmother, using the same text as Character.voiceDescription rather
   * than asking the author to write the same thing twice. Skips (with a
   * warning, never throws) a name that isn't found in the library — a
   * typo'd or renamed preset must not abort the whole scene generation.
   */
  public static async attachVoiceReferences(page: Page, voices: { name: string; performance?: string }[]): Promise<void> {
    const byName = new Map<string, string | undefined>();
    for (const v of voices) {
      const name = v.name?.trim();
      if (name && !byName.has(name)) byName.set(name, v.performance?.trim());
    }
    const entries = [...byName.entries()].map(([name, performance]) => ({ name, performance }));
    if (entries.length === 0) return;

    console.log(chalk.cyan(`\n🎙️  Attaching ${entries.length} voice reference(s) to the prompt: ${entries.map((v) => v.name).join(', ')}`));

    for (const { name, performance } of entries) {
      let opened = false;
      for (const selector of FLOW_SELECTORS.input.attachMediaButton) {
        const btn = page.locator(selector).first();
        if (await btn.isVisible().catch(() => false)) {
          await btn.click().catch(() => {});
          await page.waitForTimeout(1200);
          opened = true;
          break;
        }
      }
      if (!opened) {
        console.log(chalk.yellow(`⚠️  Could not open the asset picker to attach voice "${name}" — skipping.`));
        continue;
      }

      let onVoicesTab = false;
      for (const selector of FLOW_SELECTORS.voice.voicesTab) {
        const tab = page.locator(selector).first();
        if (await tab.isVisible().catch(() => false)) {
          await tab.click().catch(() => {});
          await page.waitForTimeout(1000);
          onVoicesTab = true;
          break;
        }
      }
      if (!onVoicesTab) {
        console.log(chalk.yellow(`⚠️  Could not find the Voices tab — skipping voice "${name}".`));
        await page.keyboard.press('Escape').catch(() => {});
        continue;
      }

      const search = page.locator(FLOW_SELECTORS.voice.searchAssets.join(', ')).first();
      if (await search.isVisible().catch(() => false)) {
        await search.fill(name).catch(() => {});
        await page.waitForTimeout(800);
      }

      const row = page.getByText(name, { exact: false }).first();
      if (!(await row.isVisible().catch(() => false))) {
        console.log(chalk.yellow(`⚠️  Voice preset "${name}" not found in the Voices library — skipping.`));
        await page.keyboard.press('Escape').catch(() => {});
        continue;
      }
      await row.click().catch(() => {});
      await page.waitForTimeout(800);

      if (performance) {
        const perfBox = page.locator(FLOW_SELECTORS.voice.performanceTextarea.join(', ')).first();
        if (await perfBox.isVisible().catch(() => false)) {
          await perfBox.fill(performance).catch(() => {});
          await page.waitForTimeout(400);
          console.log(chalk.gray(`  Customized performance for "${name}": ${performance}`));
        }
      }

      // "Select voice" only appears as a distinct confirm step when the list
      // wasn't already narrowed to one row — click it if present, but don't
      // treat its absence as failure: a search that matches a single exact
      // preset can attach directly on row-click.
      const selectBtn = page.locator(FLOW_SELECTORS.voice.selectVoiceButton.join(', ')).first();
      if (await selectBtn.isVisible().catch(() => false)) {
        await selectBtn.click().catch(() => {});
        await page.waitForTimeout(1200);
      }

      const chip = page.locator(FLOW_SELECTORS.voice.voiceChip.join(', ')).first();
      if (await chip.isVisible().catch(() => false)) {
        console.log(chalk.green(`✓ Voice "${name}" attached.`));
      } else {
        console.log(chalk.yellow(`⚠️  Could not confirm voice "${name}" was attached (no chip found) — continuing without it.`));
        await page.keyboard.press('Escape').catch(() => {});
      }
    }
  }

  /**
   * Automates the generation of a single keyframe image with strict lifecycle synchronization, reference hash duplicate guards, and card focusing.
   */
  public static async generateImage(
    page: Page,
    prompt: string,
    options: GenerationOptions
  ): Promise<{ imagePath: string; flowWorkspaceUrl: string }> {
    const timeout = options.timeoutMs || 180000;
    const startTime = Date.now();

    console.log(chalk.cyan(`\n🎨 Starting Google Flow Image Generation...`));

    // 1. Navigation step into workspace
    const flowWorkspaceUrl = await this.enterCreationWorkspace(page, options.flowWorkspaceUrl, options.debug);

    // 2. Credit & Paywall Pre-Flight Check
    await this.verifyNoBillingModals(page);

    // 3. One-time: configure the agent (auto-generate + video model; reloads the
    //    page). Then open the assistant panel and start a FRESH session so no
    //    prior conversation context ("I already made X — want Y next?") derails
    //    this generation.
    await this.configureAgent(page, { videoModel: options.agentVideoModel, aspectRatio: options.aspectRatio });
    await this.openAssistantPanel(page);
    await this.startFreshSession(page);
    await this.verifyNoBillingModals(page);

    // 4. Attach reference images (scenes only) into the chat composer.
    if (options.referenceImagePaths && options.referenceImagePaths.length > 0) {
      await this.attachReferenceImages(page, options.referenceImagePaths);
    }

    // Collect reference file hashes to guard against accidental reference capture
    const refHashes = (options.referenceImagePaths || [])
      .filter((p) => fs.existsSync(p))
      .map((p) => this.getHash(p));

    // Also include hashes of previous scene keyframes if they exist in the project
    const scenesDir = path.dirname(path.dirname(options.outputPath));
    if (fs.existsSync(scenesDir)) {
      const sceneFolders = fs.readdirSync(scenesDir).filter((f) => f.startsWith('scene-'));
      for (const folder of sceneFolders) {
        const prevImagePath = path.join(scenesDir, folder, 'image.png');
        if (fs.existsSync(prevImagePath) && prevImagePath !== options.outputPath) {
          const h = this.getHash(prevImagePath);
          if (h && !refHashes.includes(h)) refHashes.push(h);
        }
      }
    }

    // 5. Baseline generated media, then send the prompt as an imperative
    //    instruction the assistant can't turn into a question or a document.
    const beforeMedia = await this.collectGeneratedMediaMap(page);
    const beforeVisible = new Set(await this.collectVisibleImageSrcs(page));
    console.log(
      chalk.gray(`Diagnostics - Generation start: ${new Date(startTime).toISOString()}, baseline assets: ${beforeMedia.size}`)
    );

    const wrapped = `${FlowImageGenerator.IMAGE_GENERATION_DIRECTIVE}\n\n[IMAGE DESCRIPTION]\n${prompt}`;
    await this.sendChatPrompt(page, wrapped);
    console.log(chalk.green('✓ Prompt sent to the Flow assistant.'));

    // 6. Wait for a genuinely-new asset; nudge the assistant if it stalls.
    console.log(chalk.yellow(`⏳ Waiting for the generated image (timeout: ${timeout / 1000}s)...`));
    const candidateSrcs = await this.waitForNewImageAsset(page, beforeMedia, startTime, timeout, beforeVisible);
    console.log(chalk.cyan(`👉 ${candidateSrcs.length} new generated asset(s).`));

    // 9. Semantic identity tracking & validation (Hash checks)
    let selectedSrc = '';
    const tempPath = `${options.outputPath}.tmp`;
    
    for (let i = candidateSrcs.length - 1; i >= 0; i--) {
      const candidateSrc = candidateSrcs[i];
      console.log(chalk.gray(`Evaluating candidate image ${candidateSrc.substring(0, 40)}...`));
      try {
        await this.saveImageToDisk(page, candidateSrc, tempPath);
        const candidateHash = this.getHash(tempPath);
        console.log(chalk.gray(`Diagnostics - Candidate SHA-256: ${candidateHash}`));
        
        if (refHashes.includes(candidateHash)) {
          console.log(chalk.red(`⚠️ Candidate rejected: Byte-identical to an attached reference or previous scene.`));
          if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
          continue; // try next candidate
        }
        
        console.log(chalk.green(`✓ Candidate accepted: Unique hash confirmed (Selection reason: Genuine new generation).`));
        selectedSrc = candidateSrc;
        
        // Move temp file to final output path
        fs.renameSync(tempPath, options.outputPath);
        break;
      } catch (e: any) {
        console.log(chalk.yellow(`⚠️ Failed to download/hash candidate: ${e.message}`));
        if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
      }
    }

    if (!selectedSrc) {
      throw new Error('All generated output candidates were rejected (hash collisions with references/previous scenes) or failed to download. Failing loudly.');
    }

    console.log(chalk.green(`✅ Image successfully saved to: ${options.outputPath}`));
    return { imagePath: options.outputPath, flowWorkspaceUrl };
  }

  /**
   * The assistant asks "kick off this generation, costing N credits?" with
   * Approve / "Approve, do not ask again" / Reject rows (`configureAgent`
   * normally forces "Confirm before generating" → Never, but a stray prompt
   * still slips through occasionally). Click the NEWEST such prompt — older,
   * already-resolved ones linger in the transcript and clicking those is a
   * no-op — and strongly prefer "do not ask again" so it stops for the rest of
   * the run. The rows aren't <button>s, so match on text and click the nearest
   * clickable ancestor. Returns true if it clicked something.
   *
   * Billing safety: this calls `verifyNoBillingModals` first, so it can never
   * click through a "buy credits" / "add payment" / "upgrade" paywall — those
   * throw and halt the run before any approval happens.
   */
  public static async handleAssistantApproval(page: Page): Promise<boolean> {
    await this.verifyNoBillingModals(page);

    const byText = [
      page.getByText('Approve, do not ask again', { exact: true }),
      page.getByText(/^approve,?\s*don'?t ask again$/i),
      page.getByText('Approve', { exact: true }),
      page.getByText('Confirm', { exact: true }),
    ];

    for (const loc of byText) {
      const n = await loc.count().catch(() => 0);
      if (n === 0) continue;
      const el = loc.last();
      if (!(await el.isVisible().catch(() => false))) continue;

      const label = (await el.innerText().catch(() => 'confirm')).replace(/\s+/g, ' ').trim();
      console.log(chalk.bold.green(`👉 Approving generation ("${label}")...`));
      await el.scrollIntoViewIfNeeded().catch(() => {});
      // The label sits inside a clickable row/menuitem — click that, not the span.
      const handle = await el.elementHandle().catch(() => null);
      if (handle) {
        await page
          .evaluate((node) => {
            const box = (node as HTMLElement).closest(
              'button,[role="button"],[role="menuitem"],[role="menuitemradio"],li,[data-testid]'
            ) as HTMLElement | null;
            (box || (node as HTMLElement)).click();
          }, handle)
          .catch(() => {});
      } else {
        await el.click().catch(() => {});
      }
      await page.waitForTimeout(1300);

      // If the "costing N credits" prompt is still up, fall back to a plain click.
      const stillAsking = await page
        .locator('text=/costing \\d+ credits|kick off this|would you like me to generate/i')
        .last()
        .isVisible()
        .catch(() => false);
      if (stillAsking) {
        await el.click({ force: true }).catch(() => {});
        await page.waitForTimeout(1200);
      }
      return true;
    }
    return false;
  }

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
   * Maps every rendered generated-media asset id -> its <img> src, across all
   * frames. The id is the stable `name=<uuid>` in Flow's media redirect URL
   * (…/api/trpc/media.getMediaUrlRedirect?name=<uuid>); googleusercontent
   * lightbox URLs are keyed by their own path as a fallback. Used to diff the
   * canvas before/after a generation so only genuinely-new assets are picked.
   */
  public static async collectGeneratedMediaMap(page: Page): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    for (const frame of page.frames()) {
      let srcs: string[] = [];
      try {
        srcs = await frame.$$eval('img, video, source', (els) =>
          els.flatMap((e) => {
            const m = e as HTMLImageElement & HTMLVideoElement & HTMLSourceElement;
            return [m.currentSrc, m.src, m.poster].filter(Boolean) as string[];
          })
        );
      } catch {
        // frame detached mid-scan — ignore
      }
      for (const src of srcs) {
        if (!src) continue;
        const nameMatch = src.match(/[?&]name=([0-9a-fA-F-]{16,})/);
        if (nameMatch) {
          if (!map.has(nameMatch[1])) map.set(nameMatch[1], src);
          continue;
        }
        // Current scheme (confirmed live 2026-09-04): every generated asset is
        // served as `https://flow.google.com/asb/<opaque id>` with an optional
        // `=s<N>-rw` size suffix. The id before the `=` is the stable key. This
        // replaced the `media.getMediaUrlRedirect?name=<uuid>` form above, which
        // no longer appears anywhere — without this branch every asset fell
        // through to the much looser "any newly visible <img>" fallback.
        const asbMatch = src.match(/\/asb\/([A-Za-z0-9_-]{16,})/);
        if (asbMatch) {
          if (!map.has(asbMatch[1])) map.set(asbMatch[1], src);
          continue;
        }
        if (src.includes('googleusercontent.com/') && !src.includes('=s32') && !src.includes('avatar')) {
          const key = src.split('=')[0];
          if (!map.has(key)) map.set(key, src);
        }
      }
    }
    return map;
  }

  public static async collectVisibleImageSrcs(page: Page): Promise<string[]> {
    const srcs: string[] = [];
    for (const frame of page.frames()) {
      try {
        // Same element set as collectGeneratedMediaMap (img/video/source) so
        // this broader fallback also catches a genuinely-new <video> asset,
        // not just images.
        const frameImages = await frame.$$eval('img, video, source', (els) =>
          els
            .flatMap((e) => {
              const m = e as HTMLImageElement & HTMLVideoElement & HTMLSourceElement;
              return [m.currentSrc, m.src, m.poster].filter(Boolean) as string[];
            })
            .filter((src) => {
              if (!src || src.length === 0) return false;
              if (src.includes('data:image/svg')) return false;
              if (src.includes('avatar') || src.includes('profile') || src.includes('icon')) return false;
              if (src.includes('googlelogo') || src.includes('gstatic.com')) return false;
              if (src.includes('/ogw/')) return false; // Google account profile-photo path segment
              // Google's `=s<N>-...` size suffix is used for both tiny avatar
              // thumbnails (=s32-c-mo) AND full-size generated assets
              // (=s512-rw) — only exclude the small (avatar-range) sizes.
              const sizeMatch = src.match(/[?&=]s(\d+)-/);
              if (sizeMatch && parseInt(sizeMatch[1], 10) <= 128) return false;
              return true;
            })
        );
        srcs.push(...frameImages);
      } catch {
        // ignore
      }
    }
    return Array.from(new Set(srcs));
  }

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
      let buffer: number[] | null = null;
      try {
        const result = await page.evaluate(async (url) => {
          const response = await fetch(url);
          const contentType = response.headers.get('content-type') || '';
          if (!response.ok || (!contentType.startsWith('image/') && !contentType.startsWith('video/'))) {
            return { ok: false as const, status: response.status, contentType };
          }
          const arrayBuf = await response.arrayBuffer();
          return { ok: true as const, bytes: Array.from(new Uint8Array(arrayBuf)) };
        }, src);
        if (result.ok) buffer = result.bytes;
      } catch {
        // fall through to the canvas extraction below
      }

      if (!buffer) {
        // Some of Flow's asset URLs are single-use/protected — a direct
        // fetch() re-request fails (e.g. HTTP 400) even though the <img>
        // element already loaded it successfully. Fall back to reading the
        // already-decoded pixels straight off that element via canvas,
        // which needs no new network request.
        buffer = await this.extractLoadedImageBytes(page, src);
      }

      if (!buffer) {
        throw new Error(`Failed to download image from ${src.slice(0, 100)} — fetch failed and no matching loaded <img> element could be extracted via canvas.`);
      }
      fs.writeFileSync(outputPath, Buffer.from(buffer));
    }
  }

  /**
   * Reads already-decoded pixel bytes off a loaded <img> whose src/currentSrc
   * matches, via an offscreen canvas — used when saveImageToDisk's direct
   * fetch() re-request fails (e.g. a single-use/protected asset URL). Only
   * works for same-origin images (a cross-origin image without CORS headers
   * taints the canvas and export throws, caught below as a clean null).
   */
  private static async extractLoadedImageBytes(page: Page, src: string): Promise<number[] | null> {
    for (const frame of page.frames()) {
      try {
        const dataUrl: string | null = await frame.evaluate((targetSrc) => {
          const img = Array.from(document.querySelectorAll('img')).find(
            (i) => (i as HTMLImageElement).currentSrc === targetSrc || (i as HTMLImageElement).src === targetSrc
          ) as HTMLImageElement | undefined;
          if (!img || !img.complete || img.naturalWidth === 0) return null;
          const canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth;
          canvas.height = img.naturalHeight;
          const ctx = canvas.getContext('2d');
          if (!ctx) return null;
          try {
            ctx.drawImage(img, 0, 0);
            return canvas.toDataURL('image/png');
          } catch {
            return null; // tainted (cross-origin) canvas — can't export
          }
        }, src);
        if (dataUrl) {
          return Array.from(Buffer.from(dataUrl.replace(/^data:image\/\w+;base64,/, ''), 'base64'));
        }
      } catch {
        // frame detached mid-scan — try the next one
      }
    }
    return null;
  }
}
