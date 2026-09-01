import { describe, it, expect } from 'vitest';
import { StoryPlanner } from '../src/story/planner.js';

describe('StoryPlanner — Pacing and Structure', () => {
  const prompt = "A peaceful rainy day at grandmother's cottage";
  const story = StoryPlanner.planStory(prompt);

  it('generates exactly 10 scenes by default', () => {
    expect(story.scenes).toHaveLength(10);
    expect(story.config.sceneCount).toBe(10);
  });

  it('has total target duration of 100 seconds', () => {
    expect(story.totalDurationSeconds).toBe(100);
    expect(story.config.totalDurationSeconds).toBe(100);
  });

  it('ensures every scene has 10 seconds duration by default', () => {
    story.scenes.forEach((scene) => {
      expect(scene.durationSeconds).toBe(10);
    });
  });

  it('has scene numbers ordered from 1 to 10 with no gaps or duplicates', () => {
    const sceneNumbers = story.scenes.map((s) => s.sceneNumber);
    expect(sceneNumbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('contains between 2 and 3 aerial/drone shots with Scene 1 being an aerial shot', () => {
    const aerialScenes = story.scenes.filter((s) => s.isAerial);
    expect(aerialScenes.length).toBeGreaterThanOrEqual(2);
    expect(aerialScenes.length).toBeLessThanOrEqual(3);
    expect(story.scenes[0].isAerial).toBe(true);
  });

  it('distributes 5 to 7 dialogue moments naturally across the scenes', () => {
    const dialogueScenes = story.scenes.filter((s) => s.dialogue && s.dialogue.text.length > 0);
    expect(dialogueScenes.length).toBeGreaterThanOrEqual(5);
    expect(dialogueScenes.length).toBeLessThanOrEqual(7);
  });

  it('includes rich ASMR environmental cues in every scene', () => {
    story.scenes.forEach((scene) => {
      expect(scene.asmr).toBeDefined();
      expect(scene.asmr.length).toBeGreaterThanOrEqual(1);
    });
  });
});
