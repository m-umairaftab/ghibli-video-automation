import { GHIBLI_STYLE_PROMPT_PREFIX } from '../core/config.js';
import { Character, Location, Scene, StructuredScenePrompt } from '../core/types.js';
import { CharacterRegistry } from './characters.js';
import { LocationRegistry } from './locations.js';

export interface SceneContext {
  previousScene?: Scene;
  currentScene: Scene;
  nextScene?: Partial<Scene>;
}

export class PromptCompiler {
  /**
   * Compiles the 15 structured fields for fine-grained scene prompt control.
   */
  public static compileStructuredFields(
    scene: Scene,
    characters: CharacterRegistry,
    locations: LocationRegistry,
    context?: SceneContext
  ): StructuredScenePrompt {
    const location = locations.get(scene.locationId);
    const activeChars = scene.characterIds.map((id) => characters.get(id));
    const prev = context?.previousScene;

    const subjectStr =
      activeChars.length > 0
        ? activeChars.map((c) => `${c.name} (${c.role})`).join(' and ')
        : `Atmospheric establishing view of ${location.name}`;

    const actionStr = scene.visualDescription;
    const shotTypeStr = scene.camera.shotType;
    const cameraPositionStr = scene.camera.position || 'Eye-level cinematic perspective';
    const cameraMovementStr = scene.camera.movement;
    const envStr = location.environment;
    const timeOfDayStr = scene.continuity?.timeOfDay || 'late afternoon';
    const lightingStr = location.lighting;

    // Spatial layers
    const fgStr =
      scene.sceneNumber === 1
        ? 'Distant pine forest treetops and rising valley mist'
        : scene.sceneNumber === 2
        ? 'Detailed dark cedar engawa railing with clear water droplets and rain dripping from eaves'
        : scene.sceneNumber === 3
        ? 'Steaming iron tea kettle, low wooden kitchen counter, handcrafted ceramic cups'
        : 'Foreground architectural elements and soft natural rain reflections';

    const mgStr =
      scene.sceneNumber === 1
        ? 'Traditional rustic cedar cottage with terracotta tiled roof and terraced vegetable gardens'
        : scene.sceneNumber === 2
        ? 'Veranda porch, open shoji screen doors, wooden stepping stones, stone garden lanterns'
        : scene.sceneNumber === 3
        ? 'Obaasan Emi standing in kitchen preparing tea beside ceramic shelving'
        : 'Main character actions and interactive domestic props';

    const bgStr =
      scene.sceneNumber === 1
        ? 'Rolling pine-forested hills shrouded in soft silver mist and gentle rain clouds'
        : scene.sceneNumber === 2
        ? 'Lush green mossy garden, wisteria vines, and forested hillside in gentle summer rain'
        : scene.sceneNumber === 3
        ? 'Shoji screen window panes with raindrops tracing gentle trails overlooking the garden'
        : `${location.name} environmental background painted in soft watercolor textures`;

    // Character continuity
    const charContinuityStr =
      activeChars.length > 0
        ? activeChars
            .map(
              (c) =>
                `${c.name}: ${c.appearance.age} ${c.appearance.gender}, ${c.appearance.face}, ${c.appearance.hair}, ${c.appearance.skinTone}. Visual signature: ${c.visualSignature}.`
            )
            .join(' | ')
        : 'No characters present. Environmental establishing view.';

    // Clothing continuity
    const clothingContinuityStr =
      activeChars.length > 0
        ? activeChars
            .map(
              (c) =>
                `${c.name}: Strictly preserve exact canonical wardrobe — ${c.appearance.clothing}${
                  c.appearance.accessories.length > 0 ? `, with accessories: ${c.appearance.accessories.join(', ')}` : ''
                }.`
            )
            .join(' ')
        : 'N/A.';

    // Previous scene continuity & visual changes
    let prevContinuityStr = 'Scene 1 establishing scene: Acts as the visual anchor and master environmental reference.';
    let requiredChangesStr = 'Initial establishing composition.';

    if (prev && prev.sceneNumber) {
      prevContinuityStr = `Maintains continuous story progression from Scene ${prev.sceneNumber}. Same location world (${location.name}), consistent weather (${scene.continuity?.weather || 'rain'}), and identical character appearances.`;

      if (scene.sceneNumber === 2 && prev.sceneNumber === 1) {
        requiredChangesStr =
          'Camera cuts closer from the Scene 1 high aerial vista into an intimate eye-level view of the cottage veranda, introducing Hana standing on the engawa.';
      } else if (scene.sceneNumber === 3) {
        requiredChangesStr =
          'Transition from the exterior veranda to the warm kitchen interior with Grandmother Emi pouring tea.';
      } else if (scene.sceneNumber === 7) {
        requiredChangesStr =
          'Expansive dramatic high crane shot showing sunbeams breaking through parting clouds over the glowing cottage.';
      } else if (scene.sceneNumber === 8) {
        requiredChangesStr =
          'Return to intimate interior medium composition with Grandmother draping the crimson shawl over Hana.';
      } else if (scene.sceneNumber === 9) {
        requiredChangesStr =
          'Shift from character two-shot to close-up macro still-life detail of the wooden figurine, tea cups, and window drizzle.';
      } else if (scene.sceneNumber === 10) {
        requiredChangesStr =
          'Grand final aerial ascent receding into the twilight starry sky, contrasting with the prior still-life close-up.';
      } else {
        requiredChangesStr = `Camera perspective shifts to ${scene.camera.shotType} with action: "${scene.visualDescription}".`;
      }
    }

    const negativeConstraintsStr =
      'Zero character morphing, zero clothing recoloring or outfit redesign, zero facial alteration, zero architectural distortion. Do NOT redesign or replace established characters or locations.';

    return {
      subject: subjectStr,
      action: actionStr,
      shotType: shotTypeStr,
      cameraPosition: cameraPositionStr,
      cameraMovement: cameraMovementStr,
      environment: envStr,
      timeOfDay: timeOfDayStr,
      lighting: lightingStr,
      foreground: fgStr,
      midground: mgStr,
      background: bgStr,
      characterContinuity: charContinuityStr,
      clothingContinuity: clothingContinuityStr,
      previousSceneContinuity: prevContinuityStr,
      requiredVisualChanges: requiredChangesStr,
      negativeContinuityConstraints: negativeConstraintsStr,
    };
  }

