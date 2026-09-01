#!/usr/bin/env node
import { Command } from 'commander';
import { createProjectCommand } from '../src/cli/commands/create.js';
import { testFlowCommand } from '../src/cli/commands/test-flow.js';
import { testVideoCommand } from '../src/cli/commands/test-video.js';
import { testPipelineCommand } from '../src/cli/commands/test-pipeline.js';
import { generateReferencesCommand } from '../src/cli/commands/generate-references.js';

const program = new Command();

program
  .name('ghibli')
  .description('Local, developer-friendly Ghibli-style AI video production automation system')
  .version('0.1.0');

program
  .command('create')
  .description('Create a new Ghibli video project from a story idea')
  .argument('<prompt>', 'Story theme or prompt description')
  .option('-i, --id <id>', 'Custom project ID')
  .action(async (prompt: string, options: { id?: string }) => {
    try {
      await createProjectCommand(prompt, options);
    } catch (err: any) {
      console.error('Execution error:', err.message || err);
      process.exit(1);
    }
  });

program
  .command('generate-references')
  .description('Generate master reference sheets for characters and locations')
  .option('-p, --project <projectId>', 'Project ID (default: test-pipeline-3-scenes)')
  .option('-d, --debug', 'Keep browser open on failure for manual inspection')
  .action(async (options: { project?: string; debug?: boolean }) => {
    try {
      await generateReferencesCommand(options);
    } catch (err: any) {
      console.error('Reference generation error:', err.message || err);
      process.exit(1);
    }
  });

program
  .command('test-flow')
  .description('Run Phase 4A single-image POC with Google Flow')
  .argument('[prompt]', 'Optional test prompt override')
  .option('-d, --debug', 'Keep browser open on failure for manual inspection')
  .action(async (prompt?: string, options?: { debug?: boolean }) => {
    try {
      await testFlowCommand(prompt, options);
    } catch (err: any) {
      console.error('POC error:', err.message || err);
      process.exit(1);
    }
  });

program
  .command('test-video')
  .description('Run Phase 4B single-scene image-to-video (Veo) POC with Google Flow')
  .option('-p, --prompt <prompt>', 'Custom motion prompt')
  .option('-i, --image <imagePath>', 'Custom source keyframe image path')
  .option('-d, --debug', 'Keep browser open on failure for manual inspection')
  .action(async (options: { prompt?: string; image?: string; debug?: boolean }) => {
    try {
      await testVideoCommand(options);
    } catch (err: any) {
      console.error('Video POC error:', err.message || err);
      process.exit(1);
    }
  });

program
  .command('test-pipeline')
  .description('Run Phase 4C/4D/4E multi-scene integration test with Google Flow')
  .option('-s, --scenes <count>', 'Number of scenes to execute (default: 2)', '2')
  .option('-p, --project <projectId>', 'Project ID (default: test-pipeline-2-scenes)')
  .option('-d, --debug', 'Keep browser open on failure for manual inspection')
  .action(async (options: { scenes?: string; project?: string; debug?: boolean }) => {
    try {
      await testPipelineCommand(options);
    } catch (err: any) {
      console.error('Pipeline test error:', err.message || err);
      process.exit(1);
    }
  });

program.parse(process.argv);
