import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { z } from 'zod';

export const AssetStatusSchema = z.enum(['PENDING', 'GENERATING', 'GENERATED', 'STALE', 'FAILED']);
export type AssetStatus = z.infer<typeof AssetStatusSchema>;

export const SceneStatusSchema = z.enum([
  'PLANNED',
  'IMAGE_PENDING',
  'IMAGE_GENERATING',
  'IMAGE_DONE',
  'VIDEO_PENDING',
  'VIDEO_GENERATING',
  'COMPLETED',
  'STALE',
  'FAILED',
]);
export type SceneStatus = z.infer<typeof SceneStatusSchema>;

export const CharacterAssetStateSchema = z.object({
  status: AssetStatusSchema,
  definitionHash: z.string().optional(),
  referenceImagePath: z.string().optional(),
  referenceHash: z.string().optional(),
  generatedAt: z.string().optional(),
  error: z.string().optional(),
});
export type CharacterAssetState = z.infer<typeof CharacterAssetStateSchema>;

export const LocationAssetStateSchema = CharacterAssetStateSchema;
export type LocationAssetState = CharacterAssetState;

export const SceneStateSchema = z.object({
  sceneNumber: z.number().int().positive(),
  status: SceneStatusSchema,
  planHash: z.string().optional(),
  imagePath: z.string().optional(),
  imageHash: z.string().optional(),
  videoPath: z.string().optional(),
  attempts: z.number().int().nonnegative().default(0),
  startedAt: z.string().optional(),
  completedAt: z.string().optional(),
  error: z.string().optional(),
  /**
   * Resume point for a video render that Flow ACCEPTED (and charged for) but
   * had not finished when the run's wait window expired — Flow's queue can run
   * for hours. Holds the canvas clip-tile labels as they were immediately
   * before the animate prompt was sent, so a later run can diff the canvas,
   * find the finished clip and download it for free instead of paying for the
   * same render twice. Cleared the moment a video is saved for the scene.
   */
  pendingVideoBaseline: z.array(z.string()).optional(),
  videoRequestedAt: z.string().optional(),
});
export type SceneState = z.infer<typeof SceneStateSchema>;

/**
 * State of the one assembled final film (`pnpm ghibli compose`). Separate from
 * per-scene state because it's a pure local FFmpeg join of the already-generated
 * scene videos — no browser, no credits. `compositionHash` covers the ordered
 * scene video hashes + durations + the resolved compose config, so an edit to
 * any of those flips the film to needing a rebuild without touching a scene.
 */
export const FinalVideoStateSchema = z.object({
  status: z.enum(['PENDING', 'COMPOSED', 'STALE', 'FAILED']),
  videoPath: z.string().optional(),
  compositionHash: z.string().optional(),
  durationSeconds: z.number().optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  composedAt: z.string().optional(),
  error: z.string().optional(),
});
export type FinalVideoState = z.infer<typeof FinalVideoStateSchema>;

export const PROJECT_STATE_SCHEMA_VERSION = 2;

export const ProjectStateSchema = z.object({
  schemaVersion: z.literal(PROJECT_STATE_SCHEMA_VERSION),
  projectId: z.string().min(1),
  flowWorkspaceUrl: z.string().url().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  characters: z.record(z.string(), CharacterAssetStateSchema).default({}),
  locations: z.record(z.string(), LocationAssetStateSchema).default({}),
  scenes: z.record(z.string(), SceneStateSchema).default({}),
  /** Optional so every pre-compose pipeline-state.json still parses unchanged. */
  final: FinalVideoStateSchema.optional(),
  /**
   * Per-scene final-video state for `story.config.compose.mode: 'per-scene'`
   * projects — keyed by `String(sceneNumber)`, same shape/meaning as `final`
   * but one independent slot per scene (`final/scene-<NN>.mp4`) instead of
   * one shared slot for a single joined film. Unused (stays `{}`) for a
   * `'joined'`-mode project.
   */
  sceneFinal: z.record(z.string(), FinalVideoStateSchema).default({}),
});
export type ProjectState = z.infer<typeof ProjectStateSchema>;

/**
 * Deterministic content hash. Object key order must not affect the hash, since
 * the same logical content can be constructed via different code paths with
 * different insertion order — plain JSON.stringify would silently produce a
 * different hash for identical content in that case.
 */
export function hashObject(value: unknown): string {
  return crypto.createHash('sha256').update(stableStringify(value)).digest('hex');
}

function stableStringify(value: unknown): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

