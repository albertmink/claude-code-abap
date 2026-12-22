# Security policy

## Supported versions

Only the latest release gets security fixes. Install or update with
`/plugin install abap --marketplace albertmink/claude-code-abap`.

## Reporting a vulnerability

Report it privately, never in a public issue or pull request: on the repository's
**Security** tab, choose **Report a vulnerability**. This is a volunteer project;
reports are answered on a best-effort basis, and a fix is released before details
are made public.

Please include the mod's version (`/plugin` lists it), the Claude Code and ADT MCP
server versions, and the steps that show the problem. Name fictive systems
(`A4H_000_USER_EN`, `SBX`) in the report, never a real destination, system ID,
credentials or customer source code.

## What counts

The mod reaches SAP systems with the person's own logon, so it is a vulnerability
when the mod lets the model, a prompt or a crafted ABAP object do more than the
person allowed, for example:

- a call reaching a destination other than the one the session is bound to;
- Write, Edit, `run` or transport creation getting past Claude Code's permission
  check or plan mode;
- the model choosing a destination or transport request itself, or saving lines it
  has not seen;
- the mod's language-server sidecar running a program other than the ADT language
  server;
- source, credentials or tokens written anywhere the person did not ask for.

These guarantees are the [three rules in SOUL.md](SOUL.md#three-rules).

Report problems in these to their vendors instead: Claude Code itself (Anthropic),
the ADT MCP server, the ADT language server and the SAP system (SAP). The mod holds
no credentials of its own: it calls the ADT MCP server over Claude Code's connection.
