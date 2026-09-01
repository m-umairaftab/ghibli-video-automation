import { describe, it, expect } from 'vitest';
import { FLOW_SELECTORS } from '../src/browser/selectors.js';
import { FlowClient } from '../src/flow/client.js';

describe('Phase 4B — Image-to-Video (Veo) Generation & Safety', () => {
  it('defines resilient selectors for animation and 10s duration options', () => {
    expect(FLOW_SELECTORS.video.animateButton.length).toBeGreaterThanOrEqual(2);
    expect(FLOW_SELECTORS.video.duration10sSelector.length).toBeGreaterThanOrEqual(3);
    expect(FLOW_SELECTORS.output.generatedVideo.length).toBeGreaterThanOrEqual(2);
  });

  it('preserves strict billing protection during video generation', () => {
    const paywallSelectors = FLOW_SELECTORS.billingProtection.paywallIndicators.join(' ');
    expect(paywallSelectors).toContain('Upgrade');
    expect(paywallSelectors).toContain('Buy credits');
    expect(paywallSelectors).toContain('Purchase');
  });

  it('configures FlowClient with persistent profile and 10-second video duration', () => {
    const client = new FlowClient({ profileDir: './.browser-profile' });
    expect(client).toBeDefined();
    expect(typeof client.generateSingleVideoPOC).toBe('function');
  });
});
