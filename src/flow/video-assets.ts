import * as fs from 'fs';
import * as path from 'path';
import { Page } from 'playwright';
import chalk from 'chalk';
import { FLOW_SELECTORS } from '../browser/selectors.js';

/**
 * Flow's project canvas renders a finished clip as a POSTER `<img>` inside an
 * Angular `<flow-video-tile>` element. Confirmed live 2026-09-04 (lantern-lake
 * workspace, read-only inspection): there is NO `<video>` element anywhere in
 * the DOM — not on the canvas, and not in the media detail view either — and
 * no `content-type: video/*` response ever crosses the network for a canvas
 * page. Video bytes are only reachable by clicking the tile open and using
 * Flow's own "Download media" control, which hands the browser a `blob:` URL
 * and fires a real download event.
 *
 * This module is that path: enumerate video tiles, diff them against a
 * baseline taken before a generation was requested, and download a specific
 * one to disk. It spends no credits — opening and downloading an asset that
 * already exists is free.
 */

/** `<flow-video-tile>` is Flow's own component tag; the class match is a hedge against a rename. */
const VIDEO_TILE_SELECTOR = 'flow-video-tile, [class*="video-tile" i]';

/**
 * Controls that trigger the actual file download in the opened media view.
 * Ordered most- to least-specific. Deliberately never matches "Move to trash",
 * which sits next to them in the same toolbar.
 */
const DOWNLOAD_CONTROL_SELECTORS = [
  '[aria-label="Download media"]',
  '[aria-label="Download scene"]',
  '[aria-label="Download video"]',
  '[aria-label="Download"]',
  '[aria-label*="download" i]:not([aria-label*="trash" i])',
  'button:has-text("Download")',
];

/** A download menu (quality/size picker) sometimes stands between the button and the file. */
const DOWNLOAD_MENU_ITEM_SELECTORS = [
  '[role="menuitem"]:has-text("Original")',
  '[role="menuitem"]:has-text("1080")',
  '[role="menuitem"]:has-text("720")',
  '[role="menuitem"]:has-text("Download")',
  '[role="menuitem"]',
];

export interface FlowVideoTile {
  /** Flow's own caption for the clip, read off the tile container's aria-label. */
  label: string;
  /** The poster `<img>` src (an opaque `flow.google.com/asb/…` URL). Diagnostic only — these can rotate between sessions. */
  posterSrc: string;
  /** Position among video tiles in that frame's DOM order. Flow renders newest-first. */
  index: number;
  /** Which `page.frames()` entry the tile lives in, so the click targets the right frame. */
  frameIndex: number;
}

/** True if the first bytes look like an MP4 (`ftyp`) or WebM/Matroska container. */
export function looksLikeVideoFile(filePath: string): boolean {
  if (!fs.existsSync(filePath) || fs.statSync(filePath).size < 100_000) return false;
  const head = fs.readFileSync(filePath).subarray(0, 32);
  if (head.includes(Buffer.from('ftyp'))) return true; // MP4 / MOV / M4V
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return true; // EBML (WebM/MKV)
  return false;
}

export class FlowVideoAssets {
  /**
   * Every video tile currently on the canvas, newest first, across all frames.
   */
  public static async collectVideoTiles(page: Page): Promise<FlowVideoTile[]> {
    const tiles: FlowVideoTile[] = [];
    const frames = page.frames();
    for (let frameIndex = 0; frameIndex < frames.length; frameIndex++) {
      let found: { label: string; posterSrc: string; index: number }[] = [];
      try {
        found = await frames[frameIndex].evaluate((selector) => {
          const nodes = Array.from(document.querySelectorAll(selector));
          return nodes.map((node, index) => {
            let label = '';
            let el: Element | null = node;
            for (let i = 0; i < 6 && el; i++) {
              const value = el.getAttribute('aria-label');
              if (value) {
                label = value;
                break;
              }
              el = el.parentElement;
            }
            const img = node.querySelector('img') as HTMLImageElement | null;
            return { label, posterSrc: img ? img.currentSrc || img.src : '', index };
          });
        }, VIDEO_TILE_SELECTOR);
      } catch {
        // frame detached mid-scan — ignore
      }
      for (const t of found) tiles.push({ ...t, frameIndex });
    }
    return tiles;
  }

  /** Just the labels, in DOM order — the shape persisted as a resume baseline. */
  public static tileKeys(tiles: FlowVideoTile[]): string[] {
    return tiles.map((t) => t.label);
  }

