import { describe, it, expect } from 'vitest';
import * as path from 'path';
import { StoryPlanner } from '../src/story/planner.js';
import { CharacterRegistry } from '../src/story/characters.js';
import { LocationRegistry } from '../src/story/locations.js';

describe('Phase 4E — Visual Continuity & Story Quality Improvements', () => {
  const story = StoryPlanner.planStory("A peaceful rainy day at grandmother's cottage", {
    projectId: 'test-project-4e',
    config: { enablePreviousSceneReference: true },
    projectDir: '/tmp/test-project-4e',
  });

  const charRegistry = new CharacterRegistry(story.characters);
  const locRegistry = new LocationRegistry(story.locations);

  it('A. MASTER REFERENCE IMAGES: generates reference image paths and master prompts for all characters and locations', () => {
    // Characters
    story.characters.forEach((char) => {
      const refPath = charRegistry.getReferenceImagePath(char.id, '/tmp/test-project-4e');
      expect(refPath).toBe(`/tmp/test-project-4e/characters/${char.id}.png`);
      expect(char.masterPrompt).toBeDefined();
      expect(char.masterPrompt).toContain('MASTER CHARACTER MODEL SHEET');
      expect(char.masterPrompt).toContain(char.name);
      expect(char.masterPrompt).toContain('CANONICAL APPEARANCE & WARDROBE:');
      expect(char.masterPrompt).not.toContain('CANONICAL APPEARANCE & WARDROBE: \n');
    });

    // Locations
    story.locations.forEach((loc) => {
      const refPath = locRegistry.getReferenceImagePath(loc.id, '/tmp/test-project-4e');
      expect(refPath).toBe(`/tmp/test-project-4e/locations/${loc.id}.png`);
      expect(loc.masterPrompt).toBeDefined();
      expect(loc.masterPrompt).toContain('MASTER LOCATION REFERENCE ESTABLISHING BACKGROUND');
      expect(loc.masterPrompt).toContain(loc.name);
      expect(loc.masterPrompt).toContain('ENVIRONMENT & ARCHITECTURAL BLUEPRINT:');
      expect(loc.masterPrompt).not.toContain('ENVIRONMENT & ARCHITECTURAL BLUEPRINT: \n');
    });
  });

  it('B & C. REFERENCE-AWARE IMAGE GENERATION & PREVIOUS-SCENE CONTINUITY: includes character, location, and previous-scene references in scene reference lists', () => {
    // Scene 1: Has location ref
    const s1 = story.scenes[0];
    expect(s1.referenceImagePaths).toContain('/tmp/test-project-4e/locations/loc_cottage_exterior.png');
    expect(s1.referenceImagePaths.length).toBe(1);

    // Scene 2: Has character ref (Hana), location ref (exterior), and Scene 1 image ref
    const s2 = story.scenes[1];
    expect(s2.referenceImagePaths).toContain('/tmp/test-project-4e/characters/char_granddaughter.png');
    expect(s2.referenceImagePaths).toContain('/tmp/test-project-4e/locations/loc_cottage_exterior.png');
    expect(s2.referenceImagePaths).toContain('/tmp/test-project-4e/scenes/scene-01/image.png');
    expect(s2.referenceImagePaths.length).toBe(3);

    // Scene 4: Has 2 character refs (Grandmother, Hana), location ref (interior), and Scene 3 image ref
    const s4 = story.scenes[3];
    expect(s4.referenceImagePaths).toContain('/tmp/test-project-4e/characters/char_grandmother.png');
    expect(s4.referenceImagePaths).toContain('/tmp/test-project-4e/characters/char_granddaughter.png');
    expect(s4.referenceImagePaths).toContain('/tmp/test-project-4e/locations/loc_cottage_interior.png');
    expect(s4.referenceImagePaths).toContain('/tmp/test-project-4e/scenes/scene-03/image.png');
    expect(s4.referenceImagePaths.length).toBe(4);
  });

  it('D. STRONGER SCENE PROMPT STRUCTURE: populates all 15 structured fields for every scene', () => {
    story.scenes.forEach((scene) => {
      const sp = scene.structuredPrompt;
      expect(sp).toBeDefined();
      if (!sp) return;

      expect(sp.subject.length).toBeGreaterThan(3);
      expect(sp.action.length).toBeGreaterThan(3);
      expect(sp.shotType.length).toBeGreaterThan(3);
      expect(sp.cameraPosition.length).toBeGreaterThan(3);
      expect(sp.cameraMovement.length).toBeGreaterThan(3);
      expect(sp.environment.length).toBeGreaterThan(3);
      expect(sp.timeOfDay.length).toBeGreaterThan(3);
      expect(sp.lighting.length).toBeGreaterThan(3);
      expect(sp.foreground.length).toBeGreaterThan(3);
      expect(sp.midground.length).toBeGreaterThan(3);
      expect(sp.background.length).toBeGreaterThan(3);
      expect(sp.characterContinuity.length).toBeGreaterThan(3);
      expect(sp.clothingContinuity.length).toBeGreaterThan(1);
      expect(sp.previousSceneContinuity.length).toBeGreaterThan(3);
      expect(sp.requiredVisualChanges.length).toBeGreaterThan(3);
      expect(sp.negativeContinuityConstraints.length).toBeGreaterThan(3);
    });
  });

  it('E. CHARACTER & CLOTHING LOCK: enforces strict preservation instructions in compiled image prompts', () => {
    const scenesWithHana = story.scenes.filter((s) => s.characterIds.includes('char_granddaughter'));
    scenesWithHana.forEach((scene) => {
      expect(scene.imagePrompt).toContain('STRICT CHARACTER LOCK');
      expect(scene.imagePrompt).toContain('Preserve exact character identity');
      expect(scene.imagePrompt).toContain('mustard yellow pinafore dress');
      expect(scene.imagePrompt).toContain('cherry-red rain boots');
      expect(scene.imagePrompt).toContain('Do NOT redesign, age, de-age, recolor clothing');
    });

    const scenesWithGrandmother = story.scenes.filter((s) => s.characterIds.includes('char_grandmother'));
    scenesWithGrandmother.forEach((scene) => {
      expect(scene.imagePrompt).toContain('STRICT CHARACTER LOCK');
      expect(scene.imagePrompt.toLowerCase()).toContain('obaasan emi');
      expect(scene.imagePrompt).toContain('moss-green wool cardigan');
      expect(scene.imagePrompt).toContain('indigo cotton apron');
    });
  });

  it('F. LOCATION LOCK: enforces strict architectural preservation in compiled image prompts', () => {
    story.scenes.forEach((scene) => {
      expect(scene.imagePrompt).toContain('LOCATION LOCK');
      expect(scene.imagePrompt).toContain('STRICT LOCATION LOCK');
      expect(scene.imagePrompt).toContain('Preserve exact architecture, structural landmarks, roof shapes');
      expect(scene.imagePrompt).toContain('remain instantly recognizable as the same continuous setting');
    });
  });

  it('G. SHOT DIVERSITY: verifies varied cinematic compositions across all 10 scenes without adjacent duplicates', () => {
    const shotTypes = story.scenes.map((s) => s.camera.shotType);

    // Verify 10 scenes have at least 8 unique shot types
    const uniqueShots = new Set(shotTypes);
    expect(uniqueShots.size).toBeGreaterThanOrEqual(8);

    // Verify no adjacent scenes have identical shot types
    for (let i = 0; i < shotTypes.length - 1; i++) {
      expect(shotTypes[i]).not.toEqual(shotTypes[i + 1]);
    }
  });

  it('H. SCENE 1 → SCENE 2 CONTINUITY: verifies Scene 1 establishes landscape and Scene 2 moves closer to veranda', () => {
    const s1 = story.scenes[0];
    const s2 = story.scenes[1];

    expect(s1.camera.shotType).toContain('Extreme wide aerial landscape');
    expect(s1.characterIds.length).toBe(0);
    expect(s1.isAerial).toBe(true);

    expect(s2.camera.shotType).toBe('Medium shot');
    expect(s2.characterIds).toContain('char_granddaughter');
    expect(s2.isAerial).toBe(false);
    expect(s2.structuredPrompt?.requiredVisualChanges).toContain('Camera cuts closer from the Scene 1 high aerial vista into an intimate eye-level view of the cottage veranda');
  });

  it('I. FIX THE FINAL SCENES: ensures Scenes 8, 9, and 10 are completely distinct in composition and action', () => {
    const s8 = story.scenes[7];
    const s9 = story.scenes[8];
    const s10 = story.scenes[9];

    // Scene 8 is an intimate domestic interaction
    expect(s8.camera.shotType).toBe('Intimate medium domestic shot');
    expect(s8.characterIds.length).toBe(2);
    expect(s8.visualDescription).toContain('draping a warm crimson wool shawl');

    // Scene 9 is a macro still-life detail shot
    expect(s9.camera.shotType).toBe('Close-up macro detail shot');
    expect(s9.characterIds.length).toBe(0);
    expect(s9.visualDescription).toContain('carved wooden figurine');

    // Scene 10 is an expansive final aerial drone pull-back
    expect(s10.camera.shotType).toBe('Extreme wide aerial pull-back');
    expect(s10.isAerial).toBe(true);
    expect(s10.visualDescription).toContain('extreme wide aerial pull-back shot ascending high above');

    // Prompts and compositions are strictly distinct
    expect(s8.camera.shotType).not.toEqual(s9.camera.shotType);
    expect(s9.camera.shotType).not.toEqual(s10.camera.shotType);
    expect(s8.visualDescription).not.toEqual(s9.visualDescription);
    expect(s9.visualDescription).not.toEqual(s10.visualDescription);
  });

  it('M. GENERIC STORY PLANNING: plans arbitrary custom stories with full reference and continuity structure', () => {
    const customStory = StoryPlanner.planStory('A young botanist searching for glowing crystals in a bioluminescent cedar forest', {
      projectId: 'botanist-forest',
      projectDir: '/tmp/botanist-forest',
    });

    expect(customStory.id).toBe('botanist-forest');
    expect(customStory.scenes.length).toBe(10);
    expect(customStory.characters.length).toBeGreaterThanOrEqual(1);
    expect(customStory.locations.length).toBeGreaterThanOrEqual(1);

    // All scenes have structured fields and reference paths
    customStory.scenes.forEach((scene) => {
      expect(scene.structuredPrompt).toBeDefined();
      expect(scene.referenceImagePaths.length).toBeGreaterThan(0);
      expect(scene.imagePrompt).toContain('Whimsical hand-drawn Japanese animation aesthetic');
      expect(scene.videoPrompt).toContain('24fps hand-drawn animation cadence');
    });
  });
});

