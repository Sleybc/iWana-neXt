import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError, privacyApi } from '@/lib/api-client';
import { pressVeil } from '@/test-utils/layer-veil';
import { RequestForm } from './RequestForm';

jest.mock('@/lib/api-client', () => ({
  ApiError: class ApiError extends Error {
    constructor(
      public status?: number,
      public code?: string,
      message?: string,
    ) {
      super(message);
    }
  },
  privacyApi: { createRequest: jest.fn(), uploadEvidence: jest.fn() },
}));

const createRequest = privacyApi.createRequest as jest.Mock;

function renderForm() {
  const onClose = jest.fn();
  const onCreated = jest.fn();
  render(<RequestForm open onClose={onClose} onCreated={onCreated} />);
  return { onClose, onCreated };
}

describe('RequestForm', () => {
  beforeEach(() => createRequest.mockReset());

  it('sin cambios el velo cierra el panel', async () => {
    const { onClose } = renderForm();
    await screen.findByRole('dialog', { name: 'Radicar solicitud' });
    pressVeil();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('con un campo tocado el velo no cierra el panel y «Cancelar» pregunta antes de descartar', async () => {
    const { onClose } = renderForm();
    await screen.findByRole('dialog', { name: 'Radicar solicitud' });
    fireEvent.change(screen.getByLabelText('Nombre completo'), { target: { value: 'Ana Prueba' } });
    pressVeil();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    const question = await screen.findByRole('alertdialog', { name: '¿Salir sin guardar?' });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(within(question).getByRole('button', { name: 'Seguir editando' }));
    expect(screen.getByLabelText('Nombre completo')).toHaveValue('Ana Prueba');

    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Salir sin guardar' }));
    // La salida espera a que la guardia retire su entrada del historial.
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText('Nombre completo')).toHaveValue('');
  });

  const closers: [string, () => void][] = [
    ['la ×', () => fireEvent.click(screen.getByRole('button', { name: /^Cerrar/ }))],
    ['Escape', () => fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })],
  ];

  it.each(closers)('sin cambios, %s cierra el panel sin preguntar', async (_name, close) => {
    const { onClose } = renderForm();
    await screen.findByRole('dialog', { name: 'Radicar solicitud' });
    close();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it.each(closers)('con datos, %s pregunta y «Seguir editando» conserva', async (_name, close) => {
    const { onClose } = renderForm();
    await screen.findByRole('dialog', { name: 'Radicar solicitud' });
    fireEvent.change(screen.getByLabelText('Nombre completo'), { target: { value: 'Ana Prueba' } });
    close();
    const question = await screen.findByRole('alertdialog', { name: '¿Salir sin guardar?' });
    fireEvent.click(within(question).getByRole('button', { name: 'Seguir editando' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(screen.getByLabelText('Nombre completo')).toHaveValue('Ana Prueba');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('radica la solicitud con los campos del DS y avisa al terminar', async () => {
    const user = userEvent.setup();
    createRequest.mockResolvedValue({ request: { id: 'req-1' }, suspendedContractIds: [] });
    const { onCreated } = renderForm();
    await screen.findByRole('dialog', { name: 'Radicar solicitud' });

    await user.type(screen.getByLabelText('Nombre completo'), 'Ana Prueba');
    await user.type(screen.getByLabelText('Número de documento'), '1012345678');
    await user.type(screen.getByLabelText('Correo o dirección para responder'), 'ana@example.test');
    await user.click(screen.getByRole('button', { name: 'Registrar solicitud' }));

    await waitFor(() => expect(createRequest).toHaveBeenCalledTimes(1));
    expect(createRequest.mock.calls[0]![0]).toMatchObject({
      kind: 'CONSULTA',
      right: 'CONOCER',
      requesterName: 'Ana Prueba',
      requesterDocument: '1012345678',
      requesterContact: 'ana@example.test',
    });
    await waitFor(() =>
      expect(onCreated).toHaveBeenCalledWith('req-1', {
        submittedKind: 'CONSULTA',
        registeredKind: 'CONSULTA',
        suspendedContractCount: 0,
      }),
    );
  });

  it('muestra el error de validación como aviso del panel', async () => {
    const user = userEvent.setup();
    renderForm();
    await screen.findByRole('dialog', { name: 'Radicar solicitud' });
    await user.click(screen.getByRole('button', { name: 'Registrar solicitud' }));
    expect(
      await screen.findByText(
        'Completa el nombre, el documento y el medio de respuesta de la persona solicitante.',
      ),
    ).toBeInTheDocument();
    expect(createRequest).not.toHaveBeenCalled();
  });

  it('CA-UX-PRIV-42: selectores, campos y casillas del panel miden 44 px (lg)', async () => {
    const user = userEvent.setup();
    render(
      <RequestForm
        open
        onClose={jest.fn()}
        onCreated={jest.fn()}
        partyId="party-1"
        allowImpersonation
        contracts={[
          {
            id: 'contract-1',
            alias: 'Hogar 300',
            status: 'ACTIVE',
            planSnapshotJson: {},
          } as never,
        ]}
      />,
    );
    const dialog = await screen.findByRole('dialog', { name: 'Radicar solicitud' });

    // Casilla de confirmación de la ficha y campos de texto.
    const confirm = within(dialog).getByRole('checkbox', {
      name: /Confirmo que la solicitud corresponde/,
    });
    expect(confirm.parentElement).toHaveClass('size-11');
    for (const name of [
      'Nombre completo',
      'Número de documento',
      'Correo o dirección para responder',
    ]) {
      expect(within(dialog).getByLabelText(name)).toHaveClass('h-11');
    }
    const selects = within(dialog).getAllByRole('combobox');
    expect(selects.length).toBeGreaterThanOrEqual(5);
    selects.forEach((select) => expect(select).toHaveClass('h-11'));

    // «Finalidad que desea retirar» solo aparece con el derecho «Retirar una autorización».
    await user.click(within(dialog).getByRole('combobox', { name: 'Derecho de la persona' }));
    await user.click(await screen.findByRole('option', { name: 'Retirar una autorización' }));
    expect(
      within(dialog).getByRole('combobox', { name: 'Finalidad que desea retirar' }),
    ).toHaveClass('h-11');

    // La casilla de contratos en disputa solo aparece con «Reporte de suplantación».
    await user.click(within(dialog).getByRole('combobox', { name: 'Tipo de solicitud' }));
    await user.click(await screen.findByRole('option', { name: 'Reporte de suplantación' }));
    const contract = await within(dialog).findByRole('checkbox', { name: /Hogar 300/ });
    expect(contract.parentElement).toHaveClass('size-11');
  });
});

describe('RequestForm · número distinto al de la ficha', () => {
  const title = 'El número no es el de esta ficha';
  const body =
    'Si está mal digitado, corrígelo. Si lo registras así, no se podrán eliminar los datos ni retirar una autorización con esta solicitud.';
  const mismatch = () =>
    new ApiError(409, 'PRIVACY_REQUEST_DOCUMENT_MISMATCH', 'El número no coincide.');
  const created = { request: { id: 'req-1' }, suspendedContractIds: [] };

  beforeEach(() => createRequest.mockReset());

  type User = ReturnType<typeof userEvent.setup>;

  async function fill(user: User) {
    await screen.findByRole('dialog', { name: 'Radicar solicitud' });
    await user.type(screen.getByLabelText('Nombre completo'), 'Ana Prueba');
    await user.type(screen.getByLabelText('Número de documento'), '1012345678');
    await user.type(screen.getByLabelText('Correo o dirección para responder'), 'ana@example.test');
  }

  async function choose(user: User, field: string, option: string) {
    await user.click(screen.getByRole('combobox', { name: field }));
    await user.click(await screen.findByRole('option', { name: option }));
  }

  const submit = (user: User, name = 'Registrar solicitud') =>
    user.click(screen.getByRole('button', { name }));

  it('avisa con el foco, conserva lo escrito y no muestra el error genérico', async () => {
    createRequest.mockRejectedValue(mismatch());
    const user = userEvent.setup();
    renderForm();
    await fill(user);
    await submit(user);

    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(screen.getByText(body)).toBeInTheDocument();
    const notice = screen.getByText(title).closest('[role="status"]');
    expect(notice?.parentElement).toHaveFocus();
    expect(screen.queryByText('Revisa la solicitud')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Nombre completo')).toHaveValue('Ana Prueba');
    expect(screen.getByLabelText('Número de documento')).toHaveValue('1012345678');
    expect(screen.getByRole('button', { name: 'Registrar de todos modos' })).toBeEnabled();
    expect(createRequest.mock.calls[0]![0]).not.toHaveProperty('documentMismatchConfirmed');
  });

  it('«Registrar de todos modos» envía la confirmación', async () => {
    createRequest.mockRejectedValueOnce(mismatch()).mockResolvedValue(created);
    const user = userEvent.setup();
    const { onCreated } = renderForm();
    await fill(user);
    await submit(user);
    await screen.findByText(title);
    await submit(user, 'Registrar de todos modos');

    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    expect(createRequest.mock.calls[1]![0]).toHaveProperty('documentMismatchConfirmed', true);
    expect(screen.queryByText(title)).not.toBeInTheDocument();
  });

  it.each([
    ['el número', (user: User) => user.type(screen.getByLabelText('Número de documento'), '9')],
    [
      'el tipo de documento',
      (user: User) => choose(user, 'Tipo de documento', 'Cédula de extranjería'),
    ],
    [
      'la relación',
      (user: User) => choose(user, 'Relación de quien presenta la solicitud', 'Apoderado'),
    ],
  ])('al cambiar %s se retira y el siguiente envío va sin confirmación', async (_name, change) => {
    createRequest.mockRejectedValueOnce(mismatch()).mockResolvedValue(created);
    const user = userEvent.setup();
    renderForm();
    await fill(user);
    await submit(user);
    await screen.findByText(title);

    await change(user);
    expect(screen.queryByText(title)).not.toBeInTheDocument();
    await submit(user);
    await waitFor(() => expect(createRequest).toHaveBeenCalledTimes(2));
    expect(createRequest.mock.calls[1]![0]).not.toHaveProperty('documentMismatchConfirmed');
  });

  it('si el número cambia mientras se envía, no muestra un aviso sobre otro número', async () => {
    let reject: (error: Error) => void = () => undefined;
    createRequest.mockReturnValueOnce(new Promise((_resolve, fail) => (reject = fail)));
    const user = userEvent.setup();
    renderForm();
    await fill(user);
    await submit(user);
    await user.type(screen.getByLabelText('Número de documento'), '9');
    reject(mismatch());

    await screen.findByRole('button', { name: 'Registrar solicitud' });
    expect(screen.queryByText(title)).not.toBeInTheDocument();
  });

  it('al descartar el formulario se retira el aviso', async () => {
    createRequest.mockRejectedValueOnce(mismatch());
    const user = userEvent.setup();
    renderForm();
    await fill(user);
    await submit(user);
    await screen.findByText(title);
    await submit(user, 'Cancelar');
    await user.click(await screen.findByRole('button', { name: 'Salir sin guardar' }));

    await waitFor(() => expect(screen.queryByText(title)).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Registrar solicitud' })).toBeInTheDocument();
  });

  it('otro 409 sigue mostrando el error genérico', async () => {
    createRequest.mockRejectedValue(new ApiError(409, 'OTRO_CODIGO', 'Detalle interno.'));
    const user = userEvent.setup();
    renderForm();
    await fill(user);
    await submit(user);

    expect(
      await screen.findByText(
        'No fue posible registrar la solicitud. Revisa los datos e inténtalo de nuevo.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(title)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Registrar solicitud' })).toBeInTheDocument();
  });

  it('en un reporte de suplantación conserva los contratos elegidos', async () => {
    createRequest.mockRejectedValueOnce(mismatch()).mockResolvedValue(created);
    const contractId = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
    const user = userEvent.setup();
    render(
      <RequestForm
        open
        onClose={jest.fn()}
        onCreated={jest.fn()}
        partyId="11111111-1111-4111-8111-111111111111"
        allowImpersonation
        contracts={[
          { id: contractId, alias: 'Hogar 300', status: 'ACTIVE', planSnapshotJson: {} } as never,
        ]}
      />,
    );
    await fill(user);
    await user.click(
      screen.getByRole('checkbox', { name: /Confirmo que la solicitud corresponde/ }),
    );
    await choose(user, 'Tipo de solicitud', 'Reporte de suplantación');
    await choose(user, 'Método', 'Validación presencial del documento');
    await user.click(screen.getByRole('checkbox', { name: /Hogar 300/ }));
    await submit(user);
    await screen.findByText(title);
    expect(screen.getByRole('checkbox', { name: /Hogar 300/ })).toBeChecked();

    await submit(user, 'Registrar de todos modos');
    await waitFor(() => expect(createRequest).toHaveBeenCalledTimes(2));
    expect(createRequest.mock.calls[1]![0]).toMatchObject({
      documentMismatchConfirmed: true,
      disputedContractIds: [contractId],
    });
  });
});
