import { render, screen } from '@testing-library/react';
import type { ExpedienteSubscriberSummary } from '@/lib/api-client';
import {
  ExpedienteConversionBanner,
  getExpedienteConversionFailureMessage,
} from './ExpedienteConversionBanner';

const pendingFailure = {
  eventName: 'crm.expediente.ready-for-installation',
  errorCode: 'SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED',
  attempts: 2,
  lastFailedAt: '2026-10-15T12:00:00.000Z',
};

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

describe('ExpedienteConversionBanner', () => {
  it('E5: con el suscriptor activo conserva el aviso vigente y el acceso a su ficha', () => {
    render(
      <ExpedienteConversionBanner
        status="INSTALACION_AGENDADA"
        subscriberSummary={{ id: 'sub-1', status: 'ACTIVE', fullName: 'Laura Pérez' }}
      />,
    );
    expect(
      screen.getByText('Esta oportunidad ya fue convertida a suscriptor.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('La operación posterior se gestiona desde Suscriptores.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ir al suscriptor' })).toHaveAttribute(
      'href',
      '/dashboard/crm/subscribers/sub-1',
    );
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('E5: sin resumen del suscriptor muestra el aviso sin acceso', () => {
    render(<ExpedienteConversionBanner status="CLIENTE_ACTIVO" />);
    expect(
      screen.getByText('Esta oportunidad ya fue convertida a suscriptor.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Ir al suscriptor' })).not.toBeInTheDocument();
  });

  it('returns null for non-converted statuses', () => {
    const { container } = render(<ExpedienteConversionBanner status="NUEVO_POTENCIAL" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('returns null for PRECALIFICADO status', () => {
    const { container } = render(<ExpedienteConversionBanner status="PRECALIFICADO" />);
    expect(container).toBeEmptyDOMElement();
  });

  it.each([
    [
      'SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED',
      'crm.expediente.ready-for-installation',
      'No se creó el suscriptor: falta la autorización de tratamiento de datos. Regístrala en Consentimientos y vuelve a intentarlo.',
    ],
    [
      'PRIVACY_LEGAL_TEXT_NOT_PUBLISHED',
      'crm.expediente.ready-for-installation',
      'No se creó el suscriptor: la empresa no tiene publicado el texto de autorización. Pide a quien administra la privacidad que lo publique.',
    ],
    [
      'SUBSCRIBER_STRATUM_INVALID',
      'crm.expediente.ready-for-installation',
      'No se creó el suscriptor: revisa el estrato en Dirección. Indica un estrato de 1 a 6 o, si el cliente no es residencial, elige 0.',
    ],
    [
      'CONVERSION_FAILED',
      'crm.expediente.ready-for-installation',
      'No se pudo completar la conversión. Vuelve a intentarlo; si el problema continúa, contacta a soporte.',
    ],
  ])('muestra copy de producto para %s', (errorCode, eventName, expectedMessage) => {
    const failure = { ...pendingFailure, errorCode, eventName };
    render(
      <ExpedienteConversionBanner status="LISTO_PARA_INSTALACION" conversionFailure={failure} />,
    );

    expect(screen.getByText(expectedMessage)).toBeInTheDocument();
    expect(screen.queryByText(errorCode)).not.toBeInTheDocument();
    expect(screen.queryByText(eventName)).not.toBeInTheDocument();
  });

  it('usa el mensaje general si falta el contacto en otro evento', () => {
    expect(
      getExpedienteConversionFailureMessage({
        ...pendingFailure,
        errorCode: 'SUBSCRIBER_CONTACT_REQUIRED',
      }),
    ).toBe(
      'No se pudo completar la conversión. Vuelve a intentarlo; si el problema continúa, contacta a soporte.',
    );
  });

  it('ofrece reintentar solo cuando el usuario tiene permiso y ejecuta la acción', () => {
    const onRetryConversion = jest.fn();
    const { rerender } = render(
      <ExpedienteConversionBanner
        status="LISTO_PARA_INSTALACION"
        conversionFailure={pendingFailure}
        canRetryConversion
        onRetryConversion={onRetryConversion}
      />,
    );

    screen.getByRole('button', { name: 'Reintentar conversión' }).click();
    expect(onRetryConversion).toHaveBeenCalledTimes(1);

    rerender(
      <ExpedienteConversionBanner
        status="LISTO_PARA_INSTALACION"
        conversionFailure={pendingFailure}
        canRetryConversion={false}
        onRetryConversion={onRetryConversion}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Reintentar conversión' })).not.toBeInTheDocument();
    expect(
      screen.getByText('Pide a un administrador que reintente la conversión.'),
    ).toBeInTheDocument();
    expect(onRetryConversion).toHaveBeenCalledTimes(1);
  });

  it('muestra el siguiente paso para usuarios sin acción de reintento', () => {
    render(
      <ExpedienteConversionBanner
        status="LISTO_PARA_INSTALACION"
        conversionFailure={pendingFailure}
      />,
    );

    expect(
      screen.getByText(getExpedienteConversionFailureMessage(pendingFailure)),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Pide a un administrador que reintente la conversión.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reintentar conversión' })).not.toBeInTheDocument();
  });

  describe('aviso del suscriptor sin activar', () => {
    const ALL_FISCAL = [
      'VAT_RESPONSIBILITY',
      'RUT_RESPONSIBILITIES',
      'NIT_VERIFICATION_DIGIT',
      'LEGAL_REPRESENTATIVE',
    ] as const;
    const base = '/dashboard/crm/subscribers/sub-9';
    const prospect = (
      activationRequirements?: {
        fiscalMissing: (typeof ALL_FISCAL)[number][];
        contactMissing: boolean;
      } | null,
    ) =>
      ({
        id: 'sub-9',
        status: 'PROSPECT',
        fullName: 'Laura Pérez',
        ...(activationRequirements !== undefined ? { activationRequirements } : {}),
      }) as const;
    const everything = prospect({ fiscalMissing: [...ALL_FISCAL], contactMissing: true });
    const nothing = prospect({ fiscalMissing: [], contactMissing: false });
    const noAccess = 'Pide a quien administra suscriptores que los complete.';

    it('UX1 · E2: lista una fila y un enlace por faltante, cada uno con su pestaña', () => {
      render(
        <ExpedienteConversionBanner
          status="LISTO_PARA_INSTALACION"
          subscriberSummary={everything}
        />,
      );

      expect(screen.getByText('El suscriptor aún no está activo')).toBeInTheDocument();
      expect(
        screen.getByText(
          'Se activa solo cuando termina la instalación. Para que no se detenga, completa estos datos en su ficha:',
        ),
      ).toBeInTheDocument();
      const links: [string, string][] = [
        ['Responsabilidad de IVA — ficha del suscriptor, pestaña Tributario', 'tributario'],
        ['Responsabilidades del RUT — ficha del suscriptor, pestaña Tributario', 'tributario'],
        ['Dígito de verificación del NIT — ficha del suscriptor, pestaña Datos', 'datos'],
        ['Representante legal — ficha del suscriptor, pestaña Datos', 'datos'],
        ['Teléfono o correo de contacto — ficha del suscriptor, pestaña Datos', 'datos'],
      ];
      for (const [name, tab] of links) {
        expect(screen.getByRole('link', { name })).toHaveAttribute('href', `${base}?tab=${tab}`);
      }
      expect(screen.getAllByRole('listitem')).toHaveLength(5);
      expect(screen.getByRole('link', { name: 'Ir al suscriptor' })).toHaveAttribute('href', base);
      expect(screen.queryByText(noAccess)).not.toBeInTheDocument();
    });

    it('E2: solo lista los datos que faltan', () => {
      render(
        <ExpedienteConversionBanner
          status="INSTALACION_AGENDADA"
          subscriberSummary={prospect({
            fiscalMissing: ['VAT_RESPONSIBILITY'],
            contactMissing: false,
          })}
        />,
      );
      expect(screen.getAllByRole('listitem')).toHaveLength(1);
      expect(screen.getByRole('link', { name: /Responsabilidad de IVA/ })).toBeInTheDocument();
    });

    it('UX2 · E3: prospecto sin faltantes dice que no le falta ningún dato', () => {
      render(
        <ExpedienteConversionBanner status="LISTO_PARA_INSTALACION" subscriberSummary={nothing} />,
      );

      expect(screen.getByText('El suscriptor aún no está activo')).toBeInTheDocument();
      expect(
        screen.getByText('No le falta ningún dato. Se activa solo cuando termina la instalación.'),
      ).toBeInTheDocument();
      expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Ir al suscriptor' })).toHaveAttribute('href', base);
    });

    it.each([
      'NUEVO_POTENCIAL',
      'PRECALIFICADO',
      'VALIDANDO_COBERTURA',
      'EN_COTIZACION',
      'DESCARTADO',
    ] as const)('UX2 · E1: en %s no hay aviso aunque el suscriptor sea prospecto', (status) => {
      const { container } = render(
        <ExpedienteConversionBanner status={status} subscriberSummary={everything} />,
      );
      expect(container).toBeEmptyDOMElement();
    });

    it('UX3 · E4: «Cliente activo» con prospecto avisa que el suscriptor sigue sin activar', () => {
      render(<ExpedienteConversionBanner status="CLIENTE_ACTIVO" subscriberSummary={everything} />);

      expect(
        screen.getByText('La oportunidad está cerrada, pero el suscriptor sigue sin activar'),
      ).toBeInTheDocument();
      expect(
        screen.getByText('Completa estos datos en su ficha y se activará solo:'),
      ).toBeInTheDocument();
      expect(screen.getAllByRole('listitem')).toHaveLength(5);
      expect(
        screen.queryByText('Esta oportunidad ya fue convertida a suscriptor.'),
      ).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Ir al suscriptor' })).toHaveAttribute('href', base);
    });

    it('E4: sin pendientes pide abrir la ficha para revisarlo', () => {
      render(<ExpedienteConversionBanner status="CLIENTE_ACTIVO" subscriberSummary={nothing} />);

      expect(screen.getByText('Abre la ficha del suscriptor para revisarlo.')).toBeInTheDocument();
      expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Ir al suscriptor' })).toBeInTheDocument();
    });

    it('UX2 · E5: con el suscriptor activo, «Cliente activo» conserva el aviso de conversión', () => {
      render(
        <ExpedienteConversionBanner
          status="CLIENTE_ACTIVO"
          subscriberSummary={{ id: 'sub-9', status: 'ACTIVE', fullName: 'Laura Pérez' }}
        />,
      );
      expect(
        screen.getByText('Esta oportunidad ya fue convertida a suscriptor.'),
      ).toBeInTheDocument();
      expect(screen.queryByText('El suscriptor aún no está activo')).not.toBeInTheDocument();
    });

    it('UX5 · E6: sin acceso a Suscriptores la lista va como texto, sin enlaces ni botón', () => {
      render(
        <ExpedienteConversionBanner
          status="LISTO_PARA_INSTALACION"
          subscriberSummary={everything}
          canOpenSubscriber={false}
        />,
      );

      expect(screen.getByText('El suscriptor aún no está activo')).toBeInTheDocument();
      expect(screen.getAllByRole('listitem')).toHaveLength(5);
      expect(
        screen.getByText('Responsabilidad de IVA — ficha del suscriptor, pestaña Tributario'),
      ).toBeInTheDocument();
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
      expect(screen.getByText(noAccess)).toBeInTheDocument();
    });

    it('UX5 · E6: en E3 y E5 sin acceso no hay enlace ni línea de petición', () => {
      const { rerender } = render(
        <ExpedienteConversionBanner
          status="LISTO_PARA_INSTALACION"
          subscriberSummary={nothing}
          canOpenSubscriber={false}
        />,
      );
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
      expect(screen.queryByText(noAccess)).not.toBeInTheDocument();

      rerender(
        <ExpedienteConversionBanner
          status="INSTALACION_AGENDADA"
          subscriberSummary={{ id: 'sub-9', status: 'ACTIVE', fullName: 'Laura Pérez' }}
          canOpenSubscriber={false}
        />,
      );
      expect(
        screen.getByText('Esta oportunidad ya fue convertida a suscriptor.'),
      ).toBeInTheDocument();
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
      expect(screen.queryByText(noAccess)).not.toBeInTheDocument();
    });

    it('E6: en E4 sin pendientes y sin acceso pide que lo revise quien administra suscriptores', () => {
      render(
        <ExpedienteConversionBanner
          status="CLIENTE_ACTIVO"
          subscriberSummary={nothing}
          canOpenSubscriber={false}
        />,
      );
      expect(
        screen.getByText('Pide a quien administra suscriptores que lo revise.'),
      ).toBeInTheDocument();
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });

    it('accesibilidad: los avisos del suscriptor son role="status" y ninguno es role="alert"', () => {
      const { rerender } = render(
        <ExpedienteConversionBanner
          status="LISTO_PARA_INSTALACION"
          subscriberSummary={everything}
        />,
      );
      expect(screen.getByRole('status')).toHaveTextContent('El suscriptor aún no está activo');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      // El título no estructura la página.
      expect(screen.queryByRole('heading')).not.toBeInTheDocument();

      rerender(
        <ExpedienteConversionBanner status="CLIENTE_ACTIVO" subscriberSummary={everything} />,
      );
      expect(screen.getByRole('status')).toHaveTextContent('el suscriptor sigue sin activar');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('UX11: no muestra claves internas ni la insignia del estado del suscriptor', () => {
      render(
        <ExpedienteConversionBanner
          status="LISTO_PARA_INSTALACION"
          subscriberSummary={everything}
        />,
      );
      expect(
        screen.queryByText(/PROSPECT|SUBSCRIBER_|VAT_RESPONSIBILITY|CONTACT/),
      ).not.toBeInTheDocument();
      expect(screen.queryByText('Prospecto')).not.toBeInTheDocument();
    });
  });

  describe('fallo registrado por datos del suscriptor (E8) y fallo propio (E7)', () => {
    const base = '/dashboard/crm/subscribers/sub-9';
    const withPending: ExpedienteSubscriberSummary = {
      id: 'sub-9',
      status: 'PROSPECT',
      fullName: 'Laura Pérez',
      activationRequirements: { fiscalMissing: ['LEGAL_REPRESENTATIVE'], contactMissing: true },
    };

    it.each([
      ['SUBSCRIBER_FISCAL_DATA_INCOMPLETE', { causeInSubscriber: true }],
      ['SUBSCRIBER_CONTACT_REQUIRED', { causeInSubscriber: true }],
      // Una API anterior no manda `causeInSubscriber`: lo implica el código.
      ['SUBSCRIBER_FISCAL_DATA_INCOMPLETE', {}],
      ['SUBSCRIBER_CONTACT_REQUIRED', {}],
    ])(
      'UX4 · E8: %s %j se trata como aviso del suscriptor, sin reintento ni «conversión pendiente»',
      (errorCode, extra) => {
        render(
          <ExpedienteConversionBanner
            status="INSTALACION_AGENDADA"
            subscriberSummary={withPending}
            conversionFailure={{
              ...pendingFailure,
              eventName: 'crm.expediente.activated',
              errorCode,
              ...extra,
            }}
            canRetryConversion
            onRetryConversion={jest.fn()}
          />,
        );

        expect(screen.getByText('El suscriptor aún no está activo')).toBeInTheDocument();
        expect(screen.queryByText('Hay una conversión pendiente')).not.toBeInTheDocument();
        expect(
          screen.queryByRole('button', { name: 'Reintentar conversión' }),
        ).not.toBeInTheDocument();
        expect(
          screen.queryByText('Pide a un administrador que reintente la conversión.'),
        ).not.toBeInTheDocument();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(screen.getByRole('link', { name: /Representante legal/ })).toHaveAttribute(
          'href',
          `${base}?tab=datos`,
        );
        expect(screen.getByRole('link', { name: /Teléfono o correo de contacto/ })).toHaveAttribute(
          'href',
          `${base}?tab=datos`,
        );
      },
    );

    it('E8 con la oportunidad cerrada se trata como E4', () => {
      render(
        <ExpedienteConversionBanner
          status="CLIENTE_ACTIVO"
          subscriberSummary={withPending}
          conversionFailure={{
            ...pendingFailure,
            errorCode: 'SUBSCRIBER_FISCAL_DATA_INCOMPLETE',
            causeInSubscriber: true,
          }}
        />,
      );
      expect(
        screen.getByText('La oportunidad está cerrada, pero el suscriptor sigue sin activar'),
      ).toBeInTheDocument();
    });

    it('E8: un error inesperado con datos faltantes en el suscriptor se trata como aviso del suscriptor', () => {
      render(
        <ExpedienteConversionBanner
          status="INSTALACION_AGENDADA"
          subscriberSummary={withPending}
          conversionFailure={{
            ...pendingFailure,
            errorCode: 'CONVERSION_FAILED',
            causeInSubscriber: true,
          }}
          canRetryConversion
          onRetryConversion={jest.fn()}
        />,
      );
      expect(screen.getByText('El suscriptor aún no está activo')).toBeInTheDocument();
      expect(screen.queryByText('Hay una conversión pendiente')).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Reintentar conversión' }),
      ).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: /Representante legal/ })).toBeInTheDocument();
    });

    it.each([
      'SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED',
      'PRIVACY_LEGAL_TEXT_NOT_PUBLISHED',
      'SUBSCRIBER_STRATUM_INVALID',
      'CONVERSION_FAILED',
    ])(
      'UX4 · E7: %s muestra solo el aviso de error con reintento y sin lista de pendientes',
      (errorCode) => {
        render(
          <ExpedienteConversionBanner
            status="LISTO_PARA_INSTALACION"
            subscriberSummary={{
              ...withPending,
              activationRequirements: { fiscalMissing: [], contactMissing: false },
            }}
            conversionFailure={{ ...pendingFailure, errorCode, causeInSubscriber: false }}
            canRetryConversion
            onRetryConversion={jest.fn()}
          />,
        );

        expect(screen.getByRole('alert')).toBeInTheDocument();
        expect(screen.getByText('Hay una conversión pendiente')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Reintentar conversión' })).toBeInTheDocument();
        expect(screen.queryByText('El suscriptor aún no está activo')).not.toBeInTheDocument();
        expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
        expect(screen.queryByRole('link')).not.toBeInTheDocument();
      },
    );

    it('el indicador de la API manda sobre el código del fallo', () => {
      render(
        <ExpedienteConversionBanner
          status="LISTO_PARA_INSTALACION"
          subscriberSummary={withPending}
          conversionFailure={{
            ...pendingFailure,
            errorCode: 'SUBSCRIBER_CONTACT_REQUIRED',
            causeInSubscriber: false,
          }}
        />,
      );
      expect(screen.getByText('Hay una conversión pendiente')).toBeInTheDocument();
    });
  });

  describe('casos límite del fallo con causa en el suscriptor', () => {
    const subscriberFailure = {
      ...pendingFailure,
      eventName: 'crm.expediente.activated',
      errorCode: 'SUBSCRIBER_FISCAL_DATA_INCOMPLETE',
      causeInSubscriber: true,
    };
    const prospect = (
      activationRequirements?: ExpedienteSubscriberSummary['activationRequirements'],
    ): ExpedienteSubscriberSummary => ({
      id: 'sub-9',
      status: 'PROSPECT',
      fullName: 'Laura Pérez',
      ...(activationRequirements !== undefined ? { activationRequirements } : {}),
    });

    it.each(['SUBSCRIBER_FISCAL_DATA_INCOMPLETE', 'SUBSCRIBER_CONTACT_REQUIRED'])(
      'C5: %s sin resumen del suscriptor muestra el aviso de error con reintento',
      (errorCode) => {
        render(
          <ExpedienteConversionBanner
            status="INSTALACION_AGENDADA"
            subscriberSummary={null}
            conversionFailure={{ ...subscriberFailure, errorCode }}
            canRetryConversion
            onRetryConversion={jest.fn()}
          />,
        );
        expect(screen.getByRole('alert')).toBeInTheDocument();
        expect(screen.getByText('Hay una conversión pendiente')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Reintentar conversión' })).toBeInTheDocument();
      },
    );

    it.each(['SUBSCRIBER_FISCAL_DATA_INCOMPLETE', 'SUBSCRIBER_CONTACT_REQUIRED'])(
      'C5: %s con el suscriptor activo muestra E5 y no un aviso de fallo',
      (errorCode) => {
        render(
          <ExpedienteConversionBanner
            status="CLIENTE_ACTIVO"
            subscriberSummary={{ id: 'sub-9', status: 'ACTIVE', fullName: 'Laura Pérez' }}
            conversionFailure={{ ...subscriberFailure, errorCode }}
            canRetryConversion
            onRetryConversion={jest.fn()}
          />,
        );
        expect(
          screen.getByText('Esta oportunidad ya fue convertida a suscriptor.'),
        ).toBeInTheDocument();
        expect(screen.queryByText('Hay una conversión pendiente')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Reintentar conversión' })).toBeNull();
      },
    );

    it('C2: con la causa en el suscriptor y sin pendientes ofrece reintentar la conversión', () => {
      const onRetryConversion = jest.fn();
      render(
        <ExpedienteConversionBanner
          status="INSTALACION_AGENDADA"
          subscriberSummary={prospect({ fiscalMissing: [], contactMissing: false })}
          conversionFailure={subscriberFailure}
          canRetryConversion
          onRetryConversion={onRetryConversion}
        />,
      );
      expect(screen.getByText('El suscriptor aún no está activo')).toBeInTheDocument();
      expect(
        screen.getByText(
          'Ya no le falta ningún dato, pero la activación no se completó. Vuelve a intentarlo.',
        ),
      ).toBeInTheDocument();
      screen.getByRole('button', { name: 'Reintentar conversión' }).click();
      expect(onRetryConversion).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
    });

    it('C2: sin permiso de reintento lo indica en lugar del botón', () => {
      render(
        <ExpedienteConversionBanner
          status="CLIENTE_ACTIVO"
          subscriberSummary={prospect({ fiscalMissing: [], contactMissing: false })}
          conversionFailure={subscriberFailure}
          onRetryConversion={jest.fn()}
        />,
      );
      expect(screen.queryByRole('button', { name: 'Reintentar conversión' })).toBeNull();
      expect(
        screen.getByText('Pide a un administrador que reintente la conversión.'),
      ).toBeInTheDocument();
    });

    it('C2: con pendientes no ofrece reintento', () => {
      render(
        <ExpedienteConversionBanner
          status="INSTALACION_AGENDADA"
          subscriberSummary={prospect({ fiscalMissing: [], contactMissing: true })}
          conversionFailure={subscriberFailure}
          canRetryConversion
          onRetryConversion={jest.fn()}
        />,
      );
      expect(screen.queryByRole('button', { name: 'Reintentar conversión' })).toBeNull();
      expect(screen.getByRole('listitem')).toBeInTheDocument();
    });

    it.each([
      ['undefined', undefined],
      ['null', null],
    ])('C4: con activationRequirements %s no afirma que no falte ningún dato', (_label, value) => {
      const { rerender } = render(
        <ExpedienteConversionBanner
          status="INSTALACION_AGENDADA"
          subscriberSummary={prospect(value)}
        />,
      );
      expect(screen.queryByText(/No le falta ningún dato/)).not.toBeInTheDocument();
      expect(
        screen.getByText(
          'Abre la ficha del suscriptor para revisarlo. Se activa solo cuando termina la instalación.',
        ),
      ).toBeInTheDocument();

      rerender(
        <ExpedienteConversionBanner
          status="INSTALACION_AGENDADA"
          subscriberSummary={prospect(value)}
          canOpenSubscriber={false}
        />,
      );
      expect(screen.queryByText(/No le falta ningún dato/)).not.toBeInTheDocument();
      expect(
        screen.getByText(
          'Pide a quien administra suscriptores que lo revise. Se activa solo cuando termina la instalación.',
        ),
      ).toBeInTheDocument();
    });
  });
});