describe('Master Reference Prompt & Identity Isolation Safeguards', () => {
  const story = StoryPlanner.planStory("A peaceful rainy day at grandmother's cottage", {
    projectId: 'test-project-safeguards',
    projectDir: '/tmp/test-project-safeguards',
  });

  it('ensures granddaughter and grandmother master prompts have distinct identities and non-empty appearances', () => {
    const charGrandmother = story.characters.find((c) => c.id === 'char_grandmother');
    const charGranddaughter = story.characters.find((c) => c.id === 'char_granddaughter');

    expect(charGrandmother).toBeDefined();
    expect(charGranddaughter).toBeDefined();

    expect(charGrandmother?.masterPrompt).toContain('Obaasan Emi');
    expect(charGrandmother?.masterPrompt).toContain('moss-green wool cardigan');
    expect(charGrandgrandmotherAppearanceCheck(charGrandmother?.masterPrompt)).toBe(true);

    expect(charGranddaughter?.masterPrompt).toContain('Hana');
    expect(charGranddaughter?.masterPrompt).toContain('mustard yellow pinafore dress');
    expect(charGranddaughterAppearanceCheck(charGranddaughter?.masterPrompt)).toBe(true);

    expect(charGrandmother?.masterPrompt).not.toEqual(charGranddaughter?.masterPrompt);
  });

  it('ensures location exterior and interior master prompts have distinct architectural blueprints and non-empty descriptions', () => {
    const locExt = story.locations.find((l) => l.id === 'loc_cottage_exterior');
    const locInt = story.locations.find((l) => l.id === 'loc_cottage_interior');

    expect(locExt).toBeDefined();
    expect(locInt).toBeDefined();

    expect(locExt?.masterPrompt).toContain("Grandmother's Countryside Cottage (Exterior)");
    expect(locExt?.masterPrompt).toContain('Lush misty valley');
    expect(locExt?.masterPrompt).toContain('Traditional rustic timber cottage');
    expect(locExt?.masterPrompt).not.toContain('ENVIRONMENT & ARCHITECTURAL BLUEPRINT: \n');

    expect(locInt?.masterPrompt).toContain("Cottage Kitchen & Living Room (Interior)");
    expect(locInt?.masterPrompt).toContain('tatami mats');
    expect(locInt?.masterPrompt).toContain('Exposed wooden ceiling beams');
    expect(locInt?.masterPrompt).not.toContain('ENVIRONMENT & ARCHITECTURAL BLUEPRINT: \n');

    expect(locExt?.masterPrompt).not.toEqual(locInt?.masterPrompt);
  });

  it('ensures character and location paths are strictly mapped to their respective directories and IDs', () => {
    const charRegistry = new CharacterRegistry(story.characters);
    const locRegistry = new LocationRegistry(story.locations);

    expect(charRegistry.getReferenceImagePath('char_granddaughter', '/tmp/proj')).toBe('/tmp/proj/characters/char_granddaughter.png');
    expect(charRegistry.getReferenceImagePath('char_grandmother', '/tmp/proj')).toBe('/tmp/proj/characters/char_grandmother.png');
    expect(locRegistry.getReferenceImagePath('loc_cottage_exterior', '/tmp/proj')).toBe('/tmp/proj/locations/loc_cottage_exterior.png');
    expect(locRegistry.getReferenceImagePath('loc_cottage_interior', '/tmp/proj')).toBe('/tmp/proj/locations/loc_cottage_interior.png');
  });
});

function charGrandgrandmotherAppearanceCheck(prompt?: string): boolean {
  return !!prompt && prompt.includes('CANONICAL APPEARANCE & WARDROBE: Obaasan Emi');
}

function charGranddaughterAppearanceCheck(prompt?: string): boolean {
  return !!prompt && prompt.includes('CANONICAL APPEARANCE & WARDROBE: Hana');
}
