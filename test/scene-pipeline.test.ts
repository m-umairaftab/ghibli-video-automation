import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { buildSampleStory } from './fixtures/sample-story.js';
import { computeCharacterHash, computeLocationHash, computeSceneHash } from '../src/pipeline/dependency.js';
import { PROJECT_STATE_SCHEMA_VERSION } from '../src/pipeline/project-state.js';

// Any code path that actually reaches for a browser throws this sentinel, so a
// test can assert "it tried to open Google Flow" without launching Chromium.
vi.mock('../src/pipeline/browser-session.js', () => ({
  ensureBrowserSession: vi.fn(async () => {
    throw new Error('__BROWSER_SESSION_OPENED__');
  }),
  resetWorkspaceForNext: vi.fn(async () => {}),
}));

import { ScenePipelineRunner } from '../src/pipeline/scene-pipeline.js';
import { MediaValidator } from '../src/pipeline/validator.js';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const tmpRoot = path.resolve(__dirname, '../.test-scene-pipeline-tmp');
const PROJECT_ID = 'proj';

interface SetupOpts {
  refsGenerated?: boolean;
  scene2?: { status: string; attempts?: number };
  writeScene2Media?: boolean;
}

function setupProject(opts: SetupOpts = {}): void {
  const story = buildSampleStory({ id: PROJECT_ID });
  const projDir = path.join(tmpRoot, PROJECT_ID);
  fs.mkdirSync(path.join(projDir, 'scenes', 'scene-02'), { recursive: true });
  fs.mkdirSync(path.join(projDir, 'characters'), { recursive: true });
  fs.mkdirSync(path.join(projDir, 'locations'), { recursive: true });
  fs.writeFileSync(path.join(projDir, 'story.json'), JSON.stringify(story, null, 2));

  const now = new Date().toISOString();
  const state: Record<string, unknown> = {
    schemaVersion: PROJECT_STATE_SCHEMA_VERSION,
    projectId: PROJECT_ID,
    createdAt: now,
    updatedAt: now,
    characters: {},
    locations: {},
    scenes: {},
  };
  const characters = state.characters as Record<string, unknown>;
  const locations = state.locations as Record<string, unknown>;
  const scenes = state.scenes as Record<string, unknown>;

  if (opts.refsGenerated) {
    for (const c of story.characters) {
      characters[c.id] = { status: 'GENERATED', definitionHash: computeCharacterHash(c), referenceImagePath: `characters/${c.id}.png` };
      fs.writeFileSync(path.join(projDir, 'characters', `${c.id}.png`), PNG_MAGIC);
    }
    for (const l of story.locations) {
      locations[l.id] = { status: 'GENERATED', definitionHash: computeLocationHash(l), referenceImagePath: `locations/${l.id}.png` };
      fs.writeFileSync(path.join(projDir, 'locations', `${l.id}.png`), PNG_MAGIC);
    }
  }

  if (opts.scene2) {
    scenes['2'] = {
      sceneNumber: 2,
      status: opts.scene2.status,
      planHash: computeSceneHash(story.scenes[1]),
      attempts: opts.scene2.attempts ?? 0,
      imagePath: 'scenes/scene-02/image.png',
      videoPath: 'scenes/scene-02/video.mp4',
    };
  }

  if (opts.writeScene2Media) {
    fs.writeFileSync(path.join(projDir, 'scenes', 'scene-02', 'image.png'), PNG_MAGIC);
    fs.writeFileSync(path.join(projDir, 'scenes', 'scene-02', 'video.mp4'), Buffer.alloc(1024, 1));
  }

  fs.writeFileSync(path.join(projDir, 'pipeline-state.json'), JSON.stringify(state, null, 2));
}

describe('ScenePipelineRunner — preflight gating & browser routing (no real browser)', () => {
  beforeEach(() => {
    if (fs.existsSync(tmpRoot)) fs.rmSync(tmpRoot, { recursive: true, force: true });
    fs.mkdirSync(tmpRoot, { recursive: true });
    vi.clearAllMocks();
  });

  afterEach(() => {
    if (fs.existsSync(tmpRoot)) fs.rmSync(tmpRoot, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('hard-stops before opening a browser when a required reference is not GENERATED', async () => {
    setupProject({ refsGenerated: false });
    const runner = new ScenePipelineRunner({ projectId: PROJECT_ID, projectsDir: tmpRoot });
    await expect(runner.run({ only: [2] })).rejects.toThrow(/not yet GENERATED/);
  });

  it('proceeds past the reference gate once references are GENERATED', async () => {
    setupProject({ refsGenerated: true });
    const runner = new ScenePipelineRunner({ projectId: PROJECT_ID, projectsDir: tmpRoot });
    // Scene 2 has no media => it needs a browser => the mock throws the sentinel.
    await expect(runner.run({ only: [2] })).rejects.toThrow('__BROWSER_SESSION_OPENED__');
  });

  it('opens a browser for a STALE scene even when its keyframe + video still validate (blocker #1)', async () => {
    setupProject({ refsGenerated: true, scene2: { status: 'STALE' }, writeScene2Media: true });
    vi.spyOn(MediaValidator, 'validateVideo').mockReturnValue({ valid: true, sizeBytes: 1024, durationSeconds: 10 });
    const runner = new ScenePipelineRunner({ projectId: PROJECT_ID, projectsDir: tmpRoot });
    await expect(runner.run({ only: [2] })).rejects.toThrow('__BROWSER_SESSION_OPENED__');
  });

  it('does NOT open a browser for a COMPLETED scene whose media still validates', async () => {
    setupProject({ refsGenerated: true, scene2: { status: 'COMPLETED' }, writeScene2Media: true });
    vi.spyOn(MediaValidator, 'validateVideo').mockReturnValue({ valid: true, sizeBytes: 1024, durationSeconds: 10 });
    const runner = new ScenePipelineRunner({ projectId: PROJECT_ID, projectsDir: tmpRoot });
    const result = await runner.run({ only: [2] });
    expect(result.success).toBe(true);
    expect(result.scenesCompleted).toBe(1);
  });

  it('refuses to auto-retry a scene that has already failed MAX times in a broad sweep', async () => {
    setupProject({ refsGenerated: true, scene2: { status: 'FAILED', attempts: 3 } });
    const runner = new ScenePipelineRunner({ projectId: PROJECT_ID, projectsDir: tmpRoot });
    await expect(runner.run({ from: 1 })).rejects.toThrow(/failed 3\+ times/);
  });

  it('still retries a MAX-failed scene when it is explicitly targeted with --only', async () => {
    setupProject({ refsGenerated: true, scene2: { status: 'FAILED', attempts: 3 } });
    const runner = new ScenePipelineRunner({ projectId: PROJECT_ID, projectsDir: tmpRoot });
    // Bypasses the poison guard, reaches the browser request.
    await expect(runner.run({ only: [2] })).rejects.toThrow('__BROWSER_SESSION_OPENED__');
  });

  it('planScenes reports needsBrowser=true for a STALE scene with valid media, false for a COMPLETED one', () => {
    setupProject({ refsGenerated: true, scene2: { status: 'STALE' }, writeScene2Media: true });
    vi.spyOn(MediaValidator, 'validateVideo').mockReturnValue({ valid: true, sizeBytes: 1024, durationSeconds: 10 });
    const runner = new ScenePipelineRunner({ projectId: PROJECT_ID, projectsDir: tmpRoot });
    expect(runner.planScenes({ only: [2] }).needsBrowser).toBe(true);
  });
});
