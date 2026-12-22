// Minimal JSON-RPC 2.0 over a byte stream with LSP Content-Length framing.
// No dependencies; only what the ADT sidecar needs: requests with timeouts,
// notifications, and a handler for server-to-client requests.
import type { Duplex } from 'node:stream';

export class LspError extends Error {
  code: number;
  data: unknown;
  constructor(message: string, code: number, data?: unknown) {
    super(message);
    this.name = 'LspError';
    this.code = code;
    this.data = data;
  }
}

type Pending = { method: string; resolve: (value: any) => void; reject: (error: Error) => void; timer: NodeJS.Timeout | undefined };
type RequestHandler = (method: string, params: any) => unknown | Promise<unknown>;
type NotificationHandler = (method: string, params: any) => void;

const INTERNAL_ERROR = -32603;

export class LspConnection {
  #stream: Duplex;
  #buffer: Buffer = Buffer.alloc(0);
  #nextId = 1;
  #pending = new Map<number | string, Pending>();
  #requestHandler: RequestHandler | null = null;
  #notificationHandler: NotificationHandler | null = null;
  #closeHandlers: Array<() => void> = [];
  #closed = false;
  #listening = false;

  constructor(stream: Duplex) {
    this.#stream = stream;
  }

  get closed(): boolean { return this.#closed; }

  onRequest(handler: RequestHandler): void { this.#requestHandler = handler; }
  onNotification(handler: NotificationHandler): void { this.#notificationHandler = handler; }
  onClose(handler: () => void): void { this.#closeHandlers.push(handler); }

  listen(): void {
    if (this.#listening) return;
    this.#listening = true;
    this.#stream.on('data', this.#onData);
    this.#stream.on('error', this.#onEnd);
    this.#stream.on('close', this.#onEnd);
    this.#stream.on('end', this.#onEnd);
  }

  // timeoutMs undefined or 0 means no timeout.
  request<T = any>(method: string, params?: unknown, timeoutMs?: number): Promise<T> {
    if (this.#closed) return Promise.reject(new Error(`Connection closed: ${method}`));
    const id = this.#nextId++;
    return new Promise<T>((resolve, reject) => {
      let timer: NodeJS.Timeout | undefined;
      if (timeoutMs) {
        timer = setTimeout(() => {
          this.#pending.delete(id);
          try { this.notify('$/cancelRequest', { id }); } catch { /* connection may be gone */ }
          reject(new Error(`Timed out: ${method}`));
        }, timeoutMs);
      }
      this.#pending.set(id, { method, resolve, reject, timer });
      try {
        this.#send({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) });
      } catch (error) {
        clearTimeout(timer);
        this.#pending.delete(id);
        reject(error as Error);
      }
    });
  }

  notify(method: string, params?: unknown): void {
    if (this.#closed) throw new Error(`Connection closed: ${method}`);
    this.#send({ jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) });
  }

  // Rejects everything still pending and detaches from the stream (does not destroy it).
  dispose(): void {
    this.#finish(new Error('Connection disposed'));
    this.#stream.off('data', this.#onData);
  }

  #send(message: object): void {
    if (this.#stream.destroyed || !this.#stream.writable) throw new Error('Connection is not writable');
    const body = Buffer.from(JSON.stringify(message), 'utf8');
    this.#stream.write(Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, 'ascii'), body]));
  }

  #onData = (chunk: Buffer): void => {
    this.#buffer = this.#buffer.length ? Buffer.concat([this.#buffer, chunk]) : chunk;
    for (;;) {
      const headerEnd = this.#buffer.indexOf('\r\n\r\n');
      if (headerEnd < 0) return;
      const match = /^content-length:\s*(\d+)/im.exec(this.#buffer.subarray(0, headerEnd).toString('ascii'));
      if (!match) {
        // Unrecoverable framing error: drop the garbage up to the header terminator.
        this.#buffer = this.#buffer.subarray(headerEnd + 4);
        continue;
      }
      const length = Number(match[1]);
      const start = headerEnd + 4;
      if (this.#buffer.length < start + length) return;
      const body = this.#buffer.subarray(start, start + length).toString('utf8');
      this.#buffer = this.#buffer.subarray(start + length);
      let message: any;
      try { message = JSON.parse(body); } catch { continue; }
      this.#dispatch(message);
    }
  };

  #onEnd = (): void => { this.#finish(new Error('Connection closed')); };

  #finish(reason: Error): void {
    const wasClosed = this.#closed;
    this.#closed = true;
    for (const [id, pending] of this.#pending) {
      clearTimeout(pending.timer);
      this.#pending.delete(id);
      pending.reject(new Error(`${reason.message}: ${pending.method}`));
    }
    if (!wasClosed) for (const handler of this.#closeHandlers) { try { handler(); } catch { /* ignore */ } }
  }

  #dispatch(message: any): void {
    if (message === null || typeof message !== 'object') return;
    if (typeof message.method === 'string') {
      if (message.id !== undefined && message.id !== null) void this.#handleRequest(message);
      else if (this.#notificationHandler) {
        try { this.#notificationHandler(message.method, message.params); } catch { /* ignore handler failures */ }
      }
      return;
    }
    const pending = this.#pending.get(message.id);
    if (!pending) return;
    this.#pending.delete(message.id);
    clearTimeout(pending.timer);
    if (message.error) pending.reject(new LspError(String(message.error.message ?? 'Request failed'), Number(message.error.code ?? INTERNAL_ERROR), message.error.data));
    else pending.resolve(message.result);
  }

  async #handleRequest(message: any): Promise<void> {
    let reply: object;
    try {
      if (!this.#requestHandler) throw new LspError(`Method not found: ${message.method}`, -32601);
      const result = await this.#requestHandler(message.method, message.params);
      reply = { jsonrpc: '2.0', id: message.id, result: result === undefined ? null : result };
    } catch (error) {
      const code = typeof (error as any)?.code === 'number' ? (error as any).code : INTERNAL_ERROR;
      reply = { jsonrpc: '2.0', id: message.id, error: { code, message: (error as Error)?.message ?? String(error) } };
    }
    try { this.#send(reply); } catch { /* connection gone */ }
  }
}
