import { createInterface } from "node:readline";

type Id = number | string;
export type Params = Record<string, unknown>;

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

// The two ends of the pipe number their requests independently.
let nextId = 1;
const pending = new Map<Id, (reply: Message) => void>();
const running = new Map<Id, AbortController>();

function send(message: object): void {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
}

export function notify(method: string, params: Params): void {
  send({ method, params });
}

export async function request<T>(method: string, params: Params, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  const id = nextId++;
  const cancel = () => notify("$/cancelRequest", { id });
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    const reply = await new Promise<Message>((resolve) => {
      pending.set(id, resolve);
      send({ id, method, params });
    });
    if (reply.error) throw new RpcError(reply.error.code, reply.error.message);
    return reply.result as T;
  } finally {
    pending.delete(id);
    signal?.removeEventListener("abort", cancel);
  }
}

type Handler = (method: string, params: Params, signal: AbortSignal) => Promise<unknown>;

async function receive(line: string, handle: Handler): Promise<void> {
  let message: Message;
  try {
    message = JSON.parse(line);
  } catch {
    send({ id: null, error: { code: -32700, message: "Invalid JSON" } });
    return;
  }
  if (message?.jsonrpc !== "2.0") {
    send({ id: null, error: { code: -32600, message: "Invalid JSON-RPC request" } });
    return;
  }
  const { id, method, params = {} } = message;
  if (!method) {
    if (id !== undefined) pending.get(id)?.(message);
    return;
  }
  if (method === "exit") process.exit(0);
  if (method === "$/cancelRequest") {
    running.get(params.id as Id)?.abort();
    return;
  }

  const controller = new AbortController();
  if (id !== undefined) running.set(id, controller);
  try {
    const result = await handle(method, params, controller.signal);
    if (id !== undefined) send({ id, result: result ?? null });
  } catch (error) {
    const code = controller.signal.aborted ? -32800 : error instanceof RpcError ? error.code : -32603;
    const message = error instanceof Error ? error.message : String(error);
    if (id !== undefined) send({ id, error: { code, message } });
    else console.error(`error: ${method}: ${message}`);
  } finally {
    if (id !== undefined) running.delete(id);
  }
}

export function serve(handle: Handler): void {
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  // A tool may be waiting on a dialog. Keep reading replies, keystrokes and cancellations.
  input.on("line", (line) => void receive(line, handle));
  input.on("close", () => setImmediate(() => process.exit(0)));
}
