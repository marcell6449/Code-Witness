// deploy-escrow.ts y la grabación de XDR del ensayo: escala, cuentas, envío del deploy y fixtures.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import type { DeployOutcome, TwOps } from '@code-witness/tw';
import { Keypair, Networks, TransactionBuilder } from '@stellar/stellar-sdk';
import { DeployConfigError, deployAccounts } from '../lib/deploy-accounts.ts';
import { DeployError, deployEscrow } from '../lib/deploy.ts';
import { createRecorder, RecorderError, type RecorderFs } from '../lib/fixture-recorder.ts';
import { escrowDeploy, parseScale, ScaleError, scaleTotal } from '../lib/rehearsal-plan.ts';

const pub = (): string => Keypair.random().publicKey();
const accounts = { admin: pub(), agent: pub(), treasury: pub(), platform: pub(), supplier: pub(), auditor: pub() };
const ISSUER = pub();
const DEPLOY_CONTRACT = `C${'A'.repeat(55)}`;

const codeOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (error) {
    if (error instanceof Error && 'code' in error) return String(error.code);
    throw error;
  }
  return 'SIN_ERROR';
};

describe('parseScale', () => {
  it('acepta rehearsal y final', () => {
    assert.deepEqual([parseScale('rehearsal'), parseScale('final')], ['rehearsal', 'final'], 'las dos escalas de §5');
  });

  it('rechaza un valor ausente o desconocido', () => {
    assert.equal(codeOf(() => parseScale(undefined)), 'WRONG_SCALE', 'sin DEMO_SCALE no se despliega');
    assert.ok(new ScaleError('x') instanceof Error, 'error propio');
  });
});

describe('escrowDeploy final', () => {
  const request = escrowDeploy('final', accounts, ISSUER, 'final-1');

  it('usa los montos 3/3/4 de §5', () => {
    assert.deepEqual(request.milestones.map((m) => m.amount), ['3.0000000', '3.0000000', '4.0000000'], 'montos de la grabación');
  });

  it('suma 10 USDC', () => {
    assert.equal(scaleTotal('final'), '10.0000000', 'total a fondear');
  });

  it('pone a la tesorería indicada como approver y al agente como único releaseSigner', () => {
    assert.deepEqual([request.roles.approvers, request.roles.releaseSigners], [[accounts.agent, accounts.treasury], [accounts.agent]], 'roles de §5');
  });

  it('no se titula como ensayo', () => {
    assert.doesNotMatch(request.title, /ensayo/i, 'el escrow final se ve en el video');
  });
});

const keys = Object.fromEntries(Object.entries({
  AGENT_PUBKEY: accounts.agent, TREASURY_CAVOS_PUBKEY: accounts.treasury, TEST_TREASURY_PUBKEY: pub(),
  PLATFORM_PUBKEY: accounts.platform, SUPPLIER_PUBKEY: accounts.supplier, AUDITOR_PUBKEY: accounts.auditor,
}));
const env = (values: Record<string, string>) => (name: string): string | undefined => values[name];

describe('deployAccounts', () => {
  it('en final usa la cuenta Cavos como tesorería', () => {
    assert.equal(deployAccounts('final', env(keys), accounts.admin).treasury, accounts.treasury, 'la tesorería real es Cavos');
  });

  it('en ensayo usa TEST_TREASURY', () => {
    assert.equal(deployAccounts('rehearsal', env(keys), accounts.admin).treasury, keys['TEST_TREASURY_PUBKEY'], 'TEST_TREASURY reemplaza a Cavos');
  });

  it('falla si falta una cuenta', () => {
    const withoutTreasury = { ...keys, TREASURY_CAVOS_PUBKEY: '' };
    assert.equal(codeOf(() => deployAccounts('final', env(withoutTreasury), accounts.admin)), 'MISSING_ENV', 'sin tesorería no hay deploy');
  });

  it('falla si una cuenta no es una G válida', () => {
    assert.equal(codeOf(() => deployAccounts('final', env({ ...keys, SUPPLIER_PUBKEY: 'GNOVALIDA' }), accounts.admin)), 'INVALID_PUBKEY', 'clave pública mal formada');
    assert.ok(new DeployConfigError('MISSING_ENV', 'x') instanceof Error, 'error propio');
  });
});

