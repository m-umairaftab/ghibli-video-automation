/**
 * Pure FFmpeg filter-graph construction for the final-film assembly. No
 * filesystem, no process spawning, no probing — every input here is plain data
 * so the whole module is trivially unit-testable. `FilmComposer` (composer.ts)
 * does the probing, the loudness/TTS passes, and the actual `ffmpeg` call.
 *
 * Per scene clip:  scale/pad → setsar → fps → yuv420p → (grade) → (grain).
 * Audio per clip:  resample → (loudnorm, one- or two-pass) → (mix in this
 * scene's synthesised dialogue at its offset). Then the clips are joined with a
 * crossfade / dip-to-black / hard cut; the joined stream gets a fade from/to
 * black at the ends; and an optional music bed is mixed under everything
 * (side-chain-ducked beneath the scene audio when asked).
 */

/** First-pass EBU R128 measurement for a two-pass `loudnorm` (see ffmpeg-runner.measureLoudness). */
export interface LoudnessMeasurement {
  measured_I: string;
  measured_TP: string;
  measured_LRA: string;
  measured_thresh: string;
  offset: string;
}

/** One synthesised dialogue line already assigned an ffmpeg `-i` index. */
export interface GraphDialogue {
  inputIndex: number;
  offsetSeconds: number;
  gainDb: number;
}

/** Index-addressed inputs for `buildFilterComplex` (the pure graph concern). */
export interface GraphClip {
  path: string;
  durationSeconds: number;
  hasAudio: boolean;
  loudness?: LoudnessMeasurement;
  /** This scene's synthesised dialogue lines (local `say` fallback only) — usually empty, since Flow-voiced dialogue is already inside the clip's own audio. */
  dialogue: GraphDialogue[];
  /** This scene's one-off sfx/music cues (Scene.sfx) — real audio files, never synthesised. Same shape and mixing mechanism as `dialogue`. */
  sfx: GraphDialogue[];
}

export interface GraphMusic {
  /** ffmpeg `-i` index of the music file. */
  inputIndex: number;
  gainDb: number;
  duck: boolean;
  fadeSeconds: number;
}

export interface GraphExtras {
  music?: GraphMusic;
}

/** Path-addressed inputs for `buildComposeFfmpegArgs` (it assigns the `-i` indices). */
export interface ComposeClipInput {
  path: string;
  durationSeconds: number;
  hasAudio: boolean;
  loudness?: LoudnessMeasurement;
  dialogue: { path: string; offsetSeconds: number; gainDb: number }[];
  sfx: { path: string; offsetSeconds: number; gainDb: number }[];
}

export interface ComposeMusicInput {
  path: string;
  gainDb: number;
  duck: boolean;
  fadeSeconds: number;
}

export interface ResolvedComposeConfig {
  transition: 'crossfade' | 'dip-to-black' | 'cut';
  transitionSeconds: number;
  fadeInSeconds: number;
  fadeOutSeconds: number;
  audioNormalize: boolean;
  audioTargetLufs: number;
  audioTwoPass: boolean;
  grade: 'none' | 'ghibli-warm';
  grain: number;
  width: number;
  height: number;
  fps: number;
}

export interface FilterGraph {
  filterComplex: string;
  videoLabel: string;
  audioLabel: string;
}

const AUDIO_RATE = 48000;
const AFMT = `aformat=sample_fmts=fltp:channel_layouts=stereo:sample_rates=${AUDIO_RATE}`;
const LOUDNORM_TP = -1.5;
const LOUDNORM_LRA = 11;

function effectiveTransition(cfg: ResolvedComposeConfig): 'crossfade' | 'dip-to-black' | 'cut' {
  if (cfg.transition === 'cut') return 'cut';
  return cfg.transitionSeconds > 0 ? cfg.transition : 'cut';
}

