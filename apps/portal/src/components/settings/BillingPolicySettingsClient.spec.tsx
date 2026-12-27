import { AccessPermissionKey } from '@iwana/shared';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BillingPolicy, BillingPolicyPreview } from '@iwana/shared';
import { BillingPolicySettingsClient } from './BillingPolicySettingsClient';
import { tryToLeave } from './leave-guard.testing';

const mockGetPolicy = jest.fn();
const mockUpdatePolicy = jest.fn();
const mockPreviewPolicy = jest.fn();
import * as settingsCache from './settings-cache';

jest.mock('@/lib/api-client', () => {
  const actual = jest.requireActual<typeof import('@/lib/api-client')>('@/lib/api-client');
  return {
    ...actual,
    billingApi: {
      getPolicy: (...args: unknown[]) => mockGetPolicy(...args),
      updatePolicy: (...args: unknown[]) => mockUpdatePolicy(...args),
      preview: (...args: unknown[]) => mockPreviewPolicy(...args),
    },
  };
});

const mockDenied = new Set<string>();

jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: (() => {
    let ctx: Record<string, unknown> | undefined;
    return () =>
      (ctx ??= {
        hasPermission: (key: string) => !mockDenied.has(key),
      });
  })(),
}));

const POLICY: BillingPolicy = {
  tenantId: '6a56d37e-0c44-47fb-9cf2-b7d3b615b2c7',
  periodTiming: 'ANTICIPADO',
  generationLeadDays: 0,
  cutoffMode: 'DIA_FIJO_CICLO',
  paymentTermDays: 14,
  graceDays: 0,
  cutoffEnabled: true,
  minimumUnpaidForCutoff: '0.00',
  prorationMethod: 'DIAS_REALES',
  firstPeriodMode: 'SEPARADO',
  automaticGeneration: false,
  approvalMode: 'BORRADOR',
  autoApplyCredit: true,
  generationHour: 6,
  documentPrefix: 'DC',
  updatedAt: '2026-10-31T18:15:30.123456Z',
};

const PREVIEW: BillingPolicyPreview = {
  cycles: [
    {
      cycleDay: 1,
      cutoffDay: 10,
      items: [
        {
          periodStart: '2026-11-01',
          periodEnd: '2026-11-30',
          generationDate: '2026-10-28',
          dueDate: '2026-11-10',
          cutoffDate: '2026-11-11',
        },
        {
          periodStart: '2026-12-01',
          periodEnd: '2026-12-31',
          generationDate: '2026-11-27',
          dueDate: '2026-12-10',
          cutoffDate: '2026-12-11',
        },
        {
          periodStart: '2027-01-01',
          periodEnd: '2027-01-31',
          generationDate: '2026-12-28',
          dueDate: '2027-01-10',
          cutoffDate: null,
        },
      ],
    },
  ],
};

const saveButton = () => screen.getByRole('button', { name: 'Guardar cambios' });

async function renderLoaded() {
  render(<BillingPolicySettingsClient />);
  return screen.findByLabelText('Prefijo de las facturas', {}, { timeout: 5000 });
}

