import {
  StockBalanceCondition,
  StockLocationStatus,
  UserRole,
  type MobileUnitAbsenceRecord,
  type MobileUnitCandidatesResponse,
  type MobileUnitConfirmationRecord,
  type MobileUnitDetail,
  type MyUnit,
} from '@iwana/shared';

const person = (userId: string, displayName: string) => ({ userId, displayName, active: true });

/** Unidad como llega con solo `inventory.stock.read`: sin integrantes, entregas ni historial. */
export const readOnlyUnit: MobileUnitDetail = {
  id: 'unit-1',
  code: 'TEC-01',
  name: 'Unidad 01',
  status: StockLocationStatus.ACTIVE,
  lead: person('user-lead', 'Persona Responsable'),
  vehicle: { assetId: 'asset-moto', itemName: 'Moto', serialNumber: 'AAA-11A' },
  counts: { equipment: 1, materials: 0, tools: 0 },
  pendingDeliveries: 1,
  deliveriesWithDifference: 0,
  handoverOpen: false,
  contents: [
    {
      itemId: 'item-ont',
      itemName: 'ONT de ejemplo',
      sku: 'ONT-01',
      group: 'EQUIPMENT',
      serializedAssetId: 'asset-ont',
      serialNumber: 'EJ-ONT-0141',
      lotId: null,
      lotNumber: null,
      condition: null,
      quantity: '1.00',
      unitOfMeasure: 'UNIT',
      isVehicle: false,
    },
  ],
};

export const managedUnit: MobileUnitDetail = {
  ...readOnlyUnit,
  contentsVersion: 'version-1',
  handovers: [],
  absences: [],
  team: {
    members: [
      {
        ...person('user-lead', 'Persona Responsable'),
        role: 'LEAD',
        startedAt: '2026-08-03T12:00:00.000Z',
        away: null,
      },
      {
        ...person('user-aux', 'Persona Auxiliar'),
        role: 'ASSISTANT',
        startedAt: '2026-09-01T12:00:00.000Z',
        away: {
          kind: 'AWAY',
          host: null,
          startedAt: '2026-12-01T12:00:00.000Z',
          expectedReturnOn: '2099-01-01',
        },
      },
    ],
    supporters: [],
  },
  deliveries: [
    {
      movementId: 'movement-1',
      movementNumber: 'MOV-0001',
      deliveredAt: '2026-12-29T15:00:00.000Z',
      lines: [
        {
          itemId: 'item-ont',
          itemName: 'ONT de ejemplo',
          serialNumber: 'EJ-ONT-0141',
          quantity: '1.00',
          unitOfMeasure: 'UNIT',
        },
      ],
      confirmations: [
        {
          ...person('user-lead', 'Persona Responsable'),
          confirmationId: 'confirmation-1',
          status: 'PENDING',
          decidedAt: null,
          differenceNote: null,
          resolutionNote: null,
        },
      ],
    },
  ],
  history: [
    {
      ...person('user-lead', 'Persona Responsable'),
      role: 'LEAD',
      startedAt: '2026-08-03T12:00:00.000Z',
      endedAt: null,
    },
  ],
};

export const candidates: MobileUnitCandidatesResponse = {
  data: [
    ['user-lead', 'Persona Responsable', 'Ya está en Unidad 01'],
    ['user-aux', 'Persona Auxiliar', 'Ya está en Unidad 01'],
    ['user-new', 'Persona Nueva', null],
    ['user-busy', 'Persona Ocupada', 'Ya está en Unidad 02'],
  ].map(([userId, displayName, unavailableReason]) => ({
    userId: userId!,
    displayName: displayName!,
    category: UserRole.TECHNICIAN,
    canAssist: true,
    unavailableReason: unavailableReason ?? null,
    supportUnavailableReason: userId === 'user-lead' ? 'Es responsable de Unidad 01' : null,
  })),
};

/** Unidad con conteo pendiente: un equipo y un material. */
export const countableUnit: MobileUnitDetail = {
  ...managedUnit,
  contentsVersion: 'version-1',
  handovers: [],
  absences: [],
  contents: [
    readOnlyUnit.contents[0]!,
    {
      itemId: 'item-cable',
      itemName: 'Cable de ejemplo',
      sku: 'CAB-01',
      group: 'MATERIAL',
      serializedAssetId: null,
      serialNumber: null,
      lotId: null,
      lotNumber: null,
      condition: StockBalanceCondition.NEW,
      quantity: '10.00',
      unitOfMeasure: 'METER',
      isVehicle: false,
    },
  ],
};

