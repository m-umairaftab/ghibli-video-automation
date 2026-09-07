import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  DEFAULT_VIDEO_MODEL,
  VIDEO_MODEL_LABELS,
  VIDEO_MODEL_IDS,
  videoModelLabel,
} from '../src/core/config.js';
import { StoryConfigSchema, StorySchema } from '../src/core/types.js';
import { FlowImageGenerator } from '../src/flow/image-generator.js';
import { buildSampleStory } from './fixtures/sample-story.js';

describe('video model registry', () => {
  it('the E2E-validated default is a known model', () => {
    expect(DEFAULT_VIDEO_MODEL).toBe('omni-1.1-flash');
    expect(VIDEO_MODEL_IDS).toContain(DEFAULT_VIDEO_MODEL);
  });

  it('keeps veo-3.1 variants wired for future experiments', () => {
    expect(VIDEO_MODEL_IDS).toEqual(
      expect.arrayContaining(['omni-1.1-flash', 'veo-3.1-lite', 'veo-3.1-fast', 'veo-3.1-quality'])
    );
  });

  it('videoModelLabel resolves an id to the exact Flow dropdown label', () => {
    expect(videoModelLabel('omni-1.1-flash')).toBe('Omni 1.1 Flash');
    expect(videoModelLabel('veo-3.1-quality')).toBe('Veo 3.1 - Quality');
  });

  it('videoModelLabel also accepts an exact label (case-insensitive)', () => {
    expect(videoModelLabel('Omni 1.1 Flash')).toBe('Omni 1.1 Flash');
    expect(videoModelLabel('veo 3.1 - fast')).toBe('Veo 3.1 - Fast');
  });

  it('videoModelLabel throws on an unknown model, listing the known ones', () => {
    expect(() => videoModelLabel('gpt-video')).toThrow(/Unknown video model "gpt-video"/);
    expect(() => videoModelLabel('gpt-video')).toThrow(/omni-1\.1-flash/);
  });

  it('every label is unique (so a settings-panel option match is unambiguous)', () => {
    const labels = Object.values(VIDEO_MODEL_LABELS);
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe('story.config.videoModel — persistence & validation', () => {
  it('defaults to the production model when omitted', () => {
    const cfg = StoryConfigSchema.parse({ fps: 24 });
    expect(cfg.videoModel).toBe('omni-1.1-flash');
  });

  it('keeps an explicit known model', () => {
    const cfg = StoryConfigSchema.parse({ fps: 24, videoModel: 'veo-3.1-fast' });
    expect(cfg.videoModel).toBe('veo-3.1-fast');
  });

  it('rejects an unknown model at validate time (fail fast, not at generation)', () => {
    expect(() => StoryConfigSchema.parse({ fps: 24, videoModel: 'veo-9' })).toThrow(/videoModel must be one of/);
  });

  it('survives a story.json round-trip', () => {
    const story = buildSampleStory({ config: { fps: 30, videoModel: 'veo-3.1-quality' } as any });
    const roundTripped = StorySchema.parse(JSON.parse(JSON.stringify(story)));
    expect(roundTripped.config.videoModel).toBe('veo-3.1-quality');
    expect(roundTripped.config.fps).toBe(30);
  });

  it('configureAgent rejects an unknown video model before touching the browser', async () => {
    await expect(FlowImageGenerator.configureAgent({} as any, { videoModel: 'bogus-model' })).rejects.toThrow(
      /Unknown video model "bogus-model"/
    );
  });
});

describe('configureAgent — agent-settings interaction (no real browser)', () => {
  afterEach(() => vi.restoreAllMocks());

  function agentSettingsPage(opts: { neverChecked: boolean; currentModel: string }) {
    const clicks: string[] = [];
    const stub = (name: string, extra: Record<string, unknown> = {}) => ({
      isVisible: vi.fn().mockResolvedValue(true),
      click: vi.fn().mockImplementation(async () => {
        clicks.push(name);
      }),
      getAttribute: vi.fn().mockResolvedValue(null),
      innerText: vi.fn().mockResolvedValue(''),
      scrollIntoViewIfNeeded: vi.fn().mockResolvedValue(undefined),
      ...extra,
    });
    const page = {
      url: () => 'https://labs.google/fx/tools/flow/project/x',
      goto: vi.fn().mockResolvedValue(null),
      waitForTimeout: vi.fn().mockResolvedValue(undefined),
      keyboard: { press: vi.fn().mockResolvedValue(undefined) },
      locator: vi.fn((sel: string) => {
        const wrap = (s: unknown) => ({ last: () => s, first: () => s });
        if (sel.includes('role="option"') || sel.includes('menuitem')) return wrap(stub('model-option'));
        if (sel.includes('tune') || sel.includes('setting')) return wrap(stub('open-settings'));
        if (sel.includes('"Never"')) {
          return wrap(stub('never', { getAttribute: vi.fn().mockResolvedValue(opts.neverChecked ? 'true' : 'false') }));
        }
        if (sel.includes('"Omni"') || sel.includes('"Veo"')) {
          return wrap(stub('model-dropdown', { innerText: vi.fn().mockResolvedValue(opts.currentModel) }));
        }
        if (sel.includes('"Save"')) return wrap(stub('save'));
        return wrap({ ...stub('other'), isVisible: vi.fn().mockResolvedValue(false) });
      }),
    } as any;
    return { page, clicks };
  }

  it('no-ops the model when the dropdown already shows the requested one', async () => {
    const { page, clicks } = agentSettingsPage({ neverChecked: true, currentModel: 'Omni 1.1 Flash' });
    await FlowImageGenerator.configureAgent(page, { videoModel: 'omni-1.1-flash' });
    expect(clicks).toEqual(['open-settings']); // opened settings, changed nothing, no Save
    expect(page.goto).toHaveBeenCalled(); // reloaded to dismiss the panel
  });

  it('switches the video model when the dropdown shows a different one', async () => {
    const { page, clicks } = agentSettingsPage({ neverChecked: true, currentModel: 'Omni 1.1 Flash' });
    await FlowImageGenerator.configureAgent(page, { videoModel: 'veo-3.1-fast' });
    expect(clicks).toEqual(expect.arrayContaining(['model-dropdown', 'model-option', 'save']));
  });

  it('sets "Never" when it is not already selected', async () => {
    const { page, clicks } = agentSettingsPage({ neverChecked: false, currentModel: 'Omni 1.1 Flash' });
    await FlowImageGenerator.configureAgent(page, { videoModel: 'veo-3.1-lite' });
    expect(clicks).toEqual(expect.arrayContaining(['never', 'save']));
  });
});
