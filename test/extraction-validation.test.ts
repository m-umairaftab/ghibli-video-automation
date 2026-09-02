import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as path from 'path';
import * as fs from 'fs';
import * as crypto from 'crypto';
import { FlowImageGenerator } from '../src/flow/image-generator.js';

/**
 * Generation-specific identity tracking. Flow's canvas accumulates every
 * generation in a project, so extraction keys off the stable
 * `media.getMediaUrlRedirect?name=<uuid>` id and only considers assets that
 * were NOT present before the prompt was submitted — then still hash-guards the
 * downloaded bytes against attached references and previously-generated scenes.
 */
describe('Generation-Specific Identity Tracking (Extraction Validation)', () => {
  const tempDir = path.resolve(__dirname, '../.test-extraction-tmp');
  const projectDir = path.join(tempDir, 'projects', 'test-pipeline-3-scenes');
  const scenesDir = path.join(projectDir, 'scenes');

  beforeEach(() => {
    if (fs.existsSync(tempDir)) fs.rmSync(tempDir, { recursive: true, force: true });
    fs.mkdirSync(scenesDir, { recursive: true });
  });

  afterEach(() => {
    if (fs.existsSync(tempDir)) fs.rmSync(tempDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  const createDummyImage = (p: string, content: string) => {
    const dir = path.dirname(p);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(p, content);
    return crypto.createHash('sha256').update(content).digest('hex');
  };

  /** A page mock where nothing is ever "busy" and no decline text is present. */
  function makePage() {
    return {
      frames: () => [],
      waitForTimeout: vi.fn().mockResolvedValue(undefined),
      keyboard: { press: vi.fn().mockResolvedValue(undefined) },
      url: () => 'https://labs.google/fx/tools/flow/project/abc',
      locator: vi.fn().mockReturnValue({ first: () => ({ isVisible: vi.fn().mockResolvedValue(false) }) }),
    } as any;
  }

  /**
   * Stubs the browser-driving helpers and makes `collectGeneratedMediaMap`
   * report one pre-existing asset, then (from the 2nd call on) one new asset
   * `new-asset` whose bytes `saveImageToDisk` writes as `savedContent`.
   */
  function stubGeneration(savedContent: string) {
    vi.spyOn(FlowImageGenerator, 'enterCreationWorkspace').mockResolvedValue('https://labs.google/fx/tools/flow/project/abc');
    vi.spyOn(FlowImageGenerator, 'verifyNoBillingModals').mockResolvedValue();
    vi.spyOn(FlowImageGenerator, 'switchModelToImage').mockResolvedValue();
    vi.spyOn(FlowImageGenerator, 'attachReferenceImages').mockResolvedValue();
    vi.spyOn(FlowImageGenerator, 'handleAssistantApproval').mockResolvedValue(false);
    vi.spyOn(FlowImageGenerator, 'submitPrompt').mockResolvedValue();
    vi.spyOn(FlowImageGenerator as any, 'findInputAcrossFrames').mockResolvedValue({
      element: { click: vi.fn(), fill: vi.fn(), press: vi.fn() },
      frame: {},
    });

    let calls = 0;
    vi.spyOn(FlowImageGenerator, 'collectGeneratedMediaMap').mockImplementation(async () => {
      calls++;
      const m = new Map<string, string>();
      m.set('pre-existing', 'https://labs.google/fx/api/trpc/media.getMediaUrlRedirect?name=pre-existing');
      if (calls >= 2) {
        m.set('new-asset', 'https://labs.google/fx/api/trpc/media.getMediaUrlRedirect?name=new-asset');
      }
      return m;
    });

    vi.spyOn(FlowImageGenerator, 'saveImageToDisk').mockImplementation(async (_page, _src, outPath) => {
      const dir = path.dirname(outPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(outPath, savedContent);
    });
  }

  it('rejects a generated candidate that is byte-identical to an attached reference', async () => {
    const refPath = path.join(tempDir, 'ref.png');
    createDummyImage(refPath, 'dummy-reference-content');
    stubGeneration('dummy-reference-content'); // the "new" asset happens to be the ref

    await expect(
      FlowImageGenerator.generateImage(makePage(), 'Test prompt', {
        outputPath: path.join(scenesDir, 'scene-01', 'image.png'),
        referenceImagePaths: [refPath],
        logsDir: tempDir,
        timeoutMs: 1000,
      })
    ).rejects.toThrow(/All generated output candidates were rejected/);
  });

  it('rejects a generated candidate that is byte-identical to a previous scene keyframe', async () => {
    createDummyImage(path.join(scenesDir, 'scene-01', 'image.png'), 'scene-1-content');
    stubGeneration('scene-1-content'); // scene 2's "new" asset is really scene 1's image

    await expect(
      FlowImageGenerator.generateImage(makePage(), 'Test prompt', {
        outputPath: path.join(scenesDir, 'scene-02', 'image.png'),
        referenceImagePaths: [],
        logsDir: tempDir,
        timeoutMs: 1000,
      })
    ).rejects.toThrow(/All generated output candidates were rejected/);
  });

  it('accepts and saves a genuinely new generation', async () => {
    const refPath = path.join(tempDir, 'ref.png');
    createDummyImage(refPath, 'dummy-reference-content');
    stubGeneration('genuine-new-content');

    const outputPath = path.join(scenesDir, 'scene-01', 'image.png');
    const result = await FlowImageGenerator.generateImage(makePage(), 'Test prompt', {
      outputPath,
      referenceImagePaths: [refPath],
      logsDir: tempDir,
      timeoutMs: 1000,
    });

    expect(result.imagePath).toBe(outputPath);
    expect(fs.readFileSync(outputPath, 'utf8')).toBe('genuine-new-content');
  });

  it('fails loudly when no new asset appears (Flow asked a follow-up instead of generating)', async () => {
    vi.spyOn(FlowImageGenerator, 'enterCreationWorkspace').mockResolvedValue('https://labs.google/fx/tools/flow/project/abc');
    vi.spyOn(FlowImageGenerator, 'verifyNoBillingModals').mockResolvedValue();
    vi.spyOn(FlowImageGenerator, 'switchModelToImage').mockResolvedValue();
    vi.spyOn(FlowImageGenerator, 'handleAssistantApproval').mockResolvedValue(false);
    vi.spyOn(FlowImageGenerator, 'submitPrompt').mockResolvedValue();
    vi.spyOn(FlowImageGenerator as any, 'findInputAcrossFrames').mockResolvedValue({
      element: { click: vi.fn(), fill: vi.fn(), press: vi.fn() },
      frame: {},
    });
    // Canvas never changes — no new asset ever appears.
    vi.spyOn(FlowImageGenerator, 'collectGeneratedMediaMap').mockResolvedValue(
      new Map([['pre-existing', 'https://labs.google/fx/api/trpc/media.getMediaUrlRedirect?name=pre-existing']])
    );

    await expect(
      FlowImageGenerator.generateImage(makePage(), 'Test prompt', {
        outputPath: path.join(scenesDir, 'scene-01', 'image.png'),
        referenceImagePaths: [],
        logsDir: tempDir,
        timeoutMs: 1000,
      })
    ).rejects.toThrow(/No new generated image asset appeared/);
  });
});
