import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { runInTenantSchema, TenantContext } from '@iwana/db';
import {
  AccessPermissionKey,
  UserRole,
  UserStatus,
  type PortalSearchIdentifierKind,
  type PortalSearchItem,
} from '@iwana/shared';
import { hashEmail } from '../../common/crypto/hash-email.util';
import { resolvePiiHashKey } from '../../common/crypto/pii-hash-key.util';
import {
  applyPortalSearchStatementTimeout,
  escapePortalSearchLikePattern,
  PortalSearchProviderMarker,
  type PortalSearchExecution,
  type PortalSearchProvider,
  type PortalSearchProviderResult,
} from '../search/ports/portal-search-provider.port';

interface UserRow {
  id: string;
  first_name: string | null;
  last_name: string | null;
  role: UserRole;
  status: UserStatus;
  matched_by: PortalSearchIdentifierKind | null;
  total: string;
}

/**
 * Usuarios internos por nombre, o por correo exacto (HMAC); el correo no se devuelve
 * (ADR-119 §2.1). Sin techo de rol: lo gobierna `users.read`, como `GET /users` (ADR-120 ola 7, D-8).
 */
@PortalSearchProviderMarker()
@Injectable()
export class UsersPortalSearchProvider implements PortalSearchProvider {
  readonly group = 'user' as const;
  readonly requiredPermission = AccessPermissionKey.USERS_READ;
  readonly identifierKinds: PortalSearchIdentifierKind[] = ['email'];
  readonly searchesText = true;

  private readonly piiHashKey: Buffer;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    configService: ConfigService,
  ) {
    this.piiHashKey = resolvePiiHashKey(configService);
  }

  async search({
    query,
    actor,
    limit,
    budgetMs,
  }: PortalSearchExecution): Promise<PortalSearchProviderResult> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const email = query.identifiers.get('email');
    const emailMatch = 'u.email_hmac = $2';

    const rows = await runInTenantSchema(this.dataSource, schemaName, async (queryRunner) => {
      await applyPortalSearchStatementTimeout(queryRunner, budgetMs);
      return (await queryRunner.query(
        `SELECT * FROM (
           SELECT u.id, u.first_name, u.last_name, u.role, u.status,
                  CASE WHEN ${emailMatch} THEN 'email' END AS matched_by,
                  COUNT(*) OVER () AS total
             FROM users u
            WHERE u.tenant_id = $1
              AND u.deleted_at IS NULL
              AND (${emailMatch}
                OR ($3::text IS NOT NULL AND (u.first_name ILIKE $3 ESCAPE '\\'
                  OR u.last_name ILIKE $3 ESCAPE '\\'
                  OR concat_ws(' ', u.first_name, u.last_name) ILIKE $3 ESCAPE '\\')))
         ) matched
         ORDER BY matched.matched_by IS NULL, matched.first_name, matched.last_name, matched.id
         LIMIT $4`,
        [
          tenantId,
          email ? hashEmail(email, this.piiHashKey) : null,
          query.text ? `%${escapePortalSearchLikePattern(query.text)}%` : null,
          limit,
        ],
      )) as UserRow[];
    });

    // D-3: la categoría es un campo de seguridad; sin `users.security.read` no sale.
    const withSecurity = actor.permissions.has(AccessPermissionKey.USERS_SECURITY_READ);
    const items = rows.map((row): PortalSearchItem => {
      const name = [row.first_name, row.last_name].filter(Boolean).join(' ').trim();
      return {
        type: 'user' as const,
        id: row.id,
        title: name ? name.slice(0, 200) : null,
        ...(withSecurity ? { role: row.role } : {}),
        status: row.status,
        matchedBy: row.matched_by,
      };
    });
    return { items, total: Number(rows[0]?.total ?? 0), blockedServed: 0 };
  }
}
