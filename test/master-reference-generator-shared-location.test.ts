import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { buildSampleStory, buildCottageExterior } from './fixtures/sample-story.js';
import { PROJECT_STATE_SCHEMA_VERSION } from '../src/pipeline/project-state.js';
import { computeCharacterHash, computeLocationHash } from '../src/pipeline/dependency.js';

// Same sentinel pattern as master-reference-generator.test.ts / scene-pipeline.test.ts:
// any code path that reaches for a browser throws this, so a test can assert
// "it never needed Flow" without launching Chromium.
vi.mock('../src/pipeline/browser-session.js', () => ({
  ensureBrowserSession: vi.fn(async () => {
    throw new Error('__BROWSER_SESSION_OPENED__');
  }),
  resetWorkspaceForNext: vi.fn(async () => {}),
}));

import { MasterReferenceGenerator } from '../src/pipeline/master-reference-generator.js';
import { SharedLocationLibrary } from '../src/storage/shared-location-library.js';

const tmpRoot = path.resolve(__dirname, '../.test-master-reference-shared-location-tmp');
const projectsDir = path.join(tmpRoot, 'projects');
const sharedLocDir = path.join(tmpRoot, 'shared-locations');
const PROJECT_ID = 'proj';

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6360000002000100' + '0000ffff03000006000557bfabd40000000049454e44ae426082',
  'hex'
);

function writePng(p: string) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, TINY_PNG);
}

/**
 * Sets up a project whose exterior location (loc_cottage_exterior) is a
 * shared/recurring location, with everything ELSE (grandmother, Hana, and
 * the interior location) already GENERATED and valid — so the only work
 * `generate()` has left is the shared-location sync, which must never touch
 * a browser.
 */
function setupProject(): void {
  const story = buildSampleStory({ id: PROJECT_ID });
  const projDir = path.join(projectsDir, PROJECT_ID);
  fs.mkdirSync(path.join(projDir, 'characters'), { recursive: true });
  fs.mkdirSync(path.join(projDir, 'locations'), { recursive: true });
  fs.writeFileSync(path.join(projDir, 'story.json'), JSON.stringify(story, null, 2));

  const grandmotherImg = path.join(projDir, 'characters', 'char_grandmother.png');
  const hanaImg = path.join(projDir, 'characters', 'char_hana.png');
  const intImg = path.join(projDir, 'locations', 'loc_cottage_interior.png');
  writePng(grandmotherImg);
  writePng(hanaImg);
  writePng(intImg);

  const now = new Date().toISOString();
  fs.writeFileSync(
    path.join(projDir, 'pipeline-state.json'),
    JSON.stringify(
      {
        schemaVersion: PROJECT_STATE_SCHEMA_VERSION,
        projectId: PROJECT_ID,
        createdAt: now,
        updatedAt: now,
        characters: {
          char_grandmother: {
            status: 'GENERATED',
            definitionHash: computeCharacterHash(story.characters.find((c) => c.id === 'char_grandmother')!),
            referenceImagePath: 'characters/char_grandmother.png',
            referenceHash: 'x',
          },
          char_hana: {
            status: 'GENERATED',
            definitionHash: computeCharacterHash(story.characters.find((c) => c.id === 'char_hana')!),
            referenceImagePath: 'characters/char_hana.png',
            referenceHash: 'y',
          },
        },
        locations: {
          loc_cottage_interior: {
            status: 'GENERATED',
            definitionHash: computeLocationHash(story.locations.find((l) => l.id === 'loc_cottage_interior')!),
            referenceImagePath: 'locations/loc_cottage_interior.png',
            referenceHash: 'z',
          },
        },
        scenes: {},
      },
      null,
      2
    )
  );
}

function seedSharedLibrary(): void {
  const lib = new SharedLocationLibrary(sharedLocDir);
  const srcImg = path.join(tmpRoot, 'source-exterior.png');
  writePng(srcImg);
  lib.save(buildCottageExterior(), srcImg);
}

describe('MasterReferenceGenerator — shared/recurring location sync (no real browser)', () => {
  beforeEach(() => {
    if (fs.existsSync(tmpRoot)) fs.rmSync(tmpRoot, { recursive: true, force: true });
    fs.mkdirSync(tmpRoot, { recursive: true });
    vi.clearAllMocks();
  });

  afterEach(() => {
    if (fs.existsSync(tmpRoot)) fs.rmSync(tmpRoot, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('syncSharedLocations() copies the shared reference locally and marks it GENERATED', () => {
    setupProject();
    seedSharedLibrary();
    const generator = new MasterReferenceGenerator({ projectId: PROJECT_ID, projectsDir, sharedLocationsDir: sharedLocDir });

    const results = generator.syncSharedLocations();
    expect(results).toEqual([{ id: 'loc_cottage_exterior', name: "Grandmother's Countryside Cottage (Exterior)", status: 'SYNCED' }]);

    const copiedPath = path.join(projectsDir, PROJECT_ID, 'locations', 'loc_cottage_exterior.png');
    expect(fs.existsSync(copiedPath)).toBe(true);
    expect(fs.readFileSync(copiedPath)).toEqual(TINY_PNG);
  });

  it('is idempotent — a second sync reports UP_TO_DATE', () => {
    setupProject();
    seedSharedLibrary();
    const generator = new MasterReferenceGenerator({ projectId: PROJECT_ID, projectsDir, sharedLocationsDir: sharedLocDir });

    expect(generator.syncSharedLocations().map((r) => r.status)).toEqual(['SYNCED']);
    expect(generator.syncSharedLocations().map((r) => r.status)).toEqual(['UP_TO_DATE']);
  });

  it('generate() resolves a fully-shared-plus-already-generated project WITHOUT opening a browser', async () => {
    setupProject();
    seedSharedLibrary();
    const generator = new MasterReferenceGenerator({ projectId: PROJECT_ID, projectsDir, sharedLocationsDir: sharedLocDir });

    const result = await generator.generate();
    expect(result.success).toBe(true);
    expect(result.items.find((i) => i.id === 'loc_cottage_exterior')?.status).toBe('GENERATED');
  });

  it('planReferences() never lists a shared location as pending OR skipped, even with force', () => {
    setupProject();
    seedSharedLibrary();
    const generator = new MasterReferenceGenerator({ projectId: PROJECT_ID, projectsDir, sharedLocationsDir: sharedLocDir });

    const plan = generator.planReferences(undefined, true); // force: true
    const allIds = [...plan.pending.map((t) => t.id), ...plan.skipped.map((t) => t.id)];
    expect(allIds).not.toContain('loc_cottage_exterior');
  });

  it('a location with no matching shared-library entry is left to the normal Flow-generation path (still requests a browser)', async () => {
    setupProject(); // no seedSharedLibrary() — loc_cottage_exterior has no shared entry
    const generator = new MasterReferenceGenerator({ projectId: PROJECT_ID, projectsDir, sharedLocationsDir: sharedLocDir });

    await expect(generator.generate()).rejects.toThrow('__BROWSER_SESSION_OPENED__');
  });
});
