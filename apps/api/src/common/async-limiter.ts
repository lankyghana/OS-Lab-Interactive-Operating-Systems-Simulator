import { ServiceUnavailableException } from '@nestjs/common';

/**
 * Runs at most `concurrency` async jobs at once and queues the rest, up to `maxQueue`.
 * Beyond that it fails fast with 503 + Retry-After instead of letting a burst pile up until
 * every request times out. Used around password hashing, which is CPU-heavy by design.
 */
export class AsyncLimiter {
  private running = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(
    private readonly concurrency: number,
    private readonly maxQueue: number,
  ) {}

  get pending() {
    return this.waiting.length;
  }

  async run<T>(job: () => Promise<T>): Promise<T> {
    if (this.running >= this.concurrency) {
      if (this.waiting.length >= this.maxQueue) throw new BusyException();
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    } else {
      this.running++;
    }
    try {
      return await job();
    } finally {
      const next = this.waiting.shift();
      if (next) next(); // hand our slot straight to the next waiter
      else this.running--;
    }
  }
}

export class BusyException extends ServiceUnavailableException {
  readonly retryAfterSeconds = 5;
  constructor() {
    super('The server is busy signing in a lot of people right now. Please try again in a few seconds.');
  }
}
