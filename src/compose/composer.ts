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
import { ProjectStateManager, ProjectState } from '../pipeline/project-state.js';
import { Story } from '../core/types.js';
import { buildComposeFfmpegArgs, ComposeClipInput, ComposeMusicInput } from './filtergraph.js';
import {
  planComposition,
  effectiveComposeConfig,
  CompositionPlan,
  SceneProbe,
  ResolvedMusic,
  ResolvedSceneSfx,
  ClipPlan,
} from './composition.js';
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

/** One scene's independent result under `mode: 'per-scene'` — same shape as `ComposeResult` plus which scene it's for. */
export interface PerSceneComposeResult extends ComposeResult {
  sceneNumber: number;
}

export interface ComposeScenesOptions {
  /** Restrict to these scene numbers. Unlike the default (COMPLETED scenes only), an explicitly-named non-COMPLETED scene surfaces its blocker instead of being silently skipped. */
  only?: number[];
  force?: boolean;
  dryRun?: boolean;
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

  /** `story.config.compose.mode` — which of `planCompose`/`compose` (joined) vs `planComposeScenes`/`composeScenes` (per-scene) applies to this project. */
  public getComposeMode(): 'joined' | 'per-scene' {
    return effectiveComposeConfig(this.store.getStory(this.projectId)).mode;
  }

  private sceneRelativePath(sceneNumber: number): string {
    return path.join('final', `scene-${String(sceneNumber).padStart(2, '0')}.mp4`);
  }

  /** Default target set: every COMPLETED scene. An explicit `only` overrides that and is used verbatim (including a not-yet-COMPLETED scene, so its blocker surfaces instead of being silently skipped). */
  private targetSceneNumbers(story: Story, state: ProjectState, only?: number[]): number[] {
    if (only && only.length > 0) return [...new Set(only)].sort((a, b) => a - b);
    return story.scenes
      .filter((s) => state.scenes[String(s.sceneNumber)]?.status === 'COMPLETED')
      .map((s) => s.sceneNumber)
      .sort((a, b) => a - b);
  }

  /**
   * Scopes `planComposition` to one scene: a story/state filtered down to
   * just that scene (and its own `sceneFinal` slot standing in for `final`)
   * so every existing check — the COMPLETED gate, `compositionHash`,
   * `upToDate`, dialogue/sfx, native-resolution sizing — is computed purely
   * from that one scene, with no change needed in composition.ts itself.
   */
  private planOneScene(
    story: Story,
    state: ProjectState,
    probes: Map<number, SceneProbe>,
    music: ResolvedMusic | { missing: string } | undefined,
    sfx: Map<number, ResolvedSceneSfx[]>,
    projDir: string,
    sceneNumber: number
  ): { plan: CompositionPlan; targetPath: string } {
    const scene = story.scenes.find((s) => s.sceneNumber === sceneNumber);
    if (!scene) throw new Error(`Scene ${sceneNumber} not found in ${this.projectId}'s story.json`);
    const scopedStory: Story = { ...story, scenes: [scene] };
    const scopedState: ProjectState = { ...state, final: state.sceneFinal[String(sceneNumber)] };
    const relPath = this.sceneRelativePath(sceneNumber);
    const targetPath = path.join(projDir, relPath);
    const scopedProbes = new Map<number, SceneProbe>();
    const p = probes.get(sceneNumber);
    if (p) scopedProbes.set(sceneNumber, p);
    const scopedSfx = new Map<number, ResolvedSceneSfx[]>();
    const s = sfx.get(sceneNumber);
    if (s) scopedSfx.set(sceneNumber, s);

    const plan = planComposition({
      story: scopedStory,
      state: scopedState,
      probes: scopedProbes,
      finalFileExists: fs.existsSync(targetPath),
      music,
      sfx: scopedSfx,
      ttsAvailable: ttsAvailable(),
    });
    return { plan, targetPath };
  }

  /** No side effects: what `composeScenes` would do right now, per target scene (`mode: 'per-scene'` projects). */
  public planComposeScenes(options: { only?: number[] } = {}): {
    ffmpegMissing: boolean;
    scenes: Array<{ sceneNumber: number; plan: CompositionPlan; needsCompose: boolean; targetPath: string }>;
  } {
    const story = this.store.getStory(this.projectId);
    const projDir = this.store.getProjectDir(this.projectId);
    const ffmpegMissing = !ffmpegAvailable();
    const state = new ProjectStateManager(projDir).initOrLoad(this.projectId);
    const targetNumbers = this.targetSceneNumbers(story, state, options.only);

    if (ffmpegMissing) {
      return { ffmpegMissing, scenes: [] };
    }

    const probes = this.probeScenes(story);
    const music = this.resolveMusic(story, projDir);
    const sfx = this.resolveSfx(story, projDir);

    const scenes = targetNumbers.map((sceneNumber) => {
      const { plan, targetPath } = this.planOneScene(story, state, probes, music, sfx, projDir, sceneNumber);
      return { sceneNumber, plan, needsCompose: plan.blockers.length === 0 && !plan.upToDate, targetPath };
    });
    return { ffmpegMissing, scenes };
  }

