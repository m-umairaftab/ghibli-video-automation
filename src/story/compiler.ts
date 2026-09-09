import { CHARACTER_STYLE_PROMPT_PREFIX } from '../core/config.js';
import { Character, Location, Scene, Story } from '../core/types.js';
import { CharacterRegistry } from './characters.js';
import { LocationRegistry } from './locations.js';
import { computeCharacterHash, computeLocationHash, computeSceneHash, diffStory, findScenesAffectedByReferences } from '../pipeline/dependency.js';
import { ProjectState } from '../pipeline/project-state.js';

export interface CompiledScene {
  sceneNumber: number;
  imagePrompt: string;
  videoPrompt: string;
  requiredCharacterIds: string[];
  requiredLocationId: string;
  /** Flow preset voice names to attach before generating this scene's video (deduped, in dialogue order). */
  /** Flow preset voice(s) to attach before generating this scene's video, one entry per unique speaking character with a flowVoiceName set. */
  requiredVoiceReferences: { name: string; performance?: string }[];
}

export interface LintResult {
  errors: string[];
  warnings: string[];
}

// ---------------------------------------------------------------------
// Content-safety word lists — empirically informed by real Flow
// content-policy rejections on this project (see CLAUDE.md "Flow
// content-policy triggers"). Exported so tests can assert against the
// exact lists instead of duplicating them.
// ---------------------------------------------------------------------

/** Below this age, a human character is treated as minor-coded and blocked. */
export const MINOR_AGE_THRESHOLD = 18;

/**
 * Whole-word matches (case-insensitive) that code a character as a minor
 * regardless of a numeric age. Story-content fields (canonicalDescription,
 * role, personality, appearance) are now authored in Roman Urdu/Hindi (see
 * CLAUDE.md "Story content language — Roman Urdu/Hindi"), so this includes
 * Roman Urdu/Hindi equivalents alongside the English ones — English loanwords
 * like "baby"/"kid" stay too since they're commonly code-switched into Roman
 * Urdu/Hindi sentences as-is. Best-effort, not exhaustive (same caveat as the
 * English list) — expand as real Urdu/Hindi content surfaces a gap.
 */
export const MINOR_CODED_WORDS = [
  'child', 'children', 'kid', 'kids', 'toddler', 'infant', 'baby', 'minor', 'teen', 'teens', 'teenage', 'teenager',
  'bachcha', 'bachche', 'bachchi', 'bachchon', 'naabaligh', 'nabaligh', 'kishor', 'kishori', 'nawzaida', 'shirkhwar',
];

/**
 * Whole-word matches used to skip the human-age check for non-human
 * characters (age numbers/words for animals are not a policy signal).
 * Includes Roman Urdu/Hindi equivalents for the same reason as
 * MINOR_CODED_WORDS above.
 */
export const ANIMAL_SPECIES_WORDS = [
  'cat', 'kitten', 'dog', 'puppy', 'fox', 'rabbit', 'bird', 'crow', 'owl', 'horse', 'bear', 'wolf', 'deer', 'mouse', 'raccoon', 'tanuki',
  'billi', 'kutta', 'kutti', 'lomdi', 'khargosh', 'chidiya', 'kauwa', 'ullu', 'ghoda', 'bhaloo', 'bhediya', 'hiran', 'chuha',
];

/**
 * Phrases associated (in this project's own history) with content-policy
 * rejections when a scene stages physical contact between characters —
 * NOT proven sufficient or necessary on their own (a scene can fail with
 * none of these present, and succeed with some, e.g. a cat in someone's
 * lap), so these are warnings, not hard blocks. Checked only in fields
 * that describe what's happening in the shot — never in
 * `negativeConstraints`, which legitimately uses this vocabulary to rule
 * contact *out*.
 */
export const TOUCH_CONTACT_PATTERNS = [
  'shoulder', 'hand on', 'hand over',
  'hug', 'hugs', 'hugged', 'hugging',
  'embrace', 'embraces', 'embraced', 'embracing',
  'leans against', 'leaning against', 'leaned against',
  'arm around',
  'pulls her in', 'pulls him in', 'pulls them in', 'pulled her in', 'pulled him in', 'pulled them in',
  'draws her in', 'draws him in', 'draws them in', 'drew her in', 'drew him in', 'drew them in',
  'cradle', 'cradles', 'cradled', 'cradling',
  'rests a hand', 'rested a hand', 'resting a hand',
  'touch', 'touches', 'touched', 'touching',
  // Roman Urdu/Hindi equivalents — best-effort roots/phrases, NOT conjugation-complete
  // (Urdu/Hindi verbs inflect far more than English so this list is a weaker net than
  // the English one above by construction; expand it as real content surfaces a gap
  // rather than trusting it as exhaustive — same spirit as the doorway/threshold
  // case study in CLAUDE.md's "Flow content-policy triggers").
  'kandha', 'kandhe',
  'gale laga', 'gale lagaya', 'gale lagati', 'gale lagate', 'gale se laga',
  'baahon mein',
  'godi mein',
  'chhoona', 'chhua', 'chhoo liya', 'chhoo leti', 'chhoo leta',
  'haath pakda', 'haath pakadti', 'haath pakadte',
  'haath rakha', 'haath rakhti', 'haath rakhte',
];

