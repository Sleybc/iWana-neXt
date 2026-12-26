'use client';

import Link from 'next/link';
import { StatusPage } from '@iwana/ui';

/** Sin detalle técnico. Dentro del área el menú se conserva. */
export default function AreaError({ reset }: { error: Error; reset: () => void }) {
  return <StatusPage kind="error" onRetry={reset} homeHref="/dashboard" linkComponent={Link} />;
}
