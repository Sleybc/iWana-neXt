import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PersonType, VatResponsibility } from '@iwana/shared';
import { ApiError, type SubscriberRecord } from '@/lib/api-client';
import { SubscriberFiscalSection } from './SubscriberFiscalSection';
import { SubscriberSections } from './SubscriberSections';

function buildSubscriber(overrides: Partial<SubscriberRecord> = {}): SubscriberRecord {
  return {
    id: 'subscriber-1',
    tenantId: 'tenant-1',
    partyId: 'party-1',
    userId: null,
    privacyRestricted: false,
    anonymizedAt: null,
    anonymizedRequestId: null,
    privacyMarks: [],
    personType: 'NATURAL' as SubscriberRecord['personType'],
    customerSegment: 'RESIDENTIAL' as SubscriberRecord['customerSegment'],
    documentType: null,
    firstName: null,
    lastName: null,
    stratum: null,
    birthDate: null,
    nit: null,
    nitVerificationDigit: null,
    businessName: null,
    commercialName: null,
    legalRepresentative: null,
    altContactName: null,
    contactPending: false,
    whatsapp: null,
    vatTreatment: 'TAXED' as SubscriberRecord['vatTreatment'],
    taxRegime: null,
    vatResponsibility: null,
    rutResponsibilities: [],
    fiscalCompleteness: {
      complete: false,
      missing: ['VAT_RESPONSIBILITY', 'RUT_RESPONSIBILITIES'],
    },
    address: null,
    neighborhood: null,
    city: null,
    department: null,
    postalCode: null,
    latitude: null,
    longitude: null,
    coverageNodeId: null,
    expedienteId: null,
    convertedAt: null,
    activatedAt: null,
    manualOverrideReason: null,
    status: 'ACTIVE' as SubscriberRecord['status'],
    hasLiveContracts: false,
    externalId: null,
    createdBy: null,
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    deletedAt: null,
    ...overrides,
  };
}

