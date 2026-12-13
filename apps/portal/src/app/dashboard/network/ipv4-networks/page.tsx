import { Suspense } from 'react';
import { Ipv4NetworkCatalogClient } from '@/components/network/Ipv4NetworkCatalogClient';
import { SkeletonBlock } from '@iwana/ui';

export const metadata = {
  title: 'Redes IPv4 | Portal Empresarial',
  description: 'Consulta y administra redes IPv4 y su ocupación.',
};

export default function Ipv4NetworksPage() {
  return (
    <Suspense fallback={<SkeletonBlock className="h-96" />}>
      <Ipv4NetworkCatalogClient />
    </Suspense>
  );
}
