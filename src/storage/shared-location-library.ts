import * as fs from 'fs';
import * as path from 'path';
import { Location, LocationSchema } from '../core/types.js';

/**
 * A small cross-project library of recurring locations (e.g. a family's own
 * house, reused across many independent story projects, each with its own
 * separate, persistent Flow workspace) — the location-side counterpart to
 * SharedCharacterLibrary. Same mechanism, same reasoning: `references`
 * never re-generates one of these through Flow's chat, it copies the
 * already-approved reference image from here into the requesting project's
 * own `locations/` folder, then that local file is uploaded
 * (attachReferenceImages) into that project's workspace exactly the way any
 * other reference image already is. See CLAUDE.md "Shared character &
 * location library (recurring cast and places across projects)".
 *
 *   shared-locations/<id>/location.json    full Location-schema definition
 *   shared-locations/<id>/reference.png    the approved master reference image
 *
 * Population is manual/explicit (via `pnpm ghibli share-location`) — a
 * project generating a location through Flow never automatically promotes
 * it here, so an experimental or rejected look can never silently become
 * the shared canonical one.
 */
export class SharedLocationLibrary {
  private baseDir: string;

  constructor(baseDir = 'shared-locations') {
    this.baseDir = path.resolve(process.cwd(), baseDir);
  }

  public getBaseDir(): string {
    return this.baseDir;
  }

  public memberDir(id: string): string {
    return path.join(this.baseDir, id);
  }

  public referenceImagePath(id: string): string {
    return path.join(this.memberDir(id), 'reference.png');
  }

  public definitionPath(id: string): string {
    return path.join(this.memberDir(id), 'location.json');
  }

  /** Whether `id` is a known shared/recurring location with an approved reference image on disk. */
  public has(id: string): boolean {
    return fs.existsSync(this.referenceImagePath(id));
  }

  /** IDs of every shared location currently populated (has both files). */
  public list(): string[] {
    if (!fs.existsSync(this.baseDir)) return [];
    return fs
      .readdirSync(this.baseDir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .filter((id) => this.has(id));
  }

  public getDefinition(id: string): Location {
    const p = this.definitionPath(id);
    if (!fs.existsSync(p)) {
      throw new Error(`No shared-location definition found for "${id}" at ${p}.`);
    }
    return LocationSchema.parse(JSON.parse(fs.readFileSync(p, 'utf-8')));
  }

  /**
   * Writes/overwrites a shared location's canonical definition + reference
   * image. `sourceImagePath` is copied in (not moved) so the source
   * project's own file is untouched. Refuses to overwrite an existing entry
   * unless `force` is set — promoting a new look over an established
   * location's canonical image is a deliberate, explicit action, never a
   * side effect.
   */
  public save(location: Location, sourceImagePath: string, force = false): void {
    if (this.has(location.id) && !force) {
      throw new Error(
        `Shared location "${location.id}" already exists at ${this.memberDir(location.id)}. ` +
          `Pass --force to overwrite its canonical reference image and definition.`
      );
    }
    fs.mkdirSync(this.memberDir(location.id), { recursive: true });
    fs.copyFileSync(sourceImagePath, this.referenceImagePath(location.id));
    fs.writeFileSync(this.definitionPath(location.id), JSON.stringify(LocationSchema.parse(location), null, 2), 'utf-8');
  }
}
