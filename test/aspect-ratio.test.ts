import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DEFAULT_ASPECT_RATIO, ASPECT_RATIO_LABELS, ASPECT_RATIO_IDS, aspectRatioLabel } from '../src/core/config.js';
import { StoryConfigSchema, StorySchema } from '../src/core/types.js';
import { FlowImageGenerator } from '../src/flow/image-generator.js';
import { buildSampleStory } from './fixtures/sample-story.js';

describe('aspect ratio registry', () => {
  it('defaults to vertical (9:16) for YouTube Shorts', () => {
    expect(DEFAULT_ASPECT_RATIO).toBe('9:16');
    expect(ASPECT_RATIO_IDS).toContain(DEFAULT_ASPECT_RATIO);
  });

  it('keeps 16:9 wired as the horizontal opt-in', () => {
    expect(ASPECT_RATIO_IDS).toEqual(expect.arrayContaining(['9:16', '16:9']));
  });

  it('aspectRatioLabel resolves a known id', () => {
    expect(aspectRatioLabel('9:16')).toBe('9:16');
    expect(aspectRatioLabel('16:9')).toBe('16:9');
  });

  it('aspectRatioLabel throws on an unknown ratio, listing the known ones', () => {
    expect(() => aspectRatioLabel('4:3')).toThrow(/Unknown aspect ratio "4:3"/);
    expect(() => aspectRatioLabel('4:3')).toThrow(/9:16/);
  });

  it('every label is unique (so a settings-panel option match is unambiguous)', () => {
    const labels = Object.values(ASPECT_RATIO_LABELS);
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe('story.config.aspectRatio — persistence & validation', () => {
  it('defaults to vertical when omitted', () => {
    const cfg = StoryConfigSchema.parse({ fps: 24 });
    expect(cfg.aspectRatio).toBe('9:16');
  });

  it('keeps an explicit horizontal opt-in', () => {
    const cfg = StoryConfigSchema.parse({ fps: 24, aspectRatio: '16:9' });
    expect(cfg.aspectRatio).toBe('16:9');
  });

  it('rejects an unknown ratio at validate time (fail fast, not at generation)', () => {
    expect(() => StoryConfigSchema.parse({ fps: 24, aspectRatio: '4:3' })).toThrow(/aspectRatio must be one of/);
  });

  it('survives a story.json round-trip', () => {
    const story = buildSampleStory({ config: { fps: 30, aspectRatio: '16:9' } as any });
    const roundTripped = StorySchema.parse(JSON.parse(JSON.stringify(story)));
    expect(roundTripped.config.aspectRatio).toBe('16:9');
  });

  it('configureAgent rejects an unknown aspect ratio before touching the browser', async () => {
    await expect(FlowImageGenerator.configureAgent({} as any, { aspectRatio: '4:3' })).rejects.toThrow(
      /Unknown aspect ratio "4:3"/
    );
  });
});

describe('configureAgent — aspect ratio radio groups (confirmed live 2026-09-07, lantern-lake)', () => {
  // configureAgent caches "already configured" per (process, model, ratio)
  // in a private static Set (FlowImageGenerator.agentConfigured) so it only
  // visits the settings panel once per unique combo in a real run. Reset it
  // before each test here so re-using the same aspectRatio across tests
  // (e.g. '9:16' in more than one `it`) doesn't hit that cache and skip the
  // page entirely — bit us once already: a reused key made a test pass by
  // returning early before touching `page` at all.
  beforeEach(() => {
    (FlowImageGenerator as any).agentConfigured = new Set();
  });
  afterEach(() => vi.restoreAllMocks());

  /**
   * Mocks the real confirmed structure: two independent role="radio" groups
   * (image generation: 16:9/4:3/1:1/3:4/9:16; video generation: 16:9/9:16
   * only), each radio's DOM text is an icon ligature immediately followed by
   * the ratio label with no separator (e.g. "crop_9_169:16") — same shape
   * `:has-text()` substring matching sees on the real page.
   */
  function settingsPage(opts: { imageChecked: string; videoChecked: string }) {
    const clicks: string[] = [];
    const radios = [
      { group: 'image', ligature: 'crop_16_9', label: '16:9' },
      { group: 'image', ligature: 'crop_landscape', label: '4:3' },
      { group: 'image', ligature: 'crop_square', label: '1:1' },
      { group: 'image', ligature: 'crop_portrait', label: '3:4' },
      { group: 'image', ligature: 'crop_9_16', label: '9:16' },
      { group: 'video', ligature: 'crop_16_9', label: '16:9' },
      { group: 'video', ligature: 'crop_9_16', label: '9:16' },
    ].map((r) => ({
      ...r,
      text: `${r.ligature}${r.label}`,
      checked: r.group === 'image' ? r.label === opts.imageChecked : r.label === opts.videoChecked,
    }));

    const radioStub = (r: (typeof radios)[number]) => ({
      isVisible: vi.fn().mockResolvedValue(true),
      getAttribute: vi.fn().mockImplementation(async (attr: string) => (attr === 'aria-checked' ? (r.checked ? 'true' : 'false') : null)),
      click: vi.fn().mockImplementation(async () => {
        r.checked = true;
        clicks.push(`radio:${r.group}:${r.label}`);
      }),
    });

    const otherStub = (name: string) => ({
      isVisible: vi.fn().mockResolvedValue(true),
      click: vi.fn().mockImplementation(async () => clicks.push(name)),
      getAttribute: vi.fn().mockResolvedValue(null),
      innerText: vi.fn().mockResolvedValue(''),
    });

    const page = {
      url: () => 'https://flow.google.com/project/x',
      goto: vi.fn().mockResolvedValue(null),
      waitForTimeout: vi.fn().mockResolvedValue(undefined),
      keyboard: { press: vi.fn().mockResolvedValue(undefined) },
      locator: vi.fn((sel: string) => {
        const wrap = (s: unknown) => ({ last: () => s, first: () => s });
        // Radio-group query: [role="radio"]:has-text("<label>") — anchored to
        // the WHOLE (single, non-comma-joined) selector string, so this
        // doesn't also swallow the unrelated "Never" locator, which embeds
        // the same `[role="radio"]:has-text("...")` shape inside a larger
        // comma-joined selector (`'[role="radio"]:has-text("Never"), label:has-text("Never")'`).
        const radioMatch = !sel.includes(',') && sel.match(/^\[role="radio"\]:has-text\("([^"]+)"\)$/);
        if (radioMatch) {
          const wanted = radioMatch[1];
          const matches = radios.filter((r) => r.text.includes(wanted));
          return {
            count: vi.fn().mockResolvedValue(matches.length),
            nth: vi.fn((i: number) => radioStub(matches[i])),
          };
        }
        if (sel === 'button[aria-label="Settings"]') return wrap(otherStub('open-settings'));
        if (sel.includes('"Never"')) return wrap({ ...otherStub('never'), getAttribute: vi.fn().mockResolvedValue('true') });
        if (sel.includes('"Save"')) return wrap(otherStub('save'));
        return wrap({ ...otherStub('other'), isVisible: vi.fn().mockResolvedValue(false) });
      }),
    } as any;
    return { page, clicks };
  }

  it('clicks the matching unchecked radio in BOTH groups (image + video) and saves', async () => {
    const { page, clicks } = settingsPage({ imageChecked: '16:9', videoChecked: '16:9' });
    await FlowImageGenerator.configureAgent(page, { aspectRatio: '9:16' });
    expect(clicks).toEqual(expect.arrayContaining(['open-settings', 'radio:image:9:16', 'radio:video:9:16', 'save']));
    expect(clicks.filter((c) => c.startsWith('radio:'))).toHaveLength(2);
  });

  it('no-ops (no radio clicks, no Save) when the requested ratio is already selected in both groups', async () => {
    const { page, clicks } = settingsPage({ imageChecked: '16:9', videoChecked: '16:9' });
    await FlowImageGenerator.configureAgent(page, { aspectRatio: '16:9' });
    expect(clicks).toEqual(['open-settings']);
  });

  it('no-ops cleanly (never throws) when no matching radio exists on the page', async () => {
    const { page, clicks } = settingsPage({ imageChecked: '16:9', videoChecked: '16:9' });
    // Ask for a ratio id that isn't among ASPECT_RATIO_IDS's real options —
    // simulated here by monkeypatching the locator to return zero matches.
    const original = page.locator;
    page.locator = vi.fn((sel: string) => {
      // Only the single, non-comma-joined radio-group selector — NOT the
      // unrelated "Never" locator, which also embeds `[role="radio"]` inside
      // a larger comma-joined selector string.
      if (!sel.includes(',') && sel.startsWith('[role="radio"]:has-text(')) {
        return { count: vi.fn().mockResolvedValue(0), nth: vi.fn() };
      }
      return original(sel);
    });
    await FlowImageGenerator.configureAgent(page, { aspectRatio: '9:16' }); // must not throw
    expect(clicks).toEqual(['open-settings']);
  });
});
