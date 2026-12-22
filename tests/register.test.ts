// Mod tests for hooks/register.ts. Every adt-dev call is answered by a fake ADT stub on mcp.call and
// the built-in tools by a tool.call stub, so nothing real runs. Run with `claude plugin test`.
import { expect, mock, test } from 'claude-code/testing';

const DEST = 'DEV_000_USER_EN';
const URI = `abap:/repotree-v1/${DEST}/sap/bc/adt/oo/classes/zcl_foo/zcl_foo.clas.abap`;
const SOURCE = ['CLASS zcl_foo DEFINITION PUBLIC.', '  PUBLIC SECTION.', '    METHODS run.', 'ENDCLASS.', '', 'CLASS zcl_foo IMPLEMENTATION.', '  METHOD run.', '    WRITE / 1.', '  ENDMETHOD.', 'ENDCLASS.'].join('\n');

const DESTINATION_TABLE = `| Destination ID | System ID | Client Number | Logged In User | Language | Is Logged In |
| --- | --- | --- | --- | --- | --- |
| ${DEST} | DEV | 000 | USER | EN | Yes |
| OTHER_001_USER_EN | OTH | 001 | USER | EN | No |
| OPT_100_U_EN | OPT | 100 | U | EN | Yes |
| A4H_000_USER_DE | A4H | 000 | USER | DE | No |
| A4H_000_USER_EN | A4H | 000 | USER | EN | Yes |
| QAS_000_USER_EN | QAS | 000 | USER | EN | Yes |`;
// The same systems without A4H, the default: nothing binds unasked.
const NO_DEFAULT_TABLE = DESTINATION_TABLE.split('\n').filter(line => !line.includes('| A4H |')).join('\n');

const text = (value: string) => ({ content: [{ type: 'text', text: value }], isError: false });
const structured = (value: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(value) }], isError: false, structuredContent: value });

// active: the ACTIVE version's text (Edit leaves it alone); undefined reads as never activated.
type Fake = { destinationTable?: string; ambiguous?: boolean; normalize?: (text: string) => string; source: string; active?: string; subpackages?: string[]; calls: { server: string; tool: string; args: any }[]; checkText?: string; failWith?: string; symbolsFail?: string; includes?: Record<string, any[] | string>; persistRead?: string; persistTokenLimit?: boolean; bareFileNames?: boolean; repo?: Repo; objectRows?: string; group?: Record<string, string>; groupReadFails?: string };
// Write's view of the system: existing objects by NAME.TYPE with their package, what creation validates and records.
type Repo = { objects: Map<string, string>; refuse?: string; recording?: boolean; requests?: string[]; createFails?: string; template?: string; editFails?: string; ctsError?: string };
const GROUP_BASE = `abap:/repotree-v1/${DEST}/System%20Library/ZFG/Source%20Code%20Library/Function%20Groups/ZFG/`;
const NEW_URI = `abap:/repotree-v1/${DEST}/Local%20Objects%20%28%24TMP%29/USER/Source%20Code%20Library/Classes/ZCL_NEW/zcl_new.clas.abap`;
const TEMPLATE = 'CLASS zcl_new DEFINITION\n  PUBLIC\n  FINAL\n  CREATE PUBLIC .\n\n  PUBLIC SECTION.\nENDCLASS.\n\nCLASS zcl_new IMPLEMENTATION.\nENDCLASS.';
const NEW_SOURCE = '"! <p class="shorttext synchronized">A new class</p>\nCLASS zcl_new DEFINITION PUBLIC FINAL CREATE PUBLIC.\n  PUBLIC SECTION.\nENDCLASS.\n\nCLASS zcl_new IMPLEMENTATION.\nENDCLASS.';

// A fake adt-dev server: resolves names, pages source, applies edits and records every call.
function adtServer(on: any, fake: Fake) {
  // M4: on is hook callback type, any needed for complex hook event signature
  on('mcp.call', ($: any, e: any) => {
    fake.calls.push({ server: e.server, tool: e.tool, args: e.args });
    if (fake.failWith) return { value: { content: [{ type: 'text', text: fake.failWith }], isError: true } };
    switch (e.tool) {
      case 'abap_object_get_file_uri':
        // A function group resolves to its main program only, as ADT answers (a test system, 2026-12-21).
        if (fake.group && e.args.objectIdentifiers[0].objectType === 'FUGR') return { value: structured({ objects: { uris: [`${GROUP_BASE}zfg.fugr.saplzfg.reps.abap`] } }) };
        if (fake.ambiguous && !e.args.objectIdentifiers[0].objectType) return { value: { content: [{ type: 'text', text: `[UNRESOLVED_IDENTIFIERS] The following inputs matched more than one object: ${e.args.objectIdentifiers[0].objectName} (null).` }], isError: true } };
        // A standalone adt-dev (no VS Code file system) answers with the bare AFF file name.
        if (fake.bareFileNames) return { value: structured({ objects: { uris: ['zcl_foo.clas.abap'] } }) };
        return { value: structured({ objects: { uris: [URI.replace(DEST, e.args.destination)] } }) };
      case 'abap_object_read_file': {
        const member = fake.group?.[(e.args.objectIdentifier.uri as string).split('/').at(-1)!];
        if (fake.group && fake.groupReadFails && (e.args.objectIdentifier.uri as string).endsWith(fake.groupReadFails)) return { value: { content: [{ type: 'text', text: 'read failed' }], isError: true } };
        if (member !== undefined) return { value: structured({ content: member, totalLines: member.split('\n').length, lineRange: { start: 1, end: member.split('\n').length }, truncated: false }) };
        if (fake.persistRead) {
          return { value: text(fake.persistTokenLimit
            ? `Error: result (102,010 characters) exceeds maximum allowed tokens. Output has been saved to ${fake.persistRead}.\nFormat: JSON with schema: {totalLines: number, truncated: boolean}`
            : `<persisted-output>\nOutput too large (2 MB). Full output saved to: ${fake.persistRead}\n\nPreview (first 2KB):\n{"content":"CLASS"`) };
        }
        const content = e.args.version === 'ACTIVE' ? fake.active : fake.source;
        if (content === undefined) return { value: { content: [{ type: 'text', text: 'The object has no active version.' }], isError: true } };
        const lines = content.split('\n');
        return { value: structured({ content, totalLines: lines.length, lineRange: { start: 1, end: lines.length }, truncated: false }) };
      }
      case 'abap_object_edit_file': {
        if (fake.repo?.editFails) return { value: { content: [{ type: 'text', text: fake.repo.editFails }], isError: true } };
        const saved = fake.normalize ? fake.normalize(e.args.newString) : e.args.newString;
        fake.source = e.args.replaceAll ? fake.source.replaceAll(e.args.oldString, saved) : fake.source.replace(e.args.oldString, saved);
        return { value: text('saved') };
      }
      case 'abap_object_check': return { value: fake.checkText !== undefined ? text(fake.checkText) : structured({ messages: [] }) };
      case 'abap_destination_list': return { value: text(fake.destinationTable ?? DESTINATION_TABLE) };
      case 'abap_object_get_document_symbols': {
        if (fake.symbolsFail) return { value: { content: [{ type: 'text', text: fake.symbolsFail }], isError: true } };
        // fake.includes: a class's include files by name, with their symbols, or an error text.
        const include = /\.clas\.([a-z]+)\.abap$/.exec(e.args.affName)?.[1];
        const symbols = include ? fake.includes?.[include] : [{ name: 'RUN', kind: 'method', startLine: 7, endLine: 9 }];
        if (typeof symbols === 'string') return { value: { content: [{ type: 'text', text: symbols }], isError: true } };
        return { value: structured({ symbols: symbols ?? [] }) };
      }
      case 'abap_object_list_file_uris': {
        // A class lists its main file, includes, .json and texts; a function group its sources and their .json files.
        const main = e.args.objectIdentifier.uri as string;
        if (/\.clas\.abap$/.test(main)) {
          const files = [main.replace(/\.abap$/, '.json'), main, ...Object.keys(fake.includes ?? {}).map(name => main.replace(/\.abap$/, `.${name}.abap`)), main.replace(/\.abap$/, '.texts.en.properties')];
          return { value: structured({ files: { uris: files }, mainFile: main.split('/').at(-1) }) };
        }
        return { value: structured({ files: { uris: [`${GROUP_BASE}zfg.fugr.json`, ...Object.keys(fake.group ?? {}).flatMap(name => [`${GROUP_BASE}${name}`, `${GROUP_BASE}${name.replace(/\.abap$/, '.json')}`]), `${GROUP_BASE}zfg.fugr.texts.en.properties`] }, mainFile: 'zfg.fugr.saplzfg.reps.abap' }) };
      }
      case 'abap_repository_search_object':
        if (fake.objectRows !== undefined && e.args.objectTypes?.[0] !== 'DEVC') return { value: text(fake.objectRows) };
        if (fake.repo && e.args.objectTypes?.[0] !== 'DEVC') {
          const key = `${e.args.pattern}.${e.args.objectTypes?.[0]}`, pkg = fake.repo.objects.get(key);
          if (pkg === undefined || (e.args.packages && !e.args.packages.includes(pkg))) return { value: text('No objects found for the given search pattern.') };
          return { value: text(`| Name | Type | Description |\n| --- | --- | --- |\n| ${e.args.pattern} | ${e.args.objectTypes[0]}/OC | x |`) };
        }
        // The packages of a scope: the package itself and its subpackages (fake.subpackages, none by default).
        if (e.args.objectTypes?.[0] === 'DEVC' && e.args.pattern === '*') {
          return { value: text(['| Name | Type | Description |', '| --- | --- | --- |', ...[...e.args.packages, ...(fake.subpackages ?? [])].map((name: string) => `| ${name} | DEVC/K | Package |`)].join('\n')) };
        }
        return { value: text('| Name | Type | Description |\n| --- | --- | --- |\n| ZFOO | FUGR/F | Group |\n| ZFOO | DEVC/K | Package |\n| ZFOO_X | CLAS/OC | Other |\n\nDEVC/K: Package, FUGR/F: Function Group') };
      case 'abap_object_validate_creation':
        if (fake.repo?.refuse) return { value: { content: [{ type: 'text', text: fake.repo.refuse }], isError: true } };
        return { value: structured({ message: 'validated' }) };
      case 'abap_transport_get_request':
        if (fake.repo?.ctsError) return { value: { content: [{ type: 'text', text: fake.repo.ctsError }], isError: true } };
        return { value: structured({ isRecordingRequired: fake.repo?.recording ?? false, transportRequests: (fake.repo?.requests ?? []).map(n => ({ transportRequestNumber: n, owner: 'USER', shortDescription: `task ${n}` })), informationMessages: [] }) };
      case 'abap_transport_create_request': return { value: text('Transport request DEVK900777 created') };
      case 'abap_object_create': {
        if (fake.repo?.createFails) return { value: { content: [{ type: 'text', text: fake.repo.createFails }], isError: true } };
        const content = JSON.parse(e.args.objectContent);
        fake.repo?.objects.set(`${content.name}.CLAS`, content.packageName);
        fake.source = fake.repo?.template ?? TEMPLATE; fake.active = undefined;
        return { value: structured({ filePath: NEW_URI, message: 'Class created successfully' }) };
      }
      default: return { value: { content: [], isError: true } };
    }
  });
}

// The built-in tools: records what reached them, so a test can prove an abap: call never did.
function builtins(on: any, reached: any[]) {
  // M4: on is hook callback type, any needed for complex hook event signature
  on('tool.call', ($: any, e: any) => { reached.push(e); return { result: 'built-in ran' }; });
}

const newFake = (): Fake => ({ source: SOURCE, active: SOURCE, calls: [] });
const calls = (fake: Fake, tool: string) => fake.calls.filter(call => call.tool === tool);
// Reads of the saved source; each fetch for Read, Grep or LSP also reads the ACTIVE version to compare.
const savedReads = (fake: Fake) => calls(fake, 'abap_object_read_file').filter(call => call.args.version === 'INACTIVE');
// Source calls only: the destination lookup is not one.
const sourceCalls = (fake: Fake) => fake.calls.filter(call => call.tool !== 'abap_destination_list');

test('a local Read passes through to the built-in tool untouched', async ($: any, on: any) => {
  const fake = newFake(), reached: any[] = [];
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake); builtins(on, reached);
  const out: any = await $.tool.call({ tool: 'Read', file_path: '/tmp/local.txt' });
  expect(out.result).toBe('built-in ran');
  expect(reached).toHaveLength(1);
  expect(reached[0].file_path).toBe('/tmp/local.txt');
  expect(fake.calls).toHaveLength(0);
});

test('Read abap:NAME resolves the URI and returns the native Read shape', async ($: any, on: any) => {
  const fake = newFake(), reached: any[] = [];
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake); builtins(on, reached);
  const out: any = await $.tool.call({ tool: 'Read', file_path: 'abap:ZCL_FOO.CLAS' });
  expect(reached).toHaveLength(0);
  expect(out.result.type).toBe('text');
  expect(out.result.file.filePath).toBe(URI);
  expect(out.result.file.startLine).toBe(1);
  expect(out.result.file.numLines).toBe(10);
  expect(out.result.file.totalLines).toBe(10);
  expect(out.result.file.content).toContain('CLASS zcl_foo DEFINITION PUBLIC.');
  expect(out.context.join('\n')).toContain('URI: abap:/repotree-v1/');
  expect(out.context.join('\n')).toContain(URI);
  // The name was resolved through adt-dev with the session destination.
  const uriCall = calls(fake, 'abap_object_get_file_uri')[0]!;
  expect(uriCall.server).toBe('adt-dev');
  expect(uriCall.args).toEqual({ destination: DEST, objectIdentifiers: [{ objectName: 'ZCL_FOO', objectType: 'CLAS' }] });
});

test('the destination can come from the register options instead of the environment', { options: { destination: 'OPT_100_U_EN', adtServer: 'other-adt' } }, async ($: any, on: any) => {
  const fake = newFake();
  adtServer(on, fake); builtins(on, []);
  // No env stub: a call to env.get would fail the hook, so the option must have been used.
  const out: any = await $.tool.call({ tool: 'Read', file_path: 'abap:ZCL_FOO' });
  expect(out.deny).toBeUndefined();
  expect(out.result.type).toBe('text');
  expect(out.result.file.filePath).toContain('/repotree-v1/OPT_100_U_EN/');
  expect(fake.calls.every(call => call.server === 'other-adt')).toBe(true);
  expect(sourceCalls(fake)[0]!.args.destination).toBe('OPT_100_U_EN');
});

test('Grep -i on abap:NAME returns a ripgrep-shaped content result', async ($: any, on: any) => {
  const fake = newFake(), reached: any[] = [];
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake); builtins(on, reached);
  const out: any = await $.tool.call({ tool: 'Grep', path: 'abap:ZCL_FOO.CLAS', pattern: 'ENDCLASS', '-i': true });
  expect(reached).toHaveLength(0);
  expect(out.result.mode).toBe('content');
  expect(out.result.content).toBe('4:ENDCLASS.\n10:ENDCLASS.');
  expect(out.result.numLines).toBe(2);
  expect(out.result.filenames).toEqual([]);
  expect(out.context.join('\n')).toContain(`URI: ${URI}`);
  // Case-insensitive by default: a lower-case pattern finds the upper-case source without -i.
  const lower: any = await $.tool.call({ tool: 'Grep', path: 'abap:ZCL_FOO.CLAS', pattern: 'endclass' });
  expect(lower.result.numLines).toBe(2);
  expect(lower.context.join('\n')).toContain('Case-insensitive (ABAP); pass -i: false for exact case.');
  // -i: false keeps exact case.
  const sensitive: any = await $.tool.call({ tool: 'Grep', path: 'abap:ZCL_FOO.CLAS', pattern: 'endclass', '-i': false });
  expect(sensitive.result.numLines).toBe(0);
  expect(sensitive.context.join('\n')).toContain('Exact case (-i: false).');
});

