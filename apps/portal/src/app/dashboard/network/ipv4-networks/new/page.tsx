import { Suspense } from 'react';
import { NewIpv4NetworkClient } from '@/components/network/NewIpv4NetworkClient';
import { SkeletonBlock } from '@iwana/ui';

export const metadata = {
  title: 'Nueva red IPv4 | Portal Empresarial',
  description: 'Registra una red IPv4 y el rango de direcciones que se asigna a los servicios.',
};

export default function NewIpv4NetworkPage() {
  return (
    <Suspense fallback={<SkeletonBlock className="h-96" />}>
      <NewIpv4NetworkClient />
    </Suspense>
  );
}
