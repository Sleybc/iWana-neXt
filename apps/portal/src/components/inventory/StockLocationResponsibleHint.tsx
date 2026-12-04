import type { StockLocationRecord } from '@/lib/api-client';
import { PortalInfoHint } from '@/components/shared/PortalInfoHint';

export function StockLocationResponsibleHint({
  location,
  userLabelById,
}: {
  location: StockLocationRecord;
  userLabelById?: Map<string, string> | undefined;
}) {
  const reference = location.responsibleRefId;
  if (!reference) return <span>Sin asignar</span>;

  const name = userLabelById?.get(reference);
  const label =
    name ??
    (reference.length <= 16 ? reference : `${reference.slice(0, 8)}…${reference.slice(-4)}`);

  return (
    <div className="flex min-w-0 items-center gap-1">
      <span className="max-w-40 truncate">{label}</span>
      <PortalInfoHint label={`Consultar responsable de ${location.name} (${location.code})`}>
        <p className="font-semibold">Responsable</p>
        {name && name !== reference && <p>{name}</p>}
        <p>{reference}</p>
      </PortalInfoHint>
    </div>
  );
}
