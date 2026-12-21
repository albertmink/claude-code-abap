// Placeholder language server: its only job is to make Claude Code offer the LSP tool for .abap.
// Every abap: request is answered by the mod before it reaches this process.
let buffer = Buffer.alloc(0);

function send(message: object): void {
  const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...message }));
  process.stdout.write(`Content-Length: ${body.length}\r\n\r\n`);
  process.stdout.write(body);
}

process.stdin.on('data', (chunk: Buffer) => {
  buffer = Buffer.concat([buffer, chunk]);
  for (;;) {
    const header = buffer.indexOf('\r\n\r\n');
    if (header < 0) return;
    const length = Number(/Content-Length: (\d+)/i.exec(buffer.subarray(0, header).toString())?.[1]);
    if (buffer.length < header + 4 + length) return;
    const message = JSON.parse(buffer.subarray(header + 4, header + 4 + length).toString());
    buffer = buffer.subarray(header + 4 + length);
    if (message.method === 'exit') process.exit(0);
    if (message.id === undefined) continue;
    if (message.method === 'initialize') send({ id: message.id, result: { capabilities: {} } });
    else if (message.method === 'shutdown') send({ id: message.id, result: null });
    else send({ id: message.id, error: { code: -32601, message: 'This server only exists for remote abap: paths, which claude-code-abap answers.' } });
  }
});
