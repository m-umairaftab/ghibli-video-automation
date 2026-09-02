import { entitySyncCommand, EntitySyncOptions } from '../shared.js';

export type CharacterSyncOptions = EntitySyncOptions;

/**
 * Incremental-update entry point for a single character (architecture item
 * 13): after editing story.json to add or change one character, recompile
 * (so the diff/hash machinery picks it up) and regenerate only that
 * character's reference — every other character/location/scene is left
 * untouched.
 */
export async function characterSyncCommand(characterId: string, options: CharacterSyncOptions): Promise<void> {
  return entitySyncCommand('character', characterId, options);
}
