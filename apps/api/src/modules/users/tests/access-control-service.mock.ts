/**
 * Doble de `AccessControlService` para las pruebas de Usuarios: la fachada que Usuarios usa en
 * el alta y la edición (plantilla estándar, anti escalada, último ADMIN y delta de permisos).
 * Por defecto no hay plantilla, no hay techo que aplicar y el delta sale vacío.
 */
export function accessControlServiceMock() {
  return {
    replaceUserProfiles: jest.fn(),
    addUserProfiles: jest.fn(),
    assignStandardTemplateWithin: jest.fn().mockResolvedValue(null),
    replaceStandardTemplateWithin: jest
      .fn()
      .mockResolvedValue({ removedProfileId: null, addedProfileId: null, liftedSuspensions: [] }),
    deactivateUserProfilesWithin: jest.fn().mockResolvedValue([]),
    effectiveByUser: jest.fn().mockResolvedValue(new Map()),
    permissionDelta: jest.fn().mockReturnValue([]),
    assertTargetWithinActor: jest.fn().mockResolvedValue(undefined),
    assertAdminRemainsWithin: jest.fn().mockResolvedValue(undefined),
    lockAdminGovernanceWithin: jest.fn().mockResolvedValue(undefined),
  };
}