test('Grep on abap:<GROUP>.FUGR searches every source file of the function group, not only its main program', async ($: any, on: any) => {
  const fake: Fake = { ...newFake(), group: {
    'zfg.fugr.saplzfg.reps.abap': "INCLUDE lzfgtop.\nINCLUDE lzfguxx.",
    'zfg.fugr.lzfgtop.reps.abap': 'FUNCTION-POOL zfg.\nDATA gv_flag TYPE abap_bool.',
    'zfg.fugr.z_check.func.abap': "FUNCTION z_check.\n  AUTHORITY-CHECK OBJECT 'S_DEVELOP'\n    ID 'ACTVT' FIELD '02'.\nENDFUNCTION.",
    'zfg.fugr.z_open.func.abap': 'FUNCTION z_open.\n  DELETE FROM tadir WHERE obj_name = name.\nENDFUNCTION.',
  } };
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake); builtins(on, []);
  // Like a directory: files_with_matches by default, the files of the group that match.
  const files: any = await $.tool.call({ tool: 'Grep', path: 'abap:ZFG.FUGR', pattern: 'AUTHORITY-CHECK|DELETE FROM' });
  expect(files.result.mode).toBe('files_with_matches');
  expect(files.result.filenames).toEqual([`${GROUP_BASE}zfg.fugr.z_check.func.abap`, `${GROUP_BASE}zfg.fugr.z_open.func.abap`]);
  expect(files.context.join('\n')).toContain('function group ZFG');
  expect(files.context.join('\n')).toContain('4 source files searched');
  // Only .abap files are read: no .json, no texts.
  expect(savedReads(fake).map(call => call.args.objectIdentifier.uri.split('/').at(-1)).sort()).toEqual(Object.keys(fake.group!).sort());
  // Content mode in ripgrep's multi-file form, with context, and the shown lines count as read for Edit per file.
  const lines: any = await $.tool.call({ tool: 'Grep', path: 'abap:ZFG.FUGR', pattern: 'AUTHORITY-CHECK', output_mode: 'content', '-A': 1 });
  expect(lines.result.content).toBe(`${GROUP_BASE}zfg.fugr.z_check.func.abap:2:  AUTHORITY-CHECK OBJECT 'S_DEVELOP'\n${GROUP_BASE}zfg.fugr.z_check.func.abap-3-    ID 'ACTVT' FIELD '02'.`);
  expect(lines.context.join('\n')).toContain('count as read for Edit, per file');
  const edit: any = await $.tool.call({ tool: 'Edit', file_path: `${GROUP_BASE}zfg.fugr.z_check.func.abap`, old_string: "  AUTHORITY-CHECK OBJECT 'S_DEVELOP'", new_string: "  AUTHORITY-CHECK OBJECT 'S_DEVELOP' \"checked" });
  expect(JSON.stringify(edit)).not.toContain('not shown');
  expect(calls(fake, 'abap_object_edit_file').map(call => call.args.objectIdentifier.uri)).toEqual([`${GROUP_BASE}zfg.fugr.z_check.func.abap`]);
  // The file list is fetched once per session, and head_limit pages across files.
  const first: any = await $.tool.call({ tool: 'Grep', path: 'abap:ZFG.FUGR', pattern: 'FUNCTION', output_mode: 'content', head_limit: 1 });
  expect(first.result.content.split('\n')).toHaveLength(1);
  expect(first.context.join('\n')).toContain('Continue: offset=1');
  expect(calls(fake, 'abap_object_list_file_uris')).toHaveLength(1);
  // The canonical URI of the main program is still that one file.
  const main: any = await $.tool.call({ tool: 'Grep', path: `${GROUP_BASE}zfg.fugr.saplzfg.reps.abap`, pattern: 'AUTHORITY-CHECK' });
  expect(main.result.mode).toBe('content');
  expect(main.context.join('\n')).toContain('Matching lines: 0 of 2');
});

test('Grep on a function group names the files adt-dev failed to read', async ($: any, on: any) => {
  const fake: Fake = { ...newFake(), groupReadFails: 'z_open.func.abap', group: {
    'zfg.fugr.saplzfg.reps.abap': 'INCLUDE lzfgtop.',
    'zfg.fugr.z_open.func.abap': 'FUNCTION z_open.\nENDFUNCTION.',
  } };
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake); builtins(on, []);
  const out: any = await $.tool.call({ tool: 'Grep', path: 'abap:ZFG.FUGR', pattern: 'FUNCTION' });
  expect(out.result.filenames).toEqual([]);
  expect(out.context.join('\n')).toContain('Not searched (adt-dev failed to read them): abap:zfg.fugr.z_open.func.abap');
});

test('a standalone adt-dev answering bare AFF file names: Read, Grep and Edit work on abap:/flat/<destination>/<file>', async ($: any, on: any) => {
  const fake: Fake = { ...newFake(), bareFileNames: true }, reached: any[] = [];
  const flat = `abap:/flat/${DEST}/zcl_foo.clas.abap`;
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake); builtins(on, reached);
  const read: any = await $.tool.call({ tool: 'Read', file_path: 'abap:zcl_foo.clas.abap' });
  expect(read.deny).toBeUndefined();
  expect(read.result.file.filePath).toBe(flat);
  expect(read.context.join('\n')).toContain(`URI: ${flat}`);
  expect(calls(fake, 'abap_object_read_file')[0]!.args.objectIdentifier).toEqual({ uri: flat });
  const grep: any = await $.tool.call({ tool: 'Grep', path: 'abap:ZCL_FOO', pattern: 'WRITE', output_mode: 'content' });
  expect(grep.deny).toBeUndefined();
  const edited: any = await $.tool.call({ tool: 'Edit', file_path: flat, old_string: '    WRITE / 1.', new_string: '    WRITE / 2.' });
  expect(edited.isError).toBeUndefined();
  expect(calls(fake, 'abap_object_edit_file')[0]!.args.objectIdentifier).toEqual({ uri: flat });
  expect(reached).toHaveLength(0);
});

test('Edit after a Grep that showed the line saves and checks; the replaced lines stay editable, others need a reread', async ($: any, on: any) => {
  const fake = newFake(), reached: any[] = [];
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake); builtins(on, reached);
  await $.tool.call({ tool: 'Grep', path: 'abap:ZCL_FOO.CLAS', pattern: 'WRITE', '-i': true });

  const edited: any = await $.tool.call({ tool: 'Edit', file_path: URI, old_string: '    WRITE / 1.', new_string: '    WRITE / 2.' });
  expect(edited.deny).toBeUndefined();
  expect(edited.result.filePath).toBe(URI);
  expect(edited.result.originalFile).toContain('WRITE / 1.');
  expect(calls(fake, 'abap_object_edit_file')).toHaveLength(1);
  expect(calls(fake, 'abap_object_edit_file')[0]!.args).toMatchObject({ destination: DEST, objectIdentifier: { uri: URI }, oldString: '    WRITE / 1.', newString: '    WRITE / 2.', replaceAll: false });
  expect(calls(fake, 'abap_object_check')).toHaveLength(1);
  expect(calls(fake, 'abap_object_check')[0]!.args).toMatchObject({ objectIdentifiers: [{ uri: URI }] });
  expect(edited.context.join('\n')).toContain('Saved to SAP');
  expect(edited.context.join('\n')).toContain('The replaced lines count as shown for the next Edit');
  expect(edited.context.join('\n')).toContain('Syntax check after save');

  // The line it just saved (and read back unchanged) can be edited again without a reread.
  const second: any = await $.tool.call({ tool: 'Edit', file_path: URI, old_string: '    WRITE / 2.', new_string: '    WRITE / 3.' });
  expect(second.deny).toBeUndefined();
  expect(calls(fake, 'abap_object_edit_file')).toHaveLength(2);

  // A line that was never shown from the saved source is still refused.
  const other: any = await $.tool.call({ tool: 'Edit', file_path: URI, old_string: '  METHOD run.', new_string: '  METHOD run2.' });
  expect(other.deny).toContain('beyond the lines shown');
  expect(calls(fake, 'abap_object_edit_file')).toHaveLength(2);
  expect(reached).toHaveLength(0);

  // A reread makes it possible.
  await $.tool.call({ tool: 'Read', file_path: URI });
  const third: any = await $.tool.call({ tool: 'Edit', file_path: URI, old_string: '  METHOD run.', new_string: '  METHOD run2.' });
  expect(third.deny).toBeUndefined();
  expect(calls(fake, 'abap_object_edit_file')).toHaveLength(3);
});

test('when ADT normalizes the saved source, the next Edit needs a reread', async ($: any, on: any) => {
  const fake = newFake();
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake); builtins(on, []);
  // The fake "normalizes" by upper-casing what it saves.
  fake.normalize = text => text.toUpperCase();
  await $.tool.call({ tool: 'Read', file_path: URI });
  const edited: any = await $.tool.call({ tool: 'Edit', file_path: URI, old_string: '    WRITE / 1.', new_string: '    write / 2.' });
  expect(edited.context.join('\n')).toContain('ADT normalized it');
  const second: any = await $.tool.call({ tool: 'Edit', file_path: URI, old_string: '    WRITE / 2.', new_string: '    WRITE / 3.' });
  expect(second.deny).toContain('saved since its lines were last shown');
});

test('mcp__abap__search clamps maximumResults to 50', async ($: any, on: any) => {
  const fake = newFake();
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake);
  await $.tool.call({ tool: 'mcp__abap__search', pattern: 'ZCL_*', maximumResults: 62 } as any);
  await $.tool.call({ tool: 'mcp__abap__search', pattern: 'ZCL_*' } as any);
  expect(calls(fake, 'abap_repository_search_object').map(call => call.args.maximumResults)).toEqual([50, 20]);
});

test('Edit without anything shown is denied and saves nothing', async ($: any, on: any) => {
  const fake = newFake(), reached: any[] = [];
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake); builtins(on, reached);
  const out: any = await $.tool.call({ tool: 'Edit', file_path: URI, old_string: '    WRITE / 1.', new_string: '    WRITE / 2.' });
  expect(out.deny).toContain('Nothing of this object has been shown yet');
  expect(calls(fake, 'abap_object_edit_file')).toHaveLength(0);
  expect(reached).toHaveLength(0);
});

test('Edit on a name shorthand is denied: Edit needs the canonical URI', async ($: any, on: any) => {
  const fake = newFake();
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake); builtins(on, []);
  const out: any = await $.tool.call({ tool: 'Edit', file_path: 'abap:ZCL_FOO.CLAS', old_string: 'a', new_string: 'b' });
  expect(out.deny).toContain('canonical');
  expect(sourceCalls(fake)).toHaveLength(0);
});

test('a failing mcp.call becomes a deny and never falls through to the built-in tool', async ($: any, on: any) => {
  const reached: any[] = [];
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  // The server call itself rejects (stub deny makes $.mcp.call reject in the mod).
  on('mcp.call', () => ({ deny: 'adt-dev is not connected' }));
  builtins(on, reached);
  const out: any = await $.tool.call({ tool: 'Read', file_path: 'abap:ZCL_FOO.CLAS' });
  expect(out.deny).toContain('Remote ABAP Read failed');
  expect(out.deny).toContain('adt-dev is not connected');
  expect(reached).toHaveLength(0);
});

test('an adt-dev tool error result becomes a deny', async ($: any, on: any) => {
  const fake = newFake(), reached: any[] = [];
  fake.failWith = 'ZCL_FOO not found';
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake); builtins(on, reached);
  const out: any = await $.tool.call({ tool: 'Grep', path: 'abap:ZCL_FOO', pattern: 'x' });
  expect(out.deny).toContain('Remote ABAP Grep failed: ZCL_FOO not found');
  expect(reached).toHaveLength(0);
});

test('a missing destination is denied for an abap: path, not read from disk', async ($: any, on: any) => {
  const fake: Fake = { ...newFake(), destinationTable: NO_DEFAULT_TABLE }, reached: any[] = [];
  mock.env(on, {});
  adtServer(on, fake); builtins(on, reached);
  const out: any = await $.tool.call({ tool: 'Read', file_path: 'abap:ZCL_FOO' });
  expect(reached).toHaveLength(0);
  expect(out.deny).toContain('No ADT destination is bound');
});

test('a local Write passes through; a malformed abap: Write is refused before the permission check', async ($: any, on: any) => {
  const reached: any[] = [], checked: any[] = [];
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  on('tool.check', ($: any, e: any, next: any) => { checked.push(e.tool); return next(e); });
  builtins(on, reached);
  const local: any = await $.tool.call({ tool: 'Write', file_path: '/tmp/x.txt', content: 'x' });
  expect(local.result).toBe('built-in ran');
  for (const [file_path, message] of [
    ['abap:$TMP/zfoo.ddls.asddls', "the ADT MCP server's abap_object_create"],
    ['abap:$TMP/zcl_foo.clas.testclasses.abap', 'main file'],
    ['abap:$TMP/zcl_foo.clas.abap', 'declares ZCL_BAR'],
  ] as const) {
    const denied: any = await $.tool.call({ tool: 'Write', file_path, content: 'CLASS zcl_bar DEFINITION PUBLIC.\nENDCLASS.' });
    expect(denied.deny).toContain(message);
  }
  expect(reached).toHaveLength(1);
  expect(checked).toEqual(['Write']);
});

test('Write abap:$TMP/<new class> validates, creates without a transport, replaces the template and checks; never activates', async ($: any, on: any) => {
  const fake: Fake = { ...newFake(), repo: { objects: new Map() } };
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake);
  const out: any = await $.tool.run({ tool: 'Write', file_path: 'abap:$TMP/zcl_new.clas.abap', content: NEW_SOURCE, tool_use_id: 'w1' } as any);
  expect(out.deny).toBeUndefined();
  expect(out.result).toEqual({ type: 'create', filePath: NEW_URI, content: NEW_SOURCE, structuredPatch: [], originalFile: null });
  expect(out.context.join('\n')).toContain('Created class ZCL_NEW in package $TMP (local, no transport)');
  expect(JSON.parse(calls(fake, 'abap_object_validate_creation')[0]!.args.objectContent)).toEqual({ packageName: '$TMP', name: 'ZCL_NEW', description: 'A new class' });
  // As adt-dev decides it: CTS's transport check, even for $TMP.
  expect(calls(fake, 'abap_transport_get_request')[0]!.args).toMatchObject({ isCreation: true, objectIdentifier: { objectName: 'ZCL_NEW', objectType: 'CLAS/OC', developmentPackage: '$TMP' } });
  expect(calls(fake, 'abap_object_create')[0]!.args).toMatchObject({ objectType: 'CLAS/OC', transportRequestNumber: '' });
  expect(calls(fake, 'abap_object_edit_file')[0]!.args).toMatchObject({ oldString: TEMPLATE, newString: NEW_SOURCE });
  expect(fake.source).toBe(NEW_SOURCE);
  expect(calls(fake, 'abap_object_check')).toHaveLength(1);
  expect(calls(fake, 'abap_object_activate')).toHaveLength(0);
  // The written source counts as shown: an Edit right after needs no Read.
  const edited: any = await $.tool.call({ tool: 'Edit', file_path: NEW_URI, old_string: 'A new class', new_string: 'A newer class' } as any);
  expect(edited.deny).toBeUndefined();
});

