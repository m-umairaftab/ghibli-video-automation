/**
 * The only place in the compose pipeline that shells out. Everything else
 * (filtergraph.ts, composition.ts) is pure. No browser, no Flow, no network —
 * this is a local `ffmpeg` / `ffprobe` join of already-generated clips and
 * costs zero generation credits.
 */
import * as fs from 'fs';
import * as crypto from 'crypto';
import { execFileSync, spawnSync } from 'child_process';
import type { LoudnessMeasurement } from './filtergraph.js';

export type { LoudnessMeasurement };

export interface MediaProbe {
  durationSeconds: number;
  hasAudio: boolean;
  width: number;
  height: number;
  fps: number;
}

let ffmpegAvailableCache: boolean | undefined;

/** Whether `ffmpeg` and `ffprobe` are both callable. Compose can do nothing without them. Memoised per process. */
export function ffmpegAvailable(): boolean {
  if (ffmpegAvailableCache !== undefined) return ffmpegAvailableCache;
  ffmpegAvailableCache = true;
  for (const bin of ['ffmpeg', 'ffprobe']) {
    const r = spawnSync(bin, ['-version'], { stdio: 'ignore' });
    if (r.error || r.status !== 0) ffmpegAvailableCache = false;
  }
  return ffmpegAvailableCache;
}

export function sha256File(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

/** Lean probe — duration, audio-presence, and video geometry. Returns undefined if the file is unreadable. */
export function probeMedia(filePath: string): MediaProbe | undefined {
  if (!fs.existsSync(filePath) || fs.statSync(filePath).size === 0) return undefined;
  try {
    const stdout = execFileSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-show_entries',
        'stream=codec_type,width,height,r_frame_rate',
        '-of',
        'json',
        filePath,
      ],
      { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] }
    );
    const data = JSON.parse(stdout);
    const streams: any[] = data.streams || [];
    const video = streams.find((s) => s.codec_type === 'video');
    const hasAudio = streams.some((s) => s.codec_type === 'audio');
    const durationSeconds = parseFloat(data.format?.duration ?? '0');
    if (!video || isNaN(durationSeconds) || durationSeconds <= 0) return undefined;

    let fps = 0;
    if (typeof video.r_frame_rate === 'string' && video.r_frame_rate.includes('/')) {
      const [n, d] = video.r_frame_rate.split('/').map(Number);
      if (d > 0) fps = Math.round(n / d);
    }
    return {
      durationSeconds,
      hasAudio,
      width: Number(video.width) || 0,
      height: Number(video.height) || 0,
      fps,
    };
  } catch {
    return undefined;
  }
}

/** Analysis-only loudnorm pass over one clip's audio. Returns undefined if it can't be measured. */
export function measureLoudness(
  filePath: string,
  target: { I: number; TP: number; LRA: number }
): LoudnessMeasurement | undefined {
  const r = spawnSync(
    'ffmpeg',
    [
      '-hide_banner',
      '-i',
      filePath,
      '-af',
      `loudnorm=I=${target.I}:TP=${target.TP}:LRA=${target.LRA}:print_format=json`,
      '-f',
      'null',
      '-',
    ],
    { encoding: 'utf-8', timeout: 5 * 60 * 1000, maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'ignore', 'pipe'] }
  );
  if (r.error) return undefined;
  const stderr = (r.stderr || '').toString();
  // loudnorm prints its JSON as the last {...} block on stderr.
  const start = stderr.lastIndexOf('{');
  const end = stderr.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) return undefined;
  try {
    const j = JSON.parse(stderr.slice(start, end + 1));
    for (const k of ['input_i', 'input_tp', 'input_lra', 'input_thresh', 'target_offset']) {
      if (j[k] === undefined) return undefined;
    }
    return {
      measured_I: String(j.input_i),
      measured_TP: String(j.input_tp),
      measured_LRA: String(j.input_lra),
      measured_thresh: String(j.input_thresh),
      offset: String(j.target_offset),
    };
  } catch {
    return undefined;
  }
}

export interface FfmpegResult {
  ok: boolean;
  /** Tail of stderr — ffmpeg writes progress + errors there. */
  stderrTail: string;
}

/** Run `ffmpeg` with an already-built argv (see filtergraph.buildComposeFfmpegArgs). Synchronous. */
export function runFfmpeg(args: string[], opts: { cwd?: string; timeoutMs?: number } = {}): FfmpegResult {
  const r = spawnSync('ffmpeg', args, {
    cwd: opts.cwd,
    encoding: 'utf-8',
    timeout: opts.timeoutMs ?? 20 * 60 * 1000,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stderr = (r.stderr || '').toString();
  const stderrTail = stderr.split('\n').slice(-25).join('\n').trim();
  if (r.error) {
    return { ok: false, stderrTail: `${(r.error as Error).message}\n${stderrTail}`.trim() };
  }
  return { ok: r.status === 0, stderrTail };
}
