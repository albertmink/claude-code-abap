// One-at-a-time work per key (an object URI), in call order. A key with nothing queued is dropped, so the map
// holds only URIs with work under way.
export class KeyedLock {
  #tails = new Map<string, Promise<void>>();

  run<T>(key: string, work: () => Promise<T>): Promise<T> {
    const result = (this.#tails.get(key) ?? Promise.resolve()).then(work);
    const tail = result.then(() => {}, () => {});
    this.#tails.set(key, tail);
    tail.then(() => { if (this.#tails.get(key) === tail) this.#tails.delete(key); });
    return result;
  }

  /** Whether work for this key is queued or running. */
  held(key: string): boolean { return this.#tails.has(key); }

  /** Keys with work queued or running; for tests. */
  get size(): number { return this.#tails.size; }
}
