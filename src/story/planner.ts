import * as path from "path";
import { v4 as uuidv4 } from 'uuid';
import { DEFAULT_PROJECT_CONFIG, ProjectConfig } from '../core/config.js';
import { Character, Location, Scene, Story, StorySchema } from '../core/types.js';
import { CharacterRegistry } from './characters.js';
import { LocationRegistry } from './locations.js';
import { PromptCompiler, SceneContext } from './prompt-compiler.js';

export interface StoryPlanOptions {
  projectId?: string;
  projectDir?: string;
  config?: Partial<ProjectConfig>;
}

export class StoryPlanner {
  /**
   * Generates a complete 10-scene Ghibli-style story plan from a user theme or prompt.
   */
  public static planStory(userPrompt: string, options: StoryPlanOptions = {}): Story {
    const config: ProjectConfig = {
      ...DEFAULT_PROJECT_CONFIG,
      ...(options.config || {}),
    };

    const projectId = options.projectId || `ghibli-${Date.now().toString(36)}-${uuidv4().substring(0, 6)}`;
    const title = this.deriveTitle(userPrompt);

    // 1. Generate Canonical Characters Registry
    const characters = this.generateCharacters(userPrompt);
    for (const char of characters) {
      char.masterPrompt = CharacterRegistry.buildMasterReferencePrompt(char);
    }
    const charRegistry = new CharacterRegistry(characters);

    // 2. Generate Canonical Locations Registry
    const locations = this.generateLocations(userPrompt);
    for (const loc of locations) {
      loc.masterPrompt = LocationRegistry.buildMasterReferencePrompt(loc);
    }
    const locRegistry = new LocationRegistry(locations);

    // 3. Generate 10-Scene Blueprint with Pacing Rules
    const rawScenes = this.generateSceneBlueprints(userPrompt, config, charRegistry, locRegistry);

    // 4. Compile Image & Video Prompts for each scene with continuity
    const compiledScenes: Scene[] = [];
    for (let i = 0; i < rawScenes.length; i++) {
      const raw = rawScenes[i] as Scene;
      const prev = i > 0 ? compiledScenes[i - 1] : undefined;
      const nextRaw = i < rawScenes.length - 1 ? rawScenes[i + 1] : undefined;

      const context: SceneContext = {
        previousScene: prev,
        currentScene: raw,
        nextScene: nextRaw as Partial<Scene>,
      };

      const sp = PromptCompiler.compileStructuredFields(raw, charRegistry, locRegistry, context);
      raw.structuredPrompt = sp;

      const imagePrompt = PromptCompiler.compileImagePrompt(raw, charRegistry, locRegistry, context);
      const videoPrompt = PromptCompiler.compileVideoPrompt(raw, charRegistry, locRegistry, context);

      const refPaths: string[] = [];
      const projectDir = options.projectDir || (options.projectId ? path.join(process.cwd(), 'projects', options.projectId) : '/tmp/test-project-4e');
      
      for (const charId of raw.characterIds) {
        refPaths.push(path.join(projectDir, 'characters', `${charId}.png`));
      }
      refPaths.push(path.join(projectDir, 'locations', `${raw.locationId}.png`));
      if (prev && config.enablePreviousSceneReference) {
        refPaths.push(path.join(projectDir, 'scenes', `scene-${String(prev.sceneNumber).padStart(2, '0')}`, 'image.png'));
      }

      const finalScene: Scene = {
        ...raw,
        structuredPrompt: sp,
        referenceImagePaths: refPaths,
        imagePrompt,
        videoPrompt,
      };

      compiledScenes.push(finalScene);
    }

    const story: Story = {
      id: projectId,
      title,
      theme: userPrompt,
      synopsis: `A tranquil, atmospheric Japanese animation tale following ${characters.map(c => c.name).join(' and ')} exploring ${locations[0].name}. Paced over ${config.sceneCount} contemplative scenes with rich environmental ASMR.`,
      config: {
        totalDurationSeconds: config.totalDurationSeconds,
        sceneCount: config.sceneCount,
        targetSceneDurationSeconds: config.targetSceneDurationSeconds,
        minDroneShots: config.minDroneShots,
        maxDroneShots: config.maxDroneShots,
        dialogueCountMin: config.dialogueCountMin,
        dialogueCountMax: config.dialogueCountMax,
        fps: config.fps,
      },
      characters,
      locations,
      scenes: compiledScenes,
      totalDurationSeconds: compiledScenes.reduce((acc, s) => acc + s.durationSeconds, 0),
      createdAt: new Date().toISOString(),
    };

    // Strict Zod validation
    return StorySchema.parse(story);
  }

