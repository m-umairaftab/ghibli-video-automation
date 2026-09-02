import { describe, it, expect } from 'vitest';
import { CharacterRegistry } from '../src/story/characters.js';
import { LocationRegistry } from '../src/story/locations.js';
import { buildSampleStory } from './fixtures/sample-story.js';

describe('Character & Location Consistency', () => {
  const story = buildSampleStory();
  const charRegistry = new CharacterRegistry(story.characters);
  const locRegistry = new LocationRegistry(story.locations);

  it('ensures every character in the registry has a valid canonical description and unique ID', () => {
    const ids = new Set<string>();
    story.characters.forEach((char) => {
      expect(ids.has(char.id)).toBe(false);
      ids.add(char.id);
      expect(char.canonicalDescription.length).toBeGreaterThan(20);
      expect(char.visualSignature).toBeDefined();
    });
  });

  it('ensures every character ID referenced in any scene exists in the CharacterRegistry', () => {
    story.scenes.forEach((scene) => {
      scene.characterIds.forEach((charId) => {
        expect(charRegistry.has(charId)).toBe(true);
      });
    });
  });

  it('ensures every scene references a valid location in the LocationRegistry', () => {
    story.scenes.forEach((scene) => {
      expect(locRegistry.has(scene.locationId)).toBe(true);
      expect(locRegistry.get(scene.locationId).canonicalDescription).toBeDefined();
    });
  });

  it('throws when registering a duplicate character or location ID', () => {
    expect(() => charRegistry.register({ ...story.characters[0] })).toThrow(/Duplicate character ID/);
    expect(() => locRegistry.register({ ...story.locations[0] })).toThrow(/Duplicate location ID/);
  });

  it('resolves master reference image paths by ID', () => {
    expect(charRegistry.getReferenceImagePath('char_hana', '/tmp/proj')).toBe('/tmp/proj/characters/char_hana.png');
    expect(locRegistry.getReferenceImagePath('loc_cottage_interior', '/tmp/proj')).toBe('/tmp/proj/locations/loc_cottage_interior.png');
  });
});
