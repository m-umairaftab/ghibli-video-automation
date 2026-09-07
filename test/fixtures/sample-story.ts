import { Character, Location, Scene, Story, StorySchema } from '../../src/core/types.js';
import { DEFAULT_VIDEO_MODEL, DEFAULT_ASPECT_RATIO } from '../../src/core/config.js';

export function buildGrandmother(): Character {
  return {
    id: 'char_grandmother',
    name: 'Obaasan Emi',
    role: 'Loving grandmother and cottage keeper',
    appearance: {
      age: '72-year-old',
      gender: 'elderly woman',
      face: 'kind, warm crinkled smile, soft weathered laugh lines, expressive gentle hazel eyes',
      hair: 'neatly pinned silver-gray hair in a loose bun with wooden hairpin',
      skinTone: 'warm sun-kissed complexion',
      bodyType: 'petite, gentle posture',
      clothing: 'cream linen blouse under a moss-green wool cardigan, indigo cotton apron tied around waist',
      accessories: ['vintage reading glasses on a copper chain'],
    },
    personality: ['calm', 'hospitable'],
    visualSignature: 'silver bun with wooden hairpin, moss-green cardigan, warm serene smile',
    canonicalDescription: 'Obaasan Emi, a 72-year-old elderly woman with a kind warm smile, dressed in a moss-green cardigan.',
  };
}

export function buildHana(): Character {
  return {
    id: 'char_hana',
    name: 'Hana',
    role: 'Curious granddaughter',
    appearance: {
      age: '24 years old',
      gender: 'young woman',
      face: 'curious round face with flushed rosy cheeks and luminous dark brown eyes',
      hair: 'chestnut brown chin-length bob with soft straight bangs',
      skinTone: 'fair porcelain complexion',
      bodyType: 'youthful, nimble build',
      clothing: 'mustard yellow pinafore dress over a white peter-pan collar shirt',
      accessories: ['cherry-red rain boots'],
    },
    personality: ['inquisitive', 'playful'],
    visualSignature: 'chestnut bob with bangs, mustard yellow pinafore, bright cherry-red boots',
    canonicalDescription: 'Hana, a 24-year-old young woman with a chestnut bob, dressed in a mustard yellow pinafore.',
  };
}

export function buildCottageExterior(): Location {
  return {
    id: 'loc_cottage_exterior',
    name: "Grandmother's Countryside Cottage (Exterior)",
    environment: 'Lush misty valley with terraced vegetable gardens and wildflower meadows',
    architecture: 'Traditional rustic timber cottage with dark cedar beams and a wooden veranda',
    geography: 'Rolling rural countryside surrounded by pine-forested green hills',
    weather: 'Gentle, steady summer rain with rising mist',
    lighting: 'Soft diffused overcast daylight with warm amber glows from windows',
    colorPalette: 'Deep forest green, terracotta orange, cedar brown, mist white',
    visualSignature: 'Weathered cedar cottage with weeping wisteria over wooden veranda in misty green valley',
    canonicalDescription: "Grandmother's cottage exterior: a cedar cottage in a misty green valley.",
  };
}

export function buildCottageInterior(): Location {
  return {
    id: 'loc_cottage_interior',
    name: 'Cottage Kitchen & Living Room (Interior)',
    environment: 'Cozy living space with tatami mats and rain-streaked glass window panes',
    architecture: 'Exposed wooden ceiling beams, low wooden dining table, cast-iron kettle stove',
    geography: 'Inside the countryside cottage looking out at the rain-soaked garden',
    weather: 'Steady rain pattering against glass window panes',
    lighting: 'Warm glowing tungsten pendant lamp casting soft golden reflections',
    colorPalette: 'Warm amber, chestnut wood, matcha green tatami',
    visualSignature: 'Sunken hearth with steaming cast-iron kettle, raindrops tracing trails on glass window',
    canonicalDescription: 'Cottage interior: a warm kitchen with tatami mats and a kettle stove.',
  };
}

