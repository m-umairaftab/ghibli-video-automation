import * as fs from 'fs';
import * as path from 'path';
import { z } from 'zod';

export const ScenePipelineStatusSchema = z.enum([
  'PENDING',
  'IMAGE_GENERATING',
  'IMAGE_COMPLETED',
  'VIDEO_GENERATING',
  'COMPLETED',
  'FAILED',
]);

export type ScenePipelineStatus = z.infer<typeof ScenePipelineStatusSchema>;

export const SceneStateSchema = z.object({
  sceneNumber: z.number().int().positive(),
  status: ScenePipelineStatusSchema,
  imagePath: z.string().optional(),
  videoPath: z.string().optional(),
  imagePrompt: z.string().optional(),
  motionPrompt: z.string().optional(),
  startedAt: z.string().optional(),
  completedAt: z.string().optional(),
  error: z.string().optional(),
  attempt: z.number().int().nonnegative().default(1),
});

export type SceneState = z.infer<typeof SceneStateSchema>;

export const PipelineRunStateSchema = z.object({
  projectId: z.string().min(1),
  totalScenes: z.number().int().positive(),
  scenesToRun: z.number().int().positive(),
  sceneStates: z.record(z.string(), SceneStateSchema),
  currentSceneNumber: z.number().int().nonnegative().default(1),
  status: z.enum(['PENDING', 'RUNNING', 'COMPLETED', 'FAILED']),
  startedAt: z.string(),
  updatedAt: z.string(),
  error: z.string().optional(),
  flowWorkspaceUrl: z.string().url().optional(),
});

export type PipelineRunState = z.infer<typeof PipelineRunStateSchema>;

export class PipelineStateManager {
  private stateFilePath: string;

  constructor(projectDir: string) {
    this.stateFilePath = path.join(projectDir, 'pipeline-state.json');
  }

  public getFilePath(): string {
    return this.stateFilePath;
  }

  /**
   * Initializes or loads the pipeline run state.
   */
  public initOrLoad(projectId: string, totalScenes: number, scenesToRun: number): PipelineRunState {
    if (fs.existsSync(this.stateFilePath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(this.stateFilePath, 'utf-8'));
        const parsed = PipelineRunStateSchema.parse(raw);
        parsed.scenesToRun = scenesToRun;
        parsed.updatedAt = new Date().toISOString();
        this.save(parsed);
        return parsed;
      } catch {
        // if corrupt, recreate
      }
    }

    const sceneStates: Record<string, SceneState> = {};
    for (let i = 1; i <= totalScenes; i++) {
      sceneStates[String(i)] = {
        sceneNumber: i,
        status: 'PENDING',
        attempt: 0,
      };
    }

    const state: PipelineRunState = {
      projectId,
      totalScenes,
      scenesToRun,
      sceneStates,
      currentSceneNumber: 1,
      status: 'PENDING',
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    this.save(state);
    return state;
  }

  /**
   * Loads the current state from disk.
   */
  public load(): PipelineRunState {
    if (!fs.existsSync(this.stateFilePath)) {
      throw new Error(`Pipeline state file does not exist at: ${this.stateFilePath}`);
    }
    const raw = JSON.parse(fs.readFileSync(this.stateFilePath, 'utf-8'));
    return PipelineRunStateSchema.parse(raw);
  }

  /**
   * Saves the pipeline run state atomically.
   */
  public save(state: PipelineRunState): void {
    const validated = PipelineRunStateSchema.parse({
      ...state,
      updatedAt: new Date().toISOString(),
    });
    fs.writeFileSync(this.stateFilePath, JSON.stringify(validated, null, 2), 'utf-8');
  }

  /**
   * Updates a single scene's state and persists immediately.
   */
  public updateScene(sceneNumber: number, update: Partial<SceneState>): PipelineRunState {
    const current = this.load();
    const key = String(sceneNumber);
    const existing = current.sceneStates[key] || {
      sceneNumber,
      status: 'PENDING',
      attempt: 0,
    };

    current.sceneStates[key] = {
      ...existing,
      ...update,
    };
    current.currentSceneNumber = sceneNumber;
    current.updatedAt = new Date().toISOString();

    this.save(current);
    return current;
  }

  /**
   * Updates global run state properties.
   */
  public updateState(update: Partial<PipelineRunState>): PipelineRunState {
    const current = this.load();
    Object.assign(current, update);
    current.updatedAt = new Date().toISOString();
    this.save(current);
    return current;
  }
}
