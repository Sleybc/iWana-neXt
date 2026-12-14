'use client';

import { useRef, useState } from 'react';
import { ApiError, privacyApi } from '@/lib/api-client';
import { Alert, AlertDescription, AlertTitle, Button, FormField } from '@iwana/ui';

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const ALLOWED_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);
const ACCEPTED_EXTENSIONS = new Set(['pdf', 'jpg', 'jpeg', 'png', 'webp']);

interface EvidenceUploadFieldProps {
  label?: string;
  onUploaded: (mediaId: string | null) => void;
}

/** Carga privada sin preview ni persistencia del archivo en el estado global. */
export function EvidenceUploadField({
  label = 'Evidencia de identidad',
  onUploaded,
}: EvidenceUploadFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleChange = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
    if (!ALLOWED_TYPES.has(file.type) && !ACCEPTED_EXTENSIONS.has(extension)) {
      setError('Elige un archivo PDF, JPEG, PNG o WEBP.');
      onUploaded(null);
      return;
    }
    if (file.size > MAX_FILE_SIZE) {
      setError('El archivo no puede superar 10 MiB.');
      onUploaded(null);
      return;
    }

    setBusy(true);
    try {
      await privacyApi.uploadEvidence(file).then(({ mediaId }) => {
        setFileName(file.name);
        onUploaded(mediaId);
      });
    } catch (cause) {
      setError(
        cause instanceof ApiError && cause.code === 'PRIVACY_EVIDENCE_STORAGE_MUST_BE_PRIVATE'
          ? 'La carga de evidencias no está disponible en este momento. Contacta al administrador de la plataforma.'
          : 'No fue posible cargar la evidencia. Revisa el archivo e inténtalo de nuevo.',
      );
      onUploaded(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      <FormField label={label} hint="PDF, JPEG, PNG o WEBP; hasta 10 MiB.">
        <input
          ref={inputRef}
          className="sr-only"
          type="file"
          accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp"
          disabled={busy}
          onChange={(event) => {
            void handleChange(event.currentTarget.files?.[0]);
            event.currentTarget.value = '';
          }}
        />
      </FormField>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="secondary"
          size="lg"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
        >
          {busy ? 'Cargando evidencia…' : fileName ? 'Cambiar archivo' : 'Elegir archivo'}
        </Button>
        {fileName ? (
          <span className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
            Archivo cargado
          </span>
        ) : null}
      </div>
      {error ? (
        <Alert variant="error">
          <AlertTitle>No se cargó el archivo</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <p className="sr-only" role="status" aria-live="polite">
        {busy ? 'Cargando evidencia' : fileName ? 'Evidencia cargada' : ''}
      </p>
    </div>
  );
}
