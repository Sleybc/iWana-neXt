import type { EntityManager } from 'typeorm';
import type { MobileUnitPerson, UserRole } from '@iwana/shared';

/** Persona vista desde Inventario (ADR-123 D7): sin correo ni teléfono. */
export interface UnitPerson {
  id: string;
  displayName: string;
  /** Valida quién puede integrar una unidad (R1); no autoriza nada. */
  category: UserRole;
  /** `false` si el usuario está inactivo o fue borrado. */
  active: boolean;
}

/** Lo que se muestra de una persona, también si su cuenta ya no existe. */
export function toMobileUnitPerson(
  people: ReadonlyMap<string, UnitPerson>,
  userId: string,
): MobileUnitPerson {
  const person = people.get(userId);
  return {
    userId,
    displayName: person?.displayName ?? 'Usuario eliminado',
    active: person?.active ?? false,
  };
}

/** Lo que Inventario necesita de Usuarios; lo implementa `UnitPeopleModule`. */
export abstract class UnitPeoplePort {
  /** Incluye inactivos y borrados: su historial sigue siendo legible. */
  abstract findByIds(
    manager: EntityManager,
    tenantId: string,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, UnitPerson>>;

  /** Técnicos y contratistas activos, por nombre. */
  abstract listFieldPeople(manager: EntityManager, tenantId: string): Promise<UnitPerson[]>;
}
