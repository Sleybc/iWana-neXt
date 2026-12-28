#!/usr/bin/env node
/**
 * Pre-commit (lint-staged): los controles de los hooks de Claude Code sobre los archivos
 * en stage, para que apliquen con cualquier asistente y también a ediciones por shell.
 */

import process from 'node:process';

import {
  affectsRejectionCoverage,
  piiLogFinding,
  rejectionCoverageFinding,
  tenantMigrationFinding,
} from './lib/merge-gates.mjs';

const root = process.cwd();
const files = process.argv.slice(2).map((file) => file.replaceAll('\\', '/'));

const findings = [
  ...files.flatMap((file) => [piiLogFinding(file, root), tenantMigrationFinding(file, root)]),
  files.some(affectsRejectionCoverage) ? rejectionCoverageFinding(root) : undefined,
].filter(Boolean);

if (findings.length > 0) {
  process.stderr.write(`${findings.join('\n')}\n`);
  process.exitCode = 1;
}
