/**
 * Ajustes → Importaciones → informe del lote (ADR-110 D3, D4, D6, D7; plan 2026-11-12 bloque F).
 */
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  AccessPermissionKey,
  UserRole,
  type MigrationBatchReport,
  type MigrationPendingValue,
} from '@iwana/shared';
import { ApiError, billingCyclesApi, commercialApi, migrationApi } from '@/lib/api-client';
import { chooseSelectOption } from '@/test-utils/select-option';
import { MigrationBatchDetailClient } from './MigrationBatchDetailClient';
import { endWithPeriod } from './migration-labels';

const mockGranted = {
  current: new Set<AccessPermissionKey>([
    AccessPermissionKey.MIGRATION_CLIENTS_IMPORT_MANAGE,
    AccessPermissionKey.CRM_SUBSCRIBERS_DELETE,
  ]),
};
jest.mock('@/components/auth/AuthProvider', () => ({
  useAuth: (() => {
    const ctx = { user: { role: UserRole.ADMIN }, isLoading: false };
    return () => ctx;
  })(),
}));
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: (() => {
    const ctx = {
      hasPermission: (key: AccessPermissionKey) => mockGranted.current.has(key),
    };
    return () => ctx;
  })(),
}));

const BATCH_ID = '00000000-0000-4000-8000-0000000000b1';
const SUBSCRIBER_ID = '00000000-0000-4000-8000-0000000000a1';

function report(overrides: Partial<MigrationBatchReport> = {}): MigrationBatchReport {
  return {
    id: BATCH_ID,
    source: 'UISP_ZIP',
    status: 'SIMULADO',
    processing: 'COMPLETADO',
    filesReceived: 2,
    createdBy: '00000000-0000-4000-8000-0000000000aa',
    createdAt: '2026-11-12T10:00:00.000Z',
    purgeAfter: '2026-12-12T10:00:00.000Z',
    purgedAt: null,
    counts: {
      procesamiento: 'COMPLETADO',
      archivos: { recibidos: 2, leidos: 1, rechazados: { ZIP_INVALIDO: 1 } },
      entidades: {
        SUSCRIPTOR: { leidos: 5, validos: 3, rechazados: 2 },
        DOCUMENTO_COBRO: { leidos: 10, validos: 10, rechazados: 0 },
      },
      observaciones: { FACTURA_SIN_PDF: 4 },
      tareasSinFuente: 0,
      pendientesEquivalencia: [],
      procesadoEn: '2026-11-12T10:01:00.000Z',
    },
    rejections: { SUSCRIPTOR: { TITULAR_EXISTENTE: 1, PLAN_SIN_EQUIVALENCIA: 1 } },
    promotion: null,
    reconciliation: null,
    ...overrides,
  } as MigrationBatchReport;
}

const PENDING: MigrationPendingValue[] = [
  { kind: 'CICLO', externalValue: '5', externalLabel: 'Día 5', occurrences: 3 },
];

