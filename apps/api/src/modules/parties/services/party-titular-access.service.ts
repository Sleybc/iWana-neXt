import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Request } from 'express';
import { DataSource, type QueryRunner } from 'typeorm';
import { runInTenantSchema, summarizeErrorForLog, TenantContext } from '@iwana/db';
import { AccessPermissionKey, AuditAction, PartyRoleStatus, PartyRoleType } from '@iwana/shared';
import { AuditService } from '../../audit/audit.service';
import type { AuditEntryInput } from '../../audit/interfaces/audit-entry.interface';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { titularAnonymizedConflict } from '../../crm/subscribers/guards/titular-anonymized-conflict';
import { IPrivacyMarksReadPort } from '../../privacy/ports/privacy-marks-read.port';
import type { Party } from '../entities/party.entity';

/** Quién lee: decide si ve los datos de un titular bloqueado y queda en la auditoría. */
export interface PartyReader {
  userId: string;
  role: string;
  permissions: readonly string[];
}

export type PartyReadResource = 'Party' | 'PartyContact' | 'PartyList';

/** Comprobación que una escritura ejecuta dentro de su propia transacción. */
export type PartyWriteGuard = (qr: QueryRunner) => Promise<void>;

/** Fila de listado de un titular bloqueado: ningún dato personal. */
export interface RestrictedPartyRow extends Pick<
  Party,
  'id' | 'status' | 'partyType' | 'createdAt' | 'updatedAt'
> {
  privacyRestricted: true;
}

export type PartyListRow = (Party & { privacyRestricted: false }) | RestrictedPartyRow;

/** Control del titular sobre el listado, dentro de la transacción de la consulta. */
export interface PartyListGuard {
  /** Terceros que no pueden coincidir con un filtro sobre sus datos. */
  unmatchable(qr: QueryRunner): Promise<string[]>;
  serve(qr: QueryRunner, parties: Party[]): Promise<PartyListRow[]>;
}

/**
 * Supresión, bloqueo y constancia de acceso de un tercero para las rutas de Parties.
 * ADR-120 no fija la política de Parties: solo `privacy.read`, sin el permiso de CRM.
 */
@Injectable()
export class PartyTitularAccessService {
  private readonly logger = new Logger(PartyTitularAccessService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(IPrivacyMarksReadPort) private readonly privacyMarks: IPrivacyMarksReadPort,
    private readonly auditService: AuditService,
  ) {}

  /**
   * Toda escritura pasa por aquí: bloquea la fila del tercero hasta el fin de la transacción y
   * relee la supresión y la marca, para no cruzarse con ninguna de las dos.
   */
  async assertWritable(qr: QueryRunner, partyId: string): Promise<void> {
    const party = await this.findParty(qr, partyId, true);
    if (await this.isBlocked(qr, partyId, party)) throw this.editBlocked();
  }

  writeGuard(partyId: string): PartyWriteGuard {
    return (qr) => this.assertWritable(qr, partyId);
  }

  /**
   * Retiro de un rol. Con el tercero bloqueado solo pasa el de proveedor sin terminar: sin esa
   * salida, al vencer el plazo sus datos no se podrían suprimir. Deja la constancia en la misma
   * transacción (la ruta lleva `@SkipAudit()`), así que sin ella no se quita.
   */
  roleRemovalGuard(
    partyId: string,
    roleId: string,
    user: Pick<JwtPayload, 'sub'>,
    request: Pick<Request, 'ip' | 'headers'>,
  ): PartyWriteGuard {
    return async (qr) => {
      const party = await this.findParty(qr, partyId, true);
      const blocked = await this.isBlocked(qr, partyId, party);
      const [role] = (await qr.query(
        `SELECT role, (valid_to IS NULL OR valid_to > clock_timestamp()) AS unfinished
           FROM party_role WHERE id = $1 AND party_id = $2 FOR UPDATE`,
        [roleId, partyId],
      )) as Array<{ role: string; unfinished: boolean }>;
      if (blocked && !(role?.role === PartyRoleType.SUPPLIER && role.unfinished)) {
        throw this.editBlocked();
      }
      // Sin rol responde el servicio con su 404.
      if (!role) return;
      await this.auditOrFail(
        qr,
        {
          action: AuditAction.UPDATE,
          entityType: 'Parties',
          entityId: partyId,
          userId: user.sub,
          ipAddress: request.ip ?? null,
          userAgent: request.headers['user-agent'] ?? null,
          changedFields: ['status', 'validTo'],
          newValue: {
            roleId: roleId.toLowerCase(),
            role: role.role,
            status: PartyRoleStatus.INACTIVE,
            ...(blocked && { privacyMark: 'DATOS_BLOQUEADOS' }),
          },
        },
        'el retiro del rol',
        'No se pudo registrar el retiro del rol. No se aplicaron cambios.',
      );
    };
  }

