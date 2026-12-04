/**
 * The form of an email address used to key rate limits, so that trivial variations of one mailbox
 * share one allowance: case, surrounding spaces, `+tag` suffixes, and (for Gmail) dots in the name
 * and the googlemail.com alias. It is never used to look up or store accounts.
 */
export function canonicalEmail(email: string): string {
  const normalised = email.normalize('NFKC').trim().toLowerCase();
  const at = normalised.lastIndexOf('@');
  if (at < 1) return normalised;
  let local = normalised.slice(0, at);
  let domain = normalised.slice(at + 1).replace(/\.+$/, '');
  const plus = local.indexOf('+');
  if (plus > 0) local = local.slice(0, plus);
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (domain === 'gmail.com') local = local.replace(/\./g, '');
  return `${local}@${domain}`;
}
