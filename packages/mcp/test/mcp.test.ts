import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { leafHash, proofOf, rootOf } from '@code-witness/core';
import { createHttpClient, handleJsonRpc, MCP_TOOLS, type ServerDeps } from '../src/index.ts';

const execFileAsync = promisify(execFile);
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const ESCROW = 'CD3WJXEUA67OFNHOTBZIO77QEGLLTUZRYI23R4Y4IBHE2T4JDLZBNVLK';
const ANCHOR_PUB = 'G' + 'A'.repeat(55);
const TX_HASH = 'a'.repeat(64);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function makeFixtures() {
  const rowHex0 = randomBytes(32).toString('hex');
  const rowHex1 = randomBytes(32).toString('hex');
  const leaves = [leafHash(new Uint8Array(Buffer.from(rowHex0, 'hex'))), leafHash(new Uint8Array(Buffer.from(rowHex1, 'hex')))];
  const root = rootOf(leaves);
  const rootHex = Buffer.from(root).toString('hex');
  const proof = proofOf(1, leaves);
  const witness = {
    escrow: { contractId: ESCROW, balance: '1.0000000' },
    skill: { highValueThreshold: '0.4000000', matchesPolicy: true },
    policy: { id: 1, skill_id: 'codewitness-escrow-rehearsal-v1', skill_policy_hash: 'b'.repeat(64) },
    memories: [
      { id: 1, global_seq: 10, milestone_index: 0, entry_hash: rowHex0 },
      { id: 2, global_seq: 11, milestone_index: 1, entry_hash: rowHex1 },
    ],
    receipts: [
      { id: 3, global_seq: 12, milestone_index: 1, kind: 'antifraud', result: 'approved', receipt_hash: 'c'.repeat(64) },
      { id: 4, global_seq: 13, milestone_index: 2, kind: 'human_approval', result: 'approved', receipt_hash: 'd'.repeat(64) },
    ],
    audits: [
      { id: 1, milestone_index: 0, result: 'approved' },
      { id: 2, milestone_index: 1, result: 'blocked' },
    ],
    anchors: [{ id: 1, status: 'confirmed', tx_hash: TX_HASH }],
  };
  const proofBody = {
    leafIndex: proof.leafIndex,
    treeSize: proof.treeSize,
    siblings: proof.siblings.map((s) => Buffer.from(s).toString('hex')),
    root: rootHex,
    txHash: TX_HASH,
  };
  const horizonTx = {
    successful: true,
    source_account: ANCHOR_PUB,
    memo_type: 'hash',
    memo: Buffer.from(root).toString('base64'),
  };
  return { witness, proofBody, horizonTx, rootHex };
}

function makeDeps(overrides: { horizonTx?: Record<string, unknown>; agentReply?: Record<string, unknown> } = {}): ServerDeps {
  const fx = makeFixtures();
  const fetcher: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith(`/api/witness/${ESCROW}`)) return jsonResponse(fx.witness);
    if (url.endsWith(`/api/witness/${ESCROW}/proof/11`)) return jsonResponse(fx.proofBody);
    if (url.endsWith('/api/demo')) return jsonResponse({ demoMode: true });
    if (url.endsWith('/api/agent/run')) return jsonResponse(overrides.agentReply ?? { events: [], gate: { ok: false }, anchor: { status: 'confirmed' } });
    if (url.includes(`/transactions/${TX_HASH}`)) return jsonResponse(overrides.horizonTx ?? fx.horizonTx);
    return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
  };
  return {
    config: { apiUrl: 'http://127.0.0.1:4001', horizonUrl: 'https://horizon-testnet.stellar.org', anchorPubkey: ANCHOR_PUB },
    http: createHttpClient(fetcher, 5_000),
    now: () => new Date('2026-12-07T12:00:00.000Z'),
  };
}

describe('@code-witness/mcp: protocolo JSON-RPC 2.0', () => {
  it('responde initialize, ping, notifications/initialized y tools/list', async () => {
    const deps = makeDeps();
    const init = await handleJsonRpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, deps);
    assert.equal(init?.id, 1);
    assert.ok(init?.result);
    assert.equal(await handleJsonRpc({ jsonrpc: '2.0', method: 'notifications/initialized' }, deps), null);
    const ping = await handleJsonRpc({ jsonrpc: '2.0', id: 2, method: 'ping' }, deps);
    assert.deepEqual(ping?.result, {});
    const list = await handleJsonRpc({ jsonrpc: '2.0', id: 3, method: 'tools/list' }, deps);
    assert.deepEqual((list?.result as { tools: typeof MCP_TOOLS }).tools.length, 5);
  });

  it('rechaza peticiones mal formadas y métodos no soportados', async () => {
    const deps = makeDeps();
    const bad = await handleJsonRpc({ bad: true }, deps);
    assert.equal(bad?.error?.code, -32600);
    const unknown = await handleJsonRpc({ jsonrpc: '2.0', id: 9, method: 'resources/read' }, deps);
    assert.equal(unknown?.error?.code, -32601);
  });
});

