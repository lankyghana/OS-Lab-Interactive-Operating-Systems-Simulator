export const MIN_JWT_SECRET_LENGTH = 32;

/**
 * The key that signs every session token. In production a short or placeholder value is refused at start-up:
 * anyone who can guess it can mint a token for any account. Outside production it only warns, so a fresh
 * checkout still runs.
 */
export function requireJwtSecret(value: string, nodeEnv: string | undefined = process.env.NODE_ENV): string {
  const weak = value.trim().length < MIN_JWT_SECRET_LENGTH || /^(change-?me|secret|password|jwt[-_ ]?secret)/i.test(value.trim());
  if (weak) {
    const message = `JWT_SECRET must be a random value of at least ${MIN_JWT_SECRET_LENGTH} characters (try: openssl rand -hex 32).`;
    if (nodeEnv === 'production') throw new Error(message);
    console.warn(`${message} Continuing because NODE_ENV is not "production".`);
  }
  return value;
}

/** A positive integer from an environment variable, or `fallback` when unset or invalid. */
export function envInt(name: string, fallback: number, env: NodeJS.ProcessEnv = process.env): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}
