'use client';

import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { IconWifiOff } from '@/components/icons';
import { AppLink } from '@/lib/router';
import { setOfflinePageShown, useOnlineStatus } from '@/lib/pwa/sw-client';

/**
 * Shown by the service worker in place of a page that is not available offline.
 * Public and static: it contains nothing about the signed-in user.
 */
export function OfflinePage() {
  const online = useOnlineStatus();
  useEffect(() => {
    setOfflinePageShown(true);
    return () => setOfflinePageShown(false);
  }, []);
  // If the connection comes back while this page is showing, retry the page the user actually wanted.
  // Only after a real offline -> online change, so visiting /offline while online cannot loop.
  const wasOffline = useRef(false);
  useEffect(() => {
    if (!online) wasOffline.current = true;
    else if (wasOffline.current) window.location.reload();
  }, [online]);

  return (
    <div className="mx-auto max-w-xl py-10 text-center sm:py-16">
      <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-amber-soft text-amber">
        <IconWifiOff size={26} />
      </span>
      <h1 className="mt-5 text-[30px] font-semibold leading-tight tracking-tight sm:text-[36px]">You&rsquo;re offline</h1>
      <p className="mt-3 text-[17px] leading-relaxed text-muted">OS Lab can&rsquo;t reach the internet, and this page hasn&rsquo;t been saved on this device yet.</p>

      <div className="mt-8 grid gap-3 text-left sm:grid-cols-2">
        <div className="rounded-xl border border-line bg-surface p-4">
          <h2 className="text-[14px] font-semibold">May still work</h2>
          <p className="mt-1 text-[14px] leading-snug text-muted">Pages you&rsquo;ve already opened on this device, including simulators, which run in your browser.</p>
        </div>
        <div className="rounded-xl border border-line bg-surface p-4">
          <h2 className="text-[14px] font-semibold">Needs a connection</h2>
          <p className="mt-1 text-[14px] leading-snug text-muted">Signing in or out, syncing progress to your account, sending feedback, and opening pages you haven&rsquo;t visited yet.</p>
        </div>
      </div>
      <p className="mt-4 text-[13.5px] text-muted">Nothing is queued to send later. Anything you do offline is saved only in this browser.</p>

      <div className="mt-7 flex flex-wrap justify-center gap-2">
        <Button size="lg" onClick={() => window.location.reload()}>
          Try again
        </Button>
        <AppLink href="/" className="inline-flex h-11 items-center rounded-full border border-line px-6 text-[15px] font-medium hover:bg-ink/[0.06]">
          Go to dashboard
        </AppLink>
      </div>
    </div>
  );
}
