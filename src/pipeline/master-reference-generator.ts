import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { BrowserManager, BrowserEngine } from '../browser/context.js';
import { FlowImageGenerator } from '../flow/image-generator.js';
import { ProjectStore } from '../storage/project-store.js';
import { SharedCharacterLibrary } from '../storage/shared-character-library.js';
import { SharedLocationLibrary } from '../storage/shared-location-library.js';
import { MediaValidator } from './validator.js';
import { Story } from '../core/types.js';
import { StoryCompiler } from '../story/compiler.js';
import { diffStory, EntityDiff, computeCharacterHash, computeLocationHash } from './dependency.js';
import { ProjectStateManager } from './project-state.js';
import { ensureBrowserSession, resetWorkspaceForNext } from './browser-session.js';
import { referenceNeedsGeneration, scenesInvalidatedByReferenceRegen } from './planning.js';
import { DEFAULT_FLOW_URL, DEFAULT_MASTER_REFERENCE_TIMEOUT_MS } from '../core/config.js';

export interface MasterReferenceGeneratorOptions {
  projectId: string;
  /** Override the `projects/` base directory (tests point this at a temp dir). */
  projectsDir?: string;
  /** Override the `shared-characters/` base directory (tests point this at a temp dir). */
  sharedCharactersDir?: string;
  /** Override the `shared-locations/` base directory (tests point this at a temp dir). */
  sharedLocationsDir?: string;
  profileDir?: string;
  browserEngine?: BrowserEngine;
  flowUrl?: string;
  headless?: boolean;
  debug?: boolean;
}

export interface SharedCharacterSyncResult {
  id: string;
  name: string;
  status: 'SYNCED' | 'UP_TO_DATE' | 'FAILED';
  error?: string;
}

export interface SharedLocationSyncResult {
  id: string;
  name: string;
  status: 'SYNCED' | 'UP_TO_DATE' | 'FAILED';
  error?: string;
}

export interface ReferenceGenerateOptions {
  /** Restrict to these character/location IDs. Omit to process everything pending/stale. */
  only?: string[];
  /** Regenerate even if the current reference is valid and up to date. */
  force?: boolean;
}

interface ReferenceTarget {
  type: 'character' | 'location';
  id: string;
  name: string;
  outputPath: string;
  promptPath: string;
  prompt: string;
  definitionHash: string;
}

export interface ReferenceItemResult {
  id: string;
  name: string;
  type: 'character' | 'location';
  path: string;
  status: 'GENERATED' | 'SKIPPED' | 'FAILED';
  sizeBytes: number;
  error?: string;
}

export interface ReferenceRunResult {
  success: boolean;
  projectId: string;
  items: ReferenceItemResult[];
  flowWorkspaceUrl?: string;
  /** Scenes flipped to STALE because a reference they depend on was regenerated. */
  scenesMarkedStale?: number[];
  error?: string;
}

/**
 * Generates and validates master reference images for characters and
 * locations. References are the hard prerequisite the scene pipeline gates
 * on (architecture item 4) — a scene is never generated until every
 * character/location it needs is GENERATED here.
 *
 * Unlike v1, this always reuses the project's persisted Flow workspace (via
 * ProjectStateManager.flowWorkspaceUrl) so references and scenes never end up
 * split across two different Flow projects.
 */
export class MasterReferenceGenerator {
  private projectId: string;
  private projectStore: ProjectStore;
  private sharedLibrary: SharedCharacterLibrary;
  private sharedLocationLibrary: SharedLocationLibrary;
  private browserManager: BrowserManager;
  private flowUrl: string;
  private headless: boolean;
  private debug: boolean;

  constructor(options: MasterReferenceGeneratorOptions) {
    this.projectId = options.projectId;
    this.projectStore = new ProjectStore(options.projectsDir);
    this.sharedLibrary = new SharedCharacterLibrary(options.sharedCharactersDir);
    this.sharedLocationLibrary = new SharedLocationLibrary(options.sharedLocationsDir);
    this.browserManager = new BrowserManager(options.profileDir, options.browserEngine);
    this.flowUrl = options.flowUrl || DEFAULT_FLOW_URL;
    this.headless = options.headless ?? false;
    this.debug = options.debug ?? false;
  }