test('a Write on abap: waits for the permission check: refused (plan mode), it makes no ADT call', async ($: any, on: any) => {
  const fake: Fake = { ...newFake(), repo: { objects: new Map() } };
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake);
  on('tool.check', ($: any, e: any, next: any) => e.tool === 'Write' ? { decision: 'deny', reason: 'plan mode: not read-only' } : next(e));
  const out: any = await $.tool.call({ tool: 'Write', file_path: 'abap:$TMP/zcl_new.clas.abap', content: NEW_SOURCE } as any);
  expect(out.isError).toBe(true);
  expect(out.text).toContain('plan mode');
  expect(sourceCalls(fake)).toHaveLength(0);
});

test('Write of a new object without a shorttext, or refused by ADT, creates nothing', async ($: any, on: any) => {
  const fake: Fake = { ...newFake(), repo: { objects: new Map() } };
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake);
  const bare: any = await $.tool.run({ tool: 'Write', file_path: 'abap:$TMP/zcl_new.clas.abap', content: 'CLASS zcl_new DEFINITION PUBLIC.\nENDCLASS.' } as any);
  expect(bare.deny).toContain('shorttext synchronized');
  fake.repo!.refuse = "[VALIDATION_FAILED] Package '$ZNOPE' does not exist.";
  const refused: any = await $.tool.run({ tool: 'Write', file_path: 'abap:$ZNOPE/zcl_new.clas.abap', content: NEW_SOURCE } as any);
  expect(refused.deny).toContain("Package '$ZNOPE' does not exist");
  expect(refused.deny).toContain('Nothing was created');
  expect(calls(fake, 'abap_object_create')).toHaveLength(0);
});

test('by default Write creates what CTS does not record, in any package; a recorded creation is refused and nothing is created', async ($: any, on: any) => {
  const fake: Fake = { ...newFake(), repo: { objects: new Map([['ZCL_FOO.CLAS', 'ZSALES']]), recording: false, requests: [] } };
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake);
  // A package without recording (no transport layer, or a system that records nothing): created like $TMP.
  const unrecorded: any = await $.tool.run({ tool: 'Write', file_path: 'abap:ZSANDBOX/zcl_new.clas.abap', content: NEW_SOURCE } as any);
  expect(unrecorded.deny).toBeUndefined();
  expect(unrecorded.context.join('\n')).toContain('package ZSANDBOX (local, no transport)');
  expect(calls(fake, 'abap_object_create')[0]!.args.transportRequestNumber).toBe('');
  // CTS records it: refused, whatever the session's request.
  fake.repo = { objects: new Map([['ZCL_FOO.CLAS', 'ZSALES']]), recording: true, requests: ['DEVK900100'] };
  await $.tool.call({ tool: 'mcp__abap__transport', transport: 'DEVK900100' } as any);
  const recorded: any = await $.tool.run({ tool: 'Write', file_path: 'abap:ZSALES/zcl_other.clas.abap', content: NEW_SOURCE.replaceAll('zcl_new', 'zcl_other') } as any);
  expect(recorded.deny).toContain('CTS records the creation of ZCL_OTHER in package ZSALES');
  expect(recorded.deny).toContain('abap_object_create');
  expect(calls(fake, 'abap_object_create')).toHaveLength(1);
  const transport: any = await $.tool.run({ tool: 'mcp__abap__transport', description: 'New class', path: 'abap:ZSALES/zcl_other.clas.abap' } as any);
  expect(transport.deny).toContain('CTS records');
  expect(calls(fake, 'abap_transport_create_request')).toHaveLength(0);
  // An existing object there is overwritten like an Edit of the whole source.
  await $.tool.call({ tool: 'Read', file_path: URI } as any);
  const next = SOURCE.replace('WRITE / 1.', 'WRITE / 2.');
  const out: any = await $.tool.run({ tool: 'Write', file_path: 'abap:ZSALES/zcl_foo.clas.abap', content: next } as any);
  expect(out.deny).toBeUndefined();
  expect(fake.source).toBe(next);
});

test('a CTS error from the transport check refuses the Write and creates nothing', async ($: any, on: any) => {
  const fake: Fake = { ...newFake(), repo: { objects: new Map(), ctsError: 'Object ZCL_NEW is locked by OTHER' } };
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake);
  const out: any = await $.tool.run({ tool: 'Write', file_path: 'abap:$TMP/zcl_new.clas.abap', content: NEW_SOURCE } as any);
  expect(out.deny).toContain("ADT's transport check refused ZCL_NEW in $TMP: Object ZCL_NEW is locked by OTHER");
  expect(calls(fake, 'abap_object_create')).toHaveLength(0);
});

test('Write into a transportable package refuses without a set request, listing what ADT offers; mcp__abap__transport then lets it through', { options: { writeTransportable: true } }, async ($: any, on: any) => {
  const fake: Fake = { ...newFake(), repo: { objects: new Map(), recording: true, requests: ['DEVK900100', 'DEVK900200'] } };
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake);
  const refused: any = await $.tool.run({ tool: 'Write', file_path: 'abap:ZSALES/zcl_new.clas.abap', content: NEW_SOURCE } as any);
  expect(refused.deny).toContain('DEVK900100 (USER: task DEVK900100)');
  expect(refused.deny).toContain('mcp__abap__transport');
  expect(calls(fake, 'abap_object_create')).toHaveLength(0);
  expect(calls(fake, 'abap_transport_get_request')[0]!.args.objectIdentifier).toEqual({ objectName: 'ZCL_NEW', objectType: 'CLAS/OC', developmentPackage: 'ZSALES' });
  const set: any = await $.tool.call({ tool: 'mcp__abap__transport', transport: 'devk900200' } as any);
  expect(set.result).toContain('DEVK900200');
  const out: any = await $.tool.run({ tool: 'Write', file_path: 'abap:ZSALES/zcl_new.clas.abap', content: NEW_SOURCE } as any);
  expect(out.deny).toBeUndefined();
  expect(out.context.join('\n')).toContain('recorded in DEVK900200');
  expect(calls(fake, 'abap_object_create')[0]!.args.transportRequestNumber).toBe('DEVK900200');
  expect(calls(fake, 'abap_object_edit_file')[0]!.args.transportNumber).toBe('DEVK900200');
});

test('mcp__abap__transport creates a request at tool.run, after the permission check', { options: { writeTransportable: true } }, async ($: any, on: any) => {
  const fake: Fake = { ...newFake(), repo: { objects: new Map() } };
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake);
  on('tool.check', ($: any, e: any, next: any) => e.tool === 'mcp__abap__transport' ? { decision: 'deny', reason: 'plan mode' } : next(e));
  const denied: any = await $.tool.call({ tool: 'mcp__abap__transport', description: 'New class', path: 'abap:ZSALES/zcl_new.clas.abap' } as any);
  expect(denied.isError).toBe(true);
  expect(calls(fake, 'abap_transport_create_request')).toHaveLength(0);
  const created: any = await $.tool.run({ tool: 'mcp__abap__transport', description: 'New class', path: 'abap:ZSALES/zcl_new.clas.abap' } as any);
  expect(created.result).toContain('DEVK900777');
  expect(calls(fake, 'abap_transport_create_request')[0]!.args).toMatchObject({ isCreation: true, shortDescription: 'New class', objectIdentifier: { objectName: 'ZCL_NEW', objectType: 'CLAS/OC', developmentPackage: 'ZSALES' } });
});

test('Write over an existing object needs its whole source shown; then it saves like an Edit of everything', async ($: any, on: any) => {
  const fake: Fake = { ...newFake(), repo: { objects: new Map([['ZCL_FOO.CLAS', 'ZSALES']]) } };
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake);
  const next = SOURCE.replace('WRITE / 1.', 'WRITE / 2.');
  const unread: any = await $.tool.run({ tool: 'Write', file_path: 'abap:ZSALES/zcl_foo.clas.abap', content: next } as any);
  expect(unread.deny).toContain('Read it fully first');
  const moved: any = await $.tool.run({ tool: 'Write', file_path: 'abap:ZOTHER/zcl_foo.clas.abap', content: next } as any);
  expect(moved.deny).toContain('not in package ZOTHER');
  await $.tool.call({ tool: 'Read', file_path: 'abap:ZCL_FOO.CLAS', limit: 3 } as any);
  const partly: any = await $.tool.run({ tool: 'Write', file_path: URI, content: next } as any);
  expect(partly.deny).toContain('Read it fully first');
  await $.tool.call({ tool: 'Read', file_path: URI } as any);
  const out: any = await $.tool.run({ tool: 'Write', file_path: 'abap:ZSALES/zcl_foo.clas.abap', content: next } as any);
  expect(out.deny).toBeUndefined();
  expect(out.result.type).toBe('update');
  expect(out.result.originalFile).toBe(SOURCE);
  expect(fake.source).toBe(next);
  expect(calls(fake, 'abap_object_create')).toHaveLength(0);
});

test('a create that fails says the object may exist; a failed source save after it names the created URI', async ($: any, on: any) => {
  const fake: Fake = { ...newFake(), repo: { objects: new Map(), createFails: 'timeout' } };
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake);
  const uncertain: any = await $.tool.run({ tool: 'Write', file_path: 'abap:$TMP/zcl_new.clas.abap', content: NEW_SOURCE } as any);
  expect(uncertain.deny).toContain('may or may not have happened');
  fake.repo!.createFails = undefined;
  fake.repo!.editFails = 'locked by OTHER';
  const saved: any = await $.tool.run({ tool: 'Write', file_path: 'abap:$TMP/zcl_new.clas.abap', content: NEW_SOURCE } as any);
  expect(saved.deny).toContain(`Created ZCL_NEW in package $TMP (local, no transport) at ${NEW_URI}`);
  expect(saved.deny).toContain("ADT's template");
});

test('Glob on abap: lists objects through ADT object search; a local Glob passes through', async ($: any, on: any) => {
  const fake = newFake(), reached: any[] = [];
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake); builtins(on, reached);
  const out: any = await $.tool.call({ tool: 'Glob', pattern: 'zfoo*', path: 'abap:SEOK' } as any);
  expect(out.result.filenames).toEqual(['abap:ZFOO.DEVC', 'abap:ZFOO.FUGR', 'abap:ZFOO_X.CLAS']);
  expect(out.result.truncated).toBe(false);
  expect(calls(fake, 'abap_repository_search_object')[0]?.args).toEqual({ destination: DEST, pattern: 'ZFOO*', maximumResults: 50, packages: ['SEOK'] });
  const typed: any = await $.tool.call({ tool: 'Glob', pattern: 'abap:zfoo*.clas' } as any);
  expect(typed.result.filenames).toEqual(['abap:ZFOO_X.CLAS']);
  expect(reached).toHaveLength(0);
  const local: any = await $.tool.call({ tool: 'Glob', pattern: '*.ts', path: '/tmp' } as any);
  expect(local.result).toBe('built-in ran');
  expect(reached).toHaveLength(1);
});

test('an adt-dev tool call with a different destination is denied', async ($: any, on: any) => {
  const reached: any[] = [];
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  builtins(on, reached);
  const out: any = await $.tool.call({ tool: 'mcp__adt-dev__abap_object_activate', destination: 'OTHER_001_USER_EN' } as any);
  expect(out.deny).toContain(`bound to ABAP destination ${DEST}`);
  expect(out.deny).toContain('mcp__adt-dev__abap_object_activate');
  expect(reached).toHaveLength(0);
});

test('an adt-dev tool call whose destination check fails is denied, not let through', async ($: any, on: any) => {
  const reached: any[] = [];
  on('env.get', () => { throw new Error('environment unavailable'); });
  builtins(on, reached);
  const out: any = await $.tool.call({ tool: 'mcp__adt-dev__abap_object_activate', destination: 'OTHER_001_USER_EN' } as any);
  expect(out.deny).toContain('destination check for mcp__adt-dev__abap_object_activate did not finish');
  expect(reached).toHaveLength(0);
});

test('an adt-dev tool call with the same destination goes on to next', async ($: any, on: any) => {
  const reached: any[] = [];
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  builtins(on, reached);
  const out: any = await $.tool.call({ tool: 'mcp__adt-dev__abap_object_activate', destination: DEST } as any);
  expect(out.result).toBe('built-in ran');
  expect(reached).toHaveLength(1);
});

test('a persisted-output MCP result is read back with fs.read', async ($: any, on: any) => {
  const fake = newFake(), reached: any[] = [];
  fake.persistRead = '/tmp/persisted/result.json';
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  const read: string[] = [];
  on('fs.read', ($: any, e: any) => {
    read.push(e.path);
    return { value: JSON.stringify({ content: SOURCE, totalLines: 10, lineRange: { start: 1, end: 10 }, truncated: false }) };
  });
  // Name resolution still answers normally; only the file read is persisted.
  adtServer(on, fake); builtins(on, reached);
  const out: any = await $.tool.call({ tool: 'Read', file_path: URI });
  // Both the saved and the active version came back persisted.
  expect(read).toHaveLength(2);
  expect(read[0]!.endsWith('/tmp/persisted/result.json')).toBe(true);
  expect(out.result.file.totalLines).toBe(10);
  expect(out.result.file.content).toContain('ENDMETHOD.');
});

test('a token-limit MCP result ("Output has been saved to <path>.") is read back with fs.read', async ($: any, on: any) => {
  const fake = newFake(), reached: any[] = [];
  fake.persistRead = '/tmp/persisted/result.txt';
  fake.persistTokenLimit = true;
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  const read: string[] = [];
  on('fs.read', ($: any, e: any) => {
    read.push(e.path);
    return { value: JSON.stringify({ content: SOURCE, totalLines: 10, lineRange: { start: 1, end: 10 }, truncated: false }) };
  });
  adtServer(on, fake); builtins(on, reached);
  const out: any = await $.tool.call({ tool: 'Grep', path: URI, pattern: 'ENDMETHOD' });
  // The sentence's closing period is not part of the path.
  expect(read[0]).toBe('/tmp/persisted/result.txt');
  expect(JSON.stringify(out.result)).toContain('ENDMETHOD');
});

test('tool.describe for Read appends the abap: guidance', async ($: any, on: any) => {
  on('tool.describe', () => ({ description: 'Reads a file.' }));
  const out: any = await $.tool.describe({ tool: 'Read', description: 'Reads a file.', provider: { plugin: 'engine', tier: 'core' } } as any);
  expect(out.description.startsWith('Reads a file.')).toBe(true);
  expect(out.description).toContain('a path containing abap: is answered from the saved (inactive) source in SAP');
  expect(out.description).toContain('Read abap:<NAME>[.<TYPE>]');
  // Only Edit gets the lifecycle guidance.
  expect(out.description).not.toContain("ADT MCP server's tools directly");
  expect(out.description).not.toContain('ToolSearch');
});

test('tool.describe for LSP tells the model a class outline covers its includes and how query filters it', async ($: any, on: any) => {
  on('tool.describe', () => ({ description: 'LSP.' }));
  const out: any = await $.tool.describe({ tool: 'LSP', description: 'LSP.', provider: { plugin: 'engine', tier: 'core' } } as any);
  expect(out.description).toContain('it covers its includes too');
  expect(out.description).toContain('query: "kind:testmethod"');
});

test('tool.describe for Edit also appends the lifecycle guidance', async ($: any, on: any) => {
  on('tool.describe', () => ({ description: 'Edits a file.' }));
  const out: any = await $.tool.describe({ tool: 'Edit', description: 'Edits a file.', provider: { plugin: 'engine', tier: 'core' } } as any);
  expect(out.description).toContain('Edit takes the canonical URI');
  expect(out.description).toContain("ADT MCP server's tools directly");
  expect(out.description).toContain('Load their schemas with ToolSearch before the first call.');
});

const offer = (tool: string) => ({ tool, provider: { plugin: 'engine', tier: 'core' }, for: 'list' }) as any;
// The engine's own answer beneath the mod: every tool is offered.
const engineOffers = (on: any) => on('tool.offer', () => ({ isOffered: true }));

