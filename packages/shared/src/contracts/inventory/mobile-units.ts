import { z } from 'zod';
import type { UserRole } from '../../enums/user-role.enum';
import { StockBalanceCondition, type StockLocationStatus } from '../../enums/inventory';
import type { ListResponse } from '../../dto/pagination.dto';

/**
 * Unidades móviles (ADR-123, plan 2026-12-30 §2). El servidor pone toda fecha de inicio y de
 * cierre: ningún cuerpo la acepta.
 */

/** Papel de una vigencia: responsable o auxiliar. */
export const MOBILE_UNIT_MEMBER_ROLES = ['LEAD', 'ASSISTANT'] as const;
export type MobileUnitMemberRole = (typeof MOBILE_UNIT_MEMBER_ROLES)[number];

/** `SUPPORT`: apoya a otra unidad. `AWAY`: fuera temporalmente, sin motivo. */
export const MOBILE_UNIT_ABSENCE_KINDS = ['SUPPORT', 'AWAY'] as const;
export type MobileUnitAbsenceKind = (typeof MOBILE_UNIT_ABSENCE_KINDS)[number];

export const MOBILE_UNIT_HANDOVER_STATUSES = ['OPEN', 'CLOSED', 'CANCELLED'] as const;
export type MobileUnitHandoverStatus = (typeof MOBILE_UNIT_HANDOVER_STATUSES)[number];

export const MOBILE_UNIT_HANDOVER_LINE_KINDS = [
  'MEMBER_OUT',
  'MEMBER_IN',
  'ASSET',
  'STOCK',
] as const;
export type MobileUnitHandoverLineKind = (typeof MOBILE_UNIT_HANDOVER_LINE_KINDS)[number];

export const MOBILE_UNIT_CONFIRMATION_SUBJECTS = [
  'DELIVERY',
  'HANDOVER',
  'SUPPORT_START',
  'SUPPORT_END',
] as const;
export type MobileUnitConfirmationSubject = (typeof MOBILE_UNIT_CONFIRMATION_SUBJECTS)[number];

export const MOBILE_UNIT_CONFIRMATION_STATUSES = [
  'PENDING',
  'ON_RETURN',
  'CONFIRMED',
  'DIFFERENCE',
  'CLOSED_WITHOUT',
  'LEFT_UNCONFIRMED',
  'VOIDED',
] as const;
export type MobileUnitConfirmationStatus = (typeof MOBILE_UNIT_CONFIRMATION_STATUSES)[number];

/** `LEAVE`: salió sin confirmar. `RETURN`: volvió y su confirmación queda pendiente. */
export const MOBILE_UNIT_CONFIRMATION_ACTIONS = [
  'CONFIRM',
  'DIFFERENCE',
  'RESOLVE',
  'CLOSE_WITHOUT',
  'VOID',
  'LEAVE',
  'RETURN',
] as const;
export type MobileUnitConfirmationAction = (typeof MOBILE_UNIT_CONFIRMATION_ACTIONS)[number];

const unitName = z.string().trim().min(1, 'Escribe el nombre de la unidad.').max(200);

/** `POST /inventory/mobile-units`. */
export const CreateMobileUnitSchema = z
  .object({
    name: unitName,
    /** Técnico o Contratista. */
    leadUserId: z.string().uuid(),
    /** Solo técnicos; un contratista no lleva auxiliares. */
    assistantUserIds: z.array(z.string().uuid()).max(20).optional().default([]),
    /** Equipo con serial, disponible en una bodega; entra a la unidad por un traslado. */
    vehicleAssetId: z.string().uuid().nullable().optional(),
  })
  .strict()
  .refine(
    ({ leadUserId, assistantUserIds }) =>
      new Set([leadUserId, ...assistantUserIds]).size === assistantUserIds.length + 1,
    { message: 'Una persona no puede aparecer dos veces.', path: ['assistantUserIds'] },
  );
export type CreateMobileUnitInput = z.input<typeof CreateMobileUnitSchema>;

/** `PATCH /inventory/mobile-units/:id`. `vehicleAssetId: null` deja la unidad sin vehículo. */
export const UpdateMobileUnitSchema = z
  .object({
    name: unitName.optional(),
    /** Equipo con serial que ya está en la unidad. */
    vehicleAssetId: z.string().uuid().nullable().optional(),
  })
  .strict()
  .refine((value) => value.name !== undefined || value.vehicleAssetId !== undefined, {
    message: 'Indica qué cambia: el nombre o el vehículo.',
  });
export type UpdateMobileUnitInput = z.input<typeof UpdateMobileUnitSchema>;