  /**
   * Copies each shared/recurring character's (see SharedCharacterLibrary)
   * approved reference image into this project's own `characters/` folder
   * and marks it GENERATED — pure local file I/O, no browser, no credits.
   * Always safe to call: a character not in the shared library is a no-op
   * (untouched, handled normally by Flow generation below).
   *
   * Called unconditionally at the start of `generate()`, and separately by
   * the `run` command before it decides whether a browser is needed at all
   * — so a project whose only "pending" work is shared characters never
   * opens Flow. `--force` is deliberately NOT honored here: a shared
   * character is never re-generated through Flow from a downstream
   * project, so there's nothing for force to do beyond what an unconditional
   * hash-compare-and-copy already does on every call.
   */
  public syncSharedCharacters(): SharedCharacterSyncResult[] {
    const story = this.projectStore.getStory(this.projectId);
    const projDir = this.projectStore.getProjectDir(this.projectId);
    this.projectStore.scaffoldProject(this.projectId);
    const stateManager = new ProjectStateManager(projDir);
    const state = stateManager.initOrLoad(this.projectId);

    const results: SharedCharacterSyncResult[] = [];
    for (const char of story.characters) {
      if (!this.sharedLibrary.has(char.id)) continue;

      const sharedRefPath = this.sharedLibrary.referenceImagePath(char.id);
      const outputPath = this.projectStore.characterImagePath(this.projectId, char.id);
      const sharedHash = FlowImageGenerator.getHash(sharedRefPath);
      const existing = state.characters[char.id];
      const localValid = MediaValidator.validateImage(outputPath).valid;

      if (existing?.status === 'GENERATED' && existing.referenceHash === sharedHash && localValid) {
        results.push({ id: char.id, name: char.name, status: 'UP_TO_DATE' });
        continue;
      }

      try {
        fs.copyFileSync(sharedRefPath, outputPath);
        const postCheck = MediaValidator.validateImage(outputPath);
        if (!postCheck.valid) throw new Error(`Copied shared reference failed validation: ${postCheck.error}`);
        stateManager.updateCharacter(char.id, {
          status: 'GENERATED',
          definitionHash: computeCharacterHash(char),
          referenceImagePath: path.relative(projDir, outputPath),
          referenceHash: sharedHash,
          generatedAt: new Date().toISOString(),
          error: undefined,
        });
        results.push({ id: char.id, name: char.name, status: 'SYNCED' });
        console.log(chalk.cyan(`👨‍👩‍👧‍👦 Synced shared character "${char.name}" (${char.id}) from shared-characters/ — no Flow generation needed.`));
      } catch (err: any) {
        stateManager.updateCharacter(char.id, { status: 'FAILED', error: err.message });
        results.push({ id: char.id, name: char.name, status: 'FAILED', error: err.message });
        console.error(chalk.red(`❌ Failed to sync shared character "${char.name}" (${char.id}): ${err.message}`));
      }
    }
    return results;
  }

