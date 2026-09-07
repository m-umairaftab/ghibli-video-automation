/**
 * Assembles the one final film from the already-generated per-scene clips.
 * 100% local FFmpeg (+ macOS `say` for optional dialogue) — never opens a
 * browser, never touches Google Flow, never spends a generation credit.
 * Idempotent: a film whose recorded `compositionHash` still matches the current
 * scenes + compose config + dialogue + music is left alone unless `--force`.
 */
import * as fs from 'fs';
import * as path from 'path';
import { ProjectStore } from '../storage/project-store.js';
import { ProjectStateManager } from '../pipeline/project-state.js';
import { Story } from '../core/types.js';
import { buildComposeFfmpegArgs, ComposeClipInput, ComposeMusicInput } from './filtergraph.js';
import { planComposition, CompositionPlan, SceneProbe, ResolvedMusic, ResolvedSceneSfx, ClipPlan } from './composition.js';
import { ffmpegAvailable, probeMedia, runFfmpeg, sha256File, measureLoudness } from './ffmpeg-runner.js';
import { ttsAvailable, synthesizeSpeech } from './tts.js';

const FINAL_RELATIVE_PATH = path.join('final', 'film.mp4');
const TTS_DIR_RELATIVE = path.join('audio', 'tts');
const DURATION_TOLERANCE_S = 2.5;

export interface ComposeOptions {
  force?: boolean;
  dryRun?: boolean;
}

export interface ComposeResult {
  success: boolean;
  skipped?: boolean;
  dryRun?: boolean;
  outputPath?: string;
  durationSeconds?: number;
  width?: number;
  height?: number;
  sizeBytes?: number;
  blockers?: string[];
  warnings?: string[];
  error?: string;
  command?: string[];
  cwd?: string;
  plan?: CompositionPlan;
}

export interface ComposePipelineOptions {
  projectId: string;
  projectsDir?: string;
}

export class FilmComposer {
  private projectId: string;
  private store: ProjectStore;

  constructor(options: ComposePipelineOptions) {
    this.projectId = options.projectId;
    this.store = new ProjectStore(options.projectsDir);
  }

  private probeScenes(story: Story): Map<number, SceneProbe> {
    const probes = new Map<number, SceneProbe>();
    for (const scene of story.scenes) {
      const videoPath = path.join(this.store.sceneDir(this.projectId, scene.sceneNumber), 'video.mp4');
      if (!fs.existsSync(videoPath)) continue;
      const media = probeMedia(videoPath);
      if (!media) continue;
      probes.set(scene.sceneNumber, {
        sceneNumber: scene.sceneNumber,
        videoSha256: sha256File(videoPath),
        durationSeconds: media.durationSeconds,
        hasAudio: media.hasAudio,
        width: media.width,
        height: media.height,
        fps: media.fps,
      });
    }
    return probes;
  }

  /** Resolve `story.config.compose.music` to an on-disk, hashed bed — or a `{ missing }` marker. */
  private resolveMusic(story: Story, projDir: string): ResolvedMusic | { missing: string } | undefined {
    const m = story.config.compose?.music;
    if (!m) return undefined;
    const abs = path.resolve(projDir, m.path);
    if (!fs.existsSync(abs) || fs.statSync(abs).size === 0) return { missing: m.path };
    return { path: m.path, sha256: sha256File(abs), gainDb: m.gainDb, duck: m.duck, fadeSeconds: m.fadeSeconds };
  }

  /** Resolve every scene's `sfx[]` to on-disk, hashed files — or a `{ missing }` marker per bad path. */
  private resolveSfx(story: Story, projDir: string): Map<number, ResolvedSceneSfx[]> {
    const bySceneMap = new Map<number, ResolvedSceneSfx[]>();
    for (const scene of story.scenes) {
      if (scene.sfx.length === 0) continue;
      bySceneMap.set(
        scene.sceneNumber,
        scene.sfx.map((s): ResolvedSceneSfx => {
          const abs = path.resolve(projDir, s.path);
          if (!fs.existsSync(abs) || fs.statSync(abs).size === 0) {
            return { missing: s.path, offsetSeconds: s.timestampOffsetSeconds, gainDb: s.gainDb };
          }
          return { path: s.path, sha256: sha256File(abs), offsetSeconds: s.timestampOffsetSeconds, gainDb: s.gainDb };
        })
      );
    }
    return bySceneMap;
  }

