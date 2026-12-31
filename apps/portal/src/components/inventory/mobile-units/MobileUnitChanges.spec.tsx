import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError, inventoryApi } from '@/lib/api-client';
import { candidates, countableUnit, handoverUnit, supportedUnit } from './mobile-unit.fixture';
import { MobileUnitActionDialog } from './MobileUnitActionDialog';
import { MobileUnitDetail } from './MobileUnitDetail';

jest.mock('@/lib/api-client', () => {
  const actual = jest.requireActual('@/lib/api-client');
  return {
    ...actual,
    inventoryApi: {
      mobileUnits: {
        get: jest.fn(),
        people: jest.fn(),
        openHandover: jest.fn(),
        cancelHandover: jest.fn(),
        openSupport: jest.fn(),
        openAway: jest.fn(),
        changeReturn: jest.fn(),
        endAbsence: jest.fn(),
        voidSupport: jest.fn(),
        resolveDifference: jest.fn(),
        closeWithout: jest.fn(),
      },
    },
  };
});

const units = inventoryApi.mobileUnits as jest.Mocked<typeof inventoryApi.mobileUnits>;
const onReceive = jest.fn();
const renderDetail = (canManage = true, canDeliver = false) =>
  render(
    <MobileUnitDetail
      unitId="unit-1"
      canManage={canManage}
      canDeliver={canDeliver}
      onBack={jest.fn()}
      onDeliver={jest.fn()}
      onReceive={onReceive}
    />,
  );

const counted = () => screen.getByRole('textbox', { name: 'Contado de Cable de ejemplo' });

async function openCount(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Cambiar integrantes' }));
  await user.click(await screen.findByRole('checkbox', { name: /Persona Nueva/ }));
  await user.click(screen.getByRole('button', { name: 'Revisar lo que hay' }));
}

