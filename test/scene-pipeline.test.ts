import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { MediaValidator } from '../src/pipeline/validator.js';
import { PipelineStateManager, ScenePipelineStatus } from '../src/pipeline/state.js';
import { StoryPlanner } from '../src/story/planner.js';

describe('Phase 4D — 10-Scene Pipeline Validation and State Management', () => {
  const testDir = path.resolve(process.cwd(), 'projects/test-unit-pipeline-10');

  beforeEach(() => {
    if (!fs.existsSync(testDir)) fs.mkdirSync(testDir, { recursive: true });
  });

  afterEach(() => {
    if (fs.existsSync(testDir)) fs.rmSync(testDir, { recursive: true, force: true });
  });

  describe('MediaValidator - Image Verification', () => {
    it('fails when image file does not exist', () => {
      const result = MediaValidator.validateImage(path.join(testDir, 'non-existent.png'));
      expect(result.valid).toBe(false);
      expect(result.error).toContain('does not exist');
    });

    it('fails when image file is empty (0 bytes)', () => {
      const emptyPath = path.join(testDir, 'empty.png');
      fs.writeFileSync(emptyPath, Buffer.alloc(0));
      const result = MediaValidator.validateImage(emptyPath);
      expect(result.valid).toBe(false);
      expect(result.error).toContain('empty');
    });

    it('validates genuine PNG header bytes', () => {
      const pngPath = path.join(testDir, 'valid.png');
      const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
      fs.writeFileSync(pngPath, pngHeader);
      const result = MediaValidator.validateImage(pngPath);
      expect(result.valid).toBe(true);
      expect(result.format).toBe('png');
    });

    it('validates genuine JPEG header bytes', () => {
      const jpgPath = path.join(testDir, 'valid.jpg');
      const jpgHeader = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
      fs.writeFileSync(jpgPath, jpgHeader);
      const result = MediaValidator.validateImage(jpgPath);
      expect(result.valid).toBe(true);
      expect(result.format).toBe('jpeg');
    });

    it('rejects text files pretending to be images', () => {
      const fakePath = path.join(testDir, 'fake.png');
      fs.writeFileSync(fakePath, 'This is just a text file');
      const result = MediaValidator.validateImage(fakePath);
      expect(result.valid).toBe(false);
      expect(result.error).toContain('recognizable image format header');
    });
  });

  describe('MediaValidator - Video Verification', () => {
    it('fails when video file does not exist', () => {
      const result = MediaValidator.validateVideo(path.join(testDir, 'non-existent.mp4'));
      expect(result.valid).toBe(false);
      expect(result.error).toContain('does not exist');
    });

    it('fails when video file is empty', () => {
      const emptyPath = path.join(testDir, 'empty.mp4');
      fs.writeFileSync(emptyPath, Buffer.alloc(0));
      const result = MediaValidator.validateVideo(emptyPath);
      expect(result.valid).toBe(false);
      expect(result.error).toContain('empty');
    });

    it('validates real generated raw-video.mp4 if present', () => {
      const sampleVideoPath = path.resolve(process.cwd(), 'projects/test-pipeline-2-scenes/scenes/scene-01/raw-video.mp4');
      if (fs.existsSync(sampleVideoPath)) {
        const result = MediaValidator.validateVideo(sampleVideoPath, 10, 2.0);
        expect(result.valid).toBe(true);
        expect(result.codec).toBe('h264');
        expect(result.durationSeconds).toBeGreaterThanOrEqual(9.0);
        expect(result.durationSeconds).toBeLessThanOrEqual(11.0);
      }
    });
  });

  describe('10-Scene State Lifecycle & Resumption', () => {
    it('initializes 10 scenes properly in pipeline-state.json', () => {
      const manager = new PipelineStateManager(testDir);
      const state = manager.initOrLoad('test-unit-pipeline-10', 10, 10);

      expect(state.projectId).toBe('test-unit-pipeline-10');
      expect(state.totalScenes).toBe(10);
      expect(state.scenesToRun).toBe(10);
      expect(state.status).toBe('PENDING');
      expect(Object.keys(state.sceneStates).length).toBe(10);

      for (let i = 1; i <= 10; i++) {
        expect(state.sceneStates[String(i)].status).toBe('PENDING');
        expect(state.sceneStates[String(i)].sceneNumber).toBe(i);
      }
    });

    it('supports incremental updates across all 10 scenes', () => {
      const manager = new PipelineStateManager(testDir);
      manager.initOrLoad('test-unit-pipeline-10', 10, 10);

      for (let i = 1; i <= 10; i++) {
        manager.updateScene(i, {
          status: 'COMPLETED',
          imagePath: `/scenes/scene-${i}/image.png`,
          videoPath: `/scenes/scene-${i}/raw-video.mp4`,
        });
      }

      const loaded = manager.load();
      for (let i = 1; i <= 10; i++) {
        expect(loaded.sceneStates[String(i)].status).toBe('COMPLETED');
        expect(loaded.sceneStates[String(i)].videoPath).toBe(`/scenes/scene-${i}/raw-video.mp4`);
      }
    });

    it('resumes safely and preserves previous completed scenes when scene 5 fails', () => {
      const manager = new PipelineStateManager(testDir);
      manager.initOrLoad('test-unit-pipeline-10', 10, 10);

      // Complete scenes 1 to 4
      for (let i = 1; i <= 4; i++) {
        manager.updateScene(i, { status: 'COMPLETED' });
      }

      // Fail scene 5
      manager.updateScene(5, {
        status: 'FAILED',
        error: 'Veo generation timeout',
      });

      const loaded = manager.load();
      for (let i = 1; i <= 4; i++) {
        expect(loaded.sceneStates[String(i)].status).toBe('COMPLETED');
      }
      expect(loaded.sceneStates['5'].status).toBe('FAILED');
      expect(loaded.sceneStates['5'].error).toBe('Veo generation timeout');
      expect(loaded.sceneStates['6'].status).toBe('PENDING');
    });

    it('verifies all 10 Phase 3 scenes have distinct compiled prompts (Prompt Isolation)', () => {
      const story = StoryPlanner.planStory('Hand-drawn Japanese countryside cottage in gentle rain', {
        projectId: 'test-isolation-check',
      });

      expect(story.scenes.length).toBe(10);
      const imagePrompts = story.scenes.map((s) => s.imagePrompt);
      const videoPrompts = story.scenes.map((s) => s.videoPrompt);

      // Verify all prompts are non-empty and distinct
      const uniqueImagePrompts = new Set(imagePrompts);
      const uniqueVideoPrompts = new Set(videoPrompts);

      expect(uniqueImagePrompts.size).toBe(10);
      expect(uniqueVideoPrompts.size).toBe(10);
    });
  });
});
