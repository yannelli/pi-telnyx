import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export interface MockRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
  authorization: string | undefined;
}

export interface MockReply {
  status?: number;
  body?: unknown;
}

export type MockHandler = (request: MockRequest) => MockReply | undefined;

export interface MockTelnyx {
  baseUrl: string;
  requests: MockRequest[];
  close: () => Promise<void>;
}

/** A local stand-in for api.telnyx.com/v2. Unhandled requests get a Telnyx-style 404. */
export async function mockTelnyx(handler: MockHandler): Promise<MockTelnyx> {
  const requests: MockRequest[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const request: MockRequest = {
        method: req.method ?? "GET",
        path: url.pathname,
        query: url.searchParams,
        body: raw ? JSON.parse(raw) : undefined,
        authorization: req.headers.authorization,
      };
      requests.push(request);
      const reply = handler(request) ?? {
        status: 404,
        body: { errors: [{ code: "10005", title: "Resource not found", detail: `${request.method} ${request.path}` }] },
      };
      res.writeHead(reply.status ?? 200, { "content-type": "application/json" });
      res.end(reply.body === undefined ? "" : JSON.stringify(reply.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}/v2`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
