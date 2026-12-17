// apps/portal/src/app/dashboard/operations/tasks/new/page.tsx
// Alta de tarea (spec 2026-12-13 §5.3; CA-07: entrar a crear no monta el árbol de la OT). El gate
// de lectura viene de tasks/layout y el de alta de new/layout. Suspense alrededor del cliente:
// `TaskIntakeClient` lee la query (`?ticketId=&fromAssurance=1&returnTo=`) vía `useSearchParams`.
import { Suspense } from 'react';
import { SkeletonBlock } from '@iwana/ui';
import { TaskIntakeClient } from '@/components/operations/TaskIntakeClient';

export const metadata = { title: 'Nueva tarea | Portal Empresarial' };

export default function OperationsNewTaskPage() {
  return (
    <Suspense fallback={<SkeletonBlock className="h-48" />}>
      <TaskIntakeClient />
    </Suspense>
  );
}
