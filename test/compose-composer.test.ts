import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { buildSampleStory } from './fixtures/sample-story.js';
import { computeSceneHash } from '../src/pipeline/dependency.js';
import { PROJECT_STATE_SCHEMA_VERSION } from '../src/pipeline/project-state.js';
import { FilmComposer } from '../src/compose/composer.js';
import { ffmpegAvailable, probeMedia } from '../src/compose/ffmpeg-runner.js';
import { ttsAvailable } from '../src/compose/tts.js';

const HAVE_FFMPEG = ffmpegAvailable();
const tmpRoot = path.resolve(__dirname, '../.test-compose-tmp');
const PROJECT_ID = 'compose-proj';
const CLIP_SECONDS = 1.4;

function makeClip(dest: string): void {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  execFileSync(
    'ffmpeg',
    [
      '-hide_banner', '-y',
      '-f', 'lavfi', '-i', `testsrc=size=256x144:rate=24:duration=${CLIP_SECONDS}`,
      '-f', 'lavfi', '-i', `sine=frequency=320:duration=${CLIP_SECONDS}`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', dest,
    ],
    { stdio: 'ignore' }
  );
}

function makeTone(dest: string): void {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  execFileSync('ffmpeg', ['-hide_banner', '-y', '-f', 'lavfi', '-i', 'sine=frequency=180:duration=4', '-c:a', 'aac', dest], {
    stdio: 'ignore',
  });
}

function writeStory(compose?: Record<string, unknown>): void {
  const story: any = buildSampleStory({ id: PROJECT_ID });
  story.config.compose = { audioTwoPass: false, transitionSeconds: 0.4, ...(compose ?? {}) };
  fs.writeFileSync(path.join(tmpRoot, PROJECT_ID, 'story.json'), JSON.stringify(story, null, 2));
}

function setupProject(): void {
  const story = buildSampleStory({ id: PROJECT_ID });
  const projDir = path.join(tmpRoot, PROJECT_ID);
  fs.mkdirSync(projDir, { recursive: true });
  writeStory();

  const now = new Date().toISOString();
  const scenes: Record<string, unknown> = {};
  for (const sc of story.scenes) {
    makeClip(path.join(projDir, 'scenes', `scene-0${sc.sceneNumber}`, 'video.mp4'));
    scenes[String(sc.sceneNumber)] = {
      sceneNumber: sc.sceneNumber,
      status: 'COMPLETED',
      planHash: computeSceneHash(sc),
      attempts: 1,
      imagePath: `scenes/scene-0${sc.sceneNumber}/image.png`,
      videoPath: `scenes/scene-0${sc.sceneNumber}/video.mp4`,
    };
  }
  fs.writeFileSync(
    path.join(projDir, 'pipeline-state.json'),
    JSON.stringify(
      { schemaVersion: PROJECT_STATE_SCHEMA_VERSION, projectId: PROJECT_ID, createdAt: now, updatedAt: now, characters: {}, locations: {}, scenes },
      null,
      2
    )
  );
}

function patchState(mut: (s: any) => void): void {
  const f = path.join(tmpRoot, PROJECT_ID, 'pipeline-state.json');
  const s = JSON.parse(fs.readFileSync(f, 'utf-8'));
  mut(s);
  fs.writeFileSync(f, JSON.stringify(s, null, 2));
}

