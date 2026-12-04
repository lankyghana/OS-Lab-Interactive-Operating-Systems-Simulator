'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { IconPlusSquare, IconShare, IconX } from '@/components/icons';
import { useInstall } from '@/lib/pwa/install';

/** A pill that imitates the control the user has to find, so the steps are easy to match on screen. */
function Chip({ children }: { children: ReactNode }) {
  return <span className="mx-0.5 inline-flex items-center gap-1.5 rounded-lg border border-line bg-raised px-2 py-0.5 align-middle text-[13px] font-semibold text-ink">{children}</span>;
}

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand-soft text-[13px] font-semibold text-brand-ink" aria-hidden>
        {n}
      </span>
      <div className="min-w-0 flex-1 pt-px text-[15px] leading-relaxed">{children}</div>
    </li>
  );
}

function IosSteps({ isSafari }: { isSafari: boolean }) {
  return (
    <ol className="flex flex-col gap-4">
      <Step n={1}>
        Open OS LAB in <strong>Safari</strong>.
        {!isSafari && <span className="mt-1 block text-[13.5px] text-muted">You&rsquo;re in another browser. Copy this page&rsquo;s address and open it in Safari to follow the steps below.</span>}
      </Step>
      <Step n={2}>
        Tap the <Chip><IconShare size={14} /> Share</Chip> button. It&rsquo;s in the bottom toolbar on iPhone, and at the top of the screen on iPad.
      </Step>
      <Step n={3}>
        Scroll down and select <Chip><IconPlusSquare size={14} /> Add to Home Screen</Chip>.
      </Step>
      <Step n={4}>
        Confirm by tapping <Chip>Add</Chip> in the top-right corner. OS LAB now appears on your home screen.
      </Step>
    </ol>
  );
}

function SafariMacSteps() {
  return (
    <ol className="flex flex-col gap-4">
      <Step n={1}>
        In Safari, choose <Chip>File</Chip> in the menu bar, or click the <Chip><IconShare size={14} /> Share</Chip> button in the toolbar.
      </Step>
      <Step n={2}>
        Select <Chip>Add to Dock…</Chip>.
      </Step>
      <Step n={3}>
        Click <Chip>Add</Chip>. OS LAB now opens from your Dock like any other app.
      </Step>
    </ol>
  );
}

function ChromiumSteps() {
  return (
    <ol className="flex flex-col gap-4">
      <Step n={1}>
        Open your browser&rsquo;s menu (<strong>⋮</strong> or <strong>…</strong>).
      </Step>
      <Step n={2}>
        Choose <Chip>Install app</Chip> or <Chip>Install OS LAB</Chip>. On a computer you can also click the install icon at the right-hand end of the address bar.
      </Step>
      <Step n={3}>Confirm in the dialog that appears.</Step>
    </ol>
  );
}

/** Written install instructions for browsers with no install prompt (iOS/iPadOS, macOS Safari) or after the prompt was used. */
export function InstallGuideDialog() {
  const { guideOpen, guide, isSafari, closeGuide } = useInstall();
  const panel = useRef<HTMLDivElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!guideOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    closeBtn.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return closeGuide();
      if (e.key !== 'Tab' || !panel.current) return;
      const focusable = panel.current.querySelectorAll<HTMLElement>('button, a[href], [tabindex]:not([tabindex="-1"])');
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      previous?.focus?.();
    };
  }, [guideOpen, closeGuide]);

  if (!guideOpen) return null;
  const title = guide === 'ios' ? 'Install OS LAB on your iPhone or iPad' : guide === 'safari-mac' ? 'Install OS LAB on your Mac' : 'Install OS LAB';
  return (
    <div className="fixed inset-0 z-[60] grid place-items-end sm:place-items-center" role="dialog" aria-modal="true" aria-labelledby="install-guide-title">
      <div className="absolute inset-0 bg-black/60" onClick={closeGuide} />
      <div ref={panel} className="relative w-full max-h-[90vh] overflow-y-auto rounded-t-2xl border border-line bg-surface p-5 shadow-xl sm:max-w-md sm:rounded-2xl">
        <div className="mb-4 flex items-start justify-between gap-4">
          <h2 id="install-guide-title" className="text-[19px] font-semibold leading-snug tracking-tight">
            {title}
          </h2>
          <button ref={closeBtn} onClick={closeGuide} className="-m-1.5 rounded-lg p-1.5 text-muted hover:bg-ink/[0.06] hover:text-ink cursor-pointer" aria-label="Close">
            <IconX size={18} />
          </button>
        </div>
        {guide === 'ios' ? <IosSteps isSafari={isSafari} /> : guide === 'safari-mac' ? <SafariMacSteps /> : <ChromiumSteps />}
        <p className="mt-5 text-[13px] text-muted">Installing is optional. OS LAB works the same in your browser.</p>
        <Button className="mt-4 w-full" variant="soft" onClick={closeGuide}>
          Got it
        </Button>
      </div>
    </div>
  );
}
