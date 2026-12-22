// Per-session caches: name shorthand → canonical URI, and full saved source (with its version state) by URI for a short time,
// so a Read or Grep followed by a Read of the same object costs no ADT round trip; a class's include files for its
// outline (ADT lists every include, empty ones too, so the list doesn't change with the source); and per URI the hash
// of the saved source last found equal to the active one, so a later fetch of that same text needs no ACTIVE download.
// Edit never reads from here; it always fetches the current source for its evidence check.

import type { VersionState } from './version.ts';

import { TtlLru } from './ttl-lru.ts';

export const SOURCE_TTL_MS = 30_000;
// Caps, so a long session that touches many objects keeps a bounded cache: names are small, sources not.
export const NAMES_KEPT = 5_000;
export const SOURCES_KEPT = 200;

export class SessionCache {
  #names: TtlLru<string, string>;
  #sources: TtlLru<string, { content: string; version: VersionState }>;
  #includes: TtlLru<string, string[]>;
  #active: TtlLru<string, string>;
  readonly ttl: number;
  readonly now: () => number;

  constructor(ttl = SOURCE_TTL_MS, now: () => number = () => Date.now()) {
    this.ttl = ttl; this.now = now;
    this.#names = new TtlLru({ cap: NAMES_KEPT, now });
    this.#sources = new TtlLru({ cap: SOURCES_KEPT, ttl, now });
    this.#includes = new TtlLru({ cap: NAMES_KEPT, now });
    this.#active = new TtlLru({ cap: NAMES_KEPT, now });
  }

  uriFor(identifier: unknown): string | undefined { return this.#names.get(JSON.stringify(identifier)); }
  rememberUri(identifier: unknown, uri: string): void { this.#names.set(JSON.stringify(identifier), uri); }

  /** The cached source of a URI while it is younger than the TTL. */
  source(uri: string): string | undefined { return this.#sources.get(uri)?.content; }
  /** Whether the cached source is the active one, while the source itself is cached. */
  version(uri: string): VersionState | undefined { return this.#sources.get(uri)?.version; }
  rememberSource(uri: string, content: string, version: VersionState = 'unknown'): void { this.#sources.set(uri, { content, version }); }

  /** A class main file's include files, cached for the session. */
  includes(uri: string): string[] | undefined { return this.#includes.get(uri); }
  rememberIncludes(uri: string, files: string[]): void { this.#includes.set(uri, files); }

  /**
   * The hash of the saved source last found equal to the active one. Kept past the source's TTL: the active version
   * changes only by activating a saved one, which changes the saved source first, so the same saved text is still active.
   */
  activeHash(uri: string): string | undefined { return this.#active.get(uri); }
  rememberActive(uri: string, hash: string | undefined): void { if (hash === undefined) this.#active.delete(uri); else this.#active.set(uri, hash); }

  /** Drops one URI's source, or every source when the changed object is unknown. */
  invalidate(uri?: string): void {
    // An unknown change (an adt-dev write) may also have created an include, such as a new test class.
    if (uri === undefined) { this.#sources.clear(); this.#active.clear(); this.#includes.clear(); }
    else { this.#sources.delete(uri); this.#active.delete(uri); }
  }
}
