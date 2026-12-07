// Verificación independiente de prueba Merkle RFC 6962 contra MEMO_HASH en Horizon.
import { leafHash, verifyProof, type MerkleProof } from '@code-witness/core';
import type { HttpClient } from './http.ts';
import { isRecord } from './validate.ts';

const HEX_64 = /^[0-9a-f]{64}$/;
const EXPLORER = 'https://stellar.expert/explorer/testnet/tx';

export interface VerifyMerkleParams {
  apiUrl: string;
  horizonUrl: string;
  escrowId: string;
  globalSeq: number;
  anchorPubkey?: string;
}

export interface VerifyMerkleResult {
  verified: boolean;
  globalSeq: number;
  leafHashHex: string | null;
  merkleRootHex: string | null;
  horizonMemoHex: string | null;
  txHash: string | null;
  explorerUrl: string | null;
  checks: { rowFound: boolean; proofValid: boolean; horizonSuccessful: boolean; memoMatchesRoot: boolean; anchorMatches: boolean };
}

function findRowHash(witness: Record<string, unknown>, globalSeq: number): string | null {
  const memories = Array.isArray(witness['memories']) ? witness['memories'] : [];
  const receipts = Array.isArray(witness['receipts']) ? witness['receipts'] : [];
  for (const item of [...memories, ...receipts]) {
    if (!isRecord(item) || Number(item['global_seq']) !== globalSeq) continue;
    const raw = item['entry_hash'] ?? item['receipt_hash'];
    if (typeof raw === 'string' && HEX_64.test(raw)) return raw;
  }
  return null;
}

function parseProof(body: Record<string, unknown>): { proof: MerkleProof; rootHex: string; txHash: string } | null {
  const leafIndex = body['leafIndex'];
  const treeSize = body['treeSize'];
  const siblings = body['siblings'];
  const root = body['root'];
  const txHash = body['txHash'];
  if (typeof leafIndex !== 'number' || typeof treeSize !== 'number' || !Array.isArray(siblings)) return null;
  if (typeof root !== 'string' || !HEX_64.test(root) || typeof txHash !== 'string' || !HEX_64.test(txHash)) return null;
  if (!siblings.every((s): s is string => typeof s === 'string' && HEX_64.test(s))) return null;
  const proof: MerkleProof = { leafIndex, treeSize, siblings: siblings.map((hex) => new Uint8Array(Buffer.from(hex, 'hex'))) };
  return { proof, rootHex: root, txHash };
}

function memoHexFromTx(tx: Record<string, unknown>): string | null {
  if (tx['memo_type'] !== 'hash' || typeof tx['memo'] !== 'string') return null;
  const decoded = Buffer.from(tx['memo'], 'base64');
  return decoded.length === 32 ? decoded.toString('hex') : null;
}

function missingResult(globalSeq: number, rowFound: boolean, parsed: { rootHex: string; txHash: string } | null): VerifyMerkleResult {
  return {
    verified: false, globalSeq, leafHashHex: null, merkleRootHex: parsed?.rootHex ?? null,
    horizonMemoHex: null, txHash: parsed?.txHash ?? null, explorerUrl: null,
    checks: { rowFound, proofValid: false, horizonSuccessful: false, memoMatchesRoot: false, anchorMatches: false },
  };
}

export async function verifyMerkleAgainstHorizon(params: VerifyMerkleParams, http: HttpClient): Promise<VerifyMerkleResult> {
  const baseApi = params.apiUrl.replace(/\/+$/, '');
  const baseHorizon = params.horizonUrl.replace(/\/+$/, '');
  const [witness, proofRaw] = await Promise.all([
    http.getJson(`${baseApi}/api/witness/${params.escrowId}`),
    http.getJson(`${baseApi}/api/witness/${params.escrowId}/proof/${params.globalSeq}`),
  ]);
  const rowHex = findRowHash(witness, params.globalSeq);
  const parsed = parseProof(proofRaw);
  if (rowHex === null || parsed === null) return missingResult(params.globalSeq, rowHex !== null, parsed);
  const leaf = leafHash(new Uint8Array(Buffer.from(rowHex, 'hex')));
  const proofValid = verifyProof(leaf, parsed.proof, new Uint8Array(Buffer.from(parsed.rootHex, 'hex')));
  const tx = await http.getJson(`${baseHorizon}/transactions/${parsed.txHash}`);
  const horizonSuccessful = tx['successful'] === true;
  const horizonMemoHex = memoHexFromTx(tx);
  const memoMatchesRoot = horizonMemoHex === parsed.rootHex;
  const anchorMatches = params.anchorPubkey === undefined || tx['source_account'] === params.anchorPubkey;
  return {
    verified: proofValid && horizonSuccessful && memoMatchesRoot && anchorMatches,
    globalSeq: params.globalSeq, leafHashHex: Buffer.from(leaf).toString('hex'),
    merkleRootHex: parsed.rootHex, horizonMemoHex, txHash: parsed.txHash, explorerUrl: `${EXPLORER}/${parsed.txHash}`,
    checks: { rowFound: true, proofValid, horizonSuccessful, memoMatchesRoot, anchorMatches },
  };
}
