import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { FlowVideoAssets, FlowVideoTile } from '../src/flow/video-assets.js';

const tile = (label: string, posterSrc = `poster-${label}`, index = 0, frameIndex = 0): FlowVideoTile => ({
  label,
  posterSrc,
  index,
  frameIndex,
});

/**
 * The canvas diff that replaced `<video>`-scraping. Flow renders a finished
 * clip as a poster <img> inside <flow-video-tile> and mounts no <video> at all
 * (confirmed live 2026-09-04), so "which clip is new" is decided by diffing
 * tile captions against a baseline taken before the prompt was sent.
 */
describe('FlowVideoAssets.newVideoTiles', () => {
  it('returns nothing when the canvas is unchanged', () => {
    const current = [tile('b'), tile('a')];
    expect(FlowVideoAssets.newVideoTiles(current, ['b', 'a'])).toEqual([]);
  });

  it('flags a clip that was not on the canvas when the render was requested', () => {
    const current = [tile('fresh'), tile('b'), tile('a')];
    const fresh = FlowVideoAssets.newVideoTiles(current, ['b', 'a']);
    expect(fresh.map((t) => t.label)).toEqual(['fresh']);
  });

  it('counts duplicate captions as a multiset, so a second clip with the same caption still reads as new', () => {
    // Flow captions clips from the prompt, so two renders of the same scene can
    // share a caption. A plain Set would hide the second one forever.
    const current = [tile('Rowboat gliding on lake', 'poster-2'), tile('Rowboat gliding on lake', 'poster-1')];
    const fresh = FlowVideoAssets.newVideoTiles(current, ['Rowboat gliding on lake']);
    expect(fresh).toHaveLength(1);
    expect(fresh[0].posterSrc).toBe('poster-2'); // the newer (top-of-grid) copy
  });

  it('treats the top-of-grid copies as the new ones, since Flow renders newest-first', () => {
    const current = [tile('x', 'newest'), tile('x', 'middle'), tile('x', 'oldest')];
    const fresh = FlowVideoAssets.newVideoTiles(current, ['x']);
    expect(fresh.map((t) => t.posterSrc)).toEqual(['newest', 'middle']);
  });

  it('treats every tile as new against an empty baseline', () => {
    const current = [tile('a'), tile('b')];
    expect(FlowVideoAssets.newVideoTiles(current, [])).toHaveLength(2);
  });
});

describe('FlowVideoAssets.collectVideoTiles', () => {
  it('reads the caption and poster of each video tile across every frame', async () => {
    const frames = [
      { evaluate: async () => [{ label: 'Clip A', posterSrc: 'https://flow.google.com/asb/aaa', index: 0 }] },
      { evaluate: async () => [{ label: 'Clip B', posterSrc: 'https://flow.google.com/asb/bbb', index: 0 }] },
    ];
    const page = { frames: () => frames } as any;

    const tiles = await FlowVideoAssets.collectVideoTiles(page);
    expect(tiles).toEqual([
      { label: 'Clip A', posterSrc: 'https://flow.google.com/asb/aaa', index: 0, frameIndex: 0 },
      { label: 'Clip B', posterSrc: 'https://flow.google.com/asb/bbb', index: 0, frameIndex: 1 },
    ]);
    expect(FlowVideoAssets.tileKeys(tiles)).toEqual(['Clip A', 'Clip B']);
  });

  it('ignores a frame that detaches mid-scan instead of failing the whole poll', async () => {
    const frames = [
      {
        evaluate: async () => {
          throw new Error('Frame was detached');
        },
      },
      { evaluate: async () => [{ label: 'Clip B', posterSrc: 'b', index: 0 }] },
    ];
    const page = { frames: () => frames } as any;

    const tiles = await FlowVideoAssets.collectVideoTiles(page);
    expect(tiles.map((t) => t.label)).toEqual(['Clip B']);
  });
});

