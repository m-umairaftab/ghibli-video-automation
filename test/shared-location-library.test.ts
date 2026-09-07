import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { SharedLocationLibrary } from '../src/storage/shared-location-library.js';
import { buildCottageExterior } from './fixtures/sample-story.js';

const tmpRoot = path.resolve(__dirname, '../.test-shared-locations-tmp');
const FIXTURE_IMAGE = path.join(tmpRoot, 'sample-reference.png');

function writeFixturePng(): string {
  // Smallest valid 1x1 PNG — same trick used by other tests that need a
  // real (but tiny) image file for MediaValidator to accept.
  const png = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6360000002000100' + '0000ffff03000006000557bfabd40000000049454e44ae426082',
    'hex'
  );
  fs.mkdirSync(path.dirname(FIXTURE_IMAGE), { recursive: true });
  fs.writeFileSync(FIXTURE_IMAGE, png);
  return FIXTURE_IMAGE;
}

describe('SharedLocationLibrary', () => {
  let libDir: string;

  beforeEach(() => {
    if (fs.existsSync(tmpRoot)) fs.rmSync(tmpRoot, { recursive: true, force: true });
    fs.mkdirSync(tmpRoot, { recursive: true });
    libDir = path.join(tmpRoot, 'shared-locations');
    writeFixturePng();
  });

  afterEach(() => {
    if (fs.existsSync(tmpRoot)) fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('reports no entries on a fresh/empty library', () => {
    const lib = new SharedLocationLibrary(libDir);
    expect(lib.has('loc_house_exterior')).toBe(false);
    expect(lib.list()).toEqual([]);
  });

  it('save() writes location.json + reference.png, then has()/list()/getDefinition() see it', () => {
    const lib = new SharedLocationLibrary(libDir);
    const location = { ...buildCottageExterior(), id: 'loc_house_exterior', name: 'Family House Exterior' };
    lib.save(location, FIXTURE_IMAGE);

    expect(lib.has('loc_house_exterior')).toBe(true);
    expect(lib.list()).toEqual(['loc_house_exterior']);
    expect(fs.existsSync(lib.referenceImagePath('loc_house_exterior'))).toBe(true);
    expect(lib.getDefinition('loc_house_exterior').name).toBe('Family House Exterior');
  });

  it('save() refuses to overwrite an existing entry without force', () => {
    const lib = new SharedLocationLibrary(libDir);
    const location = { ...buildCottageExterior(), id: 'loc_house_exterior' };
    lib.save(location, FIXTURE_IMAGE);
    expect(() => lib.save({ ...location, name: 'Different Look' }, FIXTURE_IMAGE)).toThrow(/already exists/);
  });

  it('save() overwrites when force is true', () => {
    const lib = new SharedLocationLibrary(libDir);
    const location = { ...buildCottageExterior(), id: 'loc_house_exterior', name: 'House v1' };
    lib.save(location, FIXTURE_IMAGE);
    lib.save({ ...location, name: 'House v2' }, FIXTURE_IMAGE, true);
    expect(lib.getDefinition('loc_house_exterior').name).toBe('House v2');
  });

  it('getDefinition() throws a clear error for an unknown id', () => {
    const lib = new SharedLocationLibrary(libDir);
    expect(() => lib.getDefinition('loc_nowhere')).toThrow(/No shared-location definition/);
  });
});
