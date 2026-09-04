import * as readline from 'readline';
import chalk from 'chalk';

export class HumanInteraction {
  /**
   * Prompts the user in terminal to complete an action in the visible browser and wait for ENTER.
   */
  public static async waitForUserConfirmation(message: string): Promise<void> {
    console.log('\n' + chalk.yellow.bold('⚠️  HUMAN INTERACTION REQUIRED:'));
    console.log(chalk.yellow(message));
    console.log(chalk.cyan('👉 Please complete the action in the opened browser window.'));
    console.log(chalk.bold('Press [ENTER] here once you have finished to continue...'));

    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });

    return new Promise((resolve) => {
      rl.question('', () => {
        rl.close();
        console.log(chalk.green('✅ Confirmation received. Resuming automation...\n'));
        resolve();
      });
    });
  }
}