/** Tope de toda nota o motivo de una unidad móvil. */
export const MOBILE_UNIT_NOTE_MAX_LENGTH = 500;
/** Va junto a todo campo de nota o motivo. */
export const MOBILE_UNIT_NOTE_NOTICE = 'No escribas datos de salud ni de clientes.';

const unitNote = (missing: string) =>
  z
    .string()
    .trim()
    .min(1, missing)
    .max(
      MOBILE_UNIT_NOTE_MAX_LENGTH,
      `La nota admite hasta ${MOBILE_UNIT_NOTE_MAX_LENGTH} caracteres.`,
    );

/** `version` de lo que la persona vio. Obligatoria en apoyos y relevos; una entrega no la lleva. */
const listVersion = z.string().trim().min(1).max(64);

/** `POST /inventory/my-unit/confirmations/:id/confirm`. Una entrega se confirma sin cuerpo. */
export const ConfirmMyUnitSchema = z.preprocess(
  (value) => value ?? {},
  z.object({ version: listVersion.optional() }).strict(),
);
export type ConfirmMyUnitInput = z.output<typeof ConfirmMyUnitSchema>;

/** `POST /inventory/my-unit/confirmations/:id/difference`. */
export const ReportMyUnitDifferenceSchema = z
  .object({ note: unitNote('Escribe qué no coincide.'), version: listVersion.optional() })
  .strict();
export type ReportMyUnitDifferenceInput = z.input<typeof ReportMyUnitDifferenceSchema>;

/**
 * `POST /inventory/mobile-units/:id/handovers`. El equipo completo que queda y el conteo de todo lo
 * que hay: cada línea de `contents` va una vez. Sin contenido, las dos listas van vacías.
 */
export const OpenMobileUnitHandoverSchema = z
  .object({
    /** Técnico o Contratista. */
    leadUserId: z.string().uuid(),
    assistantUserIds: z.array(z.string().uuid()).max(20).optional().default([]),
    /** `contentsVersion` del detalle que se estaba viendo; si ya cambió, 409. */
    contentsVersion: listVersion,
    /** Equipos con serial, incluido el vehículo. */
    assets: z
      .array(z.object({ serializedAssetId: z.string().uuid(), present: z.boolean() }).strict())
      .max(5000)
      .optional()
      .default([]),
    /** Producto, lote y condición, con lo contado. */
    stock: z
      .array(
        z
          .object({
            itemId: z.string().uuid(),
            lotId: z.string().uuid().nullable(),
            condition: z.nativeEnum(StockBalanceCondition),
            countedQuantity: z
              .number()
              .min(0)
              .refine((value) => Number(value.toFixed(2)) === value, {
                message: 'La cantidad admite hasta dos decimales.',
              }),
          })
          .strict(),
      )
      .max(5000)
      .optional()
      .default([]),
  })
  .strict()
  .refine(
    ({ leadUserId, assistantUserIds }) =>
      new Set([leadUserId, ...assistantUserIds]).size === assistantUserIds.length + 1,
    { message: 'Una persona no puede aparecer dos veces.', path: ['assistantUserIds'] },
  );
export type OpenMobileUnitHandoverInput = z.input<typeof OpenMobileUnitHandoverSchema>;

/**
 * `POST /inventory/mobile-units/:id/supports` y `…/:id/absences`. Empieza hoy: no recibe esa fecha.
 * «Fuera temporalmente» tampoco pide el motivo: cualquier otro campo se rechaza.
 */
export const OpenMobileUnitAbsenceSchema = z
  .object({ userId: z.string().uuid(), expectedReturnOn: z.iso.date() })
  .strict();
export type OpenMobileUnitAbsenceInput = z.input<typeof OpenMobileUnitAbsenceSchema>;

/** `PATCH /inventory/mobile-units/absences/:absenceId`. De hoy en adelante. */
export const UpdateMobileUnitAbsenceSchema = z.object({ expectedReturnOn: z.iso.date() }).strict();
export type UpdateMobileUnitAbsenceInput = z.input<typeof UpdateMobileUnitAbsenceSchema>;

/**
 * `POST /inventory/mobile-units/absences/:absenceId/end`. En un apoyo, sin `reason` pide las
 * confirmaciones del cierre y con `reason` lo cierra sin las que falten. «Fuera temporalmente»
 * termina en el acto y no admite `reason`.
 */
export const EndMobileUnitAbsenceSchema = z.preprocess(
  (value) => value ?? {},
  z.object({ reason: unitNote('Escribe el motivo.').optional() }).strict(),
);
export type EndMobileUnitAbsenceInput = z.output<typeof EndMobileUnitAbsenceSchema>;