test('adt-dev raw source tools are not offered to the model; other adt-dev and built-in tools are', async ($: any, on: any) => {
  engineOffers(on);
  for (const tool of ['mcp__adt-dev__abap_object_read_file', 'mcp__adt-dev__abap_object_edit_file']) {
    expect((await $.tool.offer(offer(tool))).isOffered).toBe(false);
  }
  for (const tool of ['mcp__adt-dev__abap_object_activate', 'mcp__adt-dev__abap_unit_run_tests', 'Read']) {
    expect((await $.tool.offer(offer(tool))).isOffered).toBe(true);
  }
});

test('hiding follows a renamed ADT MCP server', { options: { adtServer: 'other-adt' } }, async ($: any, on: any) => {
  engineOffers(on);
  expect((await $.tool.offer(offer('mcp__other-adt__abap_object_read_file'))).isOffered).toBe(false);
  expect((await $.tool.offer(offer('mcp__adt-dev__abap_object_read_file'))).isOffered).toBe(true);
});

test('the mod still reads source through adt-dev while the raw tool is hidden', async ($: any, on: any) => {
  const fake = newFake(), reached: any[] = [];
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake); builtins(on, reached);
  expect((await $.tool.offer(offer('mcp__adt-dev__abap_object_read_file'))).isOffered).toBe(false);
  const out: any = await $.tool.call({ tool: 'Read', file_path: URI });
  expect(out.result.file.content).toContain('ENDMETHOD.');
  expect(savedReads(fake)).toHaveLength(1);
});

test('without its default system, an unbound Read is denied and offers the configured choices', async ($: any, on: any) => {
  const fake: Fake = { ...newFake(), destinationTable: NO_DEFAULT_TABLE }, reached: any[] = [];
  mock.env(on, {});
  adtServer(on, fake); builtins(on, reached);
  const out: any = await $.tool.call({ tool: 'Read', file_path: 'abap:ZCL_FOO' });
  // Default offer A4H, QAS, SBX, TST: only QAS exists here.
  expect(out.deny).toContain('Offer the user: QAS_000_USER_EN.');
  expect(out.deny).toContain('mcp__abap__destination');
  expect(sourceCalls(fake)).toHaveLength(0);
  expect(reached).toHaveLength(0);
});

test('mcp__abap__destination binds the session; Read then uses that destination', async ($: any, on: any) => {
  const fake = newFake(), reached: any[] = [];
  mock.env(on, {});
  adtServer(on, fake); builtins(on, reached);
  const bound: any = await $.tool.call({ tool: 'mcp__abap__destination', destination: 'A4H_000_USER_EN' } as any);
  expect(bound.result).toContain('Bound to A4H_000_USER_EN');
  const out: any = await $.tool.call({ tool: 'Read', file_path: 'abap:ZCL_FOO' });
  expect(out.result.file.content).toContain('ENDMETHOD.');
  expect(calls(fake, 'abap_object_get_file_uri')[0]!.args.destination).toBe('A4H_000_USER_EN');
});

test('binding a destination adt-dev does not list is denied', async ($: any, on: any) => {
  const fake = newFake();
  mock.env(on, {});
  adtServer(on, fake);
  const out: any = await $.tool.call({ tool: 'mcp__abap__destination', destination: 'NOPE_000_X_EN' } as any);
  expect(out.deny).toContain('has no destination or system "NOPE_000_X_EN"');
});

test('a chosen destination wins over the configured one and switching rebinds', async ($: any, on: any) => {
  const fake = newFake(), reached: any[] = [];
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake); builtins(on, reached);
  await $.tool.call({ tool: 'Read', file_path: 'abap:ZCL_FOO' });
  await $.tool.call({ tool: 'mcp__abap__destination', destination: 'A4H_000_USER_EN' } as any);
  await $.tool.call({ tool: 'Read', file_path: 'abap:ZCL_FOO' });
  expect(calls(fake, 'abap_object_get_file_uri').map(call => call.args.destination)).toEqual([DEST, 'A4H_000_USER_EN']);
});

test('an unbound session adopts the destination of a canonical URI', async ($: any, on: any) => {
  const fake = newFake(), reached: any[] = [];
  mock.env(on, {});
  adtServer(on, fake); builtins(on, reached);
  const out: any = await $.tool.call({ tool: 'Read', file_path: URI });
  expect(out.result.file.content).toContain('ENDMETHOD.');
  expect(savedReads(fake)[0]!.args.destination).toBe(DEST);
});

test('an unbound session adopts the destination of an adt-dev call, then holds others to it', async ($: any, on: any) => {
  const fake = newFake(), reached: any[] = [];
  mock.env(on, {});
  adtServer(on, fake); builtins(on, reached);
  const first: any = await $.tool.call({ tool: 'mcp__adt-dev__abap_object_activate', destination: 'A4H_000_USER_EN' } as any);
  expect(first.result).toBe('built-in ran');
  const second: any = await $.tool.call({ tool: 'mcp__adt-dev__abap_object_activate', destination: DEST } as any);
  expect(second.deny).toContain('bound to ABAP destination A4H_000_USER_EN');
});

test('/abap-destination lists offered destinations first and binds by system ID', async ($: any, on: any) => {
  const fake = newFake();
  mock.env(on, {});
  adtServer(on, fake);
  const writes: any[] = [];
  on('config.set', ($: any, e: any) => { writes.push([e.key, e.value]); return { value: e.value }; });
  const listed: any = await $.command.run({ command: 'abap-destination', args: '' });
  expect(listed.text).toContain('Bound to A4H_000_USER_EN.');
  expect(listed.text).toContain('Offered:\n* A4H_000_USER_EN\n  QAS_000_USER_EN\nOther destinations:');
  expect(listed.text).toContain('  OTHER_001_USER_EN (not logged in)');
  const bound: any = await $.command.run({ command: 'abap-destination', args: 'qas' });
  expect(bound.text).toBe('Bound to QAS_000_USER_EN (saved in /config).');
  expect(writes).toEqual([['abap.destination', 'QAS_000_USER_EN']]);
  const again: any = await $.command.run({ command: 'abap-destination', args: '' });
  expect(again.text).toContain('* QAS_000_USER_EN');
});

test('/abap-destination binds for the session only when /config refuses the write', async ($: any, on: any) => {
  const fake = newFake(), reached: any[] = [];
  mock.env(on, {});
  adtServer(on, fake); builtins(on, reached);
  on('config.set', () => ({ deny: 'locked by policy' }));
  const bound: any = await $.command.run({ command: 'abap-destination', args: 'qas' });
  expect(bound.text).toBe('Bound to QAS_000_USER_EN for this session only; /config not updated: locked by policy');
  await $.tool.call({ tool: 'Read', file_path: 'abap:ZCL_FOO' });
  expect(sourceCalls(fake)[0]!.args.destination).toBe('QAS_000_USER_EN');
});

test('an unknown destination is not written to /config', async ($: any, on: any) => {
  const fake = newFake();
  mock.env(on, {});
  adtServer(on, fake);
  const writes: any[] = [];
  on('config.set', ($: any, e: any) => { writes.push(e); return { value: e.value }; });
  const out: any = await $.command.run({ command: 'abap-destination', args: 'NOPE' });
  expect(out.text).toContain('has no destination or system "NOPE"');
  expect(writes).toHaveLength(0);
});

test('with nothing configured the session defaults to A4H\'s logged-in destination', async ($: any, on: any) => {
  const fake = newFake(), reached: any[] = [];
  mock.env(on, {});
  adtServer(on, fake); builtins(on, reached);
  const out: any = await $.tool.call({ tool: 'Read', file_path: 'abap:ZCL_FOO' });
  expect(out.result.file.content).toContain('ENDMETHOD.');
  expect(sourceCalls(fake)[0]!.args.destination).toBe('A4H_000_USER_EN');
});

test('offered destinations and the destination come from the options', { options: { destination: 'QAS', offeredDestinations: 'QAS, OTHER_001_USER_EN' } }, async ($: any, on: any) => {
  const fake = newFake();
  adtServer(on, fake);
  const listed: any = await $.command.run({ command: 'abap-destination', args: '' });
  expect(listed.text).toContain('Bound to QAS_000_USER_EN.');
  expect(listed.text).toContain('Offered:\n* QAS_000_USER_EN\n  OTHER_001_USER_EN (not logged in)\nOther destinations:');
});

// ADT 1.2.1's source search, answered by the fake sidecar: the files each term is in, as 0-based locations.
const SEARCH_BASE = `abap:/repotree-v1/${DEST}/System%20Library/SEOK/`;
const RUN_FILE = SOURCE;
const SEARCH_FILES: Record<string, string> = {
  'zcl_a.clas.abap': SOURCE.replace('    WRITE / 1.', "    WRITE / 1.\n    AUTHORITY-CHECK OBJECT 'S_DEVELOP'.\n    data(authority_check) = abap_true."),
  'zcl_a.clas.testclasses.abap': RUN_FILE, 'zcl_other.clas.abap': RUN_FILE, 'zprog.prog.abap': "REPORT zprog.\nauthority-check object 'S_TCODE'.",
};
function searchSidecar(on: any) {
  const located = (file: string, ...lines: number[]) => lines.map(line => ({ uri: `${SEARCH_BASE}${file}`, range: { start: { line: line - 1, character: 2 }, end: { line: line - 1, character: 9 } } }));
  return sidecar(on, [true], request => {
    if (request.op !== 'sourceSearch') return [];
    if (request.searchString === 'AUTHORITY') return { locations: [...located('zcl_a.clas.abap', 9, 10), ...located('zprog.prog.abap', 2)], hasMore: false };
    if (request.searchString === 'run') {
      const object = /#object:/.test(request.searchProperties ?? '');
      return { locations: [...located('zcl_a.clas.abap', 3, 7), ...located('zcl_a.clas.testclasses.abap', 7), ...(object ? [] : located('zcl_other.clas.abap', 7))], hasMore: false };
    }
    return { locations: [], messages: [{ message: 'No results found.', severity: 1 }], hasMore: false };
  });
}
const searches = (child: { sent: any[] }) => child.sent.filter(request => request.op === 'sourceSearch');

test('Grep on abap: searches the repository through ADT source search and matches the pattern in the hit files', async ($: any, on: any) => {
  const fake: Fake = { ...newFake(), group: SEARCH_FILES }, reached: any[] = [];
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake); builtins(on, reached);
  const child = searchSidecar(on);
  const base = SEARCH_BASE;
  const files: any = await $.tool.call({ tool: 'Grep', path: 'abap:', pattern: 'AUTHORITY-CHECK|NOT_THERE', glob: 'SEOK', type: 'abap' } as any);
  expect(reached).toHaveLength(0);
  expect(files.deny).toBeUndefined();
  expect(files.result).toEqual({ mode: 'files_with_matches', filenames: [`${base}zcl_a.clas.abap`, `${base}zprog.prog.abap`], numFiles: 2, totalFiles: 2 });
  // requiredLiteral splits 'AUTHORITY-CHECK' on the hyphen, both keywords, and picks 'AUTHORITY'.
  expect(searches(child).map(request => [request.searchString, request.searchProperties])).toEqual([['AUTHORITY', '#package:SEOK'], ['NOT_THERE', '#package:SEOK']]);
  expect(files.context.join('\n')).toContain('through ADT source search for "AUTHORITY", "NOT_THERE" with #package:SEOK: 2 files in 2 objects');

  // The pattern filters ADT's hits in the fetched source: authority_check is not AUTHORITY-CHECK.
  const content: any = await $.tool.call({ tool: 'Grep', path: 'abap:*', pattern: 'AUTHORITY-CHECK', output_mode: 'content' } as any);
  expect(content.result.content).toBe(`${base}zcl_a.clas.abap:9:    AUTHORITY-CHECK OBJECT 'S_DEVELOP'.\n${base}zprog.prog.abap:2:authority-check object 'S_TCODE'.`);
  expect(content.context.join('\n')).toContain('in the whole system');
  // Shown full lines count as read for Edit.
  const edit: any = await $.tool.call({ tool: 'Edit', file_path: `${base}zprog.prog.abap`, old_string: "authority-check object 'S_TCODE'.", new_string: "authority-check object 'S_TCODX'." });
  expect(edit.deny).toBeUndefined();
});

test('a repository Grep for plain identifiers answers from the locations, without reading a source', async ($: any, on: any) => {
  const fake: Fake = { ...newFake(), group: SEARCH_FILES };
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake); builtins(on, []);
  searchSidecar(on);
  const out: any = await $.tool.call({ tool: 'Grep', path: 'abap:', pattern: 'run', output_mode: 'count' } as any);
  expect(out.result).toEqual({ mode: 'count', numFiles: 3, filenames: [], content: `${SEARCH_BASE}zcl_a.clas.abap:2\n${SEARCH_BASE}zcl_a.clas.testclasses.abap:1\n${SEARCH_BASE}zcl_other.clas.abap:1`, numMatches: 4 });
  expect(savedReads(fake)).toHaveLength(0);
  expect(out.context.join('\n')).toContain('nothing counts as read for Edit');
});

test('repository-wide Grep refuses patterns without literal text and unknown glob shapes', async ($: any, on: any) => {
  const fake = newFake();
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake); builtins(on, []);
  const child = searchSidecar(on);
  const regex: any = await $.tool.call({ tool: 'Grep', path: 'abap:', pattern: '\\w+' } as any);
  expect(regex.deny).toContain('needs literal text');
  const shape: any = await $.tool.call({ tool: 'Grep', path: 'abap:', pattern: 'x1', glob: 'a.b.c.d' } as any);
  expect(shape.deny).toContain('glob parts are package names');
  expect(searches(child)).toHaveLength(0);
});

const AFF_ROWS = '| Name | Type | Description |\n| --- | --- | --- |\n| ZCL_A | CLAS/OC | A |\n| ZCL_AB | CLAS/OC | B |\n| ZCL_A_PKG | DEVC/K | Package |\n| ZCL_A | APIS/X | release state |\n\nCLAS/OC: Class, DEVC/K: Package';

test('Grep glob name patterns resolve through the object search into #object:, include parts filter the hits', async ($: any, on: any) => {
  const fake: Fake = { ...newFake(), objectRows: AFF_ROWS, group: SEARCH_FILES };
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake); builtins(on, []);
  const child = searchSidecar(on);
  const base = SEARCH_BASE;
  const named: any = await $.tool.call({ tool: 'Grep', path: 'abap:', pattern: 'METHOD run', glob: 'SEOK, zcl_a*' } as any);
  expect(calls(fake, 'abap_repository_search_object').map(call => call.args)).toEqual([{ destination: DEST, pattern: 'ZCL_A*', maximumResults: 50, packages: ['SEOK'] }]);
  expect(searches(child).map(request => request.searchProperties)).toEqual(['#package:SEOK #object:ZCL_A,ZCL_AB']);
  expect(named.result.filenames).toEqual([`${base}zcl_a.clas.abap`, `${base}zcl_a.clas.testclasses.abap`]);
  expect(named.context.join('\n')).toContain('glob zcl_a* names 2 objects (ZCL_A, ZCL_AB)');

  const tests: any = await $.tool.call({ tool: 'Grep', path: 'abap:', pattern: 'METHOD run', glob: 'SEOK, *.testclasses.abap' } as any);
  expect(searches(child).at(-1)!.searchProperties).toBe('#package:SEOK #type:clas');
  expect(tests.result.filenames).toEqual([`${base}zcl_a.clas.testclasses.abap`]);

  fake.objectRows = 'No objects found for the given search pattern.';
  const none: any = await $.tool.call({ tool: 'Grep', path: 'abap:', pattern: 'METHOD run', glob: 'zz_none*' } as any);
  expect(none.result).toEqual({ mode: 'files_with_matches', filenames: [], numFiles: 0, totalFiles: 0 });
  expect(none.context.join('\n')).toContain('no object matches glob zz_none*');
  expect(searches(child)).toHaveLength(2);
});

