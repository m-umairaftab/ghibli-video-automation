import * as path from 'path';
import chalk from 'chalk';
import { FlowClient } from '../../flow/client.js';
import { resolveBrowserEngine } from '../shared.js';

export interface TestFlowOptions {
  debug?: boolean;
  browser?: string;
}

export async function testFlowCommand(customPrompt?: string, options: TestFlowOptions = {}) {
  const testPrompt =
    customPrompt ||
    'Hand-drawn Japanese countryside cottage in gentle summer rain, warm amber window light, soft watercolor textures, cinematic environmental composition.';

  const testProjectId = 'test-poc-project';
  const outputPath = path.resolve(process.cwd(), `projects/${testProjectId}/scenes/scene-01/image.png`);
  const logsDir = path.resolve(process.cwd(), `projects/${testProjectId}/logs`);

  console.log(chalk.bold.cyan('\n🧪 GOOGLE FLOW SINGLE-IMAGE PROOF OF CONCEPT (POC)'));
  console.log(chalk.gray(`Test Prompt: "${testPrompt}"`));
  console.log(chalk.gray(`Target Output Path: ${outputPath}`));
  if (options.debug) {
    console.log(chalk.magenta('🔍 Debug flag active: browser will pause on failure for manual inspection.'));
  }
  console.log();

  const client = new FlowClient({
    browserEngine: resolveBrowserEngine(options.browser),
    headless: false,
    debug: options.debug,
  });

  try {
    const savedPath = await client.generateSingleImagePOC(testPrompt, outputPath, logsDir);
    console.log(chalk.bold.green(`\n🎉 Proof of Concept Completed Successfully!`));
    console.log(chalk.white(`Output Asset: ${savedPath}\n`));
  } catch (err: any) {
    console.error(chalk.red(`\nPOC Execution failed: ${err.message}`));
    console.log(chalk.yellow(`Check error screenshot and details in: ${logsDir}`));
    process.exit(1);
  }
}
