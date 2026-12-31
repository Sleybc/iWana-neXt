import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { UserRole, UserStatus } from '@iwana/shared';
import { UnitPeoplePort, type UnitPerson } from '../../inventory/ports/unit-people.port';

interface UnitPersonRow {
  id: string;
  first_name: string | null;
  last_name: string | null;
  role: UserRole;
  active: boolean;
}

const SELECT_PERSON = `
  SELECT id::text AS id, first_name, last_name, role,
         (deleted_at IS NULL AND status = '${UserStatus.ACTIVE}') AS active
    FROM users`;

function toPerson(row: UnitPersonRow): UnitPerson {
  const displayName = [row.first_name, row.last_name]
    .map((part) => part?.trim() ?? '')
    .filter(Boolean)
    .join(' ');
  return {
    id: row.id,
    displayName: displayName || 'Usuario sin nombre',
    category: row.role,
    active: row.active,
  };
}

/** Usuarios es dueño de `users`; Inventario solo recibe nombre, categoría y si está activo. */
@Injectable()
export class UnitPeopleAdapter extends UnitPeoplePort {
  async findByIds(
    manager: EntityManager,
    tenantId: string,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, UnitPerson>> {
    if (ids.length === 0) return new Map();
    const rows = (await manager.query(
      `${SELECT_PERSON} WHERE tenant_id = $1::uuid AND id = ANY($2::uuid[])`,
      [tenantId, [...new Set(ids)]],
    )) as UnitPersonRow[];
    return new Map(rows.map((row) => [row.id, toPerson(row)]));
  }

  async listFieldPeople(manager: EntityManager, tenantId: string): Promise<UnitPerson[]> {
    const rows = (await manager.query(
      `${SELECT_PERSON}
        WHERE tenant_id = $1::uuid AND deleted_at IS NULL AND status = $2 AND role = ANY($3::text[])
        ORDER BY LOWER(first_name), LOWER(last_name), id`,
      [tenantId, UserStatus.ACTIVE, [UserRole.TECHNICIAN, UserRole.CONTRACTOR]],
    )) as UnitPersonRow[];
    return rows.map(toPerson);
  }
}
