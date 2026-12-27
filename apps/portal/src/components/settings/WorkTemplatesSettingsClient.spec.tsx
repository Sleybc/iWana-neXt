import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  AccessPermissionKey as K,
  WfmWorkType,
  type ExecutionOrderTemplateInUse,
  type ExecutionOrderTemplateInUseVersion,
} from '@iwana/shared';
import { ApiError, tasksApi } from '@/lib/api-client';
import { tryToLeave } from './leave-guard.testing';
import { WorkTemplatesSettingsClient } from './WorkTemplatesSettingsClient';

jest.mock('@/lib/api-client', () => {
  class ApiError extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
    ) {
      super(message);
    }
  }
  return {
    ApiError,
    tasksApi: { executionOrderTemplates: { inUse: jest.fn(), publish: jest.fn() } },
  };
});

let mockGranted: K[] = [];
const mockPermissions = { status: 'ready', hasPermission: (key: K) => mockGranted.includes(key) };
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => mockPermissions,
}));

const api = jest.mocked(tasksApi.executionOrderTemplates);

const version: ExecutionOrderTemplateInUseVersion = {
  templateId: 't-1',
  versionId: '00000000-0000-4000-8000-000000000001',
  version: 3,
  name: 'Instalación estándar v3',
  publishedAt: '2026-12-03T15:00:00.000Z',
  requirements: [
    {
      key: 'ACT',
      label: 'Instalar',
      required: true,
      kind: 'ACTIVITY',
      activityType: 'INSTALLATION',
    },
    { key: 'MAT', label: 'Equipo', required: false, kind: 'MATERIAL', itemCategory: 'ONT' },
    { key: 'DAT', label: 'Potencia', required: true, kind: 'MEASUREMENT', measurement: 'NUMBER' },
  ],
};

const list = (current = version): ExecutionOrderTemplateInUse[] => [
  { workType: WfmWorkType.INSTALLATION, current },
  { workType: WfmWorkType.SUPPORT, current: null },
  { workType: WfmWorkType.TECHNICAL_VISIT, current: null },
  { workType: WfmWorkType.MAINTENANCE, current: null },
  { workType: WfmWorkType.RETIREMENT, current: null },
];

async function renderList() {
  render(<WorkTemplatesSettingsClient />);
  await screen.findByRole('list', { name: 'Tipos de trabajo' });
}

async function openEditor(name = 'Cambiar la plantilla de instalación') {
  await renderList();
  await userEvent.click(screen.getByRole('button', { name }));
}

const labels = () => screen.getAllByRole('textbox', { name: 'Requisito' });
const publishButton = () => screen.getByRole('button', { name: 'Publicar cambios' });

async function confirmPublish() {
  await userEvent.click(publishButton());
  const dialog = screen.getByRole('alertdialog');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Publicar' }));
}

const scrollIntoView = jest.fn();

beforeEach(() => {
  jest.resetAllMocks();
  Element.prototype.scrollIntoView = scrollIntoView;
  mockGranted = [
    K.OPERATIONS_EXECUTION_ORDER_TEMPLATES_READ,
    K.OPERATIONS_EXECUTION_ORDER_TEMPLATES_MANAGE,
  ];
  api.inUse.mockResolvedValue({ data: list() });
});

