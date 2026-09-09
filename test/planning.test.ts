import { describe, it, expect } from 'vitest';
import {
  resolveTargetSceneNumbers,
  findUngeneratedReferences,
  sceneImageNeedsRegeneration,
  sceneVideoNeedsRegeneration,
  sceneNeedsBrowser,
  referenceNeedsGeneration,
  scenesInvalidatedByReferenceRegen,
  poisonedScenes,
  MAX_SCENE_ATTEMPTS,
} from '../src/pipeline/planning.js';
import { PROJECT_STATE_SCHEMA_VERSION, ProjectState } from '../src/pipeline/project-state.js';
import { computeCharacterHash, computeLocationHash, computeSceneHash } from '../src/pipeline/dependency.js';
import { buildSampleStory } from './fixtures/sample-story.js';

function emptyState(overrides: Partial<ProjectState> = {}): ProjectState {
  return {
    schemaVersion: PROJECT_STATE_SCHEMA_VERSION,
    projectId: 'sample-story',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    characters: {},
    locations: {},
    scenes: {},
    sceneFinal: {},
    ...overrides,
  };
}

describe('resolveTargetSceneNumbers', () => {
  const story = buildSampleStory();

  it('returns every scene number, sorted, when no filter is given', () => {
    expect(resolveTargetSceneNumbers(story)).toEqual([1, 2, 3]);
  });

  it('honours --only (and sorts it)', () => {
    expect(resolveTargetSceneNumbers(story, { only: [3, 1] })).toEqual([1, 3]);
  });

  it('honours --from', () => {
    expect(resolveTargetSceneNumbers(story, { from: 2 })).toEqual([2, 3]);
  });

  it('prefers --only over --from when both are present', () => {
    expect(resolveTargetSceneNumbers(story, { only: [2], from: 1 })).toEqual([2]);
  });
});

describe('findUngeneratedReferences (references-before-scenes gate)', () => {
  const story = buildSampleStory();

  it('lists a required character whose reference is not GENERATED', () => {
    const state = emptyState({ locations: { loc_cottage_exterior: { status: 'GENERATED' } } });
    const missing = findUngeneratedReferences(story, state, new Set([2]));
    expect(missing.some((m) => m.includes('char_hana'))).toBe(true);
  });

  it('lists a required location whose reference is not GENERATED', () => {
    const state = emptyState({ characters: { char_hana: { status: 'GENERATED' } } });
    const missing = findUngeneratedReferences(story, state, new Set([2]));
    expect(missing.some((m) => m.includes('loc_cottage_exterior'))).toBe(true);
  });

  it('returns nothing once every required reference is GENERATED', () => {
    const state = emptyState({
      characters: { char_hana: { status: 'GENERATED' }, char_grandmother: { status: 'GENERATED' } },
      locations: { loc_cottage_exterior: { status: 'GENERATED' }, loc_cottage_interior: { status: 'GENERATED' } },
    });
    expect(findUngeneratedReferences(story, state, new Set([1, 2, 3]))).toEqual([]);
  });

  it('ignores references only needed by scenes outside the target set', () => {
    const state = emptyState({ locations: { loc_cottage_exterior: { status: 'GENERATED' } } });
    // Scene 1 has no characters and uses only loc_cottage_exterior.
    expect(findUngeneratedReferences(story, state, new Set([1]))).toEqual([]);
  });
});

describe('per-scene regeneration decisions', () => {
  it('sceneImageNeedsRegeneration: STALE forces a rebuild even with a valid file on disk', () => {
    expect(sceneImageNeedsRegeneration('STALE', true, false)).toBe(true);
  });

  it('sceneImageNeedsRegeneration: COMPLETED + valid file => skip', () => {
    expect(sceneImageNeedsRegeneration('COMPLETED', true, false)).toBe(false);
  });

  it('sceneImageNeedsRegeneration: missing/invalid file => rebuild', () => {
    expect(sceneImageNeedsRegeneration('COMPLETED', false, false)).toBe(true);
  });

  it('sceneImageNeedsRegeneration: --force overrides everything', () => {
    expect(sceneImageNeedsRegeneration('COMPLETED', true, true)).toBe(true);
  });

  it('sceneVideoNeedsRegeneration: a just-regenerated keyframe invalidates a still-valid video', () => {
    expect(sceneVideoNeedsRegeneration('IMAGE_DONE', true, true, false)).toBe(true);
  });

  it('sceneVideoNeedsRegeneration: COMPLETED + valid video + untouched keyframe => skip', () => {
    expect(sceneVideoNeedsRegeneration('COMPLETED', true, false, false)).toBe(false);
  });

  it('sceneNeedsBrowser stays the OR of the image + video decisions (Phase D blocker #1)', () => {
    // The bug: a STALE scene whose media still validated was routed into
    // generation with a null page because needsBrowser only checked files.
    expect(sceneNeedsBrowser('STALE', true, true, false)).toBe(true);
    expect(sceneNeedsBrowser('COMPLETED', true, true, false)).toBe(false);
    expect(sceneNeedsBrowser('COMPLETED', false, true, false)).toBe(true);
    expect(sceneNeedsBrowser('COMPLETED', true, false, false)).toBe(true);
    expect(sceneNeedsBrowser(undefined, true, true, true)).toBe(true);
  });
});