/** Descartar un relevo, anular un apoyo, cerrar sin confirmación. */
export const MobileUnitReasonSchema = z.object({ reason: unitNote('Escribe el motivo.') }).strict();
export type MobileUnitReasonInput = z.input<typeof MobileUnitReasonSchema>;

/** `POST /inventory/mobile-units/confirmations/:id/resolve`. */
export const ResolveMobileUnitDifferenceSchema = z
  .object({ note: unitNote('Escribe cómo se resolvió.') })
  .strict();
export type ResolveMobileUnitDifferenceInput = z.input<typeof ResolveMobileUnitDifferenceSchema>;

/** Persona vista desde Inventario: nunca lleva correo ni teléfono. */
export interface MobileUnitPerson {
  userId: string;
  displayName: string;
  /** `false`: usuario inactivo o borrado; sigue respondiendo hasta el relevo. */
  active: boolean;
}

export interface MobileUnitRef {
  id: string;
  name: string;
}

export interface MobileUnitVehicle {
  assetId: string;
  itemName: string;
  /** La placa. */
  serialNumber: string | null;
}

/** El vehículo no cuenta en ninguno. */
export interface MobileUnitContentCounts {
  /** Equipos con serial que no son herramienta. */
  equipment: number;
  /** Productos por cantidad que no son herramienta. */
  materials: number;
  /** Herramientas: equipos con serial y productos por cantidad. */
  tools: number;
}

export interface MobileUnitMember extends MobileUnitPerson {
  role: MobileUnitMemberRole;
  startedAt: string;
  /** Fuera temporalmente o apoyando a otra unidad. */
  away: {
    kind: MobileUnitAbsenceKind;
    host: MobileUnitRef | null;
    startedAt: string;
    expectedReturnOn: string;
  } | null;
}

/** Quien apoya a esta unidad sin integrarla. */
export interface MobileUnitSupporter extends MobileUnitPerson {
  home: MobileUnitRef | null;
  startedAt: string;
  expectedReturnOn: string;
}

/** Solo viaja con `inventory.mobile_units.manage`; sin él, el campo no existe. */
export interface MobileUnitTeam {
  members: MobileUnitMember[];
  supporters: MobileUnitSupporter[];
}

/** Fila de `GET /inventory/mobile-units`. */
export interface MobileUnitRecord extends MobileUnitRef {
  code: string;
  status: StockLocationStatus;
  /** `null` en una unidad cerrada. */
  lead: MobileUnitPerson | null;
  vehicle: MobileUnitVehicle | null;
  counts: MobileUnitContentCounts;
  /** Entregas que aún no confirman todos. */
  pendingDeliveries: number;
  /** Entregas con una diferencia sin resolver. */
  deliveriesWithDifference: number;
  handoverOpen: boolean;
  team?: MobileUnitTeam;
}

/** De las unidades activas, sin filtros. */
export interface MobileUnitIndicators {
  active: number;
  withPendingDeliveries: number;
  withDifference: number;
  withOpenHandover: number;
}

/** Filtro `status` de la lista; cada valor sigue el criterio de su indicador. */
export const MOBILE_UNIT_LIST_STATUSES = [
  'PENDING_DELIVERIES',
  'WITH_DIFFERENCE',
  'OPEN_HANDOVER',
] as const;
export type MobileUnitListStatus = (typeof MOBILE_UNIT_LIST_STATUSES)[number];

export interface MobileUnitListResponse extends ListResponse<MobileUnitRecord> {
  indicators: MobileUnitIndicators;
}

export const MOBILE_UNIT_CONTENT_GROUPS = ['EQUIPMENT', 'MATERIAL', 'TOOL'] as const;
export type MobileUnitContentGroup = (typeof MOBILE_UNIT_CONTENT_GROUPS)[number];

/** Un equipo con serial, o la existencia de un producto por lote y condición. */
export interface MobileUnitContentLine {
  itemId: string;
  itemName: string;
  sku: string;
  group: MobileUnitContentGroup;
  serializedAssetId: string | null;
  serialNumber: string | null;
  lotId: string | null;
  lotNumber: string | null;
  condition: StockBalanceCondition | null;
  quantity: string;
  unitOfMeasure: string;
  isVehicle: boolean;
}

export interface MobileUnitHistoryEntry extends MobileUnitPerson {
  role: MobileUnitMemberRole;
  startedAt: string;
  endedAt: string | null;
}

