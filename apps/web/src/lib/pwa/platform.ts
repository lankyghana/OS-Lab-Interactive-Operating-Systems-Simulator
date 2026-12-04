/**
 * Pure helpers for the install experience. No DOM access here so they can be unit-tested.
 */

export interface UaEnv {
  ua: string;
  platform: string;
  maxTouchPoints: number;
}

export type ManualPlatform = 'ios' | 'safari-mac' | 'other';

/** iPadOS 13+ reports itself as a Mac, so a touch-capable "MacIntel" is an iPad. */
export function isIos({ ua, platform, maxTouchPoints }: UaEnv): boolean {
  return /iPad|iPhone|iPod/.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1);
}

/** On iOS every browser is WebKit; only Safari has the "Add to Home Screen" flow documented in the guide. */
export function isIosSafari(env: UaEnv): boolean {
  return isIos(env) && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(env.ua);
}

/** Desktop Safari 17+ (macOS Sonoma) can "Add to Dock". Older versions cannot install web apps. */
export function isMacSafariWithInstall(env: UaEnv): boolean {
  if (isIos(env)) return false;
  const { ua } = env;
  if (!/Macintosh/.test(ua) || !/Safari\//.test(ua) || /Chrome|Chromium|Edg\/|OPR\/|Firefox/.test(ua)) return false;
  const version = /Version\/(\d+)/.exec(ua);
  return !!version && Number(version[1]) >= 17;
}

/** Which browsers need hand-written instructions because they have no install event. */
export function manualPlatform(env: UaEnv): ManualPlatform {
  if (isIos(env)) return 'ios';
  if (isMacSafariWithInstall(env)) return 'safari-mac';
  return 'other';
}

// ---- dismissal -------------------------------------------------------------------------

export const DISMISS_KEY = 'os-lab:pwa-install-dismissed';
export const DEFAULT_DISMISS_DAYS = 7;
const DAY_MS = 86_400_000;

/** Parse the configured dismissal period (days). Anything not a positive finite number falls back to 7. */
export function parseDismissDays(raw: string | undefined | null): number {
  const n = Number(raw);
  return raw != null && raw !== '' && Number.isFinite(n) && n > 0 ? n : DEFAULT_DISMISS_DAYS;
}

/** Timestamp (ms) until which the invitation stays hidden. */
export function dismissedUntil(now: number, days: number): number {
  return now + days * DAY_MS;
}

/** True while a previously stored dismissal has not yet expired. Garbage in storage means "not dismissed". */
export function isStillDismissed(stored: string | null | undefined, now: number): boolean {
  const until = Number(stored);
  return stored != null && Number.isFinite(until) && until > now;
}
