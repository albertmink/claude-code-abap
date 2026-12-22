// The mod's state for one load of its code: everything a hook remembers between calls, in one object
// created by register(), so nothing lives at module level and a test starts from a fresh one.
import { TtlLru } from '../core/ttl-lru.ts';
import type { Session } from '../operations.ts';
import type { Destination } from '../core/destinations.ts';
import type { Finding } from '../core/diagnostics.ts';
import type { FoundObject } from '../core/objects.ts';
import type { ContractCheck } from '../core/contract.ts';

export type Options = { destination?: string; offeredDestinations?: string; adtServer?: string; transportNumber?: string; writeTransportable?: boolean; adtLsBinary?: string; sncLib?: string };

// Used when neither the session, /config nor the environment names a destination.
export const DEFAULT_DESTINATION = 'A4H';
export const DEFAULT_OFFERED = 'A4H, QAS, SBX, TST';

// The typeahead asks on every keystroke: answer it from one listing, kept briefly.
const LISTING_TTL_MS = 30_000;
// @abap: typeahead: one object search per prefix and destination, kept briefly.
const SEARCHES_TTL_MS = 30_000;
const SEARCHES_KEPT = 200;
// The last mentions attached, by mention text, for the line under the prompt row.
const MENTION_NOTES = 50;
// An Edit's syntax-check findings by tool_use_id, for its result row; only the latest rows are kept.
const FINDINGS_KEPT = 100;

export type SearchEntry = { found: Promise<FoundObject[]>; settled?: FoundObject[] };

export type ModState = {
  options: Options;
  session?: Session;
  // Calls run side by side: the first ones share one session start.
  starting?: Promise<Session>;
  // A destination chosen in this session (/abap-destination, mcp__abap__destination, or adopted from a
  // canonical URI or an adt-dev call); it wins over the configured one.
  chosen?: string;
  // The abapSession block the model last got: a prompt carries it again once it changed.
  told?: string;
  // URIs saved by Edit and not seen active since, with their object, and the destination they were saved on.
  // The running session shares this map (session.inactive); it outlives a reload through $.state (kept.ts).
  inactive: Map<string, string>;
  inactiveFor?: string;
  // Reading back what an earlier load kept, once; and the JSON last written, so an unchanged value isn't.
  restoring?: Promise<void>;
  kept?: string;
  listing: TtlLru<'all', Promise<Destination[]>>;
  // The destinations /abap-destination's argument hint last named, so a changed listing re-describes it.
  hinted?: string;
  searches: TtlLru<string, SearchEntry>;
  mentions: TtlLru<string, string>;
  findings: TtlLru<string, Finding[]>;
  // What adt-dev offers of the tools the mod calls, once it is connected (contract.ts).
  contract?: ContractCheck & { connected: true };
};

export function newState(options: Options | undefined): ModState {
  return {
    options: options ?? {},
    inactive: new Map(),
    listing: new TtlLru({ cap: 1, ttl: LISTING_TTL_MS }),
    searches: new TtlLru({ cap: SEARCHES_KEPT, ttl: SEARCHES_TTL_MS }),
    mentions: new TtlLru({ cap: MENTION_NOTES }),
    findings: new TtlLru({ cap: FINDINGS_KEPT }),
  };
}

export const adtServer = (state: ModState) => state.options.adtServer || 'adt-dev';

export { mcpToolName } from '../core/contract.ts';

/** The destination this session is bound to, or the one it has chosen before binding. */
export const boundDestination = (state: ModState) => state.session?.config.destination ?? state.chosen;
