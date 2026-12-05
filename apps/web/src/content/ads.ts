/**
 * Google AdSense settings. Edit this file to change the account or the ad units.
 *
 * Where ads appear (see components/ads/ad-slot.tsx):
 *   - 'display'   → the bottom of the simulators, About and Help pages.
 *   - 'multiplex' → the end of every Learn topic, below "Next topic".
 * Always after the page's content, never between form fields or simulator controls.
 *
 * AdSense policy: Google-served ads are not allowed on screens without publisher content or used for navigation
 * or other behaviour (login, sign-up, error, offline, dashboard/hub pages). Keep ads off those pages, and off
 * practice, progress, the Learn index and the sign-in callback, which are mostly tools or navigation.
 * Policy: https://support.google.com/publisherpolicies/answer/11112688
 *
 * Ads are only requested in production builds. For a local check, build with NEXT_PUBLIC_ADS=on;
 * to switch them off on a production build, use NEXT_PUBLIC_ADS=off.
 */
export const ADS = {
  /** AdSense publisher id (also published in /ads.txt). */
  client: 'ca-pub-7048530393932855',
  slots: {
    /** "simulator": responsive display unit. */
    display: '6965159633',
    /** Multiplex ("recommended content") unit. */
    multiplex: '5786588148',
  },
} as const;

export type AdVariant = keyof typeof ADS.slots;

export function adsEnabled(): boolean {
  const flag = process.env.NEXT_PUBLIC_ADS;
  if (flag === 'off') return false;
  return flag === 'on' || process.env.NODE_ENV === 'production';
}
