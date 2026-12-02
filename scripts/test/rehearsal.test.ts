import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { toStroops } from '@code-witness/core';
import { Account, Keypair, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import { disputeSplit, rehearsalDeploy, rehearsalEvidence, rehearsalTotal } from '../lib/rehearsal-plan.ts';
import { SignGuardError, signChecked } from '../lib/sign-guard.ts';

const accounts = Object.fromEntries(['admin', 'agent', 'treasury', 'platform', 'supplier', 'auditor'].map((role) => [role, Keypair.random().publicKey()])) as
  Record<'admin' | 'agent' | 'treasury' | 'platform' | 'supplier' | 'auditor', string>;
const recorded = JSON.parse(readFileSync(new URL('../../packages/core/test/fixtures/expected.json', import.meta.url), 'utf8')) as { contractId: string; usdcSac: string };
const FUND = readFileSync(new URL('../../packages/core/test/fixtures/fund.xdr', import.meta.url), 'utf8').trim();

const guardCode = (fn: () => unknown): string => {
  try {
    fn();
  } catch (error) {
    if (error instanceof SignGuardError) return error.code;
    throw error;
  }
  return 'FIRMADO';
};

describe('rehearsalDeploy', () => {
  const request = rehearsalDeploy(accounts, accounts.platform, 'ensayo-1');

  it('usa los montos de ensayo 0.3/0.3/0.4', () => {
    assert.deepEqual(request.milestones.map((m) => m.amount), ['0.3000000', '0.3000000', '0.4000000'], 'montos de §5');
  });

  it('exige 2 aprobaciones solo en el tercer hito', () => {
    assert.deepEqual(request.milestones.map((m) => m.approvalsTarget), [1, 1, 2], 'el tercero es de alto valor');
  });

  it('no repite al admin ni al resolutor en otros roles ni como receptor (§5)', () => {
    const { admin, disputeResolvers, ...others } = request.roles;
    const used = [...Object.values(others).flat(), ...request.milestones.map((m) => m.receiver)];
    assert.equal(used.some((address) => address === admin || disputeResolvers.includes(address)), false, 'roles separados');
  });

  it('el total a fondear es 1 USDC', () => {
    assert.equal(rehearsalTotal(), '1.0000000', 'suma de los hitos');
  });
});

describe('disputeSplit', () => {
  it('suma exactamente el monto del hito', () => {
    const total = disputeSplit('0.3000000', accounts.supplier, accounts.treasury).reduce((sum, d) => sum + toStroops(d.amount), 0n);
    assert.equal(total, toStroops('0.3000000'), 'TW exige la suma exacta');
  });
});

describe('rehearsalEvidence', () => {
  it('es un hash de 64 hex', () => {
    assert.match(rehearsalEvidence('ensayo-1', 0), /^[0-9a-f]{64}$/, 'evidence guarda el invoiceHash');
  });
});

const ESCROW = recorded.contractId;

function invocation(source: Keypair, contract: string): string {
  return new TransactionBuilder(new Account(source.publicKey(), '1'), { fee: '100', networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.invokeContractFunction({ contract, function: 'fund_escrow', args: [] }))
    .setTimeout(60).build().toXDR();
}

describe('signChecked', () => {
  it('firma una invocación del firmante al escrow esperado', () => {
    const signer = Keypair.random();
    const signed = TransactionBuilder.fromXDR(signChecked(invocation(signer, ESCROW), signer, ESCROW), Networks.TESTNET);
    assert.equal(signed.signatures.length, 1, 'una firma del firmante');
  });

  it('rechaza una transacción de otra cuenta', () => {
    assert.equal(guardCode(() => signChecked(FUND, Keypair.random(), ESCROW)), 'WRONG_SOURCE', 'otra llave no firma');
  });

  it('rechaza una invocación a otro contrato', () => {
    const signer = Keypair.random();
    assert.equal(guardCode(() => signChecked(invocation(signer, recorded.usdcSac), signer, ESCROW)), 'WRONG_CONTRACT', 'solo el escrow');
  });

  it('rechaza un XDR que ya trae firmas', () => {
    const signer = Keypair.random();
    const tx = TransactionBuilder.fromXDR(invocation(signer, ESCROW), Networks.TESTNET);
    tx.sign(Keypair.random());
    assert.equal(guardCode(() => signChecked(tx.toXDR(), signer, ESCROW)), 'ALREADY_SIGNED', 'sin firmas previas');
  });
});
