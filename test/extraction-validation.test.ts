import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as path from 'path';
import * as fs from 'fs';
import * as crypto from 'crypto';
import { FlowImageGenerator } from '../src/flow/image-generator.js';

describe('Generation-Specific Identity Tracking (Extraction Validation)', () => {
  const tempDir = path.resolve(__dirname, '../.test-extraction-tmp');
  const projectDir = path.join(tempDir, 'projects', 'test-pipeline-3-scenes');
  const scenesDir = path.join(projectDir, 'scenes');

  beforeEach(() => {
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
    fs.mkdirSync(scenesDir, { recursive: true });
  });

  afterEach(() => {
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
    vi.restoreAllMocks();
  });

  const createDummyImage = (p: string, content: string) => {
    const dir = path.dirname(p);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(p, content);
    return crypto.createHash('sha256').update(content).digest('hex');
  };

  it('Hash Rejection Rule: should reject candidates byte-identical to any attached reference', async () => {
    const refPath = path.join(tempDir, 'ref.png');
    const refHash = createDummyImage(refPath, 'dummy-reference-content');

    const outputPath = path.join(scenesDir, 'scene-01', 'image.png');
    
    // Create a mock page
    const mockPage = {
      frames: () => [],
      waitForTimeout: vi.fn(),
      locator: vi.fn().mockImplementation((selector: string) => {
        const mockLocator = {
          count: vi.fn().mockResolvedValue(1),
          first: vi.fn().mockReturnValue({
            isVisible: vi.fn().mockImplementation(() => {
              if (selector.includes('progress_activity') || selector.includes('progressbar')) return Promise.resolve(true);
              if (selector.includes('stop')) return Promise.resolve(false);
              return Promise.resolve(false);
            }),
            click: vi.fn(),
            fill: vi.fn(),
            press: vi.fn(),
            getAttribute: vi.fn().mockResolvedValue('http://dummy/candidate.png'),
          }),
          nth: vi.fn().mockImplementation(() => mockLocator),
          locator: vi.fn().mockImplementation(() => mockLocator),
        };
        return mockLocator;
      }),
      url: () => 'http://dummy',
      keyboard: { press: vi.fn().mockResolvedValue(undefined) },
    } as any;

    vi.spyOn(FlowImageGenerator, 'enterCreationWorkspace').mockResolvedValue("http://dummy");
    vi.spyOn(FlowImageGenerator, 'verifyNoBillingModals').mockResolvedValue();
    vi.spyOn(FlowImageGenerator, 'switchModelToImage').mockResolvedValue();
    vi.spyOn(FlowImageGenerator, 'attachReferenceImages').mockResolvedValue();
    vi.spyOn(FlowImageGenerator, 'findInputAcrossFrames').mockResolvedValue({
      element: { click: vi.fn(), fill: vi.fn(), press: vi.fn() } as any,
      frame: { page: () => mockPage, locator: vi.fn().mockReturnValue({ first: vi.fn().mockReturnValue({ isVisible: vi.fn().mockResolvedValue(false) }) }) } as any
    });
    vi.spyOn(FlowImageGenerator, 'handleAssistantApproval').mockResolvedValue(false);
    
    // Simulate finding a new image that is identical to the reference
    let collectCalls = 0;
    vi.spyOn(FlowImageGenerator, 'collectVisibleImageSrcs').mockImplementation(async () => {
      collectCalls++;
      if (collectCalls === 1) return ['http://dummy/initial.png'];
      return ['http://dummy/initial.png', 'http://dummy/candidate.png'];
    });

    vi.spyOn(FlowImageGenerator, 'saveImageToDisk').mockImplementation(async (page, src, outPath) => {
      const dir = path.dirname(outPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(outPath, 'dummy-reference-content');
    });

    await expect(
      FlowImageGenerator.generateImage(mockPage, 'Test prompt', {
        outputPath,
        referenceImagePaths: [refPath],
        logsDir: tempDir,
        timeoutMs: 1000,
      })
    ).rejects.toThrow('All generated output candidates were rejected');
  });

  it('Previous Scene Rejection Rule: Scene 2 cannot save Scene 1 ref', async () => {
    const scene1Path = path.join(scenesDir, 'scene-01', 'image.png');
    const scene1Hash = createDummyImage(scene1Path, 'scene-1-content');

    const outputPath = path.join(scenesDir, 'scene-02', 'image.png');

    const mockPage = {
      frames: () => [],
      waitForTimeout: vi.fn(),
      locator: vi.fn().mockImplementation((selector: string) => {
        const mockLocator = {
          count: vi.fn().mockResolvedValue(1),
          first: vi.fn().mockReturnValue({
            isVisible: vi.fn().mockImplementation(() => {
              if (selector.includes('progress_activity') || selector.includes('progressbar')) return Promise.resolve(true);
              if (selector.includes('stop')) return Promise.resolve(false);
              return Promise.resolve(false);
            }),
            click: vi.fn(),
            fill: vi.fn(),
            press: vi.fn(),
            getAttribute: vi.fn().mockResolvedValue('http://dummy/candidate.png'),
          }),
          nth: vi.fn().mockImplementation(() => mockLocator),
          locator: vi.fn().mockImplementation(() => mockLocator),
        };
        return mockLocator;
      }),
      url: () => 'http://dummy',
      keyboard: { press: vi.fn().mockResolvedValue(undefined) },
    } as any;

    vi.spyOn(FlowImageGenerator, 'enterCreationWorkspace').mockResolvedValue("http://dummy");
    vi.spyOn(FlowImageGenerator, 'verifyNoBillingModals').mockResolvedValue();
    vi.spyOn(FlowImageGenerator, 'switchModelToImage').mockResolvedValue();
    vi.spyOn(FlowImageGenerator, 'attachReferenceImages').mockResolvedValue();
    vi.spyOn(FlowImageGenerator, 'findInputAcrossFrames').mockResolvedValue({
      element: { click: vi.fn(), fill: vi.fn(), press: vi.fn() } as any,
      frame: { page: () => mockPage, locator: vi.fn().mockReturnValue({ first: vi.fn().mockReturnValue({ isVisible: vi.fn().mockResolvedValue(false) }) }) } as any
    });
    vi.spyOn(FlowImageGenerator, 'handleAssistantApproval').mockResolvedValue(false);
    
    let collectCalls = 0;
    vi.spyOn(FlowImageGenerator, 'collectVisibleImageSrcs').mockImplementation(async () => {
      collectCalls++;
      if (collectCalls === 1) return ['http://dummy/initial.png'];
      return ['http://dummy/initial.png', 'http://dummy/candidate.png'];
    });

    vi.spyOn(FlowImageGenerator, 'saveImageToDisk').mockImplementation(async (page, src, outPath) => {
      const dir = path.dirname(outPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(outPath, 'scene-1-content');
    });

    await expect(
      FlowImageGenerator.generateImage(mockPage, 'Test prompt', {
        outputPath,
        referenceImagePaths: [],
        logsDir: tempDir,
        timeoutMs: 1000,
      })
    ).rejects.toThrow('All generated output candidates were rejected');
  });

  it('Successful Generation: accepts a genuinely new generation', async () => {
    const refPath = path.join(tempDir, 'ref.png');
    createDummyImage(refPath, 'dummy-reference-content');

    const outputPath = path.join(scenesDir, 'scene-01', 'image.png');
    
    const mockPage = {
      frames: () => [],
      waitForTimeout: vi.fn(),
      locator: vi.fn().mockImplementation((selector: string) => {
        const mockLocator = {
          count: vi.fn().mockResolvedValue(1),
          first: vi.fn().mockReturnValue({
            isVisible: vi.fn().mockImplementation(() => {
              if (selector.includes('progress_activity') || selector.includes('progressbar')) return Promise.resolve(true);
              if (selector.includes('stop')) return Promise.resolve(false);
              return Promise.resolve(false);
            }),
            click: vi.fn(),
            fill: vi.fn(),
            press: vi.fn(),
            getAttribute: vi.fn().mockResolvedValue('http://dummy/genuine-candidate.png'),
          }),
          nth: vi.fn().mockImplementation(() => mockLocator),
          locator: vi.fn().mockImplementation(() => mockLocator),
        };
        return mockLocator;
      }),
      url: () => 'http://dummy',
      keyboard: { press: vi.fn().mockResolvedValue(undefined) },
    } as any;

    vi.spyOn(FlowImageGenerator, 'enterCreationWorkspace').mockResolvedValue("http://dummy");
    vi.spyOn(FlowImageGenerator, 'verifyNoBillingModals').mockResolvedValue();
    vi.spyOn(FlowImageGenerator, 'switchModelToImage').mockResolvedValue();
    vi.spyOn(FlowImageGenerator, 'attachReferenceImages').mockResolvedValue();
    vi.spyOn(FlowImageGenerator, 'findInputAcrossFrames').mockResolvedValue({
      element: { click: vi.fn(), fill: vi.fn(), press: vi.fn() } as any,
      frame: { page: () => mockPage, locator: vi.fn().mockReturnValue({ first: vi.fn().mockReturnValue({ isVisible: vi.fn().mockResolvedValue(false) }) }) } as any
    });
    vi.spyOn(FlowImageGenerator, 'handleAssistantApproval').mockResolvedValue(false);
    
    let collectCalls = 0;
    vi.spyOn(FlowImageGenerator, 'collectVisibleImageSrcs').mockImplementation(async () => {
      collectCalls++;
      if (collectCalls === 1) return ['http://dummy/initial.png'];
      return ['http://dummy/initial.png', 'http://dummy/genuine-candidate.png'];
    });

    vi.spyOn(FlowImageGenerator, 'saveImageToDisk').mockImplementation(async (page, src, outPath) => {
      const dir = path.dirname(outPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(outPath, 'genuine-new-content');
    });

    const result = await FlowImageGenerator.generateImage(mockPage, 'Test prompt', {
      outputPath,
      referenceImagePaths: [refPath],
      logsDir: tempDir,
      timeoutMs: 1000,
    });

    expect(result.imagePath).toBe(outputPath);
    expect(fs.readFileSync(outputPath, 'utf8')).toBe('genuine-new-content');
  });
});
