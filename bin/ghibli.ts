#!/usr/bin/env node
import { Command } from 'commander';
import { initCommand } from '../src/cli/commands/init.js';
import { validateCommand } from '../src/cli/commands/validate.js';
import { compileCommand } from '../src/cli/commands/compile.js';
import { referencesCommand } from '../src/cli/commands/references.js';
import { scenesCommand } from '../src/cli/commands/scenes.js';
import { runCommand } from '../src/cli/commands/run.js';
import { composeCommand } from '../src/cli/commands/compose.js';
import { statusCommand } from '../src/cli/commands/status.js';
import { projectsCommand } from '../src/cli/commands/projects.js';
import { characterSyncCommand } from '../src/cli/commands/character.js';
import { locationSyncCommand } from '../src/cli/commands/location.js';
import { shareCharacterCommand } from '../src/cli/commands/share-character.js';
import { shareLocationCommand } from '../src/cli/commands/share-location.js';
import { testFlowCommand } from '../src/cli/commands/test-flow.js';
import { testVideoCommand } from '../src/cli/commands/test-video.js';
import { importVideoCommand } from '../src/cli/commands/import-video.js';

const program = new Command();

program
  .name('ghibli')
  .description('Local, developer-friendly persistent AI video production automation system')
  .version('0.2.0');

program
  .command('init')
  .description('Scaffold a new persistent production project (story.json is then authored directly)')
  .argument('<project-id>', 'Project identifier (directory name under projects/)')
  .option('-t, --theme <theme>', 'Optional theme brief, printed for reference')
  .action(async (projectId: string, options: { theme?: string }) => {
    try {
      await initCommand(projectId, options);
    } catch (err: any) {
      console.error('Init error:', err.message || err);
      process.exit(1);
    }
  });

program
  .command('validate')
  .description('Schema + structural lint check of story.json (no browser)')
  .argument('<project-id>', 'Project identifier')
  .action(async (projectId: string) => {
    try {
      await validateCommand(projectId);
    } catch (err: any) {
      console.error('Validate error:', err.message || err);
      process.exit(1);
    }
  });

program
  .command('compile')
  .description('Recompute hashes, mark stale items, write per-scene prompt files (no browser)')
  .argument('<project-id>', 'Project identifier')
  .action(async (projectId: string) => {
    try {
      await compileCommand(projectId);
    } catch (err: any) {
      console.error('Compile error:', err.message || err);
      process.exit(1);
    }
  });

program
  .command('references')
  .description('Generate/validate master character & location reference images')
  .requiredOption('-p, --project <projectId>', 'Project ID')
  .option('--only <ids>', 'Comma-separated character/location IDs to restrict to')
  .option('-f, --force', 'Regenerate even if the current reference is valid and up to date')
  .option('-d, --debug', 'Keep browser open on failure for manual inspection')
  .option('-b, --browser <engine>', 'Browser engine: chrome (default) or safari', 'chrome')
  .action(async (options) => {
    try {
      await referencesCommand(options);
    } catch (err: any) {
      console.error('References error:', err.message || err);
      process.exit(1);
    }
  });

program
  .command('scenes')
  .description('Generate scene keyframe images + image-to-video clips (requires references to be GENERATED first)')
  .requiredOption('-p, --project <projectId>', 'Project ID')
  .option('--only <sceneNumbers>', 'Comma-separated scene numbers to restrict to')
  .option('--from <sceneNumber>', 'Run every scene numbered >= this')
  .option('-f, --force', 'Regenerate even if valid media already exists')
  .option('--video-timeout <seconds>', "How long to wait for one scene's clip before moving on (default 600); a timed-out render is collected free on the next run")
  .option('-d, --debug', 'Keep browser open on failure for manual inspection')
  .option('-b, --browser <engine>', 'Browser engine: chrome (default) or safari', 'chrome')
  .action(async (options) => {
    try {
      await scenesCommand(options);
    } catch (err: any) {
      console.error('Scenes error:', err.message || err);
      process.exit(1);
    }
  });

program
  .command('run')
  .description('Orchestrator: compile -> references -> scenes -> compose, one browser session, idempotent/resumable')
  .requiredOption('-p, --project <projectId>', 'Project ID')
  .option('-d, --debug', 'Keep browser open on failure for manual inspection')
  .option('--skip-compose', 'Stop after scenes; do not assemble the final film')
  .option('--video-timeout <seconds>', "How long to wait for one scene's clip before moving on (default 600); a timed-out render is collected free on the next run")
  .option('-b, --browser <engine>', 'Browser engine: chrome (default) or safari', 'chrome')
  .action(async (options) => {
    try {
      await runCommand(options);
    } catch (err: any) {
      console.error('Run error:', err.message || err);
      process.exit(1);
    }
  });

program
  .command('compose')
  .description('Assemble per-scene clips into the final film — transitions, colour grade, audio levelling (local FFmpeg, no browser, no credits)')
  .requiredOption('-p, --project <projectId>', 'Project ID')
  .option('-f, --force', 'Rebuild even if the composition is unchanged')
  .option('--dry-run', 'Print the FFmpeg command that would run, without executing it')
  .option('-o, --only <sceneNumbers>', "Comma-separated scene numbers to restrict to (mode: 'per-scene' projects only)")
  .action(async (options: { project: string; force?: boolean; dryRun?: boolean; only?: string }) => {
    try {
      await composeCommand(options);
    } catch (err: any) {
      console.error('Compose error:', err.message || err);
      process.exit(1);
    }
  });

