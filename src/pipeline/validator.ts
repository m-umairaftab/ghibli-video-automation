import * as fs from 'fs';
import * as crypto from 'crypto';
import { execSync } from 'child_process';

export interface ImageValidationResult {
  valid: boolean;
  sizeBytes: number;
  format?: string;
  error?: string;
}

export interface VideoValidationResult {
  valid: boolean;
  sizeBytes: number;
  durationSeconds?: number;
  width?: number;
  height?: number;
  codec?: string;
  fps?: number;
  error?: string;
}

export class MediaValidator {
  /**
   * Validates that an image file exists, is non-empty, and has valid PNG/JPEG/WebP header magic bytes.
   */
  public static validateImage(imagePath: string): ImageValidationResult {
    if (!fs.existsSync(imagePath)) {
      return { valid: false, sizeBytes: 0, error: `Image file does not exist: ${imagePath}` };
    }

    const stats = fs.statSync(imagePath);
    if (stats.size === 0) {
      return { valid: false, sizeBytes: 0, error: `Image file is empty (0 bytes): ${imagePath}` };
    }

    try {
      // 12 bytes, not 8: WebP's "WEBP" fourCC sits at offset 8-12, after the
      // 4-byte "RIFF" tag and a 4-byte file-size field — an 8-byte buffer
      // can never contain it, so that check could never pass.
      const buffer = Buffer.alloc(12);
      const fd = fs.openSync(imagePath, 'r');
      fs.readSync(fd, buffer, 0, 12, 0);
      fs.closeSync(fd);

      // Check PNG magic bytes: 89 50 4E 47 0D 0A 1A 0A
      const isPng =
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47 &&
        buffer[4] === 0x0d &&
        buffer[5] === 0x0a &&
        buffer[6] === 0x1a &&
        buffer[7] === 0x0a;

      // Check JPEG magic bytes: FF D8 FF
      const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;

      // Check WebP magic bytes: RIFF .... WEBP
      const isWebp =
        buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';

      if (!isPng && !isJpeg && !isWebp) {
        return {
          valid: false,
          sizeBytes: stats.size,
          error: `File does not have a recognizable image format header: ${imagePath}`,
        };
      }

      return {
        valid: true,
        sizeBytes: stats.size,
        format: isPng ? 'png' : isJpeg ? 'jpeg' : 'webp',
      };
    } catch (err: any) {
      return {
        valid: false,
        sizeBytes: stats.size,
        error: `Failed to read image header: ${err.message}`,
      };
    }
  }

  /**
   * Validates that a video file exists, is non-empty, is a valid MP4 container,
   * contains a valid video stream, and has duration within acceptable bounds (default 8s - 12s).
   */
  public static validateVideo(
    videoPath: string,
    expectedDuration = 10,
    tolerance = 2.0
  ): VideoValidationResult {
    if (!fs.existsSync(videoPath)) {
      return { valid: false, sizeBytes: 0, error: `Video file does not exist: ${videoPath}` };
    }

    const stats = fs.statSync(videoPath);
    if (stats.size === 0) {
      return { valid: false, sizeBytes: 0, error: `Video file is empty (0 bytes): ${videoPath}` };
    }

    // Probe with ffprobe
    try {
      const probeCmd = `ffprobe -v error -show_entries format=duration,size,bit_rate -show_entries stream=codec_type,codec_name,width,height,r_frame_rate -of json "${videoPath}"`;
      const stdout = execSync(probeCmd, { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] });
      const probeData = JSON.parse(stdout);

      const format = probeData.format;
      const streams = probeData.streams || [];
      const videoStream = streams.find((s: any) => s.codec_type === 'video');

      if (!videoStream) {
        return {
          valid: false,
          sizeBytes: stats.size,
          error: `No video stream found in media container: ${videoPath}`,
        };
      }

      const duration = parseFloat(format?.duration || videoStream?.duration || '0');
      if (isNaN(duration) || duration <= 0) {
        return {
          valid: false,
          sizeBytes: stats.size,
          error: `Invalid video duration detected (${duration}s): ${videoPath}`,
        };
      }

      const minDuration = expectedDuration - tolerance;
      const maxDuration = expectedDuration + tolerance;

      if (duration < minDuration || duration > maxDuration) {
        return {
          valid: false,
          sizeBytes: stats.size,
          durationSeconds: duration,
          width: videoStream.width,
          height: videoStream.height,
          codec: videoStream.codec_name,
          error: `Video duration ${duration.toFixed(2)}s outside acceptable range [${minDuration}s - ${maxDuration}s]`,
        };
      }

      // Calculate approximate fps
      let fps = 24;
      if (videoStream.r_frame_rate) {
        const [num, den] = videoStream.r_frame_rate.split('/').map(Number);
        if (den && den > 0) fps = Math.round(num / den);
      }

      return {
        valid: true,
        sizeBytes: stats.size,
        durationSeconds: duration,
        width: videoStream.width,
        height: videoStream.height,
        codec: videoStream.codec_name,
        fps,
      };
    } catch (err: any) {
      return {
        valid: false,
        sizeBytes: stats.size,
        error: `ffprobe verification failed: ${err.message}`,
      };
    }
  }

  /**
   * Validates that a generated asset does not duplicate any input reference files by SHA-256 hash.
   */
  public static validateNonDuplicate(assetPath: string, referencePaths: string[]): { valid: boolean; error?: string } {
    if (!fs.existsSync(assetPath)) {
      return { valid: false, error: `Asset does not exist on disk: ${assetPath}` };
    }
    const assetHash = crypto.createHash('sha256').update(fs.readFileSync(assetPath)).digest('hex');

    for (const ref of referencePaths) {
      if (fs.existsSync(ref)) {
        const refHash = crypto.createHash('sha256').update(fs.readFileSync(ref)).digest('hex');
        if (refHash === assetHash) {
          return {
            valid: false,
            error: `Generated asset hash (${assetHash.slice(0, 8)}) is identical to input reference: ${ref}`,
          };
        }
      }
    }
    return { valid: true };
  }
}
