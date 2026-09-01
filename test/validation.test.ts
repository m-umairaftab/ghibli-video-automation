import { describe, it, expect } from 'vitest';
import { SceneSchema, StorySchema, CharacterSchema, LocationSchema } from '../src/core/types.js';

describe('Zod Validation & Schema Safety', () => {
  it('fails validation on negative or zero scene duration', () => {
    expect(() =>
      SceneSchema.parse({
        sceneNumber: 1,
        durationSeconds: -5,
        locationId: 'loc_cottage',
        characterIds: [],
        narrativePurpose: 'Intro',
        phase: 'Intro',
        visualDescription: 'View',
        camera: { shotType: 'Wide', movement: 'Static', angle: 'Eye' },
        motionPrompt: 'Motion',
        asmr: ['rain'],
        imagePrompt: 'Prompt',
        videoPrompt: 'Prompt',
      })
    ).toThrow();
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

  it('fails validation on empty ASMR cues', () => {
    expect(() =>
      SceneSchema.parse({
        sceneNumber: 1,
        durationSeconds: 10,
        locationId: 'loc_cottage',
        characterIds: [],
        narrativePurpose: 'Intro',
        phase: 'Intro',
        visualDescription: 'View',
        camera: { shotType: 'Wide', movement: 'Static', angle: 'Eye' },
        motionPrompt: 'Motion',
        asmr: [], // Empty ASMR array should fail
        imagePrompt: 'Prompt',
        videoPrompt: 'Prompt',
      })
    ).toThrow(/At least one ASMR cue required/);
  });
});
