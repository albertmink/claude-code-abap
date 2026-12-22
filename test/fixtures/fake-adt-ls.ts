#!/usr/bin/env node
// Fake adt-ls: connects back to --socket=<port> and answers just enough LSP for the sidecar tests.
// FAKE_ADT_LOG: file that receives one JSON line per received message (and a leading "start" record).
import { connect } from 'node:net';
import { appendFileSync } from 'node:fs';
import { LspConnection, LspError } from '../../sidecar/lsp-connection.ts';

if (process.env.ABAP_TEST_EXIT === '1') process.exit(2);
const logPath = process.env.FAKE_ADT_LOG;
const record = (entry: object): void => { if (logPath) appendFileSync(logPath, `${JSON.stringify(entry)}\n`); };
const port = Number(process.argv.find(arg => arg.startsWith('--socket='))!.split('=')[1]);
record({ start: true, args: process.argv.slice(2), env: { SNC_LIB: process.env.SNC_LIB ?? null, SNC_LIB_64: process.env.SNC_LIB_64 ?? null } });

const socket = connect(port, '127.0.0.1');
const connection = new LspConnection(socket);
const tokenized = new Set<string>();

connection.onRequest((method, params) => {
  record({ method, params });
  switch (method) {
    case 'initialize':
      if (!params.initializationOptions?.userAgentInfos?.length) throw new Error('Missing ADT client metadata');
      return { capabilities: {}, serverInfo: { name: 'fake-adt', version: '1' } };
    case 'adtLs/destinations/syncDestinationsOnStartup':
      if (process.env.ABAP_TEST_LEGACY === '1') throw new LspError('Unsupported request method', -32601);
      return null;
    case 'adtLs/destinations/ensureLoggedOn':
      return { destinationId: params, logonState: process.env.ABAP_TEST_LOGON ?? 'connected' };
    case 'textDocument/semanticTokens/full':
      tokenized.add(params.textDocument.uri);
      return { data: [] };
    case 'textDocument/definition':
      return [{ uri: params.textDocument.uri, range: { start: params.position, end: params.position } }];
    case 'textDocument/hover':
      return tokenized.has(params.textDocument.uri) || params.textDocument.uri.endsWith('.json') ? { contents: 'hover text' } : null;
    case 'textDocument/references':
      return [{ uri: params.textDocument.uri, includeDeclaration: params.context?.includeDeclaration }];
    case 'textDocument/documentSymbol':
      return [{ name: 'SYM', position: params.position ?? null }];
    case 'adtLs/run/runApplication':
      return `console output for ${params}`;
    case 'shutdown':
      return null;
    default:
      return null;
  }
});
connection.onNotification((method, params) => {
  record({ method, params });
  if (method === 'exit') process.exit(0);
});
socket.on('close', () => process.exit(0));
socket.on('error', () => process.exit(1));
connection.listen();
