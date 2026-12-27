import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BusinessHoursWeekday } from '@iwana/shared';
import { OperationalSettingsForm } from './OperationalSettingsForm';
import type { TenantSelfSettings } from '@/lib/api-client';

const updateSettingsMock = jest.fn();
const getSettingsMock = jest.fn();

jest.mock('@/lib/api-client', () => ({
  tenantSelfApi: {
    getSettings: () => getSettingsMock(),
    updateSettings: (...args: unknown[]) => updateSettingsMock(...args),
  },
}));

describe('OperationalSettingsForm', () => {
  beforeEach(() => {
    updateSettingsMock.mockReset();
  });

  it('should show saved values in editable selects', () => {
    render(
      <OperationalSettingsForm
        settings={{
          timezone: 'America/Bogota',
          currency: 'COP',
          language: 'es-CO',
          country: 'CO',
          fiberInstallationThresholdMeters: 200,
          pqrOperatorCode: null,
          features: {
            billing: false,
            mfa_required_all: true,
          },
        }}
        canEdit={true}
        onUpdated={jest.fn()}
      />,
    );

    const selects = screen.getAllByRole('combobox');

    expect(selects[0]).toHaveTextContent(/Colombia/);
    expect(selects[1]).toHaveTextContent(/Colombia/);
    expect(selects[2]).toHaveTextContent(/Colombia/);
    expect(selects[3]).toHaveTextContent(/COP/);
  });

  it('should render normalized enterprise copy in read-only mode', () => {
    render(
      <OperationalSettingsForm
        settings={{
          timezone: 'America/Bogota',
          currency: 'COP',
          language: 'es-CO',
          country: 'CO',
          fiberInstallationThresholdMeters: 200,
          pqrOperatorCode: null,
          features: {
            billing: false,
            mfa_required_all: true,
          },
        }}
        canEdit={false}
        onUpdated={jest.fn()}
      />,
    );

    expect(screen.getByText('Preferencias regionales')).toBeInTheDocument();
    expect(
      screen.getByText('Zona horaria, país, idioma y moneda usados en el portal.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Ubicación')).toBeInTheDocument();
    expect(screen.getByText('Preferencias')).toBeInTheDocument();
    expect(
      screen.getByText('Puedes consultar esta información, pero no cambiarla.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Guardar configuración operativa' }),
    ).not.toBeInTheDocument();
  });

  it('apila la nota y el botón hasta tener espacio para una fila de escritorio', () => {
    render(
      <OperationalSettingsForm
        settings={{
          timezone: 'America/Bogota',
          currency: 'COP',
          language: 'es-CO',
          country: 'CO',
          fiberInstallationThresholdMeters: 200,
          pqrOperatorCode: null,
          features: {
            billing: false,
            mfa_required_all: true,
          },
        }}
        canEdit={true}
        onUpdated={jest.fn()}
      />,
    );

    const note = screen.getByText('No hay cambios por guardar');
    const footer = note.closest('div.flex');
    const saveButton = screen.getByRole('button', { name: 'Guardar configuración operativa' });

    expect(footer).toHaveClass('flex-col', '@xl/settings:flex-row');
    expect(note).toHaveClass('min-w-0', 'break-words', '@xl/settings:flex-1');
    expect(saveButton).toHaveClass('w-full', '@xl/settings:w-auto', '@xl/settings:shrink-0');
  });

  it('submits changed regional preferences and shows a success notice', async () => {
    const onUpdated = jest.fn();
    const updated = {
      timezone: 'America/Bogota',
      currency: 'COP',
      language: 'es-CO',
      country: 'EC',
      fiberInstallationThresholdMeters: 200,
      pqrOperatorCode: null,
      features: {
        billing: false,
        mfa_required_all: true,
      },
    };
    updateSettingsMock.mockResolvedValue(updated);

    render(
      <OperationalSettingsForm
        settings={{
          timezone: 'America/Bogota',
          currency: 'COP',
          language: 'es-CO',
          country: 'CO',
          fiberInstallationThresholdMeters: 200,
          pqrOperatorCode: null,
          features: {
            billing: false,
            mfa_required_all: true,
          },
        }}
        canEdit={true}
        onUpdated={onUpdated}
      />,
    );

    fireEvent.click(screen.getByRole('combobox', { name: 'País operativo' }));
    fireEvent.click(screen.getByRole('option', { name: 'Ecuador' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar configuración operativa' }));

    await waitFor(() => {
      expect(updateSettingsMock).toHaveBeenCalledWith(expect.objectContaining({ country: 'EC' }));
    });
    expect(onUpdated).toHaveBeenCalledWith(updated);
    expect(
      await screen.findByText('Configuración operativa actualizada correctamente.'),
    ).toBeInTheDocument();
  });

  it('shows a controlled error when operational settings fail to save', async () => {
    updateSettingsMock.mockRejectedValue(new Error('sql schema tenant_42'));

    render(
      <OperationalSettingsForm
        settings={{
          timezone: 'America/Bogota',
          currency: 'COP',
          language: 'es-CO',
          country: 'CO',
          fiberInstallationThresholdMeters: 200,
          pqrOperatorCode: null,
          features: {
            billing: false,
            mfa_required_all: true,
          },
        }}
        canEdit={true}
        onUpdated={jest.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('combobox', { name: 'País operativo' }));
    fireEvent.click(screen.getByRole('option', { name: 'Ecuador' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar configuración operativa' }));

    expect(
      await screen.findByText(
        'No fue posible guardar la configuración operativa. Intenta de nuevo.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/sql schema|tenant_42/i)).not.toBeInTheDocument();
  });

  it('renders unmatched option values as raw labels in read-only mode', () => {
    render(
      <OperationalSettingsForm
        settings={{
          timezone: 'Unknown/Zone',
          currency: 'XYZ',
          language: 'xx-XX',
          country: 'ZZ',
          fiberInstallationThresholdMeters: 200,
          pqrOperatorCode: null,
          features: {
            billing: false,
            mfa_required_all: true,
          },
        }}
        canEdit={false}
        onUpdated={jest.fn()}
      />,
    );

    expect(screen.getByText('Unknown/Zone')).toBeInTheDocument();
    expect(screen.getByText('XYZ')).toBeInTheDocument();
    expect(screen.getByText('xx-XX')).toBeInTheDocument();
    expect(screen.getByText('ZZ')).toBeInTheDocument();
  });

  it('conserva y muestra en el selector una zona guardada fuera del catálogo', () => {
    render(
      <OperationalSettingsForm
        settings={{
          timezone: 'Europe/Madrid',
          currency: 'COP',
          language: 'es-CO',
          country: 'CO',
          fiberInstallationThresholdMeters: 200,
          pqrOperatorCode: null,
          features: { billing: false, mfa_required_all: true },
        }}
        canEdit={true}
        onUpdated={jest.fn()}
      />,
    );

    expect(screen.getAllByRole('combobox')[0]).toHaveTextContent('Europe/Madrid');
  });

  it('invokes select blur handlers in editable mode', () => {
    render(
      <OperationalSettingsForm
        settings={{
          timezone: 'America/Bogota',
          currency: 'COP',
          language: 'es-CO',
          country: 'CO',
          fiberInstallationThresholdMeters: 200,
          pqrOperatorCode: null,
          features: {
            billing: false,
            mfa_required_all: true,
          },
        }}
        canEdit={true}
        onUpdated={jest.fn()}
      />,
    );

    for (const combobox of screen.getAllByRole('combobox')) {
      fireEvent.blur(combobox);
    }

    expect(
      screen.getByRole('button', { name: 'Guardar configuración operativa' }),
    ).toHaveAccessibleDescription('No hay cambios por guardar');
    expect(screen.getByRole('button', { name: 'Guardar configuración operativa' })).toBeDisabled();
  });

  describe('código de operador del CUN (spec 2026-11-29 §3.1.4)', () => {
    const baseSettings = {
      timezone: 'America/Bogota',
      currency: 'COP',
      language: 'es-CO',
      country: 'CO',
      fiberInstallationThresholdMeters: 200,
      pqrOperatorCode: null,
      features: { billing: false, mfa_required_all: true },
    };

    it('rechaza un código que no tenga 4 dígitos y guarda uno válido', async () => {
      updateSettingsMock.mockResolvedValue({ ...baseSettings, pqrOperatorCode: '0042' });
      render(
        <OperationalSettingsForm settings={baseSettings} canEdit={true} onUpdated={jest.fn()} />,
      );
      const field = screen.getByLabelText('Código de operador (CUN)');
      expect(
        screen.getByText('Lo asigna la SIC. Cambiarlo solo afecta a los CUN nuevos.'),
      ).toBeVisible();

      fireEvent.change(field, { target: { value: '42' } });
      fireEvent.click(screen.getByRole('button', { name: 'Guardar configuración operativa' }));
      expect(await screen.findByText('Son 4 dígitos, tal como los asignó la SIC.')).toBeVisible();
      expect(updateSettingsMock).not.toHaveBeenCalled();

      fireEvent.change(field, { target: { value: '0042' } });
      fireEvent.click(screen.getByRole('button', { name: 'Guardar configuración operativa' }));
      await waitFor(() => {
        expect(updateSettingsMock).toHaveBeenCalledWith(
          expect.objectContaining({ pqrOperatorCode: '0042' }),
        );
      });
    });

    it('sin cambiar el código no lo envía, para no recomponer los CUN en cada guardado', async () => {
      updateSettingsMock.mockResolvedValue({ ...baseSettings, country: 'EC' });
      render(
        <OperationalSettingsForm
          settings={{ ...baseSettings, pqrOperatorCode: '0042' }}
          canEdit={true}
          onUpdated={jest.fn()}
        />,
      );
      expect(screen.getByLabelText('Código de operador (CUN)')).toHaveValue('0042');

      fireEvent.click(screen.getByRole('combobox', { name: 'País operativo' }));
      fireEvent.click(screen.getByRole('option', { name: 'Ecuador' }));
      fireEvent.click(screen.getByRole('button', { name: 'Guardar configuración operativa' }));

      await waitFor(() => expect(updateSettingsMock).toHaveBeenCalled());
      expect(updateSettingsMock.mock.calls[0][0]).not.toHaveProperty('pqrOperatorCode');
    });

    it('una vez configurado no se puede dejar vacío', async () => {
      render(
        <OperationalSettingsForm
          settings={{ ...baseSettings, pqrOperatorCode: '0042' }}
          canEdit={true}
          onUpdated={jest.fn()}
        />,
      );

      fireEvent.change(screen.getByLabelText('Código de operador (CUN)'), {
        target: { value: '' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Guardar configuración operativa' }));

      expect(await screen.findByText('Son 4 dígitos, tal como los asignó la SIC.')).toBeVisible();
      expect(updateSettingsMock).not.toHaveBeenCalled();
    });

    it.each([true, false])(
      'sin código avisa que las PQR nuevas quedan sin CUN (edición: %s)',
      (canEdit) => {
        const warning =
          'Sin código de operador, las PQR nuevas quedan con el CUN pendiente y no se puede entregar al usuario.';
        const { rerender } = render(
          <OperationalSettingsForm
            settings={baseSettings}
            canEdit={canEdit}
            onUpdated={jest.fn()}
          />,
        );
        expect(screen.getByText(warning)).toBeVisible();
        expect(screen.getByText(warning).closest('[role="status"], [role="alert"]')).toBeNull();

        rerender(
          <OperationalSettingsForm
            settings={{ ...baseSettings, pqrOperatorCode: '0042' }}
            canEdit={canEdit}
            onUpdated={jest.fn()}
          />,
        );
        expect(screen.queryByText(warning)).not.toBeInTheDocument();
      },
    );

    it('en consulta muestra el código o «Sin configurar»', () => {
      const { rerender } = render(
        <OperationalSettingsForm settings={baseSettings} canEdit={false} onUpdated={jest.fn()} />,
      );
      expect(screen.getByText('Sin configurar')).toBeInTheDocument();

      rerender(
        <OperationalSettingsForm
          settings={{ ...baseSettings, pqrOperatorCode: '0042' }}
          canEdit={false}
          onUpdated={jest.fn()}
        />,
      );
      expect(screen.getByText('0042')).toBeInTheDocument();
    });
  });

  describe('días hábiles para PQR (spec MOD10 2026-11-29 §3.7)', () => {
    const settings = {
      timezone: 'America/Bogota',
      currency: 'COP',
      language: 'es-CO',
      country: 'CO',
      fiberInstallationThresholdMeters: 200,
      pqrOperatorCode: '0042',
      features: { billing: false, mfa_required_all: true },
    };
    const withSaturday = (isOpen: boolean) => [
      {
        weekday: BusinessHoursWeekday.MONDAY,
        isOpen: true,
        opensAt: '08:00:00',
        closesAt: '17:00:00',
      },
      {
        weekday: BusinessHoursWeekday.SATURDAY,
        isOpen,
        opensAt: isOpen ? '08:00:00' : null,
        closesAt: isOpen ? '12:00:00' : null,
      },
    ];

    it('muestra los días hábiles de PQR según el horario de atención', () => {
      render(
        <OperationalSettingsForm
          settings={settings}
          canEdit={true}
          onUpdated={jest.fn()}
          companyHours={withSaturday(true)}
        />,
      );
      expect(
        screen.getByText('Días hábiles para PQR: lunes a sábado, según tu horario de atención.'),
      ).toBeVisible();
      expect(
        screen.getByText(
          'Domingos y festivos nunca cuentan. Solo abrir el sábado acorta plazos de PQR abiertas; cambiar sus horas o cerrarlo no los altera.',
        ),
      ).toBeVisible();
      expect(screen.getByRole('link', { name: 'Cambiar horario de atención' })).toHaveAttribute(
        'href',
        '/dashboard/settings/calendar',
      );
    });

    it('sin atención el sábado, lunes a viernes, también en solo lectura', () => {
      render(
        <OperationalSettingsForm
          settings={settings}
          canEdit={false}
          onUpdated={jest.fn()}
          companyHours={withSaturday(false)}
        />,
      );
      expect(
        screen.getByText('Días hábiles para PQR: lunes a viernes, según tu horario de atención.'),
      ).toBeVisible();
    });

    it('sin horario cargado muestra la regla general, sin enlace', () => {
      render(<OperationalSettingsForm settings={settings} canEdit={true} onUpdated={jest.fn()} />);
      expect(
        screen.getByText(
          'Días hábiles para PQR: según el horario de atención de la empresa. Domingos y festivos nunca cuentan.',
        ),
      ).toBeVisible();
      expect(
        screen.queryByRole('link', { name: 'Cambiar horario de atención' }),
      ).not.toBeInTheDocument();
    });
  });
});

/** El 409 de edición simultánea tal como lo entrega `ApiError`. */
const sectionChanged = () =>
  Object.assign(new Error('conflicto'), { status: 409, code: 'SECTION_CHANGED' });

describe('OperationalSettingsForm, edición simultánea', () => {
  const title = 'Otra persona cambió las preferencias de operación mientras las editabas';
  const loaded = {
    timezone: 'America/Bogota',
    currency: 'COP',
    language: 'es-CO',
    country: 'CO',
    fiberInstallationThresholdMeters: 200,
    pqrOperatorCode: null,
    features: { billing: false, mfa_required_all: true },
  };

  function Harness() {
    const [settings, setSettings] = useState<TenantSelfSettings>(loaded);
    return <OperationalSettingsForm settings={settings} canEdit onUpdated={setSettings} />;
  }

  it('envía lo cargado, conserva lo tocado, toma lo vigente y guarda con la base nueva', async () => {
    const latest = { ...loaded, currency: 'USD', pqrOperatorCode: '0042' };
    updateSettingsMock.mockReset();
    updateSettingsMock
      .mockRejectedValueOnce(sectionChanged())
      .mockResolvedValueOnce({ ...latest, country: 'EC' });
    getSettingsMock.mockResolvedValue(latest);
    render(<Harness />);
    const save = screen.getByRole('button', { name: 'Guardar configuración operativa' });

    fireEvent.click(screen.getByRole('combobox', { name: 'País operativo' }));
    fireEvent.click(screen.getByRole('option', { name: 'Ecuador' }));
    fireEvent.click(save);

    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(updateSettingsMock.mock.calls[0]?.[0].expected).toEqual({
      timezone: 'America/Bogota',
      currency: 'COP',
      language: 'es-CO',
      country: 'CO',
    });
    expect(save).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Cargar la versión actual' }));
    await waitFor(() => expect(screen.queryByText(title)).not.toBeInTheDocument());
    expect(screen.getByLabelText('Código de operador (CUN)')).toHaveValue('0042');
    expect(screen.getByRole('combobox', { name: 'País operativo' })).toHaveTextContent('Ecuador');

    fireEvent.click(save);
    await waitFor(() => expect(updateSettingsMock).toHaveBeenCalledTimes(2));
    expect(updateSettingsMock.mock.calls[1]?.[0]).toMatchObject({
      country: 'EC',
      currency: 'USD',
      expected: { country: 'CO', currency: 'USD' },
    });
    expect(updateSettingsMock.mock.calls[1]?.[0]).not.toHaveProperty('pqrOperatorCode');
  });
});