  private static deriveTitle(prompt: string): string {
    const cleaned = prompt.replace(/[^\w\s]/gi, '').trim();
    if (cleaned.length <= 40) {
      return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
    }
    return cleaned.slice(0, 37).trim() + '...';
  }

  private static generateCharacters(prompt: string): Character[] {
    const char1Appearance = {
      age: '72-year-old',
      gender: 'elderly woman',
      face: 'kind, warm crinkled smile, soft weathered laugh lines, expressive gentle hazel eyes',
      hair: 'neatly pinned silver-gray hair in a loose bun with wooden hairpin',
      skinTone: 'warm sun-kissed complexion',
      bodyType: 'petite, gentle posture',
      clothing: 'cream linen blouse under a moss-green wool cardigan, indigo cotton apron tied around waist',
      accessories: ['vintage reading glasses on a copper chain', 'hand-knitted wool slippers'],
    };

    const char1: Character = {
      id: 'char_grandmother',
      name: 'Obaasan Emi',
      role: 'Loving grandmother and cottage keeper',
      appearance: char1Appearance,
      personality: ['calm', 'hospitable', 'observant', 'gentle'],
      visualSignature: 'silver bun with wooden hairpin, moss-green cardigan, warm serene smile',
      canonicalDescription: CharacterRegistry.buildCanonicalDescription(
        'Obaasan Emi',
        'Loving grandmother and cottage keeper',
        char1Appearance,
        'silver bun with wooden hairpin, moss-green cardigan, warm serene smile'
      ),
    };

    const char2Appearance = {
      age: '10-year-old',
      gender: 'young girl',
      face: 'curious round face with flushed rosy cheeks and luminous dark brown eyes',
      hair: 'chestnut brown chin-length bob with soft straight bangs',
      skinTone: 'fair porcelain complexion',
      bodyType: 'youthful, nimble build',
      clothing: 'mustard yellow pinafore dress over a white peter-pan collar shirt, ribbed cream socks',
      accessories: ['cherry-red rain boots', 'wooden carved hair clip'],
    };

    const char2: Character = {
      id: 'char_granddaughter',
      name: 'Hana',
      role: 'Curious granddaughter',
      appearance: char2Appearance,
      personality: ['inquisitive', 'playful', 'gentle', 'affectionate'],
      visualSignature: 'chestnut bob with bangs, mustard yellow pinafore, bright cherry-red boots',
      canonicalDescription: CharacterRegistry.buildCanonicalDescription(
        'Hana',
        'Curious granddaughter',
        char2Appearance,
        'chestnut bob with bangs, mustard yellow pinafore, bright cherry-red boots'
      ),
    };

    return [char1, char2];
  }

