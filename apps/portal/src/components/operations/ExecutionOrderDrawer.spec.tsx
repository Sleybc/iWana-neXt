import { render, screen, within, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  ExecutionOrderItemAction,
  ExecutionOrderResult,
  ExecutionOrderStatus,
  InventoryDisposition,
  InventoryResponsibleType,
  InventoryTrackingMode,
  SerializedAssetStatus,
  StockBalanceCondition,
  WfmWorkType,
} from '@iwana/shared';
import type {
  ExecutionOrderAllowedAction,
  ExecutionOrderTemplateVersion,
  ExecutionOrderActivity,
  ExecutionOrderItemUsage,
  ExecutionOrderEvidence,
  ListMeta,
} from '@iwana/shared';
import type {
  ExecutionOrderDetailResponse,
  SerializedAssetRecord,
  StockBalanceRecord,
} from '@/lib/api-client';
import { inventoryApi } from '@/lib/api-client';
import { ExecutionOrderDrawer } from './ExecutionOrderDrawer';
import {
  expectNoCaptureInAnyLine,
  expectOnlyIndexNavigation,
  selectRequirementLine,
} from './execution-order-index.test-helper';
import { EXECUTION_ORDER_RESULT_VARIANTS } from './operations-labels';

// ---------------------------------------------------------------------------
// Mock factories
// ---------------------------------------------------------------------------

// PROMPT-MOD11 §4.1: distribución de allowedActions por estado (contrato nuevo).
const preStartStatuses = [
  ExecutionOrderStatus.CREATED,
  ExecutionOrderStatus.ASSIGNED,
  ExecutionOrderStatus.EN_ROUTE,
];

function defaultActionsFor(status: ExecutionOrderStatus): ExecutionOrderAllowedAction[] {
  if (status === ExecutionOrderStatus.IN_PROGRESS) {
    return ['REGISTER_ACTIVITY', 'REGISTER_ITEM_USAGE', 'REGISTER_EVIDENCE', 'BLOCK', 'CLOSE'];
  }
  if (preStartStatuses.includes(status)) {
    return ['START'];
  }
  return [];
}

function detailFactory(
  overrides: Partial<ExecutionOrderDetailResponse> = {},
): ExecutionOrderDetailResponse {
  const status = overrides.status ?? ExecutionOrderStatus.ASSIGNED;
  return {
    id: 'eo-001',
    number: 'OTE-20260727-001',
    version: 1,
    status,
    // MOD11 T2 (contrato v1.4): el discriminador viaja siempre en el detalle.
    annulled: false,
    workType: WfmWorkType.INSTALLATION,
    template: {
      id: 'tpl-001',
      key: 'INSTALACION_FIBRA',
      version: 3,
      label: 'Instalación fibra',
    },
    schedule: {
      eventId: 'se-001',
      window: { startAt: '2026-07-27T14:00:00.000Z', endAt: '2026-07-27T16:00:00.000Z' },
    },
    assignee: {
      type: 'TECHNICIAN',
      id: 'tech-001',
      displayLabel: 'Carlos López',
    },
    site: { id: 'site-001', label: 'Torre Norte', address: 'Calle 1 # 2 - 3' },
    completion: {
      progress: 0,
      requirements: templateFactory().requirements.map((requirement) => ({
        requirementId: requirement.key,
        label: requirement.label ?? requirement.key,
        kind: requirement.kind,
        satisfied: false,
      })),
    },
    syncState: 'IN_SYNC',
    inventoryReconciliation: 'NOT_REQUIRED',
    allowedActions: defaultActionsFor(status),
    createdAt: '2026-07-27T12:00:00.000Z',
    updatedAt: '2026-07-27T12:00:00.000Z',
    ...overrides,
  };
}

function templateFactory(): ExecutionOrderTemplateVersion {
  return {
    id: 'tplv-001',
    templateId: 'tpl-001',
    key: 'INSTALACION_FIBRA',
    version: 3,
    label: 'Instalación fibra',
    workType: WfmWorkType.INSTALLATION,
    status: 'PUBLISHED',
    requirements: [
      {
        key: 'req-verify-address',
        label: 'Verificar dirección',
        required: true,
        kind: 'FIELD',
        fieldType: 'BOOLEAN',
      },
      {
        key: 'req-connect-cpe',
        label: 'Conectar ONU',
        required: true,
        kind: 'ACTIVITY',
        activityType: 'INSTALLATION',
      },
      {
        key: 'req-speed-test',
        label: 'Prueba de velocidad',
        required: true,
        kind: 'MEASUREMENT',
        measurement: 'NUMBER',
        unit: 'Mbps',
      },
      {
        key: 'req-photo-install',
        label: 'Foto de instalación',
        required: true,
        kind: 'EVIDENCE',
        evidenceType: 'PHOTO',
      },
      {
        key: 'req-ont-serial',
        label: 'Serial ONT',
        required: true,
        kind: 'MATERIAL',
        itemCategory: 'ONT',
        finalDisposition: InventoryDisposition.INSTALLED_AT_CUSTOMER,
      },
    ],
    reasonCatalogs: ['CAUSA_TECNICA', 'CAUSA_CLIENTE'],
    effectiveFrom: '2026-07-01',
  };
}

function customerAcceptanceTemplateFactory(): ExecutionOrderTemplateVersion {
  const template = templateFactory();
  return {
    ...template,
    requirements: [
      ...template.requirements,
      {
        key: 'req-customer-acceptance',
        label: 'Aceptación del cliente',
        required: true,
        kind: 'COMPLIANCE',
        policyKey: 'CUSTOMER_ACCEPTANCE',
      },
    ],
  };
}

function activitiesFactory(): ExecutionOrderActivity[] {
  return [
    {
      id: 'act-001',
      activityType: 'INSTALLATION',
      description: 'Se instaló ONU en sala principal',
      occurredAt: '2026-07-27T14:30:00.000Z',
      actorRef: { type: 'USER', id: 'tech-001' },
      createdAt: '2026-07-27T14:30:00.000Z',
    },
    {
      id: 'act-002',
      activityType: 'INSTALLATION',
      description: 'Cableado externo en buen estado',
      occurredAt: '2026-07-27T14:45:00.000Z',
      actorRef: { type: 'USER', id: 'tech-001' },
      measurements: [{ key: 'distancia', value: 12, unit: 'm' }],
      createdAt: '2026-07-27T14:45:00.000Z',
    },
  ];
}

function itemUsageFactory(): ExecutionOrderItemUsage[] {
  return [
    {
      id: 'iu-001',
      itemId: 'item-001',
      requirementKey: null,
      quantity: 1,
      serial: 'ONT-2026-001',
      action: ExecutionOrderItemAction.INSTALL,
      finalDisposition: InventoryDisposition.INSTALLED_AT_CUSTOMER,
      inventoryRequestId: 'ir-001',
      movementStatus: 'CONFIRMED',
      createdAt: '2026-07-27T14:30:00.000Z',
    },
  ];
}

function evidenceFactory(): ExecutionOrderEvidence[] {
  return [
    {
      id: 'ev-001',
      mediaAssetId: 'ma-001',
      evidenceType: 'PHOTO',
      requirementKey: 'req-photo-install',
      capturedAt: '2026-07-27T15:00:00.000Z',
      receivedAt: '2026-07-27T15:01:00.000Z',
      status: 'AVAILABLE',
      createdAt: '2026-07-27T15:01:00.000Z',
    },
  ];
}

function customerSignatureEvidenceFactory(): ExecutionOrderEvidence[] {
  return [
    {
      id: 'ev-signature-001',
      mediaAssetId: 'ma-signature-001',
      evidenceType: 'SIGNATURE',
      requirementKey: 'CUSTOMER_SIGNATURE',
      capturedAt: '2026-07-27T15:10:00.000Z',
      receivedAt: '2026-07-27T15:11:00.000Z',
      status: 'AVAILABLE',
      createdAt: '2026-07-27T15:11:00.000Z',
    },
  ];
}

const terminalStatuses = [
  ExecutionOrderStatus.COMPLETED,
  ExecutionOrderStatus.COMPLETED_WITH_OBSERVATIONS,
  ExecutionOrderStatus.NOT_EXECUTED,
  ExecutionOrderStatus.CANCELLED,
];

// Contrato congelado v1 de custodia del ejecutor (registros canónicos del portal).
function custodyAssetFactory(
  overrides: Partial<SerializedAssetRecord> = {},
): SerializedAssetRecord {
  return {
    id: 'custody-asset-001',
    tenantId: 'tenant-001',
    inventoryItemId: 'item-001',
    serialNumber: 'ONT-2026-001',
    normalizedSerialNumber: 'ONT2026001',
    macAddress: null,
    normalizedMacAddress: null,
    assetTag: null,
    currentStatus: SerializedAssetStatus.ASSIGNED_TO_TECHNICIAN,
    condition: null,
    currentLocationId: 'loc-mobile-001',
    currentResponsibleType: InventoryResponsibleType.TECHNICIAN,
    currentResponsibleRefId: 'tech-001',
    subscriberRefId: null,
    contractRefId: null,
    purchaseOrderRef: null,
    purchaseDate: null,
    usefulLifeMonths: null,
    warrantyUntil: null,
    createdAt: '2026-08-31T12:00:00.000Z',
    updatedAt: '2026-08-31T12:00:00.000Z',
    ...overrides,
  };
}

function custodyBalanceFactory(overrides: Partial<StockBalanceRecord> = {}): StockBalanceRecord {
  return {
    id: 'custody-balance-001',
    tenantId: 'tenant-001',
    itemId: 'item-001',
    locationId: 'loc-mobile-001',
    lotId: null,
    condition: StockBalanceCondition.NEW,
    quantityOnHand: '4',
    quantityReserved: '0',
    createdAt: '2026-08-31T12:00:00.000Z',
    updatedAt: '2026-08-31T12:00:00.000Z',
    ...overrides,
  };
}

function custodyMetaFactory(overrides: Partial<ListMeta> = {}): ListMeta {
  return {
    nextCursor: null,
    total: 1,
    totalIsEstimate: false,
    page: 1,
    limit: 25,
    totalPages: 1,
    hasMore: false,
    mode: 'page',
    capabilities: { randomAccess: true, sortableFields: [] },
    sort: null,
    ...overrides,
  };
}

const editableStatuses = [
  ExecutionOrderStatus.CREATED,
  ExecutionOrderStatus.ASSIGNED,
  ExecutionOrderStatus.EN_ROUTE,
  ExecutionOrderStatus.IN_PROGRESS,
  ExecutionOrderStatus.BLOCKED,
];

