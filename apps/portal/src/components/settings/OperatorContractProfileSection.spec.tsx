import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { OperatorContractProfile } from '@iwana/shared';
import { OperatorContractProfileSection } from './OperatorContractProfileSection';

jest.mock('@/lib/api-client', () => ({
  ApiError: class MockApiError extends Error {
    status: number;

    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  },
  organizationApi: {
    getContractProfile: jest.fn(),
    updateContractProfile: jest.fn(),
  },
}));

const { organizationApi, ApiError } = jest.requireMock('@/lib/api-client') as {
  organizationApi: { getContractProfile: jest.Mock; updateContractProfile: jest.Mock };
  ApiError: new (status: number, message: string) => Error;
};

const completeProfile: OperatorContractProfile = {
  legalName: 'Conecta Fibra SAS',
  nit: '900123456',
  qualityAndCoverageUrl: 'https://conecta.co/calidad',
  customerServiceChannels: [{ kind: 'PHONE', value: '6015550000', label: 'Línea' }],
  reconnectionFee: 15000,
  annualIncreaseCapPercent: 5,
  equipmentIncidentReportChannel: 'Línea 6015550000',
  otherConditions: null,
  updatedAt: '2026-11-10T12:00:00.000Z',
};

const emptyProfile: OperatorContractProfile = {
  legalName: 'Conecta Fibra SAS',
  nit: null,
  qualityAndCoverageUrl: null,
  customerServiceChannels: [],
  reconnectionFee: null,
  annualIncreaseCapPercent: null,
  equipmentIncidentReportChannel: null,
  otherConditions: null,
  updatedAt: null,
};