  /**
   * Compiles the full deterministic prompt for Image Generation.
   */
  public static compileImagePrompt(
    scene: Scene,
    characters: CharacterRegistry,
    locations: LocationRegistry,
    context?: SceneContext
  ): string {
    const parts: string[] = [];

    // 1. Mandatory Ghibli Aesthetic Prefix
    parts.push(GHIBLI_STYLE_PROMPT_PREFIX);

    // 2. Structured Fields Injection
    const sp = scene.structuredPrompt || this.compileStructuredFields(scene, characters, locations, context);
    const location = locations.get(scene.locationId);
    const activeChars = scene.characterIds.map((id) => characters.get(id));

    // 3. Scene Action & Subject Framing
    parts.push(
      `SCENE ${scene.sceneNumber} (${scene.phase}):\nFraming: ${sp.shotType} (${sp.cameraPosition}).\nAction: ${sp.action}`
    );

    // 4. Character Canonical Lock
    if (activeChars.length > 0) {
      const charLocks = activeChars.map((char) => {
        const accessoriesStr =
          char.appearance.accessories.length > 0
            ? `, wearing ${char.appearance.accessories.join(', ')}`
            : '';
        return [
          `[CHARACTER LOCK: ${char.name.toUpperCase()} (${char.role.toUpperCase()})]`,
          `Preserve exact character identity: ${char.appearance.age} ${char.appearance.gender}, ${char.appearance.face}, ${char.appearance.hair}, ${char.appearance.skinTone}.`,
          `Exact clothing: ${char.appearance.clothing}${accessoriesStr}.`,
          `Visual signature: ${char.visualSignature}.`,
          `STRICT CHARACTER LOCK: Maintain exact facial structure, hairstyle, eye shape, and clothing colors. Do NOT redesign, age, de-age, recolor clothing, or alter body proportions.`,
        ].join('\n');
      });
      parts.push(charLocks.join('\n\n'));
    } else {
      parts.push(`[NO CHARACTERS IN FRAME]: Pure environmental and architectural composition.`);
    }

    // 5. Location Canonical Lock
    parts.push(
      [
        `[LOCATION LOCK: ${location.name.toUpperCase()}]`,
        `Environment: ${location.environment}.`,
        `Architecture: ${location.architecture}.`,
        `Atmosphere: ${sp.timeOfDay}, ${location.weather}, ${location.lighting}.`,
        `Color Palette: ${location.colorPalette}.`,
        `Visual signature: ${location.visualSignature}.`,
        `STRICT LOCATION LOCK: Preserve exact architecture, structural landmarks, roof shapes, and environmental layout. The setting must remain instantly recognizable as the same continuous setting.`,
      ].join('\n')
    );

    // 6. Spatial Composition Layers
    parts.push(
      [
        `[SPATIAL COMPOSITION]`,
        `- Foreground: ${sp.foreground}`,
        `- Midground: ${sp.midground}`,
        `- Background: ${sp.background}`,
      ].join('\n')
    );

    // 7. Continuity & Transition Rules
    parts.push(
      [
        `[CONTINUITY & TRANSITION]`,
        `- Continuity Anchor: ${sp.previousSceneContinuity}`,
        `- Required Visual Changes: ${sp.requiredVisualChanges}`,
        `- Negative Constraints: ${sp.negativeContinuityConstraints}`,
      ].join('\n')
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

    // Camera Motion
    if (scene.isAerial) {
      parts.push(
        `CAMERA MOTION: Slow, smooth sweeping aerial drone glide (${scene.camera.movement}), steady cinematic trajectory over the landscape.`
      );
    } else {
      parts.push(`CAMERA MOTION: ${scene.camera.movement}, subtle and gentle cinematic push/pan, steady frame balance.`);
    }

    // Motion & Physics
    parts.push(`PRIMARY MOTION:\n${scene.motionPrompt}`);

    // Environmental / ASMR visual motion cues
    if (scene.asmr && scene.asmr.length > 0) {
      const asmrMotionHints = scene.asmr.map((cue) => cue.replace(/_/g, ' ')).join(', ');
      parts.push(
        `ENVIRONMENTAL DETAILS: Gentle organic movement reflecting ${asmrMotionHints} (e.g. foliage rustling, raindrops splashing on surfaces, subtle steam rising, soft cloth flutter).`
      );
    }

    parts.push(`PACING: Relaxed, meditative 10-second scene pacing. Calming anime aesthetic, natural physics.`);

    return parts.join('\n\n');
  }
}
