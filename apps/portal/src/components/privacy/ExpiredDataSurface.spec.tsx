import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ToastRegion } from '@iwana/ui';
import {
  AccessPermissionKey,
  type RetentionCase,
  type RetentionCaseList,
  type RetentionCaseType,
} from '@iwana/shared';
import { usePermissions } from '@/components/access-control/permissions-context';
import { ApiError, privacyApi } from '@/lib/api-client';
import { ExpiredDataSurface } from './ExpiredDataSurface';
import { PrivacyWorkspace } from './PrivacyWorkspace';

const mockSearch = new URLSearchParams();
const mockReplace = jest.fn();

function setSearch(query: string) {
  for (const key of [...mockSearch.keys()]) mockSearch.delete(key);
  for (const [key, value] of new URLSearchParams(query)) mockSearch.append(key, value);
}

jest.mock('next/navigation', () => ({
  usePathname: () => '/dashboard/privacy',
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () => (router ??= { replace: mockReplace });
  })(),
  useSearchParams: () => mockSearch,
}));
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: jest.fn(),
}));
jest.mock('@/components/auth/AuthProvider', () => {
  const auth = { user: { id: 'user-test' }, isLoading: false };
  return { useAuth: () => auth };
});
jest.mock('@/lib/api-client', () => ({
  ApiError: class ApiError extends Error {
    constructor(
      public readonly status: number,
      public readonly code: string,
      message: string,
      public readonly details?: unknown,
    ) {
      super(message);
    }
  },
  privacyApi: {
    listRetentionCases: jest.fn(),
    anonymizeRetentionCase: jest.fn(),
    listRequests: jest.fn(),
    listLegalTexts: jest.fn(),
    listPurposes: jest.fn(),
  },
}));

const api = privacyApi as jest.Mocked<typeof privacyApi>;
const mockPermissions = usePermissions as jest.MockedFunction<typeof usePermissions>;

function grant(...keys: AccessPermissionKey[]) {
  mockPermissions.mockReturnValue({
    status: 'ready',
    effectivePermissions: new Set(keys),
    hasPermission: (key) => keys.includes(key),
    hasAnyPermission: (list) => list.some((key) => keys.includes(key)),
    retry: jest.fn(),
  });
}

const ALL = [
  AccessPermissionKey.PRIVACY_READ,
  AccessPermissionKey.PRIVACY_MANAGE,
  AccessPermissionKey.CRM_SUBSCRIBERS_READ,
  AccessPermissionKey.CRM_EXPEDIENTES_READ,
];

function retentionCase(
  type: RetentionCaseType,
  overrides: Partial<RetentionCase> = {},
): RetentionCase {
  const digit = { TITULAR: '1', PROSPECT: '2', REQUEST: '3' }[type];
  const uuid = (tail: string) => `${digit.repeat(8)}-1111-4111-8111-1111111111${tail}`;
  return {
    id: uuid('01'),
    type,
    targetId: uuid('02'),
    requestId: type === 'PROSPECT' ? null : type === 'REQUEST' ? uuid('02') : uuid('03'),
    subscriberId: type === 'TITULAR' ? uuid('04') : null,
    eligibleOn: '2026-01-15',
    listedAt: '2026-01-16T15:00:00.000Z',
    status: 'PENDING',
    reviewReason: null,
    transferUnclassified: false,
    ...overrides,
  };
}

function listOf(
  items: RetentionCase[],
  overrides: Partial<RetentionCaseList> = {},
): RetentionCaseList {
  return {
    items,
    page: 1,
    limit: 20,
    total: items.length,
    counts: { pending: items.length, review: 0, unclassifiedTransfers: 0 },
    dailyReview: { state: 'IDLE', lastRunAt: '2026-01-16T10:00:00.000Z' },
    ...overrides,
  };
}

const titular = retentionCase('TITULAR');
const prospect = retentionCase('PROSPECT');
const request = retentionCase('REQUEST');

function renderSurface(canManage = true) {
  return render(
    <>
      <ExpiredDataSurface canManage={canManage} />
      <ToastRegion />
    </>,
  );
}

