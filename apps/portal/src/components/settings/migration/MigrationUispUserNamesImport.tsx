'use client';

import { useId, useRef, useState, type ChangeEvent } from 'react';
import { Button } from '@iwana/ui';
import { FileUp } from 'lucide-react';
import { migrationApi } from '@/lib/api-client';
import { migrationErrorMessage } from './migration-labels';
import {
  parseUispUserNamesCsv,
  UISP_USER_NAMES_MAX_FILE_BYTES,
} from './migration-uisp-user-names-csv';

export interface UispUserNamesOutcome {
  kind: 'success' | 'error';
  message: string;
}

interface MigrationUispUserNamesImportProps {
  disabled?: boolean;
  /** Resultado para mostrar en la sección; el aviso de éxito va seguido de recargar la lista. */
  onOutcome: (outcome: UispUserNamesOutcome) => Promise<void> | void;
}

/**
 * «Importar nombres» (spec usuarios v1.6 §2.2.1): lee el CSV en el navegador y envía solo el JSON
 * número → nombre. El archivo no se sube ni se guarda.
 */
export function MigrationUispUserNamesImport({
  disabled = false,
  onOutcome,
}: MigrationUispUserNamesImportProps) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // Permite elegir el mismo archivo otra vez después de corregirlo.
    event.target.value = '';
    if (!file) return;
    if (file.size > UISP_USER_NAMES_MAX_FILE_BYTES) {
      void onOutcome({ kind: 'error', message: 'El archivo es demasiado grande para importarlo.' });
      return;
    }
    setBusy(true);
    try {
      const parsed = parseUispUserNamesCsv(await file.text());
      if (parsed.error) {
        void onOutcome({ kind: 'error', message: parsed.error });
        return;
      }
      const result = await migrationApi.importUispUserNames({ items: parsed.items });
      const counts = `Nombres aplicados: ${result.aplicados} · Ya traídos de UISP: ${result.omitidosApi} · Ya resueltos: ${result.omitidosResueltos} · No encontrados: ${result.desconocidos}.`;
      const skipped =
        parsed.invalidRows > 0
          ? ` ${parsed.invalidRows === 1 ? 'Se omitió 1 fila' : `Se omitieron ${parsed.invalidRows} filas`} del archivo por tener un número o un nombre incorrecto.`
          : '';
      await onOutcome({ kind: 'success', message: `${counts}${skipped}` });
    } catch (error) {
      void onOutcome({
        kind: 'error',
        message: migrationErrorMessage(error, 'No pudimos importar los nombres. Intenta de nuevo.'),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <label htmlFor={inputId} className="sr-only">
        Archivo CSV con los nombres (columnas numero y nombre)
      </label>
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept=".csv,text/csv"
        className="sr-only"
        tabIndex={-1}
        disabled={disabled || busy}
        onChange={(event) => void handleFile(event)}
      />
      <Button
        type="button"
        variant="secondary"
        className="min-h-11"
        disabled={disabled}
        loading={busy}
        onClick={() => inputRef.current?.click()}
      >
        <FileUp className="mr-1 h-4 w-4" aria-hidden="true" />
        Importar nombres
      </Button>
    </>
  );
}
