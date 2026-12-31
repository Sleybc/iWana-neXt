'use client';

import { Suspense } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { SkeletonBlock } from '@iwana/ui';
import { mergeUrlSearchParams, withSearchParams } from '@/lib/merge-url-search-params';
import { MobileUnitCreateForm } from './MobileUnitCreateForm';
import { MobileUnitDetail } from './MobileUnitDetail';
import { MobileUnitsList } from './MobileUnitsList';

/** `?unit=<id>` abre el detalle; `?unit=new`, el alta. */
const NEW_UNIT = 'new';

export interface MobileUnitsWorkspaceProps {
  canManage: boolean;
  canDeliver: boolean;
  onDeliver: (unitId: string) => void;
  onReceive: (unitId: string) => void;
  /** Cambia cuando un movimiento de fuera altera las existencias. */
  refreshKey?: number;
}

function MobileUnitsWorkspaceInner({
  canManage,
  canDeliver,
  onDeliver,
  onReceive,
  refreshKey,
}: MobileUnitsWorkspaceProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const unit = searchParams.get('unit');

  const show = (next: string | null) =>
    router.push(withSearchParams(pathname, mergeUrlSearchParams(searchParams, { unit: next })), {
      scroll: false,
    });

  if (unit === NEW_UNIT && canManage) {
    return <MobileUnitCreateForm onCancel={() => show(null)} onCreated={show} />;
  }
  if (unit && unit !== NEW_UNIT) {
    return (
      <MobileUnitDetail
        key={unit}
        unitId={unit}
        canManage={canManage}
        canDeliver={canDeliver}
        onBack={() => show(null)}
        onDeliver={onDeliver}
        onReceive={onReceive}
        refreshKey={refreshKey}
      />
    );
  }
  return <MobileUnitsList canManage={canManage} onCreate={() => show(NEW_UNIT)} />;
}

export function MobileUnitsWorkspace(props: MobileUnitsWorkspaceProps) {
  return (
    <Suspense fallback={<SkeletonBlock className="h-64" />}>
      <MobileUnitsWorkspaceInner {...props} />
    </Suspense>
  );
}
