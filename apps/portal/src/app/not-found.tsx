'use client';

import Link from 'next/link';
import { StatusPage } from '@iwana/ui';

export default function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center p-4">
      <StatusPage kind="not-found" homeHref="/dashboard" linkComponent={Link} />
    </main>
  );
}
