/**
 * PostToolUse (Edit|Write|MultiEdit): norma del CTO (2026-10-08) para MOD11↔MOD12.
 * La comprobación vive en scripts/lib/merge-gates.mjs, que también corre en pre-commit.
 */

import {
  affectsRejectionCoverage,
  rejectionCoverageFinding,
} from '../../scripts/lib/merge-gates.mjs';
import { PROJECT_DIR, block, readHookInput, toolFilePath } from './lib/hook-input.mjs';

if (affectsRejectionCoverage(toolFilePath(await readHookInput()))) {
  const finding = rejectionCoverageFinding(PROJECT_DIR);
  if (finding) block(finding);
}