describe('referenceNeedsGeneration', () => {
  const unchanged = { isNew: false, changed: false };

  it('regenerates a brand-new entity', () => {
    expect(referenceNeedsGeneration('GENERATED', { isNew: true, changed: false }, true)).toBe(true);
  });

  it('regenerates a changed definition', () => {
    expect(referenceNeedsGeneration('GENERATED', { isNew: false, changed: true }, true)).toBe(true);
  });

  it('regenerates when the recorded status is not GENERATED', () => {
    expect(referenceNeedsGeneration('STALE', unchanged, true)).toBe(true);
    expect(referenceNeedsGeneration(undefined, unchanged, true)).toBe(true);
  });

  it('regenerates when the reference file on disk is invalid', () => {
    expect(referenceNeedsGeneration('GENERATED', unchanged, false)).toBe(true);
  });

  it('skips a GENERATED, unchanged, valid reference', () => {
    expect(referenceNeedsGeneration('GENERATED', unchanged, true)).toBe(false);
  });

  it('--force always regenerates', () => {
    expect(referenceNeedsGeneration('GENERATED', unchanged, true, true)).toBe(true);
  });
});

describe('scenesInvalidatedByReferenceRegen (Phase D blocker #2)', () => {
  const story = buildSampleStory();

  function renderedState(): ProjectState {
    const s = emptyState();
    for (const c of story.characters) s.characters[c.id] = { status: 'GENERATED', definitionHash: computeCharacterHash(c) };
    for (const l of story.locations) s.locations[l.id] = { status: 'GENERATED', definitionHash: computeLocationHash(l) };
    for (const sc of story.scenes) {
      s.scenes[String(sc.sceneNumber)] = {
        sceneNumber: sc.sceneNumber,
        status: 'COMPLETED',
        planHash: computeSceneHash(sc),
        attempts: 1,
        imagePath: `scenes/scene-0${sc.sceneNumber}/image.png`,
      };
    }
    return s;
  }

  it('flips every already-rendered scene that uses a regenerated character to STALE', () => {
    const affected = scenesInvalidatedByReferenceRegen(story, renderedState(), new Set(['char_hana']), new Set());
    // Scenes 2 and 3 use char_hana; scene 1 does not.
    expect(affected.sort()).toEqual([2, 3]);
  });

  it('flips scenes that use a regenerated location', () => {
    const affected = scenesInvalidatedByReferenceRegen(story, renderedState(), new Set(), new Set(['loc_cottage_interior']));
    expect(affected).toEqual([3]);
  });

  it('leaves PLANNED scenes alone (nothing rendered yet to invalidate)', () => {
    const s = renderedState();
    s.scenes['2'] = { sceneNumber: 2, status: 'PLANNED', attempts: 0 };
    const affected = scenesInvalidatedByReferenceRegen(story, s, new Set(['char_hana']), new Set());
    expect(affected).toEqual([3]);
  });

  it('does not re-flag a scene that is already STALE', () => {
    const s = renderedState();
    s.scenes['2'] = { ...s.scenes['2'], status: 'STALE' };
    const affected = scenesInvalidatedByReferenceRegen(story, s, new Set(['char_hana']), new Set());
    expect(affected).toEqual([3]);
  });

  it('returns nothing when no reference was actually regenerated', () => {
    expect(scenesInvalidatedByReferenceRegen(story, renderedState(), new Set(), new Set())).toEqual([]);
  });
});

describe('poisonedScenes (retry cap)', () => {
  it('flags a target scene that has FAILED at least MAX_SCENE_ATTEMPTS times', () => {
    const state = emptyState({
      scenes: {
        '2': { sceneNumber: 2, status: 'FAILED', attempts: MAX_SCENE_ATTEMPTS },
        '3': { sceneNumber: 3, status: 'FAILED', attempts: 1 },
      },
    });
    expect(poisonedScenes(state, [1, 2, 3])).toEqual([2]);
  });

  it('does not flag a completed scene regardless of attempt count', () => {
    const state = emptyState({ scenes: { '2': { sceneNumber: 2, status: 'COMPLETED', attempts: 9 } } });
    expect(poisonedScenes(state, [2])).toEqual([]);
  });

  it('only considers scenes in the target set', () => {
    const state = emptyState({ scenes: { '5': { sceneNumber: 5, status: 'FAILED', attempts: 9 } } });
    expect(poisonedScenes(state, [1, 2, 3])).toEqual([]);
  });
});
