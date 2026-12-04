import { Suspense } from 'react';
import type { Metadata } from 'next';
import { PracticeFromUrl } from '@/features/practice/practice-from-url';

export const metadata: Metadata = { title: 'Practice' };
export default function Page() {
  // useSearchParams needs a Suspense boundary so the rest of the page can be prerendered.
  return (
    <Suspense>
      <PracticeFromUrl />
    </Suspense>
  );
}
