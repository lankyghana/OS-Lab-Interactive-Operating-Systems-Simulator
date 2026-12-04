'use client';

import { useSyncExternalStore } from 'react';

/** Ask the service worker to drop its page cache. Called on sign-out; a no-op when there is no worker. */
export function clearPwaPrivateCaches() {
  try {
    navigator.serviceWorker?.controller?.postMessage({ type: 'CLEAR_PRIVATE_CACHES' });
  } catch {
    /* no service worker support or not controlled: nothing to clear */
  }
}

function subscribeOnline(cb: () => void) {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => {
    window.removeEventListener('online', cb);
    window.removeEventListener('offline', cb);
  };
}

/** `navigator.onLine`. True on the server and during hydration so markup matches. */
export function useOnlineStatus(): boolean {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
}

// The service worker serves the /offline page at whatever URL was requested, so the URL cannot
// tell the root layout that the full offline explanation is already on screen. The page says so itself.
let offlinePageShown = false;
const offlinePageListeners = new Set<() => void>();

export function setOfflinePageShown(shown: boolean) {
  offlinePageShown = shown;
  offlinePageListeners.forEach((l) => l());
}

export function useOfflinePageShown(): boolean {
  return useSyncExternalStore(
    (cb) => {
      offlinePageListeners.add(cb);
      return () => offlinePageListeners.delete(cb);
    },
    () => offlinePageShown,
    () => false,
  );
}
