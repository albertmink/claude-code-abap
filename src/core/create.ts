// Write on abap: paths: what a path and its content say about the object to create, before any ADT call.
// Wave one is a fixed table of source types; any other type is created through adt-dev's abap_object_create.

export type WriteType = { aff: string; adtType: string; label: string; statement: RegExp; example: string };

// The object types Write creates: AFF suffix → ADT creation type, and the statement that must name the object.
// The statement patterns run on source with comments removed; DEFERRED and LOAD forms are not definitions.
export const WRITE_TYPES: readonly WriteType[] = [
  { aff: 'clas', adtType: 'CLAS/OC', label: 'class', statement: /^\s*CLASS\s+([^\s.]+)\s+DEFINITION\b(?![^.]*\b(?:DEFERRED|LOAD)\b)/im, example: 'CLASS <name> DEFINITION' },
  { aff: 'intf', adtType: 'INTF/OI', label: 'interface', statement: /^\s*INTERFACE\s+([^\s.]+)(?![^.]*\b(?:DEFERRED|LOAD)\b)/im, example: 'INTERFACE <name>' },
  { aff: 'prog', adtType: 'PROG/P', label: 'program', statement: /^\s*(?:REPORT|PROGRAM)\s+([^\s.]+)/im, example: 'REPORT <name>' },
];

const SUPPORTED = WRITE_TYPES.map(type => `.${type.aff}.abap`).join(', ');
const OTHER_TYPES = `Write creates classes, interfaces and programs (${SUPPORTED}). Create other object types with the ADT MCP server's abap_object_create (load it with ToolSearch), then Edit their source.`;
export const MAX_NAME = 30;
export const MAX_DESCRIPTION = 60;

/** abap:<PACKAGE>/<file>, or abap:<file> for an object that already exists. */
export type WriteTarget = { package?: string; file: string; name: string; type: WriteType };

/** True for abap:/repotree-v1/… and abap:/flat/… paths, which Write takes for an existing object only. */
export function isCanonicalPath(path: string): boolean {
  const index = path.indexOf('abap:');
  return index >= 0 && /^\/{1,2}(?:repotree-v1|flat)(?:\/|$)/.test(path.slice(index + 'abap:'.length));
}

/** The object a Write shorthand path names, or an error saying what to write instead. */
export function writeTarget(path: string): WriteTarget {
  const index = path.indexOf('abap:');
  if (index < 0) throw new Error('A Write path for SAP starts with abap:');
  const value = path.slice(index + 'abap:'.length).trim();
  const slash = value.lastIndexOf('/');
  const pkg = slash > 0 ? value.slice(0, slash) : undefined;
  const file = slash > 0 ? value.slice(slash + 1) : value;
  if (pkg !== undefined && !/^(?:\/[A-Z0-9_]+\/)?[A-Z0-9_$]+$/i.test(pkg)) {
    throw new Error(`"${pkg}" is not a package name. Write takes abap:<PACKAGE>/<name>.<type>.abap, e.g. abap:$TMP/zcl_foo.clas.abap.`);
  }
  const match = /^((?:\([a-z0-9_]+\))?[a-z0-9_]+)\.([a-z0-9]+)\.(.+)$/i.exec(file);
  if (!match) throw new Error(`Write takes abap:<PACKAGE>/<name>.<type>.abap, e.g. abap:$TMP/zcl_foo.clas.abap; the type is one of ${SUPPORTED}.`);
  const type = WRITE_TYPES.find(row => row.aff === match[2]!.toLowerCase());
  if (!type) throw new Error(OTHER_TYPES);
  if (match[3]!.toLowerCase() !== 'abap') {
    throw new Error(`Write takes an object's main file (${SUPPORTED}). For a class include or another file, Write or Edit its canonical URI (Read abap:<NAME> to get it).`);
  }
  const name = match[1]!.replace(/^\(([^)]+)\)/, '/$1/').toUpperCase();
  if (name.length > MAX_NAME) throw new Error(`${name} is longer than ${MAX_NAME} characters.`);
  return { ...(pkg ? { package: pkg.toUpperCase() } : {}), file: file.toLowerCase(), name, type };
}

/** Source without comment lines (*) and line-end comments ("), so statements are matched on code only. */
function code(content: string): string {
  return content.split('\n').map(line => {
    if (/^\*/.test(line)) return '';
    // A " outside a string literal starts a comment; ABAP literals use ' and `.
    let quote: string | undefined;
    for (let at = 0; at < line.length; at++) {
      const char = line[at]!;
      if (quote) { if (char === quote) quote = undefined; }
      else if (char === "'" || char === '`' || char === '|') quote = char;
      else if (char === '"') return line.slice(0, at);
    }
    return line;
  }).join('\n');
}