describe('Cambios de una unidad móvil', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    units.people.mockResolvedValue(candidates);
  });

  it('sin permiso de unidades no ofrece cambiar integrantes ni apoyo', async () => {
    units.get.mockResolvedValue(countableUnit);
    renderDetail(false);

    await screen.findByRole('heading', { name: 'Unidad 01' });
    for (const name of ['Cambiar integrantes', 'Pedir apoyo', 'Recibir de vuelta']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: 'Marcar a un auxiliar fuera' })).toBeNull();
  });

  it('recibir de vuelta abre el traslado desde la unidad, sin permiso de unidades', async () => {
    const user = userEvent.setup();
    units.get.mockResolvedValue(countableUnit);
    renderDetail(false, true);

    await user.click(await screen.findByRole('button', { name: 'Recibir de vuelta' }));
    expect(onReceive).toHaveBeenCalledWith('unit-1');
  });

  it('cuenta todas las líneas y envía la versión con quienes quedan', async () => {
    const user = userEvent.setup();
    units.get.mockResolvedValue(countableUnit);
    units.openHandover.mockResolvedValue(handoverUnit);
    renderDetail();
    await openCount(user);

    await user.click(screen.getByRole('button', { name: 'Pedir confirmaciones' }));
    expect(screen.getByText(/Falta revisar 2 cosas/)).toBeInTheDocument();
    expect(units.openHandover).not.toHaveBeenCalled();

    await user.click(screen.getByRole('radio', { name: 'Está' }));
    await user.type(counted(), '11');
    expect(screen.getByText(/No puede ser más de lo que figura/)).toBeInTheDocument();
    await user.clear(counted());
    await user.type(counted(), '7,5');
    expect(screen.getByText('1 faltante')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Pedir confirmaciones' }));

    expect(units.openHandover).toHaveBeenCalledWith('unit-1', {
      leadUserId: 'user-lead',
      assistantUserIds: ['user-aux', 'user-new'],
      contentsVersion: 'version-1',
      assets: [{ serializedAssetId: 'asset-ont', present: true }],
      stock: [{ itemId: 'item-cable', lotId: null, condition: 'NEW', countedQuantity: 7.5 }],
    });
  });

  it('tras un 409 conserva lo contado en las líneas que no cambiaron', async () => {
    const user = userEvent.setup();
    units.get.mockResolvedValueOnce(countableUnit).mockResolvedValue({
      ...countableUnit,
      contentsVersion: 'version-2',
      contents: [countableUnit.contents[0]!, { ...countableUnit.contents[1]!, quantity: '8.00' }],
    });
    units.openHandover.mockRejectedValue(
      new ApiError(409, 'CONFLICT', 'Lo que hay en la unidad cambió mientras contabas.'),
    );
    renderDetail();
    await openCount(user);
    await user.click(screen.getByRole('radio', { name: 'Está' }));
    await user.type(counted(), '10');
    await user.click(screen.getByRole('button', { name: 'Pedir confirmaciones' }));

    expect(
      await screen.findByText('Lo que hay en la unidad cambió mientras contabas.'),
    ).toBeInTheDocument();
    await waitFor(() => expect(counted()).toHaveValue(''));
    expect(screen.getByRole('radio', { name: 'Está' })).toBeChecked();
    // El rechazo recibe el foco.
    expect(
      screen.getByText('Lo que hay en la unidad cambió mientras contabas.').closest('[tabindex]'),
    ).toHaveFocus();
  });

  it('nombra cada control, describe el paso y señala lo que falta revisar', async () => {
    const user = userEvent.setup();
    units.get.mockResolvedValue(countableUnit);
    renderDetail();
    await openCount(user);

    const heading = screen.getByRole('heading', { name: 'Cambiar integrantes' });
    expect(heading).toHaveFocus();
    expect(heading).toHaveAccessibleDescription('Paso 2: Revisar lo que hay');
    const presence = screen.getByRole('radiogroup');
    expect(presence).toHaveAccessibleName(/EJ-ONT/);
    expect(presence).toHaveAccessibleDescription('Sin revisar');
    expect(counted()).toHaveAccessibleName(/^Contado de /);
    expect(counted()).toHaveAccessibleDescription(/Esperado/);

    await user.click(screen.getByRole('button', { name: 'Pedir confirmaciones' }));

    expect(screen.getByRole('radio', { name: 'Está' })).toHaveFocus();
    expect(presence).toHaveAttribute('aria-invalid', 'true');
    expect(counted()).toHaveAccessibleDescription(/Escribe lo contado/);
    expect(screen.getByText(/Falta revisar 2 cosas/).closest('[role="alert"]')).toBeInTheDocument();
    expect(units.openHandover).not.toHaveBeenCalled();
  });

  it('sin quien sigue avisa de quién sale y de reasignar sus órdenes', async () => {
    const user = userEvent.setup();
    units.get.mockResolvedValue(countableUnit);
    renderDetail();
    await user.click(await screen.findByRole('button', { name: 'Cambiar integrantes' }));
    await user.click(await screen.findByRole('combobox', { name: /Responsable/ }));
    await user.click(screen.getByRole('option', { name: 'Persona Nueva' }));
    await user.click(screen.getByRole('checkbox', { name: /Persona Auxiliar/ }));

    expect(screen.getByText('Salen: Persona Responsable y Persona Auxiliar')).toBeInTheDocument();
    expect(screen.queryByText(/^Siguen/)).not.toBeInTheDocument();
    expect(
      screen.getByText(/Reasigna las órdenes de trabajo abiertas de Persona Responsable/),
    ).toBeInTheDocument();
  });

  it('quien entra a cargo no se cierra sin confirmar; los demás sí, con motivo', async () => {
    const user = userEvent.setup();
    units.get.mockResolvedValue(handoverUnit);
    units.closeWithout.mockResolvedValue(handoverUnit);
    renderDetail();
    await user.click(await screen.findByRole('button', { name: 'Ver relevo' }));

    expect(screen.getByText(/Quien entra a cargo debe confirmar/)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Cerrar sin su confirmación: Persona Nueva' }),
    ).not.toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: 'Cerrar sin su confirmación: Persona Auxiliar' }),
    );
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/datos de salud ni de clientes/)).toBeInTheDocument();
    await user.type(within(dialog).getByRole('textbox'), 'No volvió a la empresa');
    await user.click(within(dialog).getByRole('button', { name: 'Cerrar sin su confirmación' }));

    expect(units.closeWithout).toHaveBeenCalledWith('confirmation-user-aux', {
      reason: 'No volvió a la empresa',
    });
  });

  it('tras cerrar una confirmación el foco va al resultado y sigue el relevo', async () => {
    const user = userEvent.setup();
    units.get.mockResolvedValue(handoverUnit);
    units.closeWithout.mockResolvedValue(handoverUnit);
    renderDetail();
    await user.click(await screen.findByRole('button', { name: 'Ver relevo' }));
    await user.click(
      screen.getByRole('button', { name: 'Cerrar sin su confirmación: Persona Auxiliar' }),
    );
    const dialog = await screen.findByRole('alertdialog');
    await user.type(within(dialog).getByRole('textbox'), 'No volvió a la empresa');
    units.get.mockResolvedValue({ ...handoverUnit });
    await user.click(within(dialog).getByRole('button', { name: 'Cerrar sin su confirmación' }));

    const notice = await screen.findByText(/Quedó cerrado sin la confirmación de/);
    await waitFor(() => expect(notice.closest('[tabindex]')).toHaveFocus());
  });

  it('descarta el relevo con motivo', async () => {
    const user = userEvent.setup();
    units.get.mockResolvedValue(handoverUnit);
    units.cancelHandover.mockResolvedValue(countableUnit);
    renderDetail();
    await user.click(await screen.findByRole('button', { name: 'Ver relevo' }));
    await user.click(screen.getByRole('button', { name: 'Descartar relevo' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.type(within(dialog).getByRole('textbox'), 'Se contó mal el cable');
    await user.click(within(dialog).getByRole('button', { name: 'Descartar relevo' }));

    expect(units.cancelHandover).toHaveBeenCalledWith('unit-1', 'handover-1', {
      reason: 'Se contó mal el cable',
    });
  });

  it('al cerrarse el relevo vuelve al detalle', async () => {
    const user = userEvent.setup();
    units.get.mockResolvedValueOnce(handoverUnit).mockResolvedValue(countableUnit);
    units.cancelHandover.mockResolvedValue(countableUnit);
    renderDetail();
    await user.click(await screen.findByRole('button', { name: 'Ver relevo' }));
    await user.click(screen.getByRole('button', { name: 'Descartar relevo' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.type(within(dialog).getByRole('textbox'), 'Se contó mal el cable');
    await user.click(within(dialog).getByRole('button', { name: 'Descartar relevo' }));

    expect(await screen.findByRole('heading', { name: 'Unidad 01' })).toBeInTheDocument();
    expect(screen.getByText('Relevo descartado.')).toBeInTheDocument();
  });

  it('resuelve una diferencia y muestra el 403 a quien es parte', async () => {
    const user = userEvent.setup();
    units.get.mockResolvedValue(handoverUnit);
    units.resolveDifference.mockRejectedValue(
      new ApiError(403, 'FORBIDDEN', 'Debe decidirlo otra persona.'),
    );
    renderDetail();
    await user.click(await screen.findByRole('button', { name: 'Ver relevo' }));
    await user.click(screen.getByRole('button', { name: 'Resolver diferencia' }));
    await user.click(screen.getByRole('radio', { name: 'Se devolvió a bodega' }));
    await user.click(screen.getByRole('button', { name: 'Marcar como resuelta' }));

    expect(units.resolveDifference).toHaveBeenCalledWith('confirmation-user-lead', {
      note: 'Se devolvió a bodega',
    });
    expect(await screen.findByText('Debe decidirlo otra persona.')).toBeInTheDocument();
  });

  it('cierra con motivo o anula un apoyo sin confirmar', async () => {
    const user = userEvent.setup();
    units.get.mockResolvedValue(supportedUnit);
    units.voidSupport.mockResolvedValue(countableUnit);
    renderDetail();

    expect(
      await screen.findByRole('heading', {
        name: 'Inicio del apoyo de Persona Apoyo en Unidad 01',
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cerrar apoyo con motivo' })).toBeInTheDocument();
    // El cierre normal se pide cuando ya no falta nadie.
    expect(screen.queryByRole('button', { name: 'Cerrar apoyo de Persona Apoyo' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Anular apoyo' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.type(within(dialog).getByRole('textbox'), 'Se registró por error');
    await user.click(within(dialog).getByRole('button', { name: 'Anular apoyo' }));

    expect(units.voidSupport).toHaveBeenCalledWith('absence-1', {
      reason: 'Se registró por error',
    });
  });

  it('pide el cierre de un apoyo confirmado', async () => {
    const user = userEvent.setup();
    units.get.mockResolvedValue({
      ...supportedUnit,
      absences: [{ ...supportedUnit.absences![0]!, confirmations: [] }],
    });
    units.endAbsence.mockResolvedValue(countableUnit);
    renderDetail();

    await user.click(await screen.findByRole('button', { name: 'Cerrar apoyo de Persona Apoyo' }));
    await user.click(screen.getByRole('button', { name: 'Pedir confirmaciones' }));

    expect(units.endAbsence).toHaveBeenCalledWith('absence-1');
  });

  it('marca fuera a un auxiliar solo con la fecha, sin texto', async () => {
    const user = userEvent.setup();
    units.get.mockResolvedValue({
      ...countableUnit,
      team: {
        members: countableUnit.team!.members.map((member) => ({ ...member, away: null })),
        supporters: [],
      },
    });
    units.openAway.mockResolvedValue(countableUnit);
    renderDetail();

    await user.click(await screen.findByRole('button', { name: 'Marcar a un auxiliar fuera' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByRole('textbox')).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('combobox'));
    await user.click(screen.getByRole('option', { name: 'Persona Auxiliar' }));
    await user.type(within(dialog).getByLabelText(/Regreso previsto/), '2099-02-01');
    await user.click(within(dialog).getByRole('button', { name: 'Marcar fuera' }));

    expect(units.openAway).toHaveBeenCalledWith('unit-1', {
      userId: 'user-aux',
      expectedReturnOn: '2099-02-01',
    });
  });

  it('registra un apoyo y explica quién no puede', async () => {
    const user = userEvent.setup();
    units.get.mockResolvedValue(countableUnit);
    units.openSupport.mockResolvedValue(countableUnit);
    renderDetail();

    await user.click(await screen.findByRole('button', { name: 'Pedir apoyo' }));
    expect(await screen.findByRole('radio', { name: /Persona Auxiliar/ })).toBeDisabled();
    await user.click(screen.getByRole('radio', { name: /Persona Ocupada/ }));
    await user.type(screen.getByLabelText(/Regreso previsto/), '2099-02-01');
    await user.click(screen.getByRole('button', { name: 'Registrar apoyo' }));

    expect(units.openSupport).toHaveBeenCalledWith('unit-1', {
      userId: 'user-busy',
      expectedReturnOn: '2099-02-01',
    });
    expect(await screen.findByText('Apoyo registrado. Falta que confirmen.')).toBeInTheDocument();
  });

  it('muestra apoyos anulados y relevos en el historial', async () => {
    units.get.mockResolvedValue({
      ...countableUnit,
      absences: [
        {
          ...supportedUnit.absences![0]!,
          voidedAt: '2026-12-30T12:00:00.000Z',
          voidReason: 'Error de registro',
          confirmations: [],
        },
      ],
      handovers: [
        {
          ...handoverUnit.handovers![0]!,
          status: 'CANCELLED',
          cancelledAt: '2026-12-30T12:00:00.000Z',
          cancelReason: 'Conteo equivocado',
          confirmations: [],
        },
      ],
    });
    renderDetail();

    expect(await screen.findByText(/motivo: Error de registro/)).toBeInTheDocument();
    expect(screen.getByText(/motivo: Conteo equivocado/)).toBeInTheDocument();
  });

  it('al cerrar sin quien entra avisa que no quedará como integrante', async () => {
    render(
      <MobileUnitActionDialog
        unit={handoverUnit}
        action={{
          type: 'close-without',
          confirmationId: 'c-1',
          name: 'Persona Nueva',
          entering: true,
        }}
        onClose={jest.fn()}
        onDone={jest.fn()}
      />,
    );

    expect(await screen.findByRole('alertdialog')).toHaveTextContent(
      'No quedará como integrante de la unidad',
    );
  });
});
