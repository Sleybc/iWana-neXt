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
  it.each([
    [
      'PRIVACY_DATA_BLOCKED',
      'No se creó el suscriptor: los datos del titular o de su representante legal están bloqueados. Pide a quien administra la privacidad que lo revise.',
    ],
    [
      'PRIVACY_TITULAR_ANONYMIZED',
      'No se creó el suscriptor: los datos de este titular fueron anonimizados.',
    ],
  ])('explica el fallo %s', (errorCode, message) => {
    expect(getExpedienteConversionFailureMessage({ ...pendingFailure, errorCode })).toBe(message);
  });

  it.each(['INSTALACION_AGENDADA', 'CLIENTE_ACTIVO'] as const)(
    'E5 retirado: en %s con el suscriptor activo no hay aviso',
    (status) => {
      const { container } = render(
        <ExpedienteConversionBanner
          status={status}
          subscriberSummary={{ id: 'sub-1', status: 'ACTIVE', fullName: 'Laura Pérez' }}
        />,
      );
      expect(container).toBeEmptyDOMElement();
    },
  );

  it('E5 retirado: sin resumen del suscriptor tampoco hay aviso', () => {
    const { container } = render(<ExpedienteConversionBanner status="CLIENTE_ACTIVO" />);
    expect(container).toBeEmptyDOMElement();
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
      'No se creó el suscriptor: falta la autorización de tratamiento de datos. Regístrala en Autorizaciones o, si el titular la retiró, en Cumplimiento, en la ficha de su suscriptor, y vuelve a intentarlo.',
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

    it.each(['LISTO_PARA_INSTALACION', 'INSTALACION_AGENDADA'] as const)(
      'E2 y E3 retirados: en %s el prospecto no abre un aviso',
      (status) => {
        const { container, rerender } = render(
          <ExpedienteConversionBanner status={status} subscriberSummary={everything} />,
        );
        expect(container).toBeEmptyDOMElement();

        rerender(<ExpedienteConversionBanner status={status} subscriberSummary={nothing} />);
        expect(container).toBeEmptyDOMElement();
      },
    );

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
      expect(screen.getByRole('link', { name: 'Ir al suscriptor' })).toHaveAttribute('href', base);
    });

    it('E4: sin pendientes pide abrir la ficha para revisarlo', () => {
      render(<ExpedienteConversionBanner status="CLIENTE_ACTIVO" subscriberSummary={nothing} />);

      expect(screen.getByText('Abre la ficha del suscriptor para revisarlo.')).toBeInTheDocument();
      expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Ir al suscriptor' })).toBeInTheDocument();
    });

    it('UX5 · E6: sin acceso a Suscriptores la lista va como texto, sin enlaces ni botón', () => {
      render(
        <ExpedienteConversionBanner
          status="CLIENTE_ACTIVO"
          subscriberSummary={everything}
          canOpenSubscriber={false}
        />,
      );

      expect(screen.getAllByRole('listitem')).toHaveLength(5);
      expect(
        screen.getByText('Responsabilidad de IVA — ficha del suscriptor, pestaña Tributario'),
      ).toBeInTheDocument();
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
      expect(screen.getByText(noAccess)).toBeInTheDocument();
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

    it('accesibilidad: el aviso del suscriptor es role="status" y no role="alert"', () => {
      render(<ExpedienteConversionBanner status="CLIENTE_ACTIVO" subscriberSummary={everything} />);
      expect(screen.getByRole('status')).toHaveTextContent('el suscriptor sigue sin activar');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      // El título no estructura la página.
      expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    });

    it('UX11: no muestra claves internas ni la insignia del estado del suscriptor', () => {
      render(<ExpedienteConversionBanner status="CLIENTE_ACTIVO" subscriberSummary={everything} />);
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
      'UX4 · E8 con pendientes: %s %j no abre aviso ni «conversión pendiente»; va a «Pendientes»',
      (errorCode, extra) => {
        const { container } = render(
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

        expect(container).toBeEmptyDOMElement();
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

    it('E8: un error inesperado con datos faltantes en el suscriptor tampoco es un fallo propio', () => {
      const { container } = render(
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
      expect(container).toBeEmptyDOMElement();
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
      'C5: %s con el suscriptor activo no muestra aviso de fallo ni reintento',
      (errorCode) => {
        const { container } = render(
          <ExpedienteConversionBanner
            status="CLIENTE_ACTIVO"
            subscriberSummary={{ id: 'sub-9', status: 'ACTIVE', fullName: 'Laura Pérez' }}
            conversionFailure={{ ...subscriberFailure, errorCode }}
            canRetryConversion
            onRetryConversion={jest.fn()}
          />,
        );
        expect(container).toBeEmptyDOMElement();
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

    it.each([
      ['con pendientes', { fiscalMissing: [], contactMissing: true }],
      ['sin informar (undefined)', undefined],
      ['sin informar (null)', null],
    ] as const)('C2/C4: %s no hay aviso ni reintento', (_label, requirements) => {
      const { container } = render(
        <ExpedienteConversionBanner
          status="INSTALACION_AGENDADA"
          subscriberSummary={prospect(
            requirements && { ...requirements, fiscalMissing: [...requirements.fiscalMissing] },
          )}
          conversionFailure={subscriberFailure}
          canRetryConversion
          onRetryConversion={jest.fn()}
        />,
      );
      expect(container).toBeEmptyDOMElement();
    });
  });
});