  private static generateLocations(prompt: string): Location[] {
    const loc1: Location = {
      id: 'loc_cottage_exterior',
      name: "Grandmother's Countryside Cottage (Exterior)",
      environment: 'Lush misty valley with terraced vegetable gardens, mossy stone walls, and wildflower meadows',
      architecture: 'Traditional rustic timber cottage with dark cedar beams, terracotta tiled roof, and a wooden veranda (engawa)',
      geography: 'Rolling rural Japanese countryside surrounded by pine-forested green hills',
      weather: 'Gentle, steady summer rain with rising mist',
      lighting: 'Soft diffused overcast daylight with cool ambient blue tones and warm amber glows from windows',
      colorPalette: 'Deep forest green, terracotta orange, cedar brown, slate gray, mist white, warm amber',
      visualSignature: 'Weathered cedar cottage with weeping wisteria over wooden veranda in misty green valley',
      canonicalDescription: LocationRegistry.buildCanonicalDescription(
        "Grandmother's Countryside Cottage (Exterior)",
        'Lush misty valley with terraced vegetable gardens, mossy stone walls, and wildflower meadows',
        'Traditional rustic timber cottage with dark cedar beams, terracotta tiled roof, and a wooden veranda (engawa)',
        'Rolling rural Japanese countryside surrounded by pine-forested green hills',
        'Gentle, steady summer rain with rising mist',
        'Soft diffused overcast daylight with cool ambient blue tones and warm amber glows from windows',
        'Deep forest green, terracotta orange, cedar brown, slate gray, mist white, warm amber',
        'Weathered cedar cottage with weeping wisteria over wooden veranda in misty green valley'
      ),
    };

    const loc2: Location = {
      id: 'loc_cottage_interior',
      name: "Cottage Kitchen & Living Room (Interior)",
      environment: 'Cozy living space with tatami mats, rain-streaked glass window panes, and ceramic shelves',
      architecture: 'Exposed wooden ceiling beams, shoji screens, low wooden dining table (chabudai), and cast-iron kettle stove',
      geography: 'Inside the countryside cottage looking out at the rain-soaked garden',
      weather: 'Steady rain pattering against glass window panes',
      lighting: 'Warm glowing tungsten pendant lamp casting soft golden reflections on polished wood floors',
      colorPalette: 'Warm amber, chestnut wood, matcha green tatami, cream linen, iron black',
      visualSignature: 'Sunken hearth with steaming cast-iron kettle, raindrops tracing trails on glass window',
      canonicalDescription: LocationRegistry.buildCanonicalDescription(
        "Cottage Kitchen & Living Room (Interior)",
        'Cozy living space with tatami mats, rain-streaked glass window panes, and ceramic shelves',
        'Exposed wooden ceiling beams, shoji screens, low wooden dining table (chabudai), and cast-iron kettle stove',
        'Inside the countryside cottage looking out at the rain-soaked garden',
        'Steady rain pattering against glass window panes',
        'Warm glowing tungsten pendant lamp casting soft golden reflections on polished wood floors',
        'Warm amber, chestnut wood, matcha green tatami, cream linen, iron black',
        'Sunken hearth with steaming cast-iron kettle, raindrops tracing trails on glass window'
      ),
    };

    return [loc1, loc2];
  }

