// Quiet Index Drift sandbox entrypoint (Node 22, standard library only).
// The make.fun grading sandbox is offline with env_secrets: false, so this
// entrypoint only hands in the bind receipt: it copies PREDICTED.json from
// the repository root to /output/PREDICTED.json. Live trading happens on
// the entrant's own machine via node/bot.mjs, never in the sandbox.

import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const repoDir = process.env.MAKEFUN_BOT_DIR ?? '/bot';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const source = join(repoDir, 'PREDICTED.json');
const target = join(outputDir, 'PREDICTED.json');

if (!existsSync(source)) {
  console.error(`bind receipt missing: ${source} not found`);
  process.exit(1);
}
mkdirSync(outputDir, { recursive: true });
copyFileSync(source, target);
console.log(`PREDICTED.json handed in: ${source} -> ${target}`);
