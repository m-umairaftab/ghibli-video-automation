import * as fs from 'fs';
import * as path from 'path';
import { ProjectState, ProjectStateSchema, Scene, Story, StorySchema } from '../core/types.js';

export class ProjectStore {
  private baseDir: string;

  constructor(baseDir = 'projects') {
    this.baseDir = path.resolve(process.cwd(), baseDir);
  }

  public getProjectDir(projectId: string): string {
    return path.join(this.baseDir, projectId);
  }

  /**
   * Initializes project folder structure and saves story, characters, locations, and scene prompts.
   */
  public saveProjectStory(story: Story): string {
    const validatedStory = StorySchema.parse(story);
    const projDir = this.getProjectDir(validatedStory.id);

    // Create folder structure
    const charactersDir = path.join(projDir, 'characters');
    const locationsDir = path.join(projDir, 'locations');
    const scenesBaseDir = path.join(projDir, 'scenes');
    const audioDir = path.join(projDir, 'audio');
    const logsDir = path.join(projDir, 'logs');
    const finalDir = path.join(projDir, 'final');

    [projDir, charactersDir, locationsDir, scenesBaseDir, audioDir, logsDir, finalDir].forEach((dir) => {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    });

    // 1. Save master story.json
    fs.writeFileSync(
      path.join(projDir, 'story.json'),
      JSON.stringify(validatedStory, null, 2),
      'utf-8'
    );

    // 2. Save master characters.json
    fs.writeFileSync(
      path.join(charactersDir, 'characters.json'),
      JSON.stringify(validatedStory.characters, null, 2),
      'utf-8'
    );

    // 3. Save master locations.json
    fs.writeFileSync(
      path.join(locationsDir, 'locations.json'),
      JSON.stringify(validatedStory.locations, null, 2),
      'utf-8'
    );

    // 4. Save per-scene folder and metadata/prompts
    validatedStory.scenes.forEach((scene) => {
      const sceneNumStr = String(scene.sceneNumber).padStart(2, '0');
      const sceneDir = path.join(scenesBaseDir, `scene-${sceneNumStr}`);

      if (!fs.existsSync(sceneDir)) {
        fs.mkdirSync(sceneDir, { recursive: true });
      }

      // metadata.json
      fs.writeFileSync(
        path.join(sceneDir, 'metadata.json'),
        JSON.stringify(scene, null, 2),
        'utf-8'
      );

      // prompt.txt (Image keyframe prompt)
      fs.writeFileSync(
        path.join(sceneDir, 'prompt.txt'),
        scene.imagePrompt,
        'utf-8'
      );

      // video-prompt.txt (Veo animation prompt)
      fs.writeFileSync(
        path.join(sceneDir, 'video-prompt.txt'),
        scene.videoPrompt,
        'utf-8'
      );
    });

    // 5. Initialize project.json state
    const projectState: ProjectState = {
      id: validatedStory.id,
      title: validatedStory.title,
      prompt: validatedStory.theme,
      config: validatedStory.config,
      status: 'STORY_GENERATED',
      currentSceneIndex: 0,
      totalScenes: validatedStory.scenes.length,
      createdAt: validatedStory.createdAt,
      updatedAt: new Date().toISOString(),
    };

    fs.writeFileSync(
      path.join(projDir, 'project.json'),
      JSON.stringify(projectState, null, 2),
      'utf-8'
    );

    return projDir;
  }

  public getProjectState(projectId: string): ProjectState {
    const filePath = path.join(this.getProjectDir(projectId), 'project.json');
    if (!fs.existsSync(filePath)) {
      throw new Error(`Project "${projectId}" does not exist.`);
    }
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    return ProjectStateSchema.parse(raw);
  }

  public getStory(projectId: string): Story {
    const filePath = path.join(this.getProjectDir(projectId), 'story.json');
    if (!fs.existsSync(filePath)) {
      throw new Error(`Story file for project "${projectId}" does not exist.`);
    }
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    return StorySchema.parse(raw);
  }

  public getScene(projectId: string, sceneNumber: number): Scene {
    const sceneNumStr = String(sceneNumber).padStart(2, '0');
    const filePath = path.join(this.getProjectDir(projectId), 'scenes', `scene-${sceneNumStr}`, 'metadata.json');
    if (!fs.existsSync(filePath)) {
      throw new Error(`Scene ${sceneNumber} for project "${projectId}" does not exist.`);
    }
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  }
}
