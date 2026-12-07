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

function apiErrorDetail(body: unknown): string | null {
  if (!isRecord(body) || !isRecord(body['error'])) return null;
  const code = body['error']['code'];
  const message = body['error']['message'];
  if (typeof code === 'string' && typeof message === 'string') return `${code}: ${message}`;
  return null;
}

async function parseObject(response: Response, url: string): Promise<Record<string, unknown>> {
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = apiErrorDetail(body);
    throw new McpUpstreamError(response.status, detail ?? `${url} respondió HTTP ${response.status}`);
  }
  if (!isRecord(body)) throw new McpUpstreamError(response.status, `${url} devolvió una respuesta mal formada`);
  return body;
}

async function send(fetcher: HttpFetch, url: string, init: RequestInit): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetcher(url, init);
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : 'error de red';
    throw new McpUpstreamError(0, `no se pudo conectar con ${url}: ${detail}`);
  }
  return parseObject(res, url);
}

export function createHttpClient(fetcher: HttpFetch = fetch, timeoutMs = DEFAULT_TIMEOUT_MS): HttpClient {
  return {
    getJson: (url) => send(fetcher, url, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(timeoutMs) }),
    postJson: (url, body) => send(fetcher, url, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
    }),
  };
}
