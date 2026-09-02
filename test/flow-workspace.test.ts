import { describe, it, expect, vi, afterEach } from 'vitest';
import { FlowImageGenerator } from '../src/flow/image-generator.js';
import { Page } from 'playwright';

describe('Flow Workspace Persistence', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reuses a provided flowWorkspaceUrl — navigates straight to it, never creates a new project', async () => {
    const WS = 'https://labs.google/fx/tools/flow/project/persisted-abc';
    const newProjectClick = vi.fn();
    const mockPage = {
      goto: vi.fn().mockResolvedValue(null),
      waitForTimeout: vi.fn(),
      url: vi.fn().mockReturnValue(WS),
      frames: () => [],
      locator: vi.fn().mockImplementation((selector: string) => {
        if (typeof selector === 'string' && /new project/i.test(selector)) {
          return { first: () => ({ isVisible: vi.fn().mockResolvedValue(true), click: newProjectClick }) };
        }
        return { first: () => ({ isVisible: vi.fn().mockResolvedValue(false) }) };
      }),
    } as unknown as Page;

    vi.spyOn(FlowImageGenerator as any, 'findInputAcrossFrames').mockResolvedValue(true);

    const result = await FlowImageGenerator.enterCreationWorkspace(mockPage, WS);

    expect(mockPage.goto).toHaveBeenCalledWith(WS, expect.any(Object));
    expect(result).toBe(WS);
    expect(newProjectClick).not.toHaveBeenCalled(); // reuse, never recreate
  });

  it('polls for "New project" on the landing page, clicks it, and confirms the workspace loaded', async () => {
    const mockClick = vi.fn();
    let clicked = false;
    const mockPage = {
      waitForTimeout: vi.fn().mockResolvedValue(undefined),
      waitForLoadState: vi.fn().mockResolvedValue(null),
      waitForURL: vi.fn().mockResolvedValue(null),
      title: vi.fn().mockResolvedValue('Google Flow'),
      frames: () => [],
      url: vi.fn().mockImplementation(() =>
        clicked
          ? 'https://labs.google/fx/tools/flow/project/new-456'
          : 'https://labs.google/fx/tools/flow'
      ),
      locator: vi.fn().mockImplementation((selector: string) => {
        if (typeof selector === 'string' && selector.includes('New project')) {
          return {
            first: () => ({
              isVisible: vi.fn().mockResolvedValue(true),
              click: vi.fn().mockImplementation(async () => {
                clicked = true;
                mockClick();
              }),
            }),
          };
        }
        return { first: () => ({ isVisible: vi.fn().mockResolvedValue(false) }) };
      }),
    } as unknown as Page;

    vi.spyOn(FlowImageGenerator as any, 'findInputAcrossFrames').mockResolvedValue({ element: {}, frame: {} });

    const result = await FlowImageGenerator.enterCreationWorkspace(mockPage);

    expect(mockClick).toHaveBeenCalled();
    expect(result).toBe('https://labs.google/fx/tools/flow/project/new-456');
  });

  it('throws (rather than guessing) when "New project" never appears on the landing page', async () => {
    // Advance the clock 5s per Date.now() call so the 30s poll exits promptly.
    let clock = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => (clock += 5000));

    const mockPage = {
      waitForTimeout: vi.fn().mockResolvedValue(undefined),
      title: vi.fn().mockResolvedValue('Google Flow'),
      frames: () => [],
      url: vi.fn().mockReturnValue('https://labs.google/fx/tools/flow'),
      locator: vi.fn().mockReturnValue({ first: () => ({ isVisible: vi.fn().mockResolvedValue(false) }) }),
    } as unknown as Page;

    await expect(FlowImageGenerator.enterCreationWorkspace(mockPage)).rejects.toThrow(/Could not find a "New project" control/);
  });

  it('throws instead of falling back to "New project" when a supplied workspace URL fails to resolve', async () => {
    const newProjectClick = vi.fn();
    const mockPage = {
      goto: vi.fn().mockResolvedValue(null),
      waitForTimeout: vi.fn(),
      url: vi.fn().mockReturnValue('https://labs.google/fx/tools/image-fx/project/broken-123'),
      frames: () => [],
      locator: vi.fn().mockImplementation((selector: string) => {
        if (typeof selector === 'string' && selector.toLowerCase().includes('new project')) {
          return { first: () => ({ isVisible: vi.fn().mockResolvedValue(true), click: newProjectClick }) };
        }
        return { first: () => ({ isVisible: vi.fn().mockResolvedValue(false) }) };
      }),
    } as unknown as Page;

    vi.spyOn(FlowImageGenerator as any, 'findInputAcrossFrames').mockResolvedValue(null);

    await expect(
      FlowImageGenerator.enterCreationWorkspace(mockPage, 'https://labs.google/fx/tools/image-fx/project/broken-123')
    ).rejects.toThrow(/Aborting to prevent silent fallback/);
    expect(newProjectClick).not.toHaveBeenCalled();
  });
});
