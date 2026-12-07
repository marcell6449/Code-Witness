// Cliente HTTP fail-closed para hablar con apps/api y Horizon sin redirecciones.
import { isRecord } from './validate.ts';

export type HttpFetch = typeof fetch;

export interface HttpClient {
  getJson(url: string): Promise<Record<string, unknown>>;
  postJson(url: string, body: Record<string, unknown>): Promise<Record<string, unknown>>;
}

export class McpUpstreamError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const DEFAULT_TIMEOUT_MS = 30_000;

async function parseObject(response: Response, url: string): Promise<Record<string, unknown>> {
  if (!response.ok) throw new McpUpstreamError(response.status, `${url} respondió HTTP ${response.status}`);
  const body: unknown = await response.json().catch(() => null);
  if (!isRecord(body)) throw new McpUpstreamError(response.status, `${url} devolvió una respuesta mal formada`);
  return body;
}

export function createHttpClient(fetcher: HttpFetch = fetch, timeoutMs = DEFAULT_TIMEOUT_MS): HttpClient {
  const getJson = async (url: string): Promise<Record<string, unknown>> => {
    const res = await fetcher(url, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    return parseObject(res, url);
  };
  const postJson = async (url: string, body: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const res = await fetcher(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    return parseObject(res, url);
  };
  return { getJson, postJson };
}
