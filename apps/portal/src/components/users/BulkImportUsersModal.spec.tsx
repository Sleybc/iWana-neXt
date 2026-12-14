import type { ComponentProps } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { parse } from 'csv-parse/browser/esm/sync';
import { UserRole } from '@iwana/shared';
import type { AccessProfileView } from '@/lib/api-client';
import { BulkImportUsersModal } from './BulkImportUsersModal';

const bulkCreateMock = jest.fn();
const getBulkJobStatusMock = jest.fn();
const claimBulkJobResultMock = jest.fn();

jest.mock('csv-parse/browser/esm/sync', () => ({
  parse: jest.fn(() => []),
}));

jest.mock('@/lib/api-client', () => {
  class ApiError extends Error {
    status: number;
    constructor(message: string, status = 500) {
      super(message);
      this.status = status;
    }
  }

  return {
    ApiError,
    usersApi: {
      bulkCreate: (...args: unknown[]) => bulkCreateMock(...args),
      getBulkJobStatus: (...args: unknown[]) => getBulkJobStatusMock(...args),
      claimBulkJobResult: (...args: unknown[]) => claimBulkJobResultMock(...args),
    },
  };
});

/** El ApiError del mock de arriba (status como segundo argumento). */
function apiError(status: number): Error {
  const { ApiError } = jest.requireMock('@/lib/api-client') as {
    ApiError: new (message: string, status: number) => Error;
  };
  return new ApiError('Rechazado', status);
}

jest.mock('./bulk-import-job-storage', () => ({
  readActiveBulkJobId: jest.fn(() => null),
  writeActiveBulkJobId: jest.fn(),
}));

describe('BulkImportUsersModal (async Ola C)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('al reabrir un job completado reclama credenciales one-time', async () => {
    getBulkJobStatusMock.mockResolvedValue({
      jobId: 'job-1',
      status: 'completed',
      summary: { total: 1, succeeded: 1, failed: 0 },
      failed: [],
      credentialsClaimed: false,
    });
    claimBulkJobResultMock.mockResolvedValue({
      jobId: 'job-1',
      status: 'completed',
      summary: { total: 1, succeeded: 1, failed: 0 },
      succeeded: [
        {
          email: 'nuevo@empresa.com',
          firstName: 'Ada',
          lastName: 'Lovelace',
          role: UserRole.NOC,
          temporaryPassword: 'Temp-OneTime-1!',
          createdAt: '2026-07-22T12:00:00.000Z',
        },
      ],
      failed: [],
      credentialsClaimed: true,
    });

    const onSuccess = jest.fn();
    const onActiveJobChange = jest.fn();

    render(
      <BulkImportUsersModal
        isOpen
        onClose={jest.fn()}
        onSuccess={onSuccess}
        onActiveJobChange={onActiveJobChange}
        resumeJobId="job-1"
      />,
    );

    expect(screen.getByText('Importación en curso')).toBeInTheDocument();

    await act(async () => {
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(claimBulkJobResultMock).toHaveBeenCalledWith('job-1');
    });

    expect(await screen.findByText('Usuarios importados')).toBeInTheDocument();
    expect(screen.getByText('Temp-OneTime-1!')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Descargar credenciales/i })).toBeInTheDocument();
    expect(onSuccess).toHaveBeenCalled();
    expect(onActiveJobChange).toHaveBeenCalledWith(null);
  });

  it('muestra fallo total sin secretos y permite volver a intentar', async () => {
    getBulkJobStatusMock.mockResolvedValue({
      jobId: 'job-fail',
      status: 'completed',
      summary: { total: 1, succeeded: 0, failed: 1 },
      failed: [{ rowIndex: 2, email: 'dup@empresa.com', reason: 'El correo ya está registrado' }],
      credentialsClaimed: false,
    });

    render(
      <BulkImportUsersModal
        isOpen
        onClose={jest.fn()}
        onSuccess={jest.fn()}
        resumeJobId="job-fail"
      />,
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(await screen.findByText('No se importaron usuarios')).toBeInTheDocument();
    expect(screen.getByText('El correo ya está registrado')).toBeInTheDocument();
    expect(claimBulkJobResultMock).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Volver a intentar/i })).toBeInTheDocument();
  });

  it('si el resultado ya fue reclamado, no vuelve a pedir contraseñas', async () => {
    getBulkJobStatusMock.mockResolvedValue({
      jobId: 'job-claimed',
      status: 'completed',
      summary: { total: 2, succeeded: 2, failed: 0 },
      failed: [],
      credentialsClaimed: true,
    });

    render(
      <BulkImportUsersModal
        isOpen
        onClose={jest.fn()}
        onSuccess={jest.fn()}
        resumeJobId="job-claimed"
      />,
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(
      await screen.findByText(
        /Esta importación ya se completó. Las contraseñas temporales no están disponibles./i,
      ),
    ).toBeInTheDocument();
    expect(claimBulkJobResultMock).not.toHaveBeenCalled();
    expect(screen.queryByText(/temporaryPassword|Temp-/i)).not.toBeInTheDocument();
  });

  it('en error de polling muestra reintentar sin inventar éxito', async () => {
    getBulkJobStatusMock.mockRejectedValue(new Error('network'));

    render(
      <BulkImportUsersModal
        isOpen
        onClose={jest.fn()}
        onSuccess={jest.fn()}
        resumeJobId="job-net"
      />,
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(
      await screen.findByText('No pudimos consultar el estado. Reintentar.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Usuarios importados')).not.toBeInTheDocument();

    getBulkJobStatusMock.mockResolvedValue({
      jobId: 'job-net',
      status: 'active',
      summary: null,
      failed: [],
      credentialsClaimed: false,
    });

    fireEvent.click(screen.getByRole('button', { name: /^Reintentar$/i }));

    await waitFor(() => {
      expect(getBulkJobStatusMock).toHaveBeenCalledTimes(2);
    });
  });
});

