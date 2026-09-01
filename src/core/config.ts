export interface ProjectConfig {
  totalDurationSeconds: number;
  sceneCount: number;
  targetSceneDurationSeconds: number;
  minDroneShots: number;
  maxDroneShots: number;
  dialogueCountMin: number;
  dialogueCountMax: number;
  fps: number;
  enablePreviousSceneReference: boolean;
}

export const DEFAULT_PROJECT_CONFIG: ProjectConfig = {
  totalDurationSeconds: 100,
  sceneCount: 10,
  targetSceneDurationSeconds: 10,
  minDroneShots: 2,
  maxDroneShots: 4,
  dialogueCountMin: 4,
  dialogueCountMax: 7,
  fps: 24,
  enablePreviousSceneReference: false,
};

export const GHIBLI_STYLE_PROMPT_PREFIX =
  'Generate a highly detailed static image illustration. Whimsical hand-drawn Japanese animation aesthetic, soft watercolor textures, rich environmental details, painted background, nostalgic atmosphere, high-quality anime cel.';
