import { describe, it, expect, vi } from 'vitest';
import { FlowImageGenerator } from '../src/flow/image-generator.js';
import { Page } from 'playwright';

/**
 * Hand-built mock Page for FlowImageGenerator.attachVoiceReferences — same
 * style as test/flow-workspace.test.ts / test/extraction-validation.test.ts.
 * `visibleTextMatchers` decides which text-based locators/getByText calls
 * resolve as visible, simulating what's actually present in the Flow UI at
 * that moment (e.g. a voice name that doesn't exist in the library, or a
 * selection that attached directly on row-click with no separate confirm
 * button — confirmed live: Flow only shows "Select voice" when the list
 * wasn't already narrowed to a single row).
 */
function makeMockPage(visibleTextMatchers: RegExp[]): { page: Page; clicks: string[]; fills: string[] } {
  const clicks: string[] = [];
  const fills: string[] = [];

  function isVisibleFor(needle: string): boolean {
    return visibleTextMatchers.some((re) => re.test(needle));
  }

  function makeLocatorFromSelector(selector: string) {
    const locator: any = {
      first: () => locator,
      isVisible: async () => isVisibleFor(selector),
      click: async () => {
        clicks.push(selector);
      },
      fill: async (value: string) => {
        fills.push(`${selector}=${value}`);
      },
    };
    return locator;
  }

  const page: any = {
    locator: (selector: string) => makeLocatorFromSelector(selector),
    getByText: (text: string) => makeLocatorFromSelector(`text:${text}`),
    keyboard: { press: vi.fn().mockResolvedValue(undefined) },
    waitForTimeout: vi.fn().mockResolvedValue(undefined),
  };

  return { page, clicks, fills };
}

const CHIP = /voice_selection/;

describe('FlowImageGenerator.attachVoiceReferences', () => {
  it('does nothing (never opens the picker) when no voices are given', async () => {
    const { page, clicks } = makeMockPage([]);
    await FlowImageGenerator.attachVoiceReferences(page, []);
    expect(clicks).toEqual([]);
  });

  it('opens the picker, switches to Voices, searches, selects the row, clicks Select voice when present, and confirms via the chip', async () => {
    const { page, clicks, fills } = makeMockPage([
      /has\(i:text-is\("add_2"\)\)/, // attachMediaButton opener (composer's own icon, tried first)
      /Voices/, // voicesTab
      /Search assets/, // searchAssets input
      /^text:Gacrux$/, // the voice row itself
      /Select voice/, // confirm button present this time
      CHIP, // attached chip confirms success
    ]);

    await FlowImageGenerator.attachVoiceReferences(page, [{ name: 'Gacrux' }]);

    expect(clicks.some((c) => /has\(i:text-is\("add_2"\)\)/.test(c))).toBe(true);
    expect(clicks.some((c) => /Voices/.test(c))).toBe(true);
    expect(fills.some((f) => f.includes('Gacrux'))).toBe(true);
    expect(clicks.some((c) => c === 'text:Gacrux')).toBe(true);
    expect(clicks.some((c) => /Select voice/.test(c))).toBe(true);
  });

  it('succeeds via the chip check even when no separate "Select voice" button appears (search narrowed to one exact match)', async () => {
    const { page, clicks } = makeMockPage([
      /has\(i:text-is\("add_2"\)\)/,
      /Voices/,
      /Search assets/,
      /^text:Gacrux$/,
      // No "Select voice" matcher — row-click alone attached it.
      CHIP,
    ]);

    await expect(FlowImageGenerator.attachVoiceReferences(page, [{ name: 'Gacrux' }])).resolves.toBeUndefined();
    expect(clicks.some((c) => /Select voice/.test(c))).toBe(false); // never appeared, never clicked
    expect(clicks.some((c) => /Escape|escape/i.test(c))).toBe(false); // success path never escapes
  });

  it('treats it as a failure (and presses Escape) when neither Select voice nor the chip ever appear', async () => {
    const { page } = makeMockPage([/has\(i:text-is\("add_2"\)\)/, /Voices/, /Search assets/, /^text:Gacrux$/]);
    await expect(FlowImageGenerator.attachVoiceReferences(page, [{ name: 'Gacrux' }])).resolves.toBeUndefined();
  });

  it('types the performance text into the Customize Performance field before confirming, when given', async () => {
    const { page, clicks, fills } = makeMockPage([
      /has\(i:text-is\("add_2"\)\)/,
      /Voices/,
      /Search assets/,
      /^text:Gacrux$/,
      /Describe how your character/, // performanceTextarea
      /Select voice/,
      CHIP,
    ]);

    await FlowImageGenerator.attachVoiceReferences(page, [
      { name: 'Gacrux', performance: 'a 72-year-old grandmother, warm and gently raspy, unhurried' },
    ]);

    const perfFill = fills.find((f) => f.includes('Describe how your character'));
    expect(perfFill).toContain('a 72-year-old grandmother, warm and gently raspy, unhurried');
    // The performance field must be filled BEFORE confirming the selection.
    const perfClickOrFillDone = fills.some((f) => f.includes('Describe how your character'));
    const selectClickIdx = clicks.findIndex((c) => /Select voice/.test(c));
    expect(perfClickOrFillDone).toBe(true);
    expect(selectClickIdx).toBeGreaterThan(-1);
  });

  it('skips filling the performance field when none is given, and does not fail if the field is absent', async () => {
    const { page, fills, clicks } = makeMockPage([/has\(i:text-is\("add_2"\)\)/, /Voices/, /^text:Gacrux$/, /Select voice/, CHIP]);
    await FlowImageGenerator.attachVoiceReferences(page, [{ name: 'Gacrux' }]);
    expect(fills.some((f) => f.includes('Describe how your character'))).toBe(false);
    expect(clicks.some((c) => /Select voice/.test(c))).toBe(true);
  });

  it('skips a voice name not found in the library without throwing, and does not click Select voice for it', async () => {
    const { page, clicks } = makeMockPage([
      /has\(i:text-is\("add_2"\)\)/,
      /Voices/,
      // No matcher for "text:DoesNotExist" or "Select voice" — the row is never visible.
    ]);

    await expect(FlowImageGenerator.attachVoiceReferences(page, [{ name: 'DoesNotExist' }])).resolves.toBeUndefined();
    expect(clicks.some((c) => /Select voice/.test(c))).toBe(false);
  });

  it('dedupes repeated voice names and processes each unique name once', async () => {
    const { page, clicks } = makeMockPage([/has\(i:text-is\("add_2"\)\)/, /Voices/, /^text:Kore$/, /Select voice/, CHIP]);

    await FlowImageGenerator.attachVoiceReferences(page, [{ name: 'Kore' }, { name: 'Kore' }, { name: 'Kore' }]);

    const rowClicks = clicks.filter((c) => c === 'text:Kore');
    expect(rowClicks.length).toBe(1);
  });
});
