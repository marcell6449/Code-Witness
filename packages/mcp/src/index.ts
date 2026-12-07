// Punto de entrada de @code-witness/mcp (extra opcional de integración MCP sobre apps/api).
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHttpClient } from './http.ts';
import { startStdioServer } from './server.ts';

export { buildEvidenceBundle, type EvidenceBundle } from './bundle.ts';
export { createHttpClient, McpUpstreamError, type HttpClient, type HttpFetch } from './http.ts';
export { verifyMerkleAgainstHorizon, type VerifyMerkleParams, type VerifyMerkleResult } from './merkle-verify.ts';
export { handleJsonRpc, startStdioServer, type JsonRpcResponse, type ServerDeps } from './server.ts';
export { dispatchTool, MCP_TOOLS, type McpConfig, type McpToolDef } from './tools.ts';
export { McpInputError } from './validate.ts';

const DEFAULT_API_URL = 'http://127.0.0.1:4001';
const DEFAULT_HORIZON_URL = 'https://horizon-testnet.stellar.org';

const selfPath = resolve(fileURLToPath(import.meta.url));
const isDirectEntry = process.argv[1] !== undefined && resolve(process.argv[1]) === selfPath;

if (isDirectEntry) {
  startStdioServer({
    config: {
      apiUrl: process.env['CODE_WITNESS_API_URL'] ?? DEFAULT_API_URL,
      horizonUrl: process.env['STELLAR_HORIZON_URL'] ?? DEFAULT_HORIZON_URL,
      anchorPubkey: process.env['ANCHOR_PUBKEY'],
    },
    http: createHttpClient(),
  });
}
