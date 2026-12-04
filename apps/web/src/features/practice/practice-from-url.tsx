'use client';

import { useSearchParams } from 'next/navigation';
import { PracticePage } from './practice-page';

/** Reads ?module= in the browser, so the route can be a static page (needed for the cPanel export). */
export function PracticeFromUrl() {
  return <PracticePage initialModule={useSearchParams().get('module') ?? undefined} />;
}
