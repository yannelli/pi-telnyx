import { describeError, list, parseJson, record } from "./shapes.ts";

/** The largest page every Telnyx list accepts. */
const PAGE_SIZE = 100;

export class TelnyxError extends Error {
  override name = "TelnyxError";
  readonly status: number;
  readonly code: string | undefined;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface TelnyxClientOptions {
  apiKey: string;
  baseUrl: string;
  timeoutMs?: number;
}

export type Query = Record<string, string | number | undefined>;

/** Authenticated JSON requests to the Telnyx REST API. */
export class TelnyxHttp {
  readonly #apiKey: string;
  readonly #baseUrl: string;
  readonly #timeoutMs: number;

  constructor(options: TelnyxClientOptions) {
    this.#apiKey = options.apiKey;
    this.#baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.#timeoutMs = options.timeoutMs ?? 20_000;
  }

  async request(
    method: string,
    path: string,
    options: { query?: Query; body?: unknown; signal?: AbortSignal },
  ): Promise<unknown> {
    const url = new URL(`${this.#baseUrl}${path}`);
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }

    const { signal, dispose } = withTimeout(options.signal, this.#timeoutMs);
    let response: Response;
    let raw: string;
    try {
      response = await fetch(url.toString(), {
        method,
        headers: {
          Authorization: `Bearer ${this.#apiKey}`,
          Accept: "application/json",
          ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal,
      });
      raw = await response.text();
    } catch (error) {
      if (options.signal?.aborted) throw error;
      const reason = signal.aborted ? `no answer within ${Math.round(this.#timeoutMs / 1000)}s` : (error as Error).message;
      throw new TelnyxError(`Could not reach Telnyx (${method} ${path}): ${reason}`, 0);
    } finally {
      dispose();
    }

    const body = raw ? parseJson(raw) : undefined;
    if (!response.ok) {
      const { code, detail } = describeError(body, raw);
      throw new TelnyxError(`Telnyx ${response.status} on ${method} ${path}: ${detail}`, response.status, code);
    }
    return body;
  }

  /** GET every page of a list. */
  async requestAll(path: string, query: Query = {}): Promise<unknown[]> {
    const items: unknown[] = [];
    for (let page = 1; ; page++) {
      const body = await this.request("GET", path, { query: { ...query, "page[size]": PAGE_SIZE, "page[number]": page } });
      items.push(...list(body));
      if (page >= Number(record(record(body).meta).total_pages ?? 1)) return items;
    }
  }
}

/** Keeps ":" of call control ids such as "v3:abc" readable in paths, as the Telnyx docs write them. */
export function segment(value: string): string {
  return encodeURIComponent(value).replace(/%3A/gi, ":");
}

function withTimeout(outer: AbortSignal | undefined, ms: number): { signal: AbortSignal; dispose: () => void } {
  const controller = new AbortController();
  const onAbort = () => controller.abort(outer?.reason);
  if (outer?.aborted) controller.abort(outer.reason);
  else outer?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(new Error("timeout")), ms);
  return {
    signal: controller.signal,
    dispose: () => {
      clearTimeout(timer);
      outer?.removeEventListener("abort", onAbort);
    },
  };
}
