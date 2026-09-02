import * as fs from 'fs';
import { Story } from '../core/types.js';
import { CompileResult } from '../story/compiler.js';
import { ProjectStateManager } from './project-state.js';
import { ProjectStore } from '../storage/project-store.js';

/**
 * Applies a StoryCompiler.compile() result: persists status/hash transitions
 * into pipeline-state.json and (re)writes each scene's derived prompt.txt /
 * video-prompt.txt. Called by the `compile`, `references`, `scenes`, and
 * `run` CLI commands so every one of them always works off state that
 * reflects the current story.json — never a stale precomputed snapshot.
 *
 * All status/hash transitions are applied in ONE load+save via
 * ProjectStateManager.updateMany() rather than one full read-validate-write
 * cycle per character/location/scene — this step is synchronous (no browser,
 * no long-running work in between), so there's no crash-safety benefit to
 * persisting each one individually, only wasted I/O on a project with many
 * characters/locations/scenes.
 */
export function applyCompileResult(projectStore: ProjectStore, stateManager: ProjectStateManager, story: Story, result: CompileResult): void {
  stateManager.updateMany((state) => {
    for (const c of result.statePlan.characters) {
      if (c.nextStatus) {
        const existing = state.characters[c.id] || { status: 'PENDING' as const };
        state.characters[c.id] = { ...existing, status: c.nextStatus, definitionHash: c.hash };
      }
    }
    for (const l of result.statePlan.locations) {
      if (l.nextStatus) {
        const existing = state.locations[l.id] || { status: 'PENDING' as const };
        state.locations[l.id] = { ...existing, status: l.nextStatus, definitionHash: l.hash };
      }
    }
    for (const s of result.statePlan.scenes) {
      if (s.nextStatus) {
        const key = String(s.sceneNumber);
        const existing = state.scenes[key] || { sceneNumber: s.sceneNumber, status: 'PLANNED' as const, attempts: 0 };
        state.scenes[key] = { ...existing, status: s.nextStatus, planHash: s.hash };
      }
    }
  });

  for (const cs of result.compiledScenes) {
    const sceneDir = projectStore.sceneDir(story.id, cs.sceneNumber);
    if (!fs.existsSync(sceneDir)) fs.mkdirSync(sceneDir, { recursive: true });
    fs.writeFileSync(`${sceneDir}/prompt.txt`, cs.imagePrompt, 'utf-8');
    fs.writeFileSync(`${sceneDir}/video-prompt.txt`, cs.videoPrompt, 'utf-8');
  }
}