describe('Plantillas de órdenes de trabajo (spec §14.3)', () => {
  it('pinta las cinco filas con el nombre guardado, la versión y la fecha', async () => {
    await renderList();

    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(5);
    expect(rows[0]).toHaveTextContent(
      'Instalación estándar v3 · versión 3 · publicada el 3 de diciembre de 2026',
    );
    expect(rows[0]).toHaveTextContent('2 requisitos obligatorios');
    expect(rows[1]).toHaveTextContent(
      'Sin plantilla. Las órdenes que se creen así no se pueden cerrar.',
    );
  });

  it('CA-14: sin permiso de lectura no pide nada', () => {
    mockGranted = [];
    render(<WorkTemplatesSettingsClient />);

    expect(api.inUse).not.toHaveBeenCalled();
  });

  it('CA-14: solo lectura deja ver los requisitos, sin botones de cambio', async () => {
    mockGranted = [K.OPERATIONS_EXECUTION_ORDER_TEMPLATES_READ];
    await renderList();

    expect(screen.getAllByRole('button')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Ver la plantilla de instalación' }));
    expect(screen.getByText('Potencia')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Publicar cambios' })).not.toBeInTheDocument();
  });

  it('CA-20: el editor no ofrece Dato ni Medición y muestra lo conservado', async () => {
    await openEditor();

    expect(screen.getByRole('textbox', { name: 'Nombre' })).toHaveValue('Instalación estándar');
    expect(labels()).toHaveLength(1);
    expect(screen.getByText('Equipo').closest('li')).toHaveTextContent('Se conserva como está');
    expect(screen.getByText('Potencia').closest('li')).toHaveTextContent(
      'Quedará opcional al publicar.',
    );
    await userEvent.click(screen.getByRole('combobox', { name: 'Qué se registra' }));
    const options = screen.getAllByRole('option').map((option) => option.textContent);
    expect(options.join()).toContain('Firma del cliente');
    expect(options.join()).not.toMatch(/Dato|Medición|Material/);
  });

  it('agregar y quitar mueven el foco', async () => {
    await openEditor();

    await userEvent.click(screen.getByRole('button', { name: 'Agregar requisito' }));
    expect(labels()[1]).toHaveFocus();

    await userEvent.click(screen.getByRole('button', { name: 'Quitar el requisito 2' }));
    expect(labels()[0]).toHaveFocus();

    await userEvent.click(screen.getByRole('button', { name: 'Quitar el requisito Instalar' }));
    expect(screen.getByRole('button', { name: 'Agregar requisito' })).toHaveFocus();
  });

  it('CA-20: sin un requisito obligatorio no publica; el error del nombre va en su campo', async () => {
    await openEditor();

    await userEvent.click(screen.getByRole('checkbox', { name: 'Obligatorio' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Deja al menos un requisito obligatorio.');
    expect(publishButton()).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(publishButton());
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

    await userEvent.clear(screen.getByRole('textbox', { name: 'Nombre' }));
    expect(screen.getByRole('textbox', { name: 'Nombre' })).toHaveAccessibleDescription(
      'Escribe el nombre de la plantilla.',
    );
  });

  it('CA-19: confirma, publica en una operación, avisa lo que quedó opcional y vuelve a la fila', async () => {
    api.publish.mockResolvedValue({
      workType: WfmWorkType.INSTALLATION,
      current: { ...version, version: 4, name: 'Instalación estándar' },
      madeOptionalKeys: ['DAT'],
    });
    await openEditor();
    await userEvent.type(labels()[0]!, ' equipo');
    await userEvent.click(publishButton());

    const dialog = screen.getByRole('alertdialog', {
      name: '¿Publicar la plantilla de instalación?',
    });
    expect(dialog).toHaveTextContent('Las órdenes abiertas conservan la plantilla');
    expect(dialog).toHaveTextContent('Instalar equipo (actividad: instalación, obligatorio)');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Publicar' }));

    expect(await screen.findByText('Plantilla publicada')).toBeInTheDocument();
    expect(api.publish).toHaveBeenCalledWith({
      workType: WfmWorkType.INSTALLATION,
      name: 'Instalación estándar',
      basedOnVersionId: version.versionId,
      requirements: [
        {
          key: 'ACT',
          label: 'Instalar equipo',
          required: true,
          kind: 'ACTIVITY',
          activityType: 'INSTALLATION',
        },
      ],
    });
    expect(
      screen.getByText(
        'Estos requisitos quedaron opcionales porque hoy impedían cerrar la orden: Potencia.',
      ),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Cambiar la plantilla de instalación' }),
      ).toHaveFocus(),
    );
    // La guarda se retira tras publicar.
    expect(tryToLeave()).not.toBeInTheDocument();
  });

  it('crea la primera plantilla sin versión base', async () => {
    api.publish.mockResolvedValue({
      workType: WfmWorkType.SUPPORT,
      current: version,
      madeOptionalKeys: [],
    });
    await openEditor('Crear la plantilla de soporte');
    expect(screen.getByText('Todavía no hay plantilla para este trabajo.')).toBeInTheDocument();
    // Recién abierto, salir no pide confirmación.
    expect(tryToLeave()).not.toBeInTheDocument();

    await userEvent.type(labels()[0]!, 'Revisar');
    await confirmPublish();

    await screen.findByText('Plantilla publicada');
    expect(api.publish).toHaveBeenCalledWith(
      expect.objectContaining({
        workType: WfmWorkType.SUPPORT,
        name: 'Soporte estándar',
        basedOnVersionId: null,
      }),
    );
  });

  it('409: conserva lo escrito y carga la versión en uso para compararla', async () => {
    api.publish.mockRejectedValue(new ApiError(409, 'EXECUTION_ORDER_TEMPLATE_CHANGED', 'x'));
    await openEditor();
    await userEvent.type(labels()[0]!, ' equipo');
    await confirmPublish();

    expect(
      await screen.findByText('Otra persona publicó una versión mientras editabas'),
    ).toBeInTheDocument();
    expect(labels()[0]).toHaveValue('Instalar equipo');
    // El aviso está arriba: recibe el foco y entra en la vista.
    const conflict = screen
      .getByText('Otra persona publicó una versión mientras editabas')
      .closest('[role=status]');
    await waitFor(() => expect(conflict).toHaveFocus());
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' });

    api.inUse.mockResolvedValue({
      data: list({
        ...version,
        versionId: '00000000-0000-4000-8000-000000000002',
        version: 4,
        name: 'Instalación nueva',
      }),
    });
    await userEvent.click(screen.getByRole('button', { name: 'Cargar la versión en uso' }));

    expect(await screen.findByText(/^Versión 4 en uso/)).toBeInTheDocument();
    expect(labels()[0]).toHaveValue('Instalar equipo');
    expect(screen.getByRole('group', { name: 'Antes → Después' })).toHaveTextContent(
      'Instalación nueva',
    );
  });

  it.each([
    [
      new ApiError(400, 'EXECUTION_ORDER_TEMPLATE_INVALID', 'x'),
      'No publicamos la plantilla. Revisa los requisitos e intenta de nuevo.',
    ],
    [
      new TypeError('red'),
      'No pudimos publicar la plantilla. Revisa la conexión e intenta de nuevo.',
    ],
  ])('lleva el foco al aviso de error y lo deja a la vista', async (failure, message) => {
    api.publish.mockRejectedValue(failure);
    await openEditor();
    await userEvent.type(labels()[0]!, ' equipo');
    await confirmPublish();

    const alert = await screen.findByText(message);
    await waitFor(() => expect(alert.closest('[role=alert]')).toHaveFocus());
    expect(scrollIntoView).toHaveBeenCalled();
  });

  it('si falla cargar la versión en uso, el conflicto conserva su botón para reintentar', async () => {
    api.publish.mockRejectedValue(new ApiError(409, 'EXECUTION_ORDER_TEMPLATE_CHANGED', 'x'));
    await openEditor();
    await userEvent.type(labels()[0]!, ' equipo');
    await confirmPublish();
    await screen.findByText('Otra persona publicó una versión mientras editabas');

    api.inUse.mockRejectedValueOnce(new TypeError('red'));
    await userEvent.click(screen.getByRole('button', { name: 'Cargar la versión en uso' }));
    const failure = await screen.findByText(
      'No pudimos cargar la versión en uso. Intenta de nuevo.',
    );
    await waitFor(() => expect(failure.closest('[role=status]')).toHaveFocus());

    await userEvent.click(screen.getByRole('button', { name: 'Cargar la versión en uso' }));
    await waitFor(() =>
      expect(
        screen.queryByText('Otra persona publicó una versión mientras editabas'),
      ).not.toBeInTheDocument(),
    );
    expect(labels()[0]).toHaveValue('Instalar equipo');
    expect(api.publish).toHaveBeenCalledTimes(1);
  });

  it('CA-21: salir con cambios pide confirmación y «Descartar» los deshace', async () => {
    await openEditor();
    await userEvent.type(labels()[0]!, ' equipo');
    await userEvent.click(screen.getByRole('button', { name: 'Plantillas' }));

    const leave = screen.getByRole('alertdialog', { name: '¿Salir sin guardar?' });
    await userEvent.click(within(leave).getByRole('button', { name: 'Seguir editando' }));
    expect(labels()[0]).toHaveValue('Instalar equipo');

    await userEvent.click(screen.getByRole('button', { name: 'Descartar' }));
    expect(labels()[0]).toHaveValue('Instalar');
    await userEvent.click(screen.getByRole('button', { name: 'Plantillas' }));
    expect(screen.getByRole('list', { name: 'Tipos de trabajo' })).toBeInTheDocument();
  });

  it('ofrece reintentar cuando no carga', async () => {
    api.inUse.mockRejectedValueOnce(new Error('red'));
    render(<WorkTemplatesSettingsClient />);

    expect(await screen.findByText('No pudimos cargar las plantillas')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('list', { name: 'Tipos de trabajo' })).toBeInTheDocument();
  });
});