/** XDR sin firmas cuyo origen es `admin`, como el que devuelve el build del deploy. */
function deployXdr(admin: Keypair): string {
  const raw = readFileSync(new URL('../../packages/core/test/fixtures/fund.xdr', import.meta.url), 'utf8').trim();
  const tx = TransactionBuilder.fromXDR(raw, Networks.TESTNET);
  const envelope = tx.toEnvelope();
  envelope.v1().tx().sourceAccount(Keypair.fromPublicKey(admin.publicKey()).xdrMuxedAccount());
  return envelope.toXDR('base64');
}

function fakeOps(admin: Keypair, outcome: Omit<DeployOutcome, 'hash'>): Pick<TwOps, 'buildDeploy' | 'submitDeploy'> {
  return {
    buildDeploy: async () => ({ unsignedXdr: deployXdr(admin), contractId: DEPLOY_CONTRACT }),
    submitDeploy: async () => ({ hash: 'h'.repeat(64), ...outcome }),
  };
}

const silent = () => undefined;

describe('deployEscrow', () => {
  const admin = Keypair.random();
  const request = escrowDeploy('rehearsal', { ...accounts, admin: admin.publicKey() }, ISSUER, 'e');

  it('devuelve el contractId confirmado', async () => {
    const result = await deployEscrow(fakeOps(admin, { status: 'SUCCESS', contractId: DEPLOY_CONTRACT }), request, admin, silent);
    assert.equal(result.contractId, DEPLOY_CONTRACT, 'el del build, confirmado por el envío');
  });

  it('acepta el contractId del build si el indexador no lo devolvió', async () => {
    const result = await deployEscrow(fakeOps(admin, { status: 'SUCCESS', contractId: null }), request, admin, silent);
    assert.equal(result.contractId, DEPLOY_CONTRACT, 'INDEXER_LAGGING: se guardó el del build (§5)');
  });

  it('se detiene si el resultado es incierto', async () => {
    await assert.rejects(deployEscrow(fakeOps(admin, { status: 'UNKNOWN', contractId: null }), request, admin, silent),
      (error: unknown) => error instanceof DeployError && error.code === 'TX_NOT_CONFIRMED', 'fail-closed');
  });

  it('se detiene si el envío confirma otro contrato', async () => {
    await assert.rejects(deployEscrow(fakeOps(admin, { status: 'SUCCESS', contractId: `C${'B'.repeat(55)}` }), request, admin, silent),
      (error: unknown) => error instanceof DeployError && error.code === 'CONTRACT_MISMATCH', 'contrato distinto al construido');
  });

  it('entrega el XDR sin firmar a quien graba', async () => {
    const seen: string[] = [];
    await deployEscrow(fakeOps(admin, { status: 'SUCCESS', contractId: DEPLOY_CONTRACT }), request, admin, silent, (step, xdr) => seen.push(`${step}:${xdr.length > 0}`));
    assert.deepEqual(seen, ['deploy:true'], 'se graba el unsignedXdr del deploy');
  });
});

function memoryFs(): RecorderFs & { files: Map<string, string> } {
  const files = new Map<string, string>();
  return { files, mkdir: () => undefined, write: (path, text) => files.set(path, text) };
}

describe('createRecorder', () => {
  const meta = { scale: 'rehearsal', engagementId: 'ensayo-1', recordedAt: '2026-12-02T00:00:00.000Z' };

  it('guarda cada unsignedXdr en su archivo', () => {
    const fs = memoryFs();
    createRecorder('dir', meta, fs).xdr('fund', 'AAAA');
    assert.equal(fs.files.get(join('dir', 'fund.xdr')), 'AAAA\n', 'un archivo por paso');
  });

  it('escribe run.json con contrato y hashes', () => {
    const fs = memoryFs();
    const recorder = createRecorder('dir', meta, fs);
    recorder.contract(DEPLOY_CONTRACT);
    recorder.tx('fund', 'a'.repeat(64), 'SUCCESS');
    const run = JSON.parse(fs.files.get(join('dir', 'run.json')) ?? '{}') as { contractId: string; steps: { step: string; hash: string }[] };
    assert.deepEqual([run.contractId, run.steps[0]?.step, run.steps[0]?.hash], [DEPLOY_CONTRACT, 'fund', 'a'.repeat(64)], 'registro del ensayo');
  });

  it('rechaza nombres de paso que salen de la carpeta', () => {
    assert.equal(codeOf(() => createRecorder('dir', meta, memoryFs()).xdr('../x', 'A')), 'BAD_STEP', 'solo minúsculas, dígitos y guiones');
    assert.ok(new RecorderError('x') instanceof Error, 'error propio');
  });
});