  /**
   * Location-side counterpart to syncSharedCharacters() — see its doc
   * comment for the full rationale, identical mechanism (SharedLocationLibrary
   * instead of SharedCharacterLibrary, `locations/` instead of `characters/`).
   */
  public syncSharedLocations(): SharedLocationSyncResult[] {
    const story = this.projectStore.getStory(this.projectId);
    const projDir = this.projectStore.getProjectDir(this.projectId);
    this.projectStore.scaffoldProject(this.projectId);
    const stateManager = new ProjectStateManager(projDir);
    const state = stateManager.initOrLoad(this.projectId);

    const results: SharedLocationSyncResult[] = [];
    for (const loc of story.locations) {
      if (!this.sharedLocationLibrary.has(loc.id)) continue;

      const sharedRefPath = this.sharedLocationLibrary.referenceImagePath(loc.id);
      const outputPath = this.projectStore.locationImagePath(this.projectId, loc.id);
      const sharedHash = FlowImageGenerator.getHash(sharedRefPath);
      const existing = state.locations[loc.id];
      const localValid = MediaValidator.validateImage(outputPath).valid;

      if (existing?.status === 'GENERATED' && existing.referenceHash === sharedHash && localValid) {
        results.push({ id: loc.id, name: loc.name, status: 'UP_TO_DATE' });
        continue;
      }

      try {
        fs.copyFileSync(sharedRefPath, outputPath);
        const postCheck = MediaValidator.validateImage(outputPath);
        if (!postCheck.valid) throw new Error(`Copied shared reference failed validation: ${postCheck.error}`);
        stateManager.updateLocation(loc.id, {
          status: 'GENERATED',
          definitionHash: computeLocationHash(loc),
          referenceImagePath: path.relative(projDir, outputPath),
          referenceHash: sharedHash,
          generatedAt: new Date().toISOString(),
          error: undefined,
        });
        results.push({ id: loc.id, name: loc.name, status: 'SYNCED' });
        console.log(chalk.cyan(`🏠 Synced shared location "${loc.name}" (${loc.id}) from shared-locations/ — no Flow generation needed.`));
      } catch (err: any) {
        stateManager.updateLocation(loc.id, { status: 'FAILED', error: err.message });
        results.push({ id: loc.id, name: loc.name, status: 'FAILED', error: err.message });
        console.error(chalk.red(`❌ Failed to sync shared location "${loc.name}" (${loc.id}): ${err.message}`));
      }
    }
    return results;
  }

  private buildTargets(
    story: Story,
    charHashById: Map<string, EntityDiff>,
    locHashById: Map<string, EntityDiff>,
    onlyIds?: Set<string>
  ): ReferenceTarget[] {
    const targets: ReferenceTarget[] = [];

    for (const char of story.characters) {
      if (onlyIds && !onlyIds.has(char.id)) continue;
      // Shared/recurring characters (see SharedCharacterLibrary) are never a
      // Flow-generation target from within a downstream project — they're
      // fully handled by syncSharedCharacters() above, unconditionally,
      // regardless of --force.
      if (this.sharedLibrary.has(char.id)) continue;
      targets.push({
        type: 'character',
        id: char.id,
        name: char.name,
        outputPath: this.projectStore.characterImagePath(this.projectId, char.id),
        promptPath: path.join(this.projectStore.charactersDir(this.projectId), `${char.id}.prompt.txt`),
        prompt: StoryCompiler.buildCharacterMasterPrompt(story, char.id),
        definitionHash: charHashById.get(char.id)!.hash,
      });
    }
    for (const loc of story.locations) {
      if (onlyIds && !onlyIds.has(loc.id)) continue;
      // Shared/recurring locations (see SharedLocationLibrary) are never a
      // Flow-generation target from within a downstream project — they're
      // fully handled by syncSharedLocations() above, unconditionally,
      // regardless of --force.
      if (this.sharedLocationLibrary.has(loc.id)) continue;
      targets.push({
        type: 'location',
        id: loc.id,
        name: loc.name,
        outputPath: this.projectStore.locationImagePath(this.projectId, loc.id),
        promptPath: path.join(this.projectStore.locationsDir(this.projectId), `${loc.id}.prompt.txt`),
        prompt: StoryCompiler.buildLocationMasterPrompt(story, loc.id),
        definitionHash: locHashById.get(loc.id)!.hash,
      });
    }
    return targets;
  }

