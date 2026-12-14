import { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { OrganizationSiteType } from '@iwana/shared';
import type { RouterDto, RouterSiteOptionDto } from '@iwana/shared';
import { emptyPageListMeta } from '@/lib/list-meta';
import { ApiError, networkApi, tenantSelfApi } from '@/lib/api-client';
import { NetworkRouterFormDialog } from './NetworkRouterFormDialog';

const router: RouterDto = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Router de prueba',
  managementHost: '198.51.100.12',
  lanInterface: 'bridge-clientes',
  supportedControlMethods: ['SIMPLE_QUEUE_STATIC_IP'],
  organizationSiteId: '22222222-2222-4222-8222-222222222222',
  commercialNodeId: '33333333-3333-4333-8333-333333333333',
  status: 'ACTIVE',
  notes: 'Nota previa',
  networkCount: 0,
  version: 5,
  createdAt: '2026-10-26T12:00:00.000Z',
  updatedAt: '2026-10-26T12:00:00.000Z',
};

// La etiqueta de un campo obligatorio lleva un «*» decorativo (aria-hidden) en su texto.
const labelled = (text: string) => screen.getByLabelText(new RegExp(`^${text}\\s*\\*?$`));
const dialog = () => screen.getByRole('dialog');
const veil = () => document.querySelector<HTMLElement>('[data-portal-veil]') as HTMLElement;

// El Select del DS es un combobox: se espera a que cargue sus opciones, se abre y se elige.
async function pickOption(label: string, option: string) {
  const combobox = await screen.findByRole('combobox', { name: label });
  await waitFor(() => expect(combobox).toBeEnabled());
  fireEvent.click(combobox);
  fireEvent.click(await screen.findByRole('option', { name: option }));
}

interface HarnessProps {
  router?: RouterDto | null;
  canManage?: boolean;
  onClose?: () => void;
  onSaved?: (saved: RouterDto) => Promise<void>;
  onRouterCreated?: (saved: RouterDto) => void;
  onStale?: () => void;
}

/** Con disparador para comprobar el foco de retorno (CA-RT-04). */
function Harness({
  router: target = null,
  canManage = true,
  onClose = () => undefined,
  onSaved = async () => undefined,
  onRouterCreated,
  onStale,
}: HarnessProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <h1 tabIndex={-1}>Routers</h1>
      <button type="button" onClick={() => setOpen(true)}>
        Nuevo router
      </button>
      <NetworkRouterFormDialog
        open={open}
        router={target}
        canManage={canManage}
        onClose={() => {
          setOpen(false);
          onClose();
        }}
        onSaved={onSaved}
        {...(onRouterCreated ? { onRouterCreated } : {})}
        {...(onStale ? { onStale } : {})}
      />
    </>
  );
}

async function openDialog(props: HarnessProps = {}) {
  render(<Harness {...props} />);
  const trigger = screen.getByRole('button', { name: 'Nuevo router' });
  trigger.focus();
  fireEvent.click(trigger);
  await screen.findByRole('dialog');
  return trigger;
}

