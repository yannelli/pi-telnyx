import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";

type Id = number | string;
export type Params = Record<string, unknown>;
export type Handler = (method: string, params: Params, signal: AbortSignal) => Promise<unknown>;

interface Message {
  jsonrpc: string;
  id?: Id;
  method?: string;
  params?: Params;
  result?: unknown;
  error?: { code: number; message: string };
}

export class RpcError extends Error {
  readonly code: number;

  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

export class Peer {
  // The two ends of the pipe number their requests independently.
  #nextId = 1;
  readonly #pending = new Map<Id, (reply: Message) => void>();
  readonly #running = new Map<Id, AbortController>();
  readonly #output: Writable;
  #closed?: Error;

  constructor(input: Readable, output: Writable, handle: Handler, onClose: () => void) {
    this.#output = output;
    const lines = createInterface({ input, crlfDelay: Infinity });
    // A tool may be waiting on a dialog. Keep reading replies, keystrokes and cancellations.
    lines.on("line", (line) => void this.#receive(line, handle));
    lines.on("close", onClose);
  }

  close(error: Error): void {
    this.#closed = error;
    for (const reply of this.#pending.values()) reply({ jsonrpc: "2.0", error: { code: -32603, message: error.message } });
    for (const controller of this.#running.values()) controller.abort();
  }

  #send(message: object): void {
    if (!this.#closed) this.#output.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  }

  notify(method: string, params: Params = {}): void {
    this.#send({ method, params });
  }

  async request<T>(method: string, params: Params, signal?: AbortSignal): Promise<T> {
    if (this.#closed) throw this.#closed;
    signal?.throwIfAborted();
    const id = this.#nextId++;
    const cancel = () => this.notify("$/cancelRequest", { id });
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      const reply = await new Promise<Message>((resolve) => {
        this.#pending.set(id, resolve);
        this.#send({ id, method, params });
      });
      if (reply.error) throw new RpcError(reply.error.code, reply.error.message);
      return reply.result as T;
    } finally {
      this.#pending.delete(id);
      signal?.removeEventListener("abort", cancel);
    }
  }

  async #receive(line: string, handle: Handler): Promise<void> {
    let message: Message;
    try {
      message = JSON.parse(line);
    } catch {
      this.#send({ id: null, error: { code: -32700, message: "Invalid JSON" } });
      return;
    }
    if (message?.jsonrpc !== "2.0") {
      this.#send({ id: null, error: { code: -32600, message: "Invalid JSON-RPC request" } });
      return;
    }
    const { id, method, params = {} } = message;
    if (!method) {
      if (id !== undefined) this.#pending.get(id)?.(message);
      return;
    }
    if (method === "$/cancelRequest") {
      this.#running.get(params.id as Id)?.abort();
      return;
    }
    const controller = new AbortController();
    if (id !== undefined) this.#running.set(id, controller);
    try {
      const result = await handle(method, params, controller.signal);
      if (id !== undefined) this.#send({ id, result: result ?? null });
    } catch (error) {
      const code = controller.signal.aborted ? -32800 : error instanceof RpcError ? error.code : -32603;
      const message = error instanceof Error ? error.message : String(error);
      if (id !== undefined) this.#send({ id, error: { code, message } });
      else console.error(`error: ${method}: ${message}`);
    } finally {
      if (id !== undefined) this.#running.delete(id);
    }
  }
}
