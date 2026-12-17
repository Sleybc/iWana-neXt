// Marco del módulo Operaciones: encabezado "Operaciones" + pestañas. «Nueva tarea» es una página
// de formulario con su propio `h1` (una pantalla = un `h1`, contrato DS §3.5ter), así que ahí el
// marco cede y deja solo el contenido.
'use client';

import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { PageHeader } from '@iwana/ui';
import { OperationsCreateTaskAction } from './OperationsCreateTaskAction';
import { OperationsModuleTabs } from './OperationsModuleTabs';
import { NEW_TASK_PATH } from './task-return-to';

export function OperationsFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  if (pathname === NEW_TASK_PATH) return <>{children}</>;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Operaciones"
        description="Crea, despacha y sigue tareas con responsable y destinatario explícitos."
        actions={<OperationsCreateTaskAction />}
      />
      <OperationsModuleTabs />
      {children}
    </div>
  );
}
