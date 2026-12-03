// Envío del patrocinio por RPC (CLAUDE.md §8): un solo sendTransaction, confirmación por innerHash y
// resultado incierto sin reintento. El RPC es un doble con la forma de rpc.Server.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Keypair, rpc, type FeeBumpTransaction, type xdr } from '@stellar/stellar-sdk';
import { wrapFeeBump } from '../src/sponsor/fee-bump.ts';
import { createRpcSponsorChain, type RpcPort } from '../src/sponsor/rpc-chain.ts';
import { SponsorError } from '../src/sponsor/errors.ts';
import { readCoreFixture, sign } from './sponsor-fixtures.ts';

const FUND = readCoreFixture('fund.xdr');
const APPROVE = readCoreFixture('approve.xdr');
const control = Keypair.random();
const sponsor = Keypair.random();

type Found = rpc.Api.GetTransactionResponse;
interface Calls { sent: FeeBumpTransaction[]; looked: string[] }

const notFound = (): Found => ({ status: rpc.Api.GetTransactionStatus.NOT_FOUND } as Found);
const included = (status: rpc.Api.GetTransactionStatus, envelope: xdr.TransactionEnvelope): Found => ({ status, envelopeXdr: envelope } as Found);

function port(calls: Calls, send: rpc.Api.SendTransactionStatus | Error, answers: Found[]): RpcPort {
  return {
    getAccount: async () => ({ sequenceNumber: () => '41' }),
    getLatestLedger: async () => ({ sequence: 7 }),
    simulateTransaction: async () => { throw new Error('sin simulación en esta prueba'); },
    sendTransaction: async (tx) => { calls.sent.push(tx); if (send instanceof Error) throw send; return { status: send }; },
    getTransaction: async (hash) => { calls.looked.push(hash); return answers.shift() ?? notFound(); },
  };
}

function chain(server: RpcPort) {
  let now = 0;
  return createRpcSponsorChain({ server, readSource: sponsor.publicKey(), confirmTimeoutMs: 3_000, pollMs: 1_000, sleep: async (ms) => { now += ms; }, nowMs: () => now });
}

const wrapped = (envelope = FUND) => wrapFeeBump(sign(envelope, control), sponsor);

describe('createRpcSponsorChain.submit', () => {
  it('envía una vez por RPC y confirma SUCCESS cuando la tx incluida tiene el innerHash', async () => {
    const calls: Calls = { sent: [], looked: [] };
    const { feeBump, innerHash } = wrapped();
    const answers = [notFound(), included(rpc.Api.GetTransactionStatus.SUCCESS, feeBump.toEnvelope())];
    const result = await chain(port(calls, 'PENDING', answers)).submit(feeBump.toXDR(), innerHash);
    assert.deepEqual(result, { hash: innerHash, status: 'SUCCESS' });
    assert.equal(calls.sent.length, 1, 'un solo envío');
    assert.equal(calls.looked[0], feeBump.hash().toString('hex'), 'consulta por el hash del sobre fee-bump');
  });

  it('incluida con otro innerHash → UNKNOWN', async () => {
    const calls: Calls = { sent: [], looked: [] };
    const { feeBump, innerHash } = wrapped();
    const other = wrapped(APPROVE).feeBump.toEnvelope();
    const result = await chain(port(calls, 'PENDING', [included(rpc.Api.GetTransactionStatus.SUCCESS, other)])).submit(feeBump.toXDR(), innerHash);
    assert.equal(result.status, 'UNKNOWN');
  });

  it('FAILED on-chain → FAILED', async () => {
    const calls: Calls = { sent: [], looked: [] };
    const { feeBump, innerHash } = wrapped();
    const result = await chain(port(calls, 'PENDING', [included(rpc.Api.GetTransactionStatus.FAILED, feeBump.toEnvelope())])).submit(feeBump.toXDR(), innerHash);
    assert.equal(result.status, 'FAILED');
  });

  it('rechazo del RPC (ERROR) → FAILED sin consultar ni reenviar', async () => {
    const calls: Calls = { sent: [], looked: [] };
    const { feeBump, innerHash } = wrapped();
    const result = await chain(port(calls, 'ERROR', [])).submit(feeBump.toXDR(), innerHash);
    assert.equal(result.status, 'FAILED');
    assert.equal(calls.sent.length, 1);
    assert.equal(calls.looked.length, 0);
  });

  it('error de red al enviar → UNKNOWN y nunca se reintenta', async () => {
    const calls: Calls = { sent: [], looked: [] };
    const { feeBump, innerHash } = wrapped();
    const result = await chain(port(calls, new Error('socket hang up'), [])).submit(feeBump.toXDR(), innerHash);
    assert.equal(result.status, 'UNKNOWN');
    assert.equal(calls.sent.length, 1, 'un solo intento');
  });

  it('NOT_FOUND hasta vencer el plazo → UNKNOWN sin reenviar', async () => {
    const calls: Calls = { sent: [], looked: [] };
    const { feeBump, innerHash } = wrapped();
    const result = await chain(port(calls, 'PENDING', [])).submit(feeBump.toXDR(), innerHash);
    assert.equal(result.status, 'UNKNOWN');
    assert.equal(calls.sent.length, 1, 'un solo envío');
    assert.ok(calls.looked.length >= 2, 'consultó varias veces');
  });

  it('rechaza enviar un sobre que no es fee-bump', async () => {
    const calls: Calls = { sent: [], looked: [] };
    await assert.rejects(chain(port(calls, 'PENDING', [])).submit(sign(FUND, control), 'x'), (e: unknown) => e instanceof SponsorError && e.code === 'XDR_REJECTED');
    assert.equal(calls.sent.length, 0);
  });
});

describe('createRpcSponsorChain lecturas', () => {
  it('secuencia y último ledger salen del RPC', async () => {
    const c = chain(port({ sent: [], looked: [] }, 'PENDING', []));
    assert.equal(await c.accountSequence(control.publicKey()), 41n);
    assert.equal(await c.latestLedger(), 7);
  });

  it('una lectura fallida es RPC_UNAVAILABLE', async () => {
    const c = chain(port({ sent: [], looked: [] }, 'PENDING', []));
    await assert.rejects(c.readEscrow('CCCUVPGCSROCGV7LXDYYWMLQZ5TG7ORMC3SFYWFJRG7IOLUAI6A4AHF5'), (e: unknown) => e instanceof SponsorError && e.code === 'RPC_UNAVAILABLE');
  });
});

describe('el patrocinio nunca usa /stellar/send-transaction de TW', () => {
  it('ningún módulo de src/sponsor importa el cliente de TW ni usa esa ruta como literal', async () => {
    const { readdirSync, readFileSync } = await import('node:fs');
    const dir = new URL('../src/sponsor/', import.meta.url);
    const offenders = readdirSync(dir).filter((name) => /from '@code-witness\/tw'|['"`]\/stellar\/send-transaction|SEND_ROUTE/.test(readFileSync(new URL(name, dir), 'utf8')));
    assert.deepEqual(offenders, [], 'el fee-bump solo sale por Stellar RPC');
  });
});
