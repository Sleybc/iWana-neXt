import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CustomerSegment, ExpedienteStatus, PersonType, ServiceUsage } from '@iwana/shared';
import type { Contract, PlanCatalogItem, Subscriber360Response } from '@/lib/api-client';
import { ApiError, commercialApi, contractsApi } from '@/lib/api-client';
import { ContractDetailDrawer } from './ContractDetailDrawer';
import { ConvertExpedienteToContractDialog } from './ConvertExpedienteToContractDialog';
import { CreateContractDialog } from './CreateContractDialog';

let mockCanReadDocument = true;
// Identidad estable entre renders; `hasPermission` lee el valor de cada prueba.
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: (() => {
    let ctx: { hasPermission: () => boolean } | undefined;
    return () => (ctx ??= { hasPermission: () => mockCanReadDocument });
  })(),
}));

jest.mock('./use-billing-cycles', () => ({
  useBillingCycles: () => ({ cycles: [], loading: false, error: false, retry: jest.fn() }),
}));

const CONTRACT: Contract = {
  id: 'contract-1',
  tenantId: 'tenant-test',
  quoteId: null,
  subscriberId: 'subscriber-test',
  planId: 'plan-1',
  planSnapshotJson: { name: 'Fibra 300', downloadSpeedMbps: 300, uploadSpeedMbps: 100 },
  status: 'ACTIVE',
  statusReasonCode: null,
  statusChangedAt: null,
  titularAnonymizedAt: null,
  alias: 'Sede principal',
  installationAddress: 'Calle 1 # 2-3',
  installationCity: 'Bogotá',
  installationDepartment: 'Cundinamarca',
  installationPostalCode: '110111',
  installationNotes: null,
  customerSegment: null,
  serviceUsage: ServiceUsage.RESIDENTIAL,
  installationStratum: 2,
  stratumEvidenceMediaId: null,
  vatSnapshot: null,
  additionalProductIds: [],
  additionalServiceIds: [],
  paymentMethod: 'PSE',
  billingCycleDay: null,
  billingCycle: 'Mensual',
  fiscalName: null,
  fiscalDocument: null,
  fiscalAddress: null,
  startDate: null,
  endDate: null,
  createdAt: '2026-10-12T12:00:00.000Z',
  updatedAt: '2026-10-12T12:00:00.000Z',
  deletedAt: null,
};

const EXPEDIENTE: NonNullable<Subscriber360Response['expedienteSummary']> = {
  id: 'exp-1',
  fullName: 'Prospecto de prueba',
  status: ExpedienteStatus.PRECALIFICADO,
  source: null,
  createdAt: '2026-10-01T10:00:00.000Z',
  statusChangedAt: null,
  paymentMethod: null,
  billingCycle: null,
  fiscalName: null,
  interestedPlanId: null,
  additionalProductIds: [],
  additionalServiceIds: [],
  commercialNotes: null,
};

const planPrice = (monthlyPrice: number, customerSegment = CustomerSegment.PYME) => ({
  planId: 'plan-1',
  customerSegment,
  monthlyPrice,
});

const PLAN = {
  id: 'plan-1',
  name: 'Fibra 300',
  technology: 'FTTH',
  installationRule: 'ALWAYS',
  downloadSpeedMbps: 300,
  uploadSpeedMbps: 100,
  basePrice: 99000,
  installationFee: 0,
  currentPrice: '99000',
  vatConcept: null,
  networkType: 'FIXED',
  isActive: true,
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-01T00:00:00.000Z',
} as PlanCatalogItem;

async function chooseOption(label: string, option: string) {
  fireEvent.click(screen.getByRole('combobox', { name: label }));
  fireEvent.click(await screen.findByRole('option', { name: option }));
}

function renderDrawer(
  contract: Contract = CONTRACT,
  props: Partial<React.ComponentProps<typeof ContractDetailDrawer>> = {},
) {
  const onClose = props.onClose ?? jest.fn();
  const onReload = props.onReload ?? jest.fn(async () => undefined);
  return {
    onClose,
    onReload,
    ...render(
      <ContractDetailDrawer contract={contract} onClose={onClose} onReload={onReload} {...props} />,
    ),
  };
}

