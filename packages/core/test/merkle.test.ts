// Merkle RFC 6962 (§10) y recálculo de lotes (G4).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkBatch, leafHash, nodeHash, proofOf, rootOf, sha256, verifyProof, type StoredLeaf } from '../src/index.ts';
import { at } from './fixtures.ts';

const data = (count: number): Uint8Array[] => Array.from({ length: count }, (_, index) => sha256(Uint8Array.of(index)));
const leavesOf = (count: number): Uint8Array[] => data(count).map(leafHash);

describe('rootOf', () => {
  it('el nodo impar sube sin duplicarse', () => {
    const [a, b, c] = leavesOf(3).map((leaf) => leaf);
    assert.ok(a && b && c, 'tres hojas');
    assert.deepEqual(rootOf([a, b, c]), nodeHash(nodeHash(a, b), c), 'MTH de 3 hojas');
  });

  it('[a,b,c] y [a,b,c,c] tienen raíces distintas', () => {
    const three = leavesOf(3);
    assert.notDeepEqual(rootOf(three), rootOf([...three, at(three, 2)]), 'sin colisión por duplicado');
  });

  it('rechaza un árbol vacío', () => {
    assert.throws(() => rootOf([]), /al menos una hoja/);
  });
});

describe('proofOf y verifyProof', () => {
  it('prueba la inclusión de la primera, la última y las intermedias en árboles de 1 a 9 hojas', () => {
    for (let size = 1; size <= 9; size += 1) {
      const leaves = leavesOf(size);
      const root = rootOf(leaves);
      leaves.forEach((leaf, index) => assert.ok(verifyProof(leaf, proofOf(index, leaves), root), `hoja ${index} de ${size}`));
    }
  });

  const leaves = leavesOf(7);
  const root = rootOf(leaves);
  const proof = proofOf(3, leaves);
  const leaf = at(leaves, 3);

  it('rechaza un treeSize alterado (G4 además lo compara con tree_size del lote)', () => {
    const last = proofOf(6, leaves);
    assert.equal(verifyProof(at(leaves, 6), { ...last, treeSize: 8 }, root), false, 'tamaño mayor');
    assert.equal(verifyProof(at(leaves, 6), { ...last, treeSize: 6 }, root), false, 'tamaño menor');
  });

  it('rechaza un leafIndex alterado', () => {
    assert.equal(verifyProof(leaf, { ...proof, leafIndex: 2 }, root), false);
  });

  it('rechaza un hermano alterado', () => {
    const siblings = proof.siblings.map((sibling, index) => (index === 1 ? sha256(sibling) : sibling));
    assert.equal(verifyProof(leaf, { ...proof, siblings }, root), false);
  });

  it('rechaza un hermano de más o de menos', () => {
    assert.equal(verifyProof(leaf, { ...proof, siblings: [...proof.siblings, leaf] }, root), false, 'de más');
    assert.equal(verifyProof(leaf, { ...proof, siblings: proof.siblings.slice(1) }, root), false, 'de menos');
  });

  it('rechaza un nodo interno presentado como hoja', () => {
    const four = leavesOf(4);
    const [l0, l1, l2, l3] = four;
    assert.ok(l0 && l1 && l2 && l3, 'cuatro hojas');
    const internal = nodeHash(l0, l1);
    const forged = { leafIndex: 0, treeSize: 2, siblings: [nodeHash(l2, l3)] };
    assert.equal(verifyProof(leafHash(internal), forged, rootOf(four)), false, 'la hoja lleva prefijo 0x00');
  });
});

describe('checkBatch', () => {
  const rows = data(5);
  const leaves = rows.map(leafHash);
  const batch = { id: 1, merkleRoot: rootOf(leaves), treeSize: 5 };
  const stored = (): StoredLeaf[] => rows.map((row, index) => ({ leafIndex: index, leafHash: at(leaves, index), rowHash: row, globalSeq: 10 + index }));

  it('acepta un lote que se recalcula desde sus filas', () => {
    assert.deepEqual(checkBatch(batch, stored()), []);
  });

  it('detecta un lote anclado con una fila borrada', () => {
    const changed = stored().map((leaf) => (leaf.leafIndex === 2 ? { ...leaf, rowHash: null } : leaf));
    assert.match(checkBatch(batch, changed).join(';'), /falta la fila de global_seq 12/);
  });

  it('detecta una fila alterada', () => {
    const changed = stored().map((leaf) => (leaf.leafIndex === 4 ? { ...leaf, rowHash: sha256(Uint8Array.of(99)) } : leaf));
    assert.match(checkBatch(batch, changed).join(';'), /hoja 4 no se recalcula/);
  });

  it('detecta una hoja borrada', () => {
    assert.match(checkBatch(batch, stored().slice(0, 4)).join(';'), /incompletas/);
  });

  it('detecta una hoja guardada alterada', () => {
    const changed = stored().map((leaf) => (leaf.leafIndex === 0 ? { ...leaf, leafHash: sha256(leaf.leafHash) } : leaf));
    assert.match(checkBatch(batch, changed).join(';'), /raíz no se recalcula/);
  });

  it('detecta hojas fuera del orden de global_seq', () => {
    const changed = stored().map((leaf) => (leaf.leafIndex === 1 ? { ...leaf, globalSeq: 1 } : leaf));
    assert.match(checkBatch(batch, changed).join(';'), /desordenadas/);
  });
});