const confirmationRecord = (
  userId: string,
  displayName: string,
  subject: MobileUnitConfirmationRecord['subject'],
  status: MobileUnitConfirmationRecord['status'],
): MobileUnitConfirmationRecord => ({
  ...person(userId, displayName),
  confirmationId: `confirmation-${userId}`,
  subject,
  status,
  decidedAt: null,
  differenceNote: status === 'DIFFERENCE' ? 'Falta un metro' : null,
  resolutionNote: null,
  closeNote: null,
});

/** Relevo abierto: sale el auxiliar y entra una persona como responsable. */
export const handoverUnit: MobileUnitDetail = {
  ...countableUnit,
  handoverOpen: true,
  handovers: [
    {
      id: 'handover-1',
      status: 'OPEN',
      openedAt: '2026-12-30T12:00:00.000Z',
      openedBy: person('user-admin', 'Persona Almacén'),
      closedAt: null,
      cancelledAt: null,
      cancelReason: null,
      nextLead: person('user-new', 'Persona Nueva'),
      leaving: [person('user-aux', 'Persona Auxiliar')],
      entering: [person('user-new', 'Persona Nueva')],
      lines: [],
      confirmations: [
        confirmationRecord('user-lead', 'Persona Responsable', 'HANDOVER', 'DIFFERENCE'),
        confirmationRecord('user-aux', 'Persona Auxiliar', 'HANDOVER', 'PENDING'),
        confirmationRecord('user-new', 'Persona Nueva', 'HANDOVER', 'PENDING'),
      ],
    },
  ],
};

const absence: MobileUnitAbsenceRecord = {
  id: 'absence-1',
  kind: 'SUPPORT',
  person: person('user-support', 'Persona Apoyo'),
  home: { id: 'unit-2', name: 'Unidad 02' },
  host: { id: 'unit-1', name: 'Unidad 01' },
  startedAt: '2026-12-29T12:00:00.000Z',
  expectedReturnOn: '2099-01-01',
  endRequestedAt: null,
  endedAt: null,
  endReason: null,
  voidedAt: null,
  voidReason: null,
  confirmations: [confirmationRecord('user-support', 'Persona Apoyo', 'SUPPORT_START', 'PENDING')],
};

/** Apoyo sin confirmar en la unidad. */
export const supportedUnit: MobileUnitDetail = {
  ...countableUnit,
  team: {
    ...managedUnit.team!,
    supporters: [
      {
        ...person('user-support', 'Persona Apoyo'),
        home: absence.home,
        startedAt: absence.startedAt,
        expectedReturnOn: absence.expectedReturnOn,
      },
    ],
  },
  absences: [absence],
};

export const myUnit: MyUnit = {
  places: [
    {
      relation: 'MEMBER',
      unit: { id: 'unit-1', name: 'Unidad 01' },
      away: false,
      contents: countableUnit.contents,
      team: managedUnit.team!,
      entriesWithoutDelivery: [
        {
          movementId: 'movement-9',
          enteredAt: '2026-12-20T12:00:00.000Z',
          lines: [
            {
              itemId: 'item-cable',
              itemName: 'Conector de ejemplo',
              serialNumber: null,
              quantity: '5.00',
              unitOfMeasure: 'UNIT',
            },
          ],
        },
      ],
    },
  ],
  confirmations: [
    {
      id: 'confirmation-9',
      subject: 'HANDOVER',
      unit: { id: 'unit-1', name: 'Unidad 01' },
      status: 'PENDING',
      createdAt: '2026-12-30T12:00:00.000Z',
      decidedAt: null,
      lines: [
        {
          itemId: 'item-ont',
          itemName: 'ONT de ejemplo',
          serialNumber: 'EJ-ONT-0141',
          quantity: '1.00',
          unitOfMeasure: 'UNIT',
        },
      ],
      version: 'list-1',
      missing: [],
      supporter: null,
      handover: {
        nextLead: person('user-lead', 'Persona Responsable'),
        leaving: [],
        entering: [],
      },
      confirmedCount: 0,
      requestedCount: 2,
      differenceNote: null,
      resolutionNote: null,
    },
  ],
};