describe('ContractDetailDrawer — edición y transiciones', () => {
  afterEach(() => jest.restoreAllMocks());

  it('exige uso y estrato antes de actualizar el punto de servicio', async () => {
    const updateServicePoint = jest.spyOn(contractsApi, 'updateServicePoint');
    renderDrawer({ ...CONTRACT, serviceUsage: null, installationStratum: null });

    fireEvent.click(screen.getByRole('button', { name: 'Actualizar punto de servicio' }));
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar punto de servicio' }));
    expect(
      await screen.findByText('Selecciona el uso del servicio para actualizar el contrato.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Uso del servicio' })).toHaveFocus();
    expect(updateServicePoint).not.toHaveBeenCalled();

    await chooseOption('Uso del servicio', 'Residencial');
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar punto de servicio' }));
    expect(
      await screen.findByText('Selecciona el estrato del predio de instalación.'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('combobox', { name: 'Estrato del predio de instalación' }),
    ).toHaveFocus();
    expect(updateServicePoint).not.toHaveBeenCalled();
  });

  it('enfoca el estrato faltante al guardar la edición general del borrador', async () => {
    renderDrawer({ ...CONTRACT, status: 'DRAFT', serviceUsage: null, installationStratum: null });

    fireEvent.click(screen.getByRole('button', { name: 'Editar contrato' }));
    await chooseOption('Uso del servicio', 'Residencial');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() =>
      expect(
        screen.getByRole('combobox', { name: 'Estrato del predio de instalación' }),
      ).toHaveFocus(),
    );
  });

  it('muestra el error de validación del servicio y permite cancelar sin cambiar el contrato', async () => {
    const updateServicePoint = jest
      .spyOn(contractsApi, 'updateServicePoint')
      .mockRejectedValue(new ApiError(422, 'VALIDATION_ERROR', 'serviceUsage no válido'));
    renderDrawer();

    fireEvent.click(screen.getByRole('button', { name: 'Actualizar punto de servicio' }));
    await chooseOption('Uso del servicio', 'No residencial');
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar punto de servicio' }));

    expect(
      await screen.findByText('Selecciona el uso del servicio para continuar.'),
    ).toBeInTheDocument();
    expect(updateServicePoint).toHaveBeenCalledWith('contract-1', {
      serviceUsage: ServiceUsage.NON_RESIDENTIAL,
      installationStratum: null,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(screen.getByText('Residencial')).toBeInTheDocument();
    expect(screen.queryByText('Selecciona el uso del servicio para continuar.')).toBeNull();
  });

  it('cancela una edición general y vuelve a mostrar los valores guardados', () => {
    renderDrawer();
    fireEvent.click(screen.getByRole('button', { name: 'Editar contrato' }));
    fireEvent.change(screen.getByDisplayValue('Sede principal'), {
      target: { value: 'Alias sin guardar' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));

    expect(screen.getByRole('heading', { name: 'Sede Principal' })).toBeInTheDocument();
    expect(screen.queryByText('Alias sin guardar')).toBeNull();
  });

  it('delega la activación del borrador al diálogo que solicita el ciclo', () => {
    const onActivate = jest.fn();
    renderDrawer({ ...CONTRACT, status: 'DRAFT' }, { onActivate });

    fireEvent.click(screen.getByRole('button', { name: 'Activar' }));

    expect(onActivate).toHaveBeenCalledWith(expect.objectContaining({ id: 'contract-1' }));
  });

  it('archiva un contrato suspendido después de recargar y cerrar el panel', async () => {
    const archive = jest.spyOn(contractsApi, 'archive').mockResolvedValue(CONTRACT);
    const onClose = jest.fn();
    const onReload = jest.fn(async () => undefined);
    renderDrawer({ ...CONTRACT, status: 'SUSPENDED' }, { onClose, onReload });

    fireEvent.click(screen.getByRole('button', { name: 'Archivar' }));

    await waitFor(() => expect(archive).toHaveBeenCalledWith(CONTRACT.id));
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('permite eliminar un borrador desde el detalle', async () => {
    const onRemove = jest.fn(async () => undefined);
    const onClose = jest.fn();
    renderDrawer({ ...CONTRACT, status: 'DRAFT' }, { onRemove, onClose });

    fireEvent.click(screen.getByRole('button', { name: 'Eliminar borrador' }));

    await waitFor(() => expect(onRemove).toHaveBeenCalledWith(CONTRACT.id));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('ConvertExpedienteToContractDialog — búsqueda y validación', () => {
  afterEach(() => jest.restoreAllMocks());

  it('valida estrato residencial antes de convertir', async () => {
    const createFromExpediente = jest.spyOn(contractsApi, 'createFromExpediente');
    render(
      <ConvertExpedienteToContractDialog
        subscriberId="subscriber-test"
        expedienteSummary={EXPEDIENTE}
        onClose={jest.fn()}
        onSuccess={jest.fn(async () => undefined)}
      />,
    );

    await chooseOption('Uso del servicio', 'Residencial');
    fireEvent.click(screen.getByRole('button', { name: 'Convertir a contrato' }));

    expect(
      await screen.findByText('Selecciona el estrato del predio de instalación.'),
    ).toBeInTheDocument();
    expect(createFromExpediente).not.toHaveBeenCalled();
  });

  it('carga el nombre del plan de interés y presenta un error recuperable si falla la conversión', async () => {
    jest.spyOn(commercialApi, 'getPlanById').mockResolvedValue(PLAN);
    jest
      .spyOn(contractsApi, 'createFromExpediente')
      .mockRejectedValue(new Error('network failure'));
    const expediente = { ...EXPEDIENTE, interestedPlanId: 'plan-1' };
    render(
      <ConvertExpedienteToContractDialog
        subscriberId="subscriber-test"
        expedienteSummary={expediente}
        onClose={jest.fn()}
        onSuccess={jest.fn(async () => undefined)}
      />,
    );

    await waitFor(() => expect(commercialApi.getPlanById).toHaveBeenCalledWith('plan-1'));
    fireEvent.click(screen.getByRole('button', { name: 'Convertir a contrato' }));

    expect(await screen.findByText('No fue posible convertir la oportunidad.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Convertir a contrato' })).toBeEnabled();
  });
});

describe('CreateContractDialog — selección y guardado', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('permite agregar complementos al contrato y envía sus identificadores al crear', async () => {
    jest.useFakeTimers();
    jest.spyOn(commercialApi, 'searchPlansForPicker').mockResolvedValue({
      data: [{ id: 'plan-1', label: 'Fibra 300', sublabel: 'FTTH' }],
      total: 1,
    });
    jest.spyOn(commercialApi, 'getPlanById').mockResolvedValue(PLAN);
    jest.spyOn(contractsApi, 'getPlanPrice').mockResolvedValue(planPrice(99000));
    jest.spyOn(commercialApi, 'searchAdditionalProductsForPicker').mockResolvedValue({
      data: [{ id: 'product-1', label: 'Router Wi-Fi', sublabel: 'Equipo' }],
      total: 1,
    });
    jest.spyOn(commercialApi, 'searchAdditionalServicesForPicker').mockResolvedValue({
      data: [{ id: 'service-1', label: 'Soporte prioritario', sublabel: 'Asistencia' }],
      total: 1,
    });
    const create = jest.spyOn(contractsApi, 'createForSubscriber').mockResolvedValue(CONTRACT);
    const onSuccess = jest.fn(async () => undefined);
    render(
      <CreateContractDialog
        subscriberId="subscriber-test"
        customerSegment={CustomerSegment.RESIDENTIAL}
        onClose={jest.fn()}
        onSuccess={onSuccess}
      />,
    );

    const planPicker = screen.getByRole('combobox', { name: /^Plan/ });
    fireEvent.change(planPicker, { target: { value: 'Fi' } });
    await act(async () => {
      jest.advanceTimersByTime(300);
    });
    fireEvent.click(screen.getByRole('option', { name: /Fibra 300/ }));
    await waitFor(() => expect(commercialApi.getPlanById).toHaveBeenCalledWith('plan-1'));
    expect(await screen.findByText(/Tarifa mensual \(Residencial\)/)).toBeInTheDocument();

    const productPicker = screen.getByRole('combobox', { name: 'Productos adicionales' });
    fireEvent.change(productPicker, { target: { value: 'Router' } });
    await act(async () => {
      jest.advanceTimersByTime(300);
    });
    fireEvent.click(screen.getByRole('option', { name: /Router Wi-Fi/ }));

    const servicePicker = screen.getByRole('combobox', { name: 'Servicios adicionales' });
    fireEvent.change(servicePicker, { target: { value: 'Soporte' } });
    await act(async () => {
      jest.advanceTimersByTime(300);
    });
    fireEvent.click(screen.getByRole('option', { name: /Soporte prioritario/ }));

    fireEvent.click(screen.getByRole('button', { name: 'Crear servicio en borrador' }));

    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledWith(
      'subscriber-test',
      expect.objectContaining({
        planId: 'plan-1',
        additionalProductIds: ['product-1'],
        additionalServiceIds: ['service-1'],
      }),
    );
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it('muestra el error de uso devuelto por el alta y conserva el formulario', async () => {
    jest.useFakeTimers();
    jest.spyOn(commercialApi, 'searchPlansForPicker').mockResolvedValue({
      data: [{ id: 'plan-1', label: 'Fibra 300', sublabel: 'FTTH' }],
      total: 1,
    });
    jest.spyOn(commercialApi, 'getPlanById').mockResolvedValue(PLAN);
    jest
      .spyOn(contractsApi, 'createForSubscriber')
      .mockRejectedValue(new ApiError(422, 'VALIDATION_ERROR', 'serviceUsage no válido'));
    jest.spyOn(contractsApi, 'getPlanPrice').mockResolvedValue(planPrice(99000));
    render(
      <CreateContractDialog
        subscriberId="subscriber-test"
        customerSegment={CustomerSegment.RESIDENTIAL}
        onClose={jest.fn()}
        onSuccess={jest.fn(async () => undefined)}
      />,
    );

    fireEvent.change(screen.getByRole('combobox', { name: /^Plan/ }), {
      target: { value: 'Fi' },
    });
    await act(async () => {
      jest.advanceTimersByTime(300);
    });
    fireEvent.click(screen.getByRole('option', { name: /Fibra 300/ }));
    await waitFor(() => expect(commercialApi.getPlanById).toHaveBeenCalledWith('plan-1'));
    expect(await screen.findByText(/Tarifa mensual \(Residencial\)/)).toBeInTheDocument();
    await chooseOption('Uso del servicio', 'No residencial');
    fireEvent.click(screen.getByRole('button', { name: 'Crear servicio en borrador' }));

    expect(
      await screen.findByText('Selecciona el uso del servicio para continuar.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Crear servicio en borrador' })).toBeEnabled();
  });
});

describe('CreateContractDialog — tarifa del segmento (riesgo 299)', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  async function renderAndPickPlan(segment: CustomerSegment | null = CustomerSegment.PYME) {
    jest.useFakeTimers();
    jest.spyOn(commercialApi, 'searchPlansForPicker').mockResolvedValue({
      data: [{ id: 'plan-1', label: 'Fibra 300', sublabel: 'FTTH' }],
      total: 1,
    });
    jest.spyOn(commercialApi, 'getPlanById').mockResolvedValue(PLAN);
    render(
      <CreateContractDialog
        subscriberId="subscriber-test"
        customerSegment={segment}
        onClose={jest.fn()}
        onSuccess={jest.fn(async () => undefined)}
      />,
    );
    fireEvent.change(screen.getByRole('combobox', { name: /^Plan/ }), { target: { value: 'Fi' } });
    await act(async () => {
      jest.advanceTimersByTime(300);
    });
    fireEvent.click(screen.getByRole('option', { name: /Fibra 300/ }));
    await waitFor(() => expect(commercialApi.getPlanById).toHaveBeenCalledWith('plan-1'));
  }

  const submit = () =>
    fireEvent.click(screen.getByRole('button', { name: 'Crear servicio en borrador' }));

  it('un suscriptor Pyme ve y envía la tarifa Pyme, sin copia del plan', async () => {
    const price = jest.spyOn(contractsApi, 'getPlanPrice').mockResolvedValue(planPrice(150000));
    const create = jest.spyOn(contractsApi, 'createForSubscriber').mockResolvedValue(CONTRACT);
    await renderAndPickPlan(CustomerSegment.PYME);

    const shown = await screen.findByTestId('contract-plan-price');
    await waitFor(() => expect(shown).toHaveTextContent(/Tarifa mensual \(Pyme\).*150\.000/));
    expect(shown).not.toHaveTextContent('99.000');
    expect(price).toHaveBeenCalledWith('subscriber-test', 'plan-1');

    submit();
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    const payload = create.mock.calls[0]?.[1] as unknown as Record<string, unknown>;
    expect(payload.expectedMonthlyPrice).toBe(150000);
    expect(payload).not.toHaveProperty('planSnapshotJson');
    expect(payload).not.toHaveProperty('customerSegment');
  });

  it('muestra el segmento del titular de solo lectura, sin selector ni envío en el alta ni en la consulta', async () => {
    const price = jest
      .spyOn(contractsApi, 'getPlanPrice')
      .mockResolvedValue(planPrice(300000, CustomerSegment.CORPORATE));
    const create = jest.spyOn(contractsApi, 'createForSubscriber').mockResolvedValue(CONTRACT);
    await renderAndPickPlan(CustomerSegment.CORPORATE);

    expect(await screen.findByText(/Tarifa mensual \(Corporativo\).*300\.000/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Segmento del cliente')).not.toBeInTheDocument();
    expect(price).toHaveBeenLastCalledWith('subscriber-test', 'plan-1');

    submit();
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0]?.[1]).not.toHaveProperty('customerSegment');
  });

  it('un plan de precio 0 (cortesía) se muestra como $0 y permite crear enviando 0', async () => {
    jest.spyOn(contractsApi, 'getPlanPrice').mockResolvedValue(planPrice(0));
    const create = jest.spyOn(contractsApi, 'createForSubscriber').mockResolvedValue(CONTRACT);
    await renderAndPickPlan(CustomerSegment.PYME);

    expect(await screen.findByText(/Tarifa mensual \(Pyme\).*\$\s?0/)).toBeInTheDocument();
    const button = screen.getByRole('button', { name: 'Crear servicio en borrador' });
    expect(button).toBeEnabled();

    submit();
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0]?.[1]).toEqual(expect.objectContaining({ expectedMonthlyPrice: 0 }));
  });

  it('un plan sin tarifa para el segmento avisa y bloquea el alta', async () => {
    jest
      .spyOn(contractsApi, 'getPlanPrice')
      .mockRejectedValue(new ApiError(422, 'PLAN_PRICE_REQUIRED', 'Sin precio'));
    const create = jest.spyOn(contractsApi, 'createForSubscriber').mockResolvedValue(CONTRACT);
    await renderAndPickPlan(CustomerSegment.PYME);

    expect(
      await screen.findByText(
        'Este plan no tiene una tarifa vigente para el segmento Pyme. Elige otro plan.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Crear servicio en borrador' })).toBeDisabled();
    expect(create).not.toHaveBeenCalled();
  });

  it('titular sin segmento: avisa que se complete en sus datos, no consulta la tarifa y bloquea el alta', async () => {
    jest.spyOn(contractsApi, 'getPlanPrice').mockResolvedValue(planPrice(99000));
    await renderAndPickPlan(null);

    expect(
      await screen.findByText(
        'El cliente no tiene segmento. Complétalo en sus datos para crear el servicio.',
      ),
    ).toBeInTheDocument();
    expect(contractsApi.getPlanPrice).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Crear servicio en borrador' })).toBeDisabled();
  });

  it('ante PLAN_PRICE_CHANGED recarga la tarifa, avisa y conserva el formulario', async () => {
    const price = jest
      .spyOn(contractsApi, 'getPlanPrice')
      .mockResolvedValueOnce(planPrice(150000))
      .mockResolvedValue(planPrice(160000));
    const create = jest
      .spyOn(contractsApi, 'createForSubscriber')
      .mockRejectedValueOnce(new ApiError(409, 'PLAN_PRICE_CHANGED', 'La tarifa cambió'))
      .mockResolvedValue(CONTRACT);
    await renderAndPickPlan(CustomerSegment.PYME);
    await screen.findByText(/150\.000/);
    fireEvent.change(screen.getByPlaceholderText(/Hogar Cra 10/), {
      target: { value: 'Sede norte' },
    });

    submit();

    expect(
      await screen.findByText(
        'La tarifa del plan cambió. Revisa el nuevo valor y confirma de nuevo.',
      ),
    ).toBeInTheDocument();
    expect(await screen.findByText(/160\.000/)).toBeInTheDocument();
    expect(price).toHaveBeenCalledTimes(2);
    expect(screen.getByPlaceholderText(/Hogar Cra 10/)).toHaveValue('Sede norte');
    expect(screen.getByRole('combobox', { name: /^Plan/ })).toHaveValue('Fibra 300');

    submit();
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    expect(create.mock.calls[1]?.[1]).toEqual(
      expect.objectContaining({ expectedMonthlyPrice: 160000, alias: 'Sede norte' }),
    );
  });

  it('ante PLAN_PRICE_REQUIRED al crear muestra el error claro del plan sin tarifa', async () => {
    jest.spyOn(contractsApi, 'getPlanPrice').mockResolvedValue(planPrice(150000));
    jest
      .spyOn(contractsApi, 'createForSubscriber')
      .mockRejectedValue(new ApiError(422, 'PLAN_PRICE_REQUIRED', 'El plan no tiene precio'));
    await renderAndPickPlan(CustomerSegment.PYME);
    await screen.findByText(/150\.000/);

    submit();

    expect(
      await screen.findByText(
        'Este plan no tiene una tarifa vigente para el segmento del cliente. Elige otro plan.',
      ),
    ).toBeInTheDocument();
  });

  it('consulta la tarifa en CRM y no en el catálogo comercial, así que Soporte puede crear', async () => {
    const commercialPrice = jest
      .spyOn(commercialApi, 'getPlanPrice')
      .mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'Sin permiso commercial.prices.read'));
    jest.spyOn(contractsApi, 'getPlanPrice').mockResolvedValue(planPrice(150000));
    const create = jest.spyOn(contractsApi, 'createForSubscriber').mockResolvedValue(CONTRACT);
    await renderAndPickPlan(CustomerSegment.PYME);

    await screen.findByText(/Tarifa mensual \(Pyme\).*150\.000/);
    submit();

    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(commercialPrice).not.toHaveBeenCalled();
  });

  it.each([
    ['PLAN_UNAVAILABLE', 'Este plan ya no está disponible. Elige otro.'],
    [
      'CUSTOMER_SEGMENT_REQUIRED',
      'El cliente no tiene segmento. Complétalo en sus datos para crear el servicio.',
    ],
    [
      'PLAN_PRICE_REQUIRED',
      'Este plan no tiene una tarifa vigente para el segmento Pyme. Elige otro plan.',
    ],
  ])(
    'si la consulta de tarifa responde %s muestra su texto y bloquea el alta',
    async (code, message) => {
      jest
        .spyOn(contractsApi, 'getPlanPrice')
        .mockRejectedValue(new ApiError(422, code, 'Rechazado'));
      await renderAndPickPlan(CustomerSegment.PYME);

      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Crear servicio en borrador' })).toBeDisabled();
    },
  );

  it.each([
    ['PLAN_UNAVAILABLE', 'Este plan ya no está disponible. Elige otro.'],
    [
      'CUSTOMER_SEGMENT_REQUIRED',
      'El cliente no tiene segmento. Complétalo en sus datos para crear el servicio.',
    ],
  ])('ante %s muestra su aviso y conserva el formulario', async (code, message) => {
    jest.spyOn(contractsApi, 'getPlanPrice').mockResolvedValue(planPrice(150000));
    jest
      .spyOn(contractsApi, 'createForSubscriber')
      .mockRejectedValue(new ApiError(422, code, 'Rechazado'));
    await renderAndPickPlan(CustomerSegment.PYME);
    await screen.findByText(/150\.000/);

    submit();

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: /^Plan/ })).toHaveValue('Fibra 300');
  });
});

