import { Character, CharacterSchema } from '../core/types.js';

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
}
