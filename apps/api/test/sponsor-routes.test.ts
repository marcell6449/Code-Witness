// POST /api/tx/sponsor-and-submit (CLAUDE.md §8, patrocinio): V1-V6 con una sola firma de control, fee-bump
// firmado solo por SPONSOR y envío por RPC. Todo XDR alterado, con firmas de más o de menos, o caro, se rechaza.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FeeBumpTransaction, Keypair, Networks, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { buildServer } from '../src/server.ts';
import { ApiError } from '../src/errors.ts';
import { sponsorRoutes } from '../src/sponsor/routes.ts';
import { sponsoredApproval } from '../src/sponsor/wiring.ts';
import type { SponsorDeps } from '../src/sponsor/sponsor.ts';
import { WITHIN_LIFETIME_SECONDS, escrowArg, plain, readCoreFixture, recorded, rewrite, sign } from './sponsor-fixtures.ts';

const FUND = readCoreFixture('fund.xdr');
const APPROVE = readCoreFixture('approve.xdr');
const control = Keypair.random();
const sponsor = Keypair.random();
const { contractId, treasury, usdcSac } = recorded();

interface Sent { envelope: string; innerHash: string }

/** La cuenta de tesorería está en la secuencia previa a la del XDR que se envía (V2). */
const previousSequence = (envelope: string): bigint => BigInt(plain(envelope).sequence) - 1n;

function deps(sent: Sent[], policy: boolean, sequence: bigint): SponsorDeps {
  return {
    activePolicy: async () => (policy ? { treasuryAccount: treasury, controlPubkey: control.publicKey() } : null),
    chain: {
      readEscrow: async () => escrowArg(FUND),
      accountSequence: async () => sequence,
      latestLedger: async () => 100,
      submit: async (envelope, innerHash) => { sent.push({ envelope, innerHash }); return { hash: innerHash, status: 'SUCCESS' }; },
    },
    sponsor, usdcSac, rpcUrl: 'https://rpc.invalid', horizonUrl: 'https://horizon.invalid', nowSeconds: () => WITHIN_LIFETIME_SECONDS,
  };
}

async function post(body: Record<string, unknown>, sent: Sent[] = [], policy = true, sequence = previousSequence(FUND)) {
  const app = await buildServer({ routes: [sponsorRoutes(deps(sent, policy, sequence))], logger: false });
  const response = await app.inject({ method: 'POST', url: '/api/tx/sponsor-and-submit', payload: body });
  await app.close();
  return { status: response.statusCode, body: response.json() as { error?: { code: string; message: string }; hash?: string; status?: string } };
}

const fundBody = (signedXdr: string) => ({ action: 'fund', escrowId: contractId, signedXdr });

function setFee(envelope: string, fee: number): string {
  return rewrite(envelope, (tx) => { tx.fee(fee); });
}

