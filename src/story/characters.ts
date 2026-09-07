import * as path from 'path';
import { Character, CharacterSchema } from '../core/types.js';
import { CHARACTER_STYLE_PROMPT_PREFIX } from '../core/config.js';

export class CharacterRegistry {
  private characters: Map<string, Character> = new Map();

  constructor(characters?: Character[]) {
    if (characters) {
      for (const char of characters) {
        this.register(char);
      }
    }
  }

  public register(character: Character): void {
    const validated = CharacterSchema.parse(character);
    if (this.characters.has(validated.id)) {
      throw new Error(`Duplicate character ID registered: "${validated.id}"`);
    }
    this.characters.set(validated.id, validated);
  }

  public get(id: string): Character {
    const char = this.characters.get(id);
    if (!char) {
      throw new Error(`Character with ID "${id}" not found in registry.`);
    }
    return char;
  }

  public has(id: string): boolean {
    return this.characters.has(id);
  }

  public list(): Character[] {
    return Array.from(this.characters.values());
  }

  /**
   * Returns canonical visual descriptions for the given character IDs.
   */
  public getCanonicalDescriptors(ids: string[]): string[] {
    return ids.map((id) => {
      const char = this.get(id);
      return char.canonicalDescription;
    });
  }

  /**
   * Returns the standardized disk path for a character's master reference image.
   */
  public getReferenceImagePath(charId: string, projectDir: string): string {
    const char = this.get(charId);
    return path.join(projectDir, 'characters', `${char.id}.png`);
  }

  /**
   * Helper to generate a clean, natural canonical description string without word duplication.
   */
  public static buildCanonicalDescription(
    name: string,
    role: string,
    appearance: Character['appearance'],
    visualSignature: string
  ): string {
    const accessoriesStr =
      appearance.accessories && appearance.accessories.length > 0
        ? `, wearing ${appearance.accessories.join(', ')}`
        : '';
    return `${name} (${role}), a ${appearance.age} ${appearance.gender} with a ${appearance.bodyType}, ${appearance.skinTone}, ${appearance.face}, and ${appearance.hair}. Dressed in ${appearance.clothing}${accessoriesStr}. Visual signature: ${visualSignature}.`;
  }

  /**
   * Builds a master character reference model sheet prompt.
   */
  public static buildMasterReferencePrompt(char: Character): string {
    const canonicalDesc =
      char.canonicalDescription && char.canonicalDescription.trim().length > 0
        ? char.canonicalDescription
        : this.buildCanonicalDescription(char.name, char.role, char.appearance, char.visualSignature);

    return [
      CHARACTER_STYLE_PROMPT_PREFIX,
      `MASTER CHARACTER VISUAL IDENTITY REFERENCE:`,
      `CHARACTER IDENTITY: ${char.name} (${char.role})`,
      `CANONICAL APPEARANCE & WARDROBE: ${canonicalDesc}`,
      `COMPOSITION & FRAMING: An unlabeled character turnaround — the same character shown as a full-body front view, a full-body side or back view, and a medium head-and-shoulders portrait, evenly spaced against a completely plain, neutral light-cream studio background. Absolutely zero other characters and no background scenery.`,
      `LIGHTING & RENDER STYLE: Soft even cinematic studio lighting, realistic skin and material texture (subtle pores, natural asymmetry, believable fabric weave), sharp photographic focus. No illustrated linework, no flat 2D cel shading, no painterly texture, no glossy CGI/3D-render sheen.`,
      `STRICT CHARACTER IDENTITY LOCK: Exact facial proportions, exact hairstyle, exact skin tone, exact clothing layers, fabrics and colors, exact body build and age. Master reference anchor for character consistency across all scenes.`,
      `ORIGINALITY: This is an original fictional character, not based on or resembling any real person, public figure, or existing copyrighted character.`,
      `NO TEXT OR ANNOTATIONS: Do not render any text, letters, words, numbers, labels, captions, call-outs, arrows, titles, headings, watermarks, logos or signatures anywhere in the image. Absolutely no Japanese, Chinese, Korean or other non-Latin characters. The image is pure character artwork only — an unlabeled turnaround, never an annotated diagram or model sheet.`,
    ].join('\n\n');
  }
}
