'use client';

import dynamic from 'next/dynamic';
import { SkeletonBlock } from '@iwana/ui';
import type { CoverageNodeConfig, CoverageZoneConfig } from '@/lib/api-client';

const CoverageMap = dynamic(() => import('./CoverageMap'), {
  ssr: false,
  loading: () => <SkeletonBlock className="h-100" />,
});

interface CoverageMapWrapperProps {
  nodes: CoverageNodeConfig[];
  zones: CoverageZoneConfig[];
  readonly: boolean;
  onNodeClick: (node: CoverageNodeConfig) => void;
  onMapClick: (latlng: { lat: number; lng: number }) => void;
}

export function CoverageMapWrapper(props: CoverageMapWrapperProps) {
  return <CoverageMap {...props} />;
}
