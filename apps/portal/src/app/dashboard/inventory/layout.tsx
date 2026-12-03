// apps/portal/src/app/dashboard/inventory/layout.tsx
// Gate de página Inventario (spec MOD00 §2.2 #4; ADR-120 ola 3 D-8): inventory.stock.read, sin techo
// de rol. La pestaña Compras lleva su propio gate de pestaña (inventory.purchasing.read) dentro del cliente.
import type { ReactNode } from 'react';
import { AccessPermissionKey } from '@iwana/shared';
import { PagePermissionGate } from '@/components/access-control/PagePermissionGate';

export default function InventoryLayout({ children }: { children: ReactNode }) {
  return (
    <PagePermissionGate permission={AccessPermissionKey.INVENTORY_STOCK_READ}>
      {children}
    </PagePermissionGate>
  );
}