describe('BillingPolicySettingsClient', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetPolicy.mockResolvedValue(POLICY);
    mockUpdatePolicy.mockImplementation(async (input: unknown) => ({
      ...POLICY,
      ...(input as Record<string, unknown>),
      updatedAt: '2026-11-01T19:10:00.654321Z',
    }));
    mockPreviewPolicy.mockResolvedValue(PREVIEW);
    mockDenied.clear();
  });

  it('carga la política y muestra las fechas que devuelve el servidor por ciclo', async () => {
    render(<BillingPolicySettingsClient />);

    // El default de 1000 ms no alcanza en el runner Linux: espera explícita por
    // aserción, el remedio probado en InventoryCatalogDrawer.kind-tracking.spec.tsx.
    expect(
      await screen.findByText('Ciclo día 1 · corte día 10', {}, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(screen.getByText('2026-11-01 a 2026-11-30')).toBeInTheDocument();
    expect(screen.getByText('No programado')).toBeInTheDocument();
    expect(
      screen.getByText('Fechas calculadas según la zona horaria configurada para esta empresa.'),
    ).toBeInTheDocument();
    await waitFor(() => expect(mockPreviewPolicy).toHaveBeenCalledTimes(1));
    expect(mockPreviewPolicy).toHaveBeenCalledWith({
      policy: {
        periodTiming: 'ANTICIPADO',
        generationLeadDays: 0,
        cutoffMode: 'DIA_FIJO_CICLO',
        paymentTermDays: 14,
        graceDays: 0,
        cutoffEnabled: true,
      },
    });
  });

  it('deshabilita el corte fijo y no solicita vista previa para una combinación incompatible', async () => {
    const user = userEvent.setup();
    render(<BillingPolicySettingsClient />);

    await screen.findByText('Ciclo día 1 · corte día 10', {}, { timeout: 5000 });
    mockPreviewPolicy.mockClear();
    // `Select` del DS: combobox y opciones de lista, no `<select>` nativo.
    await user.click(screen.getByRole('combobox', { name: 'Momento del cobro' }));
    await user.click(screen.getByRole('option', { name: 'Cobro al final del periodo' }));
    await user.click(screen.getByRole('combobox', { name: 'Modo de fecha de corte' }));

    expect(screen.getByRole('option', { name: 'Corte en día fijo del ciclo' })).toBeDisabled();
    expect(
      screen.getAllByRole('alert').some((node) => /día fijo/.test(node.textContent ?? '')),
    ).toBe(true);
    const save = screen.getByRole('button', { name: 'Guardar cambios' });
    expect(save).toHaveAttribute('aria-disabled', 'true');
    expect(save).toHaveAccessibleDescription(/El corte en día fijo solo es compatible/);
    await waitFor(() => expect(mockPreviewPolicy).not.toHaveBeenCalled());
  });

  const rejectOnce = () => {
    const actual = jest.requireActual<typeof import('@/lib/api-client')>('@/lib/api-client');
    mockUpdatePolicy.mockRejectedValueOnce(
      new actual.ApiError(409, 'BILLING_POLICY_CHANGED', 'Conflict'),
    );
  };
  const theirs = (change: Partial<BillingPolicy>) => ({
    ...POLICY,
    ...change,
    updatedAt: '2026-11-01T19:10:00.654321Z',
  });
  const loadButton = () => screen.getByRole('button', { name: 'Cargar la versión actual' });
  const findConflict = () =>
    screen.findByText('Otra persona cambió esta política mientras la editabas');

  it('ante un cambio de otra persona no guarda, conserva lo escrito y enfoca la alerta', async () => {
    const user = userEvent.setup();
    rejectOnce();
    const prefix = await renderLoaded();

    await user.clear(prefix);
    await user.type(prefix, 'OLD');
    await user.click(saveButton());

    expect((await findConflict()).closest('[role="alert"]')).toHaveFocus();
    expect(prefix).toHaveValue('OLD');
    expect(mockGetPolicy).toHaveBeenCalledTimes(1);
    // Sigue bloqueado aunque se siga editando.
    await user.type(prefix, 'X');
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true');
    expect(saveButton()).toHaveAccessibleDescription('Carga la versión actual antes de guardar.');
    await user.type(prefix, '{Enter}');
    expect(mockUpdatePolicy).toHaveBeenCalledTimes(1);
  });

  it('al cargar la versión actual reaplica solo lo cambiado y guarda contra esa versión', async () => {
    const user = userEvent.setup();
    mockGetPolicy.mockResolvedValueOnce(POLICY).mockResolvedValueOnce(theirs({ graceDays: 3 }));
    rejectOnce();
    const prefix = await renderLoaded();
    fireEvent.change(prefix, { target: { value: 'OLD' } });
    await user.click(saveButton());
    await findConflict();

    await user.click(loadButton());

    await waitFor(() => expect(screen.queryByText(/Otra persona cambió/)).not.toBeInTheDocument());
    expect(prefix).toHaveValue('OLD');
    expect(screen.getByLabelText('Días de gracia tras vencimiento')).toHaveValue(3);
    expect(screen.getByText('1 cambio sin guardar')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
    await user.click(saveButton());
    expect(mockUpdatePolicy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        documentPrefix: 'OLD',
        graceDays: 3,
        expectedUpdatedAt: '2026-11-01T19:10:00.654321Z',
      }),
    );
  });

  it.each([
    ['NW', 'antes NW → , ahora OLD'],
    ['OLD', null],
  ])(
    'si la otra persona guardó «%s» en el mismo campo, compara contra eso',
    async (saved, diff) => {
      mockGetPolicy
        .mockResolvedValueOnce(POLICY)
        .mockResolvedValueOnce(theirs({ documentPrefix: saved }));
      rejectOnce();
      const prefix = await renderLoaded();
      fireEvent.change(prefix, { target: { value: 'OLD' } });
      fireEvent.click(saveButton());
      await findConflict();

      fireEvent.click(loadButton());

      await waitFor(() =>
        expect(screen.queryByText(/Otra persona cambió/)).not.toBeInTheDocument(),
      );
      expect(prefix).toHaveValue('OLD');
      const summary = screen.queryByRole('group', { name: 'Antes → Después' });
      if (diff) expect(summary).toHaveTextContent(diff);
      else expect(summary).not.toBeInTheDocument();
    },
  );

  it('si no se puede cargar la versión actual siguen el aviso y lo escrito', async () => {
    mockGetPolicy.mockResolvedValueOnce(POLICY).mockRejectedValueOnce(new Error('red'));
    rejectOnce();
    const prefix = await renderLoaded();
    fireEvent.change(prefix, { target: { value: 'OLD' } });
    fireEvent.click(saveButton());
    await findConflict();

    fireEvent.click(loadButton());

    expect(await screen.findByText(/No pudimos cargar la versión actual/)).toBeInTheDocument();
    expect(prefix).toHaveValue('OLD');
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true');
  });

  it('lo escrito mientras carga la versión actual no se pierde', async () => {
    let resolve: (policy: BillingPolicy) => void = () => undefined;
    mockGetPolicy
      .mockResolvedValueOnce(POLICY)
      .mockReturnValueOnce(new Promise<BillingPolicy>((done) => (resolve = done)));
    rejectOnce();
    const prefix = await renderLoaded();
    fireEvent.change(prefix, { target: { value: 'OLD' } });
    fireEvent.click(saveButton());
    await findConflict();

    fireEvent.click(loadButton());
    const grace = screen.getByLabelText('Días de gracia tras vencimiento');
    fireEvent.change(grace, { target: { value: '7' } });
    resolve(theirs({ paymentTermDays: 20 }));

    await waitFor(() => expect(screen.queryByText(/Otra persona cambió/)).not.toBeInTheDocument());
    expect(prefix).toHaveValue('OLD');
    expect(grace).toHaveValue(7);
    expect(screen.getByLabelText('Plazo para pagar')).toHaveValue(20);
  });

  it('tras dos conflictos seguidos guarda contra la última versión cargada', async () => {
    const third = { ...theirs({ graceDays: 4 }), updatedAt: '2026-11-02T10:00:00.000000Z' };
    mockGetPolicy
      .mockResolvedValueOnce(POLICY)
      .mockResolvedValueOnce(theirs({ graceDays: 3 }))
      .mockResolvedValueOnce(third);
    rejectOnce();
    rejectOnce();
    const prefix = await renderLoaded();
    fireEvent.change(prefix, { target: { value: 'OLD' } });

    for (const grace of [3, 4]) {
      fireEvent.click(saveButton());
      await findConflict();
      fireEvent.click(loadButton());
      await waitFor(() =>
        expect(screen.getByLabelText('Días de gracia tras vencimiento')).toHaveValue(grace),
      );
    }
    fireEvent.click(saveButton());

    await waitFor(() => expect(mockUpdatePolicy).toHaveBeenCalledTimes(3));
    expect(mockUpdatePolicy).toHaveBeenLastCalledWith(
      expect.objectContaining({ documentPrefix: 'OLD', expectedUpdatedAt: third.updatedAt }),
    );
  });

  it('si lo reaplicado es incompatible con la versión nueva, bloquea y no pierde nada', async () => {
    const user = userEvent.setup();
    const base = { ...POLICY, cutoffMode: 'VENCIMIENTO_MAS_GRACIA' as const };
    mockGetPolicy
      .mockResolvedValueOnce(base)
      .mockResolvedValueOnce(theirs({ cutoffMode: 'DIA_FIJO_CICLO' }));
    rejectOnce();
    await renderLoaded();
    await user.click(screen.getByRole('combobox', { name: 'Momento del cobro' }));
    await user.click(screen.getByRole('option', { name: 'Cobro al final del periodo' }));
    await user.click(saveButton());
    await findConflict();

    await user.click(loadButton());

    await waitFor(() => expect(screen.queryByText(/Otra persona cambió/)).not.toBeInTheDocument());
    expect(screen.getByRole('combobox', { name: 'Momento del cobro' })).toHaveTextContent(
      'Cobro al final del periodo',
    );
    expect(saveButton()).toHaveAccessibleDescription(/El corte en día fijo solo es compatible/);
    await user.click(saveButton());
    expect(mockUpdatePolicy).toHaveBeenCalledTimes(1);
  });

  it('mientras guarda no envía dos veces', async () => {
    mockUpdatePolicy.mockReturnValue(new Promise(() => undefined));
    const prefix = await renderLoaded();
    fireEvent.change(prefix, { target: { value: 'OLD' } });

    fireEvent.click(saveButton());
    const saving = screen.getByRole('button', { name: 'Guardando…' });
    fireEvent.click(saving);
    fireEvent.submit(saving.closest('form') as HTMLFormElement);

    expect(mockUpdatePolicy).toHaveBeenCalledTimes(1);
  });

  it('tras guardar o descartar, salir no pide confirmación', async () => {
    const prefix = await renderLoaded();

    fireEvent.change(prefix, { target: { value: 'OLD' } });
    fireEvent.click(screen.getByRole('button', { name: 'Descartar cambios' }));
    expect(tryToLeave()).not.toBeInTheDocument();

    fireEvent.change(prefix, { target: { value: 'OLD' } });
    fireEvent.click(saveButton());
    await screen.findByText('Cambios guardados');
    expect(tryToLeave()).not.toBeInTheDocument();
  });

  it('no ofrece monto mínimo para corte ni casilla de corte programado', async () => {
    await renderLoaded();

    expect(screen.queryByLabelText('Monto mínimo impago para corte')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('checkbox', { name: 'Habilitar corte programado' }),
    ).not.toBeInTheDocument();
  });

  it('al guardar otro campo envía intactos el corte y el monto guardados', async () => {
    mockGetPolicy.mockResolvedValue({
      ...POLICY,
      cutoffEnabled: false,
      minimumUnpaidForCutoff: '20000.00',
    });
    const prefix = await renderLoaded();
    await waitFor(() =>
      expect(mockPreviewPolicy).toHaveBeenCalledWith({
        policy: expect.objectContaining({ cutoffEnabled: false }),
      }),
    );
    expect(screen.getByText('No se guarda fecha de corte')).toBeInTheDocument();

    fireEvent.change(prefix, { target: { value: 'OLD' } });
    fireEvent.click(saveButton());

    await screen.findByText('Cambios guardados');
    expect(mockUpdatePolicy).toHaveBeenCalledWith(
      expect.objectContaining({
        documentPrefix: 'OLD',
        cutoffEnabled: false,
        minimumUnpaidForCutoff: '20000.00',
      }),
    );
  });

  it('tras un conflicto conserva el corte y el monto de la versión del servidor', async () => {
    mockGetPolicy
      .mockResolvedValueOnce(POLICY)
      .mockResolvedValueOnce(theirs({ cutoffEnabled: false, minimumUnpaidForCutoff: '35000.00' }));
    rejectOnce();
    const prefix = await renderLoaded();
    fireEvent.change(prefix, { target: { value: 'OLD' } });
    fireEvent.click(saveButton());
    await findConflict();

    fireEvent.click(loadButton());
    await waitFor(() => expect(screen.queryByText(/Otra persona cambió/)).not.toBeInTheDocument());
    fireEvent.click(saveButton());

    await waitFor(() => expect(mockUpdatePolicy).toHaveBeenCalledTimes(2));
    expect(mockUpdatePolicy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        documentPrefix: 'OLD',
        cutoffEnabled: false,
        minimumUnpaidForCutoff: '35000.00',
      }),
    );
  });

  it('si guardar falla conserva lo escrito', async () => {
    mockUpdatePolicy.mockRejectedValue(new Error('red'));
    const prefix = await renderLoaded();

    fireEvent.change(prefix, { target: { value: 'OLD' } });
    fireEvent.click(saveButton());

    expect(
      await screen.findByText('No se pudo guardar la política de facturación'),
    ).toBeInTheDocument();
    expect(prefix).toHaveValue('OLD');
  });

  it('al guardar anuncia el éxito y el foco sigue en el botón', async () => {
    const user = userEvent.setup();
    const prefix = await renderLoaded();

    await user.type(prefix, 'X');
    await user.click(saveButton());

    const title = await screen.findByText('Cambios guardados');
    expect(title.closest('[role="status"]')).not.toBeNull();
    expect(saveButton()).toHaveFocus();
  });

  it('resume los cambios con etiquetas visibles y una línea de efecto por fila', async () => {
    const user = userEvent.setup();
    const prefix = await renderLoaded();

    await user.click(screen.getByRole('combobox', { name: 'Momento del cobro' }));
    await user.click(screen.getByRole('option', { name: 'Cobro al final del periodo' }));
    await user.click(screen.getByRole('combobox', { name: 'Modo de fecha de corte' }));
    await user.click(screen.getByRole('option', { name: 'Corte por plazo de pago más gracia' }));
    await user.type(prefix, 'X');

    const summary = screen.getByRole('group', { name: 'Antes → Después' });
    expect(summary).toHaveTextContent(
      'Momento del cobro:antes Cobro anticipado → , ahora Cobro al final del periodo',
    );
    expect(summary).toHaveTextContent('Se aplicará a los periodos que se generen desde ahora.');
    expect(summary).toHaveTextContent('El prefijo se usará en las próximas facturas');
    expect(summary).not.toHaveTextContent(/VENCIDO|Rige el proceso diario/);
    expect(screen.getByText('3 cambios sin guardar')).toBeInTheDocument();
  });

  it('un valor fuera de rango bloquea el guardado y se anuncia', async () => {
    const user = userEvent.setup();
    await renderLoaded();
    const grace = screen.getByLabelText('Días de gracia tras vencimiento');

    fireEvent.change(grace, { target: { value: '31' } });

    const message = 'Días de gracia tras vencimiento: escribe un número entero entre 0 y 30.';
    expect(screen.getAllByRole('alert').map((node) => node.textContent)).toContain(message);
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true');
    expect(saveButton()).toHaveAccessibleDescription(message);
    await user.type(grace, '{Enter}');
    expect(mockUpdatePolicy).not.toHaveBeenCalled();
  });

  it('Enter sin cambios no guarda y descartar devuelve los valores', async () => {
    const user = userEvent.setup();
    const prefix = await renderLoaded();

    await user.type(prefix, '{Enter}');
    expect(mockUpdatePolicy).not.toHaveBeenCalled();

    await user.type(prefix, 'X');
    await user.click(screen.getByRole('button', { name: 'Descartar cambios' }));
    expect(prefix).toHaveValue('DC');
    expect(saveButton()).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Descartar cambios' })).not.toBeInTheDocument();
  });

  it('sin la clave de cambio avisa la solo lectura, sin guardar ni campos editables', async () => {
    mockDenied.add(AccessPermissionKey.BILLING_POLICY_MANAGE);
    render(<BillingPolicySettingsClient />);

    const prefix = await screen.findByLabelText('Prefijo de las facturas', {}, { timeout: 5000 });

    expect(screen.getByText('Solo puedes consultar esta configuración')).toBeInTheDocument();
    expect(prefix).toHaveAttribute('readonly');
    expect(screen.getByRole('combobox', { name: 'Momento del cobro' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Guardar cambios' })).not.toBeInTheDocument();
    expect(screen.getByText(/Cobramos/)).toBeInTheDocument();
  });

  it('al guardar invalida lo que el inicio tiene de facturación', async () => {
    const invalidate = jest.spyOn(settingsCache, 'invalidateSettingsSource').mockClear();
    render(<BillingPolicySettingsClient />);
    const prefix = await screen.findByLabelText('Prefijo de las facturas', {}, { timeout: 5000 });

    fireEvent.change(prefix, { target: { value: 'OLD' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => expect(invalidate).toHaveBeenCalledWith('billingPolicy'));
  });

  it('con cambios sin guardar pide confirmación antes de salir', async () => {
    render(<BillingPolicySettingsClient />);
    const prefix = await screen.findByLabelText('Prefijo de las facturas', {}, { timeout: 5000 });
    expect(tryToLeave()).not.toBeInTheDocument();

    fireEvent.change(prefix, { target: { value: 'OLD' } });

    expect(tryToLeave()).toBeInTheDocument();
  });
});
