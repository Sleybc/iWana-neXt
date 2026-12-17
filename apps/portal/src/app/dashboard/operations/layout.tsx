// apps/portal/src/app/dashboard/operations/layout.tsx
// Marco continuo del módulo Operaciones (spec 2026-09-13 §4.3; UX spec §4.1):
// PageHeader + pestañas de módulo nunca se desmontan entre sub-rutas
// (mecanismo 1 de §4.4). El PageHeader sube desde OperationsClient.tsx:1121;
// eso preserva la aserción e2e `heading 'Operaciones'` de
// e2e/tests/portal-field-flow-ticket-ot-inventory.spec.ts:877 sin tocar el
// test. Server Component: el marco (con su ocultamiento en «Nueva tarea») es un fragmento cliente.
import type { ReactNode } from 'react';
import { OperationsFrame } from '@/components/operations/OperationsFrame';

export const metadata = {
  title: 'Operaciones | Portal Empresarial',
  description: 'Ejecución operativa transversal con responsable y destinatario explícitos.',
};

export default function OperationsLayout({ children }: { children: ReactNode }) {
  return <OperationsFrame>{children}</OperationsFrame>;
}
