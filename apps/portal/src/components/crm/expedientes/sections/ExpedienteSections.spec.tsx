import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ShieldCheck } from 'lucide-react';
import type { CompletenessResult, ExpedienteRecord } from '@/lib/api-client';
import { AsideCard } from '../AsideCard';
import type { PendingRow } from '../expediente-overview';
import { ExpedienteSections } from './ExpedienteSections';

// Claves que la sección evalúa (ADR-120 ola 5); cada prueba negativa retira la suya.
const mockGranted = new Set<string>();
const mockPermissions = {
  status: 'ready',
  effectivePermissions: mockGranted,
  hasPermission: (permission: string) => mockGranted.has(permission),
};
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => mockPermissions,
}));
jest.mock('./LocationMap', () => ({
  LocationMap: () => <div role="region" aria-label="Mapa de la ubicación" />,
}));
jest.mock('./useCommercialSelections', () => ({
  useCommercialSelections: () => ({
    planId: null,
    selectedPlanItem: null,
    selectedProducts: [],
    selectedServices: [],
  }),
}));
jest.mock('./CommercialInterestSection', () => ({
  CommercialInterestSection: () => <div>Mock interés comercial</div>,
}));

const MANAGE = 'crm.expedientes.manage';

const expediente = {
  id: 'expediente-1',
  status: 'NUEVO_POTENCIAL',
  privacyRestricted: false,
  personType: 'PERSONA_NATURAL',
  firstName: 'Laura',
  lastName: 'Prueba',
  phonePrimary: '3000000001',
} as unknown as ExpedienteRecord;

const missing = (sectionKey: string, fieldKey: string) => ({
  sectionKey,
  sectionLabel: sectionKey,
  fieldKey,
  fieldLabel: fieldKey,
});

const completeness = {
  missingRequirements: [
    missing('contact', 'emailPrimaryEncrypted'),
    missing('identification', 'identityVerified'),
  ],
} as unknown as CompletenessResult;

const contactRow: PendingRow = {
  key: 'missing:contact',
  level: 'blocks',
  text: 'Contacto: falta correo principal',
  order: 2,
  fields: ['emailPrimaryEncrypted'],
  target: { kind: 'section', section: 'contact', name: 'Contacto' },
};

type Props = React.ComponentProps<typeof ExpedienteSections>;

const onSaveSection = jest.fn<
  ReturnType<Props['onSaveSection']>,
  Parameters<Props['onSaveSection']>
>();

function view(overrides: Partial<Props> = {}) {
  return (
    <ExpedienteSections
      expediente={expediente}
      completeness={completeness}
      pendingRows={[]}
      onSaveSection={onSaveSection}
      {...overrides}
    />
  );
}

const headings = () =>
  screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent);
const card = (section: string) =>
  within(document.querySelector<HTMLElement>(`[data-expediente-section="${section}"]`)!);
const edit = (title: string) =>
  fireEvent.click(screen.getByRole('button', { name: `Editar ${title}` }));
const save = async (section: string) => {
  await act(async () => {
    fireEvent.click(card(section).getByRole('button', { name: 'Guardar' }));
  });
};