/** Lo que entró a la unidad con un movimiento: un equipo con serial o la suma de un producto. */
export interface MobileUnitEntryLine {
  itemId: string;
  itemName: string;
  serialNumber: string | null;
  quantity: string;
  unitOfMeasure: string;
}

/** Lo que una persona hizo con su confirmación de una entrega. */
export interface MobileUnitDeliveryConfirmation extends MobileUnitPerson {
  confirmationId: string;
  status: MobileUnitConfirmationStatus;
  decidedAt: string | null;
  /** Lo último que reportó, aunque ya esté resuelto. */
  differenceNote: string | null;
  /** Cómo resolvió Compras y almacén lo último que reportó. */
  resolutionNote: string | null;
}

export interface MobileUnitDelivery {
  movementId: string;
  movementNumber: string;
  deliveredAt: string;
  lines: MobileUnitEntryLine[];
  confirmations: MobileUnitDeliveryConfirmation[];
}

/** Lo que una persona hizo con su confirmación de un relevo o un apoyo. */
export interface MobileUnitConfirmationRecord extends MobileUnitDeliveryConfirmation {
  subject: MobileUnitConfirmationSubject;
  /** Motivo con el que se cerró sin su confirmación o se anuló. */
  closeNote: string | null;
}

/** `quantity` es lo que figuraba al contar. */
export interface MobileUnitHandoverLine extends MobileUnitEntryLine {
  serializedAssetId: string | null;
  lotId: string | null;
  lotNumber: string | null;
  condition: StockBalanceCondition | null;
  countedQuantity: string;
}

export interface MobileUnitHandoverRecord {
  id: string;
  status: MobileUnitHandoverStatus;
  openedAt: string;
  openedBy: MobileUnitPerson;
  closedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  nextLead: MobileUnitPerson;
  leaving: MobileUnitPerson[];
  /** Quien entra y no confirma no queda como integrante. */
  entering: MobileUnitPerson[];
  lines: MobileUnitHandoverLine[];
  confirmations: MobileUnitConfirmationRecord[];
}

/** Apoyo o «Fuera temporalmente», visto desde cualquiera de sus dos unidades. */
export interface MobileUnitAbsenceRecord {
  id: string;
  kind: MobileUnitAbsenceKind;
  person: MobileUnitPerson;
  /** `null`: técnico sin unidad. */
  home: MobileUnitRef | null;
  /** `null` cuando está fuera sin apoyar a otra. */
  host: MobileUnitRef | null;
  startedAt: string;
  expectedReturnOn: string;
  /** Ya se pidieron las confirmaciones del cierre. */
  endRequestedAt: string | null;
  endedAt: string | null;
  endReason: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  confirmations: MobileUnitConfirmationRecord[];
}

/** `GET /inventory/mobile-units/:id` y respuesta de toda escritura sobre una unidad. */
export interface MobileUnitDetail extends MobileUnitRecord {
  contents: MobileUnitContentLine[];
  /**
   * Las que alguien no ha confirmado y las 50 últimas, la más reciente primero. Solo con
   * `inventory.mobile_units.manage`.
   */
  deliveries?: MobileUnitDelivery[];
  /** Vigencias, la más reciente primero. Solo con `inventory.mobile_units.manage`. */
  history?: MobileUnitHistoryEntry[];
  /** Se devuelve al abrir un relevo. Solo con `inventory.mobile_units.manage`. */
  contentsVersion?: string;
  /** El abierto, los que esperan a alguien y los 20 últimos. Solo con `…mobile_units.manage`. */
  handovers?: MobileUnitHandoverRecord[];
  /** Los abiertos y los 50 últimos. Solo con `inventory.mobile_units.manage`. */
  absences?: MobileUnitAbsenceRecord[];
}

/** Fila de `GET /inventory/mobile-units/people`. */
export interface MobileUnitCandidate {
  userId: string;
  displayName: string;
  category: UserRole;
  /** Un contratista solo puede ser responsable. */
  canAssist: boolean;
  /** Motivo por el que hoy no puede entrar a una unidad; `null` si puede. */
  unavailableReason: string | null;
  /** Motivo por el que hoy no puede apoyar a otra unidad; `null` si puede. Siempre llega. */
  supportUnavailableReason?: string | null;
}

export interface MobileUnitCandidatesResponse {
  data: MobileUnitCandidate[];
}

