// claude-code-abap's contract: the session values it keeps in $.state (claude plugin validate lists them).

/** The ABAP side of a conversation that outlives a reload of the mod, a resume and a rewind. */
export type AbapKeptSession = {
  /** The destination chosen in this session (/abap-destination, mcp__abap__destination, adopted), if any. */
  destination: string | null;
  /** The destination the inactive objects were saved on. */
  inactiveFor: string | null;
  /** Canonical URIs saved by Edit and not seen active since, each with the object it belongs to. */
  inactive: [uri: string, object: string][];
  /** The abapSession block the model was last given, so a resumed or reloaded mod tells it what changed. */
  told: string | null;
};

declare module 'claude-code' {
  interface PluginState {
    abap: { session: AbapKeptSession };
  }
}