async function openDialog(name: string) {
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name }));
  return { user, dialog: await screen.findByRole('alertdialog') };
}

async function fillAndSubmit(
  user: ReturnType<typeof userEvent.setup>,
  dialog: HTMLElement,
  confirm = 'Anonimizar titular',
) {
  await user.click(
    within(dialog).getByRole('radio', { name: /Se cumplió el plazo y no hay otra razón/ }),
  );
  await user.click(
    within(dialog).getByRole('checkbox', { name: 'Entiendo que no se puede deshacer' }),
  );
  await user.click(within(dialog).getByRole('button', { name: confirm }));
}

beforeEach(() => {
  jest.clearAllMocks();
  setSearch('view=expired');
  grant(...ALL);
  api.listRetentionCases.mockResolvedValue(listOf([titular, prospect, request]));
});

describe('CA-04: secciones, columnas, enlaces y estado en la URL', () => {
  it('muestra la pestaña después de «Solicitudes», también con solo lectura', async () => {
    grant(AccessPermissionKey.PRIVACY_READ);
    render(<PrivacyWorkspace />);

    await screen.findByRole('table');
    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(3);
    ['Solicitudes', 'Datos vencidos', 'Textos legales'].forEach((name, index) =>
      expect(tabs[index]).toHaveAccessibleName(name),
    );
    expect(screen.getByRole('tab', { name: 'Datos vencidos' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('pinta las columnas, referencias y enlaces de «Por decidir»', async () => {
    renderSurface();

    const table = await screen.findByRole('table', { name: 'Datos vencidos: por decidir' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((th) => th.textContent),
    ).toEqual(['Tipo', 'Referencia', 'Plazo cumplido al', 'Acciones']);
    expect(screen.getByRole('radio', { name: 'Por decidir (3)' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'En revisión (0)' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Abrir ficha del titular 11111111' })).toHaveAttribute(
      'href',
      `/dashboard/crm/subscribers/${titular.subscriberId}`,
    );
    expect(screen.getByRole('link', { name: 'Abrir oportunidad 22222222' })).toHaveAttribute(
      'href',
      `/dashboard/crm/expedientes/${prospect.targetId}`,
    );
    expect(screen.getByRole('link', { name: 'Abrir solicitud 33333333' })).toHaveAttribute(
      'href',
      `/dashboard/privacy?requestId=${request.requestId}`,
    );
    expect(
      screen.getByRole('button', { name: 'Eliminar datos de la solicitud 33333333' }),
    ).toHaveTextContent('Eliminar datos');
    expect(api.listRetentionCases).toHaveBeenCalledWith({
      section: 'pending',
      page: 1,
      limit: 20,
    });
  });

  it('sin acceso al destino enlaza la solicitud o no muestra enlace', async () => {
    grant(AccessPermissionKey.PRIVACY_READ, AccessPermissionKey.PRIVACY_MANAGE);
    renderSurface();

    expect(
      await screen.findByRole('link', { name: 'Abrir solicitud del titular 11111111' }),
    ).toHaveAttribute('href', `/dashboard/privacy?requestId=${titular.requestId}`);
    expect(screen.queryByRole('link', { name: /oportunidad/ })).not.toBeInTheDocument();
  });

  it('en revisión muestra motivo, intento fallido y solo «Reintentar» en los fallidos', async () => {
    setSearch('view=expired&section=review&type=TITULAR&page=2');
    api.listRetentionCases.mockResolvedValue(
      listOf(
        [
          retentionCase('TITULAR', { status: 'FAILED', reviewReason: 'PARTICIPANT_ERROR' }),
          retentionCase('PROSPECT', {
            status: 'ATTENTION_REQUIRED',
            reviewReason: 'PQR_RETENTION',
          }),
        ],
        { total: 22, page: 2 },
      ),
    );
    renderSurface();

    const table = await screen.findByRole('table');
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((th) => th.textContent),
    ).toEqual(['Tipo', 'Referencia', 'En la lista desde', 'Motivo de revisión', 'Acciones']);
    expect(screen.getByText('Intento fallido')).toBeInTheDocument();
    expect(screen.getByText(/Tiene una PQR pendiente/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reintentar titular 11111111' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Anonimizar/ })).not.toBeInTheDocument();
    expect(api.listRetentionCases).toHaveBeenCalledWith({
      section: 'review',
      type: 'TITULAR',
      page: 2,
      limit: 20,
    });
  });

  it('escribe sección y filtro en la URL y vuelve a la página 1', async () => {
    setSearch('view=expired&page=2');
    api.listRetentionCases.mockResolvedValue(listOf([titular], { total: 21, page: 2 }));
    renderSurface();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('radio', { name: /En revisión/ }));
    expect(mockReplace).toHaveBeenLastCalledWith('/dashboard/privacy?view=expired&section=review', {
      scroll: false,
    });
    await user.click(screen.getByRole('combobox', { name: 'Tipo' }));
    await user.click(screen.getByRole('option', { name: 'Oportunidades' }));
    expect(mockReplace).toHaveBeenLastCalledWith('/dashboard/privacy?view=expired&type=PROSPECT', {
      scroll: false,
    });
    await user.click(screen.getByRole('button', { name: 'Página anterior' }));
    expect(mockReplace).toHaveBeenLastCalledWith('/dashboard/privacy?view=expired', {
      scroll: false,
    });
  });

  it('una página que quedó vacía retrocede a la anterior', async () => {
    setSearch('view=expired&page=2');
    api.listRetentionCases.mockResolvedValue(listOf([], { total: 20, page: 2 }));
    renderSurface();

    await waitFor(() =>
      expect(mockReplace).toHaveBeenCalledWith('/dashboard/privacy?view=expired', {
        scroll: false,
      }),
    );
  });
});

describe('CA-06: estados y avisos', () => {
  it('carga con esqueleto anunciado', () => {
    api.listRetentionCases.mockReturnValue(new Promise(() => undefined));
    renderSurface();
    expect(screen.getByText('Cargando datos vencidos')).toBeInTheDocument();
  });

  it.each([
    [
      'view=expired',
      'No hay datos por decidir. Cuando un plazo se cumpla, el caso aparecerá aquí después de la revisión diaria.',
    ],
    ['view=expired&section=review', 'No hay casos en revisión.'],
    ['view=expired&type=REQUEST', 'No hay casos de este tipo'],
  ])('vacío con %s', async (query, message) => {
    setSearch(query);
    api.listRetentionCases.mockResolvedValue(listOf([]));
    renderSurface();

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(Boolean(screen.queryByRole('button', { name: 'Quitar filtro' }))).toBe(
      query.includes('type='),
    );
  });

  it('error de carga sin el texto del servidor, con «Reintentar»', async () => {
    api.listRetentionCases.mockRejectedValueOnce(new ApiError(500, 'UNKNOWN', 'detalle interno'));
    renderSurface();
    const user = userEvent.setup();

    expect(await screen.findByText('No fue posible cargar los datos vencidos')).toBeInTheDocument();
    expect(screen.queryByText('detalle interno')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('table')).toBeInTheDocument();
  });

  it('solo lectura: aviso y sin botones de acción', async () => {
    grant(AccessPermissionKey.PRIVACY_READ);
    renderSurface(false);

    expect(
      await screen.findByText(
        'Puedes consultar los casos. Para decidirlos se necesita el permiso de gestión de privacidad.',
      ),
    ).toBeInTheDocument();
    await screen.findByRole('table');
    expect(
      screen.queryByRole('button', { name: /^(Anonimizar|Eliminar datos|Reintentar)/ }),
    ).not.toBeInTheDocument();
  });

  it('revisión en curso: acciones deshabilitadas con descripción y «Actualizar»', async () => {
    api.listRetentionCases.mockResolvedValue(
      listOf([titular], { dailyReview: { state: 'RUNNING', lastRunAt: null } }),
    );
    renderSurface();
    const user = userEvent.setup();

    const action = await screen.findByRole('button', { name: 'Anonimizar titular 11111111' });
    expect(action).toBeDisabled();
    expect(action).toHaveAccessibleDescription(
      'La revisión diaria está en ejecución. Podrás decidir cuando termine.',
    );
    await user.click(screen.getByRole('button', { name: 'Actualizar' }));
    expect(api.listRetentionCases).toHaveBeenCalledTimes(2);
  });

  it('revisión fallida, sin registro y traslados sin clasificar', async () => {
    api.listRetentionCases.mockResolvedValue(
      listOf([retentionCase('REQUEST', { transferUnclassified: true })], {
        counts: { pending: 1, review: 0, unclassifiedTransfers: 2 },
        dailyReview: { state: 'FAILED', lastRunAt: '2026-01-16T10:00:00.000Z' },
      }),
    );
    const view = renderSurface();
    const user = userEvent.setup();

    expect(
      await screen.findByText(
        'La última revisión diaria no terminó. La lista puede estar desactualizada.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/Última revisión diaria: /)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Eliminar datos/ })).toBeEnabled();
    expect(screen.getByText('Traslado sin clasificar')).toBeInTheDocument();
    expect(screen.getByText(/2 solicitudes tienen un traslado sin clasificar/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ver solicitudes' }));
    expect(mockReplace).toHaveBeenLastCalledWith('/dashboard/privacy?view=expired&type=REQUEST', {
      scroll: false,
    });
    view.unmount();

    api.listRetentionCases.mockResolvedValue(
      listOf([titular], { dailyReview: { state: 'UNKNOWN', lastRunAt: null } }),
    );
    renderSurface();
    expect(
      await screen.findByText('No hay registro reciente de la revisión diaria'),
    ).toBeInTheDocument();
  });
});

describe('CA-07: diálogo de un solo caso', () => {
  it('sin motivo ni casilla no envía y lleva el foco al campo', async () => {
    renderSurface();
    const { user, dialog } = await openDialog('Anonimizar titular 11111111');

    const cancel = within(dialog).getByRole('button', { name: 'Cancelar' });
    await waitFor(() => expect(cancel).toHaveFocus());
    const confirm = within(dialog).getByRole('button', { name: 'Anonimizar titular' });
    expect(confirm).toBeEnabled();
    expect(within(dialog).queryByRole('radio', { checked: true })).not.toBeInTheDocument();

    await user.click(confirm);
    expect(within(dialog).getByText('Elige un motivo.')).toBeInTheDocument();
    expect(
      within(dialog).getByText('Confirma que entiendes que no se puede deshacer.'),
    ).toBeInTheDocument();
    const radios = within(dialog).getAllByRole('radio');
    expect(radios[0]).toHaveFocus();

    await user.keyboard(' ');
    await user.click(confirm);
    expect(within(dialog).getByRole('checkbox')).toHaveFocus();
    expect(api.anonymizeRetentionCase).not.toHaveBeenCalled();
  });

  it('recorre motivo, casilla, Cancelar y confirmar; Escape cancela y devuelve el foco', async () => {
    renderSurface();
    const { user, dialog } = await openDialog('Anonimizar titular 11111111');
    const cancel = within(dialog).getByRole('button', { name: 'Cancelar' });
    await waitFor(() => expect(cancel).toHaveFocus());

    await user.tab({ shift: true });
    expect(within(dialog).getByRole('checkbox')).toHaveFocus();
    await user.tab({ shift: true });
    expect(
      within(dialog)
        .getAllByRole('radio')
        .includes(document.activeElement as never),
    ).toBe(true);
    await user.tab();
    await user.tab();
    await user.tab();
    expect(within(dialog).getByRole('button', { name: 'Anonimizar titular' })).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Anonimizar titular 11111111' })).toHaveFocus();
  });

  it.each(['Cancelar', 'Escape', 'error reintentable'])(
    'reabrir la misma fila tras %s empieza vacío y no envía',
    async (exit) => {
      api.anonymizeRetentionCase.mockRejectedValue(
        new ApiError(409, 'RETENTION_CASE_IN_USE', 'texto del servidor'),
      );
      renderSurface();
      const { user, dialog } = await openDialog('Anonimizar titular 11111111');
      await user.click(within(dialog).getByRole('radio', { name: /Se cumplió el plazo/ }));
      await user.click(within(dialog).getByRole('checkbox'));
      if (exit === 'error reintentable') {
        await user.click(within(dialog).getByRole('button', { name: 'Anonimizar titular' }));
        await within(dialog).findByRole('alert');
      }
      if (exit === 'Escape') await user.keyboard('{Escape}');
      else await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
      api.anonymizeRetentionCase.mockClear();

      const trigger = screen.getByRole('button', { name: 'Anonimizar titular 11111111' });
      expect(trigger).toHaveFocus();
      await user.click(trigger);
      const reopened = await screen.findByRole('alertdialog');

      expect(within(reopened).queryByRole('radio', { checked: true })).not.toBeInTheDocument();
      expect(within(reopened).getByRole('checkbox')).not.toBeChecked();
      expect(within(reopened).queryByRole('alert')).not.toBeInTheDocument();
      await user.click(within(reopened).getByRole('button', { name: 'Anonimizar titular' }));
      expect(api.anonymizeRetentionCase).not.toHaveBeenCalled();
      expect(within(reopened).getByText('Elige un motivo.')).toBeInTheDocument();
    },
  );

  it('tras «Entendido», reabrir la misma fila muestra el formulario vacío', async () => {
    api.anonymizeRetentionCase.mockRejectedValue(
      new ApiError(409, 'RETENTION_ALREADY_DONE', 'texto del servidor'),
    );
    renderSurface();
    const { user, dialog } = await openDialog('Anonimizar titular 11111111');
    await fillAndSubmit(user, dialog);
    await user.click(await within(dialog).findByRole('button', { name: 'Entendido' }));

    await user.click(screen.getByRole('button', { name: 'Anonimizar titular 11111111' }));
    const reopened = await screen.findByRole('alertdialog');

    expect(within(reopened).queryByRole('alert')).not.toBeInTheDocument();
    expect(within(reopened).queryByRole('radio', { checked: true })).not.toBeInTheDocument();
    expect(within(reopened).getByRole('checkbox')).not.toBeChecked();
  });

  it('envía una sola vez, muestra «Anonimizando…», avisa y enfoca la fila siguiente', async () => {
    let resolve!: (value: Awaited<ReturnType<typeof privacyApi.anonymizeRetentionCase>>) => void;
    api.anonymizeRetentionCase.mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    renderSurface();
    const { user, dialog } = await openDialog('Anonimizar titular 11111111');
    api.listRetentionCases.mockResolvedValue(listOf([prospect, request]));

    await fillAndSubmit(user, dialog);
    const sending = within(dialog).getByRole('button', { name: 'Anonimizando…' });
    await user.click(sending);
    await user.keyboard('{Escape}');
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(api.anonymizeRetentionCase).toHaveBeenCalledTimes(1);
    expect(api.anonymizeRetentionCase).toHaveBeenCalledWith(titular.id, {
      reason: 'RETENTION_PERIOD_ENDED',
      confirm: true,
    });

    await act(async () => {
      resolve({ id: titular.id, status: 'COMPLETE', transferClassificationPending: false });
    });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByText('Titular anonimizado')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Anonimizar oportunidad 22222222' })).toHaveFocus(),
    );
  });

  it('sin filas restantes el foco va al título de la sección', async () => {
    api.listRetentionCases.mockResolvedValue(listOf([request]));
    api.anonymizeRetentionCase.mockResolvedValue({
      id: request.id,
      status: 'COMPLETE',
      transferClassificationPending: true,
    });
    renderSurface();
    const { user, dialog } = await openDialog('Eliminar datos de la solicitud 33333333');
    api.listRetentionCases.mockResolvedValue(listOf([]));

    await fillAndSubmit(user, dialog, 'Eliminar datos');

    expect(
      await screen.findByText('Datos eliminados. Falta clasificar el destino del traslado.'),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Por decidir' })).toHaveFocus());
  });
});

describe('CA-08: consecuencia y motivos por tipo', () => {
  it.each([
    ['Anonimizar titular 11111111', '¿Anonimizar este titular?', /en su ficha/, 2],
    ['Anonimizar oportunidad 22222222', '¿Anonimizar esta oportunidad?', /No cambia otras/, 1],
    [
      'Eliminar datos de la solicitud 33333333',
      '¿Eliminar los datos personales de esta solicitud?',
      /No cambia la ficha de la persona/,
      1,
    ],
  ])('%s', async (button, title, consequence, reasons) => {
    renderSurface();
    const { dialog } = await openDialog(button);

    expect(dialog).toHaveAccessibleName(title);
    expect(dialog).toHaveAccessibleDescription(consequence);
    expect(within(dialog).getByText('No se puede deshacer.')).toBeInTheDocument();
    expect(within(dialog).getAllByRole('radio')).toHaveLength(reasons);
    expect(
      Boolean(within(dialog).queryByRole('radio', { name: /eliminación que se había aplazado/ })),
    ).toBe(reasons === 2);
  });

  it('avisa del traslado sin clasificar antes de confirmar', async () => {
    api.listRetentionCases.mockResolvedValue(
      listOf([retentionCase('REQUEST', { transferUnclassified: true })]),
    );
    renderSurface();
    const { dialog } = await openDialog('Eliminar datos de la solicitud 33333333');

    expect(
      within(dialog).getByText(
        'El destino del traslado no está clasificado: se conservará y se creará una tarea para clasificarlo.',
      ),
    ).toBeInTheDocument();
  });
});

describe('§3.4 y §4.3: errores de la decisión', () => {
  it.each([
    [404, 'RETENTION_CASE_NOT_FOUND', /Este caso ya no está en la lista/],
    [409, 'RETENTION_ALREADY_DONE', /Otra persona ya resolvió este caso/],
    [409, 'RETENTION_DUTY_APPEARED', /deber de conservación vigente/],
    [409, 'RETENTION_NOT_DUE', /ya no cumple el plazo/],
    [409, 'RETENTION_REVIEW_REQUIRED', /pasó a «En revisión»: La persona también es proveedor\./],
  ])('%i %s reemplaza el formulario y deja «Entendido»', async (status, code, message) => {
    api.anonymizeRetentionCase.mockRejectedValue(
      new ApiError(status, code, 'texto del servidor', { reviewReason: 'SUPPLIER_LINKED' }),
    );
    renderSurface();
    const { user, dialog } = await openDialog('Anonimizar titular 11111111');
    api.listRetentionCases.mockResolvedValue(listOf([prospect]));

    await fillAndSubmit(user, dialog);

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(message);
    expect(screen.queryByText('texto del servidor')).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('radio')).not.toBeInTheDocument();
    expect(api.listRetentionCases).toHaveBeenCalledTimes(2);
    const done = within(dialog).getByRole('button', { name: 'Entendido' });
    expect(done).toHaveFocus();
    await user.click(done);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Por decidir' })).toHaveFocus();
  });

  it.each([
    [409, 'RETENTION_CASE_IN_USE', /Otra persona está usando estos registros/],
    [409, 'RETENTION_REVIEW_RUNNING', /La revisión diaria está en ejecución/],
    [400, 'RETENTION_REASON_NOT_ALLOWED', /Ese motivo no aplica/],
    [400, 'VALIDATION_ERROR', /Revisa el motivo y la confirmación/],
    [403, 'UNKNOWN', /No tienes permiso/],
    [500, 'RETENTION_ATTEMPT_FAILED', /el caso quedó en «En revisión»/],
    [503, 'RETENTION_AUDIT_UNAVAILABLE', /dejar constancia/],
    [0, 'NETWORK', /Inténtalo de nuevo/],
  ])('%i %s conserva lo diligenciado', async (status, code, message) => {
    api.anonymizeRetentionCase.mockRejectedValue(
      status ? new ApiError(status, code, 'texto del servidor') : new TypeError('fetch failed'),
    );
    renderSurface();
    const { user, dialog } = await openDialog('Anonimizar titular 11111111');

    await fillAndSubmit(user, dialog);

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(message);
    expect(within(dialog).getByRole('checkbox')).toBeChecked();
    expect(within(dialog).getByRole('button', { name: 'Anonimizar titular' })).toBeEnabled();
    expect(screen.queryByText(/texto del servidor|fetch failed/)).not.toBeInTheDocument();
  });
});
