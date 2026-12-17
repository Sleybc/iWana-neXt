// apps/portal/src/app/dashboard/scheduling/agenda/new/page.tsx
// «Nueva visita» (spec 2026-12-13 §5.4). Los gates vienen de agenda/layout (leer la agenda) y de
// new/layout (las tres claves de agendar). `NewVisitClient` lee la query vía `useSearchParams`.
import { Suspense } from 'react';
import { SkeletonBlock } from '@iwana/ui';
import { NewVisitClient } from '@/components/scheduling/NewVisitClient';

export const metadata = { title: 'Nueva visita | Portal Empresarial' };

export default function NewVisitPage() {
  return (
    <Suspense fallback={<SkeletonBlock className="h-48" />}>
      <NewVisitClient />
    </Suspense>
  );
}