let getSpy: jest.SpyInstance;
beforeEach(() => {
  getSpy = jest.spyOn(migrationApi, 'getBatch').mockResolvedValue(report());
  jest.spyOn(migrationApi, 'pendingMappings').mockResolvedValue([]);
});
afterEach(() => {
  mockGranted.current = new Set([
    AccessPermissionKey.MIGRATION_CLIENTS_IMPORT_MANAGE,
    AccessPermissionKey.CRM_SUBSCRIBERS_DELETE,
  ]);
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('MigrationBatchDetailClient', () => {
  it('muestra el informe por entidad y los motivos traducidos, sin códigos', async () => {
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    const table = await screen.findByRole('table', { name: 'Registros por entidad' });
    const row = within(table).getByRole('row', { name: /Suscriptores/ });
    expect(row).toHaveTextContent('Suscriptores532');
    expect(screen.getByText('El suscriptor ya existe en iWana: 1')).toBeInTheDocument();
    expect(screen.getByText('Plan sin equivalencia: 1')).toBeInTheDocument();
    expect(screen.getByText('Archivo ZIP dañado o no válido: 1')).toBeInTheDocument();
    expect(screen.getByText('Facturas sin PDF: 4')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/TITULAR_EXISTENTE|SUSCRIPTOR|ZIP_INVALIDO/);
    expect(screen.getByText('Simulado')).toBeInTheDocument();
  });

  it('el informe muestra los titulares complementados y el cruce con la facturación', async () => {
    const base = report();
    getSpy.mockResolvedValue(
      report({
        counts: {
          ...base.counts,
          observaciones: { CRUCE_CON_FACTURACION_IWANA: 2 },
          titulares: { complementados: 1 },
        },
      }),
    );
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    expect(await screen.findByText('Titulares complementados: 1')).toBeInTheDocument();
    expect(
      screen.getByText('Facturas que se cruzan con la facturación de iWana: 2'),
    ).toBeInTheDocument();
  });

  it('las tareas sin fuente se cuentan una a una, no por ticket', async () => {
    const base = report();
    getSpy.mockResolvedValue(
      report({
        counts: { ...base.counts, observaciones: { TAREAS_SIN_FUENTE: 3 }, tareasSinFuente: 9 },
      }),
    );
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    expect(await screen.findByText('Tareas de UISP que no se importan: 9')).toBeInTheDocument();
  });

  it('lista aparte las tareas sin cliente en UISP y la lectura truncada, con su etiqueta', async () => {
    const base = report();
    getSpy.mockResolvedValue(
      report({
        counts: {
          ...base.counts,
          observaciones: { TAREAS_SIN_CLIENTE_EN_UISP: 3, LECTURA_API_TRUNCADA: 2 },
          tareasImportables: 1,
          tareasAbiertas: 0,
        },
      }),
    );
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    const observations = await screen.findByRole('list', { name: 'Observaciones' });
    expect(
      within(observations).getByText('Tareas sin cliente en UISP, enlazadas por el ticket: 3'),
    ).toBeInTheDocument();
    expect(
      within(observations).getByText('Lectura de UISP incompleta por tope: 2'),
    ).toBeInTheDocument();
  });

  it('un lote simulado con conexión muestra las cifras de tareas y los eventos leídos, sin repetirlas en observaciones', async () => {
    const base = report();
    getSpy.mockResolvedValue(
      report({
        counts: {
          ...base.counts,
          observaciones: { TAREAS_ABIERTAS_EN_UISP: 2, TAREAS_SIN_FUENTE: 1, FACTURA_SIN_PDF: 4 },
          tareasImportables: 7,
          tareasAbiertas: 2,
          tareasSinFuente: 5,
          actividadImportada: 12,
        },
      }),
    );
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    const figures = await screen.findByRole('list', { name: 'Tareas de UISP' });
    expect(
      within(figures)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([
      'Tareas importadas: 7',
      'Tareas abiertas en UISP: crear a mano: 2',
      'Tareas sin fuente: 5',
    ]);
    expect(screen.getByText('Eventos del ticket leídos de UISP: 12')).toBeInTheDocument();
    // Las dos observaciones de tareas ya son cifras: no se listan otra vez.
    const observations = screen.getByRole('list', { name: 'Observaciones' });
    expect(within(observations).getByText('Facturas sin PDF: 4')).toBeInTheDocument();
    expect(within(observations).queryByText(/Tareas/)).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/TAREA|apiActivity|tareasImportables/);
  });

  it('con conexión y sin eventos leídos no muestra la línea de eventos y deja las cifras en cero', async () => {
    const base = report();
    getSpy.mockResolvedValue(
      report({
        counts: {
          ...base.counts,
          tareasImportables: 0,
          tareasAbiertas: 0,
          tareasSinFuente: 0,
          actividadImportada: 0,
        },
      }),
    );
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    expect(await screen.findByText('Tareas importadas: 0')).toBeInTheDocument();
    expect(screen.queryByText(/Eventos del ticket leídos de UISP/)).not.toBeInTheDocument();
  });

  it('un lote anterior, sin cifras de tareas, se ve como antes', async () => {
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    await screen.findByRole('table', { name: 'Registros por entidad' });
    expect(screen.queryByRole('list', { name: 'Tareas de UISP' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Tareas importadas/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Eventos del ticket leídos de UISP/)).not.toBeInTheDocument();
  });

  it('Promover pide confirmación y no llama al API si se cancela', async () => {
    const promoteSpy = jest
      .spyOn(migrationApi, 'promote')
      .mockResolvedValue({ id: BATCH_ID, status: 'CARGADO' });
    const user = userEvent.setup();
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    expect(await screen.findByRole('button', { name: 'Promover' })).toHaveClass('h-11');
    await user.click(await screen.findByRole('button', { name: 'Promover' }));
    let dialog = await screen.findByRole('alertdialog', { name: 'Promover el lote' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(promoteSpy).not.toHaveBeenCalled();

    getSpy.mockResolvedValue(report({ status: 'CARGADO' }));
    await user.click(screen.getByRole('button', { name: 'Promover' }));
    dialog = await screen.findByRole('alertdialog', { name: 'Promover el lote' });
    await user.click(within(dialog).getByRole('button', { name: 'Promover' }));
    await waitFor(() => expect(promoteSpy).toHaveBeenCalledWith(BATCH_ID));
    expect(
      await screen.findByText('Promoviendo el lote a iWana. El informe se actualiza solo.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Promover' })).not.toBeInTheDocument();
  });

  it('refresca el informe mientras procesa y lo anuncia en una región viva', async () => {
    jest.useFakeTimers();
    getSpy
      .mockResolvedValueOnce(
        report({
          processing: 'PENDIENTE',
          counts: { ...report().counts, procesamiento: 'PENDIENTE' },
        }),
      )
      .mockResolvedValue(report());
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    const status = await screen.findByText(/Leyendo los archivos/);
    expect(status).toHaveAttribute('aria-live', 'polite');
    await act(async () => {
      jest.advanceTimersByTime(4_000);
    });
    await waitFor(() => expect(screen.queryByText(/Leyendo los archivos/)).not.toBeInTheDocument());
    expect(getSpy).toHaveBeenCalledTimes(2);
  });

  it('el sondeo solo refresca el informe: pide los pendientes al cargar y una vez al terminar', async () => {
    jest.useFakeTimers();
    const pendingSpy = jest.spyOn(migrationApi, 'pendingMappings').mockResolvedValue([]);
    const processing = report({
      processing: 'PENDIENTE',
      counts: { ...report().counts, procesamiento: 'PENDIENTE' },
    });
    getSpy
      .mockResolvedValueOnce(processing)
      .mockResolvedValueOnce(processing)
      .mockResolvedValueOnce(processing)
      .mockResolvedValue(report());
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    await screen.findByText(/Leyendo los archivos/);
    expect(pendingSpy).toHaveBeenCalledTimes(1);
    for (let turn = 0; turn < 2; turn += 1) {
      await act(async () => {
        jest.advanceTimersByTime(4_000);
      });
    }
    expect(getSpy).toHaveBeenCalledTimes(3);
    expect(pendingSpy).toHaveBeenCalledTimes(1);
    await act(async () => {
      jest.advanceTimersByTime(4_000);
    });
    await waitFor(() => expect(screen.queryByText(/Leyendo los archivos/)).not.toBeInTheDocument());
    expect(getSpy).toHaveBeenCalledTimes(4);
    expect(pendingSpy).toHaveBeenCalledTimes(2);
  });

  it('sin borrar suscriptores no ofrece Revertir, aunque sí Conciliar', async () => {
    mockGranted.current = new Set([AccessPermissionKey.MIGRATION_CLIENTS_IMPORT_MANAGE]);
    getSpy.mockResolvedValue(report({ status: 'PROMOVIDO' }));
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    expect(await screen.findByRole('button', { name: 'Conciliar' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Conciliar' })).toHaveClass('h-11');
    expect(screen.queryByRole('button', { name: 'Revertir' })).not.toBeInTheDocument();
  });

  it('sin la clave de clientes no consulta el lote y lo explica, aunque sea ADMIN', () => {
    mockGranted.current = new Set([AccessPermissionKey.MIGRATION_USERS_IMPORT_MANAGE]);
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    expect(screen.getByText('No tienes acceso a las importaciones')).toBeInTheDocument();
    expect(getSpy).not.toHaveBeenCalled();
  });

  it('Revertir bloqueado explica qué lo impide', async () => {
    getSpy.mockResolvedValue(report({ status: 'PROMOVIDO' }));
    jest.spyOn(migrationApi, 'revert').mockRejectedValue(
      new ApiError(409, 'MIGRATION_REVERT_BLOCKED', 'x', {
        blockers: [
          { motivo: 'PAGO_POSTERIOR', cantidad: 2 },
          { motivo: 'ORDEN_DE_TRABAJO', cantidad: 1 },
        ],
      }),
    );
    const user = userEvent.setup();
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    expect(await screen.findByRole('button', { name: 'Revertir' })).toHaveClass('h-11');
    await user.click(await screen.findByRole('button', { name: 'Revertir' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Revertir el lote' });
    await user.click(within(dialog).getByRole('button', { name: 'Revertir' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('No se puede revertir');
    const blockers = within(alert).getByRole('list', { name: 'Qué bloquea la reversión' });
    expect(blockers).toHaveTextContent('Pagos registrados después de la importación: 2');
    expect(blockers).toHaveTextContent('Órdenes de trabajo asociadas: 1');
    expect(alert.textContent).not.toMatch(/PAGO_POSTERIOR/);
  });

  it('Revertir bloqueado por adjuntos añadidos a mano muestra el mensaje de la API', async () => {
    getSpy.mockResolvedValue(report({ status: 'PROMOVIDO' }));
    const apiMessage =
      'Hay registros creados después que dependen de este lote. Hay 2 adjuntos añadidos a mano en tickets importados: quítalos antes de revertir el lote.';
    jest.spyOn(migrationApi, 'revert').mockRejectedValue(
      new ApiError(409, 'MIGRATION_REVERT_BLOCKED', apiMessage, {
        blockers: [
          { motivo: 'TICKET_POSTERIOR', cantidad: 2 },
          { motivo: 'PAGO_POSTERIOR', cantidad: 1 },
        ],
      }),
    );
    const user = userEvent.setup();
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    await user.click(await screen.findByRole('button', { name: 'Revertir' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Revertir el lote' });
    await user.click(within(dialog).getByRole('button', { name: 'Revertir' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('No se puede revertir');
    expect(within(alert).getByText(apiMessage)).toBeInTheDocument();
    const blockers = within(alert).getByRole('list', { name: 'Qué bloquea la reversión' });
    expect(blockers).toHaveTextContent('Tickets o adjuntos añadidos después de la importación: 2');
    expect(blockers).toHaveTextContent('Pagos registrados después de la importación: 1');
    expect(alert.textContent).not.toMatch(/TICKET_POSTERIOR/);
  });

  it('Revertir bloqueado sin tickets no muestra el mensaje de la API', async () => {
    getSpy.mockResolvedValue(report({ status: 'PROMOVIDO' }));
    jest.spyOn(migrationApi, 'revert').mockRejectedValue(
      new ApiError(409, 'MIGRATION_REVERT_BLOCKED', 'Mensaje de la API', {
        blockers: [{ motivo: 'PAGO_POSTERIOR', cantidad: 1 }],
      }),
    );
    const user = userEvent.setup();
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    await user.click(await screen.findByRole('button', { name: 'Revertir' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Revertir el lote' });
    await user.click(within(dialog).getByRole('button', { name: 'Revertir' }));
    const alert = await screen.findByRole('alert');
    expect(alert).not.toHaveTextContent('Mensaje de la API');
  });

  it('Revertir con éxito informa los adjuntos de tickets retirados', async () => {
    getSpy.mockResolvedValue(report({ status: 'PROMOVIDO' }));
    jest.spyOn(migrationApi, 'revert').mockResolvedValue({
      id: BATCH_ID,
      status: 'REVERTIDO',
      retirados: { TICKET: 3 },
      etiquetasRetiradas: 0,
      adjuntosTicketsRetirados: 4,
    });
    const user = userEvent.setup();
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    await user.click(await screen.findByRole('button', { name: 'Revertir' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Revertir el lote' });
    await user.click(within(dialog).getByRole('button', { name: 'Revertir' }));
    expect(
      await screen.findByText(
        'Lote revertido. Lo que trajo ya no está en iWana. Adjuntos de tickets retirados: 4.',
      ),
    ).toBeInTheDocument();
  });

  it('el informe de promoción muestra los adjuntos de tickets y los no importados por motivo', async () => {
    getSpy.mockResolvedValue(
      report({
        status: 'PROMOVIDO',
        promotion: {
          procesamiento: 'COMPLETADO',
          promovidos: { TICKET: 2 },
          existentes: {},
          rechazados: {},
          etiquetasAsignadas: 0,
          periodosSuspension: 0,
          aplicaciones: 0,
          adjuntosTickets: {
            importados: 5,
            existentes: 1,
            noImportados: { ARCHIVO_AUSENTE: 2, TAMANO_EXCEDIDO: 1, TIPO_NO_PERMITIDO: 0 },
          },
          iniciadoEn: '2026-11-12T10:02:00.000Z',
          terminadoEn: '2026-11-12T10:03:00.000Z',
        },
      }),
    );
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    expect(
      await screen.findByText('Adjuntos de tickets importados: 5 · ya existentes: 1'),
    ).toBeInTheDocument();
    expect(screen.getByText('Adjuntos de tickets no importados: 3')).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Adjuntos de tickets no importados' });
    expect(list).toHaveTextContent('El archivo no venía en el ZIP: 2');
    expect(list).toHaveTextContent('Supera el tamaño máximo permitido: 1');
    expect(list).not.toHaveTextContent('Tipo de archivo no permitido');
    expect(document.body.textContent).not.toMatch(/ARCHIVO_AUSENTE|TAMANO_EXCEDIDO/);
  });

  it('un lote promovido sin adjuntos no muestra la sección de adjuntos', async () => {
    getSpy.mockResolvedValue(
      report({
        status: 'PROMOVIDO',
        promotion: {
          procesamiento: 'COMPLETADO',
          promovidos: { SUSCRIPTOR: 3 },
          existentes: {},
          rechazados: {},
          etiquetasAsignadas: 0,
          periodosSuspension: 0,
          aplicaciones: 0,
          adjuntosTickets: { importados: 0, existentes: 0, noImportados: {} },
          iniciadoEn: null,
          terminadoEn: null,
        },
      }),
    );
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    await screen.findByRole('table', { name: 'Registros por entidad' });
    expect(screen.queryByText(/Adjuntos de tickets/)).not.toBeInTheDocument();
  });

  it('Conciliar muestra el informe de diferencias por suscriptor', async () => {
    getSpy.mockResolvedValue(report({ status: 'PROMOVIDO' }));
    const reconciled = report({
      status: 'CONCILIADO',
      reconciliation: {
        resultado: 'CON_DIFERENCIAS',
        titulares: 3,
        conciliados: 2,
        calculadoEn: '2026-11-12T11:00:00.000Z',
        diferencias: [
          {
            subscriberId: SUBSCRIBER_ID,
            externalId: 'uisp:client:77',
            facturado: { uisp: '100000.00', iwana: '90000.00' },
            pagado: { uisp: '50000.00', iwana: '50000.00' },
            saldo: { uisp: '50000.00', iwana: '40000.00' },
          },
        ],
      },
    });
    const reconcileSpy = jest.spyOn(migrationApi, 'reconcile').mockImplementation(async () => {
      getSpy.mockResolvedValue(reconciled);
      return reconciled.reconciliation!;
    });
    const user = userEvent.setup();
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    await user.click(await screen.findByRole('button', { name: 'Conciliar' }));
    await waitFor(() => expect(reconcileSpy).toHaveBeenCalledWith(BATCH_ID));
    expect(await screen.findByText('Hay diferencias con UISP')).toBeInTheDocument();
    expect(screen.getByText(/2 de 3 suscriptores coinciden/)).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Diferencias por suscriptor' });
    expect(within(table).getByRole('link', { name: 'Cliente 77 de UISP' })).toHaveAttribute(
      'href',
      `/dashboard/crm/subscribers/${SUBSCRIBER_ID}`,
    );
  });

  it('avisa de equivalencias pendientes y las guarda con el catálogo real', async () => {
    const pendingSpy = jest.spyOn(migrationApi, 'pendingMappings').mockResolvedValue(PENDING);
    jest
      .spyOn(billingCyclesApi, 'list')
      .mockResolvedValue([
        { cycleDay: 5, cutoffDay: 20, active: true, nextCutoffDate: '2026-11-20' },
      ]);
    const plansSpy = jest.spyOn(commercialApi, 'getPlans');
    const createSpy = jest.spyOn(migrationApi, 'createMapping').mockResolvedValue({} as never);
    const user = userEvent.setup();
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    expect(await screen.findByText('Hay valores sin equivalencia')).toBeInTheDocument();
    await screen.findByLabelText('Equivale en iWana a');
    await chooseSelectOption('Equivale en iWana a', 'Día 5 (corte el día 20)');
    await user.click(
      screen.getByRole('button', { name: 'Guardar equivalencia de ciclo de facturación «Día 5»' }),
    );
    await waitFor(() =>
      expect(createSpy).toHaveBeenCalledWith({
        kind: 'CICLO',
        externalValue: '5',
        externalLabel: 'Día 5',
        action: 'EQUIVALE',
        targetRef: '5',
      }),
    );
    // Solo se piden los catálogos de los tipos pendientes.
    expect(plansSpy).not.toHaveBeenCalled();
    // Al guardar se quita la fila en local: no se recarga el informe ni los pendientes.
    await waitFor(() =>
      expect(screen.queryByLabelText('Equivale en iWana a')).not.toBeInTheDocument(),
    );
    expect(getSpy).toHaveBeenCalledTimes(1);
    expect(pendingSpy).toHaveBeenCalledTimes(1);
  });

  it('error de carga con reintento', async () => {
    getSpy.mockRejectedValueOnce(new ApiError(404, 'MIGRATION_BATCH_NOT_FOUND', 'x'));
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    expect(await screen.findByText('El lote ya no existe.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
  });

  it('promoción fallida: deja de sondear, la anuncia y permite reintentar Promover', async () => {
    jest.useFakeTimers();
    const failed = report({
      status: 'CARGADO',
      promotion: {
        procesamiento: 'FALLIDO',
        promovidos: {},
        existentes: {},
        rechazados: {},
        etiquetasAsignadas: 0,
        periodosSuspension: 0,
        aplicaciones: 0,
        iniciadoEn: '2026-11-12T10:02:00.000Z',
        terminadoEn: '2026-11-12T10:03:00.000Z',
      },
    } as Partial<MigrationBatchReport>);
    getSpy.mockResolvedValue(failed);
    const promoteSpy = jest
      .spyOn(migrationApi, 'promote')
      .mockResolvedValue({ id: BATCH_ID, status: 'CARGADO' });
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    expect(await screen.findByText('Promoción fallida')).toBeInTheDocument();
    expect(
      screen.getByText('La promoción del lote falló. Puedes intentar promoverlo de nuevo.'),
    ).toBeInTheDocument();
    await act(async () => {
      jest.advanceTimersByTime(20_000);
    });
    expect(getSpy).toHaveBeenCalledTimes(1);

    jest.useRealTimers();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Promover' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Promover el lote' });
    await user.click(within(dialog).getByRole('button', { name: 'Promover' }));
    await waitFor(() => expect(promoteSpy).toHaveBeenCalledWith(BATCH_ID));
  });

  it('Actualizar autores en un lote promovido muestra los cinco conteos en frases', async () => {
    getSpy.mockResolvedValue(report({ status: 'PROMOVIDO' }));
    const refreshSpy = jest.spyOn(migrationApi, 'refreshAuthors').mockResolvedValue({
      tickets: 3,
      comentarios: 1,
      pagos: 0,
      respetados: 2,
      sinEnlazar: 4,
    });
    const user = userEvent.setup();
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    expect(await screen.findByRole('button', { name: 'Actualizar autores' })).toHaveClass('h-11');
    await user.click(await screen.findByRole('button', { name: 'Actualizar autores' }));
    await waitFor(() => expect(refreshSpy).toHaveBeenCalledWith(BATCH_ID));
    const result = await screen.findByRole('list', { name: 'Resultado de actualizar autores' });
    const items = within(result)
      .getAllByRole('listitem')
      .map((item) => item.textContent);
    expect(items).toEqual([
      '3 tickets quedaron con su responsable o su creador de UISP.',
      '1 comentario quedó con su autor de UISP.',
      '0 pagos quedaron con quien los registró en UISP.',
      '2 registros se dejaron igual porque alguien los cambió después de importarlos.',
      '4 usuarios de UISP de este lote siguen sin enlazar; lo suyo queda a nombre de quien importó.',
    ]);
  });

  it('Actualizar autores: sin el botón en lotes simulados o purgados, y error traducido', async () => {
    const { unmount } = render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    expect(await screen.findByText('Simulado')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Actualizar autores' })).not.toBeInTheDocument();
    unmount();

    getSpy.mockResolvedValue(
      report({ status: 'CONCILIADO', purgedAt: '2026-12-12T10:00:00.000Z' }),
    );
    const purged = render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    expect(
      await screen.findByText(/ya no se pueden actualizar los autores de tickets/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Actualizar autores' })).not.toBeInTheDocument();
    purged.unmount();

    getSpy.mockResolvedValue(report({ status: 'CONCILIADO' }));
    jest
      .spyOn(migrationApi, 'refreshAuthors')
      .mockRejectedValue(new ApiError(409, 'MIGRATION_BATCH_PURGED', 'x'));
    const user = userEvent.setup();
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    await user.click(await screen.findByRole('button', { name: 'Actualizar autores' }));
    expect(
      await screen.findByText('Los archivos de este lote ya se eliminaron por retención.'),
    ).toBeInTheDocument();
  });

  it('actualizar autores en un lote no promovido explica cuándo se puede', async () => {
    getSpy.mockResolvedValue(report({ status: 'CONCILIADO' }));
    jest
      .spyOn(migrationApi, 'refreshAuthors')
      .mockRejectedValue(new ApiError(409, 'MIGRATION_BATCH_NOT_RECONCILABLE', 'x'));
    const user = userEvent.setup();
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    await user.click(await screen.findByRole('button', { name: 'Actualizar autores' }));
    expect(
      await screen.findByText(
        'Solo se pueden actualizar los autores de un lote promovido o conciliado.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText('Este lote todavía no se puede conciliar.')).not.toBeInTheDocument();
  });

  it('la observación de usuarios sin enlazar enlaza con «Usuarios de UISP»', async () => {
    getSpy.mockResolvedValue(
      report({
        counts: { ...report().counts, observaciones: { USUARIO_UISP_SIN_ENLAZAR: 5 } },
      }),
    );
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    const observations = await screen.findByRole('list', { name: 'Observaciones' });
    expect(within(observations).getByText(/Usuarios de UISP sin enlazar: 5/)).toBeInTheDocument();
    expect(
      within(observations).getByRole('link', { name: 'Revisar usuarios de UISP' }),
    ).toHaveAttribute('href', '/dashboard/settings/imports#usuarios-uisp');
  });
});

describe('endWithPeriod', () => {
  it('no duplica el punto de «a. m.» y lo agrega cuando falta', () => {
    expect(endWithPeriod('a las 5:00 a. m.')).toBe('a las 5:00 a. m.');
    expect(endWithPeriod('el 12 de diciembre')).toBe('el 12 de diciembre.');
  });
});
