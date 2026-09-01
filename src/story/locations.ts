import { Location, LocationSchema } from '../core/types.js';

export class LocationRegistry {
  private locations: Map<string, Location> = new Map();

  constructor(locations?: Location[]) {
    if (locations) {
      for (const loc of locations) {
        this.register(loc);
      }
    }
  }

  public register(location: Location): void {
    const validated = LocationSchema.parse(location);
    if (this.locations.has(validated.id)) {
      throw new Error(`Duplicate location ID registered: "${validated.id}"`);
    }
    this.locations.set(validated.id, validated);
  }

  public get(id: string): Location {
    const loc = this.locations.get(id);
    if (!loc) {
      throw new Error(`Location with ID "${id}" not found in registry.`);
    }
    return loc;
  }

  public has(id: string): boolean {
    return this.locations.has(id);
  }

  public list(): Location[] {
    return Array.from(this.locations.values());
  }

  /**
   * Returns the canonical visual description for the location.
   */
  public getCanonicalDescriptor(id: string): string {
    return this.get(id).canonicalDescription;
  }

  /**
   * Helper to build a structured canonical description for a location.
   */
  public static buildCanonicalDescription(
    name: string,
    environment: string,
    architecture: string,
    geography: string,
    weather: string,
    lighting: string,
    colorPalette: string,
    visualSignature: string
  ): string {
    return `${name}: ${environment} in ${geography}. Architecture: ${architecture}. Weather: ${weather}. Lighting: ${lighting}. Color palette: ${colorPalette}. Visual signature: ${visualSignature}.`;
  }
}