describe('Datos fiscales del contrato según el tipo de persona', () => {
  it('no los pide al crear el servicio de una persona natural', () => {
    render(
      <CreateContractDialog
        subscriberId="subscriber-test"
        personType={PersonType.NATURAL}
        onClose={jest.fn()}
        onSuccess={jest.fn(async () => undefined)}
      />,
    );
    expect(screen.queryByText('Datos fiscales (opcional)')).toBeNull();
  });

  it('los conserva al crear el servicio de una persona jurídica', () => {
    render(
      <CreateContractDialog
        subscriberId="subscriber-test"
        personType={PersonType.JURIDICA}
        onClose={jest.fn()}
        onSuccess={jest.fn(async () => undefined)}
      />,
    );
    expect(screen.getByText('Datos fiscales (opcional)')).toBeInTheDocument();
  });

  it('oculta la sección al editar el contrato de una persona natural sin datos fiscales', () => {
    renderDrawer({ ...CONTRACT, status: 'DRAFT' }, { personType: PersonType.NATURAL });
    fireEvent.click(screen.getByRole('button', { name: 'Editar contrato' }));
    expect(screen.queryByText('Datos fiscales')).toBeNull();
  });

  it('muestra los datos fiscales ya guardados aunque sea persona natural', () => {
    renderDrawer(
      { ...CONTRACT, status: 'DRAFT', fiscalName: 'Nombre guardado' },
      { personType: PersonType.NATURAL },
    );
    expect(screen.getByText('Datos fiscales')).toBeInTheDocument();
    expect(screen.getByText('Nombre guardado')).toBeInTheDocument();
  });

  it('muestra la sección al editar el contrato de una persona jurídica', () => {
    renderDrawer({ ...CONTRACT, status: 'DRAFT' }, { personType: PersonType.JURIDICA });
    fireEvent.click(screen.getByRole('button', { name: 'Editar contrato' }));
    expect(screen.getByText('Datos fiscales')).toBeInTheDocument();
  });
});

