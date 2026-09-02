import { describe, it, expect, vi, afterEach } from 'vitest';
import { FlowImageGenerator } from '../src/flow/image-generator.js';
import { Page } from 'playwright';

describe('Flow Workspace Persistence', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('navigates directly to flowWorkspaceUrl if provided and returns it', async () => {
    const mockPage = {
      goto: vi.fn().mockResolvedValue(null),
      waitForTimeout: vi.fn(),
      url: vi.fn().mockReturnValue('https://labs.google/fx/tools/image-fx/project/123'),
      frames: () => [],
      locator: vi.fn().mockReturnValue({ first: vi.fn().mockReturnValue({ isVisible: vi.fn().mockResolvedValue(false) }) })
    } as unknown as Page;

    vi.spyOn(FlowImageGenerator as any, 'findInputAcrossFrames').mockResolvedValue(true);

    const result = await FlowImageGenerator.enterCreationWorkspace(mockPage, 'https://labs.google/fx/tools/image-fx/project/123');
    
    expect(mockPage.goto).toHaveBeenCalledWith('https://labs.google/fx/tools/image-fx/project/123', expect.any(Object));
    expect(result).toBe('https://labs.google/fx/tools/image-fx/project/123');
  });

  it('clicks New project if no flowWorkspaceUrl is provided', async () => {
    const mockClick = vi.fn();
    const mockPage = {
      waitForTimeout: vi.fn(),
      waitForLoadState: vi.fn().mockResolvedValue(null),
      waitForURL: vi.fn().mockResolvedValue(null),
      title: vi.fn().mockResolvedValue("Google Flow"),
      url: vi.fn().mockReturnValue('https://labs.google/fx/tools/image-fx/project/new-456'),
      locator: vi.fn().mockImplementation((selector: string) => {
        if (selector.includes('New project')) {
          return { first: () => ({ isVisible: vi.fn().mockResolvedValue(true), click: mockClick }) };
        }
        return { first: () => ({ isVisible: vi.fn().mockResolvedValue(false) }) };
      })
    } as unknown as Page;

    const result = await FlowImageGenerator.enterCreationWorkspace(mockPage);

    expect(mockClick).toHaveBeenCalled();
    expect(result).toBe('https://labs.google/fx/tools/image-fx/project/new-456');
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