/** The object name the content's main statement declares (CLASS … DEFINITION, INTERFACE …, REPORT …), uppercased. */
export function declaredName(content: string, type: WriteType): string | undefined {
  return type.statement.exec(code(content))?.[1]?.toUpperCase();
}

/** Throws unless the content declares the object the path names. */
export function requireDeclared(content: string, name: string, type: WriteType): void {
  const declared = declaredName(content, type);
  if (!declared) throw new Error(`The content has no ${type.example} statement; a ${type.label} file must declare ${name}.`);
  if (declared !== name) throw new Error(`The content declares ${declared}, but the path names ${name}. Make them match.`);
}

/** The ABAP Doc shorttext line, the object's description: "! <p class="shorttext synchronized">…</p>. */
export function shorttext(content: string): string | undefined {
  const match = /^\s*"!\s*<p\s+class\s*=\s*"shorttext(?:\s+synchronized)?"[^>]*>(.*?)<\/p>/im.exec(content);
  const text = match?.[1]?.trim();
  return text || undefined;
}

/** The description for a new object, or an error saying which line to add. */
export function requireShorttext(content: string, type: WriteType): string {
  const text = shorttext(content);
  const line = `"! <p class="shorttext synchronized">Description</p>`;
  if (!text) throw new Error(`A new ${type.label} needs its description as an ABAP Doc line directly above ${type.example}: ${line} (at most ${MAX_DESCRIPTION} characters).`);
  if (text.length > MAX_DESCRIPTION) throw new Error(`The shorttext is ${text.length} characters; SAP allows ${MAX_DESCRIPTION}.`);
  return text;
}

/**
 * The refusal for a creation CTS would record while Write is held to unrecorded ones (writeTransportable off):
 * local packages ($TMP), and packages or systems where CTS records nothing.
 */
export function recordedRefusal(name: string, pkg: string): string {
  return `CTS records the creation of ${name} in package ${pkg} in a transport request, and Write creates only objects that are not recorded (local packages such as $TMP, or packages and systems without recording). Nothing was created. To create it there, use the ADT MCP server's abap_object_create (load it with ToolSearch) with the user, or the user can turn on /config → abap → Write objects recorded in transports.`;
}

/** A package whose objects are local: they are never recorded in a transport request. */
export const isLocalPackage = (pkg: string) => pkg.startsWith('$');

export type TransportCandidate = { number: string; owner: string; description: string };
export type TransportChoice = { recording: boolean; candidates: TransportCandidate[]; messages: string[] };

/**
 * abap_transport_get_request's result, CTS's verdict as adt-dev relays it (GetTransportTool): recording when CTS answered
 * RECORDING=X, or when the object is locked in a request (then the lock's request is the only one offered); the requests
 * offered, and ADT's notes. CTS errors come back as a tool error instead.
 */
export function parseTransportChoice(value: unknown): TransportChoice {
  const record = typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
  const requests = Array.isArray(record.transportRequests) ? record.transportRequests : [];
  const candidates = requests.flatMap(request => {
    if (typeof request !== 'object' || request === null) return [];
    const { transportRequestNumber, owner, shortDescription } = request as Record<string, unknown>;
    return typeof transportRequestNumber === 'string' && transportRequestNumber
      ? [{ number: transportRequestNumber, owner: String(owner ?? ''), description: String(shortDescription ?? '') }] : [];
  });
  const messages = (Array.isArray(record.informationMessages) ? record.informationMessages : [])
    .map(message => typeof message === 'string' ? message : JSON.stringify(message));
  // A result without the flag but with requests still asks for one.
  const recording = record.isRecordingRequired === true || (record.isRecordingRequired === undefined && candidates.length > 0);
  return { recording, candidates, messages };
}

/** The refusal when a transportable package needs a request the session hasn't been given (or one not offered). */
export function transportRefusal(target: { name: string; package: string }, choice: TransportChoice, configured: string | undefined): string {
  const listed = choice.candidates.map(c => `${c.number} (${c.owner || 'unknown owner'}: ${c.description || 'no description'})`);
  const lines = [
    configured
      ? `Package ${target.package} records changes, and the session's transport request ${configured} is not one ADT offers for ${target.name}.`
      : `Package ${target.package} records changes in a transport request, and this session has none set.`,
    listed.length ? `Requests ADT offers: ${listed.join(', ')}.` : 'ADT offers no open request for it.',
    ...choice.messages.map(message => `ADT: ${message}`),
    `Nothing was created. Ask the user which request to use (or whether to create one), then call mcp__abap__transport with it and repeat the Write. Never pick one yourself.`,
  ];
  return lines.join('\n');
}

/** A transport request number in a free-text ADT answer (A4HK900123, A4HK8A2SSK). */
export function transportNumberIn(text: string): string | undefined {
  return /\b[A-Z0-9]{3}K[0-9A-Z]{6}\b/.exec(text)?.[0];
}
