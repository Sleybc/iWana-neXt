import { UserRole } from '@iwana/shared';
import type { UnitPerson } from '../../ports/unit-people.port';
import { MobileUnitConfirmationService } from '../../services/mobile-unit-confirmation.service';

/** Servicio real; responde como si toda persona existiera, activa salvo las indicadas. */
export function mobileUnitConfirmationsForTest(
  inactive: ReadonlySet<string> = new Set(),
): MobileUnitConfirmationService {
  return new MobileUnitConfirmationService({
    findByIds: async (_manager, _tenantId, ids) =>
      new Map(
        ids.map((id): [string, UnitPerson] => [
          id,
          {
            id,
            displayName: 'Sintético',
            category: UserRole.TECHNICIAN,
            active: !inactive.has(id),
          },
        ]),
      ),
    listFieldPeople: async () => [],
  });
}

/** Para pruebas con el gestor de base simulado: ningún movimiento toca una unidad con equipo. */
export function mobileUnitConfirmationsStub(): MobileUnitConfirmationService {
  return {
    assertMovementWithManager: jest.fn().mockResolvedValue({ all: [], receiving: [] }),
    applyMovementWithManager: jest.fn().mockResolvedValue(undefined),
    assertNoOpenHandoverWithManager: jest.fn().mockResolvedValue(undefined),
    assertNotPartyWithManager: jest.fn().mockResolvedValue(undefined),
  } as unknown as MobileUnitConfirmationService;
}
