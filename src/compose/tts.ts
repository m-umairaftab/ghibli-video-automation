/**
 * Local, free text-to-speech for scene dialogue via macOS `say`. No paid API,
 * no network. `say` writes an AIFF; the compose filter-graph resamples it to
 * 48 kHz stereo itself, so no post-conversion is needed here. If `say` isn't
 * available the caller degrades gracefully — dialogue is left out of the mix,
 * nothing fails.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';

let ttsAvailableCache: boolean | undefined;

/** Whether macOS `say` is callable and actually produces audio. Memoised per process. */
export function ttsAvailable(): boolean {
  if (ttsAvailableCache !== undefined) return ttsAvailableCache;
  const probe = path.join(os.tmpdir(), `ghibli-tts-probe-${process.pid}.aiff`);
  try {
    const r = spawnSync('say', ['-o', probe, 'test'], { stdio: 'ignore', timeout: 15_000 });
    ttsAvailableCache = !r.error && r.status === 0 && fs.existsSync(probe) && fs.statSync(probe).size > 0;
  } catch {
    ttsAvailableCache = false;
  } finally {
    if (fs.existsSync(probe)) fs.unlinkSync(probe);
  }
  return ttsAvailableCache;
}

/**
 * Synthesise `text` to an AIFF at `outPath` (which should end in `.aiff`).
 * Returns true on success. Never throws.
 */
export function synthesizeSpeech(text: string, outPath: string, voice?: string): boolean {
  const dir = path.dirname(outPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  if (fs.existsSync(outPath)) fs.unlinkSync(outPath);

  const args = ['-o', outPath];
  if (voice) args.push('-v', voice);
  args.push(text);

  const r = spawnSync('say', args, { stdio: 'ignore', timeout: 60_000 });
  if (r.error || r.status !== 0 || !fs.existsSync(outPath) || fs.statSync(outPath).size === 0) {
    if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
    return false;
  }
  return true;
}
