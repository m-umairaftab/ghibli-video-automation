import * as path from 'path';
import chalk from 'chalk';
import { ProjectStore } from '../../storage/project-store.js';
import { ProjectStateManager } from '../../pipeline/project-state.js';
import { SharedCharacterLibrary } from '../../storage/shared-character-library.js';
import { MediaValidator } from '../../pipeline/validator.js';

export interface ShareCharacterOptions {
  project: string;
  as?: string;
  force?: boolean;
}

/**
 * Promotes an already-generated, approved character from one project into
 * the cross-project shared-characters/ library (see
 * SharedCharacterLibrary / CLAUDE.md "Shared character library"), so it can
 * be reused — via a plain local-file copy, never a fresh Flow generation —
 * in any other project's own, separate Flow workspace.
 *
 * Deliberately a distinct, explicit action (never automatic): a project
 * generating a character is not by itself a statement that this is the
 * character's permanent, canonical look — the author decides that here,
 * once, after reviewing the generated image.
 */
export async function shareCharacterCommand(characterId: string, options: ShareCharacterOptions): Promise<void> {
  const store = new ProjectStore();
  const story = store.getStory(options.project);
  const character = story.characters.find((c) => c.id === characterId);
  if (!character) {
    console.error(chalk.bold.red(`\n❌ Character "${characterId}" not found in story.json for "${options.project}".`));
    process.exit(1);
  }

  const projDir = store.getProjectDir(options.project);
  const stateManager = new ProjectStateManager(projDir);
  const state = stateManager.exists() ? stateManager.load() : undefined;
  const assetState = state?.characters[characterId];

  if (assetState?.status !== 'GENERATED' || !assetState.referenceImagePath) {
    console.error(
      chalk.bold.red(`\n❌ Character "${characterId}" has no GENERATED reference in "${options.project}" yet.`) +
        chalk.gray(`\n   Run \`pnpm ghibli references --project ${options.project} --only ${characterId}\` first, then try again.`)
    );
    process.exit(1);
  }

  const absoluteImagePath = path.resolve(projDir, assetState.referenceImagePath);
  const imageCheck = MediaValidator.validateImage(absoluteImagePath);
  if (!imageCheck.valid) {
    console.error(chalk.bold.red(`\n❌ "${options.project}"'s reference image for "${characterId}" failed validation: ${imageCheck.error}`));
    process.exit(1);
  }

  const sharedId = options.as || characterId;
  const library = new SharedCharacterLibrary();

  try {
    library.save({ ...character, id: sharedId }, absoluteImagePath, options.force);
  } catch (err: any) {
    console.error(chalk.bold.red(`\n❌ ${err.message}`));
    process.exit(1);
  }

  console.log(chalk.bold.green(`\n✅ Shared character "${sharedId}" saved to ${library.memberDir(sharedId)}`));
  console.log(
    chalk.gray(
      `   To reuse in another project: copy shared-characters/${sharedId}/character.json's contents verbatim into\n` +
        `   that project's story.json characters[] array (keep the id "${sharedId}"), then reference "${sharedId}" in\n` +
        `   any scene's characterIds. \`pnpm ghibli references\` there will sync the image from this library automatically —\n` +
        `   no Flow generation, no credits.`
    )
  );
}