  /**
   * Which of `current` are new relative to `baselineLabels`.
   *
   * Compared as a MULTISET of labels, not a set: Flow's captions are generated
   * from the prompt and two clips can legitimately end up with the same one, so
   * "this label already existed" would wrongly hide the second copy. Counting
   * instead means N+1 tiles labelled X against a baseline of N yields exactly
   * one new tile. Labels (rather than poster URLs) are the key because a
   * baseline may be re-read in a LATER browser session, where the opaque
   * `asb/…` poster URLs are not guaranteed to be the same string.
   *
   * Flow renders the canvas newest-first, so when a label is over-represented
   * the extra copies are the ones nearest the top — hence the leading
   * occurrences are the new ones, and the returned list stays newest-first.
   */
  public static newVideoTiles(current: FlowVideoTile[], baselineLabels: string[]): FlowVideoTile[] {
    const remaining = new Map<string, number>();
    for (const label of baselineLabels) remaining.set(label, (remaining.get(label) || 0) + 1);

    // Walk oldest -> newest so the baseline's copies are consumed from the
    // BOTTOM of the grid, leaving the newest extras flagged as new.
    const isNew: boolean[] = new Array(current.length).fill(false);
    for (let i = current.length - 1; i >= 0; i--) {
      const label = current[i].label;
      const left = remaining.get(label) || 0;
      if (left > 0) remaining.set(label, left - 1);
      else isNew[i] = true;
    }
    return current.filter((_, i) => isNew[i]);
  }

  /**
   * Opens one video tile and saves its file via Flow's own download control.
   * Returns true only when a real video file landed at `outputPath`.
   *
   * Re-resolves the tile by label immediately before clicking: the canvas
   * re-renders as generations land, so an index captured earlier can point at
   * a different tile by the time we act on it.
   */
  public static async downloadVideoTile(
    page: Page,
    tile: FlowVideoTile,
    outputPath: string,
    options: { workspaceUrl?: string; downloadTimeoutMs?: number; readyTimeoutMs?: number } = {}
  ): Promise<boolean> {
    const downloadTimeout = options.downloadTimeoutMs ?? 120000;
    const readyTimeout = options.readyTimeoutMs ?? 90000;
    const tmp = `${outputPath}.download.tmp`;
    const dir = path.dirname(outputPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    const fresh = await this.collectVideoTiles(page);
    const match =
      fresh.find((t) => t.label === tile.label && t.posterSrc === tile.posterSrc) ||
      fresh.find((t) => t.label === tile.label);
    if (!match) {
      console.log(chalk.gray(`  (video tile "${tile.label}" is no longer on the canvas — skipping)`));
      return false;
    }

    const frame = page.frames()[match.frameIndex] || page.mainFrame();
    try {
      await frame.locator(VIDEO_TILE_SELECTOR).nth(match.index).click({ force: true, timeout: 15000 });
    } catch (e: any) {
      console.log(chalk.yellow(`  ⚠️ could not open video tile "${match.label}": ${e.message}`));
      return false;
    }

    try {
      // The "Download"/"Download media" toolbar button is present and
      // clickable in this view REGARDLESS of whether the render has actually
      // finished — a click while the clip is still a placeholder fails with
      // "Failed to download media" (confirmed live 2026-09-05, lantern-lake
      // scenes 5 AND 6). So wait for the clip's own busy/placeholder state to
      // clear BEFORE ever attempting the download click, instead of treating
      // the button's visibility as readiness.
      const rendered = await this.waitForClipRendered(page, readyTimeout);
      if (!rendered) {
        console.log(chalk.gray(`  (clip "${match.label}" is still rendering — will retry later)`));
        return false;
      }

      await this.waitForDownloadControl(page, 20000);
      const saved = await this.clickDownloadAndSave(page, tmp, downloadTimeout);
      if (!saved) return false;

      // Flow can still refuse the file even after the busy state cleared.
      // Treat its own error toast as "not ready yet", not as a hard failure —
      // the outer poll re-opens this tile and tries again.
      if (await this.sawDownloadFailure(page)) {
        console.log(chalk.gray(`  (Flow reported "Failed to download media" for "${match.label}" — will retry later)`));
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
        return false;
      }

      if (!looksLikeVideoFile(tmp)) {
        console.log(chalk.gray(`  (downloaded file for "${match.label}" is not a playable video — discarding)`));
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
        return false;
      }
      fs.renameSync(tmp, outputPath);
      return true;
    } finally {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      // Always return to the canvas — the rest of the pipeline (and the next
      // scene) assumes the workspace, not a media detail view.
      if (options.workspaceUrl) {
        await page.goto(options.workspaceUrl, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
        await page.waitForTimeout(2500);
      } else {
        await page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {});
        await page.waitForTimeout(1500);
      }
    }
  }

  /**
   * True once the opened media view is showing a finished clip rather than a
   * placeholder. False if that never happens within `timeoutMs` — the caller's
   * outer poll re-opens this same tile and checks again later.
   *
   * All three conditions below come from a live read-only inspection of the
   * lantern-lake workspace (2026-09-05) — the earlier "just wait for the busy
   * text to disappear" version raced the tile click: it ran while the SPA was
   * still navigating to /edit/<mediaId>, so "Queued" had not rendered yet, the
   * empty DOM read as "ready", and the download went out against a queued clip
   * (scene 6's failure). A clip counts as rendered only when:
   *   1. the media view itself has rendered — `[aria-label="Done editing
   *      scene"]` is present (NOT a plain "Done"; that matches nothing here);
   *   2. the player reports a real length — the observed sequence after a tile
   *      click is `Total duration: 00:00:00` at ~400ms, then the true
   *      `00:10:00` by ~1200ms, so a zero duration means "still loading";
   *   3. neither "Exporting your scene..." nor "Queued" is on screen.
   */
  private static async waitForClipRendered(page: Page, timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      await page.waitForTimeout(2000);

      let onMediaView = false;
      for (const selector of FLOW_SELECTORS.mediaDetail.viewReady) {
        if (await page.locator(selector).first().isVisible().catch(() => false)) {
          onMediaView = true;
          break;
        }
      }
      if (!onMediaView) continue;

      let busy = false;
      for (const selector of FLOW_SELECTORS.mediaDetail.notReadyIndicators) {
        if (await page.locator(selector).first().isVisible().catch(() => false)) {
          busy = true;
          break;
        }
      }
      if (busy) continue;

      if (await this.hasRealDuration(page)) return true;
    }
    return false;
  }

