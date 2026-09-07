import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { SharedCharacterLibrary } from '../src/storage/shared-character-library.js';
import { buildGrandmother } from './fixtures/sample-story.js';

const tmpRoot = path.resolve(__dirname, '../.test-shared-characters-tmp');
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

describe('SharedCharacterLibrary', () => {
  let libDir: string;

  beforeEach(() => {
    if (fs.existsSync(tmpRoot)) fs.rmSync(tmpRoot, { recursive: true, force: true });
    fs.mkdirSync(tmpRoot, { recursive: true });
    libDir = path.join(tmpRoot, 'shared-characters');
    writeFixturePng();
  });

  afterEach(() => {
    if (fs.existsSync(tmpRoot)) fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('reports no entries on a fresh/empty library', () => {
    const lib = new SharedCharacterLibrary(libDir);
    expect(lib.has('char_dad')).toBe(false);
    expect(lib.list()).toEqual([]);
  });

  it('save() writes character.json + reference.png, then has()/list()/getDefinition() see it', () => {
    const lib = new SharedCharacterLibrary(libDir);
    const character = { ...buildGrandmother(), id: 'char_dad', name: 'Dad' };
    lib.save(character, FIXTURE_IMAGE);

    expect(lib.has('char_dad')).toBe(true);
    expect(lib.list()).toEqual(['char_dad']);
    expect(fs.existsSync(lib.referenceImagePath('char_dad'))).toBe(true);
    expect(lib.getDefinition('char_dad').name).toBe('Dad');
  });

  it('save() refuses to overwrite an existing entry without force', () => {
    const lib = new SharedCharacterLibrary(libDir);
    const character = { ...buildGrandmother(), id: 'char_dad' };
    lib.save(character, FIXTURE_IMAGE);
    expect(() => lib.save({ ...character, name: 'Different Look' }, FIXTURE_IMAGE)).toThrow(/already exists/);
  });

  it('save() overwrites when force is true', () => {
    const lib = new SharedCharacterLibrary(libDir);
    const character = { ...buildGrandmother(), id: 'char_dad', name: 'Dad' };
    lib.save(character, FIXTURE_IMAGE);
    lib.save({ ...character, name: 'Dad v2' }, FIXTURE_IMAGE, true);
    expect(lib.getDefinition('char_dad').name).toBe('Dad v2');
  });

  it('getDefinition() throws a clear error for an unknown id', () => {
    const lib = new SharedCharacterLibrary(libDir);
    expect(() => lib.getDefinition('char_nobody')).toThrow(/No shared-character definition/);
  });
});