describe('FlowVideoAssets.downloadVideoTile', () => {
  const tmpDir = path.resolve(__dirname, '../.test-video-assets-tmp');
  const outPath = path.join(tmpDir, 'video.mp4');

  afterEach(() => {
    if (fs.existsSync(tmpDir)) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  /**
   * Mock of the only extraction path that actually works: click the tile open,
   * then let Flow's own "Download media" control hand us the file.
   */
  function mockPage(
    opts: {
      bytes?: Buffer;
      tiles?: any[];
      downloadFires?: boolean;
      notReadyForChecks?: number;
      /** false = the media detail view never renders (the tile click is still navigating). */
      mediaViewOpens?: boolean;
      /** true = Flow answers the download click with its "Failed to download media" toast. */
      downloadFails?: boolean;
      /** false = the player still reports "Total duration: 00:00:00" (clip not loaded). */
      durationReady?: boolean;
    } = {}
  ) {
    const clicks: string[] = [];
    const bytes = opts.bytes ?? Buffer.concat([Buffer.from('\0\0\0 ftypisom'), Buffer.alloc(200_000)]);
    let notReadyChecksLeft = opts.notReadyForChecks ?? 0;
    const frames = [
      {
        evaluate: async () => opts.tiles ?? [{ label: 'Clip A', posterSrc: 'poster-a', index: 0 }],
        locator: (selector: string) => ({
          nth: () => ({ click: async () => clicks.push(`tile:${selector}`) }),
        }),
      },
    ];
    const page = {
      frames: () => frames,
      mainFrame: () => frames[0],
      waitForTimeout: async () => {},
      goto: async () => {},
      goBack: async () => {},
      // hasRealDuration reads the media view's "Total duration: HH:MM:SS" text —
      // Flow mounts no <video> element to read a duration off.
      evaluate: async () => opts.durationReady !== false,
      locator: (selector: string) => ({
        first: () => ({
          isVisible: async () => {
            // Matches this project's mediaDetail.notReadyIndicators text=/…/i
            // patterns — simulates the "Exporting your scene..." / "Queued"
            // placeholder state clearing after N checks.
            if (/queued|exporting/i.test(selector)) {
              if (notReadyChecksLeft > 0) {
                notReadyChecksLeft--;
                return true;
              }
              return false;
            }
            if (/failed to download media/i.test(selector)) return opts.downloadFails === true;
            // The media detail view's own toolbar — proof the tile click has
            // actually landed on /edit/<mediaId>. Live-verified label.
            if (/Done editing scene/.test(selector)) return opts.mediaViewOpens !== false;
            return selector.includes('Download media');
          },
          click: async () => clicks.push(`download:${selector}`),
        }),
      }),
      waitForEvent: async () => {
        if (opts.downloadFires === false) throw new Error('no download event');
        return {
          suggestedFilename: () => 'Clip_A.mp4',
          saveAs: async (dest: string) => {
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.writeFileSync(dest, bytes);
          },
        };
      },
    } as any;
    return { page, clicks };
  }

  it('opens the tile and saves the file Flow hands back', async () => {
    const { page, clicks } = mockPage();
    const ok = await FlowVideoAssets.downloadVideoTile(page, tile('Clip A', 'poster-a'), outPath, {
      workspaceUrl: 'https://flow.google.com/project/abc',
    });

    expect(ok).toBe(true);
    expect(fs.existsSync(outPath)).toBe(true);
    expect(clicks.some((c) => c.startsWith('tile:'))).toBe(true);
    expect(clicks.some((c) => c.includes('Download media'))).toBe(true);
  });

  it('rejects (and deletes) a download that is not a playable video', async () => {
    const { page } = mockPage({ bytes: Buffer.alloc(200_000) }); // right size, no container signature
    const ok = await FlowVideoAssets.downloadVideoTile(page, tile('Clip A', 'poster-a'), outPath);

    expect(ok).toBe(false);
    expect(fs.existsSync(outPath)).toBe(false);
  });

  it('reports failure rather than throwing when no download ever fires — the render is still queued', async () => {
    const { page } = mockPage({ downloadFires: false });
    await expect(FlowVideoAssets.downloadVideoTile(page, tile('Clip A', 'poster-a'), outPath)).resolves.toBe(false);
    expect(fs.existsSync(outPath)).toBe(false);
  });

  it('skips a tile that has disappeared from the canvas since it was seen', async () => {
    const { page, clicks } = mockPage({ tiles: [{ label: 'Some other clip', posterSrc: 'poster-z', index: 0 }] });
    const ok = await FlowVideoAssets.downloadVideoTile(page, tile('Clip A', 'poster-a'), outPath);

    expect(ok).toBe(false);
    expect(clicks).toEqual([]);
  });

  it('waits out the "Exporting your scene..." / "Queued" placeholder state before clicking download', async () => {
    // Regression test for a real live bug (2026-09-05, lantern-lake scene 5):
    // the "Download media" toolbar button is visible the instant a tile is
    // opened, even while the clip is still just a grey placeholder — clicking
    // it that early fails with "Failed to download media". The fix waits for
    // the busy/placeholder indicators to clear FIRST.
    const { page, clicks } = mockPage({ notReadyForChecks: 2 });
    const ok = await FlowVideoAssets.downloadVideoTile(page, tile('Clip A', 'poster-a'), outPath, {
      workspaceUrl: 'https://flow.google.com/project/abc',
    });

    expect(ok).toBe(true);
    expect(fs.existsSync(outPath)).toBe(true);
    expect(clicks.some((c) => c.includes('Download media'))).toBe(true);
  });

  it('never attempts the download click while the clip stays a placeholder for the whole ready-wait window', async () => {
    const { page, clicks } = mockPage({ notReadyForChecks: Infinity });
    const ok = await FlowVideoAssets.downloadVideoTile(page, tile('Clip A', 'poster-a'), outPath, { readyTimeoutMs: 10 });

    expect(ok).toBe(false);
    expect(clicks.some((c) => c.startsWith('download:'))).toBe(false);
    expect(fs.existsSync(outPath)).toBe(false);
  });

  it('does not read a mid-navigation blank page as "ready" — the media view must have rendered first', async () => {
    // Regression for lantern-lake scene 6 (2026-09-05): the readiness check ran
    // while the SPA was still navigating to /edit/<mediaId>, so no "Queued"
    // indicator existed yet, the empty DOM read as ready, and the download
    // click went out against a still-queued clip.
    const { page, clicks } = mockPage({ mediaViewOpens: false, notReadyForChecks: 0 });
    const ok = await FlowVideoAssets.downloadVideoTile(page, tile('Clip A', 'poster-a'), outPath, { readyTimeoutMs: 30 });

    expect(ok).toBe(false);
    expect(clicks.some((c) => c.startsWith('download:'))).toBe(false);
  });

  it('does not download while the player still reports a zero total duration', async () => {
    // Live-verified sequence (2026-09-05): right after a tile click the media
    // view reads "Total duration: 00:00:00", and only ~1s later shows the real
    // "00:10:00". A zero duration means the clip has not loaded yet.
    const { page, clicks } = mockPage({ durationReady: false });
    const ok = await FlowVideoAssets.downloadVideoTile(page, tile('Clip A', 'poster-a'), outPath, { readyTimeoutMs: 30 });

    expect(ok).toBe(false);
    expect(clicks.some((c) => c.startsWith('download:'))).toBe(false);
  });

  it('treats Flow\'s "Failed to download media" toast as not-ready-yet rather than a hard failure', async () => {
    const { page } = mockPage({ downloadFails: true });
    const ok = await FlowVideoAssets.downloadVideoTile(page, tile('Clip A', 'poster-a'), outPath);

    expect(ok).toBe(false);
    expect(fs.existsSync(outPath)).toBe(false);
    expect(fs.existsSync(`${outPath}.download.tmp`)).toBe(false);
  });

  it('leaves no .download.tmp behind after a rejected download', async () => {
    const { page } = mockPage({ bytes: Buffer.alloc(200_000) });
    await FlowVideoAssets.downloadVideoTile(page, tile('Clip A', 'poster-a'), outPath);
    expect(fs.existsSync(`${outPath}.download.tmp`)).toBe(false);
  });
});
