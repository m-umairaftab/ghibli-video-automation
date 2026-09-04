import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { FlowVideoGenerator } from '../src/flow/video-generator.js';

describe('FlowVideoGenerator.saveVideoToDisk', () => {
  const tmpDir = path.resolve(__dirname, '../.test-video-generator-tmp');
  const outPath = path.join(tmpDir, 'out.mp4');

  afterEach(() => {
    if (fs.existsSync(tmpDir)) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('uses an already-captured response body instead of re-fetching — regression for single-use/protected video URLs', async () => {
    fs.mkdirSync(tmpDir, { recursive: true });
    const src = 'https://flow.google.com/asb/protected-video-url';
    const cachedBytes = Buffer.from('cached-video-bytes');
    const cache = new Map<string, Buffer>([[src, cachedBytes]]);

    let evaluateCalled = false;
    const page = {
      evaluate: async () => {
        evaluateCalled = true;
        throw new Error('should not re-fetch when the response is already cached');
      },
    } as any;

    await FlowVideoGenerator.saveVideoToDisk(page, src, outPath, cache);

    expect(evaluateCalled).toBe(false);
    expect(fs.readFileSync(outPath)).toEqual(cachedBytes);
  });

  it('falls back to a live fetch when the URL is not in the response cache', async () => {
    fs.mkdirSync(tmpDir, { recursive: true });
    const src = 'https://flow.google.com/asb/uncached-video-url';
    const page = {
      evaluate: async (_fn: unknown, url: string) => {
        expect(url).toBe(src);
        return Array.from(Buffer.from('fetched-video-bytes'));
      },
    } as any;

    await FlowVideoGenerator.saveVideoToDisk(page, src, outPath, new Map());

    expect(fs.readFileSync(outPath).toString()).toBe('fetched-video-bytes');
  });
});
