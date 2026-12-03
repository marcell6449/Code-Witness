// El verificador del auditor es independiente de core: aquí se cruza contra las pruebas que genera core.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import { leafHash, proofOf, rootOf } from '@code-witness/core';
import { auditLeaf, leafOf, rootFromProof } from '../lib/merkle-audit.ts';

const rowHash = (n: number): string => createHash('sha256').update(String(n)).digest('hex');
const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

function proofFor(size: number, index: number) {
  const leaves = Array.from({ length: size }, (_, i) => leafHash(Buffer.from(rowHash(i), 'hex')));
  const proof = proofOf(index, leaves);
  return { root: hex(rootOf(leaves)), proof: { leafIndex: proof.leafIndex, treeSize: proof.treeSize, siblings: proof.siblings.map(hex) } };
}

describe('rootFromProof (independiente de core)', () => {
  it('coincide con core en todos los tamaños de 1 a 17 y todas las hojas', () => {
    for (let size = 1; size <= 17; size += 1) {
      for (let index = 0; index < size; index += 1) {
        const { root, proof } = proofFor(size, index);
        assert.equal(rootFromProof(leafOf(rowHash(index)), proof)?.toString('hex'), root, `${index}/${size}`);
      }
    }
  });

  it('rechaza hoja, hermano, índice o tamaño alterados', () => {
    const { root, proof } = proofFor(7, 6);
    const leaf = leafOf(rowHash(6));
    assert.notEqual(rootFromProof(leafOf(rowHash(5)), proof)?.toString('hex'), root);
    assert.notEqual(rootFromProof(leaf, { ...proof, siblings: ['00'.repeat(32), ...proof.siblings.slice(1)] })?.toString('hex'), root);
    assert.notEqual(rootFromProof(leaf, { ...proof, leafIndex: 5 })?.toString('hex'), root);
    assert.equal(rootFromProof(leaf, { ...proof, treeSize: 6 }), null);
    assert.equal(rootFromProof(leaf, { ...proof, siblings: [...proof.siblings, '11'.repeat(32)] }), null, 'hermano de más');
  });
});

describe('auditLeaf', () => {
  const { root, proof } = proofFor(5, 3);
  const ANCHOR = 'GANCHOR';
  const WITNESS_URL = 'http://api/api/witness/C';
  const PROOF_URL = 'http://api/api/witness/C/proof/9';
  const TX_URL = 'http://hz/transactions/abc';
  /** Responde solo a las URL exactas que debe pedir el auditor; cualquier otra, 404. */
  function fake(memoHex: string, successful = true, source = ANCHOR): typeof fetch {
    const bodies = new Map<string, unknown>([
      [TX_URL, { successful, memo_type: 'hash', memo: Buffer.from(memoHex, 'hex').toString('base64'), source_account: source }],
      [PROOF_URL, { ...proof, root, txHash: 'abc' }],
      [WITNESS_URL, { memories: [{ global_seq: '9', entry_hash: rowHash(3) }], receipts: [] }],
    ]);
    return async (input) => {
      const body = bodies.get(String(input));
      return body === undefined ? new Response('{}', { status: 404 }) : new Response(JSON.stringify(body), { status: 200 });
    };
  }
  const target = { apiUrl: 'http://api', horizonUrl: 'http://hz', escrowId: 'C', globalSeq: 9, anchorPubkey: ANCHOR };

  it('acepta cuando la raíz recalculada es el MEMO_HASH de la tx de ANCHOR', async () => {
    assert.equal((await auditLeaf(target, fake(root))).ok, true);
  });

  it('rechaza MEMO_HASH distinto, tx fallida u otra cuenta', async () => {
    assert.equal((await auditLeaf(target, fake('ab'.repeat(32)))).ok, false);
    assert.equal((await auditLeaf(target, fake(root, false))).ok, false);
    assert.equal((await auditLeaf(target, fake(root, true, 'GOTRA'))).ok, false);
  });

  it('rechaza sin cuenta ANCHOR fijada: no se acepta una raíz anclada por cualquier cuenta', async () => {
    const audit = await auditLeaf({ ...target, anchorPubkey: '' }, fake(root));
    assert.equal(audit.ok, false, 'sin ANCHOR_PUBKEY no hay verificación de source_account');
  });

  it('rechaza si la fila no está en las trazas', async () => {
    assert.equal((await auditLeaf({ ...target, globalSeq: 10 }, fake(root))).ok, false);
  });
});
