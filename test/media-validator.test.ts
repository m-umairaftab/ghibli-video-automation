import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { MediaValidator } from '../src/pipeline/validator.js';

describe('MediaValidator.validateImage', () => {
  const tmpDir = path.resolve(__dirname, '../.test-media-validator-tmp');

  afterEach(() => {
    if (fs.existsSync(tmpDir)) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const writeFixture = (name: string, bytes: Buffer) => {
    fs.mkdirSync(tmpDir, { recursive: true });
    const p = path.join(tmpDir, name);
    fs.writeFileSync(p, bytes);
    return p;
  };

  it('accepts a valid PNG header', () => {
    const p = writeFixture('a.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]));
    expect(MediaValidator.validateImage(p)).toMatchObject({ valid: true, format: 'png' });
  });

  it('accepts a valid JPEG header', () => {
    const p = writeFixture('a.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]));
    expect(MediaValidator.validateImage(p)).toMatchObject({ valid: true, format: 'jpeg' });
  });

  it('accepts a valid WebP header — regression: the WEBP fourCC sits at offset 8-12, ' +
    'but the check used to only read the first 8 bytes and could never match it', () => {
    // RIFF <4-byte size> WEBP
    const bytes = Buffer.concat([Buffer.from('RIFF', 'ascii'), Buffer.from([0x00, 0x01, 0x02, 0x03]), Buffer.from('WEBP', 'ascii')]);
    const p = writeFixture('a.webp', bytes);
    expect(MediaValidator.validateImage(p)).toMatchObject({ valid: true, format: 'webp' });
  });

  it('rejects a file with no recognizable image header', () => {
    const p = writeFixture('a.txt', Buffer.from('not an image, just text'));
    const result = MediaValidator.validateImage(p);
    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/does not have a recognizable image format header/);
  });

  it('rejects an empty file', () => {
    const p = writeFixture('empty.png', Buffer.alloc(0));
    const result = MediaValidator.validateImage(p);
    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/empty/);
  });

  it('rejects a missing file', () => {
    const result = MediaValidator.validateImage(path.join(tmpDir, 'does-not-exist.png'));
    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/does not exist/);
  });
});
