import { SetMetadata } from '@nestjs/common';

export const BLOCKED_DATA_READ_ALTERNATIVE_KEY = 'blockedDataReadAlternative';

/**
 * ADR-120 ola 5 (H3, SR5-01): excepción heredada de la lectura de subrecursos del expediente. Quien
 * tiene `privacy.read` o `crm.blocked-data.read` pasa el guard sin la clave de la ruta; el handler
 * solo le sirve un titular bloqueado y lo audita. Sobre uno no bloqueado responde 403.
 */
export const BlockedDataReadAlternative = () =>
  SetMetadata(BLOCKED_DATA_READ_ALTERNATIVE_KEY, true);
