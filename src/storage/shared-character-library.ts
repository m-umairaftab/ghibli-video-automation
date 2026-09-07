import * as fs from 'fs';
import * as path from 'path';
import { Character, CharacterSchema } from '../core/types.js';

/**
 * A small cross-project library of recurring characters (e.g. a family cast
 * that appears across many independent story projects, each with its own
 * separate, persistent Flow workspace). Deliberately NOT tied to Flow at
 * all: `references` never re-generates one of these through Flow's chat —
 * it copies the already-approved reference image from here into the
 * requesting project's own `characters/` folder, then that local file is
 * uploaded (attachReferenceImages) into that project's workspace exactly
 * the way any other reference image already is. See CLAUDE.md "Shared
 * character library (recurring cast across projects)".
 *
 *   shared-characters/<id>/character.json   full Character-schema definition
 *   shared-characters/<id>/reference.png    the approved master reference image
 *
 * Population is manual/explicit (via `pnpm ghibli share-character`) — a
 * project generating a character through Flow never automatically promotes
 * it here, so an experimental or rejected look can never silently become
 * the shared canonical one.
 */
export class SharedCharacterLibrary {
  private baseDir: string;

  constructor(baseDir = 'shared-characters') {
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
    return path.join(this.memberDir(id), 'character.json');
  }

  /** Whether `id` is a known shared/recurring character with an approved reference image on disk. */
  public has(id: string): boolean {
    return fs.existsSync(this.referenceImagePath(id));
  }

  /** IDs of every shared character currently populated (has both files). */
  public list(): string[] {
    if (!fs.existsSync(this.baseDir)) return [];
    return fs
      .readdirSync(this.baseDir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .filter((id) => this.has(id));
  }

  public getDefinition(id: string): Character {
    const p = this.definitionPath(id);
    if (!fs.existsSync(p)) {
      throw new Error(`No shared-character definition found for "${id}" at ${p}.`);
    }
    return CharacterSchema.parse(JSON.parse(fs.readFileSync(p, 'utf-8')));
  }

  /**
   * Writes/overwrites a shared character's canonical definition + reference
   * image. `sourceImagePath` is copied in (not moved) so the source
   * project's own file is untouched. Refuses to overwrite an existing entry
   * unless `force` is set — promoting a new look over an established family
   * member's canonical image is a deliberate, explicit action, never a side
   * effect.
   */
  public save(character: Character, sourceImagePath: string, force = false): void {
    if (this.has(character.id) && !force) {
      throw new Error(
        `Shared character "${character.id}" already exists at ${this.memberDir(character.id)}. ` +
          `Pass --force to overwrite its canonical reference image and definition.`
      );
    }
    fs.mkdirSync(this.memberDir(character.id), { recursive: true });
    fs.copyFileSync(sourceImagePath, this.referenceImagePath(character.id));
    fs.writeFileSync(this.definitionPath(character.id), JSON.stringify(CharacterSchema.parse(character), null, 2), 'utf-8');
  }
}
