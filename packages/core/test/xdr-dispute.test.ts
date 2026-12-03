// XDR de dispute-milestones antes de que lo firme AGENT (POST /api/escrows/dispute, CLAUDE.md §7).
// Fixture: el XDR real del ensayo del 2 dic (rehearsal/dispute-milestones.xdr, firmante = tesorería de ensayo).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Keypair, Networks, TransactionBuilder } from '@stellar/stellar-sdk';
import { checkDisputeXdr, type DisputeExpected } from '../src/index.ts';
import { readFixture, recorded, WITHIN_LIFETIME_SECONDS } from './fixtures.ts';

const DISPUTE = readFixture('rehearsal/dispute-milestones.xdr');
/** maxTime del XDR grabado es 1796252478: 200 s antes queda dentro de la vida útil. */
const WITHIN_LIFETIME = 1_796_252_278;

function expected(overrides: Partial<DisputeExpected> = {}): DisputeExpected {
  return {
    contractId: 'CDQNKDVHEEL5PWHYEUJTT7JNNDPDMWVTXPANNAKBZHNE7OC7ZLR3JB5W',
    signer: 'GAMN6I3BDDQH5ZHBZ72IYUMPUTVEBXYOQJQUWMK775DXNTYXTBC6EY55',
    milestoneIndex: 1, reason: 'ensayo|disputa del hito 2', ...overrides,
  };
}

function rejects(wanted: DisputeExpected, layer: string, envelope = DISPUTE, now = WITHIN_LIFETIME): void {
  const check = checkDisputeXdr(envelope, wanted, now);
  assert.ok(!check.ok, 'debía rechazarse');
  assert.equal(check.layer, layer, `capa del rechazo: ${check.detail}`);
}

describe('XDR de dispute-milestones', () => {
  it('acepta el XDR real de Trustless Work', () => {
    const check = checkDisputeXdr(DISPUTE, expected(), WITHIN_LIFETIME);
    assert.equal(check.ok ? 'ok' : check.detail, 'ok', 'XDR real del ensayo');
  });

  it('rechaza otro firmante (origen distinto)', () => {
    rejects(expected({ signer: Keypair.random().publicKey() }), 'V2');
  });

  it('rechaza otro contrato', () => {
    rejects(expected({ contractId: 'CCCUVPGCSROCGV7LXDYYWMLQZ5TG7ORMC3SFYWFJRG7IOLUAI6A4AHF5' }), 'V4');
  });

  it('rechaza otro hito', () => {
    rejects(expected({ milestoneIndex: 0 }), 'V5');
  });

  it('rechaza otro motivo', () => {
    rejects(expected({ reason: '7|' + 'ab'.repeat(32) }), 'V5');
  });

  it('rechaza un XDR vencido', () => {
    rejects(expected(), 'V2', DISPUTE, WITHIN_LIFETIME + 100_000);
  });

  it('rechaza un sobre ya firmado', () => {
    const tx = TransactionBuilder.fromXDR(DISPUTE, Networks.TESTNET);
    tx.sign(Keypair.random());
    rejects(expected(), 'V1', tx.toXDR());
  });

  it('rechaza otra función del escrow (resolve_dispute)', () => {
    const data = recorded();
    const sameHeader = expected({ contractId: data.contractId, signer: data.auditor });
    rejects(sameHeader, 'V4', readFixture('resolve-dispute.xdr'), WITHIN_LIFETIME_SECONDS);
  });

  it('rechaza un texto que no es XDR', () => {
    rejects(expected(), 'V1', 'no-es-xdr');
  });
});
