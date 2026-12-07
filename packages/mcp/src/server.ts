// Servidor JSON-RPC 2.0 compatible con Model Context Protocol (MCP) sobre stdio sin dependencias externas.
import { createInterface } from 'node:readline';
import type { HttpClient } from './http.ts';
import { dispatchTool, MCP_TOOLS, type McpConfig } from './tools.ts';
import { isRecord, McpInputError } from './validate.ts';

const SUPPORTED_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'] as const;
const DEFAULT_PROTOCOL_VERSION = '2025-03-26';
const SERVER_INFO = { name: 'code-witness-mcp', version: '0.1.0' };

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
}

export interface ServerDeps {
  config: McpConfig;
  http: HttpClient;
  now?: () => Date;
}

const ok = (id: string | number | null, result: unknown): JsonRpcResponse => ({ jsonrpc: '2.0', id, result });
const err = (id: string | number | null, code: number, message: string): JsonRpcResponse => ({ jsonrpc: '2.0', id, error: { code, message } });

function requestId(raw: Record<string, unknown>): string | number | null {
  const id = raw['id'];
  return typeof id === 'string' || typeof id === 'number' ? id : null;
}

function negotiateVersion(params: unknown): string {
  const requested = isRecord(params) ? params['protocolVersion'] : undefined;
  if (typeof requested === 'string' && (SUPPORTED_VERSIONS as readonly string[]).includes(requested)) return requested;
  return DEFAULT_PROTOCOL_VERSION;
}

async function handleToolCall(id: string | number | null, params: unknown, deps: ServerDeps): Promise<JsonRpcResponse> {
  if (!isRecord(params) || typeof params['name'] !== 'string') return err(id, -32602, 'params.name es obligatorio');
  try {
    const data = await dispatchTool(params['name'], params['arguments'] ?? {}, deps.config, deps.http, deps.now ?? (() => new Date()));
    return ok(id, { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], structuredContent: data });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'error inesperado';
    if (error instanceof McpInputError) return ok(id, { isError: true, content: [{ type: 'text', text: message }] });
    return ok(id, { isError: true, content: [{ type: 'text', text: `error de verificación/upstream: ${message}` }] });
  }
}

export async function handleJsonRpc(raw: unknown, deps: ServerDeps): Promise<JsonRpcResponse | null> {
  if (!isRecord(raw) || raw['jsonrpc'] !== '2.0' || typeof raw['method'] !== 'string') {
    return err(null, -32600, 'petición JSON-RPC 2.0 inválida');
  }
  const hasId = Object.hasOwn(raw, 'id') && raw['id'] !== undefined;
  const id = requestId(raw);
  const method = raw['method'];
  if (!hasId || method.startsWith('notifications/')) return null;
  if (method === 'ping') return ok(id, {});
  if (method === 'initialize') {
    return ok(id, { protocolVersion: negotiateVersion(raw['params']), capabilities: { tools: {} }, serverInfo: SERVER_INFO });
  }
  if (method === 'tools/list') return ok(id, { tools: MCP_TOOLS });
  if (method === 'tools/call') return handleToolCall(id, raw['params'], deps);
  return err(id, -32601, `método no soportado: ${method}`);
}

export function startStdioServer(deps: ServerDeps): void {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const write = (payload: JsonRpcResponse): void => { process.stdout.write(`${JSON.stringify(payload)}\n`); };
  let chain: Promise<void> = Promise.resolve();
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (trimmed === '') return;
    chain = chain.then(async () => {
      let parsed: unknown;
      try { parsed = JSON.parse(trimmed); } catch { write(err(null, -32700, 'JSON mal formado')); return; }
      const response = await handleJsonRpc(parsed, deps).catch(() => err(null, -32603, 'error interno del servidor MCP'));
      if (response !== null) write(response);
    });
  });
}
