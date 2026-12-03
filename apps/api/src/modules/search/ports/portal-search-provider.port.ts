import { DiscoveryService } from '@nestjs/core';
import type { QueryRunner } from 'typeorm';
import type {
  AccessPermissionKey,
  PortalSearchGroupType,
  PortalSearchIdentifierKind,
  PortalSearchItem,
  PortalSearchQueryKind,
  UserRole,
} from '@iwana/shared';

/**
 * Puerto de ADR-119 D3. Cada módulo dueño implementa un proveedor con sus propios
 * repositorios y lo marca con `@PortalSearchProviderMarker()`; `SearchModule` lo
 * descubre sin importar el módulo. Un proveedor sin roles y permiso válidos no se
 * registra (falla cerrado).
 */
export const PortalSearchProviderMarker = DiscoveryService.createDecorator<void>();

/** Consulta clasificada y normalizada por el servidor (D4). */
export interface PortalSearchClassifiedQuery {
  /** Término recortado y con espacios colapsados. Nunca se registra en logs ni auditoría. */
  readonly normalized: string;
  /** Texto libre apto para coincidencia parcial (≥ 3 caracteres con letras); null si no aplica. */
  readonly text: string | null;
  /** Identificadores candidatos con su forma normalizada; se buscan por igualdad. */
  readonly identifiers: ReadonlyMap<PortalSearchIdentifierKind, string>;
  /** Clase principal, solo para auditoría y respuesta. */
  readonly kind: PortalSearchQueryKind;
  /** La consulta incluye documento, teléfono o correo (sublímite por hora de D1). */
  readonly personal: boolean;
}

export interface PortalSearchActor {
  readonly userId: string;
  readonly role: UserRole;
  readonly permissions: ReadonlySet<AccessPermissionKey>;
}

export interface PortalSearchExecution {
  readonly query: PortalSearchClassifiedQuery;
  readonly actor: PortalSearchActor;
  /** Ítems por grupo, ≤ 10 (D4). */
  readonly limit: number;
  /** Presupuesto del grupo en ms; el proveedor lo aplica con `applyPortalSearchStatementTimeout`. */
  readonly budgetMs: number;
}

export interface PortalSearchProviderResult {
  /** Ítems visibles, con las coincidencias por identificador primero. */
  readonly items: readonly PortalSearchItem[];
  /** Registros visibles que coinciden, calculado después de excluir lo oculto. */
  readonly total: number;
  /** Titulares bloqueados o anonimizados servidos con `canSeeBlocked` (auditoría D9). */
  readonly blockedServed: number;
}

export interface PortalSearchProvider {
  readonly group: PortalSearchGroupType;
  /**
   * Roles de tenant del listado canónico del módulo (D5). Ausente cuando el permiso es la única
   * autoridad del grupo (suscriptores, ADR-120 ola 1); declarado, debe ser no vacío.
   */
  readonly requiredRoles?: readonly UserRole[];
  /**
   * Permiso del listado canónico del módulo (D5). Una lista significa «cualquiera de» (ADR-120
   * ola 4, D-9): el grupo aparece con una de las claves y el proveedor filtra por el alcance.
   */
  readonly requiredPermission: AccessPermissionKey | readonly AccessPermissionKey[];
  /** Tipos de identificador que reconoce por igualdad. */
  readonly identifierKinds: readonly PortalSearchIdentifierKind[];
  /** Admite texto libre (≥ 3 caracteres). */
  readonly searchesText: boolean;
  search(execution: PortalSearchExecution): Promise<PortalSearchProviderResult>;
}

/** Tope del presupuesto que acepta el helper; evita interpolar valores arbitrarios. */
const MAX_STATEMENT_TIMEOUT_MS = 10_000;

/**
 * D7: el presupuesto se aplica en PostgreSQL dentro de la transacción del proveedor, para
 * que el corte libere la conexión. `SET LOCAL` no admite parámetros: el entero se valida.
 */
export async function applyPortalSearchStatementTimeout(
  queryRunner: Pick<QueryRunner, 'query'>,
  budgetMs: number,
): Promise<void> {
  if (!Number.isInteger(budgetMs) || budgetMs < 1 || budgetMs > MAX_STATEMENT_TIMEOUT_MS) {
    throw new Error('Presupuesto de búsqueda inválido.');
  }
  await queryRunner.query(`SET LOCAL statement_timeout = ${budgetMs}`);
}

/** Escapa `%`, `_` y `\` para usar el término en `ILIKE ... ESCAPE '\'` (D7). */
export function escapePortalSearchLikePattern(value: string): string {
  return value.replace(/[\\%_]/gu, '\\$&');
}

/** Claves de `requiredPermission` como lista: el grupo es elegible si se tiene alguna. */
export function portalSearchPermissionKeys(
  provider: Pick<PortalSearchProvider, 'requiredPermission'>,
): readonly AccessPermissionKey[] {
  const { requiredPermission } = provider;
  return typeof requiredPermission === 'string' ? [requiredPermission] : requiredPermission;
}