test('repository Grep with -C fetches the hit files, prints ripgrep context lines and records them for Edit', async ($: any, on: any) => {
  const fake: Fake = { ...newFake(), group: SEARCH_FILES };
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake); builtins(on, []);
  searchSidecar(on);
  const base = SEARCH_BASE;
  const out: any = await $.tool.call({ tool: 'Grep', path: 'abap:', pattern: 'METHOD run', '-C': 1, output_mode: 'content', head_limit: 6 } as any);
  expect(out.result.content).toBe([
    `${base}zcl_a.clas.abap-6-CLASS zcl_foo IMPLEMENTATION.`, `${base}zcl_a.clas.abap:7:  METHOD run.`, `${base}zcl_a.clas.abap-8-    WRITE / 1.`, '--',
    `${base}zcl_a.clas.testclasses.abap-6-CLASS zcl_foo IMPLEMENTATION.`, `${base}zcl_a.clas.testclasses.abap:7:  METHOD run.`,
  ].join('\n'));
  expect(out.context.join('\n')).toContain('matched in the full saved source of 3 hit files');
  expect(savedReads(fake).map(call => call.args.objectIdentifier.uri)).toEqual([`${base}zcl_a.clas.abap`, `${base}zcl_a.clas.testclasses.abap`, `${base}zcl_other.clas.abap`]);
  // Shown context lines count as read; a line past what was delivered does not.
  const shown: any = await $.tool.call({ tool: 'Edit', file_path: `${base}zcl_a.clas.abap`, old_string: '    WRITE / 1.', new_string: '    WRITE / 2.' });
  expect(shown.deny).toBeUndefined();
  const unshown: any = await $.tool.call({ tool: 'Edit', file_path: `${base}zcl_a.clas.testclasses.abap`, old_string: '  ENDMETHOD.', new_string: '  ENDMETHOD. "x' });
  expect(unshown.deny).toBeDefined();
});

test('repository Grep judges files by their full source: anchors and multiline work', async ($: any, on: any) => {
  const fake: Fake = { ...newFake(), group: SEARCH_FILES };
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake); builtins(on, []);
  searchSidecar(on);
  const base = SEARCH_BASE;
  const anchored: any = await $.tool.call({ tool: 'Grep', path: 'abap:', pattern: '^\\s+METHOD run' } as any);
  expect(anchored.result.filenames).toEqual([`${base}zcl_a.clas.abap`, `${base}zcl_a.clas.testclasses.abap`, `${base}zcl_other.clas.abap`]);
  const multi: any = await $.tool.call({ tool: 'Grep', path: 'abap:', pattern: 'METHOD run\\.\\n\\s+WRITE', multiline: true, output_mode: 'count' } as any);
  expect(multi.result.numFiles).toBe(3);
  const lines: any = await $.tool.call({ tool: 'Grep', path: 'abap:', pattern: '^\\s+METHOD run', output_mode: 'content', '-A': 1, head_limit: 2 } as any);
  expect(lines.result.content).toBe(`${base}zcl_a.clas.abap:7:  METHOD run.\n${base}zcl_a.clas.abap-8-    WRITE / 1.`);
});

test('LSP workspaceSymbol lists objects by name from the object search in native form', async ($: any, on: any) => {
  const fake: Fake = { ...newFake(), objectRows: AFF_ROWS };
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake); builtins(on, []);
  const out: any = await $.tool.call({ tool: 'LSP', operation: 'workspaceSymbol', filePath: 'abap:', line: 1, character: 1, query: 'zcl_a' } as any);
  expect(calls(fake, 'abap_repository_search_object')[0]!.args).toEqual({ destination: DEST, pattern: 'ZCL_A*', maximumResults: 50 });
  expect(out.result).toEqual({ operation: 'workspaceSymbol', filePath: 'abap:', resultCount: 3, fileCount: 3,
    result: 'Found 3 symbols in workspace:\n\nabap:ZCL_A.CLAS:\n  ZCL_A (Class) - A\n\nabap:ZCL_AB.CLAS:\n  ZCL_AB (Class) - B\n\nabap:ZCL_A_PKG.DEVC:\n  ZCL_A_PKG (Package) - Package' });
  const typed: any = await $.tool.call({ tool: 'LSP', operation: 'workspaceSymbol', filePath: 'abap:', line: 1, character: 1, query: 'zcl_?b.clas' } as any);
  expect(calls(fake, 'abap_repository_search_object')[1]!.args).toEqual({ destination: DEST, pattern: 'ZCL_*B', maximumResults: 50, objectTypes: ['CLAS'] });
  expect(typed.result.result).toBe('Found 1 symbol in workspace:\n\nabap:ZCL_AB.CLAS:\n  ZCL_AB (Class) - B');
  const empty: any = await $.tool.call({ tool: 'LSP', operation: 'workspaceSymbol', filePath: 'abap:', line: 1, character: 1 } as any);
  expect(empty.deny).toContain('workspaceSymbol needs query');
});

test('LSP documentSymbol accepts a name shorthand and reports the canonical URI', async ($: any, on: any) => {
  const fake = newFake(), reached: any[] = [];
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake); builtins(on, reached);
  const out: any = await $.tool.call({ tool: 'LSP', operation: 'documentSymbol', filePath: 'abap:ZCL_FOO.CLAS', line: 1, character: 1 } as any);
  expect(reached).toHaveLength(0);
  expect(out.deny).toBeUndefined();
  expect(out.result.filePath).toBe(URI);
  expect(out.result.result).toContain(`1 symbol in ${URI}.`);
  expect(out.result.result).toContain(`Methods (1)\n  RUN 7-9 (3)`);
  expect(calls(fake, 'abap_object_get_file_uri')[0]!.args.objectIdentifiers).toEqual([{ objectName: 'ZCL_FOO', objectType: 'CLAS' }]);
  expect(calls(fake, 'abap_object_get_document_symbols')[0]!.args.affName).toBe('zcl_foo.clas.abap');
});

test('LSP documentSymbol on a class main file outlines its includes too, one section per file', async ($: any, on: any) => {
  const fake = newFake();
  fake.includes = {
    testclasses: [{ name: 'LTCL_FOO', kind: 'testclass', startLine: 2, endLine: 20, section: 'definition' }, { name: 'LTCL_FOO', kind: 'testclass', startLine: 22, endLine: 40, section: 'implementation' },
      { name: 'SETUP', kind: 'method', visibility: 'private', startLine: 24, endLine: 26 }, { name: 'RUNS', kind: 'testmethod', visibility: 'private', startLine: 28, endLine: 32 }],
    definitions: [], implementations: [], macros: [],
  };
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake);
  const out: any = await $.tool.call({ tool: 'LSP', operation: 'documentSymbol', filePath: 'abap:ZCL_FOO.CLAS', line: 1, character: 1 } as any);
  const text = out.result.result as string;
  expect(text).toContain('5 symbols in 2 files of abap:zcl_foo.clas.abap');
  expect(text).toContain('abap:zcl_foo.clas.abap: 1 symbol');
  expect(text).toContain('abap:zcl_foo.clas.testclasses.abap: 4 symbols');
  expect(text).toContain('Test methods, private (1)\n  RUNS 28-32 (5)');
  // Empty includes and the JSON and text files get no section.
  expect(text).not.toContain('definitions.abap');
  expect(text).not.toContain('.clas.json');
  expect(out.result).toMatchObject({ filePath: URI, resultCount: 5, fileCount: 2 });
  const asked = calls(fake, 'abap_object_get_document_symbols').map(call => call.args.affName).sort();
  expect(asked).toEqual(['zcl_foo.clas.abap', 'zcl_foo.clas.definitions.abap', 'zcl_foo.clas.implementations.abap', 'zcl_foo.clas.macros.abap', 'zcl_foo.clas.testclasses.abap']);
  // The include list is the class's, cached for the session; an include on its own is outlined alone.
  await $.tool.call({ tool: 'LSP', operation: 'documentSymbol', filePath: URI, line: 1, character: 1 } as any);
  expect(calls(fake, 'abap_object_list_file_uris')).toHaveLength(1);
  const include: any = await $.tool.call({ tool: 'LSP', operation: 'documentSymbol', filePath: URI.replace('.clas.abap', '.clas.testclasses.abap'), line: 1, character: 1 } as any);
  expect(include.result.result).toContain('4 symbols in ');
  expect(calls(fake, 'abap_object_list_file_uris')).toHaveLength(1);
});

test('LSP documentSymbol names an include it could not outline instead of looking complete', async ($: any, on: any) => {
  const fake = newFake();
  fake.includes = { testclasses: 'Include is locked.', implementations: [{ name: 'LCL_X', kind: 'class', startLine: 1, endLine: 5, section: 'definition' }] };
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake);
  const out: any = await $.tool.call({ tool: 'LSP', operation: 'documentSymbol', filePath: URI, line: 1, character: 1 } as any);
  expect(out.result.result).toContain('abap:zcl_foo.clas.implementations.abap: 1 symbol');
  expect(JSON.stringify(out.context)).toContain('Not in this outline: abap:zcl_foo.clas.testclasses.abap (adt-dev failed)');
});

test('LSP documentSymbol query filters by kind and name in adt-dev; a bad query is refused', async ($: any, on: any) => {
  const fake = newFake();
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake);
  const out: any = await $.tool.call({ tool: 'LSP', operation: 'documentSymbol', filePath: URI, line: 1, character: 1, query: 'kind:method,testmethod ^ru' } as any);
  expect(calls(fake, 'abap_object_get_document_symbols')[0]!.args).toMatchObject({ kinds: ['method', 'testmethod'], namePattern: '^ru' });
  expect(JSON.stringify(out.context)).toContain('Filtered by kinds method, testmethod and names matching /^ru/i');
  const unknown: any = await $.tool.call({ tool: 'LSP', operation: 'documentSymbol', filePath: URI, line: 1, character: 1, query: 'kind:methods' } as any);
  expect(unknown.deny).toContain('Unknown symbol kind "methods"');
  const broken: any = await $.tool.call({ tool: 'LSP', operation: 'documentSymbol', filePath: URI, line: 1, character: 1, query: 'get_(' } as any);
  expect(broken.deny).toContain('not a valid regular expression');
});

test('a partial Read of a long ABAP file points to the outline; a short one does not', async ($: any, on: any) => {
  const fake = newFake();
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake);
  const short: any = await $.tool.call({ tool: 'Read', file_path: URI, limit: 3 });
  expect(JSON.stringify(short.context)).not.toContain('Large object');
  fake.source = fake.active = [...SOURCE.split('\n'), ...Array.from({ length: 2500 }, (_, i) => `* filler ${i}`)].join('\n');
  const long: any = await $.tool.call({ tool: 'Read', file_path: URI.replace('zcl_foo', 'zcl_bar').replace('zcl_foo', 'zcl_bar') });
  expect(JSON.stringify(long.context)).toContain('Large object (2,510 lines): LSP documentSymbol');
});

test('@abap: on a large class attaches the outline of all its files, leaving out includes past the budget', async ($: any, on: any) => {
  const fake = newFake();
  fake.source = fake.active = [...SOURCE.split('\n'), ...Array.from({ length: 2500 }, (_, i) => `* filler ${i}`)].join('\n');
  const methods = (count: number, prefix: string) => Array.from({ length: count }, (_, i) => ({ name: `${prefix}_${String(i).padStart(4, '0')}_WITH_A_LONG_NAME`, kind: 'testmethod', visibility: 'private', startLine: i + 2, endLine: i + 2 }));
  fake.includes = { implementations: [{ name: 'LCL_HELPER', kind: 'class', startLine: 1, endLine: 9, section: 'definition' }], testclasses: methods(3000, 'TEST') };
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST }); adtServer(on, fake);
  const attached: any = await ($.prompt as any).mention({ mention: 'abap:ZCL_FOO', path: '/tmp/cwd/abap:ZCL_FOO' });
  const block = attached.context[0] as string;
  expect(block).toContain('abap:zcl_foo.clas.implementations.abap: 1 symbol');
  expect(block).not.toContain('TEST_0001');
  expect(block).toContain('Left out to stay within 48 KiB: abap:zcl_foo.clas.testclasses.abap');
});

test('LSP call hierarchy operations are refused with a pointer to findReferences', async ($: any, on: any) => {
  const fake = newFake();
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake); builtins(on, []);
  for (const operation of ['incomingCalls', 'outgoingCalls', 'prepareCallHierarchy']) {
    const out: any = await $.tool.call({ tool: 'LSP', operation, filePath: URI, line: 7, character: 10 } as any);
    expect(out.deny).toContain(`${operation} is not available`);
    expect(out.deny).toContain('findReferences');
  }
  expect(sourceCalls(fake)).toHaveLength(0);
});

test('tool.describe for LSP recommends findReferences for where-used', async ($: any, on: any) => {
  on('tool.describe', () => ({ description: 'LSP.' }));
  const out: any = await $.tool.describe({ tool: 'LSP', description: 'LSP.', provider: { plugin: 'engine', tier: 'core' } } as any);
  expect(out.description).toContain('where-used');
  expect(out.description).toContain('incomingCalls/outgoingCalls');
});

test('an ambiguous name is denied with the candidate types from an object search', async ($: any, on: any) => {
  const fake: Fake = { ...newFake(), ambiguous: true };
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake); builtins(on, []);
  const out: any = await $.tool.call({ tool: 'Read', file_path: 'abap:ZFOO' });
  expect(out.deny).toContain('ZFOO matches several objects: ZFOO.FUGR (Function Group), ZFOO.DEVC (Package; not a readable source). Use abap:ZFOO.FUGR.');
  expect(calls(fake, 'abap_repository_search_object')[0]!.args).toMatchObject({ destination: DEST, pattern: 'ZFOO' });
  // With the type, the name resolves.
  const typed: any = await $.tool.call({ tool: 'Read', file_path: 'abap:ZFOO.FUGR' });
  expect(typed.deny).toBeUndefined();
});

test('Read accepts path instead of file_path', async ($: any, on: any) => {
  const fake = newFake(), reached: any[] = [];
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake); builtins(on, reached);
  const out: any = await $.tool.call({ tool: 'Read', path: 'abap:ZCL_FOO.CLAS' } as any);
  expect(reached).toHaveLength(0);
  expect(out.deny).toBeUndefined();
  expect(out.result.file.filePath).toBe(URI);
});

test('the wrong function module spelling is denied with the AFF name to use', async ($: any, on: any) => {
  const fake = newFake();
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake); builtins(on, []);
  const out: any = await $.tool.call({ tool: 'Read', file_path: 'abap:SEOK.FUGR.seo_clif_access_permission.abap' });
  expect(out.deny).toContain('Use abap:seok.fugr.seo_clif_access_permission.func.abap.');
  expect(sourceCalls(fake)).toHaveLength(0);
});

test('tool.describe names the function module form and that packages are not sources', async ($: any, on: any) => {
  on('tool.describe', () => ({ description: 'Reads a file.' }));
  const out: any = await $.tool.describe({ tool: 'Read', description: 'Reads a file.', provider: { plugin: 'engine', tier: 'core' } } as any);
  expect(out.description).toContain('<function group>.fugr.<function module>.func.abap');
  expect(out.description).toContain('Packages (DEVC) are not readable sources');
});