describe('Documento fiscal del contrato según crm.subscribers.document.read (S-13)', () => {
  afterEach(() => {
    mockCanReadDocument = true;
  });

  it('sin el permiso el documento fiscal queda en solo lectura al editar', () => {
    mockCanReadDocument = false;
    renderDrawer(
      { ...CONTRACT, status: 'DRAFT', fiscalDocument: '••••5678' },
      { personType: PersonType.JURIDICA },
    );
    fireEvent.click(screen.getByRole('button', { name: 'Editar contrato' }));

    const input = screen.getByLabelText('Documento / NIT');
    expect(input).toHaveAttribute('readonly');
    expect(input).toHaveValue('••••5678');
    expect(screen.getByText(/restringido por tu rol/i)).toBeInTheDocument();
  });

  it('con el permiso el documento fiscal es editable', () => {
    renderDrawer({ ...CONTRACT, status: 'DRAFT' }, { personType: PersonType.JURIDICA });
    fireEvent.click(screen.getByRole('button', { name: 'Editar contrato' }));

    expect(screen.getByLabelText('Documento / NIT')).not.toHaveAttribute('readonly');
    expect(screen.queryByText(/restringido por tu rol/i)).toBeNull();
  });

  it('sin el permiso el alta no deja registrar el documento fiscal', () => {
    mockCanReadDocument = false;
    render(
      <CreateContractDialog
        subscriberId="subscriber-test"
        personType={PersonType.JURIDICA}
        onClose={jest.fn()}
        onSuccess={jest.fn(async () => undefined)}
      />,
    );

    const input = screen.getByLabelText('Documento / NIT');
    expect(input).toHaveAttribute('readonly');
    expect(input).toHaveAccessibleDescription(/restringido por tu rol/i);
  });
});