describe('POST /api/tx/sponsor-and-submit', () => {
  it('patrocina un fund firmado por la clave de control y lo confirma por innerHash', async () => {
    const sent: Sent[] = [];
    const signed = sign(FUND, control);
    const { status, body } = await post(fundBody(signed), sent);
    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(body.status, 'SUCCESS');
    const [only] = sent;
    assert.ok(only, 'se envió exactamente un sobre');
    const bump = TransactionBuilder.fromXDR(only.envelope, Networks.TESTNET);
    assert.ok(bump instanceof FeeBumpTransaction, 'sobre fee-bump');
    assert.equal(bump.feeSource, sponsor.publicKey(), 'SPONSOR paga');
    assert.equal(bump.signatures.length, 1, 'SPONSOR firma solo el sobre exterior');
    assert.equal(bump.innerTransaction.signatures.length, 1, 'la tx interna conserva solo la firma de control');
    assert.equal(only.innerHash, plain(signed).hash().toString('hex'), 'innerHash de la tx interna firmada');
    assert.equal(body.hash, only.innerHash);
  });

  it('patrocina un approve del hito 3 firmado por la clave de control', async () => {
    const sent: Sent[] = [];
    const request = { action: 'approve', escrowId: contractId, milestoneIndex: 2, signedXdr: sign(APPROVE, control) };
    const { status, body } = await post(request, sent, true, previousSequence(APPROVE));
    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(sent.length, 1, 'se envió exactamente un sobre');
  });

  it('rechaza un approve pedido para otro hito sin enviar nada', async () => {
    const sent: Sent[] = [];
    const request = { action: 'approve', escrowId: contractId, milestoneIndex: 0, signedXdr: sign(APPROVE, control) };
    const { status, body } = await post(request, sent, true, previousSequence(APPROVE));
    assert.equal(status, 422);
    assert.equal(body.error?.code, 'XDR_REJECTED');
    assert.equal(sent.length, 0, 'nada enviado');
  });

  it('rechaza un XDR alterado después de firmar sin enviar nada', async () => {
    const sent: Sent[] = [];
    const tampered = rewrite(sign(FUND, control), (tx) => { tx.seqNum(xdr.Int64.fromString('1')); });
    const { status, body } = await post(fundBody(tampered), sent);
    assert.equal(status, 422);
    assert.match(body.error?.message ?? '', /V1/);
    assert.equal(sent.length, 0, 'nada enviado');
  });

  it('rechaza un XDR sin firma sin enviar nada', async () => {
    const sent: Sent[] = [];
    const { status, body } = await post(fundBody(FUND), sent);
    assert.equal(status, 422);
    assert.match(body.error?.message ?? '', /exactamente una firma/);
    assert.equal(sent.length, 0, 'nada enviado');
  });

  it('rechaza una firma de más sin enviar nada', async () => {
    const sent: Sent[] = [];
    const { status, body } = await post(fundBody(sign(FUND, control, Keypair.random())), sent);
    assert.equal(status, 422);
    assert.match(body.error?.message ?? '', /exactamente una firma/);
    assert.equal(sent.length, 0, 'nada enviado');
  });

  it('rechaza la firma de otra llave sin enviar nada', async () => {
    const sent: Sent[] = [];
    const { status, body } = await post(fundBody(sign(FUND, Keypair.random())), sent);
    assert.equal(status, 422);
    assert.equal(body.error?.code, 'XDR_REJECTED');
    assert.equal(sent.length, 0, 'nada enviado');
  });

  it('rechaza action fund con un XDR de approve sin enviar nada', async () => {
    const sent: Sent[] = [];
    const { status, body } = await post(fundBody(sign(APPROVE, control)), sent, true, previousSequence(APPROVE));
    assert.equal(status, 422);
    assert.equal(body.error?.code, 'XDR_REJECTED');
    assert.equal(sent.length, 0, 'nada enviado');
  });

  it('rechaza un escrowId distinto del contrato del XDR sin enviar nada', async () => {
    const sent: Sent[] = [];
    const other = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
    const { status, body } = await post({ action: 'fund', escrowId: other, signedXdr: sign(FUND, control) }, sent);
    assert.equal(status, 422);
    assert.equal(body.error?.code, 'XDR_REJECTED');
    assert.equal(sent.length, 0, 'nada enviado');
  });

  it('rechaza un sobre fee-bump como entrada (V1) sin enviar nada', async () => {
    const sent: Sent[] = [];
    const bump = TransactionBuilder.buildFeeBumpTransaction(Keypair.random().publicKey(), '200', plain(sign(FUND, control)), Networks.TESTNET);
    const { status, body } = await post(fundBody(bump.toXDR()), sent);
    assert.equal(status, 422);
    assert.match(body.error?.message ?? '', /V1/);
    assert.equal(sent.length, 0, 'nada enviado');
  });

  it('rechaza una comisión de inclusión sobre el límite sin enviar nada', async () => {
    const sent: Sent[] = [];
    const resourceFee = Number(plain(FUND).toEnvelope().v1().tx().ext().sorobanData().resourceFee().toString());
    const { status, body } = await post(fundBody(sign(setFee(FUND, resourceFee + 100_001), control)), sent);
    assert.equal(status, 422);
    assert.ok(['FEE_TOO_HIGH', 'XDR_REJECTED'].includes(body.error?.code ?? ''), body.error?.code);
    assert.equal(sent.length, 0, 'nada enviado');
  });

  it('rechaza un escrow sin política activa', async () => {
    const { status, body } = await post(fundBody(sign(FUND, control)), [], false);
    assert.equal(status, 409);
    assert.equal(body.error?.code, 'NO_ACTIVE_POLICY');
  });

  it('rechaza campos extra en el cuerpo', async () => {
    const { status } = await post({ ...fundBody(sign(FUND, control)), amount: '9.0000000' });
    assert.equal(status, 400);
  });

  it('rechaza approve sin milestoneIndex', async () => {
    const { status } = await post({ action: 'approve', escrowId: contractId, signedXdr: sign(APPROVE, control) });
    assert.equal(status, 400);
  });
});

describe('sponsoredApproval (aprobación humana → patrocinio)', () => {
  it('envía el approve del hito revisado por el mismo patrocinio', async () => {
    const sent: Sent[] = [];
    const submit = sponsoredApproval(deps(sent, true, previousSequence(APPROVE)));
    const result = await submit(sign(APPROVE, control), { escrowId: contractId, milestoneIndex: 2 });
    assert.equal(result.status, 'SUCCESS');
    assert.equal(sent.length, 1, 'un sobre fee-bump');
  });

  it('un approve de otro hito se rechaza como ApiError XDR_REJECTED sin enviar', async () => {
    const sent: Sent[] = [];
    const submit = sponsoredApproval(deps(sent, true, previousSequence(APPROVE)));
    await assert.rejects(submit(sign(APPROVE, control), { escrowId: contractId, milestoneIndex: 0 }), (e: unknown) => e instanceof ApiError && e.code === 'XDR_REJECTED');
    assert.equal(sent.length, 0, 'nada enviado');
  });
});
