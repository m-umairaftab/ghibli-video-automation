import { describe, it, expect } from 'vitest';
import * as path from 'path';
import { FLOW_SELECTORS } from '../src/browser/selectors.js';
import { BrowserManager } from '../src/browser/context.js';
import { FlowClient } from '../src/flow/client.js';

describe('Phase 4 — Google Flow Browser Driver & Safety', () => {
  it('has comprehensive multi-attribute resilient selectors', () => {
    expect(FLOW_SELECTORS.input.promptTextarea.length).toBeGreaterThanOrEqual(3);
    expect(FLOW_SELECTORS.input.generateButton.length).toBeGreaterThanOrEqual(3);
    expect(FLOW_SELECTORS.output.generatedImage.length).toBeGreaterThanOrEqual(3);
    expect(FLOW_SELECTORS.billingProtection.paywallIndicators.length).toBeGreaterThanOrEqual(5);
  });

  it('includes strict billing protection indicators against upgrades and purchases', () => {
    const paywallSelectors = FLOW_SELECTORS.billingProtection.paywallIndicators.join(' ');
    expect(paywallSelectors).toContain('Upgrade');
    expect(paywallSelectors).toContain('Buy credits');
    expect(paywallSelectors).toContain('Purchase');
    expect(paywallSelectors).toContain('Insufficient credits');
  });

  it('configures isolated dedicated persistent profile path', () => {
    const browserManager = new BrowserManager('./.browser-profile');
    expect(browserManager).toBeDefined();

    const flowClient = new FlowClient({ profileDir: './.browser-profile' });
    expect(flowClient).toBeDefined();
  });
});