  /**
   * Control de las lecturas de un tercero: 404 si no existe, 403 si está bloqueado y falta
   * `privacy.read`, y constancia de la lectura protegida antes de entregar lo leído.
   */
  async readProtected<T>(
    partyId: string,
    reader: PartyReader,
    resource: PartyReadResource,
    load: (qr: QueryRunner) => Promise<T>,
    served: (data: T) => number,
  ): Promise<T> {
    const { schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const party = await this.findParty(qr, partyId, false);
      const blocked = await this.isBlocked(qr, partyId, party);
      if (blocked && !this.canReadBlocked(reader)) {
        throw new ForbiddenException({
          code: 'PRIVACY_DATA_BLOCKED',
          message: 'Los datos de este titular están bloqueados para lectura.',
        });
      }

      const data = await load(qr);
      if (blocked) await this.auditBlockedRead(qr, partyId, reader, resource, served(data));
      return data;
    });
  }

  /**
   * Sin `privacy.read`, un bloqueado sale como fila restringida (total y páginas cuadran) y no
   * coincide con filtros sobre sus datos. Con el permiso sale completo y queda una constancia.
   */
  listGuard(reader: PartyReader): PartyListGuard {
    return {
      unmatchable: async (qr) =>
        this.canReadBlocked(reader)
          ? []
          : this.privacyMarks.partyIdsWithActiveMark('DATOS_BLOQUEADOS', { manager: qr.manager }),
      serve: async (qr, parties) => {
        const blocked = await this.blockedIds(
          qr,
          parties.map((party) => party.id),
        );
        const restrict = !this.canReadBlocked(reader);
        if (blocked.size > 0 && !restrict) {
          await this.auditBlockedRead(qr, 'N/A', reader, 'PartyList', blocked.size);
        }
        return parties.map((party) =>
          restrict && blocked.has(party.id)
            ? {
                id: party.id,
                status: party.status,
                partyType: party.partyType,
                createdAt: party.createdAt,
                updatedAt: party.updatedAt,
                privacyRestricted: true,
              }
            : Object.assign(party, { privacyRestricted: false as const }),
        );
      },
    };
  }

  private canReadBlocked(reader: PartyReader): boolean {
    return reader.permissions.includes(AccessPermissionKey.PRIVACY_READ);
  }

  /** Marcados y no suprimidos: un suprimido ya no conserva datos que ocultar. */
  private async blockedIds(qr: QueryRunner, partyIds: string[]): Promise<Set<string>> {
    if (partyIds.length === 0) return new Set();
    const marks = await this.privacyMarks.activeMarks(partyIds, { manager: qr.manager });
    const marked = partyIds.filter((id) => marks[id]?.includes('DATOS_BLOQUEADOS'));
    if (marked.length === 0) return new Set();
    const rows = (await qr.query(
      `SELECT id::text AS id FROM party WHERE id = ANY($1::uuid[]) AND anonymized_at IS NULL`,
      [marked],
    )) as Array<{ id: string }>;
    return new Set(rows.map((row) => row.id));
  }

  /** Para escribir, un tercero suprimido responde 409 aunque además esté dado de baja. */
  private async findParty(
    qr: QueryRunner,
    partyId: string,
    forWrite: boolean,
  ): Promise<{ anonymized: boolean }> {
    const rows = (await qr.query(
      `SELECT anonymized_at, deleted_at FROM party WHERE id = $1${forWrite ? ' FOR UPDATE' : ''}`,
      [partyId],
    )) as Array<{ anonymized_at: Date | null; deleted_at: Date | null }>;
    const row = rows[0];
    const anonymized = row?.anonymized_at != null;
    if (forWrite && anonymized) throw titularAnonymizedConflict();
    if (!row || row.deleted_at != null) {
      throw new NotFoundException(`Party ${partyId} no encontrado`);
    }
    return { anonymized };
  }

  private async isBlocked(
    qr: QueryRunner,
    partyId: string,
    party: { anonymized: boolean },
  ): Promise<boolean> {
    if (party.anonymized) return false;
    const marks = await this.privacyMarks.activeMarks([partyId], { manager: qr.manager });
    return (marks[partyId] ?? []).includes('DATOS_BLOQUEADOS');
  }

  /** Sin constancia de la lectura no se entrega el dato. */
  private async auditBlockedRead(
    qr: QueryRunner,
    entityId: string,
    reader: PartyReader,
    resource: PartyReadResource,
    blockedServed: number,
  ): Promise<void> {
    await this.auditOrFail(
      qr,
      {
        action: AuditAction.LIST_ACCESS,
        entityType: 'Party',
        entityId,
        userId: reader.userId,
        newValue: {
          role: reader.role,
          resource,
          privacyMark: 'DATOS_BLOQUEADOS',
          grantedBy: 'PRIVACY_READ',
          blockedServed,
        },
      },
      `la lectura protegida (recurso=${resource})`,
      'No se pudo registrar el acceso a los datos protegidos.',
    );
  }

  private async auditOrFail(
    qr: QueryRunner,
    entry: AuditEntryInput,
    what: string,
    message: string,
  ): Promise<void> {
    try {
      await this.auditService.logWithin(entry, qr.manager);
    } catch (error) {
      this.logger.error(`No se pudo registrar ${what}: ${summarizeErrorForLog(error)}`);
      throw new ServiceUnavailableException({ code: 'PRIVACY_AUDIT_UNAVAILABLE', message });
    }
  }

  private editBlocked(): ConflictException {
    return new ConflictException({
      code: 'PRIVACY_DATA_BLOCKED',
      message: 'Los datos de este titular están bloqueados para edición.',
    });
  }
}