  /**
   * Pure pre-flight (no browser): the reference targets that still need
   * generating and the ones that can be skipped. `generate()` is this plus the
   * actual Flow automation; the `run` orchestrator uses this alone to decide
   * whether to open a browser at all.
   */
  public planReferences(only?: string[], force?: boolean): { pending: ReferenceTarget[]; skipped: ReferenceItemResult[] } {
    const story = this.projectStore.getStory(this.projectId);
    const projDir = this.projectStore.getProjectDir(this.projectId);
    const state = new ProjectStateManager(projDir).initOrLoad(this.projectId);
    const diff = diffStory(story, state);
    const charHashById = new Map(diff.characters.map((c) => [c.id, c]));
    const locHashById = new Map(diff.locations.map((l) => [l.id, l]));

    const onlySet = only && only.length > 0 ? new Set(only) : undefined;
    if (onlySet) {
      const knownIds = new Set([...story.characters.map((c) => c.id), ...story.locations.map((l) => l.id)]);
      const unknownIds = [...onlySet].filter((id) => !knownIds.has(id));
      if (unknownIds.length > 0) {
        throw new Error(`--only referenced unknown character/location ID(s): ${unknownIds.join(', ')}. Check story.json for the correct IDs.`);
      }
    }
    const allTargets = this.buildTargets(story, charHashById, locHashById, onlySet);

    const pending: ReferenceTarget[] = [];
    const skipped: ReferenceItemResult[] = [];

    for (const target of allTargets) {
      const existing = target.type === 'character' ? state.characters[target.id] : state.locations[target.id];
      const diffEntry = target.type === 'character' ? charHashById.get(target.id)! : locHashById.get(target.id)!;
      const existingAbsPath = existing?.referenceImagePath ? path.resolve(projDir, existing.referenceImagePath) : undefined;
      const existingValid = existingAbsPath ? MediaValidator.validateImage(existingAbsPath).valid : false;

      if (!referenceNeedsGeneration(existing?.status, diffEntry, existingValid, force) && existingAbsPath) {
        skipped.push({
          id: target.id,
          name: target.name,
          type: target.type,
          path: existingAbsPath,
          status: 'SKIPPED',
          sizeBytes: fs.statSync(existingAbsPath).size,
        });
      } else {
        pending.push(target);
      }
    }
    return { pending, skipped };
  }

  /**
   * A regenerated master reference makes every already-rendered scene that
   * depends on it stale — even though the scene's own authored content
   * (planHash) hasn't changed. Flip those scenes to STALE so a plain `scenes`
   * run picks exactly them up (no `--force` needed, nothing else touched).
   */
  private invalidateScenesForRegeneratedReferences(
    stateManager: ProjectStateManager,
    story: Story,
    items: ReferenceItemResult[]
  ): number[] {
    const regeneratedCharIds = new Set(
      items.filter((i) => i.type === 'character' && i.status === 'GENERATED').map((i) => i.id)
    );
    const regeneratedLocIds = new Set(
      items.filter((i) => i.type === 'location' && i.status === 'GENERATED').map((i) => i.id)
    );

    const toStale = scenesInvalidatedByReferenceRegen(story, stateManager.load(), regeneratedCharIds, regeneratedLocIds);
    if (toStale.length > 0) {
      stateManager.updateMany((s) => {
        for (const n of toStale) {
          const key = String(n);
          if (s.scenes[key]) s.scenes[key] = { ...s.scenes[key], status: 'STALE' };
        }
      });
      console.log(
        chalk.yellow(
          `\n⚠️  Scene(s) ${toStale.join(', ')} depend on a regenerated reference and are now marked STALE.\n` +
            `   Run \`pnpm ghibli scenes --project ${this.projectId}\` to bring just those up to date.`
        )
      );
    }
    return toStale;
  }