  /**
   * True when the media view's player reports a non-zero length. Read out of
   * the view's own "Total duration: HH:MM:SS" text — Flow mounts no <video>
   * element at all (re-confirmed live 2026-09-05), so there is no
   * `videoEl.duration` to read instead.
   */
  private static async hasRealDuration(page: Page): Promise<boolean> {
    return await page
      .evaluate(() => {
        const text = (document.body.innerText || '').replace(/\s+/g, ' ');
        const m = text.match(/Total duration:\s*([0-9:]+)/i);
        if (!m) return false;
        return /[1-9]/.test(m[1]);
      })
      .catch(() => false);
  }

  /** Flow's own "Failed to download media" toast, shown when a clip isn't downloadable yet. */
  private static async sawDownloadFailure(page: Page): Promise<boolean> {
    for (const selector of FLOW_SELECTORS.mediaDetail.downloadFailedToast) {
      if (await page.locator(selector).first().isVisible().catch(() => false)) return true;
    }
    return false;
  }

  private static async waitForDownloadControl(page: Page, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      for (const selector of DOWNLOAD_CONTROL_SELECTORS) {
        if (await page.locator(selector).first().isVisible().catch(() => false)) return;
      }
      await page.waitForTimeout(1000);
    }
  }

  private static async clickDownloadAndSave(page: Page, destination: string, timeoutMs: number): Promise<boolean> {
    for (const selector of DOWNLOAD_CONTROL_SELECTORS) {
      const control = page.locator(selector).first();
      if (!(await control.isVisible().catch(() => false))) continue;

      try {
        const [download] = await Promise.all([
          page.waitForEvent('download', { timeout: timeoutMs }),
          control.click({ force: true }),
        ]);
        await download.saveAs(destination);
        console.log(chalk.gray(`  ⬇︎ downloaded "${download.suggestedFilename()}" via Flow's own "${selector}" control`));
        return true;
      } catch {
        // The control may have opened a size/quality menu instead of downloading.
        const viaMenu = await this.saveViaDownloadMenu(page, destination, timeoutMs);
        if (viaMenu) return true;
      }
    }
    return false;
  }

  private static async saveViaDownloadMenu(page: Page, destination: string, timeoutMs: number): Promise<boolean> {
    for (const selector of DOWNLOAD_MENU_ITEM_SELECTORS) {
      const item = page.locator(selector).first();
      if (!(await item.isVisible().catch(() => false))) continue;
      try {
        const [download] = await Promise.all([
          page.waitForEvent('download', { timeout: timeoutMs }),
          item.click({ force: true }),
        ]);
        await download.saveAs(destination);
        console.log(chalk.gray(`  ⬇︎ downloaded "${download.suggestedFilename()}" via the download menu ("${selector}")`));
        return true;
      } catch {
        // try the next menu shape
      }
    }
    return false;
  }
}

/** Exported for tests. */
export const VIDEO_TILE_SELECTOR_FOR_TESTS = VIDEO_TILE_SELECTOR;