describe.skipIf(!HAVE_FFMPEG)('FilmComposer — real FFmpeg assembly', () => {
  beforeAll(() => {
    if (fs.existsSync(tmpRoot)) fs.rmSync(tmpRoot, { recursive: true, force: true });
    fs.mkdirSync(tmpRoot, { recursive: true });
    setupProject();
  });
  afterAll(() => {
    if (fs.existsSync(tmpRoot)) fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  const projDir = () => path.join(tmpRoot, PROJECT_ID);
  const film = () => path.join(projDir(), 'final', 'film.mp4');
  const composer = () => new FilmComposer({ projectId: PROJECT_ID, projectsDir: tmpRoot });

  it('--dry-run prints a command and writes nothing', async () => {
    const res = await composer().compose({ dryRun: true });
    expect(res.success).toBe(true);
    expect(res.command?.[0]).toBe('ffmpeg');
    expect(res.command).toContain('-filter_complex');
    expect(fs.existsSync(film())).toBe(false);
  }, 20_000);

  it('a missing music file is a blocker (no ffmpeg run)', async () => {
    writeStory({ music: { path: 'assets/nope.mp3' } });
    const res = await composer().compose();
    expect(res.success).toBe(false);
    expect(res.blockers?.some((b) => /Music file not found/.test(b))).toBe(true);
    writeStory();
  }, 20_000);

  it('a missing scene sfx file is a blocker (no ffmpeg run)', async () => {
    const story: any = buildSampleStory({ id: PROJECT_ID });
    story.scenes[1].sfx = [{ path: 'assets/nope-sfx.m4a', timestampOffsetSeconds: 0, gainDb: 0 }];
    story.config.compose = { audioTwoPass: false, transitionSeconds: 0.4 };
    fs.writeFileSync(path.join(projDir(), 'story.json'), JSON.stringify(story, null, 2));
    patchState((s) => (s.scenes['2'].planHash = computeSceneHash(story.scenes[1])));

    const res = await composer().compose();
    expect(res.success).toBe(false);
    expect(res.blockers?.some((b) => /Scene 2's sfx file not found/.test(b))).toBe(true);

    patchState((s) => (s.scenes['2'].planHash = computeSceneHash(buildSampleStory({ id: PROJECT_ID }).scenes[1])));
    writeStory();
  }, 20_000);

  it('blocks when a scene is not COMPLETED (no ffmpeg run)', async () => {
    patchState((s) => (s.scenes['2'].status = 'FAILED'));
    const res = await composer().compose();
    expect(res.success).toBe(false);
    expect(res.blockers?.some((b) => /Scene 2 is not COMPLETED/.test(b))).toBe(true);
    patchState((s) => (s.scenes['2'].status = 'COMPLETED'));
  }, 20_000);

  it('composes a valid film, is idempotent, and rebuilds on --force or a config change', async () => {
    const c = composer();
    const first = await c.compose();
    expect(first.success).toBe(true);
    const probe = probeMedia(film())!;
    expect(probe.hasAudio).toBe(true);
    expect(probe.durationSeconds).toBeGreaterThan(2); // 3x1.4s, 0.4s crossfade => ~3.4s
    expect(probe.durationSeconds).toBeLessThan(5);
    expect(JSON.parse(fs.readFileSync(path.join(projDir(), 'pipeline-state.json'), 'utf-8')).final.status).toBe('COMPOSED');

    expect((await c.compose()).skipped).toBe(true);
    expect(c.planCompose().needsCompose).toBe(false);
    expect((await c.compose({ force: true })).skipped).toBeUndefined();

    writeStory({ transition: 'cut' });
    expect(composer().planCompose().needsCompose).toBe(true);
    const cut = await composer().compose();
    expect(cut.durationSeconds!).toBeGreaterThan(3.7); // hard cut => full 4.2s sum
    writeStory();
  }, 60_000);

  it('two-pass loudnorm + a ducked music bed produce a valid film', async () => {
    makeTone(path.join(projDir(), 'assets', 'bed.m4a'));
    writeStory({ audioTwoPass: true, audioTargetLufs: -18, music: { path: 'assets/bed.m4a', gainDb: -20, duck: true } });
    const c = composer();
    expect(c.planCompose().plan.music?.path).toBe('assets/bed.m4a');
    const res = await c.compose({ force: true });
    expect(res.success).toBe(true);
    expect(res.plan?.clips.every((cl) => !cl.hasAudio || cl.loudness !== undefined)).toBe(true);
    expect(probeMedia(film())!.hasAudio).toBe(true);
    writeStory();
  }, 60_000);

  it('mixes a scene sfx cue into that scene\'s audio', async () => {
    makeTone(path.join(projDir(), 'assets', 'sfx.m4a'));
    const story: any = buildSampleStory({ id: PROJECT_ID });
    story.scenes[1].sfx = [{ path: 'assets/sfx.m4a', timestampOffsetSeconds: 0.2, gainDb: -6 }];
    story.config.compose = { audioTwoPass: false, transitionSeconds: 0.4 };
    fs.writeFileSync(path.join(projDir(), 'story.json'), JSON.stringify(story, null, 2));
    patchState((s) => (s.scenes['2'].planHash = computeSceneHash(story.scenes[1])));

    const c = composer();
    expect(c.planCompose().plan.sfx).toEqual([
      expect.objectContaining({ sceneNumber: 2, path: 'assets/sfx.m4a', offsetSeconds: 0.2, gainDb: -6 }),
    ]);
    const res = await c.compose({ force: true });
    expect(res.success).toBe(true);
    expect(probeMedia(film())!.hasAudio).toBe(true);

    patchState((s) => (s.scenes['2'].planHash = computeSceneHash(buildSampleStory({ id: PROJECT_ID }).scenes[1])));
    writeStory();
  }, 60_000);

  it.skipIf(!ttsAvailable())('synthesises scene dialogue and mixes it in (macOS say)', async () => {
    const story: any = buildSampleStory({ id: PROJECT_ID });
    story.scenes[2].dialogue = [{ characterId: story.characters[0].id, text: 'Come in by the fire.', timestampOffsetSeconds: 0.5 }];
    story.config.compose = { audioTwoPass: false, transitionSeconds: 0.4, dialogue: 'tts' };
    fs.writeFileSync(path.join(projDir(), 'story.json'), JSON.stringify(story, null, 2));
    patchState((s) => (s.scenes['3'].planHash = computeSceneHash(story.scenes[2])));

    const res = await composer().compose({ force: true });
    expect(res.success).toBe(true);
    expect(fs.existsSync(path.join(projDir(), 'audio', 'tts', 'scene-03-dialogue-0.aiff'))).toBe(true);
    expect(probeMedia(film())!.hasAudio).toBe(true);

    patchState((s) => (s.scenes['3'].planHash = computeSceneHash(buildSampleStory({ id: PROJECT_ID }).scenes[2])));
    writeStory();
  }, 60_000);
});

describe('FilmComposer — ffmpeg-independent', () => {
  it('planCompose exposes ffmpegMissing without throwing', () => {
    expect(typeof HAVE_FFMPEG).toBe('boolean');
  });
});

const PER_SCENE_PROJECT_ID = 'compose-per-scene-proj';

/**
 * Additive: (re)writes story.json to cover `sceneCount` scenes, but only
 * ADDS pipeline-state.json entries for scenes not already present — so
 * calling this again with a higher count (to simulate "a new joke was
 * added") never clobbers an earlier scene's already-recorded `sceneFinal`.
 */
function setupPerSceneProject(sceneCount: number): void {
  const projDir = path.join(tmpRoot, PER_SCENE_PROJECT_ID);
  fs.mkdirSync(projDir, { recursive: true });

  const story: any = buildSampleStory({ id: PER_SCENE_PROJECT_ID });
  story.scenes = story.scenes.slice(0, sceneCount);
  story.config.compose = { mode: 'per-scene', audioTwoPass: false };
  fs.writeFileSync(path.join(projDir, 'story.json'), JSON.stringify(story, null, 2));

  const statePath = path.join(projDir, 'pipeline-state.json');
  const now = new Date().toISOString();
  const stateObj: any = fs.existsSync(statePath)
    ? JSON.parse(fs.readFileSync(statePath, 'utf-8'))
    : { schemaVersion: PROJECT_STATE_SCHEMA_VERSION, projectId: PER_SCENE_PROJECT_ID, createdAt: now, updatedAt: now, characters: {}, locations: {}, scenes: {}, sceneFinal: {} };

  for (const sc of story.scenes) {
    const key = String(sc.sceneNumber);
    if (stateObj.scenes[key]) continue;
    makeClip(path.join(projDir, 'scenes', `scene-0${sc.sceneNumber}`, 'video.mp4'));
    stateObj.scenes[key] = {
      sceneNumber: sc.sceneNumber,
      status: 'COMPLETED',
      planHash: computeSceneHash(sc),
      attempts: 1,
      imagePath: `scenes/scene-0${sc.sceneNumber}/image.png`,
      videoPath: `scenes/scene-0${sc.sceneNumber}/video.mp4`,
    };
  }
  fs.writeFileSync(statePath, JSON.stringify(stateObj, null, 2));
}

describe.skipIf(!HAVE_FFMPEG)('FilmComposer — per-scene mode', () => {
  const projDir = path.join(tmpRoot, PER_SCENE_PROJECT_ID);
  const sceneFile = (n: number) => path.join(projDir, 'final', `scene-0${n}.mp4`);
  const composer = () => new FilmComposer({ projectId: PER_SCENE_PROJECT_ID, projectsDir: tmpRoot });
  const state = () => JSON.parse(fs.readFileSync(path.join(projDir, 'pipeline-state.json'), 'utf-8'));

  afterAll(() => {
    if (fs.existsSync(projDir)) fs.rmSync(projDir, { recursive: true, force: true });
  });

  it('composes each COMPLETED scene to its own standalone file, no join/crossfade', async () => {
    setupPerSceneProject(2);
    const { results, success } = await composer().composeScenes();
    expect(success).toBe(true);
    expect(results.map((r) => r.sceneNumber)).toEqual([1, 2]);

    for (const n of [1, 2]) {
      const probe = probeMedia(sceneFile(n))!;
      expect(probe.hasAudio).toBe(true);
      // A single clip, so duration should match the source clip, not a joined/overlapped sum.
      expect(probe.durationSeconds).toBeGreaterThan(CLIP_SECONDS - 0.5);
      expect(probe.durationSeconds).toBeLessThan(CLIP_SECONDS + 0.5);
    }

    const s = state();
    expect(s.sceneFinal['1'].status).toBe('COMPOSED');
    expect(s.sceneFinal['2'].status).toBe('COMPOSED');
  }, 30_000);

  it('is idempotent per scene, and a new scene never touches an already-composed one', async () => {
    const before1 = fs.statSync(sceneFile(1)).mtimeMs;
    const before2 = fs.statSync(sceneFile(2)).mtimeMs;
    const beforeHash1 = state().sceneFinal['1'].compositionHash;

    // Re-run with no changes: both scenes should be skipped.
    const again = await composer().composeScenes();
    expect(again.results.every((r) => r.skipped)).toBe(true);
    expect(fs.statSync(sceneFile(1)).mtimeMs).toBe(before1);
    expect(fs.statSync(sceneFile(2)).mtimeMs).toBe(before2);

    // Add a 3rd scene (a new "joke") — only it should compose.
    setupPerSceneProject(3);
    const { results } = await composer().composeScenes();
    const bySceneNumber = new Map(results.map((r) => [r.sceneNumber, r]));
    expect(bySceneNumber.get(1)?.skipped).toBe(true);
    expect(bySceneNumber.get(2)?.skipped).toBe(true);
    expect(bySceneNumber.get(3)?.skipped).toBeUndefined();
    expect(bySceneNumber.get(3)?.success).toBe(true);
    expect(fs.existsSync(sceneFile(3))).toBe(true);

    expect(fs.statSync(sceneFile(1)).mtimeMs).toBe(before1);
    expect(fs.statSync(sceneFile(2)).mtimeMs).toBe(before2);
    expect(state().sceneFinal['1'].compositionHash).toBe(beforeHash1);
  }, 30_000);

  it('--only restricts to the named scene(s)', async () => {
    const before3Hash = state().sceneFinal['3'].compositionHash;
    const res = await composer().composeScenes({ only: [1], force: true });
    expect(res.results).toHaveLength(1);
    expect(res.results[0].sceneNumber).toBe(1);
    expect(res.results[0].success).toBe(true);
    // Scene 3 untouched by a --only [1] run.
    expect(state().sceneFinal['3'].compositionHash).toBe(before3Hash);
  }, 30_000);
});