describe('@code-witness/mcp: herramientas y verificación Merkle', () => {
  it('inspect_escrow_witness y get_security_posture devuelven estado estructurado', async () => {
    const deps = makeDeps();
    const inspect = await handleJsonRpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'inspect_escrow_witness', arguments: { escrowId: ESCROW } } }, deps);
    const inspected = (inspect?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    assert.equal((inspected['skill'] as Record<string, unknown>)['matchesPolicy'], true);

    const posture = await handleJsonRpc({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_security_posture', arguments: { escrowId: ESCROW } } }, deps);
    const p = (posture?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    assert.equal(p['policyMatchesDisk'], true);
    assert.equal(p['confirmedAnchors'], 1);
    assert.equal(p['blockedAudits'], 1);
    assert.equal(p['approvedAudits'], 1);
  });

  it('verify_merkle_proof verifica RFC 6962 contra MEMO_HASH real de Horizon', async () => {
    const res = await handleJsonRpc({
      jsonrpc: '2.0', id: 3, method: 'tools/call',
      params: { name: 'verify_merkle_proof', arguments: { escrowId: ESCROW, globalSeq: 11 } },
    }, makeDeps());
    const out = (res?.result as { structuredContent: { verified: boolean; checks: Record<string, boolean> } }).structuredContent;
    assert.equal(out.verified, true);
    assert.equal(out.checks['proofValid'], true);
    assert.equal(out.checks['memoMatchesRoot'], true);
    assert.equal(out.checks['anchorMatches'], true);
  });

  it('verify_merkle_proof falla cerrado si el MEMO_HASH en Horizon no coincide', async () => {
    const deps = makeDeps({
      horizonTx: { successful: true, source_account: ANCHOR_PUB, memo_type: 'hash', memo: Buffer.alloc(32, 0xff).toString('base64') },
    });
    const res = await handleJsonRpc({
      jsonrpc: '2.0', id: 4, method: 'tools/call',
      params: { name: 'verify_merkle_proof', arguments: { escrowId: ESCROW, globalSeq: 11 } },
    }, deps);
    const out = (res?.result as { structuredContent: { verified: boolean; checks: Record<string, boolean> } }).structuredContent;
    assert.equal(out.verified, false);
    assert.equal(out.checks['memoMatchesRoot'], false);
  });

  it('export_evidence_bundle arma mandatos y filtra por hito', async () => {
    const res = await handleJsonRpc({
      jsonrpc: '2.0', id: 5, method: 'tools/call',
      params: { name: 'export_evidence_bundle', arguments: { escrowId: ESCROW, milestoneIndex: 1 } },
    }, makeDeps());
    const bundle = (res?.result as { structuredContent: { schema: string; milestoneIndex: number; mandates: { verificationMandates: unknown[]; paymentMandates: unknown[] }; memoryChain: unknown[] } }).structuredContent;
    assert.equal(bundle.schema, 'codewitness.evidence_bundle.v1');
    assert.equal(bundle.milestoneIndex, 1);
    assert.equal(bundle.mandates.verificationMandates.length, 1);
    assert.equal(bundle.mandates.paymentMandates.length, 0);
    assert.equal(bundle.memoryChain.length, 1);
  });

  it('run_protected_payment envía al flujo protegido y rechaza entradas inválidas fail-closed', async () => {
    const deps = makeDeps();
    const okCall = await handleJsonRpc({
      jsonrpc: '2.0', id: 6, method: 'tools/call',
      params: { name: 'run_protected_payment', arguments: { escrowId: ESCROW, milestoneIndex: 1, invoiceRaw: '{"risk_score":95}' } },
    }, deps);
    assert.equal((okCall?.result as { isError?: boolean }).isError, undefined);

    for (const badArgs of [
      { escrowId: 'G' + 'A'.repeat(55), milestoneIndex: 0, invoiceRaw: '{}' },
      { escrowId: ESCROW, milestoneIndex: 5, invoiceRaw: '{}' },
      { escrowId: ESCROW, milestoneIndex: 0, invoiceRaw: 'A'.repeat(16 * 1024 + 1) },
      { escrowId: ESCROW, milestoneIndex: 0, invoiceRaw: '{}', extra: true },
    ]) {
      const badCall = await handleJsonRpc({
        jsonrpc: '2.0', id: 7, method: 'tools/call',
        params: { name: 'run_protected_payment', arguments: badArgs },
      }, deps);
      assert.equal((badCall?.result as { isError?: boolean }).isError, true);
    }
  });

  it('rechaza herramienta desconocida, anchorPubkey distinto y tx fallida en Horizon', async () => {
    const unknownTool = await handleJsonRpc({
      jsonrpc: '2.0', id: 8, method: 'tools/call',
      params: { name: 'steal_funds', arguments: { escrowId: ESCROW } },
    }, makeDeps());
    assert.equal((unknownTool?.result as { isError?: boolean }).isError, true);

    const wrongAnchor = makeDeps({
      horizonTx: { successful: true, source_account: 'G' + 'Z'.repeat(55), memo_type: 'hash', memo: Buffer.alloc(32, 0).toString('base64') },
    });
    const res = await handleJsonRpc({
      jsonrpc: '2.0', id: 9, method: 'tools/call',
      params: { name: 'verify_merkle_proof', arguments: { escrowId: ESCROW, globalSeq: 11 } },
    }, wrongAnchor);
    const out = (res?.result as { structuredContent: { verified: boolean; checks: Record<string, boolean> } }).structuredContent;
    assert.equal(out.verified, false);
    assert.equal(out.checks['anchorMatches'], false);
  });

  it('negocia protocolVersion, ignora notificaciones sin id y extrae ApiError / fallos de red', async () => {
    const deps = makeDeps();
    const init = await handleJsonRpc({ jsonrpc: '2.0', id: 10, method: 'initialize', params: { protocolVersion: '2025-06-18' } }, deps);
    assert.equal((init?.result as { protocolVersion: string }).protocolVersion, '2025-06-18');
    assert.equal(await handleJsonRpc({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } }, deps), null);
    assert.equal(await handleJsonRpc({ jsonrpc: '2.0', method: 'ping' }, deps), null);

    const apiErrDeps: ServerDeps = {
      config: { apiUrl: 'http://127.0.0.1:4001', horizonUrl: 'https://horizon-testnet.stellar.org' },
      http: createHttpClient(async () => jsonResponse({ error: { code: 'RUN_IN_PROGRESS', message: 'ya hay una corrida activa' } }, 409)),
    };
    const errRes = await handleJsonRpc({
      jsonrpc: '2.0', id: 11, method: 'tools/call',
      params: { name: 'run_protected_payment', arguments: { escrowId: ESCROW, milestoneIndex: 1, invoiceRaw: '{}' } },
    }, apiErrDeps);
    const errText = (errRes?.result as { isError: boolean; content: { text: string }[] }).content[0]?.text ?? '';
    assert.equal((errRes?.result as { isError: boolean }).isError, true);
    assert.match(errText, /RUN_IN_PROGRESS: ya hay una corrida activa/);

    const netErrDeps: ServerDeps = {
      config: { apiUrl: 'http://127.0.0.1:4001', horizonUrl: 'https://horizon-testnet.stellar.org' },
      http: createHttpClient(async () => { throw new Error('ECONNREFUSED'); }),
    };
    const netRes = await handleJsonRpc({
      jsonrpc: '2.0', id: 12, method: 'tools/call',
      params: { name: 'inspect_escrow_witness', arguments: { escrowId: ESCROW } },
    }, netErrDeps);
    assert.equal((netRes?.result as { isError: boolean }).isError, true);
    assert.match((netRes?.result as { content: { text: string }[] }).content[0]?.text ?? '', /ECONNREFUSED/);
  });

  it('arranca como subproceso stdio desde /tmp con stdout 100 % JSON-RPC limpio', async () => {
    const input = [
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }),
      JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled' }),
      'not-json',
      JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }),
      JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list' }),
    ].join('\n') + '\n';

    const child = execFileAsync('pnpm', ['--silent', '--dir', REPO_ROOT, '--filter', '@code-witness/mcp', 'start'], { cwd: '/tmp', timeout: 15_000 });
    child.child.stdin?.end(input);
    const { stdout } = await child;
    const lines = stdout.trim().split('\n').map((line) => JSON.parse(line) as { id: unknown; result?: unknown; error?: { code: number } });
    assert.equal(lines.length, 4);
    assert.equal(lines[0]?.id, 1);
    assert.equal((lines[0]?.result as { protocolVersion: string }).protocolVersion, '2025-03-26');
    assert.equal(lines[1]?.error?.code, -32700);
    assert.equal(lines[2]?.id, 2);
    assert.equal(lines[3]?.id, 3);
    assert.equal((lines[3]?.result as { tools: unknown[] }).tools.length, 5);
  });
});
