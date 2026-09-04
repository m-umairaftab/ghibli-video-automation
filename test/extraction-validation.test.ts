import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as path from 'path';
import * as fs from 'fs';
import * as crypto from 'crypto';
import { FlowImageGenerator } from '../src/flow/image-generator.js';

const MEDIA = (n: string) => `https://labs.google/fx/api/trpc/media.getMediaUrlRedirect?name=${n}`;

/**
 * Generation-specific identity tracking. The conversational Flow drops every
 * generation onto a canvas that accumulates across the whole project, so
 * extraction keys off the stable `?name=<uuid>` asset id and only considers
 * assets that were NOT present before the prompt was sent — then still
 * hash-guards the downloaded bytes against attached references / prior scenes.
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

  /** Stub every chat/browser step; `waitForNewImageAsset` yields one new asset. */
  function stubGeneration(savedContent: string, candidates: string[] = [MEDIA('new-asset')]) {
    vi.spyOn(FlowImageGenerator, 'enterCreationWorkspace').mockResolvedValue('https://labs.google/fx/tools/flow/project/abc');
    vi.spyOn(FlowImageGenerator, 'verifyNoBillingModals').mockResolvedValue();
    vi.spyOn(FlowImageGenerator, 'configureAgent').mockResolvedValue();
    vi.spyOn(FlowImageGenerator, 'openAssistantPanel').mockResolvedValue();
    vi.spyOn(FlowImageGenerator, 'startFreshSession').mockResolvedValue(false);
    vi.spyOn(FlowImageGenerator, 'attachReferenceImages').mockResolvedValue();
    vi.spyOn(FlowImageGenerator, 'sendChatPrompt').mockResolvedValue();
    vi.spyOn(FlowImageGenerator, 'collectGeneratedMediaMap').mockResolvedValue(new Map());
    vi.spyOn(FlowImageGenerator, 'collectVisibleImageSrcs').mockResolvedValue([]);
    vi.spyOn(FlowImageGenerator, 'waitForNewImageAsset').mockResolvedValue(candidates);
    vi.spyOn(FlowImageGenerator, 'saveImageToDisk').mockImplementation(async (_page, _src, outPath) => {
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, savedContent);
    });
  }

  const page = {} as any;

  it('rejects a generated candidate byte-identical to an attached reference', async () => {
    const refPath = path.join(tempDir, 'ref.png');
    createDummyImage(refPath, 'dummy-reference-content');
    stubGeneration('dummy-reference-content');

    await expect(
      FlowImageGenerator.generateImage(page, 'Test prompt', {
        outputPath: path.join(scenesDir, 'scene-01', 'image.png'),
        referenceImagePaths: [refPath],
        logsDir: tempDir,
        timeoutMs: 1000,
      })
    ).rejects.toThrow(/All generated output candidates were rejected/);
  });

  it('rejects a generated candidate byte-identical to a previous scene keyframe', async () => {
    createDummyImage(path.join(scenesDir, 'scene-01', 'image.png'), 'scene-1-content');
    stubGeneration('scene-1-content');

    await expect(
      FlowImageGenerator.generateImage(page, 'Test prompt', {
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
    const result = await FlowImageGenerator.generateImage(page, 'Test prompt', {
      outputPath,
      referenceImagePaths: [refPath],
      logsDir: tempDir,
      timeoutMs: 1000,
    });

    expect(result.imagePath).toBe(outputPath);
    expect(fs.readFileSync(outputPath, 'utf8')).toBe('genuine-new-content');
  });

  it('propagates a "no new asset" failure from the wait step', async () => {
    stubGeneration('unused');
    vi.spyOn(FlowImageGenerator, 'waitForNewImageAsset').mockRejectedValue(
      new Error('No new generated image asset appeared after 1s at https://x (assistant may have only replied with text).')
    );

    await expect(
      FlowImageGenerator.generateImage(page, 'Test prompt', {
        outputPath: path.join(scenesDir, 'scene-01', 'image.png'),
        referenceImagePaths: [],
        logsDir: tempDir,
        timeoutMs: 1000,
      })
    ).rejects.toThrow(/No new generated image asset appeared/);
  });
});

/**
 * waitForNewImageAsset — the poll loop that survives the assistant asking
 * questions instead of generating.
 */
describe('waitForNewImageAsset', () => {
  afterEach(() => vi.restoreAllMocks());

  function scriptedPage(script: { busy?: boolean; media?: string[]; msgs?: number }[]) {
    let i = 0;
    const state = () => script[Math.min(i, script.length - 1)];
    return {
      url: () => 'https://labs.google/fx/tools/flow/project/test',
      waitForTimeout: vi.fn().mockImplementation(async () => {
        i++;
      }),
      locator: vi.fn().mockImplementation((sel: string) => ({
        first: () => ({
          isVisible: vi.fn().mockImplementation(async () => {
            const s = state();
            if (/stop|progress_activity|aria-busy|progressbar|generating|creating your/i.test(sel)) return !!s.busy;
            return false; // decline text, approval buttons
          }),
        }),
        last: () => ({
          isVisible: vi.fn().mockResolvedValue(false),
          innerText: vi.fn().mockResolvedValue(''),
          count: vi.fn().mockResolvedValue(0),
        }),
        count: vi.fn().mockResolvedValue(0),
      })),
      frames: () => [],
    } as any;
  }

  it('returns the new asset srcs once a generation appears and settles', async () => {
    vi.spyOn(FlowImageGenerator, 'verifyNoBillingModals').mockResolvedValue();
    vi.spyOn(FlowImageGenerator, 'handleAssistantApproval').mockResolvedValue(false);
    vi.spyOn(FlowImageGenerator, 'countAssistantMessages').mockResolvedValue(1);
    let call = 0;
    vi.spyOn(FlowImageGenerator, 'collectGeneratedMediaMap').mockImplementation(async () => {
      call++;
      const m = new Map<string, string>();
      m.set('old', MEDIA('old'));
      if (call >= 3) m.set('fresh', MEDIA('fresh')); // appears after a couple polls
      return m;
    });

    const page = scriptedPage([{ busy: true }, { busy: true }, { busy: false }, { busy: false }, { busy: false }]);
    const srcs = await FlowImageGenerator.waitForNewImageAsset(page, new Map([['old', MEDIA('old')]]), Date.now(), 60000);
    expect(srcs).toEqual([MEDIA('fresh')]);
  });

  it('nudges when the assistant posts text but no image, then succeeds', async () => {
    vi.spyOn(FlowImageGenerator, 'verifyNoBillingModals').mockResolvedValue();
    vi.spyOn(FlowImageGenerator, 'handleAssistantApproval').mockResolvedValue(false);
    const sendSpy = vi.spyOn(FlowImageGenerator, 'sendChatPrompt').mockResolvedValue();
    // message count climbs (assistant answered) before any media shows up
    let msgs = 1;
    vi.spyOn(FlowImageGenerator, 'countAssistantMessages').mockImplementation(async () => msgs);
    let call = 0;
    vi.spyOn(FlowImageGenerator, 'collectGeneratedMediaMap').mockImplementation(async () => {
      call++;
      const m = new Map<string, string>([['old', MEDIA('old')]]);
      if (call === 1) msgs = 2; // assistant replied with text
      if (call >= 6) m.set('fresh', MEDIA('fresh'));
      return m;
    });

    // Date.now advances 3s per call so the 20s "stalled" gate trips within a few
    // iterations without racing the (very large) timeout.
    let clock = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => (clock += 3000));

    const page = scriptedPage([{ busy: false }]);
    const srcs = await FlowImageGenerator.waitForNewImageAsset(page, new Map([['old', MEDIA('old')]]), 0, 10_000_000);
    expect(srcs).toEqual([MEDIA('fresh')]);
    expect(sendSpy).toHaveBeenCalled(); // it nudged
  });

  it('does NOT nudge when the assistant says the generation is already queued — regression for a bug that spawned extra generations', async () => {
    vi.spyOn(FlowImageGenerator, 'verifyNoBillingModals').mockResolvedValue();
    vi.spyOn(FlowImageGenerator, 'handleAssistantApproval').mockResolvedValue(false);
    const sendSpy = vi.spyOn(FlowImageGenerator, 'sendChatPrompt').mockResolvedValue();
    vi.spyOn(FlowImageGenerator, 'getLatestAssistantMessageText').mockResolvedValue(
      "I've started generating your video. It's been scheduled and is currently waiting in the queue due to high demand. Feel free to check back in a few minutes."
    );
    let msgs = 1;
    vi.spyOn(FlowImageGenerator, 'countAssistantMessages').mockImplementation(async () => msgs);
    let call = 0;
    vi.spyOn(FlowImageGenerator, 'collectGeneratedMediaMap').mockImplementation(async () => {
      call++;
      const m = new Map<string, string>([['old', MEDIA('old')]]);
      if (call === 1) msgs = 2; // assistant replied with the "queued" text
      if (call >= 6) m.set('fresh', MEDIA('fresh')); // the queued video eventually lands
      return m;
    });

    let clock = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => (clock += 3000));

    const page = scriptedPage([{ busy: false }]);
    const srcs = await FlowImageGenerator.waitForNewImageAsset(page, new Map([['old', MEDIA('old')]]), 0, 10_000_000);
    expect(srcs).toEqual([MEDIA('fresh')]);
    expect(sendSpy).not.toHaveBeenCalled(); // must NOT nudge a legitimately-queued generation
  });

  it('falls back to broader visible-image detection when the asset-id pattern never matches (Flow URL scheme changed)', async () => {
    vi.spyOn(FlowImageGenerator, 'verifyNoBillingModals').mockResolvedValue();
    vi.spyOn(FlowImageGenerator, 'handleAssistantApproval').mockResolvedValue(false);
    vi.spyOn(FlowImageGenerator, 'countAssistantMessages').mockResolvedValue(1);
    // Primary asset-id detection never finds anything new — simulates Flow
    // serving the generated image through a URL scheme collectGeneratedMediaMap
    // doesn't recognize (e.g. neither `?name=<uuid>` nor googleusercontent.com).
    vi.spyOn(FlowImageGenerator, 'collectGeneratedMediaMap').mockResolvedValue(new Map([['old', MEDIA('old')]]));
    let call = 0;
    vi.spyOn(FlowImageGenerator, 'collectVisibleImageSrcs').mockImplementation(async () => {
      call++;
      const srcs = ['https://cdn.example.com/before.png'];
      if (call >= 4) srcs.push('https://cdn.example.com/new-generated.png'); // appears after a couple polls
      return srcs;
    });

    const page = scriptedPage([{ busy: true }, { busy: true }, { busy: false }, { busy: false }, { busy: false }]);
    const srcs = await FlowImageGenerator.waitForNewImageAsset(
      page,
      new Map([['old', MEDIA('old')]]),
      Date.now(),
      60000,
      new Set(['https://cdn.example.com/before.png'])
    );
    expect(srcs).toEqual(['https://cdn.example.com/new-generated.png']);
  });
});