/** Lee el contenido de un Blob con FileReader (jsdom 20 no implementa `Blob.text`). */
function readBlob(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

/** Captura los Blob que el modal descarga (jsdom no implementa `URL.createObjectURL`). */
function captureDownloads(): Blob[] {
  const blobs: Blob[] = [];
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: jest.fn((blob: Blob) => {
      blobs.push(blob);
      return 'blob:descarga';
    }),
  });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: jest.fn() });
  jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  return blobs;
}

const originalUuid = Object.getOwnPropertyDescriptor(globalThis.crypto, 'randomUUID');

describe('BulkImportUsersModal — estado, roles de empresa y despacho', () => {
  const profiles = [
    { id: 'p1', name: 'Técnico', baseRoleConstraint: UserRole.TECHNICIAN, isActive: true },
    { id: 'p2', name: 'Supervisor NOC', baseRoleConstraint: UserRole.NOC, isActive: true },
  ] as AccessProfileView[];

  beforeEach(() => {
    jest.clearAllMocks();
    // El archivo se lee de verdad: el mock de arriba solo evita parsear en las pruebas de polling.
    const actual = jest.requireActual<typeof import('csv-parse/browser/esm/sync')>(
      'csv-parse/browser/esm/sync',
    );
    (parse as jest.Mock).mockImplementation(actual.parse);
    // jsdom no expone crypto.randomUUID; la clave de idempotencia la necesita al importar.
    Object.defineProperty(globalThis.crypto, 'randomUUID', {
      configurable: true,
      value: () => '11111111-1111-4111-8111-111111111111',
    });
    bulkCreateMock.mockResolvedValue({ jobId: 'job-nuevo', status: 'queued' });
    getBulkJobStatusMock.mockResolvedValue({
      jobId: 'job-nuevo',
      status: 'active',
      summary: null,
      failed: [],
      credentialsClaimed: false,
    });
  });

  afterEach(() => {
    (parse as jest.Mock).mockImplementation(() => []);
    if (originalUuid) Object.defineProperty(globalThis.crypto, 'randomUUID', originalUuid);
    else Reflect.deleteProperty(globalThis.crypto, 'randomUUID');
    jest.restoreAllMocks();
  });

  async function subir(
    csv: string,
    props: Partial<ComponentProps<typeof BulkImportUsersModal>> = {},
  ) {
    const view = render(
      <BulkImportUsersModal
        isOpen
        onClose={jest.fn()}
        onSuccess={jest.fn()}
        availableProfiles={profiles}
        companyRolesAccess="assign"
        {...props}
      />,
    );
    const input = screen.getByLabelText('Seleccionar archivo CSV');
    await userEvent.upload(input, new File([csv], 'u.csv', { type: 'text/csv' }));
    return view;
  }

  const CSV =
    'Correo,Rol,Estado,Roles de empresa,Disponible para despacho operativo\n' +
    'a@b.test,Técnico de campo,Inactivo,Técnico,No\n' +
    'b@b.test,Técnico de campo,Activo,Inexistente,\n';

  it('permite abrir todos los errores de una fila del CSV', async () => {
    await subir('Correo,Rol,Estado\nno-es-correo,Rol inválido,Estado inválido\n');

    const trigger = await screen.findByRole('button', { name: 'Ver errores de la fila 2' });
    await userEvent.click(trigger);
    const notice = screen.getByRole('dialog', { name: 'Ver errores de la fila 2' });
    expect(within(notice).getAllByRole('listitem')).toHaveLength(3);
    expect(bulkCreateMock).not.toHaveBeenCalled();
  });

  it('muestra el aviso de «Activo» y el rol inexistente sin bloquear el envío', async () => {
    await subir(CSV);

    expect(await screen.findByText(/se crea pendiente/i)).toBeInTheDocument();
    expect(screen.getByText(/«Inexistente» no existe en esta empresa/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /importar 2/i })).toBeEnabled();
  });

  it('avisa que un administrador inactivo solo lo activa el soporte de plataforma', async () => {
    await subir(
      'Correo,Rol,Estado\n' +
        'adm@b.test,Administrador,Inactivo\n' +
        'adm2@b.test,Administrador,\n',
    );

    expect(await screen.findAllByText(/solo el soporte de plataforma/i)).toHaveLength(1);
  });

  it('muestra el estado y los roles de empresa que se asignarán', async () => {
    await subir(CSV);

    const filaA = (await screen.findByText('a@b.test')).closest('tr') as HTMLElement;
    expect(within(filaA).getByText('Inactivo')).toBeInTheDocument();
    expect(within(filaA).getByText('Técnico')).toBeInTheDocument();

    const filaB = screen.getByText('b@b.test').closest('tr') as HTMLElement;
    expect(within(filaB).getByText('Pendiente')).toBeInTheDocument();
  });

  it('resume las filas válidas, con aviso y con error', async () => {
    await subir(
      CSV +
        'c@b.test,Técnico de campo,,,Sí\n' +
        'd@b.test,Técnico de campo,Suspendido,,\n' +
        'e@b.test,Técnico de campo,,,Quizás\n',
    );

    expect(await screen.findByText('2 válidas · 1 con aviso · 2 con error')).toBeInTheDocument();
    expect(screen.getByText(/Estado no importable: "Suspendido"/)).toBeInTheDocument();
    expect(screen.getByText(/Disponible para despacho: use Sí o No/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /importar 3/i })).toBeEnabled();
  });

  it('avisa del rol ambiguo y asigna un rol de otra categoría base sin avisar', async () => {
    await subir(
      'Correo,Rol,Roles de empresa\n' +
        'a@b.test,Técnico de campo,Técnico; Supervisor NOC; Duplicado\n',
      {
        availableProfiles: [
          ...profiles,
          { id: 'p3', name: 'Duplicado', baseRoleConstraint: null, isActive: true },
          { id: 'p4', name: 'duplicado', baseRoleConstraint: null, isActive: true },
        ] as AccessProfileView[],
      },
    );

    expect(
      await screen.findByText(/«Duplicado» coincide con más de un rol de empresa/),
    ).toBeInTheDocument();
    // Texto de la regla anterior: la categoría base ya no impide asignar un rol de empresa.
    expect(screen.queryByText(/no es para el rol/)).not.toBeInTheDocument();
    expect(screen.getByText('0 válidas · 1 con aviso · 0 con error')).toBeInTheDocument();

    await userEvent.click(await screen.findByRole('button', { name: /importar 1/i }));
    await waitFor(() => expect(bulkCreateMock).toHaveBeenCalled());
    // «Supervisor NOC» es de otra categoría y va en el envío; «Duplicado», ambiguo, se omite.
    expect(bulkCreateMock.mock.calls[0]?.[0]).toEqual([
      expect.objectContaining({ email: 'a@b.test', accessProfileIds: ['p1', 'p2'] }),
    ]);
  });

  it('envía status, accessProfileIds e isOperationalResource', async () => {
    await subir(CSV);
    await userEvent.click(await screen.findByRole('button', { name: /importar 2/i }));
    expect(await screen.findByText('Importación en curso')).toBeInTheDocument();

    expect(bulkCreateMock).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          email: 'a@b.test',
          status: 'INACTIVE',
          accessProfileIds: ['p1'],
          isOperationalResource: false,
        }),
        expect.anything(),
      ],
      expect.anything(),
    );
    const segunda = (bulkCreateMock.mock.calls[0]?.[0] as Array<Record<string, unknown>>)[1];
    expect(segunda).toEqual({ email: 'b@b.test', role: UserRole.TECHNICIAN });
  });

  it('sin permiso para asignar no envía roles y lo avisa', async () => {
    await subir(CSV, { companyRolesAccess: 'no-assign' });

    expect(
      await screen.findByText(
        'Los roles de empresa no se importan: no tienes permiso para asignarlos.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/«Inexistente» no existe/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /importar 2/i }));
    expect(await screen.findByText('Importación en curso')).toBeInTheDocument();
    const enviadas = bulkCreateMock.mock.calls[0]?.[0] as Array<Record<string, unknown>>;
    expect(enviadas.some((dto) => 'accessProfileIds' in dto)).toBe(false);
    expect(enviadas[0]).toEqual(expect.objectContaining({ status: 'INACTIVE' }));
  });

  it('sin permiso para ver los roles de empresa lo avisa', async () => {
    await subir(CSV, { companyRolesAccess: 'no-read' });

    expect(
      await screen.findByText(
        'Los roles de empresa no se importan: no tienes permiso para verlos.',
      ),
    ).toBeInTheDocument();
  });

  it('sin columna de roles no muestra el aviso de permisos', async () => {
    await subir('Correo,Rol\n' + 'a@b.test,Técnico de campo\n', { companyRolesAccess: 'no-read' });

    expect(await screen.findByText('a@b.test')).toBeInTheDocument();
    expect(screen.queryByText(/Los roles de empresa no se importan/)).not.toBeInTheDocument();
  });

  it('mientras cargan los roles de empresa no traduce ni deja importar, y al llegar actualiza la vista', async () => {
    const view = await subir(CSV, { companyRolesAccess: 'loading', availableProfiles: [] });

    expect(await screen.findByText('Cargando los roles de empresa…')).toBeInTheDocument();
    expect(screen.queryByText(/no existe en esta empresa/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /importar 2/i })).toBeDisabled();

    view.rerender(
      <BulkImportUsersModal
        isOpen
        onClose={jest.fn()}
        onSuccess={jest.fn()}
        availableProfiles={profiles}
        companyRolesAccess="assign"
      />,
    );

    expect(screen.queryByText('Cargando los roles de empresa…')).not.toBeInTheDocument();
    const filaA = screen.getByText('a@b.test').closest('tr') as HTMLElement;
    expect(within(filaA).getByText('Técnico')).toBeInTheDocument();
    expect(screen.getByText(/«Inexistente» no existe en esta empresa/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /importar 2/i })).toBeEnabled();
  });

  it('sin columna de roles, la carga de los roles de empresa no bloquea la importación', async () => {
    await subir('Correo,Rol\n' + 'a@b.test,Técnico de campo\n', {
      companyRolesAccess: 'loading',
      availableProfiles: [],
    });

    expect(await screen.findByText('a@b.test')).toBeInTheDocument();
    expect(screen.queryByText('Cargando los roles de empresa…')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /importar 1/i })).toBeEnabled();
  });

  it('si los roles de empresa no cargaron, lo avisa y no envía ninguno', async () => {
    await subir(CSV, { companyRolesAccess: 'unavailable', availableProfiles: [] });

    expect(
      await screen.findByText('No se pudieron cargar los roles de empresa: no se importarán.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/no existe en esta empresa/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /importar 2/i }));
    expect(await screen.findByText('Importación en curso')).toBeInTheDocument();
    const enviadas = bulkCreateMock.mock.calls[0]?.[0] as Array<Record<string, unknown>>;
    expect(enviadas.some((dto) => 'accessProfileIds' in dto)).toBe(false);
  });

  it('un 403 al enviar roles de empresa explica el permiso que falta', async () => {
    bulkCreateMock.mockRejectedValueOnce(apiError(403));
    await subir(CSV);
    await userEvent.click(await screen.findByRole('button', { name: /importar 2/i }));

    expect(
      await screen.findByText(
        'No tienes permiso para asignar roles de empresa. Quita la columna «Roles de empresa» del archivo o pide el permiso.',
      ),
    ).toBeInTheDocument();
  });

  it('un 403 sin roles de empresa conserva el mensaje general', async () => {
    bulkCreateMock.mockRejectedValueOnce(apiError(403));
    await subir('Correo,Rol\n' + 'a@b.test,Técnico de campo\n');
    await userEvent.click(await screen.findByRole('button', { name: /importar 1/i }));

    expect(
      await screen.findByText(
        'No pudimos iniciar la importación. Intenta de nuevo en unos minutos.',
      ),
    ).toBeInTheDocument();
  });

  it('la plantilla incluye las columnas de estado, roles de empresa y despacho', async () => {
    const blobs = captureDownloads();
    render(<BulkImportUsersModal isOpen onClose={jest.fn()} onSuccess={jest.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: /Descargar plantilla CSV/i }));

    const [encabezados, ejemplo] = (await readBlob(blobs[0]!)).split('\n');
    expect(encabezados).toBe(
      'email,role,firstName,lastName,phone,jobTitle,documentType,documentNumber,status,companyRoles,isOperationalResource',
    );
    expect(ejemplo?.split(',')).toHaveLength(11);
  });
});

