'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AlertTitle, Button, Panel, SkeletonBlock } from '@iwana/ui';
import { Download } from 'lucide-react';
import type {
  MigrationSourceConnection,
  MigrationUispUser,
  MigrationUispUsersListMeta,
} from '@iwana/shared';
import { migrationApi } from '@/lib/api-client';
import { formatMigrationDate, migrationErrorMessage } from './migration-labels';
import {
  UISP_USERS_FETCH_MAX_POLLS,
  UISP_USERS_SECTION_ID,
  uispConnectionErrorMessage,
  uispFetchFailureMessage,
} from './migration-uisp-users-labels';
import { MigrationUispConnectionPanel } from './MigrationUispConnectionPanel';
import { MigrationUispUserNamesImport } from './MigrationUispUserNamesImport';
import { MigrationUispUsersReview } from './MigrationUispUsersReview';
import { MIGRATION_POLL_INTERVAL_MS } from './useMigrationAccess';

interface FetchBaseline {
  lastFetchedAt: string | null;
  lastCheckedAt: string | null;
  polls: number;
}

type FetchOutcome = { kind: 'success' | 'error' | 'timeout'; message: string };

interface MigrationUispUsersSectionProps {
  /** `migration.users.import.manage`: lectura, revisión e invitación de usuarios. */
  canManageUsers: boolean;
  /** `migration.uisp_connection.manage`: la credencial compartida de UISP. */
  canManageConnection: boolean;
}

/**
 * Configuración → Importaciones → «Usuarios de UISP» (spec 2026-11-15 «usuarios» §2.1–§2.4):
 * conexión, lectura en segundo plano con sondeo y lista de revisión. Cada bloque se muestra y se
 * consulta solo con su clave (ADR-120 ola 2, D-5): sin la de la conexión no se lee la credencial.
 */
