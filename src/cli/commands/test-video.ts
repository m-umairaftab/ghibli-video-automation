import * as path from 'path';
import * as fs from 'fs';
import chalk from 'chalk';
import { FlowClient } from '../../flow/client.js';
import { resolveBrowserEngine } from '../shared.js';

export interface TestVideoOptions {
  debug?: boolean;
  image?: string;
  prompt?: string;
  browser?: string;
}

export async function testVideoCommand(options: TestVideoOptions = {}) {
  const defaultMotionPrompt =
    'Subtle cinematic motion. Gentle summer rain continues falling around the countryside cottage. Warm amber light softly flickers through the windows. Leaves and grass move naturally in the breeze. Very slow cinematic camera push-in. Preserve the exact composition, architecture, colors, and visual identity of the source image. No sudden camera movement, no deformation, no new characters.';

  const motionPrompt = options.prompt || defaultMotionPrompt;
  const testProjectId = 'test-poc-project';
  const imagePath = options.image || path.resolve(process.cwd(), `projects/${testProjectId}/scenes/scene-01/image.png`);
  const outputPath = path.resolve(process.cwd(), `projects/${testProjectId}/scenes/scene-01/raw-video.mp4`);
  const logsDir = path.resolve(process.cwd(), `projects/${testProjectId}/logs`);

  console.log(chalk.bold.cyan('\n🎬 GOOGLE FLOW SINGLE-VIDEO (VEO) PROOF OF CONCEPT (POC)'));
  console.log(chalk.gray(`Source Image:        ${imagePath}`));
  console.log(chalk.gray(`Target Output Video: ${outputPath}`));
  console.log(chalk.gray(`Target Duration:     10 seconds`));
  console.log(chalk.gray(`Motion Prompt:       "${motionPrompt.slice(0, 80)}..."\n`));

  if (!fs.existsSync(imagePath)) {
    console.error(chalk.red(`Error: Source keyframe image not found at: ${imagePath}`));
    console.log(chalk.yellow('Please run `pnpm ghibli test-flow` first to generate the keyframe image.'));
    process.exit(1);
  }

  const client = new FlowClient({
    browserEngine: resolveBrowserEngine(options.browser),
    headless: false,
    debug: options.debug,
  });

  try {
    const savedPath = await client.generateSingleVideoPOC(
      imagePath,
      motionPrompt,
      outputPath,
      logsDir,
      10 // 10 seconds duration
    );

    const stats = fs.statSync(savedPath);
    console.log(chalk.bold.green(`\n🎉 Image-to-Video POC Completed Successfully!`));
    console.log(chalk.white(`Output Asset:   ${savedPath}`));
    console.log(chalk.white(`File Size:      ${(stats.size / 1024 / 1024).toFixed(2)} MB\n`));
  } catch (err: any) {
    console.error(chalk.red(`\nVideo POC Execution failed: ${err.message}`));
    console.log(chalk.yellow(`Check error screenshot and details in: ${logsDir}`));
    process.exit(1);
  }
}