export function expectedFilmDurationSeconds(
  clips: Pick<GraphClip, 'durationSeconds'>[],
  cfg: ResolvedComposeConfig
): number {
  const sum = clips.reduce((acc, c) => acc + c.durationSeconds, 0);
  if (clips.length < 2) return sum;
  if (effectiveTransition(cfg) === 'cut') return sum;
  return sum - (clips.length - 1) * cfg.transitionSeconds;
}

function num(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 1000) / 1000);
}

function gradeChain(grade: ResolvedComposeConfig['grade']): string {
  if (grade === 'ghibli-warm') {
    return ',eq=contrast=1.04:brightness=0.02:saturation=1.08:gamma=0.98,colorbalance=rm=0.04:bm=-0.04';
  }
  return '';
}

function grainChain(strength: number): string {
  return strength > 0 ? `,noise=alls=${num(strength)}:allf=t+u` : '';
}

function loudnormFilter(cfg: ResolvedComposeConfig, m?: LoudnessMeasurement): string {
  if (!cfg.audioNormalize) return '';
  const base = `loudnorm=I=${num(cfg.audioTargetLufs)}:TP=${LOUDNORM_TP}:LRA=${LOUDNORM_LRA}`;
  if (cfg.audioTwoPass && m) {
    return (
      `,${base}:measured_I=${m.measured_I}:measured_TP=${m.measured_TP}:measured_LRA=${m.measured_LRA}` +
      `:measured_thresh=${m.measured_thresh}:offset=${m.offset}:linear=true`
    );
  }
  return `,${base}`;
}

function videoPreprocess(order: number, cfg: ResolvedComposeConfig): string {
  const { width: w, height: h, fps } = cfg;
  return (
    `[${order}:v]scale=${w}:${h}:force_original_aspect_ratio=decrease,` +
    `pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${fps},format=yuv420p,settb=AVTB` +
    `${gradeChain(cfg.grade)}${grainChain(cfg.grain)}[v${order}]`
  );
}

/**
 * Returns the graph lines for one clip's audio, ending on the label
 * `[a${order}]`. Dialogue (synthesised speech) and sfx (real audio files —
 * a sound effect or a scene-specific music cue) are structurally identical
 * extra layers at this point — both just an input index + a delay + a gain
 * — so they're combined into one `amix` pass rather than two.
 */
function audioPreprocessLines(clip: GraphClip, order: number, cfg: ResolvedComposeConfig): string[] {
  const lines: string[] = [];
  const sceneChain = clip.hasAudio
    ? `[${order}:a]aresample=${AUDIO_RATE}${loudnormFilter(cfg, clip.loudness)},${AFMT}`
    : `anullsrc=r=${AUDIO_RATE}:cl=stereo,atrim=0:${num(clip.durationSeconds)},asetpts=PTS-STARTPTS,${AFMT}`;

  const extraLayers = [...clip.dialogue, ...clip.sfx];

  if (extraLayers.length === 0) {
    lines.push(`${sceneChain}[a${order}]`);
    return lines;
  }

  lines.push(`${sceneChain}[a${order}_s]`);
  const layerLabels: string[] = [`[a${order}_s]`];
  extraLayers.forEach((d, di) => {
    const ms = Math.max(0, Math.round(d.offsetSeconds * 1000));
    const label = `a${order}_x${di}`;
    lines.push(
      `[${d.inputIndex}:a]aresample=${AUDIO_RATE},adelay=${ms}:all=1,volume=${num(d.gainDb)}dB,` +
        `apad=whole_dur=${num(clip.durationSeconds)},atrim=0:${num(clip.durationSeconds)},${AFMT}[${label}]`
    );
    layerLabels.push(`[${label}]`);
  });
  lines.push(`${layerLabels.join('')}amix=inputs=${layerLabels.length}:duration=first:normalize=0[a${order}]`);
  return lines;
}

export function crossfadeOffsets(clips: Pick<GraphClip, 'durationSeconds'>[], transitionSeconds: number): number[] {
  const offsets: number[] = [];
  let timelineEnd = clips[0]?.durationSeconds ?? 0;
  for (let k = 1; k < clips.length; k++) {
    offsets.push(Math.max(0, timelineEnd - transitionSeconds));
    timelineEnd = timelineEnd + clips[k].durationSeconds - transitionSeconds;
  }
  return offsets;
}

