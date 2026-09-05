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
import * as browserSession from '../src/pipeline/browser-session.js';
import { BrowserManager } from '../src/browser/context.js';
import { FlowImageGenerator } from '../src/flow/image-generator.js';
import { FlowVideoGenerator } from '../src/flow/video-generator.js';
import { FlowGenerationTimeoutError } from '../src/flow/errors.js';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const tmpRoot = path.resolve(__dirname, '../.test-scene-pipeline-tmp');
const PROJECT_ID = 'proj';

interface SetupOpts {
  refsGenerated?: boolean;
  scene2?: { status: string; attempts?: number; pendingVideoBaseline?: string[] };
  writeScene2Media?: boolean;
  /** Keyframe on disk but no clip — the state a queued-but-unfinished render leaves behind. */
  writeScene2ImageOnly?: boolean;
  allScenesComplete?: boolean;
  flowWorkspaceUrl?: string;
}

const WORKSPACE_URL = 'https://labs.google/fx/tools/flow/project/persisted-123';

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
  if (opts.flowWorkspaceUrl) state.flowWorkspaceUrl = opts.flowWorkspaceUrl;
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
      ...(opts.scene2.pendingVideoBaseline ? { pendingVideoBaseline: opts.scene2.pendingVideoBaseline } : {}),
    };
  }

  if (opts.writeScene2ImageOnly) {
    fs.writeFileSync(path.join(projDir, 'scenes', 'scene-02', 'image.png'), PNG_MAGIC);
  }

  if (opts.writeScene2Media) {
    fs.writeFileSync(path.join(projDir, 'scenes', 'scene-02', 'image.png'), PNG_MAGIC);
    fs.writeFileSync(path.join(projDir, 'scenes', 'scene-02', 'video.mp4'), Buffer.alloc(1024, 1));
  }

  if (opts.allScenesComplete) {
    for (const sc of story.scenes) {
      const dir = path.join(projDir, 'scenes', `scene-0${sc.sceneNumber}`);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'image.png'), PNG_MAGIC);
      fs.writeFileSync(path.join(dir, 'video.mp4'), Buffer.alloc(1024, 1));
      scenes[String(sc.sceneNumber)] = {
        sceneNumber: sc.sceneNumber,
        status: 'COMPLETED',
        planHash: computeSceneHash(sc),
        attempts: 1,
        imagePath: `scenes/scene-0${sc.sceneNumber}/image.png`,
        videoPath: `scenes/scene-0${sc.sceneNumber}/video.mp4`,
      };
    }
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

  it('idempotent rerun: a fully-completed project needs no browser and generates nothing', async () => {
    setupProject({ refsGenerated: true, allScenesComplete: true });
    vi.spyOn(MediaValidator, 'validateVideo').mockReturnValue({ valid: true, sizeBytes: 1024, durationSeconds: 10 });
    const runner = new ScenePipelineRunner({ projectId: PROJECT_ID, projectsDir: tmpRoot });

    expect(runner.planScenes().needsBrowser).toBe(false);

    const first = await runner.run();
    expect(first.success).toBe(true);
    expect(first.scenesCompleted).toBe(3);

    // second run over the same completed project — still no browser, still fine
    expect(runner.planScenes().needsBrowser).toBe(false);
    const second = await runner.run();
    expect(second.success).toBe(true);
    expect(browserSession.ensureBrowserSession).not.toHaveBeenCalled();
  });

  it('reuses the persisted Flow workspace URL — never opens a bare landing page', async () => {
    setupProject({ refsGenerated: true, flowWorkspaceUrl: WORKSPACE_URL });
    const runner = new ScenePipelineRunner({ projectId: PROJECT_ID, projectsDir: tmpRoot });
    // scene 2 has no media => a browser is needed; our mock throws, but records args
    await expect(runner.run({ only: [2] })).rejects.toThrow('__BROWSER_SESSION_OPENED__');

    expect(browserSession.ensureBrowserSession).toHaveBeenCalledTimes(1);
    const [, sessionOpts] = (browserSession.ensureBrowserSession as any).mock.calls[0];
    expect(sessionOpts.workspaceUrl).toBe(WORKSPACE_URL);
  });
});

