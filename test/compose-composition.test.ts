import { describe, it, expect } from 'vitest';
import { buildSampleStory } from './fixtures/sample-story.js';
import {
  resolveComposeConfig,
  computeCompositionHash,
  planComposition,
  PlanCompositionInput,
  SceneProbe,
  ClipPlan,
  DialogueLine,
  ResolvedMusic,
} from '../src/compose/composition.js';
import { ResolvedComposeConfig } from '../src/compose/filtergraph.js';
import { PROJECT_STATE_SCHEMA_VERSION, ProjectState } from '../src/pipeline/project-state.js';
import { computeCharacterHash, computeLocationHash, computeSceneHash } from '../src/pipeline/dependency.js';
import { Story } from '../src/core/types.js';

function baseState(story = buildSampleStory(), over: Partial<ProjectState> = {}): ProjectState {
  const now = new Date().toISOString();
  const state: ProjectState = {
    schemaVersion: PROJECT_STATE_SCHEMA_VERSION,
    projectId: story.id,
    createdAt: now,
    updatedAt: now,
    characters: {},
    locations: {},
    scenes: {},
    ...over,
  };
  for (const c of story.characters) state.characters[c.id] = { status: 'GENERATED', definitionHash: computeCharacterHash(c) };
  for (const l of story.locations) state.locations[l.id] = { status: 'GENERATED', definitionHash: computeLocationHash(l) };
  for (const sc of story.scenes) {
    state.scenes[String(sc.sceneNumber)] = {
      sceneNumber: sc.sceneNumber,
      status: 'COMPLETED',
      planHash: computeSceneHash(sc),
      attempts: 1,
      imagePath: `scenes/scene-0${sc.sceneNumber}/image.png`,
      videoPath: `scenes/scene-0${sc.sceneNumber}/video.mp4`,
    };
  }
  return state;
}

function probes(story = buildSampleStory(), over: Partial<SceneProbe> = {}): Map<number, SceneProbe> {
  const m = new Map<number, SceneProbe>();
  for (const sc of story.scenes) {
    m.set(sc.sceneNumber, {
      sceneNumber: sc.sceneNumber,
      videoSha256: `hash-scene-${sc.sceneNumber}`,
      durationSeconds: 10,
      hasAudio: true,
      width: 1280,
      height: 720,
      fps: 24,
      ...over,
    });
  }
  return m;
}

/** planComposition with the boilerplate inputs defaulted. */
function plan(over: Partial<PlanCompositionInput> & { story?: Story } = {}) {
  const story = over.story ?? buildSampleStory();
  return planComposition({
    story,
    state: over.state ?? baseState(story),
    probes: over.probes ?? probes(story),
    finalFileExists: over.finalFileExists ?? false,
    music: over.music,
    ttsAvailable: over.ttsAvailable ?? false,
  });
}

const RESOLVED: ResolvedComposeConfig = resolveComposeConfig(buildSampleStory(), { width: 1280, height: 720, fps: 24 });

function hash(
  clips: ClipPlan[],
  resolved: ResolvedComposeConfig = RESOLVED,
  extra: { dialogue?: DialogueLine[]; music?: ResolvedMusic } = {}
) {
  return computeCompositionHash({ clips, resolved, dialogue: extra.dialogue ?? [], music: extra.music });
}

describe('resolveComposeConfig', () => {
  it('native resolution/fps comes from the first clip', () => {
    const r = resolveComposeConfig(buildSampleStory(), { width: 1920, height: 1080, fps: 30 });
    expect([r.width, r.height, r.fps]).toEqual([1920, 1080, 30]);
  });

  it('an explicit 1080p output overrides the clip dimensions', () => {
    const story = buildSampleStory({
      config: { fps: 24, videoModel: 'omni-1.1-flash', compose: { outputResolution: '1080p' } } as any,
    });
    const r = resolveComposeConfig(story, { width: 1280, height: 720, fps: 24 });
    expect([r.width, r.height]).toEqual([1920, 1080]);
  });

  it('falls back to story.config.fps when the clip reports no frame rate', () => {
    const story = buildSampleStory({ config: { fps: 25, videoModel: 'omni-1.1-flash' } as any });
    expect(resolveComposeConfig(story, { width: 1280, height: 720, fps: 0 }).fps).toBe(25);
  });

  it('uses every default when the story omits `compose`', () => {
    const r = resolveComposeConfig(buildSampleStory(), { width: 1280, height: 720, fps: 24 });
    expect(r.transition).toBe('crossfade');
    expect(r.audioNormalize).toBe(true);
    expect(r.audioTwoPass).toBe(true);
    expect(r.grade).toBe('none');
    expect(r.grain).toBe(0);
  });
});

