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

  it('un suscriptor suprimido se explica sin códigos ni equivalencias por asignar', async () => {
    getSpy.mockResolvedValue(
      report({
        rejections: {
          SUSCRIPTOR: { TITULAR_ANONIMIZADO: 1 },
          DOCUMENTO_COBRO: { DEPENDE_DE_TITULAR_RECHAZADO: 2 },
        },
      }),
    );
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    expect(
      await screen.findByText('Sus datos se suprimieron en iWana y no se vuelve a importar: 1'),
    ).toBeInTheDocument();
    expect(screen.getByText('Su suscriptor no se pudo importar: 2')).toBeInTheDocument();
    expect(
      await screen.findByText('Todos los valores del lote tienen equivalencia.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Hay valores sin equivalencia')).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/TITULAR_ANONIMIZADO/);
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
      tercerosConservados: 0,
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

  it.each([
    [1, 'Se conservó la ficha de 1 persona porque otros registros la necesitan.'],
    [2, 'Se conservó la ficha de 2 personas porque otros registros la necesitan.'],
  ])('Revertir con %i ficha(s) conservada(s) lo dice en el aviso', async (kept, sentence) => {
    getSpy.mockResolvedValue(report({ status: 'PROMOVIDO' }));
    jest.spyOn(migrationApi, 'revert').mockResolvedValue({
      id: BATCH_ID,
      status: 'REVERTIDO',
      retirados: {},
      etiquetasRetiradas: 0,
      adjuntosTicketsRetirados: 0,
      tercerosConservados: kept,
    });
    const user = userEvent.setup();
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    await user.click(await screen.findByRole('button', { name: 'Revertir' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Revertir el lote' });
    await user.click(within(dialog).getByRole('button', { name: 'Revertir' }));
    expect(
      await screen.findByText(`Lote revertido. Lo que trajo ya no está en iWana. ${sentence}`),
    ).toBeInTheDocument();
  });

  it.each([
    [
      [{ motivo: 'PRIVACIDAD_EN_TRAMITE' as const, cantidad: 1 }],
      'Hay clientes del lote con un trámite de privacidad abierto o con sus datos bloqueados.',
    ],
    [
      [
        { motivo: 'PRIVACIDAD_EN_TRAMITE' as const, cantidad: 1 },
        { motivo: 'PAGO_POSTERIOR' as const, cantidad: 1 },
      ],
      'No se puede revertir este lote por los motivos que se indican.',
    ],
  ])('Revertir bloqueado por privacidad usa un título cierto (%#)', async (blockers, title) => {
    getSpy.mockResolvedValue(report({ status: 'PROMOVIDO' }));
    jest
      .spyOn(migrationApi, 'revert')
      .mockRejectedValue(new ApiError(409, 'MIGRATION_REVERT_BLOCKED', title, { blockers }));
    const user = userEvent.setup();
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    await user.click(await screen.findByRole('button', { name: 'Revertir' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Revertir el lote' });
    await user.click(within(dialog).getByRole('button', { name: 'Revertir' }));
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(title)).toBeInTheDocument();
    expect(alert).not.toHaveTextContent('movimientos posteriores');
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

  it('lee los pendientes después del informe: una simulación recién terminada no los pierde', async () => {
    let reportDelivered = false;
    getSpy.mockImplementation(async () => {
      await Promise.resolve();
      reportDelivered = true;
      return report();
    });
    jest
      .spyOn(migrationApi, 'pendingMappings')
      .mockImplementation(async () => (reportDelivered ? PENDING : []));
    jest.spyOn(billingCyclesApi, 'list').mockResolvedValue([]);
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    expect(await screen.findByText('Hay valores sin equivalencia')).toBeInTheDocument();
    expect(screen.queryByText(/Todos los valores del lote/)).not.toBeInTheDocument();
  });

  it('al terminar durante el sondeo no afirma que todo tiene equivalencia mientras faltan los pendientes, ni si fallan', async () => {
    jest.useFakeTimers();
    let rejectPending: (reason: Error) => void = () => undefined;
    jest
      .spyOn(migrationApi, 'pendingMappings')
      .mockResolvedValueOnce([])
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectPending = reject;
          }),
      )
      .mockResolvedValue(PENDING);
    jest.spyOn(billingCyclesApi, 'list').mockResolvedValue([]);
    getSpy
      .mockResolvedValueOnce(
        report({
          processing: 'PENDIENTE',
          counts: { ...report().counts, procesamiento: 'PENDIENTE' },
        }),
      )
      .mockResolvedValue(report());
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    await screen.findByText(/Leyendo los archivos/);
    await act(async () => {
      jest.advanceTimersByTime(4_000);
    });
    expect(getSpy).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/Todos los valores del lote/)).not.toBeInTheDocument();
    await act(async () => {
      rejectPending(new Error('sin red'));
    });
    expect(screen.queryByText(/Todos los valores del lote/)).not.toBeInTheDocument();
    await act(async () => {
      jest.advanceTimersByTime(4_000);
    });
    expect(await screen.findByText('Hay valores sin equivalencia')).toBeInTheDocument();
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

  it('con la promoción fallida ofrece Revertir con confirmación; en curso o sin permiso, no', async () => {
    const promotion = (procesamiento: 'FALLIDO' | 'PENDIENTE') =>
      report({
        status: 'CARGADO',
        promotion: {
          procesamiento,
          promovidos: {},
          rechazados: {},
        } as unknown as MigrationBatchReport['promotion'],
      });
    getSpy.mockResolvedValue(promotion('PENDIENTE'));
    const running = render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    expect(await screen.findByText('Promoviendo')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Revertir' })).not.toBeInTheDocument();
    running.unmount();

    getSpy.mockResolvedValue(promotion('FALLIDO'));
    mockGranted.current = new Set([AccessPermissionKey.MIGRATION_CLIENTS_IMPORT_MANAGE]);
    const denied = render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    expect(await screen.findByText('Promoción fallida')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Revertir' })).not.toBeInTheDocument();
    denied.unmount();

    mockGranted.current.add(AccessPermissionKey.CRM_SUBSCRIBERS_DELETE);
    const revertSpy = jest
      .spyOn(migrationApi, 'revert')
      .mockResolvedValue({} as Awaited<ReturnType<typeof migrationApi.revert>>);
    const user = userEvent.setup();
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    await user.click(await screen.findByRole('button', { name: 'Revertir' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Revertir el lote' });
    expect(revertSpy).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Revertir' }));
    await waitFor(() => expect(revertSpy).toHaveBeenCalledWith(BATCH_ID));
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
      await screen.findByText('Los archivos de este lote ya se eliminaron.'),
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

describe('MigrationBatchDetailClient · retención de los archivos', () => {
  const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
  const promoted = (overrides: Partial<MigrationBatchReport> = {}) =>
    report({ status: 'PROMOVIDO', createdAt: inDays(-27), purgeAfter: inDays(3), ...overrides });
  const offeredDays = async () => {
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Aplazar borrado' }));
    await user.click(await screen.findByRole('combobox', { name: /Días que se aplaza/ }));
    return (await screen.findAllByRole('option')).map((option) => option.textContent);
  };

  it.each([
    ['todos caben', -27, 3, ['7 días', '15 días', '30 días']],
    ['solo algunos caben', -70, 3, ['7 días', '15 días']],
    ['el lote venció y se cuenta desde hoy', -80, -1, ['7 días']],
  ])('Aplazar borrado con el tope: %s', async (_case, created, purge, expected) => {
    getSpy.mockResolvedValue(promoted({ createdAt: inDays(created), purgeAfter: inDays(purge) }));
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    expect(await offeredDays()).toEqual(expected);
    expect(screen.getByRole('dialog')).toHaveTextContent(
      /El borrado se puede aplazar como máximo hasta el \d{1,2}\/\d{2}\/\d{4}\./,
    );
  });

  it('llegar exactamente a los 90 días cabe', async () => {
    const purgeAfter = inDays(3);
    const createdAt = new Date(Date.parse(purgeAfter) - 60 * 86_400_000).toISOString();
    getSpy.mockResolvedValue(promoted({ createdAt, purgeAfter }));
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    expect(await offeredDays()).toEqual(['7 días', '15 días', '30 días']);
  });

  it.each([
    ['por vencer', 3],
    ['con más de 7 días por delante', 20],
  ])('sin ningún día que quepa (%s) no ofrece aplazar y lo dice', async (_case, purge) => {
    getSpy.mockResolvedValue(promoted({ createdAt: inDays(-85), purgeAfter: inDays(purge) }));
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    expect(await screen.findByText(/Ya no se puede aplazar más el borrado\./)).toBeInTheDocument();
    expect(screen.getByText(/Los archivos se eliminan a partir del /)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Aplazar borrado' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Borrar archivos ahora' })).toBeInTheDocument();
  });

  it.each([
    [
      'MIGRATION_BATCH_POSTPONE_LIMIT',
      'No se puede aplazar tanto: el borrado no puede pasar de 90 días desde que se creó el lote.',
    ],
    [
      'MIGRATION_BATCH_BUSY',
      'Hay otra operación en curso sobre este lote. Intenta de nuevo en un momento.',
    ],
  ])('traduce %s al aplazar', async (code, message) => {
    getSpy.mockResolvedValue(promoted());
    jest.spyOn(migrationApi, 'postponePurge').mockRejectedValue(new ApiError(409, code, 'x'));
    const user = userEvent.setup();
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    await user.click(await screen.findByRole('button', { name: 'Aplazar borrado' }));
    const dialog = await screen.findByRole('dialog', { name: 'Aplazar borrado' });
    await chooseSelectOption(/Días que se aplaza/, '7 días');
    await chooseSelectOption(/Motivo/, 'Otro motivo');
    await user.click(within(dialog).getByRole('button', { name: 'Aplazar borrado' }));
    expect(await within(dialog).findByText(message)).toBeInTheDocument();
  });

  it('la fecha de borrado es el día de Bogotá, sin hora', async () => {
    getSpy.mockResolvedValue(promoted({ purgeAfter: '2030-01-05T01:52:00.000Z' }));
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    expect(
      // La fecha queda fuera del tope, así que el párrafo añade que ya no se puede aplazar.
      await screen.findByText(/^Los archivos se eliminan a partir del 4\/01\/2030\./),
    ).toBeInTheDocument();
  });

  it('la tabla por entidad es una región con nombre que recibe foco', async () => {
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    expect(await screen.findByRole('region', { name: 'Registros por entidad' })).toHaveAttribute(
      'tabindex',
      '0',
    );
  });

  it('a más de 7 días muestra la fecha sin aviso y ofrece aplazar y borrar', async () => {
    getSpy.mockResolvedValue(promoted({ purgeAfter: inDays(20) }));
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    const date = await screen.findByText(/^Los archivos se eliminan a partir del /);
    expect(date.tagName).toBe('P');
    expect(screen.queryByText(/Después no podrás/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Aplazar borrado' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Borrar archivos ahora' })).toBeEnabled();
  });

  it('a 7 días o menos avisa qué se pierde en un lote importado', async () => {
    getSpy.mockResolvedValue(promoted());
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    expect(
      await screen.findByRole('heading', { name: /^Los archivos se eliminan a partir del / }),
    ).toBeInTheDocument();
    expect(screen.getByText('Después no podrás usar «Actualizar autores».')).toBeInTheDocument();
  });

  it('sin promover avisa que ya no se podrá promover y no ofrece borrar a mano', async () => {
    getSpy.mockResolvedValue(report({ purgeAfter: inDays(3) }));
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    expect(
      await screen.findByText('Después no podrás promover el lote ni usar «Actualizar autores».'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Aplazar borrado' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Borrar archivos ahora' })).not.toBeInTheDocument();
  });

  it('con la fecha ya pasada dice que el plazo venció, sin días negativos', async () => {
    getSpy.mockResolvedValue(promoted({ purgeAfter: inDays(-1) }));
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    expect(
      await screen.findByRole('heading', {
        name: /^El plazo venció el .* Los archivos se eliminan en el próximo borrado diario\.$/,
      }),
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/-1 d/);
  });

  it('con un proceso en curso no ofrece borrar; sin archivos no ofrece ninguna acción', async () => {
    const base = report();
    getSpy.mockResolvedValue(promoted({ counts: { ...base.counts, procesamiento: 'PENDIENTE' } }));
    const running = render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    expect(await screen.findByRole('button', { name: 'Aplazar borrado' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Borrar archivos ahora' })).not.toBeInTheDocument();
    running.unmount();

    getSpy.mockResolvedValue(promoted({ purgedAt: inDays(-1) }));
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    expect(
      await screen.findByText('Los archivos de este lote ya se eliminaron'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Aplazar borrado' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Borrar archivos ahora' })).not.toBeInTheDocument();
  });

  it('Aplazar borrado exige días y motivo, envía, relee el informe y confirma', async () => {
    const later = inDays(18);
    getSpy.mockResolvedValueOnce(promoted()).mockResolvedValue(promoted({ purgeAfter: later }));
    const spy = jest
      .spyOn(migrationApi, 'postponePurge')
      .mockResolvedValue(promoted({ purgeAfter: later }));
    const user = userEvent.setup();
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    await user.click(await screen.findByRole('button', { name: 'Aplazar borrado' }));
    const dialog = await screen.findByRole('dialog', { name: 'Aplazar borrado' });

    await user.click(within(dialog).getByRole('button', { name: 'Aplazar borrado' }));
    expect(within(dialog).getByText('Elige cuántos días.')).toBeInTheDocument();
    expect(within(dialog).getByText('Elige el motivo.')).toBeInTheDocument();
    expect(spy).not.toHaveBeenCalled();

    await chooseSelectOption(/Días que se aplaza/, '15 días');
    await chooseSelectOption(/Motivo/, 'Falta actualizar autores');
    await user.click(within(dialog).getByRole('button', { name: 'Aplazar borrado' }));
    await waitFor(() =>
      expect(spy).toHaveBeenCalledWith(BATCH_ID, { days: 15, reason: 'AUTORES_PENDIENTES' }),
    );
    expect(
      await screen.findByText(/^Borrado aplazado\. Los archivos se eliminan a partir del /),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(getSpy).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/Después no podrás/)).not.toBeInTheDocument();
  });

  it('Aplazar borrado rechazado explica el motivo dentro del diálogo', async () => {
    getSpy.mockResolvedValue(promoted());
    jest
      .spyOn(migrationApi, 'postponePurge')
      .mockRejectedValue(new ApiError(409, 'MIGRATION_BATCH_ERASURE_PENDING', 'x'));
    const user = userEvent.setup();
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    await user.click(await screen.findByRole('button', { name: 'Aplazar borrado' }));
    const dialog = await screen.findByRole('dialog', { name: 'Aplazar borrado' });
    await chooseSelectOption(/Días que se aplaza/, '7 días');
    await chooseSelectOption(/Motivo/, 'Hay un reclamo en curso');
    await user.click(within(dialog).getByRole('button', { name: 'Aplazar borrado' }));
    expect(
      await within(dialog).findByText(
        'El lote incluye a una persona cuyos datos se suprimieron. No se puede aplazar el borrado de sus archivos.',
      ),
    ).toBeInTheDocument();
  });

  it('al promover, el 409 por supresión habla solo de promover', async () => {
    jest
      .spyOn(migrationApi, 'promote')
      .mockRejectedValue(new ApiError(409, 'MIGRATION_BATCH_ERASURE_PENDING', 'x'));
    const user = userEvent.setup();
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    await user.click(await screen.findByRole('button', { name: 'Promover' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Promover' }),
    );
    expect(
      await screen.findByText(
        'El lote incluye a una persona cuyos datos se suprimieron. No se puede promover.',
      ),
    ).toBeInTheDocument();
  });

  const suppressedRejection = { SUSCRIPTOR: { TITULAR_ANONIMIZADO: 1 } };

  it.each([
    ['al simular', { rejections: suppressedRejection }],
    [
      'al promover',
      {
        status: 'PROMOVIDO' as const,
        promotion: {
          procesamiento: 'COMPLETADO' as const,
          promovidos: {},
          rechazados: suppressedRejection,
        },
      },
    ],
  ])('con una persona suprimida %s no ofrece aplazar y lo explica', async (_case, overrides) => {
    getSpy.mockResolvedValue(
      report({
        createdAt: inDays(-27),
        purgeAfter: inDays(3),
        ...(overrides as Partial<MigrationBatchReport>),
      }),
    );
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    expect(
      await screen.findByText(
        /incluye a una persona cuyos datos se suprimieron: no se puede aplazar el borrado\./,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Aplazar borrado' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Ya no se puede aplazar más/)).not.toBeInTheDocument();
    // En un lote simulado, promover a los demás sigue disponible.
    expect(screen.queryAllByRole('button', { name: 'Promover' })).toHaveLength(
      'status' in overrides ? 0 : 1,
    );
  });

  it('Borrar archivos ahora confirma, borra, relee el informe y avisa', async () => {
    getSpy.mockResolvedValueOnce(promoted()).mockResolvedValue(promoted({ purgedAt: inDays(0) }));
    const spy = jest.spyOn(migrationApi, 'purgeFiles').mockResolvedValue(promoted());
    const user = userEvent.setup();
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    await user.click(await screen.findByRole('button', { name: 'Borrar archivos ahora' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: '¿Borrar los archivos de este lote ahora?',
    });
    expect(dialog).toHaveTextContent('Se conservan el informe y todo lo importado.');
    expect(dialog).toHaveTextContent('No se puede deshacer.');
    expect(dialog).toHaveTextContent('Después no podrás usar «Actualizar autores».');
    expect(spy).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Borrar archivos ahora' }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith(BATCH_ID));
    expect(
      await screen.findByText(
        'Se borraron los archivos del lote. El informe y lo importado se conservan.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Registros por entidad' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Aplazar borrado' })).not.toBeInTheDocument();
  });

  it('Revertir confirma lo mismo con archivos o sin ellos', async () => {
    const description =
      'Se retira de iWana todo lo que trajo este lote. Si algo creado después depende de él, la reversión se bloquea y te decimos qué es.';
    getSpy.mockResolvedValue(promoted());
    const user = userEvent.setup();
    const withFiles = render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    await user.click(await screen.findByRole('button', { name: 'Revertir' }));
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(description);
    withFiles.unmount();

    getSpy.mockResolvedValue(promoted({ purgedAt: inDays(-1) }));
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    await user.click(await screen.findByRole('button', { name: 'Revertir' }));
    expect(await screen.findByRole('alertdialog', { name: 'Revertir el lote' })).toHaveTextContent(
      description,
    );
  });

  it('si el borrado se rechaza, muestra el motivo y relee el informe', async () => {
    getSpy.mockResolvedValue(promoted());
    jest
      .spyOn(migrationApi, 'purgeFiles')
      .mockRejectedValue(new ApiError(409, 'MIGRATION_BATCH_FILES_NOT_PURGEABLE', 'x'));
    const user = userEvent.setup();
    render(<MigrationBatchDetailClient batchId={BATCH_ID} />);
    await user.click(await screen.findByRole('button', { name: 'Borrar archivos ahora' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Borrar archivos ahora' }));
    expect(
      await screen.findByText(
        'No se pueden borrar los archivos de este lote. Si ya está promovido o conciliado, contacta a soporte.',
      ),
    ).toBeInTheDocument();
    expect(getSpy).toHaveBeenCalledTimes(2);
  });
});

describe('endWithPeriod', () => {
  it('no duplica el punto de «a. m.» y lo agrega cuando falta', () => {
    expect(endWithPeriod('a las 5:00 a. m.')).toBe('a las 5:00 a. m.');
    expect(endWithPeriod('el 12 de diciembre')).toBe('el 12 de diciembre.');
  });
});
