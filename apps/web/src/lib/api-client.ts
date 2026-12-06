// Cliente de apps/api (:4001). Tipos de packages/contracts copiados por forma: la web no importa ese paquete.
// Todo lo que devuelve apps/api es no confiable: el navegador lo revalida antes de firmar (CLAUDE.md §8).
const DEFAULT_TIMEOUT_MS = 30_000;

export type Submitted = { hash: string; status: 'SUCCESS' | 'FAILED' | 'UNKNOWN' };
export type SponsorBody = { action: 'fund'; escrowId: string; signedXdr: string } | { action: 'approve'; escrowId: string; milestoneIndex: number; signedXdr: string };

export class ApiCallError extends Error {
  constructor(readonly code: string, detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'ApiCallError';
  }
}

export interface ApiDeps { apiUrl: string; fetch: typeof fetch; timeoutMs?: number }

type Json = Record<string, unknown>;
const isJson = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

async function errorOf(response: Response): Promise<ApiCallError> {
  const body: unknown = await response.json().catch(() => null);
  const error = isJson(body) && isJson(body['error']) ? body['error'] : {};
  return new ApiCallError(typeof error['code'] === 'string' ? error['code'] : `HTTP_${response.status}`, typeof error['message'] === 'string' ? error['message'] : 'sin detalle');
}

export async function callApi(deps: ApiDeps, method: 'GET' | 'POST', path: string, body?: Json): Promise<Json> {
  let response: Response;
  try {
    response = await deps.fetch(`${deps.apiUrl}${path}`, {
      method, signal: AbortSignal.timeout(deps.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
  } catch (error) {
    throw new ApiCallError('API_UNREACHABLE', error instanceof Error ? error.message : String(error));
  }
  if (!response.ok) throw await errorOf(response);
  const parsed: unknown = await response.json();
  if (!isJson(parsed)) throw new ApiCallError('API_MALFORMED', 'respuesta no es un objeto JSON');
  return parsed;
}

function field(body: Json, name: string): string {
  const value = body[name];
  if (typeof value !== 'string') throw new ApiCallError('API_MALFORMED', `falta ${name}`);
  return value;
}

export function submitted(body: Json): Submitted {
  const status = body['status'];
  if (status !== 'SUCCESS' && status !== 'FAILED' && status !== 'UNKNOWN') throw new ApiCallError('API_MALFORMED', 'status inválido');
  return { hash: field(body, 'hash'), status };
}

export function createApiClient(deps: ApiDeps) {
  return {
    buildFund: async (escrowId: string, signer: string, amount: string) =>
      field(await callApi(deps, 'POST', '/api/escrows/fund/build', { escrowId, signer, amount }), 'unsignedXdr'),
    buildApprove: async (escrowId: string, milestoneIndex: number, signer: string) =>
      field(await callApi(deps, 'POST', '/api/escrows/approve/build', { escrowId, milestoneIndex, signer }), 'unsignedXdr'),
    sponsor: async (body: SponsorBody) => submitted(await callApi(deps, 'POST', '/api/tx/sponsor-and-submit', body)),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
