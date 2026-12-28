/**
 * PostToolUse (Edit|Write|MultiEdit): gate «Migrations reversible» de AGENTS.md.
 * La escritura ya ocurrió: el aviso vuelve a Claude para que complete el registro en el
 * mismo turno. La comprobación vive en scripts/lib/merge-gates.mjs (también en pre-commit).
 */

import { tenantMigrationFinding } from '../../scripts/lib/merge-gates.mjs';
import { PROJECT_DIR, block, readHookInput, toolFilePath } from './lib/hook-input.mjs';

const finding = tenantMigrationFinding(toolFilePath(await readHookInput()), PROJECT_DIR);
if (finding) block(finding);