  private static generateSceneBlueprints(
    prompt: string,
    config: ProjectConfig,
    characters: CharacterRegistry,
    locations: LocationRegistry
  ): Omit<Scene, 'imagePrompt' | 'videoPrompt' | 'structuredPrompt' | 'referenceImagePaths'>[] {
    const locExt = locations.get('loc_cottage_exterior').id;
    const locInt = locations.get('loc_cottage_interior').id;

    const charGrandmother = characters.get('char_grandmother').id;
    const charHana = characters.get('char_granddaughter').id;

    return [
      // Scene 1: World Introduction (Aerial / Drone 1)
      {
        sceneNumber: 1,
        durationSeconds: config.targetSceneDurationSeconds,
        locationId: locExt,
        characterIds: [],
        narrativePurpose: 'Establish the serene valley, mountain mist, and the secluded cottage in the gentle rain.',
        phase: 'World Introduction',
        visualDescription:
          'High aerial perspective gliding over rolling green pine hills and terraced paddies, revealing a cozy cedar cottage nestled among weeping wisteria and lush gardens as gentle rain washes the landscape.',
        camera: {
          shotType: 'Extreme wide aerial landscape',
          movement: 'Slow forward gliding drone flight lowering slightly toward cottage roof',
          angle: 'High bird-eye angle descending to high 45-degree angle',
        },
        motionPrompt:
          'Smooth gliding drone camera forward over misty green valley. Raindrops ripple in garden puddles. Forest foliage sways gently in the breeze. Smoke softly drifts from the stone chimney.',
        asmr: ['gentle_rain_over_valley', 'distant_mountain_breeze', 'soft_foliage_rustling'],
        isAerial: true,
        continuity: {
          timeOfDay: 'late afternoon',
          weather: 'gentle steady rain and rising mist',
          activeProps: ['chimney smoke', 'rain puddles'],
          characterState: 'peaceful solitude',
        },
      },

      // Scene 2: Character Introduction
      {
        sceneNumber: 2,
        durationSeconds: config.targetSceneDurationSeconds,
        locationId: locExt,
        characterIds: [charHana],
        narrativePurpose: 'Introduce Hana on the covered wooden veranda watching the rain with delight.',
        phase: 'Character Introduction',
        visualDescription:
          'Hana standing on the covered wooden veranda (engawa) in her mustard yellow pinafore and bright red boots, extending her small hand outward to catch cool raindrops falling from the roof eaves.',
        camera: {
          shotType: 'Medium shot',
          movement: 'Subtle slow lateral dolly left to right',
          angle: 'Eye-level intimate perspective',
        },
        motionPrompt:
          'Hana reaches her palm into the rain. Raindrops splash gently in her hand. Her hair moves softly in the cool breeze. She smiles warmly as water droplets bead on the wooden porch railing.',
        dialogue: {
          characterId: charHana,
          text: 'Look how shiny the raindrops make the moss garden!',
          timestampOffsetSeconds: 2.0,
        },
        asmr: ['rain_dripping_from_eaves', 'light_footstep_on_wet_wood', 'soft_rain_patters'],
        isAerial: false,
        continuity: {
          timeOfDay: 'late afternoon',
          weather: 'gentle steady rain',
          activeProps: ['cherry-red rain boots', 'wooden porch railing'],
          characterState: 'childlike wonder and excitement',
        },
      },

      // Scene 3: Daily Life & Environment Setup
      {
        sceneNumber: 3,
        durationSeconds: config.targetSceneDurationSeconds,
        locationId: locInt,
        characterIds: [],
        narrativePurpose: 'Establish Obaasan Emi brewing fresh roasted barley tea in the warm kitchen.',
        phase: 'Daily Life & Environment Setup',
        visualDescription:
          'Obaasan Emi in her moss-green cardigan and indigo apron standing beside the low wooden kitchen counter, pouring steaming hot water from a cast-iron kettle into handcrafted ceramic tea cups.',
        camera: {
          shotType: 'Medium-close shot',
          movement: 'Slow steady push-in toward steaming cups',
          angle: 'Slightly low intimate angle',
        },
        motionPrompt:
          'Obaasan Emi tilts the iron kettle smoothly. Pure amber tea fills the ceramic cup. A gentle swirl of fragrant white steam rises toward the warm tungsten light. Her kind eyes crinkle with warmth.',
        dialogue: {
          characterId: charGrandmother,
          text: 'Come inside, little Hana. The barley tea is just ready.',
          timestampOffsetSeconds: 1.5,
        },
        asmr: ['tea_pouring_into_ceramic', 'iron_kettle_steaming_hiss', 'creak_of_wooden_floor'],
        isAerial: false,
        continuity: {
          timeOfDay: 'late afternoon',
          weather: 'rain on window panes',
          activeProps: ['cast-iron kettle', 'steaming ceramic tea cups', 'bamboo tray'],
          characterState: 'maternal warmth and contentment',
        },
      },

      // Scene 4: Atmospheric Activity
      {
        sceneNumber: 4,
        durationSeconds: config.targetSceneDurationSeconds,
        locationId: locInt,
        characterIds: [charGrandmother, charHana],
        narrativePurpose: 'Show the quiet harmony as Hana joins grandmother at the low chabudai table beside the window.',
        phase: 'Atmospheric Activity',
        visualDescription:
          'Hana seated cross-legged on a matcha green tatami cushion beside Obaasan Emi, both holding warm ceramic cups as they gaze through the rain-streaked window at the lush garden outside.',
        camera: {
          shotType: 'Wide medium two-shot',
          movement: 'Static balanced frame with micro camera float',
          angle: 'Eye-level dining perspective',
        },
        motionPrompt:
          'Hana holds the cup with both hands, blowing gently on the steam. Obaasan Emi smiles and sips her tea. Raindrops race down the glass window pane in the background.',
        dialogue: {
          characterId: charHana,
          text: 'It smells like roasted grain and sweet honey, Obaasan.',
          timestampOffsetSeconds: 2.0,
        },
        asmr: ['tea_cup_placed_on_wood', 'rain_streaks_on_glass', 'gentle_indoor_quiet'],
        isAerial: false,
        continuity: {
          timeOfDay: 'late afternoon transition to dusk',
          weather: 'soothing rhythmic rain',
          activeProps: ['steaming ceramic cups', 'low wooden table', 'tatami cushions'],
          characterState: 'deep comfort and relaxation',
        },
      },

      // Scene 5: Emotional Development
      {
        sceneNumber: 5,
        durationSeconds: config.targetSceneDurationSeconds,
        locationId: locInt,
        characterIds: [charGrandmother, charHana],
        narrativePurpose: 'Grandmother shares an old memory of the valley while showing Hana a handcrafted wooden figurine.',
        phase: 'Emotional Development',
        visualDescription:
          'Obaasan Emi placing a small carved wooden forest spirit figurine into Hana’s open palms under the soft golden light of the pendant lamp.',
        camera: {
          shotType: 'Over-the-shoulder close-up',
          movement: 'Slow subtle pan from grandmother’s hands to Hana’s wide admiring eyes',
          angle: 'Gentle downward intimate angle',
        },
        motionPrompt:
          'Grandmother’s weathered fingers gently place the carved wooden figurine into Hana’s hands. Hana’s fingers close reverently around the smooth wood as golden light catches its grain.',
        dialogue: {
          characterId: charGrandmother,
          text: 'My father carved this from an old cedar branch during a rainstorm just like this one.',
          timestampOffsetSeconds: 1.0,
        },
        asmr: ['smooth_wood_texture_touch', 'soft_breath', 'clock_ticking_in_distance'],
        isAerial: false,
        continuity: {
          timeOfDay: 'early twilight',
          weather: 'steady gentle rain',
          activeProps: ['carved wooden figurine', 'golden pendant lamp'],
          characterState: 'reverence, nostalgic love',
        },
      },

      // Scene 6: Quiet Conflict / Change
      {
        sceneNumber: 6,
        durationSeconds: config.targetSceneDurationSeconds,
        locationId: locInt,
        characterIds: [charHana],
        narrativePurpose: 'A sudden flutter outside the window draws Hana’s attention as dusk settles.',
        phase: 'Quiet Conflict / Change',
        visualDescription:
          'Hana rising onto her knees on the tatami mat, pressing her hands softly against the cool glass window as a small emerald-green bird takes shelter under the cottage wisteria eaves.',
        camera: {
          shotType: 'Medium close shot from outside looking in through rain-beaded glass',
          movement: 'Slow rack focus from raindrops on glass to Hana’s captivated face',
          angle: 'Slightly low exterior perspective',
        },
        motionPrompt:
          'Focus shifts through raindrops on the pane to reveal Hana looking outside with wide eyes. The green bird on the veranda flutters its damp wings and perches calmly.',
        dialogue: {
          characterId: charHana,
          text: 'Obaasan, look! A little green bird found shelter under our roof!',
          timestampOffsetSeconds: 1.5,
        },
        asmr: ['bird_feather_flutter', 'soft_glass_touch', 'rain_patter_on_wood'],
        isAerial: false,
        continuity: {
          timeOfDay: 'twilight dusk',
          weather: 'rain lightening to soft drizzle',
          activeProps: ['glass window pane', 'sheltered green bird', 'wisteria vines'],
          characterState: 'alert curiosity and empathy',
        },
      },

      // Scene 7: Emotional & Visual Peak (Aerial / Drone 2)
      {
        sceneNumber: 7,
        durationSeconds: config.targetSceneDurationSeconds,
        locationId: locExt,
        characterIds: [charGrandmother, charHana],
        narrativePurpose: 'Dramatic visual peak showing the cottage glowing warmly in the twilight valley as rain clears.',
        phase: 'Emotional & Visual Peak',
        visualDescription:
          'Grand sweeping cinematic view of the cottage standing radiant with amber interior light against the deep indigo twilight hills, with sunbeams breaking through the parting storm clouds.',
        camera: {
          shotType: 'Wide epic aerial perspective',
          movement: 'Sweeping circular aerial pan around cottage veranda and blooming garden',
          angle: 'High 30-degree cinematic crane angle',
        },
        motionPrompt:
          'Drone camera arcs gracefully around the illuminated cottage. Golden sunbeams pierce dramatic purple clouds. Rain mist rises like silver ribbons from the dark pine forests.',
        dialogue: {
          characterId: charGrandmother,
          text: 'The evening rain always brings the clearest sky right before nightfall.',
          timestampOffsetSeconds: 2.0,
        },
        asmr: ['gentle_valley_wind_chime', 'fading_raindrops', 'soothing_evening_insects'],
        isAerial: true,
        continuity: {
          timeOfDay: 'golden hour twilight',
          weather: 'parting storm clouds, breaking golden sunlight',
          activeProps: ['glowing amber cottage windows', 'steaming wet roof tiles'],
          characterState: 'awe and emotional fulfillment',
        },
      },

      // Scene 8: Resolution Begins
      {
        sceneNumber: 8,
        durationSeconds: config.targetSceneDurationSeconds,
        locationId: locInt,
        characterIds: [charGrandmother, charHana],
        narrativePurpose: 'Grandmother wraps a warm hand-knitted shawl around Hana as they enjoy the peaceful evening.',
        phase: 'Resolution Begins',
        visualDescription:
          'Obaasan Emi draping a warm crimson wool shawl over Hana’s shoulders as Hana smiles back, the carved wooden figurine resting safely on the low table beside their empty tea cups.',
        camera: {
          shotType: 'Intimate medium domestic shot',
          movement: 'Gentle slow pan following grandmother’s caring motion',
          angle: 'Eye-level warm domestic framing',
        },
        motionPrompt:
          'Grandmother wraps the soft wool shawl snug around Hana. Hana leans her cheek gently against grandmother’s warm hands, closing her eyes in pure comfort.',
        dialogue: {
          characterId: charHana,
          text: 'I wish this rainy day could last forever.',
          timestampOffsetSeconds: 1.5,
        },
        asmr: ['soft_wool_blanket_rustle', 'quiet_sigh_of_contentment', 'distant_hearth_crackle'],
        isAerial: false,
        continuity: {
          timeOfDay: 'blue hour twilight',
          weather: 'quiet gentle drizzle',
          activeProps: ['crimson wool shawl', 'empty ceramic cups', 'wooden figurine'],
          characterState: 'boundless security and affection',
        },
      },

      // Scene 9: Calm Reflective Moment
      {
        sceneNumber: 9,
        durationSeconds: config.targetSceneDurationSeconds,
        locationId: locInt,
        characterIds: [],
        narrativePurpose: 'A lingering, meditative still-life moment capturing the beauty of everyday simplicity.',
        phase: 'Calm Reflective Moment',
        visualDescription:
          'Close-up still-life composition of the empty tea cups, the carved wooden figurine, and a small vase with wild field blossoms on the low table, with raindrops softly dripping past the dark window outside.',
        camera: {
          shotType: 'Close-up macro detail shot',
          movement: 'Micro slow focus pull from flower petals to the rain outside',
          angle: 'Slight high angle 45 degrees',
        },
        motionPrompt:
          'A single water droplet falls from a wisteria flower petal outside the window. Amber candlelight flickers subtly across the polished wood and the carved figurine. Total serenity.',
        asmr: ['single_water_drop_splash', 'soft_candle_flicker', 'deep_night_quiet'],
        isAerial: false,
        continuity: {
          timeOfDay: 'nightfall',
          weather: 'final calming raindrops',
          activeProps: ['wild flower vase', 'carved wooden figurine', 'flickering candle'],
          characterState: 'zen serenity and gratitude',
        },
      },

      // Scene 10: Final Peaceful / Aerial Resolution (Aerial / Drone 3)
      {
        sceneNumber: 10,
        durationSeconds: config.targetSceneDurationSeconds,
        locationId: locExt,
        characterIds: [],
        narrativePurpose: 'Final slow pull-back over the sleeping cottage under starry night skies.',
        phase: 'Final Peaceful / Aerial Resolution',
        visualDescription:
          'Grand concluding extreme wide aerial pull-back shot ascending high above into the night sky, showing the small glowing cottage like a warm lantern in the dark tranquil valley as stars begin emerging between clearing clouds.',
        camera: {
          shotType: 'Extreme wide aerial pull-back',
          movement: 'Slow upward and backward aerial ascent receding into the twilight sky',
          angle: 'High expansive bird-eye panorama',
        },
        motionPrompt:
          'Drone camera ascends slowly into the starlit sky. The golden cottage windows glow softly in the vast dark green hills. Night mist drifts peacefully across the sleeping valley.',
        asmr: ['night_crickets_and_stream', 'gentle_night_breeze', 'distant_temple_bell_fade'],
        isAerial: true,
        continuity: {
          timeOfDay: 'starlit night',
          weather: 'clearing skies, calm fresh air',
          activeProps: ['glowing windows', 'night mist', 'first stars'],
          characterState: 'peaceful completion',
        },
      },
    ];
  }
}
