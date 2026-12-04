/**
 * Fixed-window counters held in memory. Entries expire on their own, and the table is capped so a
 * flood of unique keys (e.g. random email addresses) cannot exhaust memory.
 * Counters are per Node process; see docs/DEPLOY-CPANEL.md if the host runs several.
 */
export class WindowCounter {
  private readonly entries = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly windowMs: number,
    private readonly maxEntries = 50_000,
    private readonly now: () => number = Date.now,
  ) {}

  /** Count one event and return the new total for the key's current window. */
  hit(key: string): number {
    const t = this.now();
    const e = this.entries.get(key);
    if (e && e.resetAt > t) return ++e.count;
    if (this.entries.size >= this.maxEntries) this.makeRoom(t);
    this.entries.set(key, { count: 1, resetAt: t + this.windowMs });
    return 1;
  }

  /** The current total without counting anything. */
  peek(key: string): number {
    const e = this.entries.get(key);
    return e && e.resetAt > this.now() ? e.count : 0;
  }

  /** Whole seconds until the key's window ends (at least 1). */
  retryAfterSeconds(key: string): number {
    const e = this.entries.get(key);
    return e ? Math.max(1, Math.ceil((e.resetAt - this.now()) / 1000)) : 1;
  }

  reset(key: string) {
    this.entries.delete(key);
  }

  get size() {
    return this.entries.size;
  }

  private makeRoom(t: number) {
    for (const [k, e] of this.entries) if (e.resetAt <= t) this.entries.delete(k);
    // Still full of live entries: drop the oldest (Map keeps insertion order) rather than refuse service.
    for (const k of this.entries.keys()) {
      if (this.entries.size < this.maxEntries) break;
      this.entries.delete(k);
    }
  }
}