/**
 * Single unified runtime-state file for a production project. Replaces the
 * v1 pair of project.json + pipeline-state.json (which could desync — one
 * legacy project was found with status COMPLETED but a stale error field).
 * Never deletes or resets — every mutation is a targeted merge into one
 * character/location/scene entry, atomically persisted.
 */
export class ProjectStateManager {
  private stateFilePath: string;

  constructor(projectDir: string) {
    this.stateFilePath = path.join(projectDir, 'pipeline-state.json');
  }

  public getFilePath(): string {
    return this.stateFilePath;
  }

  public exists(): boolean {
    return fs.existsSync(this.stateFilePath);
  }

  public initOrLoad(projectId: string): ProjectState {
    if (this.exists()) {
      return this.load();
    }
    const now = new Date().toISOString();
    const state: ProjectState = {
      schemaVersion: PROJECT_STATE_SCHEMA_VERSION,
      projectId,
      createdAt: now,
      updatedAt: now,
      characters: {},
      locations: {},
      scenes: {},
      sceneFinal: {},
    };
    this.save(state);
    return state;
  }

  public load(): ProjectState {
    if (!this.exists()) {
      throw new Error(`Pipeline state file does not exist at: ${this.stateFilePath}`);
    }
    const raw = JSON.parse(fs.readFileSync(this.stateFilePath, 'utf-8'));
    if (raw && raw.schemaVersion !== undefined && raw.schemaVersion !== PROJECT_STATE_SCHEMA_VERSION) {
      throw new Error(
        `Incompatible pipeline-state.json schemaVersion ${raw.schemaVersion} (expected ${PROJECT_STATE_SCHEMA_VERSION}) at ${this.stateFilePath}. ` +
          `Refusing to silently migrate or reset a project's state — inspect and migrate it manually.`
      );
    }
    return ProjectStateSchema.parse(raw);
  }

  public save(state: ProjectState): void {
    const validated = ProjectStateSchema.parse({ ...state, updatedAt: new Date().toISOString() });
    const tmpPath = `${this.stateFilePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(validated, null, 2), 'utf-8');
    fs.renameSync(tmpPath, this.stateFilePath);
  }

  public updateCharacter(id: string, update: Partial<CharacterAssetState>): ProjectState {
    const current = this.load();
    const existing: CharacterAssetState = current.characters[id] || { status: 'PENDING' };
    current.characters[id] = { ...existing, ...update };
    this.save(current);
    return current;
  }

  public updateLocation(id: string, update: Partial<LocationAssetState>): ProjectState {
    const current = this.load();
    const existing: LocationAssetState = current.locations[id] || { status: 'PENDING' };
    current.locations[id] = { ...existing, ...update };
    this.save(current);
    return current;
  }

  public updateScene(sceneNumber: number, update: Partial<SceneState>): ProjectState {
    const current = this.load();
    const key = String(sceneNumber);
    const existing: SceneState = current.scenes[key] || { sceneNumber, status: 'PLANNED', attempts: 0 };
    current.scenes[key] = { ...existing, ...update };
    this.save(current);
    return current;
  }

  public setFlowWorkspaceUrl(url: string): ProjectState {
    const current = this.load();
    current.flowWorkspaceUrl = url;
    this.save(current);
    return current;
  }

  public updateFinal(update: Partial<FinalVideoState>): ProjectState {
    const current = this.load();
    const existing: FinalVideoState = current.final || { status: 'PENDING' };
    current.final = { ...existing, ...update };
    this.save(current);
    return current;
  }

  /** Same as `updateFinal`, but for one scene's slot in `sceneFinal` (`mode: 'per-scene'` projects). */
  public updateSceneFinal(sceneNumber: number, update: Partial<FinalVideoState>): ProjectState {
    const current = this.load();
    const key = String(sceneNumber);
    const existing: FinalVideoState = current.sceneFinal[key] || { status: 'PENDING' };
    current.sceneFinal[key] = { ...existing, ...update };
    this.save(current);
    return current;
  }

  /**
   * Applies several mutations in one load+save instead of one full
   * read-validate-write cycle per field. Use this whenever a batch of
   * updates is computed synchronously up front (e.g. applying a compile
   * result across many characters/locations/scenes at once) — there's no
   * crash-safety reason to persist each one individually when none of them
   * involve a long-running, potentially-flaky step in between. Per-item
   * generation progress (image/video status during actual Flow automation)
   * should keep using the individual update*() methods instead, since each
   * of those durably records real progress across a step that can fail.
   */
  public updateMany(mutate: (state: ProjectState) => void): ProjectState {
    const current = this.load();
    mutate(current);
    this.save(current);
    return current;
  }
}
