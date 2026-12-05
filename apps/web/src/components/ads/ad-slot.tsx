'use client';

import { useEffect, useRef, useState } from 'react';
import { ADS, adsEnabled, type AdVariant } from '@/content/ads';
import { cn } from '@/lib/utils';

declare global {
  interface Window {
    adsbygoogle?: unknown[];
  }
}

const SCRIPT_ID = 'adsense-script';

/** Adds the AdSense library once per page load, after the page has had a chance to render. */
function loadAdSense() {
  if (document.getElementById(SCRIPT_ID)) return;
  const s = document.createElement('script');
  s.id = SCRIPT_ID;
  s.async = true;
  s.crossOrigin = 'anonymous';
  s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ADS.client}`;
  document.head.appendChild(s);
}

/**
 * One Google ad unit that stays out of the way:
 *  - nothing is requested until the slot is about to scroll into view (so ads never slow the first paint);
 *  - nothing is shown until an ad actually fills: if it's blocked, offline or unfilled the slot collapses to zero height;
 *  - it is skipped entirely in development and automated browsers (no junk impressions from tests).
 * Place it at the end of a page's content, never beside or between interactive controls.
 */
export function AdSlot({ variant, className }: { variant: AdVariant; className?: string }) {
  const [active, setActive] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const ins = useRef<HTMLModElement>(null);
  const requested = useRef(false);
  const enabled = adsEnabled();

  // Wait until the slot is close to the viewport.
  useEffect(() => {
    if (!enabled || navigator.webdriver || !host.current) return;
    if (typeof IntersectionObserver === 'undefined') return setActive(true);
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setActive(true);
          io.disconnect();
        }
      },
      { rootMargin: '300px 0px' },
    );
    io.observe(host.current);
    return () => io.disconnect();
  }, [enabled]);

  // Ask for exactly one ad per mounted slot (React strict mode would otherwise push twice).
  useEffect(() => {
    if (!active || requested.current || !ins.current) return;
    requested.current = true;
    try {
      loadAdSense();
      (window.adsbygoogle = window.adsbygoogle || []).push({});
    } catch {
      /* an ad that can't load must never break the page */
    }
  }, [active]);

  if (!enabled) return null;

  const multiplex = variant === 'multiplex';
  return (
    <aside ref={host} aria-label="Advertisement" className={cn('group mt-10 min-w-0 max-w-full overflow-hidden', className)}>
      {/* The label only appears once an ad has filled, so a blocked or empty slot leaves no trace. */}
      <p className="mb-1.5 hidden text-center text-[11px] font-medium uppercase tracking-wide text-faint group-has-[ins[data-ad-status=filled]]:block">Advertisement</p>
      {active && (
        <ins
          ref={ins}
          className="adsbygoogle block"
          style={{ display: 'block' }}
          data-ad-client={ADS.client}
          data-ad-slot={ADS.slots[variant]}
          data-ad-format={multiplex ? 'autorelaxed' : 'auto'}
          {...(multiplex ? {} : { 'data-full-width-responsive': 'true' })}
        />
      )}
    </aside>
  );
}
