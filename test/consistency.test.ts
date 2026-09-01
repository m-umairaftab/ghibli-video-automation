import { describe, it, expect } from 'vitest';
import { StoryPlanner } from '../src/story/planner.js';
import { CharacterRegistry } from '../src/story/characters.js';
import { LocationRegistry } from '../src/story/locations.js';

describe('Character & Location Consistency', () => {
  const story = StoryPlanner.planStory("A peaceful rainy day at grandmother's cottage");
  const charRegistry = new CharacterRegistry(story.characters);
  const locRegistry = new LocationRegistry(story.locations);

  it('ensures every character in registry has a valid canonical description and unique ID', () => {
    const ids = new Set<string>();
    story.characters.forEach((char) => {
      expect(ids.has(char.id)).toBe(false);
      ids.add(char.id);
      expect(char.canonicalDescription).toBeDefined();
      expect(char.canonicalDescription.length).toBeGreaterThan(20);
      expect(char.visualSignature).toBeDefined();
    });
  });

  it('ensures every character ID referenced in any scene exists in the CharacterRegistry', () => {
    story.scenes.forEach((scene) => {
      scene.characterIds.forEach((charId) => {
        expect(charRegistry.has(charId)).toBe(true);
      });
      if (scene.dialogue) {
        expect(charRegistry.has(scene.dialogue.characterId)).toBe(true);
      }
    });
  });

  it('ensures every scene references a valid location in the LocationRegistry', () => {
    story.scenes.forEach((scene) => {
      expect(locRegistry.has(scene.locationId)).toBe(true);
      const loc = locRegistry.get(scene.locationId);
      expect(loc.canonicalDescription).toBeDefined();
    });
  });

  it('throws error when registering duplicate character or location IDs', () => {
    const duplicateChar = { ...story.characters[0] };
    expect(() => charRegistry.register(duplicateChar)).toThrow(/Duplicate character ID/);

    const duplicateLoc = { ...story.locations[0] };
    expect(() => locRegistry.register(duplicateLoc)).toThrow(/Duplicate location ID/);
  });
});