describe('computeCompositionHash', () => {
  const clips: ClipPlan[] = [
    { sceneNumber: 1, path: 's1.mp4', videoSha256: 'a', durationSeconds: 10, hasAudio: true, dialogue: [] },
    { sceneNumber: 2, path: 's2.mp4', videoSha256: 'b', durationSeconds: 10, hasAudio: true, dialogue: [] },
  ];

  it('is stable for identical inputs', () => {
    expect(hash(clips)).toBe(hash([...clips], { ...RESOLVED }));
  });

  it('changes when a scene video hash changes', () => {
    expect(hash([clips[0], { ...clips[1], videoSha256: 'b2' }])).not.toBe(hash(clips));
  });

  it('changes when scene order changes', () => {
    expect(hash([clips[1], clips[0]])).not.toBe(hash(clips));
  });

  it('changes when a compose setting changes', () => {
    expect(hash(clips, { ...RESOLVED, grain: 8 })).not.toBe(hash(clips));
    expect(hash(clips, { ...RESOLVED, transition: 'cut' })).not.toBe(hash(clips));
    expect(hash(clips, { ...RESOLVED, audioTwoPass: false })).not.toBe(hash(clips));
  });

  it('changes when a dialogue line is added or its text/placement changes', () => {
    const d: DialogueLine = { sceneNumber: 2, text: 'Come in by the fire.', offsetSeconds: 3, gainDb: 2 };
    expect(hash(clips, RESOLVED, { dialogue: [d] })).not.toBe(hash(clips));
    expect(hash(clips, RESOLVED, { dialogue: [{ ...d, text: 'Different words.' }] })).not.toBe(
      hash(clips, RESOLVED, { dialogue: [d] })
    );
    expect(hash(clips, RESOLVED, { dialogue: [{ ...d, offsetSeconds: 5 }] })).not.toBe(
      hash(clips, RESOLVED, { dialogue: [d] })
    );
  });

  it('changes when the music file or its mix changes', () => {
    const m: ResolvedMusic = { path: 'a.mp3', sha256: 'm1', gainDb: -22, duck: true, fadeSeconds: 2 };
    expect(hash(clips, RESOLVED, { music: m })).not.toBe(hash(clips));
    expect(hash(clips, RESOLVED, { music: { ...m, sha256: 'm2' } })).not.toBe(hash(clips, RESOLVED, { music: m }));
    expect(hash(clips, RESOLVED, { music: { ...m, gainDb: -18 } })).not.toBe(hash(clips, RESOLVED, { music: m }));
  });
});

