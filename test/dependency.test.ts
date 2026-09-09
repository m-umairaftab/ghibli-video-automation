import { describe, it, expect } from 'vitest';
import { computeCharacterHash, computeLocationHash, computeSceneHash, diffStory, findScenesAffectedByReferences } from '../src/pipeline/dependency.js';
import { PROJECT_STATE_SCHEMA_VERSION, ProjectState } from '../src/pipeline/project-state.js';
import { buildSampleStory } from './fixtures/sample-story.js';

function emptyState(): ProjectState {
  return {
    schemaVersion: PROJECT_STATE_SCHEMA_VERSION,
    projectId: 'sample-story',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    characters: {},
    locations: {},
    scenes: {},
    sceneFinal: {},
  };
}

describe('diffStory', () => {
  it('reports every character/location/scene as new against an empty state', () => {
    const story = buildSampleStory();
    const diff = diffStory(story, emptyState());
    expect(diff.characters.every((c) => c.isNew && !c.changed)).toBe(true);
    expect(diff.locations.every((l) => l.isNew && !l.changed)).toBe(true);
    expect(diff.scenes.every((s) => s.isNew && !s.changed)).toBe(true);
  });

  it('reports nothing as new or changed once hashes are recorded', () => {
    const story = buildSampleStory();
    const state = emptyState();
    for (const c of story.characters) state.characters[c.id] = { status: 'GENERATED', definitionHash: computeCharacterHash(c) };
    for (const l of story.locations) state.locations[l.id] = { status: 'GENERATED', definitionHash: computeLocationHash(l) };
    for (const s of story.scenes) state.scenes[String(s.sceneNumber)] = { sceneNumber: s.sceneNumber, status: 'COMPLETED', planHash: computeSceneHash(s), attempts: 1 };

    const diff = diffStory(story, state);
    expect(diff.characters.every((c) => !c.isNew && !c.changed)).toBe(true);
    expect(diff.locations.every((l) => !l.isNew && !l.changed)).toBe(true);
    expect(diff.scenes.every((s) => !s.isNew && !s.changed)).toBe(true);
  });

  it('detects a changed character definition without flagging unrelated characters', () => {
    const story = buildSampleStory();
    const state = emptyState();
    for (const c of story.characters) state.characters[c.id] = { status: 'GENERATED', definitionHash: computeCharacterHash(c) };

    const edited = { ...story.characters[1], visualSignature: 'now with a red scarf' };
    const diff = diffStory({ ...story, characters: [story.characters[0], edited] }, state);

    expect(diff.characters.find((c) => c.id === 'char_hana')!.changed).toBe(true);
    expect(diff.characters.find((c) => c.id === 'char_grandmother')!.changed).toBe(false);
  });
});

describe('findScenesAffectedByReferences', () => {
  it('returns only scenes that use the changed character or location', () => {
    const story = buildSampleStory();
    const affectedByHana = findScenesAffectedByReferences(story, new Set(['char_hana']), new Set());
    expect(affectedByHana.sort()).toEqual([2, 3]);

    const affectedByInterior = findScenesAffectedByReferences(story, new Set(), new Set(['loc_cottage_interior']));
    expect(affectedByInterior).toEqual([3]);
  });

  it('returns an empty list when nothing changed', () => {
    const story = buildSampleStory();
    expect(findScenesAffectedByReferences(story, new Set(), new Set())).toEqual([]);
  });
});

describe('computeCharacterHash — voice fields excluded', () => {
  it('is unchanged when flowVoiceName, voiceDescription, or ttsVoice are added — only the reference IMAGE-relevant fields count', () => {
    const story = buildSampleStory();
    const grandma = story.characters.find((c) => c.id === 'char_grandmother')!;
    const baseline = computeCharacterHash(grandma);

    expect(computeCharacterHash({ ...grandma, flowVoiceName: 'Gacrux' })).toBe(baseline);
    expect(computeCharacterHash({ ...grandma, voiceDescription: 'warm and mature' })).toBe(baseline);
    expect(computeCharacterHash({ ...grandma, ttsVoice: 'Samantha' })).toBe(baseline);
    expect(computeCharacterHash({ ...grandma, flowVoiceName: 'Gacrux', voiceDescription: 'warm and mature', ttsVoice: 'Samantha' })).toBe(baseline);
  });

  it('still changes when a visually-relevant field (e.g. appearance) changes', () => {
    const story = buildSampleStory();
    const grandma = story.characters.find((c) => c.id === 'char_grandmother')!;
    const baseline = computeCharacterHash(grandma);
    const recolored = { ...grandma, appearance: { ...grandma.appearance, clothing: 'a bright red coat' } };
    expect(computeCharacterHash(recolored)).not.toBe(baseline);
  });
});
