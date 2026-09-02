import { describe, it, expect } from 'vitest';
import { StoryCompiler } from '../src/story/compiler.js';
import { CharacterRegistry } from '../src/story/characters.js';
import { LocationRegistry } from '../src/story/locations.js';
import { PROJECT_STATE_SCHEMA_VERSION, ProjectState } from '../src/pipeline/project-state.js';
import { computeCharacterHash, computeLocationHash, computeSceneHash } from '../src/pipeline/dependency.js';
import { buildSampleStory, buildSampleScenes } from './fixtures/sample-story.js';

function emptyState(): ProjectState {
  return {
    schemaVersion: PROJECT_STATE_SCHEMA_VERSION,
    projectId: 'sample-story',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    characters: {},
    locations: {},
    scenes: {},
  };
}

describe('StoryCompiler.lint — referential integrity', () => {
  it('passes on a well-formed story', () => {
    const story = buildSampleStory();
    const { errors } = StoryCompiler.lint(story);
    expect(errors).toEqual([]);
  });

  it('flags a scene referencing an unknown characterId', () => {
    const story = buildSampleStory();
    const scenes = buildSampleScenes();
    scenes[1] = { ...scenes[1], characterIds: ['char_does_not_exist'] };
    const { errors } = StoryCompiler.lint({ ...story, scenes });
    expect(errors.some((e) => e.includes('char_does_not_exist'))).toBe(true);
  });

  it('flags a scene referencing an unknown locationId', () => {
    const story = buildSampleStory();
    const scenes = buildSampleScenes();
    scenes[0] = { ...scenes[0], locationId: 'loc_does_not_exist' };
    const { errors } = StoryCompiler.lint({ ...story, scenes });
    expect(errors.some((e) => e.includes('loc_does_not_exist'))).toBe(true);
  });
});

describe('StoryCompiler.lint — duplicate adjacent scenes', () => {
  it('blocks two adjacent scenes with identical location/shot/camera/characters', () => {
    const story = buildSampleStory();
    const scenes = buildSampleScenes();
    // Make scene 3 an exact visual duplicate of scene 2.
    scenes[2] = { ...scenes[2], locationId: scenes[1].locationId, camera: { ...scenes[1].camera }, characterIds: [...scenes[1].characterIds] };
    const { errors } = StoryCompiler.lint({ ...story, scenes });
    expect(errors.some((e) => e.includes('visually identical'))).toBe(true);
  });

  it('does not flag adjacent scenes that differ in camera angle even with the same location/characters', () => {
    const story = buildSampleStory();
    const { errors } = StoryCompiler.lint(story);
    expect(errors.some((e) => e.includes('visually identical'))).toBe(false);
  });
});

describe('StoryCompiler.lint — continuity chain warnings', () => {
  it('warns when a middle scene has no previousSceneEnding', () => {
    const story = buildSampleStory();
    const scenes = buildSampleScenes();
    const { previousSceneEnding, ...rest } = scenes[1].transition;
    scenes[1] = { ...scenes[1], transition: rest as any };
    const { warnings } = StoryCompiler.lint({ ...story, scenes });
    expect(warnings.some((w) => w.includes('Scene 2') && w.includes('previousSceneEnding'))).toBe(true);
  });
});

describe('StoryCompiler prompt compilation', () => {
  const story = buildSampleStory();
  const charRegistry = new CharacterRegistry(story.characters);
  const locRegistry = new LocationRegistry(story.locations);

  it('produces distinct, non-empty image and video prompts for every scene', () => {
    story.scenes.forEach((scene) => {
      const imagePrompt = StoryCompiler.compileImagePrompt(scene, story, charRegistry, locRegistry);
      const videoPrompt = StoryCompiler.compileVideoPrompt(scene);
      expect(imagePrompt.length).toBeGreaterThan(50);
      expect(videoPrompt.length).toBeGreaterThan(50);
      expect(imagePrompt).not.toEqual(videoPrompt);
    });
  });

  it('includes CHARACTER LOCK and LOCATION LOCK blocks for scenes with characters', () => {
    const scene = story.scenes.find((s) => s.characterIds.includes('char_hana'))!;
    const imagePrompt = StoryCompiler.compileImagePrompt(scene, story, charRegistry, locRegistry);
    expect(imagePrompt).toContain('CHARACTER LOCK: HANA');
    expect(imagePrompt).toContain('mustard yellow pinafore');
    expect(imagePrompt).toContain('LOCATION LOCK:');
  });

  it('marks scenes with no characters as environmental-only', () => {
    const scene = story.scenes.find((s) => s.characterIds.length === 0)!;
    const imagePrompt = StoryCompiler.compileImagePrompt(scene, story, charRegistry, locRegistry);
    expect(imagePrompt).toContain('[NO CHARACTERS IN FRAME]');
  });

  it('includes a COMPOSITION INTEGRITY guard against character/architecture overlap for scenes with characters', () => {
    const scene = story.scenes.find((s) => s.characterIds.length > 0)!;
    const imagePrompt = StoryCompiler.compileImagePrompt(scene, story, charRegistry, locRegistry);
    expect(imagePrompt).toContain('[COMPOSITION INTEGRITY]');
    expect(imagePrompt).toContain('clipping through');
  });

  it('omits the COMPOSITION INTEGRITY guard for scenes with no characters (nothing to keep separated from architecture)', () => {
    const scene = story.scenes.find((s) => s.characterIds.length === 0)!;
    const imagePrompt = StoryCompiler.compileImagePrompt(scene, story, charRegistry, locRegistry);
    expect(imagePrompt).not.toContain('[COMPOSITION INTEGRITY]');
  });

  it('forbids rendered text / non-Latin script in every scene image prompt', () => {
    story.scenes.forEach((scene) => {
      const imagePrompt = StoryCompiler.compileImagePrompt(scene, story, charRegistry, locRegistry);
      expect(imagePrompt).toMatch(/No text[\s\S]*non-Latin characters/);
    });
  });

  it('keeps forward-looking continuity (currentSceneEnding/nextSceneTransition) out of the static image prompt', () => {
    const scene = story.scenes[1]; // ends with "places a steaming cup..."
    const imagePrompt = StoryCompiler.compileImagePrompt(scene, story, charRegistry, locRegistry);
    expect(imagePrompt).not.toContain(scene.transition.currentSceneEnding);
  });

  it('sequences opening -> action -> ending in the video prompt', () => {
    const scene = story.scenes[2];
    const videoPrompt = StoryCompiler.compileVideoPrompt(scene);
    const openIdx = videoPrompt.indexOf(scene.transition.currentSceneOpening);
    const actionIdx = videoPrompt.indexOf(scene.transition.currentSceneAction);
    const endIdx = videoPrompt.indexOf(scene.transition.currentSceneEnding);
    expect(openIdx).toBeGreaterThanOrEqual(0);
    expect(actionIdx).toBeGreaterThan(openIdx);
    expect(endIdx).toBeGreaterThan(actionIdx);
  });
});