export function MigrationUispUsersSection({
  canManageUsers,
  canManageConnection,
}: MigrationUispUsersSectionProps) {
  const [connection, setConnection] = useState<MigrationSourceConnection | null | undefined>(
    undefined,
  );
  const [users, setUsers] = useState<MigrationUispUser[] | null>(null);
  const [meta, setMeta] = useState<MigrationUispUsersListMeta | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [fetching, setFetching] = useState(false);
  const [outcome, setOutcome] = useState<FetchOutcome | null>(null);
  const baseline = useRef<FetchBaseline | null>(null);
  /** Ancla del foco al cerrar un diálogo cuya fila de origen ya se resolvió. */
  const titleRef = useRef<HTMLHeadingElement>(null);

  const loadConnection = useCallback(async () => {
    if (!canManageConnection) return null;
    const next = await migrationApi.getUispConnection();
    setConnection(next ?? null);
    return next ?? null;
  }, [canManageConnection]);

  const loadUsers = useCallback(async () => {
    const response = await migrationApi.listUispUsers();
    setUsers(response.data);
    setMeta(response.meta);
    return response;
  }, []);

  const load = useCallback(async () => {
    try {
      await Promise.all([loadConnection(), canManageUsers ? loadUsers() : null]);
      setLoadError(null);
    } catch (error) {
      setLoadError(migrationErrorMessage(error, 'No pudimos cargar los usuarios de UISP.'));
    }
  }, [loadConnection, loadUsers, canManageUsers]);

  useEffect(() => {
    void load();
  }, [load]);

  const finish = useCallback((result: FetchOutcome) => {
    baseline.current = null;
    setFetching(false);
    setOutcome(result);
  }, []);

  const poll = useCallback(async () => {
    const current = baseline.current;
    if (!current) return;
    current.polls += 1;
    try {
      const [nextConnection, list] = await Promise.all([loadConnection(), loadUsers()]);
      if (list.meta.lastFetchedAt !== current.lastFetchedAt) {
        finish({
          kind: 'success',
          message: `Lista actualizada: ${list.meta.total === 1 ? '1 usuario' : `${list.meta.total} usuarios`} de UISP.`,
        });
        return;
      }
      // Sin la clave de la conexión no se puede saber si se retiró: el tope de sondeos lo cierra.
      // Si alguien retiró la conexión mientras se leía, la lectura no tiene dónde terminar.
      if (canManageConnection && !nextConnection) {
        finish({
          kind: 'error',
          message:
            'La conexión con UISP se retiró antes de terminar. Configúrala de nuevo para traer usuarios.',
        });
        return;
      }
      // La lectura registra el resultado en la conexión al terminar, también si no escribió filas.
      if (nextConnection && nextConnection.lastCheckedAt !== current.lastCheckedAt) {
        finish(
          nextConnection.lastCheckResult === 'OK'
            ? { kind: 'success', message: 'Lectura terminada: no hubo cambios en la lista.' }
            : { kind: 'error', message: uispFetchFailureMessage(nextConnection.lastCheckResult) },
        );
        return;
      }
    } catch {
      // Un fallo puntual de lectura no corta el sondeo; el tope lo cierra.
    }
    if (current.polls >= UISP_USERS_FETCH_MAX_POLLS) {
      finish({
        kind: 'timeout',
        message:
          'La lectura está tardando más de lo normal. Actualiza la lista en unos minutos para ver el resultado.',
      });
    }
  }, [finish, loadConnection, loadUsers, canManageConnection]);

  useEffect(() => {
    if (!fetching) return;
    const timer = setInterval(() => void poll(), MIGRATION_POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [fetching, poll]);

  async function startFetch() {
    if (fetching) return;
    setOutcome(null);
    try {
      await migrationApi.fetchUispUsers();
      baseline.current = {
        lastFetchedAt: meta?.lastFetchedAt ?? null,
        lastCheckedAt: connection?.lastCheckedAt ?? null,
        polls: 0,
      };
      setFetching(true);
    } catch (error) {
      setOutcome({
        kind: 'error',
        message: uispConnectionErrorMessage(error, 'No pudimos empezar a traer los usuarios.'),
      });
    }
  }

  const initialLoading =
    (canManageConnection && connection === undefined) || (canManageUsers && users === null);
  if (initialLoading && !loadError) {
    return (
      <div className="space-y-6" aria-busy="true">
        <SkeletonBlock className="h-40" />
        <SkeletonBlock className="h-56" />
      </div>
    );
  }

  const retry = (
    <Button type="button" variant="secondary" onClick={() => void load()}>
      Reintentar
    </Button>
  );

  return (
    <>
      {canManageConnection && connection !== undefined ? (
        <MigrationUispConnectionPanel
          connection={connection}
          onChange={setConnection}
          onReload={() => void loadConnection().catch(() => undefined)}
        />
      ) : null}

      {canManageUsers ? (
        <Panel
          id={UISP_USERS_SECTION_ID}
          titleRef={titleRef}
          title="Usuarios de UISP"
          description={
            meta?.lastFetchedAt
              ? `Trae a tu personal de UISP para que los tickets, comentarios y pagos importados queden a nombre de quien los atendió. Última lectura: ${formatMigrationDate(meta.lastFetchedAt)}`
              : 'Trae a tu personal de UISP para que los tickets, comentarios y pagos importados queden a nombre de quien los atendió.'
          }
          actions={
            <div className="flex flex-wrap gap-2">
              <MigrationUispUserNamesImport
                disabled={fetching}
                onOutcome={async (result) => {
                  setOutcome(result);
                  if (result.kind === 'success') await load();
                }}
              />
              <Button
                size="lg"
                type="button"
                disabled={(canManageConnection && !connection) || fetching}
                loading={fetching}
                onClick={() => void startFetch()}
              >
                <Download className="mr-1 h-4 w-4" aria-hidden="true" />
                Traer usuarios de UISP
              </Button>
            </div>
          }
        >
          <div className="space-y-4">
            <p
              role="status"
              aria-live="polite"
              className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300"
            >
              {fetching
                ? 'Trayendo usuarios… Puede tardar unos minutos porque también se revisan los tickets, pagos y tareas de UISP. La lista se actualiza sola.'
                : ''}
            </p>
            {outcome ? (
              <Alert
                variant={
                  outcome.kind === 'success'
                    ? 'success'
                    : outcome.kind === 'timeout'
                      ? 'warning'
                      : 'error'
                }
                live={outcome.kind === 'error' ? 'assertive' : 'polite'}
                {...(outcome.kind === 'timeout'
                  ? {
                      action: (
                        <Button type="button" variant="secondary" onClick={() => void load()}>
                          Actualizar lista
                        </Button>
                      ),
                    }
                  : {})}
              >
                <AlertTitle>{outcome.message}</AlertTitle>
              </Alert>
            ) : null}
            {loadError ? (
              <Alert variant="error" action={retry}>
                <AlertTitle>{loadError}</AlertTitle>
              </Alert>
            ) : users === null ? (
              <div aria-busy="true" className="space-y-2">
                <SkeletonBlock className="h-14" />
                <SkeletonBlock className="h-14" />
              </div>
            ) : (
              <MigrationUispUsersReview
                users={users}
                hasConnection={!canManageConnection || Boolean(connection)}
                onChanged={() => load()}
                onReopened={() => void startFetch()}
                returnFocusFallbackRef={titleRef}
              />
            )}
          </div>
        </Panel>
      ) : loadError ? (
        <Alert variant="error" action={retry}>
          <AlertTitle>{loadError}</AlertTitle>
        </Alert>
      ) : null}
    </>
  );
}