/**
 * High-confidence, near-zero-legitimate-use terms for a family production.
 * Any match is a hard block. Includes Roman Urdu/Hindi equivalents — see the
 * MINOR_CODED_WORDS comment above for why. Flagged for native-speaker review
 * as real Urdu/Hindi content gets authored (this list was drafted, not
 * confirmed against real generations the way the English terms were).
 */
export const UNSAFE_CONTENT_WORDS = [
  'nude', 'naked', 'nudity', 'sexual', 'gore', 'rape', 'suicide',
  'nanga', 'nangi', 'nange', 'barahna', 'jinsi', 'khudkushi', 'balatkar',
];

/** Words that ask for on-screen text/branding, which conflicts with the standing "no text/logos" negative constraint. */
export const TEXT_SIGNAGE_WORDS = ['signage', 'watermark', 'logo', 'poster'];

function wordMatches(haystack: string, words: string[]): string[] {
  const lower = haystack.toLowerCase();
  return words.filter((w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lower));
}

function isLikelyAnimalCharacter(character: Character): boolean {
  const haystack = `${character.role} ${character.appearance.gender} ${character.canonicalDescription} ${character.visualSignature}`;
  return wordMatches(haystack, ANIMAL_SPECIES_WORDS).length > 0;
}

/**
 * Dotted-path field names that differ between `local` and `canonical`. Every
 * Character/Location field is a string, a string[], or (for Character) one
 * level of nested strings under `appearance` — so a plain recursive walk
 * covers the whole schema without hardcoding field names; a new schema
 * field needs no update here.
 */
function diffFields(local: Record<string, unknown>, canonical: Record<string, unknown>, prefix = ''): string[] {
  const diffs: string[] = [];
  const keys = new Set([...Object.keys(local), ...Object.keys(canonical)]);
  for (const key of keys) {
    const fieldPath = prefix ? `${prefix}.${key}` : key;
    const a = local[key];
    const b = canonical[key];
    if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
      diffs.push(...diffFields(a as Record<string, unknown>, b as Record<string, unknown>, fieldPath));
    } else if (JSON.stringify(a) !== JSON.stringify(b)) {
      diffs.push(fieldPath);
    }
  }
  return diffs;
}

export interface StateTransitionPlan {
  characters: { id: string; hash: string; nextStatus: 'PENDING' | 'STALE' | undefined }[];
  locations: { id: string; hash: string; nextStatus: 'PENDING' | 'STALE' | undefined }[];
  scenes: { sceneNumber: number; hash: string; nextStatus: 'PLANNED' | 'STALE' | undefined }[];
  scenesAffectedByReferenceChange: number[];
}

export interface CompileResult {
  lint: LintResult;
  compiledScenes: CompiledScene[];
  statePlan: StateTransitionPlan;
}

export class StoryCompiler {
  // ---------------------------------------------------------------------
  // Master reference prompts (character/location identity)
  // ---------------------------------------------------------------------

  public static buildCharacterMasterPrompt(story: Story, characterId: string): string {
    const registry = new CharacterRegistry(story.characters);
    return CharacterRegistry.buildMasterReferencePrompt(registry.get(characterId));
  }

  public static buildLocationMasterPrompt(story: Story, locationId: string): string {
    const registry = new LocationRegistry(story.locations);
    return LocationRegistry.buildMasterReferencePrompt(registry.get(locationId));
  }

  // ---------------------------------------------------------------------
  // Structural lints — narrative coherence itself is the story author's
  // (Claude's) responsibility; these only check machine-verifiable
  // structure: referential integrity, scene ordering, and "no two adjacent
  // scenes are visually identical" (item 6/11 of the architecture plan).
  // ---------------------------------------------------------------------

  public static lint(story: Story): LintResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    const charIds = new Set(story.characters.map((c) => c.id));
    const locIds = new Set(story.locations.map((l) => l.id));
    const sortedScenes = [...story.scenes].sort((a, b) => a.sceneNumber - b.sceneNumber);

    for (const scene of sortedScenes) {
      if (!locIds.has(scene.locationId)) {
        errors.push(`Scene ${scene.sceneNumber} references unknown locationId "${scene.locationId}".`);
      }
      for (const cid of scene.characterIds) {
        if (!charIds.has(cid)) {
          errors.push(`Scene ${scene.sceneNumber} references unknown characterId "${cid}".`);
        }
      }
      for (const line of scene.dialogue) {
        if (!charIds.has(line.characterId)) {
          errors.push(`Scene ${scene.sceneNumber} dialogue references unknown characterId "${line.characterId}".`);
        }
      }
    }