describe('StoryCompiler.compile — state transition plan', () => {
  it('marks every character/location/scene PENDING/PLANNED on a brand-new project', () => {
    const story = buildSampleStory();
    const result = StoryCompiler.compile(story, emptyState());

    expect(result.statePlan.characters.every((c) => c.nextStatus === 'PENDING')).toBe(true);
    expect(result.statePlan.locations.every((l) => l.nextStatus === 'PENDING')).toBe(true);
    expect(result.statePlan.scenes.every((s) => s.nextStatus === 'PLANNED')).toBe(true);
  });

  it('leaves everything untouched when nothing changed', () => {
    const story = buildSampleStory();
    const state = emptyState();
    for (const c of story.characters) state.characters[c.id] = { status: 'GENERATED', definitionHash: computeCharacterHash(c) };
    for (const l of story.locations) state.locations[l.id] = { status: 'GENERATED', definitionHash: computeLocationHash(l) };
    for (const s of story.scenes) state.scenes[String(s.sceneNumber)] = { sceneNumber: s.sceneNumber, status: 'COMPLETED', planHash: computeSceneHash(s), attempts: 1 };

    const result = StoryCompiler.compile(story, state);
    expect(result.statePlan.characters.every((c) => c.nextStatus === undefined)).toBe(true);
    expect(result.statePlan.locations.every((l) => l.nextStatus === undefined)).toBe(true);
    expect(result.statePlan.scenes.every((s) => s.nextStatus === undefined)).toBe(true);
    expect(result.statePlan.scenesAffectedByReferenceChange).toEqual([]);
  });

  it('marks only the changed character STALE and only scenes depending on it as affected — everything else untouched', () => {
    const story = buildSampleStory();
    const state = emptyState();
    for (const c of story.characters) state.characters[c.id] = { status: 'GENERATED', definitionHash: computeCharacterHash(c), referenceImagePath: `characters/${c.id}.png` };
    for (const l of story.locations) state.locations[l.id] = { status: 'GENERATED', definitionHash: computeLocationHash(l), referenceImagePath: `locations/${l.id}.png` };
    for (const s of story.scenes) state.scenes[String(s.sceneNumber)] = { sceneNumber: s.sceneNumber, status: 'COMPLETED', planHash: computeSceneHash(s), attempts: 1 };

    const changedHana = { ...story.characters[1], visualSignature: 'now wearing a blue coat instead' };
    const story2 = { ...story, characters: [story.characters[0], changedHana] };

    const result = StoryCompiler.compile(story2, state);

    const hanaPlan = result.statePlan.characters.find((c) => c.id === 'char_hana')!;
    const grandmaPlan = result.statePlan.characters.find((c) => c.id === 'char_grandmother')!;
    expect(hanaPlan.nextStatus).toBe('STALE');
    expect(grandmaPlan.nextStatus).toBeUndefined();

    // Scenes 2 and 3 both include char_hana; scene 1 does not.
    expect(result.statePlan.scenesAffectedByReferenceChange.sort()).toEqual([2, 3]);
    // A character change alone must not touch any scene's own planHash-driven status.
    expect(result.statePlan.scenes.every((s) => s.nextStatus === undefined)).toBe(true);
  });

  it('marks a newly-added scene PLANNED without disturbing existing scenes', () => {
    const story = buildSampleStory();
    const state = emptyState();
    for (const c of story.characters) state.characters[c.id] = { status: 'GENERATED', definitionHash: computeCharacterHash(c) };
    for (const l of story.locations) state.locations[l.id] = { status: 'GENERATED', definitionHash: computeLocationHash(l) };
    for (const s of story.scenes) state.scenes[String(s.sceneNumber)] = { sceneNumber: s.sceneNumber, status: 'COMPLETED', planHash: computeSceneHash(s), attempts: 1 };

    const newScene = { ...buildSampleScenes()[2], sceneNumber: 4, transition: { ...buildSampleScenes()[2].transition, nextSceneTransition: undefined } };
    const story2 = { ...story, scenes: [...story.scenes, newScene] };

    const result = StoryCompiler.compile(story2, state);
    const scene4Plan = result.statePlan.scenes.find((s) => s.sceneNumber === 4)!;
    expect(scene4Plan.nextStatus).toBe('PLANNED');
    expect(result.statePlan.scenes.filter((s) => s.sceneNumber !== 4).every((s) => s.nextStatus === undefined)).toBe(true);
  });
});