  /**
   * @param sharedPage When provided (by the `run` orchestrator), reuses this
   *   already-open page instead of launching/closing its own browser, so
   *   references + scenes share one continuous browser session.
   */
  public async generate(options: ReferenceGenerateOptions = {}, sharedPage?: any): Promise<ReferenceRunResult> {
    const story = this.projectStore.getStory(this.projectId);
    const projDir = this.projectStore.getProjectDir(this.projectId);
    const logsDir = this.projectStore.logsDir(this.projectId);
    this.projectStore.scaffoldProject(this.projectId);

    // Same lint-error gate as ScenePipelineRunner — `references` can be run
    // standalone (without `compile`/`scenes` first), so it must not be the
    // one path to Flow that skips content-safety/structural lint errors.
    const lint = StoryCompiler.lint(story);
    if (lint.errors.length > 0) {
      throw new Error(`story.json has unresolved lint errors — run \`pnpm ghibli validate ${this.projectId}\` for details:\n- ${lint.errors.join('\n- ')}`);
    }

    const stateManager = new ProjectStateManager(projDir);
    let state = stateManager.initOrLoad(this.projectId);

    // Shared/recurring characters AND locations (see SharedCharacterLibrary /
    // SharedLocationLibrary) first — pure local file copy, no browser, no
    // credits, and never gated by --only (an entity not requested by --only
    // was never a target for this run in the first place, same as any other
    // character/location).
    const sharedCharSync = this.syncSharedCharacters();
    const sharedLocSync = this.syncSharedLocations();
    if (sharedCharSync.length > 0 || sharedLocSync.length > 0) state = stateManager.load();
    const sharedItems: ReferenceItemResult[] = [
      ...sharedCharSync.map((r) => {
        const outputPath = this.projectStore.characterImagePath(this.projectId, r.id);
        return {
          id: r.id,
          name: r.name,
          type: 'character' as const,
          path: outputPath,
          status: r.status === 'FAILED' ? ('FAILED' as const) : r.status === 'SYNCED' ? ('GENERATED' as const) : ('SKIPPED' as const),
          sizeBytes: fs.existsSync(outputPath) ? fs.statSync(outputPath).size : 0,
          error: r.error,
        };
      }),
      ...sharedLocSync.map((r) => {
        const outputPath = this.projectStore.locationImagePath(this.projectId, r.id);
        return {
          id: r.id,
          name: r.name,
          type: 'location' as const,
          path: outputPath,
          status: r.status === 'FAILED' ? ('FAILED' as const) : r.status === 'SYNCED' ? ('GENERATED' as const) : ('SKIPPED' as const),
          sizeBytes: fs.existsSync(outputPath) ? fs.statSync(outputPath).size : 0,
          error: r.error,
        };
      }),
    ];
    const sharedSyncFailed = sharedItems.some((i) => i.status === 'FAILED');

    const { pending, skipped } = this.planReferences(options.only, options.force);
    const items: ReferenceItemResult[] = [...sharedItems, ...skipped];

    if (pending.length === 0) {
      return {
        success: !sharedSyncFailed,
        projectId: this.projectId,
        items,
        flowWorkspaceUrl: state.flowWorkspaceUrl,
        scenesMarkedStale: [],
        error: sharedSyncFailed ? sharedItems.find((i) => i.status === 'FAILED')?.error : undefined,
      };
    }

    console.log(chalk.bold.magenta('\n==============================================================='));
    console.log(chalk.bold.magenta(`🎨 MASTER REFERENCE GENERATION (${pending.length} pending)`));
    console.log(chalk.bold.magenta(`Project: ${this.projectId}`));
    console.log(chalk.bold.magenta('===============================================================\n'));

    const ownsBrowser = !sharedPage;
    const page: any = sharedPage || (await ensureBrowserSession(this.browserManager, {
      flowUrl: this.flowUrl,
      workspaceUrl: state.flowWorkspaceUrl,
      headless: this.headless,
      debug: this.debug,
    }));

    let hasError = sharedSyncFailed;
    let errorMessage = sharedSyncFailed ? sharedItems.find((i) => i.status === 'FAILED')?.error || '' : '';
    const seenHashes = new Map<string, string>();

    for (const [id, s] of Object.entries(state.characters)) {
      if (s.referenceHash) seenHashes.set(s.referenceHash, id);
    }
    for (const [id, s] of Object.entries(state.locations)) {
      if (s.referenceHash) seenHashes.set(s.referenceHash, id);
    }

    try {
      for (let idx = 0; idx < pending.length; idx++) {
        const target = pending[idx];
        const label = `[${idx + 1}/${pending.length}] ${target.type.toUpperCase()}: ${target.name} (${target.id})`;
        console.log(chalk.bold.cyan(`\n---------------------------------------------------------------`));
        console.log(chalk.bold.cyan(label));
        console.log(chalk.bold.cyan(`---------------------------------------------------------------`));

        const statusUpdate = target.type === 'character' ? stateManager.updateCharacter.bind(stateManager) : stateManager.updateLocation.bind(stateManager);
        statusUpdate(target.id, { status: 'GENERATING' });

        try {
          await FlowImageGenerator.verifyNoBillingModals(page);

          const result = await FlowImageGenerator.generateImage(page, target.prompt, {
            outputPath: target.outputPath,
            logsDir,
            timeoutMs: DEFAULT_MASTER_REFERENCE_TIMEOUT_MS,
            debug: this.debug,
            flowWorkspaceUrl: state.flowWorkspaceUrl,
            agentVideoModel: story.config.videoModel,
            aspectRatio: story.config.aspectRatio,
          });

          if (result.flowWorkspaceUrl && result.flowWorkspaceUrl !== state.flowWorkspaceUrl) {
            state = stateManager.setFlowWorkspaceUrl(result.flowWorkspaceUrl);
          }

          const postCheck = MediaValidator.validateImage(target.outputPath);
          if (!postCheck.valid) {
            throw new Error(`Generated reference failed validation: ${postCheck.error}`);
          }

          const hash = FlowImageGenerator.getHash(target.outputPath);
          if (seenHashes.has(hash)) {
            throw new Error(
              `Duplicate reference detected! Output is byte-identical (sha256 ${hash.slice(0, 8)}) to already-generated asset "${seenHashes.get(hash)}". Stale DOM capture prevented.`
            );
          }
          seenHashes.set(hash, target.id);

          fs.writeFileSync(target.promptPath, target.prompt, 'utf-8');

          const relPath = path.relative(projDir, target.outputPath);
          statusUpdate(target.id, {
            status: 'GENERATED',
            definitionHash: target.definitionHash,
            referenceImagePath: relPath,
            referenceHash: hash,
            generatedAt: new Date().toISOString(),
            error: undefined,
          });

          console.log(chalk.bold.green(`✅ Generated ${target.name} (${(postCheck.sizeBytes / 1024).toFixed(1)} KB, hash: ${hash.slice(0, 8)})`));
          items.push({ id: target.id, name: target.name, type: target.type, path: target.outputPath, status: 'GENERATED', sizeBytes: postCheck.sizeBytes });
        } catch (genErr: any) {
          console.error(chalk.bold.red(`❌ Failed to generate reference for ${target.name}: ${genErr.message}`));
          statusUpdate(target.id, { status: 'FAILED', error: genErr.message });
          items.push({ id: target.id, name: target.name, type: target.type, path: target.outputPath, status: 'FAILED', sizeBytes: 0, error: genErr.message });
          if (page) await this.browserManager.captureErrorScreenshot(page, logsDir, `reference-${target.id}-failure`);
          hasError = true;
          errorMessage = genErr.message;
          break;
        }

        // Deliberately OUTSIDE the try/catch above: this used to sit inside
        // it, so a nav hiccup preparing for the next character/location would
        // land in the catch block and overwrite the item that just succeeded
        // back to FAILED.
        if (idx < pending.length - 1) {
          await resetWorkspaceForNext(page, state.flowWorkspaceUrl, target.name);
        }
      }

      const scenesMarkedStale = this.invalidateScenesForRegeneratedReferences(stateManager, story, items);
      return {
        success: !hasError,
        projectId: this.projectId,
        items,
        flowWorkspaceUrl: state.flowWorkspaceUrl,
        scenesMarkedStale,
        error: hasError ? errorMessage : undefined,
      };
    } finally {
      if (ownsBrowser) {
        await this.browserManager.close();
        console.log(chalk.gray('🔒 Persistent browser session closed.'));
      }
    }
  }
}