describe('ExpedienteSections', () => {
  beforeEach(() => {
    mockGranted.clear();
    [MANAGE, 'crm.subscribers.contact.read', 'crm.subscribers.address.read'].forEach((key) =>
      mockGranted.add(key),
    );
    onSaveSection.mockReset();
    onSaveSection.mockResolvedValue({ ok: true, refreshed: true });
  });

  it('muestra los datos a la vista, en el orden de una columna', () => {
    render(view());

    expect(headings()).toEqual([
      'Identificación',
      'Contacto',
      'Dirección',
      'Interés del cliente',
      'Viabilidad técnica',
    ]);
    expect(card('contact').getByText('3000000001')).toBeInTheDocument();
    expect(screen.getByText('Aún no hay dirección de instalación.')).toBeInTheDocument();
    expect(screen.getByText('Aún no se sabe qué plan le interesa.')).toBeInTheDocument();
    expect(screen.getByText('Aún no se ha evaluado si se puede instalar.')).toBeInTheDocument();
  });

  it('con ancho suficiente reparte las tarjetas en dos columnas', () => {
    const width = jest.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900);
    const previous = window.ResizeObserver;
    window.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    render(view());

    expect(headings()).toEqual([
      'Identificación',
      'Dirección',
      'Contacto',
      'Interés del cliente',
      'Viabilidad técnica',
    ]);
    width.mockRestore();
    window.ResizeObserver = previous;
  });

  it('CA-05: solo una tarjeta edita a la vez', () => {
    render(view());
    edit('Contacto');

    for (const title of ['Identificación', 'Dirección', 'Viabilidad técnica']) {
      expect(screen.getByRole('button', { name: `Editar ${title}` })).toBeDisabled();
    }
    expect(screen.getByRole('button', { name: 'Agregar dirección' })).toBeDisabled();
  });

  it('avisa que hay cambios sin guardar y deja de avisar al descartarlos', () => {
    const onDirtyChange = jest.fn();
    render(view({ onDirtyChange }));
    edit('Contacto');
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);

    fireEvent.change(screen.getByLabelText('Correo principal'), {
      target: { value: 'a@example.test' },
    });
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);

    fireEvent.click(card('contact').getByRole('button', { name: 'Cancelar' }));
    fireEvent.click(card('contact').getByRole('button', { name: 'Descartar cambios' }));
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    expect(onSaveSection).not.toHaveBeenCalled();
  });

  it('guarda solo la sección editada y avisa de lo que queda por completar', async () => {
    render(view());
    edit('Contacto');
    fireEvent.change(screen.getByLabelText('Correo principal'), {
      target: { value: 'a@example.test' },
    });
    await save('contact');

    expect(onSaveSection).toHaveBeenCalledTimes(1);
    expect(onSaveSection).toHaveBeenCalledWith('contact', { emailPrimary: 'a@example.test' });
    expect(screen.getByText('Guardado. Completa el resto cuando lo tengas.')).toBeInTheDocument();
  });

  it('si la ficha no se pudo releer no afirma que quedó guardado', async () => {
    onSaveSection.mockResolvedValue({ ok: true, refreshed: false });
    render(view());
    edit('Contacto');
    await save('contact');

    expect(screen.queryByText(/^Guardado\./)).toBeNull();
    expect(screen.queryByText('Cambios guardados.')).toBeNull();
  });

  it('el error del servidor conserva lo escrito', async () => {
    onSaveSection.mockResolvedValue({ ok: false, message: 'No fue posible guardar la sección.' });
    render(view());
    edit('Contacto');
    fireEvent.change(screen.getByLabelText('Correo principal'), {
      target: { value: 'a@example.test' },
    });
    await save('contact');

    expect(screen.getByText('No fue posible guardar la sección.')).toBeInTheDocument();
    expect(screen.getByLabelText('Correo principal')).toHaveValue('a@example.test');
  });

  it('releer la ficha no borra lo escrito en la tarjeta abierta', () => {
    const { rerender } = render(view());
    edit('Contacto');
    fireEvent.change(screen.getByLabelText('Correo principal'), {
      target: { value: 'a@example.test' },
    });

    rerender(view({ expediente: { ...expediente, phonePrimary: '3000000009' } }));

    expect(screen.getByLabelText('Correo principal')).toHaveValue('a@example.test');
  });

  it('CA-06: «Viable» sin sustento marca cada campo y no llama a la API', async () => {
    render(view({ expediente: { ...expediente, feasibility: 'VIABLE' } as ExpedienteRecord }));
    edit('Viabilidad técnica');
    await save('technical_feasibility');

    expect(onSaveSection).not.toHaveBeenCalled();
    expect(screen.getByText('Marca al menos una opción.')).toBeInTheDocument();
    expect(screen.getAllByText('Selecciona una opción.')).toHaveLength(3);
    expect(screen.getByText('Corrige los campos marcados')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Fibra óptica' })).toHaveFocus();
  });

  it('«+ Agregar» abre la edición en el campo que falta', () => {
    render(view());
    fireEvent.click(screen.getByRole('button', { name: 'Agregar correo principal' }));

    expect(screen.getByLabelText('Correo principal')).toHaveFocus();
  });

  it('CA-10: sin crm.expedientes.manage no ofrece ninguna acción de edición', () => {
    mockGranted.delete(MANAGE);
    render(view());

    expect(screen.queryByRole('button')).toBeNull();
  });

  it('CA-10: sin permiso de contacto dice «Restringido por tu rol» y no pide agregarlo', () => {
    mockGranted.delete('crm.subscribers.contact.read');
    render(view({ expediente: { ...expediente, phonePrimary: null } }));

    expect(card('contact').getAllByText('Restringido por tu rol').length).toBeGreaterThan(0);
    expect(
      card('contact').queryByRole('button', { name: 'Agregar teléfono alternativo' }),
    ).toBeNull();
  });

  it('sin lectura de contacto en la oportunidad, ni «asignados»: solo lectura y sin «+ Agregar»', async () => {
    mockGranted.delete('crm.subscribers.contact.read');
    mockGranted.add('crm.subscribers.contact.read_assigned');
    render(view({ expediente: { ...expediente, phonePrimary: null } }));

    expect(card('contact').queryByRole('button', { name: 'Agregar correo principal' })).toBeNull();
    edit('Contacto');
    for (const label of [
      'Teléfono principal',
      'Correo principal',
      'Contacto alternativo',
      'Teléfono alternativo',
    ]) {
      expect(screen.getByLabelText(label)).toHaveAttribute('readonly');
    }
    await save('contact');

    expect(onSaveSection).toHaveBeenCalledWith('contact', {});
  });

  it('sin lectura de dirección no deja escribirla ni la pide', () => {
    mockGranted.delete('crm.subscribers.address.read');
    render(
      view({
        completeness: {
          missingRequirements: [missing('address', 'address'), missing('address', 'postalCode')],
        } as unknown as CompletenessResult,
      }),
    );

    expect(card('location').queryByRole('button', { name: /^Agregar/ })).toBeNull();
    expect(card('location').queryByText(/^Falta/)).toBeNull();
    edit('Dirección');
    for (const name of ['Dirección', 'Sector o barrio', 'Código postal']) {
      expect(card('location').getByRole('textbox', { name })).toHaveAttribute('readonly');
    }
    expect(screen.getByRole('combobox', { name: 'Municipio' })).toBeDisabled();
  });

  it('el documento restringido es de solo lectura, no se pide y nunca se envía', async () => {
    render(
      view({
        expediente: {
          ...expediente,
          documentNumber: '••••5678',
          documentNumberRestricted: true,
        } as ExpedienteRecord,
        completeness: {
          missingRequirements: [missing('identification', 'documentNumberEncrypted')],
        } as unknown as CompletenessResult,
      }),
    );

    expect(card('identification').queryByText(/^Falta/)).toBeNull();
    edit('Identificación');
    expect(screen.getByLabelText('Número de documento')).toHaveAttribute('readonly');
    fireEvent.change(screen.getByLabelText('Nombres'), { target: { value: 'Ana' } });
    await save('identification');

    expect(onSaveSection).toHaveBeenCalledWith('identification', {
      personType: 'PERSONA_NATURAL',
      firstName: 'Ana',
    });
  });

  it.each([
    { source: 'Feria de prueba', sent: {} },
    { source: null, sent: { acquisitionChannel: 'OTRO', sourceDetail: null } },
  ])('sin canal guardado y fuente $source, Interés envía $sent', async ({ source, sent }) => {
    render(
      view({
        expediente: {
          ...expediente,
          source,
          acquisitionChannel: null,
          interestedPlanId: 'plan-1',
        } as unknown as ExpedienteRecord,
      }),
    );
    edit('Interés del cliente');
    await save('commercial_interest');

    expect(onSaveSection).toHaveBeenCalledWith('commercial_interest', sent);
  });

  it('el error de un campo desaparece al corregirlo', async () => {
    render(view());
    edit('Contacto');
    fireEvent.change(screen.getByLabelText('Correo principal'), { target: { value: 'x' } });
    await save('contact');
    expect(screen.getByText('Escribe un correo válido.')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Correo principal'), {
      target: { value: 'a@example.test' },
    });

    expect(screen.queryByText('Escribe un correo válido.')).toBeNull();
    expect(screen.queryByText('Corrige el campo marcado')).toBeNull();
  });

  it('desmarcar la opción recomendada la limpia', async () => {
    render(
      view({
        expediente: {
          ...expediente,
          feasibility: 'VIABLE',
          candidateTechnologies: ['FIBER', 'RADIO'],
          availableTechnology: 'FIBER',
          technicalConfidence: 'HIGH',
          evaluationSource: 'TECHNICAL_SITE_VISIT',
        } as unknown as ExpedienteRecord,
      }),
    );
    edit('Viabilidad técnica');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Fibra óptica' }));
    await save('technical_feasibility');

    expect(screen.getByText('Selecciona una opción.')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: /Opción recomendada/ })).not.toHaveTextContent(
      'Fibra óptica',
    );
    expect(onSaveSection).not.toHaveBeenCalled();
  });

  it.each(['authorizations', 'document_support'] as const)(
    'desde «Pendientes» enfoca el título de la tarjeta lateral %s',
    async (section) => {
      const onSectionFocused = jest.fn();
      render(
        <>
          {view({ focusSection: section, onSectionFocused })}
          <AsideCard section={section} title="Tarjeta lateral" icon={ShieldCheck}>
            contenido
          </AsideCard>
        </>,
      );

      await waitFor(() => expect(onSectionFocused).toHaveBeenCalled());
      expect(screen.getByRole('heading', { name: 'Tarjeta lateral' })).toHaveFocus();
    },
  );

  describe('a dos columnas', () => {
    const previous = window.ResizeObserver;
    beforeEach(() => {
      jest.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900);
      window.ResizeObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      } as unknown as typeof ResizeObserver;
    });
    afterEach(() => {
      jest.restoreAllMocks();
      window.ResizeObserver = previous;
    });

    it.each(['identification', 'location'] as const)(
      'el foco pedido desde «Pendientes» sobrevive al reparto: %s',
      async (section) => {
        const onSectionFocused = jest.fn();
        render(view({ focusSection: section, onSectionFocused }));

        await waitFor(() => expect(onSectionFocused).toHaveBeenCalledTimes(1));
        expect(document.activeElement?.tagName).toBe('H2');
        expect(document.activeElement?.closest('[data-expediente-section]')).toHaveAttribute(
          'data-expediente-section',
          section,
        );
      },
    );

    it('Dirección solo se estira cuando hay mapa', () => {
      const wrapper = () => document.querySelector('[data-expediente-section="location"]');
      const { unmount } = render(view());
      expect(wrapper()).not.toHaveClass('flex-1');
      unmount();

      render(
        view({
          expediente: { ...expediente, latitude: 4.5, longitude: -74.4 } as ExpedienteRecord,
        }),
      );
      expect(wrapper()).toHaveClass('flex-1');
    });
  });

  it('el aviso de cada tarjeta sale de «Pendientes» y de lo que falta', () => {
    render(view({ pendingRows: [contactRow] }));

    expect(card('contact').getByText('Bloquea avanzar')).toBeInTheDocument();
    expect(card('identification').getByText('Falta 1')).toBeInTheDocument();
    expect(card('commercial_interest').getByText('Completa')).toBeInTheDocument();
  });

  it('en «Descartado» no muestra avisos de avance', () => {
    render(
      view({
        expediente: { ...expediente, status: 'DESCARTADO' } as ExpedienteRecord,
        pendingRows: [contactRow],
      }),
    );

    expect(screen.queryByText('Bloquea avanzar')).toBeNull();
    expect(screen.queryByText('Completa')).toBeNull();
  });

  it.each(['contact', 'technical_feasibility'] as const)(
    'al pedir la sección %s enfoca su título y avisa',
    async (section) => {
      const onSectionFocused = jest.fn();
      render(view({ focusSection: section, onSectionFocused }));

      await waitFor(() => expect(onSectionFocused).toHaveBeenCalled());
      expect(document.activeElement?.tagName).toBe('H2');
      expect(document.activeElement?.closest('[data-expediente-section]')).toHaveAttribute(
        'data-expediente-section',
        section,
      );
    },
  );

  it.each([
    ['bloqueada', { privacyRestricted: true }],
    ['sin indicador de privacidad', { privacyRestricted: undefined }],
  ])('no muestra datos ni controles con la oportunidad %s', (_case, privacy) => {
    render(view({ expediente: { ...expediente, ...privacy } as ExpedienteRecord }));

    expect(screen.getByRole('status')).toHaveTextContent('Datos bloqueados');
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText('3000000001')).toBeNull();
  });

  it('muestra marcadores de anonimización en lugar de las tarjetas', () => {
    render(
      view({
        expediente: {
          ...expediente,
          anonymizedAt: '2026-10-01T12:00:00.000Z',
          anonymizedRequestId: 'request-1',
        } as ExpedienteRecord,
      }),
    );

    expect(screen.getByRole('heading', { name: 'Datos de la oportunidad' })).toBeInTheDocument();
    expect(screen.getAllByText('Anonimizado')).toHaveLength(10);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