describe('NetworkRouterFormDialog · routers en un Dialog md (flujo 1)', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.spyOn(networkApi, 'listRouterSiteOptions').mockResolvedValue({
      data: [],
      meta: emptyPageListMeta({ page: 1, total: 0, totalPages: 0 }, 100),
    });
    jest.spyOn(tenantSelfApi, 'getCoverage').mockResolvedValue({ nodes: [], zones: [] });
    jest.spyOn(networkApi, 'updateRouter').mockResolvedValue(router);
    jest.spyOn(networkApi, 'createRouter').mockResolvedValue(router);
  });

  it('CA-RT-01 y CA-RT-02: Dialog md con los seis campos en orden, dirección en mono y sin eyebrow', async () => {
    await openDialog();
    const el = dialog();
    expect(el).toHaveAccessibleName('Nuevo router');
    expect(el.className).toContain('36rem');
    expect(el.className).toContain('max-sm:rounded-t-2xl');
    expect(within(el).queryByText('Catálogo de red')).not.toBeInTheDocument();
    expect(
      within(el).getByText('Define cómo identificar el equipo y dónde opera en la empresa.'),
    ).toBeInTheDocument();

    const order = [
      'Nombre del router',
      'Dirección de gestión',
      'Métodos de control',
      'Sede',
      'Nodo comercial',
      'Notas',
    ].map((label) => within(el).getAllByText(new RegExp(`^${label}\\s*\\*?$`))[0] as HTMLElement);
    order.forEach((node, index) => {
      if (index === 0) return;
      expect(
        order[index - 1]!.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });
    expect(labelled('Dirección de gestión')).toHaveClass('font-mono');
    expect(
      within(el).getByText(
        'La dirección con la que se administra el equipo. Es distinta de las redes de los clientes.',
      ),
    ).toBeInTheDocument();
    expect(
      within(el).getByText(
        'Elige al menos uno. Las direcciones se configuran a mano en el router.',
      ),
    ).toBeInTheDocument();
    expect(within(el).getByText('Opcional. Hasta 1000 caracteres.')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Notas' })).toBeInTheDocument();
  });

  it('CA-RT-15: el diálogo no contiene los términos retirados', async () => {
    await openDialog();
    const text = dialog().textContent ?? '';
    for (const word of [
      'Reintentar',
      'Registrar',
      'Añadir',
      'añadir',
      'Dirección de administración',
      'FQDN',
    ]) {
      expect(text).not.toContain(word);
    }
    expect(within(dialog()).getByText('Cancelar')).toBeInTheDocument();
  });

  it('CA-RT-03: el foco inicial está en «Nombre del router»', async () => {
    await openDialog();
    await waitFor(() => expect(labelled('Nombre del router')).toHaveFocus());
  });

  it('CA-RT-04: Cancelar, Escape y × devuelven el foco al disparador', async () => {
    const trigger = await openDialog();
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(trigger).toHaveFocus());

    fireEvent.click(trigger);
    await screen.findByRole('dialog');
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());

    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole('button', { name: 'Cerrar Nuevo router' }));
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('CA-RT-05: el velo cierra con campos sin tocar y deja de cerrar tras tocar un Select o una casilla', async () => {
    const onClose = jest.fn();
    await openDialog({ onClose });
    fireEvent.mouseDown(veil());
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: 'Nuevo router' }));
    await screen.findByRole('dialog');
    await pickOption('Sede', 'Sin sede asociada');
    fireEvent.mouseDown(veil());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('CA-RT-05: tocar una casilla del grupo de métodos también vuelve inerte el velo', async () => {
    const onClose = jest.fn();
    await openDialog({ onClose });
    fireEvent.click(screen.getByRole('checkbox', { name: /Lista de direcciones PCQ/i }));
    fireEvent.mouseDown(veil());
    expect(onClose).not.toHaveBeenCalled();
  });

  it('CA-RT-07 y CA-RT-08: enviar vacío marca nombre, dirección y método, enfoca el primero y no abre un resumen', async () => {
    await openDialog();
    fireEvent.click(screen.getByRole('checkbox', { name: /Cola simple por IP fija/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar router' }));

    expect(await screen.findByText('El nombre es obligatorio.')).toBeInTheDocument();
    const hostError =
      'Escribe una dirección IPv4 completa, como 203.0.113.11, o un nombre de dominio completo.';
    expect(screen.getByText(hostError)).toBeInTheDocument();
    expect(hostError).not.toMatch(/FQDN/);
    expect(screen.getByText('Elige al menos un método de control.')).toBeInTheDocument();
    await waitFor(() => expect(labelled('Nombre del router')).toHaveFocus());
    expect(screen.queryByRole('heading', { name: /Revisa/ })).not.toBeInTheDocument();
    expect(networkApi.createRouter).not.toHaveBeenCalled();

    const methodsGroup = screen.getByRole('group', { name: /Métodos de control/ });
    expect(methodsGroup).toHaveAttribute('aria-invalid', 'true');
    expect(methodsGroup).toHaveAttribute('aria-describedby');
  });

  it('CA-RT-07: solo con el error de métodos, el grupo y la casilla individual quedan inválidos', async () => {
    await openDialog();
    fireEvent.change(labelled('Nombre del router'), { target: { value: 'Router norte' } });
    fireEvent.change(labelled('Dirección de gestión'), { target: { value: '192.0.2.5' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /Cola simple por IP fija/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar router' }));

    const methodsGroup = await screen.findByRole('group', { name: /Métodos de control/ });
    expect(screen.getByText('Elige al menos un método de control.')).toBeInTheDocument();
    expect(screen.queryByText('El nombre es obligatorio.')).not.toBeInTheDocument();
    expect(methodsGroup).toHaveAttribute('aria-invalid', 'true');
    expect(methodsGroup).toHaveAttribute('aria-describedby');
    expect(screen.getByRole('checkbox', { name: /Cola simple por IP fija/i })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    expect(networkApi.createRouter).not.toHaveBeenCalled();
  });

  it('CA-RT-07: con el nombre válido y la dirección inválida, el foco va a la dirección', async () => {
    await openDialog();
    fireEvent.change(labelled('Nombre del router'), { target: { value: 'Router norte' } });
    fireEvent.change(labelled('Dirección de gestión'), { target: { value: '192.0.2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar router' }));
    await waitFor(() => expect(labelled('Dirección de gestión')).toHaveFocus());
  });

  it('CA-RT-09: «Guardar router» crea, entrega el router guardado y cierra', async () => {
    const onSaved = jest.fn(async () => undefined);
    const onRouterCreated = jest.fn();
    const trigger = await openDialog({ onSaved, onRouterCreated });
    fireEvent.change(labelled('Nombre del router'), { target: { value: 'Router de prueba' } });
    fireEvent.change(labelled('Dirección de gestión'), { target: { value: '203.0.113.11' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar router' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(router));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(onRouterCreated).not.toHaveBeenCalled();
    expect(networkApi.createRouter).toHaveBeenCalledWith({
      name: 'Router de prueba',
      managementHost: '203.0.113.11',
      supportedControlMethods: ['SIMPLE_QUEUE_STATIC_IP'],
    });
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('CA-RT-10 y D1-2: «Guardar y agregar red» es la primaria, crea y encadena; en edición no existe', async () => {
    const onRouterCreated = jest.fn();
    await openDialog({ onRouterCreated });
    const buttons = within(dialog())
      .getAllByRole('button')
      .map((button) => button.textContent);
    expect(buttons.slice(-3)).toEqual(['Cancelar', 'Guardar router', 'Guardar y agregar red']);
    fireEvent.change(labelled('Nombre del router'), { target: { value: 'Router de prueba' } });
    fireEvent.change(labelled('Dirección de gestión'), { target: { value: '203.0.113.11' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar y agregar red' }));
    await waitFor(() => expect(onRouterCreated).toHaveBeenCalledWith(router));
    expect(networkApi.createRouter).toHaveBeenCalledTimes(1);
  });

  it('CA-RT-10: en edición solo hay «Guardar cambios» y no se encadena', async () => {
    const onRouterCreated = jest.fn();
    await openDialog({ router, onRouterCreated });
    expect(screen.getByRole('dialog')).toHaveAccessibleName('Editar router');
    expect(screen.queryByRole('button', { name: 'Guardar y agregar red' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Guardar router' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(networkApi.updateRouter).toHaveBeenCalled());
    expect(onRouterCreated).not.toHaveBeenCalled();
  });

  it('CA-RT-06: mientras guarda el botón queda aria-busy y Escape, velo, × y Cancelar no cierran; el segundo envío se ignora', async () => {
    let resolveCreate: (value: RouterDto) => void = () => undefined;
    jest.mocked(networkApi.createRouter).mockImplementation(
      () =>
        new Promise<RouterDto>((resolve) => {
          resolveCreate = resolve;
        }),
    );
    const onClose = jest.fn();
    await openDialog({ onClose });
    fireEvent.change(labelled('Nombre del router'), { target: { value: 'Router de prueba' } });
    fireEvent.change(labelled('Dirección de gestión'), { target: { value: '203.0.113.11' } });
    const save = screen.getByRole('button', { name: 'Guardar y agregar red' });
    fireEvent.click(save);
    await waitFor(() => expect(networkApi.createRouter).toHaveBeenCalledTimes(1));

    expect(save).toHaveAttribute('aria-busy', 'true');
    expect(save).toHaveAttribute('aria-disabled', 'true');
    expect(dialog().querySelector('form')?.closest('[inert]')).not.toBeNull();
    fireEvent.click(save);
    expect(networkApi.createRouter).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cerrar Nuevo router' })).toBeDisabled();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.mouseDown(veil());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    resolveCreate(router);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('CA-RT-11: un error del servidor queda dentro del diálogo, traducido, sin código y conservando lo escrito', async () => {
    jest
      .mocked(networkApi.createRouter)
      .mockRejectedValue(new ApiError(409, 'ROUTER_NAME_IN_USE', 'duplicado técnico'));
    await openDialog();
    fireEvent.change(labelled('Nombre del router'), { target: { value: 'Router de prueba' } });
    fireEvent.change(labelled('Dirección de gestión'), { target: { value: '203.0.113.11' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar router' }));

    expect(
      await within(dialog()).findByText('Ya existe un router con ese nombre. Elige otro nombre.'),
    ).toBeInTheDocument();
    expect(dialog()).not.toHaveTextContent('ROUTER_NAME_IN_USE');
    expect(dialog()).not.toHaveTextContent('duplicado técnico');
    expect(labelled('Nombre del router')).toHaveValue('Router de prueba');
    expect(labelled('Dirección de gestión')).toHaveValue('203.0.113.11');
    expect(labelled('Nombre del router')).toHaveFocus();
  });

  it('CA-RT-11: un conflicto de versión avisa dentro del diálogo y, al cerrar, pide recargar la lista', async () => {
    jest
      .mocked(networkApi.updateRouter)
      .mockRejectedValue(new ApiError(409, 'VERSION_CONFLICT', 'conflicto técnico'));
    const onStale = jest.fn();
    await openDialog({ router, onStale });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(
      await within(dialog()).findByText(/El registro cambió mientras lo editabas/),
    ).toBeInTheDocument();
    expect(dialog()).not.toHaveTextContent('VERSION_CONFLICT');
    expect(screen.getByRole('button', { name: 'Guardar cambios' })).not.toHaveAttribute(
      'aria-busy',
    );
    expect(onStale).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(onStale).toHaveBeenCalledTimes(1));
  });

  it('CA-RT-12: oculta la referencia LAN anterior y envía solo version si nada cambió', async () => {
    await openDialog({ router });
    expect(screen.queryByText('Referencia LAN anterior')).not.toBeInTheDocument();
    expect(screen.queryByText('bridge-clientes')).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(networkApi.updateRouter).toHaveBeenCalled());

    expect(jest.mocked(networkApi.updateRouter).mock.calls[0]?.[1]).toEqual({
      version: router.version,
    });
  });

  it('CA-RT-12: envía solo los campos cambiados y null al quitar sede y nodo', async () => {
    await openDialog({ router });
    await pickOption('Sede', 'Sin sede asociada');
    await pickOption('Nodo comercial', 'Sin nodo comercial');
    fireEvent.change(labelled('Nombre del router'), { target: { value: 'Router renombrado' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => expect(networkApi.updateRouter).toHaveBeenCalled());
    const body = jest.mocked(networkApi.updateRouter).mock.calls[0]?.[1];
    expect(body).toEqual({
      version: router.version,
      name: 'Router renombrado',
      organizationSiteId: null,
      commercialNodeId: null,
    });
    expect(body).not.toHaveProperty('notes');
  });

  it('D1-1: «Notas» es opcional, de hasta 1000 caracteres y viaja al crear', async () => {
    await openDialog();
    const notes = screen.getByRole('textbox', { name: 'Notas' });
    expect(notes).toHaveAttribute('maxlength', '1000');
    fireEvent.change(labelled('Nombre del router'), { target: { value: 'Router norte' } });
    fireEvent.change(labelled('Dirección de gestión'), { target: { value: '192.0.2.5' } });
    fireEvent.change(notes, { target: { value: 'Torre 2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar router' }));
    await waitFor(() =>
      expect(networkApi.createRouter).toHaveBeenCalledWith(
        expect.objectContaining({ notes: 'Torre 2' }),
      ),
    );
  });

  it('carga sedes con la ruta de opciones de red, avanza a la página siguiente y avisa «Volver a cargar» si falla', async () => {
    const firstSite: RouterSiteOptionDto = {
      id: 'site-first',
      name: 'Centro de red',
      siteType: OrganizationSiteType.NOC,
      isActive: true,
    };
    const secondSite: RouterSiteOptionDto = {
      id: 'site-second',
      name: 'Base técnica',
      siteType: OrganizationSiteType.TECH_BASE,
      isActive: false,
    };
    jest
      .mocked(networkApi.listRouterSiteOptions)
      .mockResolvedValueOnce({
        data: [firstSite],
        meta: emptyPageListMeta({ page: 1, total: 101, totalPages: 2, hasMore: true }, 100),
      })
      .mockResolvedValueOnce({
        data: [secondSite],
        meta: emptyPageListMeta({ page: 2, total: 101, totalPages: 2, hasMore: false }, 100),
      });
    await openDialog();

    const siteSelect = await screen.findByRole('combobox', { name: 'Sede' });
    await waitFor(() => expect(siteSelect).toBeEnabled());
    fireEvent.click(siteSelect);
    expect(
      await screen.findByRole('option', { name: /Centro de red.*Activa/ }),
    ).toBeInTheDocument();
    expect(networkApi.listRouterSiteOptions).toHaveBeenNthCalledWith(1, { page: 1, limit: 100 });
    fireEvent.click(screen.getByRole('button', { name: 'Cargar más sedes' }));
    // Cargar más no elige nada: el listbox se cierra y el valor sigue en «Sin sede asociada».
    await waitFor(() =>
      expect(
        screen.queryByRole('option', { name: /Base técnica.*Inactiva/ }),
      ).not.toBeInTheDocument(),
    );
    expect(siteSelect).toHaveTextContent('Sin sede asociada');
    expect(networkApi.listRouterSiteOptions).toHaveBeenNthCalledWith(2, { page: 2, limit: 100 });
  });

  it('un error al cargar sedes avisa dentro del diálogo con «Volver a cargar»', async () => {
    jest
      .mocked(networkApi.listRouterSiteOptions)
      .mockRejectedValueOnce(new ApiError(500, 'X', 'falló'));
    await openDialog();
    expect(await screen.findByText('No pudimos cargar las sedes')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Volver a cargar' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Nombre del router' })).toBeEnabled();
  });

  it('mantiene visible pero no seleccionable la sede inactiva ya asociada al editar', async () => {
    const currentInactiveSite: RouterSiteOptionDto = {
      id: router.organizationSiteId as string,
      name: 'Sede actual',
      siteType: OrganizationSiteType.NOC,
      isActive: false,
    };
    jest.mocked(networkApi.listRouterSiteOptions).mockResolvedValueOnce({
      data: [currentInactiveSite],
      meta: emptyPageListMeta({ page: 1, total: 1, totalPages: 1 }, 100),
    });
    await openDialog({ router });

    const siteSelect = await screen.findByRole('combobox', { name: 'Sede' });
    await waitFor(() => expect(siteSelect).toHaveTextContent(/Sede actual/));
    fireEvent.click(siteSelect);
    expect(await screen.findByRole('option', { name: /Sede actual.*Inactiva/ })).toBeDisabled();
  });

  it('no solicita opciones de sede a una persona sin permiso de gestión', async () => {
    await openDialog({ canManage: false });
    expect(await screen.findByRole('combobox', { name: 'Sede' })).toBeDisabled();
    expect(networkApi.listRouterSiteOptions).not.toHaveBeenCalled();
  });
});