test('a second Read within the TTL is served from the session cache; Edit still refetches', async ($: any, on: any) => {
  const fake = newFake(), reached: any[] = [];
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake); builtins(on, reached);
  await $.tool.call({ tool: 'Grep', path: 'abap:ZCL_FOO.CLAS', pattern: 'WRITE' });
  const again: any = await $.tool.call({ tool: 'Read', file_path: 'abap:ZCL_FOO.CLAS' });
  expect(again.result.file.content).toContain('WRITE / 1.');
  expect(calls(fake, 'abap_object_get_file_uri')).toHaveLength(1);
  expect(savedReads(fake)).toHaveLength(1);

  // Edit reads the current source itself (evidence check) and the readback; it never uses the cache.
  const edited: any = await $.tool.call({ tool: 'Edit', file_path: URI, old_string: '    WRITE / 1.', new_string: '    WRITE / 2.' });
  expect(edited.deny).toBeUndefined();
  expect(savedReads(fake)).toHaveLength(3);
  // The exact readback replaced the cached source: the next Read shows the new line without a fetch.
  const after: any = await $.tool.call({ tool: 'Read', file_path: URI });
  expect(after.result.file.content).toContain('WRITE / 2.');
  expect(savedReads(fake)).toHaveLength(3);
});

test('an adt-dev write call drops the cached source', async ($: any, on: any) => {
  const fake = newFake(), reached: any[] = [];
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake); builtins(on, reached);
  await $.tool.call({ tool: 'Read', file_path: URI });
  await $.tool.call({ tool: 'mcp__adt-dev__abap_unit_run_tests', destination: DEST } as any);
  await $.tool.call({ tool: 'Read', file_path: URI });
  expect(savedReads(fake)).toHaveLength(1);
  const activated: any = await $.tool.call({ tool: 'mcp__adt-dev__abap_object_activate', destination: DEST } as any);
  expect(activated.result).toBe('built-in ran');
  await $.tool.call({ tool: 'Read', file_path: URI });
  expect(savedReads(fake)).toHaveLength(2);
});

test('/abap-destination completes its argument from adt-dev\'s destinations', async ($: any, on: any) => {
  const fake = newFake();
  mock.env(on, {});
  adtServer(on, fake);
  on('prompt.autocomplete', () => ({ suggestions: [] }));
  const ask = (text: string, token: string) => ($.prompt as any).autocomplete({ text, cursor: text.length, token, start: text.length - token.length });
  const a4h: any = await ask('/abap-destination a4h', 'a4h');
  expect(a4h.suggestions).toEqual([{ text: 'A4H_000_USER_EN' }, { text: 'A4H_000_USER_DE', description: 'not logged in' }]);
  const o: any = await ask('/abap-destination O', 'O');
  expect(o.suggestions.map((s: any) => s.text)).toEqual(['OPT_100_U_EN', 'OTHER_001_USER_EN']);
  // Not the command's first argument: nothing added, and the listing was asked once.
  expect((await ask('/abap-destination A4H x', 'x') as any).suggestions).toEqual([]);
  expect((await ask('hello a4h', 'a4h') as any).suggestions).toEqual([]);
  expect(calls(fake, 'abap_destination_list')).toHaveLength(1);
});

test('/abap-destination completes from adt-dev\'s bare list of logged-on IDs', async ($: any, on: any) => {
  const fake: Fake = { ...newFake(), destinationTable: '[DEV_001_USER_EN, QAS_000_USER_EN, UXA_000_USER, SBX]' };
  mock.env(on, {});
  adtServer(on, fake);
  on('prompt.autocomplete', () => ({ suggestions: [] }));
  const ux: any = await ($.prompt as any).autocomplete({ text: '/abap-destination UX', cursor: 20, token: 'UX', start: 18 });
  expect(ux.suggestions).toEqual([{ text: 'UXA_000_USER' }]);
});

test('/abap-destination lists the destinations once its name is typed out, before any ID', async ($: any, on: any) => {
  const fake: Fake = { ...newFake(), destinationTable: '[DEV_001_USER_EN, QAS_000_USER_EN]' };
  mock.env(on, {});
  adtServer(on, fake);
  on('prompt.autocomplete', () => ({ suggestions: [] }));
  const ask = (text: string) => ($.prompt as any).autocomplete({ text, cursor: text.length, token: text.trim(), start: text.length - text.trimStart().length });
  // Offered ones (QAS by default) first.
  const rows = ['/abap-destination QAS_000_USER_EN', '/abap-destination DEV_001_USER_EN'];
  expect((await ask('/abap-destination') as any).suggestions.map((s: any) => s.text)).toEqual(rows);
  expect((await ask('/abap-destination') as any).suggestions[0]).toEqual({ text: '/abap-destination QAS_000_USER_EN', label: 'QAS_000_USER_EN' });
  // A name still being typed, another command, a lone slash, or the name later in the prompt: nothing added.
  expect((await ask('/abap') as any).suggestions).toEqual([]);
  expect((await ask('/abap-destina') as any).suggestions).toEqual([]);
  expect((await ask('/abap-status') as any).suggestions).toEqual([]);
  expect((await ask('/') as any).suggestions).toEqual([]);
  expect((await ($.prompt as any).autocomplete({ text: 'see /abap-destination', cursor: 21, token: '/abap-destination', start: 4 }) as any).suggestions).toEqual([]);
});

test('/abap-destination\'s argument hint names the logged-in destinations, offered first', async ($: any, on: any) => {
  const fake: Fake = { ...newFake(), destinationTable: '[DEV_001_USER_EN, QAS_000_USER_EN, PRD_100_USER_EN, SBX, TST_200_USER_EN]' };
  mock.env(on, {});
  adtServer(on, fake);
  on('command.describe', ($: any, e: any) => ({ description: e.description, argumentHint: e.argumentHint, isHidden: e.isHidden }));
  const describe = () => ($.command as any).describe({ command: 'abap-destination', description: 'Bind', argumentHint: '<destination or system ID>', isHidden: false, immediate: false, provider: { plugin: 'abap' } });
  const out: any = await describe();
  expect(out.argumentHint).toBe('<QAS_000_USER_EN | SBX | TST_200_USER_EN | 2 more>');
  expect(out.description).toBe('Bind');
});

test('/abap-destination keeps its generic argument hint while adt-dev lists nothing', async ($: any, on: any) => {
  const fake: Fake = { ...newFake(), destinationTable: '[]' };
  mock.env(on, {});
  adtServer(on, fake);
  on('command.describe', ($: any, e: any) => ({ description: e.description, argumentHint: e.argumentHint, isHidden: e.isHidden }));
  const out: any = await ($.command as any).describe({ command: 'abap-destination', description: 'Bind', argumentHint: '<destination or system ID>', isHidden: false, immediate: false, provider: { plugin: 'abap' } });
  expect(out.argumentHint).toBe('<destination or system ID>');
});

test('Read and Grep say whether the saved source is the active one', async ($: any, on: any) => {
  const fake = newFake();
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake);
  const context = (out: any) => JSON.stringify(out.context ?? out);
  expect(context(await $.tool.call({ tool: 'Read', file_path: URI }))).toContain('saved = active');
  expect(calls(fake, 'abap_object_read_file').map(call => call.args.version).sort()).toEqual(['ACTIVE', 'INACTIVE']);
  // An Edit leaves changes waiting for activation; the readback cache knows it without another fetch.
  await $.tool.call({ tool: 'Edit', file_path: URI, old_string: '    WRITE / 1.', new_string: '    WRITE / 2.' });
  expect(context(await $.tool.call({ tool: 'Grep', path: URI, pattern: 'WRITE' }))).toContain('changes not yet activated');
});

test('a Read reports unactivated changes, or an active version it cannot compare', async ($: any, on: any) => {
  const fake = newFake();
  fake.active = SOURCE.replace('WRITE / 1.', 'WRITE / 0.');
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake);
  const changed: any = await $.tool.call({ tool: 'Read', file_path: URI });
  expect(JSON.stringify(changed.context)).toContain('changes not yet activated');
  expect(changed.result.file.content).toContain('WRITE / 1.');
});

test('a never activated object reads as saved, with the comparison unknown', async ($: any, on: any) => {
  const fake = newFake();
  fake.active = undefined;
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake);
  const out: any = await $.tool.call({ tool: 'Read', file_path: URI });
  expect(out.result.file.content).toContain('ENDMETHOD.');
  expect(JSON.stringify(out.context)).toContain('could not be read for comparison');
});

test('a scoped Glob names the subpackages it covered, or says there are none', async ($: any, on: any) => {
  const fake = newFake();
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake);
  const none: any = await $.tool.call({ tool: 'Glob', pattern: '*.intf', path: 'abap:SAFF_CORE' } as any);
  expect(JSON.stringify(none.context)).toContain('in package SAFF_CORE only (it has no subpackages)');
  expect(calls(fake, 'abap_repository_search_object')[1]!.args).toEqual({ destination: DEST, pattern: '*', maximumResults: 50, objectTypes: ['DEVC'], packages: ['SAFF_CORE'] });
  fake.subpackages = ['SAFF_CORE_TEST', 'SAFF_CORE_AUX'];
  const some: any = await $.tool.call({ tool: 'Glob', pattern: '*.intf', path: 'abap:SAFF_CORE' } as any);
  expect(JSON.stringify(some.context)).toContain('in package SAFF_CORE and its subpackages SAFF_CORE_AUX, SAFF_CORE_TEST');
  expect(JSON.stringify(some.context)).toContain('not necessarily SAFF_CORE');
  // The whole system: no package listing.
  const before = calls(fake, 'abap_repository_search_object').length;
  await $.tool.call({ tool: 'Glob', pattern: 'abap:zfoo*' } as any);
  expect(calls(fake, 'abap_repository_search_object')).toHaveLength(before + 1);
});

test('@abap:<prefix> completes object names from one object search, narrowed locally as typing goes on', async ($: any, on: any) => {
  const fake = newFake(); mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST }); adtServer(on, fake);
  on('prompt.autocomplete', () => ({ suggestions: [{ text: '@src/zfoo.txt' }] }));
  const ask = (text: string) => ($.prompt as any).autocomplete({ text, cursor: text.length, token: text, start: 0 });
  const first: any = await ask('@abap:zfo');
  expect(first.suggestions).toEqual([
    { text: '@abap:ZFOO.FUGR', label: 'ZFOO.FUGR', description: 'Function Group · Group' },
    { text: '@abap:ZFOO_X.CLAS', label: 'ZFOO_X.CLAS', description: 'CLAS · Other' },
    { text: '@src/zfoo.txt' },
  ]);
  expect(calls(fake, 'abap_repository_search_object')[0]!.args).toEqual({ destination: DEST, pattern: 'ZFO*', maximumResults: 50 });
  const longer: any = await ask('@abap:zfoo_');
  expect(longer.suggestions.map((row: any) => row.text)).toEqual(['@abap:ZFOO_X.CLAS', '@src/zfoo.txt']);
  expect(calls(fake, 'abap_repository_search_object')).toHaveLength(1);
  // Too short, or not an @abap: token: only the engine's rows, and no search.
  expect((await ask('@abap:zf') as any).suggestions).toEqual([{ text: '@src/zfoo.txt' }]);
  expect((await ask('zfoo') as any).suggestions).toEqual([{ text: '@src/zfoo.txt' }]);
  expect(calls(fake, 'abap_repository_search_object')).toHaveLength(1);
});

test('@abap:<NAME> in a prompt attaches the source, and its lines count as read for Edit', async ($: any, on: any) => {
  const fake = newFake(), reached: any[] = [];
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST }); adtServer(on, fake); builtins(on, reached);
  const attached: any = await ($.prompt as any).mention({ mention: 'abap:ZCL_FOO', path: '/tmp/cwd/abap:ZCL_FOO' });
  expect(attached.deny).toBeUndefined();
  expect(attached.type).toBeNull();
  expect(attached.context[0]).toContain(`Mentioned @abap:ZCL_FOO: remote ABAP source (${DEST}).`);
  expect(attached.context[0]).toContain(`URI: ${URI}`);
  expect(attached.context[0]).toContain('7\t  METHOD run.');
  expect(attached.context[0]).toContain('Attached: whole source, 10 lines (1 KB).');
  const edited: any = await $.tool.call({ tool: 'Edit', file_path: URI, old_string: '  METHOD run.', new_string: '  METHOD run2.' });
  expect(edited.deny).toBeUndefined();
  expect(calls(fake, 'abap_object_edit_file')).toHaveLength(1);

  const range: any = await ($.prompt as any).mention({ mention: 'abap:ZCL_FOO#L2-3', path: '/tmp/cwd/abap:ZCL_FOO#L2-3' });
  expect(range.context[0]).toContain('Lines: 2-3 of 10');
  expect(range.context[0]).not.toContain('1\tCLASS');
  const bad: any = await ($.prompt as any).mention({ mention: 'abap:ZCL_FOO#L5-2', path: '/tmp/cwd/x' });
  expect(bad.deny).toContain('is not an ABAP object name');
  expect(reached).toHaveLength(0);
});

test('@abap: on an object over 2,000 lines / 48 KiB attaches its outline, records nothing read, and says so under the prompt', async ($: any, on: any) => {
  const fake = newFake(), reached: any[] = [];
  fake.source = fake.active = [...SOURCE.split('\n'), ...Array.from({ length: 2500 }, (_, i) => `* filler ${i}`)].join('\n');
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST }); adtServer(on, fake); builtins(on, reached);
  on('ui.render', { component: 'UserMessage' }, ($: any, e: any) => { const { Text } = $.ui.resolve(e); return Text({ children: e.props.text }); });
  const attached: any = await ($.prompt as any).mention({ mention: 'abap:ZCL_FOO', path: '/tmp/cwd/abap:ZCL_FOO' });
  const block = attached.context[0];
  expect(block).toContain('Attached: outline, not source: 2,510 lines (');
  expect(block).toContain('is over the 2,000 lines / 48 KiB a mention attaches whole.');
  expect(block).toContain('No lines count as read for Edit.');
  expect(block).toContain(`Methods (1)\n  RUN 7-9 (3)`);
  expect(block).not.toContain('\tCLASS zcl_foo');
  expect(calls(fake, 'abap_object_get_document_symbols')).toHaveLength(1);
  // The outline is not source: Edit still wants a Read first.
  const edited: any = await $.tool.call({ tool: 'Edit', file_path: URI, old_string: '  METHOD run.', new_string: '  METHOD run2.' });
  expect(edited.deny).toBeDefined();
  // A #L range is attached as mentioned, without the outline.
  const range: any = await ($.prompt as any).mention({ mention: 'abap:ZCL_FOO#L6-8', path: '/tmp/cwd/abap:ZCL_FOO#L6-8' });
  expect(range.context[0]).toContain('Attached: lines 6-8 as mentioned, of 2,510 lines (');
  expect(calls(fake, 'abap_object_get_document_symbols')).toHaveLength(1);
  // The person sees the same, under the prompt row that carries the mention.
  const row = await ($.ui as any).mount({ plugin: 'abap', surface: 'terminal', component: 'UserMessage',
    props: { text: 'explain @abap:ZCL_FOO please', origin: { kind: 'composer' }, isExpanded: false } });
  expect(await row.find({ text: /↳ @abap:ZCL_FOO: outline, not source: 2,510 lines/ })).toBeDefined();
  const other = await ($.ui as any).mount({ plugin: 'abap', surface: 'terminal', component: 'UserMessage',
    props: { text: 'no mention here', origin: { kind: 'composer' }, isExpanded: false } });
  expect(await other.find({ text: /↳/ })).toBeUndefined();
  expect(reached).toHaveLength(0);
});