  private async composeOneScene(
    story: Story,
    stateManager: ProjectStateManager,
    probes: Map<number, SceneProbe>,
    music: ResolvedMusic | { missing: string } | undefined,
    sfx: Map<number, ResolvedSceneSfx[]>,
    projDir: string,
    sceneNumber: number,
    options: { force?: boolean; dryRun?: boolean }
  ): Promise<PerSceneComposeResult> {
    const state = stateManager.load();
    const { plan, targetPath } = this.planOneScene(story, state, probes, music, sfx, projDir, sceneNumber);
    const relPath = this.sceneRelativePath(sceneNumber);

    if (plan.blockers.length > 0) {
      return { sceneNumber, success: false, blockers: plan.blockers, warnings: plan.warnings, plan };
    }

    if (plan.upToDate && !options.force && !options.dryRun) {
      const sceneFinal = state.sceneFinal[String(sceneNumber)];
      return {
        sceneNumber,
        success: true,
        skipped: true,
        outputPath: targetPath,
        durationSeconds: sceneFinal?.durationSeconds,
        width: sceneFinal?.width,
        height: sceneFinal?.height,
        warnings: plan.warnings,
        plan,
      };
    }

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
    const musicInput: ComposeMusicInput | undefined = plan.music
      ? { path: plan.music.path, gainDb: plan.music.gainDb, duck: plan.music.duck, fadeSeconds: plan.music.fadeSeconds }
      : undefined;

    const args = buildComposeFfmpegArgs(clips, plan.resolved, relPath, musicInput ? { music: musicInput } : {});

    if (options.dryRun) {
      return { sceneNumber, success: true, dryRun: true, command: ['ffmpeg', ...args], cwd: projDir, plan, warnings, outputPath: targetPath };
    }

    const run = runFfmpeg(args, { cwd: projDir });
    if (!run.ok) {
      stateManager.updateSceneFinal(sceneNumber, { status: 'FAILED', compositionHash: plan.compositionHash, error: run.stderrTail });
      return { sceneNumber, success: false, error: `ffmpeg failed:\n${run.stderrTail}`, warnings, plan };
    }

    const outProbe = probeMedia(targetPath);
    if (!outProbe || !outProbe.hasAudio) {
      const err = !outProbe ? 'the assembled scene is unreadable' : 'the assembled scene has no audio track';
      stateManager.updateSceneFinal(sceneNumber, { status: 'FAILED', compositionHash: plan.compositionHash, error: err });
      return { sceneNumber, success: false, error: `Composition validation failed — ${err}.`, warnings, plan };
    }
    if (Math.abs(outProbe.durationSeconds - plan.expectedDurationSeconds) > DURATION_TOLERANCE_S) {
      const err = `assembled scene is ${outProbe.durationSeconds.toFixed(2)}s, expected ~${plan.expectedDurationSeconds.toFixed(2)}s`;
      stateManager.updateSceneFinal(sceneNumber, { status: 'FAILED', compositionHash: plan.compositionHash, error: err });
      return { sceneNumber, success: false, error: `Composition validation failed — ${err}.`, warnings, plan };
    }

    const sizeBytes = fs.statSync(targetPath).size;
    stateManager.updateSceneFinal(sceneNumber, {
      status: 'COMPOSED',
      videoPath: relPath,
      compositionHash: plan.compositionHash,
      durationSeconds: outProbe.durationSeconds,
      width: outProbe.width,
      height: outProbe.height,
      composedAt: new Date().toISOString(),
      error: undefined,
    });

    return {
      sceneNumber,
      success: true,
      outputPath: targetPath,
      durationSeconds: outProbe.durationSeconds,
      width: outProbe.width,
      height: outProbe.height,
      sizeBytes,
      warnings,
      plan,
    };
  }

  /**
   * `mode: 'per-scene'` counterpart to `compose()` — composes every target
   * scene independently to its own `final/scene-<NN>.mp4`. One scene's
   * failure doesn't stop the others; an already-up-to-date scene (e.g. an
   * earlier, already-posted joke) is left untouched unless `force`d.
   */
  public async composeScenes(options: ComposeScenesOptions = {}): Promise<{ success: boolean; results: PerSceneComposeResult[] }> {
    const story = this.store.getStory(this.projectId);
    const projDir = this.store.getProjectDir(this.projectId);
    this.store.scaffoldProject(this.projectId);
    const stateManager = new ProjectStateManager(projDir);
    const state = stateManager.initOrLoad(this.projectId);

    if (!ffmpegAvailable()) {
      throw new Error(
        'ffmpeg / ffprobe not found on PATH. Install FFmpeg (e.g. `brew install ffmpeg`) — compose is a local join and needs it.'
      );
    }

    const targetNumbers = this.targetSceneNumbers(story, state, options.only);
    const probes = this.probeScenes(story);
    const music = this.resolveMusic(story, projDir);
    const sfx = this.resolveSfx(story, projDir);

    const results: PerSceneComposeResult[] = [];
    for (const sceneNumber of targetNumbers) {
      results.push(await this.composeOneScene(story, stateManager, probes, music, sfx, projDir, sceneNumber, options));
    }
    return { success: results.every((r) => r.success), results };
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
