'use client';

import { Button } from '@/components/ui/button';
import { IconDownload } from '@/components/icons';
import { useInstall } from '@/lib/pwa/install';

/**
 * Discreet "Install OS LAB" card for the dashboard. Shown only when installing is possible
 * (or documented), the app is not already installed, and it has not been dismissed recently.
 */
export function InstallBanner() {
  const { bannerVisible, install, dismissBanner } = useInstall();
  if (!bannerVisible) return null;
  return (
    <section aria-labelledby="install-banner-title" className="mb-7 flex flex-col gap-4 rounded-2xl border border-line bg-surface p-4 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-center gap-4">
        <img src="/icons/icon-192.png" alt="" width={48} height={48} className="h-12 w-12 shrink-0 rounded-xl border border-line" />
        <div className="min-w-0">
          <h2 id="install-banner-title" className="text-[16px] font-semibold">
            Install OS LAB
          </h2>
          <p className="text-[14px] leading-snug text-muted">Get quick access to OS Lab directly from your device. It opens in its own window, without browser bars.</p>
        </div>
      </div>
      <div className="flex shrink-0 gap-2">
        <Button onClick={() => void install()}>
          <IconDownload size={16} /> Install App
        </Button>
        <Button variant="ghost" onClick={dismissBanner}>
          Not now
        </Button>
      </div>
    </section>
  );
}

/** Sidebar entry. Stays available after the banner is dismissed; renders nothing when there is nothing to offer. */
export function InstallMenuButton() {
  const { status, install } = useInstall();
  if (status !== 'promptable' && status !== 'ios' && status !== 'safari-mac' && status !== 'manual-chromium') return null;
  return (
    <button
      onClick={() => void install()}
      className="flex w-full items-center gap-3 rounded-full px-3 py-2 text-[15px] text-muted transition-colors hover:bg-ink/[0.05] hover:text-ink cursor-pointer">
      <IconDownload size={17} />
      Install app
    </button>
  );
}
