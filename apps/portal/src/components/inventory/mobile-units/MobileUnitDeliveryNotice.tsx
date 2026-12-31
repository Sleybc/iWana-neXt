'use client';

import { useEffect, useRef, useState } from 'react';
import { Alert, AlertDescription, AlertTitle, Badge, SkeletonBlock } from '@iwana/ui';
import { StockLocationStatus, type MobileUnitDetail } from '@iwana/shared';
import { useOptionalAuth } from '@/components/auth/AuthProvider';
import { useSessionUser } from '@/components/auth/use-session-user';
import { inventoryApi } from '@/lib/api-client';
import { useStockQuery } from '../use-stock-query';

interface MobileUnitDeliveryNoticeProps {
  unitId: string;
  /** Para completar el destino cuando se llega desde la unidad. */
  onUnitName?: (name: string) => void;
  /** Cuándo empiezan a deber la confirmación. */
  moment?: 'Al despachar' | 'Al trasladar';
}

/** Quién confirmará una entrega y por qué la unidad podría no recibirla. */
export function MobileUnitDeliveryNotice({
  unitId,
  onUnitName,
  moment = 'Al despachar',
}: MobileUnitDeliveryNoticeProps) {
  const auth = useOptionalAuth();
  const [readFailed, setReadFailed] = useState(false);
  const sessionUser = useSessionUser(auth?.user ?? null, readFailed);
  const query = useStockQuery<MobileUnitDetail>(
    async () => inventoryApi.mobileUnits.get(unitId),
    `${unitId}|${sessionUser?.id ?? ''}`,
  );
  useEffect(() => setReadFailed(query.failed), [query.failed]);

  const unit = query.data?.id === unitId ? query.data : null;
  const nameRef = useRef(onUnitName);
  nameRef.current = onUnitName;
  useEffect(() => {
    if (unit) nameRef.current?.(unit.name);
  }, [unit]);

  if (query.failed) {
    return (
      <Alert variant="warning">
        <AlertDescription>No pudimos comprobar la unidad de destino.</AlertDescription>
      </Alert>
    );
  }
  if (!unit) return <SkeletonBlock className="h-24" />;

  const people = unit.team
    ? [
        ...unit.team.members.map((member) => ({
          ...member,
          detail: member.role === 'LEAD' ? 'Responsable' : 'Auxiliar',
          away: Boolean(member.away),
          support: false,
        })),
        ...unit.team.supporters.map((supporter) => ({
          ...supporter,
          detail: supporter.home ? `De ${supporter.home.name}` : 'Técnico sin unidad',
          away: false,
          support: true,
        })),
      ]
    : null;
  const today = people?.filter((person) => !person.away).length ?? 0;

  return (
    <div className="space-y-3">
      {unit.status !== StockLocationStatus.ACTIVE ? (
        <Alert variant="warning">
          <AlertDescription>La unidad está cerrada y no puede recibir material.</AlertDescription>
        </Alert>
      ) : null}
      {unit.lead && !unit.lead.active ? (
        <Alert variant="warning">
          <AlertDescription>
            La persona responsable de la unidad está inactiva. Cambia el responsable antes de
            entregar.
          </AlertDescription>
        </Alert>
      ) : null}
      {unit.handoverOpen ? (
        <Alert variant="warning">
          <AlertDescription>
            La unidad tiene un relevo abierto. No se le puede entregar material hasta que se cierre
            o se descarte.
          </AlertDescription>
        </Alert>
      ) : null}
      <Alert variant="info">
        <AlertTitle>Reciben y deben confirmar</AlertTitle>
        {/* Lista y párrafo: `AlertDescription` es un párrafo y no los admite. */}
        <div className="text-sm">
          {people ? (
            <>
              <ul className="space-y-1">
                {people.map((person) => (
                  <li key={person.userId} className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{person.displayName}</span>
                    <span>{person.detail}</span>
                    {person.support ? <Badge variant="lime">Apoyo</Badge> : null}
                    {person.away ? <Badge variant="neutral">Confirma al volver</Badge> : null}
                  </li>
                ))}
              </ul>
              <p className="mt-2">
                {moment},{' '}
                {today === 1 ? 'hoy confirma 1 persona' : `hoy confirman ${today} personas`}. El
                material se puede usar mientras tanto.
              </p>
            </>
          ) : (
            <p>
              {moment}, las personas de la unidad deberán confirmar que lo recibieron. El material
              se puede usar mientras tanto.
            </p>
          )}
        </div>
      </Alert>
    </div>
  );
}
