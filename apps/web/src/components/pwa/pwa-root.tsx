'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { IconWifiOff } from '@/components/icons';
import { useOfflinePageShown, useOnlineStatus } from '@/lib/pwa/sw-client';
import { InstallGuideDialog } from './install-guide-dialog';

const UPDATE_CHECK_MS = 60 * 60 * 1000;

/**
 * Mounted once at the app root. Registers the service worker (production builds only, so
 * `next dev` never serves stale code), surfaces updates, and shows the offline indicator.
 */
export function PwaRoot() {
  const online = useOnlineStatus();
  const offlinePageShown = useOfflinePageShown();
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  const [snoozed, setSnoozed] = useState(false);
  const updating = useRef(false);

  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
    let registration: ServiceWorkerRegistration | undefined;

    // A worker that finished installing while an older one controls the page is an update.
    // With no controller it is the first install, which needs no prompt.
    const offerWhenInstalled = (worker: ServiceWorker) =>
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) {
          setSnoozed(false);
          setWaiting(worker);
        }
      });

    navigator.serviceWorker
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((reg) => {
        registration = reg;
        if (reg.waiting && navigator.serviceWorker.controller) setWaiting(reg.waiting);
        reg.addEventListener('updatefound', () => reg.installing && offerWhenInstalled(reg.installing));
      })
      .catch(() => {
        /* registration failed (blocked, insecure origin): the app works exactly as before */
      });

    // Reload only when *we* asked the new worker to take over, never on first-install claim.
    const onControllerChange = () => {
      if (updating.current) window.location.reload();
    };
    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);

    const check = () => void registration?.update().catch(() => undefined);
    const onVisible = () => document.visibilityState === 'visible' && check();
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(check, UPDATE_CHECK_MS);
    return () => {
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(timer);
    };
  }, []);

  const applyUpdate = useCallback(() => {
    updating.current = true;
    waiting?.postMessage({ type: 'SKIP_WAITING' });
  }, [waiting]);

  const showUpdate = waiting && !snoozed;
  // The offline page already explains the situation in full.
  const showOffline = !online && !offlinePageShown;

  return (
    <>
      <InstallGuideDialog />
      {(showUpdate || showOffline) && (
        <div className="pointer-events-none fixed inset-x-3 bottom-3 z-50 flex flex-col gap-2 sm:left-auto sm:right-4 sm:w-[380px]">
          {showUpdate && (
            <div role="status" className="pointer-events-auto rounded-xl border border-line bg-surface p-4 shadow-lg">
              <p className="text-[15px] font-semibold">A new version of OS Lab is ready</p>
              <p className="mt-1 text-[13.5px] leading-snug text-muted">
                Updating reloads the app. Your saved progress is kept, but a simulation you have open will be reset, so finish it first if you like.
              </p>
              <div className="mt-3 flex gap-2">
                <Button size="sm" onClick={applyUpdate}>
                  Update now
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setSnoozed(true)}>
                  Later
                </Button>
              </div>
            </div>
          )}
          {showOffline && (
            <div role="status" className="pointer-events-auto flex gap-3 rounded-xl border border-amber/25 bg-surface p-3.5 shadow-lg">
              <span className="mt-0.5 text-amber">
                <IconWifiOff size={18} />
              </span>
              <div>
                <p className="text-[14.5px] font-semibold">You&rsquo;re offline</p>
                <p className="mt-0.5 text-[13px] leading-snug text-muted">
                  Pages you&rsquo;ve already opened can still load. Signing in, syncing progress and sending feedback need a connection, and nothing is saved to send later.
                </p>
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}