test('@abap: on a large object without an outline falls back to its first window and says why', async ($: any, on: any) => {
  const fake = newFake();
  fake.source = fake.active = [...SOURCE.split('\n'), ...Array.from({ length: 2500 }, (_, i) => `* filler ${i}`)].join('\n');
  fake.symbolsFail = 'No document symbols for this object type.';
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST }); adtServer(on, fake);
  const attached: any = await ($.prompt as any).mention({ mention: 'abap:ZCL_FOO', path: '/tmp/cwd/abap:ZCL_FOO' });
  const block = attached.context[0];
  expect(block).toContain('Attached: lines 1-2000 only, of 2,510 lines (');
  expect(block).toContain('and its outline failed (No document symbols for this object type.).');
  expect(block).toContain('7\t  METHOD run.');
  const edited: any = await $.tool.call({ tool: 'Edit', file_path: URI, old_string: '  METHOD run.', new_string: '  METHOD run2.' });
  expect(edited.deny).toBeUndefined();
});

test('@abap: on a JSON file over the limit attaches a skeleton that parses; documentSymbol and a partial Read say the same', async ($: any, on: any) => {
  const fake = newFake(), reached: any[] = [];
  const messages = Array.from({ length: 900 }, (_, i) => ({ number: String(i).padStart(3, '0'), text: `Message text ${i}` }));
  fake.source = fake.active = JSON.stringify({ formatVersion: '1', header: { description: 'Basis texts', originalLanguage: 'de' }, messages }, null, 2);
  const MSAG = `abap:/repotree-v1/${DEST}/System%20Library/SDYN/Texts/Message%20Classes/00/00.msag.json`;
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST }); adtServer(on, fake); builtins(on, reached);
  const attached: any = await ($.prompt as any).mention({ mention: MSAG.slice(MSAG.indexOf('abap:')), path: `/tmp/cwd/${MSAG}` });
  const block: string = attached.context[0];
  expect(block).toContain('Attached: JSON skeleton, not the whole file: 3,609 lines (');
  expect(block).toContain('  messages: 900 items, lines 7-3608; Grep for "number": "000" finds one');
  expect(block).toContain('No lines count as read for Edit.');
  // Everything after the legend is one JSON document, with the first three messages.
  const skeleton = JSON.parse(block.slice(block.indexOf('\n\n{') + 2));
  expect(skeleton.messages).toHaveLength(3);
  expect(skeleton.header.description).toBe('Basis texts');
  // adt-dev has no outline for it, and isn't asked.
  expect(calls(fake, 'abap_object_get_document_symbols')).toHaveLength(0);

  const symbols: any = await $.tool.call({ tool: 'LSP', operation: 'documentSymbol', filePath: MSAG, line: 1, character: 1 } as any);
  expect(symbols.deny).toBeUndefined();
  expect(symbols.result.result).toContain(`JSON skeleton of ${MSAG}: 3,609 lines.`);
  expect(symbols.result.result).toContain('  messages: 900 items, lines 7-3608');
  expect(calls(fake, 'abap_object_get_document_symbols')).toHaveLength(0);

  const read: any = await $.tool.call({ tool: 'Read', file_path: MSAG, offset: 101, limit: 50 });
  expect(read.context.join('\n')).toContain('JSON window, not valid JSON on its own: line 101 is in messages[23] of 900, line 150 in messages[35] of 900.');
  const whole: any = await $.tool.call({ tool: 'Read', file_path: MSAG, limit: 5000, allow_large: true } as any);
  expect(whole.context.join('\n')).not.toContain('JSON window');
  expect(reached).toHaveLength(0);
});

test('@abap: on a large file that is not valid JSON falls back to its first window and says why', async ($: any, on: any) => {
  const fake = newFake();
  fake.source = fake.active = ['{ "broken": [', ...Array.from({ length: 2500 }, (_, i) => `  ${i},`)].join('\n');
  const FILE = `abap:/repotree-v1/${DEST}/System%20Library/X/zbroken.ktd.json`;
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST }); adtServer(on, fake);
  const attached: any = await ($.prompt as any).mention({ mention: FILE.slice(FILE.indexOf('abap:')), path: `/tmp/cwd/${FILE}` });
  expect(attached.context[0]).toContain('Attached: lines 1-2000 only, of 2,501 lines (');
  expect(attached.context[0]).toContain('and it is not valid JSON, or even its skeleton is over the limit.');
});

test('the conversation starts with an ABAP session block; a prompt after a change carries it again', async ($: any, on: any) => {
  const fake = newFake(), sent: any[] = [];
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST }); adtServer(on, fake);
  on('tool.call', () => ({ result: 'built-in ran' }));
  on('prompt.context', ($: any, e: any) => ({ blocks: e.blocks }));
  on('prompt.submit', ($: any, e: any) => { sent.push(e); return { text: e.text }; });
  const context: any = await ($.prompt as any).context({ blocks: [{ name: 'currentDate', text: 'today' }] });
  const block = context.blocks.find((b: any) => b.name === 'abapSession');
  expect(context.blocks[0].name).toBe('currentDate');
  expect(block.text).toContain(`ABAP destination: ${DEST} (system DEV, client 000, user USER, language EN).`);
  expect(block.text).toContain('Saved in this session, not activated: none.');
  // Typing out the block bound nothing: a session is created only by an abap: call.
  expect(calls(fake, 'abap_object_get_file_uri')).toHaveLength(0);

  await ($.prompt as any).submit({ text: 'hello' });
  expect(sent.at(-1).context ?? []).toEqual([]);

  await $.tool.call({ tool: 'Read', file_path: URI });
  await $.tool.call({ tool: 'Edit', file_path: URI, old_string: '    WRITE / 1.', new_string: '    WRITE / 2.' });
  await ($.prompt as any).submit({ text: 'next' });
  expect(sent.at(-1).context.join('\n')).toContain('The ABAP session changed:');
  expect(sent.at(-1).context.join('\n')).toContain('Saved in this session, not activated: ZCL_FOO.CLAS.');
  await ($.prompt as any).submit({ text: 'again' });
  expect(sent.at(-1).context ?? []).toEqual([]);

  // Activating the object (by name, without its type) clears it.
  await $.tool.call({ tool: 'mcp__adt-dev__abap_object_activate', destination: DEST, objectIdentifiers: [{ objectName: 'zcl_foo' }] } as any);
  await ($.prompt as any).submit({ text: 'after activation' });
  expect(sent.at(-1).context.join('\n')).toContain('Saved in this session, not activated: none.');
});

test('the chosen destination and the inactive set are kept in $.state for a reload or a resume', async ($: any, on: any) => {
  const fake = newFake();
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST }); adtServer(on, fake);
  on('tool.call', () => ({ result: 'built-in ran' }));
  const kept: any[] = [];
  on('state.set', ($: any, e: any, next: any) => { kept.push(e); return next(e); });
  await $.tool.call({ tool: 'mcp__abap__destination', destination: DEST } as any);
  await $.tool.call({ tool: 'Read', file_path: URI });
  await $.tool.call({ tool: 'Edit', file_path: URI, old_string: '    WRITE / 1.', new_string: '    WRITE / 2.' });
  const last = kept.at(-1);
  expect(last.plugin).toBe('abap');
  expect(last.key).toBe('session');
  expect(last.lasts).toBe('transcript');
  expect(last.value).toEqual({ destination: DEST, inactiveFor: DEST, inactive: [[URI, 'ZCL_FOO.CLAS']], told: null });
  // An unchanged value is not written again.
  const writes = kept.length;
  await $.tool.call({ tool: 'Grep', path: URI, pattern: 'WRITE' } as any);
  expect(kept.length).toBe(writes);
});

test('a later prompt.context (another turn, a resume) does not replace the block the model was given', async ($: any, on: any) => {
  const fake = newFake(), sent: any[] = [];
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST }); adtServer(on, fake);
  on('tool.call', () => ({ result: 'built-in ran' }));
  on('prompt.context', ($: any, e: any) => ({ blocks: e.blocks }));
  on('prompt.submit', ($: any, e: any) => { sent.push(e); return { text: e.text }; });
  await ($.prompt as any).context({ blocks: [] });
  await $.tool.call({ tool: 'Read', file_path: URI });
  await $.tool.call({ tool: 'Edit', file_path: URI, old_string: '    WRITE / 1.', new_string: '    WRITE / 2.' });
  // The engine sends a plugin's block with the first message only: this one never reaches the model.
  await ($.prompt as any).context({ blocks: [] });
  await ($.prompt as any).submit({ text: 'next' });
  expect(sent.at(-1).context.join('\n')).toContain('Saved in this session, not activated: ZCL_FOO.CLAS.');
});

test('a Read that finds saved = active clears an object this session saved', async ($: any, on: any) => {
  const fake = newFake(), sent: any[] = [];
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST }); adtServer(on, fake);
  on('tool.call', () => ({ result: 'built-in ran' }));
  on('prompt.context', ($: any, e: any) => ({ blocks: e.blocks }));
  on('prompt.submit', ($: any, e: any) => { sent.push(e); return { text: e.text }; });
  await ($.prompt as any).context({ blocks: [] });
  await $.tool.call({ tool: 'Read', file_path: URI });
  await $.tool.call({ tool: 'Edit', file_path: URI, old_string: '    WRITE / 1.', new_string: '    WRITE / 2.' });
  // Someone activated it elsewhere; an adt-dev write drops the cached source, so the next Read sees saved = active.
  fake.active = fake.source;
  await $.tool.call({ tool: 'mcp__adt-dev__abap_object_run_action', destination: DEST } as any);
  await $.tool.call({ tool: 'Read', file_path: URI });
  await ($.prompt as any).submit({ text: 'next' });
  expect(sent.at(-1).context ?? []).toEqual([]);
});

test('a remote tool row is labelled by its object; expanded, and for local paths, it is left alone', async ($: any, on: any) => {
  const fake = newFake(); mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST }); adtServer(on, fake);
  on('tool.call', () => ({ result: 'built-in ran' }));
  const inputs: any[] = [], outputs: any[] = [];
  on('ui.render', { component: 'ToolUse' }, ($: any, e: any) => { inputs.push(e.props.input); const { Text } = $.ui.resolve(e); return Text({ children: 'row' }); });
  on('ui.render', { component: 'ToolResult' }, ($: any, e: any) => { outputs.push(e.props.output); const { Text } = $.ui.resolve(e); return Text({ children: 'result' }); });
  // The session is bound by its first abap: call; a row for another destination then says which.
  await $.tool.call({ tool: 'Read', file_path: URI });
  const row = (tool: string, input: any, extra: any = {}) => ($.ui as any).mount({ plugin: 'abap', surface: 'terminal', component: 'ToolUse',
    props: { tool_use_id: `t${inputs.length}`, tool, input, isRunning: false, isErrored: false, isInterrupted: false, ...extra } });
  await row('Read', { file_path: URI, offset: 5 });
  await row('Read', { file_path: URI }, { isExpanded: true });
  await row('Grep', { pattern: 'x', path: 'abap:' });
  await row('Read', { file_path: '/tmp/local.txt' });
  await row('mcp__abap__run', { uri: URI.replace(DEST, 'QAS_000_USER_EN') });
  expect(inputs).toEqual([
    { file_path: 'abap:ZCL_FOO.clas.abap', offset: 5 },
    { file_path: URI },
    { pattern: 'x', path: 'abap:' },
    { file_path: '/tmp/local.txt' },
    { uri: 'abap:ZCL_FOO.clas.abap (QAS_000_USER_EN)' },
  ]);
  await ($.ui as any).mount({ plugin: 'abap', surface: 'terminal', component: 'ToolResult',
    props: { tool_use_id: 'r1', tool: 'Read', output: { type: 'text', file: { filePath: URI, content: 'x', numLines: 1, startLine: 1, totalLines: 1 } }, isErrored: false } });
  expect(outputs[0].file.filePath).toBe('abap:ZCL_FOO.clas.abap');
  expect(outputs[0].file.content).toBe('x');
});

test('an Edit with syntax errors tells the model as diagnostics and draws them under its result row', async ($: any, on: any) => {
  const fake = newFake();
  fake.checkText = `Errors:\n\n${URI.replace('zcl_foo.clas.abap', '')}\n\nzcl_foo.clas.abap\n8:4 "WRIT" is not a valid ABAP statement.`;
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST }); adtServer(on, fake);
  on('tool.call', () => ({ result: 'built-in ran' }));
  on('ui.render', { component: 'ToolResult' }, ($: any, e: any) => { const { Text } = $.ui.resolve(e); return Text({ children: 'diff' }); });
  await $.tool.call({ tool: 'Read', file_path: URI });
  const edited: any = await $.tool.call({ tool: 'Edit', file_path: URI, old_string: '    WRITE / 1.', new_string: '    WRIT / 1.', tool_use_id: 'toolu_edit1' } as any);
  expect(edited.deny).toBeUndefined();
  expect(edited.findings).toBeUndefined();
  expect(calls(fake, 'abap_object_check')[0]!.args.allMessages).toBeUndefined();
  const context = edited.context.join('\n');
  expect(context).toContain('Syntax check after save: 1 error, 0 warnings.');
  expect(context).toContain('  ✘ [Line 8:5] "WRIT" is not a valid ABAP statement.');
  expect(context).toContain('cannot be activated until the errors are fixed');

  const row = await ($.ui as any).mount({ plugin: 'abap', surface: 'terminal', component: 'ToolResult', requestId: 'toolu_edit1',
    props: { tool_use_id: 'toolu_edit1', tool: 'Edit', output: edited.result, isErrored: false } });
  expect(await row.find({ text: 'diff' })).toBeDefined();
  expect(await row.find({ text: /✘ \[Line 8:5\] "WRIT" is not a valid ABAP statement\./ })).toBeDefined();
  // A clean Edit draws nothing extra.
  fake.checkText = 'Check successful';
  const clean: any = await $.tool.call({ tool: 'Edit', file_path: URI, old_string: '    WRIT / 1.', new_string: '    WRITE / 1.', tool_use_id: 'toolu_edit2' } as any);
  expect(clean.context.join('\n')).toContain('no errors or warnings');
  const plain = await ($.ui as any).mount({ plugin: 'abap', surface: 'terminal', component: 'ToolResult', requestId: 'toolu_edit2',
    props: { tool_use_id: 'toolu_edit2', tool: 'Edit', output: clean.result, isErrored: false } });
  expect(await plain.find({ text: /✘/ })).toBeUndefined();
});

// mcp__abap__run is answered at tool.run, after the permission check: a refusing check (as in plan
// mode, or default mode with nobody to ask) stops it before the sidecar starts. The kit sets no
// permission mode, so a tool.check hook stands in for the engine's verdict.
test('a class run waits for the permission check: refused, it never starts the sidecar', async ($: any, on: any) => {
  const fake = newFake(), opened: any[] = [];
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake);
  on('process.hookEnv', ($: any, e: any) => { opened.push(e); throw new Error('no sidecar in this test'); });
  on('tool.check', ($: any, e: any, next: any) => e.tool === 'mcp__abap__run' ? { decision: 'deny', reason: 'plan mode: not read-only' } : next(e));
  const out: any = await $.tool.call({ tool: 'mcp__abap__run', uri: URI } as any);
  expect(out.isError).toBe(true);
  expect(out.text).toContain('plan mode');
  expect(opened).toHaveLength(0);
});

test('an allowed class run reaches the sidecar', async ($: any, on: any) => {
  const fake = newFake(), opened: any[] = [];
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake);
  on('process.hookEnv', ($: any, e: any) => { opened.push(e); throw new Error('no sidecar in this test'); });
  on('tool.check', () => ({ decision: 'allow' }));
  await $.tool.call({ tool: 'mcp__abap__run', uri: URI } as any);
  expect(opened).toHaveLength(1);
});

test('object search is answered ahead of the permission check, so a refusing check does not stop it', async ($: any, on: any) => {
  const fake = newFake();
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake);
  on('tool.check', () => ({ decision: 'deny', reason: 'refuses everything' }));
  const out: any = await $.tool.call({ tool: 'mcp__abap__search', pattern: 'ZCL_*' } as any);
  expect(out.deny).toBeUndefined();
  expect(calls(fake, 'abap_repository_search_object')).toHaveLength(1);
});