export function buildFilterComplex(clips: GraphClip[], cfg: ResolvedComposeConfig, extras: GraphExtras = {}): FilterGraph {
  if (clips.length === 0) throw new Error('buildFilterComplex: at least one clip is required.');

  const trans = effectiveTransition(cfg);
  if (trans !== 'cut' && clips.length > 1) {
    for (const c of clips) {
      if (c.durationSeconds <= cfg.transitionSeconds * 2) {
        throw new Error(
          `Clip "${c.path}" is ${num(c.durationSeconds)}s — too short for a ${num(cfg.transitionSeconds)}s ${cfg.transition}. ` +
            `Use a shorter transitionSeconds or transition:"cut".`
        );
      }
    }
  }

  const lines: string[] = [];
  clips.forEach((clip, i) => {
    lines.push(videoPreprocess(i, cfg));
    lines.push(...audioPreprocessLines(clip, i, cfg));
  });

  let joinedV = '[v0]';
  let joinedA = '[a0]';

  if (clips.length > 1) {
    if (trans === 'cut') {
      lines.push(`${clips.map((_, i) => `[v${i}]`).join('')}concat=n=${clips.length}:v=1:a=0[vjoin]`);
      lines.push(`${clips.map((_, i) => `[a${i}]`).join('')}concat=n=${clips.length}:v=0:a=1[ajoin]`);
    } else {
      const xtype = trans === 'dip-to-black' ? 'fadeblack' : 'fade';
      const offsets = crossfadeOffsets(clips, cfg.transitionSeconds);
      let vPrev = '[v0]';
      let aPrev = '[a0]';
      for (let k = 1; k < clips.length; k++) {
        const last = k === clips.length - 1;
        const vOut = last ? '[vjoin]' : `[vx${k}]`;
        const aOut = last ? '[ajoin]' : `[ax${k}]`;
        lines.push(
          `${vPrev}[v${k}]xfade=transition=${xtype}:duration=${num(cfg.transitionSeconds)}:offset=${num(offsets[k - 1])}${vOut}`
        );
        lines.push(`${aPrev}[a${k}]acrossfade=d=${num(cfg.transitionSeconds)}:c1=tri:c2=tri${aOut}`);
        vPrev = vOut;
        aPrev = aOut;
      }
    }
    joinedV = '[vjoin]';
    joinedA = '[ajoin]';
  }

  const total = expectedFilmDurationSeconds(clips, cfg);

  // --- video: head/tail fade to black ---
  const vFades: string[] = [];
  if (cfg.fadeInSeconds > 0) vFades.push(`fade=t=in:st=0:d=${num(cfg.fadeInSeconds)}`);
  if (cfg.fadeOutSeconds > 0 && cfg.fadeOutSeconds < total) {
    vFades.push(`fade=t=out:st=${num(total - cfg.fadeOutSeconds)}:d=${num(cfg.fadeOutSeconds)}`);
  }
  lines.push(`${joinedV}${vFades.length ? vFades.join(',') : 'null'}[vout]`);

  // --- audio: head/tail fade, then optional music bed ---
  const aFades: string[] = [];
  if (cfg.fadeInSeconds > 0) aFades.push(`afade=t=in:st=0:d=${num(cfg.fadeInSeconds)}`);
  if (cfg.fadeOutSeconds > 0 && cfg.fadeOutSeconds < total) {
    aFades.push(`afade=t=out:st=${num(total - cfg.fadeOutSeconds)}:d=${num(cfg.fadeOutSeconds)}`);
  }

  const music = extras.music;
  if (!music) {
    lines.push(`${joinedA}${aFades.length ? aFades.join(',') : 'anull'}[apre]`);
  } else {
    lines.push(`${joinedA}${aFades.length ? aFades.join(',') : 'anull'}[abed]`);
    const f = music.fadeSeconds;
    const musicFades = [`afade=t=in:st=0:d=${num(Math.min(f, total))}`];
    if (f > 0 && f < total) musicFades.push(`afade=t=out:st=${num(total - f)}:d=${num(f)}`);
    lines.push(
      `[${music.inputIndex}:a]aresample=${AUDIO_RATE},volume=${num(music.gainDb)}dB,` +
        `aloop=loop=-1:size=2e9,atrim=0:${num(total)},asetpts=PTS-STARTPTS,${musicFades.join(',')},${AFMT}[mus]`
    );
    if (music.duck) {
      lines.push(`[abed]asplit=2[abedmix][abedkey]`);
      lines.push(
        `[mus][abedkey]sidechaincompress=threshold=0.05:ratio=6:attack=25:release=350:makeup=1:level_sc=1[musduck]`
      );
      lines.push(`[abedmix][musduck]amix=inputs=2:duration=first:normalize=0[apre]`);
    } else {
      lines.push(`[abed][mus]amix=inputs=2:duration=first:normalize=0[apre]`);
    }
  }

  // Final true-peak safety limiter — dialogue / music mixing (both `normalize=0`)
  // can push the master bus past 0 dBFS even after per-scene loudnorm. `level`
  // off so it only tames peaks, never boosts quiet passages.
  lines.push(`[apre]alimiter=limit=0.94:level=false[aout]`);

  return { filterComplex: lines.join(';\n'), videoLabel: '[vout]', audioLabel: '[aout]' };
}