describe('OperatorContractProfileSection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('muestra la razón social y el NIT de solo lectura y los datos guardados', async () => {
    organizationApi.getContractProfile.mockResolvedValue({
      data: completeProfile,
      meta: { missingFields: [] },
    });

    render(<OperatorContractProfileSection canEdit />);

    const legalName = await screen.findByLabelText('Razón social');
    expect(legalName).toHaveValue('Conecta Fibra SAS');
    expect(legalName).toBeDisabled();
    expect(screen.getByLabelText('NIT')).toBeDisabled();
    expect(screen.getByLabelText('Web de calidad y cobertura')).toHaveValue(
      'https://conecta.co/calidad',
    );
    expect(screen.getByLabelText('Dato de contacto')).toHaveValue('6015550000');
    expect(screen.queryByText(/Faltan datos obligatorios/)).not.toBeInTheDocument();
  });

  it('avisa los datos obligatorios que faltan con etiquetas legibles', async () => {
    organizationApi.getContractProfile.mockResolvedValue({
      data: emptyProfile,
      meta: { missingFields: ['nit', 'customerServiceChannels', 'reconnectionFee'] },
    });

    render(<OperatorContractProfileSection canEdit />);

    expect(
      await screen.findByText('Faltan datos obligatorios para generar contratos'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /Completa: NIT, Medios de atención, Costo de reconexión\. La razón social y el NIT se editan en el perfil de la empresa\./,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/customerServiceChannels/)).not.toBeInTheDocument();
  });

  it('avisa a la pantalla que hay cambios sin guardar', async () => {
    organizationApi.getContractProfile.mockResolvedValue({
      data: completeProfile,
      meta: { missingFields: [] },
    });
    const onDirtyChange = jest.fn();
    render(<OperatorContractProfileSection canEdit onDirtyChange={onDirtyChange} />);
    const web = await screen.findByLabelText('Web de calidad y cobertura');
    expect(onDirtyChange).not.toHaveBeenCalledWith(true);

    fireEvent.change(web, { target: { value: 'https://otra.example.test/calidad' } });

    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true));
  });

  it('en solo lectura no ofrece guardar ni agregar medios', async () => {
    organizationApi.getContractProfile.mockResolvedValue({
      data: completeProfile,
      meta: { missingFields: [] },
    });

    render(<OperatorContractProfileSection canEdit={false} />);

    expect(await screen.findByLabelText('Web de calidad y cobertura')).toBeDisabled();
    expect(
      screen.queryByRole('button', { name: 'Guardar datos del operador' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Agregar medio de atención' }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/necesitas acceso para gestionar sedes/)).toBeInTheDocument();
  });

  it('valida con el esquema compartido y no envía datos inválidos', async () => {
    organizationApi.getContractProfile.mockResolvedValue({
      data: completeProfile,
      meta: { missingFields: [] },
    });

    render(<OperatorContractProfileSection canEdit />);

    fireEvent.change(await screen.findByLabelText('Web de calidad y cobertura'), {
      target: { value: 'no-es-url' },
    });
    fireEvent.change(screen.getByLabelText('Tope de incremento anual (%)'), {
      target: { value: '150' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar datos del operador' }));

    expect(
      await screen.findByText('Ingresa una dirección web válida que empiece por https://.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Ingresa un porcentaje entre 0 y 100, con hasta dos decimales.'),
    ).toBeInTheDocument();
    expect(organizationApi.updateContractProfile).not.toHaveBeenCalled();
  });

  it('sin cambios dice el motivo y al editar muestra la ayuda', async () => {
    render(<OperatorContractProfileSection canEdit />);
    const url = await screen.findByLabelText('Web de calidad y cobertura');
    const save = screen.getByRole('button', { name: 'Guardar datos del operador' });
    const hint = 'Los cambios aplican a los contratos que se generen desde ahora.';

    expect(save).toHaveAccessibleDescription('No hay cambios por guardar');
    expect(screen.queryByText(hint)).not.toBeInTheDocument();

    fireEvent.change(url, { target: { value: 'https://empresa.co/calidad-nueva' } });

    expect(save).not.toHaveAccessibleDescription();
    expect(screen.getByText(hint)).toBeInTheDocument();
  });

  it('guarda con PUT y actualiza los faltantes con la respuesta', async () => {
    organizationApi.getContractProfile.mockResolvedValue({
      data: emptyProfile,
      meta: { missingFields: ['qualityAndCoverageUrl'] },
    });
    organizationApi.updateContractProfile.mockResolvedValue({
      data: { ...emptyProfile, qualityAndCoverageUrl: 'https://conecta.co/calidad' },
      meta: { missingFields: [] },
    });

    render(<OperatorContractProfileSection canEdit />);

    fireEvent.change(await screen.findByLabelText('Web de calidad y cobertura'), {
      target: { value: 'https://conecta.co/calidad' },
    });
    fireEvent.change(screen.getByLabelText('Costo de reconexión (COP)'), {
      target: { value: '15000,50' },
    });
    fireEvent.change(screen.getByLabelText('Otras condiciones (opcional)'), {
      target: { value: '  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar datos del operador' }));

    await waitFor(() =>
      expect(organizationApi.updateContractProfile).toHaveBeenCalledWith({
        qualityAndCoverageUrl: 'https://conecta.co/calidad',
        customerServiceChannels: [],
        reconnectionFee: 15000.5,
        annualIncreaseCapPercent: null,
        equipmentIncidentReportChannel: null,
        otherConditions: null,
        expectedUpdatedAt: null,
      }),
    );
    expect(
      await screen.findByText('Los datos del operador para contratos quedaron guardados.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Faltan datos obligatorios/)).not.toBeInTheDocument();
  });

  it('agrega medios de atención hasta el máximo de 10', async () => {
    organizationApi.getContractProfile.mockResolvedValue({
      data: emptyProfile,
      meta: { missingFields: [] },
    });

    render(<OperatorContractProfileSection canEdit />);

    const add = await screen.findByRole('button', { name: 'Agregar medio de atención' });
    for (let i = 0; i < 10; i += 1) fireEvent.click(add);

    expect(screen.getAllByLabelText('Dato de contacto')).toHaveLength(10);
    expect(add).toBeDisabled();
    expect(screen.getByText('Puedes registrar hasta 10 medios de atención.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Quitar medio de atención 1' }));
    expect(screen.getAllByLabelText('Dato de contacto')).toHaveLength(9);
  });

  it('muestra error con reintento si la carga falla', async () => {
    organizationApi.getContractProfile.mockRejectedValueOnce(new Error('falla'));
    organizationApi.getContractProfile.mockResolvedValueOnce({
      data: completeProfile,
      meta: { missingFields: [] },
    });

    render(<OperatorContractProfileSection canEdit />);

    expect(await screen.findByText('No se cargaron los datos del operador')).toBeInTheDocument();
    const retry = screen.getByRole('button', { name: /Reintentar/ });
    // Contraste sobre la alerta de error: `secondary` trae su propia superficie blanca; el enlace verde no.
    expect(retry).toHaveClass('bg-white');
    expect(retry).not.toHaveClass('text-iwana-secondary-700');
    fireEvent.click(retry);
    expect(await screen.findByLabelText('Web de calidad y cobertura')).toBeInTheDocument();
  });

  it('informa falta de permiso si la consulta responde 403', async () => {
    organizationApi.getContractProfile.mockRejectedValue(new ApiError(403, 'prohibido'));

    render(<OperatorContractProfileSection canEdit={false} />);

    expect(
      await screen.findByText(
        'No tienes permiso para consultar los datos del operador para contratos.',
      ),
    ).toBeInTheDocument();
  });
});

/** El 409 de edición simultánea tal como lo entrega `ApiError`. */
const sectionChanged = () =>
  Object.assign(new Error('conflicto'), { status: 409, code: 'SECTION_CHANGED' });

describe('OperatorContractProfileSection, edición simultánea', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  const title = 'Otra persona cambió los datos del operador mientras los editabas';
  const latest: OperatorContractProfile = {
    ...completeProfile,
    reconnectionFee: 22000,
    annualIncreaseCapPercent: 7,
    updatedAt: '2026-12-27T15:00:00.000Z',
  };

  it('conserva lo tocado, con la lista de canales entera, y guarda con la versión nueva', async () => {
    organizationApi.getContractProfile
      .mockResolvedValueOnce({ data: completeProfile, meta: { missingFields: [] } })
      .mockResolvedValueOnce({ data: latest, meta: { missingFields: [] } });
    organizationApi.updateContractProfile
      .mockRejectedValueOnce(sectionChanged())
      .mockResolvedValueOnce({ data: latest, meta: { missingFields: [] } });
    render(<OperatorContractProfileSection canEdit />);

    fireEvent.change(await screen.findByLabelText('Dato de contacto'), {
      target: { value: '6017770000' },
    });
    fireEvent.change(screen.getByLabelText('Costo de reconexión (COP)'), {
      target: { value: '18000' },
    });
    const save = screen.getByRole('button', { name: 'Guardar datos del operador' });
    fireEvent.click(save);

    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(organizationApi.updateContractProfile.mock.calls[0][0].expectedUpdatedAt).toBe(
      completeProfile.updatedAt,
    );
    expect(save).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Cargar la versión actual' }));
    await waitFor(() => expect(screen.queryByText(title)).not.toBeInTheDocument());
    expect(screen.getByLabelText('Dato de contacto')).toHaveValue('6017770000');
    expect(screen.getByLabelText('Costo de reconexión (COP)')).toHaveValue('18000');
    expect(screen.getByLabelText('Tope de incremento anual (%)')).toHaveValue('7');

    fireEvent.click(save);
    await waitFor(() => expect(organizationApi.updateContractProfile).toHaveBeenCalledTimes(2));
    expect(organizationApi.updateContractProfile.mock.calls[1][0]).toMatchObject({
      expectedUpdatedAt: latest.updatedAt,
      reconnectionFee: 18000,
      annualIncreaseCapPercent: 7,
      customerServiceChannels: [{ kind: 'PHONE', value: '6017770000', label: 'Línea' }],
    });
  });

  const phone = { kind: 'PHONE' as const, value: '6015550000', label: 'Línea' };
  const second = { kind: 'PHONE' as const, value: '6016660000', label: 'Ventas' };
  const contactValues = () =>
    screen
      .queryAllByLabelText('Dato de contacto')
      .map((input) => (input as HTMLInputElement).value);

  it.each([
    {
      name: 'agregó un canal',
      initial: [phone],
      edit: () => {
        fireEvent.click(screen.getByRole('button', { name: 'Agregar medio de atención' }));
        fireEvent.change(screen.getAllByLabelText('Dato de contacto')[1]!, {
          target: { value: '6017770000' },
        });
      },
      expected: [phone, { kind: 'PHONE', value: '6017770000', label: null }],
    },
    {
      name: 'quitó un canal',
      initial: [phone, second],
      edit: () =>
        fireEvent.click(screen.getByRole('button', { name: 'Quitar medio de atención 1' })),
      expected: [second],
    },
    {
      name: 'quitó el único canal',
      initial: [phone],
      edit: () =>
        fireEvent.click(screen.getByRole('button', { name: 'Quitar medio de atención 1' })),
      expected: [],
    },
  ])('si la persona $name, las filas visibles son lo que se envía', async (scenario) => {
    const loaded = { ...completeProfile, customerServiceChannels: scenario.initial };
    const current = { ...latest, customerServiceChannels: scenario.initial };
    organizationApi.getContractProfile
      .mockResolvedValueOnce({ data: loaded, meta: { missingFields: [] } })
      .mockResolvedValueOnce({ data: current, meta: { missingFields: [] } });
    organizationApi.updateContractProfile
      .mockRejectedValueOnce(sectionChanged())
      .mockResolvedValueOnce({ data: current, meta: { missingFields: [] } });
    render(<OperatorContractProfileSection canEdit />);
    await screen.findByLabelText('Razón social');
    scenario.edit();
    const save = screen.getByRole('button', { name: 'Guardar datos del operador' });
    fireEvent.click(save);
    await screen.findByText(title);

    fireEvent.click(screen.getByRole('button', { name: 'Cargar la versión actual' }));
    await waitFor(() => expect(screen.queryByText(title)).not.toBeInTheDocument());
    expect(contactValues()).toEqual(scenario.expected.map((channel) => channel.value));
    expect(save).toBeEnabled();
    expect(screen.queryByText('No hay cambios por guardar')).not.toBeInTheDocument();

    fireEvent.click(save);
    await waitFor(() => expect(organizationApi.updateContractProfile).toHaveBeenCalledTimes(2));
    expect(organizationApi.updateContractProfile.mock.calls[1][0]).toMatchObject({
      reconnectionFee: 22000,
      customerServiceChannels: scenario.expected,
    });
  });
});
