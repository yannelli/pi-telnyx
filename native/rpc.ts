import { Peer, type Handler, type Params } from "../src/native/rpc.ts";

export { RpcError, type Params } from "../src/native/rpc.ts";

let host: Peer;

export function serve(handle: Handler): void {
  host = new Peer(process.stdin, process.stdout, async (method, params, signal) => {
    if (method === "exit") process.exit(0);
    return handle(method, params, signal);
  }, () => setImmediate(() => process.exit(0)));
}

export function notify(method: string, params: Params): void {
  host.notify(method, params);
}

export function request<T>(method: string, params: Params, signal?: AbortSignal): Promise<T> {
  return host.request(method, params, signal);
}