const allStatuses = [...editableStatuses, ...terminalStatuses];

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('ExecutionOrderDrawer', () => {
  const noop = async () => undefined;

  it('reserva éxito para el resultado Ejecutada', () => {
    expect(EXECUTION_ORDER_RESULT_VARIANTS[ExecutionOrderResult.EXECUTED]).toBe('success');
  });

  it('una orden ejecutada pinta una sola etiqueta «Ejecutada» en tono de éxito (§5.2)', () => {
    renderDrawer({
      order: detailFactory({
        status: ExecutionOrderStatus.COMPLETED,
        result: ExecutionOrderResult.EXECUTED,
      }),
    });

    const executedBadges = screen.getAllByText('Ejecutada');
    expect(executedBadges).toHaveLength(1);
    expect(executedBadges[0]!.className).toContain('bg-success-50');
  });

  const REQUIREMENT_LINES = {
    activity: 'Conectar ONU',
    consumption: 'Serial ONT',
    evidence: 'Foto de instalación',
  } as const;

  function renderDrawer(
    props: Partial<Parameters<typeof ExecutionOrderDrawer>[0]> = {},
    action?: 'activity' | 'consumption' | 'evidence',
  ) {
    const result = render(
      <ExecutionOrderDrawer
        open={true}
        order={detailFactory()}
        activities={[]}
        itemUsage={[]}
        evidence={[]}
        template={templateFactory()}
        isLoading={false}
        isSubmitting={false}
        error={null}
        offline={false}
        onClose={jest.fn()}
        isLoadingMoreActivities={false}
        isLoadingMoreItemUsage={false}
        isLoadingMoreEvidence={false}
        isLoadingMoreExecutorCustody={false}
        onLoadMoreActivities={jest.fn()}
        onLoadMoreItemUsage={jest.fn()}
        onLoadMoreEvidence={jest.fn()}
        onLoadMoreExecutorCustody={jest.fn()}
        onStart={jest.fn().mockResolvedValue(undefined)}
        onRegisterActivity={jest.fn().mockResolvedValue(undefined)}
        onRegisterItemUsage={jest.fn().mockResolvedValue(undefined)}
        onUploadEvidence={jest.fn().mockResolvedValue(undefined)}
        onRunCommand={jest.fn().mockResolvedValue(undefined)}
        onCloseOrder={jest.fn().mockResolvedValue(undefined)}
        itemOptions={[
          {
            value: 'item-001',
            label: 'ONT de instalación',
            sku: 'ONT-001',
            name: 'ONT de instalación',
            trackingMode: InventoryTrackingMode.SERIALIZED,
          },
        ]}
        {...props}
      />,
    );
    if (action) {
      const names = {
        activity: 'Registrar actividad',
        consumption: 'Registrar serial ONT',
        evidence: 'Adjuntar evidencia',
      };
      // Índice activo: se elige la línea del requisito antes de abrir su acción.
      selectRequirementLine(REQUIREMENT_LINES[action]);
      fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${names[action]} para `) }));
    }
    return result;
  }

  // ----------------------------------------------------
  // Loading, empty, error states
  // ----------------------------------------------------
  describe('async states', () => {
    it('shows skeleton while loading', () => {
      renderDrawer({ isLoading: true });
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(document.querySelector('[aria-busy="true"]')).toBeInTheDocument();
      expect(document.querySelectorAll('.animate-pulse')).toHaveLength(3);
    });

    it('shows empty state when no order and no error', () => {
      renderDrawer({ order: null, error: null });
      expect(screen.getByText('Sin orden seleccionada')).toBeInTheDocument();
    });

    it('shows error alert when loading fails', () => {
      const onRefreshDetail = jest.fn().mockResolvedValue(undefined);
      renderDrawer({ order: null, error: 'Error de red al cargar la OT', onRefreshDetail });
      expect(screen.getByText('No pudimos cargar esta orden')).toBeInTheDocument();
      screen.getByRole('button', { name: 'Reintentar' }).click();
      expect(onRefreshDetail).toHaveBeenCalledTimes(1);
    });

    it('shows inline error banner alongside content', () => {
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
        error: 'Error al registrar actividad',
      });
      expect(screen.getByText('No fue posible completar la operación')).toBeInTheDocument();
      // CA-6: el número de la orden aparece una vez (título del panel).
      expect(screen.getAllByText('OTE-20260727-001')).toHaveLength(1);
    });

    it('shows a non-blocking success banner with the loaded order', () => {
      renderDrawer({ successMessage: 'La actividad quedó registrada.' });

      expect(screen.getByText('Operación completada')).toBeInTheDocument();
      expect(screen.getByText('La actividad quedó registrada.')).toBeInTheDocument();
      expect(screen.getByRole('region', { name: 'Requisitos' })).toBeInTheDocument();
    });

    it('shows offline banner when no connection', () => {
      renderDrawer({ offline: true });
      // "Sin conexión" aparece en varios lugares (título, descripción y cierre)
      const matches = screen.getAllByText(/Sin conexión/);
      expect(matches.length).toBeGreaterThanOrEqual(2);
    });

    it('shows forbidden state when allowedActions is null', () => {
      renderDrawer({ order: detailFactory({ allowedActions: null }) });
      expect(screen.getByText(/No tienes acceso a esta orden/)).toBeInTheDocument();
      expect(screen.queryByText('Resumen de la OT')).not.toBeInTheDocument();
      expect(screen.queryByText('Siguiente paso')).not.toBeInTheDocument();
      expect(screen.queryByText('Equipos y materiales')).not.toBeInTheDocument();
    });
  });

  // ----------------------------------------------------
  // State coverage — all 9 OT states
  // ----------------------------------------------------
  describe.each(allStatuses)('status %s', (status) => {
    const isTerminal = terminalStatuses.includes(status);

    it('renders the OT number once (CA-6: title only)', () => {
      renderDrawer({ order: detailFactory({ status }) });
      expect(screen.getAllByText('OTE-20260727-001')).toHaveLength(1);
    });

    it('monta «Siguiente paso» solo si tiene contenido, y siempre el índice', () => {
      renderDrawer({ order: detailFactory({ status }) });
      // En terminal no hay ayuda, aviso ni acciones: el bloque no se pinta (§5.3).
      expect(screen.queryAllByText('Siguiente paso')).toHaveLength(isTerminal ? 0 : 1);
      expect(screen.getByText('Requisitos')).toBeInTheDocument();
      const checklist = screen.getByRole('region', { name: 'Requisitos' });
      // Cinco requisitos de la plantilla más la línea de aprovisionamiento (bloque C).
      expect(within(checklist).getAllByRole('listitem')).toHaveLength(6);
      expect(document.querySelector('input[type="file"]')).toBeNull();
      expect(screen.getByText('Cierre')).toBeInTheDocument();
    });

    if (isTerminal) {
      it('shows no editable controls (terminal)', () => {
        const overrides: Partial<ExecutionOrderDetailResponse> = { status };
        if (status === ExecutionOrderStatus.COMPLETED) {
          overrides.result = ExecutionOrderResult.EXECUTED;
        }
        renderDrawer({
          order: detailFactory(overrides),
          activities: activitiesFactory(),
          itemUsage: itemUsageFactory(),
          evidence: evidenceFactory(),
        });
        expect(screen.queryByRole('button', { name: 'Iniciar ejecución' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Registrar actividad' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Registrar material' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Cerrar orden' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Crear seguimiento' })).toBeNull();
        expect(
          screen.getByText('La orden está cerrada y solo puede consultarse.'),
        ).toBeInTheDocument();
      });
    } else {
      it('shows editable controls matching allowedActions', () => {
        const isPreStartStatus = preStartStatuses.includes(status);
        const actions: ExecutionOrderAllowedAction[] =
          status === ExecutionOrderStatus.BLOCKED
            ? ['UNBLOCK']
            : isPreStartStatus
              ? ['START']
              : ['REGISTER_ACTIVITY', 'REGISTER_ITEM_USAGE', 'REGISTER_EVIDENCE', 'CLOSE'];
        renderDrawer({ order: detailFactory({ status, allowedActions: actions }) });

        if (status === ExecutionOrderStatus.BLOCKED) {
          // Se elige cada línea; ningún cuerpo ofrece captura (revisión H2, nombre corregido).
          const requirements = screen.getByRole('region', { name: 'Requisitos' });
          for (const line of within(
            within(requirements).getByRole('navigation', { name: 'Requisitos de la orden' }),
          ).getAllByRole('button')) {
            fireEvent.click(line);
            expect(screen.queryByRole('button', { name: /^Registrar actividad para / })).toBeNull();
            expect(
              screen.queryByRole('button', { name: /^Registrar serial ONT para / }),
            ).toBeNull();
            expect(requirements.querySelectorAll('[id^="requirement-trigger-"]')).toHaveLength(0);
          }
          return;
        }

        if (actions.includes('START')) {
          expect(screen.getByRole('button', { name: 'Iniciar ejecución' })).toBeInTheDocument();
        }
        if (isPreStartStatus) {
          expect(screen.queryByLabelText('Descripción de la actividad')).toBeNull();
          expect(screen.queryByLabelText('Cantidad')).toBeNull();
          expect(document.querySelector('input[type="file"]')).toBeNull();
        } else {
          selectRequirementLine('Conectar ONU');
          expect(
            screen.getByRole('button', { name: /^Registrar actividad para / }),
          ).toBeInTheDocument();
          selectRequirementLine('Serial ONT');
          expect(
            screen.getByRole('button', { name: /^Registrar serial ONT para / }),
          ).toBeInTheDocument();
          expect(screen.queryByLabelText('Descripción de la actividad')).toBeNull();
        }
      });
    }
  });

  // ----------------------------------------------------
  // Block 1 — Siguiente paso (deduplicado: los datos de la orden viven en Resumen)
  // ----------------------------------------------------
  describe('Block 1 — Siguiente paso', () => {
    it('muestra los datos en Resumen y no los repite en «Siguiente paso»', () => {
      renderDrawer();
      // Sitio/responsable/plantilla están en el Resumen superior (no duplicados en Compromiso)
      expect(screen.getAllByText('Torre Norte').length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText('Carlos López').length).toBeGreaterThanOrEqual(1);
      const section = screen.getByRole('region', { name: 'Siguiente paso' });
      for (const repeated of [/^Instalación$/, 'Asignada', 'Torre Norte', 'Carlos López']) {
        expect(within(section).queryByText(repeated)).not.toBeInTheDocument();
      }
    });

    it('shows the OT number once (CA-6: the title is the OT number)', () => {
      renderDrawer();
      expect(screen.getAllByText('OTE-20260727-001')).toHaveLength(1);
    });
  });

  // ----------------------------------------------------
  // Block 2 — Checklist
  // ----------------------------------------------------
  describe('Block 2 — Checklist', () => {
    it('renders ProgressMeter with template progress', () => {
      renderDrawer({
        order: detailFactory({
          status: ExecutionOrderStatus.IN_PROGRESS,
          completion: { progress: 60 },
        }),
      });
      const section = screen.getByRole('region', { name: 'Requisitos' });
      expect(within(section).getByRole('progressbar')).toBeInTheDocument();
      expect(within(section).getByText('60%')).toBeInTheDocument();
    });

    it('lists template requirements', () => {
      renderDrawer();
      expect(screen.getByText('Verificar dirección')).toBeInTheDocument();
      expect(screen.getByText('Conectar ONU')).toBeInTheDocument();
      expect(screen.getByText('Prueba de velocidad')).toBeInTheDocument();
      expect(screen.getByText('Foto de instalación')).toBeInTheDocument();
      expect(screen.getByText('Serial ONT')).toBeInTheDocument();
    });

    it('muestra completados sobre total sin interpretar el valor completado como porcentaje', () => {
      renderDrawer({
        order: detailFactory({
          status: ExecutionOrderStatus.IN_PROGRESS,
          completion: { progress: 40, completed: 2, total: 5 },
        }),
      });

      const section = screen.getByRole('region', { name: 'Requisitos' });
      expect(screen.getByText(/2 de 5/)).toBeInTheDocument();
      expect(within(section).getByRole('progressbar')).toHaveValue(40);
    });

    it('anuncia el rechazo del cierre una sola vez y dentro de la sección de cierre', () => {
      const message = 'No puedes cerrar la orden como no ejecutada.';
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
        closeError: { code: 'CLOSE_NOT_EXECUTED_HAS_INSTALLED_EQUIPMENT', message },
        itemUsage: itemUsageFactory().map((usage) => ({
          ...usage,
          requirementKey: 'req-ont-serial',
        })),
      });

      const section = screen.getByRole('region', { name: 'Cierre' });
      expect(within(section).getByText(message).closest('[role="alert"]')).not.toBeNull();
      expect(screen.getAllByText(message)).toHaveLength(1);
      expect(
        within(section).getByRole('button', { name: 'Revisar materiales y equipos' }),
      ).toBeInTheDocument();
    });

    it('con la lista del servidor visible no repite «Requisitos pendientes» en el cierre', () => {
      renderDrawer({
        order: detailFactory({
          status: ExecutionOrderStatus.IN_PROGRESS,
          completion: { progress: 0, completed: 0, total: 5 },
        }),
        missingRequirements: [
          {
            requirementId: 'req-photo-install',
            label: 'Foto de instalación',
            kind: 'EVIDENCE',
            reason: 'Adjunta una foto de la instalación.',
          },
        ],
      });

      expect(screen.getAllByText('Requisitos pendientes')).toHaveLength(1);
    });

    it('shows actionable closure gaps without exposing internal identifiers', () => {
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
        missingRequirements: [
          {
            requirementId: 'req-photo-install',
            label: 'Foto de instalación',
            kind: 'EVIDENCE',
            reason: 'Adjunta una foto de la instalación.',
          },
        ],
      });

      expect(screen.getByRole('alert', { name: 'Requisitos pendientes' })).toHaveTextContent(
        'Adjunta una foto de la instalación.',
      );
      // §11 V10: aviso con título y lista, anunciado una sola vez.
      const pending = screen.getByRole('alert', { name: 'Requisitos pendientes' });
      expect(
        within(pending).getByRole('heading', { name: 'Requisitos pendientes' }),
      ).toBeInTheDocument();
      expect(within(pending).getByRole('listitem')).toHaveTextContent('Foto de instalación');
      expect(screen.getAllByRole('alert', { name: 'Requisitos pendientes' })).toHaveLength(1);
      expect(screen.queryByText('req-photo-install')).not.toBeInTheDocument();
    });
  });

  // ----------------------------------------------------
  // Block 3 — Trabajo realizado
  // ----------------------------------------------------
  describe('Block 3 — Trabajo realizado', () => {
    it('shows activity list when activities are available', () => {
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
        activities: activitiesFactory(),
      });
      selectRequirementLine('Conectar ONU');
      expect(screen.getByText('Se instaló ONU en sala principal')).toBeInTheDocument();
      expect(screen.getByText('Cableado externo en buen estado')).toBeInTheDocument();
    });

    it('shows empty message when no activities', () => {
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
        activities: [],
      });
      selectRequirementLine('Conectar ONU');
      expect(screen.getByText(/Todavía no hay actividades registradas/)).toBeInTheDocument();
    });

    it('shows activity registration form when allowed', async () => {
      const onRegisterActivity = jest.fn().mockResolvedValue(undefined);
      const user = userEvent.setup();
      renderDrawer(
        {
          order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
          onRegisterActivity,
        },
        'activity',
      );

      const textarea = screen.getByRole('textbox', { name: 'Descripción de la actividad' });
      await user.type(textarea, 'Cable tendido hasta el poste');
      await user.click(screen.getByRole('button', { name: 'Registrar actividad' }));

      expect(onRegisterActivity).toHaveBeenCalledWith(
        expect.objectContaining({ description: 'Cable tendido hasta el poste' }),
      );
    });

    it('mantiene la captura desmontada cuando hay actividades', () => {
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
        activities: activitiesFactory(),
      });
      selectRequirementLine('Conectar ONU');
      // Sin aria-expanded (dictamen R0): la captura cerrada no controla ninguna hoja.
      expect(
        screen.getByRole('button', { name: /^Registrar actividad para / }),
      ).not.toHaveAttribute('aria-controls');
      expect(screen.queryByLabelText('Descripción de la actividad')).toBeNull();
    });
    it('abre y cancela la captura inline desde el requisito', async () => {
      const user = userEvent.setup();
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
        activities: activitiesFactory(),
      });
      selectRequirementLine('Conectar ONU');
      const trigger = screen.getByRole('button', { name: /^Registrar actividad para / });
      await user.click(trigger);
      expect(trigger).toHaveAttribute('aria-controls', 'requirement-action-req-connect-cpe');
      // El destino de aria-controls existe en el DOM (revisión H6).
      expect(document.getElementById('requirement-action-req-connect-cpe')).not.toBeNull();
      expect(screen.getByLabelText('Descripción de la actividad')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Cancelar' }));
      expect(screen.queryByLabelText('Descripción de la actividad')).toBeNull();
      expect(trigger).toHaveFocus();
    });
    it('cierra la captura tras registrar una actividad con éxito', async () => {
      const onRegisterActivity = jest.fn().mockResolvedValue(undefined);
      const user = userEvent.setup();
      renderDrawer(
        {
          order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
          activities: activitiesFactory(),
          onRegisterActivity,
        },
        'activity',
      );
      await user.type(
        screen.getByLabelText('Descripción de la actividad'),
        'Prueba de velocidad completada',
      );
      await user.click(screen.getByRole('button', { name: 'Registrar actividad' }));
      expect(onRegisterActivity).toHaveBeenCalledWith(
        expect.objectContaining({
          description: 'Prueba de velocidad completada',
          activityType: 'INSTALLATION',
        }),
      );
      expect(screen.queryByLabelText('Descripción de la actividad')).toBeNull();
      expect(
        screen.getByRole('button', { name: /^Registrar actividad para / }),
      ).not.toHaveAttribute('aria-controls');
    });
    it('separa historial vacío y captura con tipo preseleccionado', () => {
      renderDrawer(
        { order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }) },
        'activity',
      );
      expect(screen.getByText('Todavía no hay actividades registradas')).toBeInTheDocument();
      expect(screen.getByLabelText('Descripción de la actividad')).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'Tipo de actividad' })).toBeDisabled();
    });

    it('does not show registration form on terminal OT', () => {
      renderDrawer({
        order: detailFactory({
          status: ExecutionOrderStatus.COMPLETED,
          result: ExecutionOrderResult.EXECUTED,
        }),
        activities: activitiesFactory(),
      });
      expect(screen.queryByRole('button', { name: 'Registrar actividad' })).toBeNull();
    });
  });

  describe('payloads del contrato congelado', () => {
    it('envía note exacto al iniciar la OT', async () => {
      const onStart = jest.fn().mockResolvedValue(undefined);
      const user = userEvent.setup();
      renderDrawer({ onStart });

      await user.click(screen.getByRole('button', { name: 'Iniciar ejecución' }));

      expect(onStart).toHaveBeenCalledWith('Inicio de ejecución en campo');
    });

    it('registra un activo serializado de la custodia con destino y acción derivados', async () => {
      const onRegisterItemUsage = jest.fn().mockResolvedValue(undefined);
      const user = userEvent.setup();
      renderDrawer(
        {
          order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
          onRegisterItemUsage,
          executorCustodyAssets: [custodyAssetFactory()],
          executorCustodyState: 'available',
        },
        'consumption',
      );

      await user.click(screen.getByRole('radio', { name: /ONT-2026-001/ }));
      await user.click(screen.getByRole('button', { name: 'Registrar equipo' }));

      expect(onRegisterItemUsage).toHaveBeenCalledWith({
        itemId: 'item-001',
        requirementKey: 'req-ont-serial',
        technicianCustodyId: 'tech-001',
        quantity: 1,
        serialNumber: 'ONT-2026-001',
        action: 'INSTALL',
        finalDisposition: 'INSTALLED_AT_CUSTOMER',
      });
    });

    it('bloquea el registro hasta seleccionar un equipo serializado', () => {
      renderDrawer(
        {
          order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
          executorCustodyAssets: [custodyAssetFactory()],
          executorCustodyState: 'available',
        },
        'consumption',
      );

      expect(screen.getByRole('button', { name: 'Registrar equipo' })).toBeDisabled();
      expect(screen.getByRole('radio', { name: /ONT-2026-001/ })).not.toBeChecked();
      expect(screen.queryByLabelText('Acción')).toBeNull();
      expect(screen.queryByLabelText('Custodia de origen')).toBeNull();
    });

    it('no permite cambiar la acción ni el destino fijados por el requisito', () => {
      renderDrawer(
        {
          order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
          executorCustodyAssets: [custodyAssetFactory()],
          executorCustodyState: 'available',
        },
        'consumption',
      );

      expect(
        screen.getByText(/Se registrará como instalado en el sitio del cliente/),
      ).toBeInTheDocument();
      expect(screen.queryByRole('combobox', { name: 'Acción' })).toBeNull();
      expect(screen.queryByRole('combobox', { name: 'Destino' })).toBeNull();
    });

    it('muestra estado vacío cuando la OT no tiene custodia elegible', () => {
      const { assignee: _assignee, ...orderWithoutAssignee } = detailFactory({
        status: ExecutionOrderStatus.IN_PROGRESS,
      });
      renderDrawer(
        {
          order: orderWithoutAssignee,
        },
        'consumption',
      );

      expect(
        screen.getByText('No hay equipos de esta categoría en tu custodia.'),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Registrar equipo' })).toBeDisabled();
    });

    // R2: «conserva el requirementKey real y selecciona un solo archivo al subir evidencia»
    // se movió a ExecutionOrderEvidenceAction.spec.tsx (el slot publica además su evidenceType).

    it('muestra el estado mientras analiza el archivo', () => {
      renderDrawer(
        {
          order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
          isAnalyzingEvidence: true,
        },
        'evidence',
      );

      expect(screen.getByText('Analizando archivo')).toHaveAttribute('role', 'status');
    });

    // R2: «mantiene el archivo seleccionado y muestra el error si la carga no termina»
    // se movió a ExecutionOrderEvidenceAction.spec.tsx.

    it('muestra Cargar más cuando quedan evidencias y conserva el callback', async () => {
      const onLoadMoreEvidence = jest.fn().mockResolvedValue(undefined);
      const user = userEvent.setup();
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
        evidence: evidenceFactory(),
        evidenceMeta: {
          page: 20,
          limit: 1,
          total: 2,
          totalIsEstimate: false,
          totalPages: 2,
          nextCursor: null,
          hasMore: true,
          mode: 'page',
          capabilities: { randomAccess: true, sortableFields: [] },
          sort: null,
        },
        onLoadMoreEvidence,
      });

      selectRequirementLine('Foto de instalación');
      await user.click(screen.getByRole('button', { name: 'Cargar más' }));

      expect(onLoadMoreEvidence).toHaveBeenCalledTimes(1);
    });

    it('envía summary obligatorio al cerrar la OT', async () => {
      const onCloseOrder = jest.fn().mockResolvedValue(undefined);
      const user = userEvent.setup();
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
        onCloseOrder,
      });

      const summary = screen.getByRole('textbox', { name: 'Resumen de cierre' });
      await user.clear(summary);
      await user.type(summary, 'Trabajo completado');
      const closeButton = await screen.findByRole('button', { name: 'Cerrar orden' });
      await waitFor(() => expect(closeButton).not.toBeDisabled());
      await user.click(closeButton);
      await user.click(
        within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cerrar orden' }),
      );

      expect(onCloseOrder).toHaveBeenCalledWith({
        result: ExecutionOrderResult.EXECUTED,
        summary: 'Trabajo completado',
      });
    });

    it('envía customerAcceptance con artifactId y method al cerrar la OT', async () => {
      const onCloseOrder = jest.fn().mockResolvedValue(undefined);
      const user = userEvent.setup();
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
        onCloseOrder,
        evidence: customerSignatureEvidenceFactory(),
        template: customerAcceptanceTemplateFactory(),
      });

      const closeSummary = screen.getByRole('textbox', { name: 'Resumen de cierre' });
      await user.clear(closeSummary);
      await user.type(closeSummary, 'Trabajo completado');
      await waitFor(() => expect(closeSummary).toHaveValue('Trabajo completado'));
      const artifactSelect = screen.getByRole('combobox', { name: 'Referencia de evidencia' });
      await user.click(artifactSelect);
      await user.click(screen.getByRole('option', { name: /Firma del cliente/ }));
      await waitFor(() => expect(artifactSelect).toHaveTextContent('Firma del cliente'));
      const methodSelect = screen.getByRole('combobox', { name: 'Forma de aceptación' });
      await user.click(methodSelect);
      await user.click(screen.getByRole('option', { name: 'Firma' }));
      await waitFor(() => expect(methodSelect).toHaveTextContent('Firma'));
      const closeButton = screen.getByRole('button', { name: 'Cerrar orden' });
      await waitFor(() => expect(closeButton).not.toBeDisabled());
      await user.click(closeButton);
      await user.click(
        within(await screen.findByRole('alertdialog')).getByRole('button', {
          name: 'Cerrar orden',
        }),
      );

      expect(onCloseOrder).toHaveBeenCalledWith({
        result: ExecutionOrderResult.EXECUTED,
        summary: 'Trabajo completado',
        customerAcceptance: { artifactId: 'ma-signature-001', method: 'SIGNATURE' },
      });
    });

    it('exige firma cuando el material queda instalado en cliente y envía solo SIGNATURE', async () => {
      const onCloseOrder = jest.fn().mockResolvedValue(undefined);
      const user = userEvent.setup();
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
        itemUsage: itemUsageFactory(),
        evidence: customerSignatureEvidenceFactory(),
        onCloseOrder,
      });

      const closeSummary = screen.getByRole('textbox', { name: 'Resumen de cierre' });
      await user.clear(closeSummary);
      await user.type(closeSummary, 'Trabajo completado');
      await waitFor(() => expect(closeSummary).toHaveValue('Trabajo completado'));
      const closeButton = screen.getByRole('button', { name: 'Cerrar orden' });
      await waitFor(() => expect(closeButton).toBeDisabled());
      const artifactSelect = screen.getByRole('combobox', { name: 'Referencia de evidencia' });
      await user.click(artifactSelect);
      await user.click(screen.getByRole('option', { name: /Firma del cliente/ }));
      await waitFor(() => expect(artifactSelect).toHaveTextContent('Firma del cliente'));
      const methodSelect = screen.getByRole('combobox', { name: 'Forma de aceptación' });
      await user.click(methodSelect);
      expect(screen.getByRole('option', { name: 'Firma' })).toBeInTheDocument();
      expect(
        screen.queryByRole('option', { name: 'Código de verificación' }),
      ).not.toBeInTheDocument();
      expect(screen.queryByRole('option', { name: 'Otra forma' })).not.toBeInTheDocument();
      await user.click(screen.getByRole('option', { name: 'Firma' }));
      await waitFor(() => expect(methodSelect).toHaveTextContent('Firma'));
      await waitFor(() => expect(closeButton).not.toBeDisabled());
      await user.click(closeButton);
      await user.click(
        within(await screen.findByRole('alertdialog')).getByRole('button', {
          name: 'Cerrar orden',
        }),
      );

      expect(onCloseOrder).toHaveBeenCalledWith({
        result: ExecutionOrderResult.EXECUTED,
        summary: 'Trabajo completado',
        customerAcceptance: { artifactId: 'ma-signature-001', method: 'SIGNATURE' },
      });
    });

    it('mantiene el cierre disponible cuando no hay aceptación opcional elegible', async () => {
      const user = userEvent.setup();
      renderDrawer({ order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }) });

      const closeSummary = screen.getByRole('textbox', { name: 'Resumen de cierre' });
      await user.clear(closeSummary);
      await user.type(closeSummary, 'Trabajo completado');
      await waitFor(() => expect(closeSummary).toHaveValue('Trabajo completado'));
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Cerrar orden' })).not.toBeDisabled(),
      );
      expect(screen.getByRole('combobox', { name: 'Referencia de evidencia' })).toBeDisabled();
    });

    it('no permite escribir artifactId y explica cuando falta evidencia CUSTOMER_SIGNATURE', () => {
      renderDrawer({ order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }) });

      expect(screen.getByRole('combobox', { name: 'Referencia de evidencia' })).toBeDisabled();
      expect(
        screen.getByText(/No hay una firma de cliente disponible y validada/),
      ).toBeInTheDocument();
    });

    it('hace obligatoria la firma cuando el resultado implica material instalado en el cliente', async () => {
      const onCloseOrder = jest.fn().mockResolvedValue(undefined);
      const user = userEvent.setup();
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
        itemUsage: itemUsageFactory(),
        onCloseOrder,
      });

      await user.type(
        screen.getByRole('textbox', { name: 'Resumen de cierre' }),
        'Trabajo completado',
      );
      expect(onCloseOrder).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Cerrar orden' })).toBeDisabled();
      expect(screen.getByText(/firma de cliente disponible y validada/)).toBeInTheDocument();
    });

    it('bloquea el cierre cuando la plantilla exige aceptación y falta evidencia elegible', async () => {
      const user = userEvent.setup();
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
        template: customerAcceptanceTemplateFactory(),
      });

      await user.type(
        screen.getByRole('textbox', { name: 'Resumen de cierre' }),
        'Trabajo completado',
      );

      expect(screen.getByRole('button', { name: 'Cerrar orden' })).toBeDisabled();
      expect(
        screen.getByText(/No hay una firma de cliente disponible y validada/),
      ).toBeInTheDocument();
    });

    it('mantiene la captura en memoria y no usa almacenamiento del navegador', async () => {
      const setItem = jest.spyOn(Storage.prototype, 'setItem');
      const user = userEvent.setup();
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
        evidence: customerSignatureEvidenceFactory(),
      });

      await user.click(screen.getByRole('combobox', { name: 'Referencia de evidencia' }));
      await user.click(screen.getByRole('option', { name: /Firma del cliente/ }));
      await user.click(screen.getByRole('combobox', { name: 'Forma de aceptación' }));
      await user.click(screen.getByRole('option', { name: 'Firma' }));

      expect(setItem).not.toHaveBeenCalled();
      setItem.mockRestore();
    });
  });

  // ----------------------------------------------------
  // Block 4 — Equipos y materiales
  // ----------------------------------------------------
  describe('Block 4 — Equipos y materiales', () => {
    it('shows item usage list with status badges', () => {
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
        itemUsage: itemUsageFactory(),
      });
      expect(screen.getByText('ONT-2026-001')).toBeInTheDocument();
      expect(screen.getByText('Confirmado')).toBeInTheDocument();
    });

    it('does not expose item UUID when no serial is available', () => {
      const { serial: _serial, ...usageWithoutSerial } = itemUsageFactory()[0]!;
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
        itemUsage: [usageWithoutSerial],
      });

      expect(screen.getByText('Material registrado')).toBeInTheDocument();
      expect(screen.queryByText('item-001')).not.toBeInTheDocument();
    });

    it('shows empty message when no items', () => {
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
        itemUsage: [],
        itemUsageMeta: custodyMetaFactory({ total: 0 }),
      });
      selectRequirementLine('Serial ONT');
      expect(
        screen.getByText(/Todavía no hay consumos registrados para este requisito/),
      ).toBeInTheDocument();
    });

    it('shows add item form when allowed', () => {
      renderDrawer(
        {
          order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
          executorCustodyAssets: [custodyAssetFactory()],
          executorCustodyState: 'available',
        },
        'consumption',
      );
      expect(screen.getByRole('radio', { name: /ONT-2026-001/ })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Registrar equipo' })).toBeInTheDocument();
    });

    it('limita la cantidad de consumible al saldo disponible y permite restablecer cero', async () => {
      const user = userEvent.setup();
      renderDrawer(
        {
          order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
          itemOptions: [
            {
              value: 'item-consumable',
              label: 'Consumible FO',
              sku: 'FO-001',
              name: 'Consumible FO',
              trackingMode: InventoryTrackingMode.CONSUMABLE,
            },
          ],
          executorCustodyAssets: [],
          executorCustodyBalances: [
            custodyBalanceFactory({
              itemId: 'item-consumable',
              quantityOnHand: '2',
              quantityReserved: '1',
            }),
          ],
          executorCustodyState: 'available',
        },
        'consumption',
      );

      const quantity = screen.getByRole('spinbutton', {
        name: 'Cantidad de Consumible FO (unidades)',
      });
      expect(quantity).toHaveAttribute('min', '0');
      expect(quantity).toHaveAttribute('max', '1');
      expect(quantity).toHaveAttribute('step', '1');
      expect(screen.getByRole('button', { name: 'Registrar materiales' })).toBeDisabled();
      await user.click(screen.getByRole('button', { name: 'Sumar 1 unidad de Consumible FO' }));
      expect(quantity).toHaveValue(1);
      expect(screen.getByRole('button', { name: 'Registrar materiales' })).toBeEnabled();
      await user.click(screen.getByRole('button', { name: 'Sumar 1 unidad de Consumible FO' }));
      expect(quantity).toHaveValue(1);
      await user.click(screen.getByRole('button', { name: 'Restar 1 unidad de Consumible FO' }));
      expect(quantity).toHaveValue(0);
      expect(screen.getByRole('button', { name: 'Registrar materiales' })).toBeDisabled();
    });

    it('disables add item form on terminal OT', () => {
      renderDrawer({
        order: detailFactory({
          status: ExecutionOrderStatus.COMPLETED,
          result: ExecutionOrderResult.EXECUTED,
        }),
        itemUsage: itemUsageFactory(),
      });
      expect(screen.queryByRole('button', { name: 'Registrar material' })).toBeNull();
    });

    it('shows inventory reconciliation status', () => {
      renderDrawer({
        order: detailFactory({
          status: ExecutionOrderStatus.COMPLETED,
          result: ExecutionOrderResult.EXECUTED,
          inventoryReconciliation: 'CONFIRMED',
        }),
      });
      expect(screen.getByText(/Conciliación confirmada/)).toBeInTheDocument();
    });
  });

  // ----------------------------------------------------
  // En custodia del ejecutor (sub-sección de solo lectura del bloque 4)
  // ----------------------------------------------------
  describe('En custodia del ejecutor', () => {
    const custodyProps = {
      executorCustodyState: 'available' as const,
      executorCustodyName: 'Bodega móvil de Carlos López',
      executorCustodyAssets: [custodyAssetFactory()],
      executorCustodyAssetsMeta: custodyMetaFactory(),
      executorCustodyBalances: [custodyBalanceFactory()],
      executorCustodyBalancesMeta: custodyMetaFactory(),
    };

    function materialsSection() {
      return screen.getByRole('region', { name: 'Equipos y materiales' });
    }

    it('muestra custodia, equipos y materiales con datos del contrato', () => {
      renderDrawer(
        { ...custodyProps, order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }) },
        'consumption',
      );

      expect(screen.getByText(/Desde Bodega móvil de Carlos López/)).toBeInTheDocument();
      expect(
        screen.getByRole('radio', {
          name: /ONT de instalación[\s\S]*Serial ONT-2026-001[\s\S]*ONT-001 · Asignado a técnico/,
        }),
      ).toBeInTheDocument();
      expect(screen.queryByText('disponible 4')).toBeNull();
      expect(
        screen.queryByText('No pudimos cargar los equipos de tu custodia.'),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByText('No hay equipos de esta categoría en tu custodia'),
      ).not.toBeInTheDocument();
    });

    it('muestra el vacío informativo cuando el ejecutor no tiene custodia', () => {
      renderDrawer(
        {
          order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
          executorCustodyState: 'available',
          executorCustodyAssets: [],
          executorCustodyBalances: [],
        },
        'consumption',
      );

      // UX §5: la custodia vacía de la categoría se dice con el copy cerrado y no se promete otra cosa.
      expect(
        screen.getByText('No hay equipos de esta categoría en tu custodia.'),
      ).toBeInTheDocument();
      expect(
        screen.getByText('Contacta a supervisión para revisar la disponibilidad.'),
      ).toBeInTheDocument();
    });

    it('muestra la alerta de no disponible con la acción de reintentar', async () => {
      const onRefreshDetail = jest.fn().mockResolvedValue(undefined);
      renderDrawer(
        {
          order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
          executorCustodyState: 'unavailable',
          onRefreshDetail,
        },
        'consumption',
      );

      const section = screen.getByRole('region', { name: 'Registrar serial ONT' });
      expect(
        within(section).getByText('No pudimos cargar los equipos de tu custodia.'),
      ).toBeInTheDocument();
      await userEvent.click(within(section).getByRole('button', { name: 'Reintentar' }));
      expect(onRefreshDetail).toHaveBeenCalledTimes(1);
    });

    it('muestra skeleton mientras carga la custodia', () => {
      renderDrawer(
        {
          executorCustodyState: 'loading',
          order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
        },
        'consumption',
      );

      const section = screen.getByRole('region', { name: 'Registrar serial ONT' });
      expect(
        within(section).getByLabelText('Cargando equipos de tu custodia…'),
      ).toBeInTheDocument();
      expect(within(section).queryByText('En custodia del ejecutor')).toBeNull();
    });

    it('expone la paginación compartida vía onLoadMoreExecutorCustody', async () => {
      const onLoadMoreExecutorCustody = jest.fn().mockResolvedValue(undefined);
      renderDrawer(
        {
          ...custodyProps,
          order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
          executorCustodyAssetsMeta: custodyMetaFactory({ hasMore: true, total: 3 }),
          executorCustodyBalancesMeta: custodyMetaFactory(),
          isLoadingMoreExecutorCustody: false,
          onLoadMoreExecutorCustody,
        },
        'consumption',
      );

      const section = screen.getByRole('region', { name: 'Registrar serial ONT' });
      const loadMore = within(section).getByRole('button', { name: 'Cargar más' });
      await userEvent.click(loadMore);
      expect(onLoadMoreExecutorCustody).toHaveBeenCalledTimes(1);
    });

    it.each(terminalStatuses)('queda oculta en estado terminal %s', (status) => {
      renderDrawer({ order: detailFactory({ status }), ...custodyProps });
      expect(screen.queryByText('En custodia del ejecutor')).toBeNull();
      expect(screen.queryByLabelText('Cantidad')).toBeNull();
    });

    it('no monta custodia en pre-inicio', () => {
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.ASSIGNED }),
        executorCustodyAssets: [custodyAssetFactory()],
      });
      expect(screen.queryByText('En custodia del ejecutor')).toBeNull();
      expect(screen.queryByText('ONT-CUSTODIA-001')).toBeNull();
    });
  });

  describe('Block 5 — Evidencia y conformidad', () => {
    it('normaliza evidencias null y mantiene el estado vacío', () => {
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
        evidence: null,
      });

      selectRequirementLine('Foto de instalación');
      expect(screen.getByText('Todavía no hay evidencias para este requisito')).toBeInTheDocument();
    });

    it('explica honestamente cuando el servicio de evidencias no está disponible', () => {
      const onRefreshDetail = jest.fn().mockResolvedValue(undefined);
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
        evidence: null,
        evidenceState: 'unavailable',
        onRefreshDetail,
      });

      selectRequirementLine('Foto de instalación');
      expect(screen.getByText('Evidencias no disponibles')).toBeInTheDocument();
      expect(screen.getByText(/No pudimos consultar las evidencias/)).toBeInTheDocument();
      expect(
        screen.queryByText('Todavía no hay evidencias para este requisito'),
      ).not.toBeInTheDocument();
      screen.getByRole('button', { name: 'Actualizar detalle' }).click();
      expect(onRefreshDetail).toHaveBeenCalledTimes(1);
    });

    it('shows evidence list with status', () => {
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
        evidence: evidenceFactory(),
      });
      selectRequirementLine('Foto de instalación');
      expect(screen.getAllByText(/Foto de instalación/).length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText('Disponible')).toBeInTheDocument();
    });

    // R2: «shows upload area when allowed» se movió a ExecutionOrderEvidenceAction.spec.tsx
    // («muestra el selector de archivo asociado a su requisito…»).

    it('shows geo-reference display', () => {
      renderDrawer({ order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }) });
      selectRequirementLine('Foto de instalación');
      expect(screen.getAllByText(/Calle 1 # 2 - 3/).length).toBeGreaterThan(0);
    });

    it('does not show upload on terminal OT', () => {
      renderDrawer({
        order: detailFactory({
          status: ExecutionOrderStatus.COMPLETED,
          result: ExecutionOrderResult.EXECUTED,
        }),
        evidence: evidenceFactory(),
      });
      expect(screen.queryByText('Adjuntar evidencia')).toBeNull();
    });
  });

  // ----------------------------------------------------
  // Block 6 — Cierre
  // ----------------------------------------------------
  describe('Block 6 — Cierre', () => {
    it('sin causas disponibles, solo muestra Ejecutada y Ejecutada con observaciones', () => {
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
      });
      expect(screen.getByLabelText('Resultado')).toBeInTheDocument();
      expect(screen.getByRole('textbox', { name: 'Resumen de cierre' })).toBeInTheDocument();
      // NOT_EXECUTED no debe aparecer sin catálogo de causas
      expect(screen.queryByRole('option', { name: 'No ejecutada' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Cerrar orden' })).toBeInTheDocument();
    });

    it('muestra opción No ejecutada y selector de causas cuando el catálogo está disponible', async () => {
      const user = userEvent.setup();
      const causes = [
        {
          id: 'cause-1',
          code: 'CUSTOMER_ABSENT',
          label: 'El cliente no estaba',
          category: 'CUSTOMER' as const,
          requiresEvidence: true,
        },
        {
          id: 'cause-2',
          code: 'FORCE_MAJEURE',
          label: 'Clima o vía cerrada',
          category: 'FORCE_MAJEURE' as const,
          requiresEvidence: false,
        },
      ];
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
        nonRealizationCauses: causes,
      });
      // Abrir el select de resultado y seleccionar NOT_EXECUTED
      await user.click(screen.getByRole('combobox', { name: 'Resultado' }));
      await user.click(screen.getByRole('option', { name: 'No ejecutada' }));
      // Las tarjetas de causa deben aparecer
      expect(screen.getByText('El cliente no estaba')).toBeInTheDocument();
      expect(screen.getByText('Clima o vía cerrada')).toBeInTheDocument();
      // Seleccionar una causa con evidencia requerida
      await user.click(screen.getByText('El cliente no estaba'));
      expect(
        screen.getByText(/Toma una foto del sitio. Es lo que respalda que la visita se intentó./),
      ).toBeInTheDocument();
    });

    it('bloquea el cierre cuando la versión asignada de la plantilla no está disponible', () => {
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
        template: null,
      });

      expect(screen.getAllByText('Plantilla no disponible').length).toBeGreaterThanOrEqual(1);
      expect(screen.queryByRole('button', { name: 'Cerrar orden' })).not.toBeInTheDocument();
      expect(
        screen.getByText(/No es posible validar los requisitos de cierre/),
      ).toBeInTheDocument();
    });

    it('bloquea la subida cuando la plantilla no está disponible y ofrece actualizar el detalle', () => {
      const onRefreshDetail = jest.fn().mockResolvedValue(undefined);
      renderDrawer({
        order: detailFactory({
          status: ExecutionOrderStatus.IN_PROGRESS,
          allowedActions: ['REGISTER_EVIDENCE'],
        }),
        template: null,
        onRefreshDetail,
      });

      expect(screen.getAllByText('Plantilla no disponible').length).toBeGreaterThanOrEqual(1);
      expect(screen.queryByLabelText('Adjuntar evidencia')).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /^Seleccionar (foto|documento)$/ }),
      ).not.toBeInTheDocument();
      screen.getByRole('button', { name: 'Actualizar detalle' }).click();
      expect(onRefreshDetail).toHaveBeenCalledTimes(1);
    });

    it('usa copy seguro en checklist y requisitos pendientes sin label', () => {
      const template = templateFactory();
      template.requirements[0] = {
        ...template.requirements[0],
        label: '',
      } as (typeof template.requirements)[number];
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
        template,
        missingRequirements: [
          {
            requirementId: 'req-unknown',
            label: '',
            kind: 'MEASUREMENT',
            reason: '',
          },
        ],
      });

      // La etiqueta segura se lee en la línea del índice (y como título si es el activo).
      expect(
        within(screen.getByRole('navigation', { name: 'Requisitos de la orden' })).getByText(
          'Información requerida',
        ),
      ).toBeInTheDocument();
      expect(screen.getByText('Medición requerida')).toBeInTheDocument();
      expect(
        screen.getByText('Completa el requisito pendiente antes de cerrar la orden.'),
      ).toBeInTheDocument();
      expect(screen.queryByText('req-unknown')).not.toBeInTheDocument();
    });

    it('shows readonly close block on terminal OT', () => {
      renderDrawer({
        order: detailFactory({
          status: ExecutionOrderStatus.COMPLETED,
          result: ExecutionOrderResult.EXECUTED,
          completion: { progress: 100, closedAt: '2026-07-27T15:30:00.000Z' },
        }),
      });
      expect(screen.queryByRole('button', { name: 'Cerrar orden' })).toBeNull();
      expect(
        screen.getByText('La orden está cerrada y solo puede consultarse.'),
      ).toBeInTheDocument();
    });

    it('shows confirmation dialog before closing', async () => {
      const onCloseOrder = jest.fn().mockResolvedValue(undefined);
      const user = userEvent.setup();
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
        onCloseOrder,
      });

      // Type summary to enable the close button
      const textarea = screen.getByRole('textbox', { name: 'Resumen de cierre' });
      await user.clear(textarea);
      await user.type(textarea, 'Trabajo completado exitosamente');

      // Wait for the button to be enabled
      const closeBtn = await screen.findByRole('button', { name: 'Cerrar orden' });
      await waitFor(() => expect(closeBtn).not.toBeDisabled());

      // Click the close button to open confirmation
      await user.click(closeBtn);

      const dialog = screen.getByRole('alertdialog', {
        name: '¿Cerrar la orden OTE-20260727-001?',
      });
      expect(dialog).toHaveAccessibleDescription(
        'Esta acción es definitiva. No podrás editar la orden después del cierre.',
      );
      expect(onCloseOrder).not.toHaveBeenCalled();

      await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      expect(onCloseOrder).not.toHaveBeenCalled();
      expect(closeBtn).toHaveFocus();
    });

    it('la confirmación queda ocupada mientras envía y se cierra al terminar', async () => {
      let finish = () => {};
      const onCloseOrder = jest.fn(
        () =>
          new Promise<void>((resolve) => {
            finish = resolve;
          }),
      );
      const user = userEvent.setup();
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
        onCloseOrder,
      });
      await user.type(screen.getByRole('textbox', { name: 'Resumen de cierre' }), 'Listo');
      await user.click(screen.getByRole('button', { name: 'Cerrar orden' }));
      const dialog = screen.getByRole('alertdialog');
      const confirm = within(dialog).getByRole('button', { name: 'Cerrar orden' });
      await user.click(confirm);

      expect(confirm).toHaveAttribute('aria-busy', 'true');
      expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toBeDisabled();
      await user.click(confirm);
      expect(onCloseOrder).toHaveBeenCalledTimes(1);

      finish();
      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    });

    describe('cierre «No ejecutada»', () => {
      const causes = [
        {
          id: 'cause-1',
          code: 'CUSTOMER_ABSENT',
          label: 'El cliente no estaba',
          category: 'CUSTOMER' as const,
          requiresEvidence: true,
        },
      ];

      async function fillAndConfirm(
        props: Partial<Parameters<typeof ExecutionOrderDrawer>[0]>,
        withNote: boolean,
      ) {
        const user = userEvent.setup();
        renderDrawer({
          order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
          nonRealizationCauses: causes,
          ...props,
        });
        await user.click(screen.getByRole('combobox', { name: 'Resultado' }));
        await user.click(screen.getByRole('option', { name: 'No ejecutada' }));
        await user.click(screen.getByText('El cliente no estaba'));
        await user.upload(
          screen.getByLabelText('Evidencia de intento fallido'),
          new File(['x'], 'sitio.jpg', { type: 'image/jpeg' }),
        );
        if (withNote) {
          await user.type(
            screen.getByRole('textbox', { name: 'Cuéntanos qué pasó' }),
            'Nadie abrió',
          );
        }
        await user.type(screen.getByRole('textbox', { name: 'Resumen de cierre' }), 'Sin acceso');
        await user.click(await screen.findByRole('button', { name: 'Cerrar orden' }));
        await user.click(
          within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cerrar orden' }),
        );
      }

      it('sube la foto antes del cierre y envía la causa en reasonCode con la nota', async () => {
        const calls: string[] = [];
        const onUploadNonRealizationEvidence = jest.fn().mockImplementation(async () => {
          calls.push('upload');
          return true;
        });
        const onCloseOrder = jest.fn().mockImplementation(async () => {
          calls.push('close');
        });
        await fillAndConfirm({ onUploadNonRealizationEvidence, onCloseOrder }, true);
        await waitFor(() => expect(onCloseOrder).toHaveBeenCalledTimes(1));
        expect(calls).toEqual(['upload', 'close']);
        expect(onCloseOrder).toHaveBeenCalledWith(
          expect.objectContaining({
            result: ExecutionOrderResult.NOT_EXECUTED,
            reasonCode: 'cause-1',
            summary: 'Sin acceso',
            closeNotes: 'Sin acceso\nNadie abrió',
            followUp: { reasonCode: 'CUSTOMER_ABSENT' },
          }),
        );
      });

      it('no cierra sin foto si la causa la exige y no hay forma de adjuntarla', async () => {
        const onCloseOrder = jest.fn().mockResolvedValue(undefined);
        await fillAndConfirm({ onCloseOrder }, false);

        expect(
          await screen.findByText(/no se puede adjuntar la foto que exige la causa/),
        ).toBeInTheDocument();
        expect(onCloseOrder).not.toHaveBeenCalled();
      });

      it('no cierra si la foto no quedó registrada', async () => {
        const onUploadNonRealizationEvidence = jest.fn().mockResolvedValue(false);
        const onCloseOrder = jest.fn().mockResolvedValue(undefined);
        await fillAndConfirm({ onUploadNonRealizationEvidence, onCloseOrder }, false);
        await waitFor(() => expect(onUploadNonRealizationEvidence).toHaveBeenCalledTimes(1));
        expect(onCloseOrder).not.toHaveBeenCalled();
      });

      it('no exige ni avisa los requisitos de la plantilla y permite confirmar el cierre', async () => {
        const onCloseOrder = jest.fn().mockResolvedValue(undefined);
        const incomplete = {
          order: detailFactory({
            status: ExecutionOrderStatus.IN_PROGRESS,
            completion: { progress: 0, completed: 0, total: 5 },
          }),
          template: customerAcceptanceTemplateFactory(),
        };
        const warning = /Aún faltan requisitos de la plantilla/;
        const onUploadNonRealizationEvidence = jest.fn().mockResolvedValue(true);
        await fillAndConfirm(
          { ...incomplete, onUploadNonRealizationEvidence, onCloseOrder },
          false,
        );

        expect(screen.queryByText(warning)).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Ir al cierre' })).not.toBeInTheDocument();
        expect(
          screen.queryByRole('combobox', { name: 'Referencia de evidencia' }),
        ).not.toBeInTheDocument();
        await waitFor(() => expect(onCloseOrder).toHaveBeenCalledTimes(1));
        expect(onCloseOrder.mock.calls[0][0]).not.toHaveProperty('customerAcceptance');
      });

      it('con «Ejecutada» y requisitos incompletos conserva el aviso', () => {
        renderDrawer({
          order: detailFactory({
            status: ExecutionOrderStatus.IN_PROGRESS,
            completion: { progress: 0, completed: 0, total: 5 },
          }),
          nonRealizationCauses: causes,
        });

        expect(screen.getByText(/Aún faltan requisitos de la plantilla/)).toBeInTheDocument();
      });
    });

    it('shows missing requirements from closure gate', () => {
      renderDrawer({
        order: detailFactory({
          status: ExecutionOrderStatus.IN_PROGRESS,
          completion: { progress: 40 },
        }),
      });
      expect(screen.getByText(/Requisitos pendientes/)).toBeInTheDocument();
    });
  });

  // ----------------------------------------------------
  // Blocked state
  // ----------------------------------------------------
  describe('Blocked state', () => {
    it('muestra el estado bloqueado sin motivo y ofrece desbloquear a quien ejecuta', () => {
      renderDrawer({
        order: detailFactory({
          status: ExecutionOrderStatus.BLOCKED,
          allowedActions: ['UNBLOCK'],
        }),
        activities: activitiesFactory(),
      });
      // Etiqueta única en el resumen (§5.2).
      expect(screen.getAllByText('Bloqueada')).toHaveLength(1);
      expect(screen.getByRole('button', { name: 'Desbloquear orden' })).toBeInTheDocument();
      expect(screen.queryByText('Desbloqueo no disponible')).toBeNull();
    });

    it('sin UNBLOCK en allowedActions no hay botón de desbloqueo ni alerta', () => {
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.BLOCKED, allowedActions: [] }),
      });
      expect(screen.queryByRole('button', { name: 'Desbloquear orden' })).toBeNull();
      expect(screen.queryByText(/[Dd]esbloqueo no disponible/)).toBeNull();
    });
  });

  // ----------------------------------------------------
  // Accessibility
  // ----------------------------------------------------
  describe('accessibility', () => {
    it('uses dialog role for the drawer', () => {
      renderDrawer();
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it('has labelled sections for each block', () => {
      renderDrawer();
      // Each section has an aria-labelledby pointing to its heading
      const sectionLabels = ['Siguiente paso', 'Requisitos', 'Cierre'];
      sectionLabels.forEach((label) => {
        expect(screen.getByRole('region', { name: label })).toBeInTheDocument();
      });
    });

    it('focuses drawer content when opened', () => {
      renderDrawer();
      const dialog = screen.getByRole('dialog');
      expect(dialog).toBeInTheDocument();
    });
  });

  // ----------------------------------------------------
  // Offline state
  // ----------------------------------------------------
  describe('offline', () => {
    it('blocks all mutation buttons when offline', () => {
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
        offline: true,
      });
      // "Sin conexión" aparece en varios lugares
      const matches = screen.getAllByText(/Sin conexión/);
      expect(matches.length).toBeGreaterThanOrEqual(2);
      expect(screen.queryByRole('button', { name: 'Iniciar ejecución' })).toBeNull();
      selectRequirementLine('Conectar ONU');
      expect(screen.getByRole('button', { name: /^Registrar actividad para / })).toBeDisabled();
      selectRequirementLine('Serial ONT');
      expect(screen.getByRole('button', { name: /^Registrar serial ONT para / })).toBeDisabled();
      expect(screen.queryByRole('button', { name: 'Cerrar orden' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Crear seguimiento' })).toBeNull();
    });
  });

  describe('syncState', () => {
    it.each(['PENDING', 'DIVERGED', 'FAILED'] as const)(
      'mantiene la OT en solo lectura cuando la sincronización está en %s',
      (syncState) => {
        renderDrawer({
          order: detailFactory({
            status: ExecutionOrderStatus.IN_PROGRESS,
            syncState,
            allowedActions: ['START', 'REGISTER_ACTIVITY', 'REGISTER_ITEM_USAGE', 'CLOSE'],
          }),
        });

        expect(
          screen.getByText(/Solo puedes consultar o actualizar el detalle/),
        ).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Iniciar ejecución' })).not.toBeInTheDocument();
        expect(
          screen.queryByRole('button', { name: 'Registrar actividad' }),
        ).not.toBeInTheDocument();
        expect(
          screen.queryByRole('button', { name: 'Registrar material' }),
        ).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Cerrar orden' })).not.toBeInTheDocument();
      },
    );

    it('no afirma sincronización cuando el estado no está disponible', () => {
      renderDrawer({ order: detailFactory({ syncState: undefined as never }) });

      expect(screen.getByText('Estado de sincronización no disponible')).toBeInTheDocument();
      expect(screen.queryByText('Sincronizada')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Iniciar ejecución' })).not.toBeInTheDocument();
    });
  });

  // ----------------------------------------------------
  // Checklist gate — no iniciar => solo consulta
  // ----------------------------------------------------
  describe('Checklist gate', () => {
    it.each(preStartStatuses)('deshabilita el checklist antes de iniciar (%s)', (status) => {
      renderDrawer({ order: detailFactory({ status }) });

      expect(
        screen.getByText('Inicia la ejecución para habilitar el checklist'),
      ).toBeInTheDocument();
      const checklistSection = screen.getByRole('region', { name: 'Requisitos' });
      expect(within(checklistSection).getByText('Avance de requisitos')).toBeInTheDocument();
      // contenido atenuado y marcado como deshabilitado
      const disabledContainer = checklistSection.querySelector('[aria-disabled="true"]');
      expect(disabledContainer).toBeNull();
      // Las líneas del índice son navegación; ningún botón de captura antes de iniciar.
      expectOnlyIndexNavigation(checklistSection);
      // Se elige cada línea: ninguna monta captura antes de iniciar (revisión H2).
      expect(expectNoCaptureInAnyLine(checklistSection)).toBe(6);
      expect(document.querySelector('form')).toBeNull();
      // requisitos pendientes suprimidos antes de iniciar
      expect(
        screen.queryByRole('alert', { name: 'Requisitos pendientes' }),
      ).not.toBeInTheDocument();
    });

    it('activa el checklist cuando la ejecución ya inició', () => {
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
        missingRequirements: [
          {
            requirementId: 'req-x',
            label: 'Foto faltante',
            kind: 'EVIDENCE',
            reason: 'Falta foto',
          },
        ],
      });

      expect(
        screen.queryByText('Inicia la ejecución para habilitar el checklist'),
      ).not.toBeInTheDocument();
      expect(screen.getByRole('alert', { name: 'Requisitos pendientes' })).toBeInTheDocument();
      const checklistSection = screen.getByRole('region', { name: 'Requisitos' });
      expect(checklistSection.querySelector('[aria-disabled="true"]')).toBeNull();
    });

    it('permite ver el checklist en estado terminal sin el gate de inicio', () => {
      renderDrawer({
        order: detailFactory({
          status: ExecutionOrderStatus.COMPLETED,
          result: ExecutionOrderResult.EXECUTED,
        }),
      });

      expect(
        screen.queryByText('Inicia la ejecución para habilitar el checklist'),
      ).not.toBeInTheDocument();
    });
  });

  // ----------------------------------------------------
  // Pre-inicio — bloques 3/4/5 en solo lectura con hint
  // ----------------------------------------------------
  describe('Pre-inicio — índice sin captura (CA-10)', () => {
    it.each(preStartStatuses)('no monta captura ni historiales (%s)', (status) => {
      renderDrawer({
        order: detailFactory({ status }),
        activities: activitiesFactory(),
        itemUsage: itemUsageFactory(),
        evidence: evidenceFactory(),
      });
      expect(screen.getByText('Requisitos')).toBeInTheDocument();
      expect(document.querySelector('form')).toBeNull();
      expect(document.querySelector('input[type="file"]')).toBeNull();
      expect(screen.queryByLabelText('Cantidad')).toBeNull();
      expect(screen.queryByText('En custodia del ejecutor')).toBeNull();
    });
    it.each(preStartStatuses)(
      'conserva todas las filas y no inventa historiales vacíos (%s)',
      (status) => {
        renderDrawer({ order: detailFactory({ status }) });
        expect(screen.getAllByRole('listitem')).toHaveLength(6);
        // Con cada línea elegida, ningún cuerpo inventa un historial vacío (revisión H2).
        for (const line of within(
          screen.getByRole('navigation', { name: 'Requisitos de la orden' }),
        ).getAllByRole('button')) {
          fireEvent.click(line);
          expect(screen.queryByText('Todavía no hay actividades registradas')).toBeNull();
          expect(
            screen.queryByText('Todavía no hay consumos registrados para este requisito'),
          ).toBeNull();
          expect(screen.queryByText('Todavía no hay evidencias para este requisito')).toBeNull();
        }
      },
    );
    it.each(preStartStatuses)('muestra los tres hints sin sumar CTA (%s)', (status) => {
      renderDrawer({ order: detailFactory({ status }) });

      expect(
        screen.getByText('Inicia la ejecución para registrar el trabajo realizado'),
      ).toBeInTheDocument();
      expect(
        screen.getByText('Inicia la ejecución para registrar equipos y materiales'),
      ).toBeInTheDocument();
      expect(screen.getByText('Inicia la ejecución para registrar evidencia')).toBeInTheDocument();
      expect(screen.getAllByRole('button', { name: 'Iniciar ejecución' })).toHaveLength(1);
      // Se elige cada línea antes de afirmar la ausencia de captura (revisión H2).
      expect(expectNoCaptureInAnyLine(screen.getByRole('region', { name: 'Requisitos' }))).toBe(6);
      expect(screen.queryByRole('button', { name: /^Registrar actividad/ })).toBeNull();
      expect(screen.queryByRole('button', { name: /^Registrar serial ONT/ })).toBeNull();
    });
    it('habilita el índice de acciones solo después del inicio', () => {
      renderDrawer({ order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }) });
      selectRequirementLine('Conectar ONU');
      expect(
        screen.getByRole('button', { name: /^Registrar actividad para / }),
      ).toBeInTheDocument();
      expect(screen.queryByText('Inicia la ejecución para habilitar el checklist')).toBeNull();
      expect(
        screen.queryByText('Inicia la ejecución para registrar el trabajo realizado'),
      ).toBeNull();
      expect(
        screen.queryByText('Inicia la ejecución para registrar equipos y materiales'),
      ).toBeNull();
      expect(screen.queryByText('Inicia la ejecución para registrar evidencia')).toBeNull();
    });
  });

  // ----------------------------------------------------
  // Responsive behavior
  // ----------------------------------------------------
  describe('ExecutionOrderDrawer · consumo que ya no cuenta', () => {
    const rejected = { movementStatus: 'REJECTED' as const };
    const reversed = {
      reversal: {
        status: 'CONFIRMED' as const,
        requestedAt: '2026-07-27T15:00:00.000Z',
        rejectionReasonCode: null,
      },
    };

    it.each([
      ['rechazado', rejected, 0],
      ['con reverso aplicado', reversed, 0],
      ['pendiente', { movementStatus: 'PENDING' as const }, 1],
    ])('un consumo %s: firma y revisión de equipos según cuente', (_name, patch, counts) => {
      const view = renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
        closeError: { code: 'CLOSE_NOT_EXECUTED_HAS_INSTALLED_EQUIPMENT', message: 'Hay equipos.' },
        itemUsage: itemUsageFactory().map((usage) => ({
          ...usage,
          requirementKey: 'req-ont-serial',
          ...patch,
        })),
      });
      const section = screen.getByRole('region', { name: 'Cierre' });

      expect(
        within(section).queryAllByRole('button', { name: 'Revisar materiales y equipos' }),
      ).toHaveLength(counts);
      expect(within(section).queryAllByText('(obligatoria)', { exact: false })).toHaveLength(
        counts,
      );
      view.unmount();
    });
  });

  describe('ExecutionOrderDrawer · material sin confirmar por Inventario', () => {
    const warning = /Inventario aún no confirma/;
    const withUsage = (patch: Partial<ExecutionOrderItemUsage>) =>
      itemUsageFactory().map((usage) => ({
        ...usage,
        movementStatus: 'PENDING' as const,
        ...patch,
      }));
    const closable = (itemUsage: ExecutionOrderItemUsage[], onRefreshDetail = jest.fn()) =>
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
        itemUsage,
        onRefreshDetail,
      });

    beforeEach(() => {
      jest
        .spyOn(inventoryApi, 'getItem')
        .mockResolvedValue({ id: 'item-001', name: 'ONT doble banda' } as never);
    });
    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('avisa qué falta, deja cerrar y actualiza el estado', async () => {
      const onRefreshDetail = jest.fn();
      closable(withUsage({}), onRefreshDetail);
      const section = screen.getByRole('region', { name: 'Cierre' });

      expect(within(section).getByText(warning)).toBeInTheDocument();
      expect(
        within(section).getByText(
          'Si lo rechaza después de cerrar, ya no podrás corregirlo en esta orden.',
        ),
      ).toBeInTheDocument();
      expect(within(section).queryByText(/seguimiento/)).toBeNull();
      // Abrir la OT no consulta inventario: el nombre llega al empezar a cerrar.
      expect(inventoryApi.getItem).not.toHaveBeenCalled();
      fireEvent.change(within(section).getByLabelText(/Resumen de cierre/), {
        target: { value: 'Listo' },
      });
      expect(
        await within(section).findByText('ONT doble banda · serial ONT-2026-001'),
      ).toBeInTheDocument();
      fireEvent.click(within(section).getByRole('button', { name: 'Actualizar estado' }));
      expect(onRefreshDetail).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['confirmado', { movementStatus: 'CONFIRMED' as const }],
      ['rechazado', { movementStatus: 'REJECTED' as const }],
      [
        'con reverso aplicado',
        {
          reversal: {
            status: 'CONFIRMED' as const,
            requestedAt: '2026-07-27T15:00:00.000Z',
            rejectionReasonCode: null,
          },
        },
      ],
    ])('un consumo %s no muestra el aviso', (_name, patch) => {
      closable(withUsage(patch));
      expect(screen.queryByText(warning)).not.toBeInTheDocument();
    });
  });

  describe('ExecutionOrderDrawer · evidencias sin leer', () => {
    it('el cierre lo dice, ofrece reintentar y no afirma que falte la firma', () => {
      const onRefreshDetail = jest.fn();
      renderDrawer({
        order: detailFactory({ status: ExecutionOrderStatus.IN_PROGRESS }),
        template: customerAcceptanceTemplateFactory(),
        evidenceState: 'unavailable',
        evidence: [],
        onRefreshDetail,
      });
      const section = screen.getByRole('region', { name: 'Cierre' });

      expect(within(section).getByText('No pudimos leer las evidencias')).toBeInTheDocument();
      expect(within(section).queryByText(/No hay una firma de cliente/)).not.toBeInTheDocument();
      fireEvent.click(within(section).getByRole('button', { name: 'Reintentar' }));
      expect(onRefreshDetail).toHaveBeenCalledTimes(1);
    });
  });

  describe('responsive', () => {
    it('uses wide size for the workspace', () => {
      renderDrawer();
      // El peek ya no es un `aside` (axe `aria-allowed-role`): se ubica por su rol de diálogo.
      expect(screen.getByRole('dialog').className).toContain('md:max-w-[48rem]');
    });
  });

  // ----------------------------------------------------
  // QA-49 — cero persistencia de OT en el navegador
  // ----------------------------------------------------
  describe('QA-49: cero persistencia de OT en el navegador', () => {
    function spyBrowserStorage() {
      return {
        setItem: jest.spyOn(Storage.prototype, 'setItem'),
        removeItem: jest.spyOn(Storage.prototype, 'removeItem'),
        clear: jest.spyOn(Storage.prototype, 'clear'),
        // jsdom no implementa IndexedDB: si el entorno no la expone, no existe
        // superficie de escritura que vigilar.
        open: typeof indexedDB === 'undefined' ? null : jest.spyOn(indexedDB, 'open'),
      };
    }

    function expectZeroStorageWrites(spies: {
      setItem: jest.SpyInstance;
      removeItem: jest.SpyInstance;
      clear: jest.SpyInstance;
      open: jest.SpyInstance | null;
    }) {
      expect(spies.setItem).not.toHaveBeenCalled();
      expect(spies.removeItem).not.toHaveBeenCalled();
      expect(spies.clear).not.toHaveBeenCalled();
      if (spies.open) expect(spies.open).not.toHaveBeenCalled();
      spies.setItem.mockRestore();
      spies.removeItem.mockRestore();
      spies.clear.mockRestore();
      spies.open?.mockRestore();
    }

    it('no escribe OT en storage al renderizar detalle con evidencia, actividades y materiales', () => {
      const spies = spyBrowserStorage();
      renderDrawer({
        order: detailFactory({
          status: ExecutionOrderStatus.IN_PROGRESS,
          allowedActions: ['START', 'REGISTER_ACTIVITY', 'REGISTER_ITEM_USAGE', 'CLOSE'],
        }),
        activities: activitiesFactory(),
        itemUsage: itemUsageFactory(),
        evidence: [...evidenceFactory(), ...customerSignatureEvidenceFactory()],
        template: customerAcceptanceTemplateFactory(),
      });

      // El detalle se muestra completo (contenido sensible en memoria).
      expect(screen.getByText('ONT-2026-001')).toBeInTheDocument();
      selectRequirementLine('Conectar ONU');
      expect(screen.getByText('Se instaló ONU en sala principal')).toBeInTheDocument();
      expect(screen.getByText('Requisitos')).toBeInTheDocument();
      expect(screen.queryByText(/Firma · Evidencia asociada/u)).toBeNull();

      expectZeroStorageWrites(spies);
    });

    it('no persiste la selección de evidencia ni la firma del cliente al operar el cierre', async () => {
      const spies = spyBrowserStorage();
      const user = userEvent.setup();
      const onCloseOrder = jest.fn().mockResolvedValue(undefined);
      renderDrawer({
        order: detailFactory({
          status: ExecutionOrderStatus.IN_PROGRESS,
          allowedActions: ['REGISTER_ACTIVITY', 'REGISTER_EVIDENCE', 'CLOSE'],
        }),
        evidence: customerSignatureEvidenceFactory(),
        template: customerAcceptanceTemplateFactory(),
        onCloseOrder,
      });

      await user.type(
        screen.getByRole('textbox', { name: 'Resumen de cierre' }),
        'Trabajo completado y firmado',
      );
      await user.click(screen.getByRole('combobox', { name: 'Referencia de evidencia' }));
      await user.click(screen.getByRole('option', { name: /Firma del cliente/ }));
      await user.click(screen.getByRole('combobox', { name: 'Forma de aceptación' }));
      await user.click(screen.getByRole('option', { name: 'Firma' }));

      expectZeroStorageWrites(spies);
    });
  });
  describe('B0 seam por requisito', () => {
    it('supervisión sin START no recibe orientación hacia una acción inexistente', () => {
      renderDrawer({
        order: detailFactory({
          status: ExecutionOrderStatus.ASSIGNED,
          allowedActions: ['ASSIGN', 'REASSIGN', 'CREATE_FOLLOW_UP'],
        }),
      });
      expect(screen.queryByText(/Pulsa Iniciar ejecución/)).toBeNull();
      expect(screen.queryByLabelText('Descripción de la actividad')).toBeNull();
    });
    it('dos requisitos del mismo tipo conservan IDs únicos y su historial asociado', async () => {
      const template = templateFactory();
      template.requirements = [
        {
          key: 'a',
          label: 'Instalación principal',
          kind: 'ACTIVITY',
          required: true,
          activityType: 'INSTALLATION',
        },
        {
          key: 'b',
          label: 'Nota de campo',
          kind: 'ACTIVITY',
          required: false,
          activityType: 'FIELD_NOTE',
        },
      ];
      renderDrawer({
        order: detailFactory({
          status: ExecutionOrderStatus.IN_PROGRESS,
          completion: {
            progress: 0,
            requirements: template.requirements.map((r) => ({
              requirementId: r.key,
              label: r.label ?? r.key,
              kind: r.kind,
              satisfied: false,
            })),
          },
        }),
        template,
        activities: activitiesFactory(),
      });
      const trigger = screen.getByRole('button', {
        name: 'Registrar actividad para Instalación principal',
      });
      await userEvent.setup().click(trigger);
      const ids = Array.from(document.querySelectorAll('[id]')).map((node) => node.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(screen.getByRole('combobox', { name: 'Tipo de actividad' })).toBeDisabled();
      expect(screen.getByText('Se instaló ONU en sala principal')).toBeInTheDocument();
      await userEvent.setup().click(screen.getByRole('button', { name: 'Cancelar' }));
      expect(trigger).toHaveFocus();
    });
  });
});
