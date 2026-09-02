import { Story } from '../core/types.js';
import { ProjectState, SceneStatus } from './project-state.js';
import { EntityDiff, findScenesAffectedByReferences } from './dependency.js';

/**
 * Max automatic (re)attempts for a single scene before a broad `scenes`/`run`
 * sweep refuses to keep burning generation quota on it. Overridable per scene
 * with an explicit `--only <n>` or `--force` (the user deliberately retrying).
 */
export const MAX_SCENE_ATTEMPTS = 3;

/** Resolve the ordered set of scene numbers a run targets, applying --only / --from. */
export function resolveTargetSceneNumbers(
  story: Story,
  options: { only?: number[]; from?: number } = {}
): number[] {
  let numbers = story.scenes.map((s) => s.sceneNumber).sort((a, b) => a - b);
  if (options.only && options.only.length > 0) {
    const onlySet = new Set(options.only);
    numbers = numbers.filter((n) => onlySet.has(n));
  } else if (options.from !== undefined) {
    numbers = numbers.filter((n) => n >= options.from!);
  }
  return numbers;
}

/**
 * Character/location IDs required by the target scenes whose master reference
 * is not GENERATED yet. A non-empty result means the scene pipeline must
 * hard-stop before any generation (references-before-scenes gate).
 */
export function findUngeneratedReferences(
  story: Story,
  state: ProjectState,
  targetSceneNumbers: Set<number>
): string[] {
  const missing = new Set<string>();
  for (const scene of story.scenes) {
    if (!targetSceneNumbers.has(scene.sceneNumber)) continue;
    for (const charId of scene.characterIds) {
      if (state.characters[charId]?.status !== 'GENERATED') {
        missing.add(`character "${charId}" (${state.characters[charId]?.status || 'never generated'})`);
      }
    }
    if (state.locations[scene.locationId]?.status !== 'GENERATED') {
      missing.add(`location "${scene.locationId}" (${state.locations[scene.locationId]?.status || 'never generated'})`);
    }
  }
  return Array.from(missing);
}

/**
 * A scene's keyframe image must be regenerated: forced, the scene is STALE
 * (its authored content changed), or the file on disk is missing/invalid.
 */
export function sceneImageNeedsRegeneration(
  sceneStatus: SceneStatus | undefined,
  imageValid: boolean,
  force?: boolean
): boolean {
  return !!force || sceneStatus === 'STALE' || !imageValid;
}

/**
 * A scene's video must be regenerated: forced, the scene is STALE, its keyframe
 * was just regenerated (so the existing video animates a dead frame), or the
 * file on disk is missing/invalid.
 */
export function sceneVideoNeedsRegeneration(
  sceneStatus: SceneStatus | undefined,
  videoValid: boolean,
  imageWasRegenerated: boolean,
  force?: boolean
): boolean {
  return !!force || sceneStatus === 'STALE' || imageWasRegenerated || !videoValid;
}

/**
 * Whether a scene needs a browser session at all. This MUST stay the OR of the
 * image + video per-scene decisions — when it drifted from them a STALE scene
 * with still-valid media on disk was routed into the generation branch with a
 * null page (the Phase D `needsBrowser` bug).
 */
export function sceneNeedsBrowser(
  sceneStatus: SceneStatus | undefined,
  imageValid: boolean,
  videoValid: boolean,
  force?: boolean
): boolean {
  return (
    sceneImageNeedsRegeneration(sceneStatus, imageValid, force) ||
    sceneVideoNeedsRegeneration(sceneStatus, videoValid, false, force)
  );
}

/** Whether a character/location master reference must be (re)generated. */
export function referenceNeedsGeneration(
  existingStatus: string | undefined,
  diffEntry: Pick<EntityDiff, 'isNew' | 'changed'>,
  existingValid: boolean,
  force?: boolean
): boolean {
  return !!force || diffEntry.isNew || diffEntry.changed || existingStatus !== 'GENERATED' || !existingValid;
}

/**
 * After one or more master references are actually regenerated, the scenes that
 * depend on them are stale even though their own authored content (planHash) is
 * unchanged. Returns the scene numbers to flip to STALE: only those that have
 * already produced (or begun producing) media — a PLANNED scene has nothing to
 * invalidate, and an already-STALE one needs no change.
 */
export function scenesInvalidatedByReferenceRegen(
  story: Story,
  state: ProjectState,
  regeneratedCharacterIds: Set<string>,
  regeneratedLocationIds: Set<string>
): number[] {
  if (regeneratedCharacterIds.size === 0 && regeneratedLocationIds.size === 0) return [];
  return findScenesAffectedByReferences(story, regeneratedCharacterIds, regeneratedLocationIds).filter((n) => {
    const st = state.scenes[String(n)];
    return !!st && st.status !== 'PLANNED' && st.status !== 'STALE';
  });
}

/**
 * Target scenes that have already failed MAX_SCENE_ATTEMPTS+ times. A broad
 * sweep (no --only, no --force) should refuse to auto-retry these and point the
 * user at the logs instead of silently burning generation quota every run.
 */
export function poisonedScenes(state: ProjectState, targetSceneNumbers: number[]): number[] {
  return targetSceneNumbers.filter((n) => {
    const st = state.scenes[String(n)];
    return st?.status === 'FAILED' && (st.attempts ?? 0) >= MAX_SCENE_ATTEMPTS;
  });
}
