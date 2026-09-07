/**
 * Pure composition planning: resolve the compose config against real clip
 * dimensions, work out the dialogue + music plan, decide whether the final film
 * is up to date, and list anything blocking a compose. No filesystem, no
 * ffmpeg — `FilmComposer` gathers the probe / hash / availability inputs and
 * applies the decision.
 */
import * as crypto from 'crypto';
import { Story, ComposeConfig, DEFAULT_COMPOSE_CONFIG } from '../core/types.js';
import { ProjectState, hashObject } from '../pipeline/project-state.js';
import { diffStory } from '../pipeline/dependency.js';
import { ResolvedComposeConfig, ComposeClipInput, expectedFilmDurationSeconds } from './filtergraph.js';

export interface SceneProbe {
  sceneNumber: number;
  videoSha256: string;
  durationSeconds: number;
  hasAudio: boolean;
  width: number;
  height: number;
  fps: number;
}

export interface ClipPlan extends ComposeClipInput {
  sceneNumber: number;
  videoSha256: string;
}

export interface DialogueLine {
  sceneNumber: number;
  text: string;
  offsetSeconds: number;
  gainDb: number;
  voice?: string;
}

/** One resolved `Scene.sfx` entry — a real audio file already found + hashed by the caller (FilmComposer), since planComposition itself touches no filesystem. */
export interface SfxCue {
  sceneNumber: number;
  path: string;
  sha256: string;
  offsetSeconds: number;
  gainDb: number;
}

/** `Scene.sfx[]` resolved to an on-disk, hashed file by the caller — or a `{ missing }` marker, mirroring `ResolvedMusic`'s shape for a single file. */
export type ResolvedSceneSfx = { path: string; sha256: string; offsetSeconds: number; gainDb: number } | { missing: string; offsetSeconds: number; gainDb: number };

export interface ResolvedMusic {
  path: string;
  sha256: string;
  gainDb: number;
  duck: boolean;
  fadeSeconds: number;
}

export interface CompositionPlan {
  resolved: ResolvedComposeConfig;
  clips: ClipPlan[];
  dialogue: DialogueLine[];
  sfx: SfxCue[];
  music?: ResolvedMusic;
  compositionHash: string;
  expectedDurationSeconds: number;
  blockers: string[];
  warnings: string[];
  upToDate: boolean;
}

const RESOLUTION_DIMS: Record<'720p' | '1080p', { width: number; height: number }> = {
  '720p': { width: 1280, height: 720 },
  '1080p': { width: 1920, height: 1080 },
};

/** `story.config.compose` with every field guaranteed present (defensive against a hand-partial object). */
export function effectiveComposeConfig(story: Story): ComposeConfig {
  return { ...DEFAULT_COMPOSE_CONFIG, ...(story.config.compose ?? {}) };
}

export function resolveComposeConfig(
  story: Story,
  firstClip: Pick<SceneProbe, 'width' | 'height' | 'fps'>
): ResolvedComposeConfig {
  const c = effectiveComposeConfig(story);
  const dims =
    c.outputResolution === 'native'
      ? { width: firstClip.width, height: firstClip.height }
      : RESOLUTION_DIMS[c.outputResolution];
  return {
    transition: c.transition,
    transitionSeconds: c.transitionSeconds,
    fadeInSeconds: c.fadeInSeconds,
    fadeOutSeconds: c.fadeOutSeconds,
    audioNormalize: c.audioNormalize,
    audioTargetLufs: c.audioTargetLufs,
    audioTwoPass: c.audioTwoPass,
    grade: c.grade,
    grain: c.grain,
    width: dims.width,
    height: dims.height,
    fps: firstClip.fps > 0 ? firstClip.fps : story.config.fps,
  };
}

function sha256(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex');
}

/**
 * Identity of an assembled film: ordered scene video hashes + durations, every
 * resolved compose setting, the dialogue lines (text + placement) and the music
 * bed (file hash + mix). Changing any of these changes the hash; nothing else
 * does (the measured loudness values are derived from the clip bytes, which are
 * already covered).
 */
export function computeCompositionHash(input: {
  clips: Pick<ClipPlan, 'sceneNumber' | 'videoSha256' | 'durationSeconds'>[];
  resolved: ResolvedComposeConfig;
  dialogue: DialogueLine[];
  sfx: SfxCue[];
  music?: ResolvedMusic;
}): string {
  return hashObject({
    clips: input.clips.map((c) => ({
      sceneNumber: c.sceneNumber,
      videoSha256: c.videoSha256,
      durationSeconds: Math.round(c.durationSeconds * 1000) / 1000,
    })),
    compose: input.resolved,
    dialogue: input.dialogue
      .map((d) => ({
        sceneNumber: d.sceneNumber,
        textHash: sha256(d.text),
        offsetSeconds: d.offsetSeconds,
        gainDb: d.gainDb,
        voice: d.voice ?? null,
      }))
      .sort((a, b) => a.sceneNumber - b.sceneNumber),
    sfx: input.sfx
      .map((s) => ({ sceneNumber: s.sceneNumber, sha256: s.sha256, offsetSeconds: s.offsetSeconds, gainDb: s.gainDb }))
      .sort((a, b) => a.sceneNumber - b.sceneNumber || a.sha256.localeCompare(b.sha256)),
    music: input.music
      ? { sha256: input.music.sha256, gainDb: input.music.gainDb, duck: input.music.duck, fadeSeconds: input.music.fadeSeconds }
      : null,
  });
}