function baseScene(overrides: Partial<Scene> & Pick<Scene, 'sceneNumber' | 'locationId' | 'camera' | 'transition'>): Scene {
  return {
    durationSeconds: 10,
    characterIds: [],
    narrativePurpose: 'placeholder narrative purpose',
    phase: 'placeholder phase',
    visualDescription: 'placeholder visual description of the shot',
    continuity: { timeOfDay: 'afternoon', weather: 'rain', activeProps: [], characterState: 'calm' },
    negativeConstraints: [],
    mustHappen: [],
    motionPrompt: 'placeholder supporting motion detail',
    dialogue: [],
    asmr: [],
    isAerial: false,
    sfx: [],
    ...overrides,
  };
}

export function buildSampleScenes(): Scene[] {
  return [
    baseScene({
      sceneNumber: 1,
      locationId: 'loc_cottage_exterior',
      characterIds: [],
      narrativePurpose: 'Establish the valley and the cottage in gentle rain.',
      phase: 'World Introduction',
      visualDescription: 'Extreme wide aerial view gliding over the misty valley toward the cottage.',
      camera: { shotType: 'Extreme wide aerial landscape', movement: 'Slow forward glide', angle: 'High bird-eye' },
      isAerial: true,
      transition: {
        currentSceneOpening: 'The camera glides in high above the misty valley.',
        currentSceneAction: 'The drone shot descends slowly toward the cottage roof.',
        currentSceneEnding: 'The cottage roof and veranda come into clear view.',
        nextSceneTransition: 'Cut to ground level, closer to the veranda.',
      },
    }),
    baseScene({
      sceneNumber: 2,
      locationId: 'loc_cottage_exterior',
      characterIds: ['char_hana'],
      narrativePurpose: 'Introduce Hana on the veranda, delighted by the rain.',
      phase: 'Character Introduction',
      visualDescription: 'Hana stands on the wooden veranda, reaching a hand out into the falling rain.',
      camera: { shotType: 'Medium shot', movement: 'Slow lateral dolly', angle: 'Eye-level' },
      transition: {
        previousSceneEnding: 'The cottage roof and veranda came into clear view.',
        currentSceneOpening: 'Hana is already standing at the veranda railing.',
        currentSceneAction: 'She reaches her hand into the rain and laughs softly.',
        currentSceneEnding: 'Hana places a steaming cup on the wooden table beside her.',
        nextSceneTransition: 'The same cup is picked up inside by grandmother.',
      },
    }),
    baseScene({
      sceneNumber: 3,
      locationId: 'loc_cottage_interior',
      characterIds: ['char_grandmother', 'char_hana'],
      narrativePurpose: 'Grandmother pours tea, continuing directly from the veranda moment.',
      phase: 'Daily Life',
      visualDescription: 'A close shot on the steaming cup as grandmother pours fresh tea beside Hana.',
      camera: { shotType: 'Medium-close shot', movement: 'Slow push-in', angle: 'Slightly low' },
      transition: {
        previousSceneEnding: 'Hana placed a steaming cup on the wooden table beside her.',
        currentSceneOpening: 'Close shot of the same steaming cup as grandmother’s hand enters frame.',
        currentSceneAction: 'Grandmother lifts the cup and pours tea.',
        currentSceneEnding: 'Grandmother smiles warmly toward Hana.',
      },
    }),
  ];
}

export function buildSampleStory(overrides: Partial<Story> = {}): Story {
  const story: Story = {
    id: 'sample-story',
    title: 'A Rainy Afternoon',
    theme: 'A peaceful rainy day at grandmother’s cottage',
    synopsis: 'Hana visits her grandmother’s cottage on a gentle rainy afternoon.',
    config: { fps: 24, videoModel: DEFAULT_VIDEO_MODEL, aspectRatio: DEFAULT_ASPECT_RATIO },
    characters: [buildGrandmother(), buildHana()],
    locations: [buildCottageExterior(), buildCottageInterior()],
    scenes: buildSampleScenes(),
    totalDurationSeconds: 30,
    createdAt: new Date('2026-01-01T00:00:00.000Z').toISOString(),
    ...overrides,
  };
  return StorySchema.parse(story);
}
