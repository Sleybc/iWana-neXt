'use client';

import { useId, useRef, useState, type FormEvent } from 'react';
import {
  Alert,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  Checkbox,
  ConfirmDialog,
  EmptyState,
  FormField,
  Input,
  Panel,
} from '@iwana/ui';
import { PlugZap } from 'lucide-react';
import {
  MigrationSourceConnectionUpsertSchema,
  type MigrationSourceConnection,
  type MigrationSourceConnectionUpsert,
} from '@iwana/shared';
import { migrationApi } from '@/lib/api-client';
import { formatMigrationDate } from './migration-labels';
import {
  UISP_CHECK_RESULT_PRESENTATION,
  normalizeCertificateFingerprint,
  uispConnectionErrorMessage,
} from './migration-uisp-users-labels';

type FieldErrors = Partial<Record<'baseUrl' | 'appKey' | 'fingerprint', string>>;

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

interface ConnectionFormProps {
  connection: MigrationSourceConnection | null;
  onSaved: (connection: MigrationSourceConnection) => void;
  onCancel?: (() => void) | undefined;
}

/**
 * Formulario de la conexión. La clave vive solo en el estado de este formulario mientras se
 * escribe: se borra al guardar y nunca se guarda en el navegador ni se escribe en la consola.
 */
function ConnectionForm({ connection, onSaved, onCancel }: ConnectionFormProps) {
  const trustHelpId = useId();
  const [baseUrl, setBaseUrl] = useState(connection?.baseUrl ?? '');
  const [appKey, setAppKey] = useState('');
  const [trust, setTrust] = useState(Boolean(connection?.trustedCertificateSha256));
  const [fingerprint, setFingerprint] = useState(connection?.trustedCertificateSha256 ?? '');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function validate(): MigrationSourceConnectionUpsert | null {
    const next: FieldErrors = {};
    const url = baseUrl.trim();
    if (!isHttpsUrl(url)) {
      next.baseUrl = 'Escribe la dirección completa de UISP, que empiece por https://.';
    }
    if (appKey.trim() === '') next.appKey = 'Escribe la clave de aplicación de UISP.';
    const normalized = normalizeCertificateFingerprint(fingerprint);
    if (trust && !/^[0-9a-f]{64}$/u.test(normalized)) {
      next.fingerprint =
        'La huella debe tener 64 caracteres entre 0-9 y a-f. Puedes pegarla con o sin dos puntos.';
    }
    setErrors(next);
    if (Object.keys(next).length > 0) return null;
    const parsed = MigrationSourceConnectionUpsertSchema.safeParse({
      baseUrl: url,
      appKey,
      ...(trust ? { trustedCertificateSha256: normalized } : {}),
    });
    if (!parsed.success) {
      setErrors({ baseUrl: 'Revisa la dirección: debe usar https y no llevar usuario ni clave.' });
      return null;
    }
    return parsed.data;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setError(null);
    const payload = validate();
    if (!payload) return;
    setSaving(true);
    try {
      const saved = await migrationApi.saveUispConnection(payload);
      setAppKey('');
      onSaved(saved);
    } catch (saveError) {
      setError(
        uispConnectionErrorMessage(saveError, 'No pudimos guardar la conexión. Intenta de nuevo.'),
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={(event) => void submit(event)}
      className="space-y-4"
      aria-busy={saving}
      noValidate
    >
      <FormField
        label="Dirección de UISP"
        errorOrigin="submit"
        {...(errors.baseUrl ? { error: errors.baseUrl } : {})}
      >
        <Input
          type="url"
          inputMode="url"
          autoComplete="off"
          placeholder="https://uisp.tuempresa.co"
          value={baseUrl}
          disabled={saving}
          onChange={(event) => setBaseUrl(event.target.value)}
        />
      </FormField>

      <FormField
        label={connection ? 'Nueva clave de aplicación' : 'Clave de aplicación'}
        errorOrigin="submit"
        hint={`Créala en UISP con permiso de solo lectura.${
          connection
            ? ' Por seguridad no mostramos la clave guardada: escríbela de nuevo para guardar cambios.'
            : ' Después de guardarla no se vuelve a mostrar.'
        }`}
        {...(errors.appKey ? { error: errors.appKey } : {})}
      >
        <Input
          type="password"
          autoComplete="new-password"
          spellCheck={false}
          value={appKey}
          disabled={saving}
          onChange={(event) => setAppKey(event.target.value)}
        />
      </FormField>

      <Card variant="soft" density="compact">
        <CardContent className="space-y-3">
          <div className="space-y-1">
            <Checkbox
              label="Confiar en este certificado"
              checked={trust}
              disabled={saving}
              aria-describedby={trustHelpId}
              onChange={(event) => setTrust(event.target.checked)}
            />
            <p
              id={trustHelpId}
              className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300"
            >
              Márcalo solo si UISP usa un certificado autofirmado (el navegador lo muestra como «no
              seguro»). Copia la huella SHA-256 desde los detalles del certificado en el navegador:
              iWana confiará solo en ese certificado exacto.
            </p>
          </div>
          {trust ? (
            <FormField
              label="Huella SHA-256 del certificado"
              errorOrigin="submit"
              {...(errors.fingerprint ? { error: errors.fingerprint } : {})}
            >
              <Input
                type="text"
                mono
                autoComplete="off"
                spellCheck={false}
                value={fingerprint}
                disabled={saving}
                onChange={(event) => setFingerprint(event.target.value)}
              />
            </FormField>
          ) : null}
        </CardContent>
      </Card>

      {error ? (
        <Alert variant="error" live="assertive">
          <AlertTitle>{error}</AlertTitle>
        </Alert>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button size="lg" type="submit" loading={saving}>
          Probar y guardar
        </Button>
        {onCancel ? (
          <Button size="lg" type="button" variant="secondary" disabled={saving} onClick={onCancel}>
            Cancelar
          </Button>
        ) : null}
        <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
          Antes de guardar, iWana prueba la conexión con UISP.
        </p>
      </div>
    </form>
  );
}

function shortFingerprint(value: string): string {
  return `${value.slice(0, 8)}…${value.slice(-8)}`;
}

interface MigrationUispConnectionPanelProps {
  connection: MigrationSourceConnection | null;
  onChange: (connection: MigrationSourceConnection | null) => void;
  /** Recarga la conexión (p. ej. tras una prueba fallida que registró su resultado). */
  onReload: () => void;
}

export function MigrationUispConnectionPanel({
  connection,
  onChange,
  onReload,
}: MigrationUispConnectionPanelProps) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<'test' | 'remove' | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** Ancla del foco al retirar: el botón que abrió la confirmación desaparece con la conexión. */
  const titleRef = useRef<HTMLHeadingElement>(null);

  async function testConnection() {
    setBusy('test');
    setError(null);
    setNotice(null);
    try {
      const tested = await migrationApi.testUispConnection();
      onChange(tested);
      setNotice('UISP respondió correctamente.');
    } catch (testError) {
      setError(uispConnectionErrorMessage(testError, 'No pudimos probar la conexión.'));
      onReload();
    } finally {
      setBusy(null);
    }
  }

  async function removeConnection() {
    setConfirmRemove(false);
    setBusy('remove');
    setError(null);
    setNotice(null);
    try {
      await migrationApi.removeUispConnection();
      onChange(null);
      setNotice('Conexión retirada. La clave se borró de iWana.');
    } catch (removeError) {
      setError(uispConnectionErrorMessage(removeError, 'No pudimos retirar la conexión.'));
    } finally {
      setBusy(null);
    }
  }

  const feedback = (
    <>
      {notice ? (
        <Alert variant="success">
          <AlertTitle>{notice}</AlertTitle>
        </Alert>
      ) : null}
      {error ? (
        <Alert variant="error" live="assertive">
          <AlertTitle>{error}</AlertTitle>
        </Alert>
      ) : null}
    </>
  );

  if (!connection || editing) {
    return (
      <Panel
        titleRef={titleRef}
        title="Conexión con UISP"
        description="iWana solo consulta UISP; nunca cambia nada allá."
      >
        <div className="space-y-4">
          {!connection && !editing ? (
            <EmptyState
              variant="embedded"
              icon={<PlugZap />}
              title="Aún no hay conexión con UISP"
              message="Registra la dirección de tu UISP y una clave de aplicación de solo lectura para traer a tu personal."
            />
          ) : null}
          {feedback}
          <ConnectionForm
            connection={connection}
            onCancel={connection ? () => setEditing(false) : undefined}
            onSaved={(saved) => {
              setEditing(false);
              setError(null);
              setNotice('Conexión guardada. UISP respondió correctamente.');
              onChange(saved);
            }}
          />
        </div>
      </Panel>
    );
  }

  const check = connection.lastCheckResult
    ? UISP_CHECK_RESULT_PRESENTATION[connection.lastCheckResult]
    : { label: 'Sin probar', variant: 'neutral' as const };

  return (
    <Panel
      titleRef={titleRef}
      title="Conexión con UISP"
      description="iWana solo consulta UISP; nunca cambia nada allá."
      actions={
        <>
          <Badge variant={check.variant}>{check.label}</Badge>
          <Button
            size="lg"
            type="button"
            variant="secondary"
            disabled={busy !== null}
            loading={busy === 'test'}
            onClick={() => void testConnection()}
          >
            Probar conexión
          </Button>
          <Button
            size="lg"
            type="button"
            variant="secondary"
            disabled={busy !== null}
            onClick={() => {
              setNotice(null);
              setError(null);
              setEditing(true);
            }}
          >
            Reemplazar clave
          </Button>
          <Button
            size="lg"
            type="button"
            variant="softDestructive"
            disabled={busy !== null}
            loading={busy === 'remove'}
            onClick={() => setConfirmRemove(true)}
          >
            Retirar
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-iwana-neutral-700 dark:text-iwana-neutral-400">Dirección</dt>
            <dd className="break-all text-iwana-primary dark:text-white/90">
              {connection.baseUrl}
            </dd>
          </div>
          <div>
            <dt className="text-iwana-neutral-700 dark:text-iwana-neutral-400">
              Clave de aplicación
            </dt>
            <dd className="text-iwana-primary dark:text-white/90">Guardada; no se muestra</dd>
          </div>
          <div>
            <dt className="text-iwana-neutral-700 dark:text-iwana-neutral-400">Certificado</dt>
            <dd className="text-iwana-primary dark:text-white/90">
              {connection.trustedCertificateSha256 ? (
                <>
                  Huella fijada{' '}
                  <span className="font-mono">
                    {shortFingerprint(connection.trustedCertificateSha256)}
                  </span>
                </>
              ) : (
                'De una entidad reconocida'
              )}
            </dd>
          </div>
          <div>
            <dt className="text-iwana-neutral-700 dark:text-iwana-neutral-400">Última prueba</dt>
            <dd className="text-iwana-primary dark:text-white/90">
              {connection.lastCheckedAt
                ? `${check.label} · ${formatMigrationDate(connection.lastCheckedAt)}`
                : 'Todavía no se ha probado'}
            </dd>
          </div>
        </dl>
        {feedback}
      </div>

      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={(open) => !open && setConfirmRemove(false)}
        title="Retirar la conexión con UISP"
        description="Se borra la clave guardada y ya no se podrán traer usuarios hasta registrar una conexión nueva. Los usuarios ya creados o enlazados no cambian."
        confirmLabel="Retirar"
        tone="destructive"
        onConfirm={() => void removeConnection()}
        returnFocusFallbackRef={titleRef}
      />
    </Panel>
  );
}