export interface PlanCompositionInput {
  story: Story;
  state: ProjectState;
  probes: Map<number, SceneProbe>;
  finalFileExists: boolean;
  /** Resolved music bed, or `{ missing }` with the path that could not be found. */
  music?: ResolvedMusic | { missing: string };
  /** Each scene's `sfx[]` resolved to on-disk files (or `{ missing }` markers) by the caller, keyed by scene number. */
  sfx?: Map<number, ResolvedSceneSfx[]>;
  /** Whether macOS `say` is callable (composer checks). Gates `dialogue: tts`. */
  ttsAvailable: boolean;
}

export function planComposition(input: PlanCompositionInput): CompositionPlan {
  const { story, state, probes, finalFileExists, ttsAvailable } = input;
  const orderedScenes = [...story.scenes].sort((a, b) => a.sceneNumber - b.sceneNumber);
  const blockers: string[] = [];
  const warnings: string[] = [];
  const composeCfg = effectiveComposeConfig(story);

  const diff = diffStory(story, state);
  for (const s of diff.scenes) {
    if (s.changed) {
      blockers.push(
        `Scene ${s.sceneNumber}'s story content changed since it was generated — run \`compile\` + \`scenes --only ${s.sceneNumber}\` first.`
      );
    }
  }

  for (const scene of orderedScenes) {
    const st = state.scenes[String(scene.sceneNumber)];
    const probe = probes.get(scene.sceneNumber);
    if (!st || st.status !== 'COMPLETED') {
      blockers.push(`Scene ${scene.sceneNumber} is not COMPLETED (status: ${st?.status ?? 'never generated'}).`);
      continue;
    }
    if (!probe) {
      blockers.push(`Scene ${scene.sceneNumber}'s video.mp4 is missing or unreadable.`);
      continue;
    }
    if (probe.durationSeconds <= 0) {
      blockers.push(`Scene ${scene.sceneNumber}'s video.mp4 has no usable duration.`);
    }
  }

  // Music
  let music: ResolvedMusic | undefined;
  if (input.music && 'missing' in input.music) {
    blockers.push(`Music file not found: ${input.music.missing} (story.config.compose.music.path).`);
  } else if (input.music) {
    music = input.music;
  }

  // Dialogue (local `say` fallback only — a scene voiced natively by Flow
  // already has its speech baked into the clip's own audio track and should
  // leave `compose.dialogue` at "off" so this doesn't double it up).
  const dialogue: DialogueLine[] = [];
  if (composeCfg.dialogue === 'tts') {
    const charById = new Map(story.characters.map((c) => [c.id, c]));
    const totalLines = orderedScenes.reduce((n, s) => n + s.dialogue.length, 0);
    if (totalLines > 0 && !ttsAvailable) {
      warnings.push(`dialogue is set to "tts" but macOS \`say\` is not available — ${totalLines} line(s) will be left silent.`);
    } else {
      for (const s of orderedScenes) {
        for (const line of s.dialogue) {
          dialogue.push({
            sceneNumber: s.sceneNumber,
            text: line.text,
            offsetSeconds: line.timestampOffsetSeconds,
            gainDb: composeCfg.dialogueGainDb,
            voice: charById.get(line.characterId)?.ttsVoice ?? composeCfg.dialogueVoice,
          });
        }
      }
    }
  }

  // Sfx — each scene's own `sfx[]`, already resolved to on-disk hashed files by
  // the caller (FilmComposer), or a `{ missing }` marker for a bad path.
  const sfx: SfxCue[] = [];
  const sfxByScene = new Map<number, { path: string; offsetSeconds: number; gainDb: number }[]>();
  for (const scene of orderedScenes) {
    const entries = input.sfx?.get(scene.sceneNumber) ?? [];
    const resolvedForClip: { path: string; offsetSeconds: number; gainDb: number }[] = [];
    for (const e of entries) {
      if ('missing' in e) {
        blockers.push(`Scene ${scene.sceneNumber}'s sfx file not found: ${e.missing} (story.json scene.sfx[].path).`);
        continue;
      }
      sfx.push({ sceneNumber: scene.sceneNumber, path: e.path, sha256: e.sha256, offsetSeconds: e.offsetSeconds, gainDb: e.gainDb });
      resolvedForClip.push({ path: e.path, offsetSeconds: e.offsetSeconds, gainDb: e.gainDb });
    }
    sfxByScene.set(scene.sceneNumber, resolvedForClip);
  }

  const firstProbe = probes.get(orderedScenes[0]?.sceneNumber);
  const resolved = resolveComposeConfig(
    story,
    firstProbe ?? { width: RESOLUTION_DIMS['720p'].width, height: RESOLUTION_DIMS['720p'].height, fps: story.config.fps }
  );

  const clips: ClipPlan[] = orderedScenes
    .map((scene): ClipPlan | undefined => {
      const probe = probes.get(scene.sceneNumber);
      const st = state.scenes[String(scene.sceneNumber)];
      if (!probe || !st?.videoPath) return undefined;
      return {
        sceneNumber: scene.sceneNumber,
        path: st.videoPath,
        videoSha256: probe.videoSha256,
        durationSeconds: probe.durationSeconds,
        hasAudio: probe.hasAudio,
        dialogue: [],
        sfx: sfxByScene.get(scene.sceneNumber) ?? [],
      };
    })
    .filter((c): c is ClipPlan => c !== undefined);

  const compositionHash = computeCompositionHash({ clips, resolved, dialogue, sfx, music });
  const expectedDurationSeconds = clips.length ? expectedFilmDurationSeconds(clips, resolved) : 0;

  const recordedMatches =
    state.final?.status === 'COMPOSED' && state.final.compositionHash === compositionHash && finalFileExists;

  return {
    resolved,
    clips,
    dialogue,
    sfx,
    music,
    compositionHash,
    expectedDurationSeconds,
    blockers,
    warnings,
    upToDate: blockers.length === 0 && recordedMatches,
  };
}