  private plan(story: Story, projDir: string): { plan: CompositionPlan; probes: Map<number, SceneProbe> } {
    const state = new ProjectStateManager(projDir).initOrLoad(this.projectId);
    const probes = this.probeScenes(story);
    const finalAbsPath = path.join(projDir, FINAL_RELATIVE_PATH);
    const plan = planComposition({
      story,
      state,
      probes,
      finalFileExists: fs.existsSync(finalAbsPath),
      music: this.resolveMusic(story, projDir),
      sfx: this.resolveSfx(story, projDir),
      ttsAvailable: ttsAvailable(),
    });
    return { plan, probes };
  }

  /** No side effects: what a compose would do right now. */
  public planCompose(): {
    plan: CompositionPlan;
    needsCompose: boolean;
    ffmpegMissing: boolean;
    targetPath: string;
  } {
    const story = this.store.getStory(this.projectId);
    const projDir = this.store.getProjectDir(this.projectId);
    const ffmpegMissing = !ffmpegAvailable();

    if (ffmpegMissing) {
      const state = new ProjectStateManager(projDir).initOrLoad(this.projectId);
      const empty = planComposition({ story, state, probes: new Map(), finalFileExists: false, ttsAvailable: false });
      return { plan: empty, needsCompose: false, ffmpegMissing, targetPath: path.join(projDir, FINAL_RELATIVE_PATH) };
    }

    const { plan } = this.plan(story, projDir);
    return {
      plan,
      needsCompose: plan.blockers.length === 0 && !plan.upToDate,
      ffmpegMissing,
      targetPath: path.join(projDir, FINAL_RELATIVE_PATH),
    };
  }

  /** Two-pass loudnorm measurement per clip (skipped when not normalising or not two-pass). */
  private measureClips(projDir: string, plan: CompositionPlan): void {
    if (!plan.resolved.audioNormalize || !plan.resolved.audioTwoPass) return;
    for (const clip of plan.clips) {
      if (!clip.hasAudio) continue;
      const abs = path.resolve(projDir, clip.path);
      const m = measureLoudness(abs, {
        I: plan.resolved.audioTargetLufs,
        TP: -1.5,
        LRA: 11,
      });
      if (m) clip.loudness = m;
    }
  }

  /** Synthesise each dialogue line and attach it to its scene's clip. A scene can have several lines; non-fatal on failure. */
  private synthesizeDialogue(projDir: string, plan: CompositionPlan): string[] {
    const notes: string[] = [];
    if (plan.dialogue.length === 0) return notes;
    const lineIndexInScene = new Map<number, number>();
    for (const line of plan.dialogue) {
      const idx = lineIndexInScene.get(line.sceneNumber) ?? 0;
      lineIndexInScene.set(line.sceneNumber, idx + 1);

      const rel = path.join(TTS_DIR_RELATIVE, `scene-${String(line.sceneNumber).padStart(2, '0')}-dialogue-${idx}.aiff`);
      const abs = path.join(projDir, rel);
      const ok = synthesizeSpeech(line.text, abs, line.voice);
      const clip = plan.clips.find((c) => c.sceneNumber === line.sceneNumber);
      if (ok && clip) {
        clip.dialogue.push({ path: rel, offsetSeconds: line.offsetSeconds, gainDb: line.gainDb });
      } else {
        notes.push(`Scene ${line.sceneNumber}: dialogue TTS failed — leaving that line silent.`);
      }
    }
    return notes;
  }

