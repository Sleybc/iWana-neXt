/**
 * «Importar nombres» del personal eliminado de UISP (spec usuarios v1.6 §2.2.1): el CSV se lee en
 * el navegador y solo viaja el JSON número → nombre. El montaje dentro de la sección vive en
 * `MigrationUispUsersSection.spec.tsx`; aquí se cubren las ramas propias del componente.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError, migrationApi } from '@/lib/api-client';
import { UISP_USER_NAMES_MAX_FILE_BYTES } from './migration-uisp-user-names-csv';
import { MigrationUispUserNamesImport } from './MigrationUispUserNamesImport';

const LABEL = /Archivo CSV con los nombres/;
const RESULT = { aplicados: 2, omitidosApi: 1, omitidosResueltos: 3, desconocidos: 4 };

function csvFile(content: string, name = 'nombres.csv') {
  return new File([content], name, { type: 'text/csv' });
}

function renderImport(props: { disabled?: boolean } = {}) {
  const onOutcome = jest.fn();
  render(<MigrationUispUserNamesImport onOutcome={onOutcome} {...props} />);
  return { onOutcome };
}

// jsdom no implementa Blob.text().
beforeAll(() => {
  Object.defineProperty(File.prototype, 'text', {
    configurable: true,
    value(this: File) {
      return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(this);
      });
    },
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('MigrationUispUserNamesImport', () => {
  it('el botón «Importar nombres» abre el selector de archivos del input oculto', async () => {
    const clickSpy = jest.spyOn(HTMLInputElement.prototype, 'click');
    renderImport();
    expect(screen.getByRole('button', { name: 'Importar nombres' })).toHaveClass('h-11');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Importar nombres' }));
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(clickSpy.mock.instances[0]).toBe(screen.getByLabelText(LABEL));
  });

  it('rechaza un archivo que supera el tope sin leerlo ni llamar al API', async () => {
    const importSpy = jest.spyOn(migrationApi, 'importUispUserNames');
    const big = csvFile('numero,nombre\n1,Ana\n');
    Object.defineProperty(big, 'size', { value: UISP_USER_NAMES_MAX_FILE_BYTES + 1 });
    const textSpy = jest.fn();
    Object.defineProperty(big, 'text', { value: textSpy });
    const { onOutcome } = renderImport();
    fireEvent.change(screen.getByLabelText(LABEL), { target: { files: [big] } });
    expect(onOutcome).toHaveBeenCalledTimes(1);
    expect(onOutcome).toHaveBeenCalledWith({
      kind: 'error',
      message: 'El archivo es demasiado grande para importarlo.',
    });
    expect(textSpy).not.toHaveBeenCalled();
    expect(importSpy).not.toHaveBeenCalled();
  });

  it('acepta un archivo justo en el tope', async () => {
    const importSpy = jest.spyOn(migrationApi, 'importUispUserNames').mockResolvedValue(RESULT);
    const edge = csvFile('numero,nombre\n1,Ana\n');
    Object.defineProperty(edge, 'size', { value: UISP_USER_NAMES_MAX_FILE_BYTES });
    const { onOutcome } = renderImport();
    fireEvent.change(screen.getByLabelText(LABEL), { target: { files: [edge] } });
    await waitFor(() => expect(onOutcome).toHaveBeenCalledTimes(1));
    expect(importSpy).toHaveBeenCalledWith({ items: [{ uispUserId: 1, displayName: 'Ana' }] });
    expect(onOutcome).toHaveBeenCalledWith(expect.objectContaining({ kind: 'success' }));
  });

  it('sin archivo elegido no envía nada ni avisa', async () => {
    const importSpy = jest.spyOn(migrationApi, 'importUispUserNames');
    const { onOutcome } = renderImport();
    fireEvent.change(screen.getByLabelText(LABEL), { target: { files: [] } });
    expect(importSpy).not.toHaveBeenCalled();
    expect(onOutcome).not.toHaveBeenCalled();
  });

  it('avisa con los cuatro conteos y sin nota de filas cuando todas son válidas', async () => {
    jest.spyOn(migrationApi, 'importUispUserNames').mockResolvedValue(RESULT);
    const { onOutcome } = renderImport();
    await userEvent.setup().upload(screen.getByLabelText(LABEL), csvFile('numero,nombre\n7,Ana\n'));
    await waitFor(() => expect(onOutcome).toHaveBeenCalledTimes(1));
    expect(onOutcome).toHaveBeenCalledWith({
      kind: 'success',
      message:
        'Nombres aplicados: 2 · Ya traídos de UISP: 1 · Ya resueltos: 3 · No encontrados: 4.',
    });
  });

  it('indica en singular la fila omitida por número o nombre incorrecto', async () => {
    jest.spyOn(migrationApi, 'importUispUserNames').mockResolvedValue(RESULT);
    const { onOutcome } = renderImport();
    await userEvent
      .setup()
      .upload(screen.getByLabelText(LABEL), csvFile('numero,nombre\n7,Ana\nxx,Mal\n'));
    await waitFor(() => expect(onOutcome).toHaveBeenCalledTimes(1));
    const { message } = onOutcome.mock.calls[0]![0] as { message: string };
    expect(message).toContain(
      ' Se omitió 1 fila del archivo por tener un número o un nombre incorrecto.',
    );
  });

  it('indica en plural las filas omitidas y envía solo las válidas', async () => {
    const importSpy = jest.spyOn(migrationApi, 'importUispUserNames').mockResolvedValue(RESULT);
    const { onOutcome } = renderImport();
    await userEvent
      .setup()
      .upload(screen.getByLabelText(LABEL), csvFile('numero,nombre\n7,Ana\nxx,Mal\n-3,Otra\n9,\n'));
    await waitFor(() => expect(onOutcome).toHaveBeenCalledTimes(1));
    expect(importSpy).toHaveBeenCalledWith({ items: [{ uispUserId: 7, displayName: 'Ana' }] });
    const { kind, message } = onOutcome.mock.calls[0]![0] as { kind: string; message: string };
    expect(kind).toBe('success');
    expect(message).toContain(
      ' Se omitieron 3 filas del archivo por tener un número o un nombre incorrecto.',
    );
  });

  it('no envía un archivo con error de lectura y muestra su motivo', async () => {
    const importSpy = jest.spyOn(migrationApi, 'importUispUserNames');
    const { onOutcome } = renderImport();
    await userEvent
      .setup()
      .upload(screen.getByLabelText(LABEL), csvFile('numero,nombre\n1,Ana\n1,Otra\n'));
    await waitFor(() => expect(onOutcome).toHaveBeenCalledTimes(1));
    expect(onOutcome).toHaveBeenCalledWith({
      kind: 'error',
      message: expect.stringMatching(/El archivo repite 1 número de UISP/),
    });
    expect(importSpy).not.toHaveBeenCalled();
    expect(screen.getByLabelText(LABEL)).toBeEnabled();
  });

  it('traduce un código de error conocido del servidor', async () => {
    jest
      .spyOn(migrationApi, 'importUispUserNames')
      .mockRejectedValue(new ApiError(413, 'MIGRATION_FILE_TOO_LARGE', 'detalle interno'));
    const { onOutcome } = renderImport();
    await userEvent.setup().upload(screen.getByLabelText(LABEL), csvFile('numero,nombre\n1,Ana\n'));
    await waitFor(() => expect(onOutcome).toHaveBeenCalledTimes(1));
    const { kind, message } = onOutcome.mock.calls[0]![0] as { kind: string; message: string };
    expect(kind).toBe('error');
    expect(message).toMatch(/^Uno de los archivos supera /);
    expect(message).not.toContain('detalle interno');
  });

  it('un 403 sin código conocido avisa que falta permiso', async () => {
    jest
      .spyOn(migrationApi, 'importUispUserNames')
      .mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'x'));
    const { onOutcome } = renderImport();
    await userEvent.setup().upload(screen.getByLabelText(LABEL), csvFile('numero,nombre\n1,Ana\n'));
    await waitFor(() => expect(onOutcome).toHaveBeenCalledTimes(1));
    expect(onOutcome).toHaveBeenCalledWith({
      kind: 'error',
      message: 'No tienes permiso para esta acción.',
    });
  });

  it('un fallo inesperado muestra el mensaje genérico y libera los controles', async () => {
    jest.spyOn(migrationApi, 'importUispUserNames').mockRejectedValue(new Error('boom interno'));
    const { onOutcome } = renderImport();
    await userEvent.setup().upload(screen.getByLabelText(LABEL), csvFile('numero,nombre\n1,Ana\n'));
    await waitFor(() => expect(onOutcome).toHaveBeenCalledTimes(1));
    expect(onOutcome).toHaveBeenCalledWith({
      kind: 'error',
      message: 'No pudimos importar los nombres. Intenta de nuevo.',
    });
    await waitFor(() => expect(screen.getByLabelText(LABEL)).toBeEnabled());
    expect(screen.getByRole('button', { name: 'Importar nombres' })).toBeEnabled();
  });

  it('bloquea el botón y el input mientras envía y los libera al terminar', async () => {
    let finish!: (value: typeof RESULT) => void;
    jest.spyOn(migrationApi, 'importUispUserNames').mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const { onOutcome } = renderImport();
    await userEvent.setup().upload(screen.getByLabelText(LABEL), csvFile('numero,nombre\n1,Ana\n'));
    await waitFor(() => expect(screen.getByLabelText(LABEL)).toBeDisabled());
    // contrato 2026-12-08 §3.1: `loading` usa aria-disabled + aria-busy, no `disabled`
    const busyButton = screen.getByRole('button', { name: /Importar nombres/ });
    expect(busyButton).toHaveAttribute('aria-disabled', 'true');
    expect(busyButton).toHaveAttribute('aria-busy', 'true');
    expect(onOutcome).not.toHaveBeenCalled();
    await act(async () => finish(RESULT));
    await waitFor(() => expect(screen.getByLabelText(LABEL)).toBeEnabled());
    // §3.1: terminada la importación el botón vuelve a estar habilitado y sin aria-disabled.
    expect(screen.getByRole('button', { name: 'Importar nombres' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Importar nombres' })).not.toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(onOutcome).toHaveBeenCalledTimes(1);
  });

  it('con `disabled` deshabilita el botón y el input', () => {
    renderImport({ disabled: true });
    expect(screen.getByRole('button', { name: 'Importar nombres' })).toBeDisabled();
    expect(screen.getByLabelText(LABEL)).toBeDisabled();
  });

  it('por defecto el botón y el input están habilitados', () => {
    renderImport();
    expect(screen.getByRole('button', { name: 'Importar nombres' })).toBeEnabled();
    expect(screen.getByLabelText(LABEL)).toBeEnabled();
  });
});
