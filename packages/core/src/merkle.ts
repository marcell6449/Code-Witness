// Árbol Merkle RFC 6962 (CLAUDE.md §10): hoja SHA256(0x00||h), nodo SHA256(0x01||L||R); el nodo
// impar sube sin duplicarse. Prueba de inclusión {leafIndex, treeSize, siblings} y verificación RFC 9162 §2.1.3.2.
import { HASH_BYTES, sameBytes, sha256 } from './chain.ts';

const LEAF_PREFIX = Uint8Array.of(0x00);
const NODE_PREFIX = Uint8Array.of(0x01);

export interface MerkleProof { leafIndex: number; treeSize: number; siblings: Uint8Array[] }

export const leafHash = (data: Uint8Array): Uint8Array => sha256(LEAF_PREFIX, data);
export const nodeHash = (left: Uint8Array, right: Uint8Array): Uint8Array => sha256(NODE_PREFIX, left, right);

/** Mayor potencia de dos estrictamente menor que n (n > 1). */
function split(size: number): number {
  let k = 1;
  while (k * 2 < size) k *= 2;
  return k;
}

/** Raíz sobre hojas ya hasheadas (leafHash). */
export function rootOf(leaves: Uint8Array[]): Uint8Array {
  const [first] = leaves;
  if (first === undefined) throw new Error('un árbol Merkle necesita al menos una hoja');
  if (leaves.length === 1) return first;
  const k = split(leaves.length);
  return nodeHash(rootOf(leaves.slice(0, k)), rootOf(leaves.slice(k)));
}

function path(index: number, leaves: Uint8Array[]): Uint8Array[] {
  if (leaves.length <= 1) return [];
  const k = split(leaves.length);
  return index < k
    ? [...path(index, leaves.slice(0, k)), rootOf(leaves.slice(k))]
    : [...path(index - k, leaves.slice(k)), rootOf(leaves.slice(0, k))];
}

export function proofOf(leafIndex: number, leaves: Uint8Array[]): MerkleProof {
  if (!Number.isInteger(leafIndex) || leafIndex < 0 || leafIndex >= leaves.length) throw new Error(`hoja ${leafIndex} fuera del árbol`);
  return { leafIndex, treeSize: leaves.length, siblings: path(leafIndex, leaves) };
}

function wellFormed(proof: MerkleProof): boolean {
  return Number.isInteger(proof.leafIndex) && Number.isInteger(proof.treeSize) && proof.leafIndex >= 0
    && proof.leafIndex < proof.treeSize && proof.siblings.every((sibling) => sibling.length === HASH_BYTES);
}

/** Verifica que `leaf` (ya con leafHash) está en la posición indicada del árbol con esa raíz. */
export function verifyProof(leaf: Uint8Array, proof: MerkleProof, root: Uint8Array): boolean {
  if (!wellFormed(proof)) return false;
  let fn = proof.leafIndex;
  let sn = proof.treeSize - 1;
  let current = leaf;
  for (const sibling of proof.siblings) {
    if (sn === 0) return false;
    if (fn % 2 === 1 || fn === sn) {
      current = nodeHash(sibling, current);
      while (fn % 2 === 0 && fn !== 0) {
        fn = Math.floor(fn / 2);
        sn = Math.floor(sn / 2);
      }
    } else {
      current = nodeHash(current, sibling);
    }
    fn = Math.floor(fn / 2);
    sn = Math.floor(sn / 2);
  }
  return sn === 0 && sameBytes(current, root);
}