  public async compose(options: ComposeOptions = {}): Promise<ComposeResult> {
    const story = this.store.getStory(this.projectId);
    const projDir = this.store.getProjectDir(this.projectId);
    this.store.scaffoldProject(this.projectId);
    const stateManager = new ProjectStateManager(projDir);
    stateManager.initOrLoad(this.projectId);

    if (!ffmpegAvailable()) {
      throw new Error(
        'ffmpeg / ffprobe not found on PATH. Install FFmpeg (e.g. `brew install ffmpeg`) — compose is a local join and needs it.'
      );
    }

    const { plan } = this.plan(story, projDir);

    if (plan.blockers.length > 0) {
      return { success: false, blockers: plan.blockers, warnings: plan.warnings, plan };
    }

    const finalAbsPath = path.join(projDir, FINAL_RELATIVE_PATH);
    if (plan.upToDate && !options.force && !options.dryRun) {
      const state = stateManager.load();
      return {
        success: true,
        skipped: true,
        outputPath: finalAbsPath,
        durationSeconds: state.final?.durationSeconds,
        width: state.final?.width,
        height: state.final?.height,
        warnings: plan.warnings,
        plan,
      };
    }

    // Enrich the clips with the derived audio (measured loudness + synthesised
    // dialogue). Neither changes `compositionHash` — it is fixed by plan().
    this.measureClips(projDir, plan);
    const ttsNotes = this.synthesizeDialogue(projDir, plan);
    const warnings = [...plan.warnings, ...ttsNotes];

    const clips: ComposeClipInput[] = plan.clips.map((c: ClipPlan) => ({
      path: c.path,
      durationSeconds: c.durationSeconds,
      hasAudio: c.hasAudio,
      loudness: c.loudness,
      dialogue: c.dialogue,
      sfx: c.sfx,
    }));
    const music: ComposeMusicInput | undefined = plan.music
      ? { path: plan.music.path, gainDb: plan.music.gainDb, duck: plan.music.duck, fadeSeconds: plan.music.fadeSeconds }
      : undefined;

    const args = buildComposeFfmpegArgs(clips, plan.resolved, FINAL_RELATIVE_PATH, music ? { music } : {});

    if (options.dryRun) {
      return { success: true, dryRun: true, command: ['ffmpeg', ...args], cwd: projDir, plan, warnings, outputPath: finalAbsPath };
    }

    const run = runFfmpeg(args, { cwd: projDir });
    if (!run.ok) {
      stateManager.updateFinal({ status: 'FAILED', compositionHash: plan.compositionHash, error: run.stderrTail });
      return { success: false, error: `ffmpeg failed:\n${run.stderrTail}`, warnings, plan };
    }

    const outProbe = probeMedia(finalAbsPath);
    if (!outProbe || !outProbe.hasAudio) {
      const err = !outProbe ? 'the assembled film is unreadable' : 'the assembled film has no audio track';
      stateManager.updateFinal({ status: 'FAILED', compositionHash: plan.compositionHash, error: err });
      return { success: false, error: `Composition validation failed — ${err}.`, warnings, plan };
    }
    if (Math.abs(outProbe.durationSeconds - plan.expectedDurationSeconds) > DURATION_TOLERANCE_S) {
      const err = `assembled film is ${outProbe.durationSeconds.toFixed(2)}s, expected ~${plan.expectedDurationSeconds.toFixed(2)}s`;
      stateManager.updateFinal({ status: 'FAILED', compositionHash: plan.compositionHash, error: err });
      return { success: false, error: `Composition validation failed — ${err}.`, warnings, plan };
    }

    const sizeBytes = fs.statSync(finalAbsPath).size;
    stateManager.updateFinal({
      status: 'COMPOSED',
      videoPath: FINAL_RELATIVE_PATH,
      compositionHash: plan.compositionHash,
      durationSeconds: outProbe.durationSeconds,
      width: outProbe.width,
      height: outProbe.height,
      composedAt: new Date().toISOString(),
      error: undefined,
    });

    return {
      success: true,
      outputPath: finalAbsPath,
      durationSeconds: outProbe.durationSeconds,
      width: outProbe.width,
      height: outProbe.height,
      sizeBytes,
      warnings,
      plan,
    };
  }
}
