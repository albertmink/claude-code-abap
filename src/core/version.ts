// Which version a Read or Grep shows: the saved source, and whether it is also the active one.

/** active: saved = active; inactive: saved changes wait for activation; unknown: the active version was not readable. */
export type VersionState = 'active' | 'inactive' | 'unknown';

export function versionNote(state: VersionState): string {
  switch (state) {
    case 'active': return 'Version: saved = active (nothing waiting for activation).';
    case 'inactive': return 'Version: saved (INACTIVE), with changes not yet activated: the active version, which SAP runs, differs.';
    default: return 'Version: saved (INACTIVE); the active version could not be read for comparison (never activated, or not readable).';
  }
}
