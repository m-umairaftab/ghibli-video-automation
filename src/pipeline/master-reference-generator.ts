import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { execSync } from 'child_process';
import chalk from 'chalk';
import { BrowserManager } from '../browser/context.js';
import { FlowClient } from '../flow/client.js';
import { FlowImageGenerator } from '../flow/image-generator.js';
import { ProjectStore } from '../storage/project-store.js';
import { MediaValidator } from './validator.js';
import { Story } from '../core/types.js';
import { CharacterRegistry } from '../story/characters.js';
import { LocationRegistry } from '../story/locations.js';

export interface MasterReferenceGeneratorOptions {
  projectId: string;
  profileDir?: string;
  flowUrl?: string;
  headless?: boolean;
  debug?: boolean;
}

export interface ReferenceItemResult {
  id: string;
  name: string;
  type: 'character' | 'location';
  path: string;
  status: 'GENERATED' | 'SKIPPED' | 'FAILED';
  valid: boolean;
  sizeBytes: number;
  width?: number;
  height?: number;
  prompt: string;
  hash?: string;
  error?: string;
}

export interface MasterReferenceRunResult {
  success: boolean;
  projectId: string;
  totalReferences: number;
  generatedCount: number;
  skippedCount: number;
  items: ReferenceItemResult[];
  error?: string;
}

export class MasterReferenceGenerator {
  private projectId: string;
  private projectStore: ProjectStore;
  private browserManager: BrowserManager;
  private flowUrl: string;
  private headless: boolean;
  private debug: boolean;

  constructor(options: MasterReferenceGeneratorOptions) {
    this.projectId = options.projectId;
    this.projectStore = new ProjectStore();
    this.browserManager = new BrowserManager(options.profileDir || './.browser-profile');
    this.flowUrl = options.flowUrl || 'https://labs.google/fx/tools/image-fx';
    this.headless = options.headless ?? false;
    this.debug = options.debug ?? false;
  }

  /**
   * Reads image dimensions using ffprobe safely.
   */
  public static getImageDimensions(imagePath: string): { width: number; height: number } | null {
    try {
      const probeOut = execSync(
        `ffprobe -v quiet -print_format json -show_streams "${imagePath}"`,
        { encoding: 'utf-8' }
      );
      const data = JSON.parse(probeOut);
      const stream = data.streams?.[0];
      if (stream && stream.width && stream.height) {
        return { width: stream.width, height: stream.height };
      }
    } catch {
      // ignore
    }
    return null;
  }

  /**
   * Calculates SHA-256 hash of a file on disk.
   */
  public static getFileHash(filePath: string): string {
    const fileBuffer = fs.readFileSync(filePath);
    const hashSum = crypto.createHash('sha256');
    hashSum.update(fileBuffer);
    return hashSum.digest('hex');
  }