// M3: a fake language-server sidecar on the process events. `replies` says, per opened child (in order), whether
// it answers; a silent child's reads wait until it is closed, then end with an exit. The engine hands the plugin
// its own tokens, so children are numbered by the order their tokens first appear.
function sidecar(on: any, replies: boolean[], answer: (request: any) => unknown = () => []) {
  const state = { opened: 0, closed: [] as number[], sent: [] as any[] };
  const children = new Map<unknown, number>();
  const child = (token: unknown) => { if (!children.has(token)) children.set(token, children.size); return children.get(token)!; };
  const waiting = new Map<number, (piece: any) => void>();
  const queued = new Map<number, any[]>();
  on('process.hookEnv', () => ({ value: {} }));
  on('process.open', () => { state.opened++; return { value: { token: `child${state.opened}` } }; });
  on('process.send', ($: any, e: any) => {
    const request = JSON.parse(e.text), n = child(e.token);
    state.sent.push({ child: n, ...request });
    if (replies[n]) {
      const piece = { stream: 'stdout', text: JSON.stringify({ id: request.id, result: answer(request) }) + '\n' };
      const resolve = waiting.get(n);
      if (resolve) { waiting.delete(n); resolve({ value: piece }); } else queued.set(n, [...(queued.get(n) ?? []), piece]);
    }
    return { value: undefined };
  });
  on('process.read', ($: any, e: any) => {
    const n = child(e.token), ready = queued.get(n)?.shift();
    if (ready) return { value: ready };
    return new Promise(resolve => waiting.set(n, resolve));
  });
  on('process.close', ($: any, e: any) => {
    const n = child(e.token);
    state.closed.push(n);
    waiting.get(n)?.({ value: { exit: { code: null, signal: 'SIGKILL' } } });
    waiting.delete(n);
    return { value: undefined };
  });
  on('process.end', () => ({ value: undefined }));
  return state;
}

test('a language-server request that gets no answer times out, restarts the sidecar, and blocks no cached Read', async ($: any, on: any) => {
  const fake = newFake();
  const clock = mock.clock(on);
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake);
  const child = sidecar(on, [false, true]);
  await $.tool.call({ tool: 'Read', file_path: URI });

  let settled = false;
  const hung = $.tool.call({ tool: 'LSP', operation: 'findReferences', filePath: URI, line: 8, character: 5 } as any).then((out: any) => { settled = true; return out; });
  await clock.settle();
  expect(child.sent).toHaveLength(1);

  // While the request hangs, a Read of the cached URI answers.
  const read: any = await $.tool.call({ tool: 'Read', file_path: URI });
  expect(read.result.file.content).toContain('ENDCLASS.');
  expect(settled).toBe(false);

  await clock.advance(4 * 60_000);
  expect(settled).toBe(false);
  await clock.advance(60_000);
  const out: any = await hung;
  expect(out.deny).toContain('did not answer within 5 min');
  expect(child.closed).toEqual([0]);

  // The next request starts a fresh sidecar and gets its own answer.
  const next: any = await $.tool.call({ tool: 'LSP', operation: 'findReferences', filePath: URI, line: 8, character: 5 } as any);
  expect(next.deny).toBeUndefined();
  expect(child.opened).toBe(2);
  expect(child.sent.map(sent => sent.child)).toEqual([0, 1]);
});

test('Read marks a window the size budget cut with truncatedByTokenCap, as native does, and a line-limit cut not', async ($: any, on: any) => {
  const fake: Fake = { ...newFake(), source: Array.from({ length: 300 }, (_, i) => `* ${String(i).padStart(4, '0')} ${'x'.repeat(200)}`).join('\n') };
  fake.active = fake.source;
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake); builtins(on, []);
  const wide: any = await $.tool.call({ tool: 'Read', file_path: URI });
  expect(wide.result.file.truncatedByTokenCap).toBe(true);
  expect(wide.result.file.numLines).toBeLessThan(200);
  const narrow: any = await $.tool.call({ tool: 'Read', file_path: URI, limit: 5 });
  expect('truncatedByTokenCap' in narrow.result.file).toBe(false);
});

test('LSP moves a cursor off blanks and keywords onto the nearest identifier, or the one query names, and says so', async ($: any, on: any) => {
  const fake = newFake();
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake);
  const child = sidecar(on, [true]);
  // Line 7 of SOURCE is "  METHOD run.".
  const start: any = await $.tool.call({ tool: 'LSP', operation: 'hover', filePath: URI, line: 7, character: 1 } as any);
  expect(child.sent.at(-1)!.position).toEqual({ line: 6, character: 9 });
  expect(start.context[0]).toBe('Position 7:1 moved to 7:10 (run), the nearest identifier.');
  expect(start.result.result).toContain('No hover information available.');
  const named: any = await $.tool.call({ tool: 'LSP', operation: 'findReferences', filePath: URI, line: 7, character: 1, query: 'method' } as any);
  expect(child.sent.at(-1)!.position).toEqual({ line: 6, character: 2 });
  expect(named.context[0]).toBe('Position 7:1 moved to 7:3 (METHOD), the nearest identifier named by query.');
  const on_word: any = await $.tool.call({ tool: 'LSP', operation: 'findReferences', filePath: URI, line: 7, character: 11 } as any);
  expect(child.sent.at(-1)!.position).toEqual({ line: 6, character: 10 });
  expect(on_word.context[0]).not.toContain('moved');
  const past: any = await $.tool.call({ tool: 'LSP', operation: 'hover', filePath: URI, line: 7, character: 40 } as any);
  expect(past.deny).toContain('character 40 is past the end of the line (13 characters)');
  expect(child.sent).toHaveLength(3);
});

test('a class run has no deadline: it still waits after the language-server timeout', async ($: any, on: any) => {
  const fake = newFake();
  const clock = mock.clock(on);
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake);
  const child = sidecar(on, [false]);
  on('tool.check', () => ({ decision: 'allow' }));
  let settled = false;
  $.tool.call({ tool: 'mcp__abap__run', uri: URI } as any).then(() => { settled = true; });
  await clock.settle();
  await clock.advance(10 * 60_000);
  expect(settled).toBe(false);
  expect(child.closed).toEqual([]);
});

test('an Edit and a Read of the same URI stay ordered: the Read after the Edit sees the saved text', async ($: any, on: any) => {
  const fake = newFake();
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake);
  await $.tool.call({ tool: 'Read', file_path: URI });
  const edit = $.tool.call({ tool: 'Edit', file_path: URI, old_string: '    WRITE / 1.', new_string: '    WRITE / 2.' });
  const read = $.tool.call({ tool: 'Read', file_path: URI });
  const [edited, after]: any[] = await Promise.all([edit, read]);
  expect(edited.isError).toBeUndefined();
  expect(after.result.file.content).toContain('WRITE / 2.');
});

test('with adtServer my-adt, the destination guard and the cache drop follow that server', { options: { adtServer: 'my-adt' } }, async ($: any, on: any) => {
  const fake = newFake(), reached: any[] = [];
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST });
  adtServer(on, fake); builtins(on, reached);
  const wrong: any = await $.tool.call({ tool: 'mcp__my-adt__abap_object_activate', destination: 'OTHER_001_USER_EN' } as any);
  expect(wrong.deny).toContain(`bound to ABAP destination ${DEST}`);
  // Another server's tool of the same name is not this session's to guard.
  const other: any = await $.tool.call({ tool: 'mcp__adt-dev__abap_object_activate', destination: 'OTHER_001_USER_EN' } as any);
  expect(other.deny).toBeUndefined();

  await $.tool.call({ tool: 'Read', file_path: URI });
  const fetched = calls(fake, 'abap_object_read_file').length;
  await $.tool.call({ tool: 'Read', file_path: URI });
  expect(calls(fake, 'abap_object_read_file')).toHaveLength(fetched);
  await $.tool.call({ tool: 'mcp__my-adt__abap_object_activate', destination: DEST } as any);
  await $.tool.call({ tool: 'Read', file_path: URI });
  expect(calls(fake, 'abap_object_read_file').length).toBeGreaterThan(fetched);
  expect(fake.calls.every(call => call.server === 'my-adt')).toBe(true);
});

// The session's tool pool and adt-dev's connection, for the contract check: every required tool, less the dropped ones.
const REQUIRED = ['abap_destination_list', 'abap_object_get_file_uri', 'abap_object_read_file', 'abap_object_list_file_uris', 'abap_object_get_document_symbols', 'abap_object_edit_file', 'abap_object_check', 'abap_object_validate_creation', 'abap_object_create', 'abap_transport_get_request', 'abap_transport_create_request', 'abap_repository_search_object'];
function toolPool(on: any, drop: string[] = [], connected = true) {
  on('mcp.connect', () => ({ value: connected ? { isConnected: true, server: 'adt-dev' } : { isConnected: false, reason: 'failed', message: 'adt-dev failed to connect.' } }));
  on('tool.list', () => ({ value: [{ name: 'Read' }, { name: 'mcp__other__abap_object_check' }, ...REQUIRED.filter(t => !drop.includes(t)).map(t => ({ name: `mcp__adt-dev__${t}` }))] }));
}

test('/abap-status ends with the ADT contract: all tools there', async ($: any, on: any) => {
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST }); adtServer(on, newFake()); toolPool(on);
  const out: any = await $.command.run({ command: 'abap-status', args: '' });
  expect(out.text).toContain(`"destination": "${DEST}"`);
  expect(out.text).toContain('ADT contract: targets ADT 1.2.1 (ADT MCP Server 3.62.1)');
  expect(out.text).toContain(`✓ adt-dev offers all ${REQUIRED.length} tools the mod calls`);
});

test('/abap-status names the tools adt-dev lacks, what breaks and where to get ADT 1.2.1; the logo and the model are told too', async ($: any, on: any) => {
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST }); adtServer(on, newFake()); toolPool(on, ['abap_object_list_file_uris']);
  on('ui.render', { component: 'Welcome' }, ($: any, e: any) => { const { Text } = $.ui.resolve(e); return Text({ children: 'logo' }); });
  on('prompt.context', ($: any, e: any) => ({ blocks: e.blocks }));
  const out: any = await $.command.run({ command: 'abap-status', args: '' });
  expect(out.text).toContain('✗ adt-dev lacks 1 tool of the 12 the mod calls:');
  expect(out.text).toContain('abap_object_list_file_uris: class outlines with includes, Grep on function groups');
  expect(out.text).toContain('Install ADT 1.2.1: https://marketplace.visualstudio.com/items?itemName=SAPSE.adt-vscode');
  const logo = await ($.ui as any).mount({ plugin: 'abap', surface: 'terminal', component: 'Welcome',
    props: { version: '2.1.0', model: '', plan: '', cwd: '', agent: null, isLive: true } });
  expect(await logo.find({ text: 'abap: adt-dev lacks 1 tool the mod needs (targets ADT 1.2.1) · /abap-status' })).toBeDefined();
  const context: any = await ($.prompt as any).context({ blocks: [] });
  const block = context.blocks.find((b: any) => b.name === 'abapSession');
  expect(block.text).toContain('adt-dev lacks abap_object_list_file_uris, which the mod (written for ADT 1.2.1 (ADT MCP Server 3.62.1)) calls.');
});

test('while adt-dev is not connected, the logo and the block say nothing of the contract', async ($: any, on: any) => {
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST }); adtServer(on, newFake()); toolPool(on, ['abap_object_check'], false);
  on('ui.render', { component: 'Welcome' }, ($: any, e: any) => { const { Text } = $.ui.resolve(e); return Text({ children: 'logo' }); });
  on('prompt.context', ($: any, e: any) => ({ blocks: e.blocks }));
  const logo = await ($.ui as any).mount({ plugin: 'abap', surface: 'terminal', component: 'Welcome',
    props: { version: '2.1.0', model: '', plan: '', cwd: '', agent: null, isLive: true } });
  expect(await logo.find({ text: /lacks/ })).toBeUndefined();
  const context: any = await ($.prompt as any).context({ blocks: [] });
  expect(context.blocks.find((b: any) => b.name === 'abapSession').text).not.toContain('lacks');
  const out: any = await $.command.run({ command: 'abap-status', args: '' });
  expect(out.text).toContain('adt-dev not connected: adt-dev failed to connect. Check /mcp.');
});

// The user's ADT MCP server runs as sap-adt while the option still says adt-dev: /mcp has no adt-dev at all.
function misnamed(on: any, servers: string[] = []) {
  on('mcp.connect', () => ({ value: { isConnected: false, reason: 'unlisted', message: 'No MCP server named adt-dev.' } }));
  on('tool.list', () => ({ value: [{ name: 'Read' }, ...REQUIRED.map(t => ({ name: `mcp__sap-adt__${t}` }))] }));
  on('mcp.call', ($: any, e: any) => { servers.push(e.server); return { value: { content: [{ type: 'text', text: `No MCP server named ${e.server}.` }], isError: true } }; });
}

test('a server name /mcp does not list: the logo, the block, /abap-status and /abap-destination point at /config', async ($: any, on: any) => {
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST }); misnamed(on);
  on('ui.render', { component: 'Welcome' }, ($: any, e: any) => { const { Text } = $.ui.resolve(e); return Text({ children: 'logo' }); });
  on('prompt.context', ($: any, e: any) => ({ blocks: e.blocks }));
  const logo = await ($.ui as any).mount({ plugin: 'abap', surface: 'terminal', component: 'Welcome',
    props: { version: '2.1.0', model: '', plan: '', cwd: '', agent: null, isLive: true } });
  expect(await logo.find({ text: 'abap: no MCP server "adt-dev" (found: sap-adt) · set /config → abap → ADT MCP server · /abap-status' })).toBeDefined();
  const context: any = await ($.prompt as any).context({ blocks: [] });
  const block = context.blocks.find((b: any) => b.name === 'abapSession').text;
  expect(block).toContain('The ADT MCP server "adt-dev" is not in this session, so abap: paths fail. Servers that offer ADT tools: sap-adt.');
  expect(block).toContain("never call another server's abap_ tools instead");
  const status: any = await $.command.run({ command: 'abap-status', args: '' });
  expect(status.text).toContain('✗ No MCP server named "adt-dev" in this session. Set your ADT MCP server\'s name, as /mcp lists it, in /config → abap → ADT MCP server. Servers that offer ADT tools: sap-adt.');
  const listed: any = await $.command.run({ command: 'abap-destination', args: '' });
  expect(listed.text).toContain('No MCP server named "adt-dev"');
  const read: any = await $.tool.call({ tool: 'Read', file_path: 'abap:ZCL_FOO' });
  expect(JSON.stringify(read)).toContain('/config → abap → ADT MCP server');
});

test('a misnamed server is only named, never used: no call reaches sap-adt', async ($: any, on: any) => {
  const servers: string[] = [];
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST }); misnamed(on, servers);
  await $.tool.call({ tool: 'Read', file_path: 'abap:ZCL_FOO' });
  await $.command.run({ command: 'abap-destination', args: '' });
  expect(servers.length).toBeGreaterThan(0);
  expect(servers.every(server => server === 'adt-dev')).toBe(true);
});

test('with adtServer sap-adt, the block names that server and its tool prefix', { options: { adtServer: 'sap-adt' } }, async ($: any, on: any) => {
  mock.env(on, { CLAUDE_CODE_ABAP_DESTINATION: DEST }); adtServer(on, newFake());
  on('prompt.context', ($: any, e: any) => ({ blocks: e.blocks }));
  const context: any = await ($.prompt as any).context({ blocks: [] });
  expect(context.blocks.find((b: any) => b.name === 'abapSession').text).toContain('ADT MCP server calls (sap-adt, tools mcp__sap-adt__*) go there.');
});
