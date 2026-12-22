// A small map that forgets: entries older than the TTL read as missing, and past the cap the least
// recently written entry is dropped first. Every short-lived cache of the mod is one of these.

export type TtlLruOptions = {
  /** Most entries kept; the least recently written goes first. */
  cap: number;
  /** Milliseconds an entry stays readable; none: until the cap pushes it out. */
  ttl?: number;
  now?: () => number;
};

export class TtlLru<K, V> {
  #entries = new Map<K, { value: V; at: number }>();
  readonly cap: number;
  readonly ttl: number | undefined;
  readonly now: () => number;

  constructor({ cap, ttl, now = () => Date.now() }: TtlLruOptions) {
    if (!(cap >= 1)) throw new RangeError('TtlLru needs a cap of at least 1');
    this.cap = cap; this.ttl = ttl; this.now = now;
  }

  #expired(at: number): boolean { return this.ttl !== undefined && this.now() - at >= this.ttl; }

  get(key: K): V | undefined {
    const entry = this.#entries.get(key);
    if (!entry) return undefined;
    if (this.#expired(entry.at)) { this.#entries.delete(key); return undefined; }
    return entry.value;
  }

  has(key: K): boolean { return this.get(key) !== undefined; }

  /** Stores the value as the newest entry, with a fresh TTL. */
  set(key: K, value: V): this {
    this.#entries.delete(key);
    this.#entries.set(key, { value, at: this.now() });
    while (this.#entries.size > this.cap) this.#entries.delete(this.#entries.keys().next().value as K);
    return this;
  }

  delete(key: K): boolean { return this.#entries.delete(key); }
  clear(): void { this.#entries.clear(); }

  /** The live entries, oldest written first; expired ones are dropped on the way. */
  *entries(): IterableIterator<[K, V]> {
    for (const [key, entry] of [...this.#entries]) {
      if (this.#expired(entry.at)) this.#entries.delete(key);
      else yield [key, entry.value];
    }
  }

  get size(): number { return [...this.entries()].length; }
}