    errors.push(...this.lintDuplicateAdjacentScenes(sortedScenes));
    warnings.push(...this.lintMissingVoiceDescriptions(story, sortedScenes));
    const contentSafety = this.lintContentSafety(story, sortedScenes);
    errors.push(...contentSafety.errors);
    warnings.push(...contentSafety.warnings);

    sortedScenes.forEach((s, idx) => {
      if (idx > 0 && !s.transition.previousSceneEnding) {
        warnings.push(
          `Scene ${s.sceneNumber} has no transition.previousSceneEnding — link it to Scene ${sortedScenes[idx - 1].sceneNumber}'s currentSceneEnding so it doesn't read as a disconnected shot.`
        );
      }
      if (idx < sortedScenes.length - 1 && !s.transition.nextSceneTransition) {
        warnings.push(
          `Scene ${s.sceneNumber} has no transition.nextSceneTransition — consider setting up Scene ${sortedScenes[idx + 1].sceneNumber}.`
        );
      }
    });

    return { errors, warnings };
  }

  /**
   * Blocks (as a lint error, not an auto-fix) any pair of adjacent scenes
   * that share identical location + shot type + camera movement/angle +
   * character set — the "Scene 8 = Scene 7 with almost no difference" case
   * from the architecture spec. Forces a deliberate authoring fix rather
   * than a random shot swap.
   */
  private static lintDuplicateAdjacentScenes(sortedScenes: Scene[]): string[] {
    const errors: string[] = [];
    for (let i = 1; i < sortedScenes.length; i++) {
      const prev = sortedScenes[i - 1];
      const cur = sortedScenes[i];
      const sameLocation = prev.locationId === cur.locationId;
      const sameShot = prev.camera.shotType === cur.camera.shotType;
      const sameMovement = prev.camera.movement === cur.camera.movement;
      const sameAngle = prev.camera.angle === cur.camera.angle;
      const sameChars = JSON.stringify([...prev.characterIds].sort()) === JSON.stringify([...cur.characterIds].sort());
      if (sameLocation && sameShot && sameMovement && sameAngle && sameChars) {
        errors.push(
          `Scene ${cur.sceneNumber} is visually identical to Scene ${prev.sceneNumber} (same location, shot type, camera movement/angle, and characters). Vary the framing, angle, or action, or merge them into one scene.`
        );
      }
    }
    return errors;
  }

  /**
   * A character who speaks anywhere in the story but has no voiceDescription
   * has no consistency lever across their independently-generated scenes —
   * warn (not block) so it doesn't get missed, same spirit as visualSignature
   * for appearance.
   */
  private static lintMissingVoiceDescriptions(story: Story, sortedScenes: Scene[]): string[] {
    const warnings: string[] = [];
    const charById = new Map(story.characters.map((c) => [c.id, c]));
    const warnedFor = new Set<string>();
    for (const scene of sortedScenes) {
      for (const line of scene.dialogue) {
        const char = charById.get(line.characterId);
        if (char && !char.voiceDescription && !warnedFor.has(char.id)) {
          warnedFor.add(char.id);
          warnings.push(
            `Character "${char.id}" speaks (first in Scene ${scene.sceneNumber}) but has no voiceDescription — add one so every scene where they speak is steered toward the same voice.`
          );
        }
      }
    }
    return warnings;
  }

  /**
   * Content-safety checks informed by real Flow content-policy rejections
   * on this project (see CLAUDE.md "Flow content-policy triggers"). These
   * are pattern checks, not semantic understanding — a real-person/
   * celebrity-likeness check and true sexual/violent-content detection
   * need judgment no local check can do, so those stay the story author's
   * (Claude's) responsibility at authoring time. This is a safety net for
   * what's pattern-matchable, not a substitute for care.
   *
   * Minor-coding and the unsafe-content blocklist are hard errors (a human
   * character reading as a minor, or explicit unsafe-content words, have
   * either caused a real rejection on this project or have essentially no
   * legitimate use in a family-friendly story). Touch/contact language,
   * doorway/threshold close framing, on-screen-text mentions, and scene
   * crowding are warnings — the evidence for each is real but not
   * sufficient/necessary on its own (e.g. Scene 5 failed identically with
   * *no* touch language present, and a cat sitting in someone's lap is
   * harmless contact) — they prompt a review, they don't block outright.
   */
  private static lintContentSafety(story: Story, sortedScenes: Scene[]): LintResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    for (const char of story.characters) {
      if (!isLikelyAnimalCharacter(char)) {
        const ageMatch = char.appearance.age.match(/\d{1,3}/);
        const numericAge = ageMatch ? parseInt(ageMatch[0], 10) : undefined;
        // allowMinorCharacter: an explicit, per-character author override for
        // a deliberately-minor-coded character (e.g. a recurring family's own
        // child) backed by real generation evidence, not a default way to
        // write one — downgrades these two checks to a warning instead of a
        // hard block. See CharacterSchema.allowMinorCharacter's doc comment.
        const push = char.allowMinorCharacter ? warnings.push.bind(warnings) : errors.push.bind(errors);
        if (numericAge !== undefined && numericAge < MINOR_AGE_THRESHOLD) {
          push(
            `Character "${char.id}" has a stated age of ${numericAge}, under ${MINOR_AGE_THRESHOLD}${
              char.allowMinorCharacter
                ? ' — allowMinorCharacter is set, so this is a reminder, not a block: verify Flow still accepts it for this character.'
                : ' — Flow reliably blocks human characters coded as minors. Age them up to ' + MINOR_AGE_THRESHOLD + '+, make the character non-human, or set allowMinorCharacter: true with real evidence Flow accepts it.'
            }`
          );
        }
        const codedWords = wordMatches(`${char.appearance.age} ${char.appearance.gender} ${char.canonicalDescription} ${char.role}`, MINOR_CODED_WORDS);
        if (codedWords.length > 0) {
          push(
            `Character "${char.id}" reads as a minor (matched: ${codedWords.join(', ')})${
              char.allowMinorCharacter
                ? ' — allowMinorCharacter is set, so this is a reminder, not a block: verify Flow still accepts it for this character.'
                : ' — Flow reliably blocks this. Rewrite as an unambiguous adult (20s+), make the character non-human, or set allowMinorCharacter: true with real evidence Flow accepts it.'
            }`
          );
        }
      }
      const charText = `${char.appearance.age} ${char.appearance.gender} ${char.appearance.face} ${char.appearance.hair} ${char.appearance.skinTone} ${char.appearance.bodyType} ${char.appearance.clothing} ${char.canonicalDescription} ${char.visualSignature} ${char.role}`;
      const unsafeWords = wordMatches(charText, UNSAFE_CONTENT_WORDS);
      if (unsafeWords.length > 0) {
        errors.push(`Character "${char.id}" definition contains unsafe-content word(s): ${unsafeWords.join(', ')}.`);
      }
    }

    for (const loc of story.locations) {
      const locText = `${loc.environment} ${loc.architecture} ${loc.geography} ${loc.weather} ${loc.lighting} ${loc.colorPalette} ${loc.canonicalDescription} ${loc.visualSignature}`;
      const unsafeWords = wordMatches(locText, UNSAFE_CONTENT_WORDS);
      if (unsafeWords.length > 0) {
        errors.push(`Location "${loc.id}" definition contains unsafe-content word(s): ${unsafeWords.join(', ')}.`);
      }
    }

    for (const scene of sortedScenes) {
      const narrativeText = [
        scene.visualDescription,
        scene.transition.previousSceneEnding,
        scene.transition.currentSceneOpening,
        scene.transition.currentSceneAction,
        scene.transition.currentSceneEnding,
        scene.transition.nextSceneTransition,
        scene.motionPrompt,
        scene.composition?.foreground,
        scene.composition?.midground,
        scene.composition?.background,
        scene.continuity.characterState,
        ...scene.dialogue.map((d) => d.text),
      ]
        .filter((v): v is string => !!v)
        .join(' ');

      const unsafeWords = wordMatches(narrativeText, UNSAFE_CONTENT_WORDS);
      if (unsafeWords.length > 0) {
        errors.push(`Scene ${scene.sceneNumber} contains unsafe-content word(s): ${unsafeWords.join(', ')}.`);
      }

      const touchWords = wordMatches(narrativeText, TOUCH_CONTACT_PATTERNS);
      if (touchWords.length > 0) {
        warnings.push(
          `Scene ${scene.sceneNumber} contains physical-contact language (${touchWords.join(', ')}) — not a guaranteed block on its own, but combined with a close/intimate framing this has caused real content-policy rejections on this project. Check composition.* too, not just visualDescription/motionPrompt.`
        );
      }

      const textWords = wordMatches(narrativeText, TEXT_SIGNAGE_WORDS);
      if (textWords.length > 0) {
        warnings.push(
          `Scene ${scene.sceneNumber} mentions on-screen text/branding (${textWords.join(', ')}) — this conflicts with the standing "no text/logos" negative constraint in every compiled prompt.`
        );
      }

      const cameraText = `${scene.camera.shotType} ${scene.camera.position}`.toLowerCase();
      const hasDoorwayFraming = /\b(doorway|threshold)\b/.test(cameraText) || /\bat the door\b/.test(cameraText);
      const hasCloseFraming = /\b(two-shot|close|close-up|closeup)\b/.test(cameraText);
      if (hasDoorwayFraming && hasCloseFraming && scene.characterIds.length >= 2) {
        warnings.push(
          `Scene ${scene.sceneNumber}'s camera is a close/two-shot at a doorway/threshold with ${scene.characterIds.length} characters — this exact framing ("someone let in at a door") is a confirmed Flow content-policy trigger on this project. Prefer a wide establishing shot of the room instead.`
        );
      }

      if (scene.characterIds.length > 4) {
        warnings.push(
          `Scene ${scene.sceneNumber} has ${scene.characterIds.length} characters in frame — Flow is more reliable with 1-3 characters per shot; consider splitting into multiple scenes.`
        );
      }
    }

    return { errors, warnings };
  }

  /**
   * Warns when a story's own copy of a shared character/location (see
   * CLAUDE.md "Shared character & location library") has drifted from the
   * canonical shared-library definition it should have been copied verbatim
   * from. `id` match is the only signal `MasterReferenceGenerator.syncSharedCharacters`/
   * `syncSharedLocations` use to recognize a shared entity — the generated
   * IMAGE always stays the canonical one either way (a story's text fields
   * are never re-uploaded to Flow for a shared entity), so drift here never
   * affects generation. It catches the copy-paste mistake (or an
   * undocumented intentional edit) so the author's — and any future
   * session's — mental model of the character stays accurate. Warning, not
   * error: an intentional divergence is a real, if discouraged, choice
   * (see "Revising an already-shared character's or location's look" in
   * CLAUDE.md for the supported way to do it instead).
   *
   * Takes already-resolved definitions rather than the
   * SharedCharacterLibrary/SharedLocationLibrary classes themselves, so this
   * stays filesystem-free and unit-testable like every other lint function
   * in this file — the CLI layer (`resolveSharedEntityDrift` in
   * src/cli/shared.ts) is what actually reads shared-characters/
   * shared-locations/ from disk before calling this.
   */
  public static lintSharedEntityDrift(
    story: Story,
    sharedCharacters: Map<string, Character>,
    sharedLocations: Map<string, Location>
  ): string[] {
    const warnings: string[] = [];
    for (const char of story.characters) {
      const canonical = sharedCharacters.get(char.id);
      if (!canonical) continue;
      const diffs = diffFields(char as unknown as Record<string, unknown>, canonical as unknown as Record<string, unknown>);
      if (diffs.length > 0) {
        warnings.push(
          `Character "${char.id}" is a shared character but this story's copy has drifted from shared-characters/${char.id}/character.json in: ${diffs.join(', ')}. ` +
            `Copy the shared definition verbatim, or if this is a deliberate new look, promote it via \`share-character --force\` instead (see CLAUDE.md "Revising an already-shared character's or location's look").`
        );
      }
    }
    for (const loc of story.locations) {
      const canonical = sharedLocations.get(loc.id);
      if (!canonical) continue;
      const diffs = diffFields(loc as unknown as Record<string, unknown>, canonical as unknown as Record<string, unknown>);
      if (diffs.length > 0) {
        warnings.push(
          `Location "${loc.id}" is a shared location but this story's copy has drifted from shared-locations/${loc.id}/location.json in: ${diffs.join(', ')}. ` +
            `Copy the shared definition verbatim, or if this is a deliberate new look, promote it via \`share-location --force\` instead (see CLAUDE.md "Revising an already-shared character's or location's look").`
        );
      }
    }
    return warnings;
  }

  // ---------------------------------------------------------------------
  // Prompt compilation
  // ---------------------------------------------------------------------

  public static compileImagePrompt(scene: Scene, story: Story, charRegistry: CharacterRegistry, locRegistry: LocationRegistry): string {
    const parts: string[] = [];
    parts.push(CHARACTER_STYLE_PROMPT_PREFIX);

    const location = locRegistry.get(scene.locationId);
    const activeChars = scene.characterIds.map((id) => charRegistry.get(id));

    parts.push(
      `SCENE ${scene.sceneNumber} (${scene.phase}):\n` +
        `Framing: ${scene.camera.shotType} (${scene.camera.position || 'Eye-level cinematic perspective'}).\n` +
        `Action: ${scene.visualDescription}`
    );

    if (activeChars.length > 0) {
      const charLocks = activeChars.map((char) => {
        const accessoriesStr = char.appearance.accessories.length > 0 ? `, wearing ${char.appearance.accessories.join(', ')}` : '';
        // Accessories are the most commonly dropped detail in independent
        // generations (a reference image alone doesn't reliably carry a
        // small detail like a collar/bell across a new render) — naming each
        // one again here, as an explicit MUST-KEEP list, is the strongest
        // lever available without a vision-capable check.
        const accessoryLock =
          char.appearance.accessories.length > 0
            ? ` Every listed accessory (${char.appearance.accessories.join(', ')}) MUST be visibly present and unchanged — do not omit, hide, shrink, or redesign any of them.`
            : '';
        return [
          `[CHARACTER LOCK: ${char.name.toUpperCase()} (${char.role.toUpperCase()})]`,
          `Preserve exact character identity: ${char.appearance.age} ${char.appearance.gender}, ${char.appearance.face}, ${char.appearance.hair}, ${char.appearance.skinTone}.`,
          `Exact clothing: ${char.appearance.clothing}${accessoriesStr}.`,
          `Visual signature: ${char.visualSignature}.`,
          `STRICT CHARACTER LOCK: Maintain exact facial structure, hairstyle, eye shape, fur/skin coloring, and clothing colors. Do NOT redesign, age, de-age, recolor, lighten, darken, or alter body proportions.${accessoryLock}`,
        ].join('\n');
      });
      parts.push(charLocks.join('\n\n'));
    } else {
      parts.push(`[NO CHARACTERS IN FRAME]: Pure environmental and architectural composition.`);
    }

    parts.push(
      [
        `[LOCATION LOCK: ${location.name.toUpperCase()}]`,
        `Environment: ${location.environment}.`,
        `Architecture: ${location.architecture}.`,
        `Atmosphere: ${scene.continuity.timeOfDay}, ${location.weather}, ${location.lighting}.`,
        `Color Palette: ${location.colorPalette}.`,
        `Visual signature: ${location.visualSignature}.`,
        `STRICT LOCATION LOCK: Preserve exact architecture, structural landmarks, roof shapes, and environmental layout. The setting must remain instantly recognizable as the same continuous setting.`,
      ].join('\n')
    );

    if (scene.composition && (scene.composition.foreground || scene.composition.midground || scene.composition.background)) {
      const lines = [`[SPATIAL COMPOSITION]`];
      if (scene.composition.foreground) lines.push(`- Foreground: ${scene.composition.foreground}`);
      if (scene.composition.midground) lines.push(`- Midground: ${scene.composition.midground}`);
      if (scene.composition.background) lines.push(`- Background: ${scene.composition.background}`);
      parts.push(lines.join('\n'));
    }

    // Continuity chain: only the backward-looking + "what this exact frame
    // shows" fields belong in the STATIC image prompt. Forward motion
    // (currentSceneEnding / nextSceneTransition) is video-only — see
    // compileVideoPrompt — so the keyframe prompt never uses video-centric
    // language (architecture item 11).
    parts.push(
      [
        `[SCENE CONTINUITY CHAIN]`,
        scene.transition.previousSceneEnding
          ? `- This shot continues directly from the previous scene, which ended on: ${scene.transition.previousSceneEnding}`
          : `- This is the opening shot of the film; there is no previous scene to continue from.`,
        `- This exact keyframe must depict: ${scene.transition.currentSceneOpening}`,
      ].join('\n')
    );

    if (scene.mustHappen.length > 0) {
      parts.push([`[MUST HAPPEN]`, ...scene.mustHappen.map((m) => `- ${m}`)].join('\n'));
    }

    const negatives = [
      'Zero character morphing, zero clothing recoloring or outfit redesign, zero facial alteration, zero architectural distortion.',
      'Do NOT redesign or replace established characters or locations.',
      'No text, letters, words, numbers, captions, subtitles, watermarks, logos, signage or writing of any kind anywhere in the frame; absolutely no Japanese, Chinese, Korean or other non-Latin characters.',
      ...scene.negativeConstraints,
    ];
    parts.push([`[NEGATIVE CONTINUITY CONSTRAINTS]`, ...negatives.map((n) => `- ${n}`)].join('\n'));

    // Standing safeguard against compositing glitches (e.g. a character
    // rendered clipping through or merging with a window/doorway/railing) —
    // media validation can only check file mechanics, not composition, so
    // this prompt-level instruction is the only lever against that defect
    // class. Applied to every scene with a character, not just ones where a
    // scene-specific `composition` block was authored.
    if (activeChars.length > 0) {
      parts.push(
        [
          `[COMPOSITION INTEGRITY]`,
          `- Every character must be rendered as a single, complete, anatomically correct figure: correct limb count, no duplicated or fused body parts, no distorted proportions.`,
          `- Characters must remain clearly and fully separated from architectural or environmental elements — no overlapping, merging, or clipping through windows, glass panes, door frames, railings, walls, or furniture.`,
          `- If a character is positioned near a window, doorway, or railing, they must stand naturally in front of or beside it with a visible gap or clear boundary — never blended into or bisected by it.`,
          `- Any cropping of a character must be an intentional consequence of the stated shot type (e.g. a close-up), never an unintended truncation or a body part missing from the frame.`,
        ].join('\n')
      );

      // Standing safeguard against wrong body/gaze orientation and
      // impossible hand-object contact — a class of defect distinct from
      // compositing glitches: the character is fully separated from the
      // architecture but still facing/reaching the wrong way relative to
      // what the scene describes them doing.
      parts.push(
        [
          `[DIRECTION & ORIENTATION]`,
          `- Each character's body and head orientation must match their described action: if they are described as looking at a person or object, their head and eyes must be turned toward it, not toward camera or away by default.`,
          `- If a character is described as moving toward a destination, their torso must face toward that destination, not away from it, for the duration of that movement.`,
          `- A hand described as gripping, holding, or touching something must be posed anatomically around that exact object — fingers wrapped naturally to its shape, never floating beside it or passing through it.`,
          `- Do not mirror or flip an established character's facing side, dominant hand, or the side of an accessory (e.g. which shoulder a bag hangs from) without the scene explicitly describing that change.`,
        ].join('\n')
      );
    }

    return parts.join('\n\n');
  }

  public static compileVideoPrompt(scene: Scene, charRegistry: CharacterRegistry): string {
    const parts: string[] = [];
    parts.push(`Animate the provided keyframe with natural, photorealistic cinematic motion.`);

    if (scene.isAerial) {
      parts.push(
        `CAMERA MOTION: Slow, smooth sweeping aerial drone glide (${scene.camera.movement}), steady cinematic trajectory over the landscape.`
      );
    } else {
      parts.push(`CAMERA MOTION: ${scene.camera.movement}, subtle and gentle cinematic push/pan, steady frame balance.`);
    }

    parts.push(
      [
        `PRIMARY MOTION (in sequence):`,
        `1. Opens on: ${scene.transition.currentSceneOpening}`,
        `2. Then: ${scene.transition.currentSceneAction}`,
        `3. Concludes on: ${scene.transition.currentSceneEnding}`,
      ].join('\n')
    );

    // Standing safeguard against teleportation, reversed/skipped actions, and
    // walking through physical barriers — distinct from PACING CONTINUITY
    // (which is about speed) and from CHARACTER LOCK (which is about
    // appearance): this is about the clip's own internal physical logic.
    parts.push(
      [
        `MOTION CONTINUITY:`,
        `- The character's position, orientation, and any held object at the very first frame must exactly match the provided keyframe image — no repositioning, teleporting, or object changes before motion begins.`,
        `- Movement must proceed continuously in the stated direction; do not reverse, snap backward, or jump between positions.`,
        `- A closed door, wall, or other physical barrier blocks passage until it is explicitly shown opening — a character must not appear on its far side beforehand.`,
        `- Perform the numbered PRIMARY MOTION steps in that exact order — do not skip ahead to a later step before the current one completes.`,
      ].join('\n')
    );

    // Pacing continuity, not just narrative continuity: an independent
    // generation has no memory of how fast motion was moving at the end of
    // the previous shot, so it defaults to its own pacing — the visible
    // result is a jarring speed mismatch across the cut (e.g. a character
    // ambling in one clip, then bursting through the doorway at the start of
    // the next). Naming the prior clip's ending action again here, with an
    // explicit instruction to match its speed, is authored discipline
    // (Claude should describe pace/speed in transition text, not just
    // action) reinforced by this standing prompt instruction.
    if (scene.transition.previousSceneEnding) {
      parts.push(
        [
          `PACING CONTINUITY:`,
          `The previous shot ended with: ${scene.transition.previousSceneEnding}`,
          `This shot must continue at THAT SAME speed and energy — do not reset to a default pace. If the previous motion was slow/hesitant, open slow/hesitant; if it was quick/urgent, open quick/urgent. Only change speed where the action itself (${scene.transition.currentSceneAction}) calls for a deliberate shift.`,
        ].join('\n')
      );
    }

    parts.push(`SUPPORTING MOTION DETAIL:\n${scene.motionPrompt}`);

    // Dialogue: tells Flow to actually VOICE these lines as part of the video
    // generation (not a silent clip dubbed over afterward) — this is the fix
    // for a character's mouth staying shut while a disconnected voice-over
    // plays. When a speaker has flowVoiceName, that exact preset is ALSO
    // attached as a real reference to this generation (see
    // FlowImageGenerator.attachVoiceReferences) — the primary consistency
    // lever, same as a master reference image. voiceDescription is always
    // included too, as a supplementary cue (and the only cue when no preset
    // is set).
    if (scene.dialogue.length > 0) {
      const lines = scene.dialogue.map((d, i) => {
        const speaker = charRegistry.get(d.characterId);
        const voiceDesc = speaker.voiceDescription || `a voice natural for ${speaker.appearance.age} ${speaker.appearance.gender}`;
        const voiceLine = speaker.flowVoiceName
          ? `Voice: the attached "${speaker.flowVoiceName}" voice reference (${voiceDesc}).`
          : `Voice: ${voiceDesc}.`;
        const delivery = d.tone || 'natural, matching the calm mood of this scene';
        return (
          `${i + 1}. ${speaker.name.toUpperCase()} (${speaker.visualSignature}) speaks aloud: "${d.text}"\n` +
          `   ${voiceLine}\n` +
          `   Delivery for this exact line: ${delivery}.\n` +
          `   ${speaker.name} — identified by the visual description above, not by seating position — is the one speaking; do not swap which visible person says this line. ${speaker.name}'s mouth, jaw, and facial expression must move naturally and visibly as these exact words are spoken, with an expression matching that delivery — this is NOT a silent shot.`
        );
      });
      parts.push(
        [
          `DIALOGUE (voice this in the generated video itself, synced to visible mouth movement, in this order):`,
          ...lines,
        ].join('\n')
      );
    }

    if (scene.asmr && scene.asmr.length > 0) {
      const hints = scene.asmr.map((c) => c.replace(/_/g, ' ')).join(', ');
      parts.push(`ENVIRONMENTAL DETAILS: Gentle organic movement reflecting ${hints}.`);
    }

    if (scene.transition.nextSceneTransition) {
      parts.push(`SETUP FOR NEXT SHOT (subtle, do not overplay): ${scene.transition.nextSceneTransition}`);
    }

    parts.push(`PACING: Relaxed, meditative ${scene.durationSeconds}-second scene pacing. Calming aesthetic, natural physics.`);

    return parts.join('\n\n');
  }

  // ---------------------------------------------------------------------
  // Orchestration — pure function, no filesystem/browser side effects, so
  // it is fully unit-testable. Callers (the `compile` CLI command) decide
  // how to persist compiledScenes/statePlan.
  // ---------------------------------------------------------------------

  public static compile(story: Story, state: ProjectState): CompileResult {
    const lint = this.lint(story);

    const charRegistry = new CharacterRegistry(story.characters);
    const locRegistry = new LocationRegistry(story.locations);

    const compiledScenes: CompiledScene[] = story.scenes.map((scene) => ({
      sceneNumber: scene.sceneNumber,
      imagePrompt: this.compileImagePrompt(scene, story, charRegistry, locRegistry),
      videoPrompt: this.compileVideoPrompt(scene, charRegistry),
      requiredCharacterIds: scene.characterIds,
      requiredLocationId: scene.locationId,
      requiredVoiceReferences: (() => {
        const byName = new Map<string, string | undefined>();
        for (const d of scene.dialogue) {
          const speaker = charRegistry.get(d.characterId);
          if (speaker.flowVoiceName && !byName.has(speaker.flowVoiceName)) {
            byName.set(speaker.flowVoiceName, speaker.voiceDescription);
          }
        }
        return [...byName.entries()].map(([name, performance]) => ({ name, performance }));
      })(),
    }));

    const diff = diffStory(story, state);

    const characters = diff.characters.map((c) => {
      const existing = state.characters[c.id];
      const nextStatus = c.isNew ? ('PENDING' as const) : c.changed ? (existing?.referenceImagePath ? ('STALE' as const) : ('PENDING' as const)) : undefined;
      return { id: c.id, hash: c.hash, nextStatus };
    });

    const locations = diff.locations.map((l) => {
      const existing = state.locations[l.id];
      const nextStatus = l.isNew ? ('PENDING' as const) : l.changed ? (existing?.referenceImagePath ? ('STALE' as const) : ('PENDING' as const)) : undefined;
      return { id: l.id, hash: l.hash, nextStatus };
    });

    const scenes = diff.scenes.map((s) => {
      const existing = state.scenes[String(s.sceneNumber)];
      const nextStatus = s.isNew ? ('PLANNED' as const) : s.changed ? (existing?.imagePath ? ('STALE' as const) : ('PLANNED' as const)) : undefined;
      return { sceneNumber: s.sceneNumber, hash: s.hash, nextStatus };
    });

    const changedOrNewCharIds = new Set(diff.characters.filter((c) => c.isNew || c.changed).map((c) => c.id));
    const changedOrNewLocIds = new Set(diff.locations.filter((l) => l.isNew || l.changed).map((l) => l.id));
    const scenesAffectedByReferenceChange = findScenesAffectedByReferences(story, changedOrNewCharIds, changedOrNewLocIds);

    return {
      lint,
      compiledScenes,
      statePlan: { characters, locations, scenes, scenesAffectedByReferenceChange },
    };
  }
}

export { computeCharacterHash, computeLocationHash, computeSceneHash };
