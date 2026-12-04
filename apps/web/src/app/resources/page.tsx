import { Suspense } from 'react';
import type { Metadata } from 'next';
import { ResourcesFromUrl } from '@/features/resources/resources-from-url';

export const metadata: Metadata = {
  title: 'Resources',
  description: 'Hand-picked operating systems books, courses, videos and references.',
};

export default function Page() {
  return (
    <Suspense>
      <ResourcesFromUrl />
    </Suspense>
  );
}
