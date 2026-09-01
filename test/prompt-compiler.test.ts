import { describe, it, expect } from 'vitest';
import { StoryPlanner } from '../src/story/planner.js';

describe('PromptCompiler — Image & Motion Generation', () => {
  const story = StoryPlanner.planStory("A peaceful rainy day at grandmother's cottage");

  it('produces distinct imagePrompt and videoPrompt for every scene', () => {
    story.scenes.forEach((scene) => {
      expect(scene.imagePrompt).toBeDefined();
      expect(scene.imagePrompt.length).toBeGreaterThan(50);

      expect(scene.videoPrompt).toBeDefined();
      expect(scene.videoPrompt.length).toBeGreaterThan(50);

      expect(scene.imagePrompt).not.toEqual(scene.videoPrompt);
    });
  });

  it('includes global hand-drawn Japanese animation aesthetic and camera framing in image prompts', () => {
    story.scenes.forEach((scene) => {
      expect(scene.imagePrompt).toContain('Whimsical hand-drawn Japanese animation aesthetic');
      expect(scene.imagePrompt).toContain('CAMERA:');
      expect(scene.imagePrompt).toContain('ATMOSPHERE & LIGHTING:');
      expect(scene.imagePrompt).toContain('VISUAL CONSISTENCY INSTRUCTION:');
    });
  });

  it('includes preservation mandates and 24fps motion cadence in video prompts', () => {
    story.scenes.forEach((scene) => {
      expect(scene.videoPrompt).toContain('24fps hand-drawn animation cadence');
      expect(scene.videoPrompt).toContain('PRESERVATION MANDATE:');
      expect(scene.videoPrompt).toContain('CAMERA MOTION:');
      expect(scene.videoPrompt).toContain('PRIMARY MOTION:');
    });
  });

  it('includes canonical character visual descriptions without word duplication', () => {
    const scenesWithHana = story.scenes.filter((s) => s.characterIds.includes('char_granddaughter'));
    expect(scenesWithHana.length).toBeGreaterThan(0);

    scenesWithHana.forEach((scene) => {
      expect(scene.imagePrompt).toContain('Hana');
      expect(scene.imagePrompt).toContain('mustard yellow pinafore');
      expect(scene.imagePrompt).not.toContain('skin skin');
      expect(scene.imagePrompt).not.toContain('build build');
      expect(scene.imagePrompt).not.toContain('eyes face');
      expect(scene.imagePrompt).not.toContain('hair hair');
    });
  });
});