describe('planComposition — blockers', () => {
  it('no blockers when every scene is COMPLETED with a probe', () => {
    const p = plan();
    expect(p.blockers).toEqual([]);
    expect(p.clips.map((c) => c.sceneNumber)).toEqual([1, 2, 3]);
  });

  it('flags a scene that is not COMPLETED', () => {
    const story = buildSampleStory();
    const state = baseState(story);
    state.scenes['2'] = { ...state.scenes['2'], status: 'FAILED' };
    expect(plan({ story, state }).blockers.some((b) => /Scene 2 is not COMPLETED/.test(b))).toBe(true);
  });

  it('flags a COMPLETED scene whose video.mp4 could not be probed', () => {
    const story = buildSampleStory();
    const p = probes(story);
    p.delete(3);
    expect(plan({ story, probes: p }).blockers.some((b) => /Scene 3's video.mp4 is missing/.test(b))).toBe(true);
  });

  it('flags a scene whose authored story content changed since generation', () => {
    const story = buildSampleStory();
    const state = baseState(story);
    state.scenes['1'] = { ...state.scenes['1'], planHash: 'stale-hash' };
    expect(plan({ story, state }).blockers.some((b) => /Scene 1's story content changed/.test(b))).toBe(true);
  });

  it('flags a missing music file', () => {
    expect(plan({ music: { missing: 'assets/theme.mp3' } }).blockers.some((b) => /Music file not found/.test(b))).toBe(true);
  });
});

describe('planComposition — dialogue plan', () => {
  function storyWithLine(): Story {
    const story = buildSampleStory();
    story.scenes[2].dialogue = [{ characterId: story.characters[0].id, text: 'Come in by the fire.', timestampOffsetSeconds: 3 }];
    story.config.compose = { dialogue: 'tts', dialogueVoice: 'Samantha' } as any;
    return story;
  }

  it('lists the scene line to synthesise when tts is available', () => {
    const p = plan({ story: storyWithLine(), ttsAvailable: true });
    expect(p.dialogue).toEqual([
      expect.objectContaining({ sceneNumber: 3, text: 'Come in by the fire.', offsetSeconds: 3, voice: 'Samantha' }),
    ]);
  });

  it('warns (not blocks) and synthesises nothing when tts is unavailable', () => {
    const p = plan({ story: storyWithLine(), ttsAvailable: false });
    expect(p.dialogue).toEqual([]);
    expect(p.warnings.some((w) => /say` is not available/.test(w))).toBe(true);
    expect(p.blockers).toEqual([]);
  });

  it('does nothing when dialogue mode is off', () => {
    const story = storyWithLine();
    story.config.compose = { dialogue: 'off' } as any;
    expect(plan({ story, ttsAvailable: true }).dialogue).toEqual([]);
  });

  it('prefers the speaking character’s own ttsVoice over the global dialogueVoice', () => {
    const story = storyWithLine();
    story.characters = story.characters.map((c) => (c.id === story.characters[0].id ? { ...c, ttsVoice: 'Daniel' } : c));
    const p = plan({ story, ttsAvailable: true });
    expect(p.dialogue).toEqual([expect.objectContaining({ voice: 'Daniel' })]);
  });

  it('lists several lines for one scene when multiple characters speak in it', () => {
    const story = buildSampleStory();
    story.scenes[2].dialogue = [
      { characterId: 'char_hana', text: 'Is the tea ready?', timestampOffsetSeconds: 1 },
      { characterId: 'char_grandmother', text: 'Almost, dear.', timestampOffsetSeconds: 4 },
    ];
    story.config.compose = { dialogue: 'tts' } as any;
    const p = plan({ story, ttsAvailable: true });
    expect(p.dialogue.map((d) => d.text)).toEqual(['Is the tea ready?', 'Almost, dear.']);
  });
});

describe('planComposition — upToDate', () => {
  it('is true only when the recorded final matches the hash and the file exists', () => {
    const story = buildSampleStory();
    const state = baseState(story);
    const seed = plan({ story, state, finalFileExists: true });

    state.final = { status: 'COMPOSED', compositionHash: seed.compositionHash };
    expect(plan({ story, state, finalFileExists: true }).upToDate).toBe(true);
    expect(plan({ story, state, finalFileExists: false }).upToDate).toBe(false);
  });

  it('is false when the recorded hash is stale', () => {
    const story = buildSampleStory();
    const state = baseState(story);
    state.final = { status: 'COMPOSED', compositionHash: 'old-hash' };
    expect(plan({ story, state, finalFileExists: true }).upToDate).toBe(false);
  });

  it('is false whenever there are blockers, even with a matching hash', () => {
    const story = buildSampleStory();
    const state = baseState(story);
    state.scenes['2'] = { ...state.scenes['2'], status: 'STALE' };
    const seed = plan({ story, state, finalFileExists: true });
    state.final = { status: 'COMPOSED', compositionHash: seed.compositionHash };
    expect(plan({ story, state, finalFileExists: true }).upToDate).toBe(false);
  });
});
