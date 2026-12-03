import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import { sha256Hex, submitSupplierInvoice, SupplierError } from '../lib/supplier-flow.ts';

const ESCROW = `C${'A'.repeat(55)}`;
const SUPPLIER = Keypair.random();

describe('submitSupplierInvoice (scripts/supplier.ts)', () => {
  it('sube newEvidence on-chain primero y luego llama a register-nonce verificando el hash', async () => {
    const order: string[] = [];
    const invoiceRaw = '{"invoice":"F-001","amount":"0.3000000"}';
    const expectedHash = sha256Hex(invoiceRaw);

    const out = await submitSupplierInvoice(
      { escrowId: ESCROW, milestoneIndex: 0, invoiceRaw },
      {
        supplierKey: SUPPLIER,
        buildAndSignChangeStatus: async (escrowId, milestoneIndex, evidence) => {
          order.push(`tw:${escrowId}:${milestoneIndex}:${evidence}`);
          return { hash: 'ab'.repeat(32), status: 'SUCCESS' };
        },
        registerNonce: async (escrowId, milestoneIndex) => {
          order.push(`nonce:${escrowId}:${milestoneIndex}`);
          return { nonce: 'cd'.repeat(32), invoiceHash: expectedHash };
        },
      },
    );

    assert.equal(order[0], `tw:${ESCROW}:0:${expectedHash}`, 'primero sube evidencia on-chain');
    assert.equal(order[1], `nonce:${ESCROW}:0`, 'después registra nonce');
    assert.equal(out.invoiceHash, expectedHash, 'hash de 64 hex');
    assert.equal(out.nonce, 'cd'.repeat(32), 'devuelve nonce');
  });

  it('no llama a register-nonce si Trustless Work no confirma SUCCESS', async () => {
    let calledNonce = false;
    await assert.rejects(
      submitSupplierInvoice(
        { escrowId: ESCROW, milestoneIndex: 0, invoiceRaw: 'x' },
        {
          supplierKey: SUPPLIER,
          buildAndSignChangeStatus: async () => ({ hash: 'ab'.repeat(32), status: 'UNKNOWN' }),
          registerNonce: async () => { calledNonce = true; return { nonce: '', invoiceHash: '' }; },
        },
      ),
      (e: unknown) => e instanceof SupplierError && e.code === 'TW_STATUS_NOT_CONFIRMED',
      'falla cerrado si TW no confirmó',
    );
    assert.equal(calledNonce, false, 'no registra nonce sin evidencia on-chain');
  });

  it('rechaza si el hash devuelto por register-nonce no coincide', async () => {
    await assert.rejects(
      submitSupplierInvoice(
        { escrowId: ESCROW, milestoneIndex: 0, invoiceRaw: 'x' },
        {
          supplierKey: SUPPLIER,
          buildAndSignChangeStatus: async () => ({ hash: 'ab'.repeat(32), status: 'SUCCESS' }),
          registerNonce: async () => ({ nonce: 'cd'.repeat(32), invoiceHash: '00'.repeat(32) }),
        },
      ),
      (e: unknown) => e instanceof SupplierError && e.code === 'HASH_MISMATCH',
      'detecta discrepancia de hash',
    );
  });
});
