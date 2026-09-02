import * as fs from 'fs';
import * as path from 'path';
import { Story, StorySchema } from '../core/types.js';

/**
 * Persistent production project layout:
 *
 *   projects/<id>/story.json          authored creative content (hand/Claude-written)
 *   projects/<id>/pipeline-state.json unified runtime state (see pipeline/project-state.ts)
 *   projects/<id>/characters/         char_<id>.png + char_<id>.prompt.txt
 *   projects/<id>/locations/          loc_<id>.png + loc_<id>.prompt.txt
 *   projects/<id>/scenes/scene-NN/    prompt.txt, video-prompt.txt, image.png, video.mp4
 *   projects/<id>/logs/               error screenshots
 *   projects/<id>/audio/              reserved for a future phase, untouched
 *   projects/<id>/final/              reserved for a future phase, untouched
 *
 * There is deliberately no separate project.json/characters.json/locations.json:
 * character and location definitions live inside story.json itself, and the
 * old project.json + pipeline-state.json pair (which could desync) is now one
 * file.
 */
export class ProjectStore {
  private baseDir: string;

  constructor(baseDir = 'projects') {
    this.baseDir = path.resolve(process.cwd(), baseDir);
  }

  public getProjectDir(projectId: string): string {
    return path.join(this.baseDir, projectId);
  }

  public charactersDir(projectId: string): string {
    return path.join(this.getProjectDir(projectId), 'characters');
  }

  public locationsDir(projectId: string): string {
    return path.join(this.getProjectDir(projectId), 'locations');
  }

  public scenesDir(projectId: string): string {
    return path.join(this.getProjectDir(projectId), 'scenes');
  }

  public sceneDir(projectId: string, sceneNumber: number): string {
    return path.join(this.scenesDir(projectId), `scene-${String(sceneNumber).padStart(2, '0')}`);
  }

  public logsDir(projectId: string): string {
    return path.join(this.getProjectDir(projectId), 'logs');
  }

  public characterImagePath(projectId: string, characterId: string): string {
    return path.join(this.charactersDir(projectId), `${characterId}.png`);
  }

  public locationImagePath(projectId: string, locationId: string): string {
    return path.join(this.locationsDir(projectId), `${locationId}.png`);
  }

  public storyPath(projectId: string): string {
    return path.join(this.getProjectDir(projectId), 'story.json');
  }

  /**
   * Creates the empty directory scaffold for a new production project.
   * Does NOT write story.json — that is authored directly afterward.
   */
  public scaffoldProject(projectId: string): string {
    const projDir = this.getProjectDir(projectId);
    const dirs = [
      projDir,
      this.charactersDir(projectId),
      this.locationsDir(projectId),
      this.scenesDir(projectId),
      this.logsDir(projectId),
      path.join(projDir, 'audio'),
      path.join(projDir, 'final'),
    ];
    for (const dir of dirs) {
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    }
    return projDir;
  }

  public hasStory(projectId: string): boolean {
    return fs.existsSync(this.storyPath(projectId));
  }

  /**
   * Validates and writes story.json. Safe to call repeatedly as the story is
   * edited — this never touches pipeline-state.json or any generated asset;
   * staleness detection happens separately via src/story/compiler.ts.
   */
  public saveStory(story: Story): string {
    const validated = StorySchema.parse(story);
    this.scaffoldProject(validated.id);
    fs.writeFileSync(this.storyPath(validated.id), JSON.stringify(validated, null, 2), 'utf-8');
    return this.getProjectDir(validated.id);
  }

  public getStory(projectId: string): Story {
    const filePath = this.storyPath(projectId);
    if (!fs.existsSync(filePath)) {
      throw new Error(`story.json for project "${projectId}" does not exist at: ${filePath}`);
    }
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    return StorySchema.parse(raw);
  }
}
