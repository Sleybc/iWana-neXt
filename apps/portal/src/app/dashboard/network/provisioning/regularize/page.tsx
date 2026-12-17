import { Suspense } from 'react';
import { RegularizeProvisioningClient } from '@/components/network/RegularizeProvisioningClient';
import { SkeletonBlock } from '@iwana/ui';

export const metadata = {
  title: 'Regularizar | Portal Empresarial',
  description: 'Registra el servicio de una instalación cerrada sin aprovisionar.',
};

export default function RegularizeProvisioningPage() {
  return (
    <Suspense fallback={<SkeletonBlock className="h-96" />}>
      <RegularizeProvisioningClient />
    </Suspense>
  );
}