describe('BulkImportUsersModal — credenciales con usuarios inactivos', () => {
  const ACTIVO_CON_AVISO = {
    email: 'pendiente@empresa.com',
    firstName: null,
    lastName: null,
    role: UserRole.TECHNICIAN,
    status: 'PENDING_VERIFICATION' as const,
    warning: 'Creado sin los roles de empresa: uno ya no existe',
    temporaryPassword: 'Temp-Pendiente-1!',
    createdAt: '2026-11-28T12:00:00.000Z',
  };
  const INACTIVO = {
    email: 'inactivo@empresa.com',
    firstName: null,
    lastName: null,
    role: UserRole.TECHNICIAN,
    status: 'INACTIVE' as const,
    createdAt: '2026-11-28T12:00:00.000Z',
  };
  const INACTIVO_CON_AVISO = {
    ...INACTIVO,
    email: 'inactivo2@empresa.com',
    warning: 'Creado sin los roles de empresa: uno no es para su rol',
  };

  async function reanudarCon(succeeded: Array<Record<string, unknown>>, onClose = jest.fn()) {
    const summary = { total: succeeded.length, succeeded: succeeded.length, failed: 0 };
    getBulkJobStatusMock.mockResolvedValue({
      jobId: 'job-inactivos',
      status: 'completed',
      summary,
      failed: [],
      credentialsClaimed: false,
    });
    claimBulkJobResultMock.mockResolvedValue({
      jobId: 'job-inactivos',
      status: 'completed',
      summary,
      succeeded,
      failed: [],
      credentialsClaimed: true,
    });
    // El reclamo encadena dos promesas (estado y resultado): se resuelven dentro de act.
    await act(async () => {
      render(
        <BulkImportUsersModal
          isOpen
          onClose={onClose}
          onSuccess={jest.fn()}
          resumeJobId="job-inactivos"
        />,
      );
    });
    return onClose;
  }

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('lista solo las filas con contraseña y cuenta aparte las inactivas', async () => {
    await reanudarCon([ACTIVO_CON_AVISO, INACTIVO, INACTIVO_CON_AVISO]);

    expect(await screen.findByText('Credenciales temporales (1)')).toBeInTheDocument();
    const tabla = screen.getByRole('table', { name: 'Credenciales temporales' });
    expect(within(tabla).getByText('pendiente@empresa.com')).toBeInTheDocument();
    expect(within(tabla).queryByText('inactivo@empresa.com')).not.toBeInTheDocument();
    expect(within(tabla).queryByText('inactivo2@empresa.com')).not.toBeInTheDocument();
    expect(within(tabla).getAllByRole('row')).toHaveLength(2);

    expect(
      screen.getByText(
        '2 usuarios se crearon inactivos y no tienen contraseña: para activarlos, cambia su estado y usa “Restablecer contraseña”.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Se crearon 3 usuarios; 1 tiene contraseña temporal. Guárdala ahora; no podrás verla de nuevo.',
      ),
    ).toBeInTheDocument();
  });

  it('muestra cada aviso junto al correo de su fila', async () => {
    await reanudarCon([ACTIVO_CON_AVISO, INACTIVO, INACTIVO_CON_AVISO]);

    const tabla = await screen.findByRole('table', { name: 'Credenciales temporales' });
    const filaConAviso = within(tabla)
      .getByText('pendiente@empresa.com')
      .closest('tr') as HTMLElement;
    expect(within(filaConAviso).getByText(ACTIVO_CON_AVISO.warning)).toBeInTheDocument();

    const avisosInactivos = screen.getByRole('list', { name: 'Usuarios inactivos con aviso' });
    const item = within(avisosInactivos)
      .getByText('inactivo2@empresa.com')
      .closest('li') as HTMLElement;
    expect(within(item).getByText(INACTIVO_CON_AVISO.warning)).toBeInTheDocument();
    expect(within(avisosInactivos).queryByText('inactivo@empresa.com')).not.toBeInTheDocument();
  });

  it('la descarga y la copia excluyen las filas sin contraseña', async () => {
    const blobs = captureDownloads();
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    await reanudarCon([ACTIVO_CON_AVISO, INACTIVO]);

    fireEvent.click(await screen.findByRole('button', { name: /Descargar credenciales/i }));
    const csv = await readBlob(blobs[0]!);
    expect(csv).toBe(
      'email,role,temporaryPassword\npendiente@empresa.com,Técnico de campo,Temp-Pendiente-1!',
    );

    fireEvent.click(screen.getByRole('button', { name: /Copiar todas/i }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText).toHaveBeenCalledWith(
      'pendiente@empresa.com\tTemp-Pendiente-1!\tTécnico de campo',
    );
  });

  it('si todas las filas son inactivas no muestra contraseñas ni pide confirmar al cerrar', async () => {
    const onClose = await reanudarCon([INACTIVO, INACTIVO_CON_AVISO]);

    expect(
      await screen.findByText(
        '2 usuarios se crearon inactivos y no tienen contraseña: para activarlos, cambia su estado y usa “Restablecer contraseña”.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Se crearon 2 usuarios.')).toBeInTheDocument();
    expect(screen.queryByText(/Credenciales temporales/)).not.toBeInTheDocument();
    expect(screen.queryByText('Entrega única')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Descargar credenciales/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(INACTIVO_CON_AVISO.warning)).toBeInTheDocument();

    // El padre cierra el modal con onClose; aquí sigue abierto y reanudaría el job: se congela.
    getBulkJobStatusMock.mockReturnValue(new Promise(() => undefined));
    fireEvent.click(screen.getByRole('button', { name: 'Entendido' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/¿Ya guardaste las contraseñas temporales?/)).not.toBeInTheDocument();
  });

  it('una fila pendiente sin contraseña no cuenta como inactiva y se lista con su nota', async () => {
    const blobs = captureDownloads();
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const SIN_CLAVE = {
      ...ACTIVO_CON_AVISO,
      email: 'sinclave@empresa.com',
      warning: undefined,
      temporaryPassword: '',
    };
    const SIN_CLAVE_AUSENTE = {
      email: 'sinclave2@empresa.com',
      firstName: null,
      lastName: null,
      role: UserRole.TECHNICIAN,
      status: 'PENDING_VERIFICATION' as const,
      createdAt: '2026-11-28T12:00:00.000Z',
    };
    await reanudarCon([ACTIVO_CON_AVISO, SIN_CLAVE, SIN_CLAVE_AUSENTE, INACTIVO]);

    expect(
      await screen.findByText(
        '1 usuario se creó inactivo y no tiene contraseña: para activarlo, cambia su estado y usa “Restablecer contraseña”.',
      ),
    ).toBeInTheDocument();
    const tabla = screen.getByRole('table', { name: 'Credenciales temporales' });
    for (const email of ['sinclave@empresa.com', 'sinclave2@empresa.com']) {
      const fila = within(tabla).getByText(email).closest('tr') as HTMLElement;
      expect(
        within(fila).getByText('Contraseña no disponible: usa “Restablecer contraseña”'),
      ).toBeInTheDocument();
      expect(within(fila).queryByRole('button', { name: /Copiar/ })).not.toBeInTheDocument();
    }
    expect(within(tabla).queryByText('inactivo@empresa.com')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Descargar credenciales/i }));
    expect(await readBlob(blobs[0]!)).toBe(
      'email,role,temporaryPassword\npendiente@empresa.com,Técnico de campo,Temp-Pendiente-1!',
    );
    fireEvent.click(screen.getByRole('button', { name: /Copiar todas/i }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText).toHaveBeenCalledWith(
      'pendiente@empresa.com\tTemp-Pendiente-1!\tTécnico de campo',
    );
  });

  it('una fila inactiva se reconoce por su estado aunque traiga contraseña', async () => {
    await reanudarCon([ACTIVO_CON_AVISO, { ...INACTIVO, temporaryPassword: 'No-Debe-Verse-1!' }]);

    expect(
      await screen.findByText(
        '1 usuario se creó inactivo y no tiene contraseña: para activarlo, cambia su estado y usa “Restablecer contraseña”.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText('No-Debe-Verse-1!')).not.toBeInTheDocument();
    expect(screen.getByText('Credenciales temporales (1)')).toBeInTheDocument();
  });

  it('un solo usuario inactivo usa el singular', async () => {
    await reanudarCon([ACTIVO_CON_AVISO, INACTIVO]);

    expect(
      await screen.findByText(
        '1 usuario se creó inactivo y no tiene contraseña: para activarlo, cambia su estado y usa “Restablecer contraseña”.',
      ),
    ).toBeInTheDocument();
  });
});

describe('BulkImportUsersModal — diálogo del DS', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('«Seleccionar archivo» es un botón que abre el selector de archivos', async () => {
    render(<BulkImportUsersModal isOpen onClose={jest.fn()} onSuccess={jest.fn()} />);
    const input = screen.getByLabelText('Seleccionar archivo CSV');
    const click = jest.spyOn(input, 'click');

    await userEvent.click(screen.getByRole('button', { name: 'Seleccionar archivo' }));

    expect(click).toHaveBeenCalledTimes(1);
  });

  it('la × del encabezado se llama «Cerrar {título}» y cierra sin archivo cargado', async () => {
    const onClose = jest.fn();
    render(<BulkImportUsersModal isOpen onClose={onClose} onSuccess={jest.fn()} />);

    await userEvent.click(
      screen.getByRole('button', { name: 'Cerrar Importar usuarios desde CSV' }),
    );

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('la vista previa es una tabla con nombre y el pie ofrece cancelar e importar', async () => {
    const actual = jest.requireActual<typeof import('csv-parse/browser/esm/sync')>(
      'csv-parse/browser/esm/sync',
    );
    (parse as jest.Mock).mockImplementation(actual.parse);
    render(<BulkImportUsersModal isOpen onClose={jest.fn()} onSuccess={jest.fn()} />);
    await userEvent.upload(
      screen.getByLabelText('Seleccionar archivo CSV'),
      new File(['email,role\na@b.test,Técnico de campo\n'], 'u.csv', { type: 'text/csv' }),
    );

    const tabla = await screen.findByRole('table', { name: 'Vista previa de la importación' });
    expect(within(tabla).getByText('a@b.test')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeEnabled();

    await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(screen.getByRole('button', { name: 'Seleccionar archivo' })).toBeInTheDocument();
    (parse as jest.Mock).mockImplementation(() => []);
  });

  it('en curso muestra el avance medible cuando el trabajo informa su resumen', async () => {
    getBulkJobStatusMock.mockResolvedValue({
      jobId: 'job-p',
      status: 'active',
      summary: { total: 4, succeeded: 1, failed: 0 },
      failed: [],
      credentialsClaimed: false,
    });
    render(
      <BulkImportUsersModal isOpen onClose={jest.fn()} onSuccess={jest.fn()} resumeJobId="job-p" />,
    );

    expect(await screen.findByText(/Procesando lote · 1 de 4/)).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Avance de la importación' })).toHaveValue(25);
  });
});
