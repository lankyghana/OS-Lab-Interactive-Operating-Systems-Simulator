'use client';

import { useSearchParams } from 'next/navigation';
import { ResourcesPage } from './resources-page';

/** Reads ?topic= in the browser, so the route can be a static page (needed for the cPanel export). */
export function ResourcesFromUrl() {
  return <ResourcesPage initialTopic={useSearchParams().get('topic') ?? undefined} />;
}
