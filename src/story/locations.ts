import * as path from 'path';
import { Location, LocationSchema } from '../core/types.js';
import { CHARACTER_STYLE_PROMPT_PREFIX } from '../core/config.js';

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
   * Returns the standardized disk path for a location's master reference image.
   */
  public getReferenceImagePath(locId: string, projectDir: string): string {
    const loc = this.get(locId);
    return path.join(projectDir, 'locations', `${loc.id}.png`);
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

  /**
   * Builds a master location reference establishing background prompt.
   */
  public static buildMasterReferencePrompt(loc: Location): string {
    const canonicalDesc =
      loc.canonicalDescription && loc.canonicalDescription.trim().length > 0
        ? loc.canonicalDescription
        : this.buildCanonicalDescription(
            loc.name,
            loc.environment,
            loc.architecture,
            loc.geography,
            loc.weather,
            loc.lighting,
            loc.colorPalette,
            loc.visualSignature
          );

    return [
      CHARACTER_STYLE_PROMPT_PREFIX,
      `MASTER LOCATION REFERENCE ESTABLISHING BACKGROUND:`,
      `LOCATION: ${loc.name}`,
      `ENVIRONMENT & ARCHITECTURAL BLUEPRINT: ${canonicalDesc}`,
      `COMPOSITION & FRAMING: Clean architectural background establishing shot, photorealistic environment photography, framed to fill the requested output aspect ratio. The space is completely EMPTY and UNOCCUPIED — absolutely zero people, zero human figures, zero family/lifestyle-photography staging of any kind, anywhere in the frame, even in the far background or partially cropped at the edge. Do not compose this as a "family in front of their house" or any other people-plus-place photograph — pure environmental and structural layout only, as if the location were empty and no one lives there at this exact moment.`,
      `LIGHTING & COLOR: Soft natural cinematic ambient daylight, photorealistic material and texture detail, clean architectural lines.`,
      `STRICT ARCHITECTURAL LOCK: Exact building geometry, roof tiles and materials, wooden beams, window shapes, and surrounding landscape features. Master reference anchor for location consistency across all scenes.`,
      `NO TEXT OR ANNOTATIONS: Do not render any text, letters, words, numbers, labels, captions, titles, watermarks, logos or signage anywhere in the image. Absolutely no Japanese, Chinese, Korean or other non-Latin characters. Pure environment shot only.`,
    ].join('\n\n');
  }
}
