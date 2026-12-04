'use client';

import { useSyncExternalStore } from 'react';
import { DISMISS_KEY, dismissedUntil, isStillDismissed, manualPlatform, parseDismissDays, type ManualPlatform } from './platform';

/**
 * Install state for the PWA, shared by the dashboard banner, the sidebar entry and the guide dialog.
 *
 * - Chromium browsers (Android, Windows, macOS, ChromeOS, Linux) fire `beforeinstallprompt`; we keep
 *   the event and only call `prompt()` from a user click.
 * - iOS/iPadOS Safari and macOS Safari have no such event, so they get a written guide instead.
 * - Anything else (e.g. desktop Firefox) is "unavailable" and shows no install controls at all.
 *
 * Dismissal is a convenience (hide the banner for N days). It is stored in localStorage and has no
 * bearing on authentication or authorisation.
 */

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export type InstallStatus =
  | 'installed' //       already running as an installed app
  | 'promptable' //      the browser handed us an install prompt
  | 'ios' //             iPhone/iPad: show the Add to Home Screen guide
  | 'safari-mac' //      macOS Safari 17+: show the Add to Dock guide
  | 'manual-chromium' // the one-shot prompt was used up: point at the browser menu
  | 'unavailable'; //    nothing useful to offer

export interface InstallSnapshot {
  ready: boolean;
  status: InstallStatus;
  /** Which written guide the dialog should show. */
  guide: ManualPlatform | 'chromium';
  isSafari: boolean;
  bannerVisible: boolean;
  guideOpen: boolean;
}

/** How long a dismissal lasts. Configure with NEXT_PUBLIC_PWA_INSTALL_DISMISS_DAYS (default 7). */
export const INSTALL_DISMISS_DAYS = parseDismissDays(typeof process !== 'undefined' ? process.env.NEXT_PUBLIC_PWA_INSTALL_DISMISS_DAYS : undefined);

const SERVER: InstallSnapshot = { ready: false, status: 'unavailable', guide: 'other', isSafari: false, bannerVisible: false, guideOpen: false };

let snapshot: InstallSnapshot = SERVER;
let started = false;
let deferred: BeforeInstallPromptEvent | null = null;
let promptUsed = false;
let installed = false;
let dismissed = false;
let guideOpen = false;
const listeners = new Set<() => void>();

function uaEnv() {
  return { ua: navigator.userAgent, platform: navigator.platform ?? '', maxTouchPoints: navigator.maxTouchPoints ?? 0 };
}

export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const modes = ['standalone', 'fullscreen', 'minimal-ui', 'window-controls-overlay'];
  return modes.some((m) => window.matchMedia?.(`(display-mode: ${m})`).matches) || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** Only offer install on a real, secure web page that actually ships a manifest (not file://, not the offline demo). */
function installable(): boolean {
  return window.isSecureContext && /^https?:$/.test(location.protocol) && 'serviceWorker' in navigator && !!document.querySelector('link[rel="manifest"]');
}

function readDismissed(): boolean {
  try {
    return isStillDismissed(localStorage.getItem(DISMISS_KEY), Date.now());
  } catch {
    return false;
  }
}

function compute(): InstallSnapshot {
  const env = uaEnv();
  const manual = manualPlatform(env);
  let status: InstallStatus = 'unavailable';
  if (installed || isStandalone()) status = 'installed';
  else if (installable()) {
    if (deferred) status = 'promptable';
    else if (manual === 'ios') status = 'ios';
    else if (manual === 'safari-mac') status = 'safari-mac';
    else if (promptUsed) status = 'manual-chromium';
  }
  const guide = status === 'ios' ? 'ios' : status === 'safari-mac' ? 'safari-mac' : 'other';
  const offersInstall = status === 'promptable' || status === 'ios' || status === 'safari-mac';
  return {
    ready: true,
    status,
    guide: status === 'manual-chromium' ? 'chromium' : guide,
    isSafari: manual !== 'ios' || !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(env.ua),
    bannerVisible: offersInstall && !dismissed,
    guideOpen: guideOpen && status !== 'installed' && status !== 'unavailable' && status !== 'promptable',
  };
}

function emit() {
  snapshot = compute();
  listeners.forEach((l) => l());
}

function start() {
  if (started || typeof window === 'undefined') return;
  started = true;
  dismissed = readDismissed();
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // hold the prompt until the user clicks Install
    deferred = e as BeforeInstallPromptEvent;
    emit();
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    deferred = null;
    guideOpen = false;
    emit();
  });
  window.matchMedia?.('(display-mode: standalone)').addEventListener?.('change', emit);
  snapshot = compute();
}

function subscribe(l: () => void) {
  start();
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useInstall(): InstallSnapshot & {
  /** Start installing: native prompt where available, otherwise open the written guide. */
  install: () => Promise<'accepted' | 'dismissed' | 'guide' | 'unavailable'>;
  /** Hide the dashboard banner for INSTALL_DISMISS_DAYS. The sidebar entry stays. */
  dismissBanner: () => void;
  openGuide: () => void;
  closeGuide: () => void;
} {
  const s = useSyncExternalStore(subscribe, () => snapshot, () => SERVER);
  return { ...s, install, dismissBanner, openGuide, closeGuide };
}

export function dismissBanner() {
  dismissed = true;
  try {
    localStorage.setItem(DISMISS_KEY, String(dismissedUntil(Date.now(), INSTALL_DISMISS_DAYS)));
  } catch {
    /* storage blocked: the banner just comes back next visit */
  }
  emit();
}

export function openGuide() {
  guideOpen = true;
  emit();
}

export function closeGuide() {
  guideOpen = false;
  emit();
}

export async function install(): Promise<'accepted' | 'dismissed' | 'guide' | 'unavailable'> {
  const event = deferred;
  if (event) {
    // prompt() must run inside the click handler's task, so call it before any state change.
    const shown = event.prompt();
    deferred = null; // a prompt event can be used once
    promptUsed = true;
    emit();
    try {
      await shown;
      const { outcome } = await event.userChoice;
      if (outcome === 'accepted') {
        installed = true; // `appinstalled` follows; update the UI right away
        emit();
      } else {
        dismissBanner(); // they said no in the native dialog: honour it like a banner dismissal
      }
      return outcome;
    } catch {
      return 'dismissed';
    }
  }
  const s = compute();
  if (s.status === 'ios' || s.status === 'safari-mac' || s.status === 'manual-chromium') {
    openGuide();
    return 'guide';
  }
  return 'unavailable';
}
