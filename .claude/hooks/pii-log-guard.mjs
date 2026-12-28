/**
 * PostToolUse (Edit|Write|MultiEdit): gate «No PII in logs» de AGENTS.md.
 * La comprobación vive en scripts/lib/merge-gates.mjs, que también corre en pre-commit.
 */

import { piiLogFinding } from '../../scripts/lib/merge-gates.mjs';
import { PROJECT_DIR, block, readHookInput, toolFilePath } from './lib/hook-input.mjs';

const finding = piiLogFinding(toolFilePath(await readHookInput()), PROJECT_DIR);
if (finding) block(finding);
