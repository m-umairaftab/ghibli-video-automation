import { describe, it, expect } from 'vitest';
import { SceneSchema, StorySchema, CharacterSchema, LocationSchema } from '../src/core/types.js';
import { buildSampleStory, buildSampleScenes } from './fixtures/sample-story.js';

describe('Zod Validation & Schema Safety', () => {
  it('fails validation on negative or zero scene duration', () => {
    const scene = buildSampleScenes()[1];
    expect(() => SceneSchema.parse({ ...scene, durationSeconds: -5 })).toThrow();
  });

  it('fails validation on empty character fields', () => {
    expect(() =>
      CharacterSchema.parse({
        id: '',
        name: 'Obaasan',
        role: 'Grandmother',
        appearance: {
          age: '70',
          gender: 'female',
          face: 'warm',
          hair: 'silver',
          skinTone: 'fair',
          bodyType: 'petite',
          clothing: 'apron',
        },
        personality: [],
        visualSignature: 'bun',
        canonicalDescription: 'desc',
      })
    ).toThrow(/Character ID cannot be empty/);
  });

  it('fails validation on empty location fields', () => {
    expect(() =>
      LocationSchema.parse({
        id: 'loc_1',
        name: '',
        environment: 'Forest',
        architecture: 'Wood',
        geography: 'Hills',
        weather: 'Rain',
        lighting: 'Dim',
        colorPalette: 'Green',
        visualSignature: 'Trees',
        canonicalDescription: 'Desc',
      })
    ).toThrow(/Location name cannot be empty/);
  });

  it('fails validation when a scene is missing required transition fields', () => {
    const scene = buildSampleScenes()[1];
    const { transition, ...rest } = scene;
    expect(() =>
      SceneSchema.parse({ ...rest, transition: { ...transition, currentSceneAction: '' } })
    ).toThrow(/Scene main action required/);
  });

  it('accepts a scene with no dialogue/asmr — those are optional, not baseline requirements', () => {
    const scene = buildSampleScenes()[0];
    expect(() => SceneSchema.parse(scene)).not.toThrow();
  });

  it('rejects a story with non-sequential scene numbers', () => {
    const story = buildSampleStory();
    const scenes = buildSampleScenes();
    scenes[2] = { ...scenes[2], sceneNumber: 5 };
    expect(() => StorySchema.parse({ ...story, scenes })).toThrow();
  });

  it('rejects a story with zero locations', () => {
    const story = buildSampleStory();
    expect(() => StorySchema.parse({ ...story, locations: [] })).toThrow(/At least one location required/);
  });
});
