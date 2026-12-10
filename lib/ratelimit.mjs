// Sliding-window limiter: at most `limit` takes in any `windowMs`. Callers wait their turn (FIFO).
export class TokenBucket {
  constructor(limit, windowMs, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms))) {
    this.limit = limit; this.windowMs = windowMs; this.now = now; this.sleep = sleep;
    this.stamps = []; this.chain = Promise.resolve();
  }
  take() {
    const run = async () => {
      for (;;) {
        const t = this.now();
        while (this.stamps.length && t - this.stamps[0] >= this.windowMs) this.stamps.shift();
        if (this.stamps.length < this.limit) { this.stamps.push(t); return; }
        await this.sleep(this.windowMs - (t - this.stamps[0]) + 5);
      }
    };
    const p = this.chain.then(run);
    this.chain = p.catch(() => {});
    return p;
  }
  queued() { return this.stamps.length; }
}
