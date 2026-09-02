import { describe, it, expect, vi, afterEach } from 'vitest';
import { FlowImageGenerator } from '../src/flow/image-generator.js';
import { FLOW_SELECTORS } from '../src/browser/selectors.js';

/**
 * Hard cost-safety guard: the automation MUST fail — never click through —
 * whenever a billing / payment / credit-purchase UI appears. This holds
 * independently of the "Confirm before generating = Never" automation
 * assumption (that only removes the routine per-generation confirm; it does not
 * touch paywalls).
 */
describe('verifyNoBillingModals — cost safety', () => {
  afterEach(() => vi.restoreAllMocks());

  /** A page whose single frame reports `visibleSelectors` as visible. */
  function pageWithVisible(visibleSelectors: string[]) {
    const frame = {
      locator: vi.fn((selector: string) => ({
        first: () => ({
          isVisible: vi.fn().mockResolvedValue(visibleSelectors.includes(selector)),
        }),
      })),
    };
    return { frames: () => [frame] } as any;
  }

  it('has a broad set of paywall indicators (upgrade / buy credits / payment / subscribe)', () => {
    const joined = FLOW_SELECTORS.billingProtection.paywallIndicators.join(' | ');
    for (const needle of ['Upgrade', 'Buy credits', 'Purchase', 'Add payment method', 'Subscribe', 'Insufficient credits']) {
      expect(joined).toContain(needle);
    }
  });

  it.each(FLOW_SELECTORS.billingProtection.paywallIndicators)(
    'throws and halts when "%s" is on screen',
    async (selector) => {
      await expect(FlowImageGenerator.verifyNoBillingModals(pageWithVisible([selector]))).rejects.toThrow(
        /CRITICAL COST SAFETY/
      );
    }
  );

  it('resolves cleanly when no paywall element is visible', async () => {
    await expect(FlowImageGenerator.verifyNoBillingModals(pageWithVisible([]))).resolves.toBeUndefined();
  });

  it('handleAssistantApproval refuses to click anything while a paywall is present', async () => {
    // "Buy credits" visible AND an "Approve" row also present — approval must NOT win.
    const approveClick = vi.fn();
    const page = {
      frames: () => [
        {
          locator: vi.fn((selector: string) => ({
            first: () => ({ isVisible: vi.fn().mockResolvedValue(selector.includes('Buy credits')) }),
          })),
        },
      ],
      getByText: vi.fn(() => ({
        count: vi.fn().mockResolvedValue(1),
        last: () => ({
          isVisible: vi.fn().mockResolvedValue(true),
          innerText: vi.fn().mockResolvedValue('Approve, do not ask again'),
          scrollIntoViewIfNeeded: vi.fn(),
          elementHandle: vi.fn().mockResolvedValue({}),
          click: approveClick,
        }),
      })),
      evaluate: vi.fn(),
      waitForTimeout: vi.fn(),
      locator: vi.fn(() => ({ last: () => ({ isVisible: vi.fn().mockResolvedValue(false) }) })),
    } as any;

    await expect(FlowImageGenerator.handleAssistantApproval(page)).rejects.toThrow(/CRITICAL COST SAFETY/);
    expect(approveClick).not.toHaveBeenCalled();
    expect(page.evaluate).not.toHaveBeenCalled();
  });
});

/**
 * Confirmation fallback: `configureAgent` normally forces "Never", but a stray
 * "kick off this generation, costing N credits?" still slips through — the
 * fallback must be deterministic and prefer "do not ask again".
 */
describe('handleAssistantApproval — confirmation fallback', () => {
  afterEach(() => vi.restoreAllMocks());

  function approvalPage(opts: { texts: string[] }) {
    const clicks: string[] = [];
    const evalCalls: any[] = [];
    const mk = (label: string) => ({
      count: vi.fn().mockResolvedValue(opts.texts.includes(label) ? 1 : 0),
      last: () => ({
        isVisible: vi.fn().mockResolvedValue(opts.texts.includes(label)),
        innerText: vi.fn().mockResolvedValue(label),
        scrollIntoViewIfNeeded: vi.fn().mockResolvedValue(undefined),
        elementHandle: vi.fn().mockResolvedValue({ __label: label }),
        click: vi.fn().mockImplementation(async () => {
          clicks.push(label);
        }),
      }),
    });
    const page = {
      frames: () => [{ locator: vi.fn(() => ({ first: () => ({ isVisible: vi.fn().mockResolvedValue(false) }) })) }],
      getByText: vi.fn((matcher: any) => {
        if (typeof matcher === 'string') return mk(matcher);
        return mk('__regex__'); // the "don't ask again" regex alternate — no match here
      }),
      evaluate: vi.fn().mockImplementation(async (_fn: any, node: any) => {
        evalCalls.push(node?.__label);
      }),
      waitForTimeout: vi.fn().mockResolvedValue(undefined),
      locator: vi.fn(() => ({ last: () => ({ isVisible: vi.fn().mockResolvedValue(false) }) })),
    } as any;
    return { page, clicks, evalCalls };
  }

  it('prefers "Approve, do not ask again" over a plain "Approve"', async () => {
    const { page, evalCalls } = approvalPage({ texts: ['Approve, do not ask again', 'Approve'] });
    const clicked = await FlowImageGenerator.handleAssistantApproval(page);
    expect(clicked).toBe(true);
    // it clicks the ancestor of the matched text via page.evaluate
    expect(evalCalls).toEqual(['Approve, do not ask again']);
  });

  it('falls back to plain "Approve" when "do not ask again" is absent', async () => {
    const { page, evalCalls } = approvalPage({ texts: ['Approve'] });
    const clicked = await FlowImageGenerator.handleAssistantApproval(page);
    expect(clicked).toBe(true);
    expect(evalCalls).toEqual(['Approve']);
  });

  it('returns false (no throw) when there is no confirmation prompt', async () => {
    const { page } = approvalPage({ texts: [] });
    expect(await FlowImageGenerator.handleAssistantApproval(page)).toBe(false);
  });
});
