import { CharacterRegistry } from './characters.js';
import { LocationRegistry } from './locations.js';
import { GHIBLI_STYLE_PROMPT_PREFIX } from '../core/config.js';
import { Scene } from '../core/types.js';

export interface SceneContext {
  previousScene?: Partial<Scene>;
  currentScene: Scene;
  nextScene?: Partial<Scene>;
}

export class PromptCompiler {
  /**
   * Compiles the deterministic text-to-image keyframe prompt for Google Flow / Diffusion models.
   */
  public static compileImagePrompt(
    scene: Scene,
    characters: CharacterRegistry,
    locations: LocationRegistry,
    context?: SceneContext
  ): string {
    const location = locations.get(scene.locationId);
    const characterDescriptions = characters.getCanonicalDescriptors(scene.characterIds);

    const parts: string[] = [];

    // 1. Global Ghibli Style Foundation
    parts.push(GHIBLI_STYLE_PROMPT_PREFIX);

    // 2. Camera Framing & Perspective
    if (scene.isAerial) {
      parts.push(`CAMERA: Sweeping high-altitude aerial drone establishing shot, ${scene.camera.shotType}, ${scene.camera.angle} perspective, wide cinematic vista`);
    } else {
      parts.push(`CAMERA: ${scene.camera.shotType}, ${scene.camera.angle} angle, cinematic framing`);
    }

    // 3. Location & Environment
    parts.push(`LOCATION & ENVIRONMENT:\n${location.canonicalDescription}`);

    // 4. Character(s) Canonical Description(s)
    if (characterDescriptions.length > 0) {
      parts.push(`CHARACTERS:\n${characterDescriptions.map((desc, idx) => `[Character ${idx + 1}]: ${desc}`).join('\n')}`);
    } else {
      parts.push(`CHARACTERS: No foreground characters. Focus on pure environmental landscape and atmospheric details.`);
    }

    // 5. Scene Visual Action & Composition
    parts.push(`SCENE ACTION & COMPOSITION:\n${scene.visualDescription}`);

    // 6. Lighting, Weather & Atmosphere
    const weather = scene.continuity?.weather || location.weather;
    const timeOfDay = scene.continuity?.timeOfDay || 'daytime';
    parts.push(`ATMOSPHERE & LIGHTING:\n${location.lighting}, ${weather}, ${timeOfDay} ambiance, rich watercolor gradients, soft natural light diffusion, painterly textures.`);

    // 7. Continuity & Active Props
    if (scene.continuity && scene.continuity.activeProps.length > 0) {
      parts.push(`CONTINUITY PROPS: ${scene.continuity.activeProps.join(', ')}. Emotional mood: ${scene.continuity.characterState}.`);
    }

    // 8. Strict Consistency Guard
    parts.push(
      `VISUAL CONSISTENCY INSTRUCTION: Maintain exact character facial structure, hairstyle, skin tone, and clothing. Preserve architecture, color harmony, and environmental landmarks exactly as specified. High detail anime cel painting.`
    );

    return parts.join('\n\n');
  }

  /**
   * Compiles the deterministic image-to-video motion prompt for Google Flow (Veo / Video Gen).
   */
  public static compileVideoPrompt(
    scene: Scene,
    characters: CharacterRegistry,
    locations: LocationRegistry,
    context?: SceneContext
  ): string {
    const parts: string[] = [];

    parts.push(`Animate the provided keyframe in authentic Studio Ghibli 24fps hand-drawn animation cadence.`);
    parts.push(`PRESERVATION MANDATE: Strictly preserve character identity, face proportions, hair, clothing, color palette, and environmental architecture from the source image. Zero character deformation, zero morphing, zero flickering.`);

    // Camera Motion
    if (scene.isAerial) {
      parts.push(`CAMERA MOTION: Slow, smooth sweeping aerial drone glide (${scene.camera.movement}), steady cinematic trajectory over the landscape.`);
    } else {
      parts.push(`CAMERA MOTION: ${scene.camera.movement}, subtle and gentle cinematic push/pan, steady frame balance.`);
    }

    // Motion & Physics
    parts.push(`PRIMARY MOTION:\n${scene.motionPrompt}`);

    // Environmental / ASMR visual motion cues
    if (scene.asmr && scene.asmr.length > 0) {
      const asmrMotionHints = scene.asmr.map(cue => cue.replace(/_/g, ' ')).join(', ');
      parts.push(`ENVIRONMENTAL DETAILS: Gentle organic movement reflecting ${asmrMotionHints} (e.g. foliage rustling, raindrops splashing on surfaces, subtle steam rising, soft cloth flutter).`);
    }

    // Temporal Continuity
    if (context?.previousScene) {
      parts.push(`TEMPORAL CONTINUITY: Seamlessly flow from the previous action state without abrupt cuts or jarring leaps.`);
    }

    parts.push(`PACING: Relaxed, meditative 10-second scene pacing. Calming anime aesthetic, natural physics.`);

    return parts.join('\n\n');
  }
}
