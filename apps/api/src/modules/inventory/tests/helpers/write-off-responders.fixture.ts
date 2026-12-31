import { WriteOffRespondersService } from '../../services/write-off-responders.service';

/** Servicio real sin personas: para bajas que no son de una unidad móvil. */
export function writeOffRespondersForTest(): WriteOffRespondersService {
  return new WriteOffRespondersService(
    {} as never,
    { findByIds: async () => new Map(), listFieldPeople: async () => [] },
    { getSnapshot: async () => ({ timezone: 'America/Bogota' }) } as never,
  );
}

/** Para pruebas con el gestor de base simulado. */
export function writeOffRespondersStub(): WriteOffRespondersService {
  return {
    loadTimezone: jest.fn().mockResolvedValue('America/Bogota'),
    loadSide: jest.fn().mockResolvedValue(null),
    resolveWithManager: jest.fn().mockResolvedValue(null),
    assertCanDecideWithManager: jest.fn().mockResolvedValue(undefined),
  } as unknown as WriteOffRespondersService;
}