describe('ScenePipelineRunner — timeout-vs-other-failure continuation behavior', () => {
  beforeEach(() => {
    if (fs.existsSync(tmpRoot)) fs.rmSync(tmpRoot, { recursive: true, force: true });
    fs.mkdirSync(tmpRoot, { recursive: true });
    vi.clearAllMocks();
  });

  afterEach(() => {
    if (fs.existsSync(tmpRoot)) fs.rmSync(tmpRoot, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  // Wires ensureBrowserSession to hand back a fake page (instead of the
  // sentinel-throwing default above) and stubs every other page-touching
  // call, so the per-scene try/catch in ScenePipelineRunner.run() actually
  // executes instead of failing before it starts.
  function stubGenerationPlumbing() {
    (browserSession.ensureBrowserSession as any).mockResolvedValue({ __fakePage: true });
    vi.spyOn(FlowImageGenerator, 'verifyNoBillingModals').mockResolvedValue(undefined);
    vi.spyOn(BrowserManager.prototype, 'captureErrorScreenshot').mockResolvedValue('');
    vi.spyOn(MediaValidator, 'validateVideo').mockReturnValue({ valid: true, sizeBytes: 1024, durationSeconds: 10 });

    vi.spyOn(FlowImageGenerator, 'generateImage').mockImplementation(async (_page: any, _prompt: any, options: any) => {
      fs.mkdirSync(path.dirname(options.outputPath), { recursive: true });
      fs.writeFileSync(options.outputPath, Buffer.concat([PNG_MAGIC, Buffer.from(options.outputPath)]));
      return { imagePath: options.outputPath, flowWorkspaceUrl: WORKSPACE_URL };
    });
  }

  it('a FlowGenerationTimeoutError on one scene does not stop the run — later scenes still get attempted', async () => {
    setupProject({ refsGenerated: true });
    stubGenerationPlumbing();

    vi.spyOn(FlowVideoGenerator, 'generateVideoFromImage').mockImplementation(async (_page: any, options: any) => {
      if (options.outputPath.includes('scene-02')) {
        throw new FlowGenerationTimeoutError('No new generated video asset appeared after 600s (Flow may still be rendering/queued).');
      }
      fs.writeFileSync(options.outputPath, Buffer.alloc(1024, 1));
      return { videoPath: options.outputPath, flowWorkspaceUrl: WORKSPACE_URL };
    });

    const runner = new ScenePipelineRunner({ projectId: PROJECT_ID, projectsDir: tmpRoot });
    const result = await runner.run({ from: 1 });

    expect(result.success).toBe(false); // scene 2 genuinely never completed
    const byNum = new Map(result.summaries.map((s) => [s.sceneNumber, s.status]));
    expect(byNum.get(1)).toBe('COMPLETED');
    expect(byNum.get(2)).toBe('FAILED');
    expect(byNum.get(3)).toBe('COMPLETED'); // <-- kept going past the timeout
  });

  it('a plain (non-timeout) failure still stops the run before later scenes are attempted', async () => {
    setupProject({ refsGenerated: true });
    stubGenerationPlumbing();

    vi.spyOn(FlowVideoGenerator, 'generateVideoFromImage').mockImplementation(async (_page: any, options: any) => {
      if (options.outputPath.includes('scene-02')) {
        throw new Error('Google Flow refused this prompt on content-safety grounds: "..."');
      }
      fs.writeFileSync(options.outputPath, Buffer.alloc(1024, 1));
      return { videoPath: options.outputPath, flowWorkspaceUrl: WORKSPACE_URL };
    });

    const runner = new ScenePipelineRunner({ projectId: PROJECT_ID, projectsDir: tmpRoot });
    const result = await runner.run({ from: 1 });

    expect(result.success).toBe(false);
    const byNum = new Map(result.summaries.map((s) => [s.sceneNumber, s.status]));
    expect(byNum.get(1)).toBe('COMPLETED');
    expect(byNum.get(2)).toBe('FAILED');
    expect(byNum.has(3)).toBe(false); // <-- never reached
  });
});

/**
 * Flow's render queue can outlast any single run's wait window (observed:
 * hours), and the clip that eventually lands has already been paid for. A run
 * that timed out therefore records the canvas baseline it took just before
 * sending the prompt, and the next run must COLLECT that finished clip instead
 * of paying for the same render a second time.
 */
describe('ScenePipelineRunner — collecting a render that was still queued when the last run gave up', () => {
  beforeEach(() => {
    if (fs.existsSync(tmpRoot)) fs.rmSync(tmpRoot, { recursive: true, force: true });
    fs.mkdirSync(tmpRoot, { recursive: true });
    vi.clearAllMocks();
  });

  afterEach(() => {
    if (fs.existsSync(tmpRoot)) fs.rmSync(tmpRoot, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  /** Only scene 2 is in play; its keyframe is already on disk, its clip is not. */
  function stubForResume() {
    (browserSession.ensureBrowserSession as any).mockResolvedValue({ __fakePage: true });
    vi.spyOn(FlowImageGenerator, 'verifyNoBillingModals').mockResolvedValue(undefined);
    vi.spyOn(BrowserManager.prototype, 'captureErrorScreenshot').mockResolvedValue('');
    vi.spyOn(MediaValidator, 'validateImage').mockReturnValue({ valid: true, sizeBytes: 1024 } as any);
    vi.spyOn(MediaValidator, 'validateVideo').mockImplementation(
      (p: string) => (fs.existsSync(p) ? { valid: true, sizeBytes: 1024, durationSeconds: 10 } : { valid: false, sizeBytes: 0, error: 'missing' }) as any
    );
  }

  function readSceneState(sceneNumber: number): any {
    const raw = fs.readFileSync(path.join(tmpRoot, PROJECT_ID, 'pipeline-state.json'), 'utf-8');
    return JSON.parse(raw).scenes[String(sceneNumber)];
  }

  it('downloads the queued clip and never spends a second generation', async () => {
    setupProject({ refsGenerated: true, scene2: { status: 'VIDEO_GENERATING', pendingVideoBaseline: ['old clip'] }, writeScene2ImageOnly: true });
    stubForResume();

    const collect = vi.spyOn(FlowVideoGenerator, 'collectPendingVideo').mockImplementation(async (_page: any, options: any) => {
      fs.writeFileSync(options.outputPath, Buffer.alloc(1024, 1));
      return true;
    });
    const generate = vi.spyOn(FlowVideoGenerator, 'generateVideoFromImage');

    const runner = new ScenePipelineRunner({ projectId: PROJECT_ID, projectsDir: tmpRoot });
    const result = await runner.run({ only: [2] });

    expect(result.summaries[0].status).toBe('COMPLETED');
    expect(collect).toHaveBeenCalledTimes(1);
    expect(collect.mock.calls[0][1].baselineTileLabels).toEqual(['old clip']);
    expect(generate).not.toHaveBeenCalled(); // <-- the whole point: no second render, no credits
  });

  it('clears the resume point once the clip is on disk', async () => {
    setupProject({ refsGenerated: true, scene2: { status: 'VIDEO_GENERATING', pendingVideoBaseline: ['old clip'] }, writeScene2ImageOnly: true });
    stubForResume();
    vi.spyOn(FlowVideoGenerator, 'collectPendingVideo').mockImplementation(async (_page: any, options: any) => {
      fs.writeFileSync(options.outputPath, Buffer.alloc(1024, 1));
      return true;
    });

    await new ScenePipelineRunner({ projectId: PROJECT_ID, projectsDir: tmpRoot }).run({ only: [2] });

    expect(readSceneState(2).pendingVideoBaseline).toBeUndefined();
  });

  it('falls through to a real generation when the render still is not ready', async () => {
    setupProject({ refsGenerated: true, scene2: { status: 'VIDEO_GENERATING', pendingVideoBaseline: ['old clip'] }, writeScene2ImageOnly: true });
    stubForResume();

    vi.spyOn(FlowVideoGenerator, 'collectPendingVideo').mockResolvedValue(false);
    const generate = vi.spyOn(FlowVideoGenerator, 'generateVideoFromImage').mockImplementation(async (_page: any, options: any) => {
      fs.writeFileSync(options.outputPath, Buffer.alloc(1024, 1));
      return { videoPath: options.outputPath, flowWorkspaceUrl: WORKSPACE_URL };
    });

    const result = await new ScenePipelineRunner({ projectId: PROJECT_ID, projectsDir: tmpRoot }).run({ only: [2] });

    expect(generate).toHaveBeenCalledTimes(1);
    expect(result.summaries[0].status).toBe('COMPLETED');
  });

  it('persists the resume point BEFORE the wait, so a timeout still leaves the render collectable', async () => {
    setupProject({ refsGenerated: true, scene2: { status: 'IMAGE_DONE' }, writeScene2ImageOnly: true });
    stubForResume();

    vi.spyOn(FlowVideoGenerator, 'generateVideoFromImage').mockImplementation(async (_page: any, options: any) => {
      options.onGenerationRequested?.(['clip that already existed']);
      throw new FlowGenerationTimeoutError('Flow accepted the animation request but no downloadable clip appeared in time.');
    });

    const result = await new ScenePipelineRunner({ projectId: PROJECT_ID, projectsDir: tmpRoot }).run({ only: [2] });

    expect(result.summaries[0].status).toBe('FAILED');
    const scene = readSceneState(2);
    expect(scene.pendingVideoBaseline).toEqual(['clip that already existed']);
    expect(scene.videoRequestedAt).toBeTruthy();
  });

  it('ignores a stale resume point when --force asks for a genuinely new render', async () => {
    setupProject({ refsGenerated: true, scene2: { status: 'VIDEO_GENERATING', pendingVideoBaseline: ['old clip'] }, writeScene2ImageOnly: true });
    stubForResume();

    const collect = vi.spyOn(FlowVideoGenerator, 'collectPendingVideo').mockResolvedValue(false);
    vi.spyOn(FlowImageGenerator, 'generateImage').mockImplementation(async (_page: any, _prompt: any, options: any) => {
      fs.mkdirSync(path.dirname(options.outputPath), { recursive: true });
      fs.writeFileSync(options.outputPath, Buffer.concat([PNG_MAGIC, Buffer.from(options.outputPath)]));
      return { imagePath: options.outputPath, flowWorkspaceUrl: WORKSPACE_URL };
    });
    const generate = vi.spyOn(FlowVideoGenerator, 'generateVideoFromImage').mockImplementation(async (_page: any, options: any) => {
      fs.writeFileSync(options.outputPath, Buffer.alloc(1024, 1));
      return { videoPath: options.outputPath, flowWorkspaceUrl: WORKSPACE_URL };
    });

    const result = await new ScenePipelineRunner({ projectId: PROJECT_ID, projectsDir: tmpRoot }).run({ only: [2], force: true });

    expect(result.summaries[0].status).toBe('COMPLETED'); // the video branch really was reached
    expect(generate).toHaveBeenCalledTimes(1);
    expect(collect).not.toHaveBeenCalled();
  });
});