program
  .command('status')
  .description('Print pipeline-state.json as a status table (no browser)')
  .argument('<project-id>', 'Project identifier')
  .action(async (projectId: string) => {
    try {
      await statusCommand(projectId);
    } catch (err: any) {
      console.error('Status error:', err.message || err);
      process.exit(1);
    }
  });

program
  .command('projects')
  .description('List every project under projects/ with a one-line scene/film-completion summary (no browser)')
  .action(async () => {
    try {
      await projectsCommand();
    } catch (err: any) {
      console.error('Projects error:', err.message || err);
      process.exit(1);
    }
  });

program
  .command('character')
  .description('Sync one character after editing story.json: recompile + regenerate just its reference')
  .argument('<character-id>', 'Character ID as it appears in story.json')
  .requiredOption('-p, --project <projectId>', 'Project ID')
  .option('-f, --force', 'Regenerate even if the definition hash has not changed')
  .option('-d, --debug', 'Keep browser open on failure for manual inspection')
  .option('-b, --browser <engine>', 'Browser engine: chrome (default) or safari', 'chrome')
  .action(async (characterId: string, options) => {
    try {
      await characterSyncCommand(characterId, options);
    } catch (err: any) {
      console.error('Character error:', err.message || err);
      process.exit(1);
    }
  });

program
  .command('location')
  .description('Sync one location after editing story.json: recompile + regenerate just its reference')
  .argument('<location-id>', 'Location ID as it appears in story.json')
  .requiredOption('-p, --project <projectId>', 'Project ID')
  .option('-f, --force', 'Regenerate even if the definition hash has not changed')
  .option('-d, --debug', 'Keep browser open on failure for manual inspection')
  .option('-b, --browser <engine>', 'Browser engine: chrome (default) or safari', 'chrome')
  .action(async (locationId: string, options) => {
    try {
      await locationSyncCommand(locationId, options);
    } catch (err: any) {
      console.error('Location error:', err.message || err);
      process.exit(1);
    }
  });

program
  .command('share-character')
  .description(
    'Promote an already-generated, approved character from one project into shared-characters/ — reused by copy, not Flow regeneration, in any other project'
  )
  .argument('<character-id>', 'Character ID as it appears in the source project\'s story.json')
  .requiredOption('-p, --project <projectId>', 'Source project ID (must already have this character GENERATED)')
  .option('--as <sharedId>', 'ID to save it under in shared-characters/ (default: same as <character-id>)')
  .option('-f, --force', 'Overwrite an existing shared-characters/ entry')
  .action(async (characterId: string, options) => {
    try {
      await shareCharacterCommand(characterId, options);
    } catch (err: any) {
      console.error('Share-character error:', err.message || err);
      process.exit(1);
    }
  });

program
  .command('share-location')
  .description(
    'Promote an already-generated, approved location from one project into shared-locations/ — reused by copy, not Flow regeneration, in any other project'
  )
  .argument('<location-id>', 'Location ID as it appears in the source project\'s story.json')
  .requiredOption('-p, --project <projectId>', 'Source project ID (must already have this location GENERATED)')
  .option('--as <sharedId>', 'ID to save it under in shared-locations/ (default: same as <location-id>)')
  .option('-f, --force', 'Overwrite an existing shared-locations/ entry')
  .action(async (locationId: string, options) => {
    try {
      await shareLocationCommand(locationId, options);
    } catch (err: any) {
      console.error('Share-location error:', err.message || err);
      process.exit(1);
    }
  });

program
  .command('test-flow')
  .description('Single-image proof-of-concept smoke test with Google Flow (independent of any project)')
  .argument('[prompt]', 'Optional test prompt override')
  .option('-d, --debug', 'Keep browser open on failure for manual inspection')
  .option('-b, --browser <engine>', 'Browser engine: chrome (default) or safari', 'chrome')
  .action(async (prompt?: string, options?: { debug?: boolean; browser?: string }) => {
    try {
      await testFlowCommand(prompt, options);
    } catch (err: any) {
      console.error('POC error:', err.message || err);
      process.exit(1);
    }
  });

program
  .command('test-video')
  .description('Single-scene image-to-video (Veo) proof-of-concept smoke test (independent of any project)')
  .option('-p, --prompt <prompt>', 'Custom motion prompt')
  .option('-i, --image <imagePath>', 'Custom source keyframe image path')
  .option('-d, --debug', 'Keep browser open on failure for manual inspection')
  .option('-b, --browser <engine>', 'Browser engine: chrome (default) or safari', 'chrome')
  .action(async (options: { prompt?: string; image?: string; debug?: boolean; browser?: string }) => {
    try {
      await testVideoCommand(options);
    } catch (err: any) {
      console.error('Video POC error:', err.message || err);
      process.exit(1);
    }
  });

program
  .command('import-video')
  .description(
    'Register a scene video downloaded by hand from Flow\'s own UI (fallback for when Flow\'s render queue outlasts a single run\'s wait window) — validates and updates pipeline-state.json, no browser, no new generation'
  )
  .argument('<scene-number>', 'Scene number (e.g. 3)')
  .requiredOption('-p, --project <projectId>', 'Project ID')
  .option('-f, --file <path>', 'Path to the downloaded video file (default: scenes/scene-NN/video.mp4, i.e. already saved in place)')
  .action(async (sceneNumber: string, options: { project: string; file?: string }) => {
    try {
      await importVideoCommand(sceneNumber, options);
    } catch (err: any) {
      console.error('Import-video error:', err.message || err);
      process.exit(1);
    }
  });

program.parse(process.argv);