describe('SubscriberSections privacy states', () => {
  it('does not expose edit controls for a blocked record', () => {
    render(
      <SubscriberSections
        subscriber={buildSubscriber({ privacyRestricted: true })}
        onSave={jest.fn(async () => undefined)}
      />,
    );

    expect(screen.getByRole('status')).toHaveTextContent('Datos bloqueados');
    expect(screen.queryByRole('button', { name: 'Guardar cambios' })).not.toBeInTheDocument();
  });

  it('labels erased personal fields and keeps the sections read-only', () => {
    render(
      <SubscriberSections
        subscriber={buildSubscriber({ anonymizedAt: '2026-10-01T12:00:00.000Z' })}
        onSave={jest.fn(async () => undefined)}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Datos del suscriptor' })).toBeInTheDocument();
    expect(screen.getAllByText('Anonimizado').length).toBeGreaterThan(1);
    expect(screen.queryByRole('button', { name: 'Guardar cambios' })).not.toBeInTheDocument();
  });
});

describe('Datos fiscales (pestaña Tributario) — RUT condicional', () => {
  it('guarda datos fiscales sin responsabilidades para una persona natural no responsable', async () => {
    const user = userEvent.setup();
    const onSave = jest.fn().mockResolvedValue(undefined);
    render(
      <SubscriberFiscalSection
        subscriber={buildSubscriber({
          vatResponsibility: null,
          rutResponsibilities: [],
        })}
        onSave={onSave}
      />,
    );

    const fiscal = screen.getByRole('region', { name: 'Datos fiscales' });
    expect(within(fiscal).getByText('Responsabilidades del RUT (opcional)')).toBeInTheDocument();
    expect(
      within(fiscal).getByText(
        'Opcional si la persona no tiene RUT. Al facturar se informa como "No aplica, otros".',
      ),
    ).toBeInTheDocument();

    await user.click(within(fiscal).getByRole('radio', { name: 'No responsable' }));
    await user.click(within(fiscal).getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        vatResponsibility: VatResponsibility.NO_RESPONSABLE,
        rutResponsibilities: [],
      }),
    );
  });

  it('exige responsabilidades cuando la persona es jurídica aunque no responda por IVA', async () => {
    const user = userEvent.setup();
    const onSave = jest.fn().mockResolvedValue(undefined);
    render(
      <SubscriberFiscalSection
        subscriber={buildSubscriber({
          personType: PersonType.JURIDICA,
          vatResponsibility: VatResponsibility.NO_RESPONSABLE,
          rutResponsibilities: [],
        })}
        onSave={onSave}
      />,
    );

    const fiscal = screen.getByRole('region', { name: 'Datos fiscales' });
    await user.click(within(fiscal).getByRole('button', { name: 'Guardar cambios' }));

    expect(
      within(fiscal).getByText('Selecciona al menos una responsabilidad del RUT.'),
    ).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('muestra el error al cambiar a responsable y deja guardar al elegir un código', async () => {
    const user = userEvent.setup();
    const onSave = jest.fn().mockResolvedValue(undefined);
    render(
      <SubscriberFiscalSection
        subscriber={buildSubscriber({
          vatResponsibility: VatResponsibility.NO_RESPONSABLE,
          rutResponsibilities: [],
        })}
        onSave={onSave}
      />,
    );

    const fiscal = screen.getByRole('region', { name: 'Datos fiscales' });
    await user.click(within(fiscal).getByRole('radio', { name: 'Responsable' }));
    expect(
      within(fiscal).getByText('Selecciona al menos una responsabilidad del RUT.'),
    ).toBeInTheDocument();

    await user.click(within(fiscal).getByRole('button', { name: 'Guardar cambios' }));
    expect(onSave).not.toHaveBeenCalled();

    await user.click(within(fiscal).getByRole('checkbox', { name: /Gran contribuyente/ }));
    await user.click(within(fiscal).getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        vatResponsibility: VatResponsibility.RESPONSABLE,
        rutResponsibilities: ['O-13'],
      }),
    );
  });

  it('bloquea el cambio a persona jurídica sin RUT guardado y remite a Tributario', async () => {
    const user = userEvent.setup();
    const onSave = jest.fn().mockResolvedValue(undefined);
    render(
      <SubscriberSections
        subscriber={buildSubscriber({
          personType: PersonType.NATURAL,
          vatResponsibility: VatResponsibility.NO_RESPONSABLE,
          rutResponsibilities: [],
        })}
        onSave={onSave}
      />,
    );

    const identification = screen.getByRole('region', { name: 'Identificación' });
    expect(screen.queryByRole('region', { name: 'Datos fiscales' })).toBeNull();
    await user.click(within(identification).getByRole('button', { name: 'Editar identificación' }));
    await user.click(within(identification).getByRole('combobox', { name: 'Tipo de persona' }));
    await user.click(screen.getByRole('option', { name: 'Persona jurídica' }));
    await user.click(within(identification).getByRole('button', { name: 'Guardar cambios' }));

    expect(
      within(identification).getByText(
        'Registra primero las responsabilidades del RUT en la pestaña Tributario.',
      ),
    ).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('deshabilita guardar sin cambios y permite descartar los pendientes', async () => {
    const user = userEvent.setup();
    const onSave = jest.fn().mockResolvedValue(undefined);
    render(
      <SubscriberFiscalSection
        subscriber={buildSubscriber({
          vatResponsibility: VatResponsibility.NO_RESPONSABLE,
          rutResponsibilities: [],
        })}
        onSave={onSave}
      />,
    );

    const fiscal = screen.getByRole('region', { name: 'Datos fiscales' });
    expect(within(fiscal).getByRole('button', { name: 'Guardar cambios' })).toBeDisabled();
    expect(within(fiscal).queryByRole('button', { name: 'Descartar' })).toBeNull();

    await user.click(within(fiscal).getByRole('radio', { name: 'Responsable' }));
    expect(within(fiscal).getByRole('button', { name: 'Guardar cambios' })).toBeEnabled();
    await user.click(within(fiscal).getByRole('button', { name: 'Descartar' }));

    expect(within(fiscal).getByRole('radio', { name: 'No responsable' })).toBeChecked();
    expect(within(fiscal).getByRole('button', { name: 'Guardar cambios' })).toBeDisabled();
    expect(onSave).not.toHaveBeenCalled();
  });
});

describe('SubscriberSections — lectura y edición por sección', () => {
  it('abre en lectura con los datos guardados y la fecha de alta', () => {
    render(
      <SubscriberSections
        subscriber={buildSubscriber({
          firstName: 'Ana',
          lastName: 'Rojas',
          phone: '3001112233',
          address: 'CR 2 2 02',
          convertedAt: '2018-02-10T05:00:00.000Z',
        })}
        onSave={jest.fn(async () => undefined)}
      />,
    );
    const identification = screen.getByRole('region', { name: 'Identificación' });
    expect(within(identification).getByText('Ana')).toBeInTheDocument();
    expect(within(identification).getByText('Cliente desde')).toBeInTheDocument();
    expect(within(identification).getByText('10 de febrero de 2018')).toBeInTheDocument();
    expect(within(identification).queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Guardar cambios' })).toBeNull();
    for (const section of ['identificación', 'contacto', 'dirección']) {
      expect(screen.getByRole('button', { name: `Editar ${section}` })).toBeInTheDocument();
    }
    expect(
      within(screen.getByRole('region', { name: 'Contacto' })).getByText('3001112233'),
    ).toBeInTheDocument();
  });

  it('abre Contacto en edición cuando no hay correo ni teléfono', () => {
    render(
      <SubscriberSections subscriber={buildSubscriber()} onSave={jest.fn(async () => undefined)} />,
    );
    const contact = screen.getByRole('region', { name: 'Contacto' });
    expect(within(contact).getByLabelText('Correo principal')).toBeInTheDocument();
    expect(within(contact).queryByRole('button', { name: 'Editar contacto' })).toBeNull();
  });

  it('«Guardar cambios» solo se habilita con cambios y «Cancelar» descarta y vuelve a la lectura', async () => {
    const user = userEvent.setup();
    const onSave = jest.fn(async () => undefined);
    render(
      <SubscriberSections subscriber={buildSubscriber({ phone: '3001112233' })} onSave={onSave} />,
    );
    const contact = screen.getByRole('region', { name: 'Contacto' });
    await user.click(within(contact).getByRole('button', { name: 'Editar contacto' }));
    const save = within(contact).getByRole('button', { name: 'Guardar cambios' });
    expect(save).toBeDisabled();

    await user.type(within(contact).getByLabelText('Contacto alternativo'), 'Vecina');
    expect(save).toBeEnabled();
    await user.click(within(contact).getByRole('button', { name: 'Cancelar' }));

    expect(within(contact).queryByLabelText('Contacto alternativo')).toBeNull();
    expect(within(contact).queryByText('Vecina')).toBeNull();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('guarda la sección y vuelve a la lectura; si falla, sigue en edición con el error', async () => {
    const user = userEvent.setup();
    const onSave = jest
      .fn()
      .mockRejectedValueOnce(new Error('falla'))
      .mockResolvedValueOnce(undefined);
    render(
      <SubscriberSections subscriber={buildSubscriber({ phone: '3001112233' })} onSave={onSave} />,
    );
    const contact = screen.getByRole('region', { name: 'Contacto' });
    await user.click(within(contact).getByRole('button', { name: 'Editar contacto' }));
    await user.type(within(contact).getByLabelText('Contacto alternativo'), 'Vecina');
    await user.click(within(contact).getByRole('button', { name: 'Guardar cambios' }));
    expect(
      await within(contact).findByText('No fue posible guardar el contacto.'),
    ).toBeInTheDocument();
    expect(within(contact).getByLabelText('Contacto alternativo')).toHaveValue('Vecina');

    await user.click(within(contact).getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() =>
      expect(within(contact).getByRole('button', { name: 'Editar contacto' })).toBeInTheDocument(),
    );
    expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ altContactName: 'Vecina' }));
  });
});

describe('SubscriberSections — guardado rechazado por protección de datos', () => {
  it.each([
    [
      'PRIVACY_DATA_BLOCKED',
      'No se guardaron los cambios: los datos de este suscriptor o de su representante legal están bloqueados.',
    ],
    [
      'PRIVACY_TITULAR_ANONYMIZED',
      'Los datos de este suscriptor fueron anonimizados y ya no se pueden modificar.',
    ],
  ])('explica %s al guardar el contacto', async (code, message) => {
    const user = userEvent.setup();
    const onSave = jest.fn().mockRejectedValue(new ApiError(409, code, 'texto de la API'));
    render(
      <SubscriberSections subscriber={buildSubscriber({ phone: '3001112233' })} onSave={onSave} />,
    );
    const contact = screen.getByRole('region', { name: 'Contacto' });
    await user.click(within(contact).getByRole('button', { name: 'Editar contacto' }));
    await user.type(within(contact).getByLabelText('Contacto alternativo'), 'Vecina');
    await user.click(within(contact).getByRole('button', { name: 'Guardar cambios' }));

    expect(await screen.findByText(message)).toBeInTheDocument();
  });
});
