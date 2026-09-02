import { Character, Location, Scene, Story } from '../core/types.js';
import { hashObject, ProjectState } from './project-state.js';

/**
 * Hashes only the fields that actually feed the master REFERENCE IMAGE
 * prompt (CharacterRegistry.buildMasterReferencePrompt). `flowVoiceName`/
 * `voiceDescription`/`ttsVoice` only affect the video dialogue prompt —
 * excluding them means editing a character's voice never marks their
 * already-generated, unrelated reference image as STALE.
 */
export function computeCharacterHash(character: Character): string {
  const { flowVoiceName, voiceDescription, ttsVoice, ...visual } = character;
  return hashObject(visual);
}

export function computeLocationHash(location: Location): string {
  return hashObject(location);
}

export function computeSceneHash(scene: Scene): string {
  return hashObject(scene);
}

export interface EntityDiff {
  id: string;
  hash: string;
  isNew: boolean;
  changed: boolean;
}

export interface SceneDiff {
  sceneNumber: number;
  hash: string;
  isNew: boolean;
  changed: boolean;
}

export interface StoryDiffResult {
  characters: EntityDiff[];
  locations: EntityDiff[];
  scenes: SceneDiff[];
}

/**
 * Pure diff of authored story.json content against the last-recorded hashes
 * in pipeline-state.json. Never mutates state — callers (src/story/compiler.ts)
 * decide how to apply the result.
 */
export function diffStory(story: Story, state: ProjectState): StoryDiffResult {
  const characters: EntityDiff[] = story.characters.map((c) => {
    const hash = computeCharacterHash(c);
    const existing = state.characters[c.id];
    return { id: c.id, hash, isNew: !existing, changed: !!existing && existing.definitionHash !== hash };
  });

  const locations: EntityDiff[] = story.locations.map((l) => {
    const hash = computeLocationHash(l);
    const existing = state.locations[l.id];
    return { id: l.id, hash, isNew: !existing, changed: !!existing && existing.definitionHash !== hash };
  });

  const scenes: SceneDiff[] = story.scenes.map((s) => {
    const hash = computeSceneHash(s);
    const existing = state.scenes[String(s.sceneNumber)];
    return { sceneNumber: s.sceneNumber, hash, isNew: !existing, changed: !!existing && existing.planHash !== hash };
  });

  return { characters, locations, scenes };
}

/**
 * Given the set of character/location IDs that are new or changed, returns
 * every scene that depends on at least one of them. This is informational —
 * it does NOT get baked into a scene's persisted status (that stays driven
 * only by the scene's own planHash). Whether a scene is actually safe to
 * generate is re-checked live against current character/location status at
 * generation time (see ScenePipelineRunner), so a reference that gets fixed
 * later doesn't require re-running compile to "un-stale" the scene.
 */
export function findScenesAffectedByReferences(
  story: Story,
  changedOrNewCharacterIds: Set<string>,
  changedOrNewLocationIds: Set<string>
): number[] {
  const affected: number[] = [];
  for (const scene of story.scenes) {
    const usesChangedCharacter = scene.characterIds.some((id) => changedOrNewCharacterIds.has(id));
    const usesChangedLocation = changedOrNewLocationIds.has(scene.locationId);
    if (usesChangedCharacter || usesChangedLocation) {
      affected.push(scene.sceneNumber);
    }
  }
  return affected;
}
