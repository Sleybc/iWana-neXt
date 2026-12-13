import { SkeletonBlock } from '@iwana/ui';

export default function Loading() {
  return (
    <div className="space-y-4" aria-busy="true">
      <SkeletonBlock className="h-24 rounded-2xl" />
      <SkeletonBlock className="h-40 rounded-2xl" />
      <SkeletonBlock className="h-96 rounded-2xl" />
    </div>
  );
}