/** Lo que la persona de la sesión tiene por confirmar o ya decidió. */
export interface MyUnitConfirmation {
  id: string;
  subject: MobileUnitConfirmationSubject;
  unit: MobileUnitRef;
  status: MobileUnitConfirmationStatus;
  createdAt: string;
  decidedAt: string | null;
  /**
   * Entrega: lo que entró. Relevo: lo que quedó según el conteo. Apoyo: lo que hay ahora o, si ya
   * confirmó, la lista que confirmó.
   */
  lines: MobileUnitEntryLine[];
  /** De `lines`, para enviarla al decidir; `null` en una entrega o si ya no se puede decidir. */
  version: string | null;
  /** Lo que faltó en el conteo de un relevo. */
  missing: MobileUnitEntryLine[];
  /** Quién apoya, si es de un apoyo. */
  supporter: MobileUnitPerson | null;
  /** Qué cambia, si es de un relevo. */
  handover: Pick<MobileUnitHandoverRecord, 'nextLead' | 'leaving' | 'entering'> | null;
  /** De todas las personas a las que se les pidió. */
  confirmedCount: number;
  requestedCount: number;
  /** Lo último que reportó esta persona. */
  differenceNote: string | null;
  /** Cómo se resolvió; después confirma de nuevo. */
  resolutionNote: string | null;
}

/** Material que entró sin pedir confirmación: ajustes, conteos y retiros en cliente. */
export interface MyUnitUnconfirmedEntry {
  movementId: string;
  enteredAt: string;
  lines: MobileUnitEntryLine[];
}

export interface MyUnitPlace {
  /** `MEMBER`: la integra. `SUPPORT`: apoya a esta unidad. */
  relation: 'MEMBER' | 'SUPPORT';
  unit: MobileUnitRef;
  /** Está fuera temporalmente de esta unidad, o apoyando a otra. */
  away: boolean;
  contents: MobileUnitContentLine[];
  team: MobileUnitTeam;
  /** Desde que la persona está en la unidad: «sin entrega confirmada». */
  entriesWithoutDelivery: MyUnitUnconfirmedEntry[];
}

/** `GET /inventory/my-unit`. Sin unidad, `places` llega vacío. */
export interface MyUnit {
  /** Primero la unidad a la que apoya y después la propia. */
  places: MyUnitPlace[];
  /** Solo las de la sesión: las que faltan y las 50 últimas, la más reciente primero. */
  confirmations: MyUnitConfirmation[];
}

/** Con quiénes estaba la unidad el día de un relevo: los de antes o los de después. */
export const WRITE_OFF_SIDES = ['BEFORE', 'AFTER'] as const;
export type WriteOffSide = (typeof WRITE_OFF_SIDES)[number];

export const WRITE_OFF_RESPONDER_ROLES = ['LEAD', 'ASSISTANT', 'SUPPORT'] as const;
export type WriteOffResponderRole = (typeof WRITE_OFF_RESPONDER_ROLES)[number];

export interface WriteOffResponder extends MobileUnitPerson {
  role: WriteOffResponderRole;
  /** Si quien apoyaba ya había confirmado para esa fecha; `null` en un integrante. */
  supportConfirmed: boolean | null;
  /** Apoyo ya anulado al solicitar la baja. Su motivo se lee hoy: una supresión lo reemplaza. */
  voided: boolean;
  voidReason: string | null;
  /** Integrante que ese día estaba fuera temporalmente o apoyando a otra unidad. */
  away: MobileUnitAbsenceKind | null;
  /** Su apoyo o su ausencia empezó o terminó ese mismo día. */
  startedThatDay: boolean;
  endedThatDay: boolean;
}

/**
 * Quiénes respondían, congelado al solicitar la baja. `people` vacío: sin registro de integrantes
 * para esa fecha.
 */
export interface WriteOffResponders {
  /** Solo si ese día hubo relevo y no se indicó la hora: la elección, y quién la hizo. */
  side: WriteOffSide | null;
  chosenBy: MobileUnitPerson | null;
  /** Uno, o los dos equipos del día del relevo. */
  teams: Array<{ side: WriteOffSide | null; people: WriteOffResponder[] }>;
}

/** Qué falta indicar en la baja: nada, antes o después del relevo, o la hora. */
export const MOBILE_UNIT_RESPONDERS_CHOICES = ['NONE', 'SIDE', 'TIME'] as const;
export type MobileUnitRespondersChoice = (typeof MOBILE_UNIT_RESPONDERS_CHOICES)[number];

/** `GET /inventory/mobile-units/:id/responders`: quiénes respondían, antes de solicitar la baja. */
export interface MobileUnitRespondersPreview {
  choice: MobileUnitRespondersChoice;
  /**
   * Solo para quien puede ver `responders` de una baja. Con `SIDE`, los dos equipos; con `TIME`,
   * ninguno hasta que se indique la hora.
   */
  teams?: WriteOffResponders['teams'];
}