  /**
   * Generates or validates all master reference images for characters and locations in the story.
   */
  public async generateAll(): Promise<MasterReferenceRunResult> {
    const story: Story = this.projectStore.getStory(this.projectId);
    const projDir = this.projectStore.getProjectDir(this.projectId);
    const charactersDir = path.join(projDir, 'characters');
    const locationsDir = path.join(projDir, 'locations');
    const logsDir = path.join(projDir, 'logs');

    if (!fs.existsSync(charactersDir)) fs.mkdirSync(charactersDir, { recursive: true });
    if (!fs.existsSync(locationsDir)) fs.mkdirSync(locationsDir, { recursive: true });
    if (!fs.existsSync(logsDir)) fs.mkdirSync(logsDir, { recursive: true });

    const stateFile = path.join(projDir, 'master-references-state.json');
    const items: ReferenceItemResult[] = [];

    console.log(chalk.bold.magenta('\n==============================================================='));
    console.log(chalk.bold.magenta(`🎨 MASTER REFERENCE PRE-FLIGHT GENERATION`));
    console.log(chalk.bold.magenta(`Project: ${this.projectId}`));
    console.log(chalk.bold.magenta('===============================================================\n'));

    // 1. Collect all characters and locations to generate
    const charRegistry = new CharacterRegistry(story.characters);
    const locRegistry = new LocationRegistry(story.locations);

    const pendingTasks: Array<{
      type: 'character' | 'location';
      id: string;
      name: string;
      outputPath: string;
      prompt: string;
    }> = [];

    for (const char of story.characters) {
      const charPath = charRegistry.getReferenceImagePath(char.id, projDir);
      const prompt = char.masterPrompt || CharacterRegistry.buildMasterReferencePrompt(char);
      pendingTasks.push({
        type: 'character',
        id: char.id,
        name: char.name,
        outputPath: charPath,
        prompt,
      });
    }

    for (const loc of story.locations) {
      const locPath = locRegistry.getReferenceImagePath(loc.id, projDir);
      const prompt = loc.masterPrompt || LocationRegistry.buildMasterReferencePrompt(loc);
      pendingTasks.push({
        type: 'location',
        id: loc.id,
        name: loc.name,
        outputPath: locPath,
        prompt,
      });
    }

    // 2. Check if any task needs browser generation
    let needsBrowser = false;
    for (const task of pendingTasks) {
      const check = MediaValidator.validateImage(task.outputPath);
      if (!check.valid) {
        needsBrowser = true;
        break;
      }
    }

    let page: any = null;
    let generatedCount = 0;
    let skippedCount = 0;
    let hasError = false;
    let errorMessage = '';

    if (needsBrowser) {
      console.log(chalk.yellow('🚀 Launching browser for master reference generation...'));
      await this.browserManager.launch({ headless: this.headless });
      page = await this.browserManager.getPage();
    }

    try {
      if (page) {
        console.log(chalk.yellow(`⏳ Navigating to Google Flow: ${this.flowUrl}`));
        await page.goto(this.flowUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });

        const flowClient = new FlowClient({
          profileDir: this.browserManager.getProfileDir(),
          flowUrl: this.flowUrl,
          headless: this.headless,
          debug: this.debug,
        });
        await flowClient.ensureAuthenticated(page);
      }

      // Track existing generated hashes to strictly guard against duplicates
      const seenHashes = new Map<string, string>(); // hash -> id

      // 3. Process each reference task
      for (let idx = 0; idx < pendingTasks.length; idx++) {
        const task = pendingTasks[idx];
        const label = `[${idx + 1}/${pendingTasks.length}] ${task.type.toUpperCase()}: ${task.name} (${task.id})`;

        console.log(chalk.bold.cyan(`\n---------------------------------------------------------------`));
        console.log(chalk.bold.cyan(label));
        console.log(chalk.bold.cyan(`---------------------------------------------------------------`));
        console.log(chalk.gray(`Output: ${task.outputPath}`));
        console.log(chalk.white(`\n📌 Master Reference Prompt:\n"${task.prompt}"\n`));

        // Idempotency check
        const existingCheck = MediaValidator.validateImage(task.outputPath);
        if (existingCheck.valid) {
          console.log(chalk.green(`✓ Valid master reference already exists on disk (${(existingCheck.sizeBytes / 1024).toFixed(1)} KB). Skipping.`));
          const dims = MasterReferenceGenerator.getImageDimensions(task.outputPath);
          const hash = MasterReferenceGenerator.getFileHash(task.outputPath);
          seenHashes.set(hash, task.id);

          items.push({
            id: task.id,
            name: task.name,
            type: task.type,
            path: task.outputPath,
            status: 'SKIPPED',
            valid: true,
            sizeBytes: existingCheck.sizeBytes,
            width: dims?.width,
            height: dims?.height,
            prompt: task.prompt,
            hash,
          });
          skippedCount++;
          continue;
        }

        // Generate missing reference via Flow
        try {
          console.log(chalk.yellow(`⏳ Generating master reference image on Google Flow...`));

          // Strict Billing Protection
          await FlowImageGenerator.verifyNoBillingModals(page);

          await FlowImageGenerator.generateImage(page, task.prompt, {
            outputPath: task.outputPath,
            logsDir,
            timeoutMs: 180000,
            debug: this.debug,
          });

          // Validate generated PNG
          const postCheck = MediaValidator.validateImage(task.outputPath);
          if (!postCheck.valid) {
            throw new Error(`Generated reference failed validation: ${postCheck.error}`);
          }

          const dims = MasterReferenceGenerator.getImageDimensions(task.outputPath);
          const hash = MasterReferenceGenerator.getFileHash(task.outputPath);

          // Duplicate detection guard: Ensure newly generated image is NOT identical to an already generated reference
          if (seenHashes.has(hash)) {
            const conflictId = seenHashes.get(hash);
            throw new Error(
              `Duplicate reference detected! Output image is identical in SHA-256 hash (${hash.slice(0, 8)}) to previously generated asset "${conflictId}". Stale DOM image capture prevented.`
            );
          }
          seenHashes.set(hash, task.id);

          console.log(
            chalk.bold.green(
              `✅ Successfully generated and validated ${task.name} (${(postCheck.sizeBytes / 1024).toFixed(1)} KB${
                dims ? `, ${dims.width}x${dims.height}` : ''
              }, hash: ${hash.slice(0, 8)})`
            )
          );

          items.push({
            id: task.id,
            name: task.name,
            type: task.type,
            path: task.outputPath,
            status: 'GENERATED',
            valid: true,
            sizeBytes: postCheck.sizeBytes,
            width: dims?.width,
            height: dims?.height,
            prompt: task.prompt,
            hash,
          });
          generatedCount++;

          // Reset workspace view between reference generations
          if (idx < pendingTasks.length - 1 && page) {
            await page.keyboard.press('Escape').catch(() => {});
            await page.waitForTimeout(1000);
            await FlowImageGenerator.enterCreationWorkspace(page);
          }
        } catch (genErr: any) {
          console.error(chalk.bold.red(`❌ Failed to generate reference for ${task.name}: ${genErr.message}`));
          items.push({
            id: task.id,
            name: task.name,
            type: task.type,
            path: task.outputPath,
            status: 'FAILED',
            valid: false,
            sizeBytes: 0,
            prompt: task.prompt,
            error: genErr.message,
          });
          hasError = true;
          errorMessage = genErr.message;
          break; // Stop immediately on failure
        }
      }

      // 4. Persist state
      const statePayload = {
        projectId: this.projectId,
        updatedAt: new Date().toISOString(),
        success: !hasError,
        items,
      };
      fs.writeFileSync(stateFile, JSON.stringify(statePayload, null, 2));

      return {
        success: !hasError,
        projectId: this.projectId,
        totalReferences: pendingTasks.length,
        generatedCount,
        skippedCount,
        items,
        error: hasError ? errorMessage : undefined,
      };
    } finally {
      if (page) {
        await this.browserManager.close();
        console.log(chalk.gray('🔒 Persistent browser session closed.'));
      }
    }
  }
}