/**
 * The full argv after the `ffmpeg` executable. Deterministic given the inputs.
 * Assigns `-i` indices in a fixed order: scene clips, then each scene's
 * dialogue file (in scene order), then each scene's sfx file (in scene
 * order), then the music file.
 */
export function buildComposeFfmpegArgs(
  clips: ComposeClipInput[],
  cfg: ResolvedComposeConfig,
  outputPath: string,
  opts: { music?: ComposeMusicInput } = {}
): string[] {
  const inputs: string[] = clips.map((c) => c.path);

  const graphClips: GraphClip[] = clips.map((c) => ({
    path: c.path,
    durationSeconds: c.durationSeconds,
    hasAudio: c.hasAudio,
    loudness: c.loudness,
    dialogue: [],
    sfx: [],
  }));

  clips.forEach((c, i) => {
    for (const d of c.dialogue) {
      inputs.push(d.path);
      graphClips[i].dialogue.push({ inputIndex: inputs.length - 1, offsetSeconds: d.offsetSeconds, gainDb: d.gainDb });
    }
  });

  clips.forEach((c, i) => {
    for (const s of c.sfx) {
      inputs.push(s.path);
      graphClips[i].sfx.push({ inputIndex: inputs.length - 1, offsetSeconds: s.offsetSeconds, gainDb: s.gainDb });
    }
  });

  let extras: GraphExtras = {};
  if (opts.music) {
    inputs.push(opts.music.path);
    extras = {
      music: {
        inputIndex: inputs.length - 1,
        gainDb: opts.music.gainDb,
        duck: opts.music.duck,
        fadeSeconds: opts.music.fadeSeconds,
      },
    };
  }

  const { filterComplex, videoLabel, audioLabel } = buildFilterComplex(graphClips, cfg, extras);

  const args: string[] = ['-hide_banner', '-y'];
  for (const i of inputs) args.push('-i', i);
  args.push(
    '-filter_complex',
    filterComplex,
    '-map',
    videoLabel,
    '-map',
    audioLabel,
    '-c:v',
    'libx264',
    '-preset',
    'medium',
    '-crf',
    '18',
    '-pix_fmt',
    'yuv420p',
    '-r',
    String(cfg.fps),
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-ar',
    String(AUDIO_RATE),
    '-movflags',
    '+faststart',
    outputPath
  );
  return args;
}
