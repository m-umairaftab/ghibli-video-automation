import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { buildSampleStory } from './fixtures/sample-story.js';
import { PROJECT_STATE_SCHEMA_VERSION } from '../src/pipeline/project-state.js';

// Same sentinel pattern as scene-pipeline.test.ts: any code path that reaches
// for a browser throws this, so a test can assert "it tried to open Google
// Flow" without launching Chromium.
vi.mock('../src/pipeline/browser-session.js', () => ({
  ensureBrowserSession: vi.fn(async () => {
    throw new Error('__BROWSER_SESSION_OPENED__');
  }),
  resetWorkspaceForNext: vi.fn(async () => {}),
}));

import { MasterReferenceGenerator } from '../src/pipeline/master-reference-generator.js';

const tmpRoot = path.resolve(__dirname, '../.test-master-reference-tmp');
const PROJECT_ID = 'proj';

function setupProject(overrides: { minorAge?: boolean } = {}): void {
  const story = buildSampleStory({ id: PROJECT_ID });
  const characters = overrides.minorAge
    ? story.characters.map((c) => (c.id === 'char_hana' ? { ...c, appearance: { ...c.appearance, age: '10 years old' } } : c))
    : story.characters;

  const projDir = path.join(tmpRoot, PROJECT_ID);
  fs.mkdirSync(path.join(projDir, 'characters'), { recursive: true });
  fs.mkdirSync(path.join(projDir, 'locations'), { recursive: true });
  fs.writeFileSync(path.join(projDir, 'story.json'), JSON.stringify({ ...story, characters }, null, 2));

  const now = new Date().toISOString();
  fs.writeFileSync(
    path.join(projDir, 'pipeline-state.json'),
    JSON.stringify(
      {
        schemaVersion: PROJECT_STATE_SCHEMA_VERSION,
        projectId: PROJECT_ID,
        createdAt: now,
        updatedAt: now,
        characters: {},
        locations: {},
        scenes: {},
      },
      null,
      2
    )
  );
}

describe('MasterReferenceGenerator — content-safety gate (no real browser)', () => {
  beforeEach(() => {
    if (fs.existsSync(tmpRoot)) fs.rmSync(tmpRoot, { recursive: true, force: true });
    fs.mkdirSync(tmpRoot, { recursive: true });
    vi.clearAllMocks();
  });

  afterEach(() => {
    if (fs.existsSync(tmpRoot)) fs.rmSync(tmpRoot, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('hard-stops before opening a browser when story.json has a lint error (minor-coded character)', async () => {
    setupProject({ minorAge: true });
    const generator = new MasterReferenceGenerator({ projectId: PROJECT_ID, projectsDir: tmpRoot });
    await expect(generator.generate()).rejects.toThrow(/under 18/);
  });

  it('proceeds past the lint gate to request a browser once the story is clean', async () => {
    setupProject({ minorAge: false });
    const generator = new MasterReferenceGenerator({ projectId: PROJECT_ID, projectsDir: tmpRoot });
    // Nothing generated yet => there's pending work => it reaches for a browser => sentinel throws.
    await expect(generator.generate()).rejects.toThrow('__BROWSER_SESSION_OPENED__');
  });
});
